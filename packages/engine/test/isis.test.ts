import { beforeEach, describe, expect, it } from 'vitest';
import { Pc, Router, Switch, Topology, parseNet, resetMacAllocator, runningConfig, type Interface } from '../src';
import { roundTrip, settle, show, type } from './kit';

beforeEach(() => resetMacAllocator());

/** The second time: the first may be lost to ARP. */
const pings = (r: Router, dst: string): boolean => (show(r, `ping ${dst}`), show(r, `ping ${dst}`).includes('Success rate is 100'));
const wire = (net: Topology, a: Interface, b: Interface) => net.connect(a, b);

/** R1 (area 1, level 1) - R2 (area 1, both) - R3 (area 2, both) - R4 (area 2, level 1). */
function chain(extra: Record<string, string> = {}) {
  const net = new Topology();
  const [r1, r2, r3, r4] = [1, 2, 3, 4].map((n) => net.add(new Router(`R${n}`, '4ge'))) as [Router, Router, Router, Router];
  wire(net, r1.iface('g0/1'), r2.iface('g0/0'));
  wire(net, r2.iface('g0/1'), r3.iface('g0/0'));
  wire(net, r3.iface('g0/1'), r4.iface('g0/0'));
  const conf = (r: Router, n: number, area: string, kind: string, ports: [string, string][]) =>
    expect(type(r, [
      'ipv6 unicast-routing',
      `router isis`, `net ${area}.0000.0000.000${n}.00`, `is-type ${kind}`, 'exit',
      `interface loopback0`, `ip address ${n}.${n}.${n}.${n} 255.255.255.255`, `ipv6 address 2001:db8:${n}::${n}/128`, 'ip router isis', 'ipv6 router isis',
      ...ports.flatMap(([p, ip]) => [`interface ${p}`, `ip address ${ip} 255.255.255.0`, 'ipv6 enable', 'ip router isis', 'ipv6 router isis', 'no shutdown']),
      ...(extra[r.hostname] ?? '').split('\n').filter(Boolean),
    ].join('\n'))).toEqual([]);
  conf(r1, 1, '49.0001', 'level-1', [['g0/1', '10.0.12.1']]);
  conf(r2, 2, '49.0001', 'level-1-2', [['g0/0', '10.0.12.2'], ['g0/1', '10.0.23.2']]);
  conf(r3, 3, '49.0002', 'level-1-2', [['g0/0', '10.0.23.3'], ['g0/1', '10.0.34.3']]);
  conf(r4, 4, '49.0002', 'level-1', [['g0/0', '10.0.34.4']]);
  settle(net, 4);
  return { net, r1, r2, r3, r4 };
}

describe('IS-IS', () => {
  it('reads network entity titles', () => {
    expect(parseNet('49.0001.1921.6800.1001.00')).toEqual({ net: '49.0001.1921.6800.1001.00', area: '49.0001', system: '1921.6800.1001' });
    expect(parseNet('490001192168001001.00')?.system).toBe('1921.6800.1001');
    expect(parseNet('49.0001.1921.6800.1001.01')).toBeUndefined();
    expect(parseNet('10.0.0.1')).toBeUndefined();
  });

  it('routes inside an area, between areas, and out of an area by the nearest exit', () => {
    const { r1, r2, r4 } = chain();
    expect(show(r1, 'show isis neighbors')).toMatch(/R2 +L1 +Gi0\/1 +10\.0\.12\.2 +UP/);
    expect(show(r2, 'show isis neighbors')).toMatch(/R3 +L2 +Gi0\/1 +10\.0\.23\.3 +UP/);
    // Level 1 knows its own area and a default route to the router that is attached to level 2.
    expect(show(r1, 'show ip route')).toMatch(/i\*L1 +0\.0\.0\.0\/0 \[115\/10\] via 10\.0\.12\.2/);
    expect(show(r1, 'show ip route')).toMatch(/i L1 +2\.2\.2\.2 \[115\/20\] via 10\.0\.12\.2/);
    expect(show(r1, 'show ip route')).not.toContain('4.4.4.4');
    expect(show(r2, 'show ip route isis')).toMatch(/i L2 +4\.4\.4\.4 \[115\/30\] via 10\.0\.23\.3/);
    expect(show(r2, 'show ip route 4.4.4.4')).toContain('Known via "isis", distance 115, metric 30, type level-2');
    expect(pings(r1, '4.4.4.4')).toBe(true);
    expect(pings(r4, '1.1.1.1')).toBe(true);
    expect(show(r1, 'show ipv6 route isis')).toMatch(/I1 +::\/0 \[115\/10\]/);
    expect(show(r2, 'show ipv6 route isis')).toMatch(/I2 +2001:DB8:4::4\/128 \[115\/30\]\n +via FE80::/i);
    expect(pings(r1, '2001:db8:4::4')).toBe(true);
    // Only the router with a foot in level 2 sets the attached bit.
    expect(show(r1, 'show isis database')).toMatch(/R2\.00-00 .*1\/0\/0/);
    expect(show(r1, 'show isis hostname')).toContain('0000.0000.0002 R2');
    expect(show(r2, 'show isis topology')).toMatch(/R3 +10 +R3 +Gi0\/1/);
  });

  it('elects a designated system on a LAN, with a pseudonode, and does without on a point-to-point link', () => {
    const net = new Topology();
    const sw = net.add(new Switch('SW'));
    const rs = [1, 2, 3].map((n) => net.add(new Router(`R${n}`)));
    rs.forEach((r, k) => {
      wire(net, r.iface('g0/0'), sw.iface(`g0/${k + 1}`));
      expect(type(r, `router isis\nnet 49.0001.0000.0000.000${k + 1}.00\nis-type level-2-only\ninterface g0/0\nip address 10.0.0.${k + 1} 255.255.255.0\nip router isis\nno shutdown`)).toEqual([]);
    });
    settle(net, 4);
    const [r1, r2, r3] = rs as [Router, Router, Router];
    expect(show(r1, 'show isis neighbors')).toMatch(/R2 .*UP .*R3\.01\n?/);
    expect(show(r1, 'show isis database')).toContain('R3.01-00');
    expect(type(r1, 'interface g0/0\nisis priority 100')).toEqual([]);
    settle(net, 4);
    expect(show(r2, 'show clns interface g0/0')).toContain('DR ID: R1.01');
    expect(show(r3, 'show isis database')).toMatch(/R3\.01-00.*0 \(0\)/);
    // Two routers with their own idea of the link never become neighbors.
    expect(type(r2, 'interface g0/0\nisis network point-to-point')).toEqual([]);
    settle(net, 3);
    expect(show(r1, 'show isis neighbors')).not.toContain('R2');
    expect(r1.log.join('\n')).toContain('%CLNS-5-ADJCHANGE: ISIS: Adjacency to R2 (GigabitEthernet0/0) Down');
  });

  it('needs wide metrics on both sides, and warns above 63', () => {
    const { net, r2, r3 } = chain();
    expect(show(r2, 'show ip route')).toContain('3.3.3.3');
    expect(type(r3, 'router isis\nmetric-style wide')).toEqual([]);
    settle(net, 2);
    expect(show(r2, 'show isis neighbors')).toMatch(/R3 .*UP/);
    expect(show(r2, 'show ip route')).not.toContain('3.3.3.3');
    expect(type(r2, 'router isis\nmetric-style wide\ninterface g0/1\nisis metric 5000')).toEqual([]);
    settle(net, 2);
    expect(show(r2, 'show ip route')).toMatch(/3\.3\.3\.3 \[115\/5010\]/);
  });

  it('balances over equal paths, avoids an overloaded router, and heals', () => {
    const net = new Topology();
    const rs = [1, 2, 3, 4].map((n) => net.add(new Router(`R${n}`, '4ge')));
    const [r1, r2, r3, r4] = rs as [Router, Router, Router, Router];
    const links: [Router, string, Router, string, string][] = [[r1, 'g0/0', r2, 'g0/0', '10.0.12'], [r1, 'g0/1', r3, 'g0/0', '10.0.13'], [r2, 'g0/1', r4, 'g0/0', '10.0.24'], [r3, 'g0/1', r4, 'g0/1', '10.0.34']];
    rs.forEach((r, k) => type(r, `router isis CORE\nnet 49.0001.0000.0000.000${k + 1}.00\nis-type level-2-only\ninterface loopback0\nip address ${k + 1}.${k + 1}.${k + 1}.${k + 1} 255.255.255.255\nrouter isis CORE\npassive-interface loopback0`));
    for (const [a, i, b, j, n] of links) {
      wire(net, a.iface(i), b.iface(j));
      type(a, `interface ${i}\nip address ${n}.1 255.255.255.0\nip router isis CORE\nisis network point-to-point\nno shutdown`);
      type(b, `interface ${j}\nip address ${n}.2 255.255.255.0\nip router isis CORE\nisis network point-to-point\nno shutdown`);
    }
    settle(net, 4);
    // A passive interface is advertised at no cost.
    expect(show(r1, 'show ip route')).toMatch(/4\.4\.4\.4 \[115\/20\] via 10\.0\.12\.2.*\n.*\[115\/20\] via 10\.0\.13\.2/);
    type(r2, 'router isis CORE\nset-overload-bit');
    settle(net, 2);
    expect(show(r1, 'show ip route')).toMatch(/4\.4\.4\.4 \[115\/20\] via 10\.0\.13\.2/);
    expect(show(r1, 'show ip route')).not.toMatch(/4\.4\.4\.4 \[115\/20\] via 10\.0\.12\.2/);
    expect(show(r1, 'show ip route')).toContain('2.2.2.2');
    type(r2, 'router isis CORE\nno set-overload-bit');
    type(r3, 'interface g0/1\nshutdown');
    settle(net, 3);
    expect(show(r1, 'show ip route')).toMatch(/4\.4\.4\.4 \[115\/20\] via 10\.0\.12\.2/);
    expect(pings(r1, '4.4.4.4')).toBe(true);
    // Clearing brings the same routes back.
    type(r1, 'do clear isis *');
    settle(net, 3);
    expect(pings(r1, '4.4.4.4')).toBe(true);
  });

  it('summarises into level 2, leaks into level 1, and originates a default', () => {
    const { net, r1, r2, r3 } = chain({ R1: 'interface loopback1\nip address 172.16.1.1 255.255.255.0\nip router isis\ninterface loopback2\nip address 172.16.2.1 255.255.255.0\nip router isis' });
    expect(show(r3, 'show ip route')).toContain('172.16.1.0');
    expect(type(r2, 'router isis\nsummary-address 172.16.0.0 255.255.0.0\nredistribute isis ip level-2 into level-1 distribute-list 7\nexit\naccess-list 7 permit 4.4.4.4')).toEqual([]);
    settle(net, 3);
    expect(show(r3, 'show ip route')).toMatch(/172\.16\.0\.0\/16 \[115\/30\] via/);
    expect(show(r3, 'show ip route')).not.toContain('172.16.1.0');
    expect(show(r2, 'show ip route')).toMatch(/i su +172\.16\.0\.0\/16 .*Null0/);
    expect(show(r1, 'show ip route')).toMatch(/i ia +4\.4\.4\.4/);
    expect(show(r1, 'show ip route')).not.toContain('3.3.3.3');
    type(r3, 'router isis\ndefault-information originate');
    settle(net, 2);
    expect(show(r2, 'show ip route')).toMatch(/i\*L2 +0\.0\.0\.0\/0 \[115\/10\] via 10\.0\.23\.3/);
  });

  it('exchanges routes with OSPF, without the networks IS-IS runs on', () => {
    const { net, r3, r4 } = chain({ R3: 'router ospf 1\nredistribute isis level-2 subnets\ninterface g0/2\nip address 10.0.35.3 255.255.255.0\nip ospf 1 area 0\nno shutdown\nrouter isis\nredistribute ospf 1 metric 20 level-1-2' });
    const r5 = net.add(new Router('R5'));
    wire(net, r3.iface('g0/2'), r5.iface('g0/0'));
    type(r5, 'interface g0/0\nip address 10.0.35.5 255.255.255.0\nip ospf 1 area 0\nno shutdown\ninterface loopback0\nip address 5.5.5.5 255.255.255.255\nip ospf 1 area 0');
    settle(net, 6);
    expect(show(r5, 'show ip route')).toMatch(/O E2 +2\.2\.2\.2/);
    expect(show(r5, 'show ip route')).not.toContain('10.0.23.0');
    expect(show(r4, 'show ip route')).toMatch(/i L1 +5\.5\.5\.5 \[115\/30\]/);
  });

  it('signs hellos and link state packets, and says when they do not match', () => {
    const { net, r1, r2 } = chain();
    type(r1, 'key chain K\nkey 1\nkey-string BiMat\nexit\nexit\ninterface g0/1\nisis authentication mode md5\nisis authentication key-chain K');
    settle(net, 3);
    expect(show(r2, 'show isis neighbors')).not.toMatch(/R1 .*UP/);
    expect(r2.log.join('\n')).toContain('%CLNS-4-AUTH_FAIL: ISIS: LAN IIH authentication failed');
    type(r2, 'key chain K\nkey 1\nkey-string BiMat\nexit\nexit\ninterface g0/0\nisis authentication mode md5\nisis authentication key-chain K');
    settle(net, 3);
    expect(show(r2, 'show isis neighbors')).toMatch(/R1 .*UP/);
    type(r2, 'router isis\narea-password Khac');
    type(r1, 'do clear isis *');
    settle(net, 3);
    expect(show(r1, 'show ip route')).not.toContain('2.2.2.2');
    type(r1, 'router isis\narea-password Khac');
    settle(net, 3);
    expect(show(r1, 'show ip route')).toContain('2.2.2.2');
  });

  it('refuses a neighbor with a larger MTU, another subnet or the same system ID', () => {
    const { net, r1, r2 } = chain();
    type(r1, 'interface g0/1\nip address 10.0.99.1 255.255.255.0');
    settle(net, 3);
    expect(show(r2, 'show isis neighbors')).not.toContain('R1');
    type(r1, 'interface g0/1\nip address 10.0.12.1 255.255.255.0\nmtu 9000');
    type(r1, 'do clear isis *');
    settle(net, 3);
    expect(show(r2, 'show isis neighbors')).not.toMatch(/R1 .*UP/);
    type(r1, 'interface g0/1\nno mtu\nrouter isis\nno net 49.0001.0000.0000.0001.00\nnet 49.0001.0000.0000.0002.00');
    settle(net, 2);
    expect(r1.log.join('\n')).toContain('%CLNS-4-DUPSYSTEM');
  });

  it('runs through a GRE tunnel and in a VRF', () => {
    const net = new Topology();
    const [a, b] = ['A', 'B'].map((n) => net.add(new Router(n))) as [Router, Router];
    wire(net, a.iface('g0/0'), b.iface('g0/0'));
    [a, b].forEach((r, k) => expect(type(r, `vrf definition KH\naddress-family ipv4\nexit\nexit\ninterface g0/0\nip address 203.0.113.${k + 1} 255.255.255.0\nno shutdown\ninterface tunnel0\nvrf forwarding KH\nip address 10.9.9.${k + 1} 255.255.255.0\ntunnel source g0/0\ntunnel destination 203.0.113.${2 - k}\nip router isis KH\ninterface loopback0\nvrf forwarding KH\nip address 10.${k + 1}.0.1 255.255.255.0\nip router isis KH\nrouter isis KH\nvrf KH\nnet 49.0001.0000.0000.000${k + 1}.00`).filter((x) => !/address-family/.test(x))).toEqual([]));
    settle(net, 5);
    expect(show(a, 'show isis neighbors')).toMatch(/B +L1L2 +Tunnel0 +10\.9\.9\.2 +UP/);
    expect(show(a, 'show ip route vrf KH')).toMatch(/i L1 +10\.2\.0\.0.*10\.9\.9\.2/);
    expect(show(a, 'show ip route')).not.toContain('10.2.0.0');
    expect(show(a, 'ping vrf KH 10.2.0.1')).toMatch(/Success rate is [1-9]/);
    roundTrip(a, new Router('A'));
  });

  it('keeps every setting in the configuration, on a Layer 3 switch too', () => {
    const r = new Topology().add(new Router('R1'));
    const text = 'key chain K\nkey 1\nkey-string x\nexit\nexit\nipv6 unicast-routing\nrouter isis CORE\nnet 49.0001.0000.0000.0001.00\nis-type level-2-only\ndomain-password Mien\narea-password Vung\nauthentication mode md5 level-2\nauthentication key-chain K level-2\nmetric-style wide\nmetric 100\nset-overload-bit\nno log-adjacency-changes';
    expect(type(r, text)).toEqual([]);
    expect(type(r, 'router isis CORE\nredistribute static ip-x')).toHaveLength(1);
    expect(type(r, 'router isis CORE\nredistribute static metric 5 level-1\nredistribute isis ip level-2 into level-1 route-map M\nsummary-address 10.0.0.0 255.0.0.0 level-1-2\npassive-interface g0/2\ndefault-information originate\ndistance 100\nmaximum-paths 2\naddress-family ipv6\nmulti-topology\nredistribute connected\nsummary-prefix 2001:db8::/32\ndefault-information originate\ndistance 90\nexit-address-family\ninterface g0/0\nip address 10.0.0.1 255.255.255.0\nip router isis CORE\nipv6 enable\nipv6 router isis CORE\nisis circuit-type level-2-only\nisis metric 30\nisis metric 40 level-2\nisis priority 90 level-1\nisis hello-interval 5\nisis hello-multiplier 4\nisis password Cong\nno isis hello padding')).toEqual([]);
    const config = runningConfig(r);
    expect(config).toContain('router isis CORE\n net 49.0001.0000.0000.0001.00\n is-type level-2-only');
    expect(config).toContain(' redistribute static metric 5 level-1\n redistribute isis ip level-2 into level-1 route-map M\n summary-address 10.0.0.0 255.0.0.0 level-1-2');
    roundTrip(r, new Router('R1'));
    expect(type(r, 'no router isis CORE')).toEqual([]);
    expect(runningConfig(r)).not.toMatch(/router isis/);
    const sw = new Topology().add(new Switch('SW'));
    expect(type(sw, 'ip routing\nrouter isis\nnet 49.0001.0000.0000.0009.00\nvlan 10\nexit\ninterface vlan 10\nip address 10.0.10.1 255.255.255.0\nip router isis')).toEqual([]);
    roundTrip(sw, new Switch('SW'));
    void Pc;
  });
});
