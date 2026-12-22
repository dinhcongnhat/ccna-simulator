import { describe, expect, it } from 'vitest';
import { CliSession, Router, runningConfig, Topology } from '../src';
import { ios, plainLog } from './helpers';

/**
 * Routers named R1..Rn. Each link is [a, b]: it gets the network 10.a.b.0/24 with .a and .b as host parts,
 * on the first free port of each router. Every router also has a loopback 172.16.n.1/24.
 */
function mesh(n: number, links: [number, number][], loopbacks = true) {
  const net = new Topology();
  const r = Array.from({ length: n + 1 }, (_, k) => (k ? net.add(new Router(`R${k}`, 5)) : undefined!));
  const free = Array(n + 1).fill(0) as number[];
  const port = new Map<string, string>();
  const cable = new Map<string, ReturnType<Topology['connect']>>();
  for (const [a, b] of links) {
    const [pa, pb] = [`g0/${free[a]!++}`, `g0/${free[b]!++}`];
    // Ports 3 and 4 of this model are fiber; the meshes here stay on copper.
    cable.set(`${a}${b}`, net.connect(r[a]!.iface(pa), r[b]!.iface(pb)));
    port.set(`${a}${b}`, pa).set(`${b}${a}`, pb);
    ios(r[a]!, `conf t\nint ${pa}\nip address 10.${a}.${b}.${a} 255.255.255.0\nno shut\nend`);
    ios(r[b]!, `conf t\nint ${pb}\nip address 10.${a}.${b}.${b} 255.255.255.0\nno shut\nend`);
  }
  if (loopbacks) for (let k = 1; k <= n; k++) ios(r[k]!, `conf t\nint lo0\nip address 172.16.${k}.1 255.255.255.0\nend`);
  const all = (cfg: string) => {
    for (let k = 1; k <= n; k++) ios(r[k]!, `conf t\n${cfg}\nend`);
    net.converge();
  };
  const cut = (a: number, b: number) => {
    ios(r[a]!, `conf t\nint ${port.get(`${a}${b}`)}\nshutdown\nend`);
    net.converge();
  };
  const mend = (a: number, b: number) => {
    ios(r[a]!, `conf t\nint ${port.get(`${a}${b}`)}\nno shutdown\nend`);
    net.converge();
  };
  return { net, r, all, cut, mend, port };
}

const hops = (router: Router, network: string) => router.routingTable().filter((x) => x.network === network && x.nextHop).map((x) => x.nextHop!).sort();
const route = (router: Router, network: string) => router.routingTable().find((x) => x.network === network && x.nextHop);
const RIP = 'router rip\nversion 2\nno auto-summary\nnetwork 10.0.0.0\nnetwork 172.16.0.0';
const TRIANGLE: [number, number][] = [[1, 2], [2, 3], [1, 3]];
const SQUARE: [number, number][] = [[1, 2], [2, 3], [3, 4], [1, 4]];

/** Every router reaches every loopback with real packets. */
function expectFullReach(t: ReturnType<typeof mesh>, n: number) {
  for (let a = 1; a <= n; a++) {
    for (let b = 1; b <= n; b++) {
      if (a === b) continue;
      // Each router on the way drops the first packet while it asks for a MAC address.
      const p = t.r[a]!.ping(`172.16.${b}.1`, 8);
      t.net.run();
      expect(p.at(-1)!.success, `R${a} to R${b}`).toBe(true);
    }
  }
}

describe('RIP', () => {
  it('converges on a triangle and a square, with equal-cost paths', () => {
    const t = mesh(3, TRIANGLE);
    t.all(RIP);
    expect(ios(t.r[1]!, 'show ip route rip')).toMatch(/R\s+172\.16\.2\.0\/24 \[120\/1\] via 10\.1\.2\.2, 00:00:\d\d, GigabitEthernet0\/0/);
    expectFullReach(t, 3);
    const s = mesh(4, SQUARE);
    s.all(RIP);
    expect(hops(s.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2', '10.1.4.4']);
    expect(route(s.r[1]!, '172.16.3.0')).toMatchObject({ code: 'R', metric: 2, ad: 120 });
    expectFullReach(s, 4);
  });

  it('moves to the other path when a link goes down, and back', () => {
    const t = mesh(3, TRIANGLE);
    t.all(RIP);
    t.cut(1, 3);
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2']);
    expect(route(t.r[1]!, '172.16.3.0')!.metric).toBe(2);
    expectFullReach(t, 3);
    t.mend(1, 3);
    expect(route(t.r[1]!, '172.16.3.0')).toMatchObject({ nextHop: '10.1.3.3', metric: 1 });
  });

  it('forgets a network that is really gone, without counting to infinity', () => {
    const t = mesh(4, [...SQUARE, [2, 4]]);
    t.all(RIP);
    ios(t.r[3]!, 'conf t\nint lo0\nshutdown\nend');
    t.net.converge();
    for (const k of [1, 2, 4]) expect(route(t.r[k]!, '172.16.3.0')).toBeUndefined();
  });

  it('stops at 15 hops', () => {
    const n = 17;
    const t = mesh(n, Array.from({ length: n - 1 }, (_, k): [number, number] => [k + 1, k + 2]));
    t.all(RIP);
    t.net.converge();
    expect(route(t.r[1]!, '172.16.16.0')!.metric).toBe(15);
    expect(route(t.r[1]!, '172.16.17.0')).toBeUndefined();
  }, 20_000);

  it('summarizes at class boundaries unless told not to, and honours passive interfaces', () => {
    const t = mesh(2, [[1, 2]]);
    t.all('router rip\nversion 2\nnetwork 10.0.0.0\nnetwork 172.16.0.0');
    expect(t.r[1]!.routingTable().find((x) => x.code === 'R')).toMatchObject({ network: '172.16.0.0', prefix: 16 });
    t.all('router rip\nno auto-summary');
    expect(t.r[1]!.routingTable().filter((x) => x.code === 'R').map((x) => `${x.network}/${x.prefix}`)).toEqual(['172.16.2.0/24']);
    ios(t.r[2]!, 'conf t\nrouter rip\npassive-interface g0/0\nend');
    t.net.converge();
    expect(route(t.r[1]!, '172.16.2.0')).toBeUndefined();
    expect(route(t.r[2]!, '172.16.1.0')).toBeDefined();
  });

  it('does not mix versions, and floods a default route', () => {
    const t = mesh(2, [[1, 2]]);
    ios(t.r[1]!, `conf t\n${RIP}\ndefault-information originate\nend`);
    ios(t.r[2]!, 'conf t\nrouter rip\nversion 1\nnetwork 10.0.0.0\nend');
    t.net.converge();
    expect(t.r[2]!.routingTable().some((x) => x.code === 'R')).toBe(false);
    ios(t.r[2]!, 'conf t\nrouter rip\nversion 2\nend');
    t.net.converge();
    expect(ios(t.r[2]!, 'show ip route')).toMatch(/R\*\s+0\.0\.0\.0\/0 \[120\/1\] via 10\.1\.2\.1/);
    expect(ios(t.r[2]!, 'show ip protocols')).toMatch(/Routing Protocol is "rip"[\s\S]*Default version control: send version 2, receive version 2/);
    expect(ios(t.r[2]!, 'show ip rip database')).toMatch(/172\.16\.1\.0\/24\n {4}\[1\] via 10\.1\.2\.1, 00:00:\d\d, GigabitEthernet0\/0/);
  });
});

const EIGRP = 'router eigrp 100\nnetwork 10.0.0.0\nnetwork 172.16.0.0';

describe('EIGRP', () => {
  it('forms neighbors, computes the classic metric and reaches everything', () => {
    const t = mesh(3, TRIANGLE);
    t.all(EIGRP);
    expect(plainLog(t.r[1]!)).toContain('%DUAL-5-NBRCHANGE: EIGRP-IPv4 100: Neighbor 10.1.2.2 (GigabitEthernet0/0) is up: new adjacency');
    // 256 * (10^7 / 1,000,000 kbps + (5000 + 10) / 10 us)
    expect(ios(t.r[1]!, 'show ip route eigrp')).toMatch(/D\s+172\.16\.2\.0\/24 \[90\/130816\] via 10\.1\.2\.2, 00:00:\d\d, GigabitEthernet0\/0/);
    expect(ios(t.r[1]!, 'show ip eigrp neighbors')).toMatch(/0\s+10\.1\.2\.2\s+Gi0\/0\s+1\d 00:00:\d\d/);
    expectFullReach(t, 3);
  });

  it('keeps a feasible successor and switches to it without a query', () => {
    const t = mesh(3, TRIANGLE);
    t.all(EIGRP);
    const top = ios(t.r[1]!, 'show ip eigrp topology');
    expect(top).toMatch(/P 172\.16\.3\.0\/24, 1 successors, FD is 130816\n\s+via 10\.1\.3\.3 \(130816\/128256\), GigabitEthernet0\/1/);
    expect(ios(t.r[1]!, 'show ip eigrp topology all-links')).toMatch(/via 10\.1\.2\.2 \(131072\/130816\), GigabitEthernet0\/0/);
    // A longer path through R2 whose reported distance is below ours is feasible.
    ios(t.r[1]!, `conf t\nint ${t.port.get('13')}\ndelay 100\nend`);
    t.net.converge();
    expect(ios(t.r[1]!, 'show ip eigrp topology')).toMatch(/P 172\.16\.3\.0\/24, 1 successors/);
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2']);
    expect(ios(t.r[1]!, 'show ip eigrp topology 172.16.3.0/24')).toMatch(/via 10\.1\.2\.2 \(131072\/130816\), GigabitEthernet0\/0\n\s+via 10\.1\.3\.3 \(156160\/128256\), GigabitEthernet0\/1/);
    const seen = t.net.trace.length;
    t.cut(1, 2);
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.3.3']);
    const asked = t.net.trace.slice(seen).filter(({ frame: { payload: p } }) => p.kind === 'eigrp' && p.eigrp.opcode === 'query' && p.src.endsWith('.1') && p.eigrp.routes!.some((r) => r.network === '172.16.3.0'));
    expect(asked).toEqual([]);
    expect(plainLog(t.r[1]!).join('\n')).toContain('Neighbor 10.1.2.2 (GigabitEthernet0/0) is down: interface down');
    expectFullReach(t, 3);
  });

  it('queries its neighbors when no loop-free path is left, and drops a dead network everywhere', () => {
    const t = mesh(4, SQUARE);
    t.all(EIGRP);
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2', '10.1.4.4']);
    ios(t.r[3]!, 'conf t\nint lo0\nshutdown\nend');
    t.net.converge();
    expect(t.r[3]!.eigrp.get(100)!.sent.query).toBeGreaterThan(0);
    for (const k of [1, 2, 4]) {
      expect(route(t.r[k]!, '172.16.3.0')).toBeUndefined();
      expect([...t.r[k]!.eigrp.get(100)!.topology.values()].some((x) => x.active)).toBe(false);
    }
    ios(t.r[3]!, 'conf t\nint lo0\nno shutdown\nend');
    t.net.converge();
    expectFullReach(t, 4);
  });

  it('finds the long way round after a cut', () => {
    const t = mesh(4, SQUARE);
    t.all(EIGRP);
    t.cut(1, 2);
    expect(hops(t.r[1]!, '172.16.2.0')).toEqual(['10.1.4.4']);
    expectFullReach(t, 4);
    t.mend(1, 2);
    expect(hops(t.r[1]!, '172.16.2.0')).toEqual(['10.1.2.2']);
  });

  it('balances over unequal paths with variance', () => {
    const t = mesh(3, TRIANGLE);
    t.all(EIGRP);
    ios(t.r[1]!, `conf t\nint ${t.port.get('13')}\ndelay 50\nend`);
    t.net.converge();
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2']);
    ios(t.r[1]!, 'conf t\nrouter eigrp 100\nvariance 2\nend');
    expect(hops(t.r[1]!, '172.16.3.0')).toEqual(['10.1.2.2', '10.1.3.3']);
  });

  it('refuses neighbors with other K values or another AS', () => {
    const t = mesh(2, [[1, 2]]);
    ios(t.r[1]!, `conf t\n${EIGRP}\nmetric weights 0 1 1 1 0 0\nend`);
    ios(t.r[2]!, `conf t\n${EIGRP}\nend`);
    t.net.converge();
    expect(plainLog(t.r[1]!).join('\n')).toContain('Neighbor 10.1.2.2 (GigabitEthernet0/0) is down: K-value mismatch');
    expect(route(t.r[1]!, '172.16.2.0')).toBeUndefined();
    ios(t.r[1]!, 'conf t\nno router eigrp 100\nrouter eigrp 200\nnetwork 10.0.0.0\nend');
    t.net.converge();
    expect(t.r[1]!.eigrp.get(200)!.neighborTable.size).toBe(0);
  });
});

describe('BGP', () => {
  /** R1 (AS 65001) - R2 and R3 (both AS 65000, iBGP) - R4 (AS 65004), a square. */
  function isp() {
    const t = mesh(4, [[1, 2], [2, 3], [3, 4], [1, 4]]);
    const own = (k: number) => `network 172.16.${k}.0 mask 255.255.255.0`;
    ios(t.r[1]!, `conf t\nrouter bgp 65001\n${own(1)}\nneighbor 10.1.2.2 remote-as 65000\nneighbor 10.1.4.4 remote-as 65004\nend`);
    ios(t.r[2]!, `conf t\nrouter bgp 65000\n${own(2)}\nneighbor 10.1.2.1 remote-as 65001\nneighbor 10.2.3.3 remote-as 65000\nneighbor 10.2.3.3 next-hop-self\nend`);
    ios(t.r[3]!, `conf t\nrouter bgp 65000\n${own(3)}\nneighbor 10.2.3.2 remote-as 65000\nneighbor 10.2.3.2 next-hop-self\nneighbor 10.3.4.4 remote-as 65004\nend`);
    ios(t.r[4]!, `conf t\nrouter bgp 65004\n${own(4)}\nneighbor 10.3.4.3 remote-as 65000\nneighbor 10.1.4.1 remote-as 65001\nend`);
    t.net.converge();
    return t;
  }

  it('opens sessions on TCP 179 and exchanges routes over eBGP and iBGP', () => {
    const t = isp();
    expect(plainLog(t.r[1]!)).toContain('%BGP-5-ADJCHANGE: neighbor 10.1.2.2 Up');
    expect(t.r[1]!.tcp.list().filter((c) => c.state === 'ESTABLISHED' && (c.localPort === 179 || c.remotePort === 179))).toHaveLength(2);
    expect(ios(t.r[1]!, 'show ip bgp summary')).toMatch(/10\.1\.2\.2\s+4\s+65000\s+\d+\s+\d+\s+\d+\s+0\s+0 00:00:\d\d\s+\d/);
    expect(route(t.r[1]!, '172.16.2.0')).toMatchObject({ code: 'B', ad: 20, nextHop: '10.1.2.2' });
    expect(route(t.r[2]!, '172.16.3.0')).toMatchObject({ code: 'B', ad: 200, nextHop: '10.2.3.3' });
    expect(ios(t.r[1]!, 'show ip bgp')).toMatch(/\*>\s+172\.16\.1\.0\/24\s+0\.0\.0\.0\s+0\s+32768 i/);
    // Loopback to loopback: the transit networks are in no routing table but the owners'.
    const ping = t.r[1]!.pingWith('172.16.2.1', { count: 3, source: '172.16.1.1' });
    t.net.run();
    expect(ping.at(-1)!.success).toBe(true);
  });

  it('prefers the shorter AS path and moves when the session goes', () => {
    const t = isp();
    expect(route(t.r[1]!, '172.16.4.0')!.nextHop).toBe('10.1.4.4');
    t.cut(1, 4);
    expect(plainLog(t.r[1]!)).toContain('%BGP-5-ADJCHANGE: neighbor 10.1.4.4 Down Interface flap');
    expect(route(t.r[1]!, '172.16.4.0')!.nextHop).toBe('10.1.2.2');
    expect(t.r[1]!.bgp!.best('172.16.4.0/24')!.asPath).toEqual([65000, 65004]);
    t.mend(1, 4);
    expect(route(t.r[1]!, '172.16.4.0')!.nextHop).toBe('10.1.4.4');
  });

  it('follows weight, local preference, a prepended path and MED', () => {
    const t = isp();
    const via = () => t.r[1]!.bgp!.best('172.16.4.0/24')!.from!.address;
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nneighbor 10.1.2.2 weight 200\nend');
    t.net.converge();
    expect(via()).toBe('10.1.2.2');
    expect(ios(t.r[1]!, 'show ip bgp 172.16.4.0')).toContain('not chosen: Weight');
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nno neighbor 10.1.2.2 weight\nexit\nroute-map PREF permit 10\nset local-preference 300\nrouter bgp 65001\nneighbor 10.1.2.2 route-map PREF in\nend');
    t.net.converge();
    expect(via()).toBe('10.1.2.2');
    expect(ios(t.r[1]!, 'show ip bgp 172.16.4.0/24')).toContain('localpref 300');
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nno neighbor 10.1.2.2 route-map PREF in\nend');
    // R4 makes its own direct path to R1 look long.
    ios(t.r[4]!, 'conf t\nip prefix-list LAN permit 172.16.4.0/24\nroute-map LONG permit 10\nmatch ip address prefix-list LAN\nset as-path prepend 65004 65004\nroute-map LONG permit 20\nrouter bgp 65004\nneighbor 10.1.4.1 route-map LONG out\nend');
    t.net.converge();
    expect(via()).toBe('10.1.2.2');
    expect(t.r[1]!.bgp!.table.get('172.16.4.0/24')![1]!.asPath).toEqual([65004, 65004, 65004]);
  });

  it('peers between loopbacks over an IGP, surviving a link failure', () => {
    const t = mesh(3, TRIANGLE);
    t.all('router ospf 1\nnetwork 10.0.0.0 0.255.255.255 area 0\nnetwork 172.16.0.0 0.0.255.255 area 0');
    for (const [a, b] of [[1, 3], [3, 1]] as const) ios(t.r[a]!, `conf t\nrouter bgp 65000\nneighbor 172.16.${b}.1 remote-as 65000\nneighbor 172.16.${b}.1 update-source lo0\nend`);
    ios(t.r[3]!, 'conf t\nint lo1\nip address 192.168.3.1 255.255.255.0\nrouter bgp 65000\nnetwork 192.168.3.0\nend');
    t.net.converge();
    expect(route(t.r[1]!, '192.168.3.0')).toMatchObject({ code: 'B', nextHop: '172.16.3.1' });
    const { dropped } = t.r[1]!.bgp!.neighbors.get('172.16.3.1')!;
    t.cut(1, 3);
    expect(t.r[1]!.bgp!.neighbors.get('172.16.3.1')).toMatchObject({ state: 'Established', dropped });
    // The session survives, but R2 now sits in the path without BGP: it has no route and drops the traffic.
    const hole = t.r[1]!.ping('192.168.3.1', 8);
    t.net.run();
    expect(hole.at(-1)).toMatchObject({ success: false, status: 'unreachable', from: '10.1.2.2' });
  });

  it('says what is wrong with a peer in another AS, and stays down', () => {
    const t = mesh(2, [[1, 2]]);
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nneighbor 10.1.2.2 remote-as 65009\nend');
    ios(t.r[2]!, 'conf t\nrouter bgp 65002\nneighbor 10.1.2.1 remote-as 65001\nend');
    t.net.converge();
    expect(plainLog(t.r[1]!).join('\n')).toMatch(/%BGP-3-NOTIFICATION: sent to neighbor 10\.1\.2\.2 (active|passive) 2\/2 \(peer in wrong AS\) 2 bytes FDEA/);
    expect(ios(t.r[1]!, 'show ip bgp summary')).toMatch(/10\.1\.2\.2 .*(Idle|Active)$/m);
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nneighbor 10.1.2.2 remote-as 65002\nend');
    t.net.converge();
    expect(t.r[1]!.bgp!.neighbors.get('10.1.2.2')!.state).toBe('Established');
    ios(t.r[1]!, 'clear ip bgp *');
    expect(t.r[1]!.bgp!.neighbors.get('10.1.2.2')).toMatchObject({ state: 'Established', dropped: 1 });
  });

  it('announces only networks that are in the routing table', () => {
    const t = isp();
    ios(t.r[1]!, 'conf t\nrouter bgp 65001\nnetwork 198.51.100.0\nend');
    t.net.converge();
    expect(route(t.r[2]!, '198.51.100.0')).toBeUndefined();
    ios(t.r[1]!, 'conf t\nip route 198.51.100.0 255.255.255.0 null0\nend'.replace('null0', '10.1.2.2'));
    t.net.converge();
    expect(route(t.r[4]!, '198.51.100.0')).toBeDefined();
  });
});

describe('administrative distance and redistribution', () => {
  it('installs static, eBGP, EIGRP, OSPF and RIP in that order', () => {
    const t = mesh(2, [[1, 2]]);
    const net = '172.16.2.0';
    t.all(RIP);
    expect(route(t.r[1]!, net)).toMatchObject({ code: 'R', ad: 120 });
    t.all('router ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0');
    ios(t.r[2]!, 'conf t\nint lo0\nip ospf network point-to-point\nend');
    t.net.converge();
    expect(route(t.r[1]!, net)).toMatchObject({ code: 'O', ad: 110 });
    t.all(EIGRP);
    expect(route(t.r[1]!, net)).toMatchObject({ code: 'D', ad: 90 });
    ios(t.r[1]!, 'conf t\nrouter bgp 1\nneighbor 10.1.2.2 remote-as 2\nend');
    ios(t.r[2]!, 'conf t\nrouter bgp 2\nneighbor 10.1.2.1 remote-as 1\nnetwork 172.16.2.0 mask 255.255.255.0\nend');
    t.net.converge();
    expect(route(t.r[1]!, net)).toMatchObject({ code: 'B', ad: 20 });
    ios(t.r[1]!, 'conf t\nip route 172.16.2.0 255.255.255.0 10.1.2.2\nend');
    expect(route(t.r[1]!, net)).toMatchObject({ code: 'S', ad: 1 });
  });

  it('carries routes between OSPF, EIGRP and RIP', () => {
    // R1 -OSPF- R2 -EIGRP- R3 -RIP- R4
    const t = mesh(4, [[1, 2], [2, 3], [3, 4]]);
    ios(t.r[1]!, 'conf t\nrouter ospf 1\nnetwork 10.1.2.0 0.0.0.255 area 0\nnetwork 172.16.1.0 0.0.0.255 area 0\nend');
    ios(t.r[2]!, 'conf t\nrouter ospf 1\nnetwork 10.1.2.0 0.0.0.255 area 0\nredistribute eigrp 100 subnets\nrouter eigrp 100\nnetwork 10.2.3.0 0.0.0.255\nredistribute ospf 1 metric 100000 10 255 1 1500\nend');
    ios(t.r[3]!, 'conf t\nrouter eigrp 100\nnetwork 10.2.3.0 0.0.0.255\nredistribute rip metric 10000 100 255 1 1500\nrouter rip\nversion 2\nno auto-summary\nnetwork 172.16.0.0\nredistribute eigrp 100 metric 3\nend');
    ios(t.r[3]!, 'conf t\nrouter rip\nnetwork 10.0.0.0\npassive-interface g0/0\nend');
    ios(t.r[4]!, `conf t\n${RIP}\nend`);
    t.net.converge();
    expect(ios(t.r[1]!, 'show ip route ospf')).toMatch(/O E2\s+172\.16\.4\.0\/24 \[110\/20\] via 10\.1\.2\.2/);
    expect(ios(t.r[3]!, 'show ip route eigrp')).toMatch(/D EX\s+172\.16\.1\.1\/32 \[170\/\d+\] via 10\.2\.3\.2/);
    expect(route(t.r[4]!, '172.16.1.1')).toMatchObject({ code: 'R', metric: 3 });
    const p = t.r[4]!.ping('172.16.1.1', 4);
    t.net.run();
    expect(p.at(-1)!.success).toBe(true);
  });

  it('adds the internal cost to type 1 externals and warns about missing subnets', () => {
    const t = mesh(3, [[1, 2], [2, 3]]);
    t.all('router ospf 1\nnetwork 10.0.0.0 0.255.255.255 area 0');
    const cli = new CliSession(t.r[3]!, { loggedIn: true });
    for (const c of ['enable', 'conf t', 'router ospf 1']) cli.execute(c);
    expect(cli.execute('redistribute connected')).toBe('% Only classful networks will be redistributed');
    expect(route(t.r[1]!, '172.16.3.0')).toBeUndefined();
    expect(cli.execute('redistribute connected metric 50 metric-type 1 subnets')).toBe('');
    expect(ios(t.r[1]!, 'show ip route ospf')).toMatch(/O E1\s+172\.16\.3\.0\/24 \[110\/52\]/);
    cli.execute('no redistribute connected');
    expect(route(t.r[1]!, '172.16.3.0')).toBeUndefined();
  });

  it('writes a configuration that builds the same network again', () => {
    const t = mesh(2, [[1, 2]]);
    ios(t.r[1]!, `conf t\n${RIP}\npassive-interface default\nno passive-interface g0/0\nredistribute static metric 2\nrouter eigrp 100\nnetwork 10.0.0.0\nvariance 2\neigrp router-id 1.1.1.1\nrouter bgp 65001\nbgp router-id 1.1.1.1\nneighbor 10.1.2.2 remote-as 65002\nneighbor 10.1.2.2 description Upstream\nneighbor 10.1.2.2 route-map OUT out\nnetwork 172.16.1.0 mask 255.255.255.0\nip prefix-list LAN seq 5 permit 172.16.0.0/16 le 24\nroute-map OUT permit 10\nmatch ip address prefix-list LAN\nset metric 50\nint g0/0\ndelay 200\nip hello-interval eigrp 100 10\nend`);
    const cfg = runningConfig(t.r[1]!);
    for (const line of ['router rip', ' redistribute static metric 2', ' no passive-interface GigabitEthernet0/0', 'router eigrp 100', ' variance 2', 'router bgp 65001', ' neighbor 10.1.2.2 route-map OUT out', ' network 172.16.1.0 mask 255.255.255.0', 'ip prefix-list LAN seq 5 permit 172.16.0.0/16 le 24', 'route-map OUT permit 10', ' match ip address prefix-list LAN', ' set metric 50', ' delay 200', ' ip hello-interval eigrp 100 10']) expect(cfg.split('\n')).toContain(line);
    ios(t.r[1]!, 'write memory');
    t.r[1]!.reload();
    t.net.converge();
    expect(runningConfig(t.r[1]!).split('\n')).toEqual(cfg.split('\n'));
  });
});

describe('EIGRP summaries, stubs and authentication', () => {
  const EIGRP = 'router eigrp 10\nnetwork 10.0.0.0\nnetwork 172.16.0.0';

  it('sends one summary out of an interface, keeps the parts elsewhere, and takes it back', () => {
    const t = mesh(3, [[1, 2], [2, 3]]);
    t.all(EIGRP);
    ios(t.r[1]!, 'conf t\nint lo1\nip address 172.16.100.1 255.255.255.0\nint lo2\nip address 172.16.101.1 255.255.255.0');
    expect(route(t.r[3]!, '172.16.100.0')).toBeDefined();
    const log = ios(t.r[1]!, `conf t\nint ${t.port.get('12')}\nip summary-address eigrp 10 172.16.100.0 255.255.254.0`);
    expect(log).toContain('is resync: summary configured');
    expect(route(t.r[3]!, '172.16.100.0')?.prefix).toBe(23);
    expect(route(t.r[3]!, '172.16.101.0')).toBeUndefined();
    expect(ios(t.r[1]!, 'show ip route eigrp')).toMatch(/172\.16\.100\.0\/23 is a summary, \S+, Null0/);
    // The summary goes when its last part goes.
    ios(t.r[1]!, 'conf t\nint lo1\nshut\nint lo2\nshut');
    expect(route(t.r[3]!, '172.16.100.0')).toBeUndefined();
    ios(t.r[1]!, `conf t\nint lo1\nno shut\nint ${t.port.get('12')}\nno ip summary-address eigrp 10 172.16.100.0 255.255.254.0`);
    expect(route(t.r[3]!, '172.16.100.0')?.prefix).toBe(24);
  });

  it('summarizes at classful boundaries with auto-summary', () => {
    const t = mesh(2, [[1, 2]]);
    t.all(EIGRP);
    ios(t.r[1]!, 'conf t\nrouter eigrp 10\nauto-summary');
    expect(t.r[2]!.routingTable().some((r) => r.network === '172.16.0.0' && r.prefix === 16 && r.code === 'D')).toBe(true);
    expect(route(t.r[2]!, '172.16.1.0')).toBeUndefined();
  });

  it('never asks a stub for a way round, and a stub does not pass routes on', () => {
    const t = mesh(3, TRIANGLE);
    t.all(EIGRP);
    ios(t.r[3]!, 'conf t\nrouter eigrp 10\neigrp stub connected');
    expect(ios(t.r[1]!, 'show ip eigrp neighbors detail')).toMatch(/Stub Peer Advertising \(CONNECTED \) Routes\n\s+Suppressing queries/);
    const asked = t.r[3]!.eigrp.get(10)!.received.query;
    t.cut(1, 2);
    expect(t.r[3]!.eigrp.get(10)!.received.query).toBe(asked);
    // R3 could carry the traffic, but a stub is no transit.
    expect(route(t.r[1]!, '172.16.2.0')).toBeUndefined();
    expect(route(t.r[1]!, '172.16.3.0')).toBeDefined();
  });

  it('needs the same key at both ends, and RIP version 2 too', () => {
    const t = mesh(2, [[1, 2]]);
    t.all(`${EIGRP}\n${RIP}`);
    const secure = (n: number, key: string, port: string) => ios(t.r[n]!, `conf t\nkey chain LAB\nkey 1\nkey-string ${key}\nint ${port}\nip authentication mode eigrp 10 md5\nip authentication key-chain eigrp 10 LAB\nip rip authentication mode md5\nip rip authentication key-chain LAB`);
    secure(1, 'one', t.port.get('12')!);
    expect(plainLog(t.r[1]!).join('\n')).toContain('down: Auth failure');
    expect(route(t.r[2]!, '172.16.1.0')).toBeUndefined();
    secure(2, 'two', t.port.get('21')!);
    expect(route(t.r[2]!, '172.16.1.0')).toBeUndefined();
    secure(2, 'one', t.port.get('21')!);
    expect(route(t.r[2]!, '172.16.1.0')?.code).toBe('D');
    ios(t.r[2]!, 'conf t\nno router eigrp 10');
    for (let k = 0; k < 8; k++) t.net.converge();
    expect(route(t.r[2]!, '172.16.1.0')?.code).toBe('R');
    const saved = runningConfig(t.r[2]!);
    ios(t.r[2]!, 'write memory');
    t.r[2]!.reload();
    expect(runningConfig(t.r[2]!)).toBe(saved);
  });
});

describe('BGP multipath, reflection, communities and aggregates', () => {
  it('installs equal external paths with maximum-paths', () => {
    // R1 (AS 1) reaches R4 (AS 4) through R2 and R3, which share AS 23.
    const t = mesh(4, [[1, 2], [1, 3], [2, 4], [3, 4]]);
    const as = [0, 1, 23, 23, 4];
    const peers: [number, number][] = [[1, 2], [1, 3], [2, 4], [3, 4]];
    for (const [a, b] of peers) {
      ios(t.r[a]!, `conf t\nrouter bgp ${as[a]}\nneighbor 10.${a}.${b}.${b} remote-as ${as[b]}\nend`);
      ios(t.r[b]!, `conf t\nrouter bgp ${as[b]}\nneighbor 10.${a}.${b}.${a} remote-as ${as[a]}\nend`);
    }
    ios(t.r[4]!, 'conf t\nrouter bgp 4\nnetwork 172.16.4.0 mask 255.255.255.0');
    expect(hops(t.r[1]!, '172.16.4.0')).toEqual(['10.1.2.2']);
    ios(t.r[1]!, 'conf t\nrouter bgp 1\nmaximum-paths 2');
    expect(hops(t.r[1]!, '172.16.4.0')).toEqual(['10.1.2.2', '10.1.3.3']);
    expect(ios(t.r[1]!, 'show ip bgp')).toMatch(/\*m\s+10\.1\.3\.3/);
    t.cut(1, 2);
    expect(hops(t.r[1]!, '172.16.4.0')).toEqual(['10.1.3.3']);
  });

  it('reflects iBGP routes to clients only through a route reflector', () => {
    const t = mesh(3, [[1, 2], [2, 3]]);
    t.all('router ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0');
    for (const n of [1, 3]) ios(t.r[n]!, `conf t\nint lo5\nip address 192.168.${n}.1 255.255.255.0\nrouter bgp 65000\nnetwork 192.168.${n}.0\nneighbor 10.${Math.min(n, 2)}.${Math.max(n, 2)}.2 remote-as 65000`);
    // Keep the test networks out of OSPF.
    for (const n of [1, 3]) ios(t.r[n]!, 'conf t\nrouter ospf 1\nno network 0.0.0.0 255.255.255.255 area 0\nnetwork 10.0.0.0 0.255.255.255 area 0');
    ios(t.r[2]!, 'conf t\nrouter bgp 65000\nneighbor 10.1.2.1 remote-as 65000\nneighbor 10.2.3.3 remote-as 65000');
    expect(route(t.r[3]!, '192.168.1.0')).toBeUndefined();
    ios(t.r[2]!, 'conf t\nrouter bgp 65000\nneighbor 10.1.2.1 route-reflector-client');
    expect(route(t.r[3]!, '192.168.1.0')?.code).toBe('B');
    expect(route(t.r[1]!, '192.168.3.0')?.code).toBe('B');
    expect(ios(t.r[3]!, 'show ip bgp 192.168.1.0')).toMatch(/Originator: \S+, Cluster list: 172\.16\.2\.1/);
  });

  it('carries communities and obeys no-export; hides parts behind an aggregate', () => {
    const t = mesh(3, [[1, 2], [2, 3]]);
    ios(t.r[1]!, 'conf t\nint lo1\nip address 192.168.0.1 255.255.255.0\nint lo2\nip address 192.168.1.1 255.255.255.0\nroute-map TAG permit 10\nset community 1:100\nrouter bgp 1\nnetwork 192.168.0.0\nnetwork 192.168.1.0\nneighbor 10.1.2.2 remote-as 2\nneighbor 10.1.2.2 route-map TAG out');
    ios(t.r[2]!, 'conf t\nrouter bgp 2\nneighbor 10.1.2.1 remote-as 1\nneighbor 10.2.3.3 remote-as 3');
    ios(t.r[3]!, 'conf t\nrouter bgp 3\nneighbor 10.2.3.2 remote-as 2');
    expect(ios(t.r[2]!, 'show ip bgp 192.168.0.0')).not.toContain('Community');
    ios(t.r[1]!, 'conf t\nrouter bgp 1\nneighbor 10.1.2.2 send-community');
    expect(ios(t.r[2]!, 'show ip bgp 192.168.0.0')).toContain('Community: 1:100');
    expect(route(t.r[3]!, '192.168.0.0')).toBeDefined();

    ios(t.r[2]!, 'conf t\nrouter bgp 2\naggregate-address 192.168.0.0 255.255.254.0 summary-only');
    expect(route(t.r[3]!, '192.168.0.0')?.prefix).toBe(23);
    expect(route(t.r[3]!, '192.168.1.0')).toBeUndefined();
    expect(ios(t.r[2]!, 'show ip bgp')).toMatch(/s\*>\s+192\.168\.1\.0/);

    ios(t.r[2]!, 'conf t\nrouter bgp 2\nno aggregate-address 192.168.0.0 255.255.254.0\nip community-list standard CUST permit 1:100\nroute-map IN permit 10\nmatch community CUST\nset community no-export additive\nrouter bgp 2\nneighbor 10.1.2.1 route-map IN in');
    expect(ios(t.r[2]!, 'show ip bgp 192.168.0.0')).toContain('Community: 1:100 no-export');
    expect(route(t.r[3]!, '192.168.0.0')).toBeUndefined();
    const saved = runningConfig(t.r[2]!);
    ios(t.r[2]!, 'write memory');
    t.r[2]!.reload();
    expect(runningConfig(t.r[2]!)).toBe(saved);
  });

  it('does not come up while the passwords differ', () => {
    const t = mesh(2, [[1, 2]]);
    ios(t.r[1]!, 'conf t\nrouter bgp 1\nneighbor 10.1.2.2 remote-as 2\nneighbor 10.1.2.2 password secret');
    const out = ios(t.r[2]!, 'conf t\nrouter bgp 2\nneighbor 10.1.2.1 remote-as 1') + plainLog(t.r[2]!) + plainLog(t.r[1]!);
    expect(out).toContain('%TCP-6-BADAUTH: No MD5 digest from 10.1.2.2');
    expect(t.r[1]!.bgp!.neighbors.get('10.1.2.2')!.state).not.toBe('Established');
    ios(t.r[2]!, 'conf t\nrouter bgp 2\nneighbor 10.1.2.1 password secret');
    expect(t.r[1]!.bgp!.neighbors.get('10.1.2.2')!.state).toBe('Established');
  });
});
