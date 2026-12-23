import { shortName, type Interface } from '../devices/device';
import type { Switch } from '../devices/switch';
import { newPortAuth, type AuthMethod, type AuthSession, type HostMode, type PortAuth } from '../switching/dot1x';
import { EXEC, INVALID, L2_IF_MODES, abbrev, iface, int, requireSwitch, vlanId, wrong, type Command, type Session } from './common';
import { knobs } from './kept';

/** 802.1X and MAC authentication bypass on access ports. */

const PORT = L2_IF_MODES;
const HOSTS: HostMode[] = ['single-host', 'multi-host', 'multi-domain', 'multi-auth'];
const VIOLATIONS: PortAuth['violation'][] = ['shutdown', 'restrict', 'protect', 'replace'];
const CONTROLS: Record<string, PortAuth['control']> = { auto: 'auto', 'force-authorized': 'force-authorized', 'force-unauthorized': 'force-unauthorized' };

function port(s: Session): Interface {
  requireSwitch(s);
  const i = iface(s);
  if (i.kind !== 'physical') throw new Error(INVALID);
  return i;
}

function auth(s: Session): PortAuth {
  const i = port(s);
  return (i.auth ??= newPortAuth());
}

function pick<T extends string>(word: string | undefined, list: readonly T[]): T {
  const hit = list.find((x) => x === word) ?? list.find((x) => abbrev(word, x));
  if (!hit) throw wrong(word ?? '');
  return hit;
}

/** One setting, with the `no` form that puts the default back. */
function setting<K extends keyof PortAuth>(syntax: string, help: string, key: K, value: (s: Session, args: string[]) => PortAuth[K], choices?: string[]): Command[] {
  const bare = syntax.replace(/ <[^>]+>/g, '');
  const no: Command = { syntax: `no ${bare}`, modes: PORT, help: 'Back to the default', run: (s) => void (auth(s)[key] = newPortAuth()[key]) };
  // `no authentication event fail` is enough: the action need not be named.
  const short: Command[] = bare.includes(' action ') ? [{ ...no, syntax: `no ${bare.replace(/ action .*/, '')}` }] : [];
  return [{ syntax, modes: PORT, help, ...(choices ? { choices } : {}), run: (s, a) => void (auth(s)[key] = value(s, a as string[])) }, no, ...short];
}

const methods = (text: string | undefined): AuthMethod[] => [...new Set((text ?? '').trim().split(/\s+/).map((w) => pick<AuthMethod>(w, ['dot1x', 'mab'])))];

const settings: Command[] = [
  { syntax: 'dot1x system-auth-control', modes: ['config'], help: 'Turn 802.1X on for the switch', run: (s) => void (requireSwitch(s).dot1x.enabled = true) },
  { syntax: 'no dot1x system-auth-control', modes: ['config'], help: 'Turn 802.1X off', run: (s) => {
    const { dot1x } = requireSwitch(s);
    dot1x.enabled = false;
    dot1x.clear();
  } },
  { syntax: 'authentication port-control <mode>', modes: PORT, choices: Object.keys(CONTROLS), help: 'auto asks each device for proof', run: (s, [m]) => {
    const i = port(s);
    const control = CONTROLS[pick(m, Object.keys(CONTROLS))]!;
    if (control === 'auto' && i.mode === 'trunk') throw new Error('Command rejected: Dot1x is supported only on Ethernet interfaces configured in Access or Routed or PVLAN Host mode.');
    auth(s).control = control;
    requireSwitch(s).dot1x.clear((x) => x.port === i);
  } },
  { syntax: 'no authentication port-control', modes: PORT, help: 'Let everything in', run: (s) => void (auth(s).control = 'force-authorized') },
  ...setting('authentication host-mode <mode>', 'How many devices the port takes', 'host', (_s, [m]) => pick(m, HOSTS), HOSTS),
  ...setting('authentication order <methods...>', 'dot1x, mab: which to try first', 'order', (_s, [m]) => methods(m)),
  ...setting('authentication priority <methods...>', 'Which method may take over from the other', 'priority', (_s, [m]) => methods(m)),
  ...setting('authentication violation <action>', 'What a device too many does to the port', 'violation', (_s, [m]) => pick(m, VIOLATIONS), VIOLATIONS),
  ...setting('authentication open', 'Let traffic through while still checking (monitor mode)', 'open', () => true),
  ...setting('authentication periodic', 'Check again from time to time', 'periodic', () => true),
  ...setting('authentication timer reauthenticate <seconds>', '1-65535, or server: as the RADIUS server says', 'reauth', (_s, [n]) => (abbrev(n, 'server') ? 'server' : int(n, 1, 65_535))),
  ...setting('authentication timer restart <1-65535>', 'Seconds before a failed device may try again', 'quietPeriod', (_s, [n]) => int(n, 1, 65_535)),
  ...setting('dot1x timeout quiet-period <1-65535>', 'Seconds before a failed device may try again', 'quietPeriod', (_s, [n]) => int(n, 1, 65_535)),
  ...setting('dot1x timeout tx-period <1-65535>', 'Seconds between two questions', 'txPeriod', (_s, [n]) => int(n, 1, 65_535)),
  ...setting('dot1x max-reauth-req <1-10>', 'How often to ask again before giving up', 'maxReauthReq', (_s, [n]) => int(n, 1, 10)),
  ...setting('authentication event fail action authorize vlan <1-4094>', 'Where a device with a wrong password goes', 'failVlan', (_s, [v]) => vlanId(v)),
  { syntax: 'authentication event fail retry <0-5> action authorize vlan <1-4094>', modes: PORT, help: 'The same, after so many tries', run: (s, [, v]) => void (auth(s).failVlan = vlanId(v)) },
  ...setting('authentication event no-response action authorize vlan <1-4094>', 'Where a device without 802.1X goes (guest VLAN)', 'guestVlan', (_s, [v]) => vlanId(v)),
  ...setting('authentication event server dead action authorize vlan <1-4094>', 'Where devices go while no server answers (critical VLAN)', 'deadVlan', (_s, [v]) => vlanId(v)),
  ...setting('authentication event server alive action reinitialize', 'Check them once a server is back', 'aliveReinit', () => true),
  { syntax: 'mab', modes: PORT, help: 'Take the MAC address as the name of a device without 802.1X', run: (s) => void (auth(s).mab = true) },
  { syntax: 'mab eap', modes: PORT, help: 'The same, carried in EAP', run: (s) => void (auth(s).mab = true) },
  { syntax: 'no mab', modes: PORT, help: 'No address checks', run: (s) => void (auth(s).mab = false) },
  { syntax: 'no dot1x pae authenticator', modes: PORT, help: 'Do not ask on this port', run: (s) => void (auth(s).pae = false) },
  { syntax: 'dot1x pae authenticator', modes: PORT, help: 'Ask for 802.1X on this port', run: (s) => void (auth(s).pae = true) },
  { syntax: 'no dot1x pae', modes: PORT, help: 'Do not ask', run: (s) => void (auth(s).pae = false) },
  ...knobs([
    { syntax: 'authentication event fail action next-method', modes: PORT, help: 'Go on with the next method (always done)', on: true },
    { syntax: 'authentication control-direction <direction>', modes: PORT, help: 'both|in: which way an unauthorized port is shut' },
    { syntax: 'authentication timer inactivity <seconds>', modes: PORT, help: 'Forget a silent device' },
    { syntax: 'authentication mac-move permit', modes: ['config'], help: 'A device may move to another port' },
    { syntax: 'authentication critical recovery delay <1-10000>', modes: ['config'], help: 'Milliseconds between devices once a server is back' },
    { syntax: 'dot1x critical eapol', modes: ['config'], help: 'Tell devices in the critical VLAN that they are in' },
  ]),
];

const STATUS: Record<AuthSession['state'], string> = { running: 'Unauth', authorized: 'Auth', failed: 'Unauth' };

function showSessions(sw: Switch, only?: Interface): string {
  const list = sw.dot1x.sessions.filter((x) => !only || x.port === only);
  if (!list.length) return 'No sessions currently exist';
  return ['Interface    MAC Address    Method  Domain  Status Fg Session ID', '-'.repeat(88), ...list.map((x) => `${shortName(x.port.name).padEnd(12)} ${x.mac} ${(x.method ?? 'N/A').padEnd(7)} ${(x.state === 'authorized' ? x.domain : 'UNKNOWN').padEnd(7)} ${STATUS[x.state].padEnd(9)} ${x.id}`), '', `Session count = ${list.length}`].join('\n');
}

const RESULT = { failed: 'Authc Failed', 'no response': 'Stopped', success: 'Authc Success' };

function showSessionDetails(sw: Switch, i: Interface): string {
  const list = sw.dot1x.of(i);
  if (!list.length) return `No sessions match supplied criteria.`;
  const now = sw.network?.scheduler.now ?? 0;
  const row = (k: string, v: string) => `${k.padStart(22)}:  ${v}`;
  return list
    .map((x) =>
      [
        row('Interface', i.name),
        row('MAC Address', x.mac),
        row('IPv6 Address', 'Unknown'),
        row('IPv4 Address', x.ip ?? 'Unknown'),
        row('User-Name', x.username ?? 'Unknown'),
        row('Status', x.state === 'authorized' ? 'Authorized' : 'Unauthorized'),
        row('Domain', x.state === 'authorized' ? x.domain : 'UNKNOWN'),
        row('Oper host mode', i.auth!.host),
        row('Oper control dir', 'both'),
        row('Session timeout', x.timeout !== undefined ? `${x.timeout}s (server)` : i.auth!.periodic && i.auth!.reauth !== 'server' ? `${i.auth!.reauth}s (local), Remaining: ${Math.max(0, Math.round(((x.next ?? now) - now) / 1000))}s` : 'N/A'),
        row('Common Session ID', x.id),
        row('Acct Session ID', 'Unknown'),
        row('Current Policy', `POLICY_${shortName(i.name)}`),
        '',
        ...(x.special ? ['Local Policies:', row('Service Template', { guest: 'GUEST_VLAN', 'auth-fail': 'AUTH_FAIL_VLAN', critical: 'CRITICAL_AUTH_VLAN' }[x.special]), row('Vlan Group', `Vlan: ${x.vlan}`), ''] : []),
        ...(!x.special && (x.vlan !== undefined || x.filter) ? ['Server Policies:', ...(x.vlan !== undefined ? [row('Vlan Group', `Vlan: ${x.vlan}`)] : []), ...(x.filter ? [row('Filter-ID', x.filter)] : []), ''] : []),
        'Method status list:',
        '       Method           State',
        ...i.auth!.order.filter((m) => (m === 'mab' ? i.auth!.mab : i.auth!.pae)).map((m) => `       ${m.padEnd(16)} ${RESULT[x.tried.get(m)!] ?? (x.state === 'running' ? 'Running' : 'Not run')}`),
      ].join('\n'),
    )
    .join(`\n\n${'-'.repeat(40)}\n`);
}

const ports = (sw: Switch) => sw.ports.filter((i) => i.auth?.pae);

function dot1xPort(i: Interface): string {
  const a = i.auth ?? newPortAuth();
  return [`Dot1x Info for ${i.name}`, '-'.repeat(35), 'PAE                       = AUTHENTICATOR', `QuietPeriod               = ${a.quietPeriod}`, 'ServerTimeout             = 0', 'SuppTimeout               = 30', `ReAuthMax                 = ${a.maxReauthReq}`, 'MaxReq                    = 2', `TxPeriod                  = ${a.txPeriod}`].join('\n');
}

function dot1xClients(sw: Switch, i: Interface): string {
  const list = sw.dot1x.of(i).filter((x) => x.tried.has('dot1x') || x.method === 'dot1x');
  if (!list.length) return '\nDot1x Authenticator Client List Empty';
  return ['', 'Dot1x Authenticator Client List', '-'.repeat(31), ...list.map((x) => `EAP Method                = PEAP\nSupplicant                = ${x.mac}\nSession ID                = ${x.id}\n    Auth SM State         = ${x.state === 'authorized' ? 'AUTHENTICATED' : 'HELD'}\n    Auth BEND SM State    = IDLE`)].join('\n');
}

const globalState = (sw: Switch) => `Sysauthcontrol              ${sw.dot1x.enabled ? 'Enabled' : 'Disabled'}\nDot1x Protocol Version            3`;

function showMab(sw: Switch, list: Interface[]): string {
  return list.map((i) => {
    const s = sw.dot1x.of(i).filter((x) => x.tried.has('mab'));
    return [`MAB details for ${i.name}`, '-'.repeat(37), 'Mac-Auth-Bypass           = Enabled', '', s.length ? 'MAB Client List' : 'MAB Client List Empty', ...(s.length ? ['-'.repeat(15)] : []), ...s.map((x) => `Client MAC                = ${x.mac}\nSession ID                = ${x.id}\nMAB SM state              = TERMINATE\nAuth Status               = ${x.method === 'mab' && x.state === 'authorized' ? 'AUTHORIZED' : 'UNAUTHORIZED'}`)].join('\n');
  }).join('\n\n');
}

const at = (s: Session, name: string | undefined): Interface => requireSwitch(s).iface((name ?? '').replace(/\s+/g, ''));

/** `<name...>` is greedy, so a word after the interface name arrives with it. */
function split(text: string | undefined, word: string): [string, boolean] {
  const w = (text ?? '').trim().split(/\s+/);
  return w.length > 1 && abbrev(w.at(-1), word) ? [w.slice(0, -1).join(''), true] : [w.join(''), false];
}

const shows: Command[] = [
  { syntax: 'show authentication sessions', modes: EXEC, help: 'Devices on ports that ask for proof', run: (s) => showSessions(requireSwitch(s)) },
  { syntax: 'show authentication sessions interface <name...>', modes: EXEC, help: 'Devices on one port, [details]', run: (s, [n]) => {
    const [name, details] = split(n, 'details');
    return details ? showSessionDetails(requireSwitch(s), at(s, name)) : showSessions(requireSwitch(s), at(s, name));
  } },
  { syntax: 'show authentication sessions mac <mac>', modes: EXEC, help: 'One device', run: (s, [m]) => {
    const hit = requireSwitch(s).dot1x.sessions.find((x) => x.mac.replace(/\./g, '') === m!.toLowerCase().replace(/[.:-]/g, ''));
    return hit ? showSessionDetails(requireSwitch(s), hit.port) : 'No sessions match supplied criteria.';
  } },
  { syntax: 'show dot1x', modes: EXEC, help: 'Whether 802.1X is on', run: (s) => globalState(requireSwitch(s)) },
  { syntax: 'show dot1x all', modes: EXEC, help: '802.1X on every port', run: (s) => [globalState(requireSwitch(s)), ...ports(requireSwitch(s)).map(dot1xPort)].join('\n\n') },
  { syntax: 'show dot1x all summary', modes: EXEC, help: 'One line for each port', run: (s) => {
    const sw = requireSwitch(s);
    return ['Interface       PAE     Client          Status', '-'.repeat(56), ...ports(sw).flatMap((i) => {
      const list = sw.dot1x.of(i);
      return (list.length ? list : [undefined]).map((x) => `${shortName(i.name).padEnd(16)}AUTH    ${(x?.mac ?? 'none').padEnd(16)}${x?.state === 'authorized' ? 'AUTHORIZED' : 'UNAUTHORIZED'}`);
    })].join('\n');
  } },
  { syntax: 'show dot1x interface <name...>', modes: EXEC, help: '802.1X on one port, [details]', run: (s, [n]) => {
    const [name, details] = split(n, 'details');
    const i = at(s, name);
    return dot1xPort(i) + (details ? `\n${dot1xClients(requireSwitch(s), i)}` : '');
  } },
  { syntax: 'show mab all', modes: EXEC, help: 'MAC authentication bypass on every port', run: (s) => showMab(requireSwitch(s), requireSwitch(s).ports.filter((i) => i.auth?.mab)) },
  { syntax: 'show mab interface <name...>', modes: EXEC, help: 'MAC authentication bypass on one port', run: (s, [n]) => showMab(requireSwitch(s), [at(s, split(n, 'details')[0])]) },
  { syntax: 'clear authentication sessions', modes: ['privileged'], help: 'Check every device again', run: (s) => void requireSwitch(s).dot1x.clear() },
  { syntax: 'clear authentication sessions interface <name...>', modes: ['privileged'], help: 'Check the devices of one port again', run: (s, [n]) => {
    const i = at(s, n);
    requireSwitch(s).dot1x.clear((x) => x.port === i);
  } },
];

export const DOT1X_COMMANDS: Command[] = [...settings, ...shows];

/** Running-config lines of a port. */
export function authPortConfig(i: Interface): string[] {
  const a = i.auth;
  if (!a) return [];
  const d = newPortAuth();
  const out: string[] = [];
  if (a.failVlan !== undefined) out.push(` authentication event fail action authorize vlan ${a.failVlan}`);
  if (a.deadVlan !== undefined) out.push(` authentication event server dead action authorize vlan ${a.deadVlan}`);
  if (a.guestVlan !== undefined) out.push(` authentication event no-response action authorize vlan ${a.guestVlan}`);
  if (a.aliveReinit) out.push(' authentication event server alive action reinitialize');
  if (a.host !== d.host) out.push(` authentication host-mode ${a.host}`);
  if (a.open) out.push(' authentication open');
  if (a.order.join(' ') !== d.order.join(' ')) out.push(` authentication order ${a.order.join(' ')}`);
  if (a.priority) out.push(` authentication priority ${a.priority.join(' ')}`);
  if (a.control !== d.control) out.push(` authentication port-control ${a.control}`);
  if (a.periodic) out.push(' authentication periodic');
  if (a.reauth !== d.reauth) out.push(` authentication timer reauthenticate ${a.reauth}`);
  if (a.quietPeriod !== d.quietPeriod) out.push(` authentication timer restart ${a.quietPeriod}`);
  if (a.violation !== d.violation) out.push(` authentication violation ${a.violation}`);
  if (a.mab) out.push(' mab');
  if (a.pae) out.push(' dot1x pae authenticator');
  if (a.txPeriod !== d.txPeriod) out.push(` dot1x timeout tx-period ${a.txPeriod}`);
  if (a.maxReauthReq !== d.maxReauthReq) out.push(` dot1x max-reauth-req ${a.maxReauthReq}`);
  return out;
}
