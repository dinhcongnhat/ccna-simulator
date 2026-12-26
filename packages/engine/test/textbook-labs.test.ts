import { describe, expect, it } from 'vitest';
import { LabRun, createShell, type Check, type LabDefinition, type LabDeviceSpec, type Shell } from '../src';

/** Faults that writing the OneNetLab textbooks brought to light: each printed command runs on this engine. */
type Spec = Omit<LabDeviceSpec, 'at'>;

function bench(devices: Spec[], links: [string, string][]) {
  const run = new LabRun({
    id: 'textbook', title: '', domain: '1.0', blueprint: [], kind: 'guided', difficulty: 1, summary: '', briefing: '',
    topology: { devices: devices.map((d) => ({ at: [0, 0], ...d }) as LabDeviceSpec), links },
    objectives: [], solution: {},
  } satisfies LabDefinition);
  const shells = new Map<string, Shell>();
  /** Types the lines and returns what the last one printed. */
  const on = (name: string, text: string): string => {
    if (!shells.has(name)) {
      shells.set(name, createShell(run.device(name)));
      if (/>\s*$/.test(shells.get(name)!.prompt) && !/^C:/.test(shells.get(name)!.prompt)) shells.get(name)!.execute('enable');
    }
    return text.split('\n').map((l) => String(shells.get(name)!.execute(l.trim()) ?? '')).at(-1)!;
  };
  const passes = (check: Check): boolean => {
    run.lab.objectives.splice(0, Infinity, { text: '', check });
    return run.grade({ probes: true })[0]!.status === 'pass';
  };
  return { run, on, passes };
}
const lan = (name: string, address: string, more = ''): Spec => ({ hostname: name, kind: 'router', config: `conf t\ninterface g0/0\nip address ${address} 255.255.255.0\nno shutdown\n${more}` });

describe('DHCP', () => {
  const pool = 'exit\nip dhcp pool LAN\nnetwork 10.0.0.0 255.255.255.0\ndefault-router 10.0.0.1';

  it('stops with `no service dhcp` and comes back with `service dhcp`', () => {
    const { run, on } = bench([lan('R1', '10.0.0.1', pool), { hostname: 'PC', kind: 'pc' }], [['R1 Gi0/0', 'PC Eth0']]);
    on('R1', 'conf t\nno service dhcp\nend');
    on('PC', 'ipconfig /renew');
    run.settle(20);
    expect(on('PC', 'ipconfig')).not.toMatch(/ 10\.0\.0\.\d/);
    on('R1', 'conf t\nservice dhcp\nend');
    on('PC', 'ipconfig /renew');
    run.settle(20);
    expect(on('PC', 'ipconfig')).toMatch(/ 10\.0\.0\.\d/);
  });

  it('asks with the address of the network card as it is now, so a manual binding matches', () => {
    const { run, on } = bench(
      [lan('R1', '10.0.0.1', 'exit\nip dhcp pool PRINTER\nhost 10.0.0.50 255.255.255.0\nclient-identifier 0102.aa00.0000.50'), { hostname: 'PC', kind: 'pc', mac: '02aa.0000.0050' } as Spec],
      [['R1 Gi0/0', 'PC Eth0']],
    );
    on('PC', 'ipconfig /renew');
    run.settle(20);
    expect(on('PC', 'ipconfig')).toContain('10.0.0.50');
  });

  it('shows how a router port got its address', () => {
    const { run, on } = bench([lan('R1', '10.0.0.1', pool), { hostname: 'R2', kind: 'router', config: 'conf t\ninterface g0/0\nip address dhcp\nno shutdown' }], [['R1 Gi0/0', 'R2 Gi0/0']]);
    run.settle(30);
    expect(on('R2', 'show ip interface brief')).toMatch(/GigabitEthernet0\/0 +10\.0\.0\.\d+ +YES DHCP /);
  });

  it('keeps a DHCPv6 address when the PC asks again', () => {
    const { run, on } = bench(
      [
        { hostname: 'R1', kind: 'router', config: 'conf t\nipv6 unicast-routing\nipv6 dhcp pool V6\naddress prefix 2001:db8:1::/64\nexit\ninterface g0/0\nipv6 address 2001:db8:1::1/64\nipv6 nd managed-config-flag\nipv6 nd prefix default no-autoconfig\nipv6 dhcp server V6\nno shutdown' },
        { hostname: 'PC', kind: 'pc' },
      ],
      [['R1 Gi0/0', 'PC Eth0']],
    );
    run.settle(10);
    expect(on('PC', 'ipv6config autoconfig')).toMatch(/2001:db8:1:/i);
    expect(on('PC', 'ipv6config autoconfig')).toMatch(/2001:db8:1:/i);
  });
});

describe('servers', () => {
  const inside: Spec[] = [
    { hostname: 'WEB', kind: 'server', ip: '192.168.1.80/24', gateway: '192.168.1.1' },
    { hostname: 'R1', kind: 'router', config: 'conf t\ninterface g0/0\nip address 192.168.1.1 255.255.255.0\nip nat inside\nno shutdown\ninterface g0/1\nip address 203.0.113.1 255.255.255.0\nip nat outside\nno shutdown\nexit\nip nat inside source static tcp 192.168.1.80 80 interface g0/1 8080\nsnmp-server community DOC ro' },
    { hostname: 'OUT', kind: 'server', ip: '203.0.113.9/24', gateway: '203.0.113.1' },
  ];
  const links: [string, string][] = [['WEB Eth0', 'R1 Gi0/0'], ['R1 Gi0/1', 'OUT Eth0']];

  it('curl reaches a web server behind a forwarded port', () => {
    const { on } = bench(inside, links);
    on('OUT', 'ping -c 2 203.0.113.1');
    expect(on('OUT', 'curl http://203.0.113.1:8080')).toContain('OneNetLab');
    expect(on('OUT', 'curl http://203.0.113.1:81')).toMatch(/Failed to connect/);
  });

  it('snmpget takes -v2c as one word', () => {
    const { on } = bench(inside, links);
    expect(on('OUT', 'snmpget -v2c -c DOC 203.0.113.1 sysName.0')).toMatch(/STRING: "?R1/);
  });
});

describe('switch and router output', () => {
  it('removes a static MAC entry typed with its interface', () => {
    const { on } = bench([{ hostname: 'SW1', kind: 'switch' }], []);
    on('SW1', 'conf t\nmac address-table static 0200.0000.0001 vlan 1 interface g0/1\nend');
    expect(on('SW1', 'show mac address-table static')).toContain('0200.0000.0001');
    expect(on('SW1', 'conf t\nno mac address-table static 0200.0000.0001 vlan 1 interface g0/1')).toBe('');
    expect(on('SW1', 'end\nshow mac address-table static')).not.toContain('0200.0000.0001');
  });

  it('shows port security aging as it is set', () => {
    const { on } = bench([{ hostname: 'SW1', kind: 'switch' }], []);
    on('SW1', 'conf t\ninterface g0/1\nswitchport mode access\nswitchport port-security\nswitchport port-security aging time 10\nswitchport port-security aging type inactivity\nend');
    expect(on('SW1', 'show port-security interface g0/1')).toMatch(/Aging Time +: 10 mins\nAging Type +: Inactivity/);
  });

  it('names what a track object watches, and writes its decrement back', () => {
    const { on } = bench([lan('R1', '10.0.0.1', 'standby 1 ip 10.0.0.254\nstandby 1 track 1 decrement 20\nexit\ntrack 1 interface g0/1 line-protocol')], []);
    expect(on('R1', 'show track')).toContain('Line protocol is Down');
    expect(on('R1', 'show running-config')).toContain('standby 1 track 1 decrement 20');
  });
});

describe('checks', () => {
  it('reads the area and the cost of an OSPF interface', () => {
    const { passes } = bench([lan('R1', '10.0.0.1', 'ip ospf cost 50\nexit\nrouter ospf 1\nnetwork 10.0.0.0 0.0.0.255 area 2'), lan('R2', '10.0.0.2')], [['R1 Gi0/0', 'R2 Gi0/0']]);
    const of = (more: object) => passes({ type: 'ospfInterface', device: 'R1', interface: 'Gi0/0', ...more } as Check);
    expect([of({ area: 2 }), of({ area: 0 }), of({ cost: 50 }), of({ cost: 1 })]).toEqual([true, false, true, false]);
  });

  it('sees an IPsec tunnel between routers, only while it is up', () => {
    const side = (name: string, own: string, peer: string, mine: string, theirs: string): Spec => ({
      hostname: name, kind: 'router',
      config: `conf t\ninterface g0/0\nip address ${mine}.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address ${own} 255.255.255.252\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 ${peer}\ncrypto isakmp policy 10\nencryption aes 256\nhash sha256\nauthentication pre-share\ngroup 14\nexit\ncrypto isakmp key K address ${peer}\ncrypto ipsec transform-set T esp-aes 256 esp-sha256-hmac\nexit\naccess-list 110 permit ip ${mine}.0 0.0.0.255 ${theirs}.0 0.0.0.255\ncrypto map M 10 ipsec-isakmp\nset peer ${peer}\nset transform-set T\nmatch address 110\nexit\ninterface g0/1\ncrypto map M`,
    });
    const { on, passes } = bench(
      [side('R1', '203.0.113.1', '203.0.113.2', '10.1.0', '10.2.0'), side('R2', '203.0.113.2', '203.0.113.1', '10.2.0', '10.1.0'), { hostname: 'A', kind: 'pc', ip: '10.1.0.10/24', gateway: '10.1.0.1' }, { hostname: 'B', kind: 'pc', ip: '10.2.0.10/24', gateway: '10.2.0.1' }],
      [['R1 Gi0/1', 'R2 Gi0/1'], ['A Eth0', 'R1 Gi0/0'], ['B Eth0', 'R2 Gi0/0']],
    );
    const up = () => passes({ type: 'vpnTunnel', device: 'R1', peer: '203.0.113.2' });
    expect(up()).toBe(false);
    on('A', 'ping 10.2.0.10');
    expect(up()).toBe(true);
  });
});
