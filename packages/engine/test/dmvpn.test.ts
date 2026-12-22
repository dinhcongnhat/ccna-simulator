import { describe, expect, it } from 'vitest';
import { Pc, Router, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

/** A hub and two spokes behind an Internet router, each with a LAN. */
function cloud(o: { ipsec?: boolean; phase3?: boolean; routing?: string[] } = {}) {
  const t = new Topology();
  const net = t.add(new Router('INET', 6));
  const sites = ['HUB', 'S1', 'S2'].map((name, k) => {
    const r = t.add(new Router(name, 4));
    const pc = t.add(new Pc(`PC${k}`));
    t.connect(r.iface('g0/0'), net.iface(`g0/${k}`));
    t.connect(r.iface('g0/1'), pc.nic);
    expect(type(net, [`interface g0/${k}`, `ip address 203.0.${k}.1 255.255.255.0`, 'no shutdown'])).toEqual([]);
    expect(type(r, [
      'interface g0/0', `ip address 203.0.${k}.2 255.255.255.0`, 'no shutdown',
      'interface g0/1', `ip address 192.168.${k}.1 255.255.255.0`, 'no shutdown', 'exit',
      `ip route 0.0.0.0 0.0.0.0 203.0.${k}.1`,
      ...(o.ipsec ? ['crypto isakmp policy 10', 'encryption aes 256', 'hash sha256', 'authentication pre-share', 'group 14', 'exit', 'crypto isakmp key DmKey address 0.0.0.0', 'crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac', 'mode transport', 'exit', 'crypto ipsec profile DM', 'set transform-set TS', 'exit'] : []),
      'interface tunnel 0', `ip address 10.0.0.${k + 1} 255.255.255.0`, 'tunnel source g0/0', 'tunnel mode gre multipoint', 'ip nhrp network-id 1', 'ip nhrp authentication dmpass', 'ip nhrp holdtime 300',
      ...(k === 0 ? ['ip nhrp map multicast dynamic', ...(o.phase3 ? ['ip nhrp redirect'] : [])] : ['ip nhrp nhs 10.0.0.1 nbma 203.0.0.2 multicast', ...(o.phase3 ? ['ip nhrp shortcut'] : [])]),
      ...(o.ipsec ? ['tunnel protection ipsec profile DM'] : []),
      ...(o.routing ?? []),
      ...(k === 0 && !o.phase3 ? ['no ip split-horizon eigrp 100', 'no ip next-hop-self eigrp 100'] : []),
      ...(k === 0 && o.phase3 ? ['ip summary-address eigrp 100 192.168.0.0 255.255.0.0'] : []),
      'exit', 'router eigrp 100', 'network 10.0.0.0 0.0.0.255', `network 192.168.${k}.0 0.0.0.255`, 'no auto-summary',
    ])).toEqual([]);
    pc.configure(`192.168.${k}.10`, 24, `192.168.${k}.1`);
    return { r, pc };
  });
  settle(t, 14, 1000);
  return { t, net, hub: sites[0]!, s1: sites[1]!, s2: sites[2]! };
}

describe('DMVPN', () => {
  it('phase 2: spokes register, learn each other through the hub and then talk directly', () => {
    const { t, hub, s1, s2 } = cloud();
    expect(show(hub.r, 'show ip nhrp')).toMatch(/10\.0\.0\.2\/32[\s\S]*registered nhop[\s\S]*203\.0\.1\.2[\s\S]*10\.0\.0\.3\/32/);
    expect(show(hub.r, 'show ip eigrp neighbors')).toMatch(/10\.0\.0\.2[\s\S]*10\.0\.0\.3/);
    expect(show(s1.r, 'show ip route')).toMatch(/192\.168\.2\.0.* via 10\.0\.0\.3/);
    pings(t, s1.pc, '192.168.2.10');
    settle(t, 2, 1000);
    expect(pings(t, s1.pc, '192.168.2.10')).toBe(true);
    expect(show(s1.r, 'show dmvpn')).toMatch(/203\.0\.2\.2\s+10\.0\.0\.3\s+UP\s+\S+\s+D/);
    const before = hub.r.iface('tunnel0').counters.in;
    expect(pings(t, s1.pc, '192.168.2.10')).toBe(true);
    // Nothing of the ping passes the hub any more.
    expect(hub.r.iface('tunnel0').counters.in - before).toBeLessThan(3);
    void s2;
  });

  it('phase 3 with IPsec: the hub summarizes, redirects, and the spoke installs a shortcut', () => {
    const { t, hub, s1 } = cloud({ ipsec: true, phase3: true });
    expect(show(s1.r, 'show ip nhrp nhs')).toMatch(/10\.0\.0\.1 {2}RE/);
    expect(show(s1.r, 'show ip route')).toMatch(/192\.168\.0\.0\/16.* via 10\.0\.0\.1/);
    expect(pings(t, s1.pc, '192.168.2.10') || pings(t, s1.pc, '192.168.2.10')).toBe(true);
    settle(t, 6, 1000);
    expect(show(s1.r, 'show ip nhrp shortcut')).toMatch(/192\.168\.2\.0\/24 via 10\.0\.0\.3/);
    pings(t, s1.pc, '192.168.2.10');
    settle(t, 3, 1000);
    const before = hub.r.iface('tunnel0').counters.in;
    expect(pings(t, s1.pc, '192.168.2.10')).toBe(true);
    expect(hub.r.iface('tunnel0').counters.in - before).toBeLessThan(3);
    expect(show(s1.r, 'show crypto isakmp sa')).toMatch(/203\.0\.2\.2/);
    expect(show(s1.r, 'show dmvpn detail')).toMatch(/UP-ACTIVE\s+remote 203\.0\.2\.2/);
    roundTrip(s1.r, new Router('S1', 4));
    roundTrip(hub.r, new Router('HUB', 4));
  });

  it('refuses a spoke with another authentication word, and loses an address when it expires', () => {
    const { t, hub, s1, net } = cloud();
    type(s1.r, ['interface tunnel 0', 'ip nhrp authentication other', 'exit', 'do clear ip nhrp']);
    settle(t, 3, 1000);
    expect(hub.r.log.join('\n')).toMatch(/NHRP-3-PAKERROR/);
    type(s1.r, ['interface tunnel 0', 'ip nhrp authentication dmpass']);
    settle(t, 3, 1000);
    expect(show(hub.r, 'show dmvpn')).toMatch(/203\.0\.1\.2/);
    type(net, ['interface g0/1', 'shutdown']);
    settle(t, 8, 60_000);
    expect(show(hub.r, 'show dmvpn')).not.toMatch(/203\.0\.1\.2/);
  });
});
