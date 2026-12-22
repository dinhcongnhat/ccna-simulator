import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, createShell, Pc, Router, runningConfig, Switch, Topology } from '../src/index';
import { roundTrip, settle, show, type } from './kit';

const GROUP = '239.1.1.1';
const send = (net: Topology, pc: Pc, group = GROUP, count = 10) => {
  pc.stream(group, { count });
  net.run();
};
const got = (pc: Pc, group = GROUP) => {
  const all = [...pc.igmp.received.values()].filter((r) => r.group === group);
  return all.length ? { packets: all.at(-1)!.packets, duplicates: all.at(-1)!.duplicates } : { packets: 0, duplicates: 0 };
};

/** SRC - R1 - R2(RP) - R3 - SW - A, B; and R1 - R3 directly, which is the short way. */
function campus(mode = 'sparse', rp = true) {
  const net = new Topology();
  const [r1, r2, r3] = ['R1', 'R2', 'R3'].map((n) => net.add(new Router(n, '4ge'))) as [Router, Router, Router];
  const [src, a, b] = ['SRC', 'A', 'B'].map((n) => net.add(new Pc(n))) as [Pc, Pc, Pc];
  const sw = net.add(new Switch('SW'));
  net.connect(src.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r2.iface('g0/2'), r3.iface('g0/2'));
  net.connect(r1.iface('g0/3'), r3.iface('g0/3'));
  net.connect(r3.iface('g0/0'), sw.iface('g0/1'));
  net.connect(a.nic, sw.iface('g0/2'));
  net.connect(b.nic, sw.iface('g0/3'));
  const config = (r: Router, addresses: Record<string, string>, lo: string) => {
    expect(type(r, `ip multicast-routing\ninterface lo0\nip address ${lo} 255.255.255.255\nip pim ${mode}-mode\n${Object.entries(addresses).map(([i, a]) => `interface ${i}\nip address ${a} 255.255.255.0\nip pim ${mode}-mode\nno shutdown`).join('\n')}\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0\nexit${rp ? '\nip pim rp-address 2.2.2.2' : ''}`)).toEqual([]);
  };
  config(r1, { 'g0/0': '10.1.0.1', 'g0/1': '10.12.0.1', 'g0/3': '10.13.0.1' }, '1.1.1.1');
  config(r2, { 'g0/1': '10.12.0.2', 'g0/2': '10.23.0.2' }, '2.2.2.2');
  config(r3, { 'g0/0': '10.3.0.1', 'g0/2': '10.23.0.3', 'g0/3': '10.13.0.3' }, '3.3.3.3');
  src.configure('10.1.0.10', 24, '10.1.0.1');
  a.configure('10.3.0.10', 24, '10.3.0.1');
  b.configure('10.3.0.11', 24, '10.3.0.1');
  settle(net, 5, 30_000);
  return { net, r1, r2, r3, sw, src, a, b };
}

describe('multicast', () => {
  it('builds a shared tree to the RP, moves to the shortest path, and reaches only who joined', () => {
    const { net, r1, r2, r3, sw, src, a, b } = campus();
    expect(show(r1, 'show ip pim neighbor')).toMatch(/10\.12\.0\.2 +GigabitEthernet0\/1/);
    a.igmp.join(a.nic, GROUP);
    settle(net, 1, 30_000);
    expect(show(r3, 'show ip igmp groups')).toMatch(/239\.1\.1\.1 +GigabitEthernet0\/0 .*10\.3\.0\.10/);
    expect(show(r3, 'show ip mroute')).toMatch(/\(\*, 239\.1\.1\.1\).*RP 2\.2\.2\.2, flags: SCJ\n {2}Incoming interface: GigabitEthernet0\/2, RPF nbr 10\.23\.0\.2/);
    expect(show(r2, 'show ip mroute')).toMatch(/\(\*, 239\.1\.1\.1\)[^\n]*flags: S\n[^\n]*Null[^\n]*\n[^\n]*\n {4}GigabitEthernet0\/2/);
    const before = b.nic.counters.in;
    send(net, src);
    expect(got(a).packets).toBe(10);
    expect(got(a).duplicates).toBeLessThanOrEqual(1);
    expect(got(b).packets).toBe(0);
    expect(b.nic.counters.in - before).toBe(0);
    // Now by the direct link, without the RP.
    expect(show(r3, `show ip mroute ${GROUP}`)).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*flags: CT\n {2}Incoming interface: GigabitEthernet0\/3, RPF nbr 10\.13\.0\.1/);
    expect(show(r1, 'show ip mroute')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*flags: FT/);
    settle(net, 2, 30_000);
    const through = r2.multicast.find(GROUP, '10.1.0.10')!.packets;
    send(net, src);
    expect(got(a)).toEqual({ packets: 10, duplicates: 0 });
    expect(r2.multicast.find(GROUP, '10.1.0.10')!.packets - through).toBeLessThanOrEqual(1);
    expect(show(sw, 'show ip igmp snooping groups')).toMatch(/1 +239\.1\.1\.1 +igmp +v2 +Gi0\/2\n?$/);
    expect(show(sw, 'show ip igmp snooping mrouter')).toContain('Gi0/1(dynamic)');

    b.igmp.join(b.nic, GROUP);
    net.run();
    a.igmp.leave(a.nic, GROUP);
    net.run();
    settle(net, 1);
    send(net, src);
    expect(got(b).packets).toBe(10);
    b.igmp.leave(b.nic, GROUP);
    net.run();
    settle(net, 2);
    expect(show(r3, 'show ip igmp groups')).not.toContain(GROUP);
    expect(show(r1, 'show ip mroute')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*P/);
  });

  it('stays on the shared tree when told to, and stops when the RP is gone', () => {
    const { net, r2, r3, src, a } = campus();
    expect(type(r3, 'ip pim spt-threshold infinity')).toEqual([]);
    a.igmp.join(a.nic, GROUP);
    settle(net, 1);
    send(net, src);
    send(net, src);
    expect(got(a).packets).toBe(10);
    expect(r3.multicast.find(GROUP, '10.1.0.10')?.spt ?? false).toBe(false);
    expect(type(r2, 'interface lo0\nshutdown')).toEqual([]);
    settle(net, 8, 30_000);
    a.igmp.received.clear();
    send(net, src);
    expect(got(a).packets).toBe(0);
  });

  it('floods and prunes in dense mode, and grafts when somebody joins', () => {
    const { net, r1, r3, src, a } = campus('dense', false);
    send(net, src);
    expect(got(a).packets).toBe(0);
    expect(show(r1, 'show ip mroute')).toMatch(/\(10\.1\.0\.10, 239\.1\.1\.1\)[^\n]*flags: [^\n]*D/);
    expect(r1.multicast.outgoing(r1.multicast.find(GROUP, '10.1.0.10')!).size).toBe(0);
    a.igmp.join(a.nic, GROUP);
    net.run();
    send(net, src);
    expect(got(a).packets).toBe(10);
    expect(got(a).duplicates).toBe(0);
    expect(show(r3, 'show ip mroute')).toContain('Forward/Dense');
  });

  it('serves source-specific groups with IGMPv3, from the asked sender only', () => {
    const { net, r1, r2, r3, src, a, b } = campus('sparse', false);
    for (const r of [r1, r2, r3]) expect(type(r, 'ip pim ssm default')).toEqual([]);
    expect(type(r3, 'interface g0/0\nip igmp version 3')).toEqual([]);
    settle(net, 1);
    a.igmp.join(a.nic, '232.1.1.1', '10.1.0.10');
    b.igmp.join(b.nic, '232.1.1.1', '10.1.0.99');
    settle(net, 1);
    send(net, src, '232.1.1.1');
    expect(got(a, '232.1.1.1').packets).toBe(10);
    expect(got(b, '232.1.1.1').packets).toBe(0);
    expect(show(r3, 'show ip mroute 232.1.1.1')).toMatch(/\(10\.1\.0\.10, 232\.1\.1\.1\)[^\n]*flags: sCT/);
    expect(show(r3, 'show ip igmp groups detail')).toContain('INCLUDE');
  });

  it('learns the RP from a bootstrap router', () => {
    const { net, r1, r2, r3, src, a } = campus('sparse', false);
    expect(type(r1, 'ip pim bsr-candidate lo0 30 10')).toEqual([]);
    expect(type(r2, 'ip pim rp-candidate lo0 priority 5')).toEqual([]);
    settle(net, 2, 30_000);
    expect(show(r3, 'show ip pim rp mapping')).toMatch(/Group\(s\) 224\.0\.0\.0\/4\n {2}RP 2\.2\.2\.2[^\n]*\n {4}Info source: 1\.1\.1\.1/);
    expect(show(r1, 'show ip pim bsr-router')).toContain('This system is the Bootstrap Router');
    a.igmp.join(a.nic, GROUP);
    settle(net, 1);
    send(net, src);
    expect(got(a).packets).toBe(10);
  });

  it('answers a ping to a group from every router that joined, and shows the way back', () => {
    const { net, r1, r2, r3 } = campus();
    expect(type(r3, `interface lo0\nip igmp join-group ${GROUP}`)).toEqual([]);
    expect(type(r2, `interface lo0\nip igmp join-group ${GROUP}`)).toEqual([]);
    settle(net, 2);
    const out = new CliSession(r1, { loggedIn: true, privilege: 15 }).execute(`ping ${GROUP} repeat 3`);
    expect(out).toMatch(/Reply to request \d from 3\.3\.3\.3, \d+ ms/);
    expect(out).toMatch(/Reply to request \d from 2\.2\.2\.2, \d+ ms/);
    expect(show(r3, 'show ip rpf 10.1.0.10')).toContain('RPF interface: GigabitEthernet0/3');
    expect(type(r3, 'ip mroute 10.1.0.0 255.255.255.0 10.23.0.2')).toEqual([]);
    expect(show(r3, 'show ip rpf 10.1.0.10')).toMatch(/GigabitEthernet0\/2[\s\S]*multicast \(static\)/);
  });

  it('lets one of two routers forward to a LAN they share', () => {
    const net = new Topology();
    const [r1, r2, r3] = ['R1', 'R2', 'R3'].map((n) => net.add(new Router(n, '3ge'))) as [Router, Router, Router];
    const [src, a] = ['SRC', 'A'].map((n) => net.add(new Pc(n))) as [Pc, Pc];
    const [up, down] = ['UP', 'DOWN'].map((n) => net.add(new Switch(n))) as [Switch, Switch];
    net.connect(src.nic, up.iface('g0/1'));
    net.connect(r1.iface('g0/0'), up.iface('g0/2'));
    net.connect(r2.iface('g0/0'), up.iface('g0/3'));
    net.connect(r1.iface('g0/1'), down.iface('g0/2'));
    net.connect(r2.iface('g0/1'), down.iface('g0/3'));
    net.connect(r3.iface('g0/0'), down.iface('g0/4'));
    net.connect(r3.iface('g0/1'), a.nic);
    const pim = (r: Router, ip: Record<string, string>) => expect(type(r, `ip multicast-routing\n${Object.entries(ip).map(([i, x]) => `interface ${i}\nip address ${x} 255.255.255.0\nip pim dense-mode\nno shutdown`).join('\n')}\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0`)).toEqual([]);
    pim(r1, { 'g0/0': '10.1.0.1', 'g0/1': '10.2.0.1' });
    pim(r2, { 'g0/0': '10.1.0.2', 'g0/1': '10.2.0.2' });
    pim(r3, { 'g0/0': '10.2.0.3', 'g0/1': '10.3.0.3' });
    src.configure('10.1.0.10', 24, '10.1.0.1');
    a.configure('10.3.0.10', 24, '10.3.0.3');
    settle(net, 5, 30_000);
    a.igmp.join(a.nic, GROUP);
    settle(net, 1);
    send(net, src);
    expect(got(a).packets).toBe(10);
    send(net, src);
    expect(got(a)).toEqual({ packets: 10, duplicates: 0 });
    const on = [r1, r2].map((r) => r.multicast.find(GROUP, '10.1.0.10')!.asserts.get(r.iface('g0/1'))?.mine);
    expect(on.sort()).toEqual([false, true]);
  });

  it('carries groups through a GRE tunnel and inside a VRF', () => {
    const net = new Topology();
    const [r1, r2] = ['R1', 'R2'].map((n) => net.add(new Router(n, '3ge'))) as [Router, Router];
    const [src, a] = ['SRC', 'A'].map((n) => net.add(new Pc(n))) as [Pc, Pc];
    net.connect(r1.iface('g0/0'), r2.iface('g0/0'));
    net.connect(src.nic, r1.iface('g0/1'));
    net.connect(a.nic, r2.iface('g0/1'));
    const side = (r: Router, n: number) => expect(type(r, `vrf definition KH\naddress-family ipv4\nexit\nexit\nip multicast-routing vrf KH\ninterface g0/0\nip address 192.0.2.${n} 255.255.255.0\nno shutdown\ninterface g0/1\nvrf forwarding KH\nip address 10.${n}.0.1 255.255.255.0\nip pim sparse-mode\nno shutdown\ninterface tunnel0\nvrf forwarding KH\nip address 10.0.0.${n} 255.255.255.252\ntunnel source g0/0\ntunnel destination 192.0.2.${3 - n}\nip pim sparse-mode\nexit\nip route vrf KH 10.${3 - n}.0.0 255.255.255.0 10.0.0.${3 - n}\nip pim vrf KH rp-address 10.0.0.1`)).toEqual([]);
    side(r1, 1);
    side(r2, 2);
    src.configure('10.1.0.10', 24, '10.1.0.1');
    a.configure('10.2.0.10', 24, '10.2.0.1');
    settle(net, 3, 30_000);
    a.igmp.join(a.nic, GROUP);
    settle(net, 1);
    send(net, src);
    expect(got(a).packets).toBe(10);
    expect(show(r2, 'show ip mroute vrf KH')).toContain('Tunnel0');
    expect(show(r2, 'show ip mroute')).toContain('not enabled');
    roundTrip(r2, new Router('R2', '3ge'));
  });

  it('snoops: a querier where there is no router, static ports, and flooding when it is off', () => {
    const net = new Topology();
    const sw = net.add(new Switch('SW'));
    const [src, a, b] = ['SRC', 'A', 'B'].map((n) => net.add(new Pc(n))) as [Pc, Pc, Pc];
    [src, a, b].forEach((p, k) => (net.connect(p.nic, sw.iface(`g0/${k + 1}`)), p.configure(`10.0.0.${k + 10}`, 24)));
    settle(net, 2);
    a.igmp.join(a.nic, GROUP);
    net.run();
    send(net, src);
    expect(got(a).packets).toBe(10);
    // Only the port that asked for it.
    let quiet = b.nic.counters.in;
    send(net, src);
    expect(b.nic.counters.in - quiet).toBe(0);
    // Nobody asks again, so the switch forgets, and with nobody to tell it who listens it floods.
    settle(net, 10, 30_000);
    quiet = b.nic.counters.in;
    send(net, src);
    expect(b.nic.counters.in - quiet).toBe(10);
    expect(type(sw, 'interface vlan 1\nip address 10.0.0.1 255.255.255.0\nno shutdown\nexit\nip igmp snooping querier')).toEqual([]);
    settle(net, 12, 30_000);
    a.igmp.received.clear();
    quiet = b.nic.counters.in;
    send(net, src);
    expect(got(a).packets).toBe(10);
    expect(b.nic.counters.in - quiet).toBe(0);
    expect(show(sw, 'show ip igmp snooping querier')).toMatch(/1 +10\.0\.0\.1 +v2 +Switch/);
    b.igmp.join(b.nic, GROUP);
    b.igmp.leave(b.nic, GROUP);
    net.run();
    expect(type(sw, `ip igmp snooping vlan 1 static ${GROUP} interface g0/3`)).toEqual([]);
    const before = b.nic.counters.in;
    send(net, src);
    expect(b.nic.counters.in - before).toBe(10);
    roundTrip(sw, new Switch('SW'));
    expect(type(sw, `no ip igmp snooping vlan 1 static ${GROUP} interface g0/3\nno ip igmp snooping`)).toEqual([]);
    const flooded = b.nic.counters.in;
    send(net, src);
    expect(b.nic.counters.in - flooded).toBe(10);
  });

  it('has a tool on the PC, keeps the settings, and refuses what does not fit', () => {
    const { net, r3, src, a } = campus();
    expect(createShell(a).execute(`mcast join ${GROUP}`)).toContain('Listening');
    settle(net, 1);
    expect(createShell(src).execute(`mcast send ${GROUP} -n 5`)).toContain('Sent 5 packets');
    expect(createShell(a).execute('mcast show')).toMatch(/239\.1\.1\.1 +10\.1\.0\.10 +5 +0/);
    expect(createShell(a).execute('mcast join 10.0.0.1')).toContain('Illegal multicast');
    const copy = new Topology().add(new Pc('A'));
    configureDevice(copy, captureDevice(a));
    expect(copy.igmp.joins(copy.nic)).toEqual([{ group: GROUP }]);
    expect(type(r3, 'access-list 10 permit 239.0.0.0 0.255.255.255\ninterface g0/0\nip pim dr-priority 5\nip igmp access-group 10\nip igmp limit 20\nip igmp static-group 239.5.5.5\nip multicast boundary 10\nexit\nip pim rp-address 1.1.1.1 10 override\nip pim ssm range 10')).toEqual([]);
    expect(runningConfig(r3)).toContain(' ip pim dr-priority 5');
    roundTrip(r3, new Router('R3', '4ge'));
    expect(type(r3, 'interface g0/0\nip igmp join-group 224.0.0.5')[0]).toContain('reserved');
    for (const c of ['show ip mroute count', 'show ip pim interface', 'show ip pim rp', 'show ip pim rp mapping', 'show ip pim bsr-router', 'show ip igmp interface', 'show ip igmp interface g0/0']) expect(show(r3, c), c).not.toMatch(/Invalid|Incomplete|Ambiguous/);
  });

  it('learns the RP by Auto-RP, on sparse interfaces only with the listener', () => {
    const { net, r1, r2, r3, src, a } = campus('sparse', false);
    expect(type(r2, 'ip pim send-rp-announce lo0 scope 16')).toEqual([]);
    expect(type(r1, 'ip pim send-rp-discovery lo0 scope 16')).toEqual([]);
    settle(net, 4, 30_000);
    expect(r3.multicast.rp(GROUP)).toBeUndefined();
    for (const r of [r1, r2, r3]) expect(type(r, 'ip pim autorp listener')).toEqual([]);
    settle(net, 4, 30_000);
    expect(show(r3, 'show ip pim rp mapping')).toMatch(/Group\(s\) 224\.0\.0\.0\/4\n {2}RP 2\.2\.2\.2 \(\?\), v2v1\n {4}Info source: 1\.1\.1\.1 \(\?\), elected via Auto-RP/);
    expect(show(r1, 'show ip pim rp mapping')).toContain('This system is an RP-mapping agent');
    a.igmp.join(a.nic, GROUP);
    settle(net, 1, 30_000);
    send(net, src);
    expect(got(a).packets).toBe(10);
    roundTrip(r1, new Router('R1', '4ge'));
    roundTrip(r2, new Router('R2', '4ge'));
    // The highest address wins, and a lost candidate is forgotten.
    expect(type(r3, 'ip pim send-rp-announce lo0 scope 16')).toEqual([]);
    settle(net, 3, 30_000);
    expect(r1.multicast.rp(GROUP)).toBe('3.3.3.3');
    expect(type(r3, 'no ip pim send-rp-announce lo0')).toEqual([]);
    settle(net, 8, 30_000);
    expect(r1.multicast.rp(GROUP)).toBe('2.2.2.2');
  });

  it('floods Auto-RP in sparse-dense mode without the listener', () => {
    const { net, r1, r2, r3 } = campus('sparse-dense', false);
    type(r2, 'ip pim send-rp-announce lo0 scope 16');
    type(r1, 'ip pim send-rp-discovery scope 16');
    settle(net, 4, 30_000);
    expect(r3.multicast.rp(GROUP)).toBe('2.2.2.2');
  });
});
