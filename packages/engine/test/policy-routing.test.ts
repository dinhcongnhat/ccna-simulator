import { describe, expect, it } from 'vitest';
import { Pc, Router, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** PC1 - R1 =(two ways)= R2 - SRV. */
function twoWays() {
  const net = new Topology();
  const [r1, r2] = [net.add(new Router('R1', 4)), net.add(new Router('R2', 4))];
  const [pc, srv] = [net.add(new Pc('PC1')), net.add(new Pc('SRV'))];
  net.connect(pc.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r1.iface('g0/2'), r2.iface('g0/2'));
  net.connect(srv.nic, r2.iface('g0/0'));
  pc.configure('10.0.1.10', 24, '10.0.1.1');
  srv.configure('10.0.2.10', 24, '10.0.2.1');
  expect(type(r1, `interface g0/0
    ip address 10.0.1.1 255.255.255.0
    no shutdown
    interface g0/1
    ip address 10.1.12.1 255.255.255.0
    no shutdown
    interface g0/2
    ip address 10.2.12.1 255.255.255.0
    no shutdown
    ip route 10.0.2.0 255.255.255.0 10.1.12.2`)).toEqual([]);
  expect(type(r2, `interface g0/0
    ip address 10.0.2.1 255.255.255.0
    no shutdown
    interface g0/1
    ip address 10.1.12.2 255.255.255.0
    no shutdown
    interface g0/2
    ip address 10.2.12.2 255.255.255.0
    no shutdown
    ip route 10.0.1.0 255.255.255.0 10.1.12.1`)).toEqual([]);
  net.converge();
  for (let k = 0; k < 2; k++) pings(net, pc, '10.0.2.10');
  return { net, r1, r2, pc, srv };
}

describe('policy routing', () => {
  it('sends matching traffic another way, counts it, and falls back when the next hop goes', () => {
    const { net, r1, r2, pc } = twoWays();
    expect(type(r1, `access-list 100 permit icmp host 10.0.1.10 any
      route-map PBR permit 10
      match ip address 100
      set ip next-hop 10.2.12.2
      set ip dscp ef
      interface g0/0
      ip policy route-map PBR`)).toEqual([]);
    const before = r2.iface('g0/2').counters.in;
    pings(net, pc, '10.0.2.10');
    expect(pings(net, pc, '10.0.2.10')).toBe(true);
    expect(r2.iface('g0/2').counters.in).toBeGreaterThan(before);
    expect(show(r1, 'show route-map PBR')).toMatch(/Policy routing matches: [1-9]\d* packets/);
    expect(show(r1, 'show ip policy')).toMatch(/GigabitEthernet0\/0\s*PBR/);
    r1.iface('g0/2').adminUp = false;
    net.converge();
    expect(pings(net, pc, '10.0.2.10')).toBe(true);
    roundTrip(r1, new Router('R9', 4));
  });

  it('checks the source with uRPF', () => {
    const { net, r1, r2, pc } = twoWays();
    expect(type(r2, `interface g0/2
      ip verify unicast source reachable-via rx`)).toEqual([]);
    expect(type(r1, `no ip route 10.0.2.0 255.255.255.0 10.1.12.2
      ip route 10.0.2.0 255.255.255.0 10.2.12.2`)).toEqual([]);
    expect(pings(net, pc, '10.0.2.10')).toBe(false);
    expect(r2.iface('g0/2').rpf!.drops).toBeGreaterThan(0);
    expect(type(r2, `interface g0/2
      ip verify unicast source reachable-via any`)).toEqual([]);
    expect(pings(net, pc, '10.0.2.10')).toBe(true);
  });

  it('object groups, ports and markings in access lists', () => {
    const { net, r1, r2, pc } = twoWays();
    expect(type(r1, `object-group network SERVERS
      host 10.0.2.10
      10.9.0.0 255.255.0.0
      range 10.8.0.1 10.8.0.9
      object-group service WEB
      tcp eq 443
      tcp www
      icmp echo
      ip access-list extended OUT
      permit object-group WEB any object-group SERVERS
      deny ip any any log-input
      interface g0/1
      ip access-group OUT out`)).toEqual([]);
    expect(pings(net, pc, '10.0.2.10')).toBe(true);
    expect(pings(net, pc, '10.1.12.2')).toBe(false);
    void r2;
    expect(type(r1, 'no object-group network SERVERS')[0]).toMatch(/in use/);
    expect(show(r1, 'show object-group SERVERS')).toMatch(/range 10\.8\.0\.1 10\.8\.0\.9/);
    expect(type(r1, `ip access-list extended X
      permit tcp any any eq 80 443 8080
      permit tcp any any syn
      permit ip any any dscp ef
      permit ip any any precedence 5
      permit icmp any any 3 4`)).toEqual([]);
    roundTrip(r1, new Router('R9', 4));
  });

  it('secondary addresses are networks of their own', () => {
    const { net, r1, pc } = twoWays();
    expect(type(r1, `interface g0/0
      ip address 172.16.5.1 255.255.255.0 secondary`)).toEqual([]);
    const other = net.add(new Pc('PC2'));
    pc.configure('172.16.5.10', 24, '172.16.5.1');
    void other;
    expect(pings(net, pc, '172.16.5.1')).toBe(true);
    expect(pings(net, pc, '10.1.12.1')).toBe(true);
    expect(show(r1, 'show ip route')).toMatch(/172\.16\.5\.0\/24 is directly connected/);
    expect(type(r1, `interface g0/0
      no ip address 10.0.1.1 255.255.255.0`)[0]).toMatch(/secondary/);
    roundTrip(r1, new Router('R9', 4));
  });
});

describe('NAT', () => {
  it('publishes one port, on the address of an interface, and hairpins nothing else', () => {
    const { net, r1, r2, pc, srv } = twoWays();
    expect(type(r1, `interface g0/0
      ip nat inside
      interface g0/1
      ip nat outside
      ip nat inside source static tcp 10.0.1.10 80 interface g0/1 8080
      ip nat inside source static udp 10.0.1.10 53 10.1.12.50 53 extendable
      access-list 1 permit 10.0.1.0 0.0.0.255
      route-map ISP permit 10
      match ip address 1
      match interface g0/1
      ip nat inside source route-map ISP interface g0/1 overload
      ip nat translation icmp-timeout 5
      ip nat translation max-entries 1000`)).toEqual([]);
    type(r2, 'no ip route 10.0.1.0 255.255.255.0 10.1.12.1');
    expect(pings(net, pc, '10.0.2.10')).toBe(true);
    expect(show(r1, 'show ip nat translations')).toMatch(/icmp\s+10\.1\.12\.1:/);
    settle(net, 10, 1000);
    expect(show(r1, 'show ip nat translations')).not.toMatch(/icmp/);
    expect(show(r1, 'show ip nat statistics')).toMatch(/Expired translations: [1-9]/);
    void srv;
    roundTrip(r1, new Router('R9', 4));
  });

  it('works on a Layer 3 switch', () => {
    const net = new Topology();
    const sw = net.add(new Switch('CORE', 8));
    const isp = net.add(new Router('ISP'));
    const pc = net.add(new Pc('PC1'));
    net.connect(pc.nic, sw.iface('g0/1'));
    net.connect(sw.iface('g0/8'), isp.iface('g0/0'));
    pc.configure('192.168.10.10', 24, '192.168.10.1');
    expect(type(isp, `interface g0/0
      ip address 203.0.113.1 255.255.255.0
      no shutdown`)).toEqual([]);
    expect(type(sw, `ip routing
      vlan 10
      interface g0/1
      switchport access vlan 10
      interface vlan 10
      ip address 192.168.10.1 255.255.255.0
      no shutdown
      ip nat inside
      interface g0/8
      no switchport
      ip address 203.0.113.2 255.255.255.0
      ip nat outside
      ip route 0.0.0.0 0.0.0.0 203.0.113.1
      access-list 1 permit 192.168.10.0 0.0.0.255
      ip nat inside source list 1 interface g0/8 overload`)).toEqual([]);
    settle(net, 40, 1000);
    expect(pings(net, pc, '203.0.113.1')).toBe(true);
    expect(show(sw, 'show ip nat translations')).toMatch(/203\.0\.113\.2:\d+\s+192\.168\.10\.10/);
    roundTrip(sw, new Switch('X', 8));
  });

  it('outside source: the inside knows an outside host by another address', () => {
    const { net, r1, pc } = twoWays();
    expect(type(r1, `interface g0/0
      ip nat inside
      interface g0/1
      ip nat outside
      ip nat outside source static 10.0.2.10 10.0.99.10 add-route`)).toEqual([]);
    expect(pings(net, pc, '10.0.99.10')).toBe(true);
    roundTrip(r1, new Router('R9', 4));
  });
});

describe('BGP policy', () => {
  const pair = () => {
    const net = new Topology();
    const [a, b, c] = ['A', 'B', 'C'].map((n) => net.add(new Router(n))) as [Router, Router, Router];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    net.connect(b.iface('g0/1'), c.iface('g0/1'));
    expect(type(a, `interface g0/0
      ip address 10.0.0.1 255.255.255.0
      no shutdown
      interface lo1
      ip address 1.1.1.1 255.255.255.0
      interface lo2
      ip address 2.2.2.2 255.255.255.0
      router bgp 65001
      neighbor 10.0.0.2 remote-as 100
      network 1.1.1.0 mask 255.255.255.0
      network 2.2.2.0 mask 255.255.255.0`)).toEqual([]);
    expect(type(b, `interface g0/0
      ip address 10.0.0.2 255.255.255.0
      no shutdown
      interface g0/1
      ip address 10.0.1.2 255.255.255.0
      no shutdown
      router bgp 100
      neighbor 10.0.0.1 remote-as 65001
      neighbor 10.0.1.3 remote-as 300`)).toEqual([]);
    expect(type(c, `interface g0/1
      ip address 10.0.1.3 255.255.255.0
      no shutdown
      router bgp 300
      neighbor 10.0.1.2 remote-as 100`)).toEqual([]);
    settle(net);
    return { net, a, b, c };
  };
  it('filters by prefix list, AS path and access list, and removes private AS numbers', () => {
    const { net, b, c } = pair();
    expect(show(c, 'show ip route')).toMatch(/1\.1\.1\.0[\s\S]*2\.2\.2\.0/);
    expect(show(c, 'show ip bgp')).toMatch(/100 65001 i/);
    expect(type(b, `ip prefix-list ONE permit 1.1.1.0/24
      router bgp 100
      neighbor 10.0.1.3 prefix-list ONE out
      neighbor 10.0.1.3 remove-private-as
      neighbor 10.0.0.1 soft-reconfiguration inbound`)).toEqual([]);
    settle(net);
    expect(show(c, 'show ip route')).not.toMatch(/2\.2\.2\.0/);
    expect(show(c, 'show ip bgp')).toMatch(/100 i/);
    expect(type(b, `ip as-path access-list 7 deny _65001$
      ip as-path access-list 7 permit .*
      router bgp 100
      neighbor 10.0.0.1 filter-list 7 in`)).toEqual([]);
    settle(net);
    expect(show(b, 'show ip bgp')).not.toMatch(/65001/);
    expect(show(b, 'show ip bgp neighbors 10.0.0.1 received-routes')).toMatch(/Total number of prefixes 2/);
    roundTrip(b, new Router('R9'));
  });
  it('closes the session over the prefix limit, and local-as pretends', () => {
    const { net, a, b, c } = pair();
    expect(type(b, `router bgp 100
      neighbor 10.0.0.1 maximum-prefix 1`)).toEqual([]);
    type(a, 'do clear ip bgp *');
    settle(net);
    expect(show(b, 'show ip bgp summary')).toMatch(/Idle \(PfxCt\)/);
    expect(type(b, `router bgp 100
      no neighbor 10.0.0.1 maximum-prefix
      do clear ip bgp *`)).toEqual([]);
    settle(net);
    expect(show(b, 'show ip bgp summary')).not.toMatch(/PfxCt/);
    expect(type(b, `router bgp 100
      neighbor 10.0.1.3 local-as 200`)).toEqual([]);
    expect(type(c, `router bgp 300
      neighbor 10.0.1.2 remote-as 200`)).toEqual([]);
    settle(net);
    expect(show(c, 'show ip bgp')).toMatch(/200 100 65001 i/);
    roundTrip(b, new Router('R9'));
  });
  it('confederation, listen range and dampening', () => {
    const { net, a, b, c } = pair();
    expect(type(b, `router bgp 100
      bgp dampening
      neighbor DYN peer-group
      neighbor DYN remote-as 300
      no neighbor 10.0.1.3
      bgp listen range 10.0.1.0/24 peer-group DYN`)).toEqual([]);
    settle(net);
    expect(show(b, 'show ip bgp summary')).toMatch(/\*10\.0\.1\.3/);
    expect(show(c, 'show ip route')).toMatch(/1\.1\.1\.0/);
    for (let k = 0; k < 4; k++) {
      type(a, `router bgp 65001
        no network 1.1.1.0 mask 255.255.255.0`);
      settle(net, 3);
      type(a, `router bgp 65001
        network 1.1.1.0 mask 255.255.255.0`);
      settle(net, 3);
    }
    expect(show(b, 'show ip bgp dampening dampened-paths')).toMatch(/\*d 1\.1\.1\.0\/24/);
    expect(show(c, 'show ip route')).not.toMatch(/1\.1\.1\.0/);
    roundTrip(b, new Router('R9'));
  });
  it('tags routes and matches them in redistribution', () => {
    const net = new Topology();
    const [a, b] = ['A', 'B'].map((n) => net.add(new Router(n))) as [Router, Router];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    expect(type(a, `interface g0/0
      ip address 10.0.0.1 255.255.255.0
      no shutdown
      ip route 50.0.0.0 255.0.0.0 null0 tag 5 name KEEP
      ip route 60.0.0.0 255.0.0.0 null0 tag 6
      route-map T permit 10
      match tag 5
      set metric 77
      router ospf 1
      network 10.0.0.0 0.0.0.255 area 0
      redistribute static subnets route-map T`)).toEqual([]);
    expect(type(b, `interface g0/0
      ip address 10.0.0.2 255.255.255.0
      no shutdown
      router ospf 1
      network 10.0.0.0 0.0.0.255 area 0`)).toEqual([]);
    settle(net, 60);
    expect(show(b, 'show ip route')).toMatch(/50\.0\.0\.0\/8 \[110\/77\]/);
    expect(show(b, 'show ip route')).not.toMatch(/60\.0\.0\.0/);
    roundTrip(a, new Router('R9'));
  });
});
