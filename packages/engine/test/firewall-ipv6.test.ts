import { describe, expect, it } from 'vitest';
import { CliSession, dissect, Firewall, Pc, PcShell, protocolOf, Router, runningConfig, Server, Switch, Topology } from '../src';
import { toIpv6 } from '../src/ipv6/convert';
import { compileFilter } from '../src/capture/filter';

/** IPv6 for everything above ping, and the firewall's rules for it. */

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%|does not|IPv4 only|not a network/.test(o) && !/^%FW|^%SYS|^%LINK|RSA keys/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

const FW = `configure terminal
interface g0/0
nameif outside
ip address 203.0.113.2 255.255.255.0
ipv6 address 2001:db8:f::2/64
no shutdown
interface g0/1
nameif inside
ip address 10.0.0.1 255.255.255.0
ipv6 address 2001:db8:a::1/64
no shutdown
interface g0/2
nameif dmz
security-level 50
ip address 172.16.0.1 255.255.255.0
ipv6 address 2001:db8:d::1/64
no shutdown
exit
ipv6 route outside ::/0 2001:db8:f::1`;

function site() {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const isp = net.add(new Router('ISP'));
  const [pc, home] = [net.add(new Pc('PC1')), net.add(new Pc('HOME'))];
  const web = net.add(new Server('WEB'));
  net.connect(pc.nic, f.iface('g0/1'));
  net.connect(web.nic, f.iface('g0/2'));
  net.connect(isp.iface('g0/0'), f.iface('g0/0'));
  net.connect(home.nic, isp.iface('g0/1'));
  web.configureIpv6('2001:db8:d::10', 64, '2001:db8:d::1');
  home.configureIpv6('2001:db8:e::10', 64, '2001:db8:e::1');
  expect(run(isp, 'configure terminal\nipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:f::1/64\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:e::1/64\nno shutdown\nexit\nipv6 route 2001:db8:a::/64 2001:db8:f::2\nipv6 route 2001:db8:d::/64 2001:db8:f::2')).toEqual([]);
  expect(run(f, FW)).toEqual([]);
  net.converge();
  // The computer inside takes its address from the firewall's router advertisements.
  pc.autoconfigureIpv6();
  net.converge();
  const ping = (from: Pc, to: string) => {
    const r = from.pingAny(to, 2);
    net.run();
    return r.at(-1)!.success;
  };
  return { net, f, isp, pc, home, web, ping };
}

describe('TCP over IPv6', () => {
  it('opens web pages and SSH by address, and shows it as IPv6 on the wire', () => {
    const net = new Topology();
    const r = net.add(new Router('R1'));
    const [pc, web] = [net.add(new Pc('PC1')), net.add(new Server('WEB'))];
    net.connect(pc.nic, r.iface('g0/0'));
    net.connect(web.nic, r.iface('g0/1'));
    pc.configureIpv6('2001:db8:1::10', 64, '2001:db8:1::1');
    web.configureIpv6('2001:db8:2::10', 64, '2001:db8:2::1');
    run(r, 'configure terminal\nipv6 unicast-routing\nusername admin privilege 15 secret Lab@12345\nip domain-name lab\ncrypto key generate rsa modulus 2048\nline vty 0 4\nlogin local\ntransport input ssh\ninterface g0/0\nipv6 address 2001:db8:1::1/64\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:2::1/64\nno shutdown');
    net.converge();
    expect(pc.web.fetch('http://[2001:db8:2::10]/')).toMatchObject({ response: { status: 200 }, ip: '2001:db8:2::10' });
    expect(pc.web.fetch('https://[2001:db8:2::10]/', { insecure: true }).response?.status).toBe(200);
    expect(pc.web.fetch('http://[2001:db8:2::99]/').error).toMatch(/Failed to connect/);
    expect(new PcShell(pc).execute('ssh -l admin 2001:db8:1::1')).not.toMatch(/refused|timed out|resolve/);
    const syn = { src: pc.nic.mac, dst: r.iface('g0/0').mac, payload: toIpv6({ kind: 'tcp', src: '2001:db8:1::10', dst: '2001:db8:2::10', ttl: 128, srcPort: 50000, dstPort: 80, flags: 'syn' })! };
    expect(protocolOf(syn.payload)).toBe('TCP');
    expect(dissect(syn).map((l) => l.title.split(',')[0])).toEqual(['Ethernet II', 'Internet Protocol Version 6', 'Transmission Control Protocol']);
    expect(compileFilter('ipv6')(syn) && compileFilter('tcp')(syn) && compileFilter('tcp.port == 80')(syn)).toBe(true);
  });
});

describe('IPv6 through the firewall', () => {
  it('lets the inside out and keeps the outside from coming in', () => {
    const { f, pc, home, ping } = site();
    expect(pc.nic.ipv6!.addresses[0]!.address).toMatch(/^2001:db8:a:/);
    expect(ping(pc, '2001:db8:a::1')).toBe(true);
    // Ping needs inspection to bring the answer back, as over IPv4.
    expect(ping(pc, '2001:db8:e::10')).toBe(false);
    expect(run(f, 'configure terminal\npolicy-map global_policy\nclass inspection_default\ninspect icmp')).toEqual([]);
    expect(ping(pc, '2001:db8:e::10')).toBe(true);
    expect(pc.web.fetch('http://[2001:db8:e::10]/').response?.status).toBe(200);
    expect(f.log.join('\n')).toMatch(/Built outbound TCP connection \d+ for outside:2001:db8:e::10\/80/);
    expect(ping(home, pc.nic.ipv6!.addresses[0]!.address)).toBe(false);
    expect(home.web.fetch(`http://[${pc.nic.ipv6!.addresses[0]!.address}]/`).response).toBeUndefined();
  });

  it('publishes a server with a rule that names an object of both versions', () => {
    const { f, home, web } = site();
    expect(run(f, `configure terminal
object network WEB6
host 2001:db8:d::10
object network VAN-PHONG-2
subnet 2001:db8:e::/64
object-group network MAY-CHU
network-object object WEB6
network-object host 172.16.0.10
access-list OUT extended permit tcp object VAN-PHONG-2 object-group MAY-CHU eq 443
access-list OUT extended permit icmp6 any6 host 2001:db8:d::10 echo
access-list OUT extended deny ip any4 any4
access-group OUT in interface outside`)).toEqual([]);
    expect(home.web.fetch('https://[2001:db8:d::10]/', { insecure: true }).response?.status).toBe(200);
    expect(home.web.fetch('http://[2001:db8:d::10]/').response).toBeUndefined();
    const r = home.pingAny('2001:db8:d::10', 2);
    home.network!.run();
    // The answer comes back from a higher level to a lower one: allowed without inspection.
    expect(r.at(-1)!.success).toBe(true);
    expect(show(f, 'show access-list OUT')).toMatch(/icmp6 any6 host 2001:db8:d::10 echo.*hitcnt=[1-9]/);
    expect(show(f, 'packet-tracer input outside tcp 2001:db8:e::10 1025 2001:db8:d::10 443')).toMatch(/Action: allow/i);
    expect(show(f, 'packet-tracer input outside tcp 2001:db8:e::10 1025 2001:db8:d::10 80')).toMatch(/Action: drop/i);
    expect(show(f, 'packet-tracer input outside tcp 2001:db8:e::10 1025 172.16.0.10 80')).toMatch(/same version/);
    void web;
  });

  it('refuses mistakes, protects itself, and keeps its settings through a reload', () => {
    const { net, f, pc, home, ping } = site();
    expect(run(f, 'configure terminal\nobject network A\nsubnet 2001:db8:e::5/64')[0]).toMatch(/not a network.*2001:db8:e::\/64/);
    // An IPv6 object may be translated too.
    expect(run(f, 'configure terminal\nobject network B\nhost 2001:db8:e::5\nnat (inside,outside) dynamic interface')).toEqual([]);
    expect(ping(home, '2001:db8:f::2')).toBe(true);
    expect(run(f, `configure terminal
ipv6 icmp deny any outside
ssh 2001:db8:a::/64 inside
username admin privilege 15 secret Lab@12345
ip domain-name lab
crypto key generate rsa modulus 2048
line vty 0 4
login local
exit
no object network A
no object network B`)).toEqual([]);
    expect(ping(home, '2001:db8:f::2')).toBe(false);
    const [inside, outside] = [pc.connect('2001:db8:a::1', 22), home.connect('2001:db8:f::2', 22)];
    net.run();
    expect(outside.status).not.toBe('open');
    expect(inside.status).toBe('open');
    const before = runningConfig(f);
    expect(before).toMatch(/ipv6 route outside ::\/0 2001:db8:f::1 1/);
    expect(before).toMatch(/ipv6 icmp deny any outside/);
    expect(before).toMatch(/ssh 2001:db8:a::\/64 inside/);
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
    expect(show(f, 'show ipv6 route')).toMatch(/2001:DB8:F::1/i);
  });

  it('goes on over IPv6 when the active unit of a pair fails', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Firewall('FW-A')), net.add(new Firewall('FW-B'))];
    const [inside, outside] = [net.add(new Switch('SW1')), net.add(new Switch('SW2'))];
    const [pc, far] = [net.add(new Pc('PC1')), net.add(new Server('FAR'))];
    [a, b].forEach((f, k) => {
      net.connect(f.iface('g0/0'), outside.iface(`g0/${k + 1}`));
      net.connect(f.iface('g0/1'), inside.iface(`g0/${k + 1}`));
    });
    net.connect(a.iface('g0/3'), b.iface('g0/3'));
    net.connect(pc.nic, inside.iface('g0/5'));
    net.connect(far.nic, outside.iface('g0/5'));
    pc.configureIpv6('2001:db8:a::10', 64, '2001:db8:a::1');
    far.configureIpv6('2001:db8:f::10', 64, '2001:db8:f::2');
    const pair = (unit: string) => `configure terminal\ninterface g0/3\nno shutdown\nfailover lan unit ${unit}\nfailover lan interface FO g0/3\nfailover interface ip FO 192.168.255.1 255.255.255.252 standby 192.168.255.2\nfailover link FO g0/3\nfailover`;
    run(a, 'configure terminal\ninterface g0/0\nnameif outside\nip address 203.0.113.2 255.255.255.0 standby 203.0.113.3\nipv6 address 2001:db8:f::2/64\nno shutdown\ninterface g0/1\nnameif inside\nip address 10.0.0.1 255.255.255.0 standby 10.0.0.2\nipv6 address 2001:db8:a::1/64\nno shutdown');
    run(a, pair('primary'));
    run(b, pair('secondary'));
    for (let k = 0; k < 4; k++) net.converge();
    expect(pc.web.fetch('http://[2001:db8:f::10]/').response?.status).toBe(200);
    for (const n of ['g0/0', 'g0/1', 'g0/3']) a.iface(n).adminUp = false;
    for (let k = 0; k < 5; k++) net.converge();
    expect(b.failover.passive).toBe(false);
    expect(pc.web.fetch('http://[2001:db8:f::10]/').response?.status).toBe(200);
  });
});
