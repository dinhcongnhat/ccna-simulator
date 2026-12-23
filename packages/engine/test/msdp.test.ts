import { describe, expect, it } from 'vitest';
import { Pc, Router, Topology } from '../src/index';
import { roundTrip, settle, show, type } from './kit';

const G = '239.1.1.1';
const got = (pc: Pc) => [...pc.igmp.received.values()].filter((r) => r.group === G).at(-1)?.packets ?? 0;
const send = (net: Topology, pc: Pc, count = 10) => {
  pc.stream(G, { count });
  net.run();
};

/** SRC - R1 - R2 - A: two domains, each router its own rendezvous point, BGP and OSPF for unicast. */
function domains(rp: [string, string], extra: [string, string]) {
  const net = new Topology();
  const [r1, r2] = ['R1', 'R2'].map((n) => net.add(new Router(n, '4ge'))) as [Router, Router];
  const [src, a] = ['SRC', 'A'].map((n) => net.add(new Pc(n))) as [Pc, Pc];
  net.connect(src.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r2.iface('g0/0'), a.nic);
  const base = (r: Router, n: number, lan: string) => type(r, `ip multicast-routing
    interface lo0\nip address ${n}.${n}.${n}.${n} 255.255.255.255\nip pim sparse-mode
    interface g0/0\nip address ${lan} 255.255.255.0\nip pim sparse-mode\nno shutdown
    interface g0/1\nip address 10.12.0.${n} 255.255.255.0\nip pim sparse-mode\nno shutdown
    router ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0\nexit
    ip pim rp-address ${rp[n - 1]}\n${extra[n - 1]}`);
  expect(base(r1, 1, '10.1.0.1')).toEqual([]);
  expect(base(r2, 2, '10.2.0.1')).toEqual([]);
  src.configure('10.1.0.10', 24, '10.1.0.1');
  a.configure('10.2.0.10', 24, '10.2.0.1');
  settle(net, 8, 30_000);
  return { net, r1, r2, src, a };
}

describe('MSDP', () => {
  it('carries a source to the rendezvous point of another domain', () => {
    const { net, r1, r2, src, a } = domains(['1.1.1.1', '2.2.2.2'], ['ip msdp peer 2.2.2.2 connect-source lo0 remote-as 65002', 'ip msdp peer 1.1.1.1 connect-source lo0']);
    expect(show(r1, 'show ip msdp summary')).toMatch(/2\.2\.2\.2 +65002 +Up/);
    a.igmp.join(a.nic, G);
    settle(net, 1, 30_000);
    send(net, src, 5);
    settle(net, 1, 30_000);
    expect(show(r2, 'show ip msdp sa-cache')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\), RP 1\.1\.1\.1/);
    expect(show(r2, 'show ip mroute')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*flags: [A-Z]*M/);
    expect(show(r1, 'show ip mroute')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*flags: [A-Z]*A/);
    send(net, src);
    expect(got(a)).toBe(10);
    // Refused at the door: the stream stops.
    expect(type(r2, 'ip msdp sa-filter in 1.1.1.1')).toEqual([]);
    expect(show(r2, 'show ip msdp sa-cache')).toContain('0 entries');
    type(r2, 'no ip msdp sa-filter in 1.1.1.1\nip msdp shutdown 1.1.1.1');
    settle(net, 2, 30_000);
    expect(show(r1, 'show ip msdp peer 2.2.2.2')).not.toContain('State: Up');
    roundTrip(r1, new Router('R1', '4ge'));
    roundTrip(r2, new Router('R2', '4ge'));
  });

  it('makes Anycast RP work: one address, two rendezvous points', () => {
    const lo1 = 'interface lo1\nip address 9.9.9.9 255.255.255.255\nip pim sparse-mode\nexit\nip msdp originator-id lo0\n';
    const { net, r1, r2, src, a } = domains(['9.9.9.9', '9.9.9.9'], [`${lo1}ip msdp peer 2.2.2.2 connect-source lo0`, `${lo1}ip msdp peer 1.1.1.1 connect-source lo0`]);
    a.igmp.join(a.nic, G);
    settle(net, 1, 30_000);
    send(net, src, 5);
    settle(net, 1, 30_000);
    expect(show(r2, 'show ip msdp sa-cache')).toMatch(/RP 1\.1\.1\.1/);
    send(net, src);
    expect(got(a)).toBe(10);
    // Without MSDP the two know nothing of each other.
    type(r1, 'no ip msdp peer 2.2.2.2');
    type(r2, 'no ip msdp peer 1.1.1.1');
    settle(net, 10, 60_000);
    const before = got(a);
    send(net, src);
    expect(got(a) === before || got(a) === 0).toBe(true);
  });
});
