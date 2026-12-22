import { intToIp, ipToInt, isValidIp, networkAddress, parsePrefix, prefixToMask, type Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import { wrong } from '../core/input-error';
import { formatPortMatch, parsePort, portMatches, type PortMatch } from '../services/acl';

/**
 * What a firewall's policies are written in: network and service objects, object groups and
 * extended access lists with netmasks (not wildcards). Names are resolved when a packet is
 * checked, so changing an object changes every rule that uses it.
 */

export type AddrSpec =
  | { k: 'any' }
  | { k: 'host'; ip: Ipv4Address }
  | { k: 'net'; ip: Ipv4Address; prefix: number }
  | { k: 'object'; name: string }
  | { k: 'group'; name: string }
  | { k: 'interface'; name: string };

export type FwProtocol = 'ip' | 'tcp' | 'udp' | 'icmp' | 'ospf' | 'eigrp' | 'esp';
export const FW_PROTOCOLS: FwProtocol[] = ['ip', 'tcp', 'udp', 'icmp', 'ospf', 'eigrp', 'esp'];
export const ICMP_TYPES: Record<string, string> = { echo: 'echo-request', 'echo-reply': 'echo-reply', unreachable: 'unreachable', 'time-exceeded': 'time-exceeded' };

/** A protocol with ports: `tcp destination eq 443`. */
export interface ServiceSpec {
  protocol: FwProtocol;
  srcPort?: PortMatch;
  dstPort?: PortMatch;
  icmpType?: string;
}

export interface NetworkObject {
  name: string;
  /** Unset until `host`, `subnet` or `range` is typed. */
  value?: { k: 'host'; ip: Ipv4Address } | { k: 'subnet'; ip: Ipv4Address; prefix: number } | { k: 'range'; from: Ipv4Address; to: Ipv4Address };
  description?: string;
}

export interface ServiceObject {
  name: string;
  service?: ServiceSpec;
  description?: string;
}

export type GroupMember = { k: 'address'; spec: AddrSpec } | { k: 'service'; service: ServiceSpec } | { k: 'service-object'; name: string } | { k: 'port'; port: PortMatch } | { k: 'group'; name: string };

export interface ObjectGroup {
  name: string;
  kind: 'network' | 'service';
  /** `object-group service WEB tcp`: a list of ports for that protocol. */
  protocol?: 'tcp' | 'udp' | 'tcp-udp';
  members: GroupMember[];
  description?: string;
}

export interface FwAce {
  action: 'permit' | 'deny' | 'remark';
  remark?: string;
  protocol: { k: 'protocol'; name: FwProtocol } | { k: 'object'; name: string } | { k: 'group'; name: string };
  src: AddrSpec;
  srcPort?: PortMatch | { group: string };
  dst: AddrSpec;
  dstPort?: PortMatch | { group: string };
  icmpType?: string;
  log?: boolean;
  inactive?: boolean;
  /** `time-range <name>`: only then. */
  timeRange?: string;
  /** `access-list ... standard`: a list of networks, for split tunnelling and routing. */
  standard?: boolean;
  hits: number;
}

export interface FwAcl {
  name: string;
  entries: FwAce[];
}

const ANY_ACE = { protocol: { k: 'protocol', name: 'ip' }, src: { k: 'any' }, dst: { k: 'any' }, hits: 0 } as const;

/** Objects, groups and access lists of one firewall. */
export class PolicyStore {
  /** Whether a time range applies now, by the firewall's clock. */
  inRange: (name: string) => boolean = () => false;
  readonly networks = new Map<string, NetworkObject>();
  readonly services = new Map<string, ServiceObject>();
  readonly groups = new Map<string, ObjectGroup>();
  readonly acls = new Map<string, FwAcl>();

  /** `interfaceIp` gives the address of a named interface, for the `interface` keyword. */
  constructor(private readonly interfaceIp: (nameif: string) => Ipv4Address | undefined) {}

  // ---------------------------------------------------------------- resolving names

  /** The address ranges a spec stands for, as [first, last] numbers. */
  spans(spec: AddrSpec, depth = 0): [number, number][] {
    switch (spec.k) {
      case 'any':
        return [[0, 0xffffffff]];
      case 'host': {
        const n = ipToInt(spec.ip);
        return [[n, n]];
      }
      case 'net':
        return [subnetSpan(spec.ip, spec.prefix)];
      case 'interface': {
        const ip = this.interfaceIp(spec.name);
        return ip ? [[ipToInt(ip), ipToInt(ip)]] : [];
      }
      case 'object': {
        const v = this.networks.get(spec.name)?.value;
        if (!v) return [];
        if (v.k === 'host') return [[ipToInt(v.ip), ipToInt(v.ip)]];
        return v.k === 'subnet' ? [subnetSpan(v.ip, v.prefix)] : [[ipToInt(v.from), ipToInt(v.to)]];
      }
      case 'group':
        // Groups may hold groups; a loop ends at the depth limit.
        if (depth > 8) return [];
        return (this.groups.get(spec.name)?.members ?? []).flatMap((m) => (m.k === 'address' ? this.spans(m.spec, depth + 1) : m.k === 'group' ? this.spans({ k: 'group', name: m.name }, depth + 1) : []));
    }
  }

  covers(spec: AddrSpec, ip: Ipv4Address): boolean {
    if (spec.k === 'any') return true;
    const n = ipToInt(ip);
    return this.spans(spec).some(([a, b]) => n >= a && n <= b);
  }

  /** The services a group (or service object) stands for. */
  private serviceList(name: string, depth = 0): ServiceSpec[] {
    const object = this.services.get(name)?.service;
    if (object) return [object];
    const g = this.groups.get(name);
    if (!g || depth > 8) return [];
    return g.members.flatMap((m): ServiceSpec[] => {
      if (m.k === 'service') return [m.service];
      if (m.k === 'service-object') return this.serviceList(m.name, depth + 1);
      if (m.k === 'group') return this.serviceList(m.name, depth + 1);
      if (m.k !== 'port') return [];
      const protocols: FwProtocol[] = g.protocol === 'tcp-udp' || !g.protocol ? ['tcp', 'udp'] : [g.protocol];
      return protocols.map((protocol) => ({ protocol, dstPort: m.port }));
    });
  }

  private portOk(m: FwAce['dstPort'], port: number | undefined, protocol: string): boolean {
    if (!m) return true;
    if (!('group' in m)) return portMatches(m, port);
    return this.serviceList(m.group).some((s) => s.protocol === protocol && portMatches(s.dstPort, port));
  }

  // ---------------------------------------------------------------- access lists

  matches(e: FwAce, p: IpPacket): boolean {
    if (e.action === 'remark' || e.inactive || (e.timeRange !== undefined && !this.inRange(e.timeRange))) return false;
    if (!this.covers(e.src, p.src) || !this.covers(e.dst, p.dst)) return false;
    const ports = p.kind === 'tcp' || p.kind === 'udp' ? { src: p.srcPort, dst: p.dstPort } : { src: undefined, dst: undefined };
    if (e.protocol.k !== 'protocol') return this.serviceList(e.protocol.name).some((s) => serviceMatches(s, p));
    if (e.protocol.name !== 'ip' && e.protocol.name !== p.kind) return false;
    if (e.icmpType && (p.kind !== 'icmp' || ICMP_TYPES[e.icmpType] !== p.type)) return false;
    return this.portOk(e.srcPort, ports.src, p.kind) && this.portOk(e.dstPort, ports.dst, p.kind);
  }

  /** The first rule that takes the packet. Undefined: nothing matched, which means deny. */
  check(acl: FwAcl, p: IpPacket): FwAce | undefined {
    return acl.entries.find((e) => this.matches(e, p));
  }

  /** Where a name is used, so it is not deleted from under a rule. */
  usedBy(name: string, kind: 'object' | 'group'): string | undefined {
    const uses = (s: AddrSpec) => s.k === kind && s.name === name;
    for (const acl of this.acls.values()) {
      for (const e of acl.entries) {
        if (e.action === 'remark') continue;
        const port = (m: FwAce['dstPort']) => kind === 'group' && m !== undefined && 'group' in m && m.group === name;
        if (uses(e.src) || uses(e.dst) || (e.protocol.k === kind && e.protocol.name === name) || port(e.srcPort) || port(e.dstPort)) return `access-list ${acl.name}`;
      }
    }
    for (const g of this.groups.values()) {
      if (g.members.some((m) => (m.k === 'address' && uses(m.spec)) || (kind === 'group' && m.k === 'group' && m.name === name) || (kind === 'object' && m.k === 'service-object' && m.name === name))) return `object-group ${g.name}`;
    }
    return undefined;
  }

  // ---------------------------------------------------------------- parsing and printing

  /** `any`, `host 10.0.0.1`, `10.0.0.0 255.255.255.0`, `object NAME`, `object-group NAME`, `interface NAME`. */
  parseAddress(w: WordReader): AddrSpec {
    const first = w.next();
    const word = first.toLowerCase();
    if (word === 'any' || word === 'any4') return { k: 'any' };
    if (word === 'host') return { k: 'host', ip: address(w.next()) };
    if (word === 'interface') return { k: 'interface', name: w.next() };
    if (word === 'object') {
      const name = w.next();
      if (!this.networks.has(name)) throw new Error(`object ${name} does not exist`);
      return { k: 'object', name };
    }
    if (word === 'object-group') {
      const name = w.next();
      if (this.groups.get(name)?.kind !== 'network') throw new Error(`object-group ${name} of type network does not exist`);
      return { k: 'group', name };
    }
    const net = address(first);
    const mask = w.next();
    const prefix = parsePrefix(address(mask));
    if (networkAddress(net, prefix) !== net) throw new Error(`Address ${net} and mask ${mask} do not make a network`);
    return prefix === 32 ? { k: 'host', ip: net } : prefix === 0 ? { k: 'any' } : { k: 'net', ip: net, prefix };
  }

  /** Everything after `access-list NAME standard`: an action and one network. */
  parseStandard(words: string[]): FwAce {
    const w = new WordReader(words);
    const action = w.next().toLowerCase();
    if (action !== 'permit' && action !== 'deny') throw wrong(action);
    const src = this.parseAddress(w);
    if (!w.done) throw wrong(w.peek());
    return { ...ANY_ACE, action, src, standard: true };
  }

  /** Everything after `access-list NAME extended`. */
  parseAce(words: string[]): FwAce {
    const w = new WordReader(words);
    const action = w.next().toLowerCase();
    if (action === 'remark') return { ...ANY_ACE, action, remark: words.slice(1).join(' ') };
    if (action !== 'permit' && action !== 'deny') throw wrong(action);
    let protocol: FwAce['protocol'];
    const p = w.next();
    if (p.toLowerCase() === 'object') {
      const name = w.next();
      if (!this.services.has(name)) throw new Error(`object ${name} of type service does not exist`);
      protocol = { k: 'object', name };
    } else if (p.toLowerCase() === 'object-group') {
      const name = w.next();
      if (this.groups.get(name)?.kind !== 'service') throw new Error(`object-group ${name} of type service does not exist`);
      protocol = { k: 'group', name };
    } else if (FW_PROTOCOLS.includes(p.toLowerCase() as FwProtocol)) protocol = { k: 'protocol', name: p.toLowerCase() as FwProtocol };
    else throw wrong(p);
    const ported = protocol.k === 'protocol' && (protocol.name === 'tcp' || protocol.name === 'udp');
    const ports = (): FwAce['dstPort'] => {
      if (!ported) return undefined;
      if (w.peek() === 'object-group' && this.groups.get(w.peek(1, false) ?? '')?.kind === 'service') {
        w.next();
        return { group: w.next() };
      }
      return parsePorts(w);
    };
    const e: FwAce = { action, protocol, src: this.parseAddress(w), dst: { k: 'any' }, hits: 0 };
    e.srcPort = ports();
    e.dst = this.parseAddress(w);
    e.dstPort = ports();
    while (!w.done) {
      const k = w.next().toLowerCase();
      if (k === 'log') e.log = true;
      else if (k === 'inactive') e.inactive = true;
      else if (k === 'time-range') e.timeRange = w.next();
      else if (protocol.k === 'protocol' && protocol.name === 'icmp' && k in ICMP_TYPES && !e.icmpType) e.icmpType = k;
      else throw wrong(k);
    }
    return e;
  }

  config(): string[] {
    const out: string[] = [];
    for (const o of this.services.values()) {
      out.push(`object service ${o.name}`);
      if (o.service) out.push(` service ${formatService(o.service)}`);
      if (o.description) out.push(` description ${o.description}`);
    }
    for (const g of this.groups.values()) {
      out.push(`object-group ${g.kind} ${g.name}${g.protocol ? ` ${g.protocol}` : ''}`);
      if (g.description) out.push(` description ${g.description}`);
      for (const m of g.members) out.push(` ${formatMember(m)}`);
    }
    return out;
  }

  aclConfig(): string[] {
    return [...this.acls.values()].flatMap((a) => a.entries.map((e) => `access-list ${a.name} ${aceLine(e)}`));
  }
}

function subnetSpan(ip: Ipv4Address, prefix: number): [number, number] {
  const mask = prefix === 0 ? 0 : ipToInt(prefixToMask(prefix));
  const lo = (ipToInt(ip) & mask) >>> 0;
  return [lo, (lo | (~mask >>> 0)) >>> 0];
}

function serviceMatches(s: ServiceSpec, p: IpPacket): boolean {
  if (s.protocol !== 'ip' && s.protocol !== p.kind) return false;
  if (s.icmpType && (p.kind !== 'icmp' || ICMP_TYPES[s.icmpType] !== p.type)) return false;
  if (p.kind !== 'tcp' && p.kind !== 'udp') return !s.srcPort && !s.dstPort;
  return portMatches(s.srcPort, p.srcPort) && portMatches(s.dstPort, p.dstPort);
}

/** Reads the words of a command one after another. */
export class WordReader {
  private i = 0;
  constructor(private readonly words: string[]) {}
  peek(ahead = 0, lower = true): string | undefined {
    const w = this.words[this.i + ahead];
    return lower ? w?.toLowerCase() : w;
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

/** An address; `0` stands for 0.0.0.0 as firewalls accept it. */
export function address(word: string): Ipv4Address {
  if (word === '0') return '0.0.0.0';
  if (!isValidIp(word)) throw wrong(word);
  return word;
}

const PORT_OPS = ['eq', 'neq', 'lt', 'gt', 'range'];

export function parsePorts(w: WordReader): PortMatch | undefined {
  const op = w.peek();
  if (op === undefined || !PORT_OPS.includes(op)) return undefined;
  w.next();
  const ports = [parsePort(w.next())];
  if (op === 'range') ports.push(parsePort(w.next()));
  return { op: op as PortMatch['op'], ports };
}

/** `tcp source gt 1023 destination eq 443`, `icmp echo`. */
export function parseService(words: string[]): ServiceSpec {
  const w = new WordReader(words);
  const p = w.next();
  if (!FW_PROTOCOLS.includes(p.toLowerCase() as FwProtocol)) throw wrong(p);
  const s: ServiceSpec = { protocol: p.toLowerCase() as FwProtocol };
  while (!w.done) {
    const k = w.next();
    const word = k.toLowerCase();
    if (s.protocol === 'icmp' && word in ICMP_TYPES) s.icmpType = word;
    else if ((s.protocol === 'tcp' || s.protocol === 'udp') && (word === 'source' || word === 'destination')) {
      const ports = parsePorts(w);
      if (!ports) throw new Error('Incomplete command.');
      s[word === 'source' ? 'srcPort' : 'dstPort'] = ports;
    } else throw wrong(k);
  }
  return s;
}

export function formatService(s: ServiceSpec): string {
  return `${s.protocol}${s.icmpType ? ` ${s.icmpType}` : ''}${s.srcPort ? ` source${formatPortMatch(s.srcPort)}` : ''}${s.dstPort ? ` destination${formatPortMatch(s.dstPort)}` : ''}`;
}

export function formatAddr(s: AddrSpec): string {
  switch (s.k) {
    case 'any':
      return 'any';
    case 'host':
      return `host ${s.ip}`;
    case 'net':
      return `${s.ip} ${prefixToMask(s.prefix)}`;
    case 'object':
      return `object ${s.name}`;
    case 'group':
      return `object-group ${s.name}`;
    case 'interface':
      return `interface ${s.name}`;
  }
}

export function formatMember(m: GroupMember): string {
  switch (m.k) {
    case 'address':
      return `network-object ${formatAddr(m.spec)}`;
    case 'service':
      return `service-object ${formatService(m.service)}`;
    case 'service-object':
      return `service-object object ${m.name}`;
    case 'port':
      return `port-object${formatPortMatch(m.port)}`;
    case 'group':
      return `group-object ${m.name}`;
  }
}

function formatPorts(m: FwAce['dstPort']): string {
  return !m ? '' : 'group' in m ? ` object-group ${m.group}` : formatPortMatch(m);
}

/** A rule without its list name: `permit tcp any object WEB eq 443 log`. */
/** A rule as it follows the list's name. */
export const aceLine = (e: FwAce): string => (e.action === 'remark' ? formatAce(e) : `${e.standard ? 'standard' : 'extended'} ${formatAce(e)}`);

export function formatAce(e: FwAce): string {
  if (e.action === 'remark') return `remark ${e.remark}`;
  if (e.standard) return `${e.action} ${formatAddr(e.src)}`;
  const protocol = e.protocol.k === 'protocol' ? e.protocol.name : `${e.protocol.k === 'group' ? 'object-group' : 'object'} ${e.protocol.name}`;
  return `${e.action} ${protocol} ${formatAddr(e.src)}${formatPorts(e.srcPort)} ${formatAddr(e.dst)}${formatPorts(e.dstPort)}${e.icmpType ? ` ${e.icmpType}` : ''}${e.log ? ' log' : ''}${e.timeRange ? ` time-range ${e.timeRange}` : ''}${e.inactive ? ' inactive' : ''}`;
}

export function formatNetworkValue(o: NetworkObject): string | undefined {
  const v = o.value;
  if (!v) return undefined;
  return v.k === 'host' ? `host ${v.ip}` : v.k === 'subnet' ? `subnet ${v.ip} ${prefixToMask(v.prefix)}` : `range ${v.from} ${v.to}`;
}

export const spanText = ([a, b]: [number, number]): string => (a === b ? intToIp(a) : `${intToIp(a)}-${intToIp(b)}`);
