import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, Switch, Topology, runningConfig } from '../src';

/** Firewalls with several cables working as one. */

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%|in use|member of/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);
const ping = (net: Topology, from: Pc, to: string, count = 4) => {
  const r = from.ping(to, count);
  net.run();
  return r.filter((x) => x.success).length;
};

/** Two VLANs behind one trunk of two cables. */
function site(units = 1) {
  const net = new Topology();
  const fws = Array.from({ length: units }, (_, k) => net.add(new Firewall(`FW${k + 1}`)));
  const sw = net.add(new Switch('CORE', 12));
  const [pc, srv] = [net.add(new Pc('PC1')), net.add(new Pc('PC2'))];
  net.connect(pc.nic, sw.iface('g0/1'));
  net.connect(srv.nic, sw.iface('g0/2'));
  pc.configure('10.0.10.10', 24, '10.0.10.1');
  srv.configure('10.0.20.10', 24, '10.0.20.1');
  expect(run(sw, `configure terminal
vlan 10
vlan 20
interface g0/1
switchport access vlan 10
interface g0/2
switchport access vlan 20`)).toEqual([]);
  fws.forEach((f, k) => {
    const [x, y] = [3 + k * 2, 4 + k * 2];
    net.connect(f.iface('g0/2'), sw.iface(`g0/${x}`));
    net.connect(f.iface('g0/3'), sw.iface(`g0/${y}`));
    expect(run(sw, `configure terminal
interface range g0/${x} - ${y}
switchport mode trunk
channel-group ${k + 1} mode passive`)).toEqual([]);
  });
  const standby = (n: string) => (units > 1 ? ` standby 10.0.${n}.2` : '');
  expect(run(fws[0]!, `configure terminal
interface g0/2
channel-group 1 mode active
no shutdown
interface g0/3
channel-group 1 mode active
no shutdown
interface port-channel1.10
vlan 10
nameif staff
security-level 80
ip address 10.0.10.1 255.255.255.0${standby('10')}
interface port-channel1.20
vlan 20
nameif servers
security-level 50
ip address 10.0.20.1 255.255.255.0${standby('20')}
exit
policy-map global_policy
class inspection_default
inspect icmp`)).toEqual([]);
  net.converge();
  return { net, f: fws[0]!, fws, sw, pc, srv };
}

describe('port-channel on a firewall', () => {
  it('bundles with LACP, carries VLANs, and goes on when one cable is pulled', () => {
    const { net, f, sw, pc } = site();
    expect(show(f, 'show port-channel summary')).toMatch(/1 +Po1\(U\) +LACP +Gi0\/2\(P\) {2}Gi0\/3\(P\)/);
    expect(show(sw, 'show etherchannel summary')).toMatch(/Po1\(SU\) +LACP +Gi0\/3\(P\) +Gi0\/4\(P\)/);
    expect(show(f, 'show lacp neighbor')).toMatch(/Gi0\/2 +P +[0-9a-f.]{14} +passive/);
    ping(net, pc, '10.0.20.10');
    expect(ping(net, pc, '10.0.20.10')).toBe(4);
    // Both ends know each other by one address, on one logical port.
    expect(sw.macTable.filter((e) => e.mac === f.iface('Port-channel1').mac).every((e) => e.port.name === 'Port-channel1')).toBe(true);

    net.disconnect(f.iface('g0/2').link!);
    net.converge();
    expect(show(f, 'show port-channel summary')).toMatch(/Po1\(U\) +LACP +Gi0\/2\(D\) {2}Gi0\/3\(P\)/);
    ping(net, pc, '10.0.20.10', 1);
    expect(ping(net, pc, '10.0.20.10')).toBe(4);
    net.disconnect(f.iface('g0/3').link!);
    net.converge();
    expect(f.iface('Port-channel1.10').isUp).toBe(false);
    expect(ping(net, pc, '10.0.20.10')).toBe(0);
  });

  it('keeps members free of names and addresses, and survives a save and reload', () => {
    const { net, f, pc } = site();
    expect(run(f, 'configure terminal\ninterface g0/2\nnameif x')).toHaveLength(1);
    expect(run(f, 'configure terminal\ninterface g0/2\nip address 1.1.1.1 255.255.255.0')).toHaveLength(1);
    expect(run(f, 'configure terminal\ninterface g0/5\nnameif y\nchannel-group 1 mode active')).toHaveLength(1);
    const before = runningConfig(f);
    expect(before).toMatch(/interface GigabitEthernet0\/2\n channel-group 1 mode active/);
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
    ping(net, pc, '10.0.20.10');
    expect(ping(net, pc, '10.0.20.10')).toBe(4);
    expect(run(f, 'configure terminal\nno interface port-channel1.10\nno interface port-channel1.20\nno interface port-channel1')).toEqual([]);
    expect(f.iface('g0/2').channelGroup).toBeUndefined();
  });

  it('works with a failover pair: each unit has its own bundle, and the standby takes over the addresses', () => {
    const { net, fws, pc } = site(2);
    const [a, b] = [fws[0]!, fws[1]!];
    net.connect(a.iface('g0/7'), b.iface('g0/7'));
    const fo = (unit: string) => `configure terminal
failover lan unit ${unit}
failover lan interface FO g0/7
failover interface ip FO 169.254.1.1 255.255.255.252 standby 169.254.1.2
failover`;
    expect(run(a, fo('primary'))).toEqual([]);
    expect(run(b, fo('secondary'))).toEqual([]);
    net.converge();
    net.converge();
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect(show(b, 'show port-channel summary')).toMatch(/Po1\(U\) +LACP +Gi0\/2\(P\) {2}Gi0\/3\(P\)/);
    expect(b.iface('Port-channel1.10').ip?.address).toBe('10.0.10.2');
    ping(net, pc, '10.0.20.10');
    expect(ping(net, pc, '10.0.20.10')).toBe(4);
    const mac = a.iface('Port-channel1').mac;
    a.powered = false;
    net.converge();
    expect(b.failover.role).toBe('active');
    expect(b.iface('Port-channel1.10')).toMatchObject({ mac, ip: { address: '10.0.10.1' } });
    expect(ping(net, pc, '10.0.20.10')).toBe(4);
  });
});
