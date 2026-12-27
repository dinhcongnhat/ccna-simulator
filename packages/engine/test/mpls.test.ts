import { describe, expect, it } from 'vitest';
import { dissect, packetFate, Pc, Router, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** A provider (PE1 - P - PE2) with two sites each of customers A and B, who use the same addresses. */
function vpn(mpls = true) {
  const net = new Topology();
  const r = (n: string) => net.add(new Router(n, '4ge'));
  const [pe1, p, pe2, a1, a2, b1, b2] = ['PE1', 'P', 'PE2', 'A1', 'A2', 'B1', 'B2'].map(r) as [Router, Router, Router, Router, Router, Router, Router];
  const wire = (x: Router, i: string, y: Router, j: string) => net.connect(x.iface(i), y.iface(j));
  wire(pe1, 'g0/0', p, 'g0/0');
  wire(p, 'g0/1', pe2, 'g0/0');
  wire(pe1, 'g0/1', a1, 'g0/0');
  wire(pe1, 'g0/2', b1, 'g0/0');
  wire(pe2, 'g0/1', a2, 'g0/0');
  wire(pe2, 'g0/2', b2, 'g0/0');
  const [pa1, pa2, pb2] = [net.add(new Pc('PA1')), net.add(new Pc('PA2')), net.add(new Pc('PB2'))];
  net.connect(a1.iface('g0/1'), pa1.nic);
  net.connect(a2.iface('g0/1'), pa2.nic);
  net.connect(b2.iface('g0/1'), pb2.nic);
  const ldp = mpls ? 'mpls ip\n' : '';
  const core = (id: number, ports: [string, string][]) => `interface Loopback0\nip address ${id}.${id}.${id}.${id} 255.255.255.255\nexit\nmpls ldp router-id Loopback0 force\n${ports.map(([i, ip]) => `interface ${i}\nip address ${ip} 255.255.255.252\n${ldp}no shutdown\n`).join('')}router ospf 1\nnetwork ${id}.${id}.${id}.${id} 0.0.0.0 area 0\nnetwork 172.16.0.0 0.0.255.255 area 0`;
  expect(type(p, core(3, [['g0/0', '172.16.0.2'], ['g0/1', '172.16.0.5']]))).toEqual([]);
  const pe = (id: number, other: number, site: number, link: string) => `${core(id, [['g0/0', link]])}
    vrf definition A
    rd 65000:1
    route-target both 65000:1
    address-family ipv4
    vrf definition B
    rd 65000:2
    route-target both 65000:2
    address-family ipv4
    interface g0/1
    vrf forwarding A
    ip address 10.0.${site}.1 255.255.255.252
    no shutdown
    interface g0/2
    vrf forwarding B
    ip address 10.0.${site}.1 255.255.255.252
    no shutdown
    router bgp 65000
    neighbor ${other}.${other}.${other}.${other} remote-as 65000
    neighbor ${other}.${other}.${other}.${other} update-source Loopback0
    address-family vpnv4
    neighbor ${other}.${other}.${other}.${other} activate
    neighbor ${other}.${other}.${other}.${other} send-community extended
    exit-address-family
    address-family ipv4 vrf A
    neighbor 10.0.${site}.2 remote-as 65100
    neighbor 10.0.${site}.2 activate
    neighbor 10.0.${site}.2 as-override
    exit-address-family
    address-family ipv4 vrf B
    neighbor 10.0.${site}.2 remote-as 65200
    neighbor 10.0.${site}.2 activate
    neighbor 10.0.${site}.2 as-override
    exit-address-family`;
  expect(type(pe1, pe(1, 2, 1, '172.16.0.1'))).toEqual([]);
  expect(type(pe2, pe(2, 1, 2, '172.16.0.6'))).toEqual([]);
  const ce = (as: number, site: number) => `interface g0/0\nip address 10.0.${site}.2 255.255.255.252\nno shutdown\ninterface g0/1\nip address 10.1.${site}.1 255.255.255.0\nno shutdown\nrouter bgp ${as}\nneighbor 10.0.${site}.1 remote-as 65000\nnetwork 10.1.${site}.0 mask 255.255.255.0`;
  type(a1, ce(65100, 1));
  type(a2, ce(65100, 2));
  type(b1, ce(65200, 1));
  type(b2, ce(65200, 2));
  pa1.configure('10.1.1.10', 24, '10.1.1.1');
  pa2.configure('10.1.2.10', 24, '10.1.2.1');
  pb2.configure('10.1.2.10', 24, '10.1.2.1');
  settle(net, 60);
  return { net, pe1, p, pe2, a1, a2, b1, pa1, pa2, pb2 };
}

describe('MPLS', () => {
  it('labels the routes of the core with LDP and pops at the last hop but one', () => {
    const { pe1, p } = vpn();
    expect(show(p, 'show mpls ldp neighbor')).toMatch(/Peer LDP Ident: 1\.1\.1\.1:0; Local LDP Ident 3\.3\.3\.3:0[\s\S]*State: Oper/);
    expect(show(p, 'show mpls forwarding-table')).toMatch(/1\d +Pop Label +2\.2\.2\.2\/32 +\d+ +Gi0\/1 +172\.16\.0\.6/);
    expect(show(pe1, 'show mpls forwarding-table')).toMatch(/1\d +1\d +2\.2\.2\.2\/32 +\d+ +Gi0\/0 +172\.16\.0\.2/);
    expect(show(pe1, 'show mpls ldp bindings')).toMatch(/lib entry: 3\.3\.3\.3\/32, rev \d+\n +local binding: +label: \d+\n +remote binding: lsr: 3\.3\.3\.3:0, label: imp-null/);
    expect(show(p, 'show mpls interfaces')).toMatch(/GigabitEthernet0\/0 +Yes \(ldp\)/);
    expect(show(p, 'show logging')).toContain('%LDP-5-NBRCHG: LDP Neighbor 2.2.2.2:0 (1) is UP');
  });

  it('carries the VPNs of two customers with the same addresses', () => {
    const { net, pe1, pe2, p, a1, pa1, pa2, pb2 } = vpn();
    expect(show(pe1, 'show ip route vrf A')).toMatch(/B\s+10\.1\.2\.0\/24 \[200\/0\] via 2\.2\.2\.2, [\d:]+(\n|$)/);
    expect(show(pe1, 'show ip bgp vpnv4 all')).toMatch(/Route Distinguisher: 65000:1 \(default for vrf A\)[\s\S]*Route Distinguisher: 65000:2 \(default for vrf B\)/);
    expect(show(p, 'show ip route')).not.toContain('10.1.');
    expect(show(a1, 'show ip route')).toMatch(/B\s+10\.1\.2\.0/);
    const n = net.trace.length;
    expect(pings(net, pa1, '10.1.2.10')).toBe(true);
    const labelled = net.trace.slice(n).filter((t) => t.frame.mpls?.length);
    expect(labelled.some((t) => t.frame.mpls!.length === 2)).toBe(true);
    expect(dissect(labelled[0]!.frame).map((l) => l.title).join('\n')).toMatch(/MultiProtocol Label Switching Header, Label: \d+, S: 0[\s\S]*S: 1/);
    // The same address at customer B is another machine.
    pb2.nic.adminUp = false;
    expect(pings(net, pa1, '10.1.2.10')).toBe(true);
    pa2.nic.adminUp = false;
    settle(net, 3);
    expect(pings(net, pa1, '10.1.2.10')).toBe(false);
    expect(show(pe2, 'show ip bgp vpnv4 all summary')).toMatch(/1\.1\.1\.1 +4 +65000/);
    roundTrip(pe1, new Router('X', '4ge'));
    roundTrip(p, new Router('X', '4ge'));
  });

  it('shows the hops of the provider in a traceroute', () => {
    const { net, pa1 } = vpn();
    pings(net, pa1, '10.1.2.10');
    const t = pa1.tracerouteAny('10.1.2.10');
    net.run();
    expect(t.hops.map((h) => h.probes[0]!.from)).toEqual(['10.1.1.1', '10.0.1.1', '172.16.0.2', '10.0.2.1', '10.0.2.2', '10.1.2.10']);
  });

  it('loses VPN traffic where a link in the middle has no MPLS', () => {
    const { net, pa1 } = vpn(false);
    const drops = packetFate.watch(() => expect(pings(net, pa1, '10.1.2.10')).toBe(false));
    expect(drops.map((d) => `${d.device.hostname}: ${d.why}`).join('\n')).toMatch(/PE1: MPLS: the way to 2\.2\.2\.2\/32 leaves by an interface without "mpls ip"/);
  });

  it('builds its sessions again when the router ID changes with the address of the loopback', () => {
    const { net, pe1, pe2, p, pa1 } = vpn();
    settle(net, 40);
    expect(type(pe1, 'interface Loopback0\nip address 9.9.9.9 255.255.255.255\nrouter ospf 1\nnetwork 9.9.9.9 0.0.0.0 area 0')).toEqual([]);
    expect(type(pe2, `router bgp 65000
      neighbor 9.9.9.9 remote-as 65000
      neighbor 9.9.9.9 update-source Loopback0
      address-family vpnv4
      neighbor 9.9.9.9 activate
      neighbor 9.9.9.9 send-community extended`)).toEqual([]);
    settle(net, 90);
    expect(show(p, 'show mpls ldp neighbor')).toContain('Peer LDP Ident: 9.9.9.9:0');
    expect(show(p, 'show mpls ldp neighbor')).not.toContain('Peer LDP Ident: 1.1.1.1:0');
    expect(pings(net, pa1, '10.1.2.10')).toBe(true);
  });

  it('leaks routes between VRFs of one router by route target', () => {
    const { net, pe1, pa1 } = vpn();
    const srv = net.add(new Pc('SRV'));
    net.connect(srv.nic, pe1.iface('g0/3'));
    srv.configure('192.168.9.10', 24, '192.168.9.1');
    expect(type(pe1, 'vrf definition SHARED\nrd 65000:9\nroute-target export 65000:9\nroute-target import 65000:1\naddress-family ipv4\nvrf definition A\nroute-target import 65000:9\ninterface g0/3\nvrf forwarding SHARED\nip address 192.168.9.1 255.255.255.0\nno shutdown\nrouter bgp 65000\naddress-family ipv4 vrf SHARED\nredistribute connected')).toEqual([]);
    settle(net, 10);
    expect(show(pe1, 'show ip route vrf A')).toContain('192.168.9.0');
    expect(pings(net, pa1, '192.168.9.10')).toBe(true);
  });

  it('carries IPv6 of the customers over a core that has none (6VPE)', () => {
    const { net, pe1, p, pe2, a1, a2, pa1, pa2 } = vpn();
    const pe = (other: number, site: number) => `ipv6 unicast-routing
      vrf definition A
      address-family ipv6
      interface g0/1
      ipv6 address 2001:db8:${site}::1/64
      router bgp 65000
      address-family vpnv6
      neighbor ${other}.${other}.${other}.${other} activate
      neighbor ${other}.${other}.${other}.${other} send-community extended
      exit-address-family
      address-family ipv6 vrf A
      redistribute connected
      neighbor 2001:db8:${site}::2 remote-as 65100
      neighbor 2001:db8:${site}::2 activate
      neighbor 2001:db8:${site}::2 as-override`;
    expect(type(pe1, pe(2, 1))).toEqual([]);
    expect(type(pe2, pe(1, 2))).toEqual([]);
    const ce = (site: number) => `ipv6 unicast-routing
      interface g0/0
      ipv6 address 2001:db8:${site}::2/64
      interface g0/1
      ipv6 address 2001:db8:10${site}::1/64
      router bgp 65100
      neighbor 2001:db8:${site}::1 remote-as 65000
      address-family ipv6
      neighbor 2001:db8:${site}::1 activate
      network 2001:db8:10${site}::/64`;
    expect(type(a1, ce(1))).toEqual([]);
    expect(type(a2, ce(2))).toEqual([]);
    for (const pc of [pa1, pa2]) pc.nic.ipv6 = { enabled: true, addresses: [], autoconfig: true };
    settle(net, 60);
    expect(show(pe1, 'show bgp vpnv6 unicast all')).toMatch(/Route Distinguisher: 65000:1 \(default for vrf A\)[^]*2001:DB8:102::\/64 *::FFFF:2\.2\.2\.2/);
    expect(show(pe1, 'show ipv6 route vrf A')).toMatch(/B +2001:DB8:102::\/64 \[200\/0\]\n +via 2\.2\.2\.2/);
    expect(show(p, 'show ipv6 route')).not.toContain('2001:DB8:102');
    const far = pa2.ipv6.globals(pa2.nic)[0]!.address;
    const ping = pa1.ipv6.ping(far, 3);
    net.run();
    expect(ping.at(-1)!.success).toBe(true);
    const trace = pa1.ipv6.traceroute(far);
    net.run();
    expect(trace.reached).toBe(true);
    expect(trace.hops.map((h) => h.probes[0]?.from)).toContain('::ffff:172.16.0.2');
    expect(show(pe1, 'show mpls forwarding-table vrf A')).toContain('2001:db8:1::/64');
    for (const r of [pe1, a1]) roundTrip(r, new Router(r.hostname, '4ge'));
    // Without the family, only IPv4 crosses.
    type(pe2, 'router bgp 65000\nno address-family vpnv6');
    settle(net, 20);
    expect(show(pe1, 'show ipv6 route vrf A')).not.toContain('2001:DB8:102');
    expect(pings(net, pa1, '10.1.2.10')).toBe(true);
  }, 20_000);
});
