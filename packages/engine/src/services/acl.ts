import { wrong } from '../core/input-error';
import { intToIp, ipToInt, isValidIp, type Ipv4Address } from '../core/addressing';
import { ipv6Network, isValidIpv6, normaliseIpv6, iosIpv6 } from '../core/ipv6';
import type { Ipv6Packet, IpPacket } from '../core/frames';
import { toIp } from '../ipv6/convert';

/** An address with wildcard bits: `any` is 0.0.0.0 255.255.255.255, `host x` is x 0.0.0.0. */
export interface AddressMatch {
  address: Ipv4Address;
  wildcard: Ipv4Address;
  /** IPv6 goes by prefix length instead of a wildcard. */
  prefix?: number;
  /** `object-group <name>`: the addresses of that group. */
  group?: string;
}

/** `object-group network <name>` on a router or switch. */
export interface NetworkGroup {
  kind: 'network';
  description?: string;
  members: ({ range: [Ipv4Address, Ipv4Address] } | { net: AddressMatch } | { group: string })[];
}

/** `object-group service <name>`. */
export interface ServiceGroup {
  kind: 'service';
  description?: string;
  members: ({ protocol: AclProtocol | 'tcp-udp'; srcPort?: PortMatch; dstPort?: PortMatch; icmpType?: string } | { group: string })[];
}

export type IosObjectGroup = NetworkGroup | ServiceGroup;

export interface PortMatch {
  op: 'eq' | 'neq' | 'lt' | 'gt' | 'range';
  ports: number[];
}

export type AclProtocol = 'ip' | 'icmp' | 'tcp' | 'udp' | 'ospf' | 'eigrp' | 'esp' | 'gre' | 'ipip' | 'igmp' | 'pim' | 'ahp' | 'ipv6' | 'group';

/** The flags of a TCP header an entry can ask for. */
export const TCP_FLAGS = ['syn', 'ack', 'fin', 'rst', 'psh', 'urg'] as const;

export interface AclEntry {
  seq: number;
  action: 'permit' | 'deny' | 'remark';
  remark?: string;
  protocol: AclProtocol;
  src: AddressMatch;
  srcPort?: PortMatch;
  dst?: AddressMatch;
  dstPort?: PortMatch;
  icmpType?: string;
  /** TCP `established`: matches everything but the opening SYN. */
  established?: boolean;
  /** `tos <0-15>`: the four bits after the precedence. */
  tos?: number;
  log?: boolean;
  /** `log-input`: the same, with the interface the packet came in by. */
  logInput?: boolean;
  /** `permit object-group <services> ...`. */
  service?: string;
  /** `syn`, `ack`, ...: the TCP segment carries one of these. */
  flags?: string[];
  dscp?: number;
  precedence?: number;
  /** `fragments`: only later fragments. Packets here are never cut up, so nothing matches. */
  fragments?: boolean;
  /** `time-range <name>`: only then. */
  timeRange?: string;
  matches: number;
}

export interface Acl {
  /** A number ("10", "100") or a name. */
  name: string;
  type: 'standard' | 'extended' | 'ipv6';
  entries: AclEntry[];
  /** Whether a time range applies now, by the device's clock. */
  inRange?: (name: string) => boolean;
  /** The object groups of the device. */
  groups?: ReadonlyMap<string, IosObjectGroup>;
}

export const ANY: AddressMatch = { address: '0.0.0.0', wildcard: '255.255.255.255' };
const ANY6: AddressMatch = { address: '::', wildcard: '', prefix: 0 };

/** Well-known ports by the keyword IOS accepts and prints. */
export const PORT_NAMES: Record<string, number> = {
  ftp: 21,
  ssh: 22,
  telnet: 23,
  smtp: 25,
  domain: 53,
  bootps: 67,
  bootpc: 68,
  tftp: 69,
  www: 80,
  pop3: 110,
  ntp: 123,
  snmp: 161,
  syslog: 514,
  echo: 7,
  discard: 9,
  'ftp-data': 20,
  tacacs: 49,
  gopher: 70,
  finger: 79,
  hostname: 101,
  sunrpc: 111,
  nntp: 119,
  'netbios-ns': 137,
  'netbios-dgm': 138,
  'netbios-ss': 139,
  imap4: 143,
  snmptrap: 162,
  bgp: 179,
  irc: 194,
  isakmp: 500,
  exec: 512,
  login: 513,
  lpd: 515,
  rip: 520,
  'non500-isakmp': 4500,
};
const PORT_ALIASES: Record<string, number> = { http: 80, https: 443, 'tacacs-ds': 49, cmd: 514 };
/** ICMP messages an entry can name: what they are on the wire here, and the code. */
const ICMP_MESSAGES: Record<string, { type: string; code?: string }> = {
  echo: { type: 'echo-request' },
  'echo-reply': { type: 'echo-reply' },
  unreachable: { type: 'unreachable' },
  'time-exceeded': { type: 'time-exceeded' },
  'ttl-exceeded': { type: 'time-exceeded' },
  traceroute: { type: 'traceroute' },
  'net-unreachable': { type: 'unreachable', code: 'net' },
  'host-unreachable': { type: 'unreachable', code: 'host' },
  'port-unreachable': { type: 'unreachable', code: 'port' },
  'packet-too-big': { type: 'unreachable', code: 'frag' },
  'administratively-prohibited': { type: 'unreachable', code: 'admin' },
  redirect: { type: 'redirect' },
  'parameter-problem': { type: 'parameter-problem' },
  'source-quench': { type: 'source-quench' },
};
const ICMP_BY_NUMBER: Record<string, string> = { '0': 'echo-reply', '3': 'unreachable', '4': 'source-quench', '5': 'redirect', '8': 'echo', '11': 'time-exceeded', '12': 'parameter-problem' };
const ICMP_CODES: Record<string, string> = { '0': 'net-unreachable', '1': 'host-unreachable', '3': 'port-unreachable', '4': 'packet-too-big', '13': 'administratively-prohibited' };
const PROTOCOL_NUMBERS: Record<string, AclProtocol> = { '1': 'icmp', '2': 'igmp', '4': 'ipip', '6': 'tcp', '17': 'udp', '47': 'gre', '50': 'esp', '51': 'ahp', '88': 'eigrp', '89': 'ospf', '103': 'pim' };
export const DSCP_NAMES: Record<string, number> = { default: 0, cs1: 8, af11: 10, af12: 12, af13: 14, cs2: 16, af21: 18, af22: 20, af23: 22, cs3: 24, af31: 26, af32: 28, af33: 30, cs4: 32, af41: 34, af42: 36, af43: 38, cs5: 40, ef: 46, cs6: 48, cs7: 56 };
export const PRECEDENCE_NAMES = ['routine', 'priority', 'immediate', 'flash', 'flash-override', 'critical', 'internet', 'network'];

const TOS_NAMES: Record<string, number> = { normal: 0, 'min-monetary-cost': 1, 'max-reliability': 2, 'max-throughput': 4, 'min-delay': 8 };

function parseTos(word: string): number {
  const n = TOS_NAMES[word.toLowerCase()] ?? (/^\d+$/.test(word) ? Number(word) : -1);
  if (n < 0 || n > 15) throw wrong(word);
  return n;
}

/** A DSCP or precedence, by name or number. */
export function parseMarking(word: string, what: 'dscp' | 'precedence'): number {
  const w = word.toLowerCase();
  const n = /^\d+$/.test(w) ? Number(w) : what === 'dscp' ? DSCP_NAMES[w] : PRECEDENCE_NAMES.indexOf(w);
  if (n === undefined || n < 0 || n > (what === 'dscp' ? 63 : 7)) throw wrong(word);
  return n;
}

export const markingName = (n: number, what: 'dscp' | 'precedence'): string => (what === 'dscp' ? Object.entries(DSCP_NAMES).find(([, v]) => v === n)?.[0] : PRECEDENCE_NAMES[n]) ?? String(n);

// IOS numbers (only for display): which ports are shown by name.
const SHOWN_BY_NAME = new Set(Object.keys(PORT_NAMES).filter((k) => k !== 'ssh'));

/** ICMPv6 messages by the name an IPv6 ACL uses, and what they are called on the wire here. */
const ICMP6_TYPES: Record<string, string> = { 'echo-request': 'echo-request', 'echo-reply': 'echo-reply', 'nd-ns': 'ns', 'nd-na': 'na', 'router-solicitation': 'rs', 'router-advertisement': 'ra', unreachable: 'unreachable', 'time-exceeded': 'time-exceeded', 'packet-too-big': 'packet-too-big' };

/** Standard ACLs are numbered 1-99 and 1300-1999; extended 100-199 and 2000-2699. */
export function numberedAclType(n: number): 'standard' | 'extended' {
  if ((n >= 1 && n <= 99) || (n >= 1300 && n <= 1999)) return 'standard';
  if ((n >= 100 && n <= 199) || (n >= 2000 && n <= 2699)) return 'extended';
  if (Number.isNaN(n)) throw wrong();
  throw new Error(`Invalid access list number ${n}`);
}

class Words {
  i = 0;
  constructor(private readonly words: string[]) {}
  peek(): string | undefined {
    return this.words[this.i]?.toLowerCase();
  }
  next(): string {
    const w = this.words[this.i++];
    if (w === undefined) throw new Error('Incomplete command.');
    return w;
  }
  get done(): boolean {
    return this.i >= this.words.length;
  }
}

function parseAddress6(w: Words): AddressMatch {
  const first = w.next().toLowerCase();
  if (first === 'any') return ANY6;
  const [address = '', length] = (first === 'host' ? w.next() : first).split('/');
  const prefix = first === 'host' ? 128 : Number(length);
  if (!isValidIpv6(address) || (first === 'host') !== (length === undefined) || !Number.isInteger(prefix) || prefix < 0 || prefix > 128) throw wrong(address);
  return { address: ipv6Network(normaliseIpv6(address), prefix), wildcard: '', prefix };
}

function parseAddress(w: Words, standard: boolean): AddressMatch {
  const first = w.next().toLowerCase();
  if (first === 'any') return ANY;
  if (!standard && first.length > 2 && 'object-group'.startsWith(first)) return { ...ANY, group: w.next() };
  if (first === 'host') {
    const host = w.next();
    if (!isValidIp(host)) throw wrong(host);
    return { address: host, wildcard: '0.0.0.0' };
  }
  if (!isValidIp(first)) throw wrong(first);
  const next = w.peek();
  // A standard ACL takes a bare address as a host; an extended one always needs the wildcard.
  const wildcard = next && isValidIp(next) ? w.next() : standard ? '0.0.0.0' : undefined;
  if (!wildcard) throw new Error('Incomplete command.');
  // IOS clears address bits covered by the wildcard: 192.168.1.5 0.0.0.255 becomes 192.168.1.0.
  const address = intToIp(ipToInt(first) & ~ipToInt(wildcard));
  return { address, wildcard };
}

export function parsePort(word: string): number {
  const lower = word.toLowerCase();
  const n = PORT_NAMES[lower] ?? PORT_ALIASES[lower] ?? Number(word);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw wrong(word);
  return n;
}

function parsePortMatch(w: Words): PortMatch | undefined {
  const op = w.peek();
  if (op !== 'eq' && op !== 'neq' && op !== 'lt' && op !== 'gt' && op !== 'range') return undefined;
  w.next();
  const ports = [parsePort(w.next())];
  if (op === 'range') ports.push(parsePort(w.next()));
  // `eq 80 443`: up to ten ports in one entry.
  if (op === 'eq' || op === 'neq') while (w.peek() !== undefined && (/^\d+$/.test(w.peek()!) || PORT_NAMES[w.peek()!] !== undefined || PORT_ALIASES[w.peek()!] !== undefined)) ports.push(parsePort(w.next()));
  return { op, ports };
}

/**
 * Parses the part of an ACL line after the sequence number: `permit 10.0.0.0 0.0.0.255`,
 * `deny tcp any host 10.1.1.1 eq www`, `remark Block guests`.
 */
export function parseAclEntry(type: Acl['type'], words: string[], seq: number): AclEntry {
  const six = type === 'ipv6';
  const w = new Words(words);
  const action = w.next().toLowerCase();
  if (action === 'remark') return { seq, action: 'remark', remark: words.slice(1).join(' '), protocol: 'ip', src: ANY, matches: 0 };
  if (action !== 'permit' && action !== 'deny') throw wrong(action);
  if (type === 'standard') {
    const src = parseAddress(w, true);
    const log = w.peek() === 'log' ? (w.next(), true) : undefined;
    if (!w.done) throw wrong(w.peek());
    return { seq, action, protocol: 'ip', src, log, matches: 0 };
  }
  const known = ['icmp', 'tcp', 'udp', 'ospf', 'eigrp', ...(six ? ['ipv6', 'esp'] : ['ip', 'esp', 'gre', 'ipip', 'igmp', 'pim', 'ahp'])];
  // `permit 2001:db8::/64 any` and `permit any any` leave out the protocol: any IPv6.
  const service = !six && (w.peek() ?? '').length > 2 && 'object-group'.startsWith(w.peek()!) ? (w.next(), w.next()) : undefined;
  const bare = six && !known.includes(w.peek() ?? 'ipv6');
  const word = service !== undefined ? 'group' : bare ? 'ipv6' : w.next().toLowerCase();
  const protocol = PROTOCOL_NUMBERS[word] ?? word;
  if (service === undefined && !known.includes(protocol)) throw wrong(protocol);
  const address = () => (six ? parseAddress6(w) : parseAddress(w, false));
  const ported = protocol === 'tcp' || protocol === 'udp';
  const entry: AclEntry = { seq, action, protocol: protocol as AclProtocol, src: address(), ...(service !== undefined ? { service } : {}), matches: 0 };
  if (ported) entry.srcPort = parsePortMatch(w);
  entry.dst = address();
  if (ported) entry.dstPort = parsePortMatch(w);
  while (!w.done) {
    const k = w.next().toLowerCase();
    if (k === 'log') entry.log = true;
    else if (k === 'log-input') entry.log = entry.logInput = true;
    else if (k === 'dscp') entry.dscp = parseMarking(w.next(), 'dscp');
    else if (k === 'precedence' && !six) entry.precedence = parseMarking(w.next(), 'precedence');
    else if (k === 'tos' && !six) entry.tos = parseTos(w.next());
    else if (k === 'fragments') entry.fragments = true;
    else if (protocol === 'tcp' && (TCP_FLAGS as readonly string[]).includes(k)) (entry.flags ??= []).push(k);
    else if (protocol === 'icmp' && !six && ICMP_BY_NUMBER[k] && !entry.icmpType) entry.icmpType = k === '3' && ICMP_CODES[w.peek() ?? ''] ? ICMP_CODES[w.next()]! : ICMP_BY_NUMBER[k];
    else if (six && k === 'sequence') entry.seq = Number(w.next());
    else if (k === 'time-range') entry.timeRange = w.next();
    else if (k === 'established' && protocol === 'tcp') entry.established = true;
    else if (protocol === 'icmp' && Object.keys(six ? ICMP6_TYPES : ICMP_MESSAGES).includes(k) && !entry.icmpType) entry.icmpType = k;
    else throw wrong(k);
  }
  return entry;
}

/** Whether an address is in an object group, or in a group inside it. A group that does not exist holds nothing. */
function inGroup(groups: Acl['groups'], name: string, ip: Ipv4Address, depth = 0): boolean {
  const g = groups?.get(name);
  if (g?.kind !== 'network' || depth > 8) return false;
  return g.members.some((m) => ('group' in m ? inGroup(groups, m.group, ip, depth + 1) : 'range' in m ? ipToInt(ip) >= ipToInt(m.range[0]) && ipToInt(ip) <= ipToInt(m.range[1]) : addressMatches(m.net, ip)));
}

function serviceMatches(groups: Acl['groups'], name: string, p: IpPacket, depth = 0): boolean {
  const g = groups?.get(name);
  if (g?.kind !== 'service' || depth > 8) return false;
  return g.members.some((m) => {
    if ('group' in m) return serviceMatches(groups, m.group, p, depth + 1);
    if (m.protocol !== 'ip' && m.protocol !== p.kind && !(m.protocol === 'tcp-udp' && (p.kind === 'tcp' || p.kind === 'udp'))) return false;
    if (m.icmpType && !icmpMatches(m.icmpType, p)) return false;
    return !(m.srcPort || m.dstPort) || ((p.kind === 'tcp' || p.kind === 'udp') && portMatches(m.srcPort, p.srcPort) && portMatches(m.dstPort, p.dstPort));
  });
}

function icmpMatches(name: string, p: IpPacket): boolean {
  const m = ICMP_MESSAGES[name];
  return p.kind === 'icmp' && m !== undefined && p.type === m.type && (m.code === undefined || p.code === m.code || (m.code === 'net' && p.code === undefined));
}

function addressMatches(m: AddressMatch, ip: Ipv4Address, groups?: Acl['groups']): boolean {
  if (m.group !== undefined) return !ip.includes(':') && inGroup(groups, m.group, ip);
  if (m.prefix !== undefined) return m.prefix === 0 || (ip.includes(':') && ipv6Network(ip, m.prefix) === m.address);
  const care = ~ipToInt(m.wildcard) >>> 0;
  return ((ipToInt(ip) & care) >>> 0) === ((ipToInt(m.address) & care) >>> 0);
}

export function portMatches(m: PortMatch | undefined, port: number | undefined): boolean {
  if (!m) return true;
  if (port === undefined) return false;
  const [a = 0, b = 0] = m.ports;
  switch (m.op) {
    case 'eq':
      return m.ports.includes(port);
    case 'neq':
      return !m.ports.includes(port);
    case 'lt':
      return port < a;
    case 'gt':
      return port > a;
    case 'range':
      return port >= a && port <= b;
  }
}

function entryMatches(e: AclEntry, p: IpPacket, groups?: Acl['groups']): boolean {
  if (!addressMatches(e.src, p.src, groups)) return false;
  if (!e.dst) return true; // standard: source only
  if (!addressMatches(e.dst, p.dst, groups)) return false;
  if (e.fragments) return false;
  if (e.dscp !== undefined && (p.dscp ?? 0) !== e.dscp) return false;
  if (e.precedence !== undefined && (p.dscp ?? 0) >> 3 !== e.precedence) return false;
  if (e.tos !== undefined && ((p.dscp ?? 0) & 7) << 1 !== e.tos) return false;
  if (e.flags && !(p.kind === 'tcp' && e.flags.some((f) => (f === 'ack' ? p.flags !== 'syn' && p.flags !== 'rst' : p.flags.split('-').includes(f))))) return false;
  if (e.service !== undefined) return serviceMatches(groups, e.service, p);
  if (e.protocol !== 'ip' && e.protocol !== 'ipv6' && e.protocol !== p.kind) return false;
  if (p.kind === 'tcp' || p.kind === 'udp') {
    if (!portMatches(e.srcPort, p.srcPort) || !portMatches(e.dstPort, p.dstPort)) return false;
    if (e.established && p.kind === 'tcp' && p.flags === 'syn') return false;
  } else if (e.srcPort || e.dstPort || e.established) {
    return false;
  }
  if (e.icmpType && (p.kind !== 'icmp' || (e.src.prefix === undefined ? !icmpMatches(e.icmpType, p) : ICMP6_TYPES[e.icmpType] !== p.type))) return false;
  return true;
}

/** The line that decides about a packet, without counting it. */
export function matchingEntry(acl: Acl, p: IpPacket): AclEntry | undefined {
  return acl.entries.find((x) => x.action !== 'remark' && (x.timeRange === undefined || acl.inRange?.(x.timeRange)) && entryMatches(x, p, acl.groups));
}

/** Top-down, first match wins. Counts matches like IOS. */
function firstMatch(acl: Acl, p: IpPacket, onLog?: (e: AclEntry, p: IpPacket) => void): AclEntry | undefined {
  const e = matchingEntry(acl, p);
  if (!e) return undefined;
  e.matches++;
  if (e.log) onLog?.(e, p);
  return e;
}

/** What the list says, with the implicit `deny any` at the end. */
export function evaluateAcl(acl: Acl, p: IpPacket, onLog?: (e: AclEntry, p: IpPacket) => void): 'permit' | 'deny' {
  return firstMatch(acl, p, onLog)?.action === 'permit' ? 'permit' : 'deny';
}

/** An IPv6 ACL lets Neighbor Discovery through before its implicit `deny ipv6 any any`, or nobody would find anybody. */
export function evaluateAcl6(acl: Acl, p: Ipv6Packet, onLog?: (e: AclEntry, p: IpPacket) => void): 'permit' | 'deny' {
  const e = firstMatch(acl, toIp(p), onLog);
  if (e) return e.action === 'permit' ? 'permit' : 'deny';
  return p.kind === 'icmpv6' && (p.type === 'ns' || p.type === 'na') ? 'permit' : 'deny';
}

function formatAddress(m: AddressMatch, standard: boolean): string {
  if (m.group !== undefined) return `object-group ${m.group}`;
  if (m.prefix !== undefined) return m.prefix === 0 ? 'any' : m.prefix === 128 ? `host ${iosIpv6(m.address)}` : `${iosIpv6(m.address)}/${m.prefix}`;
  if (m.wildcard === '255.255.255.255') return 'any';
  if (m.wildcard === '0.0.0.0') return standard ? m.address : `host ${m.address}`;
  return standard ? `${m.address}, wildcard bits ${m.wildcard}` : `${m.address} ${m.wildcard}`;
}

export function formatPort(n: number): string {
  const name = Object.entries(PORT_NAMES).find(([k, v]) => v === n && SHOWN_BY_NAME.has(k));
  return name ? name[0] : String(n);
}

export function formatPortMatch(m: PortMatch | undefined): string {
  return m ? ` ${m.op} ${m.ports.map(formatPort).join(' ')}` : '';
}

/** The entry as `show access-lists` prints it (without the sequence number). */
export function formatAclEntry(e: AclEntry, type: Acl['type'], forConfig = false): string {
  if (e.action === 'remark') return `remark ${e.remark}`;
  const standard = type === 'standard';
  const src = forConfig && standard && e.src.wildcard !== '0.0.0.0' && e.src.wildcard !== '255.255.255.255' ? `${e.src.address} ${e.src.wildcard}` : formatAddress(e.src, standard);
  const action = standard && !forConfig ? e.action.padEnd(6) : e.action;
  if (standard) return `${action} ${src}${e.log ? ' log' : ''}`;
  const parts = [action, e.service !== undefined ? `object-group ${e.service}` : e.protocol, formatAddress(e.src, false) + formatPortMatch(e.srcPort), formatAddress(e.dst!, false) + formatPortMatch(e.dstPort)];
  if (e.icmpType) parts.push(e.icmpType);
  if (e.established) parts.push('established');
  if (e.flags) parts.push(...e.flags);
  if (e.dscp !== undefined) parts.push(`dscp ${markingName(e.dscp, 'dscp')}`);
  if (e.precedence !== undefined) parts.push(`precedence ${markingName(e.precedence, 'precedence')}`);
  if (e.tos !== undefined) parts.push(`tos ${Object.entries(TOS_NAMES).find(([, v]) => v === e.tos)?.[0] ?? e.tos}`);
  if (e.fragments) parts.push('fragments');
  if (e.log) parts.push(e.logInput ? 'log-input' : 'log');
  if (e.timeRange) parts.push(`time-range ${e.timeRange}`);
  return parts.join(' ');
}

const ICMP_NUMBERS: Record<string, string> = { 'echo-request': '8/0', 'echo-reply': '0/0', 'ttl-exceeded': '11/0', unreachable: '3/1' };

/** The flow an ACL `log` entry reports on, and how IOS words it. */
export function aclLogLine(acl: Acl, e: AclEntry, p: IpPacket, packets: number, from?: string): string {
  const verdict = e.action === 'permit' ? 'permitted' : 'denied';
  const ip = acl.type === 'ipv6' ? 'IPV6_ACL-6-ACCESSLOG' : 'SEC-6-IPACCESSLOG';
  const via = e.logInput && from ? `(${from}) ` : '';
  const count = `${packets} packet${packets === 1 ? '' : 's'}`;
  if (acl.type === 'standard') return `%SEC-6-IPACCESSLOGS: list ${acl.name} ${verdict} ${p.src} ${count}`;
  if (p.kind === 'tcp' || p.kind === 'udp') return `%${ip}P: list ${acl.name} ${verdict} ${p.kind} ${p.src}(${p.srcPort}) ${via}-> ${p.dst}(${p.dstPort}), ${count}`;
  if (p.kind === 'icmp') return `%${ip}DP: list ${acl.name} ${verdict} icmp ${p.src} ${via}-> ${p.dst} (${ICMP_NUMBERS[p.type] ?? '0/0'}), ${count}`;
  return `%${ip}NP: list ${acl.name} ${verdict} ${p.kind === 'ospf' ? 89 : p.kind === 'eigrp' ? 88 : 112} ${p.src} -> ${p.dst}, ${count}`;
}

export function showAccessLists(acls: Iterable<Acl>): string {
  const out: string[] = [];
  for (const acl of acls) {
    if (acl.type === 'ipv6') {
      out.push(`IPv6 access list ${acl.name}`);
      for (const e of acl.entries) if (e.action !== 'remark') out.push(`    ${formatAclEntry(e, acl.type)}${e.matches ? ` (${e.matches} match${e.matches === 1 ? '' : 'es'})` : ''} sequence ${e.seq}`);
      continue;
    }
    out.push(`${acl.type === 'standard' ? 'Standard' : 'Extended'} IP access list ${acl.name}`);
    for (const e of acl.entries) {
      if (e.action === 'remark') continue;
      out.push(`    ${e.seq} ${formatAclEntry(e, acl.type)}${e.matches ? ` (${e.matches} match${e.matches === 1 ? '' : 'es'})` : ''}`);
    }
  }
  return out.join('\n');
}
