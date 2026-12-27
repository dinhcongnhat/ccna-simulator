import { describe, expect, it } from 'vitest';
import { CliSession, Router, Topology, takesExecEverywhere, type Shell } from '@ccna-sim/engine';
import { ConsoleSession, wrapHelp } from '../src/components/consoleSession';

describe('the console', () => {
  it('takes CR LF as one Enter, so that it does not answer the next question', () => {
    const lines: string[] = [];
    const session = new ConsoleSession({ prompt: '>', execute: (l: string) => (lines.push(l), '') } as unknown as Shell, []);
    session.input('ssh -l an 10.0.0.1\r');
    session.input('\n');
    session.input('secret\r\n\r');
    expect(lines).toEqual(['ssh -l an 10.0.0.1', 'secret', '']);
  });

  it('breaks long help lines between words', () => {
    expect(wrapHelp('  eigrp  Enhanced Interior Gateway Routing Protocol (EIGRP)\n  ospf   OSPF', 36)).toBe('  eigrp  Enhanced Interior Gateway\n         Routing Protocol (EIGRP)\n  ospf   OSPF');
    expect(wrapHelp('x'.repeat(50), 20)).toBe('x'.repeat(50));
  });

  it('pages what show prints, and never the warnings of a configuration command', () => {
    const lines: string[] = [];
    const long = Array.from({ length: 30 }, (_, i) => `row ${i}`).join('\n');
    const shell = { prompt: 'SW1(config-if-range)#', pageLength: 24, execute: (l: string) => (lines.push(l), long) };
    const session = new ConsoleSession(shell as unknown as Shell, []);
    session.input('spanning-tree portfast\rspanning-tree bpduguard enable\r');
    expect(lines).toEqual(['spanning-tree portfast', 'spanning-tree bpduguard enable']);
    // `do show` stops at --More--: q leaves it.
    session.input('do show run\rqend\r');
    expect(lines.slice(2)).toEqual(['do show run', 'end']);
    shell.prompt = 'SW1#';
    session.input('show run\rqexit\r');
    expect(lines.slice(4)).toEqual(['show run', 'exit']);
  });

  it('runs show while configuring, and says once that real IOS wants do', () => {
    const shell = takesExecEverywhere(new CliSession(new Router('R1'), { loggedIn: true, privilege: 15 }));
    const session = new ConsoleSession(shell, []);
    const hints: unknown[] = [];
    session.hint = (h) => h && hints.push(h.where);
    session.type('configure terminal');
    session.type('show ip interface brief');
    session.type('interface g0/0');
    session.type('show ip route');
    expect(shell.prompt).toBe('R1(config-if)#');
    expect(hints).toEqual(['do']);
  });

  it('Ctrl+Shift+6 and x goes back from telnet, and Enter returns to it', () => {
    const net = new Topology();
    const [a, b] = ['R1', 'R2'].map((n) => net.add(new Router(n))) as [Router, Router];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    const type = (d: Router, lines: string) => {
      const s = new CliSession(d, { loggedIn: true, privilege: 15 });
      for (const l of lines.split('\n')) s.execute(l);
    };
    type(a, 'configure terminal\ninterface g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown');
    type(b, 'configure terminal\ninterface g0/0\nip address 10.0.0.2 255.255.255.0\nno shutdown\nline vty 0 4\nno login\ntransport input telnet');
    net.converge();
    const shell = new CliSession(a, { loggedIn: true, privilege: 15 });
    const session = new ConsoleSession(shell, []);
    session.type('telnet 10.0.0.2');
    expect(shell.prompt).toBe('R2>');
    session.input('\u001ex');
    expect(shell.prompt).toBe('R1#');
    // Without a session to leave, x is just a letter.
    session.input('\u001ex\u0015');
    session.type('resume 1');
    expect(shell.prompt).toBe('R2>');
  });
});
