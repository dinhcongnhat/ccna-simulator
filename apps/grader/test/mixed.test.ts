import { expect, it } from 'vitest';
import { gradeConsole } from '../src/mixed';
const cli = (device: string, lines: string) => ('conf t\n' + lines + '\nend\nwrite memory').split('\n').map((line) => ({ device, line }));
const cases = [
  [
    'exam-branch',
    cli('edge', 'int g0/0\nip address 192.168.10.1 255.255.255.0\nno shut\nint g0/1\nip address 192.168.20.1 255.255.255.0\nno shut'),
  ],
  ['exam-office', cli('access', 'vlan 30\nname SALES\nint range g0/1 - 2\nswitchport mode access\nswitchport access vlan 30')],
  ['exam-trunk', [...cli('west', 'int g0/8\nswitchport trunk allowed vlan 10,20'), ...cli('east', 'int g0/1\nswitchport access vlan 10')]],
  [
    'exam-ipv6',
    [
      ...cli('west', 'ipv6 unicast-routing\nipv6 route 2001:db8:32::/64 g0/1 fe80::2'),
      ...cli('east', 'ipv6 unicast-routing\nipv6 route 2001:db8:31::10/128 2001:db8:312::1'),
    ],
  ],
  [
    'exam-acl',
    cli(
      'edge',
      'access-list 101 permit icmp host 192.168.10.20 host 192.168.20.30\naccess-list 101 deny ip 192.168.10.0 0.0.0.255 host 192.168.20.30\naccess-list 101 permit ip any any\ninterface g0/0\nip access-group 101 in',
    ),
  ],
] as const;
for (const [name, actions] of cases)
  it(name + ' replays CLI commands and checks save', () => {
    expect(gradeConsole(name, []).earnedPoints).toBeLessThan(1);
    const result = gradeConsole(name, actions);
    expect(result.results.filter((r) => !r.ok)).toEqual([]);
    expect(result.earnedPoints).toBe(1);
    expect(gradeConsole(name, actions.slice(0, -1)).earnedPoints).toBeLessThan(1);
  });

it('rejects changed PC settings and unrelated IPv6 changes', () => {
  const trunk = gradeConsole('exam-trunk', [...cases[2][1], { device: 'left', line: 'ipconfig 192.168.10.10 255.255.255.0 192.168.10.2' }]);
  expect(trunk.earnedPoints).toBe(0);
  const changed = gradeConsole('exam-ipv6', [...cases[3][1], ...cli('west', 'int g0/2\nip address 10.1.2.3 255.255.255.0')]);
  expect(changed.earnedPoints).toBeLessThan(1);
});
