import { ipToInt, networkAddress, parsePrefix } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import { NoSuchCommand } from '../core/input-error';
import { parseIpv6 } from '../core/ipv6';
import { isV6 } from '../ipv6/convert';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { Firewall, type ManagementRule } from '../devices/firewall';
import type { Interface } from '../devices/device';
import { parsePort } from '../services/acl';
import { DEFAULT_TIMEOUTS, type Timeouts } from '../security/engine';
import type { FwNatRule, NatTarget } from '../security/nat';
import { address, anyAddress, formatAce, formatMember, FW_PROTOCOLS, ICMP_TYPES, network6, parsePorts, parseService, WordReader, type AddrSpec, type GroupMember, type NetworkObject, type ObjectGroup, type ServiceSpec } from '../security/policy';
import { DH_GROUPS, IKE_ENCRYPTION, IKE_INTEGRITY } from '../security/vpn';
import { WebFilter } from '../security/web-filter';
import { CONFIG_MODES, EXEC, IF_MODES, L2_IF_MODES, abbrev, iface, int, ip, vlanId, wrong, type Command, type Mode, type Session } from './common';
import { FIREWALL_ACCESS_COMMANDS } from './commands-firewall-access';
import { FIREWALL_MPF_COMMANDS } from './commands-firewall-mpf';
import { FIREWALL_OPS_COMMANDS } from './commands-firewall-ops';
import { FIREWALL_ADMIN_COMMANDS } from './commands-firewall-admin';
import { FIREWALL_TLS_COMMANDS } from './commands-firewall-tls';
import { FIREWALL_TRACKING_COMMANDS } from './commands-tracking';
import { configFile } from './commands-files';
import { replaceConfig } from './commands-archive';
import {
  clock, runningSection, showAccessList, showConn, showDrops, showFailover, showFilters, showIkeSa, showIpsecSa, showLacpNeighbors, showNameif, showNat, showPortChannels, showRoute, showTrace, showXlate, TIMEOUT_WORDS,
} from './show-firewall';
import { showIpIntBrief } from './show';

/** The firewall CLI: zones, objects, access lists, NAT, inspection, web filter, VPN, failover and packet-tracer. */

function fw(s: Session): Firewall {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
}

const split = (text: string | undefined): string[] => (text ?? '').split(/\s+/).filter(Boolean);

/** A named interface, or a complaint like the one a firewall gives. */
function zone(d: Firewall, name: string | undefined): Interface {
  const i = d.interfaceNamed(name ?? '');
  if (!i) throw new Error(`Interface "${name}" does not exist (set it with nameif)`);
  return i;
}

function network(net: string | undefined, mask: string | undefined): { network: string; prefix: number } {
  const [n, prefix] = [address(net ?? ''), parsePrefix(address(mask ?? ''))];
  if (networkAddress(n, prefix) !== n) throw new Error('Inconsistent address and mask');
  return { network: n, prefix };
}

// ---------------------------------------------------------------- objects

const editing = (s: Session): string => s.currentName ?? '';
/** What `tunnel-group <name> ipsec-attributes` is about: another site, or a profile for users. */
const keyed = (s: Session) => fw(s).users.profiles.get(editing(s)) ?? fw(s).vpn.groups.get(editing(s))!;

function networkObject(s: Session): NetworkObject {
  return fw(s).engine.policy.networks.get(editing(s))!;
}

function setValue(s: Session, value: NonNullable<NetworkObject['value']>): void {
  const o = networkObject(s);
  o.value = value;
}

function clearValue(s: Session): void {
  const o = networkObject(s);
  if (fw(s).engine.nat.byObject.has(o.name)) throw new Error(`object ${o.name} is translated: remove its nat first`);
  o.value = undefined;
}

function group(s: Session): ObjectGroup {
  return fw(s).engine.policy.groups.get(editing(s))!;
}

function removeNamed(s: Session, name: string, kind: 'object' | 'group'): void {
  const { policy, nat } = fw(s).engine;
  const exists = kind === 'group' ? policy.groups.has(name) : policy.networks.has(name) || policy.services.has(name);
  if (!exists) throw new Error(`${kind === 'group' ? 'object-group' : 'object'} ${name} does not exist`);
  const refers = (a: AddrSpec | NatTarget) => a.k === kind && a.name === name;
  const natUse = nat.rules().some((r) => r.object !== name && (refers(r.source) || refers(r.to) || (r.destination && (refers(r.destination.real) || refers(r.destination.mapped)))));
  const used = policy.usedBy(name, kind) ?? (natUse ? 'a nat rule' : undefined);
  if (used) throw new Error(`unable to delete ${kind === 'group' ? 'object-group' : 'object'} (${name}). It is being used by ${used}.`);
  if (kind === 'group') policy.groups.delete(name);
  else {
    policy.networks.delete(name);
    policy.services.delete(name);
    nat.byObject.delete(name);
  }
}

function addMember(s: Session, m: GroupMember): void {
  const g = group(s);
  if (g.members.some((x) => formatMember(x) === formatMember(m))) throw new Error(`Adding obj (${formatMember(m)}) to grp (${g.name}) failed; object already exists`);
  g.members.push(m);
}

function removeMember(s: Session, m: GroupMember): void {
  const g = group(s);
  const k = g.members.findIndex((x) => formatMember(x) === formatMember(m));
  if (k < 0) throw new Error('No such member');
  g.members.splice(k, 1);
}

function networkMember(s: Session, text: string): GroupMember {
  const w = new WordReader(split(text));
  const spec = fw(s).engine.policy.parseAddress(w);
  if (!w.done) throw wrong(w.peek());
  return { k: 'address', spec };
}

function groupMember(s: Session, name: string): GroupMember {
  const g = fw(s).engine.policy.groups.get(name);
  if (!g || g.kind !== group(s).kind) throw new Error(`object-group ${name} of the same type does not exist`);
  if (name === editing(s)) throw new Error('A group cannot hold itself');
  return { k: 'group', name };
}

function serviceMember(s: Session, text: string): GroupMember {
  const words = split(text);
  if (abbrev(words[0], 'object') && words[1]) {
    if (!fw(s).engine.policy.services.has(words[1])) throw new Error(`object ${words[1]} of type service does not exist`);
    return { k: 'service-object', name: words[1] };
  }
  return { k: 'service', service: parseService(words) };
}

function portMember(text: string): GroupMember {
  const w = new WordReader(split(text));
  const port = parsePorts(w);
  if (!port || !w.done) throw wrong(w.peek());
  return { k: 'port', port };
}

function openGroup(s: Session, name: string, kind: ObjectGroup['kind'], protocol?: string): void {
  const { policy } = fw(s).engine;
  const old = policy.groups.get(name);
  if (old && old.kind !== kind) throw new Error(`object-group ${name} exists with another type`);
  if (protocol && !['tcp', 'udp', 'tcp-udp'].includes(protocol.toLowerCase())) throw wrong(protocol);
  if (!old) policy.groups.set(name, { name, kind, members: [], ...(protocol ? { protocol: protocol.toLowerCase() as ObjectGroup['protocol'] } : {}) });
  s.currentName = name;
  s.mode = ({ network: 'config-network-object-group', service: 'config-service-object-group', protocol: 'config-protocol-object-group', 'icmp-type': 'config-icmp-object-group' } as const)[kind];
}

// ---------------------------------------------------------------- access lists

function addRule(s: Session, name: string, text: string, line?: string, standard = false): void {
  const { policy } = fw(s).engine;
  const e = standard ? policy.parseStandard(split(text)) : policy.parseAce(split(text));
  const acl = policy.acls.get(name) ?? { name, entries: [] };
  if (acl.entries.some((x) => x.action !== 'remark' && e.action !== 'remark' && Boolean(x.standard) !== standard)) throw new Error(`access-list ${name} is ${standard ? 'an extended' : 'a standard'} list`);
  if (e.action !== 'remark' && acl.entries.some((x) => formatAce({ ...x, log: undefined, inactive: undefined }) === formatAce({ ...e, log: undefined, inactive: undefined }))) {
    // The same rule again only changes its log and inactive flags.
    const same = acl.entries.find((x) => formatAce({ ...x, log: undefined, inactive: undefined }) === formatAce({ ...e, log: undefined, inactive: undefined }))!;
    Object.assign(same, { log: e.log, logLevel: e.logLevel, logInterval: e.logInterval, inactive: e.inactive });
    return;
  }
  const at = line === undefined ? acl.entries.length : int(line, 1, 65535) - 1;
  acl.entries.splice(Math.min(at, acl.entries.length), 0, e);
  policy.acls.set(name, acl);
}

function removeRule(s: Session, name: string, text: string, standard = false): void {
  const { policy } = fw(s).engine;
  const acl = policy.acls.get(name);
  if (!acl) throw new Error(`access-list ${name} does not exist`);
  const want = formatAce(standard ? policy.parseStandard(split(text)) : policy.parseAce(split(text)));
  const k = acl.entries.findIndex((e) => formatAce(e) === want || formatAce({ ...e, log: undefined, inactive: undefined }) === want);
  if (k < 0) throw new Error('Specified access-list entry does not exist');
  acl.entries.splice(k, 1);
  if (!acl.entries.length) removeList(s, name);
}

function removeList(s: Session, name: string): void {
  const { policy, groups } = fw(s).engine;
  if (!policy.acls.delete(name)) throw new Error(`access-list ${name} does not exist`);
  for (const side of [groups.in, groups.out, groups.control]) for (const [n, a] of side) if (a === name) side.delete(n);
  if (groups.global === name) groups.global = undefined;
}

function bindList(s: Session, acl: string, dir: string, nameif: string, on: boolean): void {
  const d = fw(s);
  zone(d, nameif);
  const side = abbrev(dir, 'in') ? d.engine.groups.in : abbrev(dir, 'out') ? d.engine.groups.out : undefined;
  if (!side) throw wrong(dir);
  if (!on) {
    if (side.get(nameif) === acl) side.delete(nameif);
    return;
  }
  if (!d.engine.policy.acls.has(acl)) throw new Error(`access-list ${acl} does not exist`);
  side.set(nameif, acl);
}

// ---------------------------------------------------------------- NAT

/** `www.example.com/games`, with or without `https://` before it. */
function page(text: string): { domain: string; path: string } {
  const m = /^(?:https?:\/\/)?(?:\*\.)?(\*|[\w-]+(?:\.[\w-]+)*)(\/[^\s?#]*)$/i.exec(text);
  if (!m) throw wrong(text);
  return { domain: m[1]!.toLowerCase(), path: m[2]! };
}

function natPair(d: Firewall, text: string): { real: string; mapped: string } {
  const m = /^\(([^,()]+),([^,()]+)\)$/.exec(text);
  if (!m) throw wrong(text);
  const [, real = '', mapped = ''] = m;
  for (const n of [real, mapped]) if (n !== 'any') zone(d, n);
  return { real, mapped };
}

/** The mapped side: `interface`, an address, or the name of an object. */
function natTarget(d: Firewall, word: string, w?: WordReader): NatTarget {
  if (word.toLowerCase() === 'interface') {
    if (w?.peek() !== 'ipv6') return { k: 'egress' };
    w.next();
    return { k: 'egress', six: true };
  }
  const { policy } = d.engine;
  if (policy.networks.has(word)) return { k: 'object', name: word };
  if (policy.groups.get(word)?.kind === 'network') return { k: 'group', name: word };
  if (/^[\d.]+$/.test(word) || isV6(word)) return { k: 'host', ip: anyAddress(word) };
  throw new Error(`object ${word} does not exist`);
}

function objectNat(s: Session, pair: string, kind: 'static' | 'dynamic', text: string): void {
  const d = fw(s);
  const o = networkObject(s);
  if (!o.value) throw new Error(`Define the address of object ${o.name} first (host, subnet or range)`);
  const w = new WordReader(split(text));
  const pool = kind === 'dynamic' && w.peek() === 'pat-pool' ? (w.next(), {} as NonNullable<FwNatRule['patPool']>) : undefined;
  const rule: FwNatRule = { ...natPair(d, pair), kind, source: { k: 'object', name: o.name }, to: natTarget(d, w.next(), w), object: o.name, ...(pool ? { patPool: pool } : {}), translated: 0, untranslated: 0 };
  poolOptions(w, rule);
  if (kind === 'static' && w.peek() === 'service') {
    w.next();
    const protocol = w.next().toLowerCase();
    if (protocol !== 'tcp' && protocol !== 'udp') throw wrong(protocol);
    rule.service = { protocol, real: parsePort(w.next()), mapped: parsePort(w.next()) };
  }
  while (['dns', 'no-proxy-arp', 'route-lookup'].includes(w.peek() ?? '')) if (w.next().toLowerCase() === 'dns') rule.dns = true;
  if (!w.done) throw wrong(w.peek());
  if (kind === 'static' && rule.to.k === 'egress' && !rule.service) throw new Error('A static translation to the interface address needs "service tcp|udp <real port> <mapped port>"');
  d.engine.nat.byObject.set(o.name, rule);
}

/** `[interface] [round-robin] [extended] [flat [include-reserve]]` after a `pat-pool`. */
function poolOptions(w: WordReader, rule: FwNatRule): void {
  if (!rule.patPool) return;
  while (['interface', 'round-robin', 'extended', 'flat', 'include-reserve'].includes(w.peek() ?? '')) {
    const k = w.next().toLowerCase();
    if (k === 'interface') rule.patPool.fallback = true;
    if (k === 'round-robin') rule.patPool.roundRobin = true;
  }
}

/** `nat (a,b) source static A B [destination static C D]` and `source dynamic A interface`. */
function twiceNat(d: Firewall, pair: string, text: string): FwNatRule {
  const w = new WordReader(split(text));
  const kind = w.next().toLowerCase();
  if (kind !== 'static' && kind !== 'dynamic') throw wrong(kind);
  const named = (word: string): AddrSpec => {
    if (word.toLowerCase() === 'any') return { k: 'any' };
    const t = natTarget(d, word);
    if (t.k === 'egress' || t.k === 'host') throw new Error('Twice NAT takes objects and object groups, not addresses');
    return t;
  };
  const rule: FwNatRule = { ...natPair(d, pair), kind, source: named(w.next()), to: { k: 'egress' }, translated: 0, untranslated: 0 };
  if (kind === 'dynamic' && w.peek() === 'pat-pool') {
    w.next();
    rule.patPool = {};
  }
  const to = w.next();
  rule.to = to.toLowerCase() === 'interface' ? natTarget(d, to, w) : named(to);
  poolOptions(w, rule);
  if (w.peek() === 'destination') {
    w.next();
    if (w.next().toLowerCase() !== 'static') throw wrong(w.peek());
    rule.destination = { mapped: named(w.next()), real: named(w.next()) };
  }
  if (w.peek() === 'service') {
    w.next();
    const names: [string, string] = [w.next(), w.next()];
    const [a, b] = names.map((n) => {
      const x = d.engine.policy.services.get(n)?.service;
      if (!x) throw new Error(`object ${n} of type service does not exist`);
      return x;
    }) as [ServiceSpec, ServiceSpec];
    const one = (x: ServiceSpec, side: 'srcPort' | 'dstPort') => (x[side]?.op === 'eq' ? x[side]!.ports[0] : undefined);
    if ((a.protocol !== 'tcp' && a.protocol !== 'udp') || a.protocol !== b.protocol) throw new Error('Both services are tcp, or both udp');
    const [src, dst] = [[one(a, 'srcPort'), one(b, 'srcPort')], [one(a, 'dstPort'), one(b, 'dstPort')]];
    if (src[0] !== undefined && src[1] !== undefined) rule.service = { protocol: a.protocol, real: src[0], mapped: src[1] };
    else if (dst[0] !== undefined && dst[1] !== undefined) rule.farService = { protocol: a.protocol, asked: dst[0], real: dst[1] };
    else throw new Error('Each service names one source port (of the server behind the real interface), or one destination port');
    rule.services = names;
  }
  // ARP and routing already behave as if `no-proxy-arp` and `route-lookup` were set.
  while (!w.done) {
    const k = w.next();
    if (k === 'dns') rule.dns = true;
    else if (k === 'inactive') rule.inactive = true;
    else if (k === 'unidirectional') rule.oneWay = true;
    else if (k === 'description') {
      const words = [w.next()];
      while (!w.done) words.push(w.next());
      rule.description = words.join(' ');
    } else if (k !== 'no-proxy-arp' && k !== 'route-lookup') throw wrong(k);
  }
  if (kind === 'static' && rule.to.k === 'egress' && !rule.service) throw new Error('Use object NAT for a static translation to the interface address');
  return rule;
}

const sameNat = (a: FwNatRule, b: FwNatRule) => {
  const id = (x: FwNatRule) => JSON.stringify([x.real, x.mapped, x.kind, x.source, x.to, x.destination, x.services, x.after ?? false]);
  return id(a) === id(b);
};

/** Puts a rule in its section, at a line of it or at the end. */
function addNat(s: Session, pair: string, text: string, line?: string, after = false): void {
  const { nat } = fw(s).engine;
  const rule: FwNatRule = { ...twiceNat(fw(s), pair, text), ...(after ? { after } : {}) };
  const old = nat.manual.find((x) => sameNat(x, rule));
  if (old) return void Object.assign(old, { dns: rule.dns, inactive: rule.inactive, oneWay: rule.oneWay, description: rule.description });
  const section = nat.manual.filter((x) => Boolean(x.after) === after);
  const next = line === undefined ? undefined : section[int(line, 1, 2_147_483_647) - 1];
  nat.manual.splice(next ? nat.manual.indexOf(next) : after ? nat.manual.length : nat.manual.filter((x) => !x.after).length, 0, rule);
}

function dropNat(s: Session, pair: string, text: string, after = false): void {
  const { nat } = fw(s).engine;
  const rule: FwNatRule = { ...twiceNat(fw(s), pair, text), ...(after ? { after } : {}) };
  const k = nat.manual.findIndex((x) => sameNat(x, rule));
  if (k < 0) throw new Error('No such nat rule');
  nat.manual.splice(k, 1);
}

// ---------------------------------------------------------------- times and limits

/** `0:02:00`, or seconds. */
function duration(word: string | undefined): number {
  if (word && /^\d+$/.test(word)) return int(word, 1, 4_294_967) * 1000;
  const m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(word ?? '');
  if (!m) throw wrong(word);
  const ms = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
  if (!ms) throw wrong(word);
  return ms;
}

function timeoutKey(word: string | undefined): keyof Timeouts {
  const hits = (Object.keys(TIMEOUT_WORDS) as (keyof Timeouts)[]).filter((k) => abbrev(word, TIMEOUT_WORDS[k]));
  if (hits.length !== 1) throw wrong(word);
  return hits[0]!;
}

// ---------------------------------------------------------------- packet-tracer

function packetTracer(s: Session, nameif: string, protocol: string, text: string): string {
  const d = fw(s);
  const i = zone(d, nameif);
  const words = split(text).filter((w) => !abbrev(w, 'detailed') || w.length < 3);
  const kind = protocol.toLowerCase();
  let p: IpPacket;
  if (kind === 'icmp') {
    const [src, type, code, dst] = words;
    if (dst === undefined) throw new Error('Incomplete command.');
    const types = { 8: 'echo-request', 0: 'echo-reply', 3: 'unreachable', 11: 'time-exceeded' } as const;
    const t = types[int(type, 0, 255) as 8] ?? (() => { throw wrong(type); })();
    int(code, 0, 255);
    p = { kind: 'icmp', type: t, src: anyAddress(src!), dst: anyAddress(dst), ttl: 64, id: 1, seq: 0 };
  } else if (kind === 'tcp' || kind === 'udp') {
    const [src, sport, dst, dport] = words;
    if (dport === undefined) throw new Error('Incomplete command.');
    const base = { src: anyAddress(src!), srcPort: parsePort(sport!), dst: anyAddress(dst!), dstPort: parsePort(dport), ttl: 64 };
    p = kind === 'tcp' ? { kind, flags: 'syn', ...base } : { kind, ...base };
  } else throw wrong(protocol);
  if (isV6(p.src) !== isV6(p.dst)) throw new Error('Both addresses are of the same version of IP');
  if (!i.isUp) return showTrace(d, nameif, { phases: [], drop: 'interface-down' });
  return showTrace(d, nameif, d.engine.process(i, p, { dry: true }));
}

// ---------------------------------------------------------------- commands

const NET_OBJ: Mode[] = ['config-network-object'];
const NET_GRP: Mode[] = ['config-network-object-group'];
const SVC_GRP: Mode[] = ['config-service-object-group'];
const PROTO_GRP: Mode[] = ['config-protocol-object-group'];
const ICMP_GRP: Mode[] = ['config-icmp-object-group'];
const ALL_GRP: Mode[] = [...NET_GRP, ...SVC_GRP, ...PROTO_GRP, ...ICMP_GRP];
const FILTER: Mode[] = ['config-url-filter'];
const IKE: Mode[] = ['config-ikev2-policy'];
const PROPOSAL: Mode[] = ['config-ipsec-proposal'];
const TUNNEL: Mode[] = ['config-tunnel-ipsec'];

const ikePolicy = (s: Session) => fw(s).vpn.policies.get(Number(editing(s)))!;
const oneOf = (word: string | undefined, list: readonly string[]): string => {
  const hit = list.find((x) => x === word?.toLowerCase());
  if (!hit) throw wrong(word);
  return hit;
};
const staticRoute = (s: Session, [nameif, net, mask, gateway, ad]: string[]) => ({ ...network(net, mask), nextHop: ip(gateway), exitInterface: zone(fw(s), nameif).name, ad: ad === undefined ? 1 : int(ad, 1, 255) });

const MANAGEMENT = (['ssh', 'telnet', 'http'] as const).flatMap((service): Command[] => {
  const rule = (s: Session, [net, mask, name]: string[]): ManagementRule => ({ service, ...network(net, mask), nameif: zone(fw(s), name).nameif! });
  const rule6 = (s: Session, [net, name]: string[]): ManagementRule => {
    const { ip: address, prefix } = network6(net!);
    return { service, network: address, prefix, nameif: zone(fw(s), name).nameif! };
  };
  const at = (s: Session, r: ManagementRule) => fw(s).management.findIndex((x) => JSON.stringify(x) === JSON.stringify(r));
  return [
    { syntax: `${service} <network> <mask> <nameif>`, modes: ['config'], help: `Hosts that may manage the firewall with ${service.toUpperCase()}`, run: (s, args) => {
      const r = rule(s, args);
      if (at(s, r) < 0) fw(s).management.push(r);
    } },
    { syntax: `no ${service} <network> <mask> <nameif>`, modes: ['config'], help: `Stop these hosts managing the firewall with ${service.toUpperCase()}`, run: (s, args) => {
      const k = at(s, rule(s, args));
      if (k >= 0) fw(s).management.splice(k, 1);
    } },
    { syntax: `${service} <prefix> <nameif>`, modes: ['config'], help: `IPv6 hosts (X:X::/<0-128>) that may manage the firewall with ${service.toUpperCase()}`, run: (s, args) => {
      const r = rule6(s, args);
      if (at(s, r) < 0) fw(s).management.push(r);
    } },
    { syntax: `no ${service} <prefix> <nameif>`, modes: ['config'], help: `Stop these IPv6 hosts managing the firewall with ${service.toUpperCase()}`, run: (s, args) => {
      const k = at(s, rule6(s, args));
      if (k >= 0) fw(s).management.splice(k, 1);
    } },
  ];
});

export const FIREWALL_COMMANDS: Command[] = [
  ...FIREWALL_TRACKING_COMMANDS,
  ...FIREWALL_ACCESS_COMMANDS,
  ...FIREWALL_TLS_COMMANDS,
  ...FIREWALL_MPF_COMMANDS,
  ...FIREWALL_OPS_COMMANDS,
  ...FIREWALL_ADMIN_COMMANDS,
  // ---- interfaces
  { syntax: 'nameif <name>', modes: IF_MODES, help: 'Name the interface: policies know it by this name', run: (s, [name]) => {
    const d = fw(s);
    const i = iface(s);
    if (!/^[A-Za-z][\w.-]{0,47}$/.test(name!) || name!.toLowerCase() === 'any') throw wrong(name);
    const other = d.interfaceNamed(name!);
    if (other && other !== i) throw new Error(`Name "${name}" is already used by ${other.name}`);
    if (d.failover.link?.iface === i.name) throw new Error('This interface is the failover link');
    if (i.channelGroup) throw new Error(`${i.name} is a member of Port-channel${i.channelGroup.id}; name the port-channel instead`);
    if (i.nameif && i.nameif !== name) forget(d, i.nameif);
    i.nameif = name;
    if (i.securityLevel === undefined) {
      i.securityLevel = name!.toLowerCase() === 'inside' ? 100 : 0;
      return `INFO: Security level for "${name}" set to ${i.securityLevel} by default.`;
    }
  } },
  { syntax: 'no nameif', modes: IF_MODES, help: 'Take the interface out of use', run: (s) => {
    const i = iface(s);
    if (i.nameif) forget(fw(s), i.nameif);
    i.nameif = i.securityLevel = undefined;
  } },
  { syntax: 'security-level <0-100>', modes: IF_MODES, help: 'Trust: 0 for the Internet, 100 for the inside', run: (s, [n]) => {
    fw(s);
    iface(s).securityLevel = int(n, 0, 100);
  } },
  { syntax: 'management-only', modes: IF_MODES, help: 'Traffic to the firewall only, never through it', run: (s) => void (iface(s).managementOnly = true) },
  { syntax: 'no management-only', modes: IF_MODES, help: 'Let traffic through this interface', run: (s) => void (iface(s).managementOnly = undefined) },
  { syntax: 'vlan <vlan>', modes: ['config-subif'], help: '802.1Q VLAN of this sub-interface', run: (s, [v]) => void Object.assign(iface(s), { encapVlan: vlanId(v), encapNative: false }) },
  { syntax: 'ip address <ip> <mask>', modes: IF_MODES, help: 'Set the IPv4 address and mask', run: (s, [a, m]) => setAddress(s, a, m) },
  { syntax: 'ip address <ip> <mask> standby <ip>', modes: IF_MODES, help: 'Addresses of the active and the standby unit', run: (s, [a, m, b]) => setAddress(s, a, m, b) },
  { syntax: 'ip address dhcp setroute', modes: IF_MODES, help: 'Address and default route from a DHCP server', run: (s) => fw(s).enableDhcpClient(iface(s)) },
  { syntax: 'no ip address', modes: IF_MODES, help: 'Remove the IPv4 address', run: (s) => {
    const i = iface(s);
    if (i.dhcpClient) fw(s).disableDhcpClient(i);
    if (i.pppoe) Object.assign(i.pppoe, { client: undefined, setroute: undefined });
    i.ip = i.failoverIp = undefined;
  } },
  { syntax: 'channel-group <n> mode <mode>', modes: L2_IF_MODES, help: 'Bundle this port into a port-channel: active | passive (LACP) | on', choices: ['active', 'passive', 'on'], run: (s, [n, mode]) => fw(s).joinChannel(iface(s), int(n, 1, 48), oneOf(mode, ['active', 'passive', 'on']) as 'active') },
  ...['no channel-group', 'no channel-group <n>', 'no channel-group <n> mode <mode>'].map((syntax): Command => ({ syntax, modes: L2_IF_MODES, help: 'Leave the port-channel', run: (s) => fw(s).leaveChannel(iface(s)) })),
  { syntax: 'show port-channel', modes: EXEC, help: 'Port-channels, their members and which ones carry traffic', run: (s) => showPortChannels(fw(s)) },
  { syntax: 'show port-channel summary', modes: EXEC, help: 'Port-channels, their members and which ones carry traffic', run: (s) => showPortChannels(fw(s)) },
  { syntax: 'show lacp neighbor', modes: EXEC, help: 'The device at the other end of each member', run: (s) => showLacpNeighbors(fw(s)) },
  { syntax: 'same-security-traffic permit <scope>', modes: ['config'], help: 'inter-interface | intra-interface', choices: ['inter-interface', 'intra-interface'], run: (s, [w]) => void (fw(s).engine.sameSecurity[scope(w)] = true) },
  { syntax: 'no same-security-traffic permit <scope>', modes: ['config'], help: 'inter-interface | intra-interface', choices: ['inter-interface', 'intra-interface'], run: (s, [w]) => void (fw(s).engine.sameSecurity[scope(w)] = false) },

  // ---- objects
  { syntax: 'object network <name>', modes: CONFIG_MODES, help: 'A named host, subnet or range', run: (s, [name]) => {
    const { policy } = fw(s).engine;
    if (policy.services.has(name!)) throw new Error(`object ${name} exists with another type`);
    if (!policy.networks.has(name!)) policy.networks.set(name!, { name: name! });
    s.currentName = name;
    s.mode = 'config-network-object';
  } },
  { syntax: 'object service <name>', modes: CONFIG_MODES, help: 'A named service', run: (s, [name]) => {
    const { policy } = fw(s).engine;
    if (policy.networks.has(name!)) throw new Error(`object ${name} exists with another type`);
    if (!policy.services.has(name!)) policy.services.set(name!, { name: name! });
    s.currentName = name;
    s.mode = 'config-service-object';
  } },
  { syntax: 'no object network <name>', modes: ['config'], help: 'Delete an object', run: (s, [name]) => removeNamed(s, name!, 'object') },
  { syntax: 'no object service <name>', modes: ['config'], help: 'Delete an object', run: (s, [name]) => removeNamed(s, name!, 'object') },
  { syntax: 'host <ip>', modes: NET_OBJ, help: 'One address, IPv4 or IPv6', run: (s, [a]) => setValue(s, { k: 'host', ip: anyAddress(a!) }) },
  { syntax: 'subnet <prefix>', modes: NET_OBJ, help: 'An IPv6 network: X:X::/<0-128>', run: (s, [n]) => setValue(s, { k: 'subnet', ...network6(n!) }) },
  { syntax: 'no subnet <prefix>', modes: NET_OBJ, help: 'Remove the network', run: (s) => clearValue(s) },
  { syntax: 'subnet <network> <mask>', modes: NET_OBJ, help: 'A network and its mask', run: (s, [n, m]) => {
    const net = network(n, m);
    setValue(s, { k: 'subnet', ip: net.network, prefix: net.prefix });
  } },
  { syntax: 'range <low> <high>', modes: NET_OBJ, help: 'First and last address', run: (s, [a, b]) => {
    const [from, to] = [anyAddress(a!), anyAddress(b!)];
    if (isV6(from) !== isV6(to)) throw new Error('Both ends of a range are of the same version of IP');
    const n = (x: string) => (isV6(x) ? parseIpv6(x) : BigInt(ipToInt(x)));
    if (n(from) > n(to)) throw new Error('The first address is higher than the last');
    setValue(s, { k: 'range', from, to });
  } },
  { syntax: 'no host <ip>', modes: NET_OBJ, help: 'Remove the address', run: (s) => clearValue(s) },
  { syntax: 'no subnet <network> <mask>', modes: NET_OBJ, help: 'Remove the network', run: (s) => clearValue(s) },
  { syntax: 'no range <low> <high>', modes: NET_OBJ, help: 'Remove the range', run: (s) => clearValue(s) },
  { syntax: 'description <text...>', modes: [...NET_OBJ, 'config-service-object', ...ALL_GRP], help: 'What this object is for', run: (s, [t]) => void (described(s).description = t) },
  { syntax: 'no description', modes: [...NET_OBJ, 'config-service-object', ...ALL_GRP], help: 'Remove the description', run: (s) => void (described(s).description = undefined) },
  { syntax: 'nat <pair> static <mapped...>', modes: NET_OBJ, help: '(real,mapped) static <address|object|interface> [service tcp|udp <real port> <mapped port>]', run: (s, [pair, rest]) => objectNat(s, pair!, 'static', rest!) },
  { syntax: 'nat <pair> dynamic <mapped...>', modes: NET_OBJ, help: '(real,mapped) dynamic interface [ipv6]|<object>', run: (s, [pair, rest]) => objectNat(s, pair!, 'dynamic', rest!) },
  { syntax: 'no nat', modes: NET_OBJ, help: 'Remove the translation of this object', run: (s) => void fw(s).engine.nat.byObject.delete(editing(s)) },
  { syntax: 'no nat <rule...>', modes: NET_OBJ, help: 'Remove the translation of this object', run: (s) => void fw(s).engine.nat.byObject.delete(editing(s)) },
  { syntax: 'service <service...>', modes: ['config-service-object'], help: 'tcp|udp [source <ports>] [destination <ports>] | icmp [type]', run: (s, [rest]) => void (fw(s).engine.policy.services.get(editing(s))!.service = parseService(split(rest))) },
  { syntax: 'object-group network <name>', modes: CONFIG_MODES, help: 'A group of hosts and networks', run: (s, [name]) => openGroup(s, name!, 'network') },
  { syntax: 'object-group service <name>', modes: CONFIG_MODES, help: 'A group of services', run: (s, [name]) => openGroup(s, name!, 'service') },
  { syntax: 'object-group service <name> <protocol>', modes: CONFIG_MODES, help: 'A group of ports of tcp, udp or both', choices: ['tcp', 'udp', 'tcp-udp'], run: (s, [name, p]) => openGroup(s, name!, 'service', p) },
  { syntax: 'object-group protocol <name>', modes: CONFIG_MODES, help: 'A group of protocols', run: (s, [name]) => openGroup(s, name!, 'protocol') },
  { syntax: 'object-group icmp-type <name>', modes: CONFIG_MODES, help: 'A group of ICMP messages', run: (s, [name]) => openGroup(s, name!, 'icmp-type') },
  { syntax: 'no object-group protocol <name>', modes: ['config'], help: 'Delete a group', run: (s, [name]) => removeNamed(s, name!, 'group') },
  { syntax: 'no object-group icmp-type <name>', modes: ['config'], help: 'Delete a group', run: (s, [name]) => removeNamed(s, name!, 'group') },
  { syntax: 'protocol-object <protocol>', modes: PROTO_GRP, help: FW_PROTOCOLS.join(' | '), choices: [...FW_PROTOCOLS], run: (s, [p]) => addMember(s, { k: 'service', service: parseService([p!]) }) },
  { syntax: 'no protocol-object <protocol>', modes: PROTO_GRP, help: 'Remove a member', run: (s, [p]) => removeMember(s, { k: 'service', service: parseService([p!]) }) },
  { syntax: 'icmp-object <type>', modes: ICMP_GRP, help: Object.keys(ICMP_TYPES).join(' | '), choices: Object.keys(ICMP_TYPES), run: (s, [t]) => addMember(s, { k: 'service', service: parseService(['icmp', t!]) }) },
  { syntax: 'no icmp-object <type>', modes: ICMP_GRP, help: 'Remove a member', run: (s, [t]) => removeMember(s, { k: 'service', service: parseService(['icmp', t!]) }) },
  ...(['', 'v4 ', 'v6 '] as const).map((v): Command => ({ syntax: `fqdn ${v}<name>`, modes: NET_OBJ, help: 'Whatever addresses this name has in DNS (needs dns name-server)', run: (s, [n]) => {
    if (!/^[\w-]+(\.[\w-]+)+$/.test(n!)) throw wrong(n);
    if (fw(s).engine.nat.byObject.has(editing(s))) throw new Error('An fqdn object cannot be translated');
    setValue(s, { k: 'fqdn', name: n!.toLowerCase(), ...(v ? { only: v === 'v4 ' ? 4 as const : 6 as const } : {}), ips: [], next: 0 });
    fw(s).resolveObjects(editing(s));
  } })),
  { syntax: 'no fqdn', modes: NET_OBJ, help: 'Remove the name', run: (s) => clearValue(s) },
  { syntax: 'access-list <name> rename <new>', modes: ['config'], help: 'Give a list another name, wherever it is used', run: (s, [from, to]) => {
    const { policy, groups } = fw(s).engine;
    const acl = policy.acls.get(from!);
    if (!acl) throw new Error(`access-list ${from} does not exist`);
    if (policy.acls.has(to!)) throw new Error(`access-list ${to} already exists`);
    policy.acls.delete(from!);
    policy.acls.set(to!, { ...acl, name: to! });
    for (const side of [groups.in, groups.out, groups.control]) for (const [n, a] of side) if (a === from) side.set(n, to!);
    if (groups.global === from) groups.global = to;
    for (const e of fw(s).vpn.maps) if (e.acl === from) e.acl = to;
  } },
  { syntax: 'access-group <acl> in interface <nameif> control-plane', modes: ['config'], help: 'Check traffic to the firewall itself', run: (s, [a, n]) => {
    if (!fw(s).engine.policy.acls.has(a!)) throw new Error(`access-list ${a} does not exist`);
    fw(s).engine.groups.control.set(zone(fw(s), n).nameif!, a!);
  } },
  { syntax: 'no access-group <acl> in interface <nameif> control-plane', modes: ['config'], help: 'Stop checking it', run: (s, [, n]) => void fw(s).engine.groups.control.delete(n!) },
  { syntax: 'no object-group network <name>', modes: ['config'], help: 'Delete a group', run: (s, [name]) => removeNamed(s, name!, 'group') },
  { syntax: 'no object-group service <name>', modes: ['config'], help: 'Delete a group', run: (s, [name]) => removeNamed(s, name!, 'group') },
  { syntax: 'no object-group service <name> <protocol>', modes: ['config'], help: 'Delete a group', run: (s, [name]) => removeNamed(s, name!, 'group') },
  { syntax: 'network-object <address...>', modes: NET_GRP, help: 'host <ip> | <network> <mask> | <ipv6 prefix> | object <name>', run: (s, [t]) => addMember(s, networkMember(s, t!)) },
  { syntax: 'no network-object <address...>', modes: NET_GRP, help: 'Remove a member', run: (s, [t]) => removeMember(s, networkMember(s, t!)) },
  { syntax: 'service-object <service...>', modes: SVC_GRP, help: 'tcp|udp destination eq <port> | icmp | object <name>', run: (s, [t]) => addMember(s, serviceMember(s, t!)) },
  { syntax: 'no service-object <service...>', modes: SVC_GRP, help: 'Remove a member', run: (s, [t]) => removeMember(s, serviceMember(s, t!)) },
  { syntax: 'port-object <ports...>', modes: SVC_GRP, help: 'eq <port> | range <first> <last>', run: (s, [t]) => addMember(s, portMember(t!)) },
  { syntax: 'no port-object <ports...>', modes: SVC_GRP, help: 'Remove a member', run: (s, [t]) => removeMember(s, portMember(t!)) },
  { syntax: 'group-object <name>', modes: ALL_GRP, help: 'Everything in another group', run: (s, [n]) => addMember(s, groupMember(s, n!)) },
  { syntax: 'no group-object <name>', modes: ALL_GRP, help: 'Remove a member', run: (s, [n]) => removeMember(s, { k: 'group', name: n! }) },

  // ---- access lists
  { syntax: 'access-list <name> extended <rule...>', modes: ['config'], help: 'permit|deny <protocol> <source> [ports] <destination> [ports] [log] [inactive]', run: (s, [name, rule]) => addRule(s, name!, rule!) },
  { syntax: 'access-list <name> line <number> extended <rule...>', modes: ['config'], help: 'Put a rule at this place in the list', run: (s, [name, n, rule]) => addRule(s, name!, rule!, n) },
  { syntax: 'access-list <name> remark <text...>', modes: ['config'], help: 'A comment in the list', run: (s, [name, text]) => addRule(s, name!, `remark ${text}`) },
  { syntax: 'access-list <name> line <number> remark <text...>', modes: ['config'], help: 'Put a comment at this place in the list', run: (s, [name, n, text]) => addRule(s, name!, `remark ${text}`, n) },
  { syntax: 'access-list <name> standard <rule...>', modes: ['config'], help: 'permit|deny <network> <mask> | host <ip> | any: networks for split tunnelling', run: (s, [name, rule]) => addRule(s, name!, rule!, undefined, true) },
  { syntax: 'no access-list <name> standard <rule...>', modes: ['config'], help: 'Remove one network', run: (s, [name, rule]) => removeRule(s, name!, rule!, true) },
  { syntax: 'no access-list <name> extended <rule...>', modes: ['config'], help: 'Remove one rule', run: (s, [name, rule]) => removeRule(s, name!, rule!) },
  { syntax: 'no access-list <name> remark <text...>', modes: ['config'], help: 'Remove a comment', run: (s, [name, text]) => removeRule(s, name!, `remark ${text}`) },
  { syntax: 'no access-list <name>', modes: ['config'], help: 'Remove the whole list', run: (s, [name]) => removeList(s, name!) },
  { syntax: 'clear configure access-list <name>', modes: ['config'], help: 'Remove the whole list', run: (s, [name]) => removeList(s, name!) },
  { syntax: 'access-group <acl> <direction> interface <nameif>', modes: ['config'], help: 'Check traffic entering (in) or leaving (out) an interface', run: (s, [a, dir, n]) => bindList(s, a!, dir!, n!, true) },
  { syntax: 'no access-group <acl> <direction> interface <nameif>', modes: ['config'], help: 'Stop using the list there', run: (s, [a, dir, n]) => bindList(s, a!, dir!, n!, false) },
  { syntax: 'access-group <acl> global', modes: ['config'], help: 'Check traffic entering any interface', run: (s, [a]) => {
    if (!fw(s).engine.policy.acls.has(a!)) throw new Error(`access-list ${a} does not exist`);
    fw(s).engine.groups.global = a;
  } },
  { syntax: 'no access-group <acl> global', modes: ['config'], help: 'Remove the global list', run: (s) => void (fw(s).engine.groups.global = undefined) },

  // ---- NAT and routes
  { syntax: 'nat <pair> source <rule...>', modes: ['config'], help: '(real,mapped) source static|dynamic <object> <object|interface|pat-pool <object>> [destination static <mapped> <real>] [service <object> <object>] [dns] [unidirectional] [inactive]', run: (s, [pair, rest]) => addNat(s, pair!, rest!) },
  { syntax: 'nat <pair> <1-2147483647> source <rule...>', modes: ['config'], help: 'Put a rule at this place among the manual rules', run: (s, [pair, n, rest]) => addNat(s, pair!, rest!, n) },
  { syntax: 'nat <pair> after-auto source <rule...>', modes: ['config'], help: 'A rule tried after object NAT', run: (s, [pair, rest]) => addNat(s, pair!, rest!, undefined, true) },
  { syntax: 'nat <pair> after-auto <1-2147483647> source <rule...>', modes: ['config'], help: 'A rule at this place after object NAT', run: (s, [pair, n, rest]) => addNat(s, pair!, rest!, n, true) },
  { syntax: 'no nat <pair> source <rule...>', modes: ['config'], help: 'Remove a twice NAT rule', run: (s, [pair, rest]) => dropNat(s, pair!, rest!) },
  { syntax: 'no nat <pair> after-auto source <rule...>', modes: ['config'], help: 'Remove a rule of the last section', run: (s, [pair, rest]) => dropNat(s, pair!, rest!, true) },
  { syntax: 'route <nameif> <network> <mask> <gateway>', modes: ['config'], help: 'Static route out of a named interface (0 0 for the default route)', run: (s, args) => fw(s).addStaticRoute(staticRoute(s, args)) },
  { syntax: 'route <nameif> <network> <mask> <gateway> <distance>', modes: ['config'], help: 'Static route with an administrative distance', run: (s, args) => fw(s).addStaticRoute(staticRoute(s, args)) },
  { syntax: 'route <nameif> <network> <mask> <gateway> <distance> track <1-1000>', modes: ['config'], help: 'Static route that goes away when a track object is down', run: (s, args) => fw(s).addStaticRoute({ ...staticRoute(s, args), track: int(args[5], 1, 1000) }) },
  { syntax: 'no route <nameif> <network> <mask> <gateway> <distance> track <1-1000>', modes: ['config'], help: 'Remove a static route', run: (s, args) => fw(s).removeStaticRoute(staticRoute(s, args)) },
  { syntax: 'no route <nameif> <network> <mask> <gateway>', modes: ['config'], help: 'Remove a static route', run: (s, args) => fw(s).removeStaticRoute(staticRoute(s, args)) },
  { syntax: 'no route <nameif> <network> <mask> <gateway> <distance>', modes: ['config'], help: 'Remove a static route', run: (s, args) => fw(s).removeStaticRoute(staticRoute(s, args)) },

  // ---- inspection, limits, timeouts, web filter
  { syntax: 'timeout <what> <time>', modes: ['config'], help: 'conn | half-closed | embryonic | udp | icmp, as hh:mm:ss', run: (s, [w, t]) => void (fw(s).engine.timeouts[timeoutKey(w)] = duration(t)) },
  ...['no timeout <what>', 'no timeout <what> <time>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Back to the default', run: (s, [w]) => {
    const k = timeoutKey(w);
    fw(s).engine.timeouts[k] = DEFAULT_TIMEOUTS[k];
  } })),
  { syntax: 'url-filter <name>', modes: CONFIG_MODES, help: 'A list of web sites to allow or block', run: (s, [name]) => {
    const { filters } = fw(s).engine;
    if (!filters.has(name!)) filters.set(name!, new WebFilter(name!));
    s.currentName = name;
    s.mode = 'config-url-filter';
  } },
  { syntax: 'no url-filter <name>', modes: ['config'], help: 'Delete a web filter', run: (s, [name]) => {
    const e = fw(s).engine;
    if (e.activeFilter === name) throw new Error(`url-filter ${name} is in use by policy-map global_policy`);
    if (!e.filters.delete(name!)) throw new Error(`url-filter ${name} does not exist`);
  } },
  ...(['permit', 'deny'] as const).flatMap((action): Command[] => [
    { syntax: `${action} domain <domain>`, modes: FILTER, help: 'A domain and everything under it (* for every site)', run: (s, [d]) => {
      const f = fw(s).engine.filters.get(editing(s))!;
      const domain = d!.toLowerCase().replace(/^\*\./, '');
      if (domain !== '*' && !/^[\w-]+(\.[\w-]+)*$/.test(domain)) throw wrong(d);
      const old = f.rules.findIndex((r) => r.domain === domain && r.path === undefined);
      if (old >= 0) f.rules.splice(old, 1);
      f.rules.push({ action, domain, hits: 0 });
    } },
    { syntax: `no ${action} domain <domain>`, modes: FILTER, help: 'Remove a domain', run: (s, [d]) => {
      const f = fw(s).engine.filters.get(editing(s))!;
      const k = f.rules.findIndex((r) => r.action === action && r.path === undefined && r.domain === d!.toLowerCase().replace(/^\*\./, ''));
      if (k < 0) throw new Error('No such rule');
      f.rules.splice(k, 1);
    } },
    { syntax: `${action} url <address>`, modes: FILTER, help: 'One part of a site: <domain>/<path> and everything under it, /ad* for a beginning. HTTPS has to be decrypted (ssl-policy)', run: (s, [t]) => {
      const f = fw(s).engine.filters.get(editing(s))!;
      const at = page(t!);
      const old = f.rules.findIndex((r) => r.domain === at.domain && r.path === at.path);
      if (old >= 0) f.rules.splice(old, 1);
      f.rules.push({ action, ...at, hits: 0 });
    } },
    { syntax: `no ${action} url <address>`, modes: FILTER, help: 'Remove that part of a site', run: (s, [t]) => {
      const f = fw(s).engine.filters.get(editing(s))!;
      const at = page(t!);
      const k = f.rules.findIndex((r) => r.action === action && r.domain === at.domain && r.path === at.path);
      if (k < 0) throw new Error('No such rule');
      f.rules.splice(k, 1);
    } },
    { syntax: `default ${action}`, modes: FILTER, help: 'What happens to sites that are not listed', run: (s) => void (fw(s).engine.filters.get(editing(s))!.fallback = action) },
    { syntax: `no default ${action}`, modes: FILTER, help: 'Allow sites that are not listed', run: (s) => void (fw(s).engine.filters.get(editing(s))!.fallback = 'permit') },
  ]),

  // ---- management access
  ...MANAGEMENT,
  { syntax: 'icmp <action> <source...>', modes: ['config'], help: 'permit|deny any|host <ip>|<network> <mask> <nameif>: who may ping the firewall', run: (s, [a, rest]) => {
    const r = icmpRule(s, a, rest);
    const { icmpRules } = fw(s);
    if (!icmpRules.some((x) => JSON.stringify(x) === JSON.stringify(r))) icmpRules.push(r);
  } },
  { syntax: 'no icmp <action> <source...>', modes: ['config'], help: 'Remove a rule about pings to the firewall', run: (s, [a, rest]) => {
    const want = JSON.stringify(icmpRule(s, a, rest));
    const { icmpRules } = fw(s);
    const k = icmpRules.findIndex((x) => JSON.stringify(x) === want);
    if (k >= 0) icmpRules.splice(k, 1);
  } },
  { syntax: 'ipv6 icmp <action> <source...>', modes: ['config'], help: 'permit|deny any|host <ipv6>|<prefix> <nameif>: who may ping the firewall over IPv6', run: (s, [a, rest]) => {
    const r = icmpRule6(s, a, rest);
    const { icmpRules } = fw(s);
    if (!icmpRules.some((x) => JSON.stringify(x) === JSON.stringify(r))) icmpRules.push(r);
  } },
  { syntax: 'no ipv6 icmp <action> <source...>', modes: ['config'], help: 'Remove a rule about IPv6 pings to the firewall', run: (s, [a, rest]) => {
    const want = JSON.stringify(icmpRule6(s, a, rest));
    const { icmpRules } = fw(s);
    const k = icmpRules.findIndex((x) => JSON.stringify(x) === want);
    if (k >= 0) icmpRules.splice(k, 1);
  } },
  { syntax: 'ipv6 route <nameif> <prefix> <gateway>', modes: ['config'], help: 'IPv6 static route out of a named interface (::/0 for the default route)', run: (s, args) => fw(s).ipv6.addStatic(route6(s, args)) },
  { syntax: 'ipv6 route <nameif> <prefix> <gateway> <distance>', modes: ['config'], help: 'IPv6 static route with an administrative distance', run: (s, args) => fw(s).ipv6.addStatic(route6(s, args)) },
  ...['no ipv6 route <nameif> <prefix> <gateway>', 'no ipv6 route <nameif> <prefix> <gateway> <distance>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove an IPv6 static route', run: (s, args) => fw(s).ipv6.removeStatic(route6(s, args)) })),
  { syntax: 'network <network> <mask> area <area>', modes: ['config-router'], help: 'Enable OSPF on interfaces in this network (mask or wildcard)', run: (s, args) => ospfNetwork(s, args, true) },
  { syntax: 'no network <network> <mask> area <area>', modes: ['config-router'], help: 'Remove a network statement', run: (s, args) => ospfNetwork(s, args, false) },

  // ---- VPN
  { syntax: 'crypto ikev2 policy <number>', modes: CONFIG_MODES, help: 'Encryption of the negotiation', run: (s, [n]) => {
    const seq = int(n, 1, 65535);
    const { policies } = fw(s).vpn;
    if (!policies.has(seq)) policies.set(seq, { seq, encryption: 'aes-256', integrity: 'sha256', group: 14, lifetime: 86_400 });
    s.currentName = String(seq);
    s.mode = 'config-ikev2-policy';
  } },
  { syntax: 'no crypto ikev2 policy <number>', modes: ['config'], help: 'Delete the policy', run: (s, [n]) => void fw(s).vpn.policies.delete(int(n, 1, 65535)) },
  { syntax: 'encryption <algorithm>', modes: IKE, help: IKE_ENCRYPTION.join(' | '), choices: [...IKE_ENCRYPTION], run: (s, [w]) => void (ikePolicy(s).encryption = oneOf(w, IKE_ENCRYPTION)) },
  { syntax: 'integrity <algorithm>', modes: IKE, help: IKE_INTEGRITY.join(' | '), choices: [...IKE_INTEGRITY], run: (s, [w]) => void (ikePolicy(s).integrity = oneOf(w, IKE_INTEGRITY)) },
  { syntax: 'group <number>', modes: IKE, help: `Diffie-Hellman group: ${DH_GROUPS.join(' | ')}`, run: (s, [w]) => {
    const g = int(w, 1, 24);
    if (!DH_GROUPS.includes(g as 14)) throw wrong(w);
    ikePolicy(s).group = g;
  } },
  { syntax: 'lifetime seconds <seconds>', modes: IKE, help: 'How long a tunnel lives before it is negotiated again', run: (s, [n]) => void (ikePolicy(s).lifetime = int(n, 120, 2_147_483_647)) },
  { syntax: 'crypto ikev2 enable <nameif>', modes: ['config'], help: 'Answer and start negotiations on this interface', run: (s, [n]) => void fw(s).vpn.enabled.add(zone(fw(s), n).nameif!) },
  { syntax: 'no crypto ikev2 enable <nameif>', modes: ['config'], help: 'Stop negotiating on this interface', run: (s, [n]) => void fw(s).vpn.enabled.delete(n!) },
  { syntax: 'crypto ipsec ikev2 ipsec-proposal <name>', modes: CONFIG_MODES, help: 'Encryption of the traffic itself', run: (s, [n]) => {
    const { proposals } = fw(s).vpn;
    if (!proposals.has(n!)) proposals.set(n!, { name: n!, encryption: 'aes-256', integrity: 'sha' });
    s.currentName = n;
    s.mode = 'config-ipsec-proposal';
  } },
  { syntax: 'no crypto ipsec ikev2 ipsec-proposal <name>', modes: ['config'], help: 'Delete the proposal', run: (s, [n]) => void fw(s).vpn.proposals.delete(n!) },
  { syntax: 'protocol esp encryption <algorithm>', modes: PROPOSAL, help: IKE_ENCRYPTION.join(' | '), choices: [...IKE_ENCRYPTION], run: (s, [w]) => void (fw(s).vpn.proposals.get(editing(s))!.encryption = oneOf(w, IKE_ENCRYPTION)) },
  { syntax: 'protocol esp integrity <algorithm>', modes: PROPOSAL, help: IKE_INTEGRITY.join(' | '), choices: [...IKE_INTEGRITY], run: (s, [w]) => void (fw(s).vpn.proposals.get(editing(s))!.integrity = oneOf(w, IKE_INTEGRITY)) },
  { syntax: 'crypto map <map> <number> match address <acl>', modes: ['config'], help: 'The traffic that belongs in the tunnel', run: (s, [m, n, a]) => {
    if (!fw(s).engine.policy.acls.has(a!)) throw new Error(`access-list ${a} does not exist`);
    fw(s).vpn.entry(m!, int(n, 1, 65535)).acl = a;
  } },
  { syntax: 'crypto map <map> <number> set peer <addresses...>', modes: ['config'], help: 'The other end of the tunnel: its address, then the ones to fall back to (up to 10)', run: (s, [m, n, p]) => {
    const peers = [...new Set(split(p).map(anyAddress))];
    if (peers.length > 10) throw new Error('At most 10 peers');
    Object.assign(fw(s).vpn.entry(m!, int(n, 1, 65535)), { peers, turn: 0, failed: 0 });
  } },
  { syntax: 'crypto map <map> <number> set ikev2 ipsec-proposal <names...>', modes: ['config'], help: 'Proposals to offer, best first', run: (s, [m, n, names]) => {
    const list = split(names);
    for (const x of list) if (!fw(s).vpn.proposals.has(x)) throw new Error(`ipsec-proposal ${x} does not exist`);
    fw(s).vpn.entry(m!, int(n, 1, 65535)).proposals = list;
  } },
  { syntax: 'crypto dynamic-map <map> <number> set ikev2 ipsec-proposal <names...>', modes: ['config'], help: 'Proposals for computers that connect from anywhere', run: (s, [m, n, names]) => {
    const { dynamic, proposals } = fw(s).vpn;
    const list = split(names);
    for (const x of list) if (!proposals.has(x)) throw new Error(`ipsec-proposal ${x} does not exist`);
    if (!dynamic.has(m!)) dynamic.set(m!, new Map());
    dynamic.get(m!)!.set(int(n, 1, 65535), list);
  } },
  ...['no crypto dynamic-map <map> <number>', 'no crypto dynamic-map <map> <number> set ikev2 ipsec-proposal <names...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove an entry', run: (s, [m, n]) => {
    const { dynamic, maps } = fw(s).vpn;
    const entries = dynamic.get(m!);
    if (!entries?.has(int(n, 1, 65535))) return;
    if (entries.size === 1 && maps.some((e) => e.dynamic === m)) throw new Error(`crypto dynamic-map ${m} is used by crypto map ${maps.find((e) => e.dynamic === m)!.map}`);
    entries.delete(Number(n));
    if (!entries.size) dynamic.delete(m!);
  } })),
  { syntax: 'crypto map <map> <number> ipsec-isakmp dynamic <name>', modes: ['config'], help: 'Let computers connect with IPsec, as this dynamic map says', run: (s, [m, n, d]) => {
    if (!fw(s).vpn.dynamic.has(d!)) throw new Error(`crypto dynamic-map ${d} does not exist`);
    fw(s).vpn.entry(m!, int(n, 1, 65535)).dynamic = d;
  } },
  { syntax: 'crypto map <map> interface <nameif>', modes: ['config'], help: 'Use the map on this interface', run: (s, [m, n]) => {
    if (!fw(s).vpn.maps.some((e) => e.map === m)) throw new Error(`crypto map ${m} does not exist`);
    fw(s).vpn.mapOn.set(zone(fw(s), n).nameif!, m!);
  } },
  { syntax: 'no crypto map <map> interface <nameif>', modes: ['config'], help: 'Take the map off the interface', run: (s, [, n]) => void fw(s).vpn.mapOn.delete(n!) },
  ...['no crypto map <map> <number>', 'no crypto map <map> <number> <part...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove an entry, or one line of it', run: (s, [m, n, part]) => {
    const { maps } = fw(s).vpn;
    const seq = int(n, 1, 65535);
    const e = maps.find((x) => x.map === m && x.seq === seq);
    if (!e) return;
    if (part?.startsWith('match')) e.acl = undefined;
    else if (part?.startsWith('set peer')) {
      const gone = split(part).slice(2);
      e.peers = gone.length ? e.peers.filter((p) => !gone.includes(p)) : [];
      e.turn = 0;
    }
    else if (part?.startsWith('set ikev2')) e.proposals = [];
    else if (part?.startsWith('ipsec-isakmp')) e.dynamic = undefined;
    else if (part) throw wrong(split(part)[0]);
    if (!part || (!e.acl && !e.peers.length && !e.proposals.length && !e.dynamic)) maps.splice(maps.indexOf(e), 1);
  } })),
  { syntax: 'sysopt connection permit-vpn', modes: ['config'], help: 'Traffic from a tunnel skips the interface access lists (default)', run: (s) => void (fw(s).vpn.permitVpn = true) },
  { syntax: 'no sysopt connection permit-vpn', modes: ['config'], help: 'Check traffic from a tunnel like any other', run: (s) => void (fw(s).vpn.permitVpn = false) },
  { syntax: 'tunnel-group <ip> type ipsec-l2l', modes: ['config'], help: 'A site-to-site VPN peer', run: (s, [p]) => {
    const { groups } = fw(s).vpn;
    const peer = anyAddress(p!);
    if (!groups.has(peer)) groups.set(peer, { peer });
  } },
  { syntax: 'tunnel-group <name> ipsec-attributes', modes: CONFIG_MODES, help: 'The key shared with this peer, or IKEv2 for the users of a profile', run: (s, [p]) => {
    if (!fw(s).users.profiles.has(p!) && !fw(s).vpn.groups.has(anyAddress(p!))) throw new Error(`Create it first: tunnel-group ${p} type ipsec-l2l`);
    s.currentName = fw(s).users.profiles.has(p!) ? p : anyAddress(p!);
    s.mode = 'config-tunnel-ipsec';
  } },
  { syntax: 'no tunnel-group <ip>', modes: ['config'], help: 'Remove the peer or the connection profile', run: (s, [p]) => {
    if (!fw(s).users.removeProfile(p!)) fw(s).vpn.groups.delete(p!);
  } },
  { syntax: 'no tunnel-group <ip> <part...>', modes: ['config'], help: 'Remove the peer, or only some of its settings (ipsec-attributes, general-attributes, webvpn-attributes)', run: (s, [p, part]) => {
    const profile = fw(s).users.profiles.get(p!);
    if (profile) {
      if (/^general/i.test(part!)) Object.assign(profile, { pool: undefined, pool6: undefined, servers: undefined, fallback: undefined, policy: undefined });
      else if (/^webvpn/i.test(part!)) Object.assign(profile, { aliases: [], proof: undefined });
      else if (/^ipsec/i.test(part!)) Object.assign(profile, { key: undefined, eap: undefined, trustpoint: undefined });
      else fw(s).users.removeProfile(p!);
      return;
    }
    const g = fw(s).vpn.groups.get(p!);
    if (part?.toLowerCase().startsWith('ipsec')) { if (g) Object.assign(g, { key: undefined, remoteKey: undefined, trustpoint: undefined, certificate: undefined }); } else fw(s).vpn.groups.delete(p!);
  } },
  { syntax: 'ikev2 pre-shared-key <key>', modes: TUNNEL, help: 'The same key on both sides; for users, the key their computers know the firewall by', run: (s, [k]) => {
    const g = keyed(s);
    Object.assign(g, { key: k, trustpoint: undefined }, 'peer' in g ? { remoteKey: k, certificate: undefined } : {});
  } },
  { syntax: 'ikev2 local-authentication pre-shared-key <key>', modes: TUNNEL, help: 'The key we prove ourselves with', run: (s, [k]) => void Object.assign(keyed(s), { key: k, trustpoint: undefined }) },
  { syntax: 'ikev2 remote-authentication pre-shared-key <key>', modes: TUNNEL, help: 'The key the peer has to know; it may differ from ours', run: (s, [k]) => {
    const g = keyed(s);
    if ('aliases' in g) throw new Error('Users log in with a name and password: ikev2 remote-authentication eap query-identity');
    Object.assign(g, { remoteKey: k, certificate: undefined });
  } },
  { syntax: 'ikev2 local-authentication certificate <trustpoint>', modes: TUNNEL, help: 'Prove ourselves with a certificate', run: (s, [t]) => {
    if (!fw(s).pki.trustpoints.has(t!)) throw new Error(`Trustpoint ${t} does not exist (crypto ca trustpoint ${t})`);
    Object.assign(keyed(s), { trustpoint: t, key: undefined });
  } },
  { syntax: 'ikev2 remote-authentication certificate', modes: TUNNEL, help: 'The peer shows a certificate that one of our authorities signed', run: (s) => {
    const g = keyed(s);
    if ('aliases' in g) throw new Error('For users: tunnel-group <name> webvpn-attributes, then authentication certificate');
    Object.assign(g, { certificate: true, remoteKey: undefined });
  } },
  { syntax: 'no ikev2 remote-authentication certificate', modes: TUNNEL, help: 'Do not accept certificates', run: (s) => {
    const g = keyed(s);
    if (!('aliases' in g)) g.certificate = undefined;
  } },
  ...['no ikev2 local-authentication certificate', 'no ikev2 local-authentication certificate <trustpoint>'].map((syntax): Command => ({ syntax, modes: TUNNEL, help: 'Do not use the certificate', run: (s) => void (keyed(s).trustpoint = undefined) })),
  ...['no ikev2 remote-authentication pre-shared-key', 'no ikev2 remote-authentication pre-shared-key <key>'].map((syntax): Command => ({ syntax, modes: TUNNEL, help: 'Remove the key of the peer', run: (s) => {
    const g = keyed(s);
    if (!('aliases' in g)) g.remoteKey = undefined;
  } })),
  ...['ikev2 remote-authentication eap', 'ikev2 remote-authentication eap query-identity'].map((syntax): Command => ({ syntax, modes: TUNNEL, help: 'Users log in with a name and password', run: (s) => {
    const g = keyed(s);
    if (!('aliases' in g)) throw new Error('Only for a tunnel-group of type remote-access');
    g.eap = true;
  } })),
  ...['no ikev2 remote-authentication eap', 'no ikev2 remote-authentication eap query-identity'].map((syntax): Command => ({ syntax, modes: TUNNEL, help: 'No IKEv2 logins for this profile', run: (s) => {
    const g = keyed(s);
    if ('aliases' in g) g.eap = undefined;
  } })),
  ...['no ikev2 pre-shared-key', 'no ikev2 pre-shared-key <key>', 'no ikev2 local-authentication pre-shared-key', 'no ikev2 local-authentication pre-shared-key <key>'].map((syntax): Command => ({ syntax, modes: TUNNEL, help: 'Remove the key', run: (s) => {
    const g = keyed(s);
    Object.assign(g, { key: undefined }, 'peer' in g && !syntax.includes('local') ? { remoteKey: undefined } : {});
  } })),

  // ---- failover
  { syntax: 'failover', modes: ['config'], help: 'Turn failover on', run: (s) => fw(s).failover.enable() },
  { syntax: 'no failover', modes: ['config'], help: 'Turn failover off', run: (s) => fw(s).failover.disable() },
  { syntax: 'failover lan unit <unit>', modes: ['config'], help: 'primary | secondary', choices: ['primary', 'secondary'], run: (s, [u]) => {
    const f = fw(s).failover;
    const unit = oneOf(u, ['primary', 'secondary']) as 'primary' | 'secondary';
    if (f.enabled && unit !== f.unit) throw new Error('Turn failover off first (no failover)');
    f.unit = unit;
  } },
  { syntax: 'no failover lan unit <unit>', modes: ['config'], help: 'Back to secondary', run: (s) => void (fw(s).failover.unit = 'secondary') },
  { syntax: 'failover lan interface <name> <interface>', modes: ['config'], help: 'The link to the other unit', run: (s, [name, n]) => {
    const d = fw(s);
    const i = d.iface(n!);
    if (i.nameif) throw new Error(`${i.name} is in use as "${i.nameif}"`);
    d.failover.link = { name: name!, iface: i.name };
    i.adminUp = true;
    return `INFO: Non-failover interface config is cleared on ${i.name} and its sub-interfaces`;
  } },
  { syntax: 'no failover lan interface <name> <interface>', modes: ['config'], help: 'Remove the failover link', run: (s) => {
    const f = fw(s).failover;
    if (f.enabled) throw new Error('Turn failover off first (no failover)');
    f.link = f.linkIp = undefined;
  } },
  { syntax: 'failover interface ip <name> <ip> <mask> standby <ip>', modes: ['config'], help: 'Addresses of the failover link', run: (s, [name, a, m, b]) => {
    const f = fw(s).failover;
    if (f.link?.name !== name) throw new Error(`Interface ${name} is not the failover link`);
    parsePrefix(m!);
    f.linkIp = { active: ip(a), standby: ip(b), mask: ip(m) };
  } },
  { syntax: 'no failover interface ip <name> <rest...>', modes: ['config'], help: 'Remove the addresses of the failover link', run: (s) => void (fw(s).failover.linkIp = undefined) },
  { syntax: 'monitor-interface <nameif>', modes: ['config'], help: 'A failure here counts for failover (default)', run: (s, [n]) => void fw(s).failover.unmonitored.delete(n!) },
  { syntax: 'no monitor-interface <nameif>', modes: ['config'], help: 'Ignore this interface for failover', run: (s, [n]) => void fw(s).failover.unmonitored.add(zone(fw(s), n).nameif!) },
  { syntax: 'failover active', modes: ['privileged'], help: 'Make this unit the active one', run: (s) => fw(s).failover.request(true) },
  { syntax: 'no failover active', modes: ['privileged'], help: 'Hand over to the other unit', run: (s) => fw(s).failover.request(false) },
  { syntax: 'show failover', modes: EXEC, help: 'State of the firewall pair', run: (s) => showFailover(fw(s)) },

  // ---- exec
  { syntax: 'packet-tracer input <nameif> <protocol> <packet...>', modes: ['privileged'], help: 'tcp|udp <source> <port> <destination> <port> | icmp <source> 8 0 <destination>: what would happen to this packet', run: (s, [n, p, rest]) => packetTracer(s, n!, p!, rest!) },
  { syntax: 'show conn', modes: EXEC, help: 'Connections passing through the firewall', run: (s) => showConn(fw(s)) },
  { syntax: 'show conn count', modes: EXEC, help: 'How many connections there are', run: (s) => showConn(fw(s)).split('\n')[0]! },
  { syntax: 'show conn address <ip>', modes: EXEC, help: 'Connections of one host', run: (s, [a]) => showConn(fw(s), ip(a)) },
  { syntax: 'clear conn', modes: ['privileged'], help: 'Drop every connection', run: (s) => `${fw(s).engine.clear()} connection(s) deleted.` },
  { syntax: 'clear conn address <ip>', modes: ['privileged'], help: 'Drop the connections of one host', run: (s, [a]) => `${fw(s).engine.clear((c) => c.src === ip(a) || c.dst === a)} connection(s) deleted.` },
  { syntax: 'show xlate', modes: EXEC, help: 'Address translations in use', run: (s) => showXlate(fw(s)) },
  { syntax: 'clear xlate', modes: ['privileged'], help: 'Forget dynamic translations and their connections', run: (s) => {
    const { engine } = fw(s);
    engine.clear((c) => c.mappedSrc !== c.src || c.mappedSrcPort !== c.srcPort);
    engine.nat.xlates.length = 0;
  } },
  { syntax: 'show nat', modes: EXEC, help: 'NAT rules and how often they were used', run: (s) => showNat(fw(s)) },
  { syntax: 'show access-list', modes: EXEC, help: 'Access lists with hit counts', run: (s) => showAccessList(fw(s)) },
  { syntax: 'show access-list <name>', modes: EXEC, help: 'One access list with hit counts', run: (s, [n]) => showAccessList(fw(s), n) },
  { syntax: 'clear access-list <name> counters', modes: ['privileged'], help: 'Reset hit counts', run: (s, [n]) => {
    const acl = fw(s).engine.policy.acls.get(n!);
    if (!acl) throw new Error(`access-list ${n} does not exist`);
    for (const e of acl.entries) e.hits = 0;
  } },
  { syntax: 'show nameif', modes: EXEC, help: 'Interface names and security levels', run: (s) => showNameif(fw(s)) },
  { syntax: 'show interface ip brief', modes: EXEC, help: 'Address and state of every interface', run: (s) => showIpIntBrief(fw(s)) },
  { syntax: 'show route', modes: EXEC, help: 'Routing table with interface names', run: (s) => showRoute(fw(s)) },
  { syntax: 'show url-filter', modes: EXEC, help: 'Web filters and what they matched', run: (s) => showFilters(fw(s)) },
  { syntax: 'show asp drop', modes: EXEC, help: 'Why packets were dropped', run: (s) => showDrops(fw(s)) },
  { syntax: 'clear asp drop', modes: ['privileged'], help: 'Reset the drop counters', run: (s) => fw(s).engine.drops.clear() },
  { syntax: 'show firewall', modes: EXEC, help: 'Firewall mode', run: () => 'Firewall mode: Router' },
  { syntax: 'show timeout', modes: EXEC, help: 'Connection timeouts', run: (s) => (Object.keys(DEFAULT_TIMEOUTS) as (keyof Timeouts)[]).map((k) => `timeout ${TIMEOUT_WORDS[k]} ${clock(fw(s).engine.timeouts[k])}`).join('\n') },
  { syntax: 'shun <ip>', modes: ['privileged'], help: 'Drop everything from a host at once', run: (s, [a]) => {
    const d = fw(s);
    d.engine.shunned.add(ip(a));
    d.engine.clear((c) => c.src === a);
    return `Shun ${a} added in context: single_vf\nShun ${a} successful`;
  } },
  { syntax: 'no shun <ip>', modes: ['privileged'], help: 'Let a host talk again', run: (s, [a]) => void fw(s).engine.shunned.delete(a!) },
  { syntax: 'show shun', modes: EXEC, help: 'Hosts that are shunned', run: (s) => [...fw(s).engine.shunned].map((a) => `shun ${a} 0.0.0.0 0 0 0`).join('\n') },
  { syntax: 'show crypto ikev2 sa', modes: EXEC, help: 'Negotiations with VPN peers', run: (s) => showIkeSa(fw(s)) },
  { syntax: 'show crypto ipsec sa', modes: EXEC, help: 'Tunnels and the traffic in them', run: (s) => showIpsecSa(fw(s)) },
  { syntax: 'clear crypto ikev2 sa', modes: ['privileged'], help: 'Take all tunnels down', run: (s) => dropTunnels(s) },
  { syntax: 'clear crypto ipsec sa', modes: ['privileged'], help: 'Take all tunnels down', run: (s) => dropTunnels(s) },
  { syntax: 'show running-config <section...>', modes: ['privileged'], help: 'Part of the configuration: access-list, object, nat, crypto, failover ...', run: (s, [t]) => runningSection(fw(s), t!) },
];

const scope = (w: string | undefined): 'inter' | 'intra' => (abbrev(w, 'inter-interface') && w!.length > 3 ? 'inter' : abbrev(w, 'intra-interface') && w!.length > 3 ? 'intra' : (() => { throw wrong(w); })());

function described(s: Session): { description?: string } {
  const { policy } = fw(s).engine;
  const n = editing(s);
  return (s.mode === 'config-network-object' ? policy.networks.get(n) : s.mode === 'config-service-object' ? policy.services.get(n) : policy.groups.get(n))!;
}

function dropTunnels(s: Session): void {
  const { vpn } = fw(s);
  for (const peer of [...vpn.tunnels.keys()]) vpn.drop(peer, 'Administrator Reset');
}

function icmpRule(s: Session, action: string | undefined, text: string | undefined) {
  const w = new WordReader(split(text));
  const verdict = oneOf(action, ['permit', 'deny']) as 'permit' | 'deny';
  const first = w.next();
  const where = first.toLowerCase() === 'any' ? { network: '0.0.0.0', prefix: 0 } : first.toLowerCase() === 'host' ? { network: ip(w.next()), prefix: 32 } : network(first, w.next());
  if (w.peek() !== undefined && w.peek()! in ICMP_TYPES) w.next();
  const nameif = zone(fw(s), w.next()).nameif!;
  if (!w.done) throw wrong(w.peek());
  return { action: verdict, ...where, nameif };
}

function icmpRule6(s: Session, action: string | undefined, text: string | undefined) {
  const w = new WordReader(split(text));
  const verdict = oneOf(action, ['permit', 'deny']) as 'permit' | 'deny';
  const spec = fw(s).engine.policy.parseAddress(w);
  if ((spec.k !== 'any' && spec.k !== 'host' && spec.k !== 'net') || (spec.k !== 'any' && !isV6(spec.ip))) throw new Error('Give any, host <ipv6 address> or an IPv6 prefix');
  if (w.peek() !== undefined && w.peek()! in ICMP_TYPES) w.next();
  const nameif = zone(fw(s), w.next()).nameif!;
  if (!w.done) throw wrong(w.peek());
  return { action: verdict, network: spec.k === 'any' ? '::' : spec.ip, prefix: spec.k === 'any' ? 0 : spec.k === 'host' ? 128 : spec.prefix, nameif };
}

function route6(s: Session, [nameif, prefixText, gateway, ad]: string[]): Ipv6StaticRoute {
  const { ip: net, prefix } = network6(prefixText!);
  if (!isV6(gateway ?? '')) throw wrong(gateway);
  return { network: net, prefix, nextHop: anyAddress(gateway!), exitInterface: zone(fw(s), nameif).name, ad: ad === undefined ? 1 : int(ad, 1, 254) };
}

/** Firewalls write OSPF networks with a mask; a wildcard is taken too. */
function ospfNetwork(s: Session, [net, mask, area]: string[], on: boolean): void {
  const p = s.currentOspf!;
  const address = ip(net);
  const octets = ip(mask).split('.').map(Number);
  const isMask = /^1*0*$/.test(octets.map((o) => o.toString(2).padStart(8, '0')).join('')) && mask !== '0.0.0.0';
  const wildcard = isMask ? octets.map((o) => 255 - o).join('.') : mask!;
  const id = /^\d+$/.test(area!) ? int(area, 0, 4_294_967_295) : Number(ip(area).split('.')[3]);
  const k = p.networks.findIndex((n) => n.address === address && n.wildcard === wildcard);
  if (!on) {
    if (k >= 0) p.networks.splice(k, 1);
  } else if (k < 0) p.networks.push({ address, wildcard, area: id });
}

function setAddress(s: Session, a: string | undefined, m: string | undefined, b?: string): void {
  const d = fw(s);
  const i = iface(s);
  if (i.kind === 'subinterface' && i.encapVlan === undefined) throw new Error('Give the sub-interface a VLAN first (vlan <id>)');
  const prefix = parsePrefix(m!);
  if (i.channelGroup) throw new Error(`${i.name} is a member of Port-channel${i.channelGroup.id}; the address goes on the port-channel`);
  if (b !== undefined && networkAddress(ip(b), prefix) !== networkAddress(ip(a), prefix)) throw new Error('The standby address must be in the same network');
  const standby = b !== undefined && d.failover.passive;
  if (i.pppoe) Object.assign(i.pppoe, { client: undefined, setroute: undefined });
  d.setIp(i, standby ? ip(b) : ip(a), prefix);
  i.failoverIp = b === undefined ? undefined : { active: ip(a), standby: ip(b), prefix };
}

/** An interface lost its name: everything that used the name goes with it. */
function forget(d: Firewall, name: string): void {
  const { groups, nat } = d.engine;
  groups.in.delete(name);
  groups.out.delete(name);
  const uses = (r: FwNatRule) => r.real === name || r.mapped === name;
  for (let k = nat.manual.length - 1; k >= 0; k--) if (uses(nat.manual[k]!)) nat.manual.splice(k, 1);
  for (const [o, r] of nat.byObject) if (uses(r)) nat.byObject.delete(o);
  for (const list of [d.management, d.icmpRules] as { nameif: string }[][]) for (let k = list.length - 1; k >= 0; k--) if (list[k]!.nameif === name) list.splice(k, 1);
  d.admin.forget(name);
  d.engine.rpf.delete(name);
  d.engine.mpf.on.delete(name);
  groups.control.delete(name);
  d.vpn.mapOn.delete(name);
  d.vpn.enabled.delete(name);
  d.users.enabled.delete(name);
  d.failover.unmonitored.delete(name);
  d.engine.clear((c) => c.inIf.nameif === name || c.outIf.nameif === name);
}

/** IOS commands a firewall has no use for, or has its own version of. */
const NOT_ON_FIREWALLS = /^(show |clear |debug |undebug )?(isis|clns|router isis|ip router isis|ipv6 router isis|ip (?:igmp|pim|mroute|multicast|multicast-routing|rpf)|zone|zone-pair|zone-member|parameter-map|policy-firewall|mpls|tunnel|keepalive|crypto (?:isakmp|ipsec|map|ikev2|session|sa)|ip bgp vpnv4|address-family vpnv4|neighbor <ip> (?:as-override|allowas-in)|standby|vrrp|glbp|ephone|telephony-service|class-map|policy-map|service-policy|random-detect|ip nat|ip access-(group|list)|ip inspect|access-lists?|ipv6 (?:unicast-routing|dhcp|local pool|general-prefix|address dhcp|address <name>|nd raguard|router (?:rip|eigrp)|rip|eigrp|hello-interval|hold-time|authentication|summary-address|access-list|traffic-filter|access-class)|qos|traffic|boot-start-marker|ip sla|pppoe|pppoe-client|ppp|bba-group|dialer|dialer-group|ip unnumbered|crypto pki|enrollment selfsigned|ip address negotiated|peer default|ip local pool|aaa authentication ppp|encapsulation ppp|ip tcp adjust-mss|ip policy|ip local policy|ip verify unicast|ip sla|ip (?:nhrp|flow|flow-export|flow-cache|flow-top-talkers|route-cache)|if-state|dmvpn|flow|control-plane|monitor capture|event|kron|bfd|policy-map control-plane|alias|parser view|show parser|show aliases|enable view|privilege <mode>|service (?!password|timestamps|sequence)|login (?:delay|quiet-mode)|show login|track <1-1000>$|track <1-1000> (?:list|ip)|track <1-1000> interface <name> ip|ip (?:ssh (?:dh|server|logging|maxstartups)|scp|telnet|tftp|ftp|http|radius|tacacs)|scheduler|warm-reboot|boot-end-marker|license (?:boot|smart)|multilink|memory (?:free|reserve)|process cpu|exception|udp-jitter|udp-echo|tcp-connect|http get|dns <name>|icmp-echo|threshold <0-60000>|request-data-size|history (?:lives|hours)|verify-data|owner|tag|switchport|spanning-tree|errdisable|storm-control|show (?:spanning-tree|errdisable|storm-control|port-security|etherchannel|vtp|mls|pagp|switch|redundancy|power|ip (?:policy|local|sla|nat))|mls|udld|power|switch <|stack-mac|redundancy|mdix)/;
const ROUTER_ONLY_MODES: Mode[] = ['config-flow-record', 'config-flow-exporter', 'config-flow-monitor', 'config-flow-top-talkers', 'config-cp', 'config-applet', 'config-kron-policy', 'config-kron-occurrence', 'config-track', 'config-view', 'config-network-group', 'config-service-group', 'config-router-isis', 'config-router-isis-af', 'config-cmap-inspect', 'config-pmap-inspect', 'config-pmap-c-inspect', 'config-sec-zone', 'config-sec-zone-pair', 'config-profile', 'config-isakmp', 'config-crypto-map', 'ipsec-profile', 'cfg-crypto-trans', 'config-ikev2-proposal', 'config-ikev2-keyring', 'config-ikev2-keyring-peer', 'config-ikev2-profile', 'config-std-nacl', 'config-ext-nacl', 'config-ipv6-acl', 'config-dhcpv6', 'config-cmap', 'config-pmap', 'config-pmap-c', 'config-ephone', 'config-ephone-dn', 'config-telephony', 'config-router-named', 'config-router-eigrp-af', 'config-router-af-if', 'config-router-af-topo', 'config-rtr-rip', 'config-rtr-eigrp'];

/** The command list of a firewall: its own commands, and those of a router that make sense on one. */
export function firewallCommands(router: Command[]): Command[] {
  const own = new Set(FIREWALL_COMMANDS.flatMap((c) => c.modes.map((m) => `${m}|${shape(c.syntax)}`)));
  const kept = router.flatMap((c): Command[] => {
    if (/\bvrf\b/.test(c.syntax) || c.modes[0]?.startsWith('config-vrf') || NOT_ON_FIREWALLS.test(c.syntax.replace(/^no /, '')) || /^(no )?ipv6 route /.test(c.syntax)) return [];
    const modes = c.modes.filter((m) => !ROUTER_ONLY_MODES.includes(m) && !own.has(`${m}|${shape(c.syntax)}`));
    return modes.length ? [{ ...c, modes }] : [];
  });
  return [...FIREWALL_COMMANDS, ...kept];
}

/** A syntax without the names of its arguments. */
const shape = (syntax: string) => syntax.replace(/<[^>]*\.\.\.>/g, '<...>').replace(/<[^.>]*>/g, '<>');

// ---------------------------------------------------------------- copying the configuration to the other unit

/** Lines each unit keeps for itself. */
const OWN_LINE = /^(hostname |failover lan unit )/;

Firewall.sharedConfig = (d) => configFile(d).split('\n').filter((l) => !OWN_LINE.test(l)).join('\n');
Firewall.applyShared = (d, text) => {
  const own = configFile(d).split('\n').filter((l) => OWN_LINE.test(l));
  const r = replaceConfig(d, [...own, text].join('\n'));
  if (r.failed.length) d.log.push(`%FW-1-709006: Configuration replication left ${r.failed.length} lines different`);
};
