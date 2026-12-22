import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, Router, Server, Switch, Topology, runningConfig, summarize } from '../src';

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  const out = text.trim().split('\n').map((l) => s.execute(l.trim()));
  return out.filter((o) => /^\s*\^|^%|\n%/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

/** Inside PC, DMZ server and an Internet router with a server behind it. */
function site() {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const pc = net.add(new Pc('PC1'));
  const web = net.add(new Server('WEB'));
  const isp = net.add(new Router('ISP'));
  const far = net.add(new Server('INET'));
  net.connect(pc.nic, f.iface('g0/1'));
  net.connect(web.nic, f.iface('g0/2'));
  net.connect(f.iface('g0/0'), isp.iface('g0/0'));
  net.connect(isp.iface('g0/1'), far.nic);
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  web.configure('172.16.0.10', 24, '172.16.0.1');
  far.configure('198.51.100.10', 24, '198.51.100.1');
  expect(run(isp, `configure terminal
interface g0/0
ip address 203.0.113.1 255.255.255.0
no shutdown
interface g0/1
ip address 198.51.100.1 255.255.255.0
no shutdown`)).toEqual([]);
  expect(run(f, `configure terminal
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
interface g0/2
nameif dmz
security-level 50
ip address 172.16.0.1 255.255.255.0
no shutdown
exit
route outside 0 0 203.0.113.1
object network INSIDE-NET
subnet 10.0.0.0 255.255.255.0
nat (inside,outside) dynamic interface
object network WEB-SRV
host 172.16.0.10
nat (dmz,outside) static 203.0.113.10`)).toEqual([]);
  net.converge();
  return { net, f, pc, web, isp, far };
}

const ping = (net: Topology, from: Pc, to: string, count = 6) => {
  const r = from.ping(to, count);
  net.run();
  return r.filter((x) => x.success).length;
};

describe('firewall', () => {
  it('blocks ping answers until icmp is inspected, and lets TCP out with PAT', () => {
    const { net, f, pc, far } = site();

    expect(ping(net, pc, '198.51.100.10')).toBe(0);
    expect(run(f, `configure terminal
policy-map global_policy
class inspection_default
inspect icmp`)).toEqual([]);
    expect(ping(net, pc, '198.51.100.10')).toBeGreaterThan(3);
    const c = pc.connect('198.51.100.10', 80);
    net.run();
    expect(c.status).toBe('open');
    expect(show(f, 'show conn')).toMatch(/TCP outside {2}198\.51\.100\.10:80 inside {2}10\.0\.0\.10:\d+, .*flags U/);
    expect(show(f, 'show xlate')).toMatch(/TCP PAT from inside:10\.0\.0\.10\/\d+ to outside:203\.0\.113\.2\/\d+/);
    pc.tcpClose(c);
    expect(show(f, 'show conn count')).toMatch(/^0 in use/);
  });

  it('refuses the outside until an access list permits it, and publishes the DMZ server', () => {
    const { net, f, far, web, isp } = site();
    const c = far.connect('203.0.113.10', 80);
    net.run();
    expect(c.status).toBe('timeout');
    expect(run(f, `configure terminal
access-list OUT extended permit tcp any object WEB-SRV eq 80
access-list OUT extended deny ip any any log
access-group OUT in interface outside`)).toEqual([]);
    const c2 = far.connect('203.0.113.10', 80);
    net.run();
    expect(c2.status).toBe('open');
    expect(show(f, 'show access-list OUT')).toMatch(/line 1 extended permit tcp any object WEB-SRV eq www \(hitcnt=1\)/);
    const c3 = far.connect('203.0.113.10', 22);
    net.run();
    expect(c3.status).toBe('timeout');
    expect(f.log.join('\n')).toMatch(/%FW-6-106100: access-list OUT denied tcp 198\.51\.100\.10/);
    void web;
    void isp;
  });

  it('packet-tracer tells why, without leaving a trace', () => {
    const { f } = site();
    const out = show(f, 'packet-tracer input outside tcp 198.51.100.10 1234 203.0.113.10 80');
    expect(out).toMatch(/Type: UN-NAT[\s\S]*Untranslate 203\.0\.113\.10\/80 to 172\.16\.0\.10\/80/);
    expect(out).toMatch(/Action: drop\nDrop-reason: \(level-drop\)/);
    expect(show(f, 'packet-tracer input inside tcp 10.0.0.10 1234 198.51.100.10 443')).toMatch(/Dynamic translate 10\.0\.0\.10\/1234 to 203\.0\.113\.2\/1234[\s\S]*Action: allow/);
    expect(show(f, 'show conn count')).toBe('0 in use, 0 most used');
  });

  it('keeps its configuration through a save and reload', () => {
    const { net, f } = site();
    expect(run(f, `configure terminal
object service APP
service tcp destination range 8000 8010
object-group network ADMINS
network-object host 10.0.0.10
network-object 10.9.0.0 255.255.0.0
object-group service WEB tcp
port-object eq 80
port-object eq 443
access-list IN extended permit tcp object-group ADMINS any object-group WEB log
access-list IN remark the rest
access-list IN extended deny ip any any inactive
access-list IN extended permit object APP any any
access-group IN in interface inside
same-security-traffic permit inter-interface
ssh 10.0.0.0 255.255.255.0 inside
icmp deny any outside
timeout conn 0:30:00
url-filter SITES
deny domain games.lab
default permit
policy-map global_policy
class inspection_default
inspect icmp
inspect http SITES
set connection conn-max 500 embryonic-conn-max 50
router ospf 1
network 10.0.0.0 255.255.255.0 area 0
crypto ikev2 policy 10
encryption aes-256
crypto ipsec ikev2 ipsec-proposal P1
protocol esp integrity sha256
access-list VPN extended permit ip object INSIDE-NET 10.2.0.0 255.255.255.0
crypto map M 10 match address VPN
crypto map M 10 set peer 198.51.100.9
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto ikev2 enable outside
tunnel-group 198.51.100.9 type ipsec-l2l
tunnel-group 198.51.100.9 ipsec-attributes
ikev2 pre-shared-key Secret1`)).toEqual([]);
    const before = runningConfig(f);
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
  });
});

const HQ = `configure terminal
object network BRANCH
subnet 10.2.0.0 255.255.255.0
nat (inside,outside) source static INSIDE-NET INSIDE-NET destination static BRANCH BRANCH
access-list VPN extended permit ip object INSIDE-NET object BRANCH
crypto ikev2 policy 10
encryption aes-256
integrity sha256
group 14
crypto ipsec ikev2 ipsec-proposal P1
protocol esp encryption aes-256
crypto map M 10 match address VPN
crypto map M 10 set peer 198.51.100.2
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto ikev2 enable outside
tunnel-group 198.51.100.2 type ipsec-l2l
tunnel-group 198.51.100.2 ipsec-attributes
ikev2 pre-shared-key S3cret
policy-map global_policy
class inspection_default
inspect icmp`;

/** The site above plus a branch firewall, across the Internet. */
function twoSites(key = 'S3cret') {
  const s = site();
  const b = s.net.add(new Firewall('FW2'));
  const pc2 = s.net.add(new Pc('PC2'));
  const sw = s.net.add(new Switch('SW9'));
  s.net.disconnect(s.far.nic.link!);
  s.net.connect(s.isp.iface('g0/1'), sw.iface('g0/1'));
  s.net.connect(s.far.nic, sw.iface('g0/2'));
  s.net.connect(b.iface('g0/0'), sw.iface('g0/3'));
  s.net.connect(pc2.nic, b.iface('g0/1'));
  pc2.configure('10.2.0.10', 24, '10.2.0.1');
  expect(run(s.f, HQ)).toEqual([]);
  expect(run(b, `configure terminal
interface g0/0
nameif outside
ip address 198.51.100.2 255.255.255.0
no shutdown
interface g0/1
nameif inside
ip address 10.2.0.1 255.255.255.0
no shutdown
route outside 0 0 198.51.100.1
object network LAN
subnet 10.2.0.0 255.255.255.0
nat (inside,outside) dynamic interface
object network HQ
subnet 10.0.0.0 255.255.255.0
nat (inside,outside) source static LAN LAN destination static HQ HQ
access-list VPN extended permit ip object LAN object HQ
crypto ikev2 policy 5
encryption aes-256
integrity sha256
group 14
crypto ipsec ikev2 ipsec-proposal P1
protocol esp encryption aes-256
crypto map M 10 match address VPN
crypto map M 10 set peer 203.0.113.2
crypto map M 10 set ikev2 ipsec-proposal P1
crypto map M interface outside
crypto ikev2 enable outside
tunnel-group 203.0.113.2 type ipsec-l2l
tunnel-group 203.0.113.2 ipsec-attributes
ikev2 pre-shared-key ${key}
policy-map global_policy
class inspection_default
inspect icmp`)).toEqual([]);
  s.net.converge();
  return { ...s, b, pc2 };
}

describe('site-to-site VPN', () => {
  it('comes up with the first traffic, hides the addresses and carries both directions', () => {
    const { net, f, b, pc, pc2, far } = twoSites();
    expect(ping(net, pc, '10.2.0.10', 8)).toBeGreaterThanOrEqual(5);
    expect(show(f, 'show crypto ikev2 sa')).toMatch(/UP-ACTIVE[\s\S]*Role INITIATOR/);
    expect(show(b, 'show crypto ikev2 sa')).toMatch(/UP-ACTIVE[\s\S]*Role RESPONDER/);
    // On the wire between the sites, only ESP between the two public addresses.
    const onWan = net.trace.filter((t) => t.from.startsWith('ISP') && 'src' in t.frame.payload && (t.frame.payload as { src: string }).src.startsWith('10.'));
    expect(onWan).toEqual([]);
    expect(ping(net, pc2, '10.0.0.10', 3)).toBe(3);
    expect(show(f, 'show crypto ipsec sa')).toMatch(/#pkts encaps: [1-9]/);
    // Everything else still goes out translated, in the clear.
    expect(ping(net, pc, '198.51.100.10', 5)).toBeGreaterThan(2);
    void far;
  });

  it('fails with different keys and says so', () => {
    const { net, f, pc } = twoSites('other');
    expect(ping(net, pc, '10.2.0.10', 3)).toBe(0);
    expect(show(f, 'show crypto ikev2 sa')).toMatch(/pre-shared keys differ/);
  });

  it('notices a peer that lost the tunnel and builds it again', () => {
    const { net, f, b, pc } = twoSites();
    ping(net, pc, '10.2.0.10', 5);
    show(b, 'write memory');
    b.reload();
    net.converge();
    ping(net, pc, '10.2.0.10', 5);
    expect(ping(net, pc, '10.2.0.10', 3)).toBe(3);
    expect(show(f, 'show crypto ikev2 sa')).toMatch(/UP-ACTIVE/);
  });
});

/** Two firewalls between an inside and an outside switch. */
function pair() {
  const net = new Topology();
  const [a, b] = [net.add(new Firewall('FW-A')), net.add(new Firewall('FW-B'))];
  const [ins, out] = [net.add(new Switch('IN')), net.add(new Switch('OUT'))];
  const pc = net.add(new Pc('PC1'));
  const srv = net.add(new Server('SRV'));
  net.connect(pc.nic, ins.iface('g0/1'));
  net.connect(srv.nic, out.iface('g0/1'));
  net.connect(a.iface('g0/1'), ins.iface('g0/2'));
  net.connect(b.iface('g0/1'), ins.iface('g0/3'));
  net.connect(a.iface('g0/0'), out.iface('g0/2'));
  net.connect(b.iface('g0/0'), out.iface('g0/3'));
  net.connect(a.iface('g0/7'), b.iface('g0/7'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  srv.configure('203.0.113.10', 24, '203.0.113.1');
  expect(run(a, `configure terminal
interface g0/0
nameif outside
ip address 203.0.113.1 255.255.255.0 standby 203.0.113.2
no shutdown
interface g0/1
nameif inside
ip address 10.0.0.1 255.255.255.0 standby 10.0.0.2
no shutdown
policy-map global_policy
class inspection_default
inspect icmp
failover lan unit primary
failover lan interface FO g0/7
failover interface ip FO 169.254.1.1 255.255.255.252 standby 169.254.1.2
failover`)).toEqual([]);
  expect(run(b, `configure terminal
failover lan unit secondary
failover lan interface FO g0/7
failover interface ip FO 169.254.1.1 255.255.255.252 standby 169.254.1.2
failover`)).toEqual([]);
  net.converge();
  return { net, a, b, ins, out, pc, srv };
}

describe('failover', () => {
  it('copies the configuration, and keeps connections when the active unit dies', () => {
    const { net, a, b, pc } = pair();
    expect(a.failover.role).toBe('active');
    expect(b.failover.role).toBe('standby');
    expect(b.iface('g0/1').ip?.address).toBe('10.0.0.2');
    expect(show(b, 'show running-config failover')).toMatch(/failover lan unit secondary/);
    expect(ping(net, pc, '203.0.113.10', 5)).toBeGreaterThan(2);
    const c = pc.connect('203.0.113.10', 80);
    net.run();
    expect(c.status).toBe('open');
    expect(b.engine.conns.size).toBe(1);

    a.powered = false;
    net.converge();
    expect(b.failover.role).toBe('active');
    expect(b.iface('g0/1').ip?.address).toBe('10.0.0.1');
    expect(ping(net, pc, '203.0.113.10', 3)).toBeGreaterThanOrEqual(2);
    // The same connection goes on through the other unit.
    pc.tcpSend(c, { app: 'http', text: 'GET / HTTP/1.1\r\nHost: srv\r\n\r\n' });
    net.run();
    expect([...b.engine.conns.values()].find((x) => x.protocol === 'tcp')!.packets).toBeGreaterThan(2);

    a.powered = true;
    net.converge();
    expect([a.failover.role, b.failover.role]).toEqual(['standby', 'active']);
    show(a, 'failover active');
    net.converge();
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect(ping(net, pc, '203.0.113.10', 3)).toBeGreaterThanOrEqual(2);
  });

  it('moves when an interface of the active unit fails, and replicates new rules', () => {
    const { net, a, b, ins, pc } = pair();
    expect(run(a, 'configure terminal\naccess-list X extended permit ip any any')).toEqual([]);
    expect(b.engine.policy.acls.has('X')).toBe(true);
    net.disconnect(ins.iface('g0/2').link!);
    net.converge();
    expect(b.failover.role).toBe('active');
    expect(a.failover.role).toBe('failed');
    expect(ping(net, pc, '203.0.113.10', 4)).toBeGreaterThanOrEqual(2);
    expect(show(b, 'show failover')).toMatch(/This host: Secondary - Active/);
  });

  it('copies a shutdown to the standby instead of taking it for a failure', () => {
    const { net, a, b } = pair();
    expect(run(a, 'configure terminal\ninterface g0/1\nshutdown')).toEqual([]);
    for (let k = 0; k < 20; k++) net.advance(1000);
    net.converge();
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect([a.iface('g0/1').adminUp, b.iface('g0/1').adminUp]).toEqual([false, false]);
    expect(show(a, 'show failover')).toMatch(/Interface inside \(10\.0\.0\.1\): Link Down \(Shutdown\)/);
    expect(run(a, 'configure terminal\ninterface g0/1\nno shutdown')).toEqual([]);
    for (let k = 0; k < 20; k++) net.advance(1000);
    net.converge();
    expect([a.failover.role, b.failover.role]).toEqual(['active', 'standby']);
    expect(b.iface('g0/1').isUp).toBe(true);
  });
});

describe('failover traffic', () => {
  it('asks no name server while a configuration is replicated or after a typo', () => {
    const { net, a, b } = pair();
    show(a, 'shwo');
    net.converge();
    expect(net.trace.filter((e) => /DNS/.test(summarize(e.frame).protocol))).toEqual([]);
    expect(b.iface('g0/1').ip?.address).toBe('10.0.0.2');
  });
});

describe('inspection and limits', () => {
  it('blocks web sites by name, over HTTP and HTTPS', () => {
    const { net, f, pc, far } = site();
    expect(run(f, `configure terminal
url-filter SITES
deny domain games.lab
policy-map global_policy
class inspection_default
inspect http SITES`)).toEqual([]);
    far.files.set('lab.zone', '$TTL 30\n@ IN SOA ns. admin. 1 3600 600 86400 60\n@ IN NS ns.\nwww.games IN A 198.51.100.10\nnews IN A 198.51.100.10');
    pc.dnsServer = '198.51.100.10';
    const open = (url: string) => pc.web.fetch(url);
    ping(net, pc, '198.51.100.10');
    expect(open('http://news.lab/').response?.status).toBe(200);
    expect(open('http://www.games.lab/').error).toMatch(/Connection reset by peer/);
    expect(open('https://www.games.lab/').error).toMatch(/Connection reset by peer/);
    expect(f.log.join('\n')).toMatch(/%FW-5-304002: Access denied URL http:\/\/www\.games\.lab\/ SRC 10\.0\.0\.10/);
    expect(show(f, 'show url-filter')).toMatch(/deny domain games\.lab \(hitcnt=2\)/);
  });

  it('is invisible in a traceroute until it decrements the TTL', () => {
    const { net, f, pc } = site();
    expect(run(f, `configure terminal
policy-map global_policy
class inspection_default
inspect icmp`)).toEqual([]);
    ping(net, pc, '198.51.100.10');
    const hops = () => {
      const r = pc.traceroute('198.51.100.10');
      net.run();
      return r.hops.map((h) => h.probes.find((p) => p.from)?.from);
    };
    expect(hops()).toEqual(['203.0.113.1', '198.51.100.10']);
    expect(run(f, 'configure terminal\npolicy-map global_policy\nclass inspection_default\nset connection decrement-ttl')).toEqual([]);
    expect(hops()).toEqual(['10.0.0.1', '203.0.113.1', '198.51.100.10']);
  });

  it('limits half-open connections and shuns a host', () => {
    const { net, f, pc } = site();
    expect(run(f, 'configure terminal\npolicy-map global_policy\nclass inspection_default\nset connection embryonic-conn-max 2')).toEqual([]);
    // Nobody lives at .99, so these stay half open.
    const tries = [1, 2, 3, 4].map((p) => pc.connect('198.51.100.99', p));
    net.scheduler.advanceTo(net.scheduler.now + 100);
    expect(f.engine.conns.size).toBe(2);
    expect(f.engine.drops.get('conn-limit')).toBeGreaterThan(0);
    net.run();
    void tries;
    show(f, 'shun 10.0.0.10');
    const c = pc.connect('198.51.100.10', 80);
    net.run();
    expect(c.status).toBe('timeout');
    expect(show(f, 'show asp drop')).toMatch(/shunned/);
  });
});
