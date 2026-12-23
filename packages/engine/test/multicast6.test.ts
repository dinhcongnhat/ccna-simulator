import { describe, expect, it } from 'vitest';
import { Pc, Router, Switch, Topology } from '../src/index';
import { embeddedRp } from '../src/services/multicast';
import { PcShell } from '../src/index';
import { roundTrip, settle, show, type } from './kit';

const G = 'ff1e::1:1';
const got = (pc: Pc, g = G) => [...pc.mld.received.values()].filter((r) => r.group === g).at(-1)?.packets ?? 0;
const send = (net: Topology, pc: Pc, g = G) => {
  expect(pc.stream(g, { count: 10 })).toBe(true);
  net.run();
};

/** SRC - R1 - R2 - R3 - SW - A, B. R2 is the rendezvous point; OSPFv3 carries the routes. */
function campus(rp = 'ipv6 pim rp-address 2001:db8:22::2') {
  const net = new Topology();
  const [r1, r2, r3] = ['R1', 'R2', 'R3'].map((n) => net.add(new Router(n, '4ge'))) as [Router, Router, Router];
  const sw = net.add(new Switch('SW1', 8));
  const [src, a, b] = ['SRC', 'A', 'B'].map((n) => net.add(new Pc(n))) as [Pc, Pc, Pc];
  net.connect(src.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r2.iface('g0/2'), r3.iface('g0/2'));
  net.connect(r3.iface('g0/0'), sw.iface('g0/1'));
  net.connect(sw.iface('g0/2'), a.nic);
  net.connect(sw.iface('g0/3'), b.nic);
  const port = (n: string, a6: string) => `interface ${n}\nipv6 address ${a6}\nipv6 ospf 1 area 0\nno shutdown\n`;
  const base = (id: number, ports: string) => `ipv6 unicast-routing\nipv6 multicast-routing\nipv6 router ospf 1\nrouter-id ${id}.${id}.${id}.${id}\n${ports}exit\n${rp}`;
  expect(type(r1, base(1, port('g0/0', '2001:db8:1::1/64') + port('g0/1', '2001:db8:12::1/64')))).toEqual([]);
  expect(type(r2, base(2, port('lo0', '2001:db8:22::2/64') + port('g0/1', '2001:db8:12::2/64') + port('g0/2', '2001:db8:23::2/64')))).toEqual([]);
  expect(type(r3, base(3, port('g0/0', '2001:db8:3::1/64') + port('g0/2', '2001:db8:23::3/64')))).toEqual([]);
  for (const pc of [src, a, b]) {
    pc.nic.ipv6 = { enabled: true, addresses: [], autoconfig: true };
  }
  settle(net, 8, 30_000);
  return { net, r1, r2, r3, sw, src, a, b };
}

describe('IPv6 multicast', () => {
  it('builds a tree with PIM and MLD through a rendezvous point', () => {
    const { net, r1, r2, r3, src, a, b } = campus();
    expect(show(r2, 'show ipv6 pim neighbor').match(/FE80::/g)).toHaveLength(2);
    a.mld.join(a.side6(a.nic), G);
    settle(net, 1, 30_000);
    expect(show(r3, 'show ipv6 mld groups')).toMatch(/FF1E::1:1 +Gi0\/0/);
    expect(show(r2, 'show ipv6 mroute')).toMatch(/\(\*, FF1E::1:1\).*RP 2001:DB8:22::2, flags: S/);
    send(net, src);
    expect(got(a)).toBe(10);
    expect(got(b)).toBe(0);
    expect(show(r3, 'show ipv6 mroute')).toMatch(/\(2001:DB8:1:[^,]*, FF1E::1:1\).*flags: [A-Z]*T/);
    a.mld.leave(a.side6(a.nic), G);
    settle(net, 8, 60_000);
    a.mld.received.clear();
    send(net, src);
    expect(got(a)).toBe(0);
    for (const r of [r1, r2, r3]) roundTrip(r, new Router(r.hostname, '4ge'));
  });

  it('serves one sender only, without a rendezvous point (SSM)', () => {
    const { net, src, a, b, r3 } = campus('ipv6 pim spt-threshold infinity');
    const S = 'ff3e::8';
    const from = src.ipv6.globals(src.nic)[0]!.address;
    a.mld.join(a.side6(a.nic), S, from);
    b.mld.join(b.side6(b.nic), S, '2001:db8:1::999');
    settle(net, 2, 30_000);
    send(net, src, S);
    expect(got(a, S)).toBe(10);
    expect(got(b, S)).toBe(0);
    expect(show(r3, `show ipv6 pim group-map ${S}`)).toContain('SSM');
  });

  it('reads the rendezvous point out of the group, and learns one from a bootstrap router', () => {
    expect(embeddedRp('ff7e:240:2001:db8:22::8')).toBe('2001:db8:22::2');
    const { net, src, a, r2, r3 } = campus('ipv6 pim rp embedded');
    const E = 'ff7e:240:2001:db8:22::8';
    a.mld.join(a.side6(a.nic), E);
    settle(net, 1, 30_000);
    expect(show(r3, `show ipv6 pim group-map ${E}`)).toMatch(/RP: 2001:DB8:22::2[^]*Embedded/);
    send(net, src, E);
    expect(got(a, E)).toBe(10);
    expect(type(r2, 'ipv6 pim bsr candidate bsr 2001:db8:22::2\nipv6 pim bsr candidate rp 2001:db8:22::2 priority 5')).toEqual([]);
    settle(net, 3, 30_000);
    expect(show(r3, 'show ipv6 pim group-map')).toMatch(/FF00::\/8[^]*BSR From: 2001:DB8:22::2/);
    a.mld.join(a.side6(a.nic), G);
    settle(net, 1, 30_000);
    send(net, src);
    expect(got(a)).toBe(10);
  });

  it('answers pings to a joined group, and MLD snooping keeps the stream off other ports', () => {
    const { net, r3, sw, src, a, b } = campus();
    expect(type(sw, 'ipv6 mld snooping')).toEqual([]);
    settle(net, 2, 30_000);
    expect(new PcShell(a).execute(`mcast join ${G}`)).toContain('Listening');
    settle(net, 1, 30_000);
    expect(show(sw, 'show ipv6 mld snooping address')).toMatch(/FF1E::1:1 +mld +v2 +Gi0\/2/);
    expect(show(sw, 'show ipv6 mld snooping mrouter')).toContain('Gi0/1(dynamic)');
    const before = b.nic.counters.in;
    send(net, src);
    expect(got(a)).toBe(10);
    expect(b.nic.counters.in - before).toBeLessThan(5);
    expect(new PcShell(a).execute('mcast show')).toMatch(/ff1e::1:1.* 10 /);
    roundTrip(sw, new Switch('SW1', 8));
    expect(type(r3, `interface g0/0\nipv6 mld join-group ${G}`)).toEqual([]);
    const ping = src.ipv6.ping(G, 2);
    net.run();
    expect(ping.some((x) => x.success)).toBe(true);
  });
});
