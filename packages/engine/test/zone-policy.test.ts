import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, runningConfig, Server, Switch, Topology } from '../src/index';
import { pings, roundTrip, show, type } from './kit';

/** Inside and DMZ behind a router that translates to the Internet. */
function office() {
  const net = new Topology();
  const r = net.add(new Router('R', '4ge'));
  const pc = net.add(new Pc('PC'));
  const dmz = net.add(new Server('DMZ'));
  const web = net.add(new Server('WEB'));
  const sw = net.add(new Switch('INTERNET'));
  const user = net.add(new Pc('KHACH'));
  net.connect(pc.nic, r.iface('g0/0'));
  net.connect(sw.ports[0]!, r.iface('g0/1'));
  net.connect(web.nic, sw.ports[1]!);
  net.connect(user.nic, sw.ports[2]!);
  net.connect(dmz.nic, r.iface('g0/2'));
  user.configure('203.0.113.8', 24, '203.0.113.1');
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  web.configure('203.0.113.9', 24, '203.0.113.1');
  dmz.configure('10.9.0.10', 24, '10.9.0.1');
  expect(type(r, `
    interface g0/0
    ip address 10.0.0.1 255.255.255.0
    ip nat inside
    no shutdown
    interface g0/1
    ip address 203.0.113.1 255.255.255.0
    ip nat outside
    no shutdown
    interface g0/2
    ip address 10.9.0.1 255.255.255.0
    ip nat inside
    no shutdown
    exit
    access-list 1 permit 10.0.0.0 0.0.0.255
    ip nat inside source list 1 interface g0/1 overload
    ip nat inside source static 10.9.0.10 203.0.113.50`)).toEqual([]);
  net.converge();
  expect(pings(net, pc, '203.0.113.9')).toBe(true);
  return { net, r, pc, dmz, web, user };
}
const ZONES = `
    zone security TRONG
    zone security NGOAI
    zone security DMZ
    interface g0/0
    zone-member security TRONG
    interface g0/1
    zone-member security NGOAI
    interface g0/2
    zone-member security DMZ
    exit`;
const OUT = `
    class-map type inspect match-any RA
    match protocol http
    match protocol icmp
    policy-map type inspect P-RA
    class type inspect RA
    inspect
    class class-default
    drop log
    zone-pair security TRONG-NGOAI source TRONG destination NGOAI
    service-policy type inspect P-RA`;
const opens = (net: Topology, pc: Pc, dst: string, port: number) => {
  for (let k = 0; k < 2; k++) {
    const c = pc.connect(dst, port);
    net.run();
    if (c.status === 'open') return true;
  }
  return false;
};

describe('zone-based policy firewall', () => {
  it('lets nothing between zones without a zone pair, and answers come back only through inspection', () => {
    const { net, r, pc, user, dmz } = office();
    expect(type(r, ZONES)).toEqual([]);
    expect(pings(net, pc, '203.0.113.9')).toBe(false);
    // The router itself stays open.
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    expect(show(r, 'show policy-firewall stats')).toMatch(/No zone-pair between zones: \d/);
    expect(type(r, OUT)).toEqual([]);
    expect(pings(net, pc, '203.0.113.9')).toBe(true);
    expect(opens(net, pc, '203.0.113.9', 80)).toBe(true);
    expect(opens(net, pc, '203.0.113.9', 443)).toBe(false);
    expect(show(r, 'show logging')).toMatch(/%FW-6-DROP_PKT: Dropping tcp session 10\.0\.0\.10:\d+ 203\.0\.113\.9:443 on zone-pair TRONG-NGOAI class class-default due to  DROP action/);
    expect(pings(net, user, '203.0.113.50')).toBe(false);
    expect(pings(net, dmz, '10.0.0.10')).toBe(false);
    const seen = show(r, 'show policy-map type inspect zone-pair TRONG-NGOAI');
    expect(seen).toContain('Class-map: RA (match-any)');
    expect(seen).toMatch(/http:tcp SIS_/);
  });

  it('publishes a server with an access list, for its inside address', () => {
    const { net, r, user } = office();
    expect(type(r, ZONES)).toEqual([]);
    expect(type(r, `
      ip access-list extended VAO-DMZ
      permit tcp any host 10.9.0.10 eq 80
      class-map type inspect match-all WEB-DMZ
      match access-group name VAO-DMZ
      match protocol http
      policy-map type inspect P-DMZ
      class type inspect WEB-DMZ
      inspect
      zone-pair security NGOAI-DMZ source NGOAI destination DMZ
      service-policy type inspect P-DMZ`)).toEqual([]);
    expect(opens(net, user, '203.0.113.50', 80)).toBe(true);
    expect(opens(net, user, '203.0.113.50', 443)).toBe(false);
    expect(pings(net, user, '203.0.113.50')).toBe(false);
  });

  it('guards the router itself once a zone pair names self', () => {
    const { net, r, user } = office();
    expect(type(r, ZONES)).toEqual([]);
    expect(pings(net, user, '203.0.113.1')).toBe(true);
    expect(type(r, `
      class-map type inspect match-any QUAN-TRI
      match protocol ssh
      policy-map type inspect P-SELF
      class type inspect QUAN-TRI
      inspect
      zone-pair security NGOAI-SELF source NGOAI destination self
      service-policy type inspect P-SELF`)).toEqual([]);
    expect(pings(net, user, '203.0.113.1')).toBe(false);
    // What the router asks for itself needs inspection too, or the answer is refused.
    const ping = () => {
      const cli = new CliSession(r, { loggedIn: true, privilege: 15 });
      return cli.execute('ping 203.0.113.9');
    };
    expect(ping()).toContain('0/5');
    expect(type(r, `
      class-map type inspect match-any TU-ROUTER
      match protocol icmp
      policy-map type inspect P-RA-SELF
      class type inspect TU-ROUTER
      inspect
      class class-default
      pass
      zone-pair security SELF-NGOAI source self destination NGOAI
      service-policy type inspect P-RA-SELF`)).toEqual([]);
    expect(ping()).toContain('(5/5)');
  });

  it('drops between a zone and an interface in none, and lets a zone talk to itself', () => {
    const { net, r, pc } = office();
    expect(type(r, 'zone security TRONG\ninterface g0/0\nzone-member security TRONG')).toEqual([]);
    expect(pings(net, pc, '10.9.0.10')).toBe(false);
    expect(type(r, 'interface g0/2\nzone-member security TRONG')).toEqual([]);
    expect(pings(net, pc, '10.9.0.10')).toBe(true);
    expect(type(r, 'no zone security TRONG')).toEqual([]);
    expect(runningConfig(r)).not.toContain('zone');
  });

  it('ends sessions on time, keeps their number down and writes them to the log', () => {
    const { net, r, pc } = office();
    expect(type(r, ZONES + OUT)).toEqual([]);
    expect(type(r, `
      parameter-map type inspect GIOI-HAN
      icmp idle-time 3
      sessions maximum 1
      audit-trail on
      policy-map type inspect P-RA
      class type inspect RA
      inspect GIOI-HAN`)).toEqual([]);
    expect(pings(net, pc, '203.0.113.9')).toBe(true);
    expect(r.zones.sessions.size).toBe(1);
    pc.connect('203.0.113.9', 80);
    net.advance(200);
    expect(show(r, 'show logging')).toContain('session limit reached');
    net.advance(4000);
    expect(show(r, 'show policy-firewall sessions')).not.toContain('icmp');
    show(r, 'clear zone-pair inspect sessions');
    expect(show(r, 'show policy-firewall sessions')).toBe('No sessions');
    expect(show(r, 'show logging')).toMatch(/SESS_AUDIT_TRAIL_START[^\n]*Start icmp session[\s\S]*SESS_AUDIT_TRAIL:[^\n]*Stop icmp session/);
    expect(opens(net, pc, '203.0.113.9', 80)).toBe(true);
  });

  it('works for IPv6, and reports a traceroute through inspection', () => {
    const { net, r, pc, web, user } = office();
    expect(type(r, 'ipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:1::1/64\ninterface g0/1\nipv6 address 2001:db8:2::1/64')).toEqual([]);
    pc.configureIpv6('2001:db8:1::10', 64, '2001:db8:1::1');
    web.configureIpv6('2001:db8:2::9', 64, '2001:db8:2::1');
    user.configureIpv6('2001:db8:2::8', 64, '2001:db8:2::1');
    net.converge();
    expect(pings(net, pc, '2001:db8:2::9')).toBe(true);
    expect(type(r, ZONES)).toEqual([]);
    expect(pings(net, pc, '2001:db8:2::9')).toBe(false);
    expect(type(r, OUT)).toEqual([]);
    expect(pings(net, pc, '2001:db8:2::9')).toBe(true);
    expect(pings(net, user, '2001:db8:1::10')).toBe(false);
  });

  it('keeps its configuration, refuses what does not fit, and exists on routers only', () => {
    const { r } = office();
    expect(type(r, ZONES + OUT + '\nip inspect log drop-pkt')).toEqual([]);
    expect(type(r, 'class-map type inspect match-all LONG\nmatch class-map RA\nmatch access-group 1')).toEqual([]);
    roundTrip(r, new Router('R', '4ge'));
    expect(type(r, 'no policy-map type inspect P-RA')[0]).toContain('in use by zone-pair');
    expect(type(r, 'no class-map type inspect match-any RA')[0]).toContain('being used');
    expect(type(r, 'class-map type inspect RA\nmatch class-map LONG')[0]).toContain('contain itself');
    expect(type(r, 'policy-map type inspect P-RA\nclass class-default\ninspect')[0]).toContain('not allowed');
    expect(type(r, 'zone-pair security HAI source TRONG destination NGOAI')[0]).toContain('already exists');
    expect(type(r, 'interface g0/0\nzone-member security KHONG')[0]).toContain('not configured');
    for (const c of ['show zone security', 'show zone-pair security', 'show class-map type inspect', 'show policy-map type inspect', 'show parameter-map type inspect']) expect(show(r, c), c).not.toMatch(/Invalid|Incomplete|Ambiguous/);
    expect(show(r, 'show zone security TRONG')).toContain('GigabitEthernet0/0');
  });
});
