import { isValidIp, prefixToMask, sameSubnet } from '../core/addressing';
import { NoSuchCommand } from '../core/input-error';
import type { Interface } from '../devices/device';
import { Firewall } from '../devices/firewall';
import { FACILITIES, SYSLOG_LEVELS, type SyslogLevel } from '../services/system-extras';
import { CONSOLES, PROMPT_WORDS, rangeProblem, serverName, type ConsoleKind, type ConsoleRule } from '../security/admin';
import { PAT_IDLE_MS, XLATE_IDLE_MS } from '../security/nat';
import { CONFIG_MODES, EXEC, IF_MODES, abbrev, iface, int, ip, wrong, type Command, type Mode, type Session } from './common';
import { snmpHost } from './commands-snmp';
import { replaceConfig } from './commands-archive';
import { configFile } from './commands-files';
import { KEPT_MARK, also, knobs } from './kept';
import { runningConfig } from './show';
import { firewallTunnelLine } from './commands-firewall-vpn';
import { clock, runningSection } from './show-firewall';

/** Running a firewall: logins and AAA, names, DHCP, syslog, NTP, SNMP, the prompt, and settings a router spells differently. */

function fw(s: Session): Firewall {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
}
const admin = (s: Session) => fw(s).admin;
const words = (t: string | undefined) => (t ?? '').split(/\s+/).filter(Boolean);
const PRIV: Mode[] = ['privileged'];
const SERVER: Mode[] = ['config-aaa-server-host'];

function zone(s: Session, name: string | undefined): Interface {
  const i = fw(s).interfaceNamed(name ?? '');
  if (!i) throw new Error(`Interface "${name}" does not exist (set it with nameif)`);
  return i;
}

/** Runs the command a router has for this, and says what it said. */
const as = (s: Session, line: string): string => s.execute(line);

function hms(word: string | undefined): number {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(word ?? '');
  const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : /^\d+$/.test(word ?? '') ? Number(word) * 60 : NaN;
  if (Number.isNaN(seconds)) throw wrong(word);
  return seconds * 1000;
}

function level(word: string | undefined): number {
  if (/^[0-7]$/.test(word ?? '')) return Number(word);
  const k = SYSLOG_LEVELS.findIndex((l) => abbrev(word, l) && word!.length > 2);
  if (k < 0) throw wrong(word);
  return k;
}

// ---------------------------------------------------------------- AAA

function consoleRule(s: Session, text: string): ConsoleRule {
  const r: ConsoleRule = { groups: [], local: false };
  for (const w of words(text)) {
    if (r.local) throw wrong(w);
    if (w.toUpperCase() === 'LOCAL') r.local = true;
    else if (fw(s).aaa.groups.has(w)) r.groups.push(w);
    else throw new Error(`aaa-server group ${w} does not exist`);
  }
  if (r.local && !fw(s).mgmt.users.size) return Object.assign(r, { warn: true });
  return r;
}

const applyAaa = (s: Session) => admin(s).apply(fw(s).aaa, fw(s).mgmt.vty, fw(s).mgmt.console);

function groupOf(s: Session, name: string) {
  const g = fw(s).aaa.groups.get(name);
  if (!g) throw new Error(`aaa-server group ${name} does not exist (aaa-server ${name} protocol radius)`);
  return g;
}
const server = (s: Session) => fw(s).aaa.servers.get(s.currentName!)!;

function openHost(s: Session, group: string, nameif: string | undefined, address: string, key?: string): void {
  const g = groupOf(s, group);
  const d = fw(s);
  if (nameif !== undefined) admin(s).behind.set(serverName(group, ip(address)), zone(s, nameif).nameif!);
  const x = d.aaa.server(serverName(group, ip(address)), g.protocol);
  x.address = address;
  if (key) x.key = key;
  if (!g.servers.includes(x.name)) g.servers.push(x.name);
  s.currentName = x.name;
  s.mode = 'config-aaa-server-host';
}

function closeHost(s: Session, group: string, address: string): void {
  const g = groupOf(s, group);
  const name = serverName(group, address);
  if (!g.servers.includes(name)) throw new Error(`aaa-server ${group} has no host ${address}`);
  g.servers = g.servers.filter((x) => x !== name);
  fw(s).aaa.servers.delete(name);
  admin(s).behind.delete(name);
}

function showServers(d: Firewall, only?: string): string {
  const rows = [...d.aaa.groups.values()].filter((g) => !only || g.name === only).flatMap((g) => g.servers.map((n) => [g, d.aaa.servers.get(n)] as const).flatMap(([group, x]) => (x ? [
    `Server Group:    ${group.name}`, `Server Protocol: ${group.protocol}`, `Server Address:  ${x.address ?? 'not set'}`, `Server port:     ${group.protocol === 'radius' ? `${x.authPort}(authentication), ${x.acctPort}(accounting)` : 49}`,
    `Server status:   ${x.stats.timeouts && !x.stats.accepts && !x.stats.rejects ? 'FAILED' : 'ACTIVE'}`, `Number of authentication requests   ${x.stats.requests}`, `Number of accepts                   ${x.stats.accepts}`, `Number of rejects                   ${x.stats.rejects}`, `Number of timeouts                  ${x.stats.timeouts}`, '',
  ] : [])));
  return rows.join('\n').trimEnd();
}

// ---------------------------------------------------------------- clearing configuration

const CLEARABLE = ['access-group', 'access-list', 'aaa-server', 'aaa', 'capture', 'class-map', 'crypto', 'dhcpd', 'dhcprelay', 'failover', 'filter', 'group-policy', 'http', 'icmp', 'interface', 'logging', 'nat', 'ntp', 'object', 'object-group', 'policy-map', 'prefix-list', 'route', 'route-map', 'router', 'service-policy', 'sla', 'snmp-server', 'ssh', 'telnet', 'threat-detection', 'timeout', 'track', 'tunnel-group', 'url-filter', 'username', 'webvpn'];

/** `clear configure <section>`: takes those lines, and what is under them, out of the running-config. */
function clearConfigure(s: Session, what: string): string | void {
  const d = fw(s);
  const all = configFile(d).split('\n');
  const first = words(what)[0]!.toLowerCase();
  if (first === 'all') {
    const r = replaceConfig(d, `hostname ${d.hostname}\nend`);
    return r.failed.length ? `% ${r.failed.length} lines could not be removed` : undefined;
  }
  if (!CLEARABLE.includes(first)) throw wrong(first);
  const want = what.toLowerCase();
  const out: string[] = [];
  let gone = false;
  for (const line of all) {
    const text = line.replace(/^(no )?ip (?=route|prefix-list)/, '');
    if (!line.startsWith(' ')) gone = text === want || text.startsWith(`${want} `);
    if (!gone) out.push(line);
  }
  const r = replaceConfig(d, out.join('\n'));
  if (r.failed.length) return `% Some lines are in use and stayed:\n${r.failed.join('\n')}`;
}

// ---------------------------------------------------------------- commands

const TIMEOUTS = { xlate: ['xlateIdle', XLATE_IDLE_MS], 'pat-xlate': ['patIdle', PAT_IDLE_MS] } as const;
const alias = (syntax: string, modes: Mode[], help: string, line: (a: string[]) => string): Command => ({ syntax, modes, help, run: (s, a) => as(s, line(a)) });

export const FIREWALL_ADMIN_COMMANDS: Command[] = [
  // ---- routing, as firewalls spell it
  alias('log-adj-changes', ['config-router'], 'Log neighbors coming and going (on by default)', () => 'log-adjacency-changes'),
  alias('log-adj-changes detail', ['config-router'], 'Log every change of state', () => 'log-adjacency-changes detail'),
  alias('no log-adj-changes', ['config-router'], 'Do not log them', () => 'no log-adjacency-changes'),
  { syntax: 'neighbor <ip> interface <nameif>', modes: ['config-router', 'config-router-eigrp'], help: 'A neighbor on a network without broadcast', run: (s, [a, n]) => s.mode === 'config-router' ? s.execute(`neighbor ${a}`) : s.execute(`neighbor ${a} ${fw(s).interfaceNamed(n!)?.name ?? n}`) },
  { syntax: 'timers bgp <0-65535> <0-65535> <0-65535>', modes: ['config-router-bgp'], help: 'Keepalive, hold time and the least hold time to accept', run: (s, [k, h]) => s.execute(`timers bgp ${k} ${h}`) },
  { syntax: 'access-group <acl> in interface <nameif> per-user-override', modes: ['config'], help: 'Lists of users come before this one', run: (s, [a, n]) => s.execute(`access-group ${a} in interface ${n}`) },
  { syntax: 'show crypto ca trustpoints', modes: EXEC, help: 'Trustpoints and their certificates', run: (s) => [...fw(s).pki.trustpoints.values()].map((t) => {
    const chain = fw(s).pki.chainOf(t);
    return [`Trustpoint ${t.name}:`, ...(chain.length ? [`    Subject Name: ${chain[0]!.subject}`, `    Issuer: ${chain[0]!.issuer}`] : ['    Not enrolled'])].join('\n');
  }).join('\n') || 'No trustpoints' },
  { syntax: 'show vlan', modes: EXEC, help: 'VLANs in use on sub-interfaces', run: (s) => [...new Set(fw(s).interfaces.flatMap((i) => i.encapVlan ?? []))].sort((a, b) => a - b).join(', ') || 'No VLANs in use' },
  alias('show snmp-server statistics', EXEC, 'SNMP agent counters', () => 'show snmp'),
  alias('show snmp-server user', EXEC, 'SNMPv3 users', () => 'show snmp user'),
  alias('show snmp-server group', EXEC, 'SNMPv3 groups', () => 'show snmp group'),
  alias('show snmp-server host', EXEC, 'Where traps are sent', () => 'show snmp host'),
  { syntax: 'show activation-key', modes: EXEC, help: 'Licensed features', run: (s) => ['Running Permanent Activation Key: simulated', '', 'Licensed features for this platform:', 'Maximum Physical Interfaces       : Unlimited      perpetual', 'Failover                          : Active/Standby perpetual', 'Encryption-3DES-AES               : Enabled        perpetual', 'Other VPN Peers                   : 250            perpetual', `Interfaces installed              : ${fw(s).interfaces.filter((i) => i.kind === 'physical').length}`].join('\n') },
  // ---- identity
  { syntax: 'domain-name <name>', modes: ['config'], help: 'Domain of the firewall', run: (s, [n]) => void (fw(s).mgmt.domainName = n) },
  { syntax: 'no domain-name', modes: ['config'], help: 'Remove the domain', run: (s) => void (fw(s).mgmt.domainName = undefined) },
  ...['passwd', 'password'].map((w): Command => ({ syntax: `${w} <password>`, modes: ['config'], help: 'Password of telnet logins', run: (s, [p]) => void Object.assign(fw(s).mgmt.vty, { password: p, login: fw(s).mgmt.vty.login === 'none' ? 'line' : fw(s).mgmt.vty.login }) })),
  { syntax: 'no passwd', modes: ['config'], help: 'No telnet password', run: (s) => void (fw(s).mgmt.vty.password = undefined) },
  { syntax: 'names', modes: ['config'], help: 'Use names for addresses', run: (s) => void (admin(s).namesOn = true) },
  { syntax: 'no names', modes: ['config'], help: 'Do not use names', run: (s) => {
    admin(s).namesOn = false;
    admin(s).names.clear();
  } },
  { syntax: 'name <ip> <name>', modes: ['config'], help: 'A name to type instead of an address', run: (s, [a, n]) => {
    if (!/^[A-Za-z][\w.-]{0,62}$/.test(n!)) throw wrong(n);
    const known = admin(s).names.get(n!);
    if (known && known !== a) throw new Error(`Name ${n} is used for ${known}`);
    admin(s).names.set(n!, ip(a));
    admin(s).namesOn = true;
  } },
  ...['no name <ip>', 'no name <ip> <name>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove a name', run: (s, [a]) => {
    for (const [n, x] of admin(s).names) if (x === a || n === a) admin(s).names.delete(n);
  } })),
  { syntax: 'show running-config names', modes: PRIV, help: 'Names of addresses', run: (s) => [...admin(s).names].map(([n, a]) => `name ${a} ${n}`).join('\n') },
  { syntax: 'prompt <words...>', modes: ['config'], help: PROMPT_WORDS.join(' | '), choices: [...PROMPT_WORDS], run: (s, [t]) => {
    const list = words(t).map((w) => PROMPT_WORDS.find((x) => abbrev(w, x)) ?? (() => { throw wrong(w); })());
    admin(s).prompt = [...new Set(list)];
  } },
  { syntax: 'no prompt', modes: ['config'], help: 'Only the name', run: (s) => void (admin(s).prompt = []) },

  // ---- keys, SSH, telnet, HTTP, console
  { syntax: 'crypto key generate rsa', modes: ['config'], help: 'Keys for SSH, 2048 bits', run: (s) => {
    fw(s).mgmt.rsaModulus = 2048;
    return 'INFO: The name for the keys will be: <Default-RSA-Key>\nKeypair generation process begin. Please wait...';
  } },
  { syntax: 'crypto key generate rsa modulus <bits>', modes: ['config'], help: '1024 | 2048 | 3072 | 4096', choices: ['2048', '3072', '4096'], run: (s, [n]) => {
    fw(s).mgmt.rsaModulus = int(n, 768, 4096);
    return 'INFO: The name for the keys will be: <Default-RSA-Key>\nKeypair generation process begin. Please wait...';
  } },
  { syntax: 'ssh timeout <1-60>', modes: ['config'], help: 'Minutes a quiet SSH or telnet session stays open', run: (s, [n]) => void (fw(s).mgmt.vty.execTimeout = [int(n, 1, 60), 0]) },
  { syntax: 'telnet timeout <1-1440>', modes: ['config'], help: 'Minutes a quiet telnet session stays open', run: (s, [n]) => void (fw(s).mgmt.vty.execTimeout = [int(n, 1, 1440), 0]) },
  { syntax: 'console timeout <0-60>', modes: ['config'], help: 'Minutes a quiet console stays open (0: for ever)', run: (s, [n]) => void (fw(s).mgmt.console.execTimeout = [int(n, 0, 60), 0]) },
  { syntax: 'ssh version <1-2>', modes: ['config'], help: 'Version of SSH', run: (s, [n]) => void (fw(s).mgmt.sshVersion = int(n, 1, 2) as 1 | 2) },
  { syntax: 'no ssh version', modes: ['config'], help: 'Both versions', run: (s) => void (fw(s).mgmt.sshVersion = undefined) },
  { syntax: 'http server enable', modes: ['config'], help: 'HTTPS for the graphical manager', run: (s) => void (fw(s).http.secure = true) },
  { syntax: 'http server enable <1-65535>', modes: ['config'], help: 'HTTPS for the graphical manager; only 443 is served', run: (s, [n]) => {
    if (int(n, 1, 65535) !== 443) throw new Error('Only port 443 is served; use webvpn on another interface instead');
    fw(s).http.secure = true;
  } },
  { syntax: 'no http server enable', modes: ['config'], help: 'No graphical manager', run: (s) => void (fw(s).http.secure = false) },
  { syntax: 'show running-config http', modes: PRIV, help: 'Who may use the graphical manager', run: (s) => runningSection(fw(s), 'http') },
  { syntax: 'management-access <nameif>', modes: ['config'], help: 'An interface that may be managed from inside a VPN tunnel', run: (s, [n]) => void (admin(s).managementAccess = zone(s, n).nameif) },
  { syntax: 'no management-access', modes: ['config'], help: 'Only from its own network', run: (s) => void (admin(s).managementAccess = undefined) },
  { syntax: 'no management-access <nameif>', modes: ['config'], help: 'Only from its own network', run: (s) => void (admin(s).managementAccess = undefined) },
  ...(['ssh', 'telnet', 'http'] as const).map((k): Command => ({ syntax: `show ${k}`, modes: EXEC, help: `Who may manage the firewall with ${k.toUpperCase()}`, run: (s) => {
    const d = fw(s);
    const list = d.management.filter((m) => m.service === k).map((m) => (m.network.includes(':') ? `${m.network}/${m.prefix} ${m.nameif}` : `${m.network} ${prefixToMask(m.prefix)} ${m.nameif}`));
    return [...(k === 'ssh' ? [`Timeout: ${d.mgmt.vty.execTimeout?.[0] ?? 5} minutes`, `Version allowed: ${d.mgmt.sshVersion ?? '1 and 2'}`, ...(d.mgmt.sshEnabled ? [] : ['No RSA keys: crypto key generate rsa modulus 2048'])] : []), ...list].join('\n');
  } })),
  alias('show ssh sessions', EXEC, 'Who is logged in', () => 'show users'),

  // ---- AAA
  { syntax: 'aaa-server <group> protocol <protocol>', modes: ['config'], help: 'radius | tacacs+: a group of servers', choices: ['radius', 'tacacs+'], run: (s, [n, p]) => {
    const protocol = p!.toLowerCase();
    if (protocol === 'ldap' || protocol === 'kerberos' || protocol === 'sdi') throw new Error(`The servers of the simulator speak RADIUS and TACACS+, not ${p}`);
    if (protocol !== 'radius' && protocol !== 'tacacs+') throw wrong(p);
    const old = fw(s).aaa.groups.get(n!);
    if (old && old.protocol !== protocol) throw new Error(`aaa-server ${n} exists with protocol ${old.protocol}`);
    if (!old) fw(s).aaa.groups.set(n!, { name: n!, protocol, servers: [] });
    s.currentName = n;
    s.mode = 'config-aaa-server-group';
  } },
  ...['no aaa-server <group>', 'no aaa-server <group> protocol <protocol>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove a group and its servers', run: (s, [n]) => {
    const g = groupOf(s, n!);
    const used = CONSOLES.find((k) => admin(s).console[k]?.groups.includes(n!));
    if (used) throw new Error(`aaa-server ${n} is used by aaa authentication ${used} console`);
    for (const x of g.servers) fw(s).aaa.servers.delete(x);
    fw(s).aaa.groups.delete(n!);
  } })),
  { syntax: 'aaa-server <group> host <ip>', modes: CONFIG_MODES, help: 'A server of the group', run: (s, [g, a]) => openHost(s, g!, undefined, a!) },
  { syntax: 'aaa-server <group> <(nameif)> host <ip>', modes: CONFIG_MODES, help: 'A server of the group, and the interface it is behind', run: (s, [g, n, a]) => openHost(s, g!, n!.replace(/[()]/g, ''), a!) },
  { syntax: 'aaa-server <group> <(nameif)> host <ip> <key>', modes: CONFIG_MODES, help: 'A server of the group with its key', run: (s, [g, n, a, k]) => openHost(s, g!, n!.replace(/[()]/g, ''), a!, k) },
  { syntax: 'no aaa-server <group> host <ip>', modes: ['config'], help: 'Remove a server', run: (s, [g, a]) => closeHost(s, g!, a!) },
  { syntax: 'no aaa-server <group> <(nameif)> host <ip>', modes: ['config'], help: 'Remove a server', run: (s, [g, , a]) => closeHost(s, g!, a!) },
  { syntax: 'key <key>', modes: SERVER, help: 'Key shared with the server', run: (s, [k]) => void (server(s).key = k) },
  { syntax: 'no key', modes: SERVER, help: 'Remove the key', run: (s) => void (server(s).key = undefined) },
  { syntax: 'authentication-port <1-65535>', modes: SERVER, help: 'RADIUS port for logins (1645)', run: (s, [n]) => void (server(s).authPort = int(n, 1, 65535)) },
  { syntax: 'accounting-port <1-65535>', modes: SERVER, help: 'RADIUS port for accounting (1646)', run: (s, [n]) => void (server(s).acctPort = int(n, 1, 65535)) },
  ...([['timeout', 'timeout', 1, 300], ['retry-interval', 'retry', 1, 10]] as const).flatMap(([word, key, low, high]): Command[] => [
    { syntax: `${word} <${low}-${high}>`, modes: SERVER, help: `Seconds to wait for this server ${KEPT_MARK}`, run: (s, [n]) => void (server(s).waits = { ...server(s).waits, [key]: int(n, low, high) }) },
    { syntax: `no ${word}`, modes: SERVER, help: 'The default', run: (s) => void delete server(s).waits?.[key] },
  ]),
  { syntax: 'show aaa-server', modes: EXEC, help: 'Servers and their counters', run: (s) => showServers(fw(s)) },
  { syntax: 'show aaa-server <group>', modes: EXEC, help: 'Servers of one group', run: (s, [g]) => showServers(fw(s), groupOf(s, g!).name) },
  { syntax: 'clear aaa-server statistics', modes: PRIV, help: 'Reset the counters', run: (s) => {
    for (const x of fw(s).aaa.servers.values()) Object.assign(x.stats, { requests: 0, accepts: 0, rejects: 0, timeouts: 0, retransmits: 0 });
  } },
  { syntax: 'aaa authentication <access> console <servers...>', modes: ['config'], help: 'ssh | telnet | serial | http | enable, then server groups and LOCAL: who checks these logins', choices: ['LOCAL'], run: (s, [k, t]) => {
    const kind = CONSOLES.find((x) => abbrev(k, x));
    if (!kind) throw wrong(k);
    const { warn, ...r } = consoleRule(s, t!) as ConsoleRule & { warn?: true };
    admin(s).console[kind as ConsoleKind] = r;
    applyAaa(s);
    return warn ? "WARNING: local database is empty! Use 'username' command to define local users." : undefined;
  } },
  ...['no aaa authentication <access> console', 'no aaa authentication <access> console <servers...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Do not ask for a user name there', run: (s, [k]) => {
    const kind = CONSOLES.find((x) => abbrev(k, x));
    if (!kind) throw wrong(k);
    delete admin(s).console[kind];
    if (kind === 'enable') fw(s).aaa.enableMethods = undefined;
    applyAaa(s);
    if (!Object.keys(admin(s).console).length) fw(s).aaa.newModel = false;
  } })),
  ...(['LOCAL', 'authentication-server'] as const).map((from): Command => ({ syntax: `aaa authorization exec ${from} auto-enable`, modes: ['config'], help: 'Users start at # when their privilege level says so', run: (s) => {
    const groups = (admin(s).console.ssh ?? admin(s).console.telnet)?.groups ?? [];
    admin(s).autoEnable = from === 'LOCAL' ? { groups: [], local: true } : { groups, local: false };
    applyAaa(s);
  } })),
  ...['no aaa authorization exec', 'no aaa authorization exec <from> auto-enable'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Everybody starts at >', run: (s) => {
    admin(s).autoEnable = undefined;
    fw(s).aaa.authorization.delete('default');
  } })),
  { syntax: 'aaa authorization command <servers...>', modes: ['config'], help: 'Ask before every command: a TACACS+ group, LOCAL', choices: ['LOCAL'], run: (s, [t]) => {
    const { warn: _, ...r } = consoleRule(s, t!) as ConsoleRule & { warn?: true };
    admin(s).commandAuth = r;
    applyAaa(s);
  } },
  ...['no aaa authorization command', 'no aaa authorization command <servers...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Do not ask', run: (s) => {
    admin(s).commandAuth = undefined;
    for (const l of [1, 15]) fw(s).aaa.commandAuthorization.delete(`${l} default`);
  } })),
  { syntax: 'aaa accounting <access> console <group>', modes: ['config'], help: 'ssh | telnet | serial | enable: report logins to a server group', run: (s, [k, g]) => {
    if (!CONSOLES.some((x) => abbrev(k, x))) throw wrong(k);
    admin(s).accounting = groupOf(s, g!).name;
    applyAaa(s);
  } },
  { syntax: 'no aaa accounting <access> console <group>', modes: ['config'], help: 'Do not report logins', run: (s) => {
    admin(s).accounting = undefined;
    fw(s).aaa.accounting.delete('default');
  } },
  { syntax: 'aaa local authentication attempts max-fail <1-16>', modes: ['config'], help: 'Lock a local user after this many wrong passwords', run: (s, [n]) => void (fw(s).loginGuard.maxFail = int(n, 1, 16)) },
  { syntax: 'no aaa local authentication attempts max-fail', modes: ['config'], help: 'Do not lock users', run: (s) => void (fw(s).loginGuard.maxFail = undefined) },
  { syntax: 'show aaa local user', modes: EXEC, help: 'Local users and whether they are locked', run: (s) => ['Lock-time  Failed-attempts  Locked  User', ...[...fw(s).mgmt.users.keys()].map((u) => `     -            ${fw(s).loginGuard.locked.has(u) ? '-' : '0'}          ${fw(s).loginGuard.locked.has(u) ? 'Y' : 'N'}    ${u}`)].join('\n') },
  { syntax: 'clear aaa local user lockout username <name>', modes: PRIV, help: 'Unlock a user', run: (s, [n]) => void fw(s).loginGuard.locked.delete(n!) },
  { syntax: 'password-policy minimum-length <3-32>', modes: ['config'], help: 'Shortest password accepted', run: (s, [n]) => void (fw(s).extras.passwordMinLength = int(n, 1, 32)) },
  { syntax: 'no password-policy minimum-length', modes: ['config'], help: 'Any length', run: (s) => void (fw(s).extras.passwordMinLength = undefined) },
  { syntax: 'show uauth', modes: EXEC, help: 'Users logged in', run: (s) => `                        Current    Most Seen\nAuthenticated Users       ${fw(s).users.sessions.size}          ${fw(s).users.peak}\nAuthen In Progress        0          0` },

  // ---- DHCP
  { syntax: 'dhcpd address <from-to> <nameif>', modes: ['config'], help: 'Addresses to lease on an interface: 10.0.0.10-10.0.0.99 inside', run: (s, [r, n]) => {
    const m = /^([\d.]+)-([\d.]+)$/.exec(r!);
    if (!m) throw wrong(r);
    const i = zone(s, n);
    const problem = rangeProblem(ip(m[1]), ip(m[2]), i);
    if (problem) throw new Error(problem);
    admin(s).dhcpd.ranges.set(n!, { from: m[1]!, to: m[2]! });
    fw(s).serveDhcp();
  } },
  { syntax: 'no dhcpd address <from-to> <nameif>', modes: ['config'], help: 'Remove the addresses', run: (s, [, n]) => {
    if (admin(s).dhcpd.enabled.has(n!)) throw new Error(`Turn the server off first: no dhcpd enable ${n}`);
    admin(s).dhcpd.ranges.delete(n!);
    fw(s).serveDhcp();
  } },
  { syntax: 'dhcpd enable <nameif>', modes: ['config'], help: 'Answer DHCP on this interface', run: (s, [n]) => {
    zone(s, n);
    if (!admin(s).dhcpd.ranges.has(n!)) throw new Error(`DHCPD address pool is not configured on interface ${n} (dhcpd address <from>-<to> ${n})`);
    if (admin(s).relay.enabled.has(n!)) throw new Error('DHCP relay is on there; a firewall is a server or a relay, not both');
    admin(s).dhcpd.enabled.add(n!);
    fw(s).serveDhcp();
  } },
  { syntax: 'no dhcpd enable <nameif>', modes: ['config'], help: 'Stop answering', run: (s, [n]) => {
    admin(s).dhcpd.enabled.delete(n!);
    fw(s).serveDhcp();
  } },
  ...([
    ['dns', '<servers...>', 'Name servers for the clients', (s, t) => {
      const list = words(t).filter((x) => !fw(s).interfaceNamed(x) && x !== 'interface').map((x) => ip(x));
      if (list.length > 2) throw new Error('At most two name servers');
      admin(s).dhcpd.dns = list;
    }, (s) => void (admin(s).dhcpd.dns = [])],
    ['domain', '<name>', 'Domain for the clients', (s, t) => void (admin(s).dhcpd.domain = t), (s) => void (admin(s).dhcpd.domain = undefined)],
    ['lease', '<300-1048575>', 'Seconds a lease lasts (3600)', (s, t) => void (admin(s).dhcpd.lease = int(t, 300, 1_048_575)), (s) => void (admin(s).dhcpd.lease = undefined)],
  ] as [string, string, string, (s: Session, t: string) => void, (s: Session) => void][]).flatMap(([k, arg, help, on, off]): Command[] => [
    { syntax: `dhcpd ${k} ${arg}`, modes: ['config'], help, run: (s, [t]) => (on(s, t!), fw(s).serveDhcp()) },
    ...[`no dhcpd ${k}`, `no dhcpd ${k} <value...>`].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Back to the default', run: (s) => (off(s), fw(s).serveDhcp()) })),
  ]),
  { syntax: 'dhcpd option <1-255> <value...>', modes: ['config'], help: 'ip <address> [<address>] | ascii <text> | hex <digits>: 3 is the gateway, 66 and 150 the TFTP server', choices: ['ip', 'ascii', 'hex'], run: (s, [n, t]) => {
    const [kind, ...rest] = words(t);
    if (!['ip', 'ascii', 'hex'].includes(kind!) || !rest.length) throw wrong(kind);
    if (kind === 'ip') rest.forEach((x) => ip(x));
    admin(s).dhcpd.options.set(int(n, 1, 255), t!);
    fw(s).serveDhcp();
  } },
  ...['no dhcpd option <1-255>', 'no dhcpd option <1-255> <value...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove an option', run: (s, [n]) => {
    admin(s).dhcpd.options.delete(Number(n));
    fw(s).serveDhcp();
  } })),
  alias('show dhcpd binding', EXEC, 'Leases', () => 'show ip dhcp binding'),
  alias('show dhcpd statistics', EXEC, 'Messages', () => 'show ip dhcp server statistics'),
  { syntax: 'show dhcpd state', modes: EXEC, help: 'Interfaces that are served', run: (s) => {
    const { dhcpd, relay } = admin(s);
    return fw(s).interfaces.filter((i) => i.nameif).map((i) => `Interface ${i.nameif}, ${dhcpd.enabled.has(i.nameif!) ? 'Configured for DHCP SERVER' : relay.enabled.has(i.nameif!) ? 'Configured for DHCP RELAY' : i.dhcpClient ? 'Configured for DHCP CLIENT' : 'Not Configured for DHCP'}`).join('\n');
  } },
  alias('clear dhcpd binding', PRIV, 'Forget every lease', () => 'clear ip dhcp binding *'),
  { syntax: 'dhcprelay server <ip> <nameif>', modes: ['config'], help: 'Where DHCP questions are sent', run: (s, [a, n]) => {
    const { relay } = admin(s);
    if (!relay.servers.some((x) => x.ip === a && x.nameif === n)) relay.servers.push({ ip: ip(a), nameif: zone(s, n).nameif! });
    fw(s).serveDhcp();
  } },
  { syntax: 'no dhcprelay server <ip> <nameif>', modes: ['config'], help: 'Remove a server', run: (s, [a, n]) => {
    admin(s).relay.servers = admin(s).relay.servers.filter((x) => x.ip !== a || x.nameif !== n);
    fw(s).serveDhcp();
  } },
  { syntax: 'dhcprelay enable <nameif>', modes: ['config'], help: 'Take DHCP questions on this interface to the servers', run: (s, [n]) => {
    zone(s, n);
    if (admin(s).dhcpd.enabled.has(n!)) throw new Error('The DHCP server is on there; a firewall is a server or a relay, not both');
    admin(s).relay.enabled.add(n!);
    fw(s).serveDhcp();
  } },
  { syntax: 'no dhcprelay enable <nameif>', modes: ['config'], help: 'Stop relaying', run: (s, [n]) => {
    admin(s).relay.enabled.delete(n!);
    zone(s, n).helpers = undefined;
  } },
  { syntax: 'show dhcprelay state', modes: EXEC, help: 'Interfaces that relay', run: (s) => fw(s).interfaces.filter((i) => i.nameif).map((i) => `Interface ${i.nameif}, ${admin(s).relay.enabled.has(i.nameif!) ? 'Configured for DHCP RELAY SERVER' : 'Not Configured for DHCP'}`).join('\n') },
  { syntax: 'show dhcprelay statistics', modes: EXEC, help: 'Servers in use', run: (s) => ['DHCP UDP Unreachable Errors: 0', ...admin(s).relay.servers.map((x) => `Relay server ${x.ip} behind ${x.nameif}`)].join('\n') },

  // ---- syslog
  { syntax: 'logging enable', modes: ['config'], help: 'Turn logging on', run: (s) => void (fw(s).extras.logging.enabled = true) },
  { syntax: 'no logging enable', modes: ['config'], help: 'Turn logging off', run: (s) => void (fw(s).extras.logging.enabled = false) },
  { syntax: 'logging timestamp', modes: ['config'], help: 'Put the time before each message', run: (s) => void (fw(s).logTimestamps ??= { kind: 'datetime', msec: false, localtime: false, showTimezone: false }) },
  { syntax: 'no logging timestamp', modes: ['config'], help: 'No time', run: (s) => void (fw(s).logTimestamps = undefined) },
  { syntax: 'logging buffer-size <4096-1048576>', modes: ['config'], help: 'Bytes of the log in memory', run: (s, [n]) => void (fw(s).extras.logging.bufferedSize = int(n, 4096, 1_048_576)) },
  { syntax: 'no logging buffer-size', modes: ['config'], help: 'The default size', run: (s) => void (fw(s).extras.logging.bufferedSize = undefined) },
  { syntax: 'logging host <nameif> <server...>', modes: ['config'], help: '<ip> [udp/514 | tcp/1470]: a syslog server and the interface it is behind', run: (s, [n, t]) => logHost(s, n!, words(t)) },
  { syntax: 'no logging host <nameif> <server...>', modes: ['config'], help: 'Remove a syslog server', run: (s, [n, t]) => {
    const a = isValidIp(n!) ? n! : words(t)[0]!;
    const { logging } = fw(s).extras;
    logging.hosts = logging.hosts.filter((h) => h !== a);
    logging.hostOptions.delete(a);
    admin(s).behind.delete(a);
  } },
  { syntax: 'logging message <100000-999999>', modes: ['config'], help: 'Log this message again', run: (s, [n]) => void admin(s).messages.delete(int(n, 100_000, 999_999)) },
  { syntax: 'no logging message <100000-999999>', modes: ['config'], help: 'Never log this message', run: (s, [n]) => void admin(s).messages.set(int(n, 100_000, 999_999), 'off') },
  { syntax: 'logging message <100000-999999> level <level>', modes: ['config'], help: 'Another severity for this message', choices: [...SYSLOG_LEVELS], run: (s, [n, l]) => void admin(s).messages.set(int(n, 100_000, 999_999), level(l)) },
  { syntax: 'no logging message <100000-999999> level <level>', modes: ['config'], help: 'Its own severity', run: (s, [n]) => void admin(s).messages.delete(int(n, 100_000, 999_999)) },
  { syntax: 'show logging message', modes: EXEC, help: 'Messages that are off or have another severity', run: (s) => [...admin(s).messages].map(([id, l]) => (l === 'off' ? `syslog ${id}: disabled` : `syslog ${id}: current-level ${SYSLOG_LEVELS[l]} (enabled)`)).join('\n') },
  { syntax: 'logging list <name> level <level>', modes: ['config'], help: 'A set of messages by severity', choices: [...SYSLOG_LEVELS], run: (s, [n, l]) => {
    const list = admin(s).lists.get(n!)?.filter((x) => x.level === undefined) ?? [];
    admin(s).lists.set(n!, [...list, { level: level(l) }]);
  } },
  { syntax: 'logging list <name> message <id-id>', modes: ['config'], help: 'A set of messages by number: 302013 or 302013-302016', run: (s, [n, r]) => {
    const m = /^(\d{6})(?:-(\d{6}))?$/.exec(r!);
    if (!m) throw wrong(r);
    admin(s).lists.set(n!, [...(admin(s).lists.get(n!) ?? []), { from: Number(m[1]), to: Number(m[2] ?? m[1]) }]);
  } },
  { syntax: 'no logging list <name>', modes: ['config'], help: 'Remove the set', run: (s, [n]) => void admin(s).lists.delete(n!) },
  { syntax: 'show logging message list <name>', modes: PRIV, help: 'Messages in the log that belong to a set', run: (s, [n]) => {
    const list = admin(s).lists.get(n!);
    if (!list) throw new Error(`logging list ${n} does not exist`);
    return fw(s).log.filter((l) => {
      const m = /%FW-(\d)-(\d{6}):/.exec(l);
      return m && list.some((x) => (x.from === undefined ? Number(m[1]) <= x.level! : Number(m[2]) >= x.from && Number(m[2]) <= x.to!));
    }).join('\n');
  } },
  { syntax: 'logging facility <16-23>', modes: ['config'], help: 'Facility of messages to servers (20 is local4)', run: (s, [f]) => {
    const k = /^\d+$/.test(f!) ? int(f, 16, 23) : FACILITIES.indexOf(f as (typeof FACILITIES)[number]);
    if (k < 0) throw wrong(f);
    fw(s).extras.logging.facility = k;
  } },
  alias('logging device-id hostname', ['config'], 'Put the name of the firewall in each message', () => 'logging origin-id hostname'),
  { syntax: 'show logging setting', modes: EXEC, help: 'Where messages go', run: (s) => {
    const { logging: c } = fw(s).extras;
    const row = (what: string, on: boolean, l: SyslogLevel | undefined, n: number, usual: string) => `    ${what} logging: ${on ? `level ${l ?? usual}, ${n} messages logged` : 'disabled'}`;
    const { counts } = fw(s).syslog;
    return [`Syslog logging: ${c.enabled ? 'enabled' : 'disabled'}`, `    Facility: ${c.facility ?? 20}`, `    Timestamp logging: ${fw(s).logTimestamps ? 'enabled' : 'disabled'}`, row('Console', c.console, c.consoleLevel, counts.console, 'debugging'), row('Monitor', c.monitor, c.monitorLevel, counts.monitor, 'debugging'), row('Buffer', c.buffered, c.bufferedLevel, counts.buffer, 'debugging'), row('Trap', c.hosts.length > 0, c.trap, counts.trap, 'informational'), ...c.hosts.map((h) => `        Logging to ${admin(s).behind.get(h) ?? 'any'} ${h}`)].join('\n');
  } },

  // ---- time and SNMP
  { syntax: 'snmp-server host <nameif> <options...>', modes: ['config'], help: '<ip> community <text> [version 2c] | <ip> version 3 <user>: where traps go', choices: ['community', 'version', 'poll', 'trap'], run: (s, [n, t]) => {
    if (isValidIp(n!)) return snmpHost(s, n!, t!);
    const [a, ...rest] = words(t);
    const w = rest.filter((x) => x !== 'poll' && x !== 'trap');
    const pick = (k: string) => (w.indexOf(k) >= 0 ? w[w.indexOf(k) + 1] : undefined);
    const version = pick('version') ?? '2c';
    const who = version === '3' ? w[w.indexOf('version') + 2] : pick('community');
    if (!who) throw new Error('Incomplete command.');
    const at = zone(s, n).nameif!;
    snmpHost(s, ip(a), `version ${version}${version === '3' ? ' auth' : ''} ${who}`);
    admin(s).behind.set(`snmp ${a}`, at);
  } },
  { syntax: 'no snmp-server host <nameif> <options...>', modes: ['config'], help: 'Stop sending traps there', run: (s, [n, t]) => {
    const a = isValidIp(n!) ? n! : words(t)[0]!;
    admin(s).behind.delete(`snmp ${a}`);
    return as(s, `no snmp-server host ${a}`);
  } },
  alias('snmp-server enable', ['config'], 'Answer SNMP', () => 'snmp-server enable traps'),

  // ---- interfaces and routing, spelled the way firewalls do
  { syntax: 'mtu <nameif> <64-9198>', modes: ['config'], help: 'Largest packet on an interface', run: (s, [n, v]) => void (zone(s, n).ipMtu = int(v, 64, 9198) === 1500 ? undefined : Number(v)) },
  { syntax: 'no mtu <nameif>', modes: ['config'], help: '1500 bytes', run: (s, [n]) => void (zone(s, n).ipMtu = undefined) },
  { syntax: 'sysopt noproxyarp <nameif>', modes: ['config'], help: 'Do not answer ARP for translated addresses', run: (s, [n]) => void admin(s).noProxyArp.add(zone(s, n).nameif!) },
  { syntax: 'no sysopt noproxyarp <nameif>', modes: ['config'], help: 'Answer ARP for translated addresses', run: (s, [n]) => void admin(s).noProxyArp.delete(n!) },
  { syntax: 'arp <nameif> <ip> <mac>', modes: ['config'], help: 'An address that never has to be asked for', run: (s, [n, a, m]) => {
    const z = zone(s, n);
    if (!z.ip || !sameSubnet(ip(a), z.ip.address, z.ip.prefix)) throw new Error(`${a} is not on the subnet of interface ${n}`);
    return as(s, `arp ${a} ${m} arpa`);
  } },
  { syntax: 'no arp <nameif> <ip> <mac>', modes: ['config'], help: 'Remove it', run: (s, [, a]) => as(s, `no arp ${a}`) },
  alias('route null0 <network> <mask>', ['config'], 'Drop what goes there', ([a, m]) => `ip route ${a} ${m} null0`),
  alias('no route null0 <network> <mask>', ['config'], 'Do not drop it', ([a, m]) => `no ip route ${a} ${m} null0`),
  { syntax: 'policy-route route-map <name>', modes: IF_MODES, help: 'Send packets from here where a route map says', run: (s, [n]) => {
    fw(s);
    iface(s).policyMap = n;
  } },
  ...['no policy-route route-map', 'no policy-route route-map <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Use the routing table', run: (s) => void (iface(s).policyMap = undefined) })),
  { syntax: 'show policy-route', modes: EXEC, help: 'Interfaces with policy routing', run: (s) => ['Interface                 Route map', ...fw(s).interfaces.filter((i) => i.policyMap).map((i) => `${(i.nameif ?? i.name).padEnd(26)}${i.policyMap}`)].join('\n') },
  alias('ospf <setting...>', IF_MODES, 'cost | priority | network | authentication | message-digest-key | hello-interval | dead-interval …', ([t]) => `ip ospf ${t}`),
  alias('no ospf <setting...>', IF_MODES, 'Back to the default', ([t]) => `no ip ospf ${t}`),
  ...['hello-interval eigrp', 'hold-time eigrp', 'summary-address eigrp', 'split-horizon eigrp'].flatMap((k): Command[] => [
    alias(`${k} <setting...>`, IF_MODES, 'As on a router', ([t]) => `ip ${k} ${t}`),
    alias(`no ${k} <setting...>`, IF_MODES, 'Back to the default', ([t]) => `no ip ${k} ${t}`),
  ]),
  ...['prefix-list', 'as-path access-list', 'community-list'].flatMap((k): Command[] => [
    alias(`${k} <rule...>`, ['config'], 'As on a router', ([t]) => `ip ${k} ${t}`),
    alias(`no ${k} <rule...>`, ['config'], 'Remove it', ([t]) => `no ip ${k} ${t}`),
  ]),
  { syntax: 'dns domain-lookup <nameif>', modes: ['config'], help: 'Look up names through this interface', run: (s, [n]) => (zone(s, n), as(s, 'ip domain lookup')) },
  { syntax: 'no dns domain-lookup <nameif>', modes: ['config'], help: 'Do not look up names', run: (s) => as(s, 'no ip domain lookup') },
  { syntax: 'dns name-server <servers...>', modes: ['config'], help: 'Name servers to ask', run: (s, [t]) => as(s, `ip name-server ${t}`) },
  { syntax: 'no dns name-server <servers...>', modes: ['config'], help: 'Remove them', run: (s, [t]) => as(s, `no ip name-server ${t}`) },
  { syntax: 'dns server-group <name>', modes: CONFIG_MODES, help: 'Name servers, as a group (DefaultDNS)', run: (s, [n]) => {
    if (n !== 'DefaultDNS') throw new Error('The simulator uses one group: DefaultDNS');
    s.currentName = n;
    s.mode = 'config-dns-server-group';
  } },
  { syntax: 'name-server <servers...>', modes: ['config-dns-server-group'], help: 'Name servers to ask', run: (s, [t]) => sub(s, `ip name-server ${t}`) },
  { syntax: 'no name-server <servers...>', modes: ['config-dns-server-group'], help: 'Remove them', run: (s, [t]) => sub(s, `no ip name-server ${t}`) },
  { syntax: 'domain-name <name>', modes: ['config-dns-server-group'], help: 'Domain put after short names', run: (s, [n]) => void (fw(s).mgmt.domainName = n) },

  // ---- timeouts of translations
  ...(Object.keys(TIMEOUTS) as (keyof typeof TIMEOUTS)[]).flatMap((k): Command[] => [
    { syntax: `timeout ${k} <hh:mm:ss>`, modes: ['config'], help: k === 'xlate' ? 'How long an unused address translation is kept (3:00:00)' : 'How long an unused port translation is kept (0:00:30)', run: (s, [t]) => void (fw(s).engine.nat[TIMEOUTS[k][0]] = Math.max(1000, hms(t))) },
    ...[`no timeout ${k}`, `no timeout ${k} <hh:mm:ss>`].map((syntax): Command => ({ syntax, modes: ['config'], help: 'The default', run: (s) => void (fw(s).engine.nat[TIMEOUTS[k][0]] = TIMEOUTS[k][1]) })),
  ]),

  // ---- failover extras
  { syntax: 'failover link <name> <interface>', modes: ['config'], help: 'The link the connection table is copied over', run: (s, [n, i]) => {
    const p = fw(s).iface(i!);
    if (p.nameif) throw new Error(`${p.name} is in use as "${p.nameif}"`);
    p.adminUp = true;
    admin(s).stateLink = { name: n!, iface: p.name };
  } },
  { syntax: 'no failover link <name> <interface>', modes: ['config'], help: 'Remove it', run: (s) => void (admin(s).stateLink = undefined) },

  // ---- whole configuration
  { syntax: 'clear configure <section...>', modes: ['config'], help: 'Remove part of the configuration: all | access-list [name] | nat | object | crypto | …', choices: ['all', ...CLEARABLE], run: (s, [t]) => clearConfigure(s, t!) },
  { syntax: 'show running-config all', modes: PRIV, help: 'The configuration', run: (s) => runningConfig(fw(s)) },
  { syntax: 'show running-config all <section...>', modes: PRIV, help: 'Part of the configuration', run: (s, [t]) => runningSection(fw(s), t!) },
  { syntax: 'show running-config timeout', modes: PRIV, help: 'Timeouts', run: (s) => {
    const t = fw(s).engine.timeouts;
    const n = fw(s).engine.nat;
    return [`timeout xlate ${clock(n.xlateIdle)}`, `timeout pat-xlate ${clock(n.patIdle)}`, `timeout conn ${clock(t.conn)} half-closed ${clock(t.halfClosed)} udp ${clock(t.udp)} icmp ${clock(t.icmp)}`, `timeout embryonic ${clock(t.embryonic)}`].join('\n');
  } },
  ...also('show startup-config all', PRIV, 'The saved configuration', 'show startup-config').slice(0, 1),
  { syntax: 'show threat-detection rate', modes: EXEC, help: 'Refused packets per second, by reason', run: (s) => {
    const d = fw(s);
    const seconds = Math.max(1, (d.network?.scheduler.now ?? 0) / 1000);
    const drops = d.engine.drops;
    const row = (what: string, n: number) => `  ${what.padEnd(22)}${(n / seconds).toFixed(2).padStart(10)}${String(n).padStart(16)}`;
    return ['                          Average(eps)    Total events', row('ACL drop', (drops.get('acl-drop') ?? 0) + (drops.get('level-drop') ?? 0)), row('Scanning', d.threats.scanners.size), row('SYN attack', drops.get('conn-limit') ?? 0), row('Inspect', drops.get('inspect-http') ?? 0), row('Firewall', [...drops.values()].reduce((a, b) => a + b, 0))].join('\n');
  } },
  { syntax: 'show threat-detection shun', modes: EXEC, help: 'Scanners shut out', run: (s) => [...fw(s).threats.scanners.values()].filter((x) => x.shunned).map((x) => `Shunned Host List:\n${x.ip}`).join('\n') || 'Shunned Host List:' },
  { syntax: 'show threat-detection statistics top', modes: EXEC, help: 'Rules and hosts with the most traffic', run: (s) => {
    const d = fw(s);
    const rules = [...d.engine.policy.acls.values()].flatMap((a) => a.entries.map((e, k) => [`${a.name}/${k + 1}`, e.hits] as const)).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const hosts = new Map<string, number>();
    for (const c of d.engine.conns.values()) for (const h of [c.src, c.dst]) hosts.set(h, (hosts.get(h) ?? 0) + c.bytes);
    return ['Top     Access list / line      Hits', ...rules.map(([n, h], k) => `${String(k + 1).padStart(2, '0')}      ${n.padEnd(24)}${h}`), '', 'Top     Host                    Bytes', ...[...hosts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([h, n], k) => `${String(k + 1).padStart(2, '0')}      ${h.padEnd(24)}${n}`)].join('\n');
  } },
  { syntax: 'clear threat-detection rate', modes: PRIV, help: 'Start counting again', run: (s) => fw(s).engine.drops.clear() },

  // ---- settings that are kept and shown, without an effect to see here
  ...knobs([
    { syntax: 'http redirect <nameif> <1-65535>', modes: ['config'], help: 'Send HTTP to HTTPS', key: 3 },
    { syntax: 'ssh key-exchange group <group>', modes: ['config'], help: 'Key exchange of SSH' },
    { syntax: 'ssh cipher encryption <level>', modes: ['config'], help: 'Ciphers of SSH' },
    { syntax: 'ssh cipher integrity <level>', modes: ['config'], help: 'Integrity of SSH' },
    { syntax: 'icmp unreachable rate-limit <1-100> burst-size <1-10>', modes: ['config'], help: 'ICMP errors the firewall sends', key: 3 },
    { syntax: 'aaa authentication login-history', modes: ['config'], help: 'Keep the last logins', on: true },
    { syntax: 'aaa authentication secure-http-client', modes: ['config'], help: 'Protect logins in the browser' },
    { syntax: 'password-policy lifetime <0-65536>', modes: ['config'], help: 'Days a password lasts' },
    { syntax: 'password-policy minimum-uppercase <0-32>', modes: ['config'], help: 'Capitals in a password' },
    { syntax: 'password-policy minimum-lowercase <0-32>', modes: ['config'], help: 'Small letters in a password' },
    { syntax: 'password-policy minimum-numeric <0-32>', modes: ['config'], help: 'Digits in a password' },
    { syntax: 'password-policy minimum-special <0-32>', modes: ['config'], help: 'Signs in a password' },
    { syntax: 'password-policy minimum-changes <0-32>', modes: ['config'], help: 'Characters to change' },
    { syntax: 'password encryption aes', modes: ['config'], help: 'Encrypt keys in the configuration' },
    { syntax: 'privilege <what...>', modes: ['config'], help: 'cmd | show | clear level <n> mode exec command <word>', key: 2 },
    { syntax: 'logging asdm <level>', modes: ['config'], help: 'Messages for the graphical manager' },
    { syntax: 'logging asdm-buffer-size <100-512>', modes: ['config'], help: 'How many of them' },
    { syntax: 'logging permit-hostdown', modes: ['config'], help: 'Go on when a TCP syslog server is down' },
    { syntax: 'logging standby', modes: ['config'], help: 'The unit in reserve logs too' },
    { syntax: 'logging mail <level>', modes: ['config'], help: 'Messages by e-mail' },
    { syntax: 'logging from-address <address>', modes: ['config'], help: 'Sender of those' },
    { syntax: 'logging recipient-address <address>', modes: ['config'], help: 'Who gets them', key: 3 },
    { syntax: 'logging class <class> <where...>', modes: ['config'], help: 'Messages of one kind', key: 3 },
    { syntax: 'logging queue <0-8192>', modes: ['config'], help: 'Messages that may wait' },
    { syntax: 'logging flash-bufferwrap', modes: ['config'], help: 'Copy the buffer to flash when it is full' },
    { syntax: 'logging debug-trace', modes: ['config'], help: 'Debug output to the log' },
    { syntax: 'logging rate-limit <rate...>', modes: ['config'], help: 'Messages per interval', key: 3 },
    { syntax: 'flow-export destination <nameif> <ip> <1-65535>', modes: ['config'], help: 'NetFlow collector', key: 4 },
    { syntax: 'flow-export template timeout-rate <1-3600>', modes: ['config'], help: 'Minutes between templates' },
    { syntax: 'flow-export delay flow-create <1-180>', modes: ['config'], help: 'Seconds before a flow is reported' },
    { syntax: 'fragment chain <1-8200> <nameif>', modes: ['config'], help: 'Fragments of one packet', key: 2 },
    { syntax: 'fragment size <1-30000>', modes: ['config'], help: 'Packets waiting for fragments' },
    { syntax: 'fragment timeout <1-30>', modes: ['config'], help: 'Seconds to wait for them' },
    { syntax: 'sysopt connection preserve-vpn-flows', modes: ['config'], help: 'Keep connections when a tunnel drops' },
    { syntax: 'sysopt connection timewait', modes: ['config'], help: 'Hold closed connections a while' },
    { syntax: 'sysopt connection reclassify-vpn', modes: ['config'], help: 'Look at old connections when a tunnel comes up' },
    { syntax: 'arp timeout <60-4294967>', modes: ['config'], help: 'Seconds an ARP entry lasts' },
    { syntax: 'arp permit-nonconnected', modes: ['config'], help: 'Keep ARP entries of other networks' },
    { syntax: 'arp rate-limit <0-32768>', modes: ['config'], help: 'ARP messages per second' },
    { syntax: 'xlate per-session <rule...>', modes: ['config'], help: 'permit | deny, and the traffic whose translation ends with the connection', key: 9 },
    { syntax: 'object-group-search access-control', modes: ['config'], help: 'Search groups instead of expanding them' },
    { syntax: 'access-list alert-interval <1-3600>', modes: ['config'], help: 'Seconds between messages about too many denied flows' },
    { syntax: 'access-list deny-flow-max <1-4096>', modes: ['config'], help: 'Denied flows remembered' },
    { syntax: 'threat-detection basic-threat', modes: ['config'], help: 'Count refused packets by reason', on: true },
    { syntax: 'threat-detection statistics', modes: ['config'], help: 'Count traffic of rules and hosts' },
    { syntax: 'threat-detection statistics <access-list|host|port|protocol|tcp-intercept>', modes: ['config'], help: 'Count traffic of one kind', key: 3 },
    { syntax: 'threat-detection rate <rate...>', modes: ['config'], help: 'Limits before a message', key: 3 },
    { syntax: 'failover key <key>', modes: ['config'], help: 'Protect what the units say to each other' },
    { syntax: 'failover ipsec pre-shared-key <key>', modes: ['config'], help: 'IPsec between the units' },
    { syntax: 'failover polltime <time...>', modes: ['config'], help: 'unit | interface, and seconds between hellos', key: 3 },
    { syntax: 'failover replication http', modes: ['config'], help: 'Copy web connections too' },
    { syntax: 'failover replication rate <rate>', modes: ['config'], help: 'Connections copied per second' },
    { syntax: 'failover interface-policy <1-100>', modes: ['config'], help: 'Failed interfaces before the other unit takes over' },
    { syntax: 'failover mac address <interface> <active> <standby>', modes: ['config'], help: 'MAC addresses of the pair', key: 4 },
    { syntax: 'failover timeout <hh:mm:ss>', modes: ['config'], help: 'How long asymmetric connections are kept' },
    { syntax: 'timeout floating-conn <hh:mm:ss>', modes: ['config'], help: 'When a better route appears' },
    { syntax: 'timeout conn-holddown <hh:mm:ss>', modes: ['config'], help: 'When the route of a connection is gone' },
    { syntax: 'timeout tcp-proxy-reassembly <hh:mm:ss>', modes: ['config'], help: 'Segments waiting to be put in order' },
    { syntax: 'timeout uauth <hh:mm:ss> <absolute|inactivity>', modes: ['config'], help: 'How long a login lasts', key: 2 },
    { syntax: 'timeout sip <hh:mm:ss>', modes: ['config'], help: 'SIP calls' },
    { syntax: 'timeout sip_media <hh:mm:ss>', modes: ['config'], help: 'Voice of SIP calls' },
    { syntax: 'timeout h323 <hh:mm:ss>', modes: ['config'], help: 'H.323 calls' },
    { syntax: 'timeout h225 <hh:mm:ss>', modes: ['config'], help: 'H.225 signalling' },
    { syntax: 'timeout mgcp <hh:mm:ss>', modes: ['config'], help: 'MGCP' },
    { syntax: 'timeout sunrpc <hh:mm:ss>', modes: ['config'], help: 'Sun RPC' },
    { syntax: 'timeout sctp <hh:mm:ss>', modes: ['config'], help: 'SCTP' },
    { syntax: 'dhcpd ping_timeout <100-10000>', modes: ['config'], help: 'Milliseconds to check that an address is free' },
    { syntax: 'dhcpd auto_config <nameif>', modes: ['config'], help: 'Hand out what the provider told this interface' },
    { syntax: 'dhcprelay timeout <1-3600>', modes: ['config'], help: 'Seconds to wait for a server' },
    { syntax: 'dhcprelay setroute <nameif>', modes: ['config'], help: 'Name the firewall as the gateway', key: 3 },
    { syntax: 'banner asdm <text...>', modes: ['config'], help: 'Text of the graphical manager' },
    { syntax: 'asdm image <file>', modes: ['config'], help: 'Image of the graphical manager' },
    { syntax: 'asdm history enable', modes: ['config'], help: 'Remember graphs' },
    { syntax: 'ftp mode passive', modes: ['config'], help: 'How the firewall itself fetches files' },
    { syntax: 'pager lines <0-2147483647>', modes: ['config'], help: 'Lines before a pause' },
    { syntax: 'terminal width <0-511>', modes: ['config'], help: 'Width of the terminal' },
    { syntax: 'priority-queue <nameif>', modes: ['config'], help: 'A queue for priority classes', key: 2 },
    { syntax: 'service resetoutside', modes: ['config'], help: 'Answer refused connections from outside with a reset' },
    { syntax: 'service resetinbound', modes: ['config'], help: 'Answer refused connections with a reset' },
    { syntax: 'service resetoutbound', modes: ['config'], help: 'Answer refused connections to the outside with a reset' },
    { syntax: 'service sw-reset-button', modes: ['config'], help: 'The reset button' },
    { syntax: 'quota management-session <0-15>', modes: ['config'], help: 'Management sessions at once' },
    { syntax: 'checkheaps check-interval <1-2147483>', modes: ['config'], help: 'Seconds between memory checks' },
    { syntax: 'hpm topN enable', modes: ['config'], help: 'Remember the busiest hosts' },
    { syntax: 'mac-address auto', modes: ['config'], help: 'Addresses for shared interfaces' },
    { syntax: 'mac-address <mac>', modes: IF_MODES, help: 'Another MAC address' },
    { syntax: 'mac-address <mac> standby <mac>', modes: IF_MODES, help: 'MAC addresses of the pair', key: 1 },
    { syntax: 'flowcontrol send on', modes: IF_MODES, help: 'Pause frames' },
    { syntax: 'crypto isakmp identity <address|hostname|auto|key-id>', modes: ['config'], help: 'Who we say we are' },
    { syntax: 'crypto isakmp nat-traversal <10-3600>', modes: ['config'], help: 'Seconds between keepalives through NAT' },
    { syntax: 'crypto isakmp disconnect-notify', modes: ['config'], help: 'Tell the peer when we leave' },
    { syntax: 'crypto ikev2 notify invalid-selectors', modes: ['config'], help: 'Tell the peer about traffic that does not belong' },
    { syntax: 'crypto ikev2 cookie-challenge <0-100>', modes: ['config'], help: 'When half-open negotiations have to prove their address' },
    { syntax: 'crypto ikev2 limit max-in-negotiation-sa <1-100>', modes: ['config'], help: 'Negotiations at once' },
    { syntax: 'crypto ipsec security-association pmtu-aging infinite', modes: ['config'], help: 'Remember the path MTU' },
    { syntax: 'crypto ipsec security-association replay window-size <64|128|256|512|1024>', modes: ['config'], help: 'Packets that may arrive out of order' },
    { syntax: 'crypto ipsec df-bit <clear-df|copy-df|set-df> <nameif>', modes: ['config'], help: 'The do-not-fragment bit outside', key: 3 },
    { syntax: 'crypto ipsec fragmentation <before-encryption|after-encryption> <nameif>', modes: ['config'], help: 'Where long packets are split', key: 3 },
    { syntax: 'crypto ca trustpool policy', modes: ['config'], help: 'Public authorities' },
    { syntax: 'crypto engine large-mod-accel', modes: ['config'], help: 'Large keys in hardware' },
    { syntax: 'ssl server-version <tlsv1|tlsv1.1|tlsv1.2|dtlsv1|dtlsv1.2>', modes: ['config'], help: 'Oldest TLS version accepted' },
    { syntax: 'ssl client-version <tlsv1|tlsv1.1|tlsv1.2>', modes: ['config'], help: 'Oldest TLS version used' },
    { syntax: 'ssl cipher <version> <level>', modes: ['config'], help: 'Ciphers by TLS version', key: 3 },
    { syntax: 'ssl dh-group <group14|group19|group20|group21|group24>', modes: ['config'], help: 'Diffie-Hellman group' },
    { syntax: 'ssl ecdh-group <group19|group20|group21>', modes: ['config'], help: 'Elliptic curve group' },
    { syntax: 'vpn-sessiondb max-anyconnect-premium-or-essentials-limit <1-10000>', modes: ['config'], help: 'Users at once' },
    { syntax: 'vpn-sessiondb max-other-vpn-limit <1-10000>', modes: ['config'], help: 'Site-to-site tunnels at once' },
    { syntax: 'tunnel-group-map enable <rules|ou|ike-id|peer-ip>', modes: ['config'], help: 'How a certificate picks a tunnel group', key: 3 },
    { syntax: 'tunnel-group-map default-group <name>', modes: ['config'], help: 'The group when nothing fits' },
    { syntax: 'established <rule...>', modes: ['config'], help: 'Connections back that belong to one that is open', key: 6 },
  ]),
];

function logHost(s: Session, first: string, rest: string[]): void {
  const plain = isValidIp(first);
  const w = plain ? [first, ...rest] : rest;
  const address = ip(w[0]);
  const { logging } = fw(s).extras;
  const short = /^(udp|tcp|6|17)\/(\d+)$/i.exec(w[1] ?? '');
  const long = /^transport (udp|tcp)(?: port (\d+))?$/i.exec(w.slice(1).join(' '));
  if (w.length > 1 && !(short && w.length === 2) && !long) throw wrong(w[1]);
  const at = plain ? undefined : zone(s, first).nameif!;
  const m = short ?? long;
  if (!logging.hosts.includes(address)) logging.hosts.push(address);
  if (m) logging.hostOptions.set(address, { protocol: /^(tcp|6)$/i.test(m[1]!) ? 'tcp' : 'udp', ...(m[2] ? { port: int(m[2], 1, 65535) } : {}) });
  else logging.hostOptions.delete(address);
  if (at) admin(s).behind.set(address, at);
}

/** Runs a global command from inside a sub-mode and stays there. */
function sub(s: Session, line: string): string {
  const { mode, currentName } = s;
  s.mode = 'config';
  try {
    return s.execute(line);
  } finally {
    Object.assign(s, { mode, currentName });
  }
}

// ---------------------------------------------------------------- reading a line, and printing the configuration

/** Lines where a word is a name of its own, not one of `name <ip> <name>`. */
const OWN_NAMES = /^\s*(?:no\s+)?(?:name|names|hostname|description|username|object|object-group|nameif|banner|tunnel-group|group-policy|class-map|policy-map|class|route-map|regex|capture|show|url-filter)\b|\bremark\b/i;

/** Names become addresses, and lines firewalls write in another order become the usual one. */
export function adminLine(d: Firewall, line: string): string {
  let text = line;
  const { names } = d.admin;
  if (names.size && !OWN_NAMES.test(text)) {
    let k = 0;
    const from = /^\s*(?:no\s+)?access-list\b/i.test(text) ? 2 : 1;
    text = text.replace(/\S+/g, (w) => (k++ >= from && names.has(w) ? names.get(w)! : w));
  }
  text = text.replace(/^(\s*username\s+\S+)\s+password\s+(\S+)((?:\s+(?:encrypted|pbkdf2|nt-encrypted|mschap))?)(?:\s+privilege\s+(\d+))?\s*$/i, (_, head: string, pw: string, _how: string, level?: string) => `${head}${level === undefined ? '' : ` privilege ${level}`} password ${pw}`);
  text = text.replace(/^(\s*(?:enable password|passwd)\s+\S+)\s+(?:encrypted|pbkdf2)\s*$/i, '$1');
  text = text.replace(/^(\s*ntp server\s+\S+.*?)(\s+source\s+\S+)(\s+(?:prefer|key\s+\d+))+\s*$/i, (all, head: string, source: string) => `${head}${all.slice(head.length + source.length)}${source}`);
  // The name of an interface where the usual command wants the port.
  return text.replace(/^(\s*(?:no\s+)?(?:ntp server\s+\S+.*?\ssource|passive-interface|snmp-server trap-source|logging source-interface|ip (?:tftp|ftp|ssh|radius|tacacs) source-interface|neighbor\s+\S+\s+interface)\s+)(\S+)/i, (all, head: string, n: string) => {
    const i = d.interfaceNamed(n);
    return i ? `${head}${i.name}` : all;
  });
}

const ownGroups = (d: Firewall) => [...d.aaa.groups.values()].filter((g) => g.servers.every((x) => x.startsWith(`${g.name}:`)));

/** `aaa-server` groups and their servers. */
export function firewallAaaConfig(d: Firewall): string[] {
  const { behind } = d.admin;
  return ownGroups(d).flatMap((g) => [`aaa-server ${g.name} protocol ${g.protocol}`, ...g.servers.flatMap((n) => {
    const x = d.aaa.servers.get(n)!;
    return [`aaa-server ${g.name} ${behind.has(n) ? `(${behind.get(n)}) ` : ''}host ${x.address}`, ...(x.waits?.timeout ? [` timeout ${x.waits.timeout}`] : []), ...(x.waits?.retry ? [` retry-interval ${x.waits.retry}`] : []), ...(x.key ? [` key ${x.key}`] : []), ...(x.authPort !== 1645 ? [` authentication-port ${x.authPort}`] : []), ...(x.acctPort !== 1646 ? [` accounting-port ${x.acctPort}`] : [])];
  })]);
}

/** The lines of a router's configuration, spelled the way a firewall does. */
export function firewallDialect(d: Firewall, lines: string[]): string[] {
  const { behind } = d.admin;
  const out: string[] = [];
  let skip = false;
  for (const line of lines) {
    if (!line.startsWith(' ')) skip = false;
    if (skip) continue;
    // AAA is written from its own settings.
    if (/^aaa authentication login _(vty|serial) /.test(line)) continue;
    if (Object.keys(d.admin.console).length || d.admin.commandAuth || d.admin.autoEnable) {
      if (/^aaa (new-model|session-id common)$/.test(line)) continue;
      if (d.admin.console.enable && line.startsWith('aaa authentication enable default')) continue;
      if (d.admin.autoEnable && line.startsWith('aaa authorization exec default')) continue;
      if (d.admin.commandAuth && line.startsWith('aaa authorization commands')) continue;
    }
    if (d.admin.accounting && line.startsWith('aaa accounting exec default')) continue;
    if (/^ login authentication _(vty|serial)$/.test(line)) continue;
    const group = /^aaa group server (radius|tacacs\+) (\S+)$/.exec(line);
    if (group && ownGroups(d).some((g) => g.name === group[2])) {
      // Written after the interfaces it names (`firewallAaaConfig`).
      skip = true;
      continue;
    }
    if (/^(radius|tacacs) server \S+:/.test(line)) {
      skip = true;
      continue;
    }
    const host = /^logging host (\S+)(?: transport (udp|tcp)(?: port (\d+))?)?$/.exec(line);
    if (host && behind.has(host[1]!)) {
      out.push(`logging host ${behind.get(host[1]!)} ${host[1]}${host[2] ? ` ${host[2]}/${host[3] ?? 514}` : ''}`);
      continue;
    }
    const trap = /^snmp-server host (\S+) version (\S+)(?: (?:auth|noauth|priv))? (\S+)$/.exec(line);
    if (trap && behind.has(`snmp ${trap[1]}`)) {
      out.push(`snmp-server host ${behind.get(`snmp ${trap[1]}`)} ${trap[1]} ${trap[2] === '3' ? `version 3 ${trap[3]}` : `community ${trap[3]} version ${trap[2]}`}`);
      continue;
    }
    const arp = /^arp (\S+) (\S+) ARPA$/.exec(line);
    if (arp) {
      const z = d.interfaces.find((i) => i.nameif && i.ip && sameSubnet(arp[1]!, i.ip.address, i.ip.prefix));
      if (z) out.push(`arp ${z.nameif} ${arp[1]} ${arp[2]}`);
      continue;
    }
    if (/^(no )?service timestamps debug/.test(line)) continue;
    if (/^(no )?service timestamps log/.test(line)) {
      out.push(d.extras.logging.enabled ? 'logging enable' : 'no logging enable', d.logTimestamps ? 'logging timestamp' : 'no logging timestamp');
      continue;
    }
    if (line === 'no logging on') continue;
    const relayed = /^ ip helper-address (\S+)$/.exec(line);
    if (relayed && d.admin.relay.servers.some((x) => x.ip === relayed[1])) continue;
    out.push(firewallTunnelLine(d, line)
      .replace(/^ip domain-name /, 'domain-name ')
      .replace(/^ip http secure-server$/, 'http server enable')
      .replace(/^ip (prefix-list|community-list|as-path access-list) /, '$1 ')
      .replace(/^ ip policy route-map /, ' policy-route route-map ')
      .replace(/^ ip ospf /, ' ospf ').replace(/^ no ip ospf /, ' no ospf ')
      .replace(/^ ip (hello-interval|hold-time|summary-address) eigrp /, ' $1 eigrp '));
  }
  return out;
}
