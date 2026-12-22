import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, Firewall, Router, runningConfig, Topology } from '../src/index';

/** Routers in a row, R1 to Rn: link k is 2001:db8:k::/64 (and 10.0.k.0/24), Rn has n in the last place, and Lo0 is n. */
function chain(n: number) {
  const net = new Topology();
  const r = Array.from({ length: n }, (_, k) => net.add(new Router(`R${k + 1}`)));
  for (let k = 0; k < n - 1; k++) net.connect(r[k]!.iface('g0/1'), r[k + 1]!.iface('g0/0'));
  r.forEach((d, k) => {
    type(d, `ipv6 unicast-routing\ninterface lo0\nip address ${k + 1}.${k + 1}.${k + 1}.${k + 1} 255.255.255.255\nipv6 address 2001:db8:ff::${k + 1}/128`);
    if (k > 0) type(d, `interface g0/0\nip address 10.0.${k}.${k + 1} 255.255.255.0\nipv6 address 2001:db8:${k}::${k + 1}/64\nno shutdown`);
    if (k < n - 1) type(d, `interface g0/1\nip address 10.0.${k + 1}.${k + 1} 255.255.255.0\nipv6 address 2001:db8:${k + 1}::${k + 1}/64\nno shutdown`);
  });
  net.converge();
  return { net, r };
}

function type(d: Router, lines: string): string[] {
  const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
  cli.execute('configure terminal');
  return lines.split('\n').map((l) => cli.execute(l.trim())).filter(Boolean);
}
const show = (d: Router, line: string) => new CliSession(d, { loggedIn: true, privilege: 15 }).execute(line);
const reaches = (net: Topology, d: Router, dst: string) => {
  const p = d.pingAny(dst, 3);
  net.run();
  return p.at(-1)!.success;
};
/** The configuration survives being saved and typed again. */
function roundTrip(d: Router) {
  const before = runningConfig(d);
  const net = new Topology();
  const again = net.add(new Router(d.hostname));
  configureDevice(again, captureDevice(d));
  const strip = (t: string) => t.replace(/Current configuration.*/, '');
  expect(strip(runningConfig(again))).toBe(strip(before));
}

describe('OSPFv3', () => {
  it('elects a DR by router ID, floods prefixes, and carries areas and outside routes', () => {
    const { net, r } = chain(4);
    // Areas 1 - 0 - 2; R4 brings a static route in.
    type(r[0]!, 'ipv6 router ospf 1\ninterface g0/1\nipv6 ospf 1 area 1\ninterface lo0\nipv6 ospf 1 area 1');
    type(r[1]!, 'ipv6 router ospf 1\ninterface g0/0\nipv6 ospf 1 area 1\ninterface g0/1\nipv6 ospf 1 area 0\nipv6 ospf priority 10');
    type(r[2]!, 'ipv6 router ospf 1\ninterface g0/0\nipv6 ospf 1 area 0\ninterface g0/1\nipv6 ospf 1 area 2');
    type(r[3]!, 'ipv6 router ospf 1\nredistribute static\ninterface g0/0\nipv6 ospf 1 area 2\ninterface lo0\nipv6 ospf 1 area 2\nexit\nipv6 route 2001:db8:dead::/48 null0');
    net.converge();
    expect(show(r[1]!, 'show ipv6 ospf neighbor')).toMatch(/3\.3\.3\.3\s+1\s+FULL\/BDR/);
    const table = show(r[0]!, 'show ipv6 route ospf');
    expect(table).toMatch(/OI\s+2001:DB8:3::\/64 \[110\/3\]\n\s+via FE80::\S+, GigabitEthernet0\/1/);
    expect(table).toMatch(/OI\s+2001:DB8:FF::4\/128 \[110\/3\]/);
    expect(table).toMatch(/OE2 2001:DB8:DEAD::\/48 \[110\/20\]/);
    expect(reaches(net, r[0]!, '2001:db8:ff::4')).toBe(true);
    const db = show(r[1]!, 'show ipv6 ospf database');
    for (const title of ['Router Link States (Area 0)', 'Inter Area Prefix Link States (Area 1)', 'Link (Type-8) Link States (Area 0)', 'Intra Area Prefix Link States (Area 1)', 'Type-5 AS External Link States']) expect(db).toContain(title);
    // The packets are on the wire, to FF02::5 from the link-local address.
    net.trace.length = 0;
    net.converge();
    const hello = net.trace.map((t) => t.frame.payload).find((p) => p.kind === 'ipv6' && p.inner.kind === 'ospf');
    expect(hello).toMatchObject({ dst: 'ff02::5', hopLimit: 1 });
    expect(hello!.kind === 'ipv6' && hello!.src).toMatch(/^fe80::/);
    for (const d of r) roundTrip(d);
  });

  it('needs the same IPsec key at both ends, and works with the same link-local address everywhere', () => {
    const { net, r } = chain(3);
    const key = '0123456789abcdef0123456789abcdef';
    for (const d of r) type(d, 'ipv6 router ospf 1');
    r.forEach((d, k) => ['g0/0', 'g0/1'].forEach((i, j) => (j === 0 ? k > 0 : k < 2) && type(d, `interface ${i}\nipv6 address fe80::${k + 1} link-local\nipv6 ospf 1 area 0`)));
    type(r[2]!, 'interface lo0\nipv6 ospf 1 area 0');
    type(r[0]!, `interface g0/1\nipv6 ospf authentication ipsec spi 500 md5 ${key}`);
    net.converge();
    expect(show(r[0]!, 'show ipv6 ospf neighbor')).not.toContain('FULL');
    type(r[1]!, `interface g0/0\nipv6 ospf authentication ipsec spi 500 md5 ${key}`);
    net.converge();
    expect(show(r[0]!, 'show ipv6 ospf neighbor')).toContain('FULL');
    expect(reaches(net, r[0]!, '2001:db8:ff::3')).toBe(true);
    roundTrip(r[0]!);
  });
});

describe('OSPF virtual links', () => {
  const areas = ['0', '1', '2'];
  it.each(['ip', 'ipv6'])('join an area to the backbone across another (%s)', (v) => {
    // R1 -0- R2 -1- R3 -2- R4: area 2 has no border with the backbone.
    const { net, r } = chain(4);
    r.forEach((d, k) => {
      type(d, `${v === 'ip' ? '' : 'ipv6 '}router ospf 1`);
      if (k > 0) type(d, `interface g0/0\n${v} ospf 1 area ${areas[k - 1]}`);
      if (k < 3) type(d, `interface g0/1\n${v} ospf 1 area ${areas[k]}`);
    });
    type(r[3]!, `interface lo0\n${v} ospf 1 area 2`);
    net.converge();
    const far = v === 'ip' ? '4.4.4.4' : '2001:db8:ff::4';
    const table = () => show(r[0]!, `show ${v} route ospf`).toLowerCase();
    expect(table()).not.toContain(far);
    const cmd = `${v === 'ip' ? '' : 'ipv6 '}router ospf 1\narea 1 virtual-link `;
    type(r[1]!, `${cmd}3.3.3.3`);
    type(r[2]!, `${cmd}2.2.2.2`);
    net.converge();
    expect(table()).toContain(far);
    if (v === 'ip') {
      const ping = r[0]!.pingWith(far, { count: 3, source: '10.0.1.1' });
      net.run();
      expect(ping.at(-1)!.success).toBe(true);
      expect(show(r[1]!, 'show ip ospf virtual-links')).toMatch(/OSPF_VL0 to router 3\.3\.3\.3 is up[\s\S]*Adjacency State FULL/);
    } else expect(reaches(net, r[0]!, far)).toBe(true);
    roundTrip(r[1]!);
    type(r[1]!, `${v === 'ip' ? '' : 'ipv6 '}router ospf 1\nno area 1 virtual-link 3.3.3.3`);
    net.converge();
    expect(table()).not.toContain(far);
  });
});

describe('distance vector protocols for IPv6', () => {
  it('RIPng counts hops from the receiver and poisons what is lost', () => {
    const { net, r } = chain(3);
    r.forEach((d, k) => type(d, `${k > 0 ? 'interface g0/0\nipv6 rip CTY enable\n' : ''}${k < 2 ? 'interface g0/1\nipv6 rip CTY enable\n' : ''}interface lo0\nipv6 rip CTY enable`));
    net.converge();
    expect(show(r[0]!, 'show ipv6 route rip')).toMatch(/R\s+2001:DB8:FF::3\/128 \[120\/3\]/);
    expect(reaches(net, r[0]!, '2001:db8:ff::3')).toBe(true);
    roundTrip(r[1]!);
    type(r[2]!, 'interface lo0\nshutdown');
    net.converge();
    expect(show(r[0]!, 'show ipv6 route rip')).not.toContain('FF::3');
  });

  it('EIGRP for IPv6 finds neighbors by link-local address and summarizes', () => {
    const { net, r } = chain(3);
    r.forEach((d, k) => type(d, `ipv6 router eigrp 100\nno shutdown\n${k > 0 ? 'interface g0/0\nipv6 eigrp 100\n' : ''}${k < 2 ? 'interface g0/1\nipv6 eigrp 100\n' : ''}`));
    type(r[2]!, 'interface lo0\nipv6 eigrp 100\ninterface lo1\nipv6 address 2001:db8:ff:1::1/64\nipv6 eigrp 100');
    net.converge();
    expect(show(r[0]!, 'show ipv6 eigrp neighbors')).toMatch(/fe80::/i);
    expect(show(r[0]!, 'show ipv6 route eigrp')).toMatch(/D\s+2001:DB8:FF::3\/128 \[90\/\d+\]/);
    type(r[2]!, 'interface g0/0\nipv6 summary-address eigrp 100 2001:db8:fe::/47');
    net.converge();
    const table = show(r[0]!, 'show ipv6 route eigrp');
    expect(table).toContain('2001:DB8:FE::/47');
    expect(table).not.toContain('2001:DB8:FF::3/128');
    expect(reaches(net, r[0]!, '2001:db8:ff::3')).toBe(true);
    roundTrip(r[2]!);
  });

  it('named mode runs both versions of IP with wide metrics, next to a classic neighbor', () => {
    const { net, r } = chain(3);
    const af = (d: Router, lines: string) => type(d, `router eigrp CONG-TY\naddress-family ipv4 unicast autonomous-system 100\n${lines}`);
    af(r[0]!, 'network 10.0.0.0\naf-interface g0/1\nhello-interval 3\nhold-time 9\nexit-af-interface\ntopology base\nvariance 2\nexit-af-topology\nexit-address-family\naddress-family ipv6 unicast autonomous-system 100\nexit-address-family');
    af(r[1]!, 'network 10.0.0.0\nnetwork 2.0.0.0\nexit-address-family\naddress-family ipv6 unicast autonomous-system 100\nexit-address-family');
    type(r[2]!, 'router eigrp 100\nnetwork 10.0.0.0\nnetwork 3.0.0.0');
    net.converge();
    expect(show(r[0]!, 'show ip route eigrp')).toMatch(/3\.3\.3\.3.*\[90\//);
    // Gigabit: (10^7/10^6 + 10) * 65536, divided by 128 for the routing table.
    expect(show(r[0]!, 'show ip eigrp topology')).toMatch(/10\.0\.1\.0\/24, 1 successors, FD is 1310720, RIB is 10240/);
    expect(show(r[0]!, 'show ipv6 route eigrp')).toContain('2001:DB8:FF::2/128');
    for (const d of r) roundTrip(d);
  });
});

describe('BGP address families and peer groups', () => {
  it('carries IPv6 routes over an IPv6 session and shares settings in a group', () => {
    const { net, r } = chain(3);
    type(r[0]!, 'router bgp 65001\nneighbor 2001:db8:1::2 remote-as 65002\naddress-family ipv6\nneighbor 2001:db8:1::2 activate\nnetwork 2001:db8:ff::1/128\nexit-address-family');
    const out = type(r[1]!, 'router bgp 65002\nneighbor KHACH peer-group\nneighbor KHACH description Khach hang\nneighbor 2001:db8:1::1 remote-as 65001\nneighbor 2001:db8:1::1 peer-group KHACH\nneighbor 2001:db8:2::3 remote-as 65003\nneighbor 2001:db8:2::3 peer-group KHACH\naddress-family ipv6 unicast\nneighbor KHACH activate\nneighbor KHACH default-originate\nexit-address-family');
    expect(out.filter((x) => !/^\*Mar .*(ADJCHANGE|NOTIFICATION)/.test(x))).toEqual([]);
    type(r[2]!, 'router bgp 65003\nneighbor 2001:db8:2::2 remote-as 65002\naddress-family ipv6\nneighbor 2001:db8:2::2 activate\nnetwork 2001:db8:ff::3/128');
    net.converge();
    expect(show(r[1]!, 'show bgp ipv6 unicast summary')).toMatch(/2001:DB8:1::1\s+4\s+65001/);
    const table = show(r[0]!, 'show ipv6 route bgp');
    expect(table).toMatch(/B\s+2001:DB8:FF::3\/128 \[20\/0\]\n\s+via 2001:DB8:1::2/);
    expect(table).toContain('B   ::/0');
    expect(show(r[1]!, 'show ip bgp peer-group')).toContain('Members: 2001:db8:1::1 2001:db8:2::3');
    const ping = r[0]!.pingAny('2001:db8:ff::3', 2);
    net.run();
    // The source is the link, which R3 does not know: it answers along its own default route.
    expect(ping.at(-1)!.success).toBe(true);
    for (const d of r) roundTrip(d);
    // What a member says itself wins over the group; taking it back leaves the group's value.
    type(r[1]!, 'router bgp 65002\nneighbor 2001:db8:1::1 description Rieng');
    expect(r[1]!.bgp!.neighbors.get('2001:db8:1::1')!.description).toBe('Rieng');
    type(r[1]!, 'router bgp 65002\nno neighbor 2001:db8:1::1 description');
    expect(r[1]!.bgp!.neighbors.get('2001:db8:1::1')!.description).toBe('Khach hang');
  });

  it('exchanges both families over one IPv4 session', () => {
    const { net, r } = chain(2);
    type(r[0]!, 'router bgp 65001\nneighbor 10.0.1.2 remote-as 65002\nnetwork 1.1.1.1 mask 255.255.255.255\naddress-family ipv6\nneighbor 10.0.1.2 activate\nnetwork 2001:db8:ff::1/128');
    type(r[1]!, 'router bgp 65002\nneighbor 10.0.1.1 remote-as 65001\naddress-family ipv6\nneighbor 10.0.1.1 activate');
    net.converge();
    expect(show(r[1]!, 'show ip route bgp')).toContain('1.1.1.1');
    expect(show(r[1]!, 'show ipv6 route bgp')).toMatch(/2001:DB8:FF::1\/128 \[20\/0\]\n\s+via 2001:DB8:1::1/);
  });
});

describe('a firewall in the IPv6 routing domain', () => {
  it('speaks OSPFv3 with the routers on both sides', () => {
    const net = new Topology();
    const r1 = net.add(new Router('R1'));
    const fw = net.add(new Firewall('FW1'));
    const r2 = net.add(new Router('R2'));
    net.connect(r1.iface('g0/0'), fw.iface('g0/0'));
    net.connect(fw.iface('g0/1'), r2.iface('g0/0'));
    for (const [d, n, k] of [[r1, 1, 1], [r2, 2, 2]] as const) type(d, `ipv6 unicast-routing\nipv6 router ospf 1\nrouter-id ${k}.${k}.${k}.${k}\ninterface g0/0\nipv6 address 2001:db8:${n}::1/64\nipv6 ospf 1 area 0\nno shutdown\ninterface lo0\nipv6 address 2001:db8:ff::${k}/128\nipv6 ospf 1 area 0`);
    type(fw as unknown as Router, 'ipv6 router ospf 1\nrouter-id 9.9.9.9\ninterface g0/0\nnameif outside\nipv6 address 2001:db8:1::9/64\nipv6 ospf 1 area 0\nno shutdown\ninterface g0/1\nnameif inside\nipv6 address 2001:db8:2::9/64\nipv6 ospf 1 area 0\nno shutdown');
    net.converge();
    const cli = new CliSession(fw, { loggedIn: true, privilege: 15 });
    expect(cli.execute('show ipv6 ospf neighbor').match(/FULL/g)).toHaveLength(2);
    expect(cli.execute('show ipv6 route')).toMatch(/2001:DB8:FF::2\/128 \[110\/1\d*\]/i);
    expect(show(r1, 'show ipv6 route ospf')).toContain('2001:DB8:FF::2/128');
    const text = runningConfig(fw);
    const again = new Topology().add(new Firewall('FW1'));
    configureDevice(again, captureDevice(fw));
    expect(runningConfig(again)).toContain('ipv6 router ospf 1\n router-id 9.9.9.9');
    expect(runningConfig(again).split('\n').length).toBe(text.split('\n').length);
  });
});
