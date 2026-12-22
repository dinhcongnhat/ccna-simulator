import { beforeEach, describe, expect, it } from 'vitest';
import { Pc, PcShell, resetMacAllocator, Router, Server, Switch, Topology } from '../src';
import { pings, settle, show, type } from './kit';

beforeEach(() => resetMacAllocator());

/** PC - R1 - (narrow link) - R2 - server with one short and one long page. */
function site(mtu = 1400, extra = '') {
  const net = new Topology();
  const [r1, r2] = [net.add(new Router('R1')), net.add(new Router('R2'))];
  const pc = net.add(new Pc('PC'));
  const srv = net.add(new Server('WEB'));
  net.connect(pc.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r2.iface('g0/0'), srv.nic);
  pc.configure('10.1.0.10', 24, '10.1.0.1');
  srv.configure('10.2.0.10', 24, '10.2.0.1');
  pc.configureIpv6('2001:db8:1::10', 64, '2001:db8:1::1');
  srv.configureIpv6('2001:db8:2::10', 64, '2001:db8:2::1');
  const conf = (r: Router, n: number) => expect(type(r, `ipv6 unicast-routing
    interface g0/0\nip address 10.${n}.0.1 255.255.255.0\nipv6 address 2001:db8:${n}::1/64\nno shutdown
    interface g0/1\nip address 10.0.0.${n} 255.255.255.252\nipv6 address 2001:db8:9::${n}/64\nip mtu ${mtu}\nno shutdown\nexit
    ip route 10.${3 - n}.0.0 255.255.255.0 10.0.0.${3 - n}\nipv6 route 2001:db8:${3 - n}::/64 2001:db8:9::${3 - n}\n${n === 2 ? extra : ''}`)).toEqual([]);
  conf(r1, 1);
  conf(r2, 2);
  settle(net, 3);
  const long = 'x'.repeat(4000);
  const shell = new PcShell(pc);
  const page = (body: string, host = '10.2.0.10') => {
    srv.httpBody = body;
    return shell.execute(`curl http://${host}/`);
  };
  expect(pings(net, pc, '10.2.0.10')).toBe(true);
  return { net, r1, r2, pc, srv, page, long };
}
const tooBig = (net: Topology) => net.trace.flatMap((e) => ('code' in e.frame.payload && e.frame.payload.code === 'frag' ? [e.frame.payload] : []));

describe('TCP over a path with a small MTU', () => {
  it('sends smaller segments after a router says the first were too big', () => {
    const { net, page, long } = site();
    expect(page(long)).toBe(long);
    expect(tooBig(net)[0]).toMatchObject({ src: '10.2.0.1', dst: '10.2.0.10', mtu: 1400 });
    const sizes = net.trace.flatMap((e) => (e.frame.payload.kind === 'tcp' && e.frame.payload.segment ? [e.frame.payload.segment] : []));
    expect(Math.max(...sizes)).toBe(1460);
    expect(sizes.at(-1)).toBe(1360);
  });

  it('becomes a black hole without ICMP: ping and short pages work, long ones hang', () => {
    const { net, pc, page, long } = site(1400, 'interface g0/0\nno ip unreachables');
    expect(pings(net, pc, '10.2.0.10')).toBe(true);
    expect(page('short')).toBe('short');
    expect(page(long)).not.toContain('xxx');
    expect(tooBig(net)).toEqual([]);
  });

  it('is cured by ip tcp adjust-mss', () => {
    const { net, page, long } = site(1400, 'interface g0/0\nno ip unreachables\ninterface g0/1\nip tcp adjust-mss 1360');
    expect(page(long)).toBe(long);
    expect(tooBig(net)).toEqual([]);
  });

  it('works the same over IPv6 with Packet Too Big', () => {
    const { net, page, long } = site();
    expect(page(long, '[2001:db8:2::10]')).toBe(long);
    expect(tooBig(net).some((p) => p.kind === 'icmpv6' && p.mtu === 1400)).toBe(true);
  });

  it('takes the room encryption needs into account', () => {
    const { net, r1, r2, pc, page, long } = site(1500);
    const vpn = (n: number) => `crypto isakmp policy 10\nencryption aes 256\nhash sha256\nauthentication pre-share\ngroup 14\nexit
      crypto isakmp key Lab-Khoa address 10.0.0.${3 - n}\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\nexit
      ip access-list extended VPN\npermit ip 10.${n}.0.0 0.0.0.255 10.${3 - n}.0.0 0.0.0.255\nexit
      crypto map CM 10 ipsec-isakmp\nset peer 10.0.0.${3 - n}\nset transform-set TS\nmatch address VPN\nexit\ninterface g0/1\ncrypto map CM`;
    expect([...type(r1, vpn(1)), ...type(r2, vpn(2))].filter((x) => !x.includes('% NOTE'))).toEqual([]);
    settle(net, 3);
    pings(net, pc, '10.2.0.10');
    expect(pings(net, pc, '10.2.0.10')).toBe(true);
    expect(page(long)).toBe(long);
    expect(tooBig(net)[0]!.mtu).toBe(1438);
  });
});

describe('service policies on a switch', () => {
  function office(plan: number | string = 8) {
    const net = new Topology();
    const sw = net.add(new Switch('SW', plan));
    const port = (n: number) => sw.iface(plan === 8 ? `g0/${n}` : `g1/0/${n}`);
    const [a, b] = [net.add(new Pc('A')), net.add(new Pc('B'))];
    a.configure('10.0.0.1', 24);
    b.configure('10.0.0.2', 24);
    net.connect(a.nic, port(1));
    net.connect(b.nic, port(2));
    settle(net, 3);
    expect(pings(net, a, '10.0.0.2')).toBe(true);
    return { net, sw, a, b, port };
  }
  const MARK = 'access-list 101 permit icmp any any\nclass-map match-any PING\nmatch access-group 101\npolicy-map IN\nclass PING\nset dscp af21\n';

  it('marks and counts what comes in, whatever the trust setting', () => {
    const { net, sw, a, port } = office();
    expect(type(sw, `mls qos\n${MARK}interface ${port(1).name}\nservice-policy input IN`)).toEqual([]);
    net.trace.length = 0;
    expect(pings(net, a, '10.0.0.2')).toBe(true);
    const seen = net.trace.flatMap((e) => (e.to.startsWith('B ') && e.frame.payload.kind === 'icmp' ? [e.frame.payload.dscp] : []));
    expect(seen).toContain(18);
    expect(show(sw, `show policy-map interface ${port(1).name}`)).toMatch(/PING[^]*3 packets/);
    expect(show(sw, 'show running-config')).toMatch(/class-map match-any PING[^]* service-policy input IN/);
  });

  it('polices what goes out', () => {
    const { net, sw, a, port } = office('24ge+4sfp+|24ge+4sfp+');
    expect(type(sw, `${MARK}no set dscp\npolice 8000\ninterface ${port(2).name}\nservice-policy output IN`)).toEqual([]);
    const r = a.pingWith('10.0.0.2', { count: 4, bytes: 1200 });
    net.run();
    expect(r.filter((x) => !x.success).length).toBeGreaterThan(0);
  });

  it('is part of the congestion model', () => {
    const { net, sw, a, port } = office();
    expect(type(sw, `policy-map OUT\nclass class-default\nshape average 1000000\ninterface ${port(2).name}\nservice-policy output OUT`)).toEqual([]);
    const shell = new PcShell(a);
    shell.execute('traffic add BIG 10.0.0.2 rate 5000 udp 5001');
    const out = shell.execute('traffic run');
    expect(out).toMatch(/SW Gi0\/2 out/);
    expect(net.devices.size).toBe(3);
    expect(show(sw, `show policy-map interface ${port(2).name}`)).toMatch(/shape/i);
  });

  it('refuses a policy on a port-channel', () => {
    const { sw } = office();
    expect(type(sw, `${MARK}interface port-channel 1\nservice-policy input IN`).join()).toContain('member ports');
  });
});
