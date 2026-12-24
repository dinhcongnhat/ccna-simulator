import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, Pc, PcShell, Router, Topology, resetMacAllocator, type Shell } from '../src';
import { ios } from './helpers';

/** PC1 -- R1 -- R2 -- R3, telnet and SSH open on all of them. */
function chain() {
  resetMacAllocator();
  const net = new Topology();
  const pc = net.add(new Pc('PC1'));
  const r = [1, 2, 3].map((n) => net.add(new Router(`R${n}`)));
  net.connect(pc.nic, r[0]!.iface('g0/0'));
  net.connect(r[0]!.iface('g0/1'), r[1]!.iface('g0/0'));
  net.connect(r[1]!.iface('g0/1'), r[2]!.iface('g0/0'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  const lines = 'username admin privilege 15 secret cisco\nip domain-name lab.local\ncrypto key generate rsa modulus 2048\nline vty 0 4\nlogin local\nexit\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0';
  r.forEach((x, k) => ios(x, `conf t\nint g0/0\nip address 10.0.${k}.${k ? 2 : 1} 255.255.255.0\nno shut\nint g0/1\nip address 10.0.${k + 1}.1 255.255.255.0\nno shut\n${lines}`));
  net.converge();
  return { net, pc, r1: r[0]!, r2: r[1]!, r3: r[2]! };
}

const type = (shell: Shell, ...lines: string[]) => lines.map((l) => shell.execute(l));
const console_ = (d: Router) => {
  const c = new CliSession(d);
  c.execute('enable');
  return c;
};
const telnet = (shell: Shell, ip: string) => type(shell, `telnet ${ip}`, 'admin', 'cisco').at(-1);

describe('terminal lines', () => {
  let t: ReturnType<typeof chain>;
  beforeEach(() => (t = chain()));

  it('lists who is on which line, and where they went from there', () => {
    const pc = new PcShell(t.pc);
    type(pc, 'ssh -l admin 10.0.0.1', 'cisco');
    const c = console_(t.r1);
    expect(c.execute('show users')).toMatch(/^\*  0 con 0 +idle +00:00:00$/m);
    expect(c.execute('who')).toMatch(/^   2 vty 0 +admin +idle +00:00:00 10\.0\.0\.10$/m);
    telnet(pc, '10.0.1.2');
    expect(c.execute('show users')).toMatch(/2 vty 0 +admin +10\.0\.1\.2 /);
    expect(c.execute('show ssh')).toMatch(/^0 +2\.0 +IN +aes256-ctr .*Session started +admin$/m);
    expect(c.execute('show line')).toMatch(/^\* {4}2 VTY .* 1 {7}0 /m);
    expect(c.execute('show line vty 0')).toContain('00:10:00');
    expect(c.execute('show line vty 0 1').split('\n')).toHaveLength(3);
  });

  it('closes the session on a line that is cleared', () => {
    const pc = new PcShell(t.pc);
    telnet(pc, '10.0.0.1');
    const c = console_(t.r1);
    expect(type(c, 'clear line vty 0', '').at(-1)).toBe(' [OK]');
    expect(t.r1.terminals.vtys).toHaveLength(0);
    expect(pc.drain()).toContain('[Connection to 10.0.0.1 closed by foreign host]');
    expect(pc.prompt).toBe('C:\\>');
    expect(c.execute('clear line console 0')).toBe('% Not allowed to clear current line');
  });

  it('ends idle sessions after exec-timeout, and never with 0 0', () => {
    const pc = new PcShell(t.pc);
    telnet(pc, '10.0.0.1');
    t.net.advance(9 * 60_000);
    pc.execute('show clock');
    t.net.advance(9 * 60_000);
    expect(t.r1.terminals.vtys).toHaveLength(1);
    t.net.advance(2 * 60_000);
    expect(t.r1.terminals.vtys).toHaveLength(0);
    expect(pc.execute('show clock')).toContain('closed by foreign host');
    type(console_(t.r1), 'conf t', 'line vty 0 4', 'exec-timeout 0 0');
    telnet(pc, '10.0.0.1');
    t.net.advance(3600_000);
    expect(t.r1.terminals.vtys).toHaveLength(1);
  });

  it('logs an idle console out only when exec-timeout is set there', () => {
    const c = console_(t.r1);
    t.net.advance(3600_000);
    expect(c.drain()).toBe('');
    expect(c.prompt).toBe('R1#');
    type(c, 'conf t', 'line con 0', 'exec-timeout 1 30', 'end');
    t.net.advance(80_000);
    expect(c.drain()).toBe('');
    t.net.advance(20_000);
    expect(c.drain()).toContain('R1 con0 is now available');
    expect(c.prompt).toBe('R1>');
  });

  it('suspends a session with Ctrl+Shift+6 x and goes back to it', () => {
    const c = console_(t.r1);
    telnet(c, '10.0.1.2');
    expect(c.prompt).toBe('R2#');
    expect(c.suspend()).toBe(true);
    expect(c.prompt).toBe('R1#');
    expect(c.suspend()).toBe(false);
    telnet(c, '10.0.2.2');
    c.suspend();
    expect(c.execute('show sessions')).toMatch(/^ {3}1 10\.0\.1\.2 .*\n\* {2}2 10\.0\.2\.2 /m);
    // An empty line is the last one, `resume` any of them.
    expect(c.execute('')).toContain('[Resuming connection 2 to 10.0.2.2 ... ]');
    expect(c.prompt).toBe('R3#');
    c.suspend();
    expect(c.execute('resume 1')).toContain('[Resuming connection 1 to 10.0.1.2 ... ]');
    expect(c.prompt).toBe('R2#');
    c.suspend();
    type(c, 'disconnect 1', '');
    expect(t.r2.terminals.vtys).toHaveLength(0);
    expect(c.execute('disconnect 7')).toBe('% 7 is not an open connection');
    expect(type(c, 'exit', '').at(-1)).toBeDefined();
    expect(t.r3.terminals.vtys).toHaveLength(0);
    expect(c.execute('where')).toBe('% No connections open');
  });

  it('takes a session in the middle away with everything behind it', () => {
    const pc = new PcShell(t.pc);
    telnet(pc, '10.0.0.1');
    telnet(pc, '10.0.1.2');
    expect(pc.prompt).toBe('R2#');
    t.r1.terminals.vtys[0]!.hangUp();
    expect(t.r2.terminals.vtys).toHaveLength(0);
    expect(pc.drain()).toContain('[Connection to 10.0.0.1 closed by foreign host]');
  });

  it('refuses a connection when every line is taken', () => {
    const windows = [1, 2, 3, 4, 5, 6].map(() => new PcShell(t.pc));
    const out = windows.map((w) => w.execute('telnet 10.0.0.1'));
    // Nobody is on a line before the login is through.
    windows.slice(0, 5).forEach((w) => type(w, 'admin', 'cisco'));
    expect(out[5]).toContain('User Access Verification');
    expect(new PcShell(t.pc).execute('telnet 10.0.0.1')).toContain('Connection refused');
    windows[0]!.execute('exit');
    expect(new PcShell(t.pc).execute('telnet 10.0.0.1')).toContain('User Access Verification');
  });

  it('gives up on an idle outgoing connection after session-timeout', () => {
    const c = console_(t.r1);
    type(c, 'conf t', 'line con 0', 'session-timeout 5', 'end');
    telnet(c, '10.0.1.2');
    t.net.advance(4 * 60_000);
    expect(c.drain()).toBe('');
    t.net.advance(2 * 60_000);
    expect(c.drain()).toContain('[Connection to 10.0.1.2 idle too long; timed out]');
    expect(c.prompt).toBe('R1#');
    expect(t.r2.terminals.vtys).toHaveLength(0);
  });

  it('sends a message to the other terminals', () => {
    const pc = new PcShell(t.pc);
    telnet(pc, '10.0.0.1');
    const c = console_(t.r1);
    expect(c.execute('send *')).toContain('end with CTRL/Z');
    expect(c.composing).toBe(true);
    type(c, 'Reload at 5', 'Save your work\u001a', '');
    expect(c.prompt).toBe('R1#');
    expect(pc.drain()).toContain('*** Message from tty0 to all terminals:\n***\nReload at 5\nSave your work');
    expect(c.drain()).toBe('');
  });

  it('runs the autocommand of a line and closes the session', () => {
    type(console_(t.r1), 'conf t', 'line vty 0 4', 'autocommand show clock');
    const pc = new PcShell(t.pc);
    expect(telnet(pc, '10.0.0.1')).toMatch(/UTC[\s\S]*closed by foreign host/);
    expect(t.r1.terminals.vtys).toHaveLength(0);
  });

  it('leaves mistyped commands alone with transport preferred none', () => {
    const c = console_(t.r1);
    type(c, 'conf t', 'line con 0', 'transport preferred none', 'end');
    expect(c.execute('shwo')).toContain("% Invalid input detected at '^' marker.");
  });
});
