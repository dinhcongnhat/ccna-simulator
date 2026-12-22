import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, Router, Topology, captureDevice, configureDevice, dissect, runningConfig } from '../src';

/** Certificates between sites, IPv6 tunnels, and what an eavesdropper gets to see. */

type Device = ConstructorParameters<typeof CliSession>[0];
const run = (d: Device, text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^% (?!Cert|It|The subject)|\n% (?!It)|does not exist|Error/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: Device, line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

/** Two sites, and a router in between that is also the root authority. */
function sites() {
  const net = new Topology();
  const [a, b, isp] = [net.add(new Firewall('HQ')), net.add(new Firewall('BR')), net.add(new Router('ISP'))];
  const [pa, pb] = [net.add(new Pc('PCA')), net.add(new Pc('PCB'))];
  net.connect(pa.nic, a.iface('g0/1'));
  net.connect(pb.nic, b.iface('g0/1'));
  net.connect(a.iface('g0/0'), isp.iface('g0/0'));
  net.connect(b.iface('g0/0'), isp.iface('g0/1'));
  pa.configure('10.1.0.10', 24, '10.1.0.1');
  pb.configure('10.2.0.10', 24, '10.2.0.1');
  pa.configureIpv6('2001:db8:1::10', 64, '2001:db8:1::1');
  pb.configureIpv6('2001:db8:2::10', 64, '2001:db8:2::1');
  expect(run(isp, `configure terminal
ipv6 unicast-routing
interface g0/0
ip address 203.0.113.1 255.255.255.0
ipv6 address 2001:db8:a::1/64
no shutdown
interface g0/1
ip address 198.51.100.1 255.255.255.0
ipv6 address 2001:db8:b::1/64
no shutdown
crypto pki server GOC
issuer-name CN=Goc CA
no shutdown`)).toEqual([]);
  const site = (n: number, own: string, own6: string, gw: string, gw6: string) => `configure terminal
interface g0/0
nameif outside
ip address ${own} 255.255.255.0
ipv6 address ${own6}/64
no shutdown
interface g0/1
nameif inside
ip address 10.${n}.0.1 255.255.255.0
ipv6 address 2001:db8:${n}::1/64
no shutdown
exit
route outside 0.0.0.0 0.0.0.0 ${gw}
ipv6 route outside ::/0 ${gw6}
crypto ikev2 policy 10
encryption aes-256
integrity sha256
group 19
crypto ipsec ikev2 ipsec-proposal P
protocol esp encryption aes-256
protocol esp integrity sha256
crypto ikev2 enable outside`;
  expect(run(a, site(1, '203.0.113.2', '2001:db8:a::2', '203.0.113.1', '2001:db8:a::1'))).toEqual([]);
  expect(run(b, site(2, '198.51.100.2', '2001:db8:b::2', '198.51.100.1', '2001:db8:b::1'))).toEqual([]);
  net.converge();
  const ping = (from: Pc, dst: string) => {
    from.pingAny(dst, 2);
    net.run();
    const r = from.pingAny(dst, 2);
    net.run();
    return r.some((x) => x.success);
  };
  return { net, a, b, isp, pa, pb, ping };
}
const map = (n: number, m: number, peer: string) => `configure terminal
access-list VPN extended permit ip 10.${n}.0.0 255.255.255.0 10.${m}.0.0 255.255.255.0
access-list VPN extended permit ip 2001:db8:${n}::/64 2001:db8:${m}::/64
crypto map M 10 match address VPN
crypto map M 10 set peer ${peer}
crypto map M 10 set ikev2 ipsec-proposal P
crypto map M interface outside
tunnel-group ${peer} type ipsec-l2l
tunnel-group ${peer} ipsec-attributes`;

describe('certificates and IPv6 in site-to-site VPN', () => {
  it('carries both versions of IP over an IPv6 Internet, and only ciphertext passes the provider', () => {
    const { net, a, b, pa, ping } = sites();
    expect(run(a, `${map(1, 2, '2001:db8:b::2')}\nikev2 local-authentication pre-shared-key TuHQ\nikev2 remote-authentication pre-shared-key TuBR`)).toEqual([]);
    expect(run(b, `${map(2, 1, '2001:db8:a::2')}\nikev2 local-authentication pre-shared-key TuBR\nikev2 remote-authentication pre-shared-key TuHQ`)).toEqual([]);
    net.converge();
    const before = net.trace.length;
    expect(ping(pa, '10.2.0.10')).toBe(true);
    expect(ping(pa, '2001:db8:2::10')).toBe(true);
    const wan = net.trace.slice(before).filter((t) => t.frame.payload.kind !== 'icmpv6' && /ISP/.test(t.from + t.to)).map((t) => t.frame);
    const esp = wan.filter((f) => f.payload.kind === 'ipv6' && f.payload.inner.kind === 'esp');
    expect(esp.length).toBeGreaterThan(3);
    expect(JSON.stringify(wan)).not.toMatch(/10\.2\.0\.10|2001:db8:2::10|TuHQ|TuBR/);
    expect(JSON.stringify(dissect(esp[0]!))).toMatch(/Encapsulating Security Payload/);
    expect(show(a, 'show crypto ikev2 sa')).toMatch(/2001:db8:a::2.*2001:db8:b::2/);
    // One wrong key is enough.
    run(b, 'configure terminal\ntunnel-group 2001:db8:a::2 ipsec-attributes\nikev2 remote-authentication pre-shared-key Khac');
    run(b, 'clear crypto ikev2 sa');
    run(a, 'clear crypto ikev2 sa');
    expect(ping(pa, '10.2.0.10')).toBe(false);
    expect(show(a, 'show crypto ikev2 sa') + show(b, 'show crypto ikev2 sa')).toMatch(/pre-shared keys differ/);
  });

  it('proves both sites with certificates, survives a reload, and stops when one is revoked', () => {
    const { net, a, b, isp, pa, ping } = sites();
    const enroll = (url: string, cn: string) => `configure terminal
crypto ca trustpoint TP
enrollment url http://${url}
subject-name CN=${cn}
revocation-check crl
exit
crypto ca authenticate TP
crypto ca enroll TP`;
    expect(run(a, enroll('203.0.113.1', 'hq.lab'))).toEqual([]);
    expect(run(b, enroll('198.51.100.1', 'br.lab'))).toEqual([]);
    // Nobody has granted anything yet.
    expect(show(isp, 'show crypto pki server')).toMatch(/1 +pending +203\.0\.113\.2 +CN=hq\.lab\n +2 +pending/);
    show(isp, 'crypto pki server GOC grant all');
    for (const f of [a, b]) expect(new CliSession(f, { privilege: 15, loggedIn: true }).execute('configure terminal') + run(f, 'configure terminal\ncrypto ca enroll TP').join()).not.toMatch(/failed/);
    const cert = 'ikev2 local-authentication certificate TP\nikev2 remote-authentication certificate';
    expect(run(a, `${map(1, 2, '198.51.100.2')}\n${cert}`)).toEqual([]);
    expect(run(b, `${map(2, 1, '203.0.113.2')}\n${cert}`)).toEqual([]);
    net.converge();
    expect(ping(pa, '10.2.0.10')).toBe(true);
    expect(show(a, 'show crypto ikev2 sa')).toMatch(/Peer certificate: CN=br\.lab/);
    // The certificate and its key come back with the lab.
    const again = new Firewall('HQ');
    configureDevice(again, JSON.parse(JSON.stringify(captureDevice(a))));
    expect(runningConfig(again)).toBe(runningConfig(a));
    expect(again.pki.chainOf(again.pki.trustpoints.get('TP')).map((c) => c.subject)).toEqual(['CN=hq.lab', 'CN=Goc CA']);

    const serial = /([0-9a-f]{8}) {2}valid.*CN=br\.lab/.exec(show(isp, 'show crypto pki server'))![1];
    expect(show(isp, `crypto pki server GOC revoke ${serial}`)).toMatch(/revoked/);
    run(a, 'configure terminal\ncrypto ca crl request TP');
    run(a, 'clear crypto ikev2 sa');
    expect(ping(pa, '10.2.0.10')).toBe(false);
    expect(show(a, 'show crypto ikev2 sa') + show(b, 'show crypto ikev2 sa')).toMatch(/was revoked/);
  });

  it('an authority below another one signs for the firewall, and a computer that trusts the root accepts it', () => {
    const { net, a, isp, pa } = sites();
    const web = net.add(new Pc('WEB'));
    net.connect(web.nic, isp.iface('g0/2'));
    web.configure('192.0.2.10', 24, '192.0.2.1');
    run(isp, 'configure terminal\ninterface g0/2\nip address 192.0.2.1 255.255.255.0\nno shutdown\nip route 10.1.0.0 255.255.255.0 203.0.113.2');
    expect(run(a, `configure terminal
crypto ca trustpoint DOC
enrollment url http://203.0.113.1
subject-name CN=Tuong lua CA
ca-certificate
exit
crypto ca authenticate DOC
crypto ca enroll DOC`)).toEqual([]);
    // Even with automatic granting, somebody has to say yes to a new authority.
    show(isp, 'crypto pki server GOC grant all');
    expect(run(a, `configure terminal
crypto ca enroll DOC
ssl-policy TLS
decrypt resign DOC
policy-map global_policy
class inspection_default
inspect tls TLS`)).toEqual([]);
    net.converge();
    expect(pa.web.fetch('https://192.0.2.10/').error).toMatch(/does not trust: CN=Goc CA/);
    expect(pa.web.trust('CN=Goc CA')).toBe('CN=Goc CA');
    const page = pa.web.fetch('https://192.0.2.10/');
    expect(page.error).toBeUndefined();
    expect(page.certificate!.chain!.map((c) => c.subject)).toEqual(['CN=WEB', 'CN=Tuong lua CA', 'CN=Goc CA']);
  });
});
