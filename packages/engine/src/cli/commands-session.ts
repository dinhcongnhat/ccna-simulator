import { IosDevice } from '../devices/ios-device';
import { clockSpan, type VtySession } from '../services/terminals';
import type { LineConfig } from '../services/management';
import type { TerminalSettings } from './commands-system';
import { EXEC, INVALID, abbrev, int, requireIos, type Command, type Session } from './common';
import { knobs } from './kept';
import type { RemoteSession } from './remote';

/**
 * The terminal lines and the sessions on them: `show users`, `show line`, `show ssh`, clearing a line,
 * messages to other terminals, and moving between suspended telnet and SSH connections.
 */

/** A line as `show line` numbers it: the console is 0, a router's AUX port 1, and the VTYs follow. */
interface Line {
  tty: number;
  type: 'CTY' | 'AUX' | 'VTY';
  name: string;
  vty?: number;
  config: LineConfig;
}

function linesOf(d: IosDevice): Line[] {
  const { mgmt } = d;
  const out: Line[] = [{ tty: 0, type: 'CTY', name: 'con 0', config: mgmt.console }];
  if (d.kind !== 'switch') out.push({ tty: 1, type: 'AUX', name: 'aux 0', config: mgmt.aux ?? { login: 'none', transport: new Set() } });
  const first = out.length;
  for (let n = 0; n <= mgmt.vtyLast; n++) out.push({ tty: first + n, type: 'VTY', name: `vty ${n}`, vty: n, config: mgmt.vty });
  return out;
}

const now = (d: IosDevice): number => d.network?.scheduler.now ?? 0;
const onLine = (d: IosDevice, l: Line): VtySession | undefined => (l.vty === undefined ? undefined : d.terminals.vtys.find((v) => v.vty === l.vty));
/** Whether this session is the one on a line. */
const isMine = (s: Session, l: Line): boolean => (s.remote ? l.vty !== undefined && l.vty === s.place?.vty : l.type === 'CTY');

/** `show users`: the console while somebody works there, and every telnet and SSH session. */
export function showUsers(s: Session, all = false): string {
  const d = requireIos(s);
  const rows: string[] = [];
  for (const l of linesOf(d)) {
    const v = onLine(d, l);
    const mine = isMine(s, l);
    const at = l.type === 'CTY' ? d.terminals.console : undefined;
    if (!all && !mine && !v && !at) continue;
    const hosts = mine ? s.io.connections.map((c) => c.host) : (v?.hosts() ?? []);
    const idle = clockSpan(mine ? 0 : v ? now(d) - v.lastInput : at ? now(d) - at.lastInput : 0);
    rows.push(`${mine ? '*' : ' '}${String(l.tty).padStart(3)} ${l.name.padEnd(10)}${(v?.user ?? '').padEnd(11)}${(hosts.join(',') || 'idle').padEnd(21)}${idle} ${v?.from ?? ''}`.trimEnd());
  }
  return ['    Line       User       Host(s)              Idle       Location', ...rows, '', '  Interface    User               Mode         Idle     Peer Address'].join('\n');
}

function lineRow(s: Session, l: Line): string {
  const d = requireIos(s);
  const busy = isMine(s, l) || onLine(d, l) !== undefined || (l.type === 'CTY' && d.terminals.console !== undefined);
  const uses = l.vty === undefined ? 0 : (d.terminals.uses.get(l.vty) ?? 0);
  const out = d.setting('line vty', 'access-class out');
  const acl = (name: string | undefined) => (l.type === 'VTY' && name ? name : '-').slice(0, 4).padStart(5);
  return `${busy ? '*' : ' '}${String(l.tty).padStart(5)} ${l.type}${(l.type === 'AUX' ? '9600/9600' : '').padStart(12)}  -    -      -${acl(out)}${acl(l.config.accessClass)}${String(uses).padStart(7)}       0     0/0       -`;
}

const LINE_HEADER = '   Tty Typ     Tx/Rx    A Modem  Roty AccO AccI   Uses   Noise  Overruns   Int';

/** `show line <n>`: one line in full, its timeouts and transports. */
function lineDetail(s: Session, l: Line): string {
  const d = requireIos(s);
  const v = onLine(d, l);
  const c = l.config;
  const mine = isMine(s, l);
  const section = l.type === 'VTY' ? 'line vty' : l.type === 'CTY' ? 'line con' : 'line aux';
  const t: Partial<TerminalSettings> = mine ? (s as Session & { terminal: TerminalSettings }).terminal : {};
  const [m, sec] = c.execTimeout ?? [d.kind === 'firewall' ? 5 : 10, 0];
  const idle = m || sec ? clockSpan((m * 60 + sec) * 1000) : 'never';
  const session = Number(d.setting(section, 'session-timeout') ?? 0);
  const since = v?.since ?? (l.type === 'CTY' ? d.terminals.console?.since : undefined);
  const allowed = (set: Iterable<string>) => [...set].join(' ') || 'none';
  return [
    LINE_HEADER,
    lineRow(s, l),
    '',
    `Line ${l.tty}, Location: "${d.setting(section, 'location') ?? ''}", Type: ""`,
    `Length: ${t.length ?? c.length ?? 24} lines, Width: ${t.width ?? c.width ?? 80} columns`,
    ...(l.type === 'VTY' ? [] : ['Baud rate (TX/RX) is 9600/9600, no parity, 2 stopbits, 8 databits']),
    `Status: ${since === undefined && !mine ? 'No Exit Banner' : 'PSI Enabled, Ready, Active, No Exit Banner'}`,
    'Capabilities: none',
    `Modem state: ${since === undefined && !mine ? 'Idle' : 'Ready'}`,
    'Special Chars: Escape  Hold  Stop  Start  Disconnect  Activation',
    '                ^^x    none   -     -       none',
    'Timeouts:      Idle EXEC    Idle Session   Modem Answer  Session   Dispatch',
    `               ${idle.padEnd(16)}${(session ? clockSpan(session * 60_000) : 'never').padEnd(24)}none     not set`,
    ...(since === undefined ? [] : [`Time since activation: ${clockSpan(now(d) - since)}`]),
    `History is enabled, history size is ${t.historySize ?? c.historySize ?? 10}.`,
    `Allowed input transports are ${l.type === 'VTY' ? allowed(c.transport) : 'none'}.`,
    `Allowed output transports are ${allowed(c.output ?? ['telnet', 'ssh'])}.`,
    `Preferred transport is ${d.setting(section, 'transport preferred') ?? 'telnet'}.`,
  ].join('\n');
}

/** `vty 0`, `console 0`, `aux 0` or the absolute number. */
function findLine(d: IosDevice, words: string[]): Line {
  const all = linesOf(d);
  const [a, b] = words;
  const hit = /^\d+$/.test(a ?? '') && b === undefined ? all.find((l) => l.tty === Number(a)) : abbrev(a, 'vty') ? all.find((l) => l.vty === int(b, 0, 98)) : abbrev(a, 'console') ? all[int(b ?? '0', 0, 0)] : abbrev(a, 'aux') ? all.find((l) => l.type === 'AUX' && int(b ?? '0', 0, 0) === 0) : undefined;
  if (!hit) throw new Error(INVALID);
  return hit;
}

function showSsh(d: IosDevice): string {
  const all = d.terminals.vtys.filter((v) => v.protocol === 'ssh');
  const v1 = d.mgmt.sshVersion === 1;
  const none = (n: number) => `%No SSHv${n} server connections running.`;
  if (!all.length) return v1 ? none(1) : `${none(2)}\n${none(1)}`;
  const row = (v: VtySession, dir: 'IN' | 'OUT') => `${String(v.vty).padEnd(11)}${(v1 ? '1.5' : '2.0').padEnd(8)}${dir.padEnd(5)}aes256-ctr  hmac-sha2-256   Session started       ${v.user ?? ''}`;
  return ['Connection Version Mode Encryption  Hmac            State                 Username', ...all.flatMap((v) => [row(v, 'IN'), row(v, 'OUT')]), ...(v1 ? [] : [none(1)])].join('\n');
}

const NONE_OPEN = '% No connections open';

function showSessions(s: Session): string {
  const all = s.io.connections;
  if (!all.length) return NONE_OPEN;
  const clock = s.device.network?.scheduler.now ?? 0;
  return ['Conn Host                Address             Byte  Idle Conn Name', ...all.map((c, k) => `${k === all.length - 1 ? '*' : ' '}${String(k + 1).padStart(3)} ${c.host.padEnd(20)}${c.host.padEnd(20)}${'0'.padStart(4)}${String(Math.floor((clock - (c.vty?.lastInput ?? clock)) / 60_000)).padStart(6)} ${c.host}`)].join('\n');
}

/** Goes back to a suspended connection. */
export function resume(s: Session, c: RemoteSession): string {
  if (c.shell.closed) return s.io.drain();
  const n = s.io.connections.indexOf(c) + 1;
  s.io.resume(c);
  return `[Resuming connection ${n} to ${c.host} ... ]`;
}

function connection(s: Session, word: string | undefined): RemoteSession | string {
  const all = s.io.connections;
  if (word === undefined) return all.at(-1) ?? NONE_OPEN;
  const hit = /^\d+$/.test(word) ? all[Number(word) - 1] : all.find((c) => c.host === word);
  return hit ?? `% ${word} is not an open connection`;
}

const yes = (a: string): boolean => a === '' || 'yes'.startsWith(a.toLowerCase());

function clearLine(s: Session, l: Line): void {
  const d = requireIos(s);
  if (isMine(s, l)) throw new Error('Not allowed to clear current line');
  s.io.ask('[confirm]', (a) => {
    if (!yes(a)) return '';
    onLine(d, l)?.hangUp();
    if (l.type === 'CTY') d.terminals.console?.hangUp();
    return ' [OK]';
  });
}

/** `send`: the lines typed up to Ctrl+Z go to the other terminals of this device. */
function send(s: Session, words: string[]): string {
  const d = requireIos(s);
  const to = words[0] === '*' ? linesOf(d) : [findLine(d, words)];
  const lines: string[] = [];
  const deliver = (): string => {
    const from = linesOf(d).find((l) => isMine(s, l))!;
    const text = ['', '', '***', '***', `*** Message from tty${from.tty} to ${words[0] === '*' ? 'all terminals' : `tty${to[0]!.tty}`}:`, '***', ...lines, ''].join('\n');
    for (const l of to) {
      if (isMine(s, l)) continue;
      onLine(d, l)?.tell(text);
      if (l.type === 'CTY') d.terminals.console?.tell(text);
    }
    return '';
  };
  const more = (line: string): string => {
    const end = /^(.*?)(?:\u001a|\^Z)$/.exec(line);
    if (end?.[1]) lines.push(end[1]);
    if (!end) lines.push(line);
    if (end) s.io.ask('Send message? [confirm]', (a) => (yes(a) ? deliver() : ''));
    else s.io.ask('', more, false, true, true);
    return '';
  };
  s.io.ask('', more, false, true, true);
  return 'Enter message, end with CTRL/Z; abort with CTRL/C:';
}

/** `exit` and `logout`: open connections are closed with the session, once that is confirmed. */
export function leave(s: Session, done: () => string | void): string | void {
  if (!s.io.connections.length) return done();
  s.io.ask('You have open connections [confirm]', (a) => {
    if (!yes(a)) return '';
    s.io.hangUp();
    return done() ?? '';
  });
}

const rest = (list: string | undefined): string[] => (list ?? '').split(/\s+/).filter(Boolean);

export const SESSION_COMMANDS: Command[] = [
  ...['show users', 'systat'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Who is on the console and the VTY lines', run: (s) => showUsers(s) })),
  { syntax: 'show users all', modes: EXEC, help: 'Every line, used or not', run: (s) => showUsers(s, true) },
  { syntax: 'who', modes: EXEC, help: 'Who is on the console and the VTY lines', run: (s) => showUsers(s) },
  { syntax: 'show line', modes: EXEC, help: 'TTY line information', run: (s) => [LINE_HEADER, ...linesOf(requireIos(s)).map((l) => lineRow(s, l))].join('\n') },
  { syntax: 'show line <line...>', modes: EXEC, help: 'One line, by number or as vty 0, console 0; or several: vty 0 4', choices: ['aux', 'console', 'vty'], run: (s, [list]) => {
    const d = requireIos(s);
    const [a, b, c, more] = rest(list);
    if (more !== undefined) throw new Error(INVALID);
    if (c === undefined) return lineDetail(s, findLine(d, [a!, ...(b === undefined ? [] : [b])]));
    const last = findLine(d, [a!, c]).tty;
    const first = findLine(d, [a!, b!]).tty;
    return [LINE_HEADER, ...linesOf(d).filter((l) => l.tty >= first && l.tty <= last).map((l) => lineRow(s, l))].join('\n');
  } },
  { syntax: 'show ssh', modes: EXEC, help: 'SSH sessions on this device', run: (s) => showSsh(requireIos(s)) },
  { syntax: 'show sessions', modes: EXEC, help: 'Telnet and SSH connections opened from here', run: showSessions },
  { syntax: 'where', modes: EXEC, help: 'Telnet and SSH connections opened from here', run: showSessions },
  ...['resume', 'resume <connection>'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Go back to a suspended connection (Ctrl+Shift+6, then x, suspends one)', run: (s, [n]) => {
    const c = connection(s, n);
    return typeof c === 'string' ? c : resume(s, c);
  } })),
  ...['disconnect', 'disconnect <connection>'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Close a suspended connection', run: (s, [n]) => {
    const c = connection(s, n);
    if (typeof c === 'string') return c;
    s.io.ask(`Closing connection to ${c.host} [confirm]`, (a) => {
      if (yes(a)) s.io.disconnect(c);
      return '';
    });
  } })),
  { syntax: 'clear line <line...>', modes: ['privileged'], help: 'Close the session on a line: vty 0, console 0 or its number', choices: ['aux', 'console', 'vty'], run: (s, [list]) => clearLine(s, findLine(requireIos(s), rest(list))) },
  { syntax: 'send <line...>', modes: ['privileged'], help: 'Message to other terminals: * | <line number> | console 0 | vty <n>', choices: ['*', 'console', 'vty'], run: (s, [list]) => send(s, rest(list)) },
  ...knobs([
    { syntax: 'session-timeout <0-35791>', modes: ['config-line'], help: 'Minutes an idle connection opened from this line is kept', real: true },
    { syntax: 'autocommand <line...>', modes: ['config-line'], help: 'Run this command at login, then close the session', real: true },
    { syntax: 'location <text...>', modes: ['config-line'], help: 'Where the terminal is, for show line', real: true },
    { syntax: 'transport preferred <none|telnet|ssh>', modes: ['config-line'], help: 'What a word that is no command is tried as; none stops the lookup of mistyped commands', real: true },
  ]),
];
