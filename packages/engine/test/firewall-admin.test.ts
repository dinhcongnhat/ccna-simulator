import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, Router, Server, ServerShell, Topology, runningConfig } from '../src';
import { pings, roundTrip, settle, show, type } from './kit';

/** Staff inside, servers on their own interface, two ways out. */
function site() {
  const net = new Topology();
  const fw = net.add(new Firewall('FW'));
  const pc = net.add(new Pc('PC'));
  const srv = net.add(new Server('SRV'));
  const [a, b] = [net.add(new Router('ISPA')), net.add(new Router('ISPB'))];
  net.connect(pc.nic, fw.iface('g0/1'));
  net.connect(srv.nic, fw.iface('g0/2'));
  net.connect(a.iface('g0/0'), fw.iface('g0/0'));
  net.connect(b.iface('g0/0'), fw.iface('g0/3'));
  srv.configure('10.1.0.10', 24, '10.1.0.1');
  expect(type(fw, `
    interface g0/0
    nameif outside
    ip address 203.0.113.2 255.255.255.0
    no shutdown
    interface g0/3
    nameif backup
    ip address 198.51.100.2 255.255.255.0
    no shutdown
    interface g0/1
    nameif inside
    ip address 10.0.0.1 255.255.255.0
    no shutdown
    interface g0/2
    nameif dmz
    security-level 50
    ip address 10.1.0.1 255.255.255.0
    no shutdown
    route outside 0.0.0.0 0.0.0.0 203.0.113.1
    policy-map global_policy
    class inspection_default
    inspect icmp`)).toEqual([]);
  for (const [r, net4] of [[a, '203.0.113'], [b, '198.51.100']] as const) expect(type(r, `
    interface g0/0
    ip address ${net4}.1 255.255.255.0
    no shutdown
    interface loopback 0
    ip address 8.8.8.8 255.255.255.255
    ip route 10.0.0.0 255.0.0.0 ${net4}.2`)).toEqual([]);
  settle(net, 3);
  return { net, fw, pc, srv, a, b };
}

describe('firewall administration', () => {
  it('leases addresses with dhcpd and relays to a server elsewhere', () => {
    const { net, fw, pc } = site();
    expect(type(fw, 'dhcpd address 10.0.0.1-10.0.0.9 inside')[0]).toContain('holds the address of the interface');
    expect(type(fw, 'dhcpd enable inside')[0]).toContain('not configured');
    expect(type(fw, `
      dhcpd address 10.0.0.50-10.0.0.60 inside
      dhcpd dns 8.8.8.8 1.1.1.1
      dhcpd domain corp.lab
      dhcpd lease 7200
      dhcpd option 150 ip 10.1.0.10
      dhcpd enable inside`)).toEqual([]);
    pc.dhcp = true;
    pc.renew();
    net.run();
    settle(net, 3);
    expect(pc.nic.ip).toEqual({ address: '10.0.0.50', prefix: 24 });
    expect(pc.dnsServer).toBe('8.8.8.8');
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    expect(show(fw, 'show dhcpd binding')).toContain('10.0.0.50');
    expect(show(fw, 'show dhcpd state')).toContain('Interface inside, Configured for DHCP SERVER');
    expect(runningConfig(fw)).not.toContain('ip dhcp pool');
    roundTrip(fw, new Firewall('FW'));
    expect(type(fw, 'dhcprelay enable inside')[0]).toContain('not both');
    expect(type(fw, ['no dhcpd enable inside', 'dhcprelay server 10.1.0.10 dmz', 'dhcprelay enable inside'])).toEqual([]);
    expect(fw.interfaceNamed('inside')!.helpers).toEqual(['10.1.0.10']);
    roundTrip(fw, new Firewall('FW'));
  });

  it('asks a RADIUS server who may log in, and starts them at # with auto-enable', () => {
    const { net, fw, srv } = site();
    const sh = new ServerShell(srv);
    for (const l of ['aaa client add 10.1.0.1 K3y', 'aaa user add an Pa55word 15', 'service start radius', 'systemctl start radius']) sh.execute(l);
    expect(type(fw, `
      username rescue password R3scue privilege 15
      crypto key generate rsa modulus 2048
      aaa-server RAD protocol radius
      aaa-server RAD (dmz) host 10.1.0.10
      key K3y
      authentication-port 1645
      ssh 10.0.0.0 255.255.255.0 inside
      aaa authentication ssh console RAD LOCAL
      aaa authentication enable console LOCAL`)).toEqual([]);
    settle(net, 2);
    const text = runningConfig(fw);
    expect(text).toContain('aaa-server RAD (dmz) host 10.1.0.10\n key K3y');
    expect(text).toContain('aaa authentication ssh console RAD LOCAL');
    expect(text).not.toMatch(/aaa new-model|_vty/);
    roundTrip(fw, new Firewall('FW'));
    expect(show(fw, 'show aaa-server')).toContain('Server Address:  10.1.0.10');
    expect(type(fw, 'no aaa-server RAD')[0]).toContain('is used by');
  });

  it('changes and drops log messages, and names what a set of them holds', () => {
    const { net, fw, pc } = site();
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    expect(type(fw, `
      logging enable
      logging buffered debugging
      no logging message 302020
      logging message 302021 level warnings
      logging list VPN level errors
      logging list VPN message 302021-302021
      logging host dmz 10.1.0.10 udp/514
      logging facility 20
      logging device-id hostname`)).toEqual([]);
    pings(net, pc, '203.0.113.1');
    fw.engine.clear();
    expect(show(fw, 'show logging')).not.toContain('302020');
    expect(show(fw, 'show logging message')).toMatch(/302020: disabled[\s\S]*302021: current-level warnings/);
    expect(runningConfig(fw)).toContain('logging host dmz 10.1.0.10 udp/514');
    roundTrip(fw, new Firewall('FW'));
  });

  it('sends some computers out by the second line with policy-route', () => {
    const { net, fw, pc, a, b } = site();
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    expect(type(fw, `
      access-list GUEST extended permit ip host 10.0.0.10 any
      route-map PBR permit 10
      match ip address GUEST
      set ip next-hop 198.51.100.1
      interface g0/1
      policy-route route-map PBR`)).toEqual([]);
    settle(net, 1);
    const seen = (r: Router) => r.iface('g0/0').counters.in;
    pings(net, pc, '8.8.8.8');
    const before = [seen(a), seen(b)];
    expect(pings(net, pc, '8.8.8.8')).toBe(true);
    expect(seen(b)).toBeGreaterThan(before[1]!);
    expect(seen(a)).toBe(before[0]);
    expect(show(fw, 'packet-tracer input inside tcp 10.0.0.10 1024 8.8.8.8 80')).toMatch(/PBR-LOOKUP[\s\S]*output-interface: backup/);
    expect(runningConfig(fw)).toContain(' policy-route route-map PBR');
    roundTrip(fw, new Firewall('FW'));
  });

  it('reads names, the prompt and the order firewalls write things in', () => {
    const { fw } = site();
    expect(type(fw, `
      names
      name 10.1.0.10 WEBSRV
      access-list OUT extended permit tcp any host WEBSRV eq www
      username lan password S3cret123 privilege 15
      enable password abc pbkdf2
      domain-name corp.lab
      passwd cisco
      mtu outside 1400
      timeout xlate 1:00:00
      timeout pat-xlate 0:01:00
      management-access inside
      prefix-list P permit 10.0.0.0/8 le 24
      route null0 10.9.0.0 255.255.0.0
      ntp server 10.1.0.10 source dmz prefer
      interface g0/1
      ospf cost 10
      ospf priority 0
      exit
      router ospf 1
      network 10.0.0.0 255.255.255.0 area 0
      passive-interface inside`)).toEqual([]);
    expect(show(fw, 'show access-list OUT')).toContain('host 10.1.0.10');
    expect(fw.mgmt.users.get('lan')).toMatchObject({ privilege: 15, password: 'S3cret123' });
    roundTrip(fw, new Firewall('FW'));
    const cli = new CliSession(fw, { loggedIn: true, privilege: 15 });
    cli.execute('configure terminal');
    cli.execute('prompt hostname state priority');
    expect(cli.prompt).toBe('FW(config)#');
    expect(cli.execute('clear configure access-list OUT')).toBe('');
    expect(runningConfig(fw)).not.toContain('access-list OUT');
  });
});
