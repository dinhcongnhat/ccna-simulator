import { Firewall } from '../devices/firewall';
import { classfulPrefix, intToIp, ipToInt, isValidIp, networkAddress, parsePrefix } from '../core/addressing';
import type { BgpNeighbor, BgpProcess, BgpTable, PeerFamily } from '../routing/bgp';
import { STUB_KINDS, type EigrpProcess, type KValues } from '../routing/eigrp';
import type { InterfaceEigrpConfig, InterfaceRipConfig } from '../devices/device';
import { sourceKey, type DistributeList, type EigrpSeed, type OffsetList, type PassiveSet, type Redistribution, type RouteMapEntry, type SourceProtocol } from '../routing/policy';
import type { RipProcess } from '../routing/rip';
import type { L3Device } from '../devices/l3-device';
import { isValidIpv6, normaliseIpv6, parseIpv6Prefix } from '../core/ipv6';
import { showIpProtocols } from '../routing/ospf';
import { markingName } from '../services/acl';
import { showRouteMap } from './commands-policy';
import { knobs } from './kept';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireL3, requireRouting, wrong, type Command, type Mode, type Session } from './common';

/** RIP, EIGRP, BGP, redistribution, route maps and prefix lists. */

const RIP: Mode[] = ['config-router-rip'];
const RIP_ANY: Mode[] = [...RIP, 'config-rtr-rip'];
const EIGRP: Mode[] = ['config-router-eigrp', 'config-rtr-eigrp'];
/** Named mode keeps some commands under the address family and the others under `topology base`. */
const EIGRP_AF: Mode[] = [...EIGRP, 'config-router-eigrp-af'];
const EIGRP_TOPO: Mode[] = [...EIGRP, 'config-router-af-topo'];
const BGP: Mode[] = ['config-router-bgp'];
const FAMILY: Mode[] = [...BGP, 'config-router-af'];
const MAP: Mode[] = ['config-route-map'];
export const ROUTERS: Mode[] = ['config', 'config-router', 'config-rtr', 'config-rtr-rip', 'config-router-named', 'config-router-isis', ...RIP, ...EIGRP, ...BGP, ...MAP];
const SOURCES: SourceProtocol[] = ['connected', 'static', 'rip', 'eigrp', 'ospf', 'bgp', 'isis'];

const rip = (s: Session): RipProcess => s.currentRip!;
const eigrp = (s: Session): EigrpProcess => s.currentEigrp!;
const bgp = (s: Session): BgpProcess => s.currentBgp!;
/** The address family being configured; IPv4 unicast outside `address-family`. */
export const familyOf = (s: Session): BgpTable => bgp(s).family(s.mode === 'config-router-af' ? s.currentFamily! : 'ipv4', true);
/** Whether the process being configured routes IPv6. */
const six = (s: Session): boolean => s.mode === 'config-router-isis-af' || s.mode.startsWith('config-rtr') || (s.mode === 'config-router-af' && s.currentFamily === 'ipv6') || (s.mode === 'config-router-af-topo' && eigrp(s).v6);

const words = (rest: string | undefined) => (rest ?? '').trim().split(/\s+/).filter(Boolean);

function seed(w: string[]): EigrpSeed {
  if (w.length < 5) throw new Error('Incomplete command.');
  return { bandwidth: int(w[0], 1, 4294967295), delay: int(w[1], 0, 4294967295), reliability: int(w[2], 0, 255), load: int(w[3], 1, 255), mtu: int(w[4], 1, 65535) };
}

/** `redistribute <protocol> [id] [metric ...] [metric-type 1|2] [subnets] [route-map NAME]`. */
function parseRedistribution(rest: string | undefined, into: SourceProtocol, v6 = false): Redistribution {
  const w = words(rest);
  const hits = SOURCES.filter((p) => w[0] && p.startsWith(w[0].toLowerCase()));
  if (hits.length !== 1) throw new Error(INVALID);
  const out: Redistribution = { protocol: hits[0]! };
  let k = 1;
  if (out.protocol === 'eigrp' || out.protocol === 'ospf' || out.protocol === 'bgp') {
    if (w[k] === undefined) throw new Error('Incomplete command.');
    out.id = int(w[k++], 1, 65535);
  }
  if (v6 && out.protocol === 'rip') {
    if (w[k] === undefined) throw new Error('Incomplete command.');
    out.name = w[k++]!;
  }
  if (out.protocol === 'isis' && w[k] && !/^(level-|metric|route-map|subnets|include)/i.test(w[k]!)) out.name = w[k++]!;
  while (k < w.length) {
    const word = w[k++]!.toLowerCase();
    if (/^level-(1|2|1-2)$/.test(word) && (into === 'isis' || out.protocol === 'isis')) out.levels = word === 'level-1-2' ? [1, 2] : word === 'level-1' ? [1] : [2];
    else if (word === 'metric') {
      if (into === 'eigrp') {
        out.seed = seed(w.slice(k, k + 5));
        k += 5;
      } else out.metric = int(w[k++], 0, into === 'rip' ? 16 : 16777214);
    } else if (abbrev(word, 'metric-type') && word.length > 6 && into === 'ospf') out.metricType = int(w[k++], 1, 2) as 1 | 2;
    else if (abbrev(word, 'subnets') && into === 'ospf' && !v6) out.subnets = true;
    else if (word === 'tag') out.tag = int(w[k++], 0, 4294967295);
    else if (word === 'match' && out.protocol === 'ospf') {
      out.match = [];
      while (/^(internal|external|nssa-external)$/i.test(w[k] ?? '')) {
        const kind = w[k++]!.toLowerCase();
        if (kind === 'internal') out.match.push('internal');
        else if (w[k] === '1' || w[k] === '2') out.match.push(`${kind} ${w[k++]}` as 'external 1');
        else out.match.push(`${kind} 1` as 'external 1', `${kind} 2` as 'external 2');
      }
      if (!out.match.length) throw new Error(INVALID);
    }
    else if (abbrev(word, 'include-connected') && v6) out.includeConnected = true;
    else if (abbrev(word, 'route-map') && w[k]) out.routeMap = w[k++]!;
    else throw new Error(INVALID);
  }
  return out;
}

function redistributeCommands(modes: Mode[], into: SourceProtocol, of: (s: Session) => { redistribute: Map<string, Redistribution> }): Command[] {
  return [
    { syntax: 'redistribute <protocol...>', modes, help: 'Redistribute information from another routing protocol', choices: SOURCES.filter((p) => p !== into || p === 'eigrp' || p === 'ospf'), run: (s, [rest]) => {
      const r = parseRedistribution(rest, into, six(s));
      of(s).redistribute.set(sourceKey(r), r);
      if (into === 'ospf' && !r.subnets && !six(s)) return '% Only classful networks will be redistributed';
    } },
    { syntax: 'no redistribute <protocol...>', modes, help: 'Stop redistributing', run: (s, [rest]) => {
      const w = words(rest);
      const r = parseRedistribution(w.slice(0, /^\d+$/.test(w[1] ?? '') || (six(s) && w[0]?.startsWith('r')) || (w[0]?.startsWith('i') && w[1] && !/^(level-|metric|route-map|subnets)/i.test(w[1])) ? 2 : 1).join(' '), into, six(s));
      of(s).redistribute.delete(sourceKey(r));
    } },
  ];
}

export function passiveCommands(modes: Mode[], of: (s: Session) => PassiveSet): Command[] {
  const name = (s: Session, n: string | undefined) => (abbrev(n, 'default') ? undefined : s.device.iface(n!).name);
  return [
    { syntax: 'passive-interface <name...>', modes, help: 'Suppress routing updates on an interface (or "default")', run: (s, [n]) => of(s).set(name(s, n), true) },
    { syntax: 'no passive-interface <name...>', modes, help: 'Send updates on the interface again', run: (s, [n]) => of(s).set(name(s, n), false) },
  ];
}

export { redistributeCommands };

/** `distribute-list [prefix | route-map] <list> in|out [<interface> | <source>]`. */
function parseDistribute(s: Session, rest: string | undefined): DistributeList {
  const w = words(rest);
  const kind = w.length > 2 && w[0] === 'prefix' ? 'prefix' : w.length > 2 && abbrev(w[0], 'route-map') && w[0]!.length > 4 ? 'route-map' : 'acl';
  if (kind !== 'acl') w.shift();
  const [list, dir, ...where] = w;
  if (!list || !dir) throw new Error('Incomplete command.');
  const direction = abbrev(dir, 'in') ? 'in' : abbrev(dir, 'out') ? 'out' : undefined;
  if (!direction) throw wrong(dir);
  const f: DistributeList = { direction, kind, list };
  if (!where.length) return f;
  const source = SOURCES.find((x) => x === where[0]!.toLowerCase());
  if (source && direction === 'out') return { ...f, source: [source, ...where.slice(1)].join(' ') };
  return { ...f, iface: s.device.iface(where.join(' ')).name };
}

export function distributeCommands(modes: Mode[], of: (s: Session) => DistributeList[], after: (s: Session) => void = () => {}): Command[] {
  const same = (a: DistributeList, b: DistributeList) => a.direction === b.direction && a.iface === b.iface && a.source === b.source;
  const drop = (list: DistributeList[], f: DistributeList) => {
    const k = list.findIndex((x) => same(x, f));
    if (k >= 0) list.splice(k, 1);
  };
  const choices = ['prefix', 'route-map'];
  return [
    { syntax: 'distribute-list <list...>', modes, help: 'Filter networks: [prefix | route-map] <list> in|out [<interface> | <source>]', choices, run: (s, [rest]) => {
      const f = parseDistribute(s, rest);
      drop(of(s), f);
      of(s).push(f);
      after(s);
    } },
    { syntax: 'no distribute-list <list...>', modes, help: 'Stop filtering', choices, run: (s, [rest]) => {
      drop(of(s), parseDistribute(s, rest));
      after(s);
    } },
  ];
}

/** `offset-list <acl> in|out <n> [<interface>]`. */
function offsetCommands(modes: Mode[], max: number, of: (s: Session) => OffsetList[], after: (s: Session) => void = () => {}): Command[] {
  const parse = (s: Session, rest: string | undefined): OffsetList => {
    const [list, dir, n, ...where] = words(rest);
    if (!list || !dir || n === undefined) throw new Error('Incomplete command.');
    const direction = abbrev(dir, 'in') ? 'in' : abbrev(dir, 'out') ? 'out' : undefined;
    if (!direction) throw wrong(dir);
    return { list, direction, offset: int(n, 0, max), ...(where.length ? { iface: s.device.iface(where.join(' ')).name } : {}) };
  };
  const drop = (list: OffsetList[], o: OffsetList) => {
    const k = list.findIndex((x) => x.direction === o.direction && x.iface === o.iface);
    if (k >= 0) list.splice(k, 1);
  };
  return [
    { syntax: 'offset-list <list...>', modes, help: 'Make routes look further away: <acl> in|out <offset> [<interface>]', run: (s, [rest]) => {
      const o = parse(s, rest);
      drop(of(s), o);
      of(s).push(o);
      after(s);
    } },
    { syntax: 'no offset-list <list...>', modes, help: 'Remove an offset', run: (s, [rest]) => {
      drop(of(s), parse(s, rest));
      after(s);
    } },
  ];
}

const versions = (rest: string | undefined): (1 | 2)[] => {
  const v = [...new Set(words(rest).map((w) => int(w, 1, 2) as 1 | 2))];
  if (!v.length) throw new Error('Incomplete command.');
  return v.sort();
};
function setRip(s: Session, patch: Partial<InterfaceRipConfig>): void {
  const i = iface(s);
  i.rip = { ...i.rip, ...patch };
}
function ripSummary(s: Session, net: string | undefined, mask: string | undefined, add: boolean): void {
  const prefix = parsePrefix(ip(mask));
  const network = networkAddress(ip(net), prefix);
  const rest = (iface(s).rip?.summaries ?? []).filter((x) => x.network !== network || x.prefix !== prefix);
  setRip(s, { summaries: add ? [...rest, { network, prefix }] : rest });
}
/** A changed policy makes the neighbors exchange their tables again. */
const resync = (s: Session) => eigrp(s).reset('route configuration changed');

/** A neighbor's address, of either version of IP. */
export function peerAddress(text: string | undefined): string {
  return text?.includes(':') && isValidIpv6(text) ? normaliseIpv6(text) : ip(text);
}

/** A neighbor, or a peer group: groups take the same settings. */
export function peer(s: Session, address: string | undefined): BgpNeighbor {
  const group = bgp(s).groups.get(address ?? '');
  if (group) return group;
  const n = bgp(s).neighbors.get(peerAddress(address));
  if (!n?.remoteAs && n?.group === undefined) throw new Error('Specify remote-as or peer-group commands first');
  return n!;
}

/** Its settings in the address family at hand. */
const inFamily = (s: Session, n: BgpNeighbor): PeerFamily => bgp(s).settings(n, familyOf(s).family_);

/** Starts a neighbor's session again; of a group, every member's. */
export function restart(s: Session, n: BgpNeighbor, reason: string): void {
  const p = bgp(s);
  for (const x of p.groups.has(n.address) ? [...p.neighbors.values()].filter((m) => m.group === n.address) : [n]) p.resetNeighbor(x, reason);
}

/** The BGP process a show or clear command looks at. */
export function running(s: Session): BgpProcess {
  const p = requireL3(s).bgp;
  if (!p) throw new Error('BGP not active');
  return p;
}

export function prefixArg(network: string | undefined, mask: string | undefined): { network: string; prefix: number } {
  if (network?.includes(':')) {
    const v6 = parseIpv6Prefix(network);
    return { network: v6.address, prefix: v6.prefix };
  }
  const [address, length] = (network ?? '').split('/');
  const net = ip(address);
  const prefix = length !== undefined ? int(length, 0, 32) : mask ? parsePrefix(mask) : classfulPrefix(net);
  return { network: net, prefix };
}

/** `neighbor <who> <option>` in an address family; `no` leaves it to the peer group, or the default. */
function neighborOption(syntax: string, help: string, key: keyof PeerFamily, value: (v: string) => unknown = () => true): Command[] {
  const bare = syntax.replace(/ <[^>]+>$/, '');
  return [
    { syntax: `neighbor <ip> ${syntax}`, modes: FAMILY, help, run: (s, [a, v]) => void Object.assign(inFamily(s, peer(s, a)), { [key]: value(v ?? '') }) },
    { syntax: `no neighbor <ip> ${bare}`, modes: FAMILY, help: `Undo: ${help.toLowerCase()}`, run: (s, [a]) => void delete (inFamily(s, peer(s, a)) as Partial<PeerFamily>)[key] },
  ];
}

const mapEntry = (s: Session): RouteMapEntry => s.currentRouteMap!;

export const ROUTING_COMMANDS: Command[] = [
  // ------------------------------------------------------------- RIP
  { syntax: 'router rip', modes: ROUTERS, help: 'Routing Information Protocol (RIP)', run: (s) => {
    s.currentRip = requireRouting(s).ripProcess();
    s.mode = 'config-router-rip';
  } },
  { syntax: 'no router rip', modes: ['config'], help: 'Remove RIP', run: (s) => void (requireL3(s).rip = undefined) },
  { syntax: 'version <version>', modes: RIP, help: 'RIP version: 1 or 2', choices: ['1', '2'], run: (s, [v]) => void (rip(s).version = int(v, 1, 2) as 1 | 2) },
  { syntax: 'no version', modes: RIP, help: 'Send version 1, receive both', run: (s) => void (rip(s).version = undefined) },
  { syntax: 'network <ip>', modes: RIP, help: 'Enable RIP on interfaces in a classful network', run: (s, [n]) => {
    const net = networkAddress(ip(n), classfulPrefix(n!));
    if (!rip(s).networks.includes(net)) rip(s).networks.push(net);
  } },
  { syntax: 'no network <ip>', modes: RIP, help: 'Remove a network', run: (s, [n]) => {
    const k = rip(s).networks.indexOf(networkAddress(ip(n), classfulPrefix(n!)));
    if (k >= 0) rip(s).networks.splice(k, 1);
  } },
  { syntax: 'auto-summary', modes: RIP, help: 'Summarize at classful boundaries', run: (s) => void (rip(s).autoSummary = true) },
  { syntax: 'no auto-summary', modes: RIP, help: 'Advertise subnets', run: (s) => void (rip(s).autoSummary = false) },
  { syntax: 'default-information originate', modes: RIP, help: 'Advertise a default route', run: (s) => void (rip(s).defaultOriginate = true) },
  { syntax: 'no default-information originate', modes: RIP, help: 'Stop advertising the default route', run: (s) => void (rip(s).defaultOriginate = false) },
  { syntax: 'default-metric <1-16>', modes: RIP_ANY, help: 'Metric of redistributed routes', run: (s, [m]) => void (rip(s).defaultMetric = int(m, 1, 16)) },
  { syntax: 'no default-metric', modes: RIP_ANY, help: 'No default metric', run: (s) => void (rip(s).defaultMetric = undefined) },
  { syntax: 'distance <1-255>', modes: RIP_ANY, help: 'Administrative distance', run: (s, [d]) => void (rip(s).distance = int(d, 1, 255)) },
  { syntax: 'no distance', modes: RIP_ANY, help: 'Back to 120', run: (s) => void (rip(s).distance = 120) },
  ...passiveCommands(RIP, (s) => rip(s).passive),
  ...redistributeCommands(RIP_ANY, 'rip', rip),
  ...distributeCommands(RIP_ANY, (s) => rip(s).filters),
  ...offsetCommands(RIP_ANY, 16, (s) => rip(s).offsets),
  { syntax: 'neighbor <ip>', modes: RIP, help: 'Send updates straight to this router', run: (s, [n]) => void (rip(s).statics.includes(ip(n)) || rip(s).statics.push(ip(n))) },
  { syntax: 'no neighbor <ip>', modes: RIP, help: 'Remove the neighbor', run: (s, [n]) => {
    const k = rip(s).statics.indexOf(ip(n));
    if (k >= 0) rip(s).statics.splice(k, 1);
  } },
  { syntax: 'maximum-paths <1-32>', modes: RIP_ANY, help: 'Forward packets over multiple paths', run: (s, [n]) => void (rip(s).maximumPaths = int(n, 1, 32)) },
  { syntax: 'no maximum-paths', modes: RIP_ANY, help: 'Four paths', run: (s) => void (rip(s).maximumPaths = 4) },
  { syntax: 'ip rip send version <versions...>', modes: IF_MODES, help: '1 | 2 | 1 2', choices: ['1', '2'], run: (s, [v]) => setRip(s, { send: versions(v) }) },
  { syntax: 'no ip rip send version', modes: IF_MODES, help: 'As the process says', run: (s) => setRip(s, { send: undefined }) },
  { syntax: 'ip rip receive version <versions...>', modes: IF_MODES, help: '1 | 2 | 1 2', choices: ['1', '2'], run: (s, [v]) => setRip(s, { receive: versions(v) }) },
  { syntax: 'no ip rip receive version', modes: IF_MODES, help: 'As the process says', run: (s) => setRip(s, { receive: undefined }) },
  { syntax: 'ip summary-address rip <ip> <mask>', modes: IF_MODES, help: 'Perform address summarization', run: (s, [n, m]) => ripSummary(s, n, m, true) },
  { syntax: 'no ip summary-address rip <ip> <mask>', modes: IF_MODES, help: 'Advertise the parts again', run: (s, [n, m]) => ripSummary(s, n, m, false) },
  { syntax: 'ip split-horizon', modes: IF_MODES, help: 'Do not send RIP routes back where they came from (the default)', run: (s) => setRip(s, { splitHorizon: undefined }) },
  { syntax: 'no ip split-horizon', modes: IF_MODES, help: 'Send RIP routes back where they came from', run: (s) => setRip(s, { splitHorizon: false }) },
  ...knobs([
    { syntax: 'timers basic <0-4294967295> <1-4294967295> <0-4294967295> <1-4294967295>', modes: RIP, help: 'Update, invalid, hold-down and flush timers' },
    { syntax: 'output-delay <8-50>', modes: RIP, help: 'Milliseconds between packets of one update' },
    { syntax: 'validate-update-source', modes: RIP, help: 'Only believe updates from the same network', on: true },
    { syntax: 'flash-update-threshold <0-30>', modes: RIP, help: 'No triggered update this close to a regular one' },
    { syntax: 'ip rip triggered', modes: IF_MODES, help: 'Updates only when something changes' },
    { syntax: 'ip rip advertise <1-300>', modes: IF_MODES, help: 'Seconds between updates here' },
  ]),
  { syntax: 'show ip rip database', modes: EXEC, help: 'RIP routing database', run: (s) => requireL3(s).rip?.showDatabase() ?? '' },

  // ------------------------------------------------------------- EIGRP
  { syntax: 'router eigrp <as>', modes: ROUTERS, help: 'EIGRP: an autonomous system number, or a name for named mode', run: (s, [as]) => {
    if (!/^\d+$/.test(as!)) return enterNamed(s, as!);
    s.currentEigrp = requireRouting(s).eigrpProcess(int(as, 1, 65535));
    s.mode = 'config-router-eigrp';
  } },
  { syntax: 'no router eigrp <as>', modes: ['config'], help: 'Remove an EIGRP process', run: (s, [as]) => {
    if (!/^\d+$/.test(as!)) return dropNamed(s, as!);
    const r = requireL3(s);
    r.eigrp.get(int(as, 1, 65535))?.reset('EIGRP removed');
    r.eigrp.delete(int(as, 1, 65535));
  } },
  { syntax: 'network <ip>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'Enable EIGRP on interfaces in a network', run: (s, [n]) => {
    const net = networkAddress(ip(n), classfulPrefix(n!));
    if (!eigrp(s).networks.some((x) => x.address === net && !x.wildcard)) eigrp(s).networks.push({ address: net });
  } },
  { syntax: 'network <ip> <wildcard>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'Enable EIGRP on interfaces matching a wildcard', run: (s, [n, w]) => {
    let wildcard = ip(w);
    // IOS turns a subnet mask typed by habit into the wildcard it stands for.
    if (wildcard !== '255.255.255.255' && ipToInt(wildcard) >= ipToInt('128.0.0.0')) wildcard = wildcard.split('.').map((o) => 255 - Number(o)).join('.');
    if (!eigrp(s).networks.some((x) => x.address === ip(n) && x.wildcard === wildcard)) eigrp(s).networks.push({ address: ip(n), wildcard });
  } },
  { syntax: 'no network <ip>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'Remove a network', run: (s, [n]) => {
    const k = eigrp(s).networks.findIndex((x) => x.address === networkAddress(ip(n), classfulPrefix(n!)) && !x.wildcard);
    if (k >= 0) eigrp(s).networks.splice(k, 1);
  } },
  { syntax: 'no network <ip> <wildcard>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'Remove a network', run: (s, [n, w]) => {
    const k = eigrp(s).networks.findIndex((x) => x.address === n && x.wildcard === w);
    if (k >= 0) eigrp(s).networks.splice(k, 1);
  } },
  { syntax: 'eigrp router-id <ip>', modes: EIGRP_AF, help: 'Router ID for this EIGRP process', run: (s, [a]) => void (eigrp(s).configuredRouterId = ip(a)) },
  { syntax: 'no eigrp router-id', modes: EIGRP_AF, help: 'Choose the router ID automatically', run: (s) => void (eigrp(s).configuredRouterId = undefined) },
  { syntax: 'variance <1-128>', modes: EIGRP_TOPO, help: 'Control load balancing variance', run: (s, [v]) => void (eigrp(s).variance = int(v, 1, 128)) },
  { syntax: 'no variance', modes: EIGRP_TOPO, help: 'Equal-cost paths only', run: (s) => void (eigrp(s).variance = 1) },
  { syntax: 'maximum-paths <1-32>', modes: EIGRP_TOPO, help: 'Forward packets over multiple paths', run: (s, [v]) => void (eigrp(s).maximumPaths = int(v, 1, 32)) },
  { syntax: 'no maximum-paths', modes: EIGRP_TOPO, help: 'Four paths', run: (s) => void (eigrp(s).maximumPaths = 4) },
  { syntax: 'metric weights <tos> <k1> <k2> <k3> <k4> <k5>', modes: EIGRP_AF, help: 'Modify metric coefficients', run: (s, [, ...k]) => {
    eigrp(s).k = k.map((x) => int(x, 0, 255)) as KValues;
    eigrp(s).reset('metric changed');
  } },
  { syntax: 'no metric weights', modes: EIGRP_AF, help: 'K1 and K3 only', run: (s) => {
    eigrp(s).k = [1, 0, 1, 0, 0];
    eigrp(s).reset('metric changed');
  } },
  { syntax: 'default-metric <bandwidth> <delay> <reliability> <load> <mtu>', modes: EIGRP_TOPO, help: 'Metric of redistributed routes', run: (s, a) => void (eigrp(s).defaultMetric = seed(a)) },
  { syntax: 'no default-metric', modes: EIGRP_TOPO, help: 'No default metric', run: (s) => void (eigrp(s).defaultMetric = undefined) },
  { syntax: 'distance eigrp <internal> <external>', modes: EIGRP_TOPO, help: 'Administrative distances', run: (s, [i, e]) => void (eigrp(s).distance = { internal: int(i, 1, 255), external: int(e, 1, 255) }) },
  { syntax: 'no distance eigrp', modes: EIGRP_TOPO, help: 'Back to 90 and 170', run: (s) => void (eigrp(s).distance = { internal: 90, external: 170 }) },
  { syntax: 'auto-summary', modes: ['config-router-eigrp', 'config-router-af-topo'], help: 'Summarize at classful boundaries', run: (s) => void (eigrp(s).autoSummary = true) },
  { syntax: 'no auto-summary', modes: ['config-router-eigrp', 'config-router-af-topo'], help: 'Advertise subnets (the default)', run: (s) => void (eigrp(s).autoSummary = false) },
  { syntax: 'eigrp stub', modes: EIGRP_AF, help: 'A stub router: advertises its connected and summary routes only', run: (s) => eigrp(s).setStub(['connected', 'summary']) },
  { syntax: 'eigrp stub <kinds...>', modes: EIGRP_AF, help: 'connected | summary | static | redistributed | receive-only', choices: STUB_KINDS, run: (s, [rest]) => {
    const kinds = words(rest).map((w) => STUB_KINDS.find((k) => k.startsWith(w.toLowerCase())));
    if (kinds.some((k) => !k) || (kinds.includes('receive-only') && kinds.length > 1)) throw new Error(INVALID);
    eigrp(s).setStub(STUB_KINDS.filter((k) => kinds.includes(k)));
  } },
  { syntax: 'no eigrp stub', modes: EIGRP_AF, help: 'A full router again', run: (s) => eigrp(s).setStub(undefined) },
  ...passiveCommands(EIGRP, (s) => eigrp(s).passive),
  ...redistributeCommands(EIGRP_TOPO, 'eigrp', eigrp),
  ...distributeCommands(EIGRP_TOPO, (s) => eigrp(s).filters, resync),
  ...offsetCommands(EIGRP_TOPO, 2147483647, (s) => eigrp(s).offsets, resync),
  { syntax: 'neighbor <ip> <interface...>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'A neighbor spoken to by unicast', run: (s, [n, i]) => void eigrp(s).statics.set(ip(n), s.device.iface(i!).name) },
  { syntax: 'no neighbor <ip> <interface...>', modes: ['config-router-eigrp', 'config-router-eigrp-af'], help: 'Remove the neighbor', run: (s, [n]) => void eigrp(s).statics.delete(ip(n)) },
  ...(['split-horizon', 'next-hop-self'] as const).flatMap((what): Command[] => {
    const key = what === 'split-horizon' ? 'splitHorizon' : 'nextHopSelf';
    const help = what === 'split-horizon' ? 'Do not send routes back where they came from (the default)' : 'Announce this router as the next hop (the default)';
    const set = (s: Session, as: string | undefined, v: false | undefined) => {
      setEigrp(s, as, { [key]: v });
      requireL3(s).eigrp.get(Number(as))?.reset('route configuration changed');
    };
    return [
      { syntax: `ip ${what} eigrp <as>`, modes: IF_MODES, help, run: (s, [as]) => set(s, as, undefined) },
      { syntax: `no ip ${what} eigrp <as>`, modes: IF_MODES, help: what === 'split-horizon' ? 'Send routes back out where they came from: hubs of multipoint networks need it' : 'Keep the real next hop, so spokes can reach each other directly', run: (s, [as]) => set(s, as, false) },
    ];
  }),
  ...knobs([
    { syntax: 'eigrp log-neighbor-changes', modes: EIGRP, help: 'Log neighbors coming and going', on: true },
    { syntax: 'eigrp log-neighbor-warnings', modes: EIGRP, help: 'Log warnings about neighbors', on: true },
    { syntax: 'eigrp event-log-size <0-443604>', modes: EIGRP, help: 'Lines kept in the event log' },
    { syntax: 'timers active-time <1-65535>', modes: EIGRP, help: 'Minutes to wait for answers to a query' },
    { syntax: 'timers active-time disabled', modes: EIGRP, help: 'Wait for ever', key: 2 },
    { syntax: 'timers graceful-restart purge-time <20-300>', modes: EIGRP, help: 'Seconds to keep routes of a restarting neighbor' },
    { syntax: 'traffic-share balanced', modes: EIGRP, help: 'Share traffic by metric', key: 1 },
    { syntax: 'traffic-share min across-interfaces', modes: EIGRP, help: 'Use only the cheapest of the paths', key: 1 },
    { syntax: 'nsf', modes: EIGRP, help: 'Keep forwarding while the process restarts' },
    { syntax: 'metric maximum-hops <1-255>', modes: EIGRP, help: 'Networks further away are unreachable' },
    { syntax: 'ip bandwidth-percent eigrp <1-65535> <1-999999>', modes: IF_MODES, help: 'Share of the bandwidth EIGRP may use', key: 4 },
  ]),
  { syntax: 'shutdown', modes: EIGRP_AF, help: 'Stop this process', run: (s) => {
    eigrp(s).reset('process shutdown');
    eigrp(s).shutdown = true;
  } },
  { syntax: 'no shutdown', modes: EIGRP_AF, help: 'Start this process', run: (s) => void (eigrp(s).shutdown = false) },
  { syntax: 'ip hello-interval eigrp <as> <seconds>', modes: IF_MODES, help: 'EIGRP hello interval', run: (s, [as, n]) => {
    const i = iface(s);
    i.eigrp = { ...i.eigrp, [int(as, 1, 65535)]: { ...i.eigrp?.[Number(as)], hello: int(n, 1, 65535) } };
  } },
  { syntax: 'ip hold-time eigrp <as> <seconds>', modes: IF_MODES, help: 'EIGRP hold time', run: (s, [as, n]) => {
    const i = iface(s);
    i.eigrp = { ...i.eigrp, [int(as, 1, 65535)]: { ...i.eigrp?.[Number(as)], hold: int(n, 1, 65535) } };
  } },
  { syntax: 'ip summary-address eigrp <as> <ip> <mask>', modes: IF_MODES, help: 'Perform address summarization', run: (s, [as, net, mask]) => summary(s, as, net, mask, 'add') },
  { syntax: 'ip summary-address eigrp <as> <ip> <mask> <1-255>', modes: IF_MODES, help: 'Summary with its own administrative distance', run: (s, [as, net, mask, ad]) => summary(s, as, net, mask, 'add', int(ad, 1, 255)) },
  { syntax: 'no ip summary-address eigrp <as> <ip> <mask>', modes: IF_MODES, help: 'Advertise the parts again', run: (s, [as, net, mask]) => summary(s, as, net, mask, 'remove') },
  { syntax: 'ip authentication mode eigrp <as> <mode>', modes: IF_MODES, help: 'Keyed message digest', choices: ['md5'], run: (s, [as, m]) => {
    if (!abbrev(m, 'md5')) throw new Error(INVALID);
    setEigrp(s, as, { authMode: 'md5' });
  } },
  { syntax: 'no ip authentication mode eigrp <as>', modes: IF_MODES, help: 'No authentication', run: (s, [as]) => setEigrp(s, as, { authMode: undefined }) },
  { syntax: 'no ip authentication mode eigrp <as> <mode>', modes: IF_MODES, help: 'No authentication', run: (s, [as]) => setEigrp(s, as, { authMode: undefined }) },
  { syntax: 'ip authentication key-chain eigrp <as> <chain>', modes: IF_MODES, help: 'Key chain with the authentication keys', run: (s, [as, c]) => setEigrp(s, as, { keyChain: c }) },
  { syntax: 'no ip authentication key-chain eigrp <as> <chain>', modes: IF_MODES, help: 'Remove the key chain', run: (s, [as]) => setEigrp(s, as, { keyChain: undefined }) },
  { syntax: 'ip rip authentication mode <mode>', modes: IF_MODES, help: 'text | md5', choices: ['text', 'md5'], run: (s, [m]) => {
    if (!abbrev(m, 'md5') && !abbrev(m, 'text')) throw new Error(INVALID);
    iface(s).rip = { ...iface(s).rip, authMode: abbrev(m, 'md5') ? 'md5' : 'text' };
  } },
  { syntax: 'no ip rip authentication mode', modes: IF_MODES, help: 'Clear text', run: (s) => void (iface(s).rip = { ...iface(s).rip, authMode: undefined }) },
  { syntax: 'ip rip authentication key-chain <chain>', modes: IF_MODES, help: 'Key chain with the authentication keys (RIP version 2)', run: (s, [c]) => void (iface(s).rip = { ...iface(s).rip, keyChain: c }) },
  { syntax: 'no ip rip authentication key-chain', modes: IF_MODES, help: 'No authentication', run: (s) => void (iface(s).rip = { ...iface(s).rip, keyChain: undefined }) },
  { syntax: 'key chain <name>', modes: ['config', 'config-keychain', 'config-keychain-key'], help: 'Key-chain management', run: (s, [n]) => {
    const chains = requireL3(s).keyChains;
    if (!chains.has(n!)) chains.set(n!, new Map());
    s.currentName = n;
    s.mode = 'config-keychain';
  } },
  { syntax: 'no key chain <name>', modes: ['config'], help: 'Remove a key chain', run: (s, [n]) => void requireL3(s).keyChains.delete(n!) },
  { syntax: 'key <id>', modes: ['config-keychain', 'config-keychain-key'], help: 'Configure a key', run: (s, [n]) => {
    const chain = requireL3(s).keyChains.get(s.currentName!.split('|')[0]!)!;
    const id = int(n, 0, 2147483647);
    if (!chain.has(id)) chain.set(id, '');
    s.currentName = `${s.currentName!.split('|')[0]}|${id}`;
    s.mode = 'config-keychain-key';
  } },
  { syntax: 'no key <id>', modes: ['config-keychain'], help: 'Remove a key', run: (s, [n]) => void requireL3(s).keyChains.get(s.currentName!)?.delete(int(n, 0, 2147483647)) },
  { syntax: 'key-string <text...>', modes: ['config-keychain-key'], help: 'The password of this key', run: (s, [t]) => {
    const [chain, id] = s.currentName!.split('|');
    requireL3(s).keyChains.get(chain!)!.set(Number(id), t!);
  } },
  { syntax: 'show key chain', modes: EXEC, help: 'Key chains', run: (s) => [...requireL3(s).keyChains].flatMap(([name, keys]) => [`Key-chain ${name}:`, ...[...keys].flatMap(([id, text]) => [`    key ${id} -- text "${text}"`, '        accept lifetime (always valid) - (always valid) [valid now]', '        send lifetime (always valid) - (always valid) [valid now]'])]).join('\n') },
  { syntax: 'delay <tens-of-microseconds>', modes: IF_MODES, help: 'Throughput delay, used for the EIGRP metric', run: (s, [n]) => void (iface(s).delay = int(n, 1, 16777215)) },
  { syntax: 'no delay', modes: IF_MODES, help: 'Delay from the port speed', run: (s) => void (iface(s).delay = undefined) },
  ...(['neighbors', 'interfaces', 'topology', 'topology all-links', 'traffic'] as const).map((what): Command => ({
    syntax: `show ip eigrp ${what}`,
    modes: EXEC,
    help: { neighbors: 'EIGRP neighbors', interfaces: 'EIGRP interfaces', topology: 'Topology table: successors and feasible successors', 'topology all-links': 'Every path, loop-free or not', traffic: 'Packets sent and received' }[what],
    run: (s) => [...requireL3(s).eigrp.values()].map((p) => (what === 'neighbors' ? p.showNeighbors() : what === 'interfaces' ? p.showInterfaces() : what === 'traffic' ? p.showTraffic() : p.showTopology(what !== 'topology'))).join('\n\n'),
  })),
  { syntax: 'show ip eigrp neighbors detail', modes: EXEC, help: 'EIGRP neighbors, with stub information', run: (s) => [...requireL3(s).eigrp.values()].map((p) => p.showNeighbors(true)).join('\n\n') },
  { syntax: 'show ip eigrp topology <prefix>', modes: EXEC, help: 'One route, as 10.0.0.0/24', run: (s, [p]) => {
    if (!/^[\d.]+\/\d+$/.test(p!)) throw new Error(INVALID);
    return [...requireL3(s).eigrp.values()].map((x) => x.showTopology(true, p)).join('\n\n');
  } },
  { syntax: 'clear ip eigrp neighbors', modes: ['privileged'], help: 'Reset all EIGRP adjacencies', run: (s) => {
    for (const p of requireL3(s).eigrp.values()) p.reset();
  } },

  // ------------------------------------------------------------- BGP
  { syntax: 'router bgp <as>', modes: ROUTERS, help: 'Border Gateway Protocol (BGP)', run: (s, [as]) => {
    const r = requireRouting(s);
    const n = int(as, 1, 4294967295);
    if (r.bgp && r.bgp.as !== n) return `BGP is already running; AS is ${r.bgp.as}`;
    s.currentBgp = r.bgpProcess(n);
    s.mode = 'config-router-bgp';
  } },
  { syntax: 'no router bgp <as>', modes: ['config'], help: 'Remove BGP', run: (s, [as]) => {
    const r = requireL3(s);
    if (r.bgp?.as !== int(as, 1, 4294967295)) return;
    r.bgp.reset('BGP protocol initialization');
    r.bgp = undefined;
  } },
  { syntax: 'bgp router-id <ip>', modes: BGP, help: 'Override the configured router ID', run: (s, [a]) => {
    const p = bgp(s);
    if (p.configuredRouterId === ip(a)) return;
    p.configuredRouterId = ip(a);
    p.reset('Router ID changed');
  } },
  { syntax: 'no bgp router-id', modes: BGP, help: 'Choose the router ID automatically', run: (s) => void (bgp(s).configuredRouterId = undefined) },
  { syntax: 'bgp log-neighbor-changes', modes: BGP, help: 'Log neighbor up/down (always on)', run: () => undefined },
  { syntax: 'bgp default local-preference <value>', modes: BGP, help: 'Local preference of routes from other ASes', run: (s, [v]) => void (bgp(s).defaultLocalPref = int(v, 0, 4294967295)) },
  { syntax: 'no bgp default local-preference', modes: BGP, help: 'Back to 100', run: (s) => void (bgp(s).defaultLocalPref = 100) },
  { syntax: 'network <ip>', modes: FAMILY, help: 'Announce a classful network from the routing table', run: (s, [n]) => addNetwork(s, n, undefined) },
  { syntax: 'network <ip> mask <mask>', modes: FAMILY, help: 'Announce a network from the routing table', run: (s, [n, m]) => addNetwork(s, n, m) },
  { syntax: 'no network <ip>', modes: FAMILY, help: 'Stop announcing a network', run: (s, [n]) => dropNetwork(s, n, undefined) },
  { syntax: 'no network <ip> mask <mask>', modes: FAMILY, help: 'Stop announcing a network', run: (s, [n, m]) => dropNetwork(s, n, m) },
  { syntax: 'neighbor <ip> remote-as <as>', modes: BGP, help: 'Specify a BGP neighbor', run: (s, [a, as]) => {
    const group = bgp(s).groups.get(a!);
    if (!group && requireL3(s).ownsIp(peerAddress(a))) throw new Error('Cannot configure the local system as neighbor');
    const n = group ?? bgp(s).neighbor(peerAddress(a));
    const remote = int(as, 1, 4294967295);
    if (n.remoteAs !== undefined && n.remoteAs !== remote) restart(s, n, 'Remote AS changed');
    n.remoteAs = remote;
  } },
  { syntax: 'no neighbor <ip>', modes: BGP, help: 'Remove a neighbor', run: (s, [a]) => (bgp(s).groups.has(a!) ? bgp(s).removeGroup(a!) : bgp(s).removeNeighbor(peerAddress(a))) },
  { syntax: 'no neighbor <ip> remote-as <as>', modes: BGP, help: 'Remove a neighbor', run: (s, [a]) => (bgp(s).groups.has(a!) ? bgp(s).removeGroup(a!) : bgp(s).removeNeighbor(peerAddress(a))) },
  { syntax: 'neighbor <ip> description <text...>', modes: BGP, help: 'Neighbor specific description', run: (s, [a, t]) => void (peer(s, a).description = t) },
  { syntax: 'no neighbor <ip> description', modes: BGP, help: 'Remove the description', run: (s, [a]) => void delete peer(s, a).description },
  { syntax: 'neighbor <ip> shutdown', modes: BGP, help: 'Administratively shut down this neighbor', run: (s, [a]) => {
    const n = peer(s, a);
    restart(s, n, 'Admin. shutdown');
    n.shutdown = true;
  } },
  { syntax: 'no neighbor <ip> shutdown', modes: BGP, help: 'Enable the neighbor', run: (s, [a]) => void (peer(s, a).shutdown = false) },
  { syntax: 'neighbor <ip> ebgp-multihop', modes: BGP, help: 'Allow EBGP neighbors not on directly connected networks', run: (s, [a]) => void (peer(s, a).multihop = 255) },
  { syntax: 'neighbor <ip> ebgp-multihop <1-255>', modes: BGP, help: 'Maximum hop count', run: (s, [a, h]) => void (peer(s, a).multihop = int(h, 1, 255)) },
  { syntax: 'no neighbor <ip> ebgp-multihop', modes: BGP, help: 'Directly connected only', run: (s, [a]) => void delete peer(s, a).multihop },
  { syntax: 'neighbor <ip> update-source <name...>', modes: BGP, help: 'Source of routing updates', run: (s, [a, n]) => {
    const p = peer(s, a);
    p.updateSource = s.device.iface(n!).name;
    restart(s, p, 'Update source changed');
  } },
  { syntax: 'no neighbor <ip> update-source', modes: BGP, help: 'Use the outgoing interface', run: (s, [a]) => {
    delete peer(s, a).updateSource;
    restart(s, peer(s, a), 'Update source changed');
  } },
  ...neighborOption('next-hop-self', 'Disable the next hop calculation for this neighbor', 'nextHopSelf'),
  ...neighborOption('as-override', 'Put our AS in place of the neighbor\'s own in paths (sites with the same AS)', 'asOverride'),
  ...neighborOption('allowas-in <1-10>', 'Accept paths with our own AS in them', 'allowAsIn', (v) => int(v, 1, 10)),
  { syntax: 'neighbor <ip> allowas-in', modes: FAMILY, help: 'Accept paths with our own AS in them, up to three times', run: (s, [a]) => void (inFamily(s, peer(s, a)).allowAsIn = 3) },
  { syntax: 'default-information originate', modes: BGP, help: 'Redistribute the default route too', run: (s) => void (running(s).defaultInformation = true) },
  { syntax: 'no default-information originate', modes: BGP, help: 'Keep the default route out', run: (s) => void (running(s).defaultInformation = false) },
  ...neighborOption('default-originate', 'Originate default route to this neighbor', 'defaultOriginate'),
  ...neighborOption('weight <0-65535>', 'Default weight for routes from this neighbor', 'weight', (v) => int(v, 0, 65535)),
  { syntax: 'neighbor <ip> route-map <map> <direction>', modes: FAMILY, help: 'Apply route map to neighbor: in or out', choices: ['in', 'out'], run: (s, [a, m, d]) => {
    const n = inFamily(s, peer(s, a));
    if (d === 'in') n.mapIn = m;
    else if (d === 'out') n.mapOut = m;
    else throw new Error(INVALID);
  } },
  { syntax: 'no neighbor <ip> route-map <map> <direction>', modes: FAMILY, help: 'Remove a route map', choices: ['in', 'out'], run: (s, [a, , d]) => {
    const n = inFamily(s, peer(s, a));
    if (d === 'in') delete n.mapIn;
    else if (d === 'out') delete n.mapOut;
    else throw new Error(INVALID);
  } },
  ...neighborOption('route-reflector-client', 'Configure a neighbor as Route Reflector client', 'client'),
  ...neighborOption('send-community', 'Send Community attribute to this neighbor', 'sendCommunity'),
  { syntax: 'neighbor <ip> send-community <kind>', modes: FAMILY, help: 'both | extended | standard', choices: ['both', 'extended', 'standard'], run: (s, [a, k]) => {
    if (!['both', 'extended', 'standard'].some((x) => abbrev(k, x))) throw new Error(INVALID);
    inFamily(s, peer(s, a)).sendCommunity = true;
  } },
  { syntax: 'neighbor <ip> password <string>', modes: BGP, help: 'Set a password (TCP MD5)', run: (s, [a, v]) => {
    peer(s, a).password = v;
    restart(s, peer(s, a), 'Password changed');
  } },
  { syntax: 'no neighbor <ip> password', modes: BGP, help: 'Undo: set a password (tcp md5)', run: (s, [a]) => {
    delete peer(s, a).password;
    restart(s, peer(s, a), 'Password changed');
  } },
  { syntax: 'neighbor <ip> activate', modes: FAMILY, help: 'Exchange routes of this address family with this neighbor', run: (s, [a]) => activate(s, a, true) },
  { syntax: 'no neighbor <ip> activate', modes: FAMILY, help: 'Do not exchange routes of this address family', run: (s, [a]) => activate(s, a, false) },
  { syntax: 'neighbor <name> peer-group', modes: BGP, help: 'Create a peer group: settings that neighbors share', run: (s, [n]) => {
    if (/[.:]/.test(n!)) throw new Error(INVALID);
    bgp(s).group(n!);
  } },
  { syntax: 'no neighbor <name> peer-group', modes: BGP, help: 'Remove a peer group', run: (s, [n]) => bgp(s).removeGroup(n!) },
  { syntax: 'neighbor <ip> peer-group <name>', modes: BGP, help: 'Put a neighbor in a peer group', run: (s, [a, g]) => {
    const p = bgp(s);
    if (!p.groups.has(g!)) throw new Error(`Configure the peer-group ${g} first`);
    const n = p.neighbor(peerAddress(a));
    if (n.remoteAs === undefined && p.groups.get(g!)!.remoteAs === undefined) {
      if (!Object.hasOwn(n, 'remoteAs')) p.neighbors.delete(n.address);
      throw new Error('Specify remote-as or peer-group remote AS first');
    }
    p.join(n, g);
    p.resetNeighbor(n, 'Member added to peergroup');
  } },
  { syntax: 'no neighbor <ip> peer-group <name>', modes: BGP, help: 'Take a neighbor out of its peer group', run: (s, [a]) => {
    const n = peer(s, a);
    bgp(s).join(n, undefined);
    bgp(s).resetNeighbor(n, 'Member removed from peergroup');
    if (n.remoteAs === undefined) bgp(s).removeNeighbor(n.address);
  } },
  { syntax: 'no bgp default ipv4-unicast', modes: BGP, help: 'New neighbors are not active for IPv4 until told', run: (s) => void (bgp(s).ipv4Default = false) },
  { syntax: 'bgp default ipv4-unicast', modes: BGP, help: 'New neighbors are active for IPv4', run: (s) => void (bgp(s).ipv4Default = true) },
  { syntax: 'bgp cluster-id <ip>', modes: BGP, help: 'Configure Route-Reflector Cluster-id', run: (s, [a]) => void (bgp(s).clusterId = /^\d+$/.test(a!) ? intToIp(int(a, 1, 4_294_967_295)) : ip(a)) },
  { syntax: 'no bgp cluster-id', modes: BGP, help: 'Use the router ID', run: (s) => void (bgp(s).clusterId = undefined) },
  { syntax: 'maximum-paths <1-32>', modes: FAMILY, help: 'Forward packets over multiple external paths', run: (s, [n]) => void (familyOf(s).maximumPaths = int(n, 1, 32)) },
  { syntax: 'no maximum-paths', modes: FAMILY, help: 'The best path only', run: (s) => void (familyOf(s).maximumPaths = 1) },
  { syntax: 'maximum-paths ibgp <1-32>', modes: FAMILY, help: 'Forward packets over multiple internal paths', run: (s, [n]) => void (familyOf(s).maximumPathsIbgp = int(n, 1, 32)) },
  { syntax: 'no maximum-paths ibgp', modes: FAMILY, help: 'The best path only', run: (s) => void (familyOf(s).maximumPathsIbgp = 1) },
  { syntax: 'aggregate-address <ip> <mask>', modes: FAMILY, help: 'Configure BGP aggregate entries', run: (s, [n, m]) => aggregate(s, n, m, false) },
  { syntax: 'aggregate-address <prefix>', modes: ['config-router-af'], help: 'IPv6: configure BGP aggregate entries', run: (s, [n]) => aggregate(s, n, undefined, false) },
  { syntax: 'aggregate-address <prefix> summary-only', modes: ['config-router-af'], help: 'IPv6: filter more specific routes from updates', run: (s, [n]) => aggregate(s, n, undefined, true) },
  ...['no aggregate-address <ip> <mask>', 'no aggregate-address <prefix>'].map((syntax): Command => ({ syntax, modes: FAMILY, help: 'Remove an aggregate', run: (s, [n, m]) => {
    const { network, prefix } = prefixArg(n, m);
    const k = familyOf(s).aggregates.findIndex((x) => x.network === network && x.prefix === prefix);
    if (k >= 0) familyOf(s).aggregates.splice(k, 1);
  } })),
  { syntax: 'distance bgp <external> <internal> <local>', modes: FAMILY, help: 'Administrative distances', run: (s, [e, i, l]) => void (familyOf(s).distance = { external: int(e, 1, 255), internal: int(i, 1, 255), local: int(l, 1, 255) }) },
  { syntax: 'no distance bgp', modes: FAMILY, help: 'Back to 20, 200 and 200', run: (s) => void (familyOf(s).distance = { external: 20, internal: 200, local: 200 }) },
  { syntax: 'no auto-summary', modes: FAMILY, help: 'Do not summarize (the default)', run: () => undefined },
  { syntax: 'no synchronization', modes: FAMILY, help: 'Do not wait for the IGP (the default)', run: () => undefined },
  ...redistributeCommands(FAMILY, 'bgp', familyOf),
  { syntax: 'show ip bgp', modes: EXEC, help: 'BGP table', run: (s) => running(s).showTable() },
  { syntax: 'show ip bgp <prefix>', modes: EXEC, help: 'One network and every path to it', run: (s, [p]) => {
    const [a, l] = p!.split('/');
    if (!isValidIp(a!)) throw new Error(INVALID);
    return running(s).showPrefix(a!, l === undefined ? undefined : int(l, 0, 32));
  } },
  { syntax: 'show ip bgp summary', modes: EXEC, help: 'Summary of BGP neighbor status', run: (s) => running(s).showSummary() },
  { syntax: 'show ip bgp neighbors', modes: EXEC, help: 'Detailed information on TCP and BGP neighbor connections', run: (s) => [...running(s).neighbors.values()].map((n) => running(s).showNeighbor(n)).join('\n\n') },
  { syntax: 'show ip bgp neighbors <ip>', modes: EXEC, help: 'One neighbor', run: (s, [a]) => running(s).showNeighbor(known(s, a)) },
  { syntax: 'show ip bgp neighbors <ip> advertised-routes', modes: EXEC, help: 'Routes advertised to a neighbor', run: (s, [a]) => running(s).showNeighborRoutes(known(s, a), 'out') },
  { syntax: 'show ip bgp neighbors <ip> routes', modes: EXEC, help: 'Routes accepted from a neighbor', run: (s, [a]) => running(s).showNeighborRoutes(known(s, a), 'in') },
  { syntax: 'clear ip bgp <target>', modes: ['privileged'], help: '* | <neighbor> | <as>', run: (s, [t]) => {
    const p = running(s);
    if (t === '*') return p.reset();
    const hit = [...p.neighbors.values()].filter((n) => n.address === t?.toLowerCase() || n.group === t || String(n.remoteAs) === t);
    if (!hit.length) throw new Error(`Unknown neighbor - "${t}"`);
    for (const n of hit) p.resetNeighbor(n, 'User reset');
  } },
  ...['soft', 'soft in', 'soft out', 'in', 'out'].map((how): Command => ({
    syntax: `clear ip bgp <target> ${how}`,
    modes: ['privileged'],
    help: how.endsWith('in') ? 'Reapply inbound policy without dropping the session' : 'Reapply policy and send routes again without dropping the session',
    run: (s, [t]) => {
      const p = running(s);
      // Policy is applied to the stored routes at every pass, so only the outbound half has work left to do.
      const hit = [...p.neighbors.values()].filter((n) => t === '*' || n.address === t?.toLowerCase() || n.group === t || String(n.remoteAs) === t);
      if (!hit.length) throw new Error(`Unknown neighbor - "${t}"`);
      if (!how.endsWith('in')) for (const n of hit) p.families.forEach((f) => f.refresh(n));
    },
  })),

  // ------------------------------------------------------------- route maps and prefix lists
  { syntax: 'route-map <name>', modes: ROUTERS, help: 'Create route-map or enter route-map command mode', run: (s, [n]) => enterMap(s, n!, 'permit', 10) },
  { syntax: 'route-map <name> <action> <0-65535>', modes: ROUTERS, help: 'permit | deny, and its place in the list', run: (s, [n, a, q]) => {
    const action = abbrev(a, 'permit') ? 'permit' : abbrev(a, 'deny') ? 'deny' : undefined;
    if (!action) throw new Error(INVALID);
    enterMap(s, n!, action, int(q, 0, 65535));
  } },
  { syntax: 'no route-map <name>', modes: ['config'], help: 'Remove a route map', run: (s, [n]) => void requireL3(s).routeMaps.delete(n!) },
  { syntax: 'match ip address prefix-list <name>', modes: MAP, help: 'Match a prefix list', run: (s, [a]) => void (mapEntry(s).matchPrefixLists = [...new Set([...mapEntry(s).matchPrefixLists, a!])]) },
  { syntax: 'match ipv6 address prefix-list <name>', modes: MAP, help: 'Match an IPv6 prefix list', run: (s, [a]) => void (mapEntry(s).matchPrefixLists = [...new Set([...mapEntry(s).matchPrefixLists, a!])]) },
  { syntax: 'no match ipv6 address', modes: MAP, help: 'Match everything', run: (s) => void Object.assign(mapEntry(s), { matchPrefixLists: [] }) },
  { syntax: 'set ipv6 next-hop <address>', modes: MAP, help: 'IPv6 next hop address', run: (s, [v]) => {
    if (!v?.includes(':')) throw new Error(INVALID);
    mapEntry(s).set.nextHop = peerAddress(v);
  } },
  { syntax: 'no match ip address', modes: MAP, help: 'Match everything', run: (s) => void Object.assign(mapEntry(s), { matchAcls: [], matchPrefixLists: [] }) },
  { syntax: 'match community <list>', modes: MAP, help: 'Match BGP community list', run: (s, [l]) => void (mapEntry(s).matchCommunities = [...new Set([...(mapEntry(s).matchCommunities ?? []), l!])]) },
  { syntax: 'no match community', modes: MAP, help: 'Match any community', run: (s) => void (mapEntry(s).matchCommunities = undefined) },
  { syntax: 'set community <values...>', modes: MAP, help: 'BGP community: 65001:100 | no-export | no-advertise [additive]', run: (s, [v]) => {
    const w = words(v);
    const additive = abbrev(w.at(-1), 'additive') && w.length > 1;
    if (additive) w.pop();
    Object.assign(mapEntry(s).set, { communities: w.map(community), additive });
  } },
  { syntax: 'set metric-type <type>', modes: MAP, help: 'OSPF external type', choices: ['type-1', 'type-2'], run: (s, [t]) => {
    if (t !== 'type-1' && t !== 'type-2') throw new Error(INVALID);
    mapEntry(s).set.metricType = t === 'type-1' ? 1 : 2;
  } },
  { syntax: 'set local-preference <value>', modes: MAP, help: 'BGP local preference', run: (s, [v]) => void (mapEntry(s).set.localPref = int(v, 0, 4294967295)) },
  { syntax: 'set weight <value>', modes: MAP, help: 'BGP weight', run: (s, [v]) => void (mapEntry(s).set.weight = int(v, 0, 65535)) },
  { syntax: 'set as-path prepend <as...>', modes: MAP, help: 'Prepend to the AS path', run: (s, [v]) => void (mapEntry(s).set.prepend = words(v).map((x) => int(x, 1, 4294967295))) },
  { syntax: 'set origin <origin>', modes: MAP, help: 'BGP origin code', choices: ['igp', 'incomplete'], run: (s, [v]) => {
    if (!abbrev(v, 'igp') && !abbrev(v, 'incomplete')) throw new Error(INVALID);
    mapEntry(s).set.origin = abbrev(v, 'igp') ? 'i' : '?';
  } },
  { syntax: 'no set <what...>', modes: MAP, help: 'Remove a set clause', run: (s, [w]) => {
    const text = words(w).join(' ').toLowerCase();
    const hit = SET_KEYS.find(([k]) => text === k || text.startsWith(`${k} `));
    if (!hit) throw new Error(INVALID);
    for (const key of hit[1]) delete mapEntry(s).set[key];
  } },
  { syntax: 'ip community-list <name> <action> <values...>', modes: ['config'], help: '<1-99> or a name, permit | deny, and the communities', run: (s, [n, a, v]) => communityList(s, n, a, v) },
  { syntax: 'ip community-list standard <name> <action> <values...>', modes: ['config'], help: 'Named community list: permit | deny, and the communities', run: (s, [n, a, v]) => communityList(s, n, a, v) },
  { syntax: 'ip community-list expanded <name> <action> <pattern...>', modes: ['config'], help: 'Match the communities of a route with a regular expression', run: (s, [n, a, v]) => expandedList(s, n!, a, v!) },
  ...['no ip community-list <name> <action> <values...>', 'no ip community-list standard <name> <action> <values...>', 'no ip community-list expanded <name> <action> <values...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove one line of a community list', run: (s, [n, a, v]) => {
    const lists = requireL3(s).communityLists;
    const values = v!.split(/\s+/).join(' ');
    const left = (lists.get(n!) ?? []).filter((e) => !(e.action === a && e.values.join(' ') === values));
    if (left.length) lists.set(n!, left);
    else lists.delete(n!);
  } })),
  ...['no ip community-list standard <name>', 'no ip community-list expanded <name>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove a community list', run: (s, [n]) => void requireL3(s).communityLists.delete(n!) })),
  { syntax: 'no ip community-list <name>', modes: ['config'], help: 'Remove a community list', run: (s, [n]) => void requireL3(s).communityLists.delete(n!) },
  { syntax: 'show ip community-list', modes: EXEC, help: 'Community lists', run: (s) => [...requireL3(s).communityLists].flatMap(([n, es]) => [`${/^\d+$/.test(n) ? 'Community' : 'Named Community'} ${es[0]?.expanded ? 'expanded' : 'standard'} list ${n}`, ...es.map((e) => `    ${e.action} ${e.values.join(' ')}`)]).join('\n') },
  { syntax: 'show route-map', modes: EXEC, help: 'Route map information', run: (s) => showRouteMap(s) },
  { syntax: 'show route-map <name>', modes: EXEC, help: 'One route map', run: (s, [n]) => showRouteMap(s, n) },
  ...['ip', 'ipv6'].flatMap((v): Command[] => [
  { syntax: `${v} prefix-list <name> <rule...>`, modes: ['config'], help: '[seq n] permit|deny <network/length> [ge n] [le n]', run: (s, [name, rule]) => {
    const r = requireL3(s);
    const w = words(rule);
    const list = r.prefixLists.get(name!) ?? [];
    let seq = (list.at(-1)?.seq ?? 0) + 5;
    if (w[0]?.toLowerCase() === 'seq') seq = int(w.splice(0, 2)[1], 1, 4294967294);
    const action = abbrev(w[0], 'permit') ? 'permit' : abbrev(w[0], 'deny') ? 'deny' : undefined;
    if (!action || !w[1]?.includes('/') || w[1].includes(':') !== (v === 'ipv6')) throw new Error(INVALID);
    const { network, prefix } = prefixArg(w[1], undefined);
    const entry: { seq: number; action: 'permit' | 'deny'; network: string; prefix: number; ge?: number; le?: number } = { seq, action, network: networkAddress(network, prefix), prefix };
    for (let k = 2; k < w.length; k += 2) {
      const key = w[k]!.toLowerCase();
      if (key !== 'ge' && key !== 'le') throw new Error(INVALID);
      entry[key] = int(w[k + 1], 0, v === 'ipv6' ? 128 : 32);
    }
    if ((entry.ge !== undefined && entry.ge <= prefix) || (entry.le !== undefined && entry.le < (entry.ge ?? prefix + 1))) throw new Error(`Invalid prefix range for ${w[1]}, make sure: len < ge-value <= le-value`);
    if (list.some((e) => e.network.includes(':') !== network.includes(':'))) throw new Error(`Prefix list ${name} already holds the other version of IP`);
    r.prefixLists.set(name!, [...list.filter((e) => e.seq !== seq), entry].sort((a, b) => a.seq - b.seq));
  } },
  { syntax: `no ${v} prefix-list <name>`, modes: ['config'], help: 'Remove a prefix list', run: (s, [n]) => void requireL3(s).prefixLists.delete(n!) },
  { syntax: `show ${v} prefix-list`, modes: EXEC, help: `List ${v} prefix lists`, run: (s) =>
    [...requireL3(s).prefixLists].filter(([, es]) => es[0]!.network.includes(':') === (v === 'ipv6')).flatMap(([name, es]) => [`${v} prefix-list ${name}: ${es.length} entries`, ...es.map((e) => `   seq ${e.seq} ${e.action} ${e.network}/${e.prefix}${e.ge ? ` ge ${e.ge}` : ''}${e.le ? ` le ${e.le}` : ''}`)]).join('\n') },
  ]),

  { syntax: 'show ip protocols', modes: EXEC, help: 'IP routing protocol process parameters and statistics', run: (s) => {
    const r = requireL3(s);
    const others = [...(r.rip?.showProtocols() ?? []), ...[...r.eigrp.values()].flatMap((p) => p.showProtocols()), ...[...r.isis.values()].flatMap((p) => p.showProtocols()), ...(r.bgp?.showProtocols() ?? [])];
    return [showIpProtocols([...r.ospf.values()]), ...others].join('\n').trimEnd();
  } },
];

export function setEigrp(s: Session, as: string | undefined, patch: Partial<InterfaceEigrpConfig>): void {
  const i = iface(s);
  const n = int(as, 1, 65535);
  i.eigrp = { ...i.eigrp, [n]: { ...i.eigrp?.[n], ...patch } };
}

function summary(s: Session, as: string | undefined, net: string | undefined, mask: string | undefined, how: 'add' | 'remove', ad?: number): void {
  const prefix = parsePrefix(mask!);
  const network = networkAddress(ip(net), prefix);
  const rest = (iface(s).eigrp?.[Number(as)]?.summaries ?? []).filter((x) => x.network !== network || x.prefix !== prefix);
  setEigrp(s, as, { summaries: how === 'add' ? [...rest, { network, prefix, ad }] : rest });
}

function aggregate(s: Session, net: string | undefined, mask: string | undefined, summaryOnly: boolean): void {
  const { network, prefix } = prefixArg(net, mask);
  if (networkAddress(network, prefix) !== network) throw new Error('Aggregate address and mask do not match');
  const list = familyOf(s).aggregates;
  const have = list.find((x) => x.network === network && x.prefix === prefix);
  if (have) have.summaryOnly = summaryOnly;
  else list.push({ network, prefix, summaryOnly });
}

/** `65001:100`, a plain number, or a well-known name. */
function community(text: string): string {
  if (/^local-as$/i.test(text)) return 'local-AS';
  for (const known of ['no-export', 'no-advertise', 'internet']) if (text.length > 3 && known.startsWith(text.toLowerCase())) return known;
  const m = /^(\d+):(\d+)$/.exec(text);
  if (m) return `${int(m[1], 0, 65535)}:${int(m[2], 0, 65535)}`;
  const n = int(text, 1, 4294967295);
  return `${n >>> 16}:${n & 65535}`;
}

function expandedList(s: Session, name: string, act: string | undefined, pattern: string): void {
  const action = abbrev(act, 'permit') ? 'permit' : abbrev(act, 'deny') ? 'deny' : undefined;
  if (!action) throw new Error(INVALID);
  try {
    new RegExp(pattern);
  } catch {
    throw new Error('Expression error in regular expression');
  }
  const lists = requireL3(s).communityLists;
  if (/^\d+$/.test(name) && Number(name) < 100) throw new Error('A standard community list has the numbers 1-99; expanded ones have 100-500 or a name');
  lists.set(name, [...(lists.get(name) ?? []), { action, values: [pattern], expanded: true }]);
}

function communityList(s: Session, name: string | undefined, act: string | undefined, values: string | undefined): void {
  const action = abbrev(act, 'permit') ? 'permit' : abbrev(act, 'deny') ? 'deny' : undefined;
  if (!action) throw new Error(INVALID);
  // Numbers from 100 are expanded lists.
  if (/^\d+$/.test(name ?? '') && Number(name) >= 100) return expandedList(s, name!, act, values ?? '');
  const lists = requireL3(s).communityLists;
  lists.set(name!, [...(lists.get(name!) ?? []), { action, values: words(values).map(community) }]);
}

export function known(s: Session, address: string | undefined): BgpNeighbor {
  const n = running(s).neighbors.get(peerAddress(address));
  if (!n) throw new Error(`No such neighbor or address family`);
  return n;
}

function activate(s: Session, address: string | undefined, on: boolean): void {
  const n = peer(s, address);
  const f = inFamily(s, n);
  if (f.active === on && Object.hasOwn(f, 'active')) return;
  f.active = on;
  restart(s, n, 'Address Family activation changed');
}

/** The processes of a named EIGRP instance, one per address family and autonomous system. */
const named = (d: L3Device, name: string): EigrpProcess[] => [...d.eigrp.values(), ...d.eigrp6.values()].filter((p) => p.name === name);

function enterNamed(s: Session, name: string): void {
  if (s.device instanceof Firewall || !/^[A-Za-z][\w-]{0,31}$/.test(name)) throw new Error(INVALID);
  const r = requireRouting(s);
  r.eigrpNames.add(name);
  s.currentName = name;
  s.mode = 'config-router-named';
}

function dropNamed(s: Session, name: string): void {
  const r = requireL3(s);
  r.eigrpNames.delete(name);
  for (const p of named(r, name)) {
    p.reset('EIGRP removed');
    (p.v6 ? r.eigrp6 : r.eigrp).delete(p.as);
  }
}

function addNetwork(s: Session, network: string | undefined, mask: string | undefined): void {
  const n = prefixArg(network, mask);
  if (networkAddress(n.network, n.prefix) !== n.network) throw new Error('BGP: Incorrect network or mask/prefix-length configured');
  if (n.network.includes(':') !== six(s)) throw new Error(INVALID);
  const { networks } = familyOf(s);
  if (!networks.some((x) => x.network === n.network && x.prefix === n.prefix)) networks.push(n);
}

function dropNetwork(s: Session, network: string | undefined, mask: string | undefined): void {
  const n = prefixArg(network, mask);
  const { networks } = familyOf(s);
  const k = networks.findIndex((x) => x.network === n.network && x.prefix === n.prefix);
  if (k >= 0) networks.splice(k, 1);
}

function enterMap(s: Session, name: string, action: 'permit' | 'deny', seq: number): void {
  const maps = requireL3(s).routeMaps;
  const list = maps.get(name) ?? [];
  let e = list.find((x) => x.seq === seq);
  if (!e) {
    e = { seq, action, matchAcls: [], matchPrefixLists: [], set: {} };
    list.push(e);
    list.sort((a, b) => a.seq - b.seq);
    maps.set(name, list);
  }
  e.action = action;
  s.currentRouteMap = e;
  s.mode = 'config-route-map';
}

/** What `no set ...` takes away, longest words first. */
const SET_KEYS: [string, (keyof RouteMapEntry['set'])[]][] = [
  ['metric-type', ['metricType']], ['metric', ['metric', 'metricStep']], ['local-preference', ['localPref']], ['weight', ['weight']], ['as-path', ['prepend']], ['comm-list', ['dropCommunities']],
  ['ip next-hop recursive', ['recursive']], ['ip next-hop verify-availability', ['verify', 'tracked']], ['ip next-hop', ['nextHop', 'moreHops']], ['ip default next-hop', ['defaultNextHops']], ['ip dscp', ['dscp']], ['ip precedence', ['precedence']], ['ip df', ['df']],
  ['ip', ['nextHop', 'moreHops']], ['ipv6', ['nextHop']], ['origin', ['origin']], ['community', ['communities', 'additive']], ['tag', ['tag']], ['interface', ['interfaces']], ['default interface', ['defaultInterface']], ['vrf', ['vrf']], ['global', ['vrf']],
];

/** The `set` lines of a route map entry, as they are typed. */
export function setClauses(e: RouteMapEntry): string[] {
  const { metric, metricStep, metricType, localPref, weight, prepend, nextHop, moreHops, origin, communities, additive, tag, dropCommunities, tracked, verify, interfaces, vrf, defaultNextHops, defaultInterface, dscp, precedence, df, recursive } = e.set;
  return [
    ...(communities ? [`community ${communities.join(' ')}${additive ? ' additive' : ''}`] : []),
    ...(dropCommunities !== undefined ? [`comm-list ${dropCommunities} delete`] : []),
    ...(metric !== undefined ? [`metric ${metricStep ?? ''}${metric}`] : []),
    ...(metricType ? [`metric-type type-${metricType}`] : []),
    ...(tag !== undefined ? [`tag ${tag}`] : []),
    ...(localPref !== undefined ? [`local-preference ${localPref}`] : []),
    ...(weight !== undefined ? [`weight ${weight}`] : []),
    ...(prepend ? [`as-path prepend ${prepend.join(' ')}`] : []),
    ...(dscp !== undefined ? [`ip dscp ${markingName(dscp, 'dscp')}`] : []),
    ...(precedence !== undefined ? [`ip precedence ${markingName(precedence, 'precedence')}`] : []),
    ...(df !== undefined ? [`ip df ${df}`] : []),
    ...(tracked ?? []).map((t) => `ip next-hop verify-availability ${t.ip} ${t.seq} track ${t.track}`),
    ...(nextHop ? [`${nextHop.includes(':') ? 'ipv6' : 'ip'} next-hop ${[nextHop, ...(moreHops ?? [])].join(' ')}`] : []),
    ...(recursive ? [`ip next-hop recursive ${recursive}`] : []),
    ...(verify ? ['ip next-hop verify-availability'] : []),
    ...(interfaces ?? []).map((i) => `interface ${i}`),
    ...(vrf !== undefined ? [vrf === 'global' ? 'global' : `vrf ${vrf}`] : []),
    ...(defaultNextHops ? [`ip default next-hop ${defaultNextHops.join(' ')}`] : []),
    ...(defaultInterface !== undefined ? [`default interface ${defaultInterface}`] : []),
    ...(origin ? [`origin ${origin === 'i' ? 'igp' : 'incomplete'}`] : []),
  ];
}

/** The `match` lines of an entry, as typed and as `show route-map` words them. */
export function matchClauses(e: RouteMapEntry, isSix: (list: string) => boolean = () => false): { typed: string; shown: string }[] {
  const line = (typed: string, shown: string, list: readonly unknown[] | undefined) => (list?.length ? [{ typed: `${typed} ${list.join(' ')}`, shown: `${shown}${list.join(' ')}` }] : []);
  return [
    ...line('ip address', 'ip address (access-lists): ', e.matchAcls),
    ...e.matchPrefixLists.map((p) => ({ typed: `${isSix(p) ? 'ipv6' : 'ip'} address prefix-list ${p}`, shown: `ip address prefix-lists: ${p}` })),
    ...(e.matchCommunities ?? []).map((c) => ({ typed: `community ${c}`, shown: `community (community-list filter): ${c}` })),
    ...line('as-path', 'as-path (as-path filter): ', e.matchAsPaths),
    ...line('tag', 'tag ', e.matchTags), ...line('metric', 'metric ', e.matchMetrics), ...line('local-preference', 'local-preference ', e.matchLocalPrefs),
    ...(e.matchInterfaces ?? []).map((i) => ({ typed: `interface ${i}`, shown: `interface ${i}` })),
    ...line('ip next-hop', 'ip next-hop (access-lists): ', e.matchNextHops),
    ...(e.matchRouteTypes ?? []).map((t) => ({ typed: `route-type ${t}`, shown: `route-type ${t}` })),
    ...(e.matchLength ? [{ typed: `length ${e.matchLength.join(' ')}`, shown: `length ${e.matchLength.join(' ')}` }] : []),
  ];
}
