import { describe, expect, it } from 'vitest';
import { dissect, Firewall, Pc, Router, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** Two offices behind R1 and R2, with an Internet router between that knows only public addresses. */
function offices() {
  const net = new Topology();
  const [r1, isp, r2] = ['R1', 'ISP', 'R2'].map((n) => net.add(new Router(n, '3ge'))) as [Router, Router, Router];
  const [a, b] = [net.add(new Pc('A')), net.add(new Pc('B'))];
  net.connect(r1.iface('g0/0'), isp.iface('g0/0'));
  net.connect(isp.iface('g0/1'), r2.iface('g0/0'));
  net.connect(r1.iface('g0/1'), a.nic);
  net.connect(r2.iface('g0/1'), b.nic);
  type(isp, 'interface g0/0\nip address 198.51.100.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 203.0.113.1 255.255.255.0\nno shutdown');
  type(r1, 'interface g0/0\nip address 198.51.100.2 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.1.0.1 255.255.255.0\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 198.51.100.1');
  type(r2, 'interface g0/0\nip address 203.0.113.2 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.2.0.1 255.255.255.0\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 203.0.113.1');
  a.configure('10.1.0.10', 24, '10.1.0.1');
  b.configure('10.2.0.10', 24, '10.2.0.1');
  settle(net, 3);
  return { net, r1, isp, r2, a, b };
}
type Lab = ReturnType<typeof offices>;

const R1 = '198.51.100.2';
const R2 = '203.0.113.2';
const both = (l: Lab, text: (own: 1 | 2, far: 1 | 2, peer: string) => string) => {
  expect(type(l.r1, text(1, 2, R2)).filter((e) => !/NOTE/.test(e))).toEqual([]);
  expect(type(l.r2, text(2, 1, R1)).filter((e) => !/NOTE/.test(e))).toEqual([]);
};
const gre = (l: Lab, more = '') => both(l, (own, far, peer) => `interface Tunnel0\nip address 172.16.0.${own} 255.255.255.252\ntunnel source g0/0\ntunnel destination ${peer}\n${more}`);
const PHASE1 = 'crypto isakmp policy 10\nencryption aes 256\nhash sha256\nauthentication pre-share\ngroup 14\nexit\n';
const cryptoMap = (l: Lab, more = '', keys: [string, string] = ['Lab-Key1', 'Lab-Key1']) => both(l, (own, far, peer) => `${PHASE1}crypto isakmp key ${keys[own - 1]} address ${peer}\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\nip access-list extended VPN\npermit ip 10.${own}.0.0 0.0.0.255 10.${far}.0.0 0.0.0.255\ncrypto map CMAP 10 ipsec-isakmp\nset peer ${peer}\nset transform-set TS\nmatch address VPN\n${more}\ninterface g0/0\ncrypto map CMAP`);

describe('GRE tunnels', () => {
  it('carry routing protocols and traffic between private networks', () => {
    const l = offices();
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(false);
    gre(l);
    both(l, (own) => `router ospf 1\nnetwork 172.16.0.0 0.0.0.3 area 0\nnetwork 10.${own}.0.0 0.0.0.255 area 0`);
    settle(l.net, 20);
    expect(show(l.r1, 'show ip route ospf')).toMatch(/O +10\.2\.0\.0\/24 \[110\/1001\] via 172\.16\.0\.2, [\d:]+, Tunnel0/);
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    expect(show(l.r1, 'show ip ospf neighbor')).toMatch(/FULL\/  -/);
    const out = show(l.r1, 'show interfaces tunnel0');
    expect(out).toContain('Tunnel0 is up, line protocol is up');
    expect(out).toContain('Tunnel source 198.51.100.2 (Gi0/0), destination 203.0.113.2');
    expect(out).toContain('Tunnel protocol/transport GRE/IP');
    expect(out).toContain('Tunnel transport MTU 1476 bytes');
    const f = l.net.trace.map((t) => t.frame).find((x) => x.payload.kind === 'gre' && x.payload.inner?.kind === 'icmp')!;
    expect(dissect(f).map((x) => x.title).join('|')).toMatch(/Src: 198\.51\.100\.2, Dst: 203\.0\.113\.2\|Generic Routing Encapsulation \(IP\)\|Internet Protocol Version 4, Src: 10\./);
    roundTrip(l.r1, new Router('X', '3ge'));
  });

  it('carry EIGRP and IPv6', () => {
    const l = offices();
    gre(l, 'ipv6 address 2001:db8:ffff::1/64');
    type(l.r2, 'interface Tunnel0\nno ipv6 address 2001:db8:ffff::1/64\nipv6 address 2001:db8:ffff::2/64');
    both(l, (own) => `router eigrp 100\nnetwork 172.16.0.0 0.0.0.3\nnetwork 10.${own}.0.0 0.0.0.255`);
    settle(l.net, 20);
    expect(show(l.r1, 'show ip route eigrp')).toMatch(/D +10\.2\.0\.0/);
    expect(show(l.r1, 'ping 2001:db8:ffff::2')).toContain('Success rate is 100 percent');
  });

  it('go down without a route, with a wrong key, by keepalive, and when they would run through themselves', () => {
    const l = offices();
    gre(l, 'keepalive 5 3');
    settle(l.net, 10);
    expect(l.r1.iface('tunnel0').isUp).toBe(true);
    type(l.r2, 'interface Tunnel0\ntunnel key 7');
    settle(l.net, 10);
    expect(l.r1.iface('tunnel0').isUp).toBe(false);
    type(l.r2, 'interface Tunnel0\nno tunnel key');
    settle(l.net, 10);
    expect(l.r1.iface('tunnel0').isUp).toBe(true);
    type(l.r1, 'ip route 203.0.113.0 255.255.255.0 Tunnel0');
    settle(l.net, 3);
    expect(show(l.r1, 'show logging')).toContain('%TUN-5-RECURDOWN: Tunnel0 temporarily disabled due to recursive routing');
    type(l.r1, 'no ip route 203.0.113.0 255.255.255.0 Tunnel0\nno ip route 0.0.0.0 0.0.0.0 198.51.100.1');
    settle(l.net, 3);
    expect(l.r1.iface('tunnel0').isUp).toBe(false);
  });

  it('run IP in IP, and between a VRF and the global table', () => {
    const l = offices();
    gre(l, 'tunnel mode ipip');
    type(l.r1, 'vrf definition LAN\naddress-family ipv4\ninterface g0/1\nvrf forwarding LAN\nip address 10.1.0.1 255.255.255.0\ninterface Tunnel0\nvrf forwarding LAN\nip address 172.16.0.1 255.255.255.252\nexit\nip route vrf LAN 10.2.0.0 255.255.255.0 172.16.0.2');
    type(l.r2, 'ip route 10.1.0.0 255.255.255.0 172.16.0.1');
    settle(l.net, 5);
    pings(l.net, l.a, '10.2.0.10');
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    expect(l.net.trace.some((t) => t.frame.payload.kind === 'ipip')).toBe(true);
  });
});

describe('IPsec on routers', () => {
  it('encrypts what a crypto map names, with IKEv1', () => {
    const l = offices();
    cryptoMap(l, 'set pfs group14');
    settle(l.net, 2);
    pings(l.net, l.a, '10.2.0.10');
    const from = l.net.trace.length;
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    expect(l.net.trace.slice(from).some((t) => t.frame.payload.kind === 'esp')).toBe(true);
    expect(show(l.r1, 'show crypto isakmp sa')).toMatch(/203\.0\.113\.2 +198\.51\.100\.2 +QM_IDLE +10\d\d ACTIVE/);
    const sa = show(l.r1, 'show crypto ipsec sa');
    expect(sa).toMatch(/local {2}ident \(addr\/mask\/prot\/port\): \(10\.1\.0\.0\/255\.255\.255\.0\/0\/0\)/);
    expect(Number(/#pkts encaps: (\d+)/.exec(sa)![1])).toBeGreaterThan(0);
    expect(sa).toContain('PFS (Y/N): Y, DH group: group14');
    expect(show(l.r1, 'show crypto session')).toContain('Session status: UP-ACTIVE');
    expect(show(l.r1, 'show logging')).toContain('%CRYPTO-5-SESSION_STATUS: Crypto tunnel is UP');
    const ike = l.net.trace.flatMap((t) => (t.frame.payload.kind === 'udp' && t.frame.payload.ike ? [t.frame.payload.ike] : []));
    expect(ike.map((m) => m.exchange)).toEqual(expect.arrayContaining(['MM_SA', 'MM_KE', 'MM_AUTH', 'QM']));
    expect(ike.filter((m) => m.exchange === 'QM').every((m) => m.sealed !== undefined && !m.child)).toBe(true);
    // Traffic the list does not name goes as it is.
    expect(pings(l.net, l.a, '198.51.100.1')).toBe(false);
    roundTrip(l.r1, new Router('X', '3ge'));
  });

  it('says why it does not come up', () => {
    const l = offices();
    cryptoMap(l, '', ['Lab-Key1', 'Other-Key']);
    l.r1.setDebug(['crypto isakmp'], true);
    settle(l.net, 2);
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(false);
    expect(show(l.r1, 'show crypto isakmp sa')).toContain('MM_NO_STATE');
    expect(show(l.r1, 'show logging')).toMatch(/authentication failed \(the pre-shared keys differ\)/);
    type(l.r2, 'no crypto isakmp key Other-Key address 198.51.100.2\ncrypto isakmp key Lab-Key1 address 198.51.100.2\ncrypto isakmp policy 10\ngroup 5');
    settle(l.net, 3);
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(false);
    type(l.r2, 'crypto isakmp policy 10\ngroup 14');
    settle(l.net, 3);
    pings(l.net, l.a, '10.2.0.10');
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
  });

  it('refuses clear text that should have been encrypted', () => {
    const l = offices();
    cryptoMap(l);
    type(l.r2, 'interface g0/0\nno crypto map');
    type(l.isp, 'ip route 10.1.0.0 255.255.255.0 198.51.100.2');
    settle(l.net, 2);
    expect(pings(l.net, l.b, '10.1.0.10')).toBe(false);
    expect(show(l.r1, 'show logging')).toContain('%CRYPTO-4-RECVD_PKT_NOT_IPSEC');
  });

  it('keeps NAT away from the tunnel only when the NAT list says so', () => {
    const l = offices();
    cryptoMap(l);
    type(l.r1, 'ip access-list extended NAT\npermit ip 10.1.0.0 0.0.0.255 any\nexit\nip nat inside source list NAT interface g0/0 overload\ninterface g0/0\nip nat outside\ninterface g0/1\nip nat inside');
    settle(l.net, 2);
    pings(l.net, l.a, '10.2.0.10');
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(false);
    expect(pings(l.net, l.a, '203.0.113.1')).toBe(true);
    type(l.r1, 'ip access-list extended NAT\n5 deny ip 10.1.0.0 0.0.0.255 10.2.0.0 0.0.0.255');
    type(l.r1, 'do clear ip nat translation *');
    show(l.r1, 'clear ip nat translation *');
    pings(l.net, l.a, '10.2.0.10');
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    expect(pings(l.net, l.b, '10.1.0.10')).toBe(true);
  });

  const V2 = (peer: string) => `crypto ikev2 proposal P\nencryption aes-cbc-256\nintegrity sha256\ngroup 19\ncrypto ikev2 policy POL\nproposal P\ncrypto ikev2 keyring KR\npeer FAR\naddress ${peer}\npre-shared-key Lab-Key2\ncrypto ikev2 profile PROF\nmatch identity remote address ${peer} 255.255.255.255\nauthentication remote pre-share\nauthentication local pre-share\nkeyring local KR\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\n`;

  it('protects GRE with a profile, over IKEv2, and runs OSPF inside', () => {
    const l = offices();
    both(l, (own, _f, peer) => `${V2(peer)}mode transport\ncrypto ipsec profile VPN\nset transform-set TS\nset ikev2-profile PROF\ninterface Tunnel0\nip address 172.16.0.${own} 255.255.255.252\ntunnel source g0/0\ntunnel destination ${peer}\ntunnel protection ipsec profile VPN\nrouter ospf 1\nnetwork 172.16.0.0 0.0.0.3 area 0\nnetwork 10.${own}.0.0 0.0.0.255 area 0`);
    settle(l.net, 20);
    expect(show(l.r1, 'show crypto ikev2 sa')).toMatch(/198\.51\.100\.2\/500 +203\.0\.113\.2\/500 +none\/none +READY\n +Encr: AES-CBC, keysize: 256, PRF: SHA256, Hash: SHA256, DH Grp:19, Auth sign: PSK/);
    const from = l.net.trace.length;
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    expect(l.net.trace.slice(from).some((t) => t.frame.payload.kind === 'gre')).toBe(false);
    expect(l.net.trace.slice(from).some((t) => t.frame.payload.kind === 'esp')).toBe(true);
    roundTrip(l.r1, new Router('X', '3ge'));
    show(l.r1, 'clear crypto session');
    settle(l.net, 5);
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
  });

  it('has virtual tunnel interfaces that are up only while IPsec is', () => {
    const l = offices();
    both(l, (own, far, peer) => `${V2(peer)}crypto ipsec profile VPN\nset transform-set TS\nset ikev2-profile PROF\ninterface Tunnel1\nip address 172.16.1.${own} 255.255.255.252\ntunnel source g0/0\ntunnel mode ipsec ipv4\ntunnel destination ${peer}\ntunnel protection ipsec profile VPN\nexit\nip route 10.${far}.0.0 255.255.255.0 172.16.1.${far}`);
    settle(l.net, 10);
    expect(l.r1.iface('tunnel1').isUp).toBe(true);
    expect(pings(l.net, l.a, '10.2.0.10')).toBe(true);
    type(l.r2, 'crypto ikev2 keyring KR\npeer FAR\npre-shared-key Changed-1');
    show(l.r2, 'clear crypto sa');
    settle(l.net, 10);
    expect(l.r1.iface('tunnel1').isUp).toBe(false);
  });

  it('meets a firewall on the other side', () => {
    const net = new Topology();
    const r = net.add(new Router('R1', '3ge'));
    const fw = net.add(new Firewall('FW'));
    const [a, b] = [net.add(new Pc('A')), net.add(new Pc('B'))];
    net.connect(r.iface('g0/0'), fw.iface('g0/0'));
    net.connect(r.iface('g0/1'), a.nic);
    net.connect(fw.iface('g0/1'), b.nic);
    a.configure('10.1.0.10', 24, '10.1.0.1');
    b.configure('10.2.0.10', 24, '10.2.0.1');
    expect(type(r, `interface g0/0\nip address 198.51.100.2 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.1.0.1 255.255.255.0\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 198.51.100.1\n${V2('198.51.100.1')}ip access-list extended VPN\npermit ip 10.1.0.0 0.0.0.255 10.2.0.0 0.0.0.255\ncrypto map CMAP 10 ipsec-isakmp\nset peer 198.51.100.1\nset transform-set TS\nset ikev2-profile PROF\nmatch address VPN\ninterface g0/0\ncrypto map CMAP`).filter((e) => !/NOTE/.test(e))).toEqual([]);
    expect(type(fw, 'interface g0/0\nnameif outside\nip address 198.51.100.1 255.255.255.0\nno shutdown\ninterface g0/1\nnameif inside\nip address 10.2.0.1 255.255.255.0\nno shutdown\nexit\nroute outside 0.0.0.0 0.0.0.0 198.51.100.2\naccess-list VPN extended permit ip 10.2.0.0 255.255.255.0 10.1.0.0 255.255.255.0\ncrypto ipsec ikev2 ipsec-proposal AES\nprotocol esp encryption aes-256\nprotocol esp integrity sha256\ncrypto ikev2 policy 1\nencryption aes-256\nintegrity sha256\ngroup 19\ncrypto ikev2 enable outside\ntunnel-group 198.51.100.2 type ipsec-l2l\ntunnel-group 198.51.100.2 ipsec-attributes\nikev2 pre-shared-key Lab-Key2\ncrypto map M 10 match address VPN\ncrypto map M 10 set peer 198.51.100.2\ncrypto map M 10 set ikev2 ipsec-proposal AES\ncrypto map M interface outside').filter((e) => /%|ERROR/.test(e) && !/INFO/.test(e))).toEqual([]);
    settle(net, 3);
    pings(net, a, '10.2.0.10');
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(pings(net, b, '10.1.0.10')).toBe(true);
  });
});
