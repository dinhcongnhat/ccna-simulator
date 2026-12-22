import { beforeEach, describe, expect, it } from 'vitest';
import { type LinkConditions, CliSession, Pc, Router, Server, Switch, Topology, createShell, isCliError, linkConditions, resetMacAllocator, runToEnd, type ShellJob } from '../src';
import { ios, plainLog } from './helpers';

/** PC1 - R1 - (WAN) - R2 - SRV: two routed hops with a circuit in the middle to put conditions on. */
function wan() {
  const net = new Topology();
  const r1 = net.add(new Router('R1'));
  const r2 = net.add(new Router('R2'));
  const pc = net.add(new Pc('PC1'));
  const srv = net.add(new Server('SRV'));
  net.connect(pc.nic, r1.iface('g0/0'));
  const link = net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(srv.nic, r2.iface('g0/0'));
  ios(r1, 'conf t\nint g0/0\nip address 10.1.0.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.0.1 255.255.255.252\nno shut\nip route 10.2.0.0 255.255.255.0 10.0.0.2\nend');
  ios(r2, 'conf t\nint g0/0\nip address 10.2.0.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.0.2 255.255.255.252\nno shut\nip route 10.1.0.0 255.255.255.0 10.0.0.1\nend');
  pc.configure('10.1.0.10', 24, '10.1.0.1');
  srv.configure('10.2.0.10', 24, '10.2.0.1');
  createShell(pc).execute('ping 10.2.0.10');
  return { net, r1, r2, pc, srv, link };
}

const times = (out: string) => [...out.matchAll(/time[=<](\d+)ms/g)].map((m) => Number(m[1]));

describe('latency on the path', () => {
  beforeEach(() => resetMacAllocator());

  it('is under a millisecond on a LAN and follows the length of a WAN circuit', () => {
    const { pc, link } = wan();
    const sh = createShell(pc);
    expect(sh.execute('ping 10.2.0.10')).toMatch(/time<1ms TTL=62/);
    // 2,000 km of fibre: 10 ms each way.
    link.conditions = linkConditions({ distanceKm: 2000 });
    for (const t of times(sh.execute('ping 10.2.0.10'))) {
      expect(t).toBeGreaterThanOrEqual(20);
      expect(t).toBeLessThan(24);
    }
    link.conditions = linkConditions({ distanceKm: 2000, extraDelayMs: 40 });
    for (const t of times(sh.execute('ping 10.2.0.10'))) expect(t).toBeGreaterThanOrEqual(100);
  });

  it('puts the delay on the hop that has it in tracert', () => {
    const { pc, link } = wan();
    link.conditions = linkConditions({ extraDelayMs: 30 });
    const out = createShell(pc).execute('tracert -d 10.2.0.10');
    const rows = out.split('\n').filter((l) => /^ +\d/.test(l));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/<1 ms.*10\.1\.0\.1$/);
    expect(rows[1]).toMatch(/ 6\d ms.*10\.0\.0\.2$/);
    expect(rows[2]).toMatch(/ 6\d ms.*10\.2\.0\.10$/);
  });

  it('varies with jitter and is the same every time the lab is built', () => {
    const run = () => {
      resetMacAllocator();
      const { pc, link } = wan();
      link.conditions = linkConditions({ extraDelayMs: 20, jitterMs: 15 });
      return times(createShell(pc).execute('ping -n 20 10.2.0.10'));
    };
    const first = run();
    expect(new Set(first).size).toBeGreaterThan(3);
    expect(run()).toEqual(first);
  });

  it('loses packets at about the rate asked for, and none without it', () => {
    const { pc, link } = wan();
    const lost = () => Number(/Lost = (\d+)/.exec(createShell(pc).execute('ping -n 400 -w 500 10.2.0.10'))![1]);
    expect(lost()).toBe(0);
    link.conditions = linkConditions({ lossPct: 10 });
    // Each echo crosses twice: 19 % on average.
    expect(lost()).toBeGreaterThan(45);
    expect(lost()).toBeLessThan(110);
  });

  it('checks the limits', () => {
    const bad: LinkConditions[] = [{ lossPct: 101 }, { distanceKm: -1 }, { jitterMs: Number.NaN }];
    for (const c of bad) expect(() => linkConditions(c)).toThrow(/must be between/);
    expect(linkConditions({ lossPct: 0 })).toBeUndefined();
  });
});

describe('ping and traceroute options', () => {
  beforeEach(() => resetMacAllocator());

  it('honours size, TTL and DF on Windows', () => {
    const { pc } = wan();
    const sh = createShell(pc);
    expect(sh.execute('ping -n 1 -l 1000 10.2.0.10')).toMatch(/with 1000 bytes of data:[\s\S]*bytes=1000 time/);
    expect(sh.execute('ping -n 1 -i 1 10.2.0.10')).toMatch(/Reply from 10\.1\.0\.1: TTL expired in transit\./);
    expect(sh.execute('ping -n 1 -f -l 1500 10.2.0.10')).toContain('Packet needs to be fragmented but DF set.');
    expect(sh.execute('ping -n 1 -f -l 1472 10.2.0.10')).toMatch(/bytes=1472/);
    expect(sh.execute('pathping 10.2.0.10')).toMatch(/100 =  0%[\s\S]*Trace complete/);
  });

  it('streams replies one at a time and stops ping -t on Ctrl+C', () => {
    const { pc } = wan();
    const job = createShell(pc).start!('ping -t 10.2.0.10');
    const steps = [job.next(), job.next(), job.next(), job.next(), job.next(), job.next()];
    expect(steps.every((s) => !s.done && s.waitMs === 1000)).toBe(true);
    expect(steps[1]!.text).toMatch(/^Reply from 10\.2\.0\.10: bytes=32 time<1ms TTL=62\n$/);
    expect(job.cancel()).toMatch(/Sent = 6, Received = 6, Lost = 0[\s\S]*Control-C/);
  });

  it('takes IOS options and the interactive dialogue', () => {
    const { r1, pc } = wan();
    const cli = new CliSession(r1);
    cli.execute('enable');
    expect(cli.execute('ping 10.2.0.10 repeat 3 size 500 source g0/0')).toMatch(/Sending 3, 500-byte ICMP Echos to 10\.2\.0\.10[\s\S]*source address of 10\.1\.0\.1[\s\S]*!!!\nSuccess rate is 100 percent \(3\/3\), round-trip min\/avg\/max = \d\/\d\/\d ms/);
    expect(cli.execute('ping 10.2.0.10 size 1600 df-bit')).toMatch(/DF bit set[\s\S]*\nSuccess rate is 0 percent/);
    cli.execute('ping');
    expect(cli.prompt).toBe('Protocol [ip]: ');
    for (const a of ['', '10.1.0.10', '2', '', '1']) cli.execute(a);
    expect(cli.prompt).toBe('Extended commands [n]: ');
    cli.execute('');
    expect(cli.execute('')).toMatch(/Sending 2, 100-byte ICMP Echos to 10\.1\.0\.10, timeout is 1 seconds:\n!!/);
    expect(pc.arpCache.size).toBeGreaterThan(0);
    const job: ShellJob = cli.start('ping 10.2.0.10');
    job.next();
    expect(job.next().text).toBe('!');
    expect(job.cancel()).toMatch(/Success rate is 100 percent \(1\/1\)/);
    expect(runToEnd(cli.start('traceroute 10.2.0.10'))).toMatch(/ 1 10\.0\.0\.2 \d+ msec/);
  });

  it('counts bytes and rates on interfaces', () => {
    const { net, r1, pc } = wan();
    ios(r1, 'clear counters');
    createShell(pc).execute('ping -n 10 -l 972 10.2.0.10');
    const row = /(\d+) packets input, (\d+) bytes/.exec(ios(r1, 'show interfaces g0/0'))!;
    expect(Number(row[1])).toBeGreaterThanOrEqual(10);
    expect(Number(row[2])).toBeGreaterThanOrEqual(10 * 1000);
    for (let k = 0; k < 31; k++) net.advance(1000);
    expect(ios(r1, 'show interfaces g0/0')).toMatch(/30 second input rate [1-9]\d+ bits\/sec/);
  });

  it('answers from a Linux server in Linux format', () => {
    const { srv } = wan();
    expect(createShell(srv).execute('ping -c 2 10.1.0.10')).toMatch(/PING 10\.1\.0\.10 \(10\.1\.0\.10\) 56\(84\) bytes of data\.\n64 bytes from 10\.1\.0\.10: icmp_seq=1 ttl=126 time=0\.\d+ ms[\s\S]*2 packets transmitted, 2 received, 0% packet loss[\s\S]*rtt min\/avg\/max\/mdev/);
  });
});

describe('logging', () => {
  beforeEach(() => resetMacAllocator());

  it('reports a pulled cable, whatever caused it, on both ends', () => {
    const { net, r1, r2, link } = wan();
    net.disconnect(link);
    net.converge();
    for (const r of [r1, r2]) {
      expect(plainLog(r)).toContain('%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down');
      expect(plainLog(r)).toContain('%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to down');
    }
    expect(ios(r1, 'show logging')).toMatch(/\*Mar {2}1 00:0\d:\d\d\.\d{3}: %LINK-3-UPDOWN: Interface GigabitEthernet0\/1, changed state to down/);
  });

  it('prints new messages on an open console, and on a VTY only after terminal monitor', () => {
    const { net, r1, r2 } = wan();
    ios(r1, 'conf t\nline vty 0 4\nno login\ntransport input telnet\nend');
    const console = new CliSession(r1);
    const vty = new CliSession(r1, { remote: true, privilege: 15 });
    ios(r2, 'conf t\nint g0/1\nshutdown\nend');
    net.converge();
    expect(console.drain()).toContain('%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down');
    expect(console.drain()).toBe('');
    expect(vty.drain()).toBe('');
    vty.execute('terminal monitor');
    ios(r2, 'conf t\nint g0/1\nno shutdown\nend');
    expect(vty.drain()).toContain('changed state to up');
    ios(r1, 'conf t\nno logging console\nend');
    console.drain();
    ios(r2, 'conf t\nint g0/1\nshutdown\nend');
    expect(console.drain()).toBe('');
    expect(plainLog(r1).at(-1)).toContain('changed state to down');
  });

  it('keeps to the buffer level and size, and clears after confirmation', () => {
    const { r1 } = wan();
    ios(r1, 'conf t\nlogging buffered 4096 warnings\nend');
    r1.log.push('%SYS-5-TEST: too detailed', '%SYS-3-TEST: kept');
    expect(plainLog(r1).at(-1)).toBe('%SYS-3-TEST: kept');
    for (let k = 0; k < 200; k++) r1.log.push(`%SYS-3-TEST: message number ${k}`);
    expect(r1.log.join('\n').length).toBeLessThanOrEqual(4096);
    const cli = new CliSession(r1, { loggedIn: true });
    cli.execute('enable');
    cli.execute('clear logging');
    expect(cli.prompt).toBe('Clear logging buffer [confirm]');
    cli.execute('');
    expect(r1.log).toHaveLength(0);
  });

  it('sends syslog packets to a server, filtered by the trap level', () => {
    const { net, r1, srv } = wan();
    ios(r1, 'conf t\nlogging host 10.2.0.10\nlogging trap warnings\nint lo0\nend');
    net.converge();
    expect(srv.syslogMessages).toHaveLength(0);
    r1.log.push('%SYS-3-CPUHOG: a test');
    net.converge();
    expect(srv.syslogMessages.at(-1)).toMatchObject({ from: '10.0.0.1', severity: 3, priority: 187, hostname: 'R1' });
    expect(net.trace.some((e) => e.frame.payload.kind === 'udp' && e.frame.payload.syslog)).toBe(true);
  });

  it('logs the configuring line, logins and ACL entries that ask for it', () => {
    const { net, r1, r2, pc } = wan();
    ios(r1, 'conf t\nip access-list extended GUARD\ndeny icmp any host 10.2.0.10 log\npermit ip any any\nint g0/0\nip access-group GUARD in\nend');
    expect(plainLog(r1).at(-1)).toBe('%SYS-5-CONFIG_I: Configured from console by console');
    createShell(pc).execute('ping -n 3 10.2.0.10');
    const hits = () => plainLog(r1).filter((l) => l.includes('IPACCESSLOGDP'));
    expect(hits()).toEqual(['%SEC-6-IPACCESSLOGDP: list GUARD denied icmp 10.1.0.10 -> 10.2.0.10 (8/0), 1 packet']);
    net.advance(300_000);
    expect(hits()[1]).toMatch(/, 2 packets$/);
    ios(r2, 'conf t\nusername admin secret pw\nline vty 0 4\nlogin local\ntransport input telnet\nexit\nlogin on-failure log\nlogin on-success log\nend');
    const sh = new CliSession(r1);
    for (const l of ['telnet 10.0.0.2', 'admin', 'wrong', 'telnet 10.0.0.2', 'admin', 'pw']) sh.execute(l);
    expect(plainLog(r2).join('\n')).toMatch(/%SEC_LOGIN-4-LOGIN_FAILED: Login failed \[user: admin\] \[Source: 10\.0\.0\.1\][\s\S]*%SEC_LOGIN-5-LOGIN_SUCCESS/);
  });

  it('debugs real packets until undebug all', () => {
    const { r1, r2 } = wan();
    const cli = new CliSession(r2, { loggedIn: true });
    cli.execute('enable');
    expect(cli.execute('debug ip icmp')).toBe('ICMP packet debugging is on');
    ios(r1, 'ping 10.0.0.2');
    expect(cli.drain().match(/ICMP: echo reply sent, src 10\.0\.0\.2, dst 10\.0\.0\.1/g)).toHaveLength(5);
    expect(cli.execute('show debugging')).toContain('ICMP packet debugging is on');
    expect(cli.execute('undebug all')).toBe('All possible debugging has been turned off');
    ios(r1, 'ping 10.0.0.2');
    expect(cli.drain()).toBe('');
  });
});

describe('IOS error messages', () => {
  const at = (cli: CliSession, line: string) => {
    const out = cli.execute(line);
    expect(isCliError(out), `${line} -> ${out}`).toBe(true);
    // The word above which the marker sits, as on screen.
    return `${cli.prompt}${line}`.slice(out.indexOf('^')).split(' ')[0];
  };

  it('puts the marker under the word it stops at', () => {
    const r = new CliSession(new Topology().add(new Router('R1')), { loggedIn: true });
    r.execute('enable');
    expect(at(r, 'show ip rout bogus')).toBe('bogus');
    expect(at(r, 'show bogus')).toBe('bogus');
    expect(at(r, '  show ip bogus')).toBe('bogus');
    r.execute('conf t');
    expect(at(r, 'ip rute 10.0.0.0 255.0.0.0 10.1.1.1')).toBe('rute');
    expect(at(r, 'ip route 10.0.0.300 255.0.0.0 10.1.1.1')).toBe('10.0.0.300');
    expect(at(r, 'do show ip bogus')).toBe('bogus');
    r.execute('interface g0/0');
    expect(at(r, 'ip adress 10.0.0.1 255.255.255.0')).toBe('adress');
    expect(at(r, 'ip address 10.0.0.1 255.255.255')).toBe('255.255.255');
  });

  it('tells incomplete and ambiguous lines apart', () => {
    const r = new CliSession(new Topology().add(new Router('R1')), { loggedIn: true });
    r.execute('enable');
    expect(r.execute('show')).toBe('% Type "show ?" for a list of subcommands');
    expect(r.execute('configure')).not.toBe('');
    r.execute('end');
    expect(r.execute('show ip')).toBe('% Incomplete command.');
    expect(r.execute('c')).toBe('% Ambiguous command:  "c"');
    r.execute('conf t');
    expect(r.execute('hostname')).toBe('% Incomplete command.');
    expect(r.execute('ip route 10.0.0.0')).toBe('% Incomplete command.');
  });

  it('filters show output', () => {
    const s = new CliSession(new Topology().add(new Switch('SW1')), { loggedIn: true });
    s.execute('enable');
    expect(s.execute('show running-config | include ^hostname')).toBe('hostname SW1');
    expect(s.execute('show run | section vty')).toMatch(/^line vty 0 4\n/);
    expect(s.execute('show run | begin line con').split('\n')[0]).toBe('line con 0');
    expect(s.execute('show ip interface brief | count Gigabit')).toBe('Number of lines which match regexp = 8');
    expect(s.execute('show ip interface brief | exclude Gigabit')).toMatch(/^Interface/);
    expect(s.execute('show version |')).toBe('% Incomplete command.');
    expect(s.execute('show run | bogus x')).toContain('^');
    expect(s.execute('show run | ?')).toMatch(/include/);
  });
});
