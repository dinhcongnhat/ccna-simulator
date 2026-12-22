import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, Firewall, Pc, PcShell, Router, runningConfig, Server, Switch, Topology } from '../src';

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

const FW = `configure terminal
interface g0/0
nameif outside
security-level 0
ip address 203.0.113.2 255.255.255.0
no shutdown
interface g0/1
nameif inside
security-level 100
ip address 10.0.0.1 255.255.255.0
no shutdown
exit
route outside 0 0 203.0.113.1
username an password Nha@2026
username binh password Nha@2027
ip local pool VPN-POOL 10.99.0.10-10.99.0.20 mask 255.255.255.0
object network NOI-BO
subnet 10.0.0.0 255.255.255.0
object network VPN-NET
subnet 10.99.0.0 255.255.255.0
nat (inside,outside) source static NOI-BO NOI-BO destination static VPN-NET VPN-NET
object network LAN
subnet 10.0.0.0 255.255.255.0
nat (inside,outside) dynamic interface
access-list SPLIT standard permit 10.0.0.0 255.255.255.0
webvpn
enable outside
anyconnect enable
group-policy NHANVIEN internal
group-policy NHANVIEN attributes
split-tunnel-policy tunnelspecified
split-tunnel-network-list value SPLIT
dns-server value 10.0.0.53
default-domain value congty.lab
banner value Chao mung den mang cong ty
tunnel-group NV type remote-access
tunnel-group NV general-attributes
address-pool VPN-POOL
default-group-policy NHANVIEN
tunnel-group NV webvpn-attributes
group-alias NhanVien enable
policy-map global_policy
class inspection_default
inspect icmp`;

/** A PC at home behind a NAT router, the Internet, and the company behind a firewall. */
function world(extra = '') {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const isp = net.add(new Router('ISP'));
  const home = net.add(new Router('HOME'));
  const pc = net.add(new Pc('PC-NHA'));
  const files = net.add(new Server('FILES'));
  const web = net.add(new Server('WEB'));
  net.connect(pc.nic, home.iface('g0/1'));
  net.connect(home.iface('g0/0'), isp.iface('g0/0'));
  net.connect(isp.iface('g0/1'), f.iface('g0/0'));
  net.connect(isp.iface('g0/2'), web.nic);
  const sw = net.add(new Switch('SW'));
  net.connect(f.iface('g0/1'), sw.iface('g0/1'));
  net.connect(files.nic, sw.iface('g0/2'));
  pc.configure('192.168.1.10', 24, '192.168.1.1');
  files.configure('10.0.0.53', 24, '10.0.0.1');
  web.configure('8.8.8.8', 24, '8.8.8.1');
  expect(run(isp, 'configure terminal\ninterface g0/0\nip address 100.64.1.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 203.0.113.1 255.255.255.0\nno shutdown\ninterface g0/2\nip address 8.8.8.1 255.255.255.0\nno shutdown')).toEqual([]);
  expect(run(home, 'configure terminal\ninterface g0/0\nip address 100.64.1.2 255.255.255.0\nip nat outside\nno shutdown\ninterface g0/1\nip address 192.168.1.1 255.255.255.0\nip nat inside\nno shutdown\nexit\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/0 overload\nip route 0.0.0.0 0.0.0.0 100.64.1.1')).toEqual([]);
  expect(run(f, FW + (extra ? `\n${extra}` : ''))).toEqual([]);
  net.converge();
  pc.remote.saveProfile({ name: 'Cong ty', type: 'ikev2', key: 'Khoa-Nhom-1', server: '203.0.113.2', group: 'NhanVien', username: 'an' });
  const ping = (ip: string) => {
    const r = pc.ping(ip, 3);
    net.run();
    return r.at(-1)!.success;
  };
  return { net, f, isp, home, pc, files, web, ping };
}

const IKE = `crypto ikev2 policy 10
encryption aes-256
integrity sha256
group 19
crypto ikev2 enable outside
crypto ipsec ikev2 ipsec-proposal MANH
protocol esp encryption aes-256
protocol esp integrity sha256
crypto dynamic-map MAY-TINH 10 set ikev2 ipsec-proposal MANH
crypto map VPN 65000 ipsec-isakmp dynamic MAY-TINH
crypto map VPN interface outside
group-policy NHANVIEN attributes
vpn-tunnel-protocol ikev2
tunnel-group NV ipsec-attributes
ikev2 remote-authentication eap query-identity
ikev2 local-authentication pre-shared-key Khoa-Nhom-1`;

describe('IKEv2 for users', () => {
  it('carries a computer behind a home NAT into the company in IPsec', () => {
    const { net, f, pc, ping } = world(IKE);
    expect(ping('10.0.0.53')).toBe(false);
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026' })).toMatchObject({ status: 'connected', settings: { address: '10.99.0.10', group: 'NhanVien' }, ike: { suite: 'aes-256/sha256/group 19', esp: 'aes-256/sha256' } });
    expect(ping('10.0.0.53')).toBe(true);
    expect(ping('8.8.8.8')).toBe(true);
    expect(new PcShell(pc).execute('vpn status')).toMatch(/Protocol: +IKEv2 \(aes-256\/sha256\/group 19\)/);
    expect(show(f, 'show vpn-sessiondb ra-ikev2-ipsec')).toMatch(/Username +: an[\s\S]*IPsec tunnel over UDP 4500/);
    expect(show(f, 'show crypto ikev2 sa')).toMatch(/User an \(10\.99\.0\.10\)/);
    // It stays up while nothing is sent, and ends on both sides.
    for (let k = 0; k < 5; k++) net.converge();
    expect(pc.remote.connected).toBe(true);
    pc.remote.disconnect();
    expect(f.users.sessions.size).toBe(0);
    expect(ping('10.0.0.53')).toBe(false);
  });

  it('reaches users without a default route: each one is a host route of its own', () => {
    const { f, pc, ping } = world(`${IKE}\nexit\nno route outside 0 0 203.0.113.1\nroute outside 100.0.0.0 255.0.0.0 203.0.113.1`);
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026' })).toMatchObject({ status: 'connected' });
    expect(ping('10.0.0.53')).toBe(true);
    expect(show(f, 'show route')).toMatch(/V +10\.99\.0\.10.* connected by VPN \(advertised\), outside/);
    pc.remote.disconnect();
    expect(show(f, 'show route')).not.toContain('10.99.0.10');
  });

  it('never sends the password to a firewall that does not know the key', () => {
    const { pc, f } = world(IKE);
    pc.remote.saveProfile({ name: 'Sai khoa', type: 'ikev2', key: 'khac', server: '203.0.113.2', group: 'NhanVien', username: 'an' });
    expect(pc.remote.connect('Sai khoa', { password: 'Nha@2026' }).error).toMatch(/pre-shared key is wrong/);
    expect(f.log.join('\n')).not.toMatch(/113039/);
    expect(pc.remote.connect('Cong ty', { password: 'sai' }).error).toBe('wrong user name or password');
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026', group: 'Khac' }).error).toMatch(/refused the group/);
    // Without a key the firewall would have to show a certificate, and this one does not.
    pc.remote.saveProfile({ name: 'x', type: 'ikev2', server: '203.0.113.2', group: 'NhanVien', username: 'an' });
    expect(pc.remote.connect('x', { password: 'Nha@2026' }).error).toMatch(/pre-shared key, and none is entered/);
  });

  it('says which part of the firewall is not ready, and keeps TLS out when only IKEv2 is allowed', () => {
    const { pc, f } = world(IKE);
    pc.remote.saveProfile({ name: 'TLS', server: '203.0.113.2', group: 'NhanVien', username: 'an' });
    expect(pc.remote.connect('TLS', { password: 'Nha@2026' }).error).toMatch(/does not allow ssl-client/);
    run(f, 'configure terminal\nno crypto map VPN 65000 ipsec-isakmp dynamic MAY-TINH');
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026' }).error).toMatch(/no IPsec encryption for computers/);
    run(f, 'configure terminal\nno crypto ikev2 enable outside');
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026' }).error).toMatch(/does not answer IKEv2/);
  });

  it('ends with a reason, comes back after an outage, and survives saving and reloading', () => {
    const { net, f, isp, pc, ping } = world(IKE);
    pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    show(f, 'vpn-sessiondb logoff name an');
    net.run();
    expect(pc.remote.state).toMatchObject({ status: 'disconnected', error: 'Administrator Reset' });
    pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    run(isp, 'configure terminal\ninterface g0/1\nshutdown');
    for (let k = 0; k < 6; k++) net.converge();
    expect(pc.remote.state.status).toBe('reconnecting');
    run(isp, 'configure terminal\ninterface g0/1\nno shutdown');
    net.converge();
    net.advance(20_000);
    net.converge();
    expect(pc.remote.state.status).toBe('connected');
    expect(ping('10.0.0.53')).toBe(true);
    const before = runningConfig(f);
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
    const copy = new Pc('PC2');
    configureDevice(copy, JSON.parse(JSON.stringify(captureDevice(pc))));
    expect(copy.remote.profiles.get('Cong ty')).toMatchObject({ type: 'ikev2', key: 'Khoa-Nhom-1' });
  });

  it('certificates: of the firewall instead of a shared key, and of the user instead of a password', () => {
    const { net, f, isp, pc, ping } = world(IKE);
    expect(run(isp, 'configure terminal\ncrypto pki server GOC\nissuer-name CN=Goc CA\ngrant auto\nno shutdown')).toEqual([]);
    const enroll = `configure terminal
crypto ca trustpoint TP
enrollment url http://203.0.113.1
subject-name CN=vpn.congty.lab
subject-alt-name 203.0.113.2
exit
crypto ca authenticate TP
crypto ca enroll TP
ssl trust-point TP
tunnel-group NV webvpn-attributes
authentication certificate
tunnel-group NV ipsec-attributes
ikev2 local-authentication certificate TP`;
    expect(run(f, enroll).filter((l) => !/granted/.test(l))).toEqual([]);
    net.converge();
    // The computer does not know the authority: the password (or certificate) stays here.
    expect(pc.remote.connect('Cong ty').error).toMatch(/certificate of 203\.0\.113\.2 is not trusted/);
    expect(pc.web.trust('CN=Goc CA')).toBe('CN=Goc CA');
    expect(pc.remote.connect('Cong ty').error).toMatch(/wants a certificate of the user/);
    const sh = new PcShell(pc);
    expect(sh.execute('certreq -enroll http://100.64.1.1 "CN=an"')).toMatch(/issued/i);
    expect(pc.remote.connect('Cong ty')).toMatchObject({ status: 'connected' });
    expect(ping('10.0.0.53')).toBe(true);
    expect(show(f, 'show vpn-sessiondb anyconnect')).toMatch(/an/);
    pc.remote.disconnect();
    // The same certificate over TLS.
    expect(run(f, 'configure terminal\ngroup-policy NHANVIEN attributes\nvpn-tunnel-protocol ssl-client')).toEqual([]);
    pc.remote.saveProfile({ name: 'TLS', server: '203.0.113.2', group: 'NhanVien' });
    expect(pc.remote.connect('TLS')).toMatchObject({ status: 'connected', warning: undefined });
    expect(ping('10.0.0.53')).toBe(true);
    const back = new Pc('PC-MOI');
    configureDevice(back, JSON.parse(JSON.stringify(captureDevice(pc))));
    expect(back.pki.chainOf(back.pki.trustpoints.get('USER')).map((c) => c.subject)).toEqual(['CN=an', 'CN=Goc CA']);
  });

  it('IPv6 inside and outside the tunnel', () => {
    const net = new Topology();
    const [f, isp] = [net.add(new Firewall('FW1')), net.add(new Router('ISP'))];
    const [pc, files] = [net.add(new Pc('PC')), net.add(new Pc('FILES'))];
    net.connect(pc.nic, isp.iface('g0/0'));
    net.connect(isp.iface('g0/1'), f.iface('g0/0'));
    net.connect(files.nic, f.iface('g0/1'));
    pc.configureIpv6('2001:db8:c::10', 64, '2001:db8:c::1');
    files.configureIpv6('2001:db8:1::53', 64, '2001:db8:1::1');
    expect(run(isp, 'configure terminal\nipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:c::1/64\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:a::1/64\nno shutdown')).toEqual([]);
    expect(run(f, `${FW}
${IKE}
interface g0/0
ipv6 address 2001:db8:a::2/64
interface g0/1
ipv6 address 2001:db8:1::1/64
exit
ipv6 route outside ::/0 2001:db8:a::1
ipv6 local pool SIX 2001:db8:99::10/64 20
tunnel-group NV general-attributes
ipv6-address-pool SIX
group-policy NHANVIEN attributes
split-tunnel-policy tunnelall
vpn-tunnel-protocol ikev2 ssl-client`)).toEqual([]);
    net.converge();
    for (const type of ['ikev2', 'ssl'] as const) {
      pc.remote.saveProfile({ name: type, type, key: 'Khoa-Nhom-1', server: '2001:db8:a::2', group: 'NhanVien', username: 'an' });
      expect(pc.remote.connect(type, { password: 'Nha@2026' })).toMatchObject({ status: 'connected', settings: { address6: '2001:db8:99::10' } });
      pc.pingAny('2001:db8:1::53', 2);
      net.run();
      const r = pc.pingAny('2001:db8:1::53', 2);
      net.run();
      expect(r.every((x) => x.success)).toBe(true);
      expect(show(f, 'show ipv6 local pool') + show(f, 'show running-config')).toMatch(/2001:db8:99::10/);
      pc.remote.disconnect();
    }
  });
});
