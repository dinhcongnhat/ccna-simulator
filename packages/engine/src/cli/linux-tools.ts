import { isValidIp } from '../core/addressing';
import { summarize } from '../capture/dissect';
import type { DnsRecord, DnsType } from '../core/frames';
import type { Server } from '../devices/server';
import { DNS_TYPES, canonicalName, formatRecord, reverseName } from '../services/dns';
import { WEB_EPOCH } from '../services/http';
import { hostProcesses, linuxPorts } from './host-commands';
import type { ShellJob } from './job';

/** The everyday Linux commands of a server. They read what the simulated server really has: its files, logs, services and packets. */

const now = (s: Server) => s.network?.scheduler.now ?? 0;
const two = (n: number) => String(n).padStart(2, '0');

/** "Thu Jan  1 00:00:00 UTC 2026". */
function date(s: Server): string {
  const t = new Date(WEB_EPOCH + now(s));
  const [day, , month] = t.toUTCString().replace(',', '').split(' ');
  return `${day} ${month} ${String(t.getUTCDate()).padStart(2)} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} UTC ${t.getUTCFullYear()}`;
}

// ---------------------------------------------------------------- files

export const HOME = '/root';
const FOLDERS = ['/', '/etc', '/root', '/var', '/var/log'];

/** An absolute path, from one typed in the folder `cwd`. */
export function absolute(cwd: string, path: string): string {
  const parts = path.startsWith('/') ? [] : path === '~' || path.startsWith('~/') ? HOME.split('/') : cwd.split('/');
  for (const p of path.replace(/^~/, '').split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return `/${parts.filter(Boolean).join('/')}`;
}

/** Files outside /root: what the system writes itself. */
function systemFiles(s: Server): Record<string, () => string> {
  return {
    '/etc/hostname': () => `${s.hostname}\n`,
    '/etc/hosts': () => `127.0.0.1 localhost\n127.0.1.1 ${s.hostname}\n`,
    '/etc/resolv.conf': () => [...(s.searchSuffix ? [`search ${s.searchSuffix}`] : []), ...(s.dnsServer ? [`nameserver ${s.dnsServer}`] : [])].join('\n'),
    '/var/log/syslog': () => s.syslogLog.join('\n'),
    '/var/log/snmptrapd.log': () => s.trapLog.join('\n'),
    '/var/log/aaa.log': () => s.aaa.log.join('\n'),
    '/var/log/xferlog': () => s.transferLog.join('\n'),
    '/var/log/named.log': () => s.queryLog.join('\n'),
  };
}

export function readFile(s: Server, path: string): string | undefined {
  const own = systemFiles(s)[path];
  return own ? own() : path.startsWith(`${HOME}/`) ? s.files.get(path.slice(HOME.length + 1)) : undefined;
}

const isFolder = (s: Server, path: string) => FOLDERS.includes(path) || [...s.files.keys()].some((f) => `${HOME}/${f}`.startsWith(`${path}/`));

function namesIn(s: Server, path: string): string[] {
  const all = [...FOLDERS.filter((f) => f !== '/').map((f) => `${f}/`), ...Object.keys(systemFiles(s)), ...[...s.files.keys()].map((f) => `${HOME}/${f}`)];
  const lead = path === '/' ? '/' : `${path}/`;
  return [...new Set(all.filter((f) => f.startsWith(lead) && f !== lead).map((f) => f.slice(lead.length).split('/')[0]!))].sort();
}

function ls(s: Server, cwd: string, args: string[]): string {
  const long = args.some((a) => /^-\w*l/.test(a));
  const path = absolute(cwd, args.find((a) => !a.startsWith('-')) ?? '.');
  if (!isFolder(s, path)) return readFile(s, path) === undefined ? `ls: cannot access '${args.find((a) => !a.startsWith('-'))}': No such file or directory` : args.find((a) => !a.startsWith('-'))!;
  const names = namesIn(s, path);
  if (!long) return names.join('  ');
  return names.map((n) => {
    const text = readFile(s, absolute(path, n));
    return `${text === undefined ? 'd' : '-'}rw-r--r-- root root ${String(text?.length ?? 0).padStart(8)} ${n}`;
  }).join('\n');
}

// ---------------------------------------------------------------- text filters

interface Filter {
  run(text: string, args: string[]): string;
}

function pattern(word: string, ignoreCase: boolean): (l: string) => boolean {
  // The learner's own pattern: only plain text and the anchors, so that no pattern can hang the page.
  const flat = (t: string) => (ignoreCase ? t.toLowerCase() : t);
  const [start, end] = [word.startsWith('^'), word.endsWith('$')];
  const alternatives = flat(word.slice(start ? 1 : 0, end ? -1 : undefined)).split(/\\\||\|/);
  return (l) => alternatives.some((p) => (start && end ? flat(l) === p : start ? flat(l).startsWith(p) : end ? flat(l).endsWith(p) : flat(l).includes(p)));
}

const count = (args: string[], fallback: number): number => {
  const at = args.findIndex((a) => a === '-n');
  const n = at >= 0 ? Number(args[at + 1]) : Number(/^-(\d+)$/.exec(args[0] ?? '')?.[1] ?? fallback);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};
const linesOf = (t: string) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));

const FILTERS: Record<string, Filter> = {
  grep: { run: (text, args) => {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const hit = pattern(args.find((a) => !a.startsWith('-')) ?? '', flags.includes('i'));
    const found = linesOf(text).map((l, k) => ({ l, k })).filter(({ l }) => hit(l) !== flags.includes('v'));
    return flags.includes('c') ? String(found.length) : found.map(({ l, k }) => (flags.includes('n') ? `${k + 1}:${l}` : l)).join('\n');
  } },
  head: { run: (text, args) => linesOf(text).slice(0, count(args, 10)).join('\n') },
  tail: { run: (text, args) => { const n = count(args, 10); return n ? linesOf(text).slice(-n).join('\n') : ''; } },
  wc: { run: (text, args) => { const l = linesOf(text); return args.includes('-l') ? String(l.length) : `${l.length} ${text.split(/\s+/).filter(Boolean).length} ${text.length}`; } },
  sort: { run: (text, args) => { const l = linesOf(text).sort(); return (args.includes('-r') ? l.reverse() : l).join('\n'); } },
};
FILTERS.egrep = FILTERS.grep!;
FILTERS.less = FILTERS.more = { run: (text) => text };

/** `command | grep x | tail -n 5`: the first command and the filters after it; undefined when the bar means something else. */
export function pipeline(line: string): { first: string; filters: string[][] } | undefined {
  const parts: string[] = [''];
  let quote = '';
  for (const c of line) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    if (c === '|' && !quote) parts.push('');
    else parts[parts.length - 1] += c;
  }
  const filters = parts.slice(1).map((p) => (p.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^(['"])(.*)\1$/, '$2')));
  if (!filters.length || !filters.every((f) => f[0] !== undefined && FILTERS[f[0]])) return undefined;
  return { first: parts[0]!.trim(), filters };
}

export const filtered = (text: string, filters: string[][]): string => filters.reduce((t, [name, ...args]) => FILTERS[name!]!.run(t, args), text);

/** A filter command on a file: `grep up /var/log/syslog`, `tail -n 5 notes.txt`. */
function onFile(s: Server, cwd: string, cmd: string, args: string[]): string {
  const words = args.filter((a, k) => !a.startsWith('-') && args[k - 1] !== '-n');
  const files = cmd === 'grep' || cmd === 'egrep' ? words.slice(1) : words;
  if (!files.length) return cmd === 'grep' || cmd === 'egrep' ? 'Usage: grep [-i] [-v] [-n] [-c] PATTERN FILE' : `${cmd}: missing file operand`;
  const rest = args.filter((a) => !files.includes(a) || a === words[0]);
  return files.map((f) => {
    const path = absolute(cwd, f);
    const text = readFile(s, path);
    if (text === undefined) return `${cmd}: ${f}: ${isFolder(s, path) ? 'Is a directory' : 'No such file or directory'}`;
    const out = FILTERS[cmd]!.run(text, cmd === 'grep' || cmd === 'egrep' ? rest : args.filter((a) => a !== f));
    return files.length > 1 ? (cmd.endsWith('grep') ? out.split('\n').filter(Boolean).map((l) => `${f}:${l}`).join('\n') : `==> ${f} <==\n${out}`) : out;
  }).join('\n');
}

// ---------------------------------------------------------------- services

interface Unit {
  names: string[];
  title: string;
  port: string;
  on(s: Server): boolean;
  /** Missing: it runs while there is something to serve, and cannot be switched here. */
  set?(s: Server, on: boolean): void;
  why?: string;
}

const UNITS: Unit[] = [
  { names: ['nginx', 'apache2', 'httpd'], title: 'Web server', port: 'TCP 80, 443', on: (s) => s.httpEnabled, set: (s, on) => ((s.httpEnabled = on), (s.httpsEnabled = on)) },
  { names: ['bind9', 'named'], title: 'DNS server', port: 'UDP 53', on: (s) => s.dnsEnabled, set: (s, on) => (s.dnsEnabled = on) },
  { names: ['isc-dhcp-server', 'dhcpd'], title: 'DHCP server', port: 'UDP 67', on: (s) => s.dhcpEnabled, set: (s, on) => (s.dhcpEnabled = on) },
  { names: ['rsyslog', 'syslog'], title: 'System logging service', port: 'UDP 514', on: (s) => s.syslogEnabled, set: (s, on) => (s.syslogEnabled = on) },
  { names: ['chrony', 'chronyd', 'ntp'], title: 'NTP server', port: 'UDP 123', on: (s) => s.ntpEnabled, set: (s, on) => (s.ntpEnabled = on) },
  { names: ['vsftpd', 'ssh', 'sshd'], title: 'File server (FTP, SSH, SCP)', port: 'TCP 21, 22', on: (s) => s.fileUsers.size > 0, why: 'it runs while there is an account: adduser <name> <password>' },
  { names: ['tac_plus', 'freeradius'], title: 'AAA server (TACACS+, RADIUS)', port: 'TCP 49, UDP 1812', on: (s) => s.aaaRunning, why: 'it runs while it has a client: aaa client add <ip> <secret>' },
];

function service(s: Server, verb: string, name: string | undefined, cmd: string): string {
  if (verb === 'list-units' || (cmd === 'systemctl' && !verb)) return ['  UNIT                        ACTIVE    DESCRIPTION', ...UNITS.map((u) => `  ${`${u.names[0]}.service`.padEnd(28)}${(u.on(s) ? 'running' : 'stopped').padEnd(10)}${u.title}`)].join('\n');
  const bare = (name ?? '').replace(/\.service$/, '');
  const unit = UNITS.find((u) => u.names.includes(bare));
  if (!name) return cmd === 'service' ? 'Usage: service <name> start|stop|restart|status' : 'Too few arguments.';
  if (!unit) return `Unit ${bare}.service could not be found.`;
  const on = unit.on(s);
  if (verb === 'status') return [`● ${bare}.service - ${unit.title}`, `     Loaded: loaded (/lib/systemd/system/${bare}.service)`, `     Active: ${on ? 'active (running)' : 'inactive (dead)'}`, ...(on ? [`     Listen: ${unit.port}`] : [])].join('\n');
  if (verb === 'is-active') return on ? 'active' : 'inactive';
  if (verb !== 'start' && verb !== 'stop' && verb !== 'restart' && verb !== 'reload') return `Unknown operation ${verb}. Use start, stop, restart, status, is-active or list-units.`;
  if (!unit.set) return `${bare}.service: ${unit.why}`;
  unit.set(s, verb !== 'stop');
  return '';
}

// ---------------------------------------------------------------- names

const shown = (r: DnsRecord): string => (typeof r.data === 'string' ? r.data : formatRecord(r));

function dig(s: Server, args: string[]): string {
  const at = args.find((a) => a.startsWith('@'))?.slice(1);
  const words = args.filter((a) => !a.startsWith('@') && !a.startsWith('+') && !a.startsWith('-'));
  const reverse = args.includes('-x');
  const type = (words.find((w) => DNS_TYPES.includes(w.toUpperCase() as DnsType))?.toUpperCase() ?? (reverse ? 'PTR' : 'A')) as DnsType;
  const name = words.find((w) => !DNS_TYPES.includes(w.toUpperCase() as DnsType) && w.toUpperCase() !== 'IN');
  if (!name || (reverse && !isValidIp(name))) return 'Usage: dig [@server] <name> [type] [+short] | dig -x <ip>';
  const server = at ?? s.dnsServer;
  const qname = reverse ? reverseName(name) : canonicalName(name);
  const failed = `; <<>> DiG <<>> ${args.join(' ')}\n;; connection timed out; no servers could be reached`;
  if (!server || !isValidIp(server)) return failed;
  const r = s.dnsQuery(server, qname, type);
  if (r.status !== 'answer') return failed;
  const { answers = [], authority = [], additional = [], rcode = 'NOERROR', aa, id } = r.reply;
  if (args.includes('+short')) return answers.map(shown).join('\n');
  const row = (a: DnsRecord) => `${`${a.name}.`.padEnd(24)}${String(a.ttl ?? '').padEnd(8)}IN      ${a.type.padEnd(8)}${shown(a)}`;
  const part = (title: string, rows: DnsRecord[]) => (rows.length ? ['', `;; ${title} SECTION:`, ...rows.map(row)] : []);
  return [
    '', `; <<>> DiG <<>> ${args.join(' ')}`, ';; Got answer:',
    `;; ->>HEADER<<- opcode: QUERY, status: ${rcode}, id: ${id}`,
    `;; flags: qr ${aa ? 'aa ' : ''}rd; QUERY: 1, ANSWER: ${answers.length}, AUTHORITY: ${authority.length}, ADDITIONAL: ${additional.length}`,
    '', ';; QUESTION SECTION:', `;${`${qname}.`.padEnd(31)}IN      ${type}`,
    ...part('ANSWER', answers), ...part('AUTHORITY', authority), ...part('ADDITIONAL', additional),
    '', `;; SERVER: ${server}#53(${server}) (UDP)`, `;; WHEN: ${date(s)}`,
  ].join('\n');
}

function hostCommand(s: Server, args: string[]): string {
  const [name, server = s.dnsServer] = args.filter((a) => !a.startsWith('-'));
  if (!name) return 'Usage: host <name|ip> [server]';
  if (!server || !isValidIp(server)) return ';; connection timed out; no servers could be reached';
  const reverse = isValidIp(name);
  const suffix = s.searchSuffix;
  const qname = reverse ? reverseName(name) : canonicalName(!name.includes('.') && suffix ? `${name}.${suffix}` : name);
  const out: string[] = [];
  for (const type of (reverse ? ['PTR'] : ['A', 'AAAA', 'MX']) as DnsType[]) {
    const r = s.dnsQuery(server, qname, type);
    if (r.status !== 'answer') return ';; connection timed out; no servers could be reached';
    if (r.reply.rcode && r.reply.rcode !== 'NOERROR') return `Host ${reverse ? qname : name} not found: 3(${r.reply.rcode})`;
    for (const a of r.reply.answers ?? []) out.push(a.type === 'CNAME' ? `${a.name} is an alias for ${shown(a)}.` : a.type === 'PTR' ? `${a.name} domain name pointer ${shown(a)}.` : a.type === 'MX' ? `${a.name} mail is handled by ${shown(a)}.` : `${a.name} has ${a.type === 'AAAA' ? 'IPv6 ' : ''}address ${shown(a)}`);
  }
  return [...new Set(out)].join('\n') || `Host ${name} not found: 3(NXDOMAIN)`;
}

// ---------------------------------------------------------------- tcpdump

/** `tcpdump [-c n] [icmp|arp|tcp|udp] [host <ip>] [port <n>]`: frames on this server's own port, as they pass. */
export function tcpdump(s: Server, args: string[]): ShellJob | string {
  let max = Infinity;
  let host: string | undefined;
  let port: number | undefined;
  let proto: string | undefined;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '-c') max = Number(args[++k]);
    else if (a === '-i') {
      const name = args[++k];
      if (name !== 'eth0' && name !== 'any') return `tcpdump: ${name}: No such device exists`;
    } else if (a === 'host') host = args[++k];
    else if (a === 'port') port = Number(args[++k]);
    else if (['icmp', 'arp', 'tcp', 'udp', 'ip', 'ip6'].includes(a)) proto = a;
    else if (a !== 'and' && !a.startsWith('-')) return `tcpdump: can't parse filter expression: syntax error near '${a}'`;
  }
  if (!(max > 0) || (port !== undefined && !Number.isInteger(port))) return 'Usage: tcpdump [-i eth0] [-n] [-c count] [icmp|arp|tcp|udp] [host <ip>] [port <n>]';
  const me = s.nic.fullName;
  let seen = s.network?.trace.at(-1)?.no ?? 0;
  let taken = 0;
  let first = true;
  const end = () => `${taken} packet${taken === 1 ? '' : 's'} captured\n`;
  const look = (): string => {
    const lines: string[] = [];
    for (const t of s.network?.trace ?? []) {
      if (t.no <= seen) continue;
      seen = t.no;
      if (taken >= max || (t.from !== me && t.to !== me)) continue;
      const p = t.frame.payload as { kind: string; src?: string; dst?: string; srcPort?: number; dstPort?: number };
      const kind = p.kind === 'icmpv6' || p.kind === 'ipv6' ? 'ip6' : p.kind;
      if (proto && !(proto === kind || (proto === 'ip' && p.src !== undefined && kind !== 'ip6' && kind !== 'arp'))) continue;
      if (host && p.src !== host && p.dst !== host && !JSON.stringify(p).includes(`"${host}"`)) continue;
      if (port !== undefined && p.srcPort !== port && p.dstPort !== port) continue;
      const sum = summarize(t.frame);
      const at = new Date(WEB_EPOCH + t.at);
      taken++;
      lines.push(`${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}.${String(at.getUTCMilliseconds()).padStart(3, '0')} ${kind === 'arp' ? 'ARP' : kind === 'ip6' ? 'IP6' : 'IP'} ${sum.source} > ${sum.destination}: ${sum.protocol}, ${sum.info}`);
    }
    return lines.length ? `${lines.join('\n')}\n` : '';
  };
  return {
    next: () => {
      const head = first ? 'tcpdump: verbose output suppressed\nlistening on eth0, link-type EN10MB (Ethernet)\n' : '';
      first = false;
      const text = head + look();
      return { text: taken >= max ? text + end() : text, waitMs: 400, done: taken >= max };
    },
    cancel: () => look() + end(),
  };
}

// ---------------------------------------------------------------- the commands

/** Runs a Linux command; undefined when there is none by that name here. */
export function linuxTool(s: Server, cwd: string, cmd: string, args: string[], help: string): string | undefined {
  const { nic } = s;
  const up = Math.floor(now(s) / 60_000);
  switch (cmd) {
    case 'pwd':
      return cwd;
    case 'ls':
      return ls(s, cwd, args);
    case 'grep':
    case 'egrep':
    case 'head':
    case 'tail':
    case 'wc':
    case 'sort':
    case 'less':
    case 'more':
      return onFile(s, cwd, cmd, args);
    case 'whoami':
      return 'root';
    case 'id':
      return 'uid=0(root) gid=0(root) groups=0(root)';
    case 'clear':
      return '\x1b[2J\x1b[H\x1b[3J';
    case 'exit':
    case 'logout':
      return 'logout';
    case 'su':
      return '';
    case 'date':
      return date(s);
    case 'uptime': {
      const t = new Date(WEB_EPOCH + now(s));
      return ` ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} up ${up >= 60 ? `${Math.floor(up / 60)}:${two(up % 60)}` : `${up} min`},  1 user`;
    }
    case 'ps':
      return ['USER         PID COMMAND', ...hostProcesses(s, true).map((p) => `root    ${String(p.pid).padStart(8)} ${p.image}`)].join('\n');
    case 'kill': {
      const pid = Number(args.find((a) => /^\d+$/.test(a)));
      const p = hostProcesses(s, true).find((x) => x.pid === pid);
      if (!p) return `bash: kill: (${args.at(-1) ?? ''}) - No such process`;
      if (!p.stop) return `bash: kill: (${pid}) - Operation not permitted`;
      p.stop();
      return '';
    }
    case 'hostnamectl': {
      if (args[0] === 'set-hostname' || (args[0] === 'hostname' && args[1])) {
        const to = args[1] ?? '';
        if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(to)) return 'Could not set static hostname: Invalid static hostname';
        const other = s.network?.find(to);
        if (other && other !== s) return `Could not set static hostname: ${to} is in use in this network`;
        s.hostname = to;
        return '';
      }
      return `   Static hostname: ${s.hostname}\n         Icon name: computer-server\n           Chassis: server\n  Operating System: OneNetLab host simulator`;
    }
    case 'systemctl':
      return service(s, args[0] ?? '', args[1], 'systemctl');
    case 'service':
      return args[0] === '--status-all' ? UNITS.map((u) => ` [ ${u.on(s) ? '+' : '-'} ]  ${u.names[0]}`).join('\n') : service(s, args[1] ?? 'status', args[0], 'service');
    case 'dig':
      return dig(s, args);
    case 'host':
      return hostCommand(s, args);
    case 'iptables':
      return args.some((a) => /^-\w*[LS]/.test(a)) ? ['INPUT', 'FORWARD', 'OUTPUT'].map((c) => `Chain ${c} (policy ACCEPT)\ntarget     prot opt source               destination`).join('\n\n') : 'This server has no packet filter. Filter on a router, a switch or a firewall.';
    case 'ufw':
      return args[0] === 'status' ? 'Status: inactive' : 'This server has no packet filter. Filter on a router, a switch or a firewall.';
    case 'nmcli': {
      const what = args.filter((a) => !a.startsWith('-'));
      const ports = linuxPorts(s);
      const stateOf = (up: boolean) => (up ? 'connected' : 'unavailable');
      if ('connection'.startsWith(what[0] ?? '-')) return `NAME                TYPE      DEVICE\n${ports.map(({ name, port }, k) => `${`Wired connection ${k + 1}`.padEnd(20)}ethernet  ${port.isUp ? name : '--'}`).join('\n')}`;
      if (!'device'.startsWith(what[0] ?? '-')) return 'Usage: nmcli device [status|show] | nmcli connection show';
      if (what[1] !== 'show') return `DEVICE  TYPE      STATE        CONNECTION\n${ports.map(({ name, port }, k) => `${name.padEnd(8)}ethernet  ${stateOf(port.isUp).padEnd(13)}${port.isUp ? `Wired connection ${k + 1}` : '--'}`).join('\n')}\n${'lo'.padEnd(8)}loopback  unmanaged    --`;
      const { name, port } = ports.find((p) => p.name === what[2]) ?? ports[0]!;
      if (what[2] && name !== what[2]) return `Error: Device '${what[2]}' not found.`;
      return [['GENERAL.DEVICE', name], ['GENERAL.HWADDR', port.mac.replaceAll('.', '').toUpperCase().match(/../g)!.join(':')], ['GENERAL.MTU', String(port.mtu ?? 1500)], ['GENERAL.STATE', stateOf(port.isUp)], ...(port.ip ? [['IP4.ADDRESS[1]', `${port.ip.address}/${port.ip.prefix}`]] : []), ['IP4.GATEWAY', (port === nic && s.defaultGateway) || '--'], ...(s.dnsServer ? [['IP4.DNS[1]', s.dnsServer]] : [])].map(([k, v]) => `${`${k}:`.padEnd(40)}${v}`).join('\n');
    }
    case 'man': {
      const topic = args.at(-1);
      if (!topic) return 'What manual page do you want?';
      const rows = help.split('\n').filter((l) => new RegExp(`(^|[|\\s])${topic.replace(/[^\w-]/g, '')}\\b`).test(l.slice(0, 54)));
      return rows.length ? rows.join('\n') : `No manual entry for ${topic}`;
    }
    default:
      return undefined;
  }
}
