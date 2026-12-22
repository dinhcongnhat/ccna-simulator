import { describe, expect, it } from 'vitest';
import { CliSession, compileFilter, dissect, IosDevice, ipOf, Pc, Router, runningConfig, Server, summarize, Switch, Topology } from '../src';

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

const BRAS = `configure terminal
username chinhanh1 password 0 Fiber@123
interface Loopback0
ip address 100.64.0.1 255.255.255.255
ip local pool KHACH 100.64.0.10 100.64.0.20
bba-group pppoe FTTH
virtual-template 1
interface Virtual-Template1
mtu 1492
ip unnumbered Loopback0
peer default ip address pool KHACH
ppp authentication chap pap
ppp ipcp dns 203.0.113.53
interface g0/0
pppoe enable group FTTH
no shutdown
interface g0/1
ip address 203.0.113.1 255.255.255.0
no shutdown`;
const BRANCH = `configure terminal
interface g0/0
pppoe-client dial-pool-number 1
no shutdown
interface g0/1
ip address 192.168.10.1 255.255.255.0
ip nat inside
ip tcp adjust-mss 1452
no shutdown
interface Dialer1
mtu 1492
ip address negotiated
ip nat outside
encapsulation ppp
dialer pool 1
ppp authentication chap callin
ppp chap hostname chinhanh1
ppp chap password 0 Fiber@123
exit
access-list 1 permit 192.168.10.0 0.0.0.255
ip nat inside source list 1 interface Dialer1 overload
ip route 0.0.0.0 0.0.0.0 Dialer1`;

/** PC1 - branch router ~PPPoE~ (access switch) - provider's BRAS - web server. */
function dialUp(branch = BRANCH, bras = BRAS) {
  const net = new Topology();
  const b = net.add(new Router('CN1'));
  const isp = net.add(new Router('BRAS'));
  const olt = net.add(new Switch('OLT'));
  const pc = net.add(new Pc('PC1'));
  const web = net.add(new Server('WEB'));
  net.connect(pc.nic, b.iface('g0/1'));
  net.connect(b.iface('g0/0'), olt.iface('g0/1'));
  net.connect(olt.iface('g0/2'), isp.iface('g0/0'));
  net.connect(isp.iface('g0/1'), web.nic);
  pc.configure('192.168.10.10', 24, '192.168.10.1');
  web.configure('203.0.113.10', 24, '203.0.113.1');
  expect(run(isp, bras)).toEqual([]);
  expect(run(b, branch)).toEqual([]);
  net.converge();
  return { net, b, isp, olt, pc, web };
}

describe('PPPoE', () => {
  it('dials in, gets an address and carries the branch to the Internet', () => {
    const { net, b, isp, pc } = dialUp();
    expect(b.iface('Dialer1').ip).toEqual({ address: '100.64.0.10', prefix: 32 });
    expect(show(b, 'show ip interface brief')).toMatch(/Dialer1 +100\.64\.0\.10 +YES IPCP +up +up/);
    expect(show(b, 'show pppoe session')).toMatch(/1 client session[\s\S]*Gi0\/0 +Di1 +UP/);
    expect(show(isp, 'show pppoe session')).toMatch(/1 session {2}in LOCALLY_TERMINATED[\s\S]*Vi1\.1 +PTA/);
    expect(show(isp, 'show ip route')).toMatch(/C +100\.64\.0\.10(\/32)? is directly connected, Virtual-Access1\.1/);
    expect(show(isp, 'show ip local pool')).toMatch(/KHACH +100\.64\.0\.10 +100\.64\.0\.20 +10 +1/);
    const r = pc.ping('203.0.113.10', 4);
    net.run();
    expect(r.at(-1)!.success).toBe(true);
    // The branch hides behind the address the provider gave.
    expect(show(b, 'show ip nat translations')).toContain('100.64.0.10');
    const c = pc.connect('203.0.113.10', 80);
    net.run();
    expect(c.status).toBe('open');
    // The SYN left the PC offering 1460 and reached the server offering 1452.
    const offers = net.trace.flatMap((t) => { const p = ipOf(t.frame.payload); return p?.kind === 'tcp' && p.flags === 'syn' ? [p.mss] : []; });
    expect(offers[0]).toBe(1460);
    expect(offers.at(-1)).toBe(1452);
  });

  it('shows the dialer as what it is, with its own traffic', () => {
    const { net, b, isp, pc } = dialUp();
    pc.ping('203.0.113.10', 4);
    net.run();
    const text = show(b, 'show interfaces Dialer1');
    expect(text).toContain('Hardware is Unknown\n');
    expect(text).toContain('Encapsulation PPP, LCP Open');
    expect(text).not.toMatch(/RJ45|Duplex/);
    expect(Number(/(\d+) packets input/.exec(text)![1])).toBeGreaterThanOrEqual(3);
    expect(Number(/(\d+) packets output/.exec(text)![1])).toBeGreaterThanOrEqual(4);
    expect(show(isp, 'show interfaces Virtual-Access1.1')).toContain('Hardware is Virtual Access interface');
    expect(show(isp, 'show interfaces Loopback0')).toContain('Encapsulation LOOPBACK');
    expect(show(b, 'show interfaces g0/0')).toMatch(/Hardware is iGbE, address is[\s\S]*media type is RJ45/);
  });

  it('shows discovery, the login and the session in a capture', () => {
    const { net, pc } = dialUp();
    const seen = net.trace.map((t) => summarize(t.frame));
    for (const p of ['PPPoED', 'PPP LCP', 'PPP CHAP', 'PPP IPCP']) expect(seen.some((s) => s.protocol === p), p).toBe(true);
    const chap = net.trace.find((t) => summarize(t.frame).info.startsWith('Response (NAME'))!;
    expect(JSON.stringify(dissect(chap.frame))).not.toContain('Fiber@123');
    net.trace.length = 0;
    pc.ping('203.0.113.10', 1);
    net.run();
    const icmp = net.trace.filter((t) => compileFilter('pppoe && icmp')(t.frame));
    expect(icmp.length).toBeGreaterThan(0);
    expect(dissect(icmp[0]!.frame).map((l) => l.title).slice(0, 3)).toEqual([expect.stringContaining('Ethernet II'), 'PPP-over-Ethernet Session', 'Point-to-Point Protocol']);
  });

  it('sends the password in clear text with PAP, and refuses a wrong one', () => {
    const pap = BRANCH.replace(/ppp chap hostname.*\nppp chap password.*/, 'ppp pap sent-username chinhanh1 password 0 Fiber@123');
    const { net, b } = dialUp(pap);
    expect(b.iface('Dialer1').ip?.address).toBe('100.64.0.10');
    expect(net.trace.some((t) => JSON.stringify(dissect(t.frame)).includes('Fiber@123 (sent in clear text)'))).toBe(true);
    const bad = dialUp(BRANCH.replace('password 0 Fiber@123', 'password 0 sai'));
    expect(bad.b.iface('Dialer1').ip).toBeUndefined();
    expect(show(bad.b, 'show pppoe session')).toContain('the provider refused the user name or password');
    // Fixing the password is enough: the router dials again.
    expect(run(bad.b, 'configure terminal\ninterface Dialer1\nppp chap password 0 Fiber@123')).toEqual([]);
    bad.net.converge();
    expect(bad.b.iface('Dialer1').ip?.address).toBe('100.64.0.10');
  });

  it('cannot check CHAP against a hashed secret, as on a real router', () => {
    const { b } = dialUp(BRANCH, BRAS.replace('password 0 Fiber@123', 'secret Fiber@123'));
    expect(b.iface('Dialer1').ip).toBeUndefined();
  });

  it('notices both ways when the line goes, and comes back', () => {
    const { net, b, isp, olt } = dialUp();
    // Behind the provider's switch the BRAS sees no cable go: only the keepalives tell it.
    net.disconnect(b.iface('g0/0').link!);
    net.converge();
    expect(b.iface('Dialer1').ip).toBeUndefined();
    expect(isp.interfaces.some((i) => i.kind === 'virtual-access')).toBe(false);
    expect(show(isp, 'show ip local pool')).toMatch(/ +11 +0 /);
    net.connect(b.iface('g0/0'), olt.iface('g0/5'));
    net.converge();
    expect(b.iface('Dialer1').ip?.address).toBe('100.64.0.10');
    expect(run(b, 'clear pppoe all')).toEqual([]);
    net.converge();
    expect(b.iface('Dialer1').ip?.address).toBe('100.64.0.10');
  });

  it('carries 1492 bytes and no more', () => {
    const { net, b } = dialUp();
    expect(show(b, 'ping 203.0.113.10 size 1492 df-bit')).toMatch(/Success rate is (100|80) percent/);
    expect(show(b, 'ping 203.0.113.10 size 1493 df-bit')).toContain('Success rate is 0 percent');
    net.converge();
  });

  it('asks a RADIUS server about the subscriber, and dials in a VLAN', () => {
    const net = new Topology();
    const b = net.add(new Router('CN1'));
    const isp = net.add(new Router('BRAS'));
    const aaa = net.add(new Server('AAA'));
    net.connect(b.iface('g0/0'), isp.iface('g0/0'));
    net.connect(isp.iface('g0/1'), aaa.nic);
    aaa.configure('203.0.113.10', 24, '203.0.113.1');
    aaa.aaa.clients.set('203.0.113.1', { address: '203.0.113.1', key: 'khoa' });
    aaa.aaa.users.set('chinhanh1', { name: 'chinhanh1', password: 'Fiber@123', privilege: 1 });
    expect(run(isp, `${BRAS.replace(/username.*\n/, '').replace('interface g0/0\npppoe enable group FTTH', 'interface g0/0\nno shutdown\ninterface g0/0.35\nencapsulation dot1q 35\npppoe enable group FTTH')}
exit
aaa new-model
radius server ISE
address ipv4 203.0.113.10 auth-port 1812 acct-port 1813
key khoa
exit
aaa authentication ppp default group radius local`)).toEqual([]);
    expect(run(b, BRANCH.replace('pppoe-client', 'no shutdown\ninterface g0/0.35\nencapsulation dot1q 35\npppoe-client'))).toEqual([]);
    net.converge();
    expect(b.iface('Dialer1').ip?.address).toBe('100.64.0.10');
    expect(aaa.aaa.log.join('\n')).toContain('PPPoE dial-up (CHAP)');
    expect(net.trace.some((t) => t.frame.payload.kind === 'pppoe' && t.frame.vlan === 35)).toBe(true);
  });

  it('keeps everything in the running-config', () => {
    for (const d of [dialUp().b, dialUp().isp]) {
      const text = runningConfig(d);
      const copy = new Router('X');
      new Topology().add(copy);
      IosDevice.applyConfig!(copy, text);
      expect(runningConfig(copy).replace(/\d+ bytes/, '')).toBe(text.replace(/\d+ bytes/, ''));
      expect(text).not.toContain('Virtual-Access');
    }
  });
});
