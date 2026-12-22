import { describe, expect, it } from 'vitest';
import { Pc, Server, ServerShell, Switch, Topology, captureDevice, configureDevice } from '../src/index';
import { PcShell } from '../src/cli/pc-shell';
import { pings, roundTrip, settle, show, type } from './kit';

/** A RADIUS server on port 1 (VLAN 1), a file server on ports 2 and 3 (VLANs 10 and 99), PCs from port 5. */
function office(portLines: string[], pcs = 1) {
  const t = new Topology();
  const sw = t.add(new Switch('SW1', 24));
  const radius = t.add(new Server('ISE'));
  t.connect(radius.nic, sw.iface('g0/1'));
  radius.configure('10.0.1.10', 24);
  const inside = t.add(new Pc('FILES'));
  t.connect(inside.nic, sw.iface('g0/2'));
  inside.configure('10.0.0.100', 24);
  const guest = t.add(new Pc('GUEST-SRV'));
  t.connect(guest.nic, sw.iface('g0/3'));
  guest.configure('10.0.0.200', 24);
  const users = Array.from({ length: pcs }, (_, k) => {
    const pc = t.add(new Pc(`PC${k + 1}`));
    pc.configure(`10.0.0.${k + 1}`, 24);
    return pc;
  });
  expect(type(sw, ['vlan 10', 'vlan 99', 'interface vlan 1', 'ip address 10.0.1.1 255.255.255.0', 'no shutdown', 'interface g0/2', 'switchport access vlan 10', 'interface g0/3', 'switchport access vlan 99', 'aaa new-model', 'radius server ISE', 'address ipv4 10.0.1.10 auth-port 1812 acct-port 1813', 'key bi-mat', 'exit', 'aaa authentication dot1x default group radius', 'dot1x system-auth-control', 'interface g0/5', 'switchport mode access', 'dot1x pae authenticator', 'authentication port-control auto', ...portLines])).toEqual([]);
  const aaa = new ServerShell(radius);
  for (const l of ['aaa client add 10.0.1.1 bi-mat', 'aaa user add lan matkhau', 'aaa user vlan lan 10']) aaa.execute(l);
  t.connect(users[0]!.nic, sw.iface('g0/5'));
  settle(t, 3, 1000);
  return { t, sw, radius, aaa, inside, guest, users, pc: users[0]! };
}

const login = (pc: Pc, user = 'lan', password = 'matkhau') => new PcShell(pc).execute(`netsh lan add profile user=${user} password=${password}`);

describe('802.1X', () => {
  it('shuts a device out until it logs in, and puts it in the VLAN the server names', () => {
    const { t, sw, pc, aaa } = office([]);
    expect(pings(t, pc, '10.0.0.100')).toBe(false);
    login(pc);
    settle(t, 2, 1000);
    expect(pings(t, pc, '10.0.0.100')).toBe(true);
    expect(show(sw, 'show authentication sessions')).toMatch(/Gi0\/5 .* dot1x {3}DATA {4}Auth/);
    expect(show(sw, 'show authentication sessions interface g0/5 details')).toMatch(/User-Name: {2}lan[\s\S]*Status: {2}Authorized[\s\S]*Vlan: 10[\s\S]*dot1x {12}Authc Success/);
    expect(aaa.execute('aaa log')).toMatch(/Passed authentication: lan from 10\.0\.1\.1, 802\.1X on GigabitEthernet0\/5/);
    expect(new PcShell(pc).execute('netsh lan show interfaces')).toMatch(/Authentication succeeded/);
  });

  it('keeps a wrong password out, or in the failure VLAN when there is one', () => {
    const { t, sw, pc } = office(['authentication event fail action authorize vlan 99']);
    login(pc, 'lan', 'sai');
    settle(t, 2, 1000);
    expect(pings(t, pc, '10.0.0.100')).toBe(false);
    expect(pings(t, pc, '10.0.0.200')).toBe(true);
    expect(show(sw, 'show authentication sessions interface g0/5 details')).toMatch(/AUTH_FAIL_VLAN/);
  });

  it('puts devices without 802.1X in the guest VLAN once they stay silent', () => {
    const { t, pc } = office(['dot1x timeout tx-period 5', 'authentication event no-response action authorize vlan 99']);
    expect(pings(t, pc, '10.0.0.200')).toBe(false);
    settle(t, 6, 5000);
    pings(t, pc, '10.0.0.200');
    expect(pings(t, pc, '10.0.0.200')).toBe(true);
  });

  it('knows a printer by its address (MAB)', () => {
    const { t, sw, pc, aaa } = office(['mab', 'authentication order mab dot1x']);
    const name = pc.nic.mac.replace(/\./g, '');
    expect(pings(t, pc, '10.0.0.100')).toBe(false);
    aaa.execute(`aaa user add ${name} ${name}`);
    aaa.execute(`aaa user vlan ${name} 10`);
    expect(show(sw, 'clear authentication sessions')).toBe('');
    pings(t, pc, '10.0.0.100');
    settle(t, 1, 1000);
    expect(pings(t, pc, '10.0.0.100')).toBe(true);
    expect(show(sw, 'show mab all')).toMatch(/AUTHORIZED/);
    expect(aaa.execute('aaa log')).toMatch(/MAB on GigabitEthernet0\/5/);
  });

  it('uses the critical VLAN while no server answers', () => {
    const { t, sw, pc, radius } = office(['authentication event server dead action authorize vlan 99', 'authentication event server alive action reinitialize']);
    radius.nic.adminUp = false;
    login(pc);
    settle(t, 3, 5000);
    expect(show(sw, 'show authentication sessions interface g0/5 details')).toMatch(/CRITICAL_AUTH_VLAN/);
    radius.nic.adminUp = true;
    settle(t, 20, 5000);
    expect(pings(t, pc, '10.0.0.100')).toBe(true);
  });

  it('applies the ACL a server names, and checks again when asked to', () => {
    const { t, sw, pc, aaa } = office(['authentication periodic', 'authentication timer reauthenticate 60']);
    expect(type(sw, ['ip access-list extended KHACH', 'deny icmp any any', 'permit ip any any'])).toEqual([]);
    aaa.execute('aaa user filter lan KHACH');
    login(pc);
    settle(t, 2, 1000);
    expect(pings(t, pc, '10.0.0.100')).toBe(false);
    aaa.execute('aaa user filter lan none');
    settle(t, 14, 5000);
    expect(pings(t, pc, '10.0.0.100')).toBe(true);
  });

  it('counts the devices behind a port', () => {
    const { t, sw, pc, users } = office([], 2);
    const hub = t.add(new Switch('MINI', 8));
    t.connect(users[1]!.nic, hub.iface('g0/2'));
    const link = sw.iface('g0/5').link!;
    t.disconnect(link);
    t.connect(pc.nic, hub.iface('g0/1'));
    type(hub, ['no spanning-tree vlan 1', 'no cdp run']);
    t.connect(hub.iface('g0/8'), sw.iface('g0/5'));
    settle(t, 3, 1000);
    pings(t, pc, '10.0.0.100');
    pings(t, users[1]!, '10.0.0.100');
    settle(t, 2, 1000);
    expect(sw.iface('g0/5').errDisabled).toBe('security-violation');
  });

  it('keeps its settings across a save', () => {
    const { sw, pc } = office(['mab', 'authentication host-mode multi-auth', 'authentication violation restrict', 'authentication open', 'authentication timer reauthenticate server', 'dot1x timeout tx-period 7', 'dot1x max-reauth-req 3']);
    roundTrip(sw, new Switch('SW1', 24));
    login(pc);
    const copy = new Pc('PC1');
    configureDevice(copy, captureDevice(pc));
    expect(copy.wiredProfile).toEqual({ username: 'lan', password: 'matkhau' });
  });
});
