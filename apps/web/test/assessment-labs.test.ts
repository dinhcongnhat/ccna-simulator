import { it, expect } from 'vitest';
import { schedule, assess } from '../src/features/academy/labTasks';

it('places labs between existing questions with no duplicate positions', () => {
  for (const length of [0, 1, 2, 5, 10, 15, 20, 30, 51, 100, 246]) {
    const slots = schedule(length).map((s) => s.after);
    expect(slots.every((n) => n > 0 && n < length)).toBe(true);
    expect(new Set(slots).size).toBe(slots.length);
  }
  expect(schedule(20).map((s) => s.after)).toEqual([5, 15]);
});
const cli = (device: string, lines: string) =>
  ('conf t\n' + lines + '\nend').split('\n').map((line) => ({ device, line }));
const examples = [
  cli('access', 'vlan 30\nname SALES\nint range g0/1 - 2\nswitchport mode access\nswitchport access vlan 30'),
  cli(
    'edge',
    'int g0/0\nip address 192.168.10.1 255.255.255.0\nno shut\nint g0/1\nip address 192.168.20.1 255.255.255.0\nno shut',
  ),
  [
    ...cli('west', 'int g0/8\nswitchport trunk allowed vlan 10,20'),
    ...cli('east', 'int g0/1\nswitchport access vlan 10'),
  ],
];
schedule(100).forEach(({ task }, i) =>
  it('grades actual configuration for ' + task.id, () => {
    expect(assess(task, [])).toContain(false);
    expect(assess(task, examples[i]!)).not.toContain(false);
    expect(assess(task, examples[i]!.slice(0, 3))).toContain(false);
  }),
);
