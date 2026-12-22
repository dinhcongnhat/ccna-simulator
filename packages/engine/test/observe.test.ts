import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, Server, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** PC - R1 - switch - R2 - server. */
function net() {
  const t = new Topology();
  const [r1, r2] = [t.add(new Router('R1', 4)), t.add(new Router('R2', 4))];
  const sw = t.add(new Switch('SW', 8));
  const [pc, srv] = [t.add(new Pc('PC')), t.add(new Server('SRV'))];
  t.connect(r1.iface('g0/0'), sw.interfaces[0]!);
  t.connect(r2.iface('g0/0'), sw.interfaces[1]!);
  t.connect(r1.iface('g0/1'), pc.nic);
  t.connect(r2.iface('g0/1'), srv.nic);
  for (const [k, r] of [r1, r2].entries()) expect(type(r, ['interface g0/0', `ip address 10.0.0.${k + 1} 255.255.255.0`, 'no shutdown', 'interface g0/1', `ip address 10.0.${k + 1}.1 255.255.255.0`, 'no shutdown'])).toEqual([]);
  pc.configure('10.0.1.10', 24, '10.0.1.1');
  srv.configure('10.0.2.10', 24, '10.0.2.1');
  settle(t, 3, 1000);
  return { t, r1, r2, sw, pc, srv };
}
const ospf = ['router ospf 1', 'network 10.0.0.0 0.0.255.255 area 0'];

describe('BFD', () => {
  it('watches OSPF neighbors, and tells OSPF when the far router is gone behind a switch', () => {
    const { t, r1, r2, sw } = net();
    for (const r of [r1, r2]) expect(type(r, [...ospf, 'bfd all-interfaces', 'interface g0/0', 'bfd interval 300 min_rx 300 multiplier 3'])).toEqual([]);
    settle(t, 6, 1000);
    expect(show(r1, 'show bfd neighbors')).toMatch(/10\.0\.0\.2\s+\d+\/\d+\s+Up\s+Up\s+Gi0\/0/);
    expect(show(r1, 'show bfd neighbors details')).toMatch(/Registered protocols: OSPF/);
    type(sw, [`interface ${sw.interfaces[1]!.name}`, 'shutdown']);
    settle(t, 2, 1000);
    expect(r1.log.join('\n')).toMatch(/BFD_SESS_DOWN[\s\S]*Neighbor Down: BFD node down/);
    expect(show(r1, 'show ip ospf neighbor')).not.toMatch(/10\.0\.0\.2/);
    type(sw, ['no shutdown', `interface ${sw.interfaces[1]!.name}`, 'no shutdown']);
    settle(t, 6, 10_000);
    expect(show(r1, 'show bfd neighbors')).toMatch(/Up/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('takes a static route out when the next hop is silent', () => {
    const { t, r1, r2, sw } = net();
    expect(type(r1, ['interface g0/0', 'bfd interval 300 min_rx 300 multiplier 3', 'exit', 'ip route static bfd g0/0 10.0.0.2', 'ip route 10.0.2.0 255.255.255.0 g0/0 10.0.0.2'])).toEqual([]);
    settle(t, 3, 1000);
    expect(show(r1, 'show ip route')).not.toMatch(/10\.0\.2\.0/);
    type(r2, ['interface g0/0', 'bfd interval 300 min_rx 300 multiplier 3', 'exit', 'ip route static bfd g0/0 10.0.0.1']);
    settle(t, 4, 1000);
    expect(show(r1, 'show ip route')).toMatch(/10\.0\.2\.0/);
    type(sw, [`interface ${sw.interfaces[1]!.name}`, 'shutdown']);
    settle(t, 3, 1000);
    expect(show(r1, 'show ip route')).not.toMatch(/10\.0\.2\.0/);
  });
});

describe('NetFlow', () => {
  it('counts flows and sends them to a collector', () => {
    const { t, r1, r2, pc, srv } = net();
    type(r1, ospf);
    type(r2, ospf);
    settle(t, 6, 1000);
    expect(type(r1, ['interface g0/1', 'ip flow ingress', 'exit', 'ip flow-export destination 10.0.2.10 2055', 'ip flow-export source g0/1', 'ip flow-export version 9', 'ip flow-top-talkers', 'top 5', 'sort-by bytes'])).toEqual([]);
    expect(pings(t, pc, '10.0.2.10') || pings(t, pc, '10.0.2.10')).toBe(true);
    expect(show(r1, 'show ip cache flow')).toMatch(/Gi0\/1\s+10\.0\.1\.10\s+Gi0\/0\s+10\.0\.2\.10\s+01 0000 0800/);
    expect(show(r1, 'show ip flow top-talkers')).toMatch(/10\.0\.1\.10/);
    settle(t, 4, 10_000);
    expect(show(r1, 'show ip cache flow')).not.toMatch(/10\.0\.2\.10/);
    expect(srv.netflowLog.some((f) => f.src === '10.0.1.10' && f.dst === '10.0.2.10' && f.packets > 0)).toBe(true);
    expect(show(r1, 'show ip flow export')).toMatch(/[1-9]\d* flows exported/);
  });

  it('uses a record of its own', () => {
    const { t, r1, r2, pc } = net();
    type(r1, ospf);
    type(r2, ospf);
    settle(t, 6, 1000);
    expect(type(r1, ['flow record FR', 'match ipv4 source address', 'match ipv4 destination address', 'collect counter bytes long', 'collect counter packets', 'flow exporter FE', 'destination 10.0.2.10', 'transport udp 2055', 'flow monitor FM', 'record FR', 'exporter FE', 'cache timeout active 60', 'interface g0/1', 'ip flow monitor FM input'])).toEqual([]);
    pings(t, pc, '10.0.2.10');
    expect(show(r1, 'show flow monitor FM cache')).toMatch(/IPV4 SOURCE ADDRESS:\s+10\.0\.1\.10[\s\S]*counter packets:\s+\d/);
    roundTrip(r1, new Router('R1', 4));
  });
});

describe('control plane policing', () => {
  it('limits pings to the router but not through it', () => {
    const { t, r1, r2, pc } = net();
    type(r1, ospf);
    type(r2, ospf);
    settle(t, 6, 1000);
    expect(type(r1, ['access-list 120 permit icmp any any', 'class-map match-all ICMP', 'match access-group 120', 'policy-map COPP', 'class ICMP', 'police 8000 conform-action transmit exceed-action drop', 'control-plane', 'service-policy input COPP'])).toEqual([]);
    pings(t, pc, '10.0.2.10');
    const burst = pc.pingAny('10.0.1.1', 5, { size: 1400 } as never);
    t.run();
    void burst;
    expect(show(r1, 'show policy-map control-plane')).toMatch(/Control Plane[\s\S]*Service-policy input: COPP[\s\S]*conformed [1-9]/);
    expect(pings(t, pc, '10.0.2.10')).toBe(true);
    roundTrip(r1, new Router('R1', 4));
  });
});

describe('capture on the router', () => {
  it('keeps what matches between start and stop', () => {
    const { t, r1, pc } = net();
    const cli = new CliSession(r1, { loggedIn: true, privilege: 15 });
    for (const l of ['monitor capture CAP interface g0/1 both', 'monitor capture CAP match ipv4 protocol icmp any any', 'monitor capture CAP buffer size 5']) expect(cli.execute(l)).toBe('');
    expect(cli.execute('monitor capture CAP start')).toMatch(/Started/);
    pings(t, pc, '10.0.1.1');
    cli.execute('monitor capture CAP stop');
    expect(cli.execute('show monitor capture CAP buffer brief')).toMatch(/10\.0\.1\.10\s+->\s+10\.0\.1\.1\s.*ICMP/);
    expect(cli.execute('show monitor capture CAP buffer brief')).not.toMatch(/ARP/);
    expect(cli.execute('show monitor capture CAP')).toMatch(/Status : Inactive[\s\S]*Packets captured: [1-9]/);
  });
});

describe('EEM and kron', () => {
  it('brings an interface back when it is shut', () => {
    const { t, r1 } = net();
    expect(type(r1, ['interface loopback 9', 'ip address 9.9.9.9 255.255.255.255', 'event manager applet GUARD', 'event syslog pattern "Interface Loopback9, changed state to administratively down"', 'action 1.0 syslog msg "putting it back"', 'action 2.0 cli command "enable"', 'action 3.0 cli command "configure terminal"', 'action 4.0 cli command "interface loopback 9"', 'action 5.0 cli command "no shutdown"'])).toEqual([]);
    type(r1, ['interface loopback 9', 'shutdown']);
    expect(r1.iface('loopback 9').adminUp).toBe(false);
    t.advance(1000);
    expect(r1.iface('loopback 9').adminUp).toBe(true);
    expect(r1.log.join('\n')).toMatch(/HA_EM-6-LOG: GUARD: putting it back/);
    expect(show(r1, 'show event manager history events')).toMatch(/GUARD/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('stops a command, follows a track object, and runs on a timer', () => {
    const { t, r1, r2 } = net();
    type(r1, [
      'event manager applet NORELOAD', 'event cli pattern "^reload" sync yes', 'action 1 syslog msg "no reload today"', 'action 2 set _exit_status "0"',
      'track 1 interface g0/0 line-protocol',
      'event manager applet LINK', 'event track 1 state down', 'action 1 syslog priority critical msg "uplink $_track_state"',
      'event manager applet TICK', 'event timer watchdog time 60', 'action 1 increment n', 'action 2 if $n eq 1', 'action 3 syslog msg "tick"', 'action 4 else', 'action 5 syslog msg "wrong"', 'action 6 end',
    ]);
    expect(show(r1, 'reload')).toMatch(/no reload today/);
    type(r1, ['interface g0/0', 'shutdown']);
    settle(t, 7, 10_000);
    const log = r1.log.join('\n');
    expect(log).toMatch(/HA_EM-2-LOG: LINK: uplink down/);
    expect(log).toMatch(/TICK: tick/);
    expect(log).not.toMatch(/wrong/);
    void r2;
  });

  it('saves the configuration every hour', () => {
    const { t, r1 } = net();
    expect(type(r1, ['kron policy-list SAVE', 'cli write memory', 'kron occurrence HOURLY in 1:00 recurring', 'policy-list SAVE'])).toEqual([]);
    expect(show(r1, 'show kron schedule')).toMatch(/HOURLY inactive, will run again in 0 days 01:00/);
    expect(r1.startupConfig).toBeUndefined();
    for (let k = 0; k < 7; k++) t.advance(600_000);
    expect(r1.startupConfig).toMatch(/hostname R1/);
    expect(show(r1, 'show kron schedule')).toMatch(/00:5\d/);
    roundTrip(r1, new Router('R1', 4));
  });
});
