import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, dissect, Pc, PcShell, Router, runningConfig, Server, summarize, Switch, Topology, type IosDevice } from '../src/index';

const type = (d: IosDevice, lines: string) => {
  const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
  cli.execute('configure terminal');
  return lines.split('\n').map((l) => cli.execute(l.trim())).filter((x) => x.startsWith('%') || x.includes('^'));
};
const show = (d: IosDevice, line: string) => new CliSession(d, { loggedIn: true, privilege: 15 }).execute(line);
const settle = (net: Topology, rounds = 8) => {
  for (let k = 0; k < rounds; k++) net.advance(1000), net.converge();
};
const pings = (net: Topology, pc: Pc, dst: string) => {
  const p = pc.pingAny(dst, 3);
  net.run();
  return p.at(-1)!.success;
};
const roundTrip = (r: Router) => {
  const again = new Topology().add(new Router('R1'));
  configureDevice(again, captureDevice(r));
  expect(runningConfig(again).split('\n').slice(3)).toEqual(runningConfig(r).split('\n').slice(3));
};

function lan(server: string) {
  const net = new Topology();
  const [pc1, pc2] = [net.add(new Pc('PC1')), net.add(new Pc('PC2'))];
  const sw = net.add(new Switch('SW1'));
  const r = net.add(new Router('R1'));
  net.connect(pc1.nic, sw.iface('g0/1'));
  net.connect(pc2.nic, sw.iface('g0/2'));
  net.connect(sw.iface('g0/3'), r.iface('g0/0'));
  expect(type(r, `ipv6 unicast-routing\nipv6 dhcp pool LAN\n${server}\ndns-server 2001:db8:9::53\ndomain-name cty.local\nexit\ninterface g0/0\nipv6 address 2001:db8:1::1/64\nipv6 dhcp server LAN\nno shutdown`)).toEqual([]);
  return { net, pc1, pc2, sw, r };
}

describe('DHCPv6', () => {
  it('gives addresses when advertisements say "managed"', () => {
    const { net, pc1, pc2, r } = lan('address prefix 2001:db8:1::/64');
    expect(type(r, 'interface g0/0\nipv6 nd managed-config-flag\nipv6 nd prefix default no-autoconfig')).toEqual([]);
    for (const pc of [pc1, pc2]) pc.autoconfigureIpv6();
    settle(net);
    const [a] = pc1.nic.ipv6!.addresses;
    expect(pc1.nic.ipv6!.addresses).toHaveLength(1);
    expect(a).toMatchObject({ dhcp: true });
    expect(a!.address).toMatch(/^2001:db8:1:/);
    expect(pc2.nic.ipv6!.addresses[0]!.address).not.toBe(a!.address);
    expect(pings(net, pc1, '2001:db8:1::1')).toBe(true);
    expect(pings(net, pc1, pc2.nic.ipv6!.addresses[0]!.address)).toBe(true);
    expect(show(r, 'show ipv6 dhcp binding').match(/Client: FE80/g)).toHaveLength(2);
    expect(show(r, 'show ipv6 dhcp pool')).toMatch(/DHCPv6 pool: LAN[\s\S]*2 in use[\s\S]*Active clients: 2/);
    expect(show(r, 'show ipv6 dhcp interface')).toContain('GigabitEthernet0/0 is in server mode');
    expect(new PcShell(pc1).execute('ipv6config')).toMatch(/Automatic \(DHCPv6\)[\s\S]*2001:db8:9::53/);
    const seen = net.trace.map((t) => summarize(t.frame)).filter((x) => x.protocol === 'DHCPv6').map((x) => x.info);
    for (const word of ['Solicit', 'Advertise', 'Request', 'Reply']) expect(seen.some((x) => x.startsWith(word))).toBe(true);
    roundTrip(r);
  });

  it('only tells DNS when advertisements say "other"', () => {
    const { net, pc1, r } = lan('no address prefix');
    type(r, 'interface g0/0\nipv6 nd other-config-flag');
    pc1.autoconfigureIpv6();
    settle(net);
    expect(pc1.nic.ipv6!.addresses).toMatchObject([{ slaac: true }]);
    expect(pc1.dhcp6.leases.get(pc1.nic)).toMatchObject({ stateless: true, dns: ['2001:db8:9::53'], domain: 'cty.local' });
    expect(show(r, 'show ipv6 dhcp binding')).toBe('');
  });

  it('relays to a server in another network', () => {
    const net = new Topology();
    const pc = net.add(new Pc('PC1'));
    const [r, s] = [net.add(new Router('R1')), net.add(new Router('DHCP'))];
    net.connect(pc.nic, r.iface('g0/0'));
    net.connect(r.iface('g0/1'), s.iface('g0/0'));
    expect(type(r, 'ipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:1::1/64\nipv6 nd managed-config-flag\nipv6 nd prefix default no-autoconfig\nipv6 dhcp relay destination 2001:db8:9::2\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:9::1/64\nno shutdown')).toEqual([]);
    expect(type(s, 'ipv6 unicast-routing\nipv6 dhcp pool XA\naddress prefix 2001:db8:1::/64\nexit\ninterface g0/0\nipv6 address 2001:db8:9::2/64\nno shutdown\nexit\nipv6 route ::/0 2001:db8:9::1')).toEqual([]);
    pc.autoconfigureIpv6();
    settle(net);
    expect(pc.nic.ipv6!.addresses).toMatchObject([{ dhcp: true }]);
    expect(show(r, 'show ipv6 dhcp interface')).toMatch(/relay mode[\s\S]*2001:DB8:9::2/);
    expect(pings(net, pc, '2001:db8:9::2')).toBe(true);
    roundTrip(r);
  });

  it('delegates a prefix: the branch numbers its LAN from it', () => {
    const net = new Topology();
    const pc = net.add(new Pc('PC1'));
    const [ce, isp] = [net.add(new Router('CE')), net.add(new Router('ISP'))];
    const web = net.add(new Server('WEB'));
    net.connect(pc.nic, ce.iface('g0/1'));
    net.connect(ce.iface('g0/0'), isp.iface('g0/0'));
    net.connect(isp.iface('g0/1'), web.nic);
    expect(type(isp, 'ipv6 unicast-routing\nipv6 local pool KHACH 2001:db8:4000::/40 56\nipv6 dhcp pool PD\nprefix-delegation pool KHACH\nexit\ninterface g0/0\nipv6 address 2001:db8:ffff::1/64\nipv6 dhcp server PD\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:9::1/64\nno shutdown')).toEqual([]);
    expect(type(ce, 'ipv6 unicast-routing\ninterface g0/0\nipv6 address autoconfig default\nipv6 dhcp client pd NHA-MANG\nno shutdown\ninterface g0/1\nipv6 address NHA-MANG ::1:0:0:0:1/64\nno shutdown')).toEqual([]);
    web.configureIpv6('2001:db8:9::80', 64, '2001:db8:9::1');
    pc.autoconfigureIpv6();
    settle(net);
    pc.autoconfigureIpv6();
    settle(net);
    expect(ce.iface('g0/1').ipv6!.addresses).toMatchObject([{ address: '2001:db8:4000:1::1', prefix: 64, delegated: 'NHA-MANG' }]);
    expect(show(ce, 'show ipv6 general-prefix')).toContain('2001:DB8:4000::/56');
    expect(show(ce, 'show ipv6 route')).toMatch(/ND\s+::\/0 \[2\/0\]/);
    expect(show(isp, 'show ipv6 route')).toMatch(/S\s+2001:DB8:4000::\/56 \[1\/0\]/);
    expect(pings(net, pc, '2001:db8:9::80')).toBe(true);
    expect(runningConfig(ce)).not.toContain('2001:DB8:4000');
    roundTrip(ce);
    roundTrip(isp);
    type(ce, 'interface g0/0\nno ipv6 dhcp client pd');
    settle(net);
    expect(ce.iface('g0/1').ipv6!.addresses).toEqual([]);
    expect(show(isp, 'show ipv6 dhcp binding')).toBe('');
  });
});

describe('duplicate address detection', () => {
  it('leaves an address alone that somebody else has', () => {
    const { net, pc1, r } = lan('no address prefix');
    settle(net, 2);
    pc1.configureIpv6('2001:db8:1::1', 64);
    settle(net, 4);
    expect(pc1.nic.ipv6!.addresses[0]!.duplicate).toBe(true);
    expect(new PcShell(pc1).execute('ipv6config')).toContain('(Duplicate)');
    expect(r.iface('g0/0').ipv6!.addresses[0]!.duplicate).toBeFalsy();
    pc1.configureIpv6('2001:db8:1::5', 64);
    settle(net, 4);
    expect(pc1.nic.ipv6!.addresses[0]!.duplicate).toBeFalsy();
    expect(pings(net, pc1, '2001:db8:1::1')).toBe(true);
  });

  it('is reported by a router', () => {
    const { net, pc1, r } = lan('no address prefix');
    pc1.configureIpv6('2001:db8:1::77', 64);
    settle(net, 3);
    type(r, 'interface g0/0\nipv6 address 2001:db8:1::77/64');
    settle(net, 4);
    expect(show(r, 'show ipv6 interface g0/0')).toMatch(/2001:DB8:1::77.*\[DUP\]/);
    expect(show(r, 'show logging')).toMatch(/%IPV6_ND-4-DUPLICATE: Duplicate address 2001:DB8:1::77 on GigabitEthernet0\/0/);
  });
});

describe('IPv6 over PPPoE', () => {
  it('is agreed on with IPV6CP; the provider advertises a prefix to each user', () => {
    const net = new Topology();
    const [ce, bras] = [net.add(new Router('CE')), net.add(new Router('BRAS'))];
    const web = net.add(new Server('WEB'));
    net.connect(ce.iface('g0/0'), bras.iface('g0/0'));
    net.connect(bras.iface('g0/1'), web.nic);
    expect(type(bras, 'ipv6 unicast-routing\nusername cn1 password 0 Lab-only-1\ninterface Loopback0\nip address 100.64.0.1 255.255.255.255\nip local pool V4 100.64.0.10 100.64.0.20\nipv6 local pool V6 2001:db8:5000::/40 64\nbba-group pppoe FTTH\nvirtual-template 1\ninterface Virtual-Template1\nmtu 1492\nip unnumbered Loopback0\npeer default ip address pool V4\nipv6 enable\npeer default ipv6 pool V6\nppp authentication chap\ninterface g0/0\npppoe enable group FTTH\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:9::1/64\nno shutdown')).toEqual([]);
    expect(type(ce, 'ipv6 unicast-routing\ninterface g0/0\npppoe-client dial-pool-number 1\nno shutdown\ninterface Dialer1\nmtu 1492\nip address negotiated\nencapsulation ppp\ndialer pool 1\nppp chap hostname cn1\nppp chap password 0 Lab-only-1\nipv6 address autoconfig default')).toEqual([]);
    web.configureIpv6('2001:db8:9::80', 64, '2001:db8:9::1');
    settle(net, 40);
    const own = ce.iface('Dialer1').ipv6!.addresses[0];
    expect(own).toMatchObject({ slaac: true, prefix: 64 });
    expect(own!.address).toMatch(/^2001:db8:5000:/);
    expect(show(ce, 'ping 2001:db8:9::80')).toContain('Success rate is 100 percent');
    const frames = net.trace.map((t) => summarize(t.frame));
    expect(frames.some((f) => f.protocol === 'ICMPv6' || /Echo/.test(f.info))).toBe(true);
    const cp = net.trace.map((t) => dissect(t.frame)).find((l) => l.some((x) => x.title.includes('IPv6 Control Protocol')));
    expect(cp).toBeDefined();
    roundTrip(bras);
    roundTrip(ce);
  });
});
