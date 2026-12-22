import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, runningConfig, Server, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** Two customers with the same addresses on one provider router, and their second sites behind another router. */
function provider() {
  const net = new Topology();
  const pe = net.add(new Router('PE', '5ge'));
  const [ceA, ceB] = [net.add(new Router('CEA')), net.add(new Router('CEB'))];
  const [a1, b1, a2, b2] = ['A1', 'B1', 'A2', 'B2'].map((n) => net.add(new Pc(n))) as [Pc, Pc, Pc, Pc];
  net.connect(a1.nic, pe.iface('g0/0'));
  net.connect(b1.nic, pe.iface('g0/1'));
  net.connect(pe.iface('g0/2'), ceA.iface('g0/0'));
  net.connect(pe.iface('g0/3'), ceB.iface('g0/0'));
  net.connect(ceA.iface('g0/1'), a2.nic);
  net.connect(ceB.iface('g0/1'), b2.nic);
  const said = type(pe, `vrf definition KHACH-A
    rd 65000:1
    address-family ipv4
    exit-address-family
    vrf definition KHACH-B
    rd 65000:2
    address-family ipv4
    interface g0/0
    vrf forwarding KHACH-A
    ip address 10.1.1.1 255.255.255.0
    no shutdown
    interface g0/1
    vrf forwarding KHACH-B
    ip address 10.1.1.1 255.255.255.0
    no shutdown
    interface g0/2
    vrf forwarding KHACH-A
    ip address 10.0.0.1 255.255.255.252
    no shutdown
    interface g0/3
    vrf forwarding KHACH-B
    ip address 10.0.0.1 255.255.255.252
    no shutdown`);
  expect(said).toEqual([]);
  for (const ce of [ceA, ceB]) type(ce, 'interface g0/0\nip address 10.0.0.2 255.255.255.252\nno shutdown\ninterface g0/1\nip address 10.2.2.1 255.255.255.0\nno shutdown');
  for (const pc of [a1, b1]) pc.configure('10.1.1.10', 24, '10.1.1.1');
  for (const pc of [a2, b2]) pc.configure('10.2.2.10', 24, '10.2.2.1');
  net.converge();
  return { net, pe, ceA, ceB, a1, b1, a2, b2 };
}

describe('VRF', () => {
  it('keeps two customers with the same addresses apart', () => {
    const { net, pe, ceA, ceB, a1, b1 } = provider();
    expect(type(pe, 'ip route vrf KHACH-A 10.2.2.0 255.255.255.0 10.0.0.2')).toEqual([]);
    type(ceA, 'ip route 0.0.0.0 0.0.0.0 10.0.0.1');
    type(ceB, 'ip route 0.0.0.0 0.0.0.0 10.0.0.1');
    net.converge();
    expect(pings(net, a1, '10.2.2.10')).toBe(true);
    expect(pings(net, b1, '10.2.2.10')).toBe(false);
    type(pe, 'ip route vrf KHACH-B 10.2.2.0 255.255.255.0 10.0.0.2');
    expect(pings(net, b1, '10.2.2.10')).toBe(true);
    expect(show(pe, 'show ip route')).not.toContain('10.1.1.0');
    expect(show(pe, 'show ip route vrf KHACH-A')).toMatch(/S\s+10\.2\.2\.0\/24 \[1\/0\] via 10\.0\.0\.2/);
    expect(show(pe, 'ping vrf KHACH-A 10.2.2.10')).toMatch(/Success rate is (80|100) percent/);
    expect(show(pe, 'ping 10.2.2.10')).toContain('Success rate is 0 percent');
    expect(show(pe, 'show ip arp vrf KHACH-B')).toContain('10.0.0.2');
    expect(show(pe, 'show vrf')).toMatch(/KHACH-A +65000:1 +ipv4 +Gi0\/0\n +Gi0\/2/);
    expect(show(pe, 'show ip route vrf KHACH-X')).toContain('% VRF KHACH-X does not exist');
    roundTrip(pe, new Router('X', '5ge'));
  });

  it('runs OSPF, EIGRP, RIP and BGP inside a VRF', () => {
    const { net, pe, ceA, ceB, a1, b1 } = provider();
    expect(type(pe, 'router ospf 10 vrf KHACH-A\nnetwork 10.0.0.0 0.255.255.255 area 0\nrouter eigrp 100\naddress-family ipv4 vrf KHACH-B autonomous-system 200\nnetwork 10.0.0.0\nno auto-summary')).toEqual([]);
    type(ceA, 'router ospf 1\nnetwork 10.0.0.0 0.255.255.255 area 0');
    type(ceB, 'router eigrp 200\nnetwork 10.0.0.0\nno auto-summary');
    settle(net);
    expect(show(pe, 'show ip route vrf KHACH-A')).toMatch(/O\s+10\.2\.2\.0/);
    expect(show(pe, 'show ip route vrf KHACH-B')).toMatch(/D\s+10\.2\.2\.0/);
    expect(show(pe, 'show ip ospf neighbor')).toContain('FULL');
    expect(show(pe, 'show ip eigrp vrf KHACH-B neighbors')).toContain('10.0.0.2');
    expect(pings(net, a1, '10.2.2.10')).toBe(true);
    expect(pings(net, b1, '10.2.2.10')).toBe(true);
    roundTrip(pe, new Router('X', '5ge'));

    type(pe, 'no router ospf 10 vrf KHACH-A\nrouter rip\nversion 2\naddress-family ipv4 vrf KHACH-A\nversion 2\nnetwork 10.0.0.0\nno auto-summary\nexit-address-family\nrouter eigrp 100\nno address-family ipv4 vrf KHACH-B');
    type(ceA, 'no router ospf 1\nrouter rip\nversion 2\nnetwork 10.0.0.0\nno auto-summary');
    expect(type(pe, 'router bgp 65000\nbgp log-neighbor-changes\naddress-family ipv4 vrf KHACH-B\nneighbor 10.0.0.2 remote-as 65002\nneighbor 10.0.0.2 activate\nredistribute connected\nexit-address-family')).toEqual([]);
    type(ceB, 'no router eigrp 200\nrouter bgp 65002\nneighbor 10.0.0.1 remote-as 65000\nnetwork 10.2.2.0 mask 255.255.255.0');
    settle(net, 40);
    expect(show(pe, 'show ip route vrf KHACH-A')).toMatch(/R\s+10\.2\.2\.0/);
    expect(show(pe, 'show ip route vrf KHACH-B')).toMatch(/B\s+10\.2\.2\.0/);
    expect(show(pe, 'show ip bgp vpnv4 vrf KHACH-B summary')).toContain('10.0.0.2');
    expect(pings(net, b1, '10.2.2.10')).toBe(true);
    expect(runningConfig(pe)).toContain(' address-family ipv4 vrf KHACH-B\n');
    roundTrip(pe, new Router('X', '5ge'));
  });

  it('reaches the internet from a VRF with NAT and a global next hop', () => {
    const { net, pe, a1, b1 } = provider();
    const web = net.add(new Server('WEB'));
    net.connect(pe.iface('g0/4'), web.nic);
    web.configure('203.0.113.80', 24, '203.0.113.1');
    expect(type(pe, 'interface g0/4\nip address 203.0.113.1 255.255.255.0\nno shutdown\nexit\nip route vrf KHACH-A 0.0.0.0 0.0.0.0 203.0.113.80 global\nip route 10.1.1.0 255.255.255.0 g0/0')).toEqual([]);
    net.converge();
    expect(pings(net, a1, '203.0.113.80')).toBe(true);
    expect(pings(net, b1, '203.0.113.80')).toBe(false);
    roundTrip(pe, new Router('X', '5ge'));
  });

  it('works on VLAN interfaces of a layer 3 switch, with HSRP and DHCP', () => {
    const net = new Topology();
    const sw = net.add(new Switch('CORE'));
    const [p1, p2] = [net.add(new Pc('P1')), net.add(new Pc('P2'))];
    net.connect(p1.nic, sw.iface('g0/1'));
    net.connect(p2.nic, sw.iface('g0/2'));
    expect(type(sw, 'ip routing\nip vrf KHACH\nrd 1:1\nexit\nvlan 10,20\ninterface g0/1\nswitchport mode access\nswitchport access vlan 10\ninterface g0/2\nswitchport mode access\nswitchport access vlan 20\ninterface vlan 10\nip vrf forwarding KHACH\nip address 10.10.0.2 255.255.255.0\nstandby 1 ip 10.10.0.1\nno shutdown\ninterface vlan 20\nip address 10.20.0.1 255.255.255.0\nno shutdown\nexit\nip dhcp excluded-address vrf KHACH 10.10.0.1 10.10.0.9\nip dhcp pool KHACH\nvrf KHACH\nnetwork 10.10.0.0 255.255.255.0\ndefault-router 10.10.0.1')).toEqual([]);
    settle(net, 40);
    p1.renew();
    settle(net, 5);
    p2.configure('10.20.0.10', 24, '10.20.0.1');
    expect(p1.nic.ip?.address).toMatch(/^10\.10\.0\./);
    expect(pings(net, p1, '10.10.0.1')).toBe(true);
    expect(pings(net, p1, '10.20.0.10')).toBe(false);
    type(sw, 'interface vlan 20\nip vrf forwarding KHACH\nip address 10.20.0.1 255.255.255.0');
    settle(net, 2);
    expect(pings(net, p1, '10.20.0.10')).toBe(true);
    roundTrip(sw, new Switch('X'));
  });

  it('takes the address away when an interface changes VRF, and gives interfaces back', () => {
    const { pe } = provider();
    const cli = new CliSession(pe, { loggedIn: true, privilege: 15 });
    cli.execute('conf t');
    cli.execute('interface g0/0');
    expect(cli.execute('no vrf forwarding')).toContain('% Interface GigabitEthernet0/0 IPv4 disabled and address(es) removed due to disabling VRF KHACH-A');
    expect(pe.iface('g0/0').ip).toBeUndefined();
    cli.execute('exit');
    cli.execute('no vrf definition KHACH-B');
    expect(pe.iface('g0/1').vrf).toBeUndefined();
    expect(show(pe, 'show vrf')).not.toContain('KHACH-B');
  });
});
