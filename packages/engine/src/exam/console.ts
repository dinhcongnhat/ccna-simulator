import { CliSession } from '../cli/session';
import type { Shell } from '../cli/remote';
import { createShell } from '../cli/shells';
import { IosDevice } from '../devices/ios-device';
import { LabRun } from '../labs/run';
import type { LabTopology, LabDeviceSpec } from '../labs/types';

export type ConsoleAction = { device: string; line: string };
type Node = LabDeviceSpec & { key: string };
type Scenario = { devices: Node[]; links: LabTopology['links'] };
const pc = (key: string, hostname: string, at: [number, number], ip: string, gateway: string): Node => ({
  key,
  hostname,
  kind: 'pc',
  at,
  ip: ip + '/24',
  gateway,
});
const hostA = pc('left', 'PC-A', [0, 120], '192.168.10.10', '192.168.10.1');
const hostB = pc('right', 'PC-B', [600, 120], '192.168.10.20', '192.168.10.1');
const vlan = 'configure terminal\nvlan 10\nvlan 20\nvlan 999\nexit\n';
const edge = 'interface g0/1\nswitchport mode access\nswitchport access vlan 10\nno shut\n';
const trunk = 'interface g0/8\nswitchport mode trunk\nswitchport trunk native vlan 999\n';
function ipv6(key: string, id: number, x: number): Node {
  return {
    key,
    hostname: 'R' + id,
    kind: 'router',
    at: [x, 120],
    config:
      'configure terminal\ninterface g0/0\nipv6 address 2001:db8:3' +
      id +
      '::1/64\nipv6 address fe80::' +
      id +
      ' link-local\nno shut\ninterface g0/1\nipv6 address 2001:db8:312::' +
      id +
      '/64\nipv6 address fe80::' +
      id +
      ' link-local\nno shut',
  };
}
// Revision 1. Keys stay fixed when a candidate renames a device.
export const scenarios: Record<string, Scenario> = {
  'exam-acl': {
    devices: [
      {
        key: 'edge',
        hostname: 'R1',
        kind: 'router',
        at: [400, 120],
        config:
          'configure terminal\naccess-list 99 permit 192.168.10.0 0.0.0.255\ninterface g0/0\nip address 192.168.10.1 255.255.255.0\nno shut\ninterface g0/1\nip address 192.168.20.1 255.255.255.0\nno shut',
      },
      {
        key: 'access',
        hostname: 'S1',
        kind: 'switch',
        at: [200, 120],
        config: vlan + 'interface range g0/1 - 3\nswitchport mode access\nswitchport access vlan 10',
      },
      { ...hostA, at: [0, 0] },
      { ...hostB, at: [0, 240] },
      pc('service', 'SERVICE', [600, 120], '192.168.20.30', '192.168.20.1'),
    ],
    links: [
      ['PC-A Eth0', 'S1 Gi0/1'],
      ['PC-B Eth0', 'S1 Gi0/2'],
      ['S1 Gi0/3', 'R1 Gi0/0'],
      ['R1 Gi0/1', 'SERVICE Eth0'],
    ],
  },
  'exam-trunk': {
    devices: [
      { key: 'west', hostname: 'SW1', kind: 'switch', at: [200, 120], config: vlan + edge + trunk + 'switchport trunk allowed vlan 20' },
      {
        key: 'east',
        hostname: 'SW2',
        kind: 'switch',
        at: [400, 120],
        config: vlan + edge + 'switchport access vlan 20\n' + trunk + 'switchport trunk allowed vlan 10,20',
      },
      hostA,
      hostB,
    ],
    links: [
      ['PC-A Eth0', 'SW1 Gi0/1'],
      ['SW1 Gi0/8', 'SW2 Gi0/8'],
      ['SW2 Gi0/1', 'PC-B Eth0'],
    ],
  },
  'exam-ipv6': {
    devices: [
      ipv6('west', 1, 200),
      ipv6('east', 2, 400),
      { ...hostA, ipv6: '2001:db8:31::10/64', gateway6: '2001:db8:31::1' },
      { ...hostB, ipv6: '2001:db8:32::20/64', gateway6: '2001:db8:32::1' },
    ],
    links: [
      ['PC-A Eth0', 'R1 Gi0/0'],
      ['R1 Gi0/1', 'R2 Gi0/1'],
      ['R2 Gi0/0', 'PC-B Eth0'],
    ],
  },
  'exam-branch': {
    devices: [
      { key: 'edge', hostname: 'R1', kind: 'router', at: [200, 120] },
      hostA,
      pc('service', 'PC-B', [400, 120], '192.168.20.20', '192.168.20.1'),
    ],
    links: [
      ['PC-A Eth0', 'R1 Gi0/0'],
      ['PC-B Eth0', 'R1 Gi0/1'],
    ],
  },
  'exam-office': {
    devices: [{ key: 'access', hostname: 'SW1', kind: 'switch', at: [200, 120] }, hostA, { ...hostB, at: [400, 120] }],
    links: [
      ['PC-A Eth0', 'SW1 Gi0/1'],
      ['PC-B Eth0', 'SW1 Gi0/2'],
    ],
  },
};

export class ExamConsole {
  readonly run: LabRun;
  readonly spec: Scenario;
  readonly shells = new Map<string, Shell>();
  readonly log: ConsoleAction[] = [];
  constructor(id: string, actions: ConsoleAction[] = []) {
    if (!Object.hasOwn(scenarios, id)) throw Error('Unknown lab');
    this.spec = scenarios[id]!;
    this.run = new LabRun({
      id,
      domain: '1.0',
      blueprint: [],
      title: id,
      summary: '',
      briefing: '',
      kind: 'challenge',
      difficulty: 2,
      topology: this.spec,
      solution: {},
      objectives: [],
    });
    for (const n of this.spec.devices) {
      const d = this.run.device(n.hostname);
      const shell = d instanceof IosDevice ? new CliSession(d, { loggedIn: true, privilege: 15 }) : createShell(d);
      this.shells.set(n.key, {
        get prompt() {
          return shell.prompt;
        },
        get instantHelp() {
          return shell.instantHelp;
        },
        get historyGroup() {
          return shell.historyGroup;
        },
        get masked() {
          return shell.masked;
        },
        complete: (line) => shell.complete?.(line),
        drain: () => shell.drain?.() ?? '',
        execute: (line) => {
          if (line.endsWith('?') && shell.instantHelp) return shell.execute(line);
          if (this.log.length >= 500 || line.length > 256 || /[\x00-\x1f\x7f]/.test(line)) return '% Exam input limit';
          if (shell.masked || /\b(password|secret|username|telnet|ssh)\b/i.test(line)) return '% Credentials are disabled in this session';
          const result = shell.execute(line);
          this.log.push({ device: n.key, line });
          return result;
        },
      });
    }
    for (const { device, line } of actions) {
      const shell = this.shells.get(device);
      if (!shell) throw Error('Unknown device');
      shell.execute(line);
    }
  }
}
