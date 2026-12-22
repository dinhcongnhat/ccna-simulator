import { beforeEach, describe, expect, it } from 'vitest';
import { Router, Topology, resetMacAllocator } from '../src';
import { ios } from './helpers';

/**
 * R1 --area 0-- R2 --area 1-- R3, and R1 --area 2-- R4. Loopbacks n.n.n.n in the router's own area,
 * and R3 also has 172.16.0-3.0/24 on loopbacks.
 */
function areas(area1 = '', area2 = '') {
  resetMacAllocator();
  const net = new Topology();
  const [r1, r2, r3, r4] = [1, 2, 3, 4].map((n) => net.add(new Router(`R${n}`))) as [Router, Router, Router, Router];
  net.connect(r1.iface('g0/0'), r2.iface('g0/0'));
  net.connect(r2.iface('g0/1'), r3.iface('g0/1'));
  net.connect(r1.iface('g0/2'), r4.iface('g0/2'));
  const port = (name: string, ip: string, area: number) => `int ${name}\nip address ${ip} 255.255.255.0\nno shut\nip ospf 1 area ${area}\n`;
  const loop = (n: number, ip: string, area: number) => `int lo${n}\nip address ${ip}\nip ospf 1 area ${area}\n`;
  ios(r1, `conf t\n${loop(0, '1.1.1.1 255.255.255.255', 0)}${port('g0/0', '10.0.12.1', 0)}${port('g0/2', '10.2.14.1', 2)}router ospf 1\n${area2}`);
  ios(r2, `conf t\n${loop(0, '2.2.2.2 255.255.255.255', 0)}${port('g0/0', '10.0.12.2', 0)}${port('g0/1', '10.1.23.2', 1)}router ospf 1\n${area1}`);
  ios(r3, `conf t\n${loop(0, '3.3.3.3 255.255.255.255', 1)}${port('g0/1', '10.1.23.3', 1)}${[0, 1, 2, 3].map((k) => loop(10 + k, `172.16.${k}.1 255.255.255.255`, 1)).join('')}router ospf 1\n${area1}`);
  ios(r4, `conf t\n${loop(0, '4.4.4.4 255.255.255.255', 2)}${port('g0/2', '10.2.14.4', 2)}router ospf 1\n${area2}`);
  return { net, r1, r2, r3, r4 };
}

describe('OSPF with several areas', () => {
  beforeEach(() => resetMacAllocator());

  it('shows routes from other areas as O IA, across the backbone, and keeps databases apart', () => {
    const { r1, r3, r4 } = areas();
    const table = ios(r4, 'show ip route ospf');
    expect(table).toMatch(/O IA\s+3\.3\.3\.3 \[110\/4\] via 10\.2\.14\.1/);
    expect(ios(r3, 'show ip route ospf')).toMatch(/O IA\s+10\.2\.14\.0/);
    expect(ios(r1, 'show ip route ospf')).toMatch(/O\s+2\.2\.2\.2 \[110\/2\]/);
    // R4 holds no router LSA of area 1.
    const db = ios(r4, 'show ip ospf database');
    expect(db).toContain('Router Link States (Area 2)');
    expect(db).toContain('Summary Net Link States (Area 2)');
    expect(db).not.toContain('(Area 1)');
    expect(ios(r1, 'show ip ospf')).toMatch(/It is an area border router[\s\S]*Number of areas in this router is 2/);
    ios(r4, 'ping 3.3.3.3 source lo0'); // the first pings wait for ARP on every hop
    expect(ios(r4, 'ping 3.3.3.3 source lo0')).toContain('!!!!!');
    expect(ios(r4, 'show ip ospf border-routers')).toMatch(/i 1\.1\.1\.1 \[1\] via 10\.2\.14\.1, GigabitEthernet0\/2, ABR, Area 2/);
  });

  it('withdraws a network from every area when it goes away, and brings it back', () => {
    const { r3, r4 } = areas();
    ios(r3, 'conf t\nint lo0\nshut');
    expect(ios(r4, 'show ip route ospf')).not.toContain('3.3.3.3');
    ios(r3, 'conf t\nint lo0\nno shut');
    expect(ios(r4, 'show ip route ospf')).toContain('3.3.3.3');
  });

  it('summarizes with area range, on a discard route of its own', () => {
    const { r2, r4 } = areas();
    ios(r2, 'conf t\nrouter ospf 1\narea 1 range 172.16.0.0 255.255.252.0');
    const table = ios(r4, 'show ip route ospf');
    expect(table).toMatch(/O IA\s+172\.16\.0\.0(\/22)? \[110\/4\]/);
    expect(table).not.toContain('172.16.1.1');
    expect(ios(r2, 'show ip route ospf')).toMatch(/172\.16\.0\.0\/22 is a summary, \S+, Null0/);
    ios(r2, 'conf t\nrouter ospf 1\narea 1 range 172.16.0.0 255.255.252.0 not-advertise');
    expect(ios(r4, 'show ip route ospf')).not.toContain('172.16');
    expect(ios(r2, 'show run')).toContain(' area 1 range 172.16.0.0 255.255.252.0 not-advertise');
  });

  it('sends external routes across areas with type 4 LSAs, and keeps them out of a stub area', () => {
    const { r3, r4 } = areas();
    ios(r3, 'conf t\nip route 192.168.50.0 255.255.255.0 Null0\nrouter ospf 1\nredistribute static subnets');
    expect(ios(r4, 'show ip route ospf')).toMatch(/O E2\s+192\.168\.50\.0\/24 \[110\/20\] via 10\.2\.14\.1/);
    expect(ios(r4, 'show ip ospf database')).toContain('Summary ASB Link States (Area 2)');
    expect(ios(r4, 'show ip ospf border-routers')).toMatch(/I 3\.3\.3\.3 \[3\] via .*ASBR, Area 2/);

    const stub = areas('', 'area 2 stub\n');
    ios(stub.r3, 'conf t\nip route 192.168.50.0 255.255.255.0 Null0\nrouter ospf 1\nredistribute static subnets');
    const table = ios(stub.r4, 'show ip route ospf');
    expect(table).not.toContain('192.168.50.0');
    expect(table).toMatch(/O\*IA\s+0\.0\.0\.0\/0 \[110\/2\] via 10\.2\.14\.1/);
    expect(table).toMatch(/O IA\s+3\.3\.3\.3/);
    ios(stub.r1, 'conf t\nrouter ospf 1\narea 2 stub no-summary');
    const tight = ios(stub.r4, 'show ip route ospf');
    expect(tight).not.toContain('3.3.3.3');
    expect(tight).toMatch(/O\*IA\s+0\.0\.0\.0\/0/);
  });

  it('breaks the adjacency when only one end calls the area a stub', () => {
    const { r1, r4 } = areas();
    ios(r1, 'conf t\nrouter ospf 1\narea 2 stub');
    expect(ios(r4, 'show ip ospf neighbor')).not.toContain('1.1.1.1');
    ios(r4, 'conf t\nrouter ospf 1\narea 2 stub');
    expect(ios(r4, 'show ip ospf neighbor')).toContain('1.1.1.1');
    expect(() => ios(r1, 'conf t\nrouter ospf 1\narea 0 stub')).toThrow('Backbone can not be configured as stub');
  });

  it('turns NSSA external routes into type 5 at the border router', () => {
    const { r2, r3, r4, r1 } = areas('area 1 nssa\n');
    ios(r3, 'conf t\nip route 192.168.50.0 255.255.255.0 Null0\nrouter ospf 1\nredistribute static subnets');
    expect(ios(r2, 'show ip route ospf')).toMatch(/O N2\s+192\.168\.50\.0\/24/);
    expect(ios(r1, 'show ip route ospf')).toMatch(/O E2\s+192\.168\.50\.0\/24/);
    expect(ios(r4, 'show ip route ospf')).toMatch(/O E2\s+192\.168\.50\.0\/24/);
    expect(ios(r2, 'show ip ospf database')).toContain('Type-7 AS External Link States (Area 1)');
  });

  it('authenticates with a password or a digest, by area or by interface', () => {
    const { r1, r2 } = areas();
    ios(r1, 'conf t\nrouter ospf 1\narea 0 authentication message-digest\nint g0/0\nip ospf message-digest-key 1 md5 S3cret');
    expect(ios(r2, 'show ip ospf neighbor')).not.toContain('1.1.1.1');
    ios(r2, 'conf t\nint g0/0\nip ospf authentication message-digest\nip ospf message-digest-key 1 md5 wrong');
    expect(ios(r2, 'show ip ospf neighbor')).not.toContain('1.1.1.1');
    ios(r2, 'conf t\nint g0/0\nip ospf message-digest-key 1 md5 S3cret');
    expect(ios(r2, 'show ip ospf neighbor')).toContain('1.1.1.1');
    expect(ios(r2, 'show ip ospf interface g0/0')).toContain('Youngest key id is 1');
  });

  it('comes back from a reload with its areas', () => {
    const { r2, r4 } = areas('area 1 nssa default-information-originate\n');
    const before = ios(r2, 'show run');
    ios(r2, 'write memory');
    r2.reload();
    expect(ios(r2, 'show run')).toBe(before);
    expect(ios(r4, 'show ip route ospf')).toContain('3.3.3.3');
  });

  it('throws packets away at Null0', () => {
    const { r1 } = areas();
    ios(r1, 'conf t\nip route 192.168.99.0 255.255.255.0 null0');
    expect(ios(r1, 'show ip route static')).toContain('192.168.99.0/24 is directly connected, Null0');
    expect(ios(r1, 'ping 192.168.99.1')).toContain('Success rate is 0 percent');
    expect(ios(r1, 'show run')).toContain('ip route 192.168.99.0 255.255.255.0 Null0');
  });
});
