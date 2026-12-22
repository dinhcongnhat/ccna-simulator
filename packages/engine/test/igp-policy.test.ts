import { describe, expect, it } from 'vitest';
import { Router, Topology } from '../src/index';
import { roundTrip, settle, show, type } from './kit';

/** R1 - R2 - R3 in a row, with a loopback behind R1 and R3. */
function row(): { net: Topology; r1: Router; r2: Router; r3: Router } {
  const net = new Topology();
  const [r1, r2, r3] = ['R1', 'R2', 'R3'].map((n) => net.add(new Router(n, 4))) as [Router, Router, Router];
  net.connect(r1.iface('g0/0'), r2.iface('g0/0'));
  net.connect(r2.iface('g0/1'), r3.iface('g0/0'));
  expect(type(r1, ['interface g0/0', 'ip address 10.0.12.1 255.255.255.0', 'no shutdown', 'interface loopback 1', 'ip address 172.16.1.1 255.255.255.0', 'interface loopback 2', 'ip address 172.16.2.1 255.255.255.0'])).toEqual([]);
  expect(type(r2, ['interface g0/0', 'ip address 10.0.12.2 255.255.255.0', 'no shutdown', 'interface g0/1', 'ip address 10.0.23.2 255.255.255.0', 'no shutdown'])).toEqual([]);
  expect(type(r3, ['interface g0/0', 'ip address 10.0.23.3 255.255.255.0', 'no shutdown', 'interface loopback 1', 'ip address 192.168.3.1 255.255.255.0'])).toEqual([]);
  return { net, r1, r2, r3 };
}
const go = (net: Topology) => settle(net, 12, 10_000);

describe('OSPF as companies run it', () => {
  it('summarizes and tags redistributed routes, with their own distance', () => {
    const { net, r1, r2, r3 } = row();
    expect(type(r1, ['router ospf 1', 'network 10.0.12.0 0.0.0.255 area 0', 'redistribute connected subnets tag 77', 'summary-address 172.16.0.0 255.255.0.0 tag 500'])).toEqual([]);
    expect(type(r2, ['router ospf 1', 'network 10.0.0.0 0.0.255.255 area 0'])).toEqual([]);
    expect(type(r3, ['router ospf 1', 'network 10.0.0.0 0.0.255.255 area 0', 'distance ospf external 150'])).toEqual([]);
    go(net);
    expect(show(r3, 'show ip route ospf')).toMatch(/O E2 .*172\.16\.0\.0\/16 \[150\/20\]/);
    expect(show(r3, 'show ip route ospf')).not.toContain('172.16.1.0');
    expect(show(r3, 'show ip ospf database')).toMatch(/172\.16\.0\.0 .* 500/);
    expect(show(r1, 'show ip route')).toMatch(/172\.16\.0\.0\/16 is a summary.*Null0/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('keeps routes out with distribute-list, and networks out of an area with filter-list', () => {
    const { net, r1, r2, r3 } = row();
    type(r1, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0']);
    type(r2, ['ip prefix-list NO2 deny 172.16.2.1/32', 'ip prefix-list NO2 permit 0.0.0.0/0 le 32', 'router ospf 1', 'network 10.0.12.0 0.0.0.255 area 0', 'network 10.0.23.0 0.0.0.255 area 1']);
    type(r3, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 1']);
    go(net);
    expect(show(r3, 'show ip route ospf')).toContain('172.16.2.1');
    expect(type(r2, ['router ospf 1', 'area 1 filter-list prefix NO2 in'])).toEqual([]);
    go(net);
    expect(show(r3, 'show ip route ospf')).not.toContain('172.16.2.1');
    expect(show(r3, 'show ip route ospf')).toContain('172.16.1.1');
    expect(type(r3, ['access-list 5 deny 172.16.1.0 0.0.0.255', 'access-list 5 permit any', 'router ospf 1', 'distribute-list 5 in'])).toEqual([]);
    go(net);
    expect(show(r3, 'show ip route ospf')).not.toContain('172.16.1.1');
    expect(show(r3, 'show ip ospf database')).toContain('172.16.1.1');
  });

  it('holds back over an MTU mismatch until told to ignore it', () => {
    const { net, r1, r2 } = row();
    type(r1, ['interface g0/0', 'ip mtu 1400', 'router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0']);
    type(r2, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0']);
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).toContain('EXSTART');
    type(r1, ['interface g0/0', 'ip ospf mtu-ignore']);
    type(r2, ['interface g0/0', 'ip ospf mtu-ignore', 'end']);
    r1.ospf.get(1)!.reset();
    r2.ospf.get(1)!.reset();
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).toContain('FULL');
  });

  it('forms neighbors by unicast on a non-broadcast network, and without a DR on point-to-multipoint', () => {
    for (const kind of ['non-broadcast', 'point-to-multipoint']) {
      const { net, r1, r2 } = row();
      expect(type(r1, ['interface g0/0', `ip ospf network ${kind}`, 'router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0', 'neighbor 10.0.12.2'])).toEqual([]);
      expect(type(r2, ['interface g0/0', `ip ospf network ${kind}`, 'router ospf 1', 'network 10.0.12.0 0.0.0.255 area 0'])).toEqual([]);
      go(net);
      expect(show(r1, 'show ip ospf neighbor')).toMatch(kind === 'non-broadcast' ? /FULL\/(B?DR)/ : /FULL\/ {2}-/);
      expect(show(r2, 'show ip route ospf')).toContain('172.16.1.1');
      expect(show(r1, 'show ip ospf interface g0/0')).toContain(kind.toUpperCase().replace(/-/g, '_'));
    }
  });

  it('authenticates from a key chain, and stops with shutdown', () => {
    const { net, r1, r2 } = row();
    for (const r of [r1, r2]) expect(type(r, ['key chain K', 'key 1', 'key-string lab', 'exit', 'exit', 'interface g0/0', 'ip ospf authentication key-chain K', 'router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0'])).toEqual([]);
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).toContain('FULL');
    type(r2, ['key chain K', 'key 1', 'key-string other']);
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).not.toContain('FULL');
    type(r2, ['key chain K', 'key 1', 'key-string lab', 'router ospf 1', 'shutdown']);
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).not.toContain('FULL');
    type(r2, ['router ospf 1', 'no shutdown']);
    go(net);
    expect(show(r1, 'show ip ospf neighbor')).toContain('FULL');
  });

  it('asks to be avoided with max-metric, and sends a default route on its own terms', () => {
    const { net, r1, r2, r3 } = row();
    type(r1, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0', 'default-information originate always metric 50 metric-type 1']);
    type(r2, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0', 'max-metric router-lsa']);
    type(r3, ['router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0']);
    go(net);
    expect(show(r3, 'show ip route ospf')).toMatch(/O\*E1 +0\.0\.0\.0\/0 \[110\/65586\]/);
    expect(show(r2, 'show ip ospf')).toContain('Originating router-LSAs with maximum metric');
  });

  it('carries secondary networks', () => {
    const { net, r1, r2 } = row();
    type(r1, ['interface g0/0', 'ip address 10.99.0.1 255.255.255.0 secondary', 'router ospf 1', 'network 10.0.12.0 0.0.0.255 area 0']);
    type(r2, ['router ospf 1', 'network 10.0.12.0 0.0.0.255 area 0']);
    go(net);
    expect(show(r2, 'show ip route ospf')).toContain('10.99.0.0/24');
  });
});

describe('EIGRP as companies run it', () => {
  const start = (r: Router, more: string[] = []) => expect(type(r, ['router eigrp 100', 'network 0.0.0.0 255.255.255.255', ...more])).toEqual([]);

  it('filters, offsets and tags', () => {
    const { net, r1, r2, r3 } = row();
    type(r3, ['ip route 10.200.0.0 255.255.0.0 null0 tag 42']);
    start(r1);
    start(r2);
    start(r3, ['redistribute static']);
    go(net);
    const metric = () => Number(/172\.16\.1\.0(?:\/24)? \[90\/(\d+)\]/.exec(show(r3, 'show ip route eigrp'))?.[1]);
    const before = metric();
    expect(before).toBeGreaterThan(0);
    expect(r1.routingTable().find((x) => x.network === '10.200.0.0')?.tag).toBe(42);
    expect(type(r2, ['ip prefix-list P deny 172.16.2.0/24', 'ip prefix-list P permit 0.0.0.0/0 le 32', 'router eigrp 100', 'distribute-list prefix P out g0/1', 'offset-list 0 out 2560 g0/1'])).toEqual([]);
    go(net);
    expect(show(r3, 'show ip route eigrp')).not.toContain('172.16.2.0');
    expect(metric()).toBe(before + 2560);
    roundTrip(r2, new Router('R2', 4));
  });

  it('speaks by unicast to static neighbors only', () => {
    const { net, r1, r2 } = row();
    start(r1, ['neighbor 10.0.12.2 g0/0']);
    start(r2);
    go(net);
    expect(show(r1, 'show ip eigrp neighbors')).not.toContain('10.0.12.2 ');
    start(r2, ['neighbor 10.0.12.1 g0/0']);
    go(net);
    expect(show(r1, 'show ip eigrp neighbors')).toContain('10.0.12.2');
    expect(show(r2, 'show ip route eigrp')).toContain('172.16.1.0');
  });
});

describe('RIP as companies run it', () => {
  it('filters, summarizes and mixes versions', () => {
    const { net, r1, r2, r3 } = row();
    for (const r of [r1, r2, r3]) expect(type(r, ['router rip', 'version 2', 'no auto-summary', 'network 10.0.0.0', 'network 172.16.0.0', 'network 192.168.3.0'])).toEqual([]);
    expect(type(r1, ['interface g0/0', 'ip summary-address rip 172.16.0.0 255.255.0.0'])).toEqual([]);
    expect(type(r2, ['access-list 7 deny 192.168.3.0', 'access-list 7 permit any', 'router rip', 'distribute-list 7 out g0/0', 'offset-list 0 out 3 g0/1'])).toEqual([]);
    go(net);
    expect(show(r3, 'show ip route rip')).toMatch(/172\.16\.0\.0\/16 \[120\/5\]/);
    expect(show(r1, 'show ip route rip')).not.toContain('192.168.3.0');
    expect(show(r2, 'show ip route rip')).toContain('192.168.3.0');
  });
});
