import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, Pc, PcShell, Router, Server, ServerShell, Switch, Topology } from '../src';
import { ios } from './helpers';

/** Two routers in OSPF, two switches with a bundle and a spare link, one DHCP client and one static PC. */
function office() {
  const net = new Topology();
  const r1 = net.add(new Router('R1'));
  const r2 = net.add(new Router('R2'));
  const sw1 = net.add(new Switch('SW1'));
  const sw2 = net.add(new Switch('SW2'));
  const pc1 = net.add(new Pc('PC1'));
  const pc2 = net.add(new Pc('PC2'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r1.iface('g0/0'), sw1.iface('g0/1'));
  net.connect(pc1.nic, sw1.iface('g0/5'));
  net.connect(pc2.nic, r2.iface('g0/0'));
  for (const p of ['g0/6', 'g0/7', 'g0/8']) net.connect(sw1.iface(p), sw2.iface(p));
  for (const sw of [sw1, sw2]) ios(sw, 'conf t\nint range g0/6 - 7\nchannel-group 1 mode active\nend');
  const ospf = 'router ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0\nend';
  ios(r1, `conf t\nip dhcp pool A\nnetwork 192.168.1.0 255.255.255.0\ndefault-router 192.168.1.1\nint g0/1\nip address 10.0.0.1 255.255.255.0\nno shut\nint g0/0\nip address 192.168.1.1 255.255.255.0\nno shut\n${ospf}`);
  ios(r2, `conf t\nint g0/1\nip address 10.0.0.2 255.255.255.0\nno shut\nint g0/0\nip address 192.168.2.1 255.255.255.0\nno shut\n${ospf}`);
  net.converge();
  pc2.configure('192.168.2.10', 24, '192.168.2.1');
  const shell = new PcShell(pc1);
  shell.execute('ipconfig /renew');
  shell.execute('ping 192.168.2.10');
  return { net, r1, r2, sw1, sw2, pc1, pc2, shell };
}

let l: ReturnType<typeof office>;
beforeEach(() => {
  l = office();
});

/** The number after a label, for comparing output with engine state. */
const num = (out: string, re: RegExp) => Number(re.exec(out)?.[1]);

/** Background hellos keep counters moving, so a printed counter lies between its value before and after the command. */
function printed(run: () => string, re: RegExp, counter: () => number): void {
  const before = counter();
  const shown = num(run(), re);
  expect(before).toBeGreaterThan(0);
  expect(shown).toBeGreaterThanOrEqual(before);
  expect(shown).toBeLessThanOrEqual(counter());
}

describe('router verification commands', () => {
  it('explains the route used for one address', () => {
    const out = ios(l.r1, 'show ip route 192.168.2.10');
    expect(out).toContain('Routing entry for 192.168.2.0/24\n  Known via "ospf 1", distance 110, metric 2');
    expect(out).toMatch(/\* 10\.0\.0\.2, from 10\.0\.0\.2, 00:00:\d\d ago, via GigabitEthernet0\/1/);
    expect(ios(l.r1, 'show ip route 192.168.1.77')).toContain('* directly connected, via GigabitEthernet0/0');
    const cli = new CliSession(l.r1, { loggedIn: true });
    expect(cli.execute('show ip route 10.9.9.9')).toBe('% Subnet not in table');
    expect(cli.execute('show ip route 8.8.8.8')).toBe('% Network not in table');
  });

  it('counts routes by source and lists the forwarding table', () => {
    expect(ios(l.r1, 'show ip route summary')).toMatch(/ospf\s+1\s+0\nTotal\s+2\s+3/);
    const cef = ios(l.r1, 'show ip cef');
    expect(cef).toMatch(/0\.0\.0\.0\/0\s+no route/);
    expect(cef).toMatch(/192\.168\.2\.0\/24\s+10\.0\.0\.2\s+GigabitEthernet0\/1/);
    expect(cef).toMatch(/192\.168\.1\.255\/32\s+receive/);
    expect(ios(l.r1, 'show adjacency')).toContain('10.0.0.2(');
  });

  it('counts the packets a router really handled', () => {
    const before = { ...l.r1.ipStats };
    l.shell.execute('ping -n 3 192.168.2.10');
    l.shell.execute('ping -n 2 192.168.1.1');
    expect(l.r1.ipStats.forwarded - before.forwarded).toBe(6);
    expect(l.r1.ipStats.delivered - before.delivered).toBeGreaterThanOrEqual(2);
    const out = ios(l.r1, 'show ip traffic');
    printed(() => ios(l.r1, 'show ip traffic'), /Rcvd: {2}(\d+) total/, () => l.r1.ipStats.received);
    expect(num(out, /(\d+) forwarded/)).toBe(l.r1.ipStats.forwarded);
    expect(out).toMatch(/Rcvd: 0 unreachable, 2 echo, 0 echo reply/);
    l.shell.execute('ping -n 1 172.16.0.1');
    expect(l.r1.ipStats.noRoute).toBe(1);
  });

  it('shows and clears per-port counters', () => {
    const port = l.r1.iface('g0/0');
    printed(() => ios(l.r1, 'show interfaces counters'), /Gi0\/0\s+(\d+)\s/, () => port.counters.inBytes);
    expect(ios(l.r1, 'show interfaces counters errors')).toMatch(/Gi0\/0\s+0\s+0/);
    const cli = new CliSession(l.r1, { loggedIn: true });
    cli.execute('enable');
    expect(cli.execute('clear counters g0/0')).toBe('');
    cli.execute('');
    expect(port.counters.in).toBeLessThan(5);
    expect(l.r1.iface('g0/1').counters.in).toBeGreaterThan(0);
  });

  it('reports the interface settings that are in force', () => {
    ios(l.r1, 'conf t\nint g0/0\nip access-group 10 in\nip helper-address 10.0.0.9\nend');
    const out = ios(l.r1, 'show ip interface g0/0');
    expect(out).toContain('Inbound  access list is 10');
    expect(out).toContain('Helper address is 10.0.0.9');
    expect(ios(l.r1, 'show ip interface')).toContain('GigabitEthernet0/2 is administratively down, line protocol is down');
  });

  it('clears the ARP cache and relearns', () => {
    expect(l.r1.arpTable.size).toBeGreaterThan(0);
    ios(l.r1, 'clear arp-cache');
    expect(l.r1.arpTable.size).toBe(0);
    expect(l.shell.execute('ping 192.168.2.10')).toContain('Received = ');
    expect(l.r1.arpTable.has('10.0.0.2')).toBe(true);
  });

  it('details OSPF neighbors, their dead timer and the link state database', () => {
    const n = [...l.r1.ospf.values()][0]!.neighbors()[0]!.n;
    const out = ios(l.r1, 'show ip ospf neighbor detail');
    expect(out).toContain(`State is FULL, ${n.stateChanges} state changes`);
    const dead = () => num(ios(l.r1, 'show ip ospf neighbor'), /00:00:(\d\d)/);
    const at = dead();
    l.net.advance(3000);
    expect((at - dead() + 10) % 10).toBe(3);
    const db = ios(l.r1, 'show ip ospf database router');
    expect(db).toMatch(/LS Seq Number: 8000[0-9A-F]{4}\n/);
    expect(db).toContain('(Link ID) Network/subnet number: 192.168.2.0');
    expect(ios(l.r1, 'show ip ospf database network')).toContain('Attached Router: 192.168.2.1');
  });

  it('counts DHCP messages', () => {
    const s = l.r1.dhcpServer;
    const out = ios(l.r1, 'show ip dhcp server statistics');
    expect(num(out, /DHCPREQUEST\s+(\d+)/)).toBe(s.received.get('request'));
    expect(num(out, /DHCPACK\s+(\d+)/)).toBe(s.sent.get('ack'));
    expect(num(out, /Automatic bindings\s+(\d+)/)).toBe(1);
  });

  it('agrees with dir about flash and collects everything for tech-support', () => {
    const total = /(\d+) bytes total \((\d+) bytes free\)/.exec(ios(l.r1, 'dir'))!;
    expect(ios(l.r1, 'show file systems')).toMatch(new RegExp(`\\*\\s+${total[1]}\\s+${total[2]}\\s+disk`));
    const tech = ios(l.r1, 'show tech-support');
    for (const part of ['show running-config', 'show ip route', 'show logging']) expect(tech).toContain(`------------------ ${part} ------------------`);
  });
});

describe('switch verification commands', () => {
  it('forms a bundle next to a parallel link without a broadcast storm', () => {
    expect(l.pc1.nic.counters.in).toBeLessThan(300);
  });

  it('shows root, blocked ports and one port of the spanning tree', () => {
    const blocked = [l.sw1, l.sw2].find((s) => s.stp.blockedVlans(s.iface('g0/8')).length)!;
    const root = blocked === l.sw1 ? l.sw2 : l.sw1;
    expect(ios(blocked, 'show spanning-tree blockedports')).toMatch(/VLAN0001\s+Gi0\/8\n\nNumber of blocked ports \(segments\) in the system : 1/);
    expect(ios(blocked, 'show spanning-tree root')).toContain(`32769 ${root.stp.bridgeId(1).mac}`);
    expect(ios(root, 'show spanning-tree detail')).toContain('We are the root of the spanning tree');
    expect(ios(blocked, 'show spanning-tree interface g0/8')).toMatch(/VLAN0001\s+Altn BLK/);
  });

  it('shows the bundle and its partner', () => {
    expect(ios(l.sw1, 'show etherchannel detail')).toMatch(/Port state {4}= Up Bndl/);
    expect(ios(l.sw1, 'show etherchannel port-channel')).toContain('Port-channel: Po1');
    expect(ios(l.sw1, 'show lacp neighbor')).toMatch(new RegExp(`Gi0/6\\s+SA\\s+${l.sw2.stp.bridgeId(1).mac}\\s+Gi0/6`));
  });

  it('forgets learned addresses on request', () => {
    const known = () => l.sw1.macTable.some((e) => e.mac === l.pc1.nic.mac);
    expect(known()).toBe(true);
    ios(l.sw1, 'clear mac address-table dynamic');
    expect(known()).toBe(false);
  });
});

describe('host commands', () => {
  it('has a show group that reads the live host', () => {
    const { shell, pc1 } = l;
    expect(shell.execute('show ?')).toContain('OneNetLab utility');
    expect(shell.execute('show arp')).toMatch(/192\.168\.1\.1\s+0\s+[0-9a-f.]{14}\s+ARPA\s+Ethernet0/);
    expect(shell.execute('show ip')).toContain(`${pc1.nic.ip!.address}/24 (255.255.255.0)`);
    expect(shell.execute('sh ip ro')).toMatch(/0\.0\.0\.0\/0\s+192\.168\.1\.1/);
    expect(shell.execute('show dhcp')).toMatch(/Server\s+: 192\.168\.1\.1/);
    printed(() => shell.execute('show interfaces'), /(\d+) packets input/, () => pc1.nic.counters.in);
    expect(shell.execute('show history')).toContain('  ping 192.168.2.10');
    expect(shell.execute('show i')).toContain('% Ambiguous command');
    expect(shell.execute('show vlan')).toContain('% Unknown topic "vlan"');
    expect(shell.execute('show wifi')).toContain('% Unknown topic');
  });

  it('adds, uses and deletes a route', () => {
    const { shell, r1, pc1 } = l;
    pc1.configure('192.168.1.50', 24);
    expect(shell.execute('ping -n 1 10.0.0.1')).not.toContain('Reply from 10.0.0.1');
    expect(shell.execute('route add 10.0.0.0 mask 255.255.255.0 192.168.1.1')).toBe(' OK!');
    expect(shell.execute('ping -n 2 10.0.0.1')).toContain('Reply from 10.0.0.1');
    expect(shell.execute('route print')).toMatch(/10\.0\.0\.0\s+255\.255\.255\.0\s+192\.168\.1\.1/);
    expect(shell.execute('route delete 10.0.0.0')).toBe(' OK!');
    expect(shell.execute('ping -n 1 10.0.0.1')).not.toContain('Reply from 10.0.0.1');
    expect(shell.execute('route add 10.0.0.1 mask 255.0.0.0 192.168.1.1')).toContain('The route addition failed');
    expect(shell.execute('route add 10.0.0.0 mask 255.0.0.0 172.16.0.1')).toContain('does not lie on the same network');
    expect(r1.hostRoutes).toEqual([]);
  });

  it('keeps a static ARP entry until it is deleted', () => {
    const { shell } = l;
    shell.execute('arp -s 192.168.1.1 00-00-00-00-00-01');
    expect(shell.execute('arp -a')).toMatch(/192\.168\.1\.1\s+00-00-00-00-00-01\s+static/);
    expect(shell.execute('ping -n 1 192.168.1.1')).toContain('Request timed out');
    shell.execute('arp -d 192.168.1.1');
    expect(shell.execute('ping -n 2 192.168.1.1')).toContain('Reply from 192.168.1.1');
  });

  it('prints statistics from its counters', () => {
    const { shell, pc1 } = l;
    printed(() => shell.execute('netstat -e'), /Bytes\s+(\d+)/, () => pc1.nic.counters.inBytes);
    const s = shell.execute('netstat -s');
    expect(num(s, /Echos\s+\d+\s+(\d+)/)).toBe(4);
    expect(num(s, /Echo Replies\s+(\d+)/)).toBe(pc1.ipStats.icmpIn['echo-reply']);
    expect(shell.execute('getmac /v')).toContain('Connection Name');
    expect(shell.execute('systeminfo')).toMatch(/Host Name:\s+PC1/);
    expect(shell.execute('netsh interface ip show config')).toContain('Configuration for interface "Ethernet0"');
  });

  it('answers Linux commands on a server', () => {
    const net = new Topology();
    const srv = net.add(new Server('SRV1'));
    const r = net.add(new Router('R1'));
    net.connect(srv.nic, r.iface('g0/0'));
    srv.configure('10.1.1.10', 24, '10.1.1.1');
    ios(r, 'conf t\nint g0/0\nip address 10.1.1.1 255.255.255.0\nno shut\nlogging host 10.1.1.10\nend');
    ios(r, 'ping 10.1.1.10');
    net.converge();
    const sh = new ServerShell(srv);
    expect(sh.execute('ip addr')).toContain('inet 10.1.1.10/24');
    expect(sh.execute('ip route')).toContain('default via 10.1.1.1 dev eth0');
    expect(sh.execute('ip neigh')).toMatch(/10\.1\.1\.1 dev eth0 lladdr ([0-9a-f]{2}:){5}[0-9a-f]{2} REACHABLE/);
    expect(sh.execute('show version')).toContain('OneNetLab Server');
    ios(r, 'conf t\nint loopback0\nend');
    net.converge();
    expect(sh.execute('journalctl')).toContain('%SYS-5-CONFIG_I');
  });
});
