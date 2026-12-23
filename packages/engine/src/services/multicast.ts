import { compareIp, ipToInt, sameSubnet, type Ipv4Address } from '../core/addressing';
import { formatIpv6, ipv6InPrefix, ipv6Network, parseIpv6 } from '../core/ipv6';
import { netsOf } from '../ipv6/view';
import type { AutoRpMessage, IgmpMessage, IpPacket, PimEntry, PimMessage, PimRp, UdpPacket } from '../core/frames';
import { isPointToPoint, type Interface } from '../devices/device';
import type { Resolved } from '../devices/ip-device';
import { packetBytes } from './qos';
import { ALL_HOSTS, ALL_PIM, ALL_PIM6, isLinkGroup } from './igmp';

/**
 * Multicast routing: IGMP towards the hosts and PIM between routers, in sparse mode (with a
 * rendezvous point, found by configuration or a bootstrap router), source-specific and dense mode.
 * State is kept alive in rounds, like every protocol here: what is not repeated for a few rounds goes.
 */

const HOLD_ROUNDS = 3;
const ENTRY_MS = 210_000;
const REGISTER_SUPPRESS_MS = 60_000;
const DENSE_PRUNE_MS = 180_000;
const ASSERT_MS = 180_000;
/** Membership times shown by `show ip igmp groups`. */
export const MEMBER_MS = 180_000;
export const HELLO_HOLD_MS = 105_000;

export type PimMode = 'sparse' | 'dense' | 'sparse-dense';

export interface PimNeighbor {
  address: Ipv4Address;
  priority: number;
  round: number;
  since: number;
  last: number;
  /** Its other addresses: routes may name one of them (IPv6, where PIM speaks from the link-local one). */
  addresses?: Ipv4Address[];
}

export interface Member {
  reporter: Ipv4Address;
  since: number;
  last: number;
  round: number;
  version: number;
  /** Any sender. Without it, only `sources`. */
  any: boolean;
  sources: Map<Ipv4Address, number>;
}

export interface Rpf {
  iface: Interface;
  neighbor?: Ipv4Address;
  /** The address is on the interface's own network. */
  connected: boolean;
  ad: number;
  metric: number;
  via: string;
}

export interface MrouteEntry {
  group: Ipv4Address;
  source?: Ipv4Address;
  since: number;
  /** Neighbors that asked for it, by interface, with the round of their last join. */
  joins: Map<Interface, Map<Ipv4Address, number>>;
  /** Neighbors that do not want this source from the shared tree (sparse), or at all (dense), and until when. */
  prunes: Map<Interface, Map<Ipv4Address, { round: number; until: number }>>;
  lastData?: number;
  /** We are the rendezvous point, and the source told us itself, by registering or as a neighbor. */
  registered?: number;
  /** Data comes by the shortest path from the source. */
  spt: boolean;
  dense: boolean;
  registering: boolean;
  registerStop?: number;
  /** Interfaces where another router forwards, or where we won. */
  asserts: Map<Interface, { winner: Ipv4Address; until: number; mine: boolean }>;
  /** Dense: we told the router upstream to stop. */
  prunedAt?: number;
  packets: number;
  bytes: number;
  rpfFailed: number;
}

export interface StaticMroute {
  network: Ipv4Address;
  prefix: number;
  neighbor?: Ipv4Address;
  iface?: string;
  distance: number;
}

export interface MulticastHost {
  readonly interfaces: Interface[];
  now(): number;
  log(line: string): void;
  debug(what: 'ip pim' | 'ip igmp', line: string): void;
  lookup(ip: Ipv4Address): Pick<Resolved, 'iface' | 'arpTarget'> & { route: { ad?: number; metric?: number } } | undefined;
  /** The address we speak from towards another router. */
  speak(to: Ipv4Address, i: Interface): Ipv4Address;
  owns(ip: Ipv4Address): boolean;
  findIface(name: string): Interface | undefined;
  /** Whether a standard access list permits a group; undefined when there is no such list. */
  aclGroup(name: string, group: Ipv4Address, source?: Ipv4Address): boolean | undefined;
  /** The prefixes a standard access list permits. */
  aclPrefixes(name: string): { network: Ipv4Address; prefix: number }[];
  /** Out of one interface, to the group's address on the link. */
  emit(i: Interface, p: IpPacket): void;
  /** Routed like any packet of ours. */
  route(p: IpPacket): void;
  /** A stream leaves by an interface, past its access list and policy. */
  forward(i: Interface, p: IpPacket): void;
  /** For the router itself, which joined the group. */
  deliver(i: Interface, p: IpPacket): void;
  schedule(ms: number, label: string, run: () => void): void;
  /** MSDP: the sources other rendezvous points tell of, and that one of ours is new. */
  told(group: Ipv4Address): Ipv4Address[];
  tell(): void;
  /** Whether there are MSDP peers at all. */
  msdpOn(): boolean;
}

const AUTORP_ANNOUNCE = '224.0.1.39';
const AUTORP_DISCOVERY = '224.0.1.40';
const keyOf = (group: Ipv4Address, source?: Ipv4Address) => `${source ?? '*'}|${group}`;

/** RFC 5059: which of several equal rendezvous points serves a group. */
function rpHash(group: Ipv4Address, length: number, rp: Ipv4Address): bigint {
  if (group.includes(':')) {
    // An IPv6 address counts as its four words folded into one.
    const fold = (n: bigint) => [0n, 32n, 64n, 96n].reduce((x, by) => x ^ ((n >> by) & 0xffffffffn), 0n);
    const [g, c] = [fold(parseIpv6(ipv6Network(group, length))), fold(parseIpv6(rp))];
    return (1103515245n * ((1103515245n * g + 12345n) ^ c) + 12345n) % 2n ** 31n;
  }
  const mask = length === 0 ? 0n : (0xffffffffn << BigInt(32 - length)) & 0xffffffffn;
  const [g, c] = [BigInt(ipToInt(group)) & mask, BigInt(ipToInt(rp))];
  return (1103515245n * ((1103515245n * g + 12345n) ^ c) + 12345n) % 2n ** 31n;
}

/** RFC 3956: a group FF7x: carries the address of its rendezvous point inside itself. */
export function embeddedRp(group: Ipv4Address): Ipv4Address | undefined {
  if (!/^ff7/.test(group)) return undefined;
  const n = parseIpv6(group);
  const length = (n >> 96n) & 0xffn;
  const id = (n >> 104n) & 0xfn;
  if (!id || length < 1n || length > 64n) return undefined;
  const prefix = (n >> 32n) & 0xffffffffffffffffn;
  return formatIpv6((((prefix >> (64n - length)) << (64n - length)) << 64n) | id);
}

export class Multicast {
  /** `ip multicast-routing`. */
  enabled = false;
  readonly staticRps: { rp: Ipv4Address; acl?: string; override: boolean }[] = [];
  /** `ip pim ssm default` or `range <acl>`. */
  ssm?: { acl?: string };
  /** `ip pim spt-threshold infinity`: stay on the shared tree. */
  sptInfinity = false;
  bsrCandidate?: { iface: string; hash: number; priority: number };
  readonly rpCandidates: { iface: string; acl?: string; priority: number }[] = [];
  /** `ip pim send-rp-announce`: we offer to be the rendezvous point. */
  readonly announces: { iface: string; scope: number; acl?: string }[] = [];
  /** `ip pim send-rp-discovery`: we are a mapping agent. */
  discovery?: { iface?: string; scope: number };
  /** `ip pim autorp listener`: Auto-RP is flooded on sparse interfaces too. */
  autorpListener = false;
  readonly mroutes: StaticMroute[] = [];

  readonly neighbors = new Map<Interface, Map<Ipv4Address, PimNeighbor>>();
  readonly members = new Map<Interface, Map<Ipv4Address, Member>>();
  readonly queriers = new Map<Interface, { ip: Ipv4Address; round: number }>();
  readonly entries = new Map<string, MrouteEntry>();
  bsr?: { address: Ipv4Address; priority: number; hash: number; round: number; since: number; rps: PimRp[]; mine: boolean };
  /** What candidate RPs told us, while we are the BSR. */
  private readonly offers = new Map<Ipv4Address, { rp: PimRp; round: number }>();
  /** What the mapping agent says, or what we say as the mapping agent. */
  autorp?: { agent: Ipv4Address; round: number; since: number; rps: PimRp[]; mine: boolean };
  /** What candidates announced, while we are a mapping agent. */
  private readonly announced = new Map<Ipv4Address, { rp: PimRp; round: number }>();
  private readonly drs = new Map<Interface, Ipv4Address>();
  /** What we asked of the routers upstream: `interface|neighbor`, then entry keys. */
  private asked = new Map<string, { i: Interface; to: Ipv4Address; joins: Map<string, PimEntry>; prunes: Map<string, PimEntry> }>();
  private round = 0;
  private updating = false;

  /** `no ipv6 pim rp embedded`. */
  embedded = true;

  /** With `six`, all of this for IPv6: MLD in place of IGMP, and PIM between link-local addresses. */
  constructor(private readonly host: MulticastHost, readonly six = false) {}

  private get allPim(): Ipv4Address {
    return this.six ? ALL_PIM6 : ALL_PIM;
  }

  private get allHosts(): Ipv4Address {
    return this.six ? 'ff02::1' : ALL_HOSTS;
  }

  private get allGroups(): { network: Ipv4Address; prefix: number } {
    return this.six ? { network: 'ff00::', prefix: 8 } : { network: '224.0.0.0', prefix: 4 };
  }

  private within6(ip: Ipv4Address, network: Ipv4Address, prefix: number): boolean {
    return this.six ? ipv6InPrefix(ip, network, prefix) : sameSubnet(ip, network, prefix);
  }

  /** The address a candidate offers: of an interface, or (IPv6) one written out. */
  private candidate(name: string): Ipv4Address | undefined {
    if (name.includes(':')) return this.links.some((i) => netsOf(i).some((n) => n.address === name)) ? name : undefined;
    const i = this.host.findIface(name);
    return i?.isUp && i.pim ? i.ip?.address : undefined;
  }

  // ---------------------------------------------------------------- who is on the links

  /** Interfaces PIM runs on. */
  get links(): Interface[] {
    return this.host.interfaces.filter((i) => i.pim && i.ip && i.isUp);
  }

  neighborsOn(i: Interface): PimNeighbor[] {
    return [...(this.neighbors.get(i)?.values() ?? [])];
  }

  /** The designated router: it speaks for the hosts of a link. */
  dr(i: Interface): Ipv4Address {
    const all = [{ address: i.ip!.address, priority: i.pim?.priority ?? 1 }, ...this.neighborsOn(i)];
    return all.sort((a, b) => b.priority - a.priority || compareIp(b.address, a.address))[0]!.address;
  }

  isDr(i: Interface): boolean {
    return this.dr(i) === i.ip?.address;
  }

  querier(i: Interface): Ipv4Address {
    const other = this.queriers.get(i);
    return other && this.round - other.round <= HOLD_ROUNDS && compareIp(other.ip, i.ip!.address) < 0 ? other.ip : i.ip!.address;
  }

  igmpVersion(i: Interface): number {
    return i.igmp?.version ?? (this.six ? 3 : 2);
  }

  // ---------------------------------------------------------------- groups and their rendezvous points

  isSsm(group: Ipv4Address): boolean {
    if (this.six && this.ssm?.acl === undefined) return /^ff3.:0{0,4}:/.test(group);
    if (!this.ssm) return false;
    return this.ssm.acl === undefined ? group.startsWith('232.') : (this.host.aclGroup(this.ssm.acl, group) ?? false);
  }

  /** Every mapping that covers a group, best first. */
  rpMappings(group: Ipv4Address): { rp: Ipv4Address; how: 'static' | 'autorp' | 'bsr' | 'embedded' }[] {
    if (this.isSsm(group)) return [];
    const statics = this.staticRps.filter((r) => r.acl === undefined || (this.host.aclGroup(r.acl, group) ?? false));
    const { bsr } = this;
    const learned = (bsr?.rps ?? [])
      .flatMap((rp) => rp.groups.filter((g) => this.within6(group, g.network, g.prefix)).map((g) => ({ rp, prefix: g.prefix })))
      .sort((a, b) => b.prefix - a.prefix || a.rp.priority - b.rp.priority || Number(rpHash(group, bsr!.hash, b.rp.address) - rpHash(group, bsr!.hash, a.rp.address)) || compareIp(b.rp.address, a.rp.address));
    const told = (this.autorp?.rps ?? [])
      .flatMap((rp) => rp.groups.filter((g) => this.within6(group, g.network, g.prefix)).map((g) => ({ rp, prefix: g.prefix })))
      .sort((a, b) => b.prefix - a.prefix || compareIp(b.rp.address, a.rp.address));
    const inside = this.six && this.embedded ? embeddedRp(group) : undefined;
    return [
      ...(inside === undefined ? [] : [{ rp: inside, how: 'embedded' as const }]),
      ...statics.filter((r) => r.override).map((r) => ({ rp: r.rp, how: 'static' as const })),
      ...told.map((r) => ({ rp: r.rp.address, how: 'autorp' as const })),
      ...learned.map((r) => ({ rp: r.rp.address, how: 'bsr' as const })),
      ...statics.filter((r) => !r.override).map((r) => ({ rp: r.rp, how: 'static' as const })),
    ];
  }

  rp(group: Ipv4Address): Ipv4Address | undefined {
    return this.rpMappings(group)[0]?.rp;
  }

  isRp(group: Ipv4Address): boolean {
    const rp = this.rp(group);
    return rp !== undefined && this.host.owns(rp);
  }

  private isDense(group: Ipv4Address, on: Interface): boolean {
    return !this.isSsm(group) && (on.pim?.mode === 'dense' || (on.pim?.mode === 'sparse-dense' && this.rp(group) === undefined));
  }

  // ---------------------------------------------------------------- the way back

  /** Where packets from an address should come in: a static mroute, or the unicast route. */
  rpf(ip: Ipv4Address): Rpf | undefined {
    const fixed = this.mroutes.filter((m) => this.within6(ip, m.network, m.prefix)).sort((a, b) => b.prefix - a.prefix || a.distance - b.distance)[0];
    if (fixed) {
      const iface = fixed.iface ? this.host.findIface(fixed.iface) : this.host.lookup(fixed.neighbor!)?.iface;
      if (iface?.isUp) return { iface, neighbor: fixed.neighbor ?? this.neighborsOn(iface)[0]?.address, connected: false, ad: fixed.distance, metric: 0, via: 'static mroute' };
    }
    const path = this.host.lookup(ip);
    if (!path) return undefined;
    const { iface, route } = path;
    const connected = this.six ? netsOf(iface).some((n) => ipv6InPrefix(ip, n.address, n.prefix)) : Boolean(iface.ip && sameSubnet(ip, iface.ip.address, iface.ip.prefix));
    return { iface, neighbor: connected ? ip : isPointToPoint(iface) ? (this.neighborsOn(iface)[0]?.address ?? path.arpTarget) : path.arpTarget, connected, ad: route.ad ?? 0, metric: route.metric ?? 0, via: 'unicast' };
  }

  /** The router to ask, if it speaks PIM. An assert may have named another one. */
  private upstream(ip: Ipv4Address, e?: MrouteEntry): { i: Interface; to: Ipv4Address } | undefined {
    const r = this.rpf(ip);
    if (!r?.neighbor || !r.iface.pim) return undefined;
    const won = e?.asserts.get(r.iface);
    const to = won && !won.mine && won.until > this.host.now() ? won.winner : r.neighbor;
    const near = this.neighborsOn(r.iface).find((n) => n.address === to || n.addresses?.includes(to));
    return near && { i: r.iface, to: near.address };
  }

  // ---------------------------------------------------------------- who wants what

  private entry(group: Ipv4Address, source?: Ipv4Address): MrouteEntry {
    const key = keyOf(group, source);
    let e = this.entries.get(key);
    if (!e) this.entries.set(key, (e = { group, ...(source !== undefined ? { source } : {}), since: this.host.now(), joins: new Map(), prunes: new Map(), spt: false, dense: false, registering: false, asserts: new Map(), packets: 0, bytes: 0, rpfFailed: 0 }));
    return e;
  }

  find(group: Ipv4Address, source?: Ipv4Address): MrouteEntry | undefined {
    return this.entries.get(keyOf(group, source));
  }

  /** Whether hosts on a link want a group: from anybody, or from one source. Configured members count too. */
  private wanted(i: Interface, group: Ipv4Address, source?: Ipv4Address): boolean {
    if (!this.within(i, group)) return false;
    const ssm = this.isSsm(group);
    const m = this.members.get(i)?.get(group);
    if (source === undefined) return !ssm && (Boolean(m?.any) || Boolean(i.igmp?.statics?.includes(group)) || Boolean(i.igmp?.joins?.some((j) => j.group === group && j.source === undefined)));
    return Boolean(m?.sources.has(source)) || Boolean(i.igmp?.joins?.some((j) => j.group === group && j.source === source));
  }

  /** `ip multicast boundary <acl>`. */
  private within(i: Interface, group: Ipv4Address): boolean {
    return i.pim?.boundary === undefined || (this.host.aclGroup(i.pim.boundary, group) ?? true);
  }

  /** The interfaces a tree itself was asked for on. */
  private own(group: Ipv4Address, source?: Ipv4Address): Set<Interface> {
    const e = this.find(group, source);
    const out = new Set<Interface>();
    for (const i of this.links) {
      const speaks = this.isDr(i) || Boolean(e?.asserts.get(i)?.mine);
      if (((e?.joins.get(i)?.size ?? 0) > 0 && this.within(i, group)) || (speaks && this.wanted(i, group, source))) out.add(i);
    }
    return out;
  }

  /** Everywhere a packet of a source goes: its own tree, and the shared one except where that was pruned. */
  outgoing(e: MrouteEntry): Set<Interface> {
    const now = this.host.now();
    const lost = (i: Interface) => {
      const a = e.asserts.get(i);
      return a !== undefined && !a.mine && a.until > now;
    };
    if (e.dense) {
      const from = this.rpf(e.source!)?.iface;
      return new Set(this.links.filter((i) => {
        if (i === from || lost(i) || !this.within(i, e.group)) return false;
        if (this.wanted(i, e.group) || this.wanted(i, e.group, e.source)) return true;
        const off = e.prunes.get(i);
        return i.pim!.mode !== 'sparse' && this.neighborsOn(i).some((n) => !((off?.get(n.address)?.until ?? 0) > now));
      }));
    }
    const out = this.own(e.group, e.source);
    if (e.source === undefined) {
      const rp = this.rp(e.group);
      const from = rp === undefined || this.host.owns(rp) ? undefined : this.rpf(rp)?.iface;
      if (from) out.delete(from);
      return out;
    }
    if (!this.isSsm(e.group)) {
      const star = this.find(e.group);
      for (const i of this.own(e.group)) {
        const off = e.prunes.get(i);
        const others = [...(star?.joins.get(i)?.keys() ?? [])].some((n) => !off?.has(n));
        if (others || ((this.isDr(i) || e.asserts.get(i)?.mine) && this.wanted(i, e.group))) out.add(i);
      }
    }
    const from = this.rpf(e.source)?.iface;
    if (from) out.delete(from);
    for (const i of [...out]) if (lost(i)) out.delete(i);
    return out;
  }

  private active(e: MrouteEntry): boolean {
    return (e.lastData !== undefined && this.host.now() - e.lastData < ENTRY_MS) || this.foreign(e);
  }

  /** A source another rendezvous point told us of (MSDP), while somebody here wants its group. */
  foreign(e: MrouteEntry): boolean {
    return e.source !== undefined && this.isRp(e.group) && this.host.told(e.group).includes(e.source) && this.find(e.group) !== undefined;
  }

  /** Sources we answer for as the rendezvous point: what MSDP tells the others. */
  get ownSources(): MrouteEntry[] {
    const now = this.host.now();
    return [...this.entries.values()].filter((e) => e.source !== undefined && !e.dense && e.registered !== undefined && now - e.registered < ENTRY_MS && this.isRp(e.group));
  }

  private heardFrom(e: MrouteEntry): void {
    const fresh = e.registered === undefined || this.host.now() - e.registered >= ENTRY_MS;
    e.registered = this.host.now();
    if (fresh) this.host.tell();
  }

  /** Whether hosts of ours listen to a group from anybody. */
  private lastHop(group: Ipv4Address): boolean {
    return this.links.some((i) => this.isDr(i) && this.wanted(i, group));
  }

  /** The joins and prunes that should stand upstream now. */
  private wishes(): typeof this.asked {
    const out: typeof this.asked = new Map();
    const at = (u: { i: Interface; to: Ipv4Address }) => {
      const key = `${u.i.name}|${u.to}`;
      let x = out.get(key);
      if (!x) out.set(key, (x = { ...u, joins: new Map(), prunes: new Map() }));
      return x;
    };
    if (!this.enabled) return out;
    for (const [key, e] of this.entries) {
      if (e.source !== undefined || this.isSsm(e.group)) continue;
      const rp = this.rp(e.group);
      if (rp === undefined || this.host.owns(rp) || !this.outgoing(e).size) continue;
      const u = this.upstream(rp);
      if (!u) continue;
      const tree = at(u);
      tree.joins.set(key, { group: e.group });
      for (const [k, s] of this.entries) {
        if (s.group !== e.group || s.source === undefined || s.dense) continue;
        const direct = this.upstream(s.source, s);
        const elsewhere = s.spt && !(direct?.i === u.i && direct.to === u.to);
        const nobody = s.prunes.size > 0 && ![...this.outgoing(s)].length;
        if (elsewhere || nobody) tree.prunes.set(`${k}|rpt`, { group: s.group, source: s.source, rpt: true });
      }
    }
    for (const [key, e] of this.entries) {
      if (e.source === undefined || e.dense || this.rpf(e.source)?.connected) continue;
      const direct = this.own(e.group, e.source).size > 0;
      const follow = this.active(e) && this.outgoing(e).size > 0 && (this.isRp(e.group) || e.spt || (!this.sptInfinity && this.lastHop(e.group)));
      if (!direct && !(follow && !this.isSsm(e.group))) continue;
      const u = this.upstream(e.source, e);
      if (u) at(u).joins.set(key, { group: e.group, source: e.source });
    }
    return out;
  }

  private joinPrune(i: Interface, to: Ipv4Address, joins: PimEntry[], prunes: PimEntry[]): void {
    if (!joins.length && !prunes.length) return;
    this.pim(i, { type: 'join-prune', upstream: to, joins, prunes });
    const text = (e: PimEntry) => `(${e.source ?? '*'}, ${e.group})${e.rpt ? ' RPT' : ''}`;
    for (const e of joins) this.host.debug('ip pim', `PIM(0): Send join on ${i.name} to ${to} for ${text(e)}`);
    for (const e of prunes) this.host.debug('ip pim', `PIM(0): Send prune on ${i.name} to ${to} for ${text(e)}`);
  }

  private pim(i: Interface, pim: PimMessage): void {
    this.host.emit(i, { kind: 'pim', src: i.ip!.address, dst: this.allPim, ttl: 1, pim });
  }

  /** Brings the trees in line with who wants what, and tells the routers upstream what changed. */
  update(): boolean {
    if (this.updating) return false;
    this.updating = true;
    try {
      if (this.enabled) {
        for (const i of this.links) {
          const groups = new Set([...(this.members.get(i)?.keys() ?? []), ...(i.igmp?.statics ?? []), ...(i.igmp?.joins ?? []).map((j) => j.group)]);
          for (const g of groups) {
            if (this.isDr(i) && this.wanted(i, g)) this.entry(g);
            for (const s of new Set([...(this.members.get(i)?.get(g)?.sources.keys() ?? []), ...(i.igmp?.joins ?? []).flatMap((j) => (j.group === g && j.source !== undefined ? [j.source] : []))])) if (this.isDr(i) && this.wanted(i, g, s)) this.entry(g, s);
          }
        }
      }
      if (this.enabled) for (const e of [...this.entries.values()]) if (e.source === undefined && this.isRp(e.group) && this.outgoing(e).size) for (const s of this.host.told(e.group)) this.entry(e.group, s);
      const next = this.wishes();
      let changed = false;
      for (const [key, was] of this.asked) {
        const now = next.get(key);
        const [gone, back] = [[...was.joins].filter(([k]) => !now?.joins.has(k)), [...was.prunes].filter(([k]) => !now?.prunes.has(k))];
        if (!gone.length && !back.length) continue;
        changed = true;
        if (was.i.isUp && was.i.ip) this.joinPrune(was.i, was.to, back.map(([, e]) => e), gone.map(([, e]) => e));
      }
      for (const [key, now] of next) {
        const was = this.asked.get(key);
        const [joins, prunes] = [[...now.joins].filter(([k]) => !was?.joins.has(k)), [...now.prunes].filter(([k]) => !was?.prunes.has(k))];
        if (!joins.length && !prunes.length) continue;
        changed = true;
        this.joinPrune(now.i, now.to, joins.map(([, e]) => e), prunes.map(([, e]) => e));
      }
      this.asked = next;
      // Dense: somebody wants it again after we said stop.
      for (const e of this.entries.values()) {
        if (!e.dense || e.prunedAt === undefined || !this.outgoing(e).size) continue;
        e.prunedAt = undefined;
        const u = this.upstream(e.source!, e);
        if (u) this.pim(u.i, { type: 'graft', upstream: u.to, joins: [{ group: e.group, source: e.source! }] });
        changed = true;
      }
      return changed;
    } finally {
      this.updating = false;
    }
  }

  // ---------------------------------------------------------------- rounds

  tick(): void {
    this.round++;
    const links = this.links;
    for (const i of links) {
      if (!i.pim!.passive) this.pim(i, { type: 'hello', holdtime: HELLO_HOLD_MS / 1000, priority: i.pim!.priority ?? 1, ...(this.six ? { addresses: netsOf(i).map((n) => n.address) } : {}) });
      if (this.querier(i) === i.ip!.address && i.kind !== 'loopback') this.host.emit(i, { kind: 'igmp', src: i.ip!.address, dst: this.allHosts, ttl: 1, igmp: { type: 'query', version: this.igmpVersion(i), maxResp: 10 } });
    }
    if (!links.length) return;
    for (const a of this.asked.values()) this.joinPrune(a.i, a.to, [...a.joins.values()], [...a.prunes.values()]);
    this.tickBsr();
    this.tickAutoRp();
  }

  settle(): boolean {
    let changed = false;
    const live = new Set(this.links);
    const stale = (round: number) => this.round - round > HOLD_ROUNDS;
    for (const [i, all] of this.neighbors) {
      for (const n of all.values()) {
        if (live.has(i) && !stale(n.round)) continue;
        all.delete(n.address);
        changed = true;
        this.host.log(`%PIM-5-NBRCHG: ${this.six ? 'IPv6 ' : ''}neighbor ${n.address} DOWN on interface ${i.name} ${live.has(i) ? 'neighbor timed out' : 'interface down'}`);
      }
      if (!all.size) this.neighbors.delete(i);
    }
    for (const i of live) {
      const dr = this.dr(i);
      const was = this.drs.get(i);
      if (was === dr) continue;
      this.drs.set(i, dr);
      if (i.kind !== 'loopback') this.host.log(`%PIM-5-DRCHG: DR change from neighbor ${was ?? (this.six ? '::' : '0.0.0.0')} to ${dr} on interface ${i.name}`);
      changed = true;
    }
    for (const i of this.drs.keys()) if (!live.has(i)) this.drs.delete(i);
    for (const [i, groups] of this.members) {
      for (const [g, m] of groups) {
        for (const [s, r] of m.sources) if (stale(r)) m.sources.delete(s);
        if (live.has(i) && !stale(m.round) && (m.any || m.sources.size)) continue;
        groups.delete(g);
        changed = true;
      }
      if (!groups.size) this.members.delete(i);
    }
    const now = this.host.now();
    for (const [key, e] of this.entries) {
      for (const [i, who] of e.joins) {
        for (const [n, r] of who) if (!live.has(i) || stale(r) || !this.neighbors.get(i)?.has(n)) who.delete(n);
        if (!who.size) e.joins.delete(i);
      }
      for (const [i, who] of e.prunes) {
        for (const [n, x] of who) if (!live.has(i) || (e.dense ? x.until <= now : stale(x.round))) who.delete(n);
        if (!who.size) e.prunes.delete(i);
      }
      for (const [i, a] of e.asserts) if (!live.has(i) || a.until <= now) e.asserts.delete(i);
      const used = e.source === undefined ? this.enabled && !this.isSsm(e.group) && (this.own(e.group).size > 0 || [...this.entries.values()].some((s) => s.group === e.group && s.source !== undefined && this.active(s))) : this.enabled && (this.active(e) || this.own(e.group, e.source).size > 0 || e.prunes.size > 0);
      if (!used) {
        this.entries.delete(key);
        changed = true;
      } else if (e.source !== undefined && !this.active(e)) e.spt = false;
    }
    if (this.bsr && !this.bsr.mine && stale(this.bsr.round)) this.bsr = undefined;
    if (this.autorp && !this.autorp.mine && stale(this.autorp.round)) this.autorp = undefined;
    for (const [a, o] of this.announced) if (stale(o.round)) this.announced.delete(a);
    for (const [a, o] of this.offers) if (stale(o.round)) this.offers.delete(a);
    return this.update() || changed;
  }

  // ---------------------------------------------------------------- bootstrap router

  private better(a: { address: Ipv4Address; priority: number }, b: { address: Ipv4Address; priority: number }): boolean {
    return a.priority !== b.priority ? a.priority > b.priority : compareIp(a.address, b.address) > 0;
  }

  private tickBsr(): void {
    const c = this.bsrCandidate;
    const from = c && this.candidate(c.iface);
    if (c && from) {
      const me = { address: from, priority: c.priority };
      if (!this.bsr || (this.bsr.mine && this.bsr.address === me.address) || this.better(me, this.bsr)) this.bsr = { ...me, hash: c.hash, round: this.round, since: this.bsr?.mine ? this.bsr.since : this.host.now(), rps: this.bsr?.mine ? this.bsr.rps : [], mine: true };
    } else if (this.bsr?.mine) this.bsr = undefined;
    const { bsr } = this;
    if (!bsr) return;
    for (const x of this.rpCandidates) {
      const address = this.candidate(x.iface);
      if (!address) continue;
      const rp: PimRp = { address, priority: x.priority, groups: x.acl === undefined ? [this.allGroups] : this.host.aclPrefixes(x.acl) };
      if (bsr.mine) this.offers.set(rp.address, { rp, round: this.round });
      else this.host.route({ kind: 'pim', src: rp.address, dst: bsr.address, ttl: 255, pim: { type: 'rp-advertise', rp } });
    }
    if (!bsr.mine) return;
    bsr.rps = [...this.offers.values()].map((o) => o.rp).sort((a, b) => compareIp(a.address, b.address));
    for (const i of this.links) this.pim(i, { type: 'bootstrap', bsr: bsr.address, priority: bsr.priority, hash: bsr.hash, rps: bsr.rps });
  }

  private bootstrap(i: Interface, m: Extract<PimMessage, { type: 'bootstrap' }>): void {
    if (this.host.owns(m.bsr) || this.rpf(m.bsr)?.iface !== i) return;
    const heard = { address: m.bsr, priority: m.priority };
    if (this.bsr && this.bsr.address !== m.bsr && this.better(this.bsr, heard)) return;
    this.bsr = { ...heard, hash: m.hash, round: this.round, since: this.bsr?.address === m.bsr ? this.bsr.since : this.host.now(), rps: m.rps, mine: false };
    for (const o of this.links) if (o !== i) this.pim(o, m);
  }

  // ---------------------------------------------------------------- Auto-RP

  /** Auto-RP groups are flooded dense, so a sparse interface lets them by only with the listener. */
  private carriesAutoRp(i: Interface): boolean {
    return i.kind !== 'loopback' && i.pim !== undefined && (i.pim.mode !== 'sparse' || this.autorpListener);
  }

  private sendAutoRp(src: Ipv4Address, ttl: number, autorp: AutoRpMessage, except?: Interface): void {
    if (ttl < 1) return;
    const dst = autorp.type === 'announce' ? AUTORP_ANNOUNCE : AUTORP_DISCOVERY;
    for (const i of this.links) if (i !== except && this.carriesAutoRp(i) && this.within(i, dst)) this.host.emit(i, { kind: 'udp', src, dst, ttl, srcPort: 496, dstPort: 496, autorp });
  }

  private tickAutoRp(): void {
    if (this.six) return;
    for (const x of this.announces) {
      const i = this.host.findIface(x.iface);
      if (!i?.ip || !i.isUp || !i.pim) continue;
      const rp: PimRp = { address: i.ip.address, priority: 0, groups: x.acl === undefined ? [{ network: '224.0.0.0', prefix: 4 }] : this.host.aclPrefixes(x.acl) };
      if (this.discovery) this.announced.set(rp.address, { rp, round: this.round });
      this.sendAutoRp(rp.address, x.scope, { type: 'announce', rp });
    }
    const { discovery } = this;
    const from = discovery?.iface === undefined ? this.links.map((i) => i.ip!.address).sort(compareIp).at(-1) : this.host.findIface(discovery.iface)?.ip?.address;
    if (!discovery || from === undefined) {
      if (this.autorp?.mine) this.autorp = undefined;
      return;
    }
    // One rendezvous point per range: the highest address wins.
    const best = new Map<string, PimRp>();
    for (const { rp } of this.announced.values()) for (const g of rp.groups) {
      const key = `${g.network}/${g.prefix}`;
      const now = best.get(key);
      if (!now || compareIp(rp.address, now.address) > 0) best.set(key, { address: rp.address, priority: 0, groups: [g] });
    }
    const rps = [...best.values()];
    if (!this.autorp || this.autorp.mine || compareIp(from, this.autorp.agent) > 0) this.autorp = { agent: from, round: this.round, since: this.autorp?.mine ? this.autorp.since : this.host.now(), rps, mine: true };
    this.sendAutoRp(from, discovery.scope, { type: 'discovery', agent: from, rps });
  }

  receiveAutoRp(i: Interface, p: UdpPacket): void {
    const m = p.autorp;
    if (!m || !i.pim || !this.carriesAutoRp(i) || !this.within(i, p.dst) || this.host.owns(p.src) || this.rpf(p.src)?.iface !== i) return;
    if (m.type === 'announce') {
      if (this.discovery) this.announced.set(m.rp.address, { rp: m.rp, round: this.round });
    } else if (!this.autorp || this.autorp.agent === m.agent || compareIp(m.agent, this.autorp.agent) > 0) {
      this.autorp = { agent: m.agent, round: this.round, since: this.autorp?.agent === m.agent ? this.autorp.since : this.host.now(), rps: m.rps, mine: false };
    }
    if (this.enabled) this.sendAutoRp(p.src, p.ttl - 1, m, i);
  }

  // ---------------------------------------------------------------- IGMP from hosts

  igmp(i: Interface, from: Ipv4Address, m: IgmpMessage): void {
    if (!i.pim || !i.ip) return;
    if (m.type === 'query') {
      if (compareIp(from, i.ip.address) < 0) this.queriers.set(i, { ip: from, round: this.round });
      return;
    }
    const version = this.igmpVersion(i);
    if (m.version > version) return this.host.debug('ip igmp', `IGMP(0): Received v${m.version} Report from ${from} on ${i.name}, which speaks v${version}: ignored`);
    for (const r of m.type === 'leave' ? [{ group: m.group, mode: 'include' as const, sources: [] }] : m.records) {
      if (isLinkGroup(r.group)) continue;
      const groups = this.members.get(i) ?? new Map<Ipv4Address, Member>();
      const known = groups.get(r.group);
      if (r.mode === 'include' && !r.sources.length) {
        if (known) this.lastMember(i, r.group, known);
        this.host.debug('ip igmp', `IGMP(0): Received Leave from ${from} (${i.name}) for ${r.group}`);
        continue;
      }
      // A host that names no source cannot be served in the source-specific range.
      if (r.mode === 'exclude' && this.isSsm(r.group)) continue;
      if (i.igmp?.accessGroup !== undefined && !(this.host.aclGroup(i.igmp.accessGroup, r.group) ?? true)) continue;
      if (!known && i.igmp?.limit !== undefined && groups.size >= i.igmp.limit) continue;
      this.host.debug('ip igmp', `IGMP(0): Received v${m.version} Report from ${from} on ${i.name} for ${r.group}`);
      const now = this.host.now();
      const e: Member = known ?? { reporter: from, since: now, last: now, round: this.round, version: m.version, any: false, sources: new Map() };
      Object.assign(e, { reporter: from, last: now, round: this.round, version: m.version });
      if (r.mode === 'exclude') e.any = true;
      for (const s of r.sources) e.sources.set(s, this.round);
      groups.set(r.group, e);
      this.members.set(i, groups);
    }
    this.update();
  }

  /** Somebody left: ask whether anybody is still there, and wait a second. */
  private lastMember(i: Interface, group: Ipv4Address, m: Member): void {
    const at = this.host.now();
    if (this.querier(i) === i.ip!.address) this.host.emit(i, { kind: 'igmp', src: i.ip!.address, dst: group, ttl: 1, igmp: { type: 'query', version: this.igmpVersion(i), group, maxResp: 1 } });
    this.host.schedule(1000, 'igmp last member', () => {
      if (m.last > at || this.members.get(i)?.get(group) !== m) return;
      this.members.get(i)!.delete(group);
      this.update();
    });
  }

  // ---------------------------------------------------------------- PIM from routers

  receive(i: Interface, from: Ipv4Address, m: PimMessage): void {
    if (!i.pim || !i.ip) return;
    if (m.type === 'hello') {
      if (i.pim.passive) return;
      const all = this.neighbors.get(i) ?? new Map<Ipv4Address, PimNeighbor>();
      const known = all.get(from);
      if (known) Object.assign(known, { round: this.round, last: this.host.now(), priority: m.priority, addresses: m.addresses });
      else {
        all.set(from, { address: from, priority: m.priority, round: this.round, since: this.host.now(), last: this.host.now(), ...(m.addresses ? { addresses: m.addresses } : {}) });
        this.neighbors.set(i, all);
        this.host.log(`%PIM-5-NBRCHG: ${this.six ? 'IPv6 ' : ''}neighbor ${from} UP on interface ${i.name}`);
      }
      return;
    }
    if (m.type === 'bootstrap') return this.bootstrap(i, m);
    // PIM takes no orders from a router it did not meet.
    if (!this.enabled || !this.neighbors.get(i)?.has(from)) return;
    if (m.type === 'assert') return this.assert(i, from, m);
    if ((m.type !== 'join-prune' && m.type !== 'graft') || m.upstream !== i.ip.address) return;
    for (const j of m.joins) {
      this.host.debug('ip pim', `PIM(0): Received join from ${from} on ${i.name} for (${j.source ?? '*'}, ${j.group})${j.rpt ? ' RPT' : ''}`);
      if (j.rpt || m.type === 'graft') {
        this.find(j.group, j.source)?.prunes.get(i)?.delete(from);
        continue;
      }
      const e = this.entry(j.group, j.source);
      if (e.dense) {
        e.prunes.get(i)?.delete(from);
        continue;
      }
      (e.joins.get(i) ?? e.joins.set(i, new Map()).get(i)!).set(from, this.round);
      // A whole message says again which sources are not wanted by the shared tree: the others are.
      if (j.source === undefined) for (const s of this.entries.values()) if (s.group === j.group && s.source !== undefined && !s.dense && !m.prunes.some((x) => x.rpt && x.group === s.group && x.source === s.source)) s.prunes.get(i)?.delete(from);
    }
    for (const x of m.type === 'join-prune' ? m.prunes : []) {
      this.host.debug('ip pim', `PIM(0): Received prune from ${from} on ${i.name} for (${x.source ?? '*'}, ${x.group})${x.rpt ? ' RPT' : ''}`);
      const e = x.rpt ? this.entry(x.group, x.source) : this.find(x.group, x.source);
      if (!e) continue;
      if (x.rpt || e.dense) (e.prunes.get(i) ?? e.prunes.set(i, new Map()).get(i)!).set(from, { round: this.round, until: this.host.now() + DENSE_PRUNE_MS });
      else {
        e.joins.get(i)?.delete(from);
        if (!e.joins.get(i)?.size) e.joins.delete(i);
      }
    }
    this.update();
  }

  /** PIM sent to our own address: registers from the routers next to a source, and their answers. */
  unicast(from: Ipv4Address, to: Ipv4Address, m: PimMessage): void {
    if (m.type === 'rp-advertise') {
      if (this.bsr?.mine) this.offers.set(m.rp.address, { rp: m.rp, round: this.round });
      return;
    }
    if (m.type === 'register-stop') {
      const e = this.find(m.group, m.source);
      if (e) Object.assign(e, { registering: false, registerStop: this.host.now() + REGISTER_SUPPRESS_MS });
      return;
    }
    if (m.type !== 'register' || !this.enabled) return;
    const { source, group, inner } = m;
    const stop = () => this.host.route({ kind: 'pim', src: to, dst: from, ttl: 255, pim: { type: 'register-stop', source, group } });
    if (!this.isRp(group)) return stop();
    const e = this.entry(group, source);
    e.lastData = this.host.now();
    this.host.debug('ip pim', `PIM(0): Received v2 Register on ${this.rpf(from)?.iface.name ?? 'unknown'} from ${from} for ${source}, group ${group}`);
    this.heardFrom(e);
    const out = this.outgoing(e);
    if (inner && !e.spt) this.copy(e, out, inner);
    if (e.spt || !out.size) stop();
    this.update();
  }

  // ---------------------------------------------------------------- asserts: one router per link

  private rank(e: MrouteEntry): { rpt: boolean; ad: number; metric: number } {
    const rp = this.rp(e.group);
    const r = e.spt || e.dense || rp === undefined ? this.rpf(e.source!) : this.rpf(rp);
    return { rpt: !e.spt && !e.dense, ad: r?.connected ? 0 : (r?.ad ?? 255), metric: r?.connected ? 0 : (r?.metric ?? 0xffffffff) };
  }

  private assert(i: Interface, from: Ipv4Address, m: Extract<PimMessage, { type: 'assert' }>): void {
    const e = this.find(m.group, m.source);
    if (!e) return;
    const until = this.host.now() + ASSERT_MS;
    const forwards = this.outgoing(e).has(i);
    if (!forwards) {
      if (this.rpf(e.source!)?.iface === i) e.asserts.set(i, { winner: from, until, mine: false });
      this.update();
      return;
    }
    const mine = this.rank(e);
    const order = Number(mine.rpt) - Number(m.rpt) || mine.ad - m.ad || mine.metric - m.metric || compareIp(from, i.ip!.address);
    if (order < 0) {
      if (!e.asserts.get(i)?.mine) this.sendAssert(i, e);
    } else {
      e.asserts.set(i, { winner: from, until, mine: false });
      // Dense: the one that lost does not need the stream from the one that won either.
      if (e.dense && this.rpf(e.source!)?.iface !== i) this.pim(i, { type: 'join-prune', upstream: from, joins: [], prunes: [{ group: e.group, source: e.source! }] });
    }
    this.update();
  }

  private sendAssert(i: Interface, e: MrouteEntry): void {
    e.asserts.set(i, { winner: i.ip!.address, until: this.host.now() + ASSERT_MS, mine: true });
    this.pim(i, { type: 'assert', source: e.source!, group: e.group, ...this.rank(e) });
  }

  // ---------------------------------------------------------------- the streams themselves

  private copy(e: MrouteEntry, out: Iterable<Interface>, p: IpPacket): void {
    e.packets++;
    e.bytes += packetBytes(p);
    if (p.ttl <= 1) return;
    for (const i of out) {
      const q = { ...p, ttl: p.ttl - 1 };
      if (i.igmp?.joins?.length) this.host.deliver(i, q);
      if (i.kind !== 'loopback') this.host.forward(i, q);
    }
  }

  /** A packet to a group arrived on `i` (or we sent it there ourselves). */
  data(i: Interface, p: IpPacket): void {
    this.host.deliver(i, p);
    if (!this.enabled || !i.pim || isLinkGroup(p.dst) || !this.within(i, p.dst)) return;
    const [group, source, now] = [p.dst, p.src, this.host.now()];
    const back = this.rpf(source);
    const e = this.find(group, source);
    if (this.isDense(group, i)) return this.flood(i, p, back);
    if (e?.dense) this.entries.delete(keyOf(group, source));
    if (back?.connected && back.iface === i) {
      const s = this.entry(group, source);
      Object.assign(s, { lastData: now, spt: true });
      this.copy(s, this.outgoing(s), p);
      const rp = this.rp(group);
      if (rp !== undefined && !this.host.owns(rp) && this.isDr(i)) this.register(s, rp, p);
      else if (rp !== undefined && this.host.owns(rp)) this.heardFrom(s);
      this.update();
      return;
    }
    const joined = e !== undefined && [...this.asked.values()].some((a) => a.i === i && a.joins.has(keyOf(group, source)));
    if (e && back?.iface === i && joined) {
      e.lastData = now;
      const first = !e.spt;
      e.spt = true;
      this.copy(e, this.outgoing(e), p);
      if (first) this.update();
      return;
    }
    const rp = this.rp(group);
    const star = this.find(group);
    if (star && rp !== undefined && !e?.spt && !this.host.owns(rp) && this.rpf(rp)?.iface === i) {
      const s = e ?? this.entry(group, source);
      s.lastData = now;
      star.packets++;
      star.bytes += packetBytes(p);
      const out = this.outgoing(s);
      // The source may sit behind an interface the shared tree serves.
      for (const o of this.outgoing(star)) if (o === back?.iface && o !== i) out.add(o);
      out.delete(i);
      this.copy(s, out, p);
      this.update();
      return;
    }
    if (!e) return;
    if (this.outgoing(e).has(i)) {
      if (!e.asserts.get(i)) this.sendAssert(i, e);
      return;
    }
    e.rpfFailed++;
  }

  /** Packets of a source next to us go to the rendezvous point inside a unicast packet until it says stop. */
  private register(e: MrouteEntry, rp: Ipv4Address, p: IpPacket): void {
    if (e.registerStop !== undefined && this.host.now() < e.registerStop) return;
    const out = this.rpf(rp)?.iface;
    if (!out?.ip) return;
    e.registering = true;
    this.host.route({ kind: 'pim', src: this.host.speak(rp, out), dst: rp, ttl: 255, pim: { type: 'register', source: e.source!, group: e.group, inner: p } });
  }

  private flood(i: Interface, p: IpPacket, back: Rpf | undefined): void {
    if (!back) return;
    const now = this.host.now();
    const e = this.entry(p.dst, p.src);
    if (!e.dense) Object.assign(e, { dense: true, joins: new Map(), prunes: new Map() });
    const quiet = e.prunedAt === undefined || now - e.prunedAt >= 3000;
    if (back.iface !== i) {
      e.rpfFailed++;
      const others = this.neighborsOn(i);
      if (others.length === 1 && isPointToPoint(i)) this.pim(i, { type: 'join-prune', upstream: others[0]!.address, joins: [], prunes: [{ group: p.dst, source: p.src }] });
      else if (this.outgoing(e).has(i) && !e.asserts.get(i)) this.sendAssert(i, e);
      return;
    }
    Object.assign(e, { lastData: now, spt: true });
    const out = this.outgoing(e);
    this.copy(e, out, p);
    if (out.size || back.connected || !quiet) return;
    const u = this.upstream(p.src, e);
    if (!u) return;
    e.prunedAt = now;
    this.pim(u.i, { type: 'join-prune', upstream: u.to, joins: [], prunes: [{ group: p.dst, source: p.src }] });
  }

  clear(which: (e: MrouteEntry) => boolean = () => true): void {
    for (const [k, e] of this.entries) if (which(e)) this.entries.delete(k);
    this.asked.clear();
    this.update();
  }

  /** For `show ip mroute`: S, D, C, L, F, T, J, P. */
  flags(e: MrouteEntry): string {
    const out = this.outgoing(e);
    const local = this.links.some((i) => this.wanted(i, e.group) || (e.source !== undefined && this.wanted(i, e.group, e.source)));
    const own = this.links.some((i) => i.igmp?.joins?.some((j) => j.group === e.group));
    const ssm = this.isSsm(e.group);
    return [e.dense ? 'D' : ssm ? 's' : e.source === undefined ? 'S' : '', local ? 'C' : '', own ? 'L' : '', !out.size ? 'P' : '', e.source !== undefined && !e.dense && this.rpf(e.source)?.connected && !ssm ? 'F' : '', e.source !== undefined && e.spt ? 'T' : '', e.source === undefined && local && !this.sptInfinity ? 'J' : '', this.foreign(e) ? 'M' : '', this.ownSources.includes(e) && this.host.msdpOn() ? 'A' : ''].join('');
  }

}
