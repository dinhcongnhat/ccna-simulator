import { describe, expect, it } from 'vitest';
import { CliSession } from '../src/cli/session';
import { createDevice } from '../src/devices/factory';
import type { IosDevice } from '../src/devices/ios-device';

const cli = (kind: 'router' | 'switch' | 'firewall', privilege = 15) => new CliSession(createDevice(kind, kind === 'firewall' ? 'FW' : 'R1') as IosDevice, { loggedIn: true, privilege });
const INVALID = "% Invalid input detected at '^' marker.";

describe('commands at the prompt a real device takes them at', () => {
  it('IOS refuses show in configuration mode, takes do show, and refuses do in EXEC', () => {
    const s = cli('router');
    s.execute('configure terminal');
    expect(s.execute('show ip interface brief')).toContain(INVALID);
    expect(s.execute('do show ip interface brief')).toContain('GigabitEthernet0/0');
    s.execute('interface g0/0');
    expect(s.execute('show running-config')).toContain(INVALID);
    expect(s.prompt).toBe('R1(config-if)#');
    s.execute('end');
    expect(s.execute('do show clock')).toContain(INVALID);
    expect(s.execute('show ip interface brief')).toContain('GigabitEthernet0/0');
  });

  it('a firewall takes show, ping and write in configuration mode without do, and stays there', () => {
    const s = cli('firewall');
    s.execute('configure terminal');
    expect(s.execute('show running-config')).toContain('hostname FW');
    s.execute('interface g0/0');
    expect(s.execute('show interface ip brief')).toContain('GigabitEthernet0/0');
    expect(s.execute('show nonsense')).toContain(INVALID);
    expect(s.prompt).toBe('FW(config-if)#');
    expect(s.complete('show runn')).toBe('show running-config ');
    // What means something here is still a configuration command.
    s.execute('nameif inside');
    expect(s.execute('show running-config interface g0/0')).toContain('nameif inside');
  });

  it('says where a refused line belongs, changing nothing', () => {
    const s = cli('router');
    expect(s.elsewhere('do show clock')).toBe('no-do');
    expect(s.elsewhere('hostname X')).toBe('config');
    expect(s.elsewhere('ip address 10.0.0.1 255.0.0.0')).toBe('config-if');
    expect(s.elsewhere('show clock')).toBeUndefined();
    expect(s.elsewhere('nonsense here')).toBeUndefined();
    s.execute('configure terminal');
    expect(s.elsewhere('show ip route')).toBe('exec');
    expect(s.elsewhere('ping 1.1.1.1')).toBe('exec');
    expect(s.prompt).toBe('R1(config)#');
    expect(cli('router', 1).elsewhere('show running-config')).toBe('enable');
    expect(cli('router', 1).elsewhere('configure terminal')).toBe('enable');
  });

  it('shows CDP, LLDP and IPv6 per interface', () => {
    const s = cli('router');
    expect(s.execute('show cdp interface')).toContain('GigabitEthernet0/0 is administratively down, line protocol is down\n  Encapsulation ARPA\n  Sending CDP packets every 60 seconds\n  Holdtime is 180 seconds');
    expect(s.execute('show cdp entry *')).toContain('Total cdp entries displayed : 0');
    expect(s.execute('show ipv6 interface')).toBe('');
    for (const l of ['configure terminal', 'lldp run', 'interface g0/0', 'no cdp enable', 'no lldp transmit', 'ipv6 address 2001:db8::1/64', 'end']) s.execute(l);
    expect(s.execute('show cdp interface')).not.toContain('GigabitEthernet0/0');
    expect(s.execute('show lldp interface g0/0')).toContain('GigabitEthernet0/0:\n    Tx: disabled\n    Rx: enabled');
    expect(s.execute('show ipv6 interface')).toContain('2001:DB8::1');
  });
});
