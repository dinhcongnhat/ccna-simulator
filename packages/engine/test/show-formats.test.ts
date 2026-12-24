import { describe, expect, it, vi } from 'vitest';
import { CliSession, createDevice, createShell, Topology, type IosDevice, type Server, type Switch } from '../src';

/** Outputs laid out as IOS lays them out, with what the simulated network really holds. */
function campus() {
  const net = new Topology();
  const sw = net.add(createDevice('switch', 'SW1')) as Switch;
  const other = net.add(createDevice('switch', 'SW2')) as Switch;
  const r1 = net.add(createDevice('router', 'R1')) as unknown as IosDevice;
  const srv = net.add(createDevice('server', 'SRV')) as Server;
  net.connect(sw.iface('g0/1'), other.iface('g0/1'));
  net.connect(sw.iface('g0/2'), other.iface('g0/2'));
  net.connect(sw.iface('g0/3'), r1.iface('g0/0'));
  net.connect(sw.iface('g0/4'), srv.interfaces[0]!);
  const cli = (d: { hostname: string }, ...lines: string[]) => {
    const s = new CliSession(d as unknown as IosDevice, { loggedIn: true });
    return ['enable', ...lines].map((l) => s.execute(l)).at(-1)!;
  };
  net.converge();
  return { net, sw, other, r1, srv, cli };
}

describe('VLAN tables', () => {
  it('lists the four legacy VLANs and puts four ports on a line', () => {
    const { sw, cli } = campus();
    cli(sw, 'conf t', 'vlan 10', 'name SALES');
    const rows = cli(sw, 'show vlan brief').split('\n');
    expect(rows[2]).toBe('1    default                          active    Gi0/1, Gi0/2, Gi0/3, Gi0/4');
    expect(rows[3]).toBe(`${' '.repeat(48)}Gi0/5, Gi0/6, Gi0/7, Gi0/8`);
    expect(rows[4]).toMatch(/^10 {3}SALES {28}active/);
    expect(rows.slice(-4).map((r) => r.trimEnd())).toEqual([
      '1002 fddi-default                     act/unsup',
      '1003 token-ring-default               act/unsup',
      '1004 fddinet-default                  act/unsup',
      '1005 trnet-default                    act/unsup',
    ]);
    // They are a matter of printing: what a lab stores and checks does not change.
    expect([...sw.vlans.keys()]).toEqual([1, 10]);
    const full = cli(sw, 'show vlan');
    expect(full).toMatch(/^1002 fddi  101002     1500 /m);
    expect(full).toMatch(/^1005 trnet 101005     1500  -      -      -        ibm  -/m);
    expect(cli(sw, 'show vlan id 1003')).toContain('1003 token-ring-default               act/unsup');
  });

  it('tells a suspended VLAN from an active one', () => {
    const { sw, cli } = campus();
    cli(sw, 'conf t', 'vlan 20', 'state suspend');
    expect(cli(sw, 'show vlan brief')).toMatch(/^20 {3}VLAN0020 +suspended/m);
  });
});

describe('show interfaces trunk', () => {
  it('has a fourth part: the VLANs that spanning tree lets through', () => {
    const { net, sw, other, cli } = campus();
    for (const d of [sw, other]) cli(d, 'conf t', 'vlan 10', 'interface range g0/1 - 2', 'switchport mode trunk');
    net.converge();
    const parts = (d: Switch) => cli(d, 'show interfaces trunk').split('\n\n').map((p) => p.split('\n'));
    const [mode, allowed, active, forwarding] = parts(sw);
    expect(mode![1]).toBe('Gi0/1       on               802.1q         trunking      1');
    expect(allowed![0]).toBe('Port        Vlans allowed on trunk');
    expect(active!.slice(1)).toEqual(['Gi0/1       1,10', 'Gi0/2       1,10']);
    expect(forwarding![0]).toBe('Port        Vlans in spanning tree forwarding state and not pruned');
    // One of the two parallel links is blocked, on one of the switches.
    const states = [sw, other].flatMap((d) => parts(d)[3]!.slice(1));
    expect(states.filter((l) => l.endsWith(' none'))).toHaveLength(1);
    expect(states.filter((l) => l.endsWith(' 1,10'))).toHaveLength(3);
  });

  it('shows only ports that trunk now, unless one is named', () => {
    const { sw, cli } = campus();
    expect(cli(sw, 'show interfaces trunk')).toBe('');
    cli(sw, 'conf t', 'interface g0/8', 'switchport mode trunk');
    expect(cli(sw, 'show interfaces trunk')).toBe('');
    expect(cli(sw, 'show interfaces g0/8 trunk')).toMatch(/Gi0\/8 +on +802\.1q +not-trunking +1/);
  });
});

describe('show interfaces', () => {
  it('has keepalive, ARP timeout and the time since the last frame', () => {
    const { net, r1, sw, cli } = campus();
    cli(r1, 'conf t', 'interface g0/0', 'ip address 192.168.1.1 255.255.255.0', 'no shutdown');
    cli(sw, 'conf t', 'interface vlan 1', 'ip address 192.168.1.2 255.255.255.0', 'no shutdown');
    net.converge();
    cli(r1, 'ping 192.168.1.2');
    net.advance(65_000);
    const shown = cli(r1, 'show interfaces g0/0');
    expect(shown).toContain('  Keepalive set (10 sec)');
    expect(shown).toContain('  ARP type: ARPA, ARP Timeout 04:00:00');
    expect(shown).toMatch(/ {2}Last input 00:0\d:\d\d, output 00:0\d:\d\d, output hang never/);
    expect(shown).toContain('  Last clearing of "show interface" counters never');
    cli(r1, 'clear counters');
    net.advance(5_000);
    const cleared = cli(r1, 'show interfaces g0/0');
    expect(cleared).toContain('Last clearing of "show interface" counters 00:00:05');
    // Clearing the counters does not make the port forget when it last spoke.
    expect(cleared).not.toContain('Last input never');
    expect(cli(r1, 'show interfaces g0/1')).toContain('Last input never, output never');
    cli(r1, 'conf t', 'interface g0/0', 'no keepalive', 'arp timeout 600');
    expect(cli(r1, 'show interfaces g0/0')).toMatch(/Keepalive not set[\s\S]*ARP Timeout 00:10:00/);
  });

  it('arp timeout is how long an entry lasts, and a neighbor still there costs no packet', () => {
    const { net, r1, sw, cli } = campus();
    cli(r1, 'conf t', 'interface g0/0', 'ip address 192.168.1.1 255.255.255.0', 'arp timeout 60', 'no shutdown');
    cli(sw, 'conf t', 'interface vlan 1', 'ip address 192.168.1.2 255.255.255.0', 'no shutdown');
    net.converge();
    cli(r1, 'ping 192.168.1.2');
    expect(cli(r1, 'show ip arp')).toContain('192.168.1.2');
    net.advance(61_000);
    expect(cli(r1, 'show ip arp')).not.toContain('192.168.1.2');
    cli(r1, 'ping 192.168.1.2');
    net.advance(61_000);
    expect(cli(r1, 'ping 192.168.1.2')).toContain('100 percent (5/5)');
    expect(cli(r1, 'show running-config')).toContain(' arp timeout 60');
  });
});

describe('show version', () => {
  it('names one router model throughout', () => {
    const { r1, cli } = campus();
    const shown = cli(r1, 'show version');
    expect(shown).toMatch(/^Cisco IOS Software, C2900 Software \(C2900-UNIVERSALK9-M\), Version 15\.7\(3\)M3/);
    expect(shown).toContain('System image file is "flash:c2900-universalk9-mz.SPA.157-3.M3.bin"');
    expect(shown).toMatch(/Cisco CISCO2911\/K9 \(revision 1\.0\)[\s\S]*\*0 +CISCO2911\/K9 +FTX\w+[\s\S]*ipbase +ipbasek9 +Permanent/);
    expect(shown).not.toContain('4331');
    expect(cli(r1, 'show inventory')).toMatch(/PID: CISCO2911\/K9 +, VID: V01 +, SN: FTX/);
  });

  it('describes a switch as a switch', () => {
    const { sw, cli } = campus();
    const shown = cli(sw, 'show version');
    expect(shown).toContain('C2960 boot loader');
    expect(shown).toMatch(/65536K bytes of memory/);
    expect(shown).toMatch(/\* +1 8 +WS-C2960-24TT-L +15\.0\(2\)SE4 +C2960-LANBASEK9-M/);
    expect(shown).not.toMatch(/250880K|CompactFlash/);
  });
});

describe('copy to a server given by name', () => {
  const lab = () => {
    const c = campus();
    c.cli(c.r1, 'conf t', 'interface g0/0', 'ip address 192.168.1.1 255.255.255.0', 'no shutdown', 'exit', 'ip host FILES 192.168.1.100', 'no ip domain lookup');
    c.srv.configure('192.168.1.100', 24, '192.168.1.1');
    c.net.converge();
    const s = new CliSession(c.r1, { loggedIn: true });
    s.execute('enable');
    return { ...c, s, type: (...lines: string[]) => lines.map((l) => s.execute(l)) };
  };

  it('looks the name up and copies both ways', () => {
    const { srv, type } = lab();
    expect(type('copy running-config tftp:', 'FILES', 'r1-confg').at(-1)).toMatch(/^!!\n\d+ bytes copied/);
    expect(srv.files.has('r1-confg')).toBe(true);
    const down = type('copy tftp: flash:', 'FILES', 'r1-confg', 'back.cfg').at(-1)!;
    expect(down).toMatch(/Accessing tftp:\/\/FILES\/r1-confg\.\.\.\nLoading r1-confg from 192\.168\.1\.100 \(via GigabitEthernet0\/0\): !/);
  });

  it('says so when nobody knows the name, and stops asking', () => {
    const { s, type } = lab();
    const out = type('copy running-config tftp:', 'NOBODY').at(-1);
    expect(out).toContain('%Error parsing filename (Invalid IP address or hostname)');
    expect(s.prompt).toBe('R1#');
  });

  it('archives to a server by name', () => {
    const { srv, cli, r1 } = lab();
    cli(r1, 'conf t', 'archive', 'path tftp://FILES/$h-cfg');
    cli(r1, 'archive config');
    expect([...srv.files.keys()].some((f) => f.startsWith('R1-cfg-1'))).toBe(true);
  });
});

describe('an unexpected error', () => {
  it('is printed and leaves the prompt usable, on every kind of terminal', () => {
    const { console } = globalThis as unknown as { console: { error(...args: unknown[]): void } };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const kind of ['router', 'pc', 'server'] as const) {
      const shell = createShell(new Topology().add(createDevice(kind, 'X1'))) as CliSession;
      const { prompt } = shell;
      shell.io.ask('Name? ', () => {
        throw new TypeError('boom');
      });
      expect(shell.execute('x'), kind).toBe('% Simulator error: boom. The command was not completed.');
      expect(shell.prompt, kind).toBe(prompt);
    }
    for (const [kind, line, broken] of [['ap', 'show logging', 'log'], ['wlc', 'show msglog', 'msglog']] as const) {
      const d = new Topology().add(createDevice(kind, 'X1'));
      Object.defineProperty(d, broken, { value: undefined });
      expect(createShell(d).execute(line), kind).toMatch(/^% Simulator error: .*The command was not completed\.$/);
    }
    quiet.mockRestore();
  });
});
