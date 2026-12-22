import { describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, Pc, Router, runningConfig, Server, Switch, Topology, type IosDevice } from '../src/index';

const type = (d: IosDevice, lines: string) => {
  const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
  cli.execute('configure terminal');
  return lines.split('\n').map((l) => cli.execute(l.trim())).filter((x) => x.startsWith('%') || x.includes('^'));
};
const show = (d: IosDevice, line: string) => new CliSession(d, { loggedIn: true, privilege: 15 }).execute(line);
const pings = (net: Topology, pc: Pc, dst: string) => {
  const p = pc.pingAny(dst, 3);
  net.run();
  return p.at(-1)!.success;
};
const connects = (net: Topology, pc: Pc, dst: string, port: number) => {
  const c = pc.connect(dst, port);
  net.run();
  return c.status;
};

function office() {
  const net = new Topology();
  const [pc1, pc2] = [net.add(new Pc('PC1')), net.add(new Pc('PC2'))];
  const sw = net.add(new Switch('SW1'));
  const r = net.add(new Router('R1'));
  const web = net.add(new Server('WEB'));
  net.connect(pc1.nic, sw.iface('g0/1'));
  net.connect(pc2.nic, sw.iface('g0/2'));
  net.connect(sw.iface('g0/3'), r.iface('g0/0'));
  net.connect(r.iface('g0/1'), web.nic);
  type(r, 'ipv6 unicast-routing\ninterface g0/0\nip address 10.0.0.1 255.255.255.0\nipv6 address 2001:db8:1::1/64\nno shutdown\ninterface g0/1\nip address 10.0.9.1 255.255.255.0\nipv6 address 2001:db8:9::1/64\nno shutdown');
  for (const [d, v4, gw4, v6, gw6] of [[pc1, '10.0.0.11', '10.0.0.1', '2001:db8:1::11', '2001:db8:1::1'], [pc2, '10.0.0.12', '10.0.0.1', '2001:db8:1::12', '2001:db8:1::1'], [web, '10.0.9.80', '10.0.9.1', '2001:db8:9::80', '2001:db8:9::1']] as const) {
    d.configure(v4, 24, gw4);
    d.configureIpv6(v6, 64, gw6);
  }
  net.converge();
  return { net, pc1, pc2, sw, r, web };
}

describe('IPv6 access lists', () => {
  it('filter by protocol and port, and leave Neighbor Discovery alone', () => {
    const { net, pc1, r } = office();
    expect(pings(net, pc1, '2001:db8:9::80')).toBe(true);
    expect(type(r, 'ipv6 access-list WEB6\nremark Only the web\npermit tcp any host 2001:db8:9::80 eq www\ndeny ipv6 host 2001:db8:1::12 any log\ninterface g0/0\nipv6 traffic-filter WEB6 in')).toEqual([]);
    r.ipv6.neighbors.length = 0;
    pc1.ipv6.neighbors.length = 0;
    expect(connects(net, pc1, '2001:db8:9::80', 80)).toBe('open');
    expect(pings(net, pc1, '2001:db8:9::80')).toBe(false);
    // IPv4 is another matter.
    expect(pings(net, pc1, '10.0.9.80')).toBe(true);
    expect(show(r, 'show ipv6 access-list')).toMatch(/IPv6 access list WEB6\n {4}permit tcp any host 2001:DB8:9::80 eq www \(\d+ matches\) sequence 10\n {4}deny ipv6 host 2001:DB8:1::12 any log sequence 20/);
    const again = new Topology().add(new Router('R1'));
    configureDevice(again, captureDevice(r));
    expect(runningConfig(again).split('\n').slice(3)).toEqual(runningConfig(r).split('\n').slice(3));
    expect(runningConfig(r)).toContain('ipv6 access-list WEB6\n remark Only the web\n sequence 10 permit tcp any host 2001:DB8:9::80 eq www');
  });

  it('filter routed packets on the way out, and logins with ipv6 access-class', () => {
    const { net, pc1, pc2, r } = office();
    type(r, 'ipv6 access-list NO-PC1\ndeny ipv6 host 2001:db8:1::11 any\npermit ipv6 any any\ninterface g0/1\nipv6 traffic-filter NO-PC1 out\nline vty 0 4\npassword x\nlogin\ntransport input telnet\nipv6 access-class NO-PC1 in');
    expect(pings(net, pc1, '2001:db8:9::80')).toBe(false);
    expect(pings(net, pc2, '2001:db8:9::80')).toBe(true);
    expect(connects(net, pc1, '2001:db8:1::1', 23)).not.toBe('open');
    expect(connects(net, pc2, '2001:db8:1::1', 23)).toBe('open');
  });

  it('refuse what does not belong in them', () => {
    const { r } = office();
    expect(type(r, 'ipv6 access-list X\npermit tcp 10.0.0.0 0.0.0.255 any')).toHaveLength(1);
    expect(type(r, 'ipv6 access-list X\npermit tcp any any eq 70000')).toHaveLength(1);
    expect(type(r, 'ipv6 access-list X\npermit 2001:db8::/32 any\nno permit 2001:db8::/32 any')).toEqual([]);
    expect(r.acls6.get('X')!.entries).toEqual([]);
  });
});

describe('access lists on switch ports', () => {
  it('filter both ways, for IPv4 and IPv6', () => {
    const { net, pc1, pc2, sw } = office();
    expect(type(sw, 'ip access-list extended TO-PC2\ndeny icmp host 10.0.0.11 any\npermit ip any any\nipv6 access-list TO-PC2-6\ndeny icmp host 2001:db8:1::11 any echo-request\npermit ipv6 any any\ninterface g0/2\nip access-group TO-PC2 out\nipv6 traffic-filter TO-PC2-6 out')).toEqual([]);
    expect(pings(net, pc1, '10.0.0.12')).toBe(false);
    expect(pings(net, pc1, '2001:db8:1::12')).toBe(false);
    expect(pings(net, pc1, '10.0.0.1')).toBe(true);
    expect(pings(net, pc2, '10.0.0.1')).toBe(true);
    expect(pings(net, pc2, '2001:db8:1::1')).toBe(true);
    type(sw, 'interface g0/2\nno ipv6 traffic-filter TO-PC2-6 out\nno ip access-group TO-PC2 out');
    expect(pings(net, pc1, '2001:db8:1::12')).toBe(true);
    expect(pings(net, pc1, '10.0.0.12')).toBe(true);
  });
});
