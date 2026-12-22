import { describe, expect, it } from 'vitest';
import { CliSession, MAX_IN_FLIGHT, Pc, Switch, Topology } from '../src';

/** Three switches in a ring, with a PC on two of them. */
function ring() {
  const net = new Topology();
  const [a, b, c] = ['SW1', 'SW2', 'SW3'].map((n) => net.add(new Switch(n))) as [Switch, Switch, Switch];
  net.connect(a.iface('g0/1'), b.iface('g0/1'));
  net.connect(b.iface('g0/2'), c.iface('g0/2'));
  net.connect(c.iface('g0/3'), a.iface('g0/3'));
  const [one, two] = [net.add(new Pc('A')), net.add(new Pc('B'))];
  net.connect(one.nic, a.iface('g0/5'));
  net.connect(two.nic, c.iface('g0/5'));
  one.configure('10.0.0.1', 24);
  two.configure('10.0.0.2', 24);
  const all = (line: string) => {
    for (const s of [a, b, c]) {
      const cli = new CliSession(s, { loggedIn: true, privilege: 15 });
      cli.execute('configure terminal');
      expect(cli.execute(line)).not.toMatch(/^%/);
    }
  };
  const ping = () => {
    const r = one.ping('10.0.0.2', 4);
    net.run();
    return r.filter((x) => x.success).length;
  };
  return { net, a, one, all, ping };
}

describe('rings of switches', () => {
  it('blocks a port before the first frame passes, so starting up is quiet', () => {
    const { net, one, ping } = ring();
    // Traffic that was already waiting when the switches started.
    one.ping('10.0.0.2', 1);
    net.converge();
    expect(net.scheduler.pending).toBe(0);
    expect(net.trace.length).toBeLessThan(400);
    expect(ping()).toBe(4);
  });

  it('a loop without spanning tree storms, is reported, stays bounded and ends when spanning tree is back', () => {
    const { net, a, all, ping } = ring();
    net.converge();
    all('no spanning-tree vlan 1');
    ping();
    for (let k = 0; k < 3; k++) net.advance(1000);
    // Nobody sends any more, yet the same few frames keep the links busy for as long as the loop is there.
    const seen = () => a.iface('g0/1').counters.in;
    const before = seen();
    net.advance(1000);
    expect(seen() - before).toBeGreaterThan(5000);
    expect(net.scheduler.pending).toBeGreaterThan(10);
    expect(net.scheduler.pending).toBeLessThanOrEqual(MAX_IN_FLIGHT + 10);
    expect(a.log.join('\n')).toMatch(/%SW_MATM-4-MACFLAP_NOTIF: Host [\da-f.]+ in vlan 1 is flapping between port Gi0\/\d and port Gi0\/\d/);
    all('spanning-tree vlan 1');
    net.converge();
    net.advance(1000);
    expect(net.scheduler.pending).toBe(0);
    expect(ping()).toBe(4);
  });
});
