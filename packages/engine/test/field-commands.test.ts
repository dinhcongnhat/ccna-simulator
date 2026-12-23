import { describe, expect, it } from 'vitest';
import { evaluate, Pc, Router, runningConfig, suggestObjectives, Switch, Topology } from '../src/index';
import { pings, settle, show, type } from './kit';

/** Three routers in a row: R1 (AS 65001), R2 (65002), R3 (65003). */
function line() {
  const net = new Topology();
  const [a, b, c] = ['R1', 'R2', 'R3'].map((n) => net.add(new Router(n))) as [Router, Router, Router];
  net.connect(a.iface('g0/0'), b.iface('g0/0'));
  net.connect(b.iface('g0/1'), c.iface('g0/1'));
  const up = (r: Router, i: string, ip: string) => type(r, `interface ${i}\nip address ${ip} 255.255.255.0\nno shutdown`);
  up(a, 'g0/0', '10.0.12.1');
  up(b, 'g0/0', '10.0.12.2');
  up(b, 'g0/1', '10.0.23.2');
  up(c, 'g0/1', '10.0.23.3');
  return { net, a, b, c };
}

describe('commands from daily work', () => {
  it('redistributes a default route into BGP only when asked', () => {
    const { net, a, b } = line();
    expect(type(a, 'ip route 0.0.0.0 0.0.0.0 null0\nip route 172.16.0.0 255.255.0.0 null0\nrouter bgp 65001\nneighbor 10.0.12.2 remote-as 65002\nredistribute static')).toEqual([]);
    type(b, 'router bgp 65002\nneighbor 10.0.12.1 remote-as 65001');
    settle(net, 3);
    expect(show(b, 'show ip route')).toMatch(/B +172\.16\.0\.0/);
    expect(show(b, 'show ip route')).not.toMatch(/B\*? +0\.0\.0\.0/);
    expect(type(a, 'router bgp 65001\ndefault-information originate')).toEqual([]);
    settle(net, 3);
    expect(show(b, 'show ip route')).toMatch(/B\*? +0\.0\.0\.0/);
    expect(runningConfig(a)).toContain('\n default-information originate\n');
  });

  it('matches communities with a regular expression', () => {
    const { net, a, b } = line();
    expect(type(a, 'ip route 172.16.0.0 255.255.0.0 null0\nip route 172.17.0.0 255.255.0.0 null0\nip prefix-list P seq 5 permit 172.16.0.0/16\nroute-map TAG permit 10\nmatch ip address prefix-list P\nset community 65001:120\nroute-map TAG permit 20\nset community 65001:900\nrouter bgp 65001\nneighbor 10.0.12.2 remote-as 65002\nneighbor 10.0.12.2 send-community\nneighbor 10.0.12.2 route-map TAG out\nredistribute static')).toEqual([]);
    expect(type(b, 'ip community-list expanded KHACH permit _65001:1[0-9]+_\nroute-map IN permit 10\nmatch community KHACH\nrouter bgp 65002\nneighbor 10.0.12.1 remote-as 65001\nneighbor 10.0.12.1 route-map IN in')).toEqual([]);
    settle(net, 3);
    expect(show(b, 'show ip route')).toMatch(/172\.16\.0\.0/);
    expect(show(b, 'show ip route')).not.toMatch(/172\.17\.0\.0/);
    expect(show(b, 'show ip community-list')).toMatch(/expanded list KHACH/);
    expect(runningConfig(b)).toContain('ip community-list expanded KHACH permit _65001:1[0-9]+_');
  });

  it('starts an IPsec tunnel from a loopback', () => {
    const { net, a, b, c } = line();
    const [pa, pc] = [net.add(new Pc('PA')), net.add(new Pc('PC'))];
    net.connect(pa.nic, a.iface('g0/2'));
    net.connect(pc.nic, c.iface('g0/2'));
    pa.configure('192.168.1.10', 24, '192.168.1.1');
    pc.configure('192.168.3.10', 24, '192.168.3.1');
    type(b, 'ip route 1.1.1.1 255.255.255.255 10.0.12.1\nip route 3.3.3.3 255.255.255.255 10.0.23.3');
    const site = (r: Router, n: number, m: number, wan: string, hop: string) => type(r, `interface loopback0\nip address ${n}.${n}.${n}.${n} 255.255.255.255\ninterface g0/2\nip address 192.168.${n}.1 255.255.255.0\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 ${hop}\naccess-list 110 permit ip 192.168.${n}.0 0.0.0.255 192.168.${m}.0 0.0.0.255\ncrypto isakmp policy 10\nencryption aes 256\nauthentication pre-share\ngroup 14\nexit\ncrypto isakmp key KHOA address ${m}.${m}.${m}.${m}\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\nexit\ncrypto map M local-address loopback0\ncrypto map M 10 ipsec-isakmp\nset peer ${m}.${m}.${m}.${m}\nset transform-set TS\nmatch address 110\nexit\ninterface ${wan}\ncrypto map M`)
      // The router's own remark about a new map is not a refusal.
      .filter((l) => !l.includes('% NOTE: This new crypto map'));
    expect(site(a, 1, 3, 'g0/0', '10.0.12.2')).toEqual([]);
    expect(site(c, 3, 1, 'g0/1', '10.0.23.2')).toEqual([]);
    settle(net, 3);
    pings(net, pa, '192.168.3.10');
    expect(pings(net, pa, '192.168.3.10')).toBe(true);
    expect(show(a, 'show crypto isakmp sa')).toMatch(/3\.3\.3\.3 +1\.1\.1\.1|1\.1\.1\.1 +3\.3\.3\.3/);
    expect(runningConfig(a)).toContain('crypto map M local-address Loopback0');
  });

  it('checks a file in flash and closes a line to users', () => {
    const { a } = line();
    a.flash.set('sao-luu.cfg', 'abc');
    expect(show(a, 'verify /md5 flash:sao-luu.cfg')).toContain('900150983cd24fb0d6963f7d28e17f72');
    expect(show(a, 'verify /md5 flash:sao-luu.cfg 00')).toContain('%Error verifying');
    expect(type(a, 'line vty 0 4\nno exec')).toEqual([]);
    expect(runningConfig(a)).toContain('\n no exec\n');
    expect(show(a, 'show memory summary')).toMatch(/Processor/);
    expect(show(a, 'show running-config router')).not.toMatch(/Invalid/);
  });

  it('marks NAT on a switch that routes', () => {
    const net = new Topology();
    const sw = net.add(new Switch('CORE', 8));
    expect(type(sw, 'ip nat inside source static 10.0.0.5 203.0.113.5')).toEqual([]);
    expect(evaluate({ type: 'natStatic', device: 'CORE', local: '10.0.0.5', global: '203.0.113.5' }, (n) => net.get(n)).pass).toBe(true);
    expect(suggestObjectives(net).map((x) => x.check.type)).toContain('natStatic');
  });
});
