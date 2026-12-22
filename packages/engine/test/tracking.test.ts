import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, IosDevice, Pc, Router, runningConfig, Server, Topology } from '../src';

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

/** PC - edge - two providers - both reach the server 8.8.8.8 (a loopback on each). */
function twoLines(edge: Router) {
  const net = new Topology();
  net.add(edge);
  const [a, b] = ['VNPT', 'FPT'].map((n) => net.add(new Router(n))) as [Router, Router];
  const pc = net.add(new Pc('PC1'));
  net.connect(pc.nic, edge.iface('g0/2'));
  net.connect(edge.iface('g0/0'), a.iface('g0/0'));
  net.connect(edge.iface('g0/1'), b.iface('g0/0'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  for (const [r, n] of [[a, 1], [b, 2]] as const) expect(run(r, `configure terminal
interface g0/0
ip address 203.0.${n}.1 255.255.255.0
no shutdown
interface Loopback0
ip address 8.8.8.8 255.255.255.255`)).toEqual([]);
  return { net, a, b, pc };
}
const loses = (r: Router, back = false) => run(r, `configure terminal\ninterface Loopback0\n${back ? 'no ' : ''}shutdown`);
const reaches = (net: Topology, pc: Pc) => {
  pc.ping('8.8.8.8', 1);
  net.run();
  const r = pc.ping('8.8.8.8', 2);
  net.run();
  return r.at(-1)!.success;
};

describe('tracking', () => {
  it('moves a firewall to the second provider when the first one is dead behind a live cable', () => {
    const f = new Firewall('FW1');
    const { net, a, b, pc } = twoLines(f);
    expect(run(f, `configure terminal
interface g0/0
nameif outside
security-level 0
ip address 203.0.1.2 255.255.255.0
no shutdown
interface g0/1
nameif backup
security-level 0
ip address 203.0.2.2 255.255.255.0
no shutdown
interface g0/2
nameif inside
security-level 100
ip address 10.0.0.1 255.255.255.0
no shutdown
exit
object network TRONG-1
subnet 10.0.0.0 255.255.255.0
nat (inside,outside) dynamic interface
object network TRONG-2
subnet 10.0.0.0 255.255.255.0
nat (inside,backup) dynamic interface
policy-map global_policy
class inspection_default
inspect icmp
exit
sla monitor 1
type echo protocol ipIcmpEcho 8.8.8.8 interface outside
frequency 10
sla monitor schedule 1 life forever start-time now
track 1 rtr 1 reachability
route outside 0.0.0.0 0.0.0.0 203.0.1.1 1 track 1
route backup 0.0.0.0 0.0.0.0 203.0.2.1 254`)).toEqual([]);
    net.converge();
    expect(f.gatewayOfLastResort()?.nextHop).toBe('203.0.1.1');
    expect(reaches(net, pc)).toBe(true);
    loses(a);
    net.advance(11_000);
    expect(f.iface('g0/0').isUp).toBe(true);
    expect(f.gatewayOfLastResort()?.nextHop).toBe('203.0.2.1');
    expect(show(f, 'show track')).toMatch(/Reachability is Down[\s\S]*Static IP Routing 0\.0\.0\.0\/0/);
    expect(reaches(net, pc)).toBe(true);
    // Back once the first line answers again.
    loses(a, true);
    net.advance(11_000);
    expect(f.gatewayOfLastResort()?.nextHop).toBe('203.0.1.1');
    void b;
    const text = runningConfig(f);
    const copy = new Firewall('X');
    new Topology().add(copy);
    IosDevice.applyConfig!(copy, text);
    expect(runningConfig(copy).replace(/\d+ bytes/, '')).toBe(text.replace(/\d+ bytes/, ''));
  });

  it('does the same on a router with ip sla', () => {
    const r = new Router('EDGE');
    const { net, a } = twoLines(r);
    expect(run(r, `configure terminal
interface g0/0
ip address 203.0.1.2 255.255.255.0
no shutdown
interface g0/1
ip address 203.0.2.2 255.255.255.0
no shutdown
exit
ip route 8.8.8.8 255.255.255.255 203.0.1.1
ip sla 1
icmp-echo 8.8.8.8 source-interface g0/0
ip sla schedule 1 life forever start-time now
track 1 ip sla 1 reachability
ip route 0.0.0.0 0.0.0.0 203.0.1.1 track 1
ip route 0.0.0.0 0.0.0.0 203.0.2.1 10`)).toEqual([]);
    net.converge();
    expect(r.gatewayOfLastResort()?.nextHop).toBe('203.0.1.1');
    expect(show(r, 'show ip sla statistics')).toMatch(/return code: OK/);
    loses(a);
    net.converge();
    expect(r.gatewayOfLastResort()?.nextHop).toBe('203.0.2.1');
    expect(r.log.some((l) => l.includes('%TRACK-6-STATE: 1 ip sla 1 reachability Up -> Down'))).toBe(true);
    expect(runningConfig(r)).toContain('ip route 0.0.0.0 0.0.0.0 203.0.1.1 track 1');
  });

  it('applies a rule only in its hours', () => {
    const net = new Topology();
    const r = net.add(new Router('R1'));
    const pc = net.add(new Pc('PC1'));
    const web = net.add(new Server('WEB'));
    net.connect(pc.nic, r.iface('g0/0'));
    net.connect(r.iface('g0/1'), web.nic);
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    web.configure('10.0.1.10', 24, '10.0.1.1');
    expect(run(r, `configure terminal
time-range GIO-LAM
periodic weekdays 8:00 to 17:30
exit
ip access-list extended LAN
deny tcp any any eq www time-range GIO-LAM
permit ip any any
interface g0/0
ip address 10.0.0.1 255.255.255.0
ip access-group LAN in
no shutdown
interface g0/1
ip address 10.0.1.1 255.255.255.0
no shutdown`)).toEqual([]);
    const at = (time: string) => {
      run(r, `clock set ${time}`);
      const c = pc.connect('10.0.1.10', 80);
      net.run();
      return c.status;
    };
    // 21 December 2026 is a Monday.
    expect(at('09:00:00 21 December 2026')).toBe('unreachable');
    expect(show(r, 'show time-range')).toMatch(/GIO-LAM \(active\)[\s\S]*periodic weekdays 8:00 to 17:30[\s\S]*used in: IP ACL entry/);
    expect(at('18:00:00 21 December 2026')).toBe('open');
    expect(at('09:00:00 20 December 2026')).toBe('open');
    expect(show(r, 'show access-lists')).toContain('time-range GIO-LAM');
  });
});
