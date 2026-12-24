import { classfulPrefix, compareIp, ipToInt, networkAddress, type Ipv4Address } from '../core/addressing';
import type { BgpFamily, BgpMessage, BgpPath } from '../core/frames';
import type { Tcb } from '../core/tcp';
import type { Interface } from '../devices/device';
import type { Route } from '../devices/ip-device';
import { digest } from '../core/digest';
import { age, byPrefix, prefixKey, redistributionConfig, type Redistribution, runRouteMap, setMetric, type RouteFacts, type RouteMapEntry, type RoutingHost } from './policy';

export const BGP_PORT = 179;
/** Convergence rounds without a keepalive before the hold timer (180 s) counts as expired: the IGP gets time to reroute. */
const HOLD_ROUNDS = 4;

export type BgpState = 'Idle' | 'Active' | 'OpenSent' | 'OpenConfirm' | 'Established';

export interface BgpHost extends RoutingHost {
  /** The connected interface that leads to an address, and whether it is on that link. */
  pathTo(ip: Ipv4Address): { iface: Interface; connected: boolean; metric: number; code: Route['code'] } | undefined;
  /** The IPv6 table, and what it offers for redistribution. */
  readonly six: Pick<RoutingHost, 'table' | 'offered'>;
  /** Routes of the VRFs, for the VPNv4 and VPNv6 families. */
  exports(six: boolean): (Pick<BgpPath, 'network' | 'prefix' | 'rd' | 'label' | 'routeTargets' | 'med'> & Partial<Pick<BgpPath, 'asPath' | 'origin'>>)[];
  /** In a VRF: routes of other sites, from VPNv4 or from another VRF of this router. */
  imports?(six: boolean): (Pick<BgpPath, 'network' | 'prefix' | 'nextHop' | 'asPath' | 'origin' | 'med' | 'localPref'> & { way: Partial<Route>; ebgp: boolean })[];
  findIface(name: string): Interface | undefined;
  /** The address of an interface to speak to `peer` from. */
  addressOn(i: Interface, peer: string): string | undefined;
  open(local: Ipv4Address, remote: Ipv4Address, ttl: number): Tcb;
  retry(tcb: Tcb, ttl: number): void;
  send(tcb: Tcb, msg: BgpMessage, ttl: number): void;
  close(tcb: Tcb): void;
  routeMap(name: string): RouteMapEntry[] | undefined;
  matches(entry: RouteMapEntry, network: Ipv4Address, prefix: number, facts?: RouteFacts): boolean;
  /** The lists `filter-list`, `prefix-list`, `distribute-list` and `set comm-list` name. */
  asPathPermits(list: string, path: number[]): boolean;
  prefixPermits(list: string, network: Ipv4Address, prefix: number): boolean;
  aclPermits(list: string, network: Ipv4Address): boolean;
  communityMatch(list: string, community: string): boolean;
}

/** A path as this router holds it. */
export interface HeldPath extends BgpPath {
  weight: number;
  localPref: number;
  /** The neighbor it came from; none for our own. */
  from?: BgpNeighbor;
  ebgp: boolean;
  at: number;
  /** Imported into a VRF: how to get there. */
  way?: Partial<Route>;
  /** Made here by `aggregate-address`. */
  aggregate?: boolean;
  /** IGP metric to the next hop when best paths were last chosen; undefined when it could not be reached. */
  reach?: number;
}

/** What is set for a neighbor in one address family, and what was exchanged there. */
export interface PeerFamily {
  /** `neighbor ... activate`. */
  active: boolean;
  nextHopSelf: boolean;
  weight?: number;
  defaultOriginate: boolean;
  mapIn?: string;
  mapOut?: string;
  /** `route-reflector-client`: iBGP routes are passed on to it, and its routes to the others. */
  client?: boolean;
  sendCommunity?: boolean;
  /** `as-override`: the neighbor's own AS in a path becomes ours, so its other sites take the route. */
  asOverride?: boolean;
  /** `allowas-in [n]`: accept paths with our own AS in them, so many times. */
  allowAsIn?: number;
  /** `prefix-list`, `filter-list` (AS path), `distribute-list` (access list), each way. */
  prefixIn?: string;
  prefixOut?: string;
  pathIn?: string;
  pathOut?: string;
  aclIn?: string;
  aclOut?: string;
  /** `soft-reconfiguration inbound`: routes are kept as received, for `received-routes`. */
  softIn?: boolean;
  /** `remove-private-as`, and `all` / `replace-as`. */
  removePrivate?: 'plain' | 'all' | 'replace';
  /** `maximum-prefix <n> [threshold] [warning-only | restart <min>]`. */
  maxPrefix?: { limit: number; threshold: number; warn?: boolean; restart?: number };
  /** `default-originate route-map <map>`: only while a route matches. */
  defaultMap?: string;
  nextHopUnchanged?: boolean;
  /** `advertise-map A exist-map|non-exist-map B`: routes of A go only while B is there, or is not. */
  conditional?: { map: string; when: string; exists: boolean };
  /** Paths as received, before our own policy. */
  adjIn: Map<string, BgpPath>;
  /** What we last sent, to send only changes. */
  adjOut: Map<string, { path: BgpPath; text: string }>;
}

/** The IPv4 family's settings are on the neighbor itself, those of the others in `families`. */
export interface BgpNeighbor extends PeerFamily {
  address: Ipv4Address;
  remoteAs?: number;
  description?: string;
  updateSource?: string;
  multihop?: number;
  shutdown: boolean;
  password?: string;
  /** `neighbor ... peer-group <name>`: whatever is not set here comes from the group. */
  group?: string;
  families: Map<BgpFamily, PeerFamily>;
  timers?: { keepalive: number; hold: number };
  /** `local-as <n> [no-prepend [replace-as]]`. */
  localAs?: { as: number; noPrepend?: boolean; replace?: boolean };
  /** `ttl-security hops <n>`. */
  ttlHops?: number;
  /** `disable-connected-check`. */
  noConnectedCheck?: boolean;
  /** `fall-over [bfd]`: the session goes down with the route, or with BFD. */
  fallOver?: 'route' | 'bfd';
  /** `transport connection-mode passive`: never opens the connection. */
  passive?: boolean;
  /** Came in by `bgp listen range`, and goes when its session does. */
  dynamic?: boolean;
  /** Hold time both ends agreed on. */
  hold?: number;
  /** Down because of `maximum-prefix`, until this time or a `clear`. */
  overLimit?: number;

  state: BgpState;
  tcb?: Tcb;
  routerId: Ipv4Address;
  since: number;
  heardInRound: number;
  /** Rounds spent trying, to decide who opens the connection. */
  tries: number;
  /** The families both ends support. */
  agreed: BgpFamily[];
  sent: number;
  received: number;
  established: number;
  dropped: number;
  lastReset?: string;
  complained?: Set<string>;
}

/** Settings nobody has touched. Neighbors and groups inherit from here, so only what was typed is their own. */
const PLAIN = { nextHopSelf: false, shutdown: false, defaultOriginate: false };

export type BestpathOption = 'as-path ignore' | 'as-path multipath-relax' | 'compare-routerid' | 'med missing-as-worst' | 'med confed';

export const FAMILY_NAMES: Record<BgpFamily, string> = { ipv4: 'IPv4 Unicast', ipv6: 'IPv6 Unicast', vpnv4: 'VPNv4 Unicast', vpnv6: 'VPNv6 Unicast' };
const RANK = { i: 0, e: 1, '?': 2 } as const;

/** The routes of one address family: best path selection and what the neighbors are told. */
export abstract class BgpTable {
  abstract readonly proc: BgpProcess;
  abstract readonly family_: BgpFamily;
  readonly networks: { network: Ipv4Address; prefix: number; map?: string; backdoor?: boolean }[] = [];
  readonly redistribute = new Map<string, Redistribution>();
  /** `default-information originate`: a default route is only redistributed when asked for. */
  defaultInformation = false;
  /** `maximum-paths` and `maximum-paths ibgp`. */
  maximumPaths = 1;
  maximumPathsIbgp = 1;
  readonly aggregates: { network: Ipv4Address; prefix: number; summaryOnly: boolean; asSet?: boolean; suppressMap?: string; attributeMap?: string }[] = [];
  /** Networks hidden behind a `summary-only` aggregate. */
  private readonly suppressed = new Set<string>();
  distance = { external: 20, internal: 200, local: 200 };
  /** Every usable path by prefix, best first. */
  readonly table = new Map<string, HeldPath[]>();
  version = 1;
  /** Best paths learned from neighbors, for the routing table. */
  routes: Route[] = [];
  private readonly since = new Map<string, { text: string; at: number }>();

  /** Routes of VRFs, with their route distinguisher. */
  private get vpn(): boolean {
    return this.family_ === 'vpnv4' || this.family_ === 'vpnv6';
  }

  private get anywhere(): string {
    return this.family_ === 'ipv6' || this.family_ === 'vpnv6' ? '::' : '0.0.0.0';
  }

  /** A neighbor's settings in this family. */
  of(n: BgpNeighbor): PeerFamily {
    return this.proc.settings(n, this.family_);
  }

  /** Neighbors this family is exchanged with now. */
  private peers(): BgpNeighbor[] {
    return [...this.proc.neighbors.values()].filter((n) => n.state === 'Established' && n.agreed.includes(this.family_));
  }

  /** The routing table entries paths come from and go to. */
  private rib(): Route[] {
    return this.family_ === 'ipv6' ? this.proc.host.six.table() : this.family_ === 'ipv4' ? this.proc.host.table() : [];
  }

  // ---------------------------------------------------------------- paths

  /** Runs a route map over a path. `undefined`: denied. A map that does not exist changes nothing. */
  private policy(name: string | undefined, p: HeldPath): HeldPath | undefined {
    const map = name === undefined ? undefined : this.proc.host.routeMap(name);
    if (!map) return p;
    const sets = runRouteMap(map, (e) => this.proc.host.matches(e, p.network, p.prefix, { communities: p.communities ?? [], asPath: p.asPath, metric: p.med, nextHop: p.nextHop, localPref: p.localPref, types: [p.from ? (p.ebgp ? 'external' : 'internal') : 'local'] }));
    if (!sets) return undefined;
    let q = p;
    for (const set of sets) {
      const { localPref, weight, prepend, nextHop, origin, communities, additive, dropCommunities } = set;
      const kept = dropCommunities === undefined ? q.communities : (q.communities ?? []).filter((c) => !this.proc.host.communityMatch(dropCommunities, c));
      q = { ...q, med: setMetric(set, q.med), localPref: localPref ?? q.localPref, weight: weight ?? q.weight, asPath: prepend ? [...prepend, ...q.asPath] : q.asPath, nextHop: nextHop ?? q.nextHop, origin: origin ?? q.origin, communities: communities ? [...new Set([...(additive ? (kept ?? []) : []), ...communities])] : kept };
    }
    return q;
  }

  /** The lists on a neighbor, one way. A list that does not exist filters nothing. */
  private filtered(f: PeerFamily, dir: 'In' | 'Out', p: Pick<BgpPath, 'network' | 'prefix' | 'asPath'>): boolean {
    const { host } = this.proc;
    const [prefix, path, acl] = [f[`prefix${dir}`], f[`path${dir}`], f[`acl${dir}`]];
    return (prefix !== undefined && !host.prefixPermits(prefix, p.network, p.prefix)) || (path !== undefined && !host.asPathPermits(path, p.asPath)) || (acl !== undefined && !host.aclPermits(acl, p.network));
  }

  /** `remove-private-as`: private AS numbers go from the path before it leaves. */
  private publicPath(f: PeerFamily, path: number[]): number[] {
    const own = (x: number) => (x >= 64512 && x <= 65534) || x >= 4200000000;
    if (f.removePrivate === 'replace') return path.map((x) => (own(x) ? this.proc.as : x));
    if (f.removePrivate === 'all') return path.filter((x) => !own(x));
    return f.removePrivate && path.every(own) ? [] : path;
  }

  private ownPaths(): HeldPath[] {
    if (this.vpn) return this.proc.host.exports(this.family_ === 'vpnv6').map((x) => ({ asPath: [], origin: '?', ...x, nextHop: this.anywhere, localPref: this.proc.defaultLocalPref, weight: 32768, ebgp: false, at: this.proc.host.clock }));
    const rib = this.rib();
    const own = (network: Ipv4Address, prefix: number, origin: 'i' | '?', med: number | undefined): HeldPath => ({ network, prefix, nextHop: this.anywhere, asPath: [], origin, med, localPref: this.proc.defaultLocalPref, weight: 32768, ebgp: false, at: this.proc.host.clock });
    const out: HeldPath[] = [];
    for (const n of this.networks) {
      // `network` only announces what the routing table really holds.
      const r = rib.find((x) => x.network === n.network && x.prefix === n.prefix && x.code !== 'B' && x.code !== 'L');
      const p = r && !n.backdoor ? this.policy(n.map, { ...own(n.network, n.prefix, 'i', r.metric), nextHop: r.nextHop ?? this.anywhere }) : undefined;
      if (p) out.push(p);
    }
    for (const o of (this.family_ === 'ipv6' ? this.proc.host.six : this.proc.host).offered(this.redistribute.values())) {
      if (o.route.prefix === 0 && !this.defaultInformation) continue;
      if (out.some((p) => prefixKey(p) === prefixKey(o.route))) continue;
      out.push({ ...own(o.route.network, o.route.prefix, '?', o.metric ?? o.route.metric), nextHop: o.route.nextHop ?? this.anywhere });
    }
    return out;
  }

  /** The IGP metric to a next hop; undefined when it cannot be reached. */
  private reach(p: HeldPath): number | undefined {
    if (!p.from) return 0;
    const path = this.proc.host.pathTo(p.nextHop);
    // A next hop that only BGP itself knows is no next hop.
    if (!path || path.code === 'B') return undefined;
    return path.metric;
  }

  /** Negative when `a` is the better path; the rule that decided goes into `why`. */
  compare(a: HeldPath, b: HeldPath, why?: { reason?: string }): number {
    const rule = (reason: string, d: number) => {
      if (d !== 0 && why) why.reason = reason;
      return d;
    };
    return (
      rule('Weight', b.weight - a.weight) ||
      rule('Local Preference', b.localPref - a.localPref) ||
      rule('Locally Originated', Number(!!a.from) - Number(!!b.from)) ||
      (this.proc.bestpath.has('as-path ignore') ? 0 : rule('AS Path', a.asPath.length - b.asPath.length)) ||
      rule('Origin', RANK[a.origin] - RANK[b.origin]) ||
      (a.asPath[0] === b.asPath[0] || this.proc.alwaysCompareMed ? rule('MED', this.med(a) - this.med(b)) : 0) ||
      rule('External', Number(b.ebgp) - Number(a.ebgp)) ||
      rule('IGP Metric', (a.reach ?? 0) - (b.reach ?? 0)) ||
      // Between two external paths the older one stays, unless `compare-routerid`.
      rule('Router ID', ipToInt(a.originatorId ?? a.from?.routerId ?? '0.0.0.0') - ipToInt(b.originatorId ?? b.from?.routerId ?? '0.0.0.0')) ||
      rule('Cluster List', (a.clusterList?.length ?? 0) - (b.clusterList?.length ?? 0)) ||
      rule('Neighbor Address', compareIp(a.from?.address ?? '0.0.0.0', b.from?.address ?? '0.0.0.0'))
    );
  }

  /** `bgp bestpath med missing-as-worst`: no MED is the worst, not zero. */
  private med(p: HeldPath): number {
    return p.med ?? (this.proc.bestpath.has('med missing-as-worst') && p.from ? 4294967295 : 0);
  }

  /** Whether a path can be used at all. */
  valid(p: HeldPath): boolean {
    return p.reach !== undefined;
  }

  /** Chooses the best paths again and tells the neighbors what changed. */
  recompute(): void {
    const all = new Map<string, HeldPath[]>();
    const add = (p: HeldPath) => all.set(prefixKey(p), [...(all.get(prefixKey(p)) ?? []), p]);
    for (const p of this.ownPaths()) add(p);
    if (!this.vpn) for (const p of this.proc.host.imports?.(this.family_ === 'ipv6') ?? []) add({ ...p, localPref: p.localPref ?? 100, weight: 0, at: this.proc.host.clock });
    for (const n of this.peers()) {
      const f = this.of(n);
      for (const raw of f.adjIn.values()) {
        const ebgp = this.proc.external(n);
        if (this.filtered(f, 'In', raw) || (ebgp && this.proc.damped(n, this.family_, raw))) continue;
        const p = this.policy(f.mapIn, { ...raw, weight: f.weight ?? 0, localPref: ebgp && !this.proc.confederate(n) ? this.proc.defaultLocalPref : (raw.localPref ?? 100), from: n, ebgp, at: this.proc.host.clock });
        if (p) add(p);
      }
    }
    for (const p of [...all.values()].flat()) p.reach = this.reach(p);
    this.suppressed.clear();
    for (const a of this.aggregates) {
      const parts = [...all].filter(([, ps]) => ps[0]!.prefix > a.prefix && networkAddress(ps[0]!.network, a.prefix) === a.network && ps.some((p) => this.valid(p)));
      if (!parts.length) continue;
      for (const [k, ps] of parts) if (a.summaryOnly || (a.suppressMap !== undefined && this.policy(a.suppressMap, ps[0]!) !== undefined)) this.suppressed.add(k);
      const asPath = a.asSet ? [...new Set(parts.flatMap(([, ps]) => ps[0]!.asPath))] : [];
      const made: HeldPath = { network: a.network, prefix: a.prefix, nextHop: this.anywhere, asPath, origin: 'i', localPref: this.proc.defaultLocalPref, weight: 32768, ebgp: false, at: this.proc.host.clock, reach: 0, aggregate: true };
      add(this.policy(a.attributeMap, made) ?? made);
    }
    const before = this.signature();
    this.table.clear();
    for (const [key, paths] of [...all].sort((a, b) => byPrefix(a[1][0]!, b[1][0]!))) {
      const usable = paths.filter((p) => this.valid(p)).sort((a, b) => this.compare(a, b));
      this.table.set(key, [...usable, ...paths.filter((p) => !this.valid(p))]);
      const best = usable[0];
      const text = best ? `${best.from?.address}|${this.multipaths(key).map((p) => p.nextHop)}|${best.med}|${best.asPath}` : '';
      if (this.since.get(key)?.text !== text) this.since.set(key, { text, at: this.proc.host.clock });
    }
    for (const key of this.since.keys()) if (!this.table.has(key)) this.since.delete(key);
    if (this.signature() !== before) {
      this.version++;
      this.proc.dirty = true;
    }
    this.routes = this.learned();
    for (const n of this.peers()) this.advertise(n);
  }

  private signature(): string {
    return [...this.table].map(([k, ps]) => `${k}=${ps.map((p) => [p.from?.address, p.nextHop, p.label, p.routeTargets, p.way?.vpn?.label, p.way?.iface?.name, p.med, p.localPref, p.weight, p.asPath, p.confed, p.origin, p.communities, p.originatorId, this.valid(p)].join('|')).join(';')}`).join('\n');
  }

  best(key: string): HeldPath | undefined {
    const p = this.table.get(key)?.[0];
    return p && this.valid(p) ? p : undefined;
  }

  /** The best path and, with `maximum-paths`, the others that tie with it down to the IGP metric. */
  multipaths(key: string): HeldPath[] {
    const best = this.best(key);
    if (!best) return [];
    const limit = best.ebgp ? this.maximumPaths : this.maximumPathsIbgp;
    if (!best.from || limit < 2) return [best];
    const same = (p: HeldPath) => p.weight === best.weight && p.localPref === best.localPref && (this.proc.bestpath.has('as-path multipath-relax') ? p.asPath.length === best.asPath.length : p.asPath.join() === best.asPath.join()) && p.origin === best.origin && (p.med ?? 0) === (best.med ?? 0) && p.ebgp === best.ebgp && p.reach === best.reach;
    const out: HeldPath[] = [];
    for (const p of this.table.get(key)!) if (p.from && this.valid(p) && same(p) && !out.some((o) => o.nextHop === p.nextHop)) out.push(p);
    return out.slice(0, limit);
  }

  /** `clear ip bgp ... soft out`: everything is sent again without dropping the session. */
  refresh(n: BgpNeighbor): void {
    this.of(n).adjOut.clear();
    this.proc.dirty = true;
  }

  /** Whether some prefix in the BGP table, or in the routing table, passes a route map. */
  private holds(map: string): boolean {
    const m = this.proc.host.routeMap(map);
    if (!m) return false;
    const passes = (network: Ipv4Address, prefix: number) => m.find((e) => this.proc.host.matches(e, network, prefix))?.action === 'permit';
    return [...this.table.keys()].some((k) => { const p = this.best(k); return p !== undefined && passes(p.network, p.prefix); }) || this.rib().some((r) => r.code !== 'L' && passes(r.network, r.prefix));
  }

  /** What a neighbor should hold from us; only the difference is sent. */
  private advertise(n: BgpNeighbor): void {
    const want = new Map<string, { path: BgpPath; text: string }>();
    const ebgp = this.proc.external(n);
    const f = this.of(n);
    const spoken = n.tcb?.local ?? '0.0.0.0';
    // IPv6 routes over an IPv4 session name our IPv6 address on the way to the neighbor.
    const out = this.family_ === 'ipv6' && !spoken.includes(':') ? this.proc.host.pathTo(n.address)?.iface : undefined;
    const self = (out && this.proc.host.addressOn(out, '::')) ?? spoken;
    const inside = this.proc.confederate(n);
    const offer = (p: HeldPath) => {
      if (this.filtered(f, 'Out', p)) return;
      const out = this.policy(f.mapOut, { ...p, asPath: [...p.asPath], med: ebgp && !inside && p.from ? undefined : p.med });
      if (!out) return;
      const local = p.nextHop === this.anywhere || !p.from;
      const reflected = !ebgp && !!p.from && !p.ebgp;
      const nextHop = out.nextHop !== p.nextHop ? out.nextHop : (ebgp && !inside && !f.nextHopUnchanged) || local || (f.nextHopSelf && !reflected) ? self : p.nextHop;
      const reflection = reflected ? { originatorId: p.originatorId ?? p.from!.routerId, clusterList: [this.proc.cluster, ...(p.clusterList ?? [])] } : {};
      const communities = f.sendCommunity && out.communities?.length ? { communities: out.communities } : {};
      const path: BgpPath = { network: p.network, prefix: p.prefix, nextHop, asPath: ebgp && !inside ? [...this.proc.spokenAs(n), ...this.publicPath(f, f.asOverride ? out.asPath.map((x) => (x === n.remoteAs ? this.proc.as : x)) : out.asPath)] : out.asPath, ...(inside ? { confed: [this.proc.as, ...(p.confed ?? [])] } : !ebgp && p.confed ? { confed: p.confed } : {}), origin: out.origin, med: out.med, ...(ebgp && !inside ? {} : { localPref: out.localPref }), ...communities, ...reflection, ...(p.rd ? { rd: p.rd, label: p.label, routeTargets: p.routeTargets } : {}) };
      want.set(prefixKey(p), { path, text: JSON.stringify(path) });
    };
    for (const key of this.table.keys()) {
      const p = this.best(key);
      // Never back to the teacher, and iBGP routes stay out of iBGP unless one end is a route reflector client.
      if (!p || p.from === n || this.suppressed.has(key) || (p.from && !p.ebgp && !ebgp && !this.of(p.from).client && !f.client)) continue;
      if (f.conditional && this.policy(f.conditional.map, p) !== undefined && this.holds(f.conditional.when) !== f.conditional.exists) continue;
      if (p.communities?.includes('no-advertise') || (ebgp && !inside && p.communities?.includes('no-export')) || (ebgp && p.communities?.includes('local-AS'))) continue;
      offer(p);
    }
    if (f.defaultOriginate && (f.defaultMap === undefined || this.holds(f.defaultMap))) offer({ network: this.anywhere, prefix: 0, nextHop: this.anywhere, asPath: [], origin: 'i', localPref: this.proc.defaultLocalPref, weight: 32768, ebgp: false, at: this.proc.host.clock });
    const paths = [...want].filter(([k, v]) => f.adjOut.get(k)?.text !== v.text).map(([, v]) => v.path);
    const withdrawn = [...f.adjOut].filter(([k]) => !want.has(k)).map(([, v]) => ({ network: v.path.network, prefix: v.path.prefix, ...(v.path.rd ? { rd: v.path.rd } : {}) }));
    if (!paths.length && !withdrawn.length) return;
    f.adjOut = want;
    this.proc.send(n, { type: 'update', paths, withdrawn, ...(this.family_ === 'ipv4' ? {} : { family: this.family_ }) });
    this.proc.dirty = true;
  }

  private learned(): Route[] {
    const out: Route[] = [];
    if (this.vpn) return out;
    for (const key of this.table.keys()) {
      const learnedAt = this.since.get(key)?.at;
      const best = this.best(key);
      if (best?.aggregate) out.push({ code: 'B', network: best.network, prefix: best.prefix, ad: this.distance.local, metric: 0, discard: true, learnedAt, process: this.proc.as });
      if (best?.way) out.push({ code: 'B', network: best.network, prefix: best.prefix, ad: best.ebgp ? this.distance.external : this.distance.internal, metric: best.med ?? 0, nextHop: best.nextHop, learnedAt, process: this.proc.as, ...best.way });
      if (!best?.from) continue;
      for (const p of this.multipaths(key)) out.push({ code: 'B', network: p.network, prefix: p.prefix, ad: p.ebgp ? this.distance.external : this.distance.internal, metric: p.med ?? 0, nextHop: p.nextHop, learnedAt, process: this.proc.as });
    }
    return out;
  }

  // ---------------------------------------------------------------- output

  private static readonly LEGEND = [
    'Status codes: s suppressed, d damped, h history, * valid, > best, i - internal, ',
    '              r RIB-failure, S Stale, m multipath, b backup-path, f RT-Filter, ',
    '              x best-external, a additional-path, c RIB-compressed, ',
    'Origin codes: i - IGP, e - EGP, ? - incomplete',
    'RPKI validation codes: V valid, I invalid, N Not found',
    '',
    '     Network          Next Hop            Metric LocPrf Weight Path',
  ];

  private rows(paths: Iterable<{ p: HeldPath; best: boolean; first: boolean }>): string[] {
    const rib = this.rib();
    const out: string[] = [];
    for (const { p, best, first } of paths) {
      const failed = best && p.from && !this.vpn && !rib.some((r) => r.code === 'B' && r.network === p.network && r.prefix === p.prefix);
      const multi = !best && this.multipaths(prefixKey(p)).includes(p);
      const status = `${this.suppressed.has(prefixKey(p)) ? 's' : ' '}${this.valid(p) ? (failed ? 'r' : '*') : ' '}${best ? '>' : multi ? 'm' : ' '}${p.from && !p.ebgp ? 'i' : ' '}`;
      const net = first ? (p.prefix === classfulPrefix(p.network) || p.prefix === 0 ? p.network : `${p.network}/${p.prefix}`) : '';
      // The metric is blank when none was sent, and local preference only shows inside the AS.
      const pref = p.from && !p.ebgp ? String(p.localPref) : p.localPref !== this.proc.defaultLocalPref ? String(p.localPref) : '';
      const numbers = `${String(p.med ?? '').padStart(10)}${pref.padStart(7)}${String(p.weight).padStart(7)} ${[...(p.confed?.length ? [`(${p.confed.join(' ')})`] : []), ...p.asPath, p.origin].join(' ')}`;
      const tail = `${p.nextHop.padEnd(16)}${numbers}`;
      if (this.family_ === 'ipv6' || this.family_ === 'vpnv6') {
        // Another provider edge router is named by its IPv4 address, written as an IPv6 one.
        const hop = p.nextHop.includes(':') ? p.nextHop.toUpperCase() : `::FFFF:${p.nextHop}`;
        out.push(`${status} ${net.toUpperCase().padEnd(17)}${hop}`, `${' '.repeat(36)}${numbers}`);
        continue;
      }
      if (net.length > 16) out.push(`${status} ${net}`, `${' '.repeat(22)}${tail}`);
      else out.push(`${status} ${net.padEnd(17)}${tail}`);
    }
    return out;
  }

  /** Table lines of some prefixes. */
  rowsFor(list: HeldPath[][]): string[] {
    return this.rows(list.flatMap((ps) => ps.map((p, k) => ({ p, best: k === 0 && this.valid(p), first: k === 0 }))));
  }

  showTable(): string {
    if (!this.table.size) return '';
    const list = [...this.table].flatMap(([key, ps]) => ps.map((p, k) => ({ p, best: k === 0 && this.best(key) === p, first: k === 0 })));
    return [`BGP table version is ${this.version}, local router ID is ${this.proc.routerId}`, ...BgpTable.LEGEND, ...this.rows(list)].join('\n');
  }

  /** The table lines `pick` takes: `regexp`, `community`, `longer-prefixes`, `rib-failure` and so on. */
  showWhere(pick: (p: HeldPath, best: boolean) => boolean): string {
    const list = [...this.table].flatMap(([key, ps]) => ps.map((p, k) => ({ p, best: k === 0 && this.best(key) === p })).filter((x) => pick(x.p, x.best)).map((x, k) => ({ ...x, first: k === 0 })));
    if (!list.length) return '';
    return [`BGP table version is ${this.version}, local router ID is ${this.proc.routerId}`, ...BgpTable.LEGEND, ...this.rows(list)].join('\n');
  }

  /** Best paths that lost to another protocol in the routing table. */
  ribFailures(): { p: HeldPath; by: Route }[] {
    const rib = this.rib();
    return [...this.table.keys()].flatMap((k) => {
      const p = this.best(k);
      const by = p?.from && rib.find((r) => r.network === p.network && r.prefix === p.prefix && r.code !== 'B' && r.code !== 'L');
      return p && by ? [{ p, by }] : [];
    });
  }

  showPrefix(network: Ipv4Address, prefix?: number): string {
    const hit = [...this.table.values()].map((ps) => ps[0]!).filter((p) => (prefix === undefined ? networkAddress(network, p.prefix) === p.network : p.network === network && p.prefix === prefix)).sort((a, b) => b.prefix - a.prefix)[0];
    if (!hit) return '% Network not in table';
    const key = prefixKey(hit);
    const paths = this.table.get(key)!;
    const best = this.best(key);
    const out = [`BGP routing table entry for ${key}, version ${this.version}`, `Paths: (${paths.length} available, ${best ? `best #${paths.indexOf(best) + 1}, table default` : 'no best path'})`];
    const told = [...this.proc.neighbors.values()].filter((n) => this.of(n).adjOut.has(key)).map((n) => n.address);
    out.push(...(told.length ? ['  Advertised to:', `     ${told.join(' ')}`] : ['  Not advertised to any peer']));
    for (const p of paths) {
      out.push(`  ${p.asPath.length ? p.asPath.join(' ') : 'Local'}`);
      out.push(`    ${p.nextHop}${this.valid(p) ? '' : ' (inaccessible)'} from ${p.from?.address ?? '0.0.0.0'} (${p.from?.routerId ?? this.proc.routerId})`);
      out.push(`      Origin ${p.origin === 'i' ? 'IGP' : p.origin === 'e' ? 'EGP' : 'incomplete'}, ${p.med === undefined ? '' : `metric ${p.med}, `}localpref ${p.localPref}${p.weight ? `, weight ${p.weight}` : ''}, ${this.valid(p) ? 'valid, ' : ''}${p.from ? (p.ebgp ? 'external' : 'internal') : 'sourced, local'}${p.aggregate ? ', atomic-aggregate' : ''}${this.multipaths(key).length > 1 && this.multipaths(key).includes(p) ? ', multipath' : ''}${p === best ? ', best' : ''}`);
      if (p.communities?.length) out.push(`      Community: ${p.communities.join(' ')}`);
      if (p.originatorId) out.push(`      Originator: ${p.originatorId}, Cluster list: ${(p.clusterList ?? []).join(', ')}`);
      if (best && p !== best && this.valid(p) && !this.multipaths(key).includes(p)) {
        const why: { reason?: string } = {};
        this.compare(best, p, why);
        out.push(`      not chosen: ${why.reason}`);
      }
    }
    return out.join('\n');
  }

  prefixesFrom(n: BgpNeighbor): number {
    return [...this.table.values()].flat().filter((p) => p.from === n).length;
  }

  showSummary(): string {
    const t = this.proc.host.clock;
    const paths = [...this.table.values()].flat().length;
    const rows = [...this.proc.neighbors.values()].filter((n) => n.remoteAs !== undefined && this.of(n).active).map((n) => {
      const up = n.established ? age(t - n.since) : 'never';
      const state = n.state === 'Established' ? String(this.prefixesFrom(n)) : n.shutdown ? 'Idle (Admin)' : n.overLimit !== undefined ? 'Idle (PfxCt)' : n.state;
      const who = `${n.dynamic ? '*' : ''}${n.address}`.length > 15 ? `${n.dynamic ? '*' : ''}${n.address.toUpperCase()}\n${' '.repeat(16)}` : `${n.dynamic ? '*' : ''}${n.address.toUpperCase()}`.padEnd(16);
      return `${who}4${String(n.remoteAs).padStart(13)}${String(n.received).padStart(8)}${String(n.sent).padStart(8)}${String(n.state === 'Established' ? this.version : 1).padStart(9)}    0    0 ${up.padStart(8)} ${state.padStart(8)}`;
    });
    return [
      `BGP router identifier ${this.proc.routerId}, local AS number ${this.proc.as}`,
      `BGP table version is ${this.version}, main routing table version ${this.version}`,
      ...(this.table.size ? [`${this.table.size} network entries`, `${paths} path entries`] : []),
      '',
      'Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd',
      ...rows,
    ].join('\n');
  }

  showNeighbor(n: BgpNeighbor): string {
    const t = this.proc.host.clock;
    const up = n.state === 'Established';
    return [
      `BGP neighbor is ${n.address.toUpperCase()},  remote AS ${n.remoteAs ?? 0}, ${this.proc.external(n) ? 'external' : 'internal'} link`,
      ...(n.description ? [` Description: ${n.description}`] : []),
      `  BGP version 4, remote router ID ${n.routerId}`,
      `  BGP state = ${n.shutdown ? 'Idle (shutdown)' : n.state}${up ? `, up for ${age(t - n.since)}` : ''}`,
      `  Hold time is ${n.hold ?? this.proc.timersOf(n).hold}, keepalive interval is ${Math.min(this.proc.timersOf(n).keepalive, Math.floor((n.hold ?? 180) / 3))} seconds`,
      '  Message statistics:',
      `    Total messages sent ${n.sent}, received ${n.received}`,
      ...(n.group ? [`  Member of peer-group ${n.group} for session parameters`] : []),
      ...(n.agreed.length ? ['  Neighbor capabilities:', ...n.agreed.map((x) => `    Address family ${FAMILY_NAMES[x]}: advertised and received`)] : []),
      ...(n.updateSource ? [`  Update source is ${n.updateSource}`] : []),
      ...(this.of(n).client ? ['  Route-Reflector Client'] : []),
      ...(this.of(n).sendCommunity ? ['  Community attribute sent to this neighbor'] : []),
      ...(this.of(n).nextHopSelf ? ['  NEXT_HOP is always this router for eBGP paths'] : []),
      ...(this.of(n).mapIn ? [`  Route map for incoming advertisements is ${this.of(n).mapIn}`] : []),
      ...(this.of(n).mapOut ? [`  Route map for outgoing advertisements is ${this.of(n).mapOut}`] : []),
      ...(this.of(n).prefixIn ? [`  Incoming update prefix filter list is ${this.of(n).prefixIn}`] : []),
      ...(this.of(n).prefixOut ? [`  Outgoing update prefix filter list is ${this.of(n).prefixOut}`] : []),
      ...(this.of(n).pathIn ? [`  Incoming update AS path filter list is ${this.of(n).pathIn}`] : []),
      ...(this.of(n).pathOut ? [`  Outgoing update AS path filter list is ${this.of(n).pathOut}`] : []),
      ...(this.of(n).softIn ? ['  Inbound soft reconfiguration allowed'] : []),
      ...(this.of(n).maxPrefix ? [`  Maximum prefixes allowed ${this.of(n).maxPrefix!.limit}${this.of(n).maxPrefix!.warn ? ' (warning-only)' : ''}`, `  Threshold for warning message ${this.of(n).maxPrefix!.threshold}%`] : []),
      ...(n.localAs ? [`  Using local AS ${n.localAs.as}${n.localAs.noPrepend ? ' no-prepend' : ''}`] : []),
      ...(n.fallOver ? [`  ${n.fallOver === 'bfd' ? 'Using BFD to detect fast fallover' : 'Route to peer address reachability is watched (fall-over)'}`] : []),
      ...(n.ttlHops !== undefined ? [`  Minimum incoming TTL ${255 - n.ttlHops}, Outgoing TTL 255`] : []),
      ...(this.of(n).weight !== undefined ? [`  Default weight ${this.of(n).weight}`] : []),
      `  Prefixes: ${this.of(n).adjOut.size} sent, ${this.prefixesFrom(n)} received and accepted`,
      `  Connections established ${n.established}; dropped ${n.dropped}`,
      `  Last reset ${n.lastReset ? `due to ${n.lastReset}` : 'never'}`,
      ...(this.proc.external(n) ? [`  External BGP neighbor ${n.multihop ? `may be up to ${n.multihop} hops away.` : 'must be directly connected.'}`] : []),
      ...(n.tcb ? [`Connection state is ESTAB, Local host: ${n.tcb.local}, Local port: ${n.tcb.localPort}`, `Foreign host: ${n.tcb.remote}, Foreign port: ${n.tcb.remotePort}`] : ['  No active TCP connection']),
    ].join('\n');
  }

  /** `advertised-routes`, `routes` and `received-routes`. */
  showNeighborRoutes(n: BgpNeighbor, which: 'out' | 'in' | 'raw'): string {
    const list: { p: HeldPath; best: boolean; first: boolean }[] = [];
    if (which === 'raw') {
      if (!this.of(n).softIn) return `% Inbound soft reconfiguration not enabled on ${n.address}`;
      for (const raw of this.of(n).adjIn.values()) list.push({ p: { ...raw, weight: 0, localPref: raw.localPref ?? 100, from: n, ebgp: this.proc.external(n), at: 0, reach: 0 }, best: false, first: true });
    }
    if (which === 'in') for (const [key, ps] of this.table) for (const p of ps) if (p.from === n) list.push({ p, best: this.best(key) === p, first: true });
    if (which === 'out') for (const key of this.of(n).adjOut.keys()) {
      const p = this.best(key);
      if (p) list.push({ p, best: true, first: true });
    }
    return [`BGP table version is ${this.version}, local router ID is ${this.proc.routerId}`, ...BgpTable.LEGEND, ...this.rows(list), '', `Total number of prefixes ${list.length}`].join('\n');
  }

  showProtocols(): string[] {
    return [
      `Routing Protocol is "bgp ${this.proc.as}"`,
      '  Outgoing update filter list for all interfaces is not set',
      '  Incoming update filter list for all interfaces is not set',
      '  IGP synchronization is disabled',
      '  Automatic route summarization is disabled',
      ...(this.redistribute.size ? [`  Redistributing: ${[...this.redistribute.values()].map((r) => `${r.protocol}${r.id ? ` ${r.id}` : ''}`).join(', ')}`] : []),
      '  Neighbor(s):',
      '    Address          FiltIn FiltOut DistIn DistOut Weight RouteMap',
      ...[...this.proc.neighbors.values()].map((n) => `    ${n.address.padEnd(41)}${String(n.weight ?? '').padEnd(7)}${[n.mapIn, n.mapOut].filter(Boolean).join(' ')}`.trimEnd()),
      `  Maximum path: ${this.maximumPaths}`,
      '  Routing Information Sources:',
      '    Gateway         Distance      Last Update',
      ...[...this.proc.neighbors.values()].filter((n) => n.state === 'Established').map((n) => `    ${n.address.padEnd(16)}${String(this.proc.external(n) ? this.distance.external : this.distance.internal).padEnd(14)}${age(this.proc.host.clock - n.since)}`),
      `  Distance: external ${this.distance.external} internal ${this.distance.internal} local ${this.distance.local}`,
      '',
    ];
  }
}

function maskOf(prefix: number): string {
  const n = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

/** `router bgp <as>`: sessions over TCP 179, best path selection, and eBGP and iBGP advertisement. */
export class BgpProcess extends BgpTable {
  readonly family_: BgpFamily = 'ipv4';
  get proc(): BgpProcess {
    return this;
  }
  private readonly others = new Map<BgpFamily, BgpTable>();
  /** `neighbor <name> peer-group`: settings that neighbors share. */
  readonly groups = new Map<string, BgpNeighbor>();
  /** `no bgp default ipv4-unicast`: neighbors are not active for IPv4 until told. */
  ipv4Default = true;
  configuredRouterId?: Ipv4Address;
  readonly neighbors = new Map<Ipv4Address, BgpNeighbor>();
  defaultLocalPref = 100;
  clusterId?: Ipv4Address;

  /** `bgp bestpath ...`. */
  readonly bestpath = new Set<BestpathOption>();
  alwaysCompareMed = false;
  /** `timers bgp <keepalive> <hold>`. */
  timers = { keepalive: 60, hold: 180 };
  /** `bgp confederation identifier` and `peers`. */
  confederation?: number;
  readonly confedPeers = new Set<number>();
  /** `bgp listen range <prefix> peer-group <name>`. */
  readonly listen: { network: Ipv4Address; prefix: number; group: string }[] = [];
  listenLimit = 100;
  /** `bgp dampening [half-life reuse suppress max]`, minutes and penalties. */
  dampening?: { halfLife: number; reuse: number; suppress: number; max: number };
  private readonly penalties = new Map<string, { value: number; at: number; flaps: number; since: number; suppressed: boolean; network: Ipv4Address; prefix: number; from: Ipv4Address }>();

  round = 0;
  dirty = false;

  constructor(
    readonly as: number,
    readonly host: BgpHost,
  ) {
    super();
  }

  /** An address family; made on first use with `make`. */
  family(name: BgpFamily): BgpTable | undefined;
  family(name: BgpFamily, make: true): BgpTable;
  family(name: BgpFamily, make = false): BgpTable | undefined {
    if (name === 'ipv4') return this;
    let t = this.others.get(name);
    if (!t && make) {
      t = new FamilyTable(this, name);
      this.others.set(name, t);
    }
    return t;
  }

  removeFamily(name: BgpFamily): void {
    if (!this.others.delete(name)) return;
    for (const n of [...this.neighbors.values(), ...this.groups.values()]) n.families.delete(name);
    this.reset('Address family removed');
  }

  get families(): BgpTable[] {
    return [this, ...this.others.values()];
  }

  /** A neighbor's settings in a family. In a group, what the neighbor does not say itself comes from the group. */
  settings(n: BgpNeighbor, family: BgpFamily): PeerFamily {
    if (family === 'ipv4') return n;
    let f = n.families.get(family);
    if (!f) {
      const group = n.group === undefined ? undefined : this.groups.get(n.group);
      f = Object.assign(Object.create(group ? this.settings(group, family) : { ...PLAIN, active: false }) as PeerFamily, { adjIn: new Map(), adjOut: new Map() });
      n.families.set(family, f);
    }
    return f;
  }

  /** `neighbor <ip> peer-group <name>`, or out of its group again. */
  join(n: BgpNeighbor, name: string | undefined): void {
    n.group = name;
    const group = name === undefined ? undefined : this.groups.get(name);
    Object.setPrototypeOf(n, group ?? PLAIN);
    if (group && Object.hasOwn(group, 'remoteAs')) delete n.remoteAs;
    for (const [family, f] of n.families) Object.setPrototypeOf(f, group ? this.settings(group, family) : { ...PLAIN, active: false });
  }

  group(name: string): BgpNeighbor {
    let g = this.groups.get(name);
    if (!g) {
      g = this.blank(name);
      this.groups.set(name, g);
    }
    return g;
  }

  removeGroup(name: string): void {
    for (const n of this.neighbors.values()) if (n.group === name) this.join(n, undefined);
    this.groups.delete(name);
  }

  private blank(address: string): BgpNeighbor {
    return Object.assign(Object.create(PLAIN) as BgpNeighbor, { address, active: this.ipv4Default && !address.includes(':'), families: new Map(), agreed: [], state: 'Idle' as const, routerId: '0.0.0.0', since: this.host.clock, heardInRound: 0, tries: 0, adjIn: new Map(), adjOut: new Map(), sent: 0, received: 0, established: 0, dropped: 0 });
  }

  /** The families a neighbor is active for. */
  private wanted(n: BgpNeighbor): BgpFamily[] {
    return this.families.map((t) => t.family_).filter((f) => this.settings(n, f).active);
  }

  get routerId(): Ipv4Address {
    if (this.configuredRouterId) return this.configuredRouterId;
    const up = this.host.interfaces.filter((i) => i.ip && i.isUp);
    const loops = up.filter((i) => i.kind === 'loopback');
    return (loops.length ? loops : up).map((i) => i.ip!.address).sort((a, b) => ipToInt(b) - ipToInt(a))[0] ?? '0.0.0.0';
  }

  neighbor(address: Ipv4Address): BgpNeighbor {
    let n = this.neighbors.get(address);
    if (!n) {
      n = this.blank(address);
      this.neighbors.set(address, n);
    }
    return n;
  }

  /** The cluster this router reflects for. */
  get cluster(): Ipv4Address {
    return this.clusterId ?? this.routerId;
  }

  external(n: BgpNeighbor): boolean {
    return n.remoteAs !== this.as;
  }

  /** In another member AS of our confederation: external, but routes keep what they keep inside an AS. */
  confederate(n: BgpNeighbor): boolean {
    return this.confederation !== undefined && n.remoteAs !== undefined && this.confedPeers.has(n.remoteAs);
  }

  /** The AS we say we are in the OPEN to a neighbor. */
  private asFor(n: BgpNeighbor): number {
    if (n.localAs) return n.localAs.as;
    return this.confederation !== undefined && this.external(n) && !this.confederate(n) ? this.confederation : this.as;
  }

  /** What we put in front of a path to an external neighbor. */
  spokenAs(n: BgpNeighbor): number[] {
    const real = this.confederation ?? this.as;
    if (!n.localAs) return [real];
    return n.localAs.replace ? [n.localAs.as] : [n.localAs.as, real];
  }

  timersOf(n: BgpNeighbor): { keepalive: number; hold: number } {
    return n.timers ?? this.timers;
  }

  private ttl(n: BgpNeighbor): number {
    return this.external(n) && n.ttlHops === undefined ? (n.multihop ?? (n.noConnectedCheck ? 2 : 1)) : 255;
  }

  /** `ttl-security`: a packet from further away than allowed is not looked at. */
  ttlAccepted(src: Ipv4Address, ttl: number): boolean {
    const hops = this.neighbors.get(src)?.ttlHops;
    return hops === undefined || ttl >= 255 - hops;
  }

  // ---------------------------------------------------------------- dampening

  /** A route went away: that is a flap, worth 1000 points that halve every half-life. */
  private flap(n: BgpNeighbor, family: BgpFamily, p: Pick<BgpPath, 'network' | 'prefix' | 'rd'>): void {
    if (!this.dampening || !this.external(n)) return;
    const key = `${n.address}|${family}|${prefixKey(p)}`;
    const old = this.penalties.get(key);
    const now = this.host.clock;
    const { reuse, max, halfLife } = this.dampening;
    const value = Math.min(reuse * 2 ** (max / halfLife), (old ? this.decayed(old) : 0) + 1000);
    this.penalties.set(key, { value, at: now, flaps: (old?.flaps ?? 0) + 1, since: old?.since ?? now, suppressed: (old?.suppressed ?? false) || value > this.dampening.suppress, network: p.network, prefix: p.prefix, from: n.address });
  }

  private decayed(x: { value: number; at: number }): number {
    return x.value * 0.5 ** ((this.host.clock - x.at) / ((this.dampening?.halfLife ?? 15) * 60_000));
  }

  damped(n: BgpNeighbor, family: BgpFamily, p: Pick<BgpPath, 'network' | 'prefix' | 'rd'>): boolean {
    const x = this.dampening && this.penalties.get(`${n.address}|${family}|${prefixKey(p)}`);
    if (!x) return false;
    if (x.suppressed && this.decayed(x) < this.dampening!.reuse) x.suppressed = false;
    return x.suppressed;
  }

  /** The flapping prefixes, with their penalty now and the minutes until they are used again. */
  flapping(): { network: Ipv4Address; prefix: number; from: Ipv4Address; penalty: number; flaps: number; since: number; reuseIn?: number }[] {
    const d = this.dampening;
    if (!d) return [];
    return [...this.penalties.values()].map((x) => {
      const penalty = this.decayed(x);
      return { ...x, penalty: Math.round(penalty), ...(x.suppressed && penalty >= d.reuse ? { reuseIn: d.halfLife * Math.log2(penalty / d.reuse) } : {}) };
    });
  }

  clearDampening(): void {
    this.penalties.clear();
    this.dirty = true;
  }

  // ---------------------------------------------------------------- sessions

  /** The address we speak from, or why we cannot speak at all. */
  private source(n: BgpNeighbor): Ipv4Address | undefined {
    const path = this.host.pathTo(n.address);
    if (!path) return undefined;
    // An eBGP peer must sit on a connected network unless `ebgp-multihop` says otherwise.
    if (this.external(n) && !n.multihop && !n.noConnectedCheck && !(n.ttlHops && n.ttlHops > 1) && !path.connected) return undefined;
    const i = n.updateSource ? this.host.findIface(n.updateSource) : path.iface;
    return i?.isUp ? this.host.addressOn(i, n.address) : undefined;
  }

  /** A neighbor without an active address family stays Idle. */
  private ready(n: BgpNeighbor): boolean {
    if (n.overLimit !== undefined && n.overLimit <= this.host.clock) n.overLimit = undefined;
    return n.remoteAs !== undefined && !n.shutdown && n.overLimit === undefined && (n.state === 'Established' || this.wanted(n).length > 0);
  }

  private setState(n: BgpNeighbor, state: BgpState): void {
    if (n.state === state) return;
    this.host.debug?.('ip bgp', `BGP: ${n.address} went from ${n.state} to ${state}`);
    n.state = state;
    n.since = this.host.clock;
    this.dirty = true;
  }

  tick(): void {
    this.round++;
    for (const n of this.neighbors.values()) {
      if (!this.ready(n)) continue;
      const src = this.source(n);
      if (n.state === 'Established') {
        if (!src && ((this.external(n) && !n.multihop) || n.fallOver)) this.down(n, n.fallOver ? 'Route to peer lost' : 'Interface flap');
        else this.send(n, { type: 'keepalive' });
        continue;
      }
      if (!src) {
        this.release(n);
        this.setState(n, 'Idle');
        continue;
      }
      n.tries++;
      if (n.tcb) {
        if (n.tcb.state === 'SYN_SENT') this.host.retry(n.tcb, this.ttl(n));
        // Stuck half way (the peer vanished during the handshake): start over.
        else if (n.tries > 6) this.release(n);
        continue;
      }
      this.setState(n, 'Active');
      // Both ends may open; the lower address goes first so that two connections do not cross.
      if (!n.dynamic && !n.passive && (compareIp(src, n.address) < 0 || n.tries > 2)) n.tcb = this.host.open(src, n.address, this.ttl(n));
    }
  }

  private release(n: BgpNeighbor): void {
    if (n.tcb) this.host.close(n.tcb);
    n.tcb = undefined;
    n.tries = 0;
  }

  send(n: BgpNeighbor, msg: BgpMessage): void {
    if (!n.tcb) return;
    n.sent++;
    this.host.send(n.tcb, msg, this.ttl(n));
  }

  /** Whether a SYN from this address is answered: only configured neighbors get a session. */
  accepts(src: Ipv4Address, ttl = 255): boolean {
    const range = this.neighbors.has(src) || src.includes(':') ? undefined : this.listen.find((l) => networkAddress(src, l.prefix) === l.network && this.groups.has(l.group));
    if (range && [...this.neighbors.values()].filter((x) => x.dynamic).length < this.listenLimit) {
      this.join(this.neighbor(src), range.group);
      this.neighbors.get(src)!.dynamic = true;
    }
    if (!this.ttlAccepted(src, ttl)) return false;
    const n = this.neighbors.get(src);
    return n !== undefined && this.ready(n);
  }

  private byTcb(t: Tcb): BgpNeighbor | undefined {
    return [...this.neighbors.values()].find((n) => n.tcb === t);
  }

  /** The connection is up: whoever we are, say OPEN. */
  connected(t: Tcb): void {
    const n = this.neighbors.get(t.remote);
    if (!n || !this.ready(n)) return;
    if (n.tcb && n.tcb !== t) {
      if (n.state === 'Established') return;
      this.host.close(n.tcb);
    }
    n.tcb = t;
    this.setState(n, 'OpenSent');
    this.send(n, { type: 'open', as: this.asFor(n), routerId: this.routerId, hold: this.timersOf(n).hold, families: this.wanted(n), ...(n.password ? { md5: digest(`bgp|${n.password}`) } : {}) });
  }

  disconnected(t: Tcb): void {
    const n = this.byTcb(t);
    if (!n) return;
    n.tcb = undefined;
    n.tries = 0;
    if (n.state === 'Established') this.down(n, 'Peer closed the session');
    else this.setState(n, 'Active');
  }

  receive(t: Tcb, msg: BgpMessage): void {
    // The first segment can be data: then it also completed the handshake.
    if (!this.byTcb(t)) this.connected(t);
    const n = this.byTcb(t);
    if (!n) return;
    n.received++;
    n.heardInRound = this.round;
    if (msg.type === 'open') {
      const refuse = (code: string, text: string) => {
        this.complain(n, `${code}`, `%BGP-3-NOTIFICATION: sent to neighbor ${n.address} ${t.active ? 'active' : 'passive'} ${text}`);
        n.lastReset = `BGP Notification sent, ${text}`;
        this.send(n, { type: 'notification', code: text });
        this.release(n);
        this.setState(n, 'Idle');
      };
      // TCP itself would drop segments signed with another key: the session never gets anywhere.
      if (msg.md5 !== (n.password ? digest(`bgp|${n.password}`) : undefined)) {
        this.complain(n, `md5${msg.md5}`, `%TCP-6-BADAUTH: ${msg.md5 ? (n.password ? 'Invalid MD5 digest' : 'Unexpected MD5 digest') : 'No MD5 digest'} from ${n.address}(${t.remotePort}) to ${t.local}(${t.localPort}) tableid - 0`);
        this.release(n);
        return this.setState(n, 'Active');
      }
      if (msg.as !== n.remoteAs) return refuse(`as${msg.as}`, `2/2 (peer in wrong AS) 2 bytes ${msg.as.toString(16).toUpperCase().padStart(4, '0')}`);
      if (msg.routerId === this.routerId) return refuse('id', `2/3 (BGP identifier wrong) 4 bytes ${ipToInt(msg.routerId).toString(16).toUpperCase().padStart(8, '0')}`);
      const mine = this.wanted(n);
      n.agreed = (msg.families ?? ['ipv4']).filter((f) => mine.includes(f));
      if (!n.agreed.length) return refuse('af', '2/7 (unsupported/disjoint capability) 0 bytes');
      n.routerId = msg.routerId;
      n.hold = Math.min(msg.hold, this.timersOf(n).hold);
      this.setState(n, 'OpenConfirm');
      this.send(n, { type: 'keepalive' });
    } else if (msg.type === 'keepalive') {
      if (n.state === 'OpenConfirm') this.up(n);
    } else if (msg.type === 'notification') {
      this.complain(n, `rcv${msg.code}`, `%BGP-3-NOTIFICATION: received from neighbor ${n.address} ${t.active ? 'active' : 'passive'} ${msg.code}`);
      n.lastReset = `BGP Notification received, ${msg.code}`;
      if (n.state === 'Established') this.down(n, 'BGP Notification received');
      else this.setState(n, 'Idle');
    } else if (msg.type === 'update') {
      const { adjIn } = this.settings(n, msg.family ?? 'ipv4');
      const family = msg.family ?? 'ipv4';
      for (const w of msg.withdrawn) if (adjIn.delete(prefixKey(w))) this.flap(n, family, w);
      for (const p of msg.paths) {
        // Our own AS in the path: the route has been here before.
        const looped = p.confed?.includes(this.as) || (this.confederation !== undefined && this.external(n) && !this.confederate(n) && p.asPath.includes(this.confederation)) ? true : this.external(n) ? p.asPath.filter((x) => x === this.as).length > (this.settings(n, msg.family ?? 'ipv4').allowAsIn ?? 0) : p.originatorId === this.routerId || p.clusterList?.includes(this.cluster);
        if (looped) adjIn.delete(prefixKey(p));
        else adjIn.set(prefixKey(p), n.localAs && !n.localAs.noPrepend ? { ...p, asPath: [n.localAs.as, ...p.asPath] } : p);
      }
      if (this.tooMany(n, family, adjIn.size)) return;
      this.dirty = true;
    }
  }

  /** `maximum-prefix`: a warning at the threshold; over the limit the session closes. */
  private tooMany(n: BgpNeighbor, family: BgpFamily, count: number): boolean {
    const max = this.settings(n, family).maxPrefix;
    if (!max) return false;
    if (count > (max.limit * max.threshold) / 100) this.complain(n, 'maxpfx', `%BGP-4-MAXPFX: Number of prefixes received from ${n.address} (afi ${family === 'ipv6' ? 1 : 0}) reaches ${count}, max ${max.limit}`);
    if (count <= max.limit) return false;
    this.complain(n, 'maxpfxexceed', `%BGP-3-MAXPFXEXCEED: Number of prefixes received from ${n.address} (afi ${family === 'ipv6' ? 1 : 0}): ${count} exceeds limit ${max.limit}`);
    if (max.warn) return false;
    this.send(n, { type: 'notification', code: '6/1 (Maximum Number of Prefixes Reached) 7 bytes' });
    this.down(n, 'Peer over prefix limit');
    n.overLimit = max.restart === undefined ? Infinity : this.host.clock + max.restart * 60_000;
    return true;
  }

  private complain(n: BgpNeighbor, key: string, text: string): void {
    if (n.complained?.has(key)) return;
    (n.complained ??= new Set()).add(key);
    this.host.log.push(text);
  }

  private up(n: BgpNeighbor): void {
    this.setState(n, 'Established');
    n.established++;
    n.tries = 0;
    n.complained = undefined;
    for (const f of [n, ...n.families.values()]) {
      f.adjIn.clear();
      f.adjOut.clear();
    }
    this.host.log.push(`%BGP-5-ADJCHANGE: neighbor ${n.address} Up`);
  }

  private down(n: BgpNeighbor, reason: string): void {
    if (n.state === 'Established') {
      n.dropped++;
      n.lastReset = `${reason}`;
      this.host.log.push(`%BGP-5-ADJCHANGE: neighbor ${n.address} Down ${reason}`);
    }
    this.release(n);
    for (const [family, f] of [['ipv4', n] as const, ...n.families]) {
      for (const p of f.adjIn.values()) this.flap(n, family, p);
      f.adjIn.clear();
      f.adjOut.clear();
    }
    this.setState(n, 'Idle');
    this.dirty = true;
    if (n.dynamic) this.neighbors.delete(n.address);
  }

  /** BFD lost the neighbor: the session does not wait for its hold time. */
  bfdDown(address: Ipv4Address): void {
    const n = this.neighbors.get(address);
    if (n?.fallOver === 'bfd' && n.state === 'Established') this.down(n, 'BFD adjacency down');
  }

  /** `clear ip bgp`, `neighbor ... shutdown`, or a change that needs a new session. */
  resetNeighbor(n: BgpNeighbor, reason: string): void {
    if (n.state === 'Established') this.send(n, { type: 'notification', code: '6/4 (Administrative Reset) 0 bytes' });
    this.down(n, reason);
    n.complained = undefined;
    n.overLimit = undefined;
  }

  removeNeighbor(address: Ipv4Address): void {
    const n = this.neighbors.get(address);
    if (!n) return;
    this.resetNeighbor(n, 'Neighbor deleted');
    this.neighbors.delete(address);
  }

  reset(reason = 'User reset'): void {
    for (const n of this.neighbors.values()) this.resetNeighbor(n, reason);
  }

  settle(): boolean {
    for (const n of this.neighbors.values()) {
      if (n.state !== 'Established') continue;
      const silent = this.round - n.heardInRound;
      if (silent >= Math.max(2, Math.min(HOLD_ROUNDS, Math.ceil((HOLD_ROUNDS * (n.hold ?? 180)) / 180)))) {
        this.host.log.push(`%BGP-3-NOTIFICATION: sent to neighbor ${n.address} 4/0 (hold time expired) 0 bytes`);
        this.down(n, 'BGP Notification sent');
      } else if (silent > 0) this.dirty = true;
    }
    for (const t of this.families) t.recompute();
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  config(): string[] {
    const out = [`router bgp ${this.as}`];
    if (this.configuredRouterId) out.push(` bgp router-id ${this.configuredRouterId}`);
    if (this.clusterId) out.push(` bgp cluster-id ${this.clusterId}`);
    out.push(' bgp log-neighbor-changes');
    if (this.confederation !== undefined) out.push(` bgp confederation identifier ${this.confederation}`);
    if (this.confedPeers.size) out.push(` bgp confederation peers ${[...this.confedPeers].join(' ')}`);
    if (this.alwaysCompareMed) out.push(' bgp always-compare-med');
    for (const b of this.bestpath) out.push(` bgp bestpath ${b}`);
    if (this.dampening) out.push(` bgp dampening${this.dampening.halfLife === 15 && this.dampening.reuse === 750 && this.dampening.suppress === 2000 && this.dampening.max === 60 ? '' : ` ${this.dampening.halfLife} ${this.dampening.reuse} ${this.dampening.suppress} ${this.dampening.max}`}`);
    if (this.listenLimit !== 100) out.push(` bgp listen limit ${this.listenLimit}`);
    if (this.timers.keepalive !== 60 || this.timers.hold !== 180) out.push(` timers bgp ${this.timers.keepalive} ${this.timers.hold}`);
    if (!this.ipv4Default) out.push(' no bgp default ipv4-unicast');
    if (this.defaultLocalPref !== 100) out.push(` bgp default local-preference ${this.defaultLocalPref}`);
    out.push(...this.familyLines(this));
    for (const g of this.groups.values()) out.push(` neighbor ${g.address} peer-group`, ...this.sessionLines(g), ...this.peerLines(g, 'ipv4'));
    for (const l of this.listen) out.push(` bgp listen range ${l.network}/${l.prefix} peer-group ${l.group}`);
    for (const n of this.neighbors.values()) if (!n.dynamic) out.push(...this.sessionLines(n), ...this.peerLines(n, 'ipv4'));
    out.push(...this.limitLines(this));
    const odd = [...this.neighbors.values()].filter((n) => !n.dynamic && n.remoteAs !== undefined && n.active !== (this.ipv4Default && !n.address.includes(':')));
    if (odd.length) out.push(' !', ' address-family ipv4', ...odd.map((n) => `  ${n.active ? '' : 'no '}neighbor ${n.address} activate`), ' exit-address-family');
    for (const t of this.others.values()) {
      const peers = [...this.groups.values(), ...this.neighbors.values()].filter((n) => !n.dynamic && n.families.has(t.family_));
      const lines = [
        ...this.familyLines(t),
        ...peers.flatMap((n) => [...(Object.hasOwn(this.settings(n, t.family_), 'active') && this.settings(n, t.family_).active ? [` neighbor ${n.address} activate`] : []), ...this.peerLines(n, t.family_)]),
        ...this.limitLines(t),
      ];
      out.push(' !', ` address-family ${t.family_}`, ...lines.map((l) => ` ${l}`), ' exit-address-family');
    }
    return [...out, '!'];
  }

  private familyLines(t: BgpTable): string[] {
    const net = (n: { network: string; prefix: number }) => (t.family_ === 'ipv6' ? `${n.network}/${n.prefix}` : undefined);
    return [
      ...t.networks.map((n) => ` network ${net(n) ?? `${n.network}${n.prefix === classfulPrefix(n.network) ? '' : ` mask ${maskOf(n.prefix)}`}`}${n.map !== undefined ? ` route-map ${n.map}` : ''}${n.backdoor ? ' backdoor' : ''}`),
      ...t.aggregates.map((a) => ` aggregate-address ${net(a) ?? `${a.network} ${maskOf(a.prefix)}`}${a.asSet ? ' as-set' : ''}${a.summaryOnly ? ' summary-only' : ''}${a.suppressMap !== undefined ? ` suppress-map ${a.suppressMap}` : ''}${a.attributeMap !== undefined ? ` attribute-map ${a.attributeMap}` : ''}`),
      ...[...t.redistribute.values()].map(redistributionConfig),
      ...(t.defaultInformation ? [' default-information originate'] : []),
    ];
  }

  private limitLines(t: BgpTable): string[] {
    const { external, internal, local } = t.distance;
    return [
      ...(t.maximumPaths !== 1 ? [` maximum-paths ${t.maximumPaths}`] : []),
      ...(t.maximumPathsIbgp !== 1 ? [` maximum-paths ibgp ${t.maximumPathsIbgp}`] : []),
      ...(external !== 20 || internal !== 200 || local !== 200 ? [` distance bgp ${external} ${internal} ${local}`] : []),
    ];
  }

  /** Only what was typed for this neighbor or group itself, not what it inherits. */
  private sessionLines(n: BgpNeighbor): string[] {
    const own = <K extends keyof BgpNeighbor>(key: K, text: (v: NonNullable<BgpNeighbor[K]>) => string) => (Object.hasOwn(n, key) && n[key] ? [` neighbor ${n.address} ${text(n[key]!)}`] : []);
    return [
      ...own('remoteAs', (v) => `remote-as ${v}`),
      ...own('group', (v) => `peer-group ${v}`),
      ...own('description', (v) => `description ${v}`),
      ...own('password', (v) => `password ${v}`),
      ...own('shutdown', () => 'shutdown'),
      ...own('multihop', (v) => `ebgp-multihop ${v}`),
      ...own('updateSource', (v) => `update-source ${v}`),
      ...own('timers', (v) => `timers ${v.keepalive} ${v.hold}`),
      ...own('localAs', (v) => `local-as ${v.as}${v.noPrepend ? ' no-prepend' : ''}${v.replace ? ' replace-as' : ''}`),
      ...own('ttlHops', (v) => `ttl-security hops ${v}`),
      ...own('noConnectedCheck', () => 'disable-connected-check'),
      ...own('fallOver', (v) => `fall-over${v === 'bfd' ? ' bfd' : ''}`),
      ...own('passive', () => 'transport connection-mode passive'),
    ];
  }

  private peerLines(n: BgpNeighbor, family: BgpFamily): string[] {
    const f = this.settings(n, family);
    const own = (key: keyof PeerFamily) => Object.hasOwn(f, key) && f[key] !== undefined && f[key] !== false;
    return [
      ...(own('client') ? ['route-reflector-client'] : []),
      ...(own('nextHopSelf') ? ['next-hop-self'] : []),
      ...(own('asOverride') ? ['as-override'] : []),
      ...(own('allowAsIn') ? [`allowas-in${f.allowAsIn === 3 ? '' : ` ${f.allowAsIn}`}`] : []),
      ...(own('sendCommunity') ? [family.startsWith('vpn') ? 'send-community extended' : 'send-community'] : []),
      ...(own('defaultOriginate') ? [`default-originate${f.defaultMap !== undefined ? ` route-map ${f.defaultMap}` : ''}`] : []),
      ...(own('nextHopUnchanged') ? ['next-hop-unchanged'] : []),
      ...(own('removePrivate') ? [`remove-private-as${f.removePrivate === 'plain' ? '' : f.removePrivate === 'all' ? ' all' : ' all replace-as'}`] : []),
      ...(own('softIn') ? ['soft-reconfiguration inbound'] : []),
      ...(own('maxPrefix') ? [`maximum-prefix ${f.maxPrefix!.limit}${f.maxPrefix!.threshold === 75 ? '' : ` ${f.maxPrefix!.threshold}`}${f.maxPrefix!.warn ? ' warning-only' : f.maxPrefix!.restart ? ` restart ${f.maxPrefix!.restart}` : ''}`] : []),
      ...(['prefix-list', 'filter-list', 'distribute-list'] as const).flatMap((word, k) => (['In', 'Out'] as const).flatMap((dir) => (own(`${(['prefix', 'path', 'acl'] as const)[k]!}${dir}`) ? [`${word} ${f[`${(['prefix', 'path', 'acl'] as const)[k]!}${dir}`]} ${dir.toLowerCase()}`] : []))),
      ...(own('conditional') ? [`advertise-map ${f.conditional!.map} ${f.conditional!.exists ? 'exist-map' : 'non-exist-map'} ${f.conditional!.when}`] : []),
      ...(own('weight') ? [`weight ${f.weight}`] : []),
      ...(own('mapIn') ? [`route-map ${f.mapIn} in`] : []),
      ...(own('mapOut') ? [`route-map ${f.mapOut} out`] : []),
    ].map((l) => ` neighbor ${n.address} ${l}`);
  }
}

/** Any family but IPv4 unicast. */
class FamilyTable extends BgpTable {
  constructor(
    readonly proc: BgpProcess,
    readonly family_: BgpFamily,
  ) {
    super();
  }
}

