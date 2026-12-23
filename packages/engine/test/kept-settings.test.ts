import { describe, expect, it } from 'vitest';
import { Firewall, Pc, Router, runningConfig, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

describe('settings that must survive a save', () => {
  it('a typed-in ARP entry wins over the network, on a router and on a firewall', () => {
    const net = new Topology();
    const [r, f, pc] = [net.add(new Router('R1')), net.add(new Firewall('FW')), net.add(new Pc('PC'))];
    const sw = net.add(new Switch('SW'));
    net.connect(r.iface('g0/0'), sw.iface('g0/1'));
    net.connect(f.iface('g0/0'), sw.iface('g0/2'));
    net.connect(pc.nic, sw.iface('g0/3'));
    pc.configure('10.0.0.5', 24);
    expect(type(r, 'interface g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown')).toEqual([]);
    settle(net);
    expect(pings(net, pc, '10.0.0.1')).toBe(true);
    expect(type(r, 'arp 10.0.0.5 0000.1111.2222 arpa')).toEqual([]);
    expect(show(r, 'show ip arp')).toMatch(/10\.0\.0\.5 +- +0000\.1111\.2222/);
    expect(pings(net, pc, '10.0.0.1')).toBe(false);
    expect(runningConfig(r)).toContain('arp 10.0.0.5 0000.1111.2222 ARPA');
    expect(type(r, 'no arp 10.0.0.5')).toEqual([]);
    expect(pings(net, pc, '10.0.0.1')).toBe(true);

    expect(type(f, 'interface g0/0\nnameif inside\nip address 10.0.0.2 255.255.255.0\nno shutdown\nexit\narp inside 10.0.0.5 0000.1111.2222')).toEqual([]);
    expect(runningConfig(f)).toContain('\narp inside 10.0.0.5 0000.1111.2222\n');
  });

  it('timeouts, lockout and logging of a firewall', () => {
    const f = new Topology().add(new Firewall('FW'));
    expect(type(f, 'timeout conn 2:00:00\naaa local authentication attempts max-fail 5\nno logging timestamp')).toEqual([]);
    const text = runningConfig(f);
    for (const line of ['timeout conn 2:00:00', 'aaa local authentication attempts max-fail 5', 'logging enable', 'no logging timestamp']) expect(text).toContain(`\n${line}\n`);
    expect(text).not.toContain('service timestamps');
    const again = roundTrip(f, new Topology().add(new Firewall('FW')));
    void again;
    type(f, 'no logging enable');
    expect(runningConfig(f)).toContain('\nno logging enable\n');
  });

  it('a file of 802.1X, Flex Links and privilege settings goes away with the short forms', () => {
    const sw = new Topology().add(new Switch('SW'));
    const before = runningConfig(sw);
    expect(type(sw, 'interface g0/1\ndot1x pae authenticator\nauthentication event fail action authorize vlan 30\nlink state group 1 downstream\nswitchport backup interface g0/2')).toEqual([]);
    expect(runningConfig(sw)).toMatch(/interface GigabitEthernet0\/1\n[^!]*switchport backup interface GigabitEthernet0\/2/);
    expect(type(sw, 'interface g0/1\nno dot1x pae authenticator\nno authentication event fail\nno link state group\nno switchport backup interface\nexit\nprivilege exec level 5 show clock\nprivilege exec reset show clock')).toEqual([]);
    expect(runningConfig(sw)).toBe(before);
  });
});
