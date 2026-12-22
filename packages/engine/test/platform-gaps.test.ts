import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, runningConfig, Switch, Topology } from '../src';
import { ios, plainLog } from './helpers';

describe('duplex', () => {
  function pair(speedAndDuplex: string) {
    const net = new Topology();
    const sw = net.add(new Switch('SW1'));
    const r = net.add(new Router('R1'));
    net.connect(sw.iface('g0/1'), r.iface('g0/0'));
    ios(r, 'conf t\nint g0/0\nip address 10.0.0.1 255.255.255.0\nno shut');
    ios(sw, `conf t\nint vlan 1\nip address 10.0.0.2 255.255.255.0\nno shut\nint g0/1\n${speedAndDuplex}`);
    return { net, sw, r };
  }
  const lossOf = (t: ReturnType<typeof pair>, count: number) => {
    const p = t.r.ping('10.0.0.2', count);
    t.net.run();
    return p.filter((x) => !x.success).length;
  };

  it('finds a mismatch when only one end is fixed, and loses packets to late collisions', () => {
    const t = pair('speed 100\nduplex full');
    expect(plainLog(t.r).join('\n')).toContain('%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on GigabitEthernet0/0 (not full duplex), with SW1 GigabitEthernet0/1 (full duplex).');
    expect(ios(t.r, 'show interfaces g0/0')).toContain('Half Duplex');
    expect(ios(t.sw, 'show interfaces status')).toMatch(/Gi0\/1\s+connected\s+1\s+full\s+100/);
    expect(lossOf(t, 100)).toBeGreaterThan(5);
    expect(ios(t.r, 'show interfaces g0/0')).toMatch(/[1-9]\d* late collision/);
    // Fixing the router the same way mends it.
    ios(t.r, 'conf t\nint g0/0\nspeed 100\nduplex full');
    lossOf(t, 2);
    expect(lossOf(t, 100)).toBe(0);
    expect(runningConfig(t.sw)).toContain(' speed 100\n duplex full');
  });

  it('refuses half duplex at gigabit speed, and negotiates half when one end offers no more', () => {
    const t = pair('duplex auto');
    expect(ios(t.sw, 'conf t\nint g0/1\nduplex half')).toContain('Duplex will not be set until speed is set');
    expect(ios(t.sw, 'show interfaces status')).toMatch(/Gi0\/1\s+connected\s+1\s+a-full\s+a-1000/);
    ios(t.sw, 'conf t\nint g0/1\nspeed 10\nduplex half');
    expect(ios(t.r, 'show interfaces g0/0')).toContain('Half Duplex');
    lossOf(t, 2);
    expect(lossOf(t, 50)).toBe(0);
  });
});

describe('platform commands', () => {
  it('keeps EXEC and configuration commands in separate histories', () => {
    const net = new Topology();
    const cli = new CliSession(net.add(new Router('R1')), { loggedIn: true });
    for (const line of ['enable', 'show clock', 'configure terminal', 'interface g0/0', 'shutdown', 'end']) cli.execute(line);
    const shown = cli.execute('show history');
    expect(shown).toContain('show clock');
    expect(shown).not.toContain('interface g0/0');
    cli.execute('configure terminal');
    expect(cli.history).toEqual(['interface g0/0', 'shutdown', 'end']);
  });

  it('measures CPU load from forwarded traffic and keeps its history', () => {
    const net = new Topology();
    const r = net.add(new Router('R1'));
    const [a, b] = ['A', 'B'].map((h) => net.add(new Pc(h))) as [Pc, Pc];
    net.connect(a.nic, r.iface('g0/0'));
    net.connect(b.nic, r.iface('g0/1'));
    ios(r, 'conf t\nint g0/0\nip address 10.0.0.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.1.1 255.255.255.0\nno shut');
    a.configure('10.0.0.10', 24, '10.0.0.1');
    b.configure('10.0.1.10', 24, '10.0.1.1');
    net.advance(10_000);
    expect(ios(r, 'show processes cpu')).toContain('CPU utilization for five seconds: 1%/0%');
    for (let k = 0; k < 40; k++) a.ping('10.0.1.10', 100);
    net.run();
    net.advance(1000);
    expect(Math.max(...r.cpu.seconds)).toBeGreaterThan(5);
    const out = ios(r, 'show processes cpu history');
    expect(out).toContain('CPU% per second (last 60 seconds)');
    expect(out).toContain('CPU% per hour (last 72 hours)');
    expect(ios(r, 'show environment')).toMatch(/Hotspot Temperature Value: \d\d Degree Celsius\nTemperature State: (GREEN|YELLOW)/);
  });
});
