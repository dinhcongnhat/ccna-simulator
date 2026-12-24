import { describe, expect, it } from 'vitest';
import { isCliError, CliSession, Router, Switch, Topology, runningConfig } from '../src';
import { ios } from './helpers';

function session(device: Router | Switch): CliSession {
  const cli = new CliSession(device, { loggedIn: true });
  cli.execute('enable');
  return cli;
}

describe('terminal and session commands', () => {
  it('records history and honours terminal settings', () => {
    const r = new Topology().add(new Router('R1'));
    const cli = session(r);
    expect(cli.execute('terminal length 0')).toBe('');
    cli.execute('show clock');
    cli.execute('show version');
    const history = cli.execute('show history');
    expect(history).toContain('terminal length 0');
    expect(history).toContain('show version');
    expect(cli.execute('show terminal')).toContain('Length: 0 lines');
    expect(cli.execute('show privilege')).toBe('Current privilege level is 15');
    expect(cli.execute('show users')).toContain('con 0');
  });

  it('shows platform information', () => {
    const r = new Topology().add(new Router('R1'));
    const cli = session(r);
    expect(cli.execute('show processes cpu')).toContain('CPU utilization for five seconds');
    expect(cli.execute('show memory statistics')).toContain('Processor');
    expect(cli.execute('show inventory')).toContain('PID: CISCO2911/K9');
    expect(cli.execute('show license')).toContain('ipbasek9');
    expect(cli.execute('show protocols')).toContain('Internet Protocol routing is enabled');
    expect(cli.execute('show line')).toContain('VTY');
    expect(cli.execute('show controllers g0/0')).toContain('Interface GigabitEthernet0/0');
  });
});

describe('show interfaces family', () => {
  it('lists every interface, descriptions and one interface on routers and switches', () => {
    const t = new Topology();
    const r = t.add(new Router('R1'));
    const sw = t.add(new Switch('SW1'));
    ios(r, `conf t
      interface g0/0
      description Uplink to ISP
      mtu 1400
      end`);
    const all = session(r).execute('show interfaces');
    expect(all).toContain('GigabitEthernet0/0 is administratively down');
    expect(all).toContain('GigabitEthernet0/2');
    expect(all).toContain('MTU 1400 bytes');
    expect(session(r).execute('show interfaces description')).toMatch(/Gi0\/0\s+admin down\s+down\s+Uplink to ISP/);
    expect(session(sw).execute('show interfaces g0/1')).toContain('GigabitEthernet0/1 is down');
    expect(session(sw).execute('show interfaces switchport')).toContain('Name: Gi0/8');
  });

  it('prints the running-config of one interface', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      vlan 10
      interface g0/1
      switchport mode access
      switchport access vlan 10
      switchport voice vlan 20
      end`);
    const out = session(sw).execute('show running-config interface g0/1');
    expect(out).toContain('interface GigabitEthernet0/1');
    expect(out).toContain(' switchport access vlan 10');
    expect(out).toContain(' switchport voice vlan 20');
    expect(out.trim().endsWith('end')).toBe(true);
    expect(out).not.toContain('GigabitEthernet0/2');
  });
});

describe('banners', () => {
  it('accepts a single-line banner and writes it to the running-config', () => {
    const r = new Topology().add(new Router('R1'));
    ios(r, `conf t
      banner motd #Authorized access only#
      end`);
    expect(session(r).execute('show banner motd')).toBe('Authorized access only');
    expect(runningConfig(r)).toContain('banner motd ^CAuthorized access only^C');
  });

  it('reads a multi-line banner until the delimiter closes', () => {
    const r = new Topology().add(new Router('R1'));
    const cli = session(r);
    cli.execute('configure terminal');
    expect(cli.execute('banner login $')).toContain("End with the character '$'");
    cli.execute('Line one');
    cli.execute('Line two$');
    expect(cli.prompt).toBe('R1(config)#');
    expect(r.extras.banners.login).toBe('Line one\nLine two');
  });

  it('replays the running-config banner format', () => {
    const r = new Topology().add(new Router('R1'));
    ios(r, `conf t
      banner motd ^CNo entry^C
      end`);
    expect(r.extras.banners.motd).toBe('No entry');
  });
});

describe('syslog and login hardening', () => {
  it('stores logging targets and security settings in the running-config', () => {
    const r = new Topology().add(new Router('R1'));
    ios(r, `conf t
      logging host 10.0.0.5
      logging 10.0.0.6
      logging trap 4
      logging buffered 16384 informational
      no logging console
      login block-for 120 attempts 3 within 60
      security passwords min-length 10
      end`);
    const run = runningConfig(r);
    expect(run).toContain('logging host 10.0.0.5');
    expect(run).toContain('logging host 10.0.0.6');
    expect(run).toContain('logging trap warnings');
    expect(run).toContain('logging buffered 16384 informational');
    expect(run).toContain('no logging console');
    expect(run).toContain('login block-for 120 attempts 3 within 60');
    expect(run).toContain('security passwords min-length 10');
  });

  it('rejects an unknown severity', () => {
    const r = new Topology().add(new Router('R1'));
    const cli = session(r);
    cli.execute('conf t');
    expect(cli.execute('logging trap 9')).toMatch(/^ +\^\n% Invalid input/);
  });
});

describe('VLAN database, VTP and switchport extras', () => {
  it('shows the full VLAN table and one VLAN', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      vlan 10
      name SALES
      interface g0/2
      switchport mode access
      switchport access vlan 10
      end`);
    const cli = session(sw);
    const full = cli.execute('show vlan');
    expect(full).toContain('SALES');
    expect(full).toContain('VLAN Type  SAID');
    expect(cli.execute('show vlan id 10')).toMatch(/10\s+SALES\s+active\s+Gi0\/2/);
    expect(cli.execute('show vlan name sales')).toContain('SALES');
    expect(cli.execute('show vlan id 99')).toContain('not found');
  });

  it('configures VTP identity and mode', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      vtp domain CNET
      vtp mode transparent
      vtp version 2
      vtp password s3cret
      end`);
    const cli = session(sw);
    const status = cli.execute('show vtp status');
    expect(status).toContain('VTP Domain Name                 : CNET');
    expect(status).toContain('VTP Operating Mode                : Transparent');
    expect(status).toContain('VTP version running             : 2');
    expect(cli.execute('show vtp password')).toBe('VTP Password: s3cret');
    const run = runningConfig(sw);
    expect(run).toContain('vtp domain CNET');
    expect(run).toContain('vtp mode transparent');
  });

  it('accepts trunk encapsulation, nonegotiate, voice VLAN and PoE settings', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      interface g0/5
      switchport trunk encapsulation dot1q
      switchport mode trunk
      switchport nonegotiate
      interface g0/1
      switchport mode access
      power inline never
      udld port
      end`);
    const run = runningConfig(sw);
    expect(run).toContain(' switchport trunk encapsulation dot1q');
    expect(run).toContain(' switchport nonegotiate');
    expect(run).toContain(' power inline never');
    expect(run).toContain(' udld port');
    expect(session(sw).execute('show power inline')).toMatch(/Gi0\/1\s+never/);
  });

  it('auto-creates the voice VLAN like IOS', () => {
    const sw = new Topology().add(new Switch('SW1'));
    const cli = session(sw);
    cli.execute('conf t');
    cli.execute('interface g0/3');
    expect(cli.execute('switchport voice vlan 150')).toContain('Creating vlan 150');
    expect(sw.vlans.has(150)).toBe(true);
  });
});

describe('MAC table and SPAN', () => {
  it('adds static MAC entries and filters the table', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      vlan 10
      mac address-table static 0000.1111.2222 vlan 10 interface g0/1
      end`);
    const cli = session(sw);
    expect(cli.execute('show mac address-table static')).toMatch(/10\s+0000\.1111\.2222\s+STATIC\s+Gi0\/1/);
    expect(cli.execute('show mac address-table dynamic')).toContain('Total Mac Addresses for this criterion: 0');
    expect(cli.execute('show mac address-table count')).toContain('Static  Address Count  : 1');
    expect(runningConfig(sw)).toContain('mac address-table static 0000.1111.2222 vlan 10 interface GigabitEthernet0/1');
  });

  it('configures a local SPAN session', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      monitor session 1 source interface g0/1 rx
      monitor session 1 source interface g0/2
      monitor session 1 destination interface g0/8
      end`);
    const out = session(sw).execute('show monitor session 1');
    expect(out).toContain('RX Only            : Gi0/1');
    expect(out).toContain('Both               : Gi0/2');
    expect(out).toContain('Destination Ports      : Gi0/8');
    const cli = session(sw);
    cli.execute('conf t');
    expect(cli.execute('monitor session 1 destination interface g0/1')).toContain('already a source port');
  });
});

describe('running-config replay', () => {
  it('replays every new line on a fresh device without errors', () => {
    const sw = new Topology().add(new Switch('SW1'));
    ios(sw, `conf t
      banner motd #Lab#
      logging host 10.1.1.1
      vtp domain LAB
      vtp mode transparent
      vlan 10
      interface g0/1
      switchport mode access
      switchport access vlan 10
      switchport voice vlan 20
      mtu 1600
      monitor session 2 source interface g0/1
      monitor session 2 destination interface g0/2
      end`);
    const lines = runningConfig(sw)
      .split('\n')
      .filter((l) => l && l !== '!' && !l.startsWith('Building') && !l.startsWith('Current') && !l.startsWith('version') && l !== 'end');
    const fresh = new Topology().add(new Switch('SW1'));
    const cli = session(fresh);
    cli.execute('conf t');
    const errors = lines.map((l) => [l, cli.execute(l.trim())] as const).filter(([, out]) => isCliError(out));
    expect(errors).toEqual([]);
    expect(runningConfig(fresh)).toContain('banner motd ^CLab^C');
    expect(runningConfig(fresh)).toContain(' mtu 1600');
  });

  it('sets port speed and clears counters on a switch, and offers only what the device has', () => {
    const sw = new Switch('SWX');
    const cli = new CliSession(sw, { loggedIn: true, privilege: 15 });
    for (const l of ['configure terminal', 'interface g0/3', 'speed 100', 'end']) expect(isCliError(cli.execute(l))).toBe(false);
    expect(cli.execute('show running-config')).toMatch(/interface GigabitEthernet0\/3\n(?: .*\n)* speed 100/);
    expect(isCliError(cli.execute('clear counters'))).toBe(false);
    expect(cli.execute('?')).toMatch(/^ {2}copy /m);
    cli.execute('configure terminal');
    expect(cli.execute('ip ?')).toMatch(/^ {2}route /m);
    const r = new CliSession(new Router('RX'), { loggedIn: true, privilege: 15 });
    r.execute('configure terminal');
    expect(r.execute('?')).not.toMatch(/^ {2}vtp /m);
  });
});
