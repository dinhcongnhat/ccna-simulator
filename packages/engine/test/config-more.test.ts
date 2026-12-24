import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, Switch, Topology, resetMacAllocator } from '../src';
import { vrrpChecksum } from '../src/services/debug';
import { pings, roundTrip, settle, show, type } from './kit';

/** The configuration commands added for production: each one is typed, and then the network shows what it did. */

const ok = (d: Router | Switch, lines: string) => expect(type(d, lines)).toEqual([]);
beforeEach(() => resetMacAllocator());

/** Two routers on a switch with a PC, R1 with a second link that a track object watches. */
function lan() {
  const net = new Topology();
  const sw = net.add(new Switch('SW1'));
  const [r1, r2] = ['R1', 'R2'].map((n) => net.add(new Router(n))) as [Router, Router];
  const pc = net.add(new Pc('PC1'));
  const far = net.add(new Pc('FAR'));
  net.connect(pc.nic, sw.iface('g0/1'));
  net.connect(r1.iface('g0/0'), sw.iface('g0/2'));
  net.connect(r2.iface('g0/0'), sw.iface('g0/3'));
  net.connect(far.nic, r1.iface('g0/1'));
  pc.configure('10.0.0.10', 24, '10.0.0.254');
  ok(r1, 'interface g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.9.0.1 255.255.255.0\nno shutdown\ntrack 1 interface g0/1 line-protocol');
  ok(r2, 'interface g0/0\nip address 10.0.0.2 255.255.255.0\nno shutdown');
  net.converge();
  return { net, sw, r1, r2, pc, far };
}

describe('VRRP and GLBP settings', () => {
  it('VRRP gives the gateway away while a tracked interface is down', () => {
    const { net, r1, r2 } = lan();
    ok(r1, 'interface g0/0\nvrrp 1 ip 10.0.0.254\nvrrp 1 priority 110\nvrrp 1 track 1 decrement 20');
    ok(r2, 'interface g0/0\nvrrp 1 ip 10.0.0.254');
    settle(net);
    expect(r1.vrrp.groups()[0]!.state).toBe('Master');
    ok(r1, 'interface g0/1\nshutdown');
    settle(net);
    expect([r1, r2].map((r) => r.vrrp.groups()[0]!.state)).toEqual(['Backup', 'Master']);
    expect(show(r1, 'show vrrp')).toMatch(/Priority is 90 \(cfgd 110\)[\s\S]*Track object 1 state Down decrement 20/);
    ok(r1, 'interface g0/1\nno shutdown');
    settle(net);
    expect(r1.vrrp.groups()[0]!.state).toBe('Master');
    roundTrip(r1, new Router('R1'));
  });

  it('VRRP ignores advertisements with another key or another interval', () => {
    const { net, r1, r2 } = lan();
    ok(r1, 'interface g0/0\nvrrp 1 ip 10.0.0.254\nvrrp 1 authentication md5 key-string one\nvrrp 1 timers advertise 2');
    ok(r2, 'interface g0/0\nvrrp 1 ip 10.0.0.254\nvrrp 1 authentication md5 key-string two\nvrrp 1 timers advertise 2');
    settle(net);
    expect([r1, r2].map((r) => r.vrrp.groups()[0]!.state)).toEqual(['Master', 'Master']);
    expect(r1.log.join('\n')).toContain('%VRRP-4-BADAUTHTYPE');
    ok(r2, 'interface g0/0\nvrrp 1 authentication md5 key-string one');
    settle(net);
    expect([r1, r2].map((r) => r.vrrp.groups()[0]!.state)).toEqual(['Backup', 'Master']);
    ok(r2, 'interface g0/0\nno vrrp 1 timers advertise');
    settle(net);
    expect([r1, r2].map((r) => r.vrrp.groups()[0]!.state)).toEqual(['Master', 'Master']);
    expect(type(r2, 'interface g0/0\nvrrp 1 authentication text muchtoolong')).toHaveLength(1);
  });

  it('computes the checksum of a VRRP advertisement', () => {
    // 21 01 64 01 00 01 00 00 0a 00 00 fe + 8 empty bytes: the words add up to 9001.
    expect(vrrpChecksum({ group: 1, priority: 100, vip: '10.0.0.254', interval: 1 })).toBe('6FFE');
  });

  it('GLBP stops forwarding below its lower weighting', () => {
    const { net, r1, r2, pc } = lan();
    ok(r1, 'interface g0/0\nglbp 1 ip 10.0.0.254\nglbp 1 priority 120\nglbp 1 weighting 110 lower 95 upper 105\nglbp 1 weighting track 1 decrement 20\nglbp 1 timers 5 18\nglbp 1 authentication text abc');
    ok(r2, 'interface g0/0\nglbp 1 ip 10.0.0.254\nglbp 1 authentication text abc');
    settle(net);
    const owners = () => new Set(r1.glbp.groups()[0]!.forwarders.map((f) => f.owner));
    expect(owners()).toEqual(new Set(['10.0.0.1', '10.0.0.2']));
    ok(r1, 'interface g0/1\nshutdown');
    settle(net);
    expect(owners()).toEqual(new Set(['10.0.0.2']));
    expect(show(r1, 'show glbp')).toMatch(/Weighting 90 \(configured 110\), low, thresholds: lower 95, upper 105/);
    expect(pings(net, pc, '10.0.0.254')).toBe(true);
    ok(r1, 'interface g0/1\nno shutdown');
    settle(net);
    expect(owners()).toEqual(new Set(['10.0.0.1', '10.0.0.2']));
    expect(show(r1, 'show glbp')).toContain('Hello time 5 sec, hold time 18 sec');
    roundTrip(r1, new Router('R1'));
  });
});

describe('keys', () => {
  it('a key outside its lifetime is not used, and the other end must agree', () => {
    const { net, r1, r2 } = lan();
    const chain = (life: string) => `key chain K\nkey 1\nkey-string secret\n${life}\ninterface g0/0\nip authentication mode eigrp 1 md5\nip authentication key-chain eigrp 1 K\nrouter eigrp 1\nnetwork 10.0.0.0`;
    ok(r1, chain('accept-lifetime 00:00:00 Jan 1 1993 infinite'));
    ok(r2, chain('send-lifetime 00:00:00 Jan 1 1993 duration 60'));
    settle(net);
    expect(show(r1, 'show ip eigrp neighbors')).not.toContain('10.0.0.2');
    ok(r2, 'key chain K\nkey 1\nno send-lifetime');
    settle(net);
    expect(show(r1, 'show ip eigrp neighbors')).toContain('10.0.0.2');
    ok(r2, 'key chain K\nkey 1\ncryptographic-algorithm hmac-sha-256');
    settle(net);
    expect(show(r1, 'show ip eigrp neighbors')).not.toContain('10.0.0.2');
    expect(show(r1, 'show running-config')).toContain('  accept-lifetime 00:00:00 Jan 1 1993 infinite');
    roundTrip(r2, new Router('R2'));
  });

  it('EIGRP named mode signs with a SHA-256 password', () => {
    const { net, r1, r2 } = lan();
    const named = (pw: string) => `router eigrp N\naddress-family ipv4 unicast autonomous-system 1\nnetwork 10.0.0.0\naf-interface g0/0\nauthentication mode hmac-sha-256 ${pw}`;
    ok(r1, named('Pa55'));
    ok(r2, named('other'));
    settle(net);
    expect(show(r1, 'show ip eigrp neighbors')).not.toContain('10.0.0.2');
    ok(r2, named('Pa55'));
    settle(net);
    expect(show(r1, 'show ip eigrp neighbors')).toContain('10.0.0.2');
    expect(show(r1, 'show running-config')).toContain('authentication mode hmac-sha-256 Pa55');
    roundTrip(r1, new Router('R1'));
  });
});

describe('routers', () => {
  it('bundles two cables to a switch in a layer 3 port-channel, and lives on one', () => {
    const net = new Topology();
    const sw = net.add(new Switch('SW1'));
    const r = net.add(new Router('R1'));
    const pc = net.add(new Pc('PC1'));
    net.connect(pc.nic, sw.iface('g0/1'));
    net.connect(r.iface('g0/0'), sw.iface('g0/2'));
    net.connect(r.iface('g0/1'), sw.iface('g0/3'));
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    ok(sw, 'interface range g0/2 - 3\nchannel-group 1 mode active');
    ok(r, 'interface g0/0\nno shutdown\nchannel-group 1 mode active\ninterface g0/1\nno shutdown\nchannel-group 1 mode active\ninterface port-channel 1\nip address 10.0.0.1 255.255.255.0\nno shutdown');
    settle(net);
    expect(show(r, 'show etherchannel summary')).toMatch(/1 +Po1\(RU\) +LACP +Gi0\/0\(P\) +Gi0\/1\(P\)/);
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    ok(r, 'interface g0/0\nshutdown');
    settle(net);
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    ok(r, 'interface g0/0\nno shutdown');
    settle(net);
    roundTrip(r, new Router('R1'));
    ok(r, 'no interface port-channel 1');
    expect(r.interfaces.some((i) => i.channelGroup)).toBe(false);
  });

  it('carries IPv6 in an ipv6ip tunnel, and nothing else', () => {
    const { net, r1, r2 } = lan();
    const tunnel = (me: number, other: number) => `ipv6 unicast-routing\ninterface tunnel 0\nipv6 address 2001:db8::${me}/64\nip address 172.16.0.${me} 255.255.255.0\ntunnel source g0/0\ntunnel destination 10.0.0.${other}\ntunnel mode ipv6ip`;
    ok(r1, tunnel(1, 2));
    ok(r2, tunnel(2, 1));
    settle(net);
    expect(show(r1, 'ping 2001:db8::2')).toContain('!!!');
    expect(show(r1, 'ping 172.16.0.2')).toContain('Success rate is 0');
    expect(show(r1, 'show interfaces tunnel 0')).toContain('IPv6/IP');
    roundTrip(r1, new Router('R1'));
  });

  it('matches the TOS bits, and names a next hop further away', () => {
    const { r1 } = lan();
    ok(r1, 'ip access-list extended T\npermit ip any any tos min-delay\npermit ahp any any\nroute-map RM permit 10\nset ip next-hop recursive 192.0.2.1');
    expect(show(r1, 'show ip access-lists T')).toContain('permit ip any any tos min-delay');
    expect(show(r1, 'show running-config')).toContain(' set ip next-hop recursive 192.0.2.1');
    roundTrip(r1, new Router('R1'));
  });

  it('an applet waits before it goes on', () => {
    const { net, r1 } = lan();
    ok(r1, 'event manager applet E\nevent none\naction 1 syslog msg "before"\naction 2 wait 30\naction 3 syslog msg "after"');
    show(r1, 'event manager run E');
    settle(net, 5);
    expect(r1.log.join('\n')).toContain('E: before');
    expect(r1.log.join('\n')).not.toContain('E: after');
    settle(net, 35);
    expect(r1.log.join('\n')).toContain('E: after');
  });

  it('ip arp proxy disable stops answers for others on every interface', () => {
    const { net, r1, pc } = lan();
    pc.configure('10.0.0.10', 8, undefined);
    expect(pings(net, pc, '10.9.0.1')).toBe(true);
    pc.arpTable.clear();
    ok(r1, 'ip arp proxy disable');
    expect(pings(net, pc, '10.9.0.5')).toBe(false);
    expect(pc.arpTable.get('10.9.0.5')).toBeUndefined();
  });
});

describe('switches', () => {
  it('shuts only the VLAN of a violation', () => {
    const { net, sw, pc } = lan();
    ok(sw, 'interface g0/1\nswitchport mode access\nswitchport port-security\nswitchport port-security violation shutdown vlan\nswitchport port-security mac-address 0000.0000.0001');
    expect(pings(net, pc, '10.0.0.1')).toBe(false);
    const port = sw.iface('g0/1');
    expect(port.errDisabled).toBeUndefined();
    expect(port.portSecurity!.shutVlans?.has(1)).toBe(true);
    expect(show(sw, 'show port-security interface g0/1')).toContain('Shutdown Vlan');
    roundTrip(sw, new Switch('SW1'));
    ok(sw, 'interface g0/1\nno switchport port-security\nshutdown\nno shutdown');
    settle(net);
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
  });

  it('floods where it may not learn, and takes a VLAN by its name', () => {
    const { net, sw, pc } = lan();
    ok(sw, 'no mac address-table learning vlan 1');
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    expect(show(sw, 'show mac address-table dynamic')).not.toMatch(/DYNAMIC/);
    ok(sw, 'vlan 30\nname STAFF\ninterface g0/7\nswitchport access vlan name STAFF');
    expect(sw.iface('g0/7').accessVlan).toBe(30);
    expect(type(sw, 'interface g0/7\nswitchport access vlan name NOPE')).toHaveLength(1);
    ok(sw, 'interface g0/7\nswitchport voice vlan dot1p');
    roundTrip(sw, new Switch('SW1'));
  });

  it('keeps one letter ambiguous', () => {
    const cli = new CliSession(new Topology().add(new Switch('S')), { loggedIn: true, privilege: 15 });
    cli.execute('enable');
    expect(cli.execute('d')).toContain('Ambiguous');
    expect(cli.execute('q')).not.toContain('Ambiguous');
  });
});
