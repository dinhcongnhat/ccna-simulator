import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, PcShell, Router, Server, Switch, Topology, runningConfig } from '../src';

/** What happens to the VPN, the public web site and the people at home when a company's main line dies. */

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);
const ping = (net: Topology, from: Pc, to: string, count = 4) => {
  const r = from.ping(to, count);
  net.run();
  return r.filter((x) => x.success).length;
};
const wait = (net: Topology, seconds: number) => {
  for (let k = 0; k < seconds; k++) net.advance(1000);
};

const IKE = `crypto ikev2 policy 10
encryption aes-256
integrity sha256
group 14
crypto ipsec ikev2 ipsec-proposal P1
protocol esp encryption aes-256
policy-map global_policy
class inspection_default
inspect icmp
exit
exit`;
const peer = (ip: string) => `tunnel-group ${ip} type ipsec-l2l
tunnel-group ${ip} ipsec-attributes
ikev2 pre-shared-key S3cret
exit`;

/** Head office on two providers, a branch and a home user on the Internet between them. */
function twoLines() {
  const net = new Topology();
  const hq = net.add(new Firewall('HQ'));
  const br = net.add(new Firewall('BR'));
  const [a, b] = [net.add(new Router('ISPA')), net.add(new Router('ISPB'))];
  const cloud = net.add(new Switch('NET'));
  const [pc, pc2, home] = [net.add(new Pc('PC1')), net.add(new Pc('PC2')), net.add(new Pc('HOME'))];
  const [web, dns] = [net.add(new Server('WEB')), net.add(new Server('DNS'))];
  net.connect(hq.iface('g0/0'), a.iface('g0/0'));
  net.connect(hq.iface('g0/1'), b.iface('g0/0'));
  net.connect(pc.nic, hq.iface('g0/2'));
  net.connect(web.nic, hq.iface('g0/3'));
  net.connect(a.iface('g0/1'), cloud.iface('g0/1'));
  net.connect(b.iface('g0/1'), cloud.iface('g0/2'));
  net.connect(br.iface('g0/0'), cloud.iface('g0/3'));
  net.connect(home.nic, cloud.iface('g0/4'));
  net.connect(dns.nic, cloud.iface('g0/5'));
  net.connect(pc2.nic, br.iface('g0/1'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  pc2.configure('10.2.0.10', 24, '10.2.0.1');
  web.configure('172.16.0.10', 24, '172.16.0.1');
  home.configure('198.51.100.20', 24, '198.51.100.3');
  home.dnsServer = '198.51.100.53';
  dns.configure('198.51.100.53', 24, '198.51.100.3');
  dns.files.set('congty.vn.zone', `$TTL 60
@ IN SOA ns admin 1 3600 600 86400 60
@ IN NS ns
ns IN A 198.51.100.53
www IN A 203.0.113.2
www IN A 192.0.2.2
`);
  expect(run(a, `configure terminal
interface g0/0
ip address 203.0.113.1 255.255.255.0
no shutdown
interface g0/1
ip address 198.51.100.1 255.255.255.0
no shutdown
ip route 192.0.2.0 255.255.255.0 198.51.100.3`)).toEqual([]);
  expect(run(b, `configure terminal
interface g0/0
ip address 192.0.2.1 255.255.255.0
no shutdown
interface g0/1
ip address 198.51.100.3 255.255.255.0
no shutdown
ip route 203.0.113.0 255.255.255.0 198.51.100.1`)).toEqual([]);
  expect(run(hq, `configure terminal
interface g0/0
nameif outside
ip address 203.0.113.2 255.255.255.0
no shutdown
interface g0/1
nameif backup
security-level 0
ip address 192.0.2.2 255.255.255.0
no shutdown
interface g0/2
nameif inside
ip address 10.0.0.1 255.255.255.0
no shutdown
interface g0/3
nameif dmz
security-level 50
ip address 172.16.0.1 255.255.255.0
no shutdown
exit
sla monitor 1
type echo protocol ipIcmpEcho 198.51.100.53 interface outside
frequency 5
sla monitor schedule 1 life forever start-time now
track 1 rtr 1 reachability
route outside 0 0 203.0.113.1 1 track 1
route backup 0 0 192.0.2.1 10
object network LAN
subnet 10.0.0.0 255.255.255.0
object network BRANCH
subnet 10.2.0.0 255.255.255.0
nat (inside,any) source static LAN LAN destination static BRANCH BRANCH
object network WEB1
host 172.16.0.10
nat (dmz,outside) static interface service tcp 80 80
object network WEB2
host 172.16.0.10
nat (dmz,backup) static interface service tcp 80 80
access-list IN extended permit tcp any host 172.16.0.10 eq 80
access-group IN in interface outside
access-group IN in interface backup
access-list VPN extended permit ip object LAN object BRANCH
${IKE}
crypto map M 10 match address VPN
crypto map M 10 set peer 198.51.100.2
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto map M interface backup
crypto ikev2 enable outside
crypto ikev2 enable backup
${peer('198.51.100.2')}`)).toEqual([]);
  expect(run(br, `configure terminal
interface g0/0
nameif outside
ip address 198.51.100.2 255.255.255.0
no shutdown
interface g0/1
nameif inside
ip address 10.2.0.1 255.255.255.0
no shutdown
exit
route outside 0 0 198.51.100.3
object network LAN
subnet 10.2.0.0 255.255.255.0
object network HQ
subnet 10.0.0.0 255.255.255.0
access-list VPN extended permit ip object LAN object HQ
${IKE}
crypto map M 10 match address VPN
crypto map M 10 set peer 203.0.113.2 192.0.2.2
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto ikev2 enable outside
${peer('203.0.113.2')}
${peer('192.0.2.2')}`)).toEqual([]);
  net.converge();
  wait(net, 10);
  /** The provider loses its own network while our cable stays lit. */
  const breakLine = (on: boolean) => {
    run(a, `configure terminal\ninterface g0/1\n${on ? 'shutdown' : 'no shutdown'}`);
    wait(net, 40);
  };
  return { net, hq, br, a, b, pc, pc2, home, web, breakLine };
}

describe('two lines to the Internet', { timeout: 30_000 }, () => {
  it('brings the tunnel up on the backup line when the main one dies, from either side, and goes back', () => {
    const { net, hq, br, pc, pc2, breakLine } = twoLines();
    expect(runningConfig(br)).toContain('crypto map M 10 set peer 203.0.113.2 192.0.2.2');
    ping(net, pc2, '10.0.0.10');
    expect(ping(net, pc2, '10.0.0.10')).toBe(4);
    expect(br.vpn.isUp('203.0.113.2')).toBe(true);

    breakLine(true);
    ping(net, pc2, '10.0.0.10', 8);
    wait(net, 20);
    ping(net, pc2, '10.0.0.10');
    expect(ping(net, pc2, '10.0.0.10')).toBe(4);
    expect(ping(net, pc, '10.2.0.10')).toBe(4);
    expect(br.vpn.isUp('192.0.2.2')).toBe(true);
    expect(br.vpn.isUp('203.0.113.2')).toBe(false);
    expect(br.vpn.reaches('203.0.113.2')).toBe(true);
    expect(show(hq, 'show crypto ipsec sa')).toMatch(/interface: backup/);
    expect(br.log.join('\n')).toMatch(/trying the next peer of crypto map M 10: 192\.0\.2\.2/);

    breakLine(false);
    ping(net, pc, '10.2.0.10');
    expect(ping(net, pc, '10.2.0.10')).toBe(4);
    expect(br.vpn.isUp('203.0.113.2')).toBe(true);
    expect(br.vpn.isUp('192.0.2.2')).toBe(false);
    expect(ping(net, pc2, '10.0.0.10')).toBe(4);
  });

  it('builds the tunnel from the branch when head office has been on the backup line all along', () => {
    const { net, br, pc2, breakLine } = twoLines();
    breakLine(true);
    ping(net, pc2, '10.0.0.10');
    wait(net, 20);
    ping(net, pc2, '10.0.0.10');
    expect(ping(net, pc2, '10.0.0.10')).toBe(4);
    expect(br.vpn.isUp('192.0.2.2')).toBe(true);
  });

  it('keeps the web site open: a browser tries the second address of the name', () => {
    const { net, hq, home, breakLine } = twoLines();
    const sh = new PcShell(home);
    expect(sh.execute('curl http://www.congty.vn')).toContain('OneNetLab Server');
    // Also straight to the backup address while the main line works: the answer leaves the way the question came.
    expect(sh.execute('curl http://192.0.2.2')).toContain('OneNetLab Server');
    expect(show(hq, 'show route')).toMatch(/0\.0\.0\.0.*203\.0\.113\.1/);
    breakLine(true);
    sh.execute('ipconfig /flushdns');
    expect(home.web.fetch('http://www.congty.vn')).toMatchObject({ ip: '192.0.2.2', response: { status: 200 } });
    void net;
  });
});

describe('NAT traversal', () => {
  it('carries a tunnel from a branch behind a home router in UDP 4500', () => {
    const net = new Topology();
    const [hq, br] = [net.add(new Firewall('HQ')), net.add(new Firewall('BR'))];
    const modem = net.add(new Router('MODEM'));
    const [pc, pc2] = [net.add(new Pc('PC1')), net.add(new Pc('PC2'))];
    net.connect(hq.iface('g0/0'), modem.iface('g0/0'));
    net.connect(modem.iface('g0/1'), br.iface('g0/0'));
    net.connect(pc.nic, hq.iface('g0/1'));
    net.connect(pc2.nic, br.iface('g0/1'));
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    pc2.configure('10.2.0.10', 24, '10.2.0.1');
    expect(run(modem, `configure terminal
interface g0/0
ip address 203.0.113.9 255.255.255.0
ip nat outside
no shutdown
interface g0/1
ip address 192.168.1.1 255.255.255.0
ip nat inside
no shutdown
exit
access-list 1 permit 192.168.1.0 0.0.0.255
ip nat inside source list 1 interface g0/0 overload`)).toEqual([]);
    const side = (out: string, gw: string, lan: string, far: string, to: string) => `configure terminal
interface g0/0
nameif outside
ip address ${out} 255.255.255.0
no shutdown
interface g0/1
nameif inside
ip address ${lan}.1 255.255.255.0
no shutdown
exit
route outside 0 0 ${gw}
access-list VPN extended permit ip ${lan}.0 255.255.255.0 ${far}.0 255.255.255.0
${IKE}
crypto map M 10 match address VPN
crypto map M 10 set peer ${to}
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto ikev2 enable outside
${peer(to)}`;
    expect(run(hq, side('203.0.113.2', '203.0.113.9', '10.0.0', '10.2.0', '203.0.113.9'))).toEqual([]);
    expect(run(br, side('192.168.1.2', '192.168.1.1', '10.2.0', '10.0.0', '203.0.113.2'))).toEqual([]);
    net.converge();
    ping(net, pc2, '10.0.0.10');
    expect(ping(net, pc2, '10.0.0.10')).toBe(4);
    expect(ping(net, pc, '10.2.0.10')).toBe(4);
    const wire = net.trace.map((t) => t.frame.payload).filter((p) => p.kind === 'udp' && p.esp);
    expect(wire.length).toBeGreaterThan(0);
    expect(net.trace.some((t) => t.frame.payload.kind === 'esp')).toBe(false);
    expect(show(hq, 'show crypto ikev2 sa')).toMatch(/Remote 203\.0\.113\.9\/4500/);
  });
});

describe('a firewall pair on a PPPoE line', () => {
  it('goes on with the same session when the other unit takes over', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Firewall('FW-A')), net.add(new Firewall('FW-B'))];
    const [ins, ont] = [net.add(new Switch('IN')), net.add(new Switch('ONT'))];
    const bras = net.add(new Router('BRAS'));
    const pc = net.add(new Pc('PC1'));
    net.connect(pc.nic, ins.iface('g0/1'));
    net.connect(a.iface('g0/1'), ins.iface('g0/2'));
    net.connect(b.iface('g0/1'), ins.iface('g0/3'));
    net.connect(a.iface('g0/0'), ont.iface('g0/1'));
    net.connect(b.iface('g0/0'), ont.iface('g0/2'));
    net.connect(bras.iface('g0/0'), ont.iface('g0/3'));
    net.connect(a.iface('g0/7'), b.iface('g0/7'));
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    expect(run(bras, `configure terminal
username congty password 0 Fiber@123
interface Loopback0
ip address 100.64.0.1 255.255.255.255
ip local pool KHACH 100.64.0.10 100.64.0.20
bba-group pppoe FTTH
virtual-template 1
interface Virtual-Template1
ip unnumbered Loopback0
peer default ip address pool KHACH
ppp authentication chap pap
interface g0/0
pppoe enable group FTTH
no shutdown`)).toEqual([]);
    const fo = (unit: string) => `failover lan unit ${unit}
failover lan interface FO g0/7
failover interface ip FO 169.254.1.1 255.255.255.252 standby 169.254.1.2
failover`;
    expect(run(a, `configure terminal
vpdn group ISP request dialout pppoe
vpdn group ISP localname congty
vpdn group ISP ppp authentication chap
vpdn username congty password Fiber@123
interface g0/0
nameif outside
pppoe client vpdn group ISP
ip address pppoe setroute
no shutdown
interface g0/1
nameif inside
ip address 10.0.0.1 255.255.255.0 standby 10.0.0.2
no shutdown
exit
object network LAN
subnet 10.0.0.0 255.255.255.0
nat (inside,outside) dynamic interface
policy-map global_policy
class inspection_default
inspect icmp
exit
exit
${fo('primary')}`)).toEqual([]);
    expect(run(b, `configure terminal\n${fo('secondary')}`)).toEqual([]);
    net.converge();
    wait(net, 5);
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect(runningConfig(b)).toContain('ip address pppoe setroute');
    expect(b.iface('g0/0').ip).toBeUndefined();
    ping(net, pc, '100.64.0.1');
    expect(ping(net, pc, '100.64.0.1')).toBe(4);
    const before = [...bras.pppoe.served.values()].map((s) => [s.id, s.peer]);
    expect(before).toHaveLength(1);

    a.powered = false;
    net.converge();
    expect(b.failover.role).toBe('active');
    expect(ping(net, pc, '100.64.0.1')).toBe(4);
    expect([...bras.pppoe.served.values()].map((s) => [s.id, s.peer])).toEqual(before);

    // Back again on purpose: the old unit must not hang up what the other one now uses.
    a.powered = true;
    net.converge();
    show(a, 'failover active');
    net.converge();
    wait(net, 5);
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect(b.iface('g0/0').ip).toBeUndefined();
    expect(ping(net, pc, '100.64.0.1')).toBe(4);
    expect([...bras.pppoe.served.values()].map((s) => [s.id, s.peer])).toEqual(before);
  });
});
