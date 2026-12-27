import { packetFate } from '../core/packet-fate';
import type { MacAddress } from '../core/addressing';
import type { IcmpPacket, Frame, Icmpv6Packet, Icmpv6Type, IpPacket, Ipv6Packet } from '../core/frames';
import { iosIpv6,
  ALL_NODES,
  ALL_ROUTERS,
  eui64Address,
  ipv6InPrefix,
  ipv6MulticastMac,
  ipv6Network,
  isIpv6Multicast,
  isLinkLocal,
  linkLocalFor,
  normaliseIpv6,
  parseIpv6,
  solicitedNode,
  type Ipv6Address,
} from '../core/ipv6';
import { micro } from '../core/latency';
import type { ScheduledEvent } from '../core/scheduler';
import { isPointToPoint, type Interface, type Ipv6InterfaceAddress } from '../devices/device';
import type { PingResult, Route, TracerouteResult } from '../devices/ip-device';
import { toIp } from './convert';

/** RetransTimer: how long an address waits for somebody to object. */
const DAD_MS = 1000;
const UNSPECIFIED: Ipv6Address = '::';
/** How long a Neighbor Solicitation waits for an answer before queued packets are dropped. */
const ND_TIMEOUT_MS = 2_000;
/** What a router advertises unless told otherwise. */
export const RA_LIFETIME = 1800;
export const RA_INTERVAL = 200;

/** Packet counters, for `show ipv6 traffic`. */
export interface Ipv6Stats {
  received: number;
  delivered: number;
  sent: number;
  forwarded: number;
  noRoute: number;
  hopExceeded: number;
  tooBig: number;
  denied: number;
  rpfDrops: number;
  icmpIn: Partial<Record<Icmpv6Type, number>>;
  icmpOut: Partial<Record<Icmpv6Type, number>>;
}

/** A router heard on a link, as it advertised itself. */
export interface HeardRouter {
  address: Ipv6Address;
  mac: MacAddress;
  iface: Interface;
  heardAt: number;
  /** The round it was last heard in. */
  round: number;
  ra: Icmpv6Packet;
}

export interface Ipv6StaticRoute {
  network: Ipv6Address;
  prefix: number;
  nextHop?: Ipv6Address;
  exitInterface?: string;
  ad: number;
}

/** An installed IPv6 route: the same entry as in the IPv4 table, with IPv6 addresses. */
export type Ipv6Route = Route;

export interface NeighborEntry {
  address: Ipv6Address;
  mac: MacAddress;
  iface: Interface;
  learnedAt: number;
  /** Learned from a router advertisement (the neighbor is a router). */
  router?: boolean;
}

interface Path {
  iface: Interface;
  /** The neighbor to resolve: the next hop, or the destination itself when it is on-link. */
  nextHop: Ipv6Address;
  /** Behind another provider edge router: its address and the label it wants. */
  vpn?: Route['vpn'];
}

/** What the stack needs from the device it runs on. */
export interface Ipv6Host {
  readonly interfaces: Interface[];
  /** `ipv6 unicast-routing`: forward packets and send router advertisements. */
  routing(): boolean;
  /** Hop limit for locally originated packets: 64 on IOS, 128 on Windows. */
  readonly hopLimit: number;
  transmit(iface: Interface, dstMac: MacAddress, p: Ipv6Packet): void;
  /** TCP or UDP for us, or an error about what we sent. */
  deliver(p: IpPacket): void;
  /** A firewall decides itself what becomes of a packet that is not Neighbor Discovery. Returns true when it did. */
  intercept(iface: Interface, p: Ipv6Packet): boolean;
  /** Access lists: whether a packet may come in, or go out after being routed. */
  permits(iface: Interface, dir: 'in' | 'out', p: Ipv6Packet): boolean;
  /** Zones of a router: whether a packet may go from one interface to another. No `from`: we send it ourselves. */
  /** The MTU a packet is too long for on an interface, if it is. */
  tooLong(p: Ipv6Packet, iface: Interface): number | undefined;
  crosses(from: Interface | undefined, to: Interface, p: Ipv6Packet): boolean;
  /** Addresses that are not ours but are reached through us, such as translated ones. */
  proxies(iface: Interface, address: Ipv6Address): boolean;
  /** Routes something else on this device adds, such as a VPN client. */
  extra(): Ipv6StaticRoute[];
  /** Routes from the routing protocols. */
  dynamic(): Ipv6Route[];
  /** Multicast groups the routing protocols listen to on an interface. */
  listens(iface: Interface): Ipv6Address[];
  /** A packet of a routing protocol. Returns true when it was one. */
  control(iface: Interface, p: IpPacket, frame: Frame): boolean;
  /** A packet to a group that is neither Neighbor Discovery nor a routing protocol's. Returns true when it was dealt with. */
  group(iface: Interface, p: IpPacket): boolean;
  /** Sends to a group: out of every interface that carries multicast. False when there is none. */
  toGroup(build: (src: Ipv6Address) => Ipv6Packet): boolean;
  /** Over the provider's network, for a site behind another provider edge router. */
  toVpn(p: Ipv6Packet, vpn: NonNullable<Route['vpn']>): void;
  /** Something for the device's log. */
  log(line: string): void;
  schedule(delayMs: number, label: string, run: () => void): ScheduledEvent | undefined;
  cancel(e: ScheduledEvent | undefined): void;
  now(): number;
}

/**
 * IPv6 for routers and PCs: link-local and global addresses (static, EUI-64 and SLAAC),
 * Neighbor Discovery in place of ARP, router advertisements, static routes, forwarding with
 * hop limit handling, and the ICMPv6 behind ping and traceroute.
 *
 * Addresses are checked for duplicates when they appear on a link; they work while the check runs
 * (optimistic, RFC 4429). Simplification: neighbors never go stale.
 */
export class Ipv6Stack {
  readonly statics: Ipv6StaticRoute[] = [];
  readonly neighbors: NeighborEntry[] = [];
  /** A host's default router: learned from an RA (link-local) or configured. */
  gateway?: Ipv6Address;
  /** `ipv6 multicast-routing`. */
  multicastRouting = false;
  private pending = new Map<string, { p: Ipv6Packet; transit: boolean }[]>();
  private waiters = new Map<string, { resolve: (p: Icmpv6Packet | undefined) => void; timer?: ScheduledEvent }>();
  private echoId = 1;

  /** What routers on each link advertised: whether to ask DHCPv6, on-link prefixes, and who they are. */
  readonly heard = new Map<Interface, { router: Ipv6Address; managed: boolean; other: boolean; onLink: { network: Ipv6Address; prefix: number }[] }>();
  readonly stats: Ipv6Stats = { received: 0, delivered: 0, sent: 0, forwarded: 0, noRoute: 0, hopExceeded: 0, tooBig: 0, denied: 0, rpfDrops: 0, icmpIn: {}, icmpOut: {} };
  /** Every router heard on our links, by interface and address: `show ipv6 routers`. */
  readonly routers = new Map<string, HeardRouter>();
  private round = 0;
  /** Addresses whose check for duplicates started or ended. */
  private readonly checked = new Map<string, number>();

  constructor(private readonly host: Ipv6Host) {}

  /** Everything this stack puts on a link passes here. */
  private transmit(iface: Interface, dstMac: MacAddress, p: Ipv6Packet, transit = false): void {
    if (!transit) {
      this.stats.sent++;
      if (p.kind === 'icmpv6') this.stats.icmpOut[p.type] = (this.stats.icmpOut[p.type] ?? 0) + 1;
    }
    this.host.transmit(iface, dstMac, p);
  }

  private countIcmp(p: Ipv6Packet): void {
    if (p.kind === 'icmpv6') this.stats.icmpIn[p.type] = (this.stats.icmpIn[p.type] ?? 0) + 1;
  }

  // ---------------------------------------------------------------- addresses

  /** IPv6 runs on an interface once it has an address, `ipv6 enable`, or autoconfig. */
  enabled(i: Interface): boolean {
    const v6 = i.ipv6;
    // A routing protocol turns IPv6 on by itself.
    if (i.ospf6?.process || i.rip6?.length || Object.values(i.eigrp6 ?? {}).some((e) => e.enabled)) return true;
    return v6 !== undefined && (v6.enabled || v6.addresses.length > 0 || !!v6.autoconfig || !!v6.linkLocal || !!v6.unnumbered);
  }

  linkLocal(i: Interface): Ipv6Address {
    return i.ipv6?.linkLocal ?? linkLocalFor(i.mac);
  }

  /** Global (and unique local) addresses on an interface. */
  globals(i: Interface): Ipv6InterfaceAddress[] {
    return this.enabled(i) ? (i.ipv6?.addresses ?? []).filter((a) => !a.duplicate) : [];
  }

  activeInterfaces(): Interface[] {
    return this.host.interfaces.filter((i) => i.isUp && this.enabled(i));
  }

  ownsOn(i: Interface, address: Ipv6Address): boolean {
    return this.enabled(i) && ((this.linkLocal(i) === address && !i.ipv6?.linkLocalDuplicate) || this.globals(i).some((a) => a.address === address));
  }

  owns(address: Ipv6Address): boolean {
    return this.activeInterfaces().some((i) => this.ownsOn(i, address));
  }

  /** Multicast groups an interface listens to: all-nodes, all-routers when routing, and a solicited-node group per address. */
  groups(i: Interface): Ipv6Address[] {
    const out = [ALL_NODES, solicitedNode(this.linkLocal(i)), ...this.globals(i).map((a) => solicitedNode(a.address))];
    if (this.host.routing()) out.push(ALL_ROUTERS);
    return [...out, ...this.host.listens(i)];
  }

  // ---------------------------------------------------------------- routing table

  routingTable(): Ipv6Route[] {
    const routes: Ipv6Route[] = [];
    for (const i of this.activeInterfaces()) {
      for (const a of this.globals(i)) {
        routes.push({ code: 'C', network: ipv6Network(a.address, a.prefix), prefix: a.prefix, ad: 0, metric: 0, iface: i });
        // A /128 is its own network: one route, which IOS shows as LC.
        if (a.prefix < 128) routes.push({ code: 'L', network: a.address, prefix: 128, ad: 0, metric: 0, iface: i });
      }
    }
    for (const [iface, h] of this.heard) {
      if (!iface.isUp || !iface.ipv6?.autoconfig) continue;
      for (const n of h.onLink) if (!routes.some((r) => r.code === 'C' && r.network === n.network && r.prefix === n.prefix)) routes.push({ code: 'C', ...n, ad: 0, metric: 0, iface });
    }
    const connected = [...routes];
    const statics: Ipv6StaticRoute[] = [...this.host.extra(), ...(this.host.routing() ? this.statics : this.gateway ? [{ network: '::', prefix: 0, nextHop: this.gateway, ad: 1 }] : [])];
    const candidates: Ipv6Route[] = [];
    for (const s of statics) {
      if (s.exitInterface === 'Null0') {
        candidates.push({ code: 'S', network: s.network, prefix: s.prefix, ad: s.ad, metric: 0, discard: true });
        continue;
      }
      const named = s.exitInterface ? this.host.interfaces.find((i) => i.name === s.exitInterface) : undefined;
      // A host's link-local gateway is reached on its only interface.
      const iface = named ?? (s.nextHop && isLinkLocal(s.nextHop) && !s.exitInterface ? this.activeInterfaces()[0] : undefined);
      if ((s.exitInterface || (s.nextHop && isLinkLocal(s.nextHop))) && !(iface?.isUp && this.enabled(iface))) continue;
      candidates.push({ code: 'S', network: s.network, prefix: s.prefix, ad: s.ad, metric: 0, nextHop: s.nextHop, iface });
    }
    if (this.host.routing()) candidates.push(...this.host.dynamic().filter((r) => r.discard || !r.iface || r.iface.isUp));
    if (this.host.routing()) for (const [iface, h] of this.heard) if (iface.isUp && iface.ipv6?.autoconfigDefault) candidates.push({ code: 'ND', network: '::', prefix: 0, ad: 2, metric: 0, nextHop: h.router, iface });
    const usable = candidates.filter((r) => r.iface || r.discard || this.resolve([...connected, ...candidates], r.nextHop!, 0));
    for (const r of usable) {
      const competing = [...routes, ...usable].filter((o) => o.network === r.network && o.prefix === r.prefix);
      if (competing.every((o) => o.ad >= r.ad)) routes.push(r);
    }
    return routes;
  }

  /** The way to `dst` out of one interface, whatever the routing table prefers. */
  lookupVia(iface: Interface, dst: Ipv6Address): Path | undefined {
    const usual = this.lookup(dst);
    if (!usual || usual.iface === iface || !iface.isUp) return usual;
    if (this.globals(iface).some((a) => ipv6InPrefix(dst, a.address, a.prefix))) return { iface, nextHop: dst };
    const route = this.statics.filter((r) => r.exitInterface === iface.name && r.nextHop && ipv6InPrefix(dst, r.network, r.prefix)).sort((a, b) => b.prefix - a.prefix)[0];
    return route && { iface, nextHop: route.nextHop! };
  }

  lookup(dst: Ipv6Address, table = this.routingTable()): Path | undefined {
    return this.resolve(table, dst, 0);
  }

  private resolve(table: Ipv6Route[], dst: Ipv6Address, depth: number): Path | undefined {
    if (depth > 8) return undefined;
    let best: Ipv6Route | undefined;
    for (const r of table) {
      if (!ipv6InPrefix(dst, r.network, r.prefix)) continue;
      if (!best || r.prefix > best.prefix || (r.prefix === best.prefix && r.ad < best.ad)) best = r;
    }
    if (!best || best.discard) return undefined;
    if (best.code === 'C' || best.code === 'L') return { iface: best.iface!, nextHop: dst };
    if (best.iface) return { iface: best.iface, nextHop: best.nextHop ?? dst, ...(best.vpn ? { vpn: best.vpn } : {}) };
    const via = this.resolve(table, best.nextHop!, depth + 1);
    return via && { ...via };
  }

  addStatic(route: Ipv6StaticRoute): void {
    if (ipv6Network(route.network, route.prefix) !== route.network) throw new Error('Inconsistent address and prefix');
    if (route.nextHop && isLinkLocal(route.nextHop) && !route.exitInterface) throw new Error('Interface has to be specified for a link-local nexthop');
    this.removeStatic(route);
    this.statics.push({ ...route });
  }

  removeStatic(route: Pick<Ipv6StaticRoute, 'network' | 'prefix' | 'nextHop' | 'exitInterface'>): void {
    const k = this.statics.findIndex((r) => r.network === route.network && r.prefix === route.prefix && r.nextHop === route.nextHop && r.exitInterface === route.exitInterface);
    if (k >= 0) this.statics.splice(k, 1);
  }

  /** Adds a global address, rejecting a prefix that overlaps another interface's. */
  addAddress(i: Interface, address: Ipv6Address, prefix: number, eui64 = false): void {
    const addr = eui64 ? eui64Address(address, i.mac) : normaliseIpv6(address);
    if (eui64 && prefix > 64) throw new Error('EUI-64 needs a prefix of /64 or shorter');
    for (const other of this.host.interfaces) {
      if (other === i) continue;
      for (const a of other.ipv6?.addresses ?? []) {
        if (ipv6InPrefix(addr, a.address, Math.min(prefix, a.prefix))) throw new Error(`${ipv6Network(addr, prefix).toUpperCase()}/${prefix} overlaps with ${other.name}`);
      }
    }
    const v6 = (i.ipv6 ??= { enabled: false, addresses: [] });
    v6.addresses = v6.addresses.filter((a) => a.address !== addr);
    v6.addresses.push({ address: addr, prefix, eui64: eui64 || undefined });
  }

  // ---------------------------------------------------------------- ping and traceroute

  ping(dst: Ipv6Address, count = 4, timeoutMs = 2_000, source?: Ipv6Address): PingResult[] {
    const target = normaliseIpv6(dst);
    const id = this.echoId++;
    const results: PingResult[] = Array.from({ length: count }, (_, seq) => ({ seq, success: false, status: 'pending' }));
    const sendNext = (seq: number) => {
      if (seq >= count) return;
      const result = results[seq]!;
      const sentAt = this.host.now();
      const done = () => this.host.schedule(0, `ping ${target} next`, () => sendNext(seq + 1));
      this.expect(`${id}:${seq}`, timeoutMs, (reply) => {
        result.rttMs = micro(this.host.now() - sentAt);
        result.from = reply?.src;
        if (!reply) result.status = 'timeout';
        else if (reply.type === 'echo-reply') Object.assign(result, { status: 'success', success: true, ttl: reply.hopLimit });
        else result.status = reply.type === 'time-exceeded' ? 'ttl-exceeded' : 'unreachable';
        done();
      });
      if (!this.originate(target, (src) => ({ kind: 'icmpv6', type: 'echo-request', src: source ?? src, dst: target, hopLimit: this.host.hopLimit, id, seq }))) {
        this.forget(`${id}:${seq}`);
        result.status = 'no-route';
        done();
      }
    };
    this.host.schedule(0, `ping ${target}`, () => sendNext(0));
    return results;
  }

  traceroute(dst: Ipv6Address, maxHops = 30, probesPerHop = 3, timeoutMs = 2_000, firstTtl = 1): TracerouteResult {
    const target = normaliseIpv6(dst);
    const id = this.echoId++;
    const result: TracerouteResult = { destination: target, hops: [], done: false, reached: false };
    const probe = (ttl: number, n: number) => {
      if (n === 0) result.hops.push({ ttl, probes: [] });
      const hop = result.hops[result.hops.length - 1]!;
      const seq = ttl * probesPerHop + n;
      const sentAt = this.host.now();
      const next = () =>
        this.host.schedule(0, `traceroute ${target} next`, () => {
          if (n + 1 < probesPerHop) return probe(ttl, n + 1);
          const answered = hop.probes.filter((p) => p.from);
          const finished = answered.some((p) => p.from === target || p.unreachable) || ttl >= maxHops;
          if (finished) Object.assign(result, { done: true, reached: answered.some((p) => p.from === target) });
          else probe(ttl + 1, 0);
        });
      this.expect(`${id}:${seq}`, timeoutMs, (reply) => {
        hop.probes.push(reply ? { from: reply.src, rttMs: micro(this.host.now() - sentAt), unreachable: reply.type === 'unreachable' } : {});
        next();
      });
      if (!this.originate(target, (src) => ({ kind: 'icmpv6', type: 'echo-request', src, dst: target, hopLimit: ttl, id, seq }))) {
        this.forget(`${id}:${seq}`);
        hop.probes.push({});
        Object.assign(result, { done: true });
      }
    };
    this.host.schedule(0, `traceroute ${target}`, () => probe(firstTtl, 0));
    return result;
  }

  private expect(key: string, timeoutMs: number, resolve: (p: Icmpv6Packet | undefined) => void): void {
    const waiter: { resolve: typeof resolve; timer?: ScheduledEvent } = { resolve };
    waiter.timer = this.host.schedule(timeoutMs, `timeout v6 ${key}`, () => {
      this.waiters.delete(key);
      resolve(undefined);
    });
    this.waiters.set(key, waiter);
  }

  private forget(key: string): void {
    this.host.cancel(this.waiters.get(key)?.timer);
    this.waiters.delete(key);
  }

  private resolveWaiter(key: string, p: Icmpv6Packet): void {
    const w = this.waiters.get(key);
    if (!w) return;
    this.waiters.delete(key);
    this.host.cancel(w.timer);
    w.resolve(p);
  }

  /** Source address selection: link-local for link-local destinations, else a global address, preferring the exit interface's. */
  sourceFor(iface: Interface, dst: Ipv6Address): Ipv6Address {
    if (isLinkLocal(dst)) return this.linkLocal(iface);
    const lender = iface.ipv6?.unnumbered && this.host.interfaces.find((i) => i.name === iface.ipv6!.unnumbered);
    const own = (this.globals(iface)[0] ?? (lender ? this.globals(lender)[0] : undefined))?.address;
    if (own) return own;
    const any = this.activeInterfaces().flatMap((i) => this.globals(i))[0]?.address;
    return any ?? this.linkLocal(iface);
  }

  /** Sends a packet of our own, from the address of the interface it leaves by. False when there is no route. */
  originate(dst: Ipv6Address, build: (src: Ipv6Address) => Ipv6Packet): boolean {
    if (this.owns(dst)) {
      const p = build(dst);
      this.host.schedule(0, `local ${dst}`, () => this.deliverLocal(p, undefined));
      return true;
    }
    if (isIpv6Multicast(dst)) return this.host.toGroup(build);
    if (isLinkLocal(dst)) return false; // needs an output interface, which this simulator does not ask for
    const path = this.lookup(dst);
    if (!path) return false;
    const p = build(this.sourceFor(path.iface, dst));
    if (this.host.crosses(undefined, path.iface, p)) this.output(p, path);
    return true;
  }

  send(p: Ipv6Packet, via?: Interface): void {
    if (this.owns(p.dst)) {
      this.host.schedule(0, `local ${p.dst}`, () => this.deliverLocal(p, undefined));
      return;
    }
    // Replies to a link-local source go back out the interface the request came in on.
    if (isLinkLocal(p.dst)) {
      if (via) this.output(p, { iface: via, nextHop: p.dst });
      return;
    }
    const path = this.lookup(p.dst);
    if (path && this.host.crosses(undefined, path.iface, p)) this.output(p, path);
    else if (!path) for (const i of this.activeInterfaces().slice(0, 1)) packetFate.drop(i.device, i, p, () => `it has no IPv6 route to ${p.dst}`);
  }

  // ---------------------------------------------------------------- receive path

  /** Does this frame's destination MAC belong to us on `iface`? */
  accepts(i: Interface, dstMac: MacAddress): boolean {
    return dstMac === i.mac || (this.multicastRouting && dstMac.startsWith('3333.')) || this.groups(i).some((g) => ipv6MulticastMac(g) === dstMac);
  }

  receive(iface: Interface, p: Ipv6Packet, frame: Frame): void {
    const proxied = p.kind === 'icmpv6' && p.type === 'ns' && p.target !== undefined && this.host.proxies(iface, p.target);
    if (!this.enabled(iface) || !(proxied || this.accepts(iface, frame.dst))) return;
    this.stats.received++;
    if (!this.host.permits(iface, 'in', p)) {
      this.stats.denied++;
      packetFate.drop(iface.device, iface, p, () => `the IPv6 traffic filter ${iface.trafficFilter?.in ?? ''} (in) refuses it`);
      return this.error('unreachable', p, iface, 'admin');
    }
    if (!this.verified(iface, p)) return;
    if (p.kind === 'icmpv6' && (p.type === 'ns' || p.type === 'na' || p.type === 'rs' || p.type === 'ra')) {
      this.stats.delivered++;
      this.countIcmp(p);
      return this.neighborDiscovery(iface, p, frame);
    }
    if (p.kind === 'ipv6' && (isIpv6Multicast(p.dst) || this.ownsOn(iface, p.dst) || this.owns(p.dst)) && this.host.control(iface, toIp(p), frame)) return void this.stats.delivered++;
    if (isIpv6Multicast(p.dst) && this.host.group(iface, toIp(p))) return;
    if (!isLinkLocal(p.dst) && !isLinkLocal(p.src) && !isIpv6Multicast(p.dst) && this.host.intercept(iface, p)) return;
    if (this.ownsOn(iface, p.dst) || this.owns(p.dst) || (isIpv6Multicast(p.dst) && this.groups(iface).includes(p.dst))) return this.deliverLocal(p, iface);
    if (!this.host.routing() && !isIpv6Multicast(p.dst)) packetFate.drop(iface.device, iface, p, () => `${p.dst} is not one of its addresses and it does not route IPv6${iface.device.kind === 'router' || iface.device.kind === 'switch' ? ' (no "ipv6 unicast-routing")' : ''}`);
    if (!this.host.routing() || isLinkLocal(p.dst) || isLinkLocal(p.src) || isIpv6Multicast(p.dst)) return;
    this.forward(p, iface);
  }

  /** `ipv6 verify unicast source reachable-via`: no route back to the sender, or not out of this interface, means a forged source. */
  private verified(iface: Interface, p: Ipv6Packet): boolean {
    const check = iface.ipv6?.verify;
    if (!check || isLinkLocal(p.src) || p.src === UNSPECIFIED) return true;
    const matches = this.routingTable().filter((r) => r.prefix > 0 && !r.discard && ipv6InPrefix(p.src, r.network, r.prefix));
    const longest = Math.max(-1, ...matches.map((r) => r.prefix));
    const ways = matches.filter((r) => r.prefix === longest).map((r) => r.iface ?? this.lookup(r.nextHop!)?.iface);
    if (check.mode === 'any' ? ways.length > 0 : ways.includes(iface)) return true;
    check.drops++;
    this.stats.rpfDrops++;
    return false;
  }

  private neighborDiscovery(iface: Interface, p: Icmpv6Packet, frame: Frame): void {
    if (p.type === 'ns') {
      if (!p.target || frame.src === iface.mac || !(this.ownsOn(iface, p.target) || this.host.proxies(iface, p.target))) return;
      if (p.src === UNSPECIFIED) {
        // Somebody wants this address too. While we are still asking ourselves, neither may have it.
        if (this.tentative(p.target, iface)) return this.duplicate(iface, p.target);
        return this.transmit(iface, ipv6MulticastMac(ALL_NODES), { kind: 'icmpv6', type: 'na', src: p.target, dst: ALL_NODES, hopLimit: 255, id: 0, seq: 0, target: p.target, mac: iface.mac });
      }
      this.learn(p.src, frame.src, iface);
      this.transmit(iface, frame.src, { kind: 'icmpv6', type: 'na', src: p.target, dst: p.src, hopLimit: 255, id: 0, seq: 0, target: p.target, mac: iface.mac });
      return;
    }
    if (p.type === 'na') {
      if (p.target && p.mac !== iface.mac && this.tentative(p.target, iface) && this.ownsOn(iface, p.target)) return this.duplicate(iface, p.target);
      if (p.target && p.mac) this.learn(p.target, p.mac, iface);
      return;
    }
    if (p.type === 'rs') {
      if (!this.host.routing()) return;
      this.learn(p.src, frame.src, iface);
      this.advertise(iface, p.src, frame.src);
      return;
    }
    this.routers.set(`${iface.name}|${p.src}`, { address: p.src, mac: p.mac ?? frame.src, iface, heardAt: this.host.now(), round: this.round, ra: p });
    // Router advertisement: hosts learn their default router and, with autoconfig on, SLAAC addresses. So does
    // a router, but only on an interface told to (`ipv6 address autoconfig`).
    const wanted = Boolean(iface.ipv6?.autoconfig);
    if (this.host.routing() && !wanted && !iface.dhcp6) return;
    this.learn(p.src, p.mac ?? frame.src, iface, true);
    if (!wanted) return;
    // Of several routers a host takes the one with the highest preference (RFC 4191). A lifetime of zero is no router at all.
    const rank = (x: Icmpv6Packet) => ({ high: 2, low: 0 })[x.preference as 'high'] ?? 1;
    const rivals = [...this.routers.values()].filter((r) => r.iface === iface && r.address !== p.src && r.round >= this.round - 1 && r.ra.lifetime !== 0);
    const best = p.lifetime === 0 ? rivals.sort((a, b) => rank(b.ra) - rank(a.ra))[0]?.address : rivals.some((r) => r.address === this.gateway && rank(r.ra) > rank(p)) ? this.gateway : p.src;
    if (!this.host.routing()) this.gateway = best ?? (this.gateway === p.src ? undefined : this.gateway);
    this.heard.set(iface, { router: p.src, managed: Boolean(p.managed), other: Boolean(p.other), onLink: (p.prefixes ?? []).map((x) => ({ network: ipv6Network(x.prefix, x.length), prefix: x.length })) });
    for (const pre of p.prefixes ?? []) {
      if (pre.length !== 64 || pre.noAuto) continue; // SLAAC only works with a /64
      const address = eui64Address(pre.prefix, iface.mac);
      if (!iface.ipv6!.addresses.some((a) => a.address === address)) iface.ipv6!.addresses.push({ address, prefix: 64, slaac: true });
    }
  }

  // ---------------------------------------------------------------- duplicate address detection

  /** Still being asked about: the clock does not have to run for this, so nothing is scheduled. */
  private tentative(address: Ipv6Address, i: Interface): boolean {
    const since = this.checked.get(this.key(address, i));
    return since !== undefined && this.host.now() < since + (i.ipv6?.nd?.retransmit ?? DAD_MS) * (i.ipv6?.nd?.dad ?? 1);
  }

  /** Asks the link about each new address, once (RFC 4862), from the unspecified address. */
  private checkDuplicates(): void {
    for (const i of this.host.interfaces) {
      if (!i.isUp) {
        // Plugging the cable in again starts over.
        for (const k of [...this.checked.keys()]) if (k.endsWith(`%${i.name}`)) this.checked.delete(k);
        if (i.ipv6?.linkLocalDuplicate) i.ipv6.linkLocalDuplicate = undefined;
        for (const a of i.ipv6?.addresses ?? []) if (a.duplicate) a.duplicate = undefined;
        continue;
      }
      if (!this.enabled(i) || i.kind === 'loopback' || isPointToPoint(i)) continue;
      // An interface nobody set up for IPv6 only has the link-local address made from its own MAC: stay quiet.
      if (!i.ipv6?.addresses.length && !i.ipv6?.autoconfig && !i.ipv6?.linkLocal && !this.host.routing()) continue;
      const mine = [...(i.ipv6?.linkLocalDuplicate ? [] : [this.linkLocal(i)]), ...this.globals(i).map((a) => a.address)];
      for (const address of mine) {
        const key = this.key(address, i);
        if (this.checked.has(key)) continue;
        this.checked.set(key, this.host.now());
        if (i.ipv6?.nd?.dad === 0) continue;
        const group = solicitedNode(address);
        this.transmit(i, ipv6MulticastMac(group), { kind: 'icmpv6', type: 'ns', src: UNSPECIFIED, dst: group, hopLimit: 255, id: 0, seq: 0, target: address });
      }
    }
  }

  private duplicate(i: Interface, address: Ipv6Address): void {
    const own = i.ipv6?.addresses.find((a) => a.address === address);
    if (own) own.duplicate = true;
    else if (i.ipv6) i.ipv6.linkLocalDuplicate = true;
    this.host.log(`%IPV6_ND-4-DUPLICATE: Duplicate address ${iosIpv6(address)} on ${i.name}`);
  }

  /** Sends a router advertisement listing the interface's prefixes. */
  advertise(iface: Interface, dst: Ipv6Address = ALL_NODES, dstMac: MacAddress = ipv6MulticastMac(ALL_NODES)): void {
    const nd = iface.ipv6?.nd;
    const own = this.globals(iface).filter((a) => a.prefix < 128).map((a) => ({ prefix: ipv6Network(a.address, a.prefix), length: a.prefix }));
    const prefixes = [...own, ...(nd?.extra ?? [])].filter((x) => !nd?.hidden?.some((n) => n === 'default' || n === `${x.prefix}/${x.length}`)).map((x) => (nd?.noAuto?.some((n) => n === 'default' || n === `${x.prefix}/${x.length}`) ? { ...x, noAuto: true } : x));
    this.transmit(iface, dstMac, { kind: 'icmpv6', type: 'ra', src: this.linkLocal(iface), dst, hopLimit: 255, id: 0, seq: 0, mac: iface.mac, prefixes, ...(nd?.managed ? { managed: true } : {}), ...(nd?.other ? { other: true } : {}), ...(nd?.lifetime !== undefined ? { lifetime: nd.lifetime } : {}), ...(nd?.preference ? { preference: nd.preference } : {}), ...(nd?.reachable ? { reachable: nd.reachable } : {}), ...(nd?.retransmit ? { retransmit: nd.retransmit } : {}), ...(iface.ipv6?.mtu ? { mtu: iface.ipv6.mtu } : {}) });
  }

  /** Asks for a router advertisement, as a host does when its interface comes up. */
  solicit(iface: Interface): void {
    if (!this.enabled(iface) || !iface.isUp) return;
    this.transmit(iface, ipv6MulticastMac(ALL_ROUTERS), { kind: 'icmpv6', type: 'rs', src: this.linkLocal(iface), dst: ALL_ROUTERS, hopLimit: 255, id: 0, seq: 0, mac: iface.mac });
  }

  /** Periodic router advertisements (each convergence round stands in for the RA interval). */
  tick(): void {
    this.round++;
    for (const [key, r] of this.routers) if (!r.iface.isUp || r.round < this.round - 1) this.routers.delete(key);
    this.checkDuplicates();
    for (const [i] of this.heard) if (!i.isUp || !i.ipv6?.autoconfig) this.heard.delete(i);
    if (!this.host.routing()) return;
    for (const i of this.activeInterfaces()) if (i.kind !== 'loopback' && !i.ipv6?.nd?.suppress && !i.ipv6?.autoconfig && (this.globals(i).length || i.ipv6?.nd?.extra?.length)) this.advertise(i);
  }

  deliverLocal(p: Ipv6Packet, ingress: Interface | undefined): void {
    this.stats.delivered++;
    this.countIcmp(p);
    if (p.kind === 'ipv6' || p.original?.kind === 'ipv6') return this.host.deliver(toIp(p));
    if (p.type === 'echo-request') {
      const src = isIpv6Multicast(p.dst) ? (ingress ? this.sourceFor(ingress, p.src) : p.dst) : p.dst;
      return this.send({ ...p, type: 'echo-reply', src, dst: p.src, hopLimit: this.host.hopLimit }, ingress);
    }
    if (p.type === 'echo-reply') return this.resolveWaiter(`${p.id}:${p.seq}`, p);
    if (p.type === 'time-exceeded' || p.type === 'unreachable') return this.resolveWaiter(`${p.id}:${p.seq}`, p);
  }

  /** A packet of a VPN whose labels ended here: from here on this router routes it. */
  fromCore(p: Ipv6Packet): void {
    if (this.owns(p.dst)) return this.deliverLocal(p, undefined);
    const ingress = this.activeInterfaces()[0];
    if (ingress) this.forward(p, ingress);
  }

  private forward(p: Ipv6Packet, ingress: Interface): void {
    const hopLimit = p.hopLimit - 1;
    if (hopLimit <= 0) {
      this.stats.hopExceeded++;
      packetFate.drop(ingress.device, ingress, p, 'the hop limit ran out: the packet goes round in a routing loop');
      return this.error('time-exceeded', p, ingress);
    }
    const path = this.lookup(p.dst);
    if (!path) {
      this.stats.noRoute++;
      packetFate.drop(ingress.device, ingress, p, () => `no IPv6 route to ${p.dst}`);
      return this.error('unreachable', p, ingress);
    }
    if (!this.host.crosses(ingress, path.iface, p)) return packetFate.drop(ingress.device, ingress, p, () => `the zone-based firewall does not allow it to ${path.iface.name}`);
    if (!this.host.permits(path.iface, 'out', p)) {
      this.stats.denied++;
      packetFate.drop(path.iface.device, path.iface, p, () => `the IPv6 traffic filter ${path.iface.trafficFilter?.out ?? ''} (out) refuses it`);
      return this.error('unreachable', p, ingress, 'admin');
    }
    const mtu = this.host.tooLong(p, path.iface);
    if (mtu) {
      this.stats.tooBig++;
      return this.error('unreachable', p, ingress, 'frag', mtu);
    }
    this.stats.forwarded++;
    this.output({ ...p, hopLimit }, path, true);
  }

  /** Tells the sender why its packet went nowhere. */
  error(type: 'time-exceeded' | 'unreachable', p: Ipv6Packet, ingress: Interface, code?: IcmpPacket['code'], mtu?: number): void {
    if (isIpv6Multicast(p.dst)) return;
    // `no ipv6 unreachables` is about unreachables; a packet that is too big still has to be answered.
    if (type === 'unreachable' && code !== 'frag' && ingress.ipv6?.unreachables === false) return;
    if (p.kind === 'icmpv6' && p.type !== 'echo-request' && p.type !== 'echo-reply') return;
    const src = this.sourceFor(ingress, p.src);
    this.send({ kind: 'icmpv6', type, src, dst: p.src, hopLimit: this.host.hopLimit, id: p.kind === 'icmpv6' ? p.id : 0, seq: p.kind === 'icmpv6' ? p.seq : 0, original: p, ...(code ? { code } : {}), ...(mtu ? { mtu } : {}) }, ingress);
  }

  // ---------------------------------------------------------------- Neighbor Discovery

  private key(address: Ipv6Address, iface: Interface): string {
    return `${address}%${iface.name}`;
  }

  neighbor(address: Ipv6Address, iface: Interface): NeighborEntry | undefined {
    return this.neighbors.find((n) => n.address === address && n.iface === iface);
  }

  private learn(address: Ipv6Address, mac: MacAddress, iface: Interface, router = false): void {
    if (parseIpv6(address) === 0n) return;
    const existing = this.neighbor(address, iface);
    if (existing) Object.assign(existing, { mac, learnedAt: this.host.now(), router: existing.router || router });
    else this.neighbors.push({ address, mac, iface, learnedAt: this.host.now(), router });
    const key = this.key(address, iface);
    const queue = this.pending.get(key);
    if (!queue) return;
    this.pending.delete(key);
    for (const q of queue) this.transmit(iface, mac, q.p, q.transit);
  }

  /** Sends to a neighbor, resolving its MAC with a Neighbor Solicitation first. Packets wait in a queue meanwhile. */
  output(p: Ipv6Packet, path: Path, transit = false): void {
    const { iface, nextHop } = path;
    if (path.vpn) return this.host.toVpn(p, path.vpn);
    // At the other end of a tunnel there is only one neighbor.
    if (isPointToPoint(iface)) return this.transmit(iface, iface.mac, p, transit);
    const entry = this.neighbor(nextHop, iface);
    if (entry) return this.transmit(iface, entry.mac, p, transit);
    const key = this.key(nextHop, iface);
    const queue = this.pending.get(key);
    if (queue) {
      queue.push({ p, transit });
      return;
    }
    this.pending.set(key, [{ p, transit }]);
    const group = solicitedNode(nextHop);
    this.transmit(iface, ipv6MulticastMac(group), { kind: 'icmpv6', type: 'ns', src: this.sourceFor(iface, nextHop), dst: group, hopLimit: 255, id: 0, seq: 0, target: nextHop, mac: iface.mac });
    this.host.schedule(ND_TIMEOUT_MS, `nd timeout ${nextHop}`, () => {
      if (this.pending.delete(key)) packetFate.drop(iface.device, iface, undefined, () => `no neighbor advertisement from ${nextHop}`, { asked: nextHop });
    });
  }
}
