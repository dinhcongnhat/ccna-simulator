/** Stacks of switches: `show switch`, member numbers and priorities, stack ports, provisioning and switchover. */
import { layoutOf } from '../devices/ports';
import { MAX_MEMBER_NUMBER, STACK_MODELS, modelOf, type Stack, type StackMember } from '../devices/stack';
import type { Switch } from '../devices/switch';
import { CONFIG_MODES, EXEC, INVALID, requireSwitch, type Command, type Mode, type Session } from './common';

/** Switches that are not stacked do not know these commands. */
export function requireStack(s: Session): { sw: Switch; stack: Stack } {
  const sw = requireSwitch(s);
  if (!sw.stack) throw new Error(INVALID);
  return { sw, stack: sw.stack };
}

function memberOf(s: Session, text: string): { sw: Switch; stack: Stack; m: StackMember } {
  const { sw, stack } = requireStack(s);
  const n = numberOf(text);
  const m = stack.member(n);
  if (!m) throw new Error(`Switch ${n} is not present in the stack`);
  return { sw, stack, m };
}

function numberOf(text: string, max = MAX_MEMBER_NUMBER): number {
  if (!/^\d{1,2}$/.test(text) || Number(text) < 1 || Number(text) > max) throw new Error(INVALID);
  return Number(text);
}

const stackable = (sw: Switch): boolean => Object.values(STACK_MODELS).includes(layoutOf(sw.interfaces.filter((i) => i.kind === 'physical')));
function alone(sw: Switch): string {
  const mac = sw.ports[0]!.mac;
  return [
    `Switch/Stack Mac Address : ${mac} - Local Mac Address`,
    'Mac persistency wait time: Indefinite',
    '                                             H/W   Current',
    'Switch#   Role    Mac Address     Priority Version  State ',
    '------------------------------------------------------------',
    `*${'1'.padEnd(9)}${'Active'.padEnd(9)}${mac.padEnd(16)}${'1'.padStart(5)}      V01     Ready`,
  ].join('\n');
}

const active = (stack: Stack): number => stack.active?.number ?? 0;

export function showSwitch(stack: Stack, only?: StackMember): string {
  const wait = stack.macTimer === 0 ? 'Indefinite' : stack.macTimer === undefined ? 'Disabled' : `${stack.macTimer} mins`;
  const rows: { number: number; line: string }[] = stack.members.map((m) => {
    const role = m.role ?? 'Member';
    const mac = m.role || m.bootsAt !== undefined ? stack.macOf(m) : '0000.0000.0000';
    return { number: m.number, line: `${m.number === active(stack) ? '*' : ' '}${String(m.number).padEnd(9)}${role.padEnd(9)}${mac.padEnd(16)}${String(m.role ? m.priority : 0).padStart(5)}      ${m.role ? 'V01' : '0  '}     ${stack.stateOf(m)}` };
  });
  for (const n of stack.provisioned.keys()) rows.push({ number: n, line: ` ${String(n).padEnd(9)}${'Member'.padEnd(9)}${'0000.0000.0000'.padEnd(16)}${'0'.padStart(5)}      0       Provisioned` });
  const shown = only ? rows.filter((r) => r.number === only.number) : rows.sort((a, b) => a.number - b.number);
  return [
    `Switch/Stack Mac Address : ${stack.mac} - ${stack.active && stack.macOf(stack.active) === stack.mac ? 'Local Mac Address' : 'Foreign Mac Address'}`,
    `Mac persistency wait time: ${wait}`,
    '                                             H/W   Current',
    'Switch#   Role    Mac Address     Priority Version  State ',
    '------------------------------------------------------------',
    ...shown.map((r) => r.line),
  ].join('\n');
}

const PORTS = [1, 2] as const;
const portState = (stack: Stack, m: StackMember, p: 1 | 2) => (stack.neighbor(m, p) ? 'OK' : 'DOWN');
const neighborOf = (stack: Stack, m: StackMember, p: 1 | 2) => String(stack.neighbor(m, p)?.number ?? 'None');
const here = (stack: Stack) => stack.byNumber().filter((m) => m.role);

function showNeighbors(stack: Stack): string {
  return ['  Switch #    Port 1       Port 2', '  --------    ------       ------', ...here(stack).map((m) => `      ${String(m.number).padEnd(10)}${neighborOf(stack, m, 1).padEnd(13)}${neighborOf(stack, m, 2)}`)].join('\n');
}

function showPorts(stack: Stack): string {
  return ['  Switch #    Port 1       Port 2', '  --------    ------       ------', ...here(stack).map((m) => `    ${String(m.number).padEnd(12)}${portState(stack, m, 1).padEnd(13)}${portState(stack, m, 2)}`)].join('\n');
}

function showDetail(stack: Stack): string {
  return [
    showSwitch(stack),
    '',
    '',
    '         Stack Port Status             Neighbors     ',
    'Switch#  Port 1     Port 2           Port 1   Port 2 ',
    '--------------------------------------------------------',
    ...here(stack).map((m) => `  ${String(m.number).padEnd(10)}${portState(stack, m, 1).padEnd(11)}${portState(stack, m, 2).padEnd(17)}${neighborOf(stack, m, 1).padEnd(9)}${neighborOf(stack, m, 2)}`),
  ].join('\n');
}

function showPortSummary(stack: Stack): string {
  const yes = (up: boolean) => (up ? 'Yes' : 'No');
  return [
    'Sw#/Port#  Port Status  Neighbor  Cable Length  Link OK  Link Active  Sync OK  In Loopback',
    '-------------------------------------------------------------------------------------------',
    ...here(stack).flatMap((m) => PORTS.map((p) => {
      const up = Boolean(stack.neighbor(m, p));
      return `${`${m.number}/${p}`.padEnd(11)}${(up ? 'OK' : 'Down').padEnd(13)}${neighborOf(stack, m, p).padEnd(10)}${(up ? '50cm' : 'No cable').padEnd(14)}${yes(up).padEnd(9)}${yes(up).padEnd(13)}${yes(up).padEnd(9)}No`;
    })),
  ].join('\n');
}

function showRing(stack: Stack): string {
  return [`Stack Ring Speed        : ${stack.fullRing || stack.members.length === 1 ? 480 : 240}G`, `Stack Ring Configuration: ${stack.fullRing ? 'Full' : 'Half'}`, 'Stack Ring Protocol     : StackWise'].join('\n');
}

function showRedundancy(sw: Switch, stack: Stack): string {
  const standby = stack.standby;
  const block = (m: StackMember, state: string) => ['', `${state === 'ACTIVE' ? 'Current' : 'Peer'} Processor Information :`, '------------------------------', `               ${state === 'ACTIVE' ? 'Active' : 'Standby'} Location = slot ${m.number}`, `        Current Software state = ${state}`, `                 Image Version = ${sw.software}`];
  return [
    'Redundant System Information :',
    '------------------------------',
    `     Switchovers system experienced = ${stack.switchovers}`,
    `                 Hardware Mode = ${standby ? 'Duplex' : 'Simplex'}`,
    `    Configured Redundancy Mode = sso`,
    `     Operating Redundancy Mode = ${standby ? 'sso' : 'Non-redundant'}`,
    `                Communications = ${standby ? 'Up' : 'Down      Reason: Failure'}`,
    ...(stack.active ? block(stack.active, 'ACTIVE') : []),
    ...(standby ? block(standby, 'STANDBY HOT') : ['', 'Peer (slot: 0) information is not available because it is in \'DISABLED\' state']),
  ].join('\n');
}

function showStates(stack: Stack): string {
  const standby = stack.standby;
  return [
    '       my state = 13 -ACTIVE ',
    `     peer state = ${standby ? '8  -STANDBY HOT' : '1  -DISABLED'} `,
    `           Mode = ${standby ? 'Duplex' : 'Simplex'}`,
    `        Unit ID = ${active(stack)}`,
    '',
    `Redundancy Mode (Operational) = ${standby ? 'sso' : 'Non-redundant'}`,
    'Redundancy Mode (Configured)  = sso',
    `Redundancy State              = ${standby ? 'sso' : 'Non Redundant'}`,
    `     Manual Swact = ${standby ? 'enabled' : 'disabled'}`,
  ].join('\n');
}

/** The table of members at the end of `show version`. */
export function stackVersion(sw: Switch): string[] {
  const stack = sw.stack;
  if (!stack) return [];
  return [
    '',
    'Switch Ports Model              SW Version        SW Image              Mode   ',
    '------ ----- -----              ----------        ----------            ----   ',
    ...here(stack).map((m) => `${m.role === 'Active' ? '*' : ' '}${String(m.number).padStart(5)} ${String(stack.portsOf(m).length).padEnd(5)} ${modelOf(m.layout).toUpperCase().padEnd(18)} 03.07.05E         cat3k_caa-universalk9 INSTALL`),
  ];
}

export function stackInventory(sw: Switch, serial: string): string[] {
  return sw.stack!.byNumber().filter((m) => m.role).flatMap((m) => {
    const pid = modelOf(m.layout).toUpperCase();
    return [`NAME: "Switch ${m.number}", DESCR: "${pid}"`, `PID: ${pid.padEnd(19)}, VID: V01  , SN: ${serial}${m.place + 1}`, ''];
  });
}

const RENUMBER = 'WARNING: Changing the switch number may result in a configuration change for that switch. The interface configuration associated with the old switch number will remain as a provisioned configuration. New Switch Number will be effective after next reboot. Do you want to continue?[y/n]? [yes]: ';
const yes = (a: string) => ['', 'y', 'yes'].includes(a.trim().toLowerCase());

/** The 3850 has these in privileged EXEC and the 3750 in global configuration. Either works. */
const MEMBER: Mode[] = ['privileged', ...CONFIG_MODES];

function leave(s: Session, prompt: string, m: StackMember, stack: Stack, sw: Switch): string {
  s.io.ask(prompt, (a) => {
    if (!yes(a)) return '';
    stack.reload(m);
    sw.network?.converge();
    return '';
  });
  return '';
}

export const STACK_COMMANDS: Command[] = [
  { syntax: 'show switch', modes: EXEC, help: 'Members of the switch stack', run: (s) => {
    const sw = requireSwitch(s);
    // A switch with stack ports is a stack of one until it gets company.
    return sw.stack || !stackable(sw) ? showSwitch(requireStack(s).stack) : alone(sw);
  } },
  { syntax: 'show switch <1-9>', modes: EXEC, help: 'One member of the stack', run: (s, [n]) => {
    const { stack, m } = memberOf(s, n!);
    return showSwitch(stack, m);
  } },
  { syntax: 'show switch detail', modes: EXEC, help: 'Members, stack ports and neighbors', run: (s) => showDetail(requireStack(s).stack) },
  { syntax: 'show switch neighbors', modes: EXEC, help: 'Which member each stack port reaches', run: (s) => showNeighbors(requireStack(s).stack) },
  { syntax: 'show switch stack-ports', modes: EXEC, help: 'State of the stack ports', run: (s) => showPorts(requireStack(s).stack) },
  { syntax: 'show switch stack-ports summary', modes: EXEC, help: 'State of the stack ports and cables', run: (s) => showPortSummary(requireStack(s).stack) },
  { syntax: 'show switch stack-ring speed', modes: EXEC, help: 'Speed of the stack ring, and whether it is closed', run: (s) => showRing(requireStack(s).stack) },
  { syntax: 'session switch <1-9>', modes: ['privileged'], help: 'Console of a member that lost touch with this stack and runs on by itself', run: (s, [n]) => {
    const { sw, stack } = requireStack(s);
    const m = stack.members.find((x) => x.number === numberOf(n!));
    if (!m) throw new Error(`Switch ${n} is not present in the stack`);
    const unit = sw.unitOf(m.place);
    if (unit === sw) return m.role ? `Switch ${n} is part of this stack: this is its console already.` : `% Switch ${n} does not answer`;
    s.io.open({ shell: s.spawn(unit, 1, undefined), host: `switch ${n}` });
    return `Trying switch ${n} ... Open`;
  } },
  { syntax: 'show redundancy', modes: EXEC, help: 'Active and standby supervisor', run: (s) => {
    const { sw, stack } = requireStack(s);
    return showRedundancy(sw, stack);
  } },
  { syntax: 'show redundancy states', modes: EXEC, help: 'Redundancy state in short', run: (s) => showStates(requireStack(s).stack) },

  { syntax: 'switch <1-9> priority <1-15>', modes: MEMBER, help: 'Priority in the election of the active switch', run: (s, [n, p]) => {
    memberOf(s, n!).m.priority = numberOf(p!, 15);
  } },
  { syntax: 'switch <1-9> renumber <1-9>', modes: MEMBER, help: 'New number for a member, from its next boot', run: (s, [n, to]) => {
    const { m } = memberOf(s, n!);
    const next = numberOf(to!);
    s.io.ask(RENUMBER, (a) => {
      if (yes(a)) m.next = next === m.number ? undefined : next;
      return '';
    });
    return '';
  } },
  { syntax: 'switch <1-9> stack port <1-2> <enable|disable>', modes: ['privileged'], help: 'Enable or disable a stack port', choices: ['enable', 'disable'], run: (s, [n, p, what]) => {
    const { sw, stack, m } = memberOf(s, n!);
    const port = numberOf(p!, 2) as 1 | 2;
    const up = 'enable'.startsWith(what!.toLowerCase()) && what!.length > 0;
    if (!up && !'disable'.startsWith(what!.toLowerCase())) throw new Error(INVALID);
    s.io.ask('Enabling/disabling a stack port may cause undesired stack changes. Continue?[confirm]', (a) => {
      if (!yes(a)) return '';
      try {
        stack.setPort(m, port, up);
      } catch (err) {
        return `% ${(err as Error).message}`;
      }
      sw.network?.converge();
      return '';
    });
    return '';
  } },
  { syntax: 'switch <1-9> provision <type>', modes: CONFIG_MODES, help: 'Expect a switch of a type under this number', run: (s, [n, type]) => requireStack(s).stack.provision(numberOf(n!), type!) },
  { syntax: 'no switch <1-9> provision', modes: CONFIG_MODES, help: 'Stop expecting a switch under this number', run: (s, [n]) => requireStack(s).stack.unprovision(numberOf(n!)) },
  { syntax: 'stack-mac persistent timer', modes: CONFIG_MODES, help: 'Take the MAC address of a new active switch after 4 minutes', run: (s) => void (requireStack(s).stack.macTimer = 4) },
  { syntax: 'stack-mac persistent timer <0-60>', modes: CONFIG_MODES, help: 'Minutes until the stack changes its MAC address, 0 for never', run: (s, [t]) => {
    if (!/^\d{1,2}$/.test(t!) || Number(t) > 60) throw new Error(INVALID);
    requireStack(s).stack.macTimer = Number(t);
  } },
  { syntax: 'no stack-mac persistent timer', modes: CONFIG_MODES, help: 'Change the MAC address of the stack with its active switch at once', run: (s) => void (requireStack(s).stack.macTimer = undefined) },
  { syntax: 'reload slot <1-9>', modes: ['privileged'], help: 'Reload one member of the stack', run: (s, [n]) => {
    const { sw, stack, m } = memberOf(s, n!);
    if (!stack.canLose(m)) throw new Error('This is the only running member. Use reload.');
    return leave(s, 'Proceed with reload? [confirm]', m, stack, sw);
  } },
  { syntax: 'redundancy force-switchover', modes: ['privileged'], help: 'Hand over to the standby switch', run: (s) => {
    const { sw, stack } = requireStack(s);
    if (!stack.standby || !stack.active) throw new Error('Standby is not ready, switchover is not possible');
    return leave(s, 'System configuration will be handed to the standby. Proceed with switchover to standby RP? [confirm]', stack.active, stack, sw);
  } },
];
