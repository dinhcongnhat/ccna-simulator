import { describe, expect, it } from 'vitest';
import { Firewall, Pc, PcShell, Server, Topology, runningConfig } from '../src';
import { pings, roundTrip, settle, show, type } from './kit';

/** A company firewall: staff inside, a web server on the Internet side. */
function office() {
  const net = new Topology();
  const fw = net.add(new Firewall('FW'));
  const [pc, pc2] = [net.add(new Pc('PC1')), net.add(new Pc('PC2'))];
  const web = net.add(new Server('WEB'));
  net.connect(pc.nic, fw.iface('g0/1'));
  net.connect(web.nic, fw.iface('g0/0'));
  net.connect(pc2.nic, fw.iface('g0/2'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  pc2.configure('10.9.0.10', 24, '10.9.0.1');
  web.configure('203.0.113.10', 24, '203.0.113.1');
  web.httpEnabled = true;
  expect(type(fw, `
    interface g0/0
    nameif outside
    ip address 203.0.113.1 255.255.255.0
    no shutdown
    interface g0/1
    nameif inside
    ip address 10.0.0.1 255.255.255.0
    no shutdown
    interface g0/2
    nameif dmz
    security-level 50
    ip address 10.9.0.1 255.255.255.0
    no shutdown
    policy-map global_policy
    class inspection_default
    inspect icmp`)).toEqual([]);
  settle(net, 2);
  pings(net, pc, '203.0.113.10');
  return { net, fw, pc, pc2, web };
}
const open = (net: Topology, pc: Pc, ip: string, port = 80) => {
  const c = pc.connect(ip, port);
  net.run();
  return c.status;
};

describe('firewall captures', () => {
  it('keeps what a match asks for, both ways, and what the policy drops', () => {
    const { net, fw, pc, pc2 } = office();
    expect(show(fw, 'capture CAP interface inside match icmp host 10.0.0.10 any')).toBe('');
    expect(show(fw, 'capture ASP type asp-drop all')).toBe('');
    pings(net, pc, '203.0.113.10');
    open(net, pc, '203.0.113.10');
    const text = show(fw, 'show capture CAP');
    expect(text).toMatch(/^6 packets captured/);
    expect(text).toContain('10.0.0.10 > 203.0.113.10 icmp: echo request');
    expect(text).toContain('203.0.113.10 > 10.0.0.10 icmp: echo reply');
    expect(text).not.toContain('.80:');
    expect(show(fw, 'show capture CAP detail')).toMatch(/0x0800 Length/);
    pings(net, pc2, '10.0.0.10');
    expect(show(fw, 'show capture ASP')).toMatch(/10\.9\.0\.10 > 10\.0\.0\.10 icmp: echo request Drop-reason: \(level-drop\)|Drop-reason/);
    expect(show(fw, 'clear capture CAP')).toBe('');
    expect(show(fw, 'show capture CAP')).toMatch(/^0 packets captured/);
    show(fw, 'no capture CAP');
    expect(show(fw, 'show capture')).not.toContain('CAP');
    expect(show(fw, 'show capture CAP')).toContain('does not exist');
  });

  it('drops spoofed sources with ip verify reverse-path', () => {
    const { net, fw } = office();
    expect(type(fw, ['ip verify reverse-path interface outside', 'access-list IN extended permit ip any any', 'access-group IN in interface outside'])).toEqual([]);
    fw.engine.process(fw.interfaceNamed('outside')!, { kind: 'icmp', type: 'echo-request', src: '10.0.0.77', dst: '10.0.0.10', ttl: 64, id: 1, seq: 0 });
    net.run();
    expect(show(fw, 'show asp drop')).toContain('rpf-violated');
    expect(show(fw, 'show logging')).toContain('%FW-1-106021');
  });
});

describe('modular policy', () => {
  it('limits connections of a class on one interface', () => {
    const { net, fw, pc } = office();
    expect(type(fw, `
      access-list WEB extended permit tcp any any eq www
      class-map WEB
      match access-list WEB
      policy-map INSIDE
      class WEB
      set connection per-client-max 2
      exit
      exit
      service-policy INSIDE interface inside`)).toEqual([]);
    expect([1, 2, 3].map(() => open(net, pc, '203.0.113.10'))).toEqual(['open', 'open', expect.not.stringMatching(/^open$/)]);
    expect(show(fw, 'show service-policy interface inside')).toMatch(/Class-map: WEB[\s\S]*per-client-max 2/);
    expect(show(fw, 'show logging')).toContain('%FW-3-201011');
  });

  it('blocks a web page by a pattern in its address', () => {
    const { net, fw, pc, web } = office();
    web.files.set('ok.html', 'fine');
    expect(type(fw, `
      regex BAD "games"
      class-map type inspect http match-any PLAY
      match request uri regex BAD
      policy-map type inspect http HM
      class PLAY
      reset log
      exit
      exit
      class-map HTTP
      match port tcp eq 80
      policy-map INSIDE
      class HTTP
      inspect http HM
      exit
      exit
      service-policy INSIDE interface inside`)).toEqual([]);
    const get = (path: string) => new PcShell(pc).execute(`curl http://203.0.113.10/${path}`);
    get('ok.html');
    expect(fw.engine.drops.get('inspect-http') ?? 0).toBe(0);
    get('games/1');
    expect(fw.engine.drops.get('inspect-http')).toBeGreaterThan(0);
  });

  it('refuses to delete what is in use and prints everything back', () => {
    const { fw } = office();
    expect(type(fw, `
      regex BAD "a.*b"
      class-map type regex match-any RX
      match regex BAD
      class-map type inspect http match-all HC
      match request header host regex class RX
      match not request method get
      policy-map type inspect http HM
      parameters
      exit
      match request uri regex BAD
      drop-connection log
      class HC
      reset
      exit
      policy-map type inspect dns DM
      parameters
      message-length maximum 512
      exit
      class-map VOICE
      match dscp ef
      class-map RDP
      match port tcp range 3389 3390
      policy-map OUT
      description line to the Internet
      class VOICE
      priority
      class RDP
      police output 1000000 31250
      set connection timeout idle 0:10:00
      set connection advanced-options tcp-state-bypass
      class class-default
      police input 8000000
      exit
      exit
      service-policy OUT interface outside`)).toEqual([]);
    expect(type(fw, ['no class-map RDP', 'no policy-map OUT', 'no regex BAD'])).toHaveLength(3);
    roundTrip(fw, new Firewall('FW'));
  });
});

describe('NAT and objects of a firewall', () => {
  it('keeps the three sections apart', () => {
    const { net, fw, pc } = office();
    expect(type(fw, `
      object network IN
      subnet 10.0.0.0 255.255.255.0
      object network PC1
      host 10.0.0.10
      object network POOL
      range 203.0.113.50 203.0.113.51
      object network FIVE
      host 203.0.113.5
      exit
      nat (inside,outside) after-auto source dynamic IN interface
      object network PC1
      nat (inside,outside) static FIVE
      exit
      nat (inside,outside) source dynamic IN pat-pool POOL round-robin inactive`)).toEqual([]);
    open(net, pc, '203.0.113.10');
    expect([...fw.engine.conns.values()].at(-1)!.mappedSrc).toBe('203.0.113.5');
    expect(show(fw, 'show nat')).toMatch(/Section 1[\s\S]*Section 2[\s\S]*Section 3/);
    expect(show(fw, 'show nat detail')).toContain('Source - Origin: 10.0.0.10');
    roundTrip(fw, new Firewall('FW'));
  });

  it('knows protocol and ICMP groups, names in rules and rules for itself', () => {
    const { net, fw, pc } = office();
    expect(type(fw, `
      object-group protocol TU
      protocol-object tcp
      protocol-object udp
      object-group icmp-type PINGS
      icmp-object echo
      icmp-object echo-reply
      object network SITE
      fqdn v4 www.example.com
      exit
      access-list A extended permit object-group TU any any
      access-list A extended deny icmp any any object-group PINGS log
      access-list A extended permit ip any object SITE
      access-group A in interface inside
      access-list ME extended deny tcp any any eq ssh
      access-list ME extended permit ip any any
      access-group ME in interface outside control-plane`)).toEqual([]);
    expect(pings(net, pc, '203.0.113.10')).toBe(false);
    expect(open(net, pc, '203.0.113.10')).toBe('open');
    expect(type(fw, 'access-list A rename LAN')).toEqual([]);
    expect(runningConfig(fw)).toContain('access-group LAN in interface inside');
    roundTrip(fw, new Firewall('FW'));
  });
});

describe('firewall operations', () => {
  it('shows interfaces, connections and hosts the way operators ask', () => {
    const { net, fw, pc } = office();
    open(net, pc, '203.0.113.10');
    expect(show(fw, 'show interface inside')).toMatch(/Interface GigabitEthernet0\/1 "inside", is up, line protocol is up[\s\S]*Traffic Statistics for "inside"/);
    expect(show(fw, 'show ip address')).toMatch(/GigabitEthernet0\/1\s+inside\s+10\.0\.0\.1/);
    expect(show(fw, 'show conn detail')).toMatch(/TCP outside:203\.0\.113\.10\/80 inside:10\.0\.0\.10\/\d+,\n\s+state up/);
    expect(show(fw, 'show conn protocol udp').split('\n')).toHaveLength(1);
    expect(show(fw, 'show conn port 80')).toContain('203.0.113.10:80');
    expect(show(fw, 'show local-host 10.0.0.10')).toContain('TCP flow count/limit = 1/unlimited');
    expect(show(fw, 'show route connected')).toContain('inside');
    expect(show(fw, 'ping tcp 203.0.113.10 80')).toContain('100 percent');
    expect(show(fw, 'ping inside 10.0.0.10')).toMatch(/100 percent|80 percent/);
    for (const l of ['show cpu', 'show memory', 'show perfmon', 'show blocks', 'show resource usage', 'show traffic', 'show module', 'show curpriv', 'show asp table classify', 'show asp table socket', 'show nat pool', 'show uptime', 'show failover state', 'show xlate count', 'show ospf', 'show prefix-list', 'show service-policy flow tcp host 10.0.0.10 host 203.0.113.10 eq 80']) expect(`${l}: ${show(fw, l)}`).not.toMatch(/\^|Ambiguous|Incomplete/);
    expect(show(fw, 'clear conn port 80')).toBe('1 connection(s) deleted.');
  });
});
