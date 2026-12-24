import { intToIp, ipToInt, isValidIp, networkAddress, parsePrefix, prefixToMask } from '../core/addressing';
import type { L3Device } from '../devices/l3-device';
import { normaliseIfName, type Interface } from '../devices/device';
import { NULL0 } from '../devices/ip-device';
import type { BestpathOption, BgpNeighbor, BgpTable, PeerFamily } from '../routing/bgp';
import { asPathRegExp, prefixListPermits, type RouteMapEntry, type RouteType } from '../routing/policy';
import { formatPortMatch, parseMarking, parsePort, type AclProtocol, type IosObjectGroup, type NetworkGroup, type PortMatch, type ServiceGroup } from '../services/acl';
import { NAT_TIMEOUTS, portOf, showNatTranslations, type Nat, type NatStatic, type NatTimeout } from '../services/nat';
import { also, knobs } from './kept';
import { familyOf, known, peer, prefixArg, restart, running, setClauses, matchClauses } from './commands-routing';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireL3, wrong, type Command, type Mode, type Session } from './common';

/** Policy: NAT, object groups, policy routing, source checks, AS path lists, and what BGP can filter and choose by. */

const NET_GROUP: Mode[] = ['config-network-group'];
const SVC_GROUP: Mode[] = ['config-service-group'];
const MAP: Mode[] = ['config-route-map'];
const BGP: Mode[] = ['config-router-bgp'];
const FAMILY: Mode[] = ['config-router-bgp', 'config-router-af'];
const words = (rest: string | undefined) => (rest ?? '').trim().split(/\s+/).filter(Boolean);
const entry = (s: Session): RouteMapEntry => s.currentRouteMap!;

/** The name of an interface, which need not exist for Null0. */
const ifName = (s: Session, text: string): string => (/^null ?0$/i.test(text) ? NULL0 : s.device.iface(text).name);

// ---------------------------------------------------------------- NAT

/** Takes `vrf <name>` out of the words, and gives the router it names. */
function natOf(s: Session, w: string[]): Nat {
  const d = requireL3(s);
  const at = w.findIndex((x, k) => k > 0 && x.toLowerCase() === 'vrf');
  if (at < 0) return d.nat;
  const v = d.vrfs.get(w[at + 1] ?? '');
  if (!v) throw new Error(`VRF ${w[at + 1]} does not exist or is not configured`);
  // Pools belong to the whole router.
  for (const [name, p] of d.nat.pools) if (w.includes(name)) v.nat.pools.set(name, p);
  w.splice(at, 2);
  return v.nat;
}

function natPool(nat: Nat, w: string[], remove: boolean): void {
  const [, name, start, end, kw, val, type, kind] = w;
  if (!name) throw new Error('Incomplete command.');
  if (remove) return void nat.pools.delete(name);
  ip(start);
  ip(end);
  const prefix = abbrev(kw, 'netmask') ? parsePrefix(ip(val)) : abbrev(kw, 'prefix-length') ? int(val, 1, 32) : undefined;
  if (prefix === undefined) throw kw === undefined ? new Error('Incomplete command.') : wrong(kw);
  if (type !== undefined && !(abbrev(type, 'type') && (abbrev(kind, 'rotary') || abbrev(kind, 'match-host')))) throw wrong(type);
  if (networkAddress(start!, prefix) !== networkAddress(end!, prefix)) throw new Error('End address not on same subnet as start address');
  if (ipToInt(end!) < ipToInt(start!)) throw new Error('Start address must be before end address');
  nat.pools.set(name, { name, start: start!, end: end!, prefix, ...(abbrev(kind, 'rotary') ? { rotary: true } : {}) });
}

function natStatic(s: Session, nat: Nat, w: string[], remove: boolean): void {
  const st: NatStatic = { local: '', global: '' };
  let k = 0;
  const target = () => {
    if (w[k] !== undefined && w[k]!.length > 2 && abbrev(w[k], 'interface')) {
      st.iface = s.device.iface(w[k + 1] ?? '').name;
      k += 2;
    } else st.global = ip(w[k++]);
  };
  if (abbrev(w[0], 'network')) {
    k = 1;
    st.local = ip(w[k++]);
    st.global = ip(w[k++]);
    const m = w[k++] ?? '';
    st.prefix = m.startsWith('/') ? int(m.slice(1), 1, 32) : parsePrefix(ip(m));
    if (networkAddress(st.local, st.prefix) !== st.local || networkAddress(st.global, st.prefix) !== st.global) throw new Error('Address and mask are inconsistent');
  } else if (w[0]?.toLowerCase() === 'tcp' || w[0]?.toLowerCase() === 'udp') {
    st.proto = w[0].toLowerCase() as 'tcp' | 'udp';
    k = 1;
    st.local = ip(w[k++]);
    st.localPort = parsePort(w[k++] ?? '');
    target();
    st.globalPort = parsePort(w[k++] ?? '');
  } else {
    st.local = ip(w[k++]);
    target();
  }
  while (k < w.length) {
    const word = w[k++]!;
    if (abbrev(word, 'extendable')) st.extendable = true;
    else if (abbrev(word, 'no-alias')) st.noAlias = true;
    else if (abbrev(word, 'route-map') && w[k]) st.routeMap = w[k++]!;
    else throw wrong(word);
  }
  const same = (x: NatStatic) => x.local === st.local && x.proto === st.proto && x.localPort === st.localPort && x.prefix === st.prefix && x.routeMap === st.routeMap;
  const at = nat.statics.findIndex((x) => same(x) && (!st.extendable || (x.global === st.global && x.globalPort === st.globalPort)));
  if (remove) {
    if (at < 0) throw new Error('Translation not found');
    nat.statics.splice(at, 1);
    nat.clearWhere((e) => e.insideLocal === st.local && (st.proto === undefined || (e.proto === st.proto && e.localPort === st.localPort)));
    return;
  }
  if (at >= 0) {
    const have = nat.statics[at]!;
    if (have.global === st.global && have.globalPort === st.globalPort && have.iface === st.iface) return void (nat.statics[at] = st);
    throw new Error(`${st.local} already mapped (${st.local} -> ${have.global || have.iface})`);
  }
  if (!st.extendable && !st.iface && nat.statics.some((x) => x.global === st.global && x.proto === st.proto && x.globalPort === st.globalPort)) throw new Error('similar static entry already exists');
  nat.statics.push(st);
}

function natCommand(s: Session, rest: string, remove: boolean): string | void {
  // `interface vlan 10` and `interface vlan10` are the same.
  const w = words(rest.replace(/ (int\w*) ([a-z-]+) (\d[\d/.]*)(?= |$)/i, ' $1 $2$3'));
  if (abbrev(w[0], 'translation')) return natTimeout(requireL3(s).nat, w.slice(1), remove);
  const nat = natOf(s, w);
  if (abbrev(w[0], 'pool')) return natPool(nat, w, remove);
  const [side, what, how, name] = w;
  const drop = <T>(list: T[], test: (x: T) => boolean) => {
    const k = list.findIndex(test);
    if (k >= 0) list.splice(k, 1);
  };
  const pool = (n: string | undefined): string => {
    if (!n) throw new Error('Incomplete command.');
    if (!remove && !nat.pools.has(n)) throw new Error(`Pool ${n} does not exist`);
    return n;
  };
  if (abbrev(side, 'outside')) {
    if (!abbrev(what, 'source')) throw wrong(what);
    const addRoute = abbrev(w.at(-1), 'add-route') && w.at(-1)!.length > 2;
    if (abbrev(how, 'static')) {
      const [global, local] = [ip(w[3]), ip(w[4])];
      drop(nat.outsides, (o) => o.global === global);
      if (!remove) nat.outsides.push({ global, local, ...(addRoute ? { addRoute } : {}) });
      return;
    }
    if (!abbrev(how, 'list') || !name || !abbrev(w[4], 'pool')) throw wrong(how);
    const p = pool(w[5]);
    drop(nat.outsideRules, (o) => o.acl === name);
    if (!remove) nat.outsideRules.push({ acl: name, pool: p, ...(addRoute ? { addRoute } : {}) });
    return;
  }
  if (!abbrev(side, 'inside')) throw wrong(side);
  if (abbrev(what, 'destination')) {
    if (!abbrev(how, 'list') || !name || !abbrev(w[4], 'pool')) throw wrong(how);
    const p = pool(w[5]);
    if (!remove && !nat.pools.get(p)!.rotary) throw new Error(`Pool ${p} must be of type rotary`);
    drop(nat.rotaries, (o) => o.acl === name);
    if (!remove) nat.rotaries.push({ acl: name, pool: p });
    return;
  }
  if (!abbrev(what, 'source')) throw wrong(what);
  if (abbrev(how, 'static')) return natStatic(s, nat, w.slice(3), remove);
  const map = abbrev(how, 'route-map');
  if (!map && !abbrev(how, 'list')) throw wrong(how);
  if (!name) throw new Error('Incomplete command.');
  const tail = w.slice(4);
  const overload = tail.length > 2 && abbrev(tail.at(-1), 'overload');
  const byIf = abbrev(tail[0], 'interface');
  if (!byIf && !abbrev(tail[0], 'pool')) throw tail[0] === undefined ? new Error('Incomplete command.') : wrong(tail[0]);
  const target = tail.slice(1, overload ? -1 : undefined).join(' ');
  if (!target) throw new Error('Incomplete command.');
  const rule = { acl: name, ...(map ? { map } : {}), ...(byIf ? { iface: s.device.iface(target).name } : { pool: pool(target) }), overload: byIf || overload };
  if (byIf && !overload && !remove) throw new Error(INVALID);
  drop(nat.rules, (x) => x.acl === name && Boolean(x.map) === map);
  if (!remove) nat.rules.push(rule);
}

function natTimeout(nat: Nat, w: string[], remove: boolean): void {
  if (abbrev(w[0], 'max-entries')) return void (nat.maxEntries = remove ? undefined : int(w[1], 1, 2147483647));
  const what = (Object.keys(NAT_TIMEOUTS) as NatTimeout[]).find((t) => t === w[0]?.toLowerCase()) ?? (Object.keys(NAT_TIMEOUTS) as NatTimeout[]).find((t) => abbrev(w[0], t));
  if (!what) throw wrong(w[0]);
  if (remove) return void nat.timeouts.delete(what);
  if (w[1] === undefined) throw new Error('Incomplete command.');
  nat.timeouts.set(what, abbrev(w[1], 'never') ? Infinity : int(w[1], 1, 536870));
}

function natStatistics(d: L3Device): string {
  const { nat } = d;
  const table = nat.table();
  const extended = table.filter((e) => e.proto).length;
  const side = (what: Interface['nat']) => d.interfaces.filter((i) => i.nat === what).map((i) => i.name).join(', ');
  const lines = [
    `Total active translations: ${table.length} (${nat.statics.length} static, ${table.length - nat.statics.length} dynamic; ${extended} extended)`,
    'Outside interfaces:', `  ${side('outside')}`, 'Inside interfaces:', `  ${side('inside')}`,
    `Hits: ${nat.hits}  Misses: ${nat.misses}`, `Expired translations: ${nat.expired}`, 'Dynamic mappings:',
  ];
  nat.rules.forEach((rule, k) => {
    const pool = rule.pool ? nat.pools.get(rule.pool) : undefined;
    lines.push('-- Inside Source', `[Id: ${k + 1}] ${rule.map ? 'route-map' : 'access-list'} ${rule.acl} ${rule.iface ? `interface ${rule.iface}` : `pool ${rule.pool}`} refcount ${table.filter((e) => e.dynamic).length}`);
    if (!pool) return;
    const [lo, hi] = [ipToInt(pool.start), ipToInt(pool.end)];
    const used = new Set(table.filter((e) => e.dynamic && ipToInt(e.insideGlobal) >= lo && ipToInt(e.insideGlobal) <= hi).map((e) => e.insideGlobal)).size;
    lines.push(` pool ${pool.name}: netmask ${prefixToMask(pool.prefix)}`, `\tstart ${pool.start} end ${pool.end}`, `\ttype ${pool.rotary ? 'rotary' : 'generic'}, total addresses ${hi - lo + 1}, allocated ${used} (${Math.round((used / (hi - lo + 1)) * 100)}%), misses ${nat.misses}`);
  });
  if (nat.maxEntries !== undefined) lines.push(`max entry: max allowed ${nat.maxEntries}, used ${nat.entries.length}, missed ${nat.misses}`);
  return lines.join('\n');
}

function clearNat(s: Session, rest: string): string | void {
  const { nat } = requireL3(s);
  const w = words(rest);
  if (w[0] === '*') return nat.clearDynamic();
  if (abbrev(w[0], 'forced')) return nat.clearDynamic();
  if (abbrev(w[0], 'inside')) {
    const [global, local] = [ip(w[1]), ip(w[2])];
    if (!nat.clearWhere((e) => e.insideGlobal === global && e.insideLocal === local)) throw new Error('Translation not found');
    return;
  }
  const proto = (['tcp', 'udp', 'icmp'] as const).find((p) => abbrev(w[0], p));
  if (!proto) throw wrong(w[0]);
  const at = w[1] !== undefined && abbrev(w[1], 'inside') ? 2 : 1;
  const [gip, gport, lip, lport] = [ip(w[at]), int(w[at + 1], 0, 65535), ip(w[at + 2]), int(w[at + 3], 0, 65535)];
  if (!nat.clearWhere((e) => e.proto === proto && e.insideGlobal === gip && e.globalPort === gport && e.insideLocal === lip && e.localPort === lport)) throw new Error('Translation not found');
}
void portOf;

const NAT_COMMANDS: Command[] = [
  { syntax: 'ip nat <side>', modes: IF_MODES, help: 'inside | outside', choices: ['inside', 'outside'], run: (s, [side]) => {
    requireL3(s);
    if (abbrev(side, 'inside')) iface(s).nat = 'inside';
    else if (abbrev(side, 'outside')) iface(s).nat = 'outside';
    else throw new Error(INVALID);
  } },
  { syntax: 'no ip nat <side>', modes: IF_MODES, help: 'Remove the NAT role', run: (s) => void (iface(s).nat = undefined) },
  { syntax: 'ip nat <rest...>', modes: ['config'], help: 'inside source static|list|route-map ... | outside source ... | inside destination list ... | pool ... | translation ...', choices: ['inside', 'outside', 'pool', 'translation'], run: (s, [rest]) => natCommand(s, rest!, false) },
  { syntax: 'no ip nat <rest...>', modes: ['config'], help: 'Remove a NAT rule, pool or timeout', run: (s, [rest]) => natCommand(s, rest!, true) },
  { syntax: 'show ip nat translations', modes: EXEC, help: 'NAT translation table', run: (s) => showNatTranslations(requireL3(s).nat) },
  { syntax: 'show ip nat translations <proto>', modes: EXEC, help: 'Translations of one protocol', choices: ['icmp', 'tcp', 'udp', 'verbose'], run: (s, [p]) => {
    if (abbrev(p, 'verbose')) return natVerbose(requireL3(s).nat);
    const proto = ['icmp', 'tcp', 'udp'].find((x) => abbrev(p, x));
    if (!proto) throw new Error(INVALID);
    return showNatTranslations(requireL3(s).nat, (e) => e.proto === proto);
  } },
  { syntax: 'show ip nat translations inside <ip>', modes: EXEC, help: 'Translations of one inside host', run: (s, [a]) => showNatTranslations(requireL3(s).nat, (e) => e.insideLocal === ip(a) || e.insideGlobal === a) },
  { syntax: 'show ip nat statistics', modes: EXEC, help: 'NAT counters and pools', run: (s) => natStatistics(requireL3(s)) },
  { syntax: 'clear ip nat translation <which...>', modes: ['privileged'], help: '* | inside <global> <local> | tcp|udp <global> <port> <local> <port>', choices: ['*', 'inside', 'tcp', 'udp', 'icmp'], run: (s, [which]) => clearNat(s, which!) },
  { syntax: 'clear ip nat statistics', modes: ['privileged'], help: 'Reset the NAT counters', run: (s) => void Object.assign(requireL3(s).nat, { hits: 0, misses: 0, expired: 0 }) },
];

function natVerbose(nat: Nat): string {
  const rows = nat.table().map((e) => {
    const p = (a: string, port?: number) => (e.proto && port !== undefined ? `${a}:${port}` : a);
    const left = e.used === undefined ? '' : `, left ${age(Math.max(0, nat.lifetime(e) - (nat.now - e.used)))}`;
    const born = e.created === undefined ? '' : `    create ${age(nat.now - e.created)}, use ${age(nat.now - (e.used ?? nat.now))}, timeout:${nat.lifetime(e)}${left}, \n`;
    return `${(e.proto ?? '---').padEnd(4)}${p(e.insideGlobal, e.globalPort).padEnd(23)}${p(e.insideLocal, e.localPort).padEnd(23)}${(e.outside ? p(e.outside, e.outsidePort) : '---').padEnd(23)}${e.outside ? p(e.outside, e.outsidePort) : '---'}\n${born}    flags: ${e.dynamic ? `${e.proto ? 'extended' : 'dynamic'}, use_count: 0` : 'static, use_count: 0'}`;
  });
  return ['Pro Inside global         Inside local           Outside local          Outside global', ...rows].join('\n');
}

const age = (ms: number) => [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60].map((n) => String(n).padStart(2, '0')).join(':');

// ---------------------------------------------------------------- object groups

function enterGroup(s: Session, name: string, kind: IosObjectGroup['kind']): void {
  const groups = requireL3(s).objectGroups;
  const have = groups.get(name);
  if (have && have.kind !== kind) throw new Error(`An object-group with this name already exists as type ${have.kind}`);
  if (!have) groups.set(name, { kind, members: [] });
  s.currentName = name;
  s.mode = kind === 'network' ? 'config-network-group' : 'config-service-group';
}

const group = (s: Session): IosObjectGroup => requireL3(s).objectGroups.get(s.currentName!)!;

function networkMember(rest: string): NetworkGroup['members'][number] {
  const w = words(rest);
  if (abbrev(w[0], 'host') && !isValidIp(w[0]!)) return { net: { address: ip(w[1]), wildcard: '0.0.0.0' } };
  if (abbrev(w[0], 'any') && w.length === 1) return { net: { address: '0.0.0.0', wildcard: '255.255.255.255' } };
  if (abbrev(w[0], 'range') && w.length === 3) {
    if (ipToInt(ip(w[1])) > ipToInt(ip(w[2]))) throw wrong(w[2]);
    return { range: [w[1]!, w[2]!] };
  }
  const [a, len] = (w[0] ?? '').split('/');
  const prefix = len !== undefined ? int(len, 0, 32) : parsePrefix(ip(w[1]));
  return { net: { address: networkAddress(ip(a), prefix), wildcard: intToIp(~ipToInt(prefixToMask(prefix)) >>> 0) } };
}

function serviceMember(rest: string): ServiceGroup['members'][number] {
  const w = words(rest.toLowerCase());
  const names = ['tcp-udp', 'tcp', 'udp', 'icmp', 'ip', 'esp', 'gre', 'ospf', 'eigrp', 'igmp', 'pim', 'ipip'] as const;
  const protocol = names.find((n) => n === w[0]) as AclProtocol | 'tcp-udp' | undefined;
  if (!protocol) throw wrong(w[0]);
  let k = 1;
  const ports = (): PortMatch | undefined => {
    const op = w[k];
    if (op === undefined) return undefined;
    if (op === 'eq' || op === 'neq' || op === 'lt' || op === 'gt' || op === 'range') {
      k++;
      const list = [parsePort(w[k++] ?? '')];
      if (op === 'range') list.push(parsePort(w[k++] ?? ''));
      return { op, ports: list };
    }
    return { op: 'eq', ports: [parsePort(w[k++]!)] };
  };
  if (protocol === 'icmp' && w[1]) return { protocol, icmpType: w[1] };
  if (!['tcp', 'udp', 'tcp-udp'].includes(protocol)) {
    if (w.length > 1) throw wrong(w[1]);
    return { protocol };
  }
  let srcPort: PortMatch | undefined;
  if (w[k] === 'source') {
    k++;
    srcPort = ports();
  }
  const dstPort = ports();
  if (k < w.length) throw wrong(w[k]);
  return { protocol, ...(srcPort ? { srcPort } : {}), ...(dstPort ? { dstPort } : {}) };
}

function addMember(s: Session, m: IosObjectGroup['members'][number], remove = false): void {
  const g = group(s) as { members: unknown[] };
  const text = JSON.stringify(m);
  const k = g.members.findIndex((x) => JSON.stringify(x) === text);
  if (remove ? k >= 0 : false) g.members.splice(k, 1);
  if (!remove && k < 0) g.members.push(m);
}

/** A member line and its `no`. */
function member(modes: Mode[], syntax: string, help: string, read: (args: string[]) => IosObjectGroup['members'][number]): Command[] {
  return [
    { syntax, modes, help, run: (s, a) => addMember(s, read(a)) },
    { syntax: `no ${syntax}`, modes, help: 'Remove this member', run: (s, a) => addMember(s, read(a), true) },
  ];
}

/** The lines of a group, as typed and as shown. */
export function groupLines(g: IosObjectGroup): string[] {
  return g.members.map((m) => {
    if ('group' in m) return `group-object ${m.group}`;
    if ('range' in m) return `range ${m.range[0]} ${m.range[1]}`;
    if ('net' in m) return m.net.wildcard === '0.0.0.0' ? `host ${m.net.address}` : m.net.wildcard === '255.255.255.255' ? 'any' : `${m.net.address} ${intToIp(~ipToInt(m.net.wildcard) >>> 0)}`;
    return `${m.protocol}${m.icmpType ? ` ${m.icmpType}` : ''}${m.srcPort ? ` source${formatPortMatch(m.srcPort)}` : ''}${formatPortMatch(m.dstPort)}`;
  });
}

const showGroups = (s: Session, only?: string) => [...requireL3(s).objectGroups].filter(([n]) => only === undefined || n === only).map(([n, g]) => [`${g.kind === 'network' ? 'Network' : 'Service'} object group ${n}`, ...(g.description ? [` Description ${g.description}`] : []), ...groupLines(g).map((l) => ` ${l}`)].join('\n')).join('\n\n');

const GROUP_COMMANDS: Command[] = [
  ...(['network', 'service'] as const).flatMap((kind): Command[] => [
    { syntax: `object-group ${kind} <name>`, modes: ['config', ...NET_GROUP, ...SVC_GROUP], help: `A group of ${kind === 'network' ? 'addresses' : 'protocols and ports'} for access lists`, run: (s, [n]) => enterGroup(s, n!, kind) },
    { syntax: `no object-group ${kind} <name>`, modes: ['config'], help: 'Remove the group', run: (s, [n]) => {
      const d = requireL3(s);
      const used = [...d.acls.values()].some((a) => a.entries.some((e) => e.src.group === n || e.dst?.group === n || e.service === n)) || [...d.objectGroups.values()].some((g) => g.members.some((m) => 'group' in m && m.group === n));
      if (used) throw new Error(`Object-group ${n} is in use and cannot be deleted`);
      d.objectGroups.delete(n!);
    } },
  ]),
  ...member(NET_GROUP, 'host <ip>', 'One address', ([a]) => networkMember(`host ${a}`)),
  ...member(NET_GROUP, 'any', 'Every address', () => networkMember('any')),
  ...member(NET_GROUP, 'range <first> <last>', 'Every address from one to another', ([a, b]) => networkMember(`range ${a} ${b}`)),
  ...member(NET_GROUP, '<network-address> <mask>', 'A subnet and its mask', ([a, b]) => networkMember(`${a} ${b}`)),
  ...member(NET_GROUP, '<network-address>', 'A subnet, as 10.0.0.0/8', ([a]) => networkMember(a!)),
  ...(['tcp', 'udp', 'tcp-udp'] as const).flatMap((p) => [
    ...member(SVC_GROUP, p, `Any ${p} port`, () => serviceMember(p)),
    ...member(SVC_GROUP, `${p} <ports...>`, '[source] [eq | gt | lt | range] <port>', ([a]) => serviceMember(`${p} ${a}`)),
  ]),
  ...member(SVC_GROUP, 'icmp <type>', 'One kind of ICMP message', ([a]) => serviceMember(`icmp ${a}`)),
  ...['icmp', 'ip', 'esp', 'gre', 'ospf', 'eigrp', 'igmp', 'pim'].flatMap((p) => member(SVC_GROUP, p, `Protocol ${p}`, () => serviceMember(p))),
  { syntax: 'group-object <name>', modes: [...NET_GROUP, ...SVC_GROUP], help: 'Everything in another group of the same kind', run: (s, [n]) => {
    if (requireL3(s).objectGroups.get(n!)?.kind !== group(s).kind || n === s.currentName) throw new Error(`Object-group ${n} does not exist or is of another type`);
    addMember(s, { group: n! });
  } },
  { syntax: 'no group-object <name>', modes: [...NET_GROUP, ...SVC_GROUP], help: 'Remove a nested group', run: (s, [n]) => addMember(s, { group: n! }, true) },
  { syntax: 'description <text...>', modes: [...NET_GROUP, ...SVC_GROUP], help: 'Describe the group', run: (s, [t]) => void (group(s).description = t) },
  { syntax: 'no description', modes: [...NET_GROUP, ...SVC_GROUP], help: 'Remove the description', run: (s) => void (group(s).description = undefined) },
  { syntax: 'show object-group', modes: EXEC, help: 'Object groups', run: (s) => showGroups(s) },
  { syntax: 'show object-group <name>', modes: EXEC, help: 'One object group', run: (s, [n]) => showGroups(s, n) },
];

// ---------------------------------------------------------------- lists

const LIST_COMMANDS: Command[] = [
  { syntax: 'ip as-path access-list <1-500> <action> <regexp...>', modes: ['config'], help: 'AS path filter: permit | deny, and a regular expression (_ is a separator)', run: (s, [n, a, re]) => {
    const action = abbrev(a, 'permit') ? 'permit' : abbrev(a, 'deny') ? 'deny' : undefined;
    if (!action) throw wrong(a);
    try {
      asPathRegExp(re!);
    } catch {
      throw new Error('Invalid regular expression');
    }
    const lists = requireL3(s).asPathLists;
    const key = String(int(n, 1, 500));
    lists.set(key, [...(lists.get(key) ?? []), { action, regexp: re! }]);
  } },
  { syntax: 'no ip as-path access-list <1-500>', modes: ['config'], help: 'Remove an AS path filter', run: (s, [n]) => void requireL3(s).asPathLists.delete(n!) },
  { syntax: 'no ip as-path access-list <1-500> <action> <regexp...>', modes: ['config'], help: 'Remove one line of it', run: (s, [n, a, re]) => {
    const lists = requireL3(s).asPathLists;
    const left = (lists.get(n!) ?? []).filter((e) => !(abbrev(a, e.action) && e.regexp === re));
    if (left.length) lists.set(n!, left);
    else lists.delete(n!);
  } },
  { syntax: 'show ip as-path-access-list', modes: EXEC, help: 'AS path filters', run: (s) => [...requireL3(s).asPathLists].map(([n, es]) => [`AS path access list ${n}`, ...es.map((e) => `    ${e.action} ${e.regexp}`)].join('\n')).join('\n') },
  { syntax: 'show ip as-path-access-list <n>', modes: EXEC, help: 'One AS path filter', run: (s, [n]) => (requireL3(s).asPathLists.get(n!) ?? []).map((e, k) => `${k ? '' : `AS path access list ${n}\n`}    ${e.action} ${e.regexp}`).join('\n') },
  { syntax: 'ip prefix-list <name> description <text...>', modes: ['config'], help: 'Describe a prefix list', run: (s, [n, t]) => void requireL3(s).prefixNotes.set(n!, t!) },
  { syntax: 'no ip prefix-list <name> description', modes: ['config'], help: 'Remove the description', run: (s, [n]) => void requireL3(s).prefixNotes.delete(n!) },
  { syntax: 'show ip prefix-list <name>', modes: EXEC, help: 'One prefix list', run: (s, [n]) => {
    const es = requireL3(s).prefixLists.get(n!);
    return es ? [`ip prefix-list ${n}: ${es.length} entries`, ...es.map((e) => `   seq ${e.seq} ${e.action} ${e.network}/${e.prefix}${e.ge ? ` ge ${e.ge}` : ''}${e.le ? ` le ${e.le}` : ''}`)].join('\n') : `%Can't find a prefix-list with name ${n}`;
  } },
  { syntax: 'show ip prefix-list <name> <prefix>', modes: EXEC, help: 'What a prefix list says about a prefix', run: (s, [n, p]) => {
    const { network, prefix } = prefixArg(p, undefined);
    const es = requireL3(s).prefixLists.get(n!) ?? [];
    const hit = es.find((e) => prefixListPermits([{ ...e, action: 'permit' }], network, prefix));
    return hit ? `   seq ${hit.seq} ${hit.action} ${hit.network}/${hit.prefix}${hit.ge ? ` ge ${hit.ge}` : ''}${hit.le ? ` le ${hit.le}` : ''}` : '';
  } },
  { syntax: 'ip access-list resequence <acl> <1-2147483647> <1-2147483647>', modes: ['config'], help: 'Number the entries of an access list again: first number, step', run: (s, [n, from, step]) => {
    const acl = requireL3(s).acls.get(n!);
    if (!acl) throw new Error(`Access list ${n} does not exist`);
    let k = int(from, 1, 2147483647);
    for (const e of acl.entries) {
      e.seq = k;
      if (e.action !== 'remark') k += int(step, 1, 2147483647);
    }
  } },
  { syntax: 'show ip access-lists <name>', modes: EXEC, help: 'One IP ACL', run: (s, [n]) => s.execute(`show access-lists ${n}`) },
  { syntax: 'clear ip access-list counters', modes: ['privileged'], help: 'Reset ACL match counters', run: (s) => s.execute('clear access-list counters') },
];

// ---------------------------------------------------------------- policy routing, uRPF, addresses

const showPolicy = (d: L3Device) => ['Interface      Route map', ...(d.localPolicy === undefined ? [] : [`${'local'.padEnd(15)}${d.localPolicy}`]), ...d.interfaces.filter((i) => i.policyMap !== undefined).map((i) => `${i.name.padEnd(15)}${i.policyMap}`)].join('\n');

const FORWARDING_COMMANDS: Command[] = [
  { syntax: 'ip policy route-map <name>', modes: IF_MODES, help: 'Policy routing of packets that come in here', run: (s, [n]) => void (iface(s).policyMap = n) },
  ...['no ip policy route-map', 'no ip policy route-map <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Go by the routing table again', run: (s) => void (iface(s).policyMap = undefined) })),
  { syntax: 'ip local policy route-map <name>', modes: ['config'], help: 'Policy routing of packets this device sends itself', run: (s, [n]) => void (requireL3(s).localPolicy = n) },
  ...['no ip local policy route-map', 'no ip local policy route-map <name>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Go by the routing table again', run: (s) => void (requireL3(s).localPolicy = undefined) })),
  { syntax: 'show ip policy', modes: EXEC, help: 'Interfaces with policy routing', run: (s) => showPolicy(requireL3(s)) },
  { syntax: 'show ip local policy', modes: EXEC, help: 'Policy routing of our own packets', run: (s) => {
    const name = requireL3(s).localPolicy;
    return name === undefined ? 'Local policy routing is disabled' : `Local policy routing is enabled, using route map ${name}\n${s.execute(`show route-map ${name}`)}`;
  } },
  { syntax: 'ip verify unicast source reachable-via <options...>', modes: IF_MODES, help: 'rx | any [allow-default] [<acl>]: drop packets whose source is not reachable (uRPF)', choices: ['rx', 'any'], run: (s, [rest]) => {
    const [mode, ...more] = words(rest);
    if (!abbrev(mode, 'rx') && !abbrev(mode, 'any')) throw wrong(mode);
    const allowDefault = more.some((w) => abbrev(w, 'allow-default'));
    const acl = more.find((w) => !abbrev(w, 'allow-default') && !abbrev(w, 'allow-self-ping'));
    iface(s).rpf = { mode: abbrev(mode, 'rx') ? 'rx' : 'any', ...(allowDefault ? { allowDefault } : {}), ...(acl ? { acl } : {}), drops: iface(s).rpf?.drops ?? 0 };
  } },
  { syntax: 'ip verify unicast reverse-path', modes: IF_MODES, help: 'The same as source reachable-via rx', run: (s) => void (iface(s).rpf = { mode: 'rx', drops: 0 }) },
  { syntax: 'ip verify unicast reverse-path <acl>', modes: IF_MODES, help: 'With an access list of exceptions', run: (s, [acl]) => void (iface(s).rpf = { mode: 'rx', acl, drops: 0 }) },
  { syntax: 'no ip verify unicast <options...>', modes: IF_MODES, help: 'Do not check sources', run: (s) => void (iface(s).rpf = undefined) },
  { syntax: 'ip address <ip> <mask> secondary', modes: IF_MODES, help: 'Another subnet on the same link', run: (s, [a, m]) => {
    const i = iface(s);
    if (i.mode === 'access' && !i.ip) throw new Error('Primary address must be configured first');
    requireL3(s).setIp(i, ip(a), parsePrefix(m!), true);
  } },
  { syntax: 'no ip address <ip> <mask> secondary', modes: IF_MODES, help: 'Remove a secondary address', run: (s, [a]) => {
    const i = iface(s);
    i.secondary = i.secondary?.filter((x) => x.address !== ip(a));
    if (!i.secondary?.length) i.secondary = undefined;
  } },
  { syntax: 'no ip address <ip> <mask>', modes: IF_MODES, help: 'Remove the address', run: (s, [a]) => {
    if (iface(s).ip?.address !== ip(a)) throw new Error('Invalid address');
    if (iface(s).secondary?.length) throw new Error('Must delete secondary before deleting primary');
    return s.execute('no ip address');
  } },
  { syntax: 'no ip proxy-arp', modes: IF_MODES, help: 'Answer ARP for our own addresses only', run: (s) => void (iface(s).proxyArp = false) },
  { syntax: 'ip proxy-arp', modes: IF_MODES, help: 'Answer ARP for networks we route to (the default)', run: (s) => void (iface(s).proxyArp = undefined) },
  { syntax: 'ip local-proxy-arp', modes: IF_MODES, help: 'Answer ARP for hosts on this very subnet too (private VLANs)', run: (s) => void (iface(s).localProxyArp = true) },
  { syntax: 'no ip local-proxy-arp', modes: IF_MODES, help: 'Off, the default', run: (s) => void (iface(s).localProxyArp = undefined) },
];

// ---------------------------------------------------------------- route maps

/** A list on an entry: a value more, or a value (or all of them) less. */
function matchList<K extends 'matchTags' | 'matchMetrics' | 'matchInterfaces' | 'matchNextHops' | 'matchAsPaths' | 'matchRouteTypes' | 'matchLocalPrefs'>(syntax: string, help: string, key: K, read: (s: Session, rest: string) => NonNullable<RouteMapEntry[K]>, choices?: string[]): Command[] {
  const bare = syntax.replace(/ <[^>]+>$/, '');
  return [
    { syntax, modes: MAP, help, ...(choices ? { choices } : {}), run: (s, [rest]) => void ((entry(s) as unknown as Record<string, unknown[]>)[key] = [...new Set([...(entry(s)[key] ?? []), ...read(s, rest!)])]) },
    { syntax: `no ${bare}`, modes: MAP, help: `Undo: ${help.toLowerCase()}`, run: (s) => void delete entry(s)[key] },
    { syntax: `no ${syntax}`, modes: MAP, help: `Undo: ${help.toLowerCase()}`, run: (s, [rest]) => {
      const gone: unknown[] = read(s, rest!);
      const left = (entry(s)[key] ?? []).filter((x) => !gone.includes(x));
      if (left.length) (entry(s) as unknown as Record<string, unknown[]>)[key] = left;
      else delete entry(s)[key];
    } },
  ];
}

const ROUTE_TYPES: RouteType[] = ['internal', 'external', 'external type-1', 'external type-2', 'local', 'level-1', 'level-2'];

const MAP_COMMANDS: Command[] = [
  { syntax: 'description <text...>', modes: MAP, help: 'Route-map comment', run: (s, [t]) => void (entry(s).description = t) },
  { syntax: 'no description', modes: MAP, help: 'Remove the comment', run: (s) => void delete entry(s).description },
  { syntax: 'continue', modes: MAP, help: 'Go on with the next entry after this one', run: (s) => void (entry(s).continue = true) },
  { syntax: 'continue <1-65535>', modes: MAP, help: 'Go on with that entry after this one', run: (s, [n]) => {
    if (int(n, 1, 65535) <= entry(s).seq) throw new Error('Continue to a route-map sequence number that is not greater than this one');
    entry(s).continue = Number(n);
  } },
  ...['no continue', 'no continue <1-65535>'].map((syntax): Command => ({ syntax, modes: MAP, help: 'Stop here', run: (s) => void delete entry(s).continue })),
  { syntax: 'match ip address <lists...>', modes: MAP, help: 'Match any of several access lists', run: (s, [l]) => {
    const w = words(l);
    if (abbrev(w[0], 'prefix-list') && w.length > 1 && w[0]!.length > 2) entry(s).matchPrefixLists = [...new Set([...entry(s).matchPrefixLists, ...w.slice(1)])];
    else entry(s).matchAcls = [...new Set([...entry(s).matchAcls, ...w])];
  } },
  ...matchList('match tag <tags...>', 'Match the tag of a route', 'matchTags', (_s, r) => words(r).map((x) => int(x, 0, 4294967295))),
  ...matchList('match metric <values...>', 'Match the metric of a route', 'matchMetrics', (_s, r) => words(r).map((x) => int(x, 0, 4294967295))),
  ...matchList('match local-preference <values...>', 'Match BGP local preference', 'matchLocalPrefs', (_s, r) => words(r).map((x) => int(x, 0, 4294967295))),
  ...matchList('match interface <names...>', 'Match the first hop interface of a route', 'matchInterfaces', (s, r) => (words(r).length === 1 || !words(r).every((x) => /\d/.test(x)) ? [ifName(s, r)] : words(r).map((x) => ifName(s, x)))),
  ...matchList('match ip next-hop <lists...>', 'Match the next hop of a route, by access or prefix list', 'matchNextHops', (_s, r) => words(r).filter((x) => x !== 'prefix-list')),
  ...matchList('match as-path <lists...>', 'Match a BGP AS path list', 'matchAsPaths', (_s, r) => words(r)),
  ...matchList('match route-type <type...>', 'Match the route type', 'matchRouteTypes', (_s, r) => {
    const t = ROUTE_TYPES.find((x) => x === words(r).join(' ').toLowerCase()) ?? ROUTE_TYPES.find((x) => abbrev(r, x));
    if (!t) throw new Error(INVALID);
    return [t];
  }, ROUTE_TYPES.filter((t) => !t.includes(' '))),
  { syntax: 'match length <min> <max>', modes: MAP, help: 'Packet length, for policy routing', run: (s, [a, b]) => void (entry(s).matchLength = [int(a, 0, 2147483647), int(b, 0, 2147483647)]) },
  { syntax: 'no match length', modes: MAP, help: 'Any length', run: (s) => void delete entry(s).matchLength },
  { syntax: 'set tag <0-4294967295>', modes: MAP, help: 'Tag value for the destination routing protocol', run: (s, [n]) => void (entry(s).set.tag = int(n, 0, 4294967295)) },
  { syntax: 'set metric <sign> <value>', modes: MAP, help: 'Add to (+) or take from (-) the metric', choices: undefined, run: (s, [sign, v]) => {
    if (sign !== '+' && sign !== '-') throw wrong(sign);
    Object.assign(entry(s).set, { metric: int(v, 0, 4294967295), metricStep: sign });
  } },
  { syntax: 'set metric <value>', modes: MAP, help: 'Metric value (MED for BGP); +10 and -10 change it by that much', run: (s, [v]) => {
    const step = v![0] === '+' || v![0] === '-' ? (v![0] as '+' | '-') : undefined;
    Object.assign(entry(s).set, { metric: int(step ? v!.slice(1) : v, 0, 4294967295), metricStep: step });
  } },
  { syntax: 'set comm-list <list> delete', modes: MAP, help: 'Take the communities on a list off the route', run: (s, [l]) => void (entry(s).set.dropCommunities = l) },
  { syntax: 'set ip next-hop <addresses...>', modes: MAP, help: 'Next hop address; several are tried in order (policy routing)', run: (s, [v]) => {
    const [first, ...more] = words(v).map((x) => ip(x));
    Object.assign(entry(s).set, { nextHop: first, moreHops: more.length ? more : undefined });
  } },
  { syntax: 'set ip next-hop recursive <ip>', modes: MAP, help: 'A next hop that is not a neighbor; the routing table leads to it', run: (s, [a]) => void (entry(s).set.recursive = ip(a)) },
  { syntax: 'set ip next-hop verify-availability', modes: MAP, help: 'Use the next hop only while it answers', run: (s) => void (entry(s).set.verify = true) },
  { syntax: 'set ip next-hop verify-availability <ip> <1-65535> track <1-1000>', modes: MAP, help: 'A next hop that is used while a track object is up', run: (s, [a, q, t]) => {
    const e = entry(s).set;
    e.tracked = [...(e.tracked ?? []).filter((x) => x.seq !== int(q, 1, 65535)), { ip: ip(a), seq: Number(q), track: int(t, 1, 1000) }].sort((x, y) => x.seq - y.seq);
  } },
  { syntax: 'set ip default next-hop <addresses...>', modes: MAP, help: 'Next hop when the routing table has only a default route', run: (s, [v]) => void (entry(s).set.defaultNextHops = words(v).map((x) => ip(x))) },
  { syntax: 'set interface <name...>', modes: MAP, help: 'Output interface', run: (s, [n]) => void (entry(s).set.interfaces = [...new Set([...(entry(s).set.interfaces ?? []), ifName(s, n!)])]) },
  { syntax: 'set default interface <name...>', modes: MAP, help: 'Output interface when the routing table has only a default route', run: (s, [n]) => void (entry(s).set.defaultInterface = ifName(s, n!)) },
  { syntax: 'set vrf <name>', modes: MAP, help: 'Look the destination up in a VRF', run: (s, [n]) => {
    if (!requireL3(s).vrfs.has(n!)) throw new Error(`VRF ${n} does not exist or is not configured`);
    entry(s).set.vrf = n;
  } },
  { syntax: 'set global', modes: MAP, help: 'Look the destination up in the global table', run: (s) => void (entry(s).set.vrf = 'global') },
  { syntax: 'set ip dscp <value>', modes: MAP, help: 'Mark the packet: 0-63, ef, af31, cs5 ...', run: (s, [v]) => void (entry(s).set.dscp = parseMarking(v!, 'dscp')) },
  { syntax: 'set ip precedence <value>', modes: MAP, help: 'Mark the packet: 0-7 or a name', run: (s, [v]) => void (entry(s).set.precedence = parseMarking(v!, 'precedence')) },
  { syntax: 'set ip df <0-1>', modes: MAP, help: 'The Don\'t Fragment bit', choices: ['0', '1'], run: (s, [v]) => void (entry(s).set.df = int(v, 0, 1) as 0 | 1) },
];

// ---------------------------------------------------------------- BGP

const inFamily = (s: Session, a: string | undefined): PeerFamily => s.currentBgp!.settings(peer(s, a), familyOf(s).family_);

function peerLists(): Command[] {
  return ([['prefix-list', 'prefix', 'Filter updates to or from this neighbor by prefix'], ['filter-list', 'path', 'Filter by an AS path access list'], ['distribute-list', 'acl', 'Filter by an access list']] as const).flatMap(([word, key, help]): Command[] => {
    const slot = (d: string | undefined): keyof PeerFamily => {
      if (d !== 'in' && d !== 'out') throw wrong(d);
      return `${key}${d === 'in' ? 'In' : 'Out'}`;
    };
    return [
      { syntax: `neighbor <ip> ${word} <name> <direction>`, modes: FAMILY, help: `${help}: in or out`, choices: ['in', 'out'], run: (s, [a, n, d]) => void Object.assign(inFamily(s, a), { [slot(d)]: n }) },
      { syntax: `no neighbor <ip> ${word} <name> <direction>`, modes: FAMILY, help: 'Remove the filter', choices: ['in', 'out'], run: (s, [a, , d]) => void delete (inFamily(s, a) as Partial<PeerFamily>)[slot(d)] },
    ];
  });
}

/** A setting of the session itself: changing it starts the session again. */
function sessionOption(syntax: string, help: string, key: keyof BgpNeighbor, value: (args: string[]) => unknown, again = true): Command[] {
  const bare = syntax.replace(/ <.*$/, '');
  const set = (s: Session, a: string | undefined, v: unknown) => {
    const n = peer(s, a);
    if (v === undefined) delete (n as Partial<BgpNeighbor>)[key];
    else Object.assign(n, { [key]: v });
    if (again) restart(s, n, 'Session parameter changed');
  };
  return [
    { syntax: `neighbor <ip> ${syntax}`, modes: BGP, help, run: (s, [a, ...rest]) => set(s, a, value(rest)) },
    { syntax: `no neighbor <ip> ${bare}`, modes: BGP, help: `Undo: ${help.toLowerCase()}`, run: (s, [a]) => set(s, a, undefined) },
  ];
}

function maximumPrefix(rest: string): PeerFamily['maxPrefix'] {
  const w = words(rest);
  const out: NonNullable<PeerFamily['maxPrefix']> = { limit: int(w.shift(), 1, 2147483647), threshold: 75 };
  if (w[0] !== undefined && /^\d+$/.test(w[0])) out.threshold = int(w.shift(), 1, 100);
  if (abbrev(w[0], 'warning-only')) out.warn = true;
  else if (abbrev(w[0], 'restart')) out.restart = int(w[1], 1, 65535);
  else if (w[0] !== undefined) throw wrong(w[0]);
  return out;
}

const BESTPATH: BestpathOption[] = ['as-path ignore', 'as-path multipath-relax', 'compare-routerid', 'med missing-as-worst', 'med confed'];

const mapped = (s: Session, n: string | undefined, m: string | undefined, extra: Partial<BgpTable['networks'][number]>): void => {
  const p = prefixArg(n, m);
  if (networkAddress(p.network, p.prefix) !== p.network) throw new Error('BGP: Incorrect network or mask/prefix-length configured');
  const { networks } = familyOf(s);
  const k = networks.findIndex((x) => x.network === p.network && x.prefix === p.prefix);
  if (k >= 0) networks.splice(k, 1);
  networks.push({ ...p, ...extra });
};

function aggregate(s: Session, net: string | undefined, mask: string | undefined, rest: string): void {
  const { network, prefix } = prefixArg(net, mask);
  if (networkAddress(network, prefix) !== network) throw new Error('Aggregate address and mask do not match');
  const w = words(rest);
  const a: BgpTable['aggregates'][number] = { network, prefix, summaryOnly: false };
  while (w.length) {
    const word = w.shift()!;
    if (abbrev(word, 'summary-only') && word.length > 2 && word !== 'suppress-map') a.summaryOnly = true;
    else if (abbrev(word, 'as-set')) a.asSet = true;
    else if (abbrev(word, 'suppress-map') && w[0]) a.suppressMap = w.shift();
    else if ((abbrev(word, 'attribute-map') || abbrev(word, 'route-map')) && w[0]) a.attributeMap = w.shift();
    else throw wrong(word);
  }
  const list = familyOf(s).aggregates;
  const k = list.findIndex((x) => x.network === network && x.prefix === prefix);
  if (k >= 0) list.splice(k, 1);
  list.push(a);
}

const BGP_COMMANDS: Command[] = [
  ...peerLists(),
  ...sessionOption('timers <0-65535> <0-65535>', 'Keepalive and hold time of this neighbor', 'timers', ([k, h]) => {
    if (int(h, 0, 65535) !== 0 && int(h, 0, 65535) < 3) throw new Error('hold time must be 0 or at least 3 seconds');
    return { keepalive: int(k, 0, 65535), hold: int(h, 0, 65535) };
  }),
  ...sessionOption('ttl-security hops <1-254>', 'Accept packets from at most so many hops away; both ends send TTL 255', 'ttlHops', ([h]) => int(h, 1, 254)),
  { syntax: 'no neighbor <ip> ttl-security', modes: BGP, help: 'Any distance', run: (s, [a]) => void delete peer(s, a).ttlHops },
  ...sessionOption('disable-connected-check', 'An eBGP neighbor one hop away by its loopback', 'noConnectedCheck', () => true),
  ...sessionOption('fall-over', 'Close the session when the route to the neighbor goes', 'fallOver', () => 'route', false),
  { syntax: 'neighbor <ip> fall-over bfd', modes: BGP, help: 'Close the session when BFD loses the neighbor', run: (s, [a]) => void (peer(s, a).fallOver = 'bfd') },
  { syntax: 'no neighbor <ip> fall-over bfd', modes: BGP, help: 'Do not use BFD', run: (s, [a]) => void delete peer(s, a).fallOver },
  ...sessionOption('transport connection-mode <mode>', 'active | passive: who opens the TCP connection', 'passive', ([m]) => {
    if (!abbrev(m, 'passive') && !abbrev(m, 'active')) throw wrong(m);
    return abbrev(m, 'passive') ? true : undefined;
  }),
  { syntax: 'neighbor <ip> local-as <as>', modes: BGP, help: 'Be another AS towards this neighbor (migrations)', run: (s, [a, as]) => localAs(s, a, as!) },
  { syntax: 'neighbor <ip> local-as <as> <options...>', modes: BGP, help: 'no-prepend [replace-as]', choices: ['no-prepend', 'no-prepend replace-as'], run: (s, [a, as, o]) => localAs(s, a, as!, o) },
  { syntax: 'no neighbor <ip> local-as', modes: BGP, help: 'Our own AS', run: (s, [a]) => {
    delete peer(s, a).localAs;
    restart(s, peer(s, a), 'Local AS changed');
  } },
  { syntax: 'neighbor <ip> maximum-prefix <options...>', modes: FAMILY, help: '<limit> [threshold %] [warning-only | restart <minutes>]', run: (s, [a, o]) => void (inFamily(s, a).maxPrefix = maximumPrefix(o!)) },
  { syntax: 'no neighbor <ip> maximum-prefix', modes: FAMILY, help: 'No limit', run: (s, [a]) => void delete inFamily(s, a).maxPrefix },
  { syntax: 'no neighbor <ip> maximum-prefix <options...>', modes: FAMILY, help: 'No limit', run: (s, [a]) => void delete inFamily(s, a).maxPrefix },
  { syntax: 'neighbor <ip> soft-reconfiguration inbound', modes: FAMILY, help: 'Keep routes as received, for received-routes', run: (s, [a]) => void (inFamily(s, a).softIn = true) },
  { syntax: 'no neighbor <ip> soft-reconfiguration inbound', modes: FAMILY, help: 'Do not keep them', run: (s, [a]) => void delete inFamily(s, a).softIn },
  { syntax: 'neighbor <ip> remove-private-as', modes: FAMILY, help: 'Take private AS numbers out of paths sent', run: (s, [a]) => void (inFamily(s, a).removePrivate = 'plain') },
  { syntax: 'neighbor <ip> remove-private-as all', modes: FAMILY, help: 'Out of mixed paths too', run: (s, [a]) => void (inFamily(s, a).removePrivate = 'all') },
  { syntax: 'neighbor <ip> remove-private-as all replace-as', modes: FAMILY, help: 'Put our AS in their place', run: (s, [a]) => void (inFamily(s, a).removePrivate = 'replace') },
  { syntax: 'no neighbor <ip> remove-private-as', modes: FAMILY, help: 'Leave them in', run: (s, [a]) => void delete inFamily(s, a).removePrivate },
  { syntax: 'neighbor <ip> next-hop-self all', modes: FAMILY, help: 'For reflected routes too', run: (s, [a]) => void (inFamily(s, a).nextHopSelf = true) },
  { syntax: 'neighbor <ip> next-hop-unchanged', modes: FAMILY, help: 'Leave the next hop of eBGP routes as it is', run: (s, [a]) => void (inFamily(s, a).nextHopUnchanged = true) },
  { syntax: 'no neighbor <ip> next-hop-unchanged', modes: FAMILY, help: 'We are the next hop', run: (s, [a]) => void delete inFamily(s, a).nextHopUnchanged },
  { syntax: 'neighbor <ip> default-originate route-map <name>', modes: FAMILY, help: 'Only while a route passes the map', run: (s, [a, m]) => void Object.assign(inFamily(s, a), { defaultOriginate: true, defaultMap: m }) },
  { syntax: 'neighbor <ip> advertise-map <map> <condition> <map2>', modes: FAMILY, help: 'exist-map | non-exist-map: advertise some routes only while another route is there, or is not', run: (s, [a, m, c, w]) => {
    if (!abbrev(c, 'exist-map') && !abbrev(c, 'non-exist-map')) throw wrong(c);
    inFamily(s, a).conditional = { map: m!, when: w!, exists: abbrev(c, 'exist-map') };
  } },
  { syntax: 'no neighbor <ip> advertise-map <rest...>', modes: FAMILY, help: 'Advertise them always', run: (s, [a]) => void delete inFamily(s, a).conditional },
  { syntax: 'timers bgp <0-65535> <0-65535>', modes: BGP, help: 'Keepalive and hold time', run: (s, [k, h]) => void (s.currentBgp!.timers = { keepalive: int(k, 0, 65535), hold: int(h, 0, 65535) }) },
  { syntax: 'no timers bgp', modes: BGP, help: 'Back to 60 and 180', run: (s) => void (s.currentBgp!.timers = { keepalive: 60, hold: 180 }) },
  ...BESTPATH.flatMap((b): Command[] => [
    { syntax: `bgp bestpath ${b}`, modes: BGP, help: 'Change how the best path is chosen', run: (s) => void s.currentBgp!.bestpath.add(b) },
    { syntax: `no bgp bestpath ${b}`, modes: BGP, help: 'The usual rule', run: (s) => void s.currentBgp!.bestpath.delete(b) },
  ]),
  { syntax: 'bgp always-compare-med', modes: BGP, help: 'Compare MED between different neighbor ASes', run: (s) => void (s.currentBgp!.alwaysCompareMed = true) },
  { syntax: 'no bgp always-compare-med', modes: BGP, help: 'Only within one AS', run: (s) => void (s.currentBgp!.alwaysCompareMed = false) },
  { syntax: 'bgp confederation identifier <as>', modes: BGP, help: 'The AS the confederation is to the outside', run: (s, [n]) => {
    s.currentBgp!.confederation = int(n, 1, 4294967295);
    s.currentBgp!.reset('Confederation changed');
  } },
  { syntax: 'no bgp confederation identifier', modes: BGP, help: 'No confederation', run: (s) => {
    s.currentBgp!.confederation = undefined;
    s.currentBgp!.reset('Confederation changed');
  } },
  { syntax: 'bgp confederation peers <as...>', modes: BGP, help: 'Other member ASes', run: (s, [l]) => words(l).forEach((x) => s.currentBgp!.confedPeers.add(int(x, 1, 4294967295))) },
  { syntax: 'no bgp confederation peers <as...>', modes: BGP, help: 'Remove member ASes', run: (s, [l]) => words(l).forEach((x) => s.currentBgp!.confedPeers.delete(Number(x))) },
  { syntax: 'bgp listen range <prefix> peer-group <name>', modes: BGP, help: 'Accept neighbors from a subnet, with the settings of a group', run: (s, [p, g]) => {
    const { network, prefix } = prefixArg(p, undefined);
    if (!s.currentBgp!.groups.has(g!)) throw new Error(`Configure the peer-group ${g} first`);
    const l = s.currentBgp!.listen;
    if (!l.some((x) => x.network === network && x.prefix === prefix)) l.push({ network: networkAddress(network, prefix), prefix, group: g! });
  } },
  { syntax: 'no bgp listen range <prefix> peer-group <name>', modes: BGP, help: 'Stop accepting them', run: (s, [p]) => {
    const { network, prefix } = prefixArg(p, undefined);
    const b = s.currentBgp!;
    b.listen.splice(0, b.listen.length, ...b.listen.filter((x) => x.network !== network || x.prefix !== prefix));
    for (const n of [...b.neighbors.values()]) if (n.dynamic) b.removeNeighbor(n.address);
  } },
  { syntax: 'bgp listen limit <1-5000>', modes: BGP, help: 'How many such neighbors', run: (s, [n]) => void (s.currentBgp!.listenLimit = int(n, 1, 5000)) },
  { syntax: 'bgp dampening', modes: FAMILY, help: 'Hold back routes that flap', run: (s) => void (s.currentBgp!.dampening = { halfLife: 15, reuse: 750, suppress: 2000, max: 60 }) },
  { syntax: 'bgp dampening <1-45> <1-20000> <1-20000> <1-255>', modes: FAMILY, help: 'Half-life, reuse and suppress penalties, maximum minutes', run: (s, [h, r, u, m]) => void (s.currentBgp!.dampening = { halfLife: int(h, 1, 45), reuse: int(r, 1, 20000), suppress: int(u, 1, 20000), max: int(m, 1, 255) }) },
  { syntax: 'no bgp dampening', modes: FAMILY, help: 'Do not', run: (s) => {
    s.currentBgp!.dampening = undefined;
    s.currentBgp!.clearDampening();
  } },
  { syntax: 'network <ip> mask <mask> route-map <name>', modes: FAMILY, help: 'Announce a network with attributes from a route map', run: (s, [n, m, map]) => mapped(s, n, m, { map }) },
  { syntax: 'network <ip> route-map <name>', modes: FAMILY, help: 'The same for a classful network or an IPv6 prefix', run: (s, [n, map]) => mapped(s, n, undefined, { map }) },
  { syntax: 'network <ip> mask <mask> backdoor', modes: FAMILY, help: 'Prefer the route an IGP has', run: (s, [n, m]) => mapped(s, n, m, { backdoor: true }) },
  { syntax: 'no network <ip> mask <mask> route-map <name>', modes: FAMILY, help: 'Stop announcing it', run: (s, [n, m]) => s.execute(`no network ${n} mask ${m}`) },
  { syntax: 'aggregate-address <ip> <mask> <options...>', modes: FAMILY, help: '[as-set] [summary-only] [suppress-map <map>] [attribute-map <map>]', choices: ['as-set', 'summary-only', 'suppress-map', 'attribute-map'], run: (s, [n, m, o]) => aggregate(s, n, m, o!) },
  { syntax: 'no aggregate-address <ip> <mask> <options...>', modes: FAMILY, help: 'Remove an aggregate', run: (s, [n, m]) => s.execute(`no aggregate-address ${n} ${m}`) },

  { syntax: 'show ip bgp neighbors <ip> received-routes', modes: EXEC, help: 'Routes as received, before our policy', run: (s, [a]) => running(s).showNeighborRoutes(known(s, a), 'raw') },
  { syntax: 'show ip bgp regexp <regexp...>', modes: EXEC, help: 'Routes whose AS path matches', run: (s, [re]) => {
    const r = asPathRegExp(re!);
    return running(s).showWhere((p) => r.test(p.asPath.join(' ')));
  } },
  { syntax: 'show ip bgp filter-list <n>', modes: EXEC, help: 'Routes an AS path list permits', run: (s, [n]) => running(s).showWhere((p) => running(s).host.asPathPermits(n!, p.asPath)) },
  { syntax: 'show ip bgp prefix-list <name>', modes: EXEC, help: 'Routes a prefix list permits', run: (s, [n]) => running(s).showWhere((p) => running(s).host.prefixPermits(n!, p.network, p.prefix)) },
  { syntax: 'show ip bgp route-map <name>', modes: EXEC, help: 'Routes a route map permits', run: (s, [n]) => {
    const b = running(s);
    return b.showWhere((p) => b.host.routeMap(n!)?.find((e) => b.host.matches(e, p.network, p.prefix, { communities: p.communities, asPath: p.asPath, metric: p.med, nextHop: p.nextHop, localPref: p.localPref }))?.action === 'permit');
  } },
  { syntax: 'show ip bgp community', modes: EXEC, help: 'Routes that carry communities', run: (s) => running(s).showWhere((p) => Boolean(p.communities?.length)) },
  { syntax: 'show ip bgp community <values...>', modes: EXEC, help: 'Routes with these communities', run: (s, [v]) => running(s).showWhere((p) => words(v).every((c) => p.communities?.includes(c))) },
  { syntax: 'show ip bgp cidr-only', modes: EXEC, help: 'Routes that are not classful', run: (s) => running(s).showWhere((p) => p.prefix !== prefixArg(p.network, undefined).prefix) },
  { syntax: 'show ip bgp <network> <mask> longer-prefixes', modes: EXEC, help: 'A network and everything inside it', run: (s, [n, m]) => {
    const { network, prefix } = prefixArg(n, m);
    return running(s).showWhere((p) => p.prefix >= prefix && networkAddress(p.network, prefix) === network);
  } },
  { syntax: 'show ip bgp <network> <mask>', modes: EXEC, help: 'One network, by mask', run: (s, [n, m]) => running(s).showPrefix(ip(n), parsePrefix(ip(m))) },
  { syntax: 'show ip bgp rib-failure', modes: EXEC, help: 'Best paths the routing table did not take', run: (s) => ['  Network            Next Hop                      RIB-failure   RIB-NH Matches', ...running(s).ribFailures().map(({ p }) => `${`${p.network}/${p.prefix}`.padEnd(21)}${p.nextHop.padEnd(30)}Higher admin distance              n/a`)].join('\n') },
  { syntax: 'show ip bgp paths', modes: EXEC, help: 'AS paths in use', run: (s) => {
    const count = new Map<string, number>();
    for (const p of [...running(s).table.values()].flat()) count.set([...p.asPath, p.origin].join(' '), (count.get([...p.asPath, p.origin].join(' ')) ?? 0) + 1);
    return ['Address    Hash Refcount Metric Path', ...[...count].map(([path, n], k) => `0x${(0x60e5742c + k * 0x70).toString(16).toUpperCase()} ${String(k).padStart(4)} ${String(n).padStart(8)} ${'0'.padStart(6)} ${path}`)].join('\n');
  } },
  { syntax: 'show ip bgp dampening <what>', modes: EXEC, help: 'parameters | dampened-paths | flap-statistics', choices: ['parameters', 'dampened-paths', 'flap-statistics'], run: (s, [w]) => {
    const b = running(s);
    const d = b.dampening;
    if (!d) return '% dampening not enabled for base';
    if (abbrev(w, 'parameters')) return [` dampening ${d.halfLife} ${d.reuse} ${d.suppress} ${d.max}`, `  Half-life time      : ${d.halfLife} mins       Decay Time       : ${Math.round(d.halfLife * 155 / 1)} secs`, `  Max suppress penalty: ${Math.round(d.reuse * 2 ** (d.max / d.halfLife))}         Max suppress time: ${d.max} mins`, `  Suppress penalty    :  ${d.suppress}         Reuse penalty    : ${d.reuse}`].join('\n');
    const all = b.flapping();
    if (abbrev(w, 'dampened-paths')) return ['     Network          From             Reuse    Path', ...all.filter((x) => x.reuseIn !== undefined).map((x) => ` *d ${`${x.network}/${x.prefix}`.padEnd(17)}${x.from.padEnd(17)}${age(x.reuseIn! * 60_000)}`)].join('\n');
    if (abbrev(w, 'flap-statistics')) return ['     Network          From            Flaps Duration Reuse    Path', ...all.map((x) => ` ${x.reuseIn === undefined ? '* ' : '*d'}  ${`${x.network}/${x.prefix}`.padEnd(17)}${x.from.padEnd(16)}${String(x.flaps).padEnd(6)}${age(b.host.clock - x.since)} ${x.reuseIn === undefined ? '' : age(x.reuseIn * 60_000)}`)].join('\n');
    throw wrong(w);
  } },
  { syntax: 'clear ip bgp dampening', modes: ['privileged'], help: 'Forget the penalties', run: (s) => running(s).clearDampening() },
  ...also('show bgp ipv4 unicast', EXEC, 'BGP for IPv4: the same as show ip bgp', 'show ip bgp'),
  ...also('show bgp vpnv4 unicast', EXEC, 'BGP for VPNv4: the same as show ip bgp vpnv4', 'show ip bgp vpnv4'),
  ...also('clear bgp ipv4 unicast', ['privileged'], 'The same as clear ip bgp', 'clear ip bgp'),
  { syntax: 'show bgp summary', modes: EXEC, help: 'Summary of BGP neighbor status', run: (s) => s.execute('show ip bgp summary') },
  ...knobs([
    { syntax: 'bgp graceful-restart', modes: BGP, help: 'Graceful restart capability' },
    { syntax: 'bgp graceful-restart restart-time <1-3600>', modes: BGP, help: 'Longest restart of ours' },
    { syntax: 'bgp graceful-restart stalepath-time <1-3600>', modes: BGP, help: 'How long stale paths are kept' },
    { syntax: 'bgp deterministic-med', modes: BGP, help: 'Compare MED per neighbor AS first (paths are always compared that way here)' },
    { syntax: 'bgp maxas-limit <1-254>', modes: BGP, help: 'Longest AS path' },
    { syntax: 'bgp enforce-first-as', modes: BGP, help: 'The neighbor must be first in the path', on: true },
    { syntax: 'bgp fast-external-fallover', modes: BGP, help: 'Close eBGP sessions when the link goes down', on: true },
    { syntax: 'bgp scan-time <5-60>', modes: BGP, help: 'Background scan interval' },
    { syntax: 'bgp nexthop trigger delay <0-100>', modes: BGP, help: 'Next hop tracking delay' },
    { syntax: 'table-map <name>', modes: FAMILY.slice(0, 1), help: 'Route map for the routing table' },
    { syntax: 'neighbor <ip> advertisement-interval <0-600>', modes: BGP, help: 'Shortest time between updates', key: 3 },
    { syntax: 'neighbor <ip> version 4', modes: BGP, help: 'BGP version', key: 3 },
    { syntax: 'neighbor <ip> transport path-mtu-discovery', modes: BGP, help: 'Path MTU discovery of the session', key: 4 },
    { syntax: 'neighbor <ip> capability orf prefix-list both', modes: BGP, help: 'Outbound route filter capability', key: 6 },
    { syntax: 'neighbor <ip> dmzlink-bw', modes: BGP, help: 'Carry link bandwidth', key: 3 },
  ]),
];

function localAs(s: Session, a: string | undefined, as: string, rest = ''): void {
  const n = peer(s, a);
  const n2 = int(as, 1, 4294967295);
  if (n2 === s.currentBgp!.as) throw new Error('Cannot have local-as same as BGP AS number');
  const w = words(rest);
  if (w.length && !abbrev(w[0], 'no-prepend')) throw wrong(w[0]);
  if (w[1] !== undefined && !abbrev(w[1], 'replace-as')) throw wrong(w[1]);
  n.localAs = { as: n2, ...(w.length ? { noPrepend: true } : {}), ...(w[1] ? { replace: true } : {}) };
  restart(s, n, 'Local AS changed');
}

/** Interface lines of this file, for the running-config. */
export function policyInterfaceConfig(i: Interface): string[] {
  return [
    ...(i.rpf ? [` ip verify unicast source reachable-via ${i.rpf.mode}${i.rpf.allowDefault ? ' allow-default' : ''}${i.rpf.acl ? ` ${i.rpf.acl}` : ''}`] : []),
    ...(i.policyMap !== undefined ? [` ip policy route-map ${i.policyMap}`] : []),
    ...(i.proxyArp === false ? [' no ip proxy-arp'] : []),
    ...(i.localProxyArp ? [' ip local-proxy-arp'] : []),
  ];
}

export function showRouteMap(s: Session, only?: string): string {
  return [...requireL3(s).routeMaps].filter(([n]) => !only || n === only).flatMap(([name, es]) => es.flatMap((e) => [
    `route-map ${name}, ${e.action}, sequence ${e.seq}`,
    ...(e.description ? [`  Description: ${e.description}`] : []),
    '  Match clauses:', ...matchClauses(e).map((c) => `    ${c.shown}`),
    ...(e.continue === undefined ? [] : [`  Continue: ${e.continue === true ? 'to next entry' : `sequence ${e.continue}`}`]),
    '  Set clauses:', ...setClauses(e).map((c) => `    ${c}`),
    `  Policy routing matches: ${e.hits?.packets ?? 0} packets, ${e.hits?.bytes ?? 0} bytes`,
  ])).join('\n');
}

export const POLICY_COMMANDS: Command[] = [...NAT_COMMANDS, ...GROUP_COMMANDS, ...LIST_COMMANDS, ...FORWARDING_COMMANDS, ...MAP_COMMANDS, ...BGP_COMMANDS];
void CONFIG_MODES;
void normaliseIfName;
