import { describe, expect, it } from 'vitest';
import { Pc, PcShell, Router, Server, ServerShell, Switch, Topology } from '../src/index';
import { pings, roundTrip, settle, show, type } from './kit';

function pair() {
  const t = new Topology();
  const [r1, r2] = [t.add(new Router('R1', 4)), t.add(new Router('R2', 4))];
  const sw = t.add(new Switch('SW', 8));
  const [a, b] = [t.add(new Pc('A')), t.add(new Pc('B'))];
  [r1.iface('g0/0'), r2.iface('g0/0'), a.nic, b.nic].forEach((i, k) => t.connect(i, sw.interfaces[k]!));
  for (const [k, r] of [r1, r2].entries()) expect(type(r, ['interface g0/0', `ip address 10.0.0.${k + 2} 255.255.255.0`, 'no shutdown'])).toEqual([]);
  settle(t, 3, 1000);
  return { t, r1, r2, sw, a, b };
}

describe('HSRP options', () => {
  it('keeps routers apart that do not share the key', () => {
    const { t, r1, r2 } = pair();
    expect(type(r1, ['interface g0/0', 'standby 1 ip 10.0.0.1', 'standby 1 authentication md5 key-string Khoa1', 'standby 1 timers msec 250 msec 800', 'standby 1 name GW'])).toEqual([]);
    type(r2, ['interface g0/0', 'standby 1 ip 10.0.0.1']);
    settle(t, 6, 1000);
    expect(show(r1, 'show standby')).toMatch(/State is Active[\s\S]*Hello time 250 msec, hold time 800 msec[\s\S]*Authentication MD5, key-string[\s\S]*Group name is "GW" \(cfgd\)/);
    expect(show(r2, 'show standby')).toMatch(/State is Active/);
    expect(r2.log.join('\n')).toMatch(/HSRP-4-BADAUTH: Bad authentication from 10\.0\.0\.2, group 1, remote state Active/);
    type(r2, ['interface g0/0', 'standby 1 authentication md5 key-string Khoa1']);
    settle(t, 6, 1000);
    const states = [r1, r2].map((r) => /State is (\w+)/.exec(show(r, 'show standby'))![1]).sort();
    expect(states).toEqual(['Active', 'Standby']);
    roundTrip(r1, new Router('R1', 4));
  });

  it('waits before it takes over', () => {
    const { t, r1, r2 } = pair();
    type(r1, ['interface g0/0', 'standby 1 ip 10.0.0.1']);
    settle(t, 5, 1000);
    expect(type(r2, ['interface g0/0', 'standby 1 ip 10.0.0.1', 'standby 1 priority 120', 'standby 1 preempt delay minimum 30'])).toEqual([]);
    settle(t, 5, 1000);
    expect(show(r2, 'show standby')).toMatch(/State is Standby[\s\S]*Preemption enabled, delay min 30 secs/);
    settle(t, 4, 10_000);
    expect(show(r2, 'show standby')).toMatch(/State is Active/);
    roundTrip(r2, new Router('R2', 4));
  });
});

describe('DHCP pools', () => {
  it('keeps an address for one client and hands out more than the gateway', () => {
    const { t, r1, a, b } = pair();
    expect(type(r1, [
      'ip dhcp excluded-address 10.0.0.1 10.0.0.9',
      'ip dhcp pool LAN', 'network 10.0.0.0 255.255.255.0', 'default-router 10.0.0.2 10.0.0.3', 'dns-server 8.8.8.8 1.1.1.1', 'lease 0 8 30', 'option 66 ascii "10.0.0.5"', 'next-server 10.0.0.5', 'bootfile pxelinux.0', 'netbios-name-server 10.0.0.6',
      'ip dhcp pool PRINTER', 'host 10.0.0.50 255.255.255.0', `client-identifier 01${a.nic.mac.replace(/\./g, '')}`,
    ])).toEqual([]);
    settle(t, 25, 2000);
    for (const pc of [a, b]) new PcShell(pc).execute('ipconfig /renew');
    settle(t, 6, 2000);
    expect(a.nic.ip?.address).toBe('10.0.0.50');
    expect(a.gateway).toBe('10.0.0.2');
    expect(b.nic.ip?.address).toBe('10.0.0.10');
    expect(b.lease).toMatchObject({ siaddr: '10.0.0.5', bootfile: 'pxelinux.0', options: { 66: 'ascii "10.0.0.5"' } });
    const list = show(r1, 'show ip dhcp binding');
    expect(list).toMatch(/10\.0\.0\.50 .*Infinite\s+Manual/);
    expect(list).toMatch(/10\.0\.0\.10 .*\w{3} \d+ \d{4} \d\d:\d\d [AP]M\s+Automatic/);
    expect(show(r1, 'show running-config')).toMatch(/ lease 0 8 30/);
    roundTrip(r1, new Router('R1', 4));
  });
});

describe('small commands', () => {
  it('shows and traces', () => {
    const { t, r1, r2, a } = pair();
    a.configure('10.0.0.9', 24, '10.0.0.2');
    expect(type(r1, ['ip route 172.16.1.0 255.255.255.0 10.0.0.3', 'ip route 172.16.2.0 255.255.255.0 10.0.0.3', 'interface loopback 0', 'ip address 1.1.1.1 255.255.255.255', 'interface g0/0', 'load-interval 30', 'no ip redirects', 'keepalive 5', 'carrier-delay msec 0', 'hold-queue 1000 in'])).toEqual([]);
    type(r2, ['ip route 1.1.1.1 255.255.255.255 10.0.0.2', 'interface loopback 0', 'ip address 172.16.1.1 255.255.255.0']);
    pings(t, a, '10.0.0.2');
    const only = show(r1, 'show ip route 172.16.0.0 255.255.0.0 longer-prefixes');
    expect(only).toMatch(/172\.16\.1\.0[\s\S]*172\.16\.2\.0/);
    expect(only).not.toMatch(/10\.0\.0\.0\/24/);
    expect(show(r1, 'show ip cef 172.16.1.9')).toMatch(/172\.16\.1\.0\/24\n {2}nexthop 10\.0\.0\.3 GigabitEthernet0\/0/);
    expect(show(r1, 'show ip cef exact-route 10.0.0.2 172.16.1.9')).toMatch(/IP adj out of GigabitEthernet0\/0, addr 10\.0\.0\.3/);
    expect(show(r1, 'show interfaces summary')).toMatch(/\* GigabitEthernet0\/0/);
    show(r1, 'traceroute 172.16.1.1');
    expect(show(r1, 'traceroute 172.16.1.1 source loopback 0 numeric probe 1')).toMatch(/1 172\.16\.1\.1|1 10\.0\.0\.3/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('shows a manager only the view it was given', () => {
    const { t, r1 } = pair();
    const srv = t.add(new Server('NMS'));
    t.connect(srv.nic, r1.iface('g0/1'));
    srv.configure('10.0.9.10', 24, '10.0.9.1');
    expect(type(r1, ['interface g0/1', 'ip address 10.0.9.1 255.255.255.0', 'no shutdown', 'snmp-server view SYS system included', 'snmp-server view SYS sysLocation excluded', 'snmp-server community xem view SYS RO', 'snmp-server location HN'])).toEqual([]);
    settle(t, 3, 1000);
    const nms = new ServerShell(srv);
    nms.execute('ping -c 3 10.0.9.1');
    const again = nms.execute('snmpwalk -v 2c -c xem 10.0.9.1 1.3.6.1.2.1');
    expect(again).toMatch(/sysName/);
    expect(again).not.toMatch(/sysLocation|ifDescr/);
    roundTrip(r1, new Router('R1', 4));
  });
});
