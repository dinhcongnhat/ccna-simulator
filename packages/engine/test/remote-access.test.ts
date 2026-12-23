import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, Firewall, IosDevice, Pc, PcShell, Router, runningConfig, Server, summarize, Switch, Topology } from '../src';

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
  pc.remote.saveProfile({ name: 'Cong ty', server: '203.0.113.2', group: 'NhanVien', username: 'an' });
  const ping = (ip: string) => {
    const r = pc.ping(ip, 3);
    net.run();
    return r.at(-1)!.success;
  };
  return { net, f, isp, home, pc, files, web, ping };
}

describe('remote-access VPN', () => {
  it('brings a user at home into the company network, and only that way', () => {
    const { net, f, pc, ping } = world();
    expect(ping('10.0.0.53')).toBe(false);
    const s = pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    expect(s).toMatchObject({ status: 'connected', user: 'an' });
    expect(s.settings).toMatchObject({ address: '10.99.0.10', banner: 'Chao mung den mang cong ty', routes: [{ network: '10.0.0.0', prefix: 24 }] });
    expect(ping('10.0.0.53')).toBe(true);
    // Split tunnel: the Internet does not go through the company.
    net.trace.length = 0;
    expect(ping('8.8.8.8')).toBe(true);
    expect(net.trace.some((t) => t.from.startsWith('FW1') || t.to.startsWith('FW1'))).toBe(false);
    expect(pc.resolver).toBe('10.0.0.53');
    expect(show(f, 'show vpn-sessiondb anyconnect')).toMatch(/Username +: an +Index +: 1[\s\S]*Assigned IP +: 10\.99\.0\.10 +Public IP +: 100\.64\.1\.2[\s\S]*NHANVIEN/);
    // On the wire there is only TLS and DTLS.
    net.trace.length = 0;
    ping('10.0.0.53');
    const wan = net.trace.filter((t) => t.from.startsWith('ISP') || t.to.startsWith('ISP')).map((t) => summarize(t.frame));
    expect(wan.length).toBeGreaterThan(0);
    expect(wan.every((x) => x.protocol === 'DTLSv1.2')).toBe(true);
    // The company reaches the user too.
    pc.remote.disconnect();
    expect(f.users.sessions.size).toBe(0);
    expect(f.pools.get('VPN-POOL')!.used.size).toBe(0);
    expect(ping('10.0.0.53')).toBe(false);
  });

  it('says why a login fails', () => {
    const { pc, f } = world('exit\nusername x password y');
    expect(pc.remote.connect('Cong ty', { password: 'sai' }).error).toBe('wrong user name or password');
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026', group: 'KhongCo' })).toMatchObject({ status: 'disconnected', error: 'there is no group "KhongCo"', groups: ['NhanVien'] });
    run(f, 'configure terminal\nwebvpn\nno enable outside');
    expect(pc.remote.connect('Cong ty', { password: 'Nha@2026' }).error).toMatch(/does not answer|refused/);
    pc.remote.saveProfile({ name: 'Sai', server: '8.8.8.8' });
    expect(pc.remote.connect('Sai', { username: 'an', password: 'x' }).error).toBe('8.8.8.8 answers, but not as a VPN server');
  });

  it('sends everything through the firewall when told to, with the Internet hairpinned', () => {
    const { net, f, pc, ping } = world('exit\ngroup-policy NHANVIEN attributes\nsplit-tunnel-policy tunnelall\nexit\nsame-security-traffic permit intra-interface\nobject network VPN-RA\nsubnet 10.99.0.0 255.255.255.0\nnat (outside,outside) dynamic interface');
    pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    net.trace.length = 0;
    expect(ping('8.8.8.8')).toBe(true);
    expect(net.trace.some((t) => t.to.startsWith('FW1'))).toBe(true);
    expect(ping('10.0.0.53')).toBe(true);
    // The way to the router at home stays direct.
    expect(ping('192.168.1.1')).toBe(true);
  });

  it('limits what users may reach, and lets an administrator disconnect them', () => {
    const { net, f, pc, ping } = world('exit\naccess-list CHI-WEB extended permit tcp any host 10.0.0.53 eq www\ngroup-policy NHANVIEN attributes\nvpn-filter value CHI-WEB');
    pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    expect(ping('10.0.0.53')).toBe(false);
    const c = pc.connect('10.0.0.53', 80);
    net.run();
    expect(c.status).toBe('open');
    expect(show(f, 'show asp drop')).toMatch(/vpn-filter/);
    expect(show(f, 'vpn-sessiondb logoff name an')).toContain('logged off : 1');
    net.run();
    expect(pc.remote.state).toMatchObject({ status: 'disconnected', error: 'Administrator Reset' });
  });

  it('notices a lost line, and comes back by itself', () => {
    const { net, f, isp, pc, ping } = world();
    pc.remote.connect('Cong ty', { password: 'Nha@2026' });
    run(isp, 'configure terminal\ninterface g0/0\nshutdown');
    net.converge();
    expect(pc.remote.state.status).toBe('reconnecting');
    expect(f.users.sessions.size).toBe(0);
    run(isp, 'configure terminal\ninterface g0/0\nno shutdown');
    net.converge();
    for (let k = 0; k < 40 && pc.remote.state.status !== 'connected'; k++) net.advance(1000);
    expect(pc.remote.state.status).toBe('connected');
    expect(ping('10.0.0.53')).toBe(true);
  });

  it('asks RADIUS, and keeps everything in the running-config', () => {
    const { net, f, pc, files } = world();
    files.aaa.clients.set('10.0.0.1', { address: '10.0.0.1', key: 'khoa' });
    files.aaa.users.set('chi', { name: 'chi', password: 'Rad@1', privilege: 1 });
    expect(run(f, 'configure terminal\naaa new-model\nradius server ISE\naddress ipv4 10.0.0.53 auth-port 1812 acct-port 1813\nkey khoa\nexit\naaa group server radius NPS\nserver name ISE\nexit\ntunnel-group NV general-attributes\nauthentication-server-group NPS LOCAL')).toEqual([]);
    expect(pc.remote.connect('Cong ty', { username: 'chi', password: 'Rad@1' }).status).toBe('connected');
    net.run();
    const text = runningConfig(f);
    const copy = new Firewall('X');
    new Topology().add(copy);
    IosDevice.applyConfig!(copy, text);
    expect(runningConfig(copy).replace(/\d+ bytes/, '')).toBe(text.replace(/\d+ bytes/, ''));
  });
});

describe('a firewall that dials its provider', () => {
  it('takes the address and default route over PPPoE', () => {
    const net = new Topology();
    const f = net.add(new Firewall('FW-CN'));
    const isp = net.add(new Router('BRAS'));
    const pc = net.add(new Pc('PC1'));
    const web = net.add(new Server('WEB'));
    net.connect(pc.nic, f.iface('g0/1'));
    net.connect(f.iface('g0/0'), isp.iface('g0/0'));
    net.connect(isp.iface('g0/1'), web.nic);
    pc.configure('10.1.0.10', 24, '10.1.0.1');
    web.configure('8.8.8.8', 24, '8.8.8.1');
    expect(run(isp, 'configure terminal\nusername cn2 password 0 Fpt@1\ninterface Loopback0\nip address 100.64.0.1 255.255.255.255\nip local pool P 100.64.0.10 100.64.0.20\nbba-group pppoe G\nvirtual-template 1\ninterface Virtual-Template1\nip unnumbered Loopback0\npeer default ip address pool P\nppp authentication pap\ninterface g0/0\npppoe enable group G\nno shutdown\ninterface g0/1\nip address 8.8.8.1 255.255.255.0\nno shutdown')).toEqual([]);
    expect(run(f, `configure terminal
vpdn group FPT request dialout pppoe
vpdn group FPT localname cn2
vpdn group FPT ppp authentication pap
vpdn username cn2 password Fpt@1
interface g0/0
nameif outside
security-level 0
pppoe client vpdn group FPT
ip address pppoe setroute
no shutdown
interface g0/1
nameif inside
security-level 100
ip address 10.1.0.1 255.255.255.0
no shutdown
exit
object network LAN
subnet 10.1.0.0 255.255.255.0
nat (inside,outside) dynamic interface
policy-map global_policy
class inspection_default
inspect icmp`)).toEqual([]);
    net.converge();
    expect(f.iface('g0/0').ip?.address).toBe('100.64.0.10');
    expect(f.gatewayOfLastResort()?.nextHop).toBe('100.64.0.1');
    const r = pc.ping('8.8.8.8', 3);
    net.run();
    expect(r.at(-1)!.success).toBe(true);
    expect(show(f, 'show vpdn session pppoe state')).toMatch(/SESSION_UP/);
    const text = runningConfig(f);
    const copy = new Firewall('X');
    new Topology().add(copy);
    IosDevice.applyConfig!(copy, text);
    expect(runningConfig(copy).replace(/\d+ bytes/, '')).toBe(text.replace(/\d+ bytes/, ''));
  });
});

describe('a PC that dials its provider', () => {
  it('gets an address, a route and DNS, and says why it cannot', () => {
    const net = new Topology();
    const isp = net.add(new Router('BRAS'));
    const pc = net.add(new Pc('PC1'));
    net.connect(pc.nic, isp.iface('g0/0'));
    expect(run(isp, 'configure terminal\nusername nha password 0 1234\ninterface Loopback0\nip address 100.64.0.1 255.255.255.255\nip local pool P 100.64.0.10 100.64.0.20\nbba-group pppoe G\nvirtual-template 1\ninterface Virtual-Template1\nip unnumbered Loopback0\npeer default ip address pool P\nppp authentication chap\nppp ipcp dns 8.8.8.8\ninterface g0/0\npppoe enable group G\nno shutdown')).toEqual([]);
    expect(pc.remote.connectDial({ username: 'nha', password: 'sai' })).toBe('the provider refused the user name or password');
    expect(pc.remote.connectDial({ username: 'nha', password: '1234' })).toBeUndefined();
    expect(pc.resolver).toBe('8.8.8.8');
    const r = pc.ping('100.64.0.1', 1);
    net.run();
    expect(r[0]!.success).toBe(true);
    pc.remote.hangUp();
    expect(pc.interfaces).toHaveLength(1);
    expect(isp.interfaces.some((i) => i.kind === 'virtual-access')).toBe(false);
  });
});

describe('on the command line of a PC', () => {
  it('connects, shows the adapter and the routes, and survives saving', () => {
    const { net, pc } = world();
    const sh = new PcShell(pc);
    expect(sh.execute('vpn add "Van phong" 203.0.113.2 NhanVien an')).toBe('Saved "Van phong".');
    expect(sh.execute('vpn connect "Van phong" an sai')).toContain('wrong user name or password');
    expect(sh.execute('vpn connect "Van phong" an Nha@2026')).toContain('Your address in the company network is 10.99.0.10');
    expect(sh.execute('ipconfig /all')).toMatch(/adapter OneNetLab VPN:[\s\S]*congty\.lab[\s\S]*10\.99\.0\.10[\s\S]*255\.255\.255\.0[\s\S]*10\.0\.0\.53/);
    expect(sh.execute('route print')).toMatch(/10\.0\.0\.0 +255\.255\.255\.0 +On-link +10\.99\.0\.10/);
    expect(sh.execute('vpn status')).toContain('Through the tunnel: 10.0.0.0/24');
    expect(sh.execute('vpn disconnect')).toBe('Disconnected.');
    pc.remote.saveProfile({ name: 'Nho mat khau', server: '203.0.113.2', group: 'NhanVien', username: 'an', password: 'Nha@2026' });
    pc.remote.connect('Nho mat khau');
    const spec = captureDevice(pc);
    expect(spec.remote).toMatchObject({ connected: 'Nho mat khau' });
    // The same settings on a fresh PC in its place: it connects by itself.
    const link = pc.nic.link!;
    const home = link.a === pc.nic ? link.b : link.a;
    net.disconnect(link);
    const other = net.add(new Pc('PC2'));
    configureDevice(other, spec);
    net.connect(other.nic, home);
    net.converge();
    for (let k = 0; k < 40 && other.remote.state.status !== 'connected'; k++) net.advance(1000);
    expect(other.remote.state.status).toBe('connected');
  });
});

describe('attacks', () => {
  it('blocks known attacks in web requests, and shuts out a scanner', () => {
    const { net, f, web } = world('exit\nips inline fail-open'.replace('exit\n', '') + '\nexit\nexit\nobject network WEBSRV\nhost 10.0.0.53\nnat (inside,outside) static 203.0.113.53\naccess-list NGOAI extended permit tcp any host 10.0.0.53 eq www\naccess-group NGOAI in interface outside\nthreat-detection scanning-threat shun');
    const get = (path: string) => web.web.fetch(`http://203.0.113.53${path}`);
    expect(get('/').response?.status).toBe(200);
    expect(get('/?id=1%27%20OR%20%271%27=%271').error).toMatch(/reset/i);
    expect(show(f, 'show ips')).toMatch(/SQL injection[\s\S]*Latest events:[\s\S]*8\.8\.8\.8 -> 203\.0\.113\.53 {2}SQL injection {2}blocked/);
    for (let port = 1; port <= 25; port++) {
      web.connect('203.0.113.53', port + 100, 1000);
      net.run();
    }
    expect(show(f, 'show threat-detection scanning-threat')).toMatch(/8\.8\.8\.8 .*shunned/);
    expect(get('/').error).toBeDefined();
    run(f, 'clear threat-detection shun');
    expect(get('/').response?.status).toBe(200);
  });
});
