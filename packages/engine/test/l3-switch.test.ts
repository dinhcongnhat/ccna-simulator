import { beforeEach, describe, expect, it } from 'vitest';
import { Pc, Router, runningConfig, Switch, Topology, resetMacAllocator } from '../src';
import { ios, warmUp } from './helpers';

/**
 * Two distribution switches with SVIs 10 and 20, an access switch below them with one PC per VLAN,
 * and a router above, cabled to a routed port on each distribution switch.
 */
function campus() {
  const net = new Topology();
  const [d1, d2, acc] = ['D1', 'D2', 'ACC'].map((h) => net.add(new Switch(h))) as [Switch, Switch, Switch];
  const r = net.add(new Router('R1'));
  const [a, b] = ['A', 'B'].map((h) => net.add(new Pc(h))) as [Pc, Pc];
  net.connect(d1.iface('g0/1'), acc.iface('g0/1'));
  net.connect(d2.iface('g0/1'), acc.iface('g0/2'));
  net.connect(d1.iface('g0/2'), d2.iface('g0/2'));
  net.connect(a.nic, acc.iface('g0/3'));
  net.connect(b.nic, acc.iface('g0/4'));
  net.connect(d1.iface('g0/8'), r.iface('g0/0'));
  net.connect(d2.iface('g0/8'), r.iface('g0/1'));
  const vlans = 'conf t\nvlan 10\nvlan 20\n';
  ios(acc, `${vlans}int range g0/1 - 2\nswitchport mode trunk\nint g0/3\nswitchport access vlan 10\nint g0/4\nswitchport access vlan 20`);
  const dist = (sw: Switch, n: number) => ios(sw, `${vlans}ip routing\nint range g0/1 - 2\nswitchport mode trunk
    int vlan 10\nip address 10.0.10.${n + 1} 255.255.255.0\nno shut\nstandby 10 ip 10.0.10.1\nstandby 10 priority ${n === 1 ? 110 : 100}\nstandby 10 preempt
    int vlan 20\nip address 10.0.20.${n + 1} 255.255.255.0\nno shut\nstandby 20 ip 10.0.20.1\nstandby 20 priority ${n === 2 ? 110 : 100}\nstandby 20 preempt
    int g0/8\nno switchport\nip address 10.9.${n}.2 255.255.255.252
    router ospf 1\nnetwork 10.0.0.0 0.255.255.255 area 0\npassive-interface vlan 20`);
  dist(d1, 1);
  dist(d2, 2);
  ios(r, `conf t\nint g0/0\nip address 10.9.1.1 255.255.255.252\nno shut\nint g0/1\nip address 10.9.2.1 255.255.255.252\nno shut\nint lo0\nip address 192.0.2.1 255.255.255.255\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0`);
  a.configure('10.0.10.10', 24, '10.0.10.1');
  b.configure('10.0.20.10', 24, '10.0.20.1');
  net.converge();
  const ping = (from: Pc, to: string) => {
    warmUp(from, to);
    const p = from.ping(to, 2);
    net.run();
    return p.every((x) => x.success);
  };
  return { net, d1, d2, acc, r, a, b, ping };
}

describe('Layer 3 switch', () => {
  beforeEach(() => resetMacAllocator());

  it('routes between VLANs behind an HSRP gateway, and out of a routed port with OSPF', () => {
    const { d1, r, a, b, ping } = campus();
    expect(ios(d1, 'show standby brief')).toMatch(/Vl10\s+10\s+110 P Active/);
    expect(ios(d1, 'show standby brief')).toMatch(/Vl20\s+20\s+100 P Standby/);
    expect(ping(a, '10.0.20.10')).toBe(true);
    expect(ping(a, '192.0.2.1')).toBe(true);
    expect(ping(b, '192.0.2.1')).toBe(true);
    expect(a.arpTable.get('10.0.10.1')?.mac).toBe('0000.0c07.ac0a');
    expect(ios(r, 'show ip route ospf')).toMatch(/10\.0\.10\.0\/24 \[110\/2\] via 10\.9\.\d\.2/);
    expect(ios(d1, 'show interfaces status')).toMatch(/Gi0\/8\s+connected\s+routed/);
    expect(ios(d1, 'show vlan brief')).not.toContain('Gi0/8');
  });

  it('keeps the gateway when the active switch dies', () => {
    const { net, d1, d2, a, ping } = campus();
    expect(ping(a, '192.0.2.1')).toBe(true);
    d1.powered = false;
    for (let k = 0; k < 4; k++) net.converge();
    expect(ios(d2, 'show standby brief')).toMatch(/Vl10\s+10\s+100 P Active/);
    expect(ping(a, '192.0.2.1')).toBe(true);
  });

  it('filters on an SVI, and on a switchport both ways', () => {
    const { d1, d2, acc, a, b, ping } = campus();
    for (const d of [d1, d2]) ios(d, 'conf t\nip access-list extended USERS\ndeny icmp any host 192.0.2.1\npermit ip any any\nint vlan 10\nip access-group USERS in');
    expect(ping(a, '192.0.2.1')).toBe(false);
    expect(ping(a, '10.0.20.10')).toBe(true);
    expect(ping(b, '192.0.2.1')).toBe(true);
    ios(acc, 'conf t\naccess-list 100 deny icmp any any\naccess-list 100 permit ip any any\nint g0/4\nip access-group 100 in');
    expect(ping(b, '192.0.2.1')).toBe(false);
    ios(acc, 'conf t\nint g0/4\nno ip access-group 100 in');
    expect(ping(b, '192.0.2.1')).toBe(true);
    ios(acc, 'conf t\nint g0/4\nip access-group 100 out');
    expect(ping(b, '192.0.2.1')).toBe(false);
  });

  it('routes IPv6 between SVIs', () => {
    const { net, d1, d2, a, b } = campus();
    d2.powered = false;
    ios(d1, 'conf t\nipv6 unicast-routing\nint vlan 10\nipv6 address 2001:db8:10::1/64\nint vlan 20\nipv6 address 2001:db8:20::1/64');
    for (const pc of [a, b]) pc.autoconfigureIpv6();
    for (let k = 0; k < 3; k++) net.converge();
    expect(ios(d1, 'show ipv6 route connected')).toContain('2001:DB8:20::/64');
    const target = b.nic.ipv6!.addresses.find((x) => x.address.startsWith('2001'))!.address;
    a.pingAny(target, 2);
    net.run();
    const p = a.pingAny(target, 2);
    net.run();
    expect(p.at(-1)!.success).toBe(true);
  });

  it('bundles routed ports, and gives a DHCP lease from an SVI', () => {
    const net = new Topology();
    const [x, y] = ['X', 'Y'].map((h) => net.add(new Switch(h))) as [Switch, Switch];
    const pc = net.add(new Pc('PC'));
    net.connect(x.iface('g0/1'), y.iface('g0/1'));
    net.connect(x.iface('g0/2'), y.iface('g0/2'));
    net.connect(pc.nic, x.iface('g0/3'));
    for (const [sw, n] of [[x, 1], [y, 2]] as const) ios(sw, `conf t\nip routing\nint range g0/1 - 2\nno switchport\nchannel-group 1 mode active\nint po1\nno switchport\nip address 10.0.0.${n} 255.255.255.252`);
    net.converge();
    expect(ios(x, 'show etherchannel summary')).toMatch(/Po1\((RU|SU)\).*Gi0\/1\(P\).*Gi0\/2\(P\)/);
    warmUp(x, '10.0.0.2');
    expect(ios(x, 'ping 10.0.0.2')).toContain('!!!!!');
    ios(x, 'conf t\nint vlan 1\nip address 10.1.1.1 255.255.255.0\nno shut\nip dhcp pool LAN\nnetwork 10.1.1.0 255.255.255.0\ndefault-router 10.1.1.1');
    pc.renew();
    net.run();
    expect(pc.nic.ip?.address).toMatch(/^10\.1\.1\./);
  });

  it('refuses what a switchport cannot do, and saves the rest', () => {
    const { net, d1 } = campus();
    const plain = net.add(new Switch('L2'));
    expect(() => ios(plain, 'conf t\nrouter ospf 1')).toThrow('IP routing not enabled');
    expect(() => ios(plain, 'conf t\nint g0/1\nstandby 1 ip 10.0.0.1')).toThrow('Invalid input');
    expect(() => ios(plain, 'conf t\nint g0/1\nip address 10.0.0.1 255.255.255.0')).toThrow('Invalid input');
    const before = runningConfig(d1);
    expect(before).toContain('interface GigabitEthernet0/8\n no switchport\n ip address 10.9.1.2 255.255.255.252');
    ios(d1, 'write memory');
    d1.reload();
    expect(runningConfig(d1)).toBe(before);
    ios(d1, 'conf t\nint g0/8\nswitchport');
    expect(runningConfig(d1)).not.toContain('10.9.1.2');
  });
});
