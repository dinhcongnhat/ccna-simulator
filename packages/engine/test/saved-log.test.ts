import { describe, expect, it } from 'vitest';
import { CliSession, LabRun, Router, Topology } from '../src';

describe('what a saved lab and NTP show', () => {
  it('puts the saved log lines back after the lab is built, and nothing else', () => {
    const lines = ['*Mar  1 00:00:05.000: %SYS-5-CONFIG_I: Configured from console by console', '*Mar  1 00:01:07.000: %LINK-3-UPDOWN: Interface GigabitEthernet0/0, changed state to up'];
    const run = new LabRun({ id: 'x', title: 'x', topology: { devices: [{ hostname: 'R1', kind: 'router', at: [0, 0], config: 'configure terminal\ninterface g0/0\nno shutdown\nend', log: lines }], links: [] }, tasks: [] } as never);
    const r1 = run.device('R1') as Router;
    expect(r1.syslog.saved()).toEqual(lines);
    const cli = new CliSession(r1, { loggedIn: true, privilege: 15 });
    expect(cli.execute('show logging')).toContain(lines[1]);
  });

  it('shows the details of an NTP association', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Router('A')), net.add(new Router('B'))];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    const on = (d: Router, ...lines: string[]) => {
      const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
      return lines.map((l) => cli.execute(l)).at(-1)!;
    };
    on(a, 'conf t', 'int g0/0', 'ip address 10.0.0.1 255.255.255.0', 'no shut', 'exit', 'ntp master 3');
    on(b, 'conf t', 'int g0/0', 'ip address 10.0.0.2 255.255.255.0', 'no shut', 'exit', 'ntp server 10.0.0.1');
    for (let k = 0; k < 200; k++) net.advance(1000);
    const out = on(b, 'show ntp associations detail');
    expect(out).toMatch(/^10\.0\.0\.1 configured/);
    expect(out).toMatch(/stratum 3/);
  });
});
