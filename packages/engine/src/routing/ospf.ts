import { netsOf, realOf } from '../ipv6/view';
import { classfulPrefix, compareIp, ipToInt, networkAddress, prefixToMask, sameSubnet, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { ExternalLsa, PrefixLsa, Lsa, LsaLink, NetworkLsa, OspfAuth, OspfHello, OspfMessage, OspfPacket, NssaLsa, RouterLsa } from '../core/frames';
import { digest } from '../core/digest';
import { displayIfName, portSpeedMbps, shortName, type Interface } from '../devices/device';
import { ipMtu, type Route } from '../devices/ip-device';
import { admits, distributeConfig, filterText, redistributionConfig, type DistributeList, type OfferedRoute, type Redistribution, type RouteFacts, type RoutingHost } from './policy';

export const OSPF_AD = 110;
export const NO_DR: Ipv4Address = '0.0.0.0';
/** Convergence rounds an interface spends in WAITING before it elects a DR (stands in for the 40 s wait timer). */
const WAIT_ROUNDS = 2;
/** Attempts to exchange databases before leaving a silent neighbor in EXSTART. */
const DBD_RETRANSMITS = 5;

export type NeighborState = 'INIT' | '2WAY' | 'EXSTART' | 'FULL';
export type OspfNetworkType = 'broadcast' | 'point-to-point' | 'non-broadcast' | 'point-to-multipoint';

export interface OspfNeighbor {
  routerId: Ipv4Address;
  address: Ipv4Address;
  mac: MacAddress;
  priority: number;
  dr: Ipv4Address;
  bdr: Ipv4Address;
  state: NeighborState;
  /** The convergence round this neighbor's last valid hello arrived in. */
  heardInRound: number;
  sentDbd: boolean;
  /** How often the database description was sent again while waiting in EXSTART. */
  retransmits?: number;
  /** OSPFv3: the number of its interface on this link. */
  ifId?: number;
  /** How often its state changed. */
  stateChanges: number;
}

export interface OspfInterface {
  iface: Interface;
  area: number;
  passive: boolean;
  /** Rounds since OSPF came up here; the interface waits before electing. */
  age: number;
  dr: Ipv4Address;
  bdr: Ipv4Address;
  neighbors: Map<Ipv4Address, OspfNeighbor>;
  /** What kind of area it was when the neighbors came up. */
  areaType: AreaType;
  /** A virtual link: the area it crosses, the router at the far end and the way there. */
  virtual?: { area: number; routerId: Ipv4Address; remote: string; hops: NextHop[]; cost: number };
}

export type AreaType = 'normal' | 'stub' | 'nssa';

/** `area <n> ...` lines. */
export interface OspfArea {
  type: AreaType;
  /** Totally stubby: on a border router, only a default route goes in. */
  noSummary: boolean;
  /** `area <n> default-cost`: the metric of the default route a border router puts into a stub area. */
  defaultCost?: number;
  /** `area <n> nssa default-information-originate`. */
  nssaDefault: boolean;
  /** `area <n> nssa no-redistribution`: outside routes go everywhere but into this area. */
  noRedistribution?: boolean;
  /** `area <n> filter-list prefix <name> in|out`: which networks other areas hear about, and this one hears of. */
  filterIn?: string;
  filterOut?: string;
  auth?: 'simple' | 'message-digest';
  /** OSPFv3: `area <n> authentication ipsec spi <spi> md5 <key>`. */
  ipsec?: { id: number; key: string };
  /** `area <n> virtual-link <router-id>`. */
  virtualLinks: Ipv4Address[];
  /** `area <n> range`: one summary for the networks inside it, or none at all with `not-advertise`. */
  ranges: { network: Ipv4Address; prefix: number; advertise: boolean }[];
}

/** One way to a router inside an area. */
interface RouterPath {
  cost: number;
  hops: NextHop[];
}

interface NetPath {
  network: Ipv4Address;
  prefix: number;
  cost: number;
  hops: NextHop[];
  interArea?: boolean;
  external?: 1 | 2;
  nssa?: boolean;
  via?: number;
  tag?: number;
}

/** What the shortest path tree of one area reaches. */
interface AreaTree {
  area: number;
  nets: Map<string, NetPath>;
  routers: Map<Ipv4Address, RouterPath>;
  /** Our own networks in the area, for summaries into other areas. */
  own: NetPath[];
}

export interface OspfNetworkStatement {
  address: Ipv4Address;
  wildcard: Ipv4Address;
  area: number;
}

/** What the OSPF process needs from its router. */
export interface OspfHost {
  readonly interfaces: Interface[];
  readonly log: string[];
  readonly clock: number;
  sendOspf(iface: Interface, msg: OspfMessage, to?: { ip: Ipv4Address; mac: MacAddress; routed?: boolean }): void;
  /** A default route from somewhere other than OSPF, for `default-information originate`. */
  hasNonOspfDefault(): boolean;
  /** Whether some route passes a route map. */
  mapHits?(name: string): boolean;
  permits: RoutingHost['permits'];
  keyChain: RoutingHost['keyChain'];
  /** Routes other sources offer for redistribution. */
  offered(sources: Iterable<Redistribution>): OfferedRoute[];
  /** A line for `debug ip ospf ...`. */
  debug?: RoutingHost['debug'];
}

/** What went through one interface, and why packets were refused: `show ip ospf traffic`. */
export interface OspfTraffic {
  received: Record<OspfMessage['type'], { packets: number; bytes: number }>;
  sent: Record<OspfMessage['type'], { packets: number; bytes: number }>;
  errors: Record<OspfError, number>;
}
export type OspfError = 'area' | 'duplicate' | 'hello' | 'mtu' | 'unknown' | 'auth';

const noTraffic = (): OspfTraffic => ({
  received: { hello: { packets: 0, bytes: 0 }, dbd: { packets: 0, bytes: 0 }, lsu: { packets: 0, bytes: 0 } },
  sent: { hello: { packets: 0, bytes: 0 }, dbd: { packets: 0, bytes: 0 }, lsu: { packets: 0, bytes: 0 } },
  errors: { area: 0, duplicate: 0, hello: 0, mtu: 0, unknown: 0, auth: 0 },
});

/** Events kept for `show ip ospf events`. */
const EVENTS_KEPT = 200;

/** The number of an LSA type, as the packets carry it. */
export function lsaNumber(l: Lsa): number {
  return { router: 1, network: 2, summary: 3, 'asbr-summary': 4, external: 5, nssa: 7, link: 8, prefix: 9 }[l.lsType];
}

function lsaBytes(l: Lsa): number {
  if (l.lsType === 'router') return 24 + 12 * l.links.length;
  if (l.lsType === 'network') return 24 + 4 * l.attached.length;
  if (l.lsType === 'link' || l.lsType === 'prefix') return 32 + 12 * l.prefixes.length;
  return l.lsType === 'external' || l.lsType === 'nssa' ? 36 : 28;
}

/** Length of an OSPF packet: the header, then the hello, the headers of a database or whole LSAs. */
export function ospfBytes(m: OspfMessage): number {
  if (m.type === 'hello') return 44 + 4 * m.neighbors.length;
  return m.type === 'dbd' ? 32 + 20 * m.lsas.length : 28 + m.lsas.reduce((n, l) => n + lsaBytes(l), 0);
}

export interface NextHop {
  iface: Interface;
  gw?: Ipv4Address;
}

/** Keeps the better of two ways to a network, and both when they are equal. */
function offer(best: Map<string, NetPath>, n: NetPath): void {
  if (!n.hops.length || n.hops.some((h) => !h.gw)) return;
  const k = `${n.network}/${n.prefix}`;
  const cur = best.get(k);
  // Inside the area beats another area, which beats type 1, which beats type 2, whatever the metric;
  // equal type 2 metrics go to the nearer router.
  const rank = (p: NetPath) => (p.external ? p.external + 1 : p.interArea ? 1 : 0);
  const order = cur ? rank(n) - rank(cur) || n.cost - cur.cost || (n.via ?? 0) - (cur.via ?? 0) : -1;
  if (order < 0) best.set(k, { ...n, hops: [...n.hops] });
  else if (order === 0 && cur) for (const h of n.hops) if (!cur.hops.some((x) => x.iface === h.iface && x.gw === h.gw)) cur.hops.push(h);
}

export function parseArea(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  return ipToInt(text);
}

/** One `router ospf <pid>` process: neighbors, DR election, the link-state database and SPF. */
export class OspfProcess {
  configuredRouterId?: Ipv4Address;
  /** The router ID in use. It only changes on `clear ip ospf process` once neighbors exist. */
  routerId?: Ipv4Address;
  readonly networks: OspfNetworkStatement[] = [];
  readonly passive = new Set<string>();
  passiveDefault = false;
  /** With `passive-interface default`: the interfaces made active again. */
  readonly active = new Set<string>();
  defaultOriginate = false;
  /** `default-information originate always`: even without a default route of our own. */
  defaultAlways = false;
  readonly redistribute = new Map<string, Redistribution>();
  /** `default-metric`, for redistributed routes; 20 (1 for BGP) otherwise. */
  defaultMetric?: number;
  /** `auto-cost reference-bandwidth`, in Mbps. */
  referenceBandwidth = 100;
  readonly areaConfig = new Map<number, OspfArea>();
  maximumPaths = 4;
  /** `distance <n>`. */
  distance = OSPF_AD;
  /** `distance ospf ...`: for some kinds of routes only. */
  distances: { intra?: number; inter?: number; external?: number } = {};
  /** `default-information originate metric ... metric-type ... route-map ...`. */
  defaultOptions: { metric?: number; metricType?: 1 | 2; routeMap?: string } = {};
  readonly filters: DistributeList[] = [];
  /** `summary-address`: one external route in place of the ones inside it. */
  summaryAddresses: { network: Ipv4Address; prefix: number; advertise: boolean; tag?: number }[] = [];
  /** `max-metric router-lsa`: be the last way through for other routers. */
  maxMetric?: { onStartup?: number; includeStub?: boolean; external?: boolean; summary?: boolean };
  /** `neighbor <ip>`: who to greet by name on networks without broadcast. */
  readonly statics = new Map<Ipv4Address, { cost?: number; priority?: number }>();
  shutdown = false;
  prefixSuppression = false;
  /** `log-adjacency-changes`: the changes that matter, every one, or none. */
  logChanges: boolean | 'detail' = true;
  /** How often the shortest path tree of each area was computed because its database changed. */
  readonly spfRuns = new Map<number, number>();
  readonly ifaces = new Map<Interface, OspfInterface>();
  readonly lsdb = new Map<string, Lsa>();
  /** Sequence number of the last flush seen per LSA, so stale copies cannot bring it back. */
  private readonly flushed = new Map<string, number>();
  routes: Route[] = [];

  private round = 0;
  private dirty = false;
  private seq = 0x80000001;
  private readonly learnedAt = new Map<string, number>();
  private readonly reported = new Set<string>();
  /** Packet counters by interface name. */
  readonly traffic = new Map<string, OspfTraffic>();
  /** What happened, newest last. */
  readonly events: { at: number; text: string }[] = [];
  /** The database changed since the shortest path tree was last computed. */
  private newTopology = false;

  constructor(
    readonly pid: number,
    private readonly host: OspfHost,
    /** OSPFv3: the interfaces are IPv6 views, routers go by their router ID, and prefixes have LSAs of their own. */
    readonly v6 = false,
  ) {}

  private count(i: Interface): OspfTraffic {
    let t = this.traffic.get(i.name);
    if (!t) this.traffic.set(i.name, (t = noTraffic()));
    return t;
  }

  private refuse(i: Interface, why: OspfError): void {
    this.count(i).errors[why]++;
  }

  private note(text: string): void {
    if (this.events.push({ at: this.host.clock, text }) > EVENTS_KEPT) this.events.shift();
    this.host.debug?.('ip ospf events', `OSPF-${this.pid} EVENT: ${text}`);
  }

  /** Every change of the link-state database passes here. */
  private changedLsa(what: string, l: Lsa, own = false): void {
    this.newTopology = true;
    this.note(`${what} Type-${lsaNumber(l)} LSA, LSID ${l.id}, ${own ? '' : `Adv-Rtr ${l.advRouter}, `}Seq# ${l.seq.toString(16).toUpperCase()}, Age ${Math.max(0, Math.floor((this.host.clock - l.originatedAt) / 1000))}${l.area === undefined ? '' : `, Area ${l.area}`}`);
  }

  private enter(oi: OspfInterface, n: OspfNeighbor, state: NeighborState): void {
    this.note(`Neighbor ${n.routerId}, Interface ${oi.iface.name} state changes from ${n.state} to ${state}`);
    n.state = state;
    n.stateChanges++;
  }

  private get anywhere(): string {
    return this.v6 ? '::' : '0.0.0.0';
  }

  /** What stands for us, and for a neighbor, in a DR election: the address, or the router ID in OSPFv3. */
  private self(oi: OspfInterface): string {
    return this.v6 ? this.routerId! : oi.iface.ip!.address;
  }
  who(n: OspfNeighbor): string {
    return this.v6 ? n.routerId : n.address;
  }

  /** OSPFv3 numbers interfaces instead of naming them by address. */
  interfaceId(i: Interface): number {
    const at = this.host.interfaces.indexOf(i);
    return at < 0 ? 1000 : at + 1;
  }

  /** How the far end of a link knows our interface: the `data` field of a router LSA. */
  private dataOf(oi: OspfInterface): string {
    return this.v6 ? String(this.interfaceId(oi.iface) + (oi.virtual ? [...this.ifaces.values()].filter((x) => x.virtual).indexOf(oi) : 0)) : oi.iface.ip!.address;
  }

  // ---------------------------------------------------------------- areas

  /** The settings of an area, made on first use. */
  area(id: number): OspfArea {
    let a = this.areaConfig.get(id);
    if (!a) {
      a = { type: 'normal', noSummary: false, nssaDefault: false, ranges: [], virtualLinks: [] };
      this.areaConfig.set(id, a);
    }
    return a;
  }

  areaType(id: number): AreaType {
    return this.areaConfig.get(id)?.type ?? 'normal';
  }

  /** Areas with an active interface, the backbone first. */
  get areas(): number[] {
    return [...new Set([...this.ifaces.values()].map((oi) => oi.area))].sort((a, b) => a - b);
  }

  /** An area border router joins the backbone to other areas. */
  get isAbr(): boolean {
    const areas = this.areas;
    return areas.length > 1 && areas[0] === 0;
  }

  /** Whether an LSA is flooded into an area: external ones stay out of stub areas and NSSAs. */
  private belongs(l: Lsa, area: number): boolean {
    if (l.lsType === 'link') return false;
    return l.area === undefined ? this.areaType(area) === 'normal' : l.area === area;
  }

  /** Whether an LSA goes out of an interface. */
  private crosses(l: Lsa, oi: OspfInterface): boolean {
    // External LSAs do not use virtual links: the transit area has them already.
    return l.lsType === 'link' ? l.link === oi.iface.name : this.belongs(l, oi.area) && !(oi.virtual && l.area === undefined);
  }

  // ---------------------------------------------------------------- authentication

  authType(i: Interface, area: number): 'null' | 'simple' | 'message-digest' {
    if (i.ospf?.keyChain) return 'message-digest';
    return i.ospf?.auth ?? this.areaConfig.get(area)?.auth ?? (this.areaConfig.get(area)?.ipsec ? 'message-digest' : 'null');
  }

  private keysOf(oi: OspfInterface): { id: number; key: string }[] {
    const chain = oi.iface.ospf?.keyChain;
    if (chain) return [...(this.host.keyChain(chain) ?? [])].map(([id, key]) => ({ id, key }));
    const area = this.areaConfig.get(oi.area)?.ipsec;
    return oi.iface.ospf?.mdKeys ?? (area ? [area] : []);
  }

  private sign(oi: OspfInterface): OspfAuth | undefined {
    const type = this.authType(oi.iface, oi.area);
    if (type === 'simple') return { type: 1, password: oi.iface.ospf?.authKey ?? '' };
    if (type === 'null') return undefined;
    const key = this.keysOf(oi).at(-1);
    return { type: 2, keyId: key?.id ?? 0, digest: digest(`ospf|${key?.id ?? 0}|${key?.key ?? ''}`) };
  }

  private authentic(oi: OspfInterface, auth: OspfAuth | undefined): boolean {
    const type = this.authType(oi.iface, oi.area);
    if (type === 'null') return !auth;
    if (type === 'simple') return auth?.type === 1 && auth.password === (oi.iface.ospf?.authKey ?? '');
    if (auth?.type !== 2) return false;
    const keys = this.keysOf(oi);
    return (keys.length ? keys : [{ id: 0, key: '' }]).some((k) => k.id === auth.keyId && digest(`ospf|${k.id}|${k.key}`) === auth.digest);
  }

  private transmit(oi: OspfInterface, msg: OspfMessage, to?: { ip: Ipv4Address; mac: MacAddress }): void {
    const auth = this.sign(oi);
    const signed = auth ? { ...msg, auth } : msg;
    const out = this.count(oi.iface).sent[msg.type];
    const sent = () => {
      out.packets++;
      out.bytes += ospfBytes(msg);
    };
    if (!oi.virtual && !to && this.networkType(oi.iface) === 'non-broadcast') {
      // Nobody hears a multicast here: one packet to each neighbor, configured or heard from.
      const here = [...this.statics.keys()].filter((ip) => sameSubnet(ip, oi.iface.ip!.address, oi.iface.ip!.prefix));
      for (const ip of new Set([...here, ...[...oi.neighbors.values()].map((n) => n.address)])) {
        sent();
        this.host.sendOspf(oi.iface, signed, { ip, mac: '', routed: true });
      }
      return;
    }
    sent();
    this.host.sendOspf(oi.iface, signed, oi.virtual ? { ip: oi.virtual.remote, mac: '', routed: true } : to);
  }

  // ---------------------------------------------------------------- interfaces

  /** The area an interface belongs to, from `ip ospf <pid> area` or the most specific `network` statement. */
  areaFor(i: Interface): number | undefined {
    if (i.ospf?.process) return i.ospf.process.pid === this.pid ? i.ospf.process.area : undefined;
    // OSPFv3 has no `network` statement: only what the interface says.
    if (!i.ip || this.v6) return undefined;
    let best: OspfNetworkStatement | undefined;
    const ip = ipToInt(i.ip.address);
    for (const n of this.networks) {
      const care = ~ipToInt(n.wildcard) >>> 0;
      if (((ip & care) >>> 0) !== ((ipToInt(n.address) & care) >>> 0)) continue;
      if (!best || ipToInt(n.wildcard) < ipToInt(best.wildcard)) best = n;
    }
    return best?.area;
  }

  isPassive(i: Interface): boolean {
    const name = i.name.toLowerCase();
    return this.passiveDefault ? !this.active.has(name) : this.passive.has(name);
  }

  /** Every router on the link is a neighbor of its own: no designated router. */
  private direct(i: Interface): boolean {
    const t = this.networkType(i);
    return t === 'point-to-point' || t === 'point-to-multipoint';
  }

  networkType(i: Interface): OspfNetworkType | 'loopback' {
    if (i.kind === 'loopback' && !i.ospf?.network) return 'loopback';
    if (i.kind === 'tunnel' && !i.ospf?.network) return 'point-to-point';
    return i.ospf?.network ?? 'broadcast';
  }

  cost(i: Interface): number {
    const crossing = this.ifaces.get(i)?.virtual;
    if (crossing) return crossing.cost;
    if (i.ospf?.cost) return i.ospf.cost;
    const kbps = i.bandwidth ?? (i.kind === 'loopback' ? 8_000_000 : i.kind === 'tunnel' ? 100 : portSpeedMbps(i) * 1000);
    return Math.max(1, Math.floor((this.referenceBandwidth * 1000) / kbps));
  }

  helloInterval(i: Interface): number {
    if (i.ospf?.helloMultiplier) return 1 / i.ospf.helloMultiplier;
    const slow = i.ospf?.network === 'non-broadcast' || i.ospf?.network === 'point-to-multipoint';
    return i.ospf?.helloInterval ?? (i.ospf?.deadInterval ? Math.max(1, Math.floor(i.ospf.deadInterval / 4)) : slow ? 30 : 10);
  }

  deadInterval(i: Interface): number {
    return i.ospf?.helloMultiplier ? 1 : (i.ospf?.deadInterval ?? this.helloInterval(i) * 4);
  }

  priority(i: Interface): number {
    return i.ospf?.priority ?? 1;
  }

  /** Brings the interface list in line with configuration and link state. */
  private syncInterfaces(): void {
    for (const i of this.host.interfaces) {
      const area = i.isUp && i.ip && !this.shutdown ? this.areaFor(i) : undefined;
      const oi = this.ifaces.get(i);
      if (area === undefined) {
        if (oi) this.dropInterface(oi, 'Interface down or detached');
        continue;
      }
      if (!oi) {
        this.ifaces.set(i, { iface: i, area, passive: this.isPassive(i), age: 0, dr: NO_DR, bdr: NO_DR, neighbors: new Map(), areaType: this.areaType(area) });
        this.dirty = true;
        continue;
      }
      const passive = this.isPassive(i);
      const areaType = this.areaType(area);
      if (oi.area !== area || oi.passive !== passive || oi.areaType !== areaType) {
        for (const n of [...oi.neighbors.values()]) this.dropNeighbor(oi, n, 'Interface down or detached');
        Object.assign(oi, { area, areaType, passive, age: 0, dr: NO_DR, bdr: NO_DR });
        this.dirty = true;
      }
    }
  }

  /** `area <n> virtual-link <rid>`: up while the router at the far end can be reached inside that area. */
  private syncVirtual(): void {
    const wanted = new Set<string>();
    for (const [area, conf] of this.areaConfig) {
      for (const rid of conf.virtualLinks) {
        const path = conf.type === 'normal' ? this.trees.get(area)?.routers.get(rid) : undefined;
        const remote = this.addressIn(area, rid);
        const out = path?.hops[0]?.iface;
        if (!path || !remote || !out?.isUp || !this.lsdb.get(`${area}:router:${rid}:${rid}`)) continue;
        const key = `${area}|${rid}`;
        wanted.add(key);
        const virtual = { area, routerId: rid, remote, hops: path.hops, cost: path.cost };
        const have = [...this.ifaces.values()].find((oi) => oi.virtual && `${oi.virtual.area}|${oi.virtual.routerId}` === key);
        if (have) {
          if (have.virtual!.cost !== path.cost || JSON.stringify(have.virtual!.hops.map((h) => [h.iface.name, h.gw])) !== JSON.stringify(path.hops.map((h) => [h.iface.name, h.gw]))) this.dirty = true;
          have.virtual = virtual;
          continue;
        }
        const used = new Set([...this.ifaces.values()].map((oi) => oi.iface.name));
        let n = 0;
        while (used.has(`OSPF_VL${n}`)) n++;
        const iface = Object.create(out, { name: { value: `OSPF_VL${n}` }, isUp: { get: () => out.isUp }, ip: { get: () => out.ip }, nets: { value: [] }, ospf: { value: { network: 'point-to-point' } } }) as Interface;
        this.ifaces.set(iface, { iface, area: 0, passive: false, age: 0, dr: NO_DR, bdr: NO_DR, neighbors: new Map(), areaType: 'normal', virtual });
        this.dirty = true;
      }
    }
    for (const oi of [...this.ifaces.values()]) if (oi.virtual && !wanted.has(`${oi.virtual.area}|${oi.virtual.routerId}`)) this.dropInterface(oi, 'Interface down or detached');
  }

  /** An address of a router that packets crossing an area can be sent to. */
  private addressIn(area: number, rid: Ipv4Address): string | undefined {
    for (const l of this.lsdb.values()) {
      if (l.area !== area || l.advRouter !== rid) continue;
      if (l.lsType === 'prefix') {
        const own = l.prefixes.find((p) => p.host);
        if (own) return own.network;
      } else if (l.lsType === 'router' && !this.v6) {
        const link = l.links.find((x) => x.type !== 'stub');
        if (link) return link.data;
      }
    }
    return undefined;
  }

  private dropInterface(oi: OspfInterface, reason: string): void {
    for (const n of [...oi.neighbors.values()]) this.dropNeighbor(oi, n, reason);
    this.ifaces.delete(oi.iface);
    this.dirty = true;
  }

  /** `bfd all-interfaces`. */
  bfdAll = false;
  /** Neighbors BFD should watch. */
  bfdPeers(): { iface: Interface; address: Ipv4Address }[] {
    return [...this.ifaces.values()].filter((oi) => oi.iface.ospfBfd ?? this.bfdAll).flatMap((oi) => [...oi.neighbors.values()].filter((n) => n.state === 'FULL').map((n) => ({ iface: oi.iface, address: n.address })));
  }
  bfdDown(iface: Interface, address: Ipv4Address): void {
    const oi = this.ifaces.get(iface);
    for (const n of [...(oi?.neighbors.values() ?? [])]) if (n.address === address) this.dropNeighbor(oi!, n, 'BFD node down');
  }

  private dropNeighbor(oi: OspfInterface, n: OspfNeighbor, reason: string): void {
    if (n.state === 'FULL') this.logAdj(n, oi, 'FULL', 'DOWN', `Neighbor Down: ${reason}`);
    this.note(`Neighbor ${n.routerId}, Interface ${oi.iface.name} state changes from ${n.state} to DOWN`);
    oi.neighbors.delete(n.routerId);
    this.dirty = true;
  }

  private logAdj(n: OspfNeighbor, oi: OspfInterface, from: string, to: string, why: string): void {
    if (this.logChanges) this.host.log.push(`%OSPF${this.v6 ? 'v3' : ''}-5-ADJCHG: Process ${this.pid}, Nbr ${n.routerId} on ${oi.iface.name} from ${from} to ${to}, ${why}`);
  }

  private report(key: string, message: string): void {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.host.log.push(message);
  }

  // ---------------------------------------------------------------- router ID

  /** Manual `router-id`, else the highest loopback address, else the highest address on an up interface. */
  private chooseRouterId(): Ipv4Address | undefined {
    if (this.configuredRouterId) return this.configuredRouterId;
    const up = this.host.interfaces.map(realOf).filter((i) => i.ip && i.isUp);
    const pick = (list: Interface[]) => list.map((i) => i.ip!.address).sort((a, b) => ipToInt(b) - ipToInt(a))[0];
    return pick(up.filter((i) => i.kind === 'loopback')) ?? pick(up);
  }

  /** `router-id <ip>`: takes effect now if there are no neighbors yet, otherwise on `clear ip ospf process`. */
  setRouterId(rid: Ipv4Address | undefined): string | undefined {
    this.configuredRouterId = rid;
    const hasNeighbors = [...this.ifaces.values()].some((oi) => oi.neighbors.size > 0);
    if (this.routerId && hasNeighbors) return '% OSPF: Reload or use "clear ip ospf process" command, for this to take effect';
    if (this.routerId) this.reset();
    return undefined;
  }

  /** `clear ip ospf process`: drops every adjacency, withdraws our LSAs and picks the router ID again. */
  reset(): void {
    const own = [...this.lsdb.values()].filter((l) => l.advRouter === this.routerId);
    if (own.length) this.flood(own.map((l) => ({ ...l, seq: l.seq + 1, flushed: true })));
    for (const oi of this.ifaces.values()) {
      for (const n of [...oi.neighbors.values()]) this.dropNeighbor(oi, n, 'Adjacency forced to reset');
      Object.assign(oi, { age: 0, dr: NO_DR, bdr: NO_DR });
    }
    this.lsdb.clear();
    this.newTopology = true;
    this.flushed.clear();
    this.routes = [];
    this.routerId = undefined;
    this.reported.clear();
    this.dirty = true;
  }

  // ---------------------------------------------------------------- hello protocol

  /** Start of a round: send a hello out of every active, non-passive interface. */
  tick(): void {
    this.round++;
    this.syncInterfaces();
    if (!this.routerId) {
      this.routerId = this.chooseRouterId();
      if (!this.routerId) return this.report('nortrid', `%OSPF-4-NORTRID: OSPF process ${this.pid} failed to allocate unique router-id and cannot start`);
      this.dirty = true;
    }
    for (const oi of this.ifaces.values()) {
      if (oi.passive || this.networkType(oi.iface) === 'loopback') continue;
      const i = oi.iface;
      const hello: OspfHello = {
        type: 'hello',
        routerId: this.routerId,
        area: oi.area,
        prefix: i.ip!.prefix,
        ...(this.v6 ? { ifId: this.interfaceId(i) } : {}),
        helloInterval: this.helloInterval(i),
        deadInterval: this.deadInterval(i),
        priority: this.priority(i),
        dr: oi.dr,
        bdr: oi.bdr,
        neighbors: [...oi.neighbors.keys()],
      };
      const kind = this.areaType(oi.area);
      if (kind !== 'normal') hello.areaType = kind;
      this.transmit(oi, hello);
    }
  }

  receive(iface: Interface, p: OspfPacket, srcMac: MacAddress): void {
    let oi = this.ifaces.get(iface);
    if (!oi || !this.routerId) return;
    const msg = p.ospf;
    if (msg.area === 0 && oi.area !== 0) {
      const { area } = oi;
      oi = [...this.ifaces.values()].find((x) => x.virtual?.area === area && x.virtual.routerId === msg.routerId) ?? oi;
    }
    if (oi.passive) return;
    const heard = this.count(oi.iface).received[msg.type];
    heard.packets++;
    heard.bytes += ospfBytes(msg);
    if (msg.routerId === this.routerId) {
      this.refuse(oi.iface, 'duplicate');
      return this.report(`dup:${p.src}`, `%OSPF-4-DUPID: OSPF detected duplicate router-id ${this.routerId} from ${p.src} on interface ${iface.name}`);
    }
    if (msg.area !== oi.area) {
      this.refuse(oi.iface, 'area');
      const theirs = msg.area === 0 ? 'backbone area' : `area ${msg.area}`;
      return this.report(`area:${p.src}:${msg.area}`, `%OSPF-4-ERRRCV: Received invalid packet: mismatched area ID from ${theirs} from ${p.src}, ${iface.name}`);
    }
    if (!this.authentic(oi, msg.auth)) return this.refuse(oi.iface, 'auth');
    if (msg.type === 'hello') return this.receiveHello(oi, p, msg, srcMac);
    const n = oi.neighbors.get(msg.routerId);
    if (!n) return this.refuse(oi.iface, 'unknown');
    const { name } = oi.iface;
    const lsas = msg.lsas.map((l) => (l.lsType === 'link' ? { ...l, link: name } : l));
    if (msg.type === 'dbd') {
      if (n.state === 'INIT' || !this.adjacent(oi, n)) return;
      // Databases are not exchanged between interfaces that disagree about the MTU.
      if (msg.mtu !== undefined && !oi.virtual && !oi.iface.ospf?.mtuIgnore && msg.mtu !== ipMtu(oi.iface)) return this.refuse(oi.iface, 'mtu');
      this.dropWithdrawn(msg.routerId, lsas, oi, msg.at);
      this.install(lsas, n);
      // Answer every DBD until we are FULL: ours may have been dropped before they were ready.
      if (!n.sentDbd || n.state !== 'FULL') this.sendDbd(oi, n);
      if (n.state !== 'FULL') {
        this.enter(oi, n, 'FULL');
        this.logAdj(n, oi, 'LOADING', 'FULL', 'Loading Done');
        this.dirty = true;
      }
      return;
    }
    if (n.state === 'FULL' || n.state === 'EXSTART') this.install(lsas, n);
  }

  private receiveHello(oi: OspfInterface, p: OspfPacket, hello: OspfHello, srcMac: MacAddress): void {
    const i = oi.iface;
    // Hellos must agree on timers, and on the subnet mask unless the link is point-to-point.
    // Fast hellos leave their interval open: only the dead interval has to agree.
    if ((hello.helloInterval !== this.helloInterval(i) && !(i.ospf?.helloMultiplier && hello.helloInterval < 1)) || hello.deadInterval !== this.deadInterval(i)) return this.refuse(i, 'hello');
    if ((hello.areaType ?? 'normal') !== this.areaType(oi.area)) return this.refuse(i, 'hello');
    if (!this.v6 && !this.direct(i) && hello.prefix !== i.ip!.prefix) return this.refuse(i, 'hello');
    let n = oi.neighbors.get(hello.routerId);
    if (!n) {
      n = { routerId: hello.routerId, address: p.src, mac: srcMac, priority: hello.priority, dr: hello.dr, bdr: hello.bdr, state: 'INIT', heardInRound: this.round, sentDbd: false, stateChanges: 1, ifId: hello.ifId };
      oi.neighbors.set(n.routerId, n);
      this.note(`Neighbor ${n.routerId}, Interface ${i.name} state changes from DOWN to INIT`);
      this.dirty = true;
    }
    if (n.priority !== hello.priority || n.dr !== hello.dr || n.bdr !== hello.bdr || n.address !== p.src) this.dirty = true;
    Object.assign(n, { address: p.src, mac: srcMac, priority: hello.priority, dr: hello.dr, bdr: hello.bdr, heardInRound: this.round, ifId: hello.ifId });
    const twoWay = hello.neighbors.includes(this.routerId!);
    if (twoWay && n.state === 'INIT') {
      this.enter(oi, n, '2WAY');
      if (this.logChanges === 'detail') this.logAdj(n, oi, 'INIT', '2WAY', '2-Way Received');
      this.dirty = true;
    } else if (!twoWay && n.state !== 'INIT') {
      // 1-Way: the neighbor restarted or lost us. Start over.
      this.enter(oi, n, 'INIT');
      n.sentDbd = false;
      this.dirty = true;
    }
  }

  // ---------------------------------------------------------------- DR election and adjacencies

  /** Point-to-point links always form a full adjacency; on a LAN only with the DR and BDR. */
  private adjacent(oi: OspfInterface, n: OspfNeighbor): boolean {
    if (this.direct(oi.iface)) return true;
    if (oi.age < WAIT_ROUNDS) return false;
    return [this.self(oi), this.who(n)].some((a) => a === oi.dr || a === oi.bdr);
  }

  /** RFC 2328 section 9.4. Routers already claiming DR or BDR keep the job, so elections never preempt. */
  private elect(oi: OspfInterface): boolean {
    const me = { routerId: this.routerId!, address: this.self(oi), priority: this.priority(oi.iface), dr: oi.dr, bdr: oi.bdr };
    const others = [...oi.neighbors.values()].filter((n) => n.state !== 'INIT').map((n) => ({ routerId: n.routerId, address: this.who(n), priority: n.priority, dr: n.dr, bdr: n.bdr }));
    const before = `${oi.dr}/${oi.bdr}`;
    const better = (a: typeof me, b: typeof me) => a.priority > b.priority || (a.priority === b.priority && ipToInt(a.routerId) > ipToInt(b.routerId));
    const best = (list: (typeof me)[]) => list.reduce<typeof me | undefined>((acc, c) => (!acc || better(c, acc) ? c : acc), undefined);
    const run = () => {
      const eligible = [me, ...others].filter((c) => c.priority > 0);
      const notDr = eligible.filter((c) => c.dr !== c.address);
      const claimsBdr = notDr.filter((c) => c.bdr === c.address);
      const bdr = best(claimsBdr.length ? claimsBdr : notDr);
      const dr = best(eligible.filter((c) => c.dr === c.address)) ?? bdr;
      // When the BDR is promoted, the simulator fills the empty BDR slot straight away instead of
      // waiting a hello interval; that choice is not a role change for step 4 below.
      const filled = bdr === dr ? best(notDr.filter((c) => c !== dr)) : bdr;
      return { dr: dr?.address ?? NO_DR, bdr: bdr?.address ?? NO_DR, filled: filled?.address ?? NO_DR };
    };
    let result = run();
    const changed = (r: { dr: string; bdr: string }) => (r.dr === me.address) !== (me.dr === me.address) || (r.bdr === me.address) !== (me.bdr === me.address);
    if (changed(result)) {
      // Our own role changed: declare it and run the election once more (RFC step 4).
      Object.assign(me, { dr: result.dr, bdr: result.bdr });
      result = run();
    }
    result = { ...result, bdr: result.filled };
    const role = () => (oi.dr === me.address ? 'DR' : oi.bdr === me.address ? 'BDR' : oi.dr === NO_DR ? 'WAIT' : 'DROTHER');
    const was = role();
    oi.dr = result.dr;
    oi.bdr = result.bdr;
    if (role() !== was) this.note(`Interface ${oi.iface.name} state changes from ${was} to ${role()}`);
    return before !== `${oi.dr}/${oi.bdr}`;
  }

  private sendDbd(oi: OspfInterface, n: OspfNeighbor): void {
    n.sentDbd = true;
    this.transmit(oi, { type: 'dbd', routerId: this.routerId!, area: oi.area, ...(oi.virtual || oi.iface.ospf?.mtuIgnore ? {} : { mtu: ipMtu(oi.iface) }), at: this.host.clock, lsas: [...this.lsdb.values()].filter((l) => this.crosses(l, oi)) }, { ip: n.address, mac: n.mac });
  }

  /** End of a round: expire silent neighbors, elect, form adjacencies, originate LSAs and run SPF. */
  settle(): boolean {
    this.syncInterfaces();
    this.syncVirtual();
    if (!this.routerId) return this.consumeDirty();
    for (const oi of this.ifaces.values()) {
      for (const n of [...oi.neighbors.values()]) if (n.heardInRound < this.round) this.dropNeighbor(oi, n, 'Dead timer expired');
      oi.age++;
      if (!this.direct(oi.iface) && this.networkType(oi.iface) !== 'loopback' && oi.age >= WAIT_ROUNDS && !oi.passive && this.elect(oi)) this.dirty = true;
      for (const n of oi.neighbors.values()) {
        if (n.state === 'INIT') continue;
        const adjacent = this.adjacent(oi, n);
        if (adjacent && n.state === 'EXSTART' && (n.retransmits = (n.retransmits ?? 0) + 1) <= DBD_RETRANSMITS) {
          // No answer yet: our database description may have been lost.
          this.sendDbd(oi, n);
          this.dirty = true;
          if (n.retransmits === DBD_RETRANSMITS) this.logAdj(n, oi, 'EXSTART', 'DOWN', 'Neighbor Down: Too many retransmissions');
        } else if (adjacent && n.state === '2WAY') {
          this.enter(oi, n, 'EXSTART');
          n.retransmits = 0;
          this.sendDbd(oi, n);
          this.dirty = true;
        } else if (!adjacent && (n.state === 'FULL' || n.state === 'EXSTART')) {
          this.note(`Neighbor ${n.routerId}, Interface ${oi.iface.name} state changes from ${n.state} to 2WAY`);
          Object.assign(n, { state: '2WAY', sentDbd: false });
          this.dirty = true;
        }
      }
    }
    this.forgetAreas();
    this.originate();
    const again = this.newTopology;
    this.newTopology = false;
    if (again) this.startSpf();
    this.routes = this.calculate();
    if (again) this.note('End of SPF');
    return this.consumeDirty();
  }

  /** The tree is worked out every round; a real router does it when the database changed, and that is what counts here. */
  private startSpf(): void {
    this.note('Starting SPF');
    for (const area of this.areas) {
      this.spfRuns.set(area, (this.spfRuns.get(area) ?? 0) + 1);
      this.note(`Starting Intra-Area SPF in Area ${area}`);
      this.host.debug?.('ip ospf spf', `OSPF-${this.pid} INTRA: Running SPF for area ${area}, SPF-type Full`);
    }
  }

  private consumeDirty(): boolean {
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  // ---------------------------------------------------------------- LSDB and flooding

  private key(l: Lsa): string {
    if (l.lsType === 'link') return `${l.area}:link:${l.link}:${l.id}:${l.advRouter}`;
    const masked = l.lsType === 'external' || l.lsType === 'nssa' || l.lsType === 'summary';
    return `${l.area ?? '*'}:${l.lsType}:${l.id}${masked ? `/${l.prefix}` : ''}:${l.advRouter}`;
  }

  /** Installs newer LSAs and floods them on. Our own LSAs coming back stale are ignored. */
  private install(lsas: Lsa[], from: OspfNeighbor): void {
    const fresh: Lsa[] = [];
    const stale: Lsa[] = [];
    for (const l of lsas) {
      const have = this.lsdb.get(this.key(l));
      if (have && have.seq >= l.seq) continue;
      // A copy older than a flush we already saw: someone's stale database, not news.
      const gone = this.flushed.get(this.key(l)) ?? -1;
      if (l.seq <= gone) {
        // Tell the sender (RFC 2328, 13 (8)). A router that took over this router ID, such as the
        // standby firewall, then numbers its LSA past the withdrawn one.
        if (!l.flushed) stale.push({ ...l, seq: gone, flushed: true });
        continue;
      }
      if (l.flushed && !have) continue;
      if (l.advRouter === this.routerId) {
        // Someone holds a newer copy of an LSA we originated before a restart: outnumber it, and
        // re-originate ours (originate() runs again at the end of this round).
        this.seq = Math.max(this.seq, l.seq + 1);
        if (have || l.lsType === 'router') {
          this.lsdb.delete(this.key(l));
          this.dirty = true;
        } else {
          // An LSA we no longer originate (a network LSA from when we were DR): withdraw it.
          this.flush(l);
        }
        continue;
      }
      if (l.flushed) {
        this.lsdb.delete(this.key(l));
        this.flushed.set(this.key(l), l.seq);
      } else {
        this.lsdb.set(this.key(l), l);
        this.flushed.delete(this.key(l));
      }
      this.changedLsa(l.flushed ? 'Rcv Maxage' : 'Rcv Changed', l);
      fresh.push(l);
    }
    if (stale.length) {
      const oi = [...this.ifaces.values()].find((o) => [...o.neighbors.values()].includes(from));
      if (oi) this.transmit(oi, { type: 'lsu', routerId: this.routerId!, area: oi.area, lsas: stale });
    }
    if (fresh.length) {
      this.dirty = true;
      this.flood(fresh, from);
    }
  }

  /**
   * A neighbor's database description lists every LSA it originated, so any of its LSAs we hold
   * that it no longer lists were withdrawn while we could not hear it. Real OSPF ages them out.
   * One made after the list was (it came in over a faster link) is news, not a leftover.
   */
  private dropWithdrawn(advRouter: Ipv4Address, lsas: Lsa[], oi: OspfInterface, at = Infinity): void {
    const listed = new Set(lsas.map((l) => this.key(l)));
    for (const [k, l] of this.lsdb) {
      if (l.advRouter === advRouter && l.originatedAt < at && this.crosses(l, oi) && !listed.has(k)) {
        this.lsdb.delete(k);
        this.flushed.set(k, l.seq);
        this.changedLsa('Remove', l);
        this.dirty = true;
      }
    }
  }

  private flood(lsas: Lsa[], except?: OspfNeighbor): void {
    for (const oi of this.ifaces.values()) {
      const targets = [...oi.neighbors.values()].filter((n) => n !== except && (n.state === 'FULL' || n.state === 'EXSTART'));
      if (oi.iface.ospf?.databaseFilter) continue;
      const here = lsas.filter((l) => this.crosses(l, oi));
      if (targets.length && here.length) this.transmit(oi, { type: 'lsu', routerId: this.routerId!, area: oi.area, lsas: here });
    }
  }

  private originateLsa(l: Lsa): void {
    const have = this.lsdb.get(this.key(l));
    const body = (x: Lsa | undefined) => x && JSON.stringify({ ...x, seq: 0, originatedAt: 0 });
    if (have && body(have) === body(l)) return;
    const lsa = { ...l, seq: this.seq++, originatedAt: this.host.clock };
    this.lsdb.set(this.key(lsa), lsa);
    this.changedLsa('Generate Changed', lsa, true);
    this.flood([lsa]);
    this.dirty = true;
  }

  private flush(l: Lsa): void {
    const seq = this.seq++;
    this.lsdb.delete(this.key(l));
    this.flushed.set(this.key(l), seq);
    this.changedLsa('Generate Maxage', { ...l, seq }, true);
    this.flood([{ ...l, seq, flushed: true }]);
    this.dirty = true;
  }

  /** Drops the databases of areas this router has left, and external LSAs once no area takes them. */
  private forgetAreas(): void {
    const areas = this.areas;
    const external = areas.some((a) => this.areaType(a) === 'normal');
    const links = new Set([...this.ifaces.values()].map((oi) => oi.iface.name));
    for (const [k, l] of this.lsdb) {
      if (l.lsType === 'link' ? links.has(l.link) : l.area === undefined ? external || !areas.length : areas.includes(l.area) && (l.lsType !== 'nssa' || this.areaType(l.area) === 'nssa')) continue;
      this.lsdb.delete(k);
      this.newTopology = true;
      this.dirty = true;
    }
  }

  /** Originates what is wanted of some LSA types and withdraws our other LSAs of those types. */
  private announce(types: Lsa['lsType'][], wanted: Lsa[]): void {
    for (const l of wanted) this.originateLsa(l);
    const keep = new Set(wanted.map((l) => this.key(l)));
    for (const [k, l] of [...this.lsdb]) if (l.advRouter === this.routerId && types.includes(l.lsType) && !keep.has(k)) this.flush(l);
  }

  /** OSPFv3: one interface in the router LSA, the link LSA, and the networks behind the router. */
  private describe(oi: OspfInterface, full: OspfNeighbor[], links: LsaLink[], behind: PrefixLsa['prefixes'], own: Lsa[]): void {
    const i = oi.iface;
    const { area } = oi;
    const cost = this.cost(i);
    const type = this.networkType(i);
    const nets = netsOf(i).map((n) => ({ network: networkAddress(n.address, n.prefix), prefix: n.prefix }));
    const head = { advRouter: this.routerId!, seq: 0, originatedAt: 0, area };
    const id = this.dataOf(oi);
    if (type === 'loopback') return void behind.push(...netsOf(i).map((n) => ({ network: n.address, prefix: 128, cost: 0 })));
    if (!oi.passive) own.push({ ...head, lsType: 'link', id, link: i.name, address: i.ip!.address, prefixes: nets });
    const dr = oi.dr === this.routerId ? oi.dr : full.find((n) => n.routerId === oi.dr)?.routerId;
    const quiet = this.suppressed(i) && full.length > 0;
    if (!this.direct(i) && !oi.passive && full.length && dr) {
      const drId = dr === this.routerId ? id : String(oi.neighbors.get(dr)!.ifId);
      links.push({ type: 'transit', id: `${dr}/${drId}`, data: id, cost: this.through(cost) });
      if (dr !== this.routerId) return;
      own.push({ ...head, lsType: 'network', id, prefix: 0, attached: [dr, ...full.map((n) => n.routerId)] });
      // The networks of the link: everyone on it said in a link LSA what they have there.
      const all = new Map(nets.map((n) => [`${n.network}/${n.prefix}`, { ...n, cost: 0 }]));
      for (const l of this.lsdb.values()) if (l.lsType === 'link' && l.link === i.name && oi.neighbors.get(l.advRouter)?.state === 'FULL') for (const n of l.prefixes) all.set(`${n.network}/${n.prefix}`, { ...n, cost: 0 });
      if (all.size && !quiet) own.push({ ...head, lsType: 'prefix', id, ref: 'network', prefixes: [...all.values()] });
      return;
    }
    if (this.direct(i)) links.push(...full.map((n): LsaLink => ({ type: 'p2p', id: n.routerId, data: id, cost: this.through(cost) })));
    if (!quiet) behind.push(...nets.map((n) => ({ ...n, cost })));
  }

  /** `prefix-suppression`: links that only join routers are not announced as networks. */
  private suppressed(i: Interface): boolean {
    return i.ospf?.prefixSuppression ?? this.prefixSuppression;
  }

  /** Whether we ask to be avoided right now. */
  get maxed(): boolean {
    const m = this.maxMetric;
    return m !== undefined && (m.onStartup === undefined || this.host.clock < m.onStartup * 1000);
  }
  private through(cost: number): number {
    return this.maxed ? 65535 : cost;
  }

  private originate(): void {
    const rid = this.routerId!;
    const head = { advRouter: rid, seq: 0, originatedAt: 0 };
    const own: Lsa[] = [];
    const areas = this.areas;
    for (const area of areas) {
      const links: LsaLink[] = [];
      const behind: PrefixLsa['prefixes'] = [];
      for (const oi of this.ifaces.values()) {
        if (oi.area !== area) continue;
        const i = oi.iface;
        const { address, prefix } = i.ip!;
        const cost = this.cost(i);
        const type = this.networkType(i);
        const full = [...oi.neighbors.values()].filter((n) => n.state === 'FULL');
        if (oi.virtual) {
          links.push(...full.map((n): LsaLink => ({ type: 'p2p', id: n.routerId, data: this.dataOf(oi), cost, virtual: true })));
          continue;
        }
        if (this.v6) {
          this.describe(oi, full, links, behind, own);
          continue;
        }
        const far = this.maxed && this.maxMetric!.includeStub ? 65535 : cost;
        const stub: LsaLink = { type: 'stub', id: networkAddress(address, prefix), prefix, cost: far };
        const hidden = this.suppressed(i);
        links.push(...(i.secondary ?? []).map((x): LsaLink => ({ type: 'stub', id: networkAddress(x.address, x.prefix), prefix: x.prefix, cost: far })));
        if (type === 'loopback') links.push({ type: 'stub', id: address, prefix: 32, cost: far });
        else if (type === 'point-to-multipoint' && !oi.passive) links.push(...full.map((n): LsaLink => ({ type: 'p2p', id: n.routerId, data: address, cost: this.through(this.statics.get(n.address)?.cost ?? cost) })), { type: 'stub', id: address, prefix: 32, cost: 0 });
        else if (oi.passive || !full.length) links.push(stub);
        else if (type === 'point-to-point') links.push(...full.map((n): LsaLink => ({ type: 'p2p', id: n.routerId, data: address, cost: this.through(cost) })), ...(hidden ? [] : [stub]));
        else if (oi.dr === address || full.some((n) => n.address === oi.dr)) {
          links.push({ type: 'transit', id: oi.dr, data: address, cost: this.through(cost) });
          if (oi.dr === address) own.push({ ...head, lsType: 'network', id: address, area, prefix: hidden ? 32 : prefix, attached: [rid, ...full.map((n) => n.routerId)] });
        } else links.push(stub);
      }
      if (this.areaConfig.get(area)?.virtualLinks.length && this.v6) {
        const mine = [...this.ifaces.values()].filter((oi) => oi.area === area).flatMap((oi) => netsOf(oi.iface))[0];
        if (mine) behind.push({ network: mine.address, prefix: 128, cost: 0, host: true });
      }
      if (behind.length) own.push({ ...head, lsType: 'prefix', id: '0', area, ref: 'router', prefixes: behind });
      own.push({ ...head, lsType: 'router', id: rid, area, links, ...(this.isAbr ? { abr: true } : {}), ...(this.isAsbr ? { asbr: true } : {}) });
    }
    this.announce(['router', 'network', 'link', 'prefix'], own);

    const far = this.maxed && this.maxMetric!.external;
    const externals: ExternalLsa[] = this.collapse(this.redistributed().map((r) => ({ ...head, lsType: 'external', id: r.route.network, prefix: r.route.prefix, metric: r.metric ?? this.defaultMetric ?? (r.source.protocol === 'bgp' ? 1 : 20), ...(r.metricType === 1 ? { metricType: 1 as const } : {}), ...(r.tag ? { tag: r.tag } : {}) })));
    const sevens: Lsa[] = [];
    for (const area of areas) {
      if (this.areaType(area) !== 'nssa') continue;
      if (!(this.areaConfig.get(area)!.noRedistribution && this.isAbr)) sevens.push(...externals.map((l): Lsa => ({ ...l, lsType: 'nssa', area })));
      // A plain NSSA gets no default route by itself; it has to be asked for.
      if (this.areaConfig.get(area)!.nssaDefault && (this.isAbr || this.host.hasNonOspfDefault())) sevens.push({ ...head, lsType: 'nssa', area, id: this.anywhere, prefix: 0, metric: 1 });
    }
    this.announce(['nssa'], sevens);
    const { metric, metricType, routeMap } = this.defaultOptions;
    if (this.defaultOriginate && (this.defaultAlways || this.host.hasNonOspfDefault()) && (routeMap === undefined || (this.host.mapHits?.(routeMap) ?? true))) externals.push({ ...head, lsType: 'external', id: this.anywhere, prefix: 0, metric: metric ?? 1, ...(metricType === 1 ? { metricType } : {}), tag: this.pid });
    for (const l of this.collapse(this.translated(), true)) if (!externals.some((e) => e.id === l.id && e.prefix === l.prefix)) externals.push(l);
    this.announce(['external'], areas.some((a) => this.areaType(a) === 'normal') ? externals.map((l) => (far ? { ...l, metric: 16_711_680 } : l)) : []);
  }

  /** `summary-address`: the outside routes inside it become one, at the best metric among them. */
  private collapse(list: ExternalLsa[], more = false): ExternalLsa[] {
    if (!more) this.outsideNull = [];
    let left = list;
    for (const x of this.summaryAddresses) {
      const parts = left.filter((l) => l.prefix >= x.prefix && networkAddress(l.id, x.prefix) === x.network);
      if (!parts.length) continue;
      left = left.filter((l) => !parts.includes(l));
      if (!x.advertise) continue;
      const best = parts.reduce((a, b) => (b.metric < a.metric ? b : a));
      const { tag: _tag, ...rest } = best;
      left.push({ ...rest, id: x.network, prefix: x.prefix, ...(x.tag !== undefined ? { tag: x.tag } : {}) });
      this.outsideNull.push({ code: 'O', network: x.network, prefix: x.prefix, ad: this.distances.external ?? this.distance, metric: best.metric, discard: true, learnedAt: 0, process: this.pid });
    }
    return left;
  }
  private outsideNull: Route[] = [];

  /** Type 7 to type 5: of an NSSA's border routers, the one with the highest router ID does it. */
  private translated(): ExternalLsa[] {
    if (!this.isAbr) return [];
    const out: ExternalLsa[] = [];
    for (const area of this.areas) {
      if (this.areaType(area) !== 'nssa') continue;
      const tree = this.trees.get(area);
      const rivals = [...this.lsdb.values()].filter((l): l is RouterLsa => l.lsType === 'router' && l.area === area && !!l.abr && l.advRouter !== this.routerId && !!tree?.routers.has(l.advRouter));
      if (rivals.some((l) => ipToInt(l.advRouter) > ipToInt(this.routerId!))) continue;
      for (const l of this.lsdb.values()) {
        if (l.lsType !== 'nssa' || l.area !== area || l.advRouter === this.routerId || l.prefix === 0 || !tree?.routers.has(l.advRouter)) continue;
        if (!out.some((e) => e.id === l.id && e.prefix === l.prefix)) out.push({ lsType: 'external', id: l.id, prefix: l.prefix, metric: l.metric, ...(l.metricType === 1 ? { metricType: 1 as const } : {}), ...(l.tag ? { tag: l.tag } : {}), advRouter: this.routerId!, seq: 0, originatedAt: 0 });
      }
    }
    return out;
  }

  /** A border router's type 3 and type 4 LSAs: what each area hears about the others. */
  private summarize(table: Map<string, NetPath>): void {
    const wanted: Lsa[] = [];
    this.nullRoutes = [];
    if (this.isAbr) {
      const head = { advRouter: this.routerId!, seq: 0, originatedAt: 0 };
      const inside = new Map<number, Map<string, NetPath>>();
      for (const tree of this.trees.values()) {
        const nets = new Map<string, NetPath>();
        for (const n of [...tree.own, ...tree.nets.values()]) {
          const key = `${n.network}/${n.prefix}`;
          const have = nets.get(key);
          if (!have || n.cost < have.cost) nets.set(key, n);
        }
        // `area range`: the parts are hidden behind one network, at the cost of the nearest of them.
        for (const r of this.areaConfig.get(tree.area)?.ranges ?? []) {
          const parts = [...nets].filter(([, n]) => n.prefix >= r.prefix && networkAddress(n.network, r.prefix) === r.network);
          if (!parts.length) continue;
          for (const [k] of parts) nets.delete(k);
          if (!r.advertise) continue;
          const cost = Math.min(...parts.map(([, n]) => n.cost));
          nets.set(`${r.network}/${r.prefix}`, { network: r.network, prefix: r.prefix, cost, hops: [] });
          this.nullRoutes.push({ code: 'O', network: r.network, prefix: r.prefix, ad: this.distance, metric: cost, discard: true, learnedAt: 0, process: this.pid });
        }
        inside.set(tree.area, nets);
      }
      for (const area of this.areas) {
        const conf = this.areaConfig.get(area);
        const stubby = this.areaType(area) !== 'normal';
        if (stubby && (this.areaType(area) === 'stub' || conf!.noSummary)) wanted.push({ ...head, lsType: 'summary', area, id: this.anywhere, prefix: 0, metric: conf!.defaultCost ?? 1 });
        if (stubby && conf!.noSummary) continue;
        const here = inside.get(area);
        const seen = new Set<string>();
        const tell = (n: NetPath, from: number) => {
          const key = `${n.network}/${n.prefix}`;
          // Never back into the area it came from, nor over a way out through it.
          if (!this.listed(this.areaConfig.get(from)?.filterOut, n) || !this.listed(conf?.filterIn, n)) return;
          if (seen.has(key) || here?.has(key) || n.hops.some((h) => this.ifaces.get(h.iface)?.area === area)) return;
          seen.add(key);
          wanted.push({ ...head, lsType: 'summary', area, id: n.network, prefix: n.prefix, metric: this.maxed && this.maxMetric!.summary ? 16_711_680 : n.cost });
        };
        for (const [from, nets] of inside) if (from !== area) for (const n of nets.values()) tell(n, from);
        // Only the backbone passes on what it heard from other border routers.
        if (area !== 0) for (const n of table.values()) if (n.interArea && n.prefix > 0) tell(n, 0);
        if (stubby) continue;
        for (const [rid, path] of this.asbrs) {
          if (rid === this.routerId || path.area === area || (path.inter && area === 0)) continue;
          wanted.push({ ...head, lsType: 'asbr-summary', area, id: rid, metric: path.cost });
        }
      }
    }
    this.announce(['summary', 'asbr-summary'], wanted);
  }

  private listed(prefixList: string | undefined, n: { network: Ipv4Address; prefix: number }): boolean {
    return prefixList === undefined || this.host.permits({ direction: 'in', kind: 'prefix', list: prefixList }, n.network, n.prefix, {});
  }

  /** Routes taken in from elsewhere. Without `subnets`, only classful networks; never a default route. */
  private redistributed(): OfferedRoute[] {
    const own = new Set([...this.ifaces.values()].flatMap((oi) => netsOf(oi.iface).map((n) => `${networkAddress(n.address, n.prefix)}/${n.prefix}`)));
    return this.host.offered(this.redistribute.values()).filter(({ route, source }) => route.prefix > 0 && (source.subnets || route.prefix <= classfulPrefix(route.network)) && !own.has(`${route.network}/${route.prefix}`) && admits(this.host, this.filters, 'out', route, { tag: route.tag, metric: route.metric }, undefined, `${source.protocol}${source.id !== undefined ? ` ${source.id}` : ''}`));
  }

  /** An autonomous system boundary router brings outside routes in. */
  get isAsbr(): boolean {
    return this.redistribute.size > 0 || this.defaultOriginate || (this.isAbr && this.areas.some((a) => this.areaType(a) === 'nssa'));
  }

  // ---------------------------------------------------------------- SPF

  /** The last shortest path tree of each area. */
  private readonly trees = new Map<number, AreaTree>();
  /** AS boundary routers and the way to them, in this area or through a border router. */
  private readonly asbrs = new Map<Ipv4Address, RouterPath & { area: number; inter: boolean }>();
  private nullRoutes: Route[] = [];

  /** Dijkstra over an area's router and network vertices, with equal-cost paths kept. */
  private tree(area: number): AreaTree {
    const rid = this.routerId!;
    const routers = new Map<Ipv4Address, RouterLsa>();
    const networks = new Map<Ipv4Address, NetworkLsa>();
    for (const l of this.lsdb.values()) {
      if (l.area !== area) continue;
      if (l.lsType === 'router') routers.set(l.advRouter, l);
      else if (l.lsType === 'network') networks.set(this.v6 ? `${l.advRouter}/${l.id}` : l.id, l);
    }
    type Vertex = { key: string; cost: number; hops: NextHop[] };
    const done = new Map<string, Vertex>();
    const open = new Map<string, Vertex>([[`R:${rid}`, { key: `R:${rid}`, cost: 0, hops: [] }]]);
    const relax = (key: string, cost: number, hops: NextHop[]) => {
      if (done.has(key)) return;
      const cur = open.get(key);
      if (!cur || cost < cur.cost) open.set(key, { key, cost, hops: [...hops] });
      else if (cost === cur.cost) for (const h of hops) if (!cur.hops.some((x) => x.iface === h.iface && x.gw === h.gw)) cur.hops.push(h);
    };
    while (open.size) {
      const v = [...open.values()].reduce((a, b) => (b.cost < a.cost ? b : a));
      open.delete(v.key);
      done.set(v.key, v);
      const [kind, id = ''] = v.key.split(/:(.*)/);
      const root = v.key === `R:${rid}`;
      if (kind === 'R') {
        const lsa = routers.get(id);
        for (const link of lsa?.links ?? []) {
          if (link.type === 'p2p') {
            const back = routers.get(link.id)?.links.some((l) => l.type === 'p2p' && l.id === id);
            if (!back) continue;
            let hops = v.hops;
            if (root) {
              const oi = [...this.ifaces.values()].find((o) => o.area === area && this.dataOf(o) === link.data);
              const n = oi?.neighbors.get(link.id);
              if (!oi || !n) continue;
              hops = oi.virtual ? oi.virtual.hops : [{ iface: oi.iface, gw: n.address }];
            }
            relax(`R:${link.id}`, v.cost + link.cost, hops);
          } else if (link.type === 'transit') {
            if (!networks.get(link.id)?.attached.includes(id)) continue;
            let hops = v.hops;
            if (root) {
              const oi = [...this.ifaces.values()].find((o) => o.area === area && this.dataOf(o) === link.data);
              if (!oi) continue;
              hops = [{ iface: oi.iface }];
            }
            relax(`N:${link.id}`, v.cost + link.cost, hops);
          }
        }
      } else {
        const net = networks.get(id)!;
        for (const r of net.attached) {
          const link = routers.get(r)?.links.find((l) => l.type === 'transit' && l.id === id);
          if (!link || link.type !== 'transit') continue;
          // Directly attached network: the next hop is that router's own address on it.
          const hops = v.hops.map((h) => (h.gw ? h : { iface: h.iface, gw: this.v6 ? this.ifaces.get(h.iface)?.neighbors.get(r)?.address : link.data }));
          relax(`R:${r}`, v.cost, hops);
        }
      }
    }

    const out: AreaTree = { area, nets: new Map(), routers: new Map(), own: [] };
    for (const oi of this.ifaces.values()) {
      if (oi.area !== area || oi.virtual) continue;
      const type = this.networkType(oi.iface);
      // A loopback and a point-to-multipoint interface are known by their address alone (RFC 2328, 12.4.1.4).
      const spot = !this.v6 && type === 'point-to-multipoint' && !oi.passive;
      const host = type === 'loopback' || spot;
      for (const { address, prefix } of netsOf(oi.iface)) out.own.push({ network: host ? address : networkAddress(address, prefix), prefix: host ? (this.v6 ? 128 : 32) : prefix, cost: spot ? 0 : this.v6 && type === 'loopback' ? 0 : this.cost(oi.iface), hops: [] });
    }
    for (const v of done.values()) {
      if (v.key === `R:${rid}`) continue;
      const [kind, id = ''] = v.key.split(/:(.*)/);
      if (kind === 'N') {
        const net = networks.get(id)!;
        // A mask of 32 bits says the link itself is not to be reached (prefix suppression).
        if (!this.v6 && net.prefix < 32) offer(out.nets, { network: networkAddress(id, net.prefix), prefix: net.prefix, cost: v.cost, hops: v.hops });
        continue;
      }
      out.routers.set(id, { cost: v.cost, hops: v.hops });
      for (const link of routers.get(id)?.links ?? []) if (link.type === 'stub') offer(out.nets, { network: link.id, prefix: link.prefix, cost: v.cost + link.cost, hops: v.hops });
    }
    if (this.v6) for (const l of this.lsdb.values()) {
      if (l.lsType !== 'prefix' || l.area !== area) continue;
      const v = done.get(l.ref === 'router' ? `R:${l.advRouter}` : `N:${l.advRouter}/${l.id}`);
      if (v && l.advRouter + l.ref !== `${rid}router`) for (const p of l.prefixes) if (!p.host) offer(out.nets, { network: p.network, prefix: p.prefix, cost: v.cost + p.cost, hops: v.hops });
    }
    return out;
  }

  /** The routing table: inside the areas first, then other areas, then routes from outside OSPF. */
  private calculate(): Route[] {
    const rid = this.routerId!;
    this.trees.clear();
    for (const area of this.areas) this.trees.set(area, this.tree(area));
    const best = new Map<string, NetPath>();
    for (const tree of this.trees.values()) for (const n of tree.nets.values()) offer(best, n);

    // A border router only believes what it hears on the backbone, or areas would loop through each other.
    const own = new Set([...this.trees.values()].flatMap((t) => t.own.map((n) => `${n.network}/${n.prefix}`)));
    const ranges = new Set(this.isAbr ? [...this.areaConfig.values()].flatMap((a) => a.ranges.map((r) => `${r.network}/${r.prefix}`)) : []);
    this.asbrs.clear();
    const reached = (id: Ipv4Address, path: RouterPath & { area: number; inter: boolean }) => {
      const have = this.asbrs.get(id);
      if (!have || (path.inter === have.inter ? path.cost < have.cost : have.inter)) this.asbrs.set(id, path);
    };
    for (const l of this.lsdb.values()) {
      if (l.lsType !== 'router' || !l.asbr || l.advRouter === rid) continue;
      const path = this.trees.get(l.area!)?.routers.get(l.advRouter);
      if (path) reached(l.advRouter, { ...path, area: l.area!, inter: false });
    }
    for (const l of this.lsdb.values()) {
      if ((l.lsType !== 'summary' && l.lsType !== 'asbr-summary') || l.advRouter === rid || (this.isAbr && l.area !== 0)) continue;
      const border = this.trees.get(l.area!)?.routers.get(l.advRouter);
      if (!border) continue;
      if (l.lsType === 'asbr-summary') {
        if (l.id !== rid) reached(l.id, { cost: border.cost + l.metric, hops: border.hops, area: l.area!, inter: true });
      } else if (!own.has(`${l.id}/${l.prefix}`) && !ranges.has(`${l.id}/${l.prefix}`)) offer(best, { network: l.id, prefix: l.prefix, cost: border.cost + l.metric, hops: border.hops, interArea: true });
    }
    // The metric of a type 2 external stays as advertised, whatever the internal path cost.
    for (const l of this.lsdb.values()) {
      if ((l.lsType !== 'external' && l.lsType !== 'nssa') || l.advRouter === rid) continue;
      const asbr = l.lsType === 'nssa' ? this.trees.get(l.area!)?.routers.get(l.advRouter) : this.asbrs.get(l.advRouter);
      if (!asbr) continue;
      const nssa = l.lsType === 'nssa';
      if (l.metricType === 1) offer(best, { network: l.id, prefix: l.prefix, cost: l.metric + asbr.cost, hops: asbr.hops, external: 1, nssa, tag: l.tag });
      else offer(best, { network: l.id, prefix: l.prefix, cost: l.metric, hops: asbr.hops, external: 2, via: asbr.cost, nssa, tag: l.tag });
    }
    this.summarize(best);

    const routes: Route[] = [];
    const seen = new Set<string>();
    const since = (k: string) => {
      seen.add(k);
      if (!this.learnedAt.has(k)) this.learnedAt.set(k, this.host.clock);
      return this.learnedAt.get(k);
    };
    for (const [k, r] of best) {
      const ad = (r.external ? this.distances.external : r.interArea ? this.distances.inter : this.distances.intra) ?? this.distance;
      const facts: RouteFacts = { tag: r.tag, metric: r.cost, types: r.external ? ['external', `external type-${r.external}`] : ['internal'] };
      // `distribute-list in` keeps a route out of the table; the database still has it.
      const hops = this.filters.length ? r.hops.filter((h) => admits(this.host, this.filters, 'in', r, { ...facts, nextHop: h.gw, iface: realOf(h.iface).name }, h.iface)) : r.hops;
      if (!hops.length) continue;
      const learnedAt = since(k);
      for (const h of hops.slice(0, this.maximumPaths)) {
        routes.push({ code: 'O', network: r.network, prefix: r.prefix, ad, metric: r.cost, nextHop: h.gw, iface: realOf(h.iface), ...(r.tag ? { tag: r.tag } : {}), ...(r.external ? { external: true, metricType: r.external, ...(r.nssa ? { nssa: true } : {}) } : r.interArea ? { interArea: true } : {}), learnedAt, process: this.pid });
      }
    }
    for (const r of [...this.nullRoutes, ...this.outsideNull]) if (!best.has(`${r.network}/${r.prefix}`)) routes.push({ ...r, learnedAt: since(`${r.network}/${r.prefix}`) });
    for (const k of [...this.learnedAt.keys()]) if (!seen.has(k)) this.learnedAt.delete(k);
    return routes;
  }

  /** Border and boundary routers and the way to them, for `show ip ospf border-routers`. */
  borderRouters(): { rid: Ipv4Address; cost: number; hops: NextHop[]; area: number; inter: boolean; abr: boolean; asbr: boolean }[] {
    const out = [...this.asbrs].map(([rid, p]) => ({ rid, ...p, asbr: true, abr: false }));
    for (const l of this.lsdb.values()) {
      if (l.lsType !== 'router' || !l.abr || l.advRouter === this.routerId) continue;
      const path = this.trees.get(l.area!)?.routers.get(l.advRouter);
      if (!path) continue;
      const have = out.find((x) => x.rid === l.advRouter && x.area === l.area);
      if (have) have.abr = true;
      else out.push({ rid: l.advRouter, ...path, area: l.area!, inter: false, abr: true, asbr: !!l.asbr });
    }
    return out;
  }

  neighbors(): { oi: OspfInterface; n: OspfNeighbor }[] {
    return [...this.ifaces.values()].flatMap((oi) => [...oi.neighbors.values()].map((n) => ({ oi, n })));
  }

  /** The interface state column: DR, BDR, DROTHER, WAIT, P2P or LOOP. */
  interfaceState(oi: OspfInterface): string {
    const type = this.networkType(oi.iface);
    if (type === 'loopback') return 'LOOP';
    if (type === 'point-to-point') return 'P2P';
    if (type === 'point-to-multipoint') return 'P2MP';
    if (oi.age < WAIT_ROUNDS) return 'WAIT';
    const me = this.self(oi);
    return oi.dr === me ? 'DR' : oi.bdr === me ? 'BDR' : 'DROTHER';
  }

  /**
   * Seconds until a neighbor on this interface would be declared dead. A live neighbor's hello restarts the
   * timer every hello interval, so it only ever runs down that far.
   */
  deadIn(oi: OspfInterface): number {
    return this.deadInterval(oi.iface) - (Math.floor(this.host.clock / 1000) % Math.max(1, this.helloInterval(oi.iface)));
  }

  /** The neighbor state as `show ip ospf neighbor` prints it: FULL/DR, 2WAY/DROTHER, FULL/  -. */
  neighborState(oi: OspfInterface, n: OspfNeighbor): string {
    if (this.direct(oi.iface)) return `${n.state}/  -`;
    const role = this.who(n) === oi.dr ? 'DR' : this.who(n) === oi.bdr ? 'BDR' : 'DROTHER';
    return `${n.state}/${role}`;
  }
}

// ---------------------------------------------------------------- show commands

function routerIdOf(oi: OspfInterface, address: Ipv4Address, self: OspfProcess): Ipv4Address {
  if (address === oi.iface.ip?.address) return self.routerId!;
  return [...oi.neighbors.values()].find((n) => n.address === address)?.routerId ?? address;
}

export function showOspfNeighbor(processes: OspfProcess[]): string {
  const rows = processes.flatMap((p) =>
    p.neighbors().map(({ oi, n }) => {
      const left = p.deadIn(oi);
      const dead = `00:${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      const pri = p.networkType(oi.iface).startsWith('point-to') ? 0 : n.priority;
      return `${n.routerId.padEnd(16)}${String(pri).padStart(3)}   ${p.neighborState(oi, n).padEnd(16)}${dead.padEnd(12)}${n.address.padEnd(16)}${oi.iface.name}`;
    }),
  );
  return ['', 'Neighbor ID     Pri   State           Dead Time   Address         Interface', ...rows].join('\n');
}

export function showOspfInterfaceBrief(processes: OspfProcess[]): string {
  const rows = processes.flatMap((p) =>
    [...p.ifaces.values()].map((oi) => {
      const ip = `${oi.iface.ip!.address}/${oi.iface.ip!.prefix}`;
      const full = [...oi.neighbors.values()].filter((n) => n.state === 'FULL').length;
      return `${shortName(oi.iface.name).padEnd(13)}${String(p.pid).padEnd(6)}${String(oi.area).padEnd(16)}${ip.padEnd(19)}${String(p.cost(oi.iface)).padEnd(6)}${p.interfaceState(oi).padEnd(6)}${full}/${oi.neighbors.size}`;
    }),
  );
  return ['Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C', ...rows].join('\n');
}

export function showOspfInterface(p: OspfProcess, i: Interface): string {
  const oi = p.ifaces.get(i);
  if (!oi) return `${i.name} is ${i.isUp ? 'up' : 'down'}, line protocol is ${i.isUp ? 'up' : 'down'}\n  OSPF not enabled on this interface`;
  const type = p.networkType(i);
  const lines = [
    `${i.name} is up, line protocol is up`,
    `  Internet Address ${i.ip!.address}/${i.ip!.prefix}, Area ${oi.area}, Attached via ${i.ospf?.process ? 'Interface Enable' : 'Network Statement'}`,
    `  Process ID ${p.pid}, Router ID ${p.routerId ?? NO_DR}, Network Type ${type === 'point-to-multipoint' ? 'POINT_TO_MULTIPOINT' : type.replace(/-/g, '_').toUpperCase()}, Cost: ${p.cost(i)}`,
  ];
  if (type === 'loopback') return [...lines, '  Loopback interface is treated as a stub Host'].join('\n');
  const state = p.interfaceState(oi);
  lines.push(`  Transmit Delay is ${i.ospf?.transmitDelay ?? 1} sec, State ${state === 'WAIT' ? 'WAITING' : state === 'P2P' ? 'POINT_TO_POINT' : state === 'P2MP' ? 'POINT_TO_MULTIPOINT' : state}${type.endsWith('broadcast') ? `, Priority ${p.priority(i)}` : ''}`);
  if (type.endsWith('broadcast')) {
    if (oi.dr !== NO_DR) lines.push(`  Designated Router (ID) ${routerIdOf(oi, oi.dr, p)}, Interface address ${oi.dr}`);
    else lines.push('  No designated router on this network');
    if (oi.bdr !== NO_DR) lines.push(`  Backup Designated router (ID) ${routerIdOf(oi, oi.bdr, p)}, Interface address ${oi.bdr}`);
    else lines.push('  No backup designated router on this network');
  }
  lines.push(`  Timer intervals configured, Hello ${i.ospf?.helloMultiplier ? `${Math.round(1000 / i.ospf.helloMultiplier)} msec` : p.helloInterval(i)}, Dead ${p.deadInterval(i)}, Wait ${p.deadInterval(i)}, Retransmit ${i.ospf?.retransmit ?? 5}`);
  const auth = p.authType(i, oi.area);
  if (oi.passive) lines.push('    No Hellos (Passive interface)');
  else lines.push(`    Hello due in 00:00:0${Math.max(0, Math.min(9, Math.ceil(p.helloInterval(i)) - 1))}`);
  const full = [...oi.neighbors.values()].filter((n) => n.state === 'FULL');
  lines.push(`  Neighbor Count is ${oi.neighbors.size}, Adjacent neighbor count is ${full.length}`);
  for (const n of full) lines.push(`    Adjacent with neighbor ${n.routerId}${n.address === oi.dr ? '  (Designated Router)' : n.address === oi.bdr ? '  (Backup Designated Router)' : ''}`);
  if (auth === 'simple') lines.push('  Simple password authentication enabled');
  if (auth === 'message-digest') lines.push('  Cryptographic authentication enabled', `    ${i.ospf?.mdKeys?.length ? `Youngest key id is ${i.ospf.mdKeys.at(-1)!.id}` : 'No key configured, using default key id 0'}`);
  return lines.join('\n');
}

const areaName = (a: number) => (a === 0 ? 'BACKBONE(0)' : String(a));

/** `2 normal 1 stub 0 nssa`. */
function areaCounts(p: OspfProcess): string {
  const count = (t: AreaType) => p.areas.filter((a) => p.areaType(a) === t).length;
  return `Number of areas in this router is ${p.areas.length}. ${count('normal')} normal ${count('stub')} stub ${count('nssa')} nssa`;
}

export function showIpOspf(p: OspfProcess): string {
  const role = p.isAbr ? (p.isAsbr ? 'area border and autonomous system boundary' : 'area border') : 'autonomous system boundary';
  return [
    ` Routing Process "ospf ${p.pid}" with ID ${p.routerId ?? NO_DR}`,
    ' Start time: 00:00:00.000, Time elapsed: 00:00:00.000',
    ' Supports only single TOS(TOS0) routes',
    ' Supports opaque LSA',
    p.isAbr || p.isAsbr ? ` It is an ${role} router` : '',
    ...(p.shutdown ? [' Routing Process is shut down'] : []),
    p.maxed ? ' Originating router-LSAs with maximum metric' : ' Router is not originating router-LSAs with maximum metric',
    ...(p.maxed ? [`    Condition: ${p.maxMetric!.onStartup !== undefined ? `on startup for ${p.maxMetric!.onStartup} seconds` : 'always'}, State: active`] : []),
    ` Reference bandwidth unit is ${p.referenceBandwidth} mbps`,
    ` ${areaCounts(p)}`,
    ...p.areas.flatMap((a) => {
      const conf = p.areaConfig.get(a);
      return [
        `    Area ${areaName(a)}`,
        `        Number of interfaces in this area is ${[...p.ifaces.values()].filter((oi) => oi.area === a).length}`,
        ...(conf?.type === 'stub' ? [`        It is a stub area${conf.noSummary ? ', no summary LSA in this area' : ''}`] : conf?.type === 'nssa' ? [`        It is a NSSA area${conf.noSummary ? ', no summary LSA in this area' : ''}`] : []),
        ...(conf && conf.type !== 'normal' && p.isAbr ? [`        Generates stub default route with cost ${conf.defaultCost ?? 1}`] : []),
        `        Area has ${conf?.auth === 'message-digest' ? 'message digest' : conf?.auth === 'simple' ? 'simple password' : 'no'} authentication`,
        ...(conf?.ranges.length ? ['        Area ranges are', ...conf.ranges.map((r) => `           ${r.network}/${r.prefix} ${r.advertise ? 'Active Advertise' : 'Active DoNotAdvertise'}`)] : []),
      ];
    }),
  ]
    .filter(Boolean)
    .join('\n');
}

function checksum(l: Lsa): string {
  let h = 0;
  for (const c of JSON.stringify({ ...l, originatedAt: 0 })) h = (h * 31 + c.charCodeAt(0)) & 0xffff;
  return `0x${h.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function showOspfDatabase(p: OspfProcess, now: number, by?: Ipv4Address): string {
  const age = (l: Lsa) => String(Math.min(3600, Math.floor((now - l.originatedAt) / 1000)));
  const seq = (l: Lsa) => `0x${l.seq.toString(16).toUpperCase()}`;
  const all = [...p.lsdb.values()].filter((l) => by === undefined || l.advRouter === by).sort((x, y) => (/^\d+$/.test(x.id) || /^\d+$/.test(y.id) ? Number(x.id) - Number(y.id) : compareIp(x.id, y.id)));
  const of = (type: Lsa['lsType'], area?: number) => all.filter((l) => l.lsType === type && l.area === area);
  const line = (l: Lsa) => `${l.id.padEnd(16)}${l.advRouter.padEnd(16)}${age(l).padEnd(12)}${seq(l).padEnd(11)}${checksum(l)}`;
  const heading = 'Link ID         ADV Router      Age         Seq#       Checksum';
  const out = ['', `            OSPF Router with ID (${p.routerId ?? NO_DR}) (Process ID ${p.pid})`];
  for (const area of p.areas) {
    const block = (title: string, list: Lsa[], extra = '', tail: (l: Lsa) => string = () => '') => {
      if (list.length) out.push('', `                ${title} (Area ${area})`, '', heading + extra, ...list.map((l) => line(l) + tail(l)));
    };
    block('Router Link States', of('router', area), ' Link count', (l) => `   ${(l as RouterLsa).links.length}`);
    block('Net Link States', of('network', area));
    block('Summary Net Link States', of('summary', area));
    block('Summary ASB Link States', of('asbr-summary', area));
    block('Type-7 AS External Link States', of('nssa', area), ' Tag', (l) => ` ${(l as NssaLsa).tag ?? 0}`);
  }
  const ext = of('external');
  if (ext.length) out.push('', '                Type-5 AS External Link States', '', `${heading} Tag`, ...ext.map((l) => `${line(l)} ${(l as ExternalLsa).tag ?? 0}`));
  return out.join('\n');
}

export function showIpProtocols(processes: OspfProcess[]): string {
  const out: string[] = ['*** IP Routing is NSF aware ***', ''];
  for (const p of processes) {
    out.push(
      `Routing Protocol is "ospf ${p.pid}"`,
      ...filterText(p.filters),
      `  Router ID ${p.routerId ?? NO_DR}`,
      ...(p.isAbr || p.isAsbr ? [`  It is an ${[p.isAbr && 'area border', p.isAsbr && 'autonomous system boundary'].filter(Boolean).join(' and ')} router`] : []),
      `  ${areaCounts(p)}`,
      `  Maximum path: ${p.maximumPaths}`,
      '  Routing for Networks:',
      ...p.networks.map((n) => `    ${n.address} ${n.wildcard} area ${n.area}`),
    );
    const enabled = [...p.ifaces.values()].filter((oi) => oi.iface.ospf?.process);
    for (const a of new Set(enabled.map((oi) => oi.area))) out.push(`  Routing on Interfaces Configured Explicitly (Area ${a}):`, ...enabled.filter((oi) => oi.area === a).map((oi) => `    ${oi.iface.name}`));
    const passive = [...p.ifaces.values()].filter((oi) => oi.passive);
    if (passive.length) out.push('  Passive Interface(s):', ...passive.map((oi) => `    ${oi.iface.name}`));
    out.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
    const sources = new Set(p.routes.map((r) => r.nextHop).filter((x): x is string => !!x));
    for (const s of sources) {
      const rid = p.neighbors().find(({ n }) => n.address === s)?.n.routerId ?? s;
      out.push(`    ${rid.padEnd(16)}${String(p.distance).padEnd(14)}00:00:12`);
    }
    const { intra, inter, external } = p.distances;
    if (intra ?? inter ?? external) out.push(`  Distance: intra-area ${intra ?? p.distance} inter-area ${inter ?? p.distance} external ${external ?? p.distance}`);
    out.push(`  Distance: (default is ${p.distance})`, '');
  }
  return out.join('\n');
}

/** `show ip ospf virtual-links`. */
export function showVirtualLinks(p: OspfProcess): string {
  const out: string[] = [];
  for (const [area, conf] of p.areaConfig) {
    for (const rid of conf.virtualLinks) {
      const oi = [...p.ifaces.values()].find((x) => x.virtual?.area === area && x.virtual.routerId === rid);
      const n = oi && [...oi.neighbors.values()][0];
      out.push(`Virtual Link ${oi?.iface.name ?? 'OSPF_VL'} to router ${rid} is ${oi ? 'up' : 'down'}`, '  Run as demand circuit', '  DoNotAge LSA allowed.', `  Transit area ${area}${oi ? `, via interface ${oi.virtual!.hops[0]!.iface.name}` : ''}`);
      if (oi) out.push(' Topology-MTID    Cost    Disabled     Shutdown      Topology Name', `        0           ${String(oi.virtual!.cost).padEnd(10)}no          no            Base`, '  Transmit Delay is 1 sec, State POINT_TO_POINT,', '  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5', `    Adjacency State ${n ? n.state : 'DOWN'}`);
    }
  }
  return out.join('\n');
}

/** Running-config lines for the process. */
export function ospfConfig(p: OspfProcess): string[] {
  const out = [`${p.v6 ? 'ipv6 ' : ''}router ospf ${p.pid}`];
  if (p.configuredRouterId) out.push(` router-id ${p.configuredRouterId}`);
  if (p.referenceBandwidth !== 100) out.push(` auto-cost reference-bandwidth ${p.referenceBandwidth}`);
  if (p.maximumPaths !== 4) out.push(` maximum-paths ${p.maximumPaths}`);
  if (p.distance !== OSPF_AD) out.push(` distance ${p.distance}`);
  const { intra, inter, external } = p.distances;
  if (intra ?? inter ?? external) out.push(` distance ospf${intra ? ` intra-area ${intra}` : ''}${inter ? ` inter-area ${inter}` : ''}${external ? ` external ${external}` : ''}`);
  if (p.logChanges !== true) out.push(p.logChanges ? ' log-adjacency-changes detail' : ' no log-adjacency-changes');
  if (p.prefixSuppression) out.push(' prefix-suppression');
  if (p.bfdAll) out.push(' bfd all-interfaces');
  if (p.maxMetric) out.push(` max-metric router-lsa${p.maxMetric.external ? ' external-lsa' : ''}${p.maxMetric.includeStub ? ' include-stub' : ''}${p.maxMetric.onStartup !== undefined ? ` on-startup ${p.maxMetric.onStartup}` : ''}${p.maxMetric.summary ? ' summary-lsa' : ''}`);
  for (const x of p.summaryAddresses) out.push(` ${p.v6 ? `summary-prefix ${x.network}/${x.prefix}` : `summary-address ${x.network} ${prefixToMask(x.prefix)}`}${x.advertise ? '' : ' not-advertise'}${x.tag !== undefined ? ` tag ${x.tag}` : ''}`);
  for (const [id, a] of [...p.areaConfig].sort(([x], [y]) => x - y)) {
    if (a.ipsec) out.push(` area ${id} authentication ipsec spi ${a.ipsec.id} md5 ${a.ipsec.key}`);
    if (a.auth) out.push(` area ${id} authentication${a.auth === 'simple' ? '' : ' message-digest'}`);
    if (a.type === 'stub') out.push(` area ${id} stub${a.noSummary ? ' no-summary' : ''}`);
    if (a.type === 'nssa') out.push(` area ${id} nssa${a.noRedistribution ? ' no-redistribution' : ''}${a.nssaDefault ? ' default-information-originate' : ''}${a.noSummary ? ' no-summary' : ''}`);
    if (a.defaultCost !== undefined) out.push(` area ${id} default-cost ${a.defaultCost}`);
    for (const rid of a.virtualLinks) out.push(` area ${id} virtual-link ${rid}`);
    for (const r of a.ranges) out.push(` area ${id} range ${p.v6 ? `${r.network}/${r.prefix}` : `${r.network} ${prefixToMask(r.prefix)}`}${r.advertise ? '' : ' not-advertise'}`);
  }
  for (const [id, a] of p.areaConfig) for (const [dir, name] of [['in', a.filterIn], ['out', a.filterOut]]) if (name) out.push(` area ${id} filter-list prefix ${name} ${dir}`);
  if (p.passiveDefault) out.push(' passive-interface default');
  for (const name of p.passiveDefault ? p.active : p.passive) out.push(` ${p.passiveDefault ? 'no ' : ''}passive-interface ${displayName(name)}`);
  for (const n of p.networks) out.push(` network ${n.address} ${n.wildcard} area ${n.area}`);
  out.push(...[...p.redistribute.values()].map(redistributionConfig));
  if (p.defaultMetric !== undefined) out.push(` default-metric ${p.defaultMetric}`);
  const { metric, metricType, routeMap } = p.defaultOptions;
  if (p.defaultOriginate) out.push(` default-information originate${p.defaultAlways ? ' always' : ''}${metric !== undefined ? ` metric ${metric}` : ''}${metricType ? ` metric-type ${metricType}` : ''}${routeMap ? ` route-map ${routeMap}` : ''}`);
  out.push(...p.filters.map(distributeConfig));
  for (const [ip, x] of p.statics) out.push(` neighbor ${ip}${x.cost !== undefined ? ` cost ${x.cost}` : ''}${x.priority !== undefined ? ` priority ${x.priority}` : ''}`);
  if (p.shutdown) out.push(' shutdown');
  out.push('!');
  return out;
}

function displayName(lower: string): string {
  return displayIfName(lower);
}

