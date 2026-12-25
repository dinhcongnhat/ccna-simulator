import { ExamConsole, Switch, evaluate, type Check, type ConsoleAction } from '@ccna-sim/engine';

type Objective = { label: string; checks: Check[] };
function ports(device: string, port: string, vlan: number): Objective {
  return {
    label: device + ' · ' + port + ' · access VLAN ' + vlan,
    checks: [
      { type: 'accessVlan', device, interface: port, vlan },
      { type: 'interfaceUp', device, interface: port },
    ],
  };
}
function address(port: string, ip: string): Objective {
  return {
    label: 'R1 · ' + port + ' · ' + ip + '/24',
    checks: [
      { type: 'interfaceIp', device: 'R1', interface: port, address: ip, prefix: 24 },
      { type: 'interfaceUp', device: 'R1', interface: port },
    ],
  };
}
const ping = (ip: string): Objective => ({
  label: 'PC-A → PC-B · ping ' + ip,
  checks: [{ type: 'ping', from: 'PC-A', to: ip, expect: 'success' }],
});
export type Task = { id: string; title: string; objectives: Objective[] };
const tasks: Task[] = [
  {
    id: 'exam-office',
    title: 'VLAN · SALES',
    objectives: [
      { label: 'SW1 · VLAN 30 · SALES', checks: [{ type: 'vlan', device: 'SW1', id: 30, name: 'SALES' }] },
      ports('SW1', 'Gi0/1', 30),
      ports('SW1', 'Gi0/2', 30),
      ping('192.168.10.20'),
    ],
  },
  {
    id: 'exam-branch',
    title: 'IPv4 · R1',
    objectives: [address('Gi0/0', '192.168.10.1'), address('Gi0/1', '192.168.20.1'), ping('192.168.20.20')],
  },
  {
    id: 'exam-trunk',
    title: '802.1Q · SW1 ↔ SW2',
    objectives: [
      ...['SW1', 'SW2'].flatMap((device): Objective[] => [
        ports(device, 'Gi0/1', 10),
        {
          label: device + ' · Gi0/8 · trunk 10,20 · native 999',
          checks: [
            { type: 'trunk', device, interface: 'Gi0/8', nativeVlan: 999, allowed: [10, 20] },
            { type: 'interfaceUp', device, interface: 'Gi0/8' },
          ],
        },
      ]),
      ping('192.168.10.20'),
    ],
  },
];

export function schedule(count: number) {
  if (count < 2) return [];
  const positions = [Math.min(5, Math.floor(count / 2))];
  if (count >= 15) positions.push(Math.floor(count * (count >= 30 ? 0.4 : 0.75)));
  if (count >= 30) positions.push(Math.floor(count * 0.75));
  return positions.map((after, i) => ({ after, task: tasks[i]! }));
}

export type Logs = Record<string, ConsoleAction[]>;
export function assess(task: Task, commands: ConsoleAction[]) {
  const { run } = new ExamConsole(task.id, commands);
  run.topology.converge();
  run.settle(4);
  return task.objectives.map(({ checks }) =>
    checks.every((test) => {
      if (test.type === 'accessVlan' || test.type === 'trunk') {
        const sw = run.device(test.device);
        if (!(sw instanceof Switch) || sw.iface(test.interface).dtp) return false;
      }
      return evaluate(test, (n) => run.device(n)).pass;
    }),
  );
}
