import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, PcShell, Router, runningConfig, Server, Topology } from '../src';

/** NAT for IPv6, NAT between the two versions of IP, and web filtering by page. */

type Dev = ConstructorParameters<typeof CliSession>[0];
const run = (d: Dev, text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%|does not|needs/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: Dev, line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

/** PC (fd00:a::/64) - firewall - Internet, with a server in the DMZ (fd00:d::/64) and one outside on both versions. */
function site(extra = '') {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const isp = net.add(new Router('ISP'));
  const [pc, far, web, inet] = [net.add(new Pc('PC1')), net.add(new Pc('FAR')), net.add(new Server('WEB')), net.add(new Server('INET'))];
  net.connect(pc.nic, f.iface('g0/1'));
  net.connect(web.nic, f.iface('g0/2'));
  net.connect(isp.iface('g0/0'), f.iface('g0/0'));
  net.connect(far.nic, isp.iface('g0/1'));
  net.connect(inet.nic, isp.iface('g0/2'));
  pc.configureIpv6('fd00:a::10', 64, 'fd00:a::1');
  web.configureIpv6('fd00:d::10', 64, 'fd00:d::1');
  far.configureIpv6('2001:db8:e::10', 64, '2001:db8:e::1');
  inet.configureIpv6('2001:db8:9::9', 64, '2001:db8:9::1');
  inet.configure('198.51.100.9', 24, '198.51.100.1');
  expect(run(isp, `configure terminal
ipv6 unicast-routing
interface g0/0
ip address 203.0.113.1 255.255.255.0
ipv6 address 2001:db8:f::1/64
no shutdown
interface g0/1
ipv6 address 2001:db8:e::1/64
no shutdown
interface g0/2
ip address 198.51.100.1 255.255.255.0
ipv6 address 2001:db8:9::1/64
no shutdown`)).toEqual([]);
  expect(run(f, `configure terminal
interface g0/0
nameif outside
ip address 203.0.113.2 255.255.255.0
ipv6 address 2001:db8:f::2/64
no shutdown
interface g0/1
nameif inside
ipv6 address fd00:a::1/64
no shutdown
interface g0/2
nameif dmz
security-level 50
ipv6 address fd00:d::1/64
no shutdown
exit
route outside 0 0 203.0.113.1
ipv6 route outside ::/0 2001:db8:f::1
policy-map global_policy
class inspection_default
inspect icmp
exit
exit
object network LAN6
subnet fd00:a::/64
${extra}`)).toEqual([]);
  net.converge();
  const ping = (from: Pc, to: string) => {
    const r = from.pingAny(to, 3);
    net.run();
    return r.at(-1)!.success;
  };
  return { net, f, pc, far, web, inet, ping };
}

describe('NAT for IPv6', () => {
  it('hides private IPv6 addresses behind the interface', () => {
    const none = site();
    expect(none.ping(none.pc, '2001:db8:9::9')).toBe(false);
    const { f, pc, ping } = site('nat (inside,outside) dynamic interface ipv6');
    expect(ping(pc, '2001:db8:9::9')).toBe(true);
    expect(pc.web.fetch('http://[2001:db8:9::9]/').response?.status).toBe(200);
    expect(show(f, 'show xlate')).toMatch(/TCP PAT from inside:fd00:a::10\/\d+ to outside:2001:db8:f::2\/\d+/);
    expect(show(f, 'show nat')).toMatch(/translate_hits = [1-9]/);
  });

  it('gives a server a public IPv6 address of the outside network, and keeps the lines through a reload', () => {
    const { net, f, far, ping } = site(`object network WEB6
host fd00:d::10
nat (dmz,outside) static 2001:db8:f::80
access-list OUT extended permit tcp any6 object WEB6 eq 80
access-list OUT extended permit icmp6 any6 object WEB6
access-group OUT in interface outside`);
    expect(far.web.fetch('http://[2001:db8:f::80]/').response?.status).toBe(200);
    expect(ping(far, '2001:db8:f::80')).toBe(true);
    expect(far.web.fetch('http://[fd00:d::10]/').response).toBeUndefined();
    const before = runningConfig(f);
    expect(before).toContain('nat (dmz,outside) static 2001:db8:f::80');
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
    expect(far.web.fetch('http://[2001:db8:f::80]/').response?.status).toBe(200);
  });

  it('lets IPv6 computers use IPv4 servers (NAT64)', () => {
    const { f, pc, ping } = site(`object network V4
subnet 0.0.0.0 0.0.0.0
object network V4-AS-V6
subnet 64:ff9b::/96
nat (inside,outside) source dynamic LAN6 interface destination static V4-AS-V6 V4`);
    expect(ping(pc, '64:ff9b::c633:6409')).toBe(true);
    expect(pc.web.fetch('http://[64:ff9b::c633:6409]/').response?.status).toBe(200);
    expect(show(f, 'show xlate')).toMatch(/from inside:fd00:a::10\/\d+ to outside:203\.0\.113\.2\/\d+/);
  });
});

describe('web filter by page', () => {
  const FILTER = `url-filter STAFF
deny url 2001:db8:9::9/x`;
  it('refuses an address that is not a page', () => {
    expect(run(site().f, `configure terminal\n${FILTER}`)).toHaveLength(1);
  });

  it('blocks one part of a site in HTTP, and in HTTPS once it is decrypted', () => {
    const { net, f, pc, inet } = site(`nat (inside,outside) dynamic interface ipv6
url-filter STAFF
deny url www.shop.lab/games
permit domain shop.lab
default deny
policy-map global_policy
class inspection_default
inspect http STAFF`);
    inet.files.set('shop.lab.zone', '$TTL 60\n@ IN SOA ns admin 1 3600 600 86400 60\n@ IN NS ns\nns IN AAAA 2001:db8:9::9\nwww IN AAAA 2001:db8:9::9\n');
    inet.web.defaultSite.certificate.san = ['www.shop.lab'];
    pc.dnsServer = '2001:db8:9::9';
    net.converge();
    const get = (u: string) => pc.web.fetch(u, { insecure: true }).response?.status;
    expect(get('http://www.shop.lab/')).toBe(200);
    expect(get('http://www.shop.lab/games/chess')).toBeUndefined();
    expect(get('http://www.shop.lab/a/../%67ames')).toBeUndefined();
    expect(get('http://www.shop.lab/gamestore')).toBe(404);
    expect(get('https://www.shop.lab/games')).toBe(404);
    expect(run(f, `configure terminal
crypto ca trustpoint CA
enrollment self
ssl-policy TLS
decrypt resign CA
policy-map global_policy
class inspection_default
inspect tls TLS`)).toEqual([]);
    expect(get('https://www.shop.lab/')).toBe(200);
    expect(get('https://www.shop.lab/games')).toBeUndefined();
    expect(show(f, 'show url-filter')).toMatch(/deny url www\.shop\.lab\/games \(hitcnt=3\)/);
    expect(new PcShell(pc).execute('curl http://[2001:db8:9::9]/')).not.toContain('<h1>');
  });
});
