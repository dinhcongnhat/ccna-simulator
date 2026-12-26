import { IosDevice } from '../devices/ios-device';
import { L3Device } from '../devices/l3-device';
import { formatMethods, parseMethods } from '../services/aaa';
import { MODE_NAMES, type ModeName, type ParserView } from '../services/privileges';
import { FACILITIES } from '../services/system-extras';
import { secretAlgorithm, secretFrom } from './commands-management';
import { knobs } from './kept';
import { EXEC, INVALID, abbrev, iface, int, ip, requireIos, wrong, type Command, type Mode, type Session } from './common';

/** Running a device with a team: privilege levels, views, aliases, line settings, command accounting, login protection, NTP and syslog in full. */

const LINE: Mode[] = ['config-line'];
const VIEW: Mode[] = ['config-view'];
const words = (t: string | undefined) => (t ?? '').trim().split(/\s+/).filter(Boolean);
const access = (s: Session) => requireIos(s).privileges;

function modeName(word: string | undefined): ModeName {
  const hit = MODE_NAMES.find((m) => abbrev(word, m) && word!.length > 1);
  if (!hit) throw wrong(word);
  return hit;
}

/** `all level 5 show ip`, `level 5 show running-config`. */
function rule(rest: string, remove: boolean): { all: boolean; level: number; command: string } {
  const w = words(rest);
  const all = abbrev(w[0], 'all') && w[0]!.length > 1;
  if (all) w.shift();
  let level = 15;
  if (abbrev(w[0], 'level')) {
    level = int(w[1], 0, 15);
    w.splice(0, 2);
  } else if (!remove) throw wrong(w[0] ?? '');
  else if (abbrev(w[0], 'reset')) w.shift();
  if (!w.length && !remove) throw new Error('Incomplete command.');
  return { all, level, command: w.join(' ').toLowerCase() };
}

const view = (s: Session): ParserView => {
  const v = access(s).views.get(s.currentName ?? '');
  if (!v) throw new Error(INVALID);
  return v;
};

function ntpServer(s: Session, address: string | undefined, rest: string, peer: boolean): void {
  const { ntp } = requireIos(s);
  const server = ip(address);
  const o: { prefer?: boolean; key?: number; source?: string; peer?: boolean } = peer ? { peer } : {};
  const w = words(rest);
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'prefer')) o.prefer = true;
    else if (abbrev(word, 'key')) o.key = int(w[k++], 1, 65535);
    else if (abbrev(word, 'version')) int(w[k++], 1, 4);
    else if (abbrev(word, 'iburst') || abbrev(word, 'burst')) continue;
    else if (abbrev(word, 'minpoll') || abbrev(word, 'maxpoll')) int(w[k++], 4, 17);
    else if (abbrev(word, 'source')) {
      o.source = s.device.iface(w.slice(k).join(' ')).name;
      k = w.length;
    } else throw wrong(word);
  }
  if (!ntp.servers.includes(server)) ntp.servers.push(server);
  ntp.options.set(server, o);
}

export function privilegeName(mode: Mode): ModeName {
  if (EXEC.includes(mode)) return 'exec';
  if (mode === 'config-if' || mode === 'config-if-range' || mode === 'config-subif') return 'interface';
  if (mode === 'config-line') return 'line';
  if (mode.startsWith('config-router') || mode.startsWith('config-rtr')) return 'router';
  return 'configure';
}

export const MANAGE_COMMANDS: Command[] = [
  // Privilege levels and views
  { syntax: 'privilege <mode> <rule...>', modes: ['config'], help: 'exec|configure|interface|line|router [all] level <n> <command>: who may use a command', choices: ['level', 'all'], run: (s, [m, rest]) => access(s).set({ mode: modeName(m), ...rule(rest!, false) }) },
  { syntax: 'no privilege <mode> <rule...>', modes: ['config'], help: 'Back to the level the command came with', run: (s, [m, rest]) => access(s).unset(modeName(m), rule(rest!, true).command) },
  { syntax: 'privilege <mode> reset <command...>', modes: ['config'], help: 'Back to the level the command came with', run: (s, [m, rest]) => access(s).unset(modeName(m), rule(rest!, true).command) },
  { syntax: 'enable <1-15>', modes: EXEC, help: 'Go to a privilege level', run: (s, [n]) => {
    const level = int(n, 1, 15);
    const d = requireIos(s);
    const enter = () => {
      s.view = undefined;
      s.level = level;
      s.mode = level > 1 ? 'privileged' : 'user';
    };
    if (level <= (s.level ?? (s.mode === 'privileged' ? 15 : 1)) && !s.view) return enter();
    const needed = level === 15 ? d.mgmt.enableRequired : (d.privileges.enableLevels.get(level) ?? d.mgmt.enableRequired);
    if (needed === undefined) {
      if (s.remote || level < 15) throw new Error('No password set');
      return enter();
    }
    s.io.ask('Password: ', (pw) => {
      if (!d.mgmt.matches(needed, pw)) return '% Bad secrets';
      enter();
      return '';
    }, true);
  } },
  { syntax: 'disable <0-15>', modes: ['privileged'], help: 'Go down to a privilege level', run: (s, [n]) => {
    s.level = int(n, 0, s.level ?? 15);
    if (s.level <= 1) s.mode = 'user';
  } },
  { syntax: 'enable view', modes: EXEC, help: 'Go into the root view, to define views', run: (s) => enterView(s, undefined) },
  { syntax: 'enable view <name>', modes: EXEC, help: 'See only what a view includes', run: (s, [n]) => enterView(s, n) },
  { syntax: 'show parser view', modes: EXEC, help: 'The view of this session', run: (s) => (s.view === undefined ? 'No view is active ! Currently in Privilege Level Context' : `Current view is '${s.view}'`) },
  { syntax: 'show parser view all', modes: ['privileged'], help: 'Every view', run: (s) => ['Views/SuperViews Present in System:', ...[...access(s).views.keys()].map((n) => `  ${n}`)].join('\n') },
  { syntax: 'parser view <name>', modes: ['config', ...VIEW], help: 'A set of commands for one kind of user (needs aaa new-model)', run: (s, [n]) => {
    if (!requireIos(s).aaa.newModel) throw new Error('AAA must be configured.');
    const { views } = access(s);
    if (!views.has(n!)) {
      views.set(n!, { name: n!, rules: [] });
      requireIos(s).log.push(`%PARSER-6-VIEW_CREATED: view '${n}' successfully created.`);
    }
    s.currentName = n;
    s.mode = 'config-view';
  } },
  { syntax: 'no parser view <name>', modes: ['config'], help: 'Remove a view', run: (s, [n]) => void access(s).views.delete(n!) },
  { syntax: 'secret <password...>', modes: VIEW, help: 'The password of this view', run: (s, [pw]) => void (view(s).secret = secretFrom(pw!)) },
  { syntax: 'commands <mode> <kind> <command...>', modes: VIEW, help: 'exec|configure|interface include|exclude [all] <command>', run: (s, [m, kind, rest]) => {
    const include = abbrev(kind, 'include') || abbrev(kind, 'include-exclusive');
    if (!include && !abbrev(kind, 'exclude')) throw wrong(kind);
    if (view(s).secret === undefined) throw new Error('Password not set for the view ' + s.currentName);
    const w = words(rest);
    const all = w[0] === 'all' && !!w.shift();
    const command = w.join(' ').toLowerCase();
    const v = view(s);
    v.rules = [...v.rules.filter((r) => r.mode !== modeName(m) || r.command !== command), { mode: modeName(m), include, all, command }];
  } },
  { syntax: 'no commands <mode> <kind> <command...>', modes: VIEW, help: 'Take a command out of the view', run: (s, [m, , rest]) => {
    const command = rest!.replace(/^all\s+/, '').toLowerCase();
    view(s).rules = view(s).rules.filter((r) => r.mode !== modeName(m) || r.command !== command);
  } },

  // Aliases
  { syntax: 'alias <mode> <name> <command...>', modes: ['config'], help: 'A short word for a command', run: (s, [m, n, line]) => {
    const { aliases } = access(s);
    const mode = modeName(m);
    if (!aliases.has(mode)) aliases.set(mode, new Map());
    aliases.get(mode)!.set(n!.toLowerCase(), line!);
  } },
  { syntax: 'no alias <mode> <name>', modes: ['config'], help: 'Remove an alias', run: (s, [m, n]) => void access(s).aliases.get(modeName(m))?.delete(n!.toLowerCase()) },
  { syntax: 'show aliases', modes: EXEC, help: 'Aliases by mode', run: (s) => [...access(s).aliases].filter(([, m]) => m.size).map(([mode, m]) => [`${mode[0]!.toUpperCase()}${mode.slice(1)} mode aliases:`, ...[...m].map(([n, l]) => `  ${n.padEnd(22)}${l}`)].join('\n')).join('\n\n') },

  // Passwords
  { syntax: 'enable secret level <1-15> <password...>', modes: ['config'], help: 'Password of a privilege level', run: (s, [n, pw]) => {
    const level = int(n, 1, 15);
    if (level === 15) requireIos(s).mgmt.enableSecret = secretFrom(pw!);
    else access(s).enableLevels.set(level, secretFrom(pw!));
  } },
  { syntax: 'enable password level <1-15> <password...>', modes: ['config'], help: 'Password of a privilege level', run: (s, [n, pw]) => {
    const level = int(n, 1, 15);
    if (level === 15) requireIos(s).mgmt.enablePassword = secretFrom(pw!);
    else access(s).enableLevels.set(level, secretFrom(pw!));
  } },
  { syntax: 'no enable secret level <1-15>', modes: ['config'], help: 'Remove it', run: (s, [n]) => void access(s).enableLevels.delete(int(n, 1, 14)) },
  { syntax: 'enable algorithm-type <type> secret <password...>', modes: ['config'], help: 'md5 | scrypt | sha256: how the secret is stored', run: (s, [t, pw]) => {
    const { mgmt } = requireIos(s);
    mgmt.enableAlgorithm = secretAlgorithm(t);
    mgmt.enableSecret = secretFrom(pw!);
  } },

  // Lines
  { syntax: 'privilege level <0-15>', modes: LINE, help: 'Privilege level of logins on this line', run: (s, [n]) => void (s.currentLine!.privilege = int(n, 0, 15)) },
  { syntax: 'no privilege level', modes: LINE, help: 'Level 1', run: (s) => void (s.currentLine!.privilege = undefined) },
  { syntax: 'length <0-512>', modes: LINE, help: 'Lines on a screen (0: no pauses)', run: (s, [n]) => void (s.currentLine!.length = int(n, 0, 512)) },
  { syntax: 'no length', modes: LINE, help: '24 lines', run: (s) => void (s.currentLine!.length = undefined) },
  { syntax: 'width <0-512>', modes: LINE, help: 'Columns on a screen', run: (s, [n]) => void (s.currentLine!.width = int(n, 0, 512)) },
  { syntax: 'history size <0-256>', modes: LINE, help: 'Commands remembered', run: (s, [n]) => void (s.currentLine!.historySize = int(n, 0, 256)) },
  { syntax: 'transport output <list...>', modes: LINE, help: 'What may be opened from here: ssh | telnet | all | none', choices: ['ssh', 'telnet', 'all', 'none'], run: (s, [list]) => {
    const out = new Set<'ssh' | 'telnet'>();
    for (const w of words(list)) {
      if (abbrev(w, 'all')) (out.add('ssh'), out.add('telnet'));
      else if (abbrev(w, 'ssh')) out.add('ssh');
      else if (abbrev(w, 'telnet')) out.add('telnet');
      else if (!abbrev(w, 'none')) throw wrong(w);
    }
    s.currentLine!.output = out;
  } },
  { syntax: 'no transport output', modes: LINE, help: 'Anything', run: (s) => void (s.currentLine!.output = undefined) },
  { syntax: 'access-class <acl> in vrf-also', modes: LINE, help: 'Filter logins, also those from a VRF', run: (s, [acl]) => {
    if (!(s.device instanceof L3Device) || s.currentLine !== requireIos(s).mgmt.vty) throw new Error(INVALID);
    s.currentLine.accessClass = acl!;
  } },
  { syntax: 'line aux 0', modes: ['config', 'config-line'], help: 'The auxiliary port', run: (s) => {
    s.currentLine = (requireIos(s).mgmt.aux ??= { login: 'none', transport: new Set() });
    s.mode = 'config-line';
  } },
  ...knobs([
    { syntax: 'session-limit <0-4294967295>', modes: LINE, help: 'Sessions at one time' },
    { syntax: 'absolute-timeout <0-10000>', modes: LINE, help: 'Close every session after so many minutes' },
    { syntax: 'rotary <0-100>', modes: LINE, help: 'Rotary group' },
    { syntax: 'escape-character <text>', modes: LINE, help: 'The character that leaves a session' },
    { syntax: 'exec-character-bits <7|8>', modes: LINE, help: 'Character size' },
    { syntax: 'speed <300-115200>', modes: LINE, help: 'Console speed' },
    { syntax: 'stopbits <1|1.5|2>', modes: LINE, help: 'Console stop bits' },
    { syntax: 'exec', modes: LINE, help: 'A command line on this line', on: true },
  ]),

  // AAA beyond logins
  { syntax: 'aaa authorization commands <0-15> <list> <methods...>', modes: ['config'], help: 'Ask whether a user may run each command of this level', run: (s, [n, list, m]) => void aaaOn(s).commandAuthorization.set(`${int(n, 0, 15)} ${list}`, parseMethods(words(m))) },
  { syntax: 'no aaa authorization commands <0-15> <list>', modes: ['config'], help: 'Stop asking', run: (s, [n, list]) => void aaaOn(s).commandAuthorization.delete(`${n} ${list}`) },
  { syntax: 'aaa accounting commands <0-15> <list> <mode> <methods...>', modes: ['config'], help: 'Tell the servers every command of this level', run: (s, [n, list, mode, m]) => {
    const kind = abbrev(mode, 'start-stop') ? 'start-stop' : abbrev(mode, 'stop-only') ? 'stop-only' : undefined;
    if (!kind) throw wrong(mode);
    aaaOn(s).commandAccounting.set(`${int(n, 0, 15)} ${list}`, { mode: kind, methods: parseMethods(words(m)) });
  } },
  { syntax: 'no aaa accounting commands <0-15> <list>', modes: ['config'], help: 'Stop telling them', run: (s, [n, list]) => void aaaOn(s).commandAccounting.delete(`${n} ${list}`) },
  { syntax: 'aaa authentication enable default <methods...>', modes: ['config'], help: 'Who checks the password of enable', run: (s, [m]) => void (aaaOn(s).enableMethods = parseMethods(words(m))) },
  { syntax: 'no aaa authentication enable default', modes: ['config'], help: 'The enable secret', run: (s) => void (aaaOn(s).enableMethods = undefined) },
  { syntax: 'aaa authentication dot1x default <methods...>', modes: ['config'], help: 'Who checks devices on 802.1X ports', run: (s, [m]) => void (aaaOn(s).dot1x = parseMethods(words(m))) },
  { syntax: 'no aaa authentication dot1x default', modes: ['config'], help: 'Nobody', run: (s) => void (aaaOn(s).dot1x = undefined) },
  { syntax: 'aaa local authentication attempts max-fail <1-65535>', modes: ['config'], help: 'Lock a local user after so many wrong passwords', run: (s, [n]) => {
    aaaOn(s);
    requireIos(s).loginGuard.maxFail = int(n, 1, 65535);
  } },
  { syntax: 'no aaa local authentication attempts max-fail', modes: ['config'], help: 'Never lock', run: (s) => void (requireIos(s).loginGuard.maxFail = undefined) },
  { syntax: 'show aaa local user lockout', modes: ['privileged'], help: 'Locked local users', run: (s) => ['', '           Local-user          Lock time', ...[...requireIos(s).loginGuard.locked].map(([u, at]) => `           ${u.padEnd(20)}${requireIos(s).ntp.format(at)}`)].join('\n') },
  { syntax: 'clear aaa local user lockout username <name>', modes: ['privileged'], help: 'Unlock a user', run: (s, [n]) => void requireIos(s).loginGuard.unlock(n!) },
  { syntax: 'show aaa sessions', modes: EXEC, help: 'AAA sessions since the last start', run: (s) => `Total sessions since last reload: ${requireIos(s).loginGuard.logins}\nSession Id: ${requireIos(s).loginGuard.logins}\n   Unique Id: ${requireIos(s).loginGuard.logins + 1}\n   User Name: ${s.user.split('@')[0]}\n   IP Address: 0.0.0.0\n   Idle Time: 0\n   CT Call Handle: 0` },
  ...knobs([
    { syntax: 'aaa authorization network <list> <methods...>', modes: ['config'], help: 'Authorize network services', key: 4 },
    { syntax: 'aaa authorization config-commands', modes: ['config'], help: 'Authorize configuration commands too' },
    { syntax: 'aaa accounting dot1x default start-stop <methods...>', modes: ['config'], help: 'Record 802.1X sessions', key: 4 },
    { syntax: 'aaa accounting network default start-stop <methods...>', modes: ['config'], help: 'Record network sessions', key: 4 },
    { syntax: 'aaa accounting system default start-stop <methods...>', modes: ['config'], help: 'Record restarts', key: 4 },
    { syntax: 'aaa accounting connection default start-stop <methods...>', modes: ['config'], help: 'Record outgoing sessions', key: 4 },
    { syntax: 'aaa accounting update periodic <1-71582>', modes: ['config'], help: 'Send records regularly', key: 4 },
    { syntax: 'aaa accounting update newinfo', modes: ['config'], help: 'Send a record when something changes' },
    { syntax: 'radius-server timeout <1-1000>', modes: ['config'], help: 'Seconds to wait for a server', real: true },
    { syntax: 'radius-server retransmit <0-100>', modes: ['config'], help: 'Tries for each server', real: true },
    { syntax: 'radius-server deadtime <0-1440>', modes: ['config'], help: 'Minutes to leave a dead server alone', real: true },
    { syntax: 'radius-server vsa send authentication', modes: ['config'], help: 'Send vendor attributes' },
    { syntax: 'radius-server attribute 6 on-for-login-auth', modes: ['config'], help: 'Send the service type' },
    { syntax: 'ip radius source-interface <name...>', modes: ['config'], help: 'Address RADIUS packets come from', real: true },
    { syntax: 'ip tacacs source-interface <name...>', modes: ['config'], help: 'Address TACACS+ packets come from', real: true },
    { syntax: 'tacacs-server timeout <1-1000>', modes: ['config'], help: 'Seconds to wait for a server', real: true },
    { syntax: 'tacacs-server directed-request', modes: ['config'], help: 'Take user@server names' },
    { syntax: 'timeout <1-1000>', modes: ['config-radius-server', 'config-server-tacacs'], help: 'Seconds to wait for this server', real: true },
    { syntax: 'retransmit <0-100>', modes: ['config-radius-server'], help: 'Tries for this server', real: true },
    { syntax: 'automate-tester username <name>', modes: ['config-radius-server'], help: 'Ask regularly whether the server is there' },
    { syntax: 'single-connection', modes: ['config-server-tacacs'], help: 'Keep one connection open' },
    { syntax: 'ip radius source-interface <name>', modes: ['config-sg-radius'], help: 'Address packets to this group come from', real: true },
    { syntax: 'deadtime <0-1440>', modes: ['config-sg-radius'], help: 'Minutes to leave a dead server alone', real: true },
  ]),

  // Login protection
  { syntax: 'login delay <1-10>', modes: ['config'], help: 'Seconds between two logins', run: (s, [n]) => void (requireIos(s).loginGuard.delay = int(n, 1, 10)) },
  { syntax: 'no login delay', modes: ['config'], help: 'One second', run: (s) => void (requireIos(s).loginGuard.delay = undefined) },
  { syntax: 'login quiet-mode access-class <acl>', modes: ['config'], help: 'Who may still log in while logins are blocked', run: (s, [acl]) => void (requireIos(s).loginGuard.quietAcl = acl) },
  { syntax: 'no login quiet-mode access-class', modes: ['config'], help: 'Nobody', run: (s) => void (requireIos(s).loginGuard.quietAcl = undefined) },
  { syntax: 'show login', modes: ['privileged'], help: 'Login protection', run: (s) => {
    const d = requireIos(s);
    const g = d.loginGuard;
    const b = d.extras.loginBlock;
    if (!b) return '     No login delay has been applied.\n     No Quiet-Mode access list has been configured.\n\n     Router NOT enabled to watch for login Attacks';
    const quiet = g.quietUntil !== undefined && g.quietUntil > (d.network?.scheduler.now ?? 0);
    return [`     A login delay of ${g.delay ?? 1} seconds is applied.`, `     Quiet-Mode access list ${g.quietAcl ?? 'sl_def_acl'} is applied.`, '', '     Router enabled to watch for login Attacks.', `     If more than ${b.attempts} login failures occur in ${b.within} seconds or less,`, `     logins will be disabled for ${b.seconds} seconds.`, '', quiet ? `     Router presently in Quiet-Mode.\n     Will remain in Quiet-Mode for ${Math.ceil((g.quietUntil! - (d.network?.scheduler.now ?? 0)) / 1000)} seconds.` : `     Router presently in Normal-Mode.\n     Current Watch Window\n         Login failures for current window: ${g.recent(d.network?.scheduler.now ?? 0, b.within)}.\n     Total login failures: ${g.failures.length}.`].join('\n');
  } },
  { syntax: 'show login failures', modes: ['privileged'], help: 'Failed logins', run: (s) => {
    const d = requireIos(s);
    if (!d.loginGuard.failures.length) return '*** No logged failed login attempts with the device.***';
    const by = new Map<string, { user: string; source: string; port: number; count: number; at: number }>();
    for (const f of d.loginGuard.failures) by.set(`${f.user}|${f.source}|${f.port}`, { ...f, count: (by.get(`${f.user}|${f.source}|${f.port}`)?.count ?? 0) + 1 });
    return [`Total failed logins: ${d.loginGuard.failures.length}`, 'Detailed information about last 50 failures', '', 'Username        SourceIPAddr    lPort Count TimeStamp', ...[...by.values()].map((f) => `${f.user.padEnd(16)}${f.source.padEnd(16)}${String(f.port).padEnd(6)}${String(f.count).padEnd(6)}${d.ntp.format(f.at)}`)].join('\n');
  } },

  // NTP
  { syntax: 'ntp server <ip> <options...>', modes: ['config'], help: 'prefer | key <n> | source <interface> | version <n>', choices: ['prefer', 'key', 'source', 'version', 'iburst'], run: (s, [a, rest]) => ntpServer(s, a, rest!, false) },
  { syntax: 'no ntp server <ip> <options...>', modes: ['config'], help: 'Stop using this server', run: (s, [a]) => s.execute(`no ntp server ${ip(a)}`) },
  { syntax: 'ntp peer <ip>', modes: ['config'], help: 'Agree on the time with another device', run: (s, [a]) => ntpServer(s, a, '', true) },
  { syntax: 'ntp peer <ip> <options...>', modes: ['config'], help: 'prefer | key <n> | source <interface>', choices: ['prefer', 'key', 'source'], run: (s, [a, rest]) => ntpServer(s, a, rest!, true) },
  { syntax: 'no ntp peer <ip>', modes: ['config'], help: 'Remove the peer', run: (s, [a]) => s.execute(`no ntp server ${ip(a)}`) },
  { syntax: 'ntp source <name...>', modes: ['config'], help: 'Address NTP packets come from', run: (s, [n]) => void (requireIos(s).ntp.source = s.device.iface(n!).name) },
  { syntax: 'no ntp source', modes: ['config'], help: 'The interface they leave by', run: (s) => void (requireIos(s).ntp.source = undefined) },
  { syntax: 'ntp authenticate', modes: ['config'], help: 'Only believe servers that know a trusted key', run: (s) => void (requireIos(s).ntp.authenticate = true) },
  { syntax: 'no ntp authenticate', modes: ['config'], help: 'Believe any server', run: (s) => void (requireIos(s).ntp.authenticate = false) },
  { syntax: 'ntp authentication-key <1-65535> md5 <key>', modes: ['config'], help: 'A key, by its number', run: (s, [n, key]) => void requireIos(s).ntp.keys.set(int(n, 1, 65535), key!) },
  { syntax: 'ntp authentication-key <1-65535> md5 <key> 7', modes: ['config'], help: 'A key, as saved', run: (s, [n, key]) => void requireIos(s).ntp.keys.set(int(n, 1, 65535), key!) },
  { syntax: 'no ntp authentication-key <1-65535>', modes: ['config'], help: 'Remove a key', run: (s, [n]) => void requireIos(s).ntp.keys.delete(int(n, 1, 65535)) },
  { syntax: 'ntp trusted-key <1-65535>', modes: ['config'], help: 'Trust servers that know this key', run: (s, [n]) => void requireIos(s).ntp.trusted.add(int(n, 1, 65535)) },
  { syntax: 'no ntp trusted-key <1-65535>', modes: ['config'], help: 'Stop trusting it', run: (s, [n]) => void requireIos(s).ntp.trusted.delete(int(n, 1, 65535)) },
  { syntax: 'ntp access-group <kind> <acl>', modes: ['config'], help: 'peer | query-only | serve | serve-only: who may ask for the time', choices: ['peer', 'query-only', 'serve', 'serve-only'], run: (s, [kind, acl]) => {
    const k = (['peer', 'query-only', 'serve', 'serve-only'] as const).find((x) => x === kind!.toLowerCase()) ?? (['peer', 'query-only', 'serve', 'serve-only'] as const).find((x) => abbrev(kind, x));
    if (!k) throw wrong(kind);
    requireIos(s).ntp.access.set(k, acl!);
  } },
  { syntax: 'no ntp access-group <kind>', modes: ['config'], help: 'Anybody', run: (s, [kind]) => void requireIos(s).ntp.access.delete(kind as 'peer') },
  { syntax: 'ntp disable', modes: ['config-if', 'config-subif', 'config-if-range'], help: 'Ignore NTP packets that arrive here', run: (s) => void requireIos(s).ntp.disabled.add(iface(s).name) },
  { syntax: 'no ntp disable', modes: ['config-if', 'config-subif', 'config-if-range'], help: 'Take part in NTP here', run: (s) => void requireIos(s).ntp.disabled.delete(iface(s).name) },
  { syntax: 'show ntp information', modes: EXEC, help: 'The NTP program', run: () => 'Ntp Software Name     :  Cisco-ntpv4\nNtp Software Version  :  Cisco-ntpv4-1.0\nNtp Software Vendor   :  CISCO\nNtp System Type       :  Cisco IOS / simulation' },
  { syntax: 'show ntp packets', modes: EXEC, help: 'NTP packets received', run: (s) => `Ntp In packets : ${requireIos(s).ntp.packets.in}\nNtp Out packets: ${requireIos(s).ntp.packets.out}\nNtp bad auth   : ${requireIos(s).ntp.packets.badAuth}` },
  { syntax: 'show ntp authentication-keys', modes: ['privileged'], help: 'Keys, and which are trusted', run: (s) => ['Auth Keys', ...[...requireIos(s).ntp.keys.keys()].map((n) => `  ${n}${requireIos(s).ntp.trusted.has(n) ? ' (trusted)' : ''}`)].join('\n') },
  ...knobs([
    { syntax: 'ntp update-calendar', modes: ['config'], help: 'Set the hardware clock too' },
    { syntax: 'ntp max-associations <1-4294967295>', modes: ['config'], help: 'Servers and clients at one time' },
    { syntax: 'ntp logging', modes: ['config'], help: 'Log NTP messages' },
    { syntax: 'ntp broadcast client', modes: ['config-if'], help: 'Listen to broadcast time servers' },
    { syntax: 'clock summer-time <name> recurring', modes: ['config'], help: 'Daylight saving time', key: 2 },
    { syntax: 'clock summer-time <name> recurring <when...>', modes: ['config'], help: 'Daylight saving time', key: 2 },
    { syntax: 'clock calendar-valid', modes: ['config'], help: 'Trust the hardware clock' },
  ]),

  // Syslog
  { syntax: 'logging host <ip> <options...>', modes: ['config'], help: 'transport udp|tcp port <n> | vrf <name>', choices: ['transport', 'vrf', 'discriminator'], run: (s, [a, rest]) => {
    const { logging } = requireIos(s).extras;
    const host = ip(a);
    const w = words(rest);
    const o: { protocol?: 'udp' | 'tcp'; port?: number; vrf?: string } = {};
    for (let k = 0; k < w.length; ) {
      const word = w[k++]!;
      if (abbrev(word, 'transport')) {
        const p = w[k++];
        o.protocol = abbrev(p, 'udp') ? 'udp' : abbrev(p, 'tcp') ? 'tcp' : undefined;
        if (!o.protocol) throw wrong(p);
      } else if (abbrev(word, 'port')) o.port = int(w[k++], 1, 65535);
      else if (abbrev(word, 'vrf')) o.vrf = w[k++];
      else if (abbrev(word, 'sequence-num-session') || abbrev(word, 'session-id')) k++;
      else throw wrong(word);
    }
    if (!logging.hosts.includes(host)) logging.hosts.push(host);
    logging.hostOptions.set(host, o);
  } },
  { syntax: 'no logging host <ip> <options...>', modes: ['config'], help: 'Stop sending to it', run: (s, [a]) => s.execute(`no logging host ${ip(a)}`) },
  { syntax: 'logging facility <name>', modes: ['config'], help: 'Facility of messages to syslog servers', choices: FACILITIES, run: (s, [f]) => {
    const n = FACILITIES.findIndex((x) => x === f!.toLowerCase());
    if (n < 0) throw wrong(f);
    requireIos(s).extras.logging.facility = n;
  } },
  { syntax: 'no logging facility', modes: ['config'], help: 'local7', run: (s) => void (requireIos(s).extras.logging.facility = undefined) },
  { syntax: 'logging origin-id <kind...>', modes: ['config'], help: 'hostname | ip | ipv6 | string <text>: put before each message to a server', choices: ['hostname', 'ip', 'ipv6', 'string'], run: (s, [k]) => {
    const w = words(k);
    if (!['hostname', 'ip', 'ipv6', 'string'].includes(w[0] ?? '') || (w[0] === 'string') !== w.length > 1) throw wrong(w[0]);
    requireIos(s).extras.logging.originId = w.join(' ');
  } },
  { syntax: 'no logging origin-id', modes: ['config'], help: 'Nothing', run: (s) => void (requireIos(s).extras.logging.originId = undefined) },
  { syntax: 'logging userinfo', modes: ['config'], help: 'Log users going to a privilege level', run: (s) => void (requireIos(s).extras.logging.userinfo = true) },
  { syntax: 'no logging userinfo', modes: ['config'], help: 'Do not log them', run: (s) => void (requireIos(s).extras.logging.userinfo = false) },
  { syntax: 'show logging history', modes: ['privileged'], help: 'Messages kept for SNMP', run: (s) => {
    const d = requireIos(s);
    const last = d.syslog.feed.filter((m) => m.severity <= 4).slice(-1);
    return ["Syslog History Table:1 maximum table entries,", 'saving level warnings or higher', ` ${d.syslog.feed.filter((m) => m.severity <= 4).length} messages ignored, 0 dropped, 0 recursion drops`, ` ${Math.max(0, d.syslog.feed.length - last.length)} table entries flushed`, ' SNMP notifications not enabled', ...last.map((m) => `   entry number ${m.seq} : ${m.text}`)].join('\n');
  } },
  { syntax: 'send log <text...>', modes: ['privileged'], help: 'Put a line in the log', run: (s, [t]) => {
    const m = /^(?:([0-7])\s+)?(?:facility\s+(\S+)\s+)?(?:mnemonics\s+(\S+)\s+)?(.+)$/.exec(t!)!;
    requireIos(s).log.push(`%${(m[2] ?? 'SYS').toUpperCase()}-${m[1] ?? '7'}-${(m[3] ?? 'USERLOG_' + LEVEL_NAMES[Number(m[1] ?? 7)]).toUpperCase()}: Message from ${s.remote ? 'vty0' : 'tty0'}(user id: ${s.remote ? s.user.split('@')[0] : ''}): ${m[4]}`);
  } },
  ...knobs([
    { syntax: 'logging rate-limit <1-10000>', modes: ['config'], help: 'Messages for each second' },
    { syntax: 'logging rate-limit console <1-10000>', modes: ['config'], help: 'Messages on the console for each second' },
    { syntax: 'logging queue-limit <100-2147483647>', modes: ['config'], help: 'Messages waiting' },
    { syntax: 'logging count', modes: ['config'], help: 'Count each kind of message' },
    { syntax: 'logging persistent url <url>', modes: ['config'], help: 'Keep messages in flash' },
    { syntax: 'logging history <level>', modes: ['config'], help: 'Messages kept for SNMP' },
    { syntax: 'service tcp-keepalives-in', modes: ['config'], help: 'Notice dead incoming sessions' },
    { syntax: 'service tcp-keepalives-out', modes: ['config'], help: 'Notice dead outgoing sessions' },
    { syntax: 'service pad', modes: ['config'], help: 'X.25 pad commands', on: true },
    { syntax: 'service config', modes: ['config'], help: 'Load the configuration from the network' },
    { syntax: 'service compress-config', modes: ['config'], help: 'Compress the startup configuration' },
    { syntax: 'service dhcp', modes: ['config'], help: 'DHCP server and relay', on: true, real: true },
    { syntax: 'service nagle', modes: ['config'], help: 'Gather small TCP packets' },
    { syntax: 'service finger', modes: ['config'], help: 'Answer finger' },
    { syntax: 'service unsupported-transceiver', modes: ['config'], help: 'Accept third-party modules' },
    { syntax: 'service tcp-small-servers', modes: ['config'], help: 'Echo and similar services over TCP' },
    { syntax: 'service udp-small-servers', modes: ['config'], help: 'Echo and similar services over UDP' },
    { syntax: 'service internal', modes: ['config'], help: 'Internal commands' },
    { syntax: 'ip ssh time-out <1-120>', modes: ['config'], help: 'Seconds to log in' },
    { syntax: 'ip ssh authentication-retries <0-5>', modes: ['config'], help: 'Tries to log in', real: true },
    { syntax: 'ip ssh source-interface <name...>', modes: ['config'], help: 'Address SSH sessions come from', real: true },
    { syntax: 'ip ssh dh min size <1024|2048|4096>', modes: ['config'], help: 'Smallest Diffie-Hellman key' },
    { syntax: 'ip ssh server algorithm encryption <list...>', modes: ['config'], help: 'Ciphers of the server' },
    { syntax: 'ip ssh server algorithm mac <list...>', modes: ['config'], help: 'Integrity checks of the server' },
    { syntax: 'ip ssh server algorithm kex <list...>', modes: ['config'], help: 'Key exchange of the server' },
    { syntax: 'ip ssh logging events', modes: ['config'], help: 'Log SSH sessions' },
    { syntax: 'ip ssh maxstartups <2-128>', modes: ['config'], help: 'Logins at one time' },
    { syntax: 'ip scp server enable', modes: ['config'], help: 'Take files over SSH' },
    { syntax: 'ip telnet source-interface <name...>', modes: ['config'], help: 'Address telnet sessions come from', real: true },
    { syntax: 'ip tftp source-interface <name...>', modes: ['config'], help: 'Address TFTP transfers come from', real: true },
    { syntax: 'ip ftp source-interface <name...>', modes: ['config'], help: 'Address FTP transfers come from', real: true },
    { syntax: 'ip ftp passive', modes: ['config'], help: 'Passive FTP' },
    { syntax: 'ip http access-class <acl>', modes: ['config'], help: 'Who may use the web server' },
    { syntax: 'ip http access-class ipv4 <acl>', modes: ['config'], help: 'Who may use the web server' },
    { syntax: 'ip http port <1-65535>', modes: ['config'], help: 'Port of the web server' },
    { syntax: 'ip http secure-port <1-65535>', modes: ['config'], help: 'Port of the secure web server' },
    { syntax: 'ip http timeout-policy idle <1-600> life <1-86400> requests <1-86400>', modes: ['config'], help: 'When web sessions close' },
    { syntax: 'ip http max-connections <1-16>', modes: ['config'], help: 'Web sessions at one time' },
    { syntax: 'ip http client source-interface <name...>', modes: ['config'], help: 'Address web requests come from', real: true },
    { syntax: 'ip domain lookup source-interface <name...>', modes: ['config'], help: 'Address DNS questions come from', real: true },
    { syntax: 'ip domain round-robin', modes: ['config'], help: 'Take turns among addresses' },
    { syntax: 'ip domain timeout <1-3600>', modes: ['config'], help: 'Seconds to wait for a name server', real: true },
    { syntax: 'ip domain retry <0-100>', modes: ['config'], help: 'Tries for a name server', real: true },
    { syntax: 'snmp-server trap-source <name...>', modes: ['config'], help: 'Address traps come from', real: true },
    { syntax: 'snmp-server source-interface traps <name...>', modes: ['config'], help: 'Address traps come from', real: true },
    { syntax: 'snmp-server ifindex persist', modes: ['config'], help: 'Keep interface numbers over a restart' },
    { syntax: 'snmp-server system-shutdown', modes: ['config'], help: 'Allow a restart over SNMP' },
    { syntax: 'snmp-server chassis-id <text...>', modes: ['config'], help: 'Serial number for SNMP' },
    { syntax: 'snmp-server engineID local <id>', modes: ['config'], help: 'SNMPv3 engine' },
    { syntax: 'snmp-server packetsize <484-17940>', modes: ['config'], help: 'Largest SNMP packet' },
    { syntax: 'snmp-server queue-length <1-5000>', modes: ['config'], help: 'Traps waiting for each host' },
    { syntax: 'snmp-server tftp-server-list <acl>', modes: ['config'], help: 'TFTP servers SNMP may use' },
    { syntax: 'memory free low-watermark processor <1-4294967295>', modes: ['config'], help: 'Warn when memory runs low' },
    { syntax: 'memory reserve critical <1-4294967295>', modes: ['config'], help: 'Memory kept for logging' },
    { syntax: 'process cpu threshold type total rising <1-100> interval <5-86400>', modes: ['config'], help: 'Warn when the processor is busy' },
    { syntax: 'process cpu statistics limit entry-percentage <1-100>', modes: ['config'], help: 'Processes kept in the statistics' },
    { syntax: 'exception memory minimum <1-4294967295>', modes: ['config'], help: 'Restart when memory runs out' },
    { syntax: 'scheduler allocate <3000-60000> <1000-8000>', modes: ['config'], help: 'Share of time for processes' },
    { syntax: 'warm-reboot', modes: ['config'], help: 'Restart without loading the image again' },
    { syntax: 'boot-start-marker', modes: ['config'], help: 'Start of the boot commands' },
    { syntax: 'boot-end-marker', modes: ['config'], help: 'End of the boot commands' },
    { syntax: 'license boot level <name...>', modes: ['config'], help: 'Feature set' },
    { syntax: 'license smart enable', modes: ['config'], help: 'Smart licensing' },
    { syntax: 'multilink bundle-name authenticated', modes: ['config'], help: 'Name of multilink bundles' },
    { syntax: 'cdp timer <5-254>', modes: ['config'], help: 'Seconds between CDP messages, as `show cdp` gives them', real: true },
    { syntax: 'cdp holdtime <10-255>', modes: ['config'], help: 'Seconds neighbors remember this device', real: true },
    { syntax: 'cdp advertise-v2', modes: ['config'], help: 'CDP version 2', on: true },
    { syntax: 'cdp log mismatch duplex', modes: ['config'], help: 'Log duplex mismatches', on: true },
    { syntax: 'lldp timer <5-65534>', modes: ['config'], help: 'Seconds between LLDP messages, as `show lldp` gives them', real: true },
    { syntax: 'lldp holdtime <0-65535>', modes: ['config'], help: 'Seconds neighbors remember this device', real: true },
    { syntax: 'lldp reinit <2-5>', modes: ['config'], help: 'Seconds to wait after a restart' },
  ]),
];

const LEVEL_NAMES = ['EMERG', 'ALERT', 'CRIT', 'ERR', 'WARNING', 'NOTICE', 'INFO', 'DEBUG'];

function aaaOn(s: Session) {
  const { aaa } = requireIos(s);
  if (!aaa.newModel) throw new Error(INVALID);
  return aaa;
}

function enterView(s: Session, name: string | undefined): void {
  const d = requireIos(s);
  if (!d.aaa.newModel) throw new Error('AAA must be configured.');
  const v = name === undefined ? undefined : d.privileges.views.get(name);
  const needed = name === undefined ? d.mgmt.enableRequired : v?.secret;
  if ((name !== undefined && !v) || needed === undefined) throw new Error(name === undefined ? 'Error in authentication.' : `No view named ${name} is present in system`);
  s.io.ask('Password: ', (pw) => {
    if (!d.mgmt.matches(needed, pw)) return '% Error in authentication.';
    s.view = name;
    s.level = 15;
    s.mode = 'privileged';
    d.log.push(`%PARSER-6-VIEW_SWITCH: successfully set to view '${name ?? 'root'}'.`);
    return '';
  }, true);
}

/** Whether this session may run a command; `command` is written out in full. */
export function mayRun(s: Session, d: IosDevice, cmd: Command, command: string): boolean {
  const mode = privilegeName(s.mode);
  const free = /^(exit|end|enable|disable|logout|help|show privilege|show parser view)( |$)/.test(command);
  if (free) return true;
  if (s.view !== undefined) return d.privileges.viewAllows(s.view, mode, command);
  const level = s.level ?? (s.mode === 'user' ? 1 : 15);
  if (level >= 15 || !d.privileges.rules.length && s.mode === 'user') return true;
  return level >= d.privileges.levelFor(mode, command, cmd.modes.includes('user') ? 1 : 15);
}

/** Lines of the AAA configuration that belong to this file. */
export function commandAaaConfig(d: IosDevice): string[] {
  const out: string[] = [];
  const { aaa } = d;
  if (aaa.enableMethods) out.push(`aaa authentication enable default ${formatMethods(aaa.enableMethods)}`);
  if (aaa.dot1x) out.push(`aaa authentication dot1x default ${formatMethods(aaa.dot1x)}`);
  for (const [k, m] of aaa.commandAuthorization) out.push(`aaa authorization commands ${k} ${formatMethods(m)}`);
  for (const [k, a] of aaa.commandAccounting) out.push(`aaa accounting commands ${k} ${a.mode} ${formatMethods(a.methods)}`);
  return out;
}

