import { compareIp, networkAddress, type Ipv4Address } from '../core/addressing';
import type { DebugFlag } from '../services/debug';
import type { Route } from '../devices/ip-device';
import type { Interface } from '../devices/device';
import type { KeyedAuth } from '../core/frames';
import { digest } from '../core/digest';

/** Prefix lists, route maps and redistribution: what routing protocols share when they pass routes on. */

export interface PrefixListEntry {
  seq: number;
  action: 'permit' | 'deny';
  network: Ipv4Address;
  prefix: number;
  ge?: number;
  le?: number;
}

export function prefixListPermits(entries: PrefixListEntry[], network: Ipv4Address, prefix: number): boolean {
  for (const e of entries) {
    const lo = e.ge ?? (e.le !== undefined ? e.prefix : e.prefix);
    const hi = e.le ?? (e.ge !== undefined ? (e.network.includes(':') ? 128 : 32) : e.prefix);
    if (network.includes(':') !== e.network.includes(':')) continue;
    if (prefix >= lo && prefix <= hi && prefix >= e.prefix && networkAddress(network, e.prefix) === e.network) return e.action === 'permit';
  }
  return false; // the implicit deny
}

export interface RouteMapEntry {
  seq: number;
  action: 'permit' | 'deny';
  matchAcls: string[];
  matchPrefixLists: string[];
  matchCommunities?: string[];
  /** `match tag`, `match metric`, `match interface`, `match ip next-hop`, `match as-path`, `match route-type`, `match local-preference`. */
  matchTags?: number[];
  matchMetrics?: number[];
  matchInterfaces?: string[];
  matchNextHops?: string[];
  matchAsPaths?: string[];
  matchRouteTypes?: RouteType[];
  matchLocalPrefs?: number[];
  /** `match length <min> <max>`, for policy routing. */
  matchLength?: [number, number];
  description?: string;
  /** `continue [<seq>]`: after this entry applied, go on with the next one, or with that one. */
  continue?: number | true;
  /** What policy routing sent this way. */
  hits?: { packets: number; bytes: number };
  set: {
    communities?: string[]; additive?: boolean; metric?: number; localPref?: number; weight?: number; prepend?: number[]; nextHop?: Ipv4Address; origin?: 'i' | '?'; metricType?: 1 | 2;
    /** `set metric +10`: `metric` is added to (or taken from) what is there. */
    metricStep?: '+' | '-';
    tag?: number;
    /** `set comm-list <list> delete`. */
    dropCommunities?: string;
    /** `set ip next-hop A B C`: tried after `nextHop`, in order. */
    moreHops?: Ipv4Address[];
    /** `set ip next-hop verify-availability <ip> <seq> track <n>`. */
    tracked?: { ip: Ipv4Address; seq: number; track: number }[];
    /** `set ip next-hop recursive <ip>`: an address further away, reached as the routing table says. */
    recursive?: Ipv4Address;
    /** `set ip next-hop verify-availability`: the next hop must be a neighbor we can reach now. */
    verify?: boolean;
    interfaces?: string[];
    vrf?: string;
    defaultNextHops?: Ipv4Address[];
    defaultInterface?: string;
    dscp?: number;
    precedence?: number;
    df?: 0 | 1;
  };
}

export type RouteType = 'internal' | 'external' | 'external type-1' | 'external type-2' | 'local' | 'level-1' | 'level-2';

/** What a route map can look at besides the prefix. */
export interface RouteFacts {
  communities?: string[];
  tag?: number;
  metric?: number;
  nextHop?: Ipv4Address;
  iface?: string;
  asPath?: number[];
  localPref?: number;
  types?: RouteType[];
}

/**
 * Runs a route map: the first entry that matches decides, unless it says `continue`.
 * `undefined` means denied; otherwise the `set` clauses to apply, in order.
 */
export function runRouteMap(map: RouteMapEntry[], matches: (e: RouteMapEntry) => boolean): RouteMapEntry['set'][] | undefined {
  const out: RouteMapEntry['set'][] = [];
  let from = 0;
  let hit = false;
  for (const e of map) {
    if (e.seq < from || !matches(e)) continue;
    if (e.action === 'deny') return hit ? out : undefined;
    hit = true;
    out.push(e.set);
    if (e.continue === undefined) return out;
    from = e.continue === true ? e.seq + 1 : e.continue;
  }
  return hit ? out : undefined;
}

/** `set metric`, plain or as a step. */
export const setMetric = (set: RouteMapEntry['set'], now: number | undefined): number | undefined => (set.metric === undefined ? now : set.metricStep ? Math.max(0, (now ?? 0) + (set.metricStep === '+' ? set.metric : -set.metric)) : set.metric);

/** `ip as-path access-list <n>`: regular expressions over the path as BGP prints it. */
export interface AsPathEntry {
  action: 'permit' | 'deny';
  regexp: string;
}

/** Turns an IOS regular expression into ours: `_` is a space, a brace, a comma, or either end. */
export function asPathRegExp(text: string): RegExp {
  return new RegExp(text.replace(/_/g, '(?:^|[ ,{}()]|$)'));
}

export function asPathPermits(list: AsPathEntry[] | undefined, path: number[]): boolean {
  // A list that does not exist permits everything.
  return !list || list.find((e) => asPathRegExp(e.regexp).test(path.join(' ')))?.action === 'permit';
}

export type SourceProtocol = 'connected' | 'static' | 'rip' | 'eigrp' | 'ospf' | 'bgp' | 'isis';

export interface EigrpSeed {
  bandwidth: number;
  /** Tens of microseconds, as it is typed. */
  delay: number;
  reliability: number;
  load: number;
  mtu: number;
}

/** One `redistribute ...` line. */
export interface Redistribution {
  protocol: SourceProtocol;
  id?: number;
  /** RIP for IPv6 processes have names. */
  name?: string;
  /** IPv6 only: also the networks the other protocol runs on. */
  includeConnected?: boolean;
  metric?: number;
  seed?: EigrpSeed;
  /** OSPF: without `subnets` only classful networks are taken. */
  subnets?: boolean;
  metricType?: 1 | 2;
  routeMap?: string;
  /** IS-IS: the levels it goes into, or comes from. */
  levels?: (1 | 2)[];
  tag?: number;
  /** `redistribute ospf 1 match internal external 1`. */
  match?: ('internal' | 'external 1' | 'external 2' | 'nssa-external 1' | 'nssa-external 2')[];
}

export const sourceKey = (r: Pick<Redistribution, 'protocol' | 'id' | 'name'>) => `${r.protocol}${r.id ?? r.name ?? ''}`;

/** A route offered by another protocol, with whatever a route map set on it. */
export interface OfferedRoute {
  route: Route;
  source: Redistribution;
  metric?: number;
  metricType?: 1 | 2;
  tag?: number;
}

/** One `distribute-list ...` line: an access list, a prefix list or a route map over the routes going one way. */
export interface DistributeList {
  direction: 'in' | 'out';
  kind: 'acl' | 'prefix' | 'route-map';
  list: string;
  iface?: string;
  /** Outbound: only for routes taken in from this source, as `static` or `ospf 1`. */
  source?: string;
}
/** `offset-list <acl> in|out <offset> [<interface>]`; list 0 is every network. */
export interface OffsetList {
  direction: 'in' | 'out';
  list: string;
  offset: number;
  iface?: string;
}

export const distributeConfig = (f: DistributeList): string => ` distribute-list ${f.kind === 'acl' ? '' : `${f.kind} `}${f.list} ${f.direction}${f.iface ? ` ${f.iface}` : ''}${f.source ? ` ${f.source}` : ''}`;
export const offsetConfig = (o: OffsetList): string => ` offset-list ${o.list} ${o.direction} ${o.offset}${o.iface ? ` ${o.iface}` : ''}`;

/** The two filter lines of `show ip protocols`. */
export function filterText(lists: DistributeList[]): string[] {
  const name = (f: DistributeList) => (f.kind === 'acl' ? f.list : `(${f.kind === 'prefix' ? 'prefix-list' : 'route-map'}) ${f.list}`);
  return ([['Outgoing', 'out'], ['Incoming', 'in']] as const).flatMap(([title, dir]) => {
    const all = lists.find((f) => f.direction === dir && !f.iface && !f.source);
    return [`  ${title} update filter list for all interfaces is ${all ? name(all) : 'not set'}`, ...lists.filter((f) => f.direction === dir && f.iface).map((f) => `    ${f.iface} filtered by ${name(f)}, default is not set`)];
  });
}

/** Whether the lists of one direction let a route pass. */
export function admits(host: Pick<RoutingHost, 'permits'>, lists: DistributeList[], direction: 'in' | 'out', route: { network: Ipv4Address; prefix: number }, facts: RouteFacts = {}, iface?: Interface, source?: string): boolean {
  return lists.every((f) => f.direction !== direction || (f.iface !== undefined && f.iface !== (iface?.real ?? iface)?.name) || (f.source !== undefined && f.source !== source) || host.permits(f, route.network, route.prefix, facts));
}
export function offsetFor(host: Pick<RoutingHost, 'permits'>, lists: OffsetList[], direction: 'in' | 'out', route: { network: Ipv4Address; prefix: number }, iface: Interface): number {
  return lists.reduce((n, o) => n + (o.direction === direction && (o.iface === undefined || o.iface === (iface.real ?? iface).name) && (o.list === '0' || host.permits({ direction, kind: 'acl', list: o.list }, route.network, route.prefix, {})) ? o.offset : 0), 0);
}

/** What a routing process needs from its router. */
export interface RoutingHost {
  /** Whether a list lets a network pass; a list that does not exist permits everything. */
  permits(f: DistributeList, network: Ipv4Address, prefix: number, facts: RouteFacts): boolean;
  readonly interfaces: Interface[];
  readonly log: string[];
  readonly clock: number;
  /** The installed routing table. */
  table(): Route[];
  /** Routes the given `redistribute` lines offer, after their route maps. */
  offered(sources: Iterable<Redistribution>): OfferedRoute[];
  report(key: string, message: string): void;
  /** The keys of a key chain that may be used now, by number. */
  keyChain(name: string, use?: 'accept' | 'send'): Map<number, string> | undefined;
  /** A line for a `debug` command. */
  debug?(flag: DebugFlag, line: string): void;
}

export function redistributionConfig(r: Redistribution): string {
  const seed = r.seed && `${r.seed.bandwidth} ${r.seed.delay} ${r.seed.reliability} ${r.seed.load} ${r.seed.mtu}`;
  const levels = r.levels ? (r.levels.length === 2 ? 'level-1-2' : `level-${r.levels[0]}`) : '';
  const from = r.protocol === 'isis';
  return [` redistribute ${r.protocol}`, r.id ?? r.name, from ? levels : '', r.match?.length ? `match ${r.match.join(' ')}` : '', seed ? `metric ${seed}` : r.metric !== undefined ? `metric ${r.metric}` : '', r.metricType ? `metric-type ${r.metricType}` : '', r.tag !== undefined ? `tag ${r.tag}` : '', r.subnets ? 'subnets' : '', r.includeConnected ? 'include-connected' : '', r.routeMap ? `route-map ${r.routeMap}` : '', from ? '' : levels].filter((x) => x !== '' && x !== undefined).join(' ');
}

/** Signs an update with the first key of a chain. A chain without keys signs with nothing, and so matches nobody. */
export function signWith(mode: 'text' | 'md5', chain: Map<number, string> | undefined): KeyedAuth {
  const [id, key] = [...(chain ?? [])].sort(([a], [b]) => a - b)[0] ?? [0, ''];
  return mode === 'text' ? { mode, key } : { mode, keyId: id, digest: digest(`chain|${id}|${key}`) };
}

export function signedBy(mode: 'text' | 'md5' | undefined, chain: Map<number, string> | undefined, auth: KeyedAuth | undefined): boolean {
  if (!mode) return !auth;
  if (auth?.mode !== mode || !chain?.size) return false;
  return auth.mode === 'text' ? [...chain.values()].includes(auth.key) : chain.has(auth.keyId) && auth.digest === digest(`chain|${auth.keyId}|${chain.get(auth.keyId)}`);
}

/** Interfaces a protocol stays quiet on: `passive-interface <name>` or `passive-interface default`. */
export class PassiveSet {
  byDefault = false;
  private readonly named = new Set<string>();

  has(i: Interface): boolean {
    return this.byDefault !== this.named.has(i.name);
  }
  /** `name` undefined means `default`. */
  set(name: string | undefined, passive: boolean): void {
    if (name === undefined) {
      this.byDefault = passive;
      this.named.clear();
    } else if (passive !== this.byDefault) this.named.add(name);
    else this.named.delete(name);
  }
  config(): string[] {
    return [...(this.byDefault ? [' passive-interface default'] : []), ...[...this.named].map((n) => ` ${this.byDefault ? 'no ' : ''}passive-interface ${n}`)];
  }
}

export const prefixKey = (r: { network: Ipv4Address; prefix: number; rd?: string }) => `${r.rd ? `${r.rd}:` : ''}${r.network}/${r.prefix}`;
export const byPrefix = (a: { network: Ipv4Address; prefix: number }, b: { network: Ipv4Address; prefix: number }) => compareIp(a.network, b.network) || a.prefix - b.prefix;

/** hh:mm:ss, or 1d02h once it is over a day, as IOS prints ages. */
export function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d${two(Math.floor(s / 3600) % 24)}h`;
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
