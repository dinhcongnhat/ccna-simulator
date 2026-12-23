import { describe, expect, it } from 'vitest';
import { Firewall, Pc, Router, runningConfig, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** pcA - fw - isp - far - pcB. `far` is another firewall or a router. */
function sites<D extends Firewall | Router>(far: D) {
  const net = new Topology();
  const f = net.add(new Firewall('F'));
  const isp = net.add(new Router('ISP', 2));
  net.add(far);
  const [a, b] = ['A', 'B'].map((n) => net.add(new Pc(n)));
  net.connect(a!.nic, f.iface('g0/1'));
  net.connect(f.iface('g0/0'), isp.iface('g0/0'));
  net.connect(isp.iface('g0/1'), far.iface('g0/0'));
  net.connect(far.iface('g0/1'), b!.nic);
  a!.configure('10.1.0.10', 24, '10.1.0.1');
  b!.configure('10.2.0.10', 24, '10.2.0.1');
  type(isp, ['interface g0/0', 'ip address 203.0.113.1 255.255.255.0', 'no shutdown', 'interface g0/1', 'ip address 198.51.100.1 255.255.255.0', 'no shutdown']);
  const fwBase = (d: Firewall, out: string, gw: string, inside: string) => type(d, ['interface g0/0', 'nameif outside', `ip address ${out} 255.255.255.0`, 'no shutdown', 'interface g0/1', 'nameif inside', `ip address ${inside} 255.255.255.0`, 'no shutdown', `route outside 0.0.0.0 0.0.0.0 ${gw}`, 'policy-map global_policy', 'class inspection_default', 'inspect icmp']);
  fwBase(f, '203.0.113.2', '203.0.113.1', '10.1.0.1');
  if (far instanceof Firewall) fwBase(far, '198.51.100.2', '198.51.100.1', '10.2.0.1');
  else type(far, ['interface g0/0', 'ip address 198.51.100.2 255.255.255.0', 'no shutdown', 'interface g0/1', 'ip address 10.2.0.1 255.255.255.0', 'no shutdown', 'ip route 0.0.0.0 0.0.0.0 198.51.100.1']);
  net.converge();
  return { net, f, far, a: a!, b: b! };
}
const V1 = ['crypto ikev1 policy 10', 'authentication pre-share', 'encryption aes-256', 'hash sha', 'group 14', 'lifetime 86400', 'crypto ikev1 enable outside', 'crypto ipsec ikev1 transform-set TS esp-aes-256 esp-sha-hmac'];
const map = (here: string, there: string, peer: string, how: string) => [`access-list VPN extended permit ip ${here} 255.255.255.0 ${there} 255.255.255.0`, 'crypto map CM 10 match address VPN', `crypto map CM 10 set peer ${peer}`, `crypto map CM 10 set ${how}`, 'crypto map CM interface outside'];
const l2l = (peer: string, ...lines: string[]) => [`tunnel-group ${peer} type ipsec-l2l`, `tunnel-group ${peer} ipsec-attributes`, ...lines];
const V2 = (encryption: string, integrity: string, more: string[] = []) => ['crypto ikev2 policy 10', `encryption ${encryption}`, `integrity ${integrity}`, ...more, 'group 19 14', 'crypto ikev2 enable outside', 'crypto ipsec ikev2 ipsec-proposal P', `protocol esp encryption ${encryption}`, `protocol esp integrity ${integrity}`];

describe('firewall VPN', () => {
  it('IKEv1 with a crypto map, to another firewall and with PFS', () => {
    const { net, f, far, a, b } = sites(new Firewall('G'));
    expect(type(f, [...V1, ...map('10.1.0.0', '10.2.0.0', '198.51.100.2', 'ikev1 transform-set TS'), 'crypto map CM 10 set pfs group14', ...l2l('198.51.100.2', 'ikev1 pre-shared-key Khoa@1')])).toEqual([]);
    expect(type(far, [...V1, ...map('10.2.0.0', '10.1.0.0', '203.0.113.2', 'ikev1 transform-set TS'), 'crypto map CM 10 set pfs group14', ...l2l('203.0.113.2', 'ikev1 pre-shared-key Khoa@1')])).toEqual([]);
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(pings(net, b, '10.1.0.10')).toBe(true);
    expect(show(f, 'show crypto ikev1 sa')).toContain('MM_ACTIVE');
    expect(show(f, 'show crypto ikev1 sa detail')).toContain('Encrypt : aes-256');
    expect(show(f, 'show crypto ipsec sa')).toContain('current_peer: 198.51.100.2');
    expect(show(f, 'show crypto map')).toContain('PFS (Y/N): Y, group14');
    type(far, ['tunnel-group 203.0.113.2 ipsec-attributes', 'ikev1 pre-shared-key Sai']);
    show(f, 'clear crypto ikev1 sa');
    settle(net, 5);
    expect(pings(net, a, '10.2.0.10')).toBe(false);
    roundTrip(f, new Firewall('F'));
  });

  it('IKEv1 to a router', () => {
    const { net, f, far, a } = sites(new Router('R', 2));
    type(f, [...V1, ...map('10.1.0.0', '10.2.0.0', '198.51.100.2', 'ikev1 transform-set TS'), 'crypto map CM 10 set reverse-route', ...l2l('198.51.100.2', 'ikev1 pre-shared-key Khoa@1')]);
    expect(type(far, ['crypto isakmp policy 10', 'encryption aes 256', 'hash sha', 'authentication pre-share', 'group 14', 'crypto isakmp key Khoa@1 address 203.0.113.2', 'crypto ipsec transform-set TS esp-aes 256 esp-sha-hmac', 'ip access-list extended VPN', 'permit ip 10.2.0.0 0.0.0.255 10.1.0.0 0.0.0.255', 'crypto map CM 10 ipsec-isakmp', 'set peer 203.0.113.2', 'set transform-set TS', 'match address VPN', 'interface g0/0', 'crypto map CM']).filter((l) => !l.includes('% NOTE'))).toEqual([]);
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(show(f, 'show route')).toMatch(/S\s+10\.2\.0\.0/);
  });

  it('falls back to IKEv1 when the other side has no IKEv2', () => {
    const { net, f, far, a } = sites(new Firewall('G'));
    type(f, [...V1, ...V2('aes-256', 'sha256'), ...map('10.1.0.0', '10.2.0.0', '198.51.100.2', 'ikev1 transform-set TS'), 'crypto map CM 10 set ikev2 ipsec-proposal P', ...l2l('198.51.100.2', 'ikev1 pre-shared-key Khoa@1', 'ikev2 pre-shared-key Khoa@2')]);
    type(far, [...V1, ...map('10.2.0.0', '10.1.0.0', '203.0.113.2', 'ikev1 transform-set TS'), ...l2l('203.0.113.2', 'ikev1 pre-shared-key Khoa@1')]);
    pings(net, a, '10.2.0.10');
    settle(net, 20);
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(f.vpn.tunnels.get('198.51.100.2')).toMatchObject({ state: 'up', v: 1 });
  });

  it('AES-GCM with several groups, and a group policy that filters the other site', () => {
    const { net, f, far, a, b } = sites(new Firewall('G'));
    for (const [d, h, t, p] of [[f, '10.1.0.0', '10.2.0.0', '198.51.100.2'], [far, '10.2.0.0', '10.1.0.0', '203.0.113.2']] as const) expect(type(d, [...V2('aes-gcm-256', 'null', ['prf sha256']), ...map(h, t, p, 'ikev2 ipsec-proposal P'), ...l2l(p, 'ikev2 pre-shared-key Khoa@2')])).toEqual([]);
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(f.vpn.tunnels.get('198.51.100.2')).toMatchObject({ ike: 'aes-gcm-256/null/prf sha256/group 19', esp: 'aes-gcm-256/null' });
    expect(type(f, ['access-list TU-B extended deny icmp 10.2.0.0 255.255.255.0 any', 'access-list TU-B extended permit ip any any', 'group-policy L2L internal', 'group-policy L2L attributes', 'vpn-filter value TU-B', 'vpn-tunnel-protocol ikev2', 'tunnel-group 198.51.100.2 general-attributes', 'default-group-policy L2L'])).toEqual([]);
    expect(pings(net, b, '10.1.0.10')).toBe(false);
    type(f, ['group-policy L2L attributes', 'vpn-filter none']);
    expect(pings(net, b, '10.1.0.10')).toBe(true);
    // Only IKEv1 allowed: the tunnel comes down and stays down.
    type(f, ['group-policy L2L attributes', 'vpn-tunnel-protocol ikev1']);
    settle(net, 5);
    expect(pings(net, a, '10.2.0.10')).toBe(false);
    roundTrip(f, new Firewall('F'));
  });

  it('tunnel interfaces with BGP inside, to a firewall and to a router', () => {
    const vti = (peer: string, own: string) => [...V2('aes-256', 'sha256'), 'crypto ipsec profile VTI', 'set ikev2 ipsec-proposal P', 'set pfs group14', 'interface tunnel 1', 'nameif vti', `ip address ${own} 255.255.255.252`, 'tunnel source interface outside', `tunnel destination ${peer}`, 'tunnel mode ipsec ipv4', 'tunnel protection ipsec profile VTI'];
    const bgp = (as: number, peer: string, other: number, n: string) => [`router bgp ${as}`, 'address-family ipv4 unicast', `neighbor ${peer} remote-as ${other}`, `neighbor ${peer} activate`, `network ${n} mask 255.255.255.0`];
    const { net, f, far, a, b } = sites(new Firewall('G'));
    expect(type(f, [...vti('198.51.100.2', '172.16.0.1'), ...l2l('198.51.100.2', 'ikev2 pre-shared-key Khoa@2'), ...bgp(65001, '172.16.0.2', 65002, '10.1.0.0')])).toEqual([]);
    expect(type(far, [...vti('203.0.113.2', '172.16.0.2'), ...l2l('203.0.113.2', 'ikev2 pre-shared-key Khoa@2'), ...bgp(65002, '172.16.0.1', 65001, '10.2.0.0')])).toEqual([]);
    settle(net, 40);
    expect(show(f, 'show interface ip brief')).toMatch(/Tunnel1\s+172\.16\.0\.1\s.*up\s+up/);
    expect(show(f, 'show route')).toMatch(/B\s+10\.2\.0\.0/);
    expect(pings(net, a, '10.2.0.10')).toBe(true);
    expect(pings(net, b, '10.1.0.10')).toBe(true);
    expect(runningConfig(f)).toContain(' tunnel source interface outside');
    roundTrip(f, new Firewall('F'));

    const two = sites(new Router('R', 2));
    type(two.f, [...vti('198.51.100.2', '172.16.0.1'), ...l2l('198.51.100.2', 'ikev2 pre-shared-key Khoa@2'), 'route vti 10.2.0.0 255.255.255.0 172.16.0.2']);
    expect(type(two.far, ['crypto ikev2 proposal P', 'encryption aes-cbc-256', 'integrity sha256', 'group 19', 'crypto ikev2 policy POL', 'proposal P', 'crypto ikev2 keyring K', 'peer HQ', 'address 203.0.113.2', 'pre-shared-key Khoa@2', 'crypto ikev2 profile IKE', 'match identity remote address 203.0.113.2 255.255.255.255', 'authentication remote pre-share', 'authentication local pre-share', 'keyring local K', 'crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac', 'crypto ipsec profile VTI', 'set transform-set TS', 'set ikev2-profile IKE', 'interface tunnel 1', 'ip address 172.16.0.2 255.255.255.252', 'tunnel source g0/0', 'tunnel destination 203.0.113.2', 'tunnel mode ipsec ipv4', 'tunnel protection ipsec profile VTI', 'ip route 10.1.0.0 255.255.255.0 Tunnel1'])).toEqual([]);
    settle(two.net, 20);
    expect(pings(two.net, two.a, '10.2.0.10')).toBe(true);
    expect(pings(two.net, two.b, '10.1.0.10')).toBe(true);
  });

  it('users: attributes of their own, exclude tunnels, pools of the policy', () => {
    const f = new Topology().add(new Firewall('F'));
    const lines = ['interface g0/0', 'nameif outside', 'ip address 203.0.113.2 255.255.255.0', 'no shutdown', 'username an password Nha@2026', 'username binh password Nha@2027', 'ip local pool P1 10.99.0.10-10.99.0.20 mask 255.255.255.0', 'ip local pool P2 10.98.0.10-10.98.0.20 mask 255.255.255.0',
      'access-list NOI-BO standard permit 192.168.0.0 255.255.0.0', 'access-list CHAN extended deny tcp any any eq 22', 'webvpn', 'enable outside', 'anyconnect image disk0:/client.pkg 1', 'anyconnect enable', 'group-policy GP internal', 'group-policy GP attributes', 'split-tunnel-policy excludespecified', 'split-tunnel-network-list value NOI-BO', 'address-pools value P2', 'vpn-session-timeout 600', 'split-dns value corp.vn', 'wins-server value 10.0.0.5', 'vpn-tunnel-protocol ikev2 ssl-client',
      'tunnel-group NV type remote-access', 'tunnel-group NV general-attributes', 'address-pool P1', 'default-group-policy GP', 'strip-realm', 'password-management password-expire-in-days 7', 'tunnel-group KHAC type remote-access', 'tunnel-group NV webvpn-attributes', 'group-alias NhanVien enable', 'group-url https://203.0.113.2/nv enable',
      'username an attributes', 'vpn-framed-ip-address 10.97.0.5 255.255.255.0', 'vpn-filter value CHAN', 'service-type remote-access', 'username binh attributes', 'group-lock value KHAC'];
    expect(type(f, lines)).toEqual([]);
    const login = (username: string, password: string) => {
      let got: { op: string; reason?: string; address?: string; routes?: { network: string; prefix: number }[] } | undefined;
      f.users.login(f.iface('g0/0'), { ip: '198.51.100.9', port: 5000 }, { op: 'login', username, password, group: 'NhanVien', client: 'x' }, (r) => (got = r as typeof got), { suite: 'aes-256/sha', in: '', out: '' });
      return got!;
    };
    const an = login('an@corp.vn', 'Nha@2026');
    expect(an).toMatchObject({ op: 'accept', address: '10.97.0.5' });
    expect(an.routes!.some((r) => r.network === '192.168.0.0')).toBe(false);
    expect(an.routes!.some((r) => r.network === '0.0.0.0' && r.prefix === 1)).toBe(true);
    expect(login('binh', 'Nha@2027')).toMatchObject({ op: 'reject', reason: expect.stringContaining('group-lock') as string });
    type(f, ['no username binh attributes']);
    expect(login('binh', 'Nha@2027')).toMatchObject({ op: 'accept', address: '10.98.0.10' });
    roundTrip(f, new Firewall('F'));
  });
});
