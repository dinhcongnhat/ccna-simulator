import { isValidIp } from '../core/addressing';
import { continuations, resolveKeyword, walk, type GrammarEntry } from './completion';

/** What IOS says when a line does not parse, and what `?` lists: worked out from the same grammar Enter and Tab use. */

export const INVALID_INPUT = `% Invalid input detected at '^' marker.`;

/** True when a command's output is IOS (or the AP or WLC) refusing it. */
export function isCliError(out: string): boolean {
  return /^(?: *\^\n)?% ?(?:Invalid input|Incomplete command|Ambiguous command|Unknown command|Unrecognized command|Bad secrets)/.test(out);
}

/** A refused command, or any other `% ...` complaint. */
export function isCliComplaint(out: string): boolean {
  return out.startsWith('% ') || isCliError(out);
}

/** Words with the column each starts at. */
export function wordsWithColumns(line: string): { word: string; at: number }[] {
  return [...line.matchAll(/\S+/g)].map((m) => ({ word: m[0], at: m.index }));
}

/** The marker line: `^` under column `at` of what was typed after a prompt this long. */
export function caret(promptLength: number, at: number): string {
  return `${' '.repeat(promptLength + at)}^\n${INVALID_INPUT}`;
}

const number = (lo: number, hi: number) => ({ label: `<${lo}-${hi}>`, ok: (w: string) => /^\d+$/.test(w) && Number(w) >= lo && Number(w) <= hi });
const address = { label: 'A.B.C.D', ok: isValidIp };
const word = { label: 'WORD', ok: () => true };
const mac = { label: 'H.H.H', ok: (w: string) => /^[0-9a-f]{12}$/i.test(w.replace(/[.:-]/g, '')) };

interface ArgType {
  label: string;
  ok: (word: string) => boolean;
}

/** What a grammar argument accepts, by its name; `before` is the keyword in front of it. */
export function argType(token: string, before = ''): ArgType {
  const name = token.replace(/^<|\.*>$/g, '');
  if (/^\d+-\d+$/.test(name)) {
    const [lo, hi] = name.split('-').map(Number);
    return number(lo!, hi!);
  }
  if (token.endsWith('...>') && !['name', 'via', 'prefix', 'low'].includes(name)) return { label: 'LINE', ok: () => true };
  switch (name) {
    case 'ip':
    case 'mask':
    case 'wildcard':
    case 'network':
    case 'gateway':
    case 'low':
    case 'high':
    case 'destination':
      return address;
    case 'mac':
      return mac;
    case 'vlan':
      return number(1, 4094);
    case 'pid':
      return number(1, 65535);
    case 'area':
      return { label: '<0-4294967295>', ok: (w) => /^\d+$/.test(w) || isValidIp(w) };
    case 'seq':
      return number(1, 2147483647);
    case 'port':
      return number(0, 65535);
    case 'year':
      return number(1993, 2035);
    case 'hh:mm':
    case 'time':
      return { label: 'hh:mm:ss', ok: (w) => /^\d{1,2}(:\d{2}){1,2}$/.test(w) };
    case 'level':
      return before === 'privilege' ? number(0, 15) : word;
    case 'id':
      return before === 'vlan' || before === 'native' ? number(1, 4094) : before === 'session' ? number(1, 66) : before === 'router-id' ? address : word;
    case 'minutes':
      return number(0, 35791);
    case 'seconds':
    case 'cost':
      return number(0, 65535);
    case 'n':
    case 'count':
    case 'packets':
    case 'bytes':
    case 'bits':
    case 'kbps':
    case 'bps':
    case 'pps':
    case 'tries':
    case 'index':
    case 'entries':
    case 'lines':
    case 'columns':
    case 'days':
    case 'day':
    case 'hours':
    case 'stratum':
    case 'first':
    case 'last':
      return number(0, 4294967295);
    case 'min':
    case 'max':
    case 'number':
    case 'group':
      return { label: '<0-4294967295>', ok: (w) => !Number.isNaN(Number(w)) };
    case 'host':
      return { label: 'WORD', ok: () => true };
    case 'text':
    case 'reason':
      return { label: 'LINE', ok: () => true };
    default:
      return word;
  }
}

export type Fault = { kind: 'ambiguous' } | { kind: 'incomplete' } | { kind: 'invalid'; at: number };

/** Finds what is wrong with a line that no command accepts. Columns count from the start of `line`. */
export function diagnose(grammar: GrammarEntry[], line: string): Fault {
  const words = wordsWithColumns(line);
  for (let n = 1; n <= words.length; n++) {
    const typed = words.slice(0, n).map((w) => w.word);
    const alive = walk(grammar, typed);
    if (!alive) return { kind: 'ambiguous' };
    // The word the grammar stops at. An argument that cannot be what its place asks for stops it too.
    const takes = alive.filter((p) => {
      const t = p.tokens[Math.min(n - 1, p.tokens.length - 1)]!;
      return !t.startsWith('<') || t.endsWith('...>') || argType(t, p.tokens[n - 2]).ok(typed[n - 1]!);
    });
    if (!takes.length) return { kind: 'invalid', at: words[n - 1]!.at };
  }
  const rest = continuations(grammar, words.map((w) => w.word));
  if (!rest.complete && rest.entries.length) return { kind: 'incomplete' };
  return { kind: 'invalid', at: words.at(-1)?.at ?? 0 };
}

/** Where a command that parsed but refused its arguments went wrong: the first one that cannot be right, else the last. */
export function faultyArgument(syntax: string, line: string, negated: boolean): number {
  const words = wordsWithColumns(line);
  const tokens = syntax.split(' ');
  void negated;
  for (const [k, token] of tokens.entries()) {
    const w = words[k];
    if (w && token.startsWith('<') && !argType(token, tokens[k - 1]).ok(w.word)) return w.at;
  }
  return words.at(-1)?.at ?? 0;
}

/** Help for a keyword that starts several commands. A keyword one command uses alone shows that command's help. */
const KEYWORD_HELP: Record<string, string> = {
  aaa: 'Authentication, Authorization and Accounting',
  access: 'Set access mode characteristics of the interface',
  'access-class': 'Filter connections based on an IP access list',
  'access-group': 'Specify access control for packets',
  'access-list': 'Add an access list entry',
  'access-lists': 'List IP access lists',
  accounting: 'Accounting configurations parameters',
  address: 'Set the IP address of an interface',
  'address-table': 'MAC forwarding table',
  archive: 'Archive functions',
  arp: 'IP ARP table',
  'ansible': 'Automation',
  authentication: 'Authentication configurations parameters',
  authorization: 'Authorization configurations parameters',
  bandwidth: 'Set bandwidth informational parameter',
  banner: 'Define a login banner',
  bgp: 'BGP information',
  boot: 'Modify system boot parameters',
  brief: 'Brief summary of IP status and configuration',
  cdp: 'CDP information',
  'channel-group': 'Etherchannel/port bundling configuration',
  clear: 'Reset functions',
  clock: 'Manage the system clock',
  configure: 'Enter configuration mode',
  copy: 'Copy from one file to another',
  crypto: 'Encryption module',
  database: 'Database summary',
  debug: "Debugging functions (see also 'undebug')",
  'default-information': 'Control distribution of default information',
  delete: 'Delete a file',
  dhcp: 'Dynamic Host Configuration Protocol',
  dir: 'List files on a filesystem',
  do: 'To run exec commands in config mode',
  domain: 'IP DNS Resolver',
  eigrp: 'Enhanced Interior Gateway Routing Protocol (EIGRP)',
  enable: 'Modify enable password parameters',
  encapsulation: 'Set encapsulation type for an interface',
  errdisable: 'Error disable',
  etherchannel: 'EtherChannel information',
  exec: 'Configure EXEC',
  glbp: 'Gateway Load Balancing Protocol interface commands',
  host: 'IP or name of a host',
  hosts: 'IP domain-name, lookup style, nameservers, and host table',
  icmp: 'ICMP transactions',
  inside: 'Inside address translation',
  inspection: 'ARP Inspection configuration',
  interface: 'Select an interface to configure',
  interfaces: 'Interface status and configuration',
  ip: 'Global IP configuration subcommands',
  ipv6: 'Global IPv6 configuration subcommands',
  key: 'Key management',
  line: 'Configure a terminal line',
  lldp: 'LLDP information',
  logging: 'Modify message logging facilities',
  login: 'Enable secure login checking',
  mac: 'MAC configuration',
  match: 'Classification criteria',
  mls: 'mls information',
  mode: 'Set trunking mode of the interface',
  monitor: 'Monitoring different system events',
  name: 'Ascii name of the VLAN',
  nat: 'NAT configuration commands',
  native: 'Set trunking native characteristics when interface is in trunking mode',
  nd: 'IPv6 interface Neighbor Discovery subcommands',
  neighbors: 'Neighbor entries',
  no: 'Negate a command or set its defaults',
  ntp: 'Configure NTP',
  ospf: 'OSPF information',
  outside: 'Outside address translation',
  'passive-interface': 'Suppress routing updates on an interface',
  'policy-map': 'Configure Policy Map',
  'port-channel': 'EtherChannel configuration',
  'port-security': 'Security related command',
  'radius-server': 'Modify RADIUS query parameters',
  redistribute: 'Redistribute information from another routing protocol',
  reload: 'Halt and perform a cold restart',
  rip: 'IP RIP routing protocol process parameters',
  route: 'Establish static routes',
  router: 'Enable a routing process',
  'running-config': 'Current operating configuration',
  service: 'Modify use of network based services',
  show: 'Show running system information',
  snmp: 'snmp statistics',
  'snmp-server': 'Modify SNMP engine parameters',
  snooping: 'DHCP Snooping',
  'spanning-tree': 'Spanning Tree Subsystem',
  ssh: 'Open a secure shell client connection',
  standby: 'HSRP interface configuration commands',
  static: 'Static configuration',
  'storm-control': 'storm configuration',
  switchport: 'Set switching mode characteristics',
  'tacacs-server': 'Modify TACACS query parameters',
  terminal: 'Set terminal line parameters',
  timers: 'Adjust routing timers',
  timestamps: 'Timestamp debug/log messages',
  transport: 'Define transport protocols for line',
  trunk: 'Set trunking characteristics of the interface',
  undebug: "Disable debugging functions (see also 'debug')",
  username: 'Establish User Name Authentication',
  vlan: 'VLAN commands',
  vrrp: 'VRRP Interface configuration commands',
  vtp: 'Configure global VTP state',
  vty: 'Virtual terminal',
  wireless: 'Wireless',
};

/** `?` after a space: one row per keyword or argument that can come next, and `<cr>` when the line is whole. */
export function helpRows(grammar: GrammarEntry[], words: string[]): { rows: [string, string][]; ambiguous: boolean } {
  const next = continuations(grammar, words);
  if (next.ambiguous) return { rows: [], ambiguous: true };
  const n = words.length;
  const byLabel = new Map<string, { helps: Set<string>; ends?: string; keyword: boolean }>();
  for (const e of next.entries) {
    const tokens = e.syntax.split(' ');
    const token = tokens[Math.min(n, tokens.length - 1)]!;
    const keyword = !token.startsWith('<');
    const label = keyword ? token : token === '<name...>' && /interface|range$/.test(tokens[n - 1] ?? '') ? 'IFNAME' : argType(token, tokens[n - 1]).label;
    const row = byLabel.get(label) ?? { helps: new Set<string>(), keyword };
    row.helps.add(e.help);
    if (tokens.length === n + 1) row.ends ??= e.help;
    byLabel.set(label, row);
  }
  const rows = [...byLabel].map(([label, r]): [string, string] => {
    if (label === 'IFNAME') return ['WORD', 'Interface type and number'];
    const [only] = r.helps;
    return [label, r.helps.size === 1 ? only! : ((r.keyword ? KEYWORD_HELP[label] : undefined) ?? r.ends ?? only!)];
  });
  // Keywords first, in alphabetical order; then arguments.
  rows.sort(([a], [b]) => Number(/^[A-Z<]/.test(a)) - Number(/^[A-Z<]/.test(b)) || a.localeCompare(b));
  if (next.complete) rows.push(['<cr>', '']);
  return { rows, ambiguous: false };
}

/** Lines `| include`, `| exclude`, `| begin`, `| section` and `| count` keep. Undefined when the filter does not parse. */
export function applyFilter(out: string, filter: string): string | undefined {
  const m = /^(\S+)\s+(.+)$/.exec(filter.trim());
  if (!m) return undefined;
  const kind = resolveKeyword(m[1]!, ['include', 'exclude', 'begin', 'section', 'count']);
  if (!kind || kind === 'ambiguous') return undefined;
  let pattern: RegExp;
  try {
    // IOS uses `_` for any delimiter; otherwise its expressions read like ours.
    pattern = new RegExp(m[2]!.replace(/_/g, '(?:^|$|[ ,{}()])'));
  } catch {
    return undefined;
  }
  const lines = out.split('\n');
  switch (kind) {
    case 'include':
      return lines.filter((l) => pattern.test(l)).join('\n');
    case 'exclude':
      return lines.filter((l) => !pattern.test(l)).join('\n');
    case 'begin': {
      const k = lines.findIndex((l) => pattern.test(l));
      return k < 0 ? '' : lines.slice(k).join('\n');
    }
    case 'count':
      return `Number of lines which match regexp = ${lines.filter((l) => pattern.test(l)).length}`;
    default: {
      // A section is a matching line and the indented lines under it.
      const kept: string[] = [];
      let inside = false;
      for (const l of lines) {
        if (!/^\s/.test(l)) inside = pattern.test(l);
        else if (pattern.test(l)) inside = true;
        if (inside) kept.push(l);
      }
      return kept.join('\n');
    }
  }
}
