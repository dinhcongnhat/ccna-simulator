import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

const vlans = ['vlan 10', 'vlan 20', 'vlan 30'];
const trunk = (...n: number[]) => n.flatMap((k) => [`interface g0/${k}`, 'switchport mode trunk']);
const wire = (t: Topology, a: Switch, x: number, b: Switch, y: number) => t.connect(a.iface(`g0/${x}`), b.iface(`g0/${y}`));

/** Three switches in a triangle: 1-2 on ports 1, 1-3 on ports 2 and 1, 2-3 on ports 2. */
function triangle(extra: string[] = []) {
  const t = new Topology();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch, Switch];
  for (const s of [a, b, c]) expect(type(s, [...vlans, ...trunk(1, 2), ...extra])).toEqual([]);
  wire(t, a, 1, b, 1);
  wire(t, a, 2, c, 1);
  wire(t, b, 2, c, 2);
  settle(t, 6, 1000);
  return { t, a, b, c };
}

function hosts(t: Topology, sw: Switch, ports: number[], first = 1): Pc[] {
  return ports.map((n, k) => {
    const pc = t.add(new Pc(`${sw.hostname}-PC${n}`));
    t.connect(pc.nic, sw.iface(`g0/${n}`));
    pc.configure(`10.0.0.${first + k}`, 24, '10.0.0.254');
    return pc;
  });
}

const reach = (t: Topology, from: Pc, to: Pc) => pings(t, from, to.nic.ip!.address);

describe('MST', () => {
  const region = ['spanning-tree mode mst', 'spanning-tree mst configuration', 'name CTY', 'revision 1', 'instance 1 vlan 10', 'instance 2 vlan 20,30', 'exit'];

  it('runs one tree per instance, with its own root', () => {
    const { t, a, b, c } = triangle(region);
    type(a, ['spanning-tree mst 1 priority 4096']);
    type(b, ['spanning-tree mst 2 root primary']);
    settle(t, 6, 1000);
    expect(show(a, 'show spanning-tree mst 1')).toMatch(/##### MST1 {4}vlans mapped: {3}10[\s\S]*this switch for MST1/);
    expect(show(b, 'show spanning-tree mst 2')).toMatch(/vlans mapped: {3}20,30[\s\S]*this switch for MST2/);
    // C blocks towards B for instance 1, and towards A for instance 2.
    expect(c.stp.blockedVlans(c.iface('g0/2'))).toContain(10);
    expect(c.stp.blockedVlans(c.iface('g0/2'))).not.toContain(20);
    expect(c.stp.blockedVlans(c.iface('g0/1'))).toEqual(expect.arrayContaining([20, 30]));
    expect(show(a, 'show spanning-tree mst configuration')).toMatch(/Name {6}\[CTY\]\nRevision {2}1 {5}Instances configured 3/);
    for (const s of [a, b, c]) roundTrip(s, new Switch(s.hostname, 8));
  });

  it('works beside a PVST+ switch at the edge of the region', () => {
    const { t, a, b, c } = triangle();
    for (const s of [a]) expect(type(s, region)).toEqual([]);
    settle(t, 8, 1000);
    expect(show(a, 'show spanning-tree mst 0')).toMatch(/Bound\(PVST\)/);
    const [x] = hosts(t, a, [5], 1);
    const [y] = hosts(t, c, [5], 2);
    for (const s of [a, c]) type(s, ['interface g0/5', 'switchport access vlan 10']);
    settle(t, 6, 1000);
    // No loop: somebody blocks, and the hosts still reach each other.
    const blocked = [a, b, c].flatMap((s) => [1, 2].filter((p) => s.stp.blockedVlans(s.iface(`g0/${p}`)).includes(10)));
    expect(blocked).toHaveLength(1);
    expect(reach(t, x!, y!)).toBe(true);
  });
});

describe('spanning tree guards and settings', () => {
  it('blocks a port whose BPDUs stop (loop guard)', () => {
    const { t, a, b, c } = triangle(['spanning-tree loopguard default']);
    type(a, ['spanning-tree vlan 1,10,20,30 root primary diameter 4']);
    settle(t, 6, 1000);
    expect(show(c, 'show spanning-tree vlan 10')).toMatch(/Max Age 14 sec {2}Forward Delay 10 sec/);
    const quiet = [b, c].find((s) => s.stp.blockedVlans(s.iface('g0/2')).includes(10))!;
    const loud = quiet === b ? c : b;
    type(loud, ['interface g0/2', 'spanning-tree bpdufilter enable']);
    settle(t, 4, 1000);
    expect(quiet.log.join('\n')).toMatch(/LOOPGUARD_BLOCK: Loop guard blocking port GigabitEthernet0\/2 on VLAN0010/);
    expect(show(quiet, 'show spanning-tree inconsistentports')).toMatch(/VLAN0010\s+GigabitEthernet0\/2\s+Loop Inconsistent/);
    type(loud, ['interface g0/2', 'no spanning-tree bpdufilter']);
    settle(t, 4, 1000);
    expect(quiet.log.join('\n')).toMatch(/LOOPGUARD_UNBLOCK/);
    roundTrip(a, new Switch('A', 8));
    roundTrip(loud, new Switch(loud.hostname, 8));
  });

  it('counts a cost per VLAN, and long costs', () => {
    const { t, a, b, c } = triangle();
    type(a, ['spanning-tree vlan 1,10,20,30 priority 4096']);
    type(c, ['interface g0/1', 'spanning-tree vlan 10 cost 200']);
    settle(t, 6, 1000);
    expect(c.stp.tree(10)!.rootPort!.name).toBe('GigabitEthernet0/2');
    expect(c.stp.tree(20)!.rootPort!.name).toBe('GigabitEthernet0/1');
    for (const s of [a, b, c]) type(s, ['spanning-tree pathcost method long']);
    settle(t, 4, 1000);
    expect(show(c, 'show spanning-tree vlan 20')).toMatch(/Cost {8}20000/);
    roundTrip(c, new Switch('C', 8));
  });
});

describe('VTP', () => {
  it('gives the VLANs of the server to clients, through a transparent switch', () => {
    const t = new Topology();
    const [srv, mid, cli] = ['SRV', 'MID', 'CLI'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch, Switch];
    type(srv, [...trunk(1), 'vtp domain CTY', 'vtp password bimat']);
    type(mid, [...trunk(1, 2), 'vtp mode transparent', 'vtp domain CTY']);
    type(cli, [...trunk(1), 'vtp mode client', 'vtp password bimat']);
    wire(t, srv, 1, mid, 1);
    wire(t, mid, 2, cli, 1);
    settle(t, 4, 1000);
    type(srv, ['vlan 10', 'name KETOAN', 'vlan 20', 'name KYTHUAT']);
    settle(t, 4, 1000);
    expect(show(cli, 'show vlan brief')).toMatch(/10 {3}KETOAN[\s\S]*20 {3}KYTHUAT/);
    expect(show(mid, 'show vlan brief')).not.toMatch(/KETOAN/);
    expect(show(cli, 'show vtp status')).toMatch(/VTP Domain Name {17}: CTY/);
    expect(new CliSession(cli, { loggedIn: true, privilege: 15 }).execute('show vtp counters')).toMatch(/digest errors {5}: 0/);
    const typed = new CliSession(cli, { loggedIn: true, privilege: 15 });
    typed.execute('configure terminal');
    expect(typed.execute('vlan 99')).toMatch(/not allowed when device is in CLIENT mode/);
    type(srv, ['no vlan 20']);
    settle(t, 4, 1000);
    expect(cli.vlans.has(20)).toBe(false);
    expect(cli.extras.vtp.revision).toBe(srv.extras.vtp.revision);
  });

  it('ignores a server with another password', () => {
    const t = new Topology();
    const [srv, cli] = ['SRV', 'CLI'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    type(srv, [...trunk(1), 'vtp domain CTY', 'vtp password mot', 'vlan 10']);
    type(cli, [...trunk(1), 'vtp mode client', 'vtp domain CTY', 'vtp password hai']);
    wire(t, srv, 1, cli, 1);
    settle(t, 4, 1000);
    expect(cli.vlans.has(10)).toBe(false);
    expect(cli.vtp.stats.badDigest).toBeGreaterThan(0);
  });
});

describe('trunk negotiation', () => {
  it('agrees on a trunk when one side wants it', () => {
    const t = new Topology();
    const [a, b] = ['A', 'B'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    for (const s of [a, b]) type(s, vlans);
    type(a, ['interface g0/1', 'switchport mode dynamic desirable', 'interface g0/2', 'switchport mode dynamic auto']);
    type(b, ['interface g0/1', 'switchport mode dynamic auto', 'interface g0/2', 'switchport mode dynamic auto']);
    wire(t, a, 1, b, 1);
    wire(t, a, 2, b, 2);
    settle(t, 4, 1000);
    expect([a, b].map((s) => s.iface('g0/1').mode)).toEqual(['trunk', 'trunk']);
    expect([a, b].map((s) => s.iface('g0/2').mode)).toEqual(['access', 'access']);
    expect(show(b, 'show interfaces g0/1 switchport')).toMatch(/Administrative Mode: dynamic auto\nOperational Mode: trunk/);
    roundTrip(b, new Switch('B', 8));
  });
});

describe('keeping hosts of a VLAN apart', () => {
  it('private VLANs: isolated, community and promiscuous ports', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW', 8));
    const [gw, i1, i2, c1, c2] = hosts(t, sw, [1, 2, 3, 4, 5]) as [Pc, Pc, Pc, Pc, Pc];
    expect(type(sw, ['vlan 101', 'private-vlan isolated'])).toEqual([expect.stringMatching(/transparent/)]);
    expect(type(sw, [
      'vtp mode transparent', 'vlan 101', 'private-vlan isolated', 'vlan 102', 'private-vlan community', 'vlan 100', 'private-vlan primary', 'private-vlan association 101,102',
      'interface g0/1', 'switchport private-vlan mapping 100 101,102', 'switchport mode private-vlan promiscuous',
      'interface range g0/2 - 3', 'switchport private-vlan host-association 100 101', 'switchport mode private-vlan host',
      'interface range g0/4 - 5', 'switchport private-vlan host-association 100 102', 'switchport mode private-vlan host',
    ])).toEqual([]);
    settle(t, 4, 1000);
    for (const h of [i1, i2, c1, c2]) expect(reach(t, h, gw)).toBe(true);
    expect(reach(t, gw, i1)).toBe(true);
    expect(reach(t, i1, i2)).toBe(false);
    expect(reach(t, i1, c1)).toBe(false);
    expect(reach(t, c1, c2)).toBe(true);
    expect(show(sw, 'show vlan private-vlan')).toMatch(/100 {5}101 {7}isolated {10}Gi0\/1, Gi0\/2, Gi0\/3/);
    roundTrip(sw, new Switch('SW', 8));
  });

  it('protected ports', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW', 8));
    const [a, b, c] = hosts(t, sw, [1, 2, 3]) as [Pc, Pc, Pc];
    type(sw, ['interface range g0/1 - 2', 'switchport protected']);
    settle(t, 3, 1000);
    expect(reach(t, a, b)).toBe(false);
    expect(reach(t, a, c)).toBe(true);
  });

  it('VLAN access maps and MAC access lists', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW', 8));
    const [a, b, c] = hosts(t, sw, [1, 2, 3]) as [Pc, Pc, Pc];
    expect(type(sw, ['ip access-list extended CHAN', 'permit icmp host 10.0.0.1 host 10.0.0.2', 'vlan access-map VM 10', 'match ip address CHAN', 'action drop', 'vlan access-map VM 20', 'action forward', 'vlan filter VM vlan-list 1'])).toEqual([]);
    settle(t, 3, 1000);
    expect(reach(t, a, b)).toBe(false);
    expect(reach(t, a, c)).toBe(true);
    expect(show(sw, 'show vlan filter')).toMatch(/VM is filtering VLANs:\n {2}1\n {2}Packets dropped: [1-9]/);
    expect(type(sw, ['no vlan filter VM vlan-list 1', 'mac access-list extended M', `deny host ${c.nic.mac} any`, 'permit any any', 'interface g0/3', 'mac access-group M in'])).toEqual([]);
    c.arpTable.clear();
    expect(reach(t, c, b)).toBe(false); // its ARP does not get in
    expect(show(sw, 'show mac access-lists')).toMatch(/deny host .* any \([1-9]/);
    roundTrip(sw, new Switch('SW', 8));
  });

  it('suspended VLANs, and addresses to drop', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW', 8));
    const [a, b] = hosts(t, sw, [1, 2]) as [Pc, Pc];
    type(sw, ['vlan 10', 'interface range g0/1 - 2', 'switchport access vlan 10']);
    settle(t, 3, 1000);
    expect(reach(t, a, b)).toBe(true);
    expect(type(sw, ['vlan 10', 'state suspend'])).toEqual([]);
    expect(reach(t, a, b)).toBe(false);
    type(sw, ['vlan 10', 'state active', `mac address-table static ${a.nic.mac} vlan 10 drop`]);
    expect(reach(t, a, b)).toBe(false);
    roundTrip(sw, new Switch('SW', 8));
    type(sw, [`no mac address-table static ${a.nic.mac} vlan 10`]);
    expect(reach(t, a, b)).toBe(true);
  });
});

describe('copies for an analyzer', () => {

  it('SPAN from a port, RSPAN across a trunk', () => {
    const t = new Topology();
    const [s1, s2] = ['S1', 'S2'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    const [a, b, near] = hosts(t, s1, [1, 2, 3]) as [Pc, Pc, Pc];
    const [far] = hosts(t, s2, [3], 9) as [Pc];
    wire(t, s1, 8, s2, 8);
    for (const s of [s1, s2]) type(s, [...trunk(8), 'vlan 99', 'remote-span']);
    expect(type(s1, ['monitor session 1 source interface g0/1', 'monitor session 1 destination interface g0/3', 'monitor session 2 source vlan 1 rx', 'monitor session 2 destination remote vlan 99'])).toEqual([]);
    expect(type(s2, ['monitor session 1 source remote vlan 99', 'monitor session 1 destination interface g0/3'])).toEqual([]);
    settle(t, 4, 1000);
    const before = [near.nic.counters.in, far.nic.counters.in];
    expect(reach(t, a, b)).toBe(true);
    expect(near.nic.counters.in - before[0]!).toBeGreaterThanOrEqual(6);
    expect(far.nic.counters.in - before[1]!).toBeGreaterThanOrEqual(6);
    expect(reach(t, a, near)).toBe(false); // a destination port does not switch
    roundTrip(s1, new Switch('S1', 8));
  });
});

describe('links together and links in reserve', () => {
  it('LACP: at most two links carry traffic, and one is not enough', () => {
    const t = new Topology();
    const [a, b] = ['A', 'B'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    for (const s of [a, b]) type(s, ['port-channel load-balance src-dst-ip', 'interface range g0/1 - 3', 'switchport mode trunk', 'channel-group 1 mode active', 'interface port-channel 1', 'lacp max-bundle 2', 'port-channel min-links 2']);
    for (const k of [1, 2, 3]) wire(t, a, k, b, k);
    settle(t, 6, 1000);
    expect(show(a, 'show etherchannel summary')).toMatch(/Po1\(SU\).*Gi0\/1\(P\).*Gi0\/2\(P\).*Gi0\/3\(H\)/);
    type(a, ['interface g0/1', 'shutdown']);
    settle(t, 4, 1000);
    expect(show(a, 'show etherchannel summary')).toMatch(/Gi0\/2\(P\).*Gi0\/3\(P\)/);
    type(a, ['interface g0/2', 'shutdown']);
    settle(t, 4, 1000);
    expect(show(a, 'show etherchannel summary')).toMatch(/Po1\(SD\)/);
    roundTrip(a, new Switch('A', 8));
  });

  it('FlexLinks: the second uplink takes over', () => {
    const t = new Topology();
    const [acc, dist] = ['ACC', 'DIST'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    const [a] = hosts(t, acc, [5], 1) as [Pc];
    const [b] = hosts(t, dist, [5], 2) as [Pc];
    expect(type(acc, ['interface g0/1', 'switchport backup interface g0/2 preemption mode forced', 'switchport backup interface g0/2 preemption delay 20'])).toEqual([]);
    wire(t, acc, 1, dist, 1);
    wire(t, acc, 2, dist, 2);
    settle(t, 4, 1000);
    expect(show(acc, 'show interfaces switchport backup')).toMatch(/Active Up\/Backup Standby/);
    expect(reach(t, a, b)).toBe(true);
    type(acc, ['interface g0/1', 'shutdown']);
    settle(t, 3, 1000);
    expect(show(acc, 'show interfaces switchport backup')).toMatch(/Active Down\/Backup Up/);
    expect(reach(t, a, b)).toBe(true);
    type(acc, ['interface g0/1', 'no shutdown']);
    settle(t, 4, 10_000);
    expect(show(acc, 'show interfaces switchport backup')).toMatch(/Active Up\/Backup Standby/);
    roundTrip(acc, new Switch('ACC', 8));
  });

  it('link-state tracking takes the servers down with the uplink', () => {
    const t = new Topology();
    const [acc, dist] = ['ACC', 'DIST'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch];
    hosts(t, acc, [5], 1);
    wire(t, acc, 1, dist, 1);
    type(acc, ['link state track 1', 'interface g0/1', 'link state group 1 upstream', 'interface g0/5', 'link state group 1 downstream']);
    settle(t, 3, 1000);
    expect(acc.iface('g0/5').isUp).toBe(true);
    type(dist, ['interface g0/1', 'shutdown']);
    settle(t, 3, 1000);
    expect(acc.iface('g0/5').isUp).toBe(false);
    expect(show(acc, 'show link state group')).toMatch(/Status: Enabled, Down[\s\S]*Gi0\/5\(Dis\)/);
    type(dist, ['interface g0/1', 'no shutdown']);
    settle(t, 3, 1000);
    expect(acc.iface('g0/5').isUp).toBe(true);
    roundTrip(acc, new Switch('ACC', 8));
  });
});

describe('the rest of a port', () => {
  it('QinQ carries the VLANs of a customer through one of ours', () => {
    const t = new Topology();
    const [ce1, pe1, pe2, ce2] = ['CE1', 'PE1', 'PE2', 'CE2'].map((n) => t.add(new Switch(n, 8))) as [Switch, Switch, Switch, Switch];
    for (const s of [ce1, ce2]) type(s, ['vlan 10', ...trunk(1), 'interface g0/5', 'switchport access vlan 10']);
    for (const s of [pe1, pe2]) expect(type(s, ['vlan 500', ...trunk(8), 'interface g0/1', 'switchport access vlan 500', 'switchport mode dot1q-tunnel', 'spanning-tree bpdufilter enable'])).toEqual([]);
    wire(t, ce1, 1, pe1, 1);
    wire(t, pe1, 8, pe2, 8);
    wire(t, pe2, 1, ce2, 1);
    const [a] = hosts(t, ce1, [5], 1) as [Pc];
    const [b] = hosts(t, ce2, [5], 2) as [Pc];
    settle(t, 5, 1000);
    expect(reach(t, a, b)).toBe(true);
    expect(pe1.vlans.has(10)).toBe(false);
    roundTrip(pe1, new Switch('PE1', 8));
  });

  it('ages secure addresses, tracks hosts and tests a cable', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW', 8));
    const [a, b] = hosts(t, sw, [1, 2]) as [Pc, Pc];
    expect(type(sw, ['ip device tracking', 'interface g0/1', 'switchport port-security', 'switchport port-security aging time 1', 'switchport port-security aging type inactivity', 'interface g0/3', 'auto qos voip cisco-phone', 'switchport host', 'power inline static max 15400', 'udld port aggressive', 'interface vlan 1', 'no autostate'])).toEqual([]);
    settle(t, 3, 1000);
    expect(reach(t, a, b)).toBe(true);
    expect(sw.iface('g0/1').portSecurity!.addresses).toHaveLength(1);
    expect(show(sw, 'show device-tracking database')).toMatch(/ARP 10\.0\.0\.1 .*Gi0\/1/);
    expect(show(sw, 'show cable-diagnostics tdr interface g0/1')).toMatch(/Pair A.*Normal/);
    settle(t, 7, 10_000);
    sw.ageSecure(sw.iface('g0/1').portSecurity!);
    expect(sw.iface('g0/1').portSecurity!.addresses).toHaveLength(0);
    roundTrip(sw, new Switch('SW', 8));
  });
});
