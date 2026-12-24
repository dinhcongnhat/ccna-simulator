import { classfulPrefix, ipToInt, networkAddress, prefixToMask, sameSubnet, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { EigrpMessage, EigrpRouteTlv } from '../core/frames';
import { portSpeedMbps, shortName, type Interface } from '../devices/device';
import type { InterfaceEigrpConfig } from '../devices/device';
import type { Route } from '../devices/ip-device';
import { netsOf, realOf } from '../ipv6/view';
import { admits, age, byPrefix, distributeConfig, offsetConfig, offsetFor, PassiveSet, type DistributeList, type OffsetList, prefixKey, redistributionConfig, signedBy, signWith, type EigrpSeed, type Redistribution, type RoutingHost } from './policy';

export type KValues = [number, number, number, number, number];
const DEFAULT_K: KValues = [1, 0, 1, 0, 0];
const UNREACHABLE = 4_294_967_295;

export interface EigrpHost extends RoutingHost {
  sendEigrp(iface: Interface, msg: EigrpMessage, to?: { ip: Ipv4Address; mac: MacAddress }): void;
}

/** The vector metric: slowest bandwidth (kbps), summed delay (microseconds) and hops. */
interface Vector {
  bandwidth: number;
  delay: number;
  hops: number;
  external?: boolean;
  tag?: number;
  /** Another router on the link that is the real next hop. */
  nextHop?: Ipv4Address;
}

export interface EigrpNeighbor {
  address: Ipv4Address;
  mac: MacAddress;
  iface: Interface;
  routerId: Ipv4Address;
  hold: number;
  up: boolean;
  upAt: number;
  heardInRound: number;
  /** Order in which it was heard: the H column. */
  handle: number;
  /** What a stub neighbor advertises; such a neighbor is never asked for a way round. */
  stub?: string[];
}

/** `eigrp stub ...`: the kinds of routes a stub router tells its neighbors about. */
export type StubKind = 'connected' | 'summary' | 'static' | 'redistributed' | 'receive-only';
export const STUB_KINDS: StubKind[] = ['connected', 'summary', 'static', 'redistributed', 'receive-only'];

/** The distance of the route to Null0 that goes with a summary. */
const SUMMARY_AD = 5;
interface Summary {
  network: Ipv4Address;
  prefix: number;
  ad?: number;
}
const covers = (s: Summary, r: { network: Ipv4Address; prefix: number }) => r.prefix > s.prefix && networkAddress(r.network, s.prefix) === s.network;

interface Topo {
  network: Ipv4Address;
  prefix: number;
  /** Our own route to it: a connected network, or one redistributed from elsewhere. */
  local?: Vector & { via: string; iface?: Interface };
  /** What each neighbor reported, by its address. */
  paths: Map<Ipv4Address, Vector>;
  /** Feasible distance: the lowest metric since the route last went passive. */
  fd: number;
  active?: { waiting: Set<Ipv4Address>; replyTo: Set<Ipv4Address> };
  since: number;
  /** The last thing advertised, to send updates only for changes. */
  told?: string;
}

interface Candidate {
  neighbor?: EigrpNeighbor;
  vector: Vector;
  /** Our metric through it, and the metric it reported. */
  distance: number;
  reported: number;
}

/** One `router eigrp <as>` process: neighbors, the topology table and DUAL. */
export class EigrpProcess {
  readonly networks: { address: Ipv4Address; wildcard?: Ipv4Address }[] = [];
  configuredRouterId?: Ipv4Address;
  k: KValues = [...DEFAULT_K];
  variance = 1;
  maximumPaths = 4;
  distance = { internal: 90, external: 170 };
  defaultMetric?: EigrpSeed;
  /** `auto-summary`: summarize at classful boundaries. Off by default since IOS 15. */
  autoSummary = false;
  stub?: StubKind[];
  readonly filters: DistributeList[] = [];
  readonly offsets: OffsetList[] = [];
  /** `neighbor <ip> <interface>`: unicast there, and nobody else is listened to. */
  readonly statics = new Map<Ipv4Address, string>();
  readonly passive = new PassiveSet();
  readonly redistribute = new Map<string, Redistribution>();
  readonly neighborTable = new Map<Ipv4Address, EigrpNeighbor>();
  readonly topology = new Map<string, Topo>();
  /** Queries sent, for tests and `show ip eigrp traffic`. */
  readonly sent = { hello: 0, update: 0, query: 0, reply: 0, ack: 0 };
  readonly received = { hello: 0, update: 0, query: 0, reply: 0, ack: 0 };

  private round = 0;
  private dirty = false;
  private handles = 0;
  /** What each interface summarized last time, to bring the neighbors there up to date after a change. */
  private readonly summarized = new Map<Interface, string>();

  constructor(
    readonly as: number,
    private readonly host: EigrpHost,
    /** EIGRP for IPv6: the interfaces are IPv6 views, turned on one by one. */
    readonly v6 = false,
  ) {}

  /** `router eigrp <name>`: named mode, with 64-bit wide metrics. */
  name?: string;
  shutdown = false;

  private get label(): string {
    return `EIGRP-IPv${this.v6 ? 6 : 4}`;
  }

  // ---------------------------------------------------------------- interfaces and metric

  /** Named mode, `af-interface default`: what every interface starts from. */
  defaults: InterfaceEigrpConfig = {};

  private tuning(i: Interface): InterfaceEigrpConfig {
    return { ...this.defaults, ...i.eigrp?.[this.as] };
  }

  enabled(i: Interface): boolean {
    if (!i.ip || !i.isUp || this.shutdown) return false;
    if (this.v6) return this.tuning(i).enabled ?? this.name !== undefined;
    const ip = ipToInt(i.ip.address);
    return this.networks.some((n) => {
      if (n.address === '0.0.0.0' && !n.wildcard) return true;
      if (!n.wildcard) {
        const first = Number(n.address.split('.')[0]);
        const cp = first < 128 ? 8 : first < 192 ? 16 : 24;
        return networkAddress(i.ip!.address, cp) === networkAddress(n.address, cp);
      }
      const care = ~ipToInt(n.wildcard) >>> 0;
      return ((ip & care) >>> 0) === ((ipToInt(n.address) & care) >>> 0);
    });
  }

  interfaces(): Interface[] {
    return this.host.interfaces.filter((i) => this.enabled(i));
  }

  get routerId(): Ipv4Address {
    if (this.configuredRouterId) return this.configuredRouterId;
    const up = this.host.interfaces.map(realOf).filter((i) => i.ip && i.isUp);
    const loops = up.filter((i) => i.kind === 'loopback');
    return (loops.length ? loops : up).map((i) => i.ip!.address).sort((a, b) => ipToInt(b) - ipToInt(a))[0] ?? '0.0.0.0';
  }

  /** The classic composite metric, with load 1/255 and reliability 255/255. */
  metric(v: Pick<Vector, 'bandwidth' | 'delay'>): number {
    if (!Number.isFinite(v.delay)) return UNREACHABLE;
    const [k1, k2, k3, k4, k5] = this.k;
    if (this.name !== undefined) {
      // Wide metrics: throughput and latency (picoseconds), both scaled by 65536.
      const throughput = Math.floor((10_000_000 * 65_536) / v.bandwidth);
      return k1 * throughput + Math.floor((k2 * throughput) / 255) + k3 * v.delay * 65_536;
    }
    const bw = Math.floor(10_000_000 / v.bandwidth);
    const delay = Math.floor(v.delay / 10);
    let m = k1 * bw + Math.floor((k2 * bw) / (256 - 1)) + k3 * delay;
    if (k5) m = Math.floor((m * k5) / (255 + k4));
    return Math.min(UNREACHABLE - 1, 256 * m);
  }

  /** What goes into the routing table: a wide metric is divided by `metric rib-scale`, 128. */
  private rib(metric: number): number {
    return this.name === undefined ? metric : Math.min(UNREACHABLE - 1, Math.floor(metric / 128));
  }

  private through(i: Interface, v: Vector): Vector {
    return { ...v, bandwidth: Math.min(v.bandwidth, interfaceBandwidth(i)), delay: v.delay + interfaceDelay(i), hops: v.hops };
  }

  private candidates(t: Topo): Candidate[] {
    const out: Candidate[] = t.local ? [{ vector: t.local, distance: this.metric(t.local), reported: 0 }] : [];
    for (const [address, reported] of t.paths) {
      const neighbor = this.neighborTable.get(address);
      if (!neighbor?.up) continue;
      const vector = this.through(neighbor.iface, reported);
      out.push({ neighbor, vector, distance: this.metric(vector), reported: this.metric(reported) });
    }
    return out.sort((a, b) => a.distance - b.distance);
  }

  /** Paths that cannot loop: our own, and neighbors closer to the destination than we have ever been. */
  private feasible(t: Topo): Candidate[] {
    return this.candidates(t).filter((c) => !c.neighbor || c.reported < t.fd);
  }

  // ---------------------------------------------------------------- summaries and stubs

  /** The summaries sent out of an interface: `ip summary-address`, and with `auto-summary` the other classful networks. */
  summaries(i: Interface): Summary[] {
    const out: Summary[] = [...(this.tuning(i).summaries ?? [])];
    if (!this.autoSummary || !i.ip || this.v6) return out;
    const major = (x: Interface) => networkAddress(x.ip!.address, classfulPrefix(x.ip!.address));
    for (const j of this.interfaces()) {
      const network = major(j);
      const prefix = classfulPrefix(network);
      if (network === major(i) || j.ip!.prefix <= prefix || out.some((s) => s.network === network && s.prefix === prefix)) continue;
      out.push({ network, prefix });
    }
    return out;
  }

  /** `eigrp stub ...` changed: the neighbors have to learn it in a new hello. */
  setStub(kinds: StubKind[] | undefined): void {
    this.stub = kinds;
    this.reset('peer info changed');
  }

  private withheld(t: Topo, best: Candidate, out: Interface): boolean {
    const mine = this.summaries(out);
    if (mine.some((s) => covers(s, t))) return true;
    const via = best.neighbor ? undefined : t.local!.via;
    if (via === 'Summary' && !mine.some((s) => s.network === t.network && s.prefix === t.prefix)) return true;
    if (!this.stub) return false;
    if (this.stub.includes('receive-only') || !via) return true;
    const kind: StubKind = via === 'Connected' ? 'connected' : via === 'Summary' ? 'summary' : via === 'Rstatic' ? 'static' : 'redistributed';
    return !this.stub.includes(kind) && !(via === 'Rconnected' && this.stub.includes('connected'));
  }

  // ---------------------------------------------------------------- hellos and neighbors

  tick(): void {
    this.round++;
    for (const i of this.interfaces()) {
      if (i.kind === 'loopback' || this.passive.has(i)) continue;
      this.send(i, { opcode: 'hello', hold: this.holdTime(i), ...(this.stub ? { stub: this.stub } : {}), heard: [...this.neighborTable.values()].filter((n) => n.iface === i).map((n) => n.address) });
    }
  }

  private staticOn(i: Interface): Ipv4Address[] {
    return [...this.statics].filter(([, name]) => name === realOf(i).name).map(([ip]) => ip);
  }

  helloInterval(i: Interface): number {
    return this.tuning(i).hello ?? 5;
  }
  holdTime(i: Interface): number {
    return this.tuning(i).hold ?? 15;
  }

  /** The keys of an interface: a key chain, or the one password of `hmac-sha-256`. */
  private chainOf(conf: InterfaceEigrpConfig | undefined, use: 'accept' | 'send'): Map<number, string> | undefined {
    return conf?.shaKey !== undefined ? new Map([[0, `hmac-sha-256|${conf.shaKey}`]]) : this.host.keyChain(conf?.keyChain ?? '', use);
  }

  private send(i: Interface, msg: Omit<EigrpMessage, 'as' | 'k' | 'routerId'>, to?: EigrpNeighbor): void {
    this.sent[msg.opcode]++;
    const conf = this.tuning(i);
    const auth = conf?.authMode ? { auth: signWith('md5', this.chainOf(conf, 'send')) } : {};
    const full = { ...msg, ...auth, as: this.as, k: this.k, routerId: this.routerId };
    const known = to ? [] : this.staticOn(i);
    if (known.length) for (const ip of known) this.host.sendEigrp(i, full, { ip, mac: '' });
    else this.host.sendEigrp(i, full, to && { ip: to.address, mac: to.mac });
  }

  receive(iface: Interface, src: Ipv4Address, mac: MacAddress, msg: EigrpMessage, unicast = true): void {
    if (msg.as !== this.as || !this.enabled(iface) || this.passive.has(iface) || iface.ip!.address === src) return;
    const known = this.staticOn(iface);
    if (known.length && (!unicast || !known.includes(src))) return;
    const where = `${this.label} ${this.as}: Neighbor ${src} (${iface.name})`;
    if (!sameSubnet(src, iface.ip!.address, iface.ip!.prefix)) return this.host.report(`eigrp-subnet${src}`, `%DUAL-6-NBRINFO: ${where} is blocked: not on common subnet (${iface.ip!.address}/${iface.ip!.prefix})`);
    if (msg.k.join() !== this.k.join()) return this.host.report(`eigrp-k${src}${msg.k.join()}`, `%DUAL-5-NBRCHANGE: ${where} is down: K-value mismatch`);
    const conf = this.tuning(iface);
    if (!signedBy(conf?.authMode, this.chainOf(conf, 'accept'), msg.auth)) {
      const known = this.neighborTable.get(src);
      if (known) this.drop(known, 'Auth failure');
      return;
    }
    this.received[msg.opcode]++;
    let n = this.neighborTable.get(src);
    if (msg.opcode === 'hello') {
      if (!n) {
        n = { address: src, mac, iface, routerId: msg.routerId, hold: msg.hold ?? 15, up: false, upAt: 0, heardInRound: this.round, handle: this.handles++ };
        this.neighborTable.set(src, n);
        this.dirty = true;
      }
      Object.assign(n, { mac, iface, routerId: msg.routerId, hold: msg.hold ?? 15, heardInRound: this.round, stub: msg.stub });
      const hearsUs = msg.heard?.includes(iface.ip!.address);
      if (hearsUs && !n.up) this.bringUp(n);
      else if (!hearsUs && n.up) this.drop(n, 'peer restarted', true);
      return;
    }
    if (!n) return;
    if (!n.up) this.bringUp(n);
    if (msg.opcode === 'ack') return;
    for (const r of msg.routes ?? []) this.learn(n, msg.opcode, r);
    if (msg.opcode !== 'reply') this.send(iface, { opcode: 'ack' }, n);
  }

  private bringUp(n: EigrpNeighbor): void {
    Object.assign(n, { up: true, upAt: this.host.clock });
    this.dirty = true;
    this.host.log.push(`%DUAL-5-NBRCHANGE: ${this.label} ${this.as}: Neighbor ${n.address} (${n.iface.name}) is up: new adjacency`);
    const routes = [...this.topology.values()].filter((t) => !t.active).map((t) => this.tlv(t, n.iface)).filter((r) => Number.isFinite(r.delay));
    this.send(n.iface, { opcode: 'update', init: true, routes }, n);
  }

  /** `bfd all-interfaces` and `bfd interface <name>`. */
  bfdAll = false;
  readonly bfdOn = new Set<string>();
  bfdPeers(): { iface: Interface; address: Ipv4Address }[] {
    return [...this.neighborTable.values()].filter((n) => n.up && (this.bfdAll || this.bfdOn.has(n.iface.name))).map((n) => ({ iface: n.iface, address: n.address }));
  }
  bfdDown(iface: Interface, address: Ipv4Address): void {
    const n = this.neighborTable.get(address);
    if (n?.iface === iface) this.drop(n, 'BFD node down');
  }

  /** `keep`: the neighbor is still there (it restarted), so stay ready to hear it. */
  private drop(n: EigrpNeighbor, reason: string, keep = false): void {
    if (n.up) this.host.log.push(`%DUAL-5-NBRCHANGE: ${this.label} ${this.as}: Neighbor ${n.address} (${n.iface.name}) is down: ${reason}`);
    n.up = false;
    if (!keep) this.neighborTable.delete(n.address);
    this.dirty = true;
    for (const t of [...this.topology.values()]) {
      const had = t.paths.delete(n.address);
      t.active?.replyTo.delete(n.address);
      if (t.active?.waiting.delete(n.address) || had) this.evaluate(t);
    }
  }

  // ---------------------------------------------------------------- DUAL

  /** `offset-list`, as extra delay in microseconds: 256 of metric for every 10. */
  private offset(direction: 'in' | 'out', r: { network: Ipv4Address; prefix: number }, i: Interface): number {
    return this.offsets.length ? Math.ceil(offsetFor(this.host, this.offsets, direction, r, i) / 256) * 10 : 0;
  }

  private entry(network: Ipv4Address, prefix: number): Topo {
    const key = `${network}/${prefix}`;
    let t = this.topology.get(key);
    if (!t) {
      t = { network, prefix, paths: new Map(), fd: Infinity, since: this.host.clock };
      this.topology.set(key, t);
    }
    return t;
  }

  private learn(n: EigrpNeighbor, opcode: 'update' | 'query' | 'reply', r: EigrpRouteTlv): void {
    if (Number.isFinite(r.delay)) {
      if (!admits(this.host, this.filters, 'in', r, { tag: r.tag, nextHop: n.address, iface: realOf(n.iface).name, types: [r.external ? 'external' : 'internal'] }, n.iface)) r = { ...r, delay: Infinity };
      else r = { ...r, delay: r.delay + this.offset('in', r, n.iface) };
    }
    const known = this.topology.has(prefixKey(r));
    if (!known && !Number.isFinite(r.delay)) {
      if (opcode === 'query') this.reply(n, r.network, r.prefix);
      return;
    }
    const t = this.entry(r.network, r.prefix);
    if (Number.isFinite(r.delay)) t.paths.set(n.address, { bandwidth: r.bandwidth, delay: r.delay, hops: r.hops, external: r.external, ...(r.tag ? { tag: r.tag } : {}), ...(r.nextHop && r.nextHop !== n.iface.ip?.address ? { nextHop: r.nextHop } : {}) });
    else t.paths.delete(n.address);
    this.dirty = true;
    if (opcode === 'reply') t.active?.waiting.delete(n.address);
    if (opcode === 'query' && t.active) {
      // Both of us are looking: we have nothing to offer.
      this.reply(n, r.network, r.prefix);
      t.active.waiting.delete(n.address);
      return this.evaluate(t);
    }
    this.evaluate(t, opcode === 'query' ? n : undefined);
  }

  private reply(to: EigrpNeighbor, network: Ipv4Address, prefix: number): void {
    const t = this.topology.get(`${network}/${prefix}`);
    const route = t && !t.active ? this.tlv(t, to.iface) : { network, prefix, bandwidth: 1, delay: Infinity, hops: 0 };
    this.send(to.iface, { opcode: 'reply', routes: [route] }, to);
  }

  /**
   * Runs DUAL for one route after something about it changed. While a loop-free path is known the route
   * stays passive and switches at once; otherwise it goes active and asks every neighbor.
   */
  private evaluate(t: Topo, asker?: EigrpNeighbor): void {
    if (t.active) {
      if (t.active.waiting.size) return;
      const { replyTo } = t.active;
      t.active = undefined;
      t.fd = Infinity;
      this.settleOn(t);
      for (const a of replyTo) {
        const n = this.neighborTable.get(a);
        if (n?.up) this.reply(n, t.network, t.prefix);
      }
      return;
    }
    // The shortest path must be loop-free; when it is not (or nothing is left), ask before trusting it.
    const all = this.candidates(t);
    const safe = all.some((c) => c.distance === all[0]!.distance && (!c.neighbor || c.reported < t.fd));
    if (!safe && t.fd !== Infinity) {
      const others = [...this.neighborTable.values()].filter((n) => n.up && !n.stub && n !== asker);
      if (others.length) {
        t.active = { waiting: new Set(others.map((n) => n.address)), replyTo: new Set(asker ? [asker.address] : []) };
        const query: EigrpRouteTlv = { network: t.network, prefix: t.prefix, bandwidth: 1, delay: Infinity, hops: 0 };
        for (const i of new Set(others.map((n) => n.iface))) {
          const here = others.filter((n) => n.iface === i);
          if (asker?.iface === i) for (const n of here) this.send(i, { opcode: 'query', routes: [query] }, n);
          else this.send(i, { opcode: 'query', routes: [query] });
        }
        return;
      }
      t.fd = Infinity;
    }
    this.settleOn(t);
    if (asker) this.reply(asker, t.network, t.prefix);
  }

  /** Passive again: take the best loop-free path, and tell the neighbors if it is news. */
  private settleOn(t: Topo): void {
    const best = this.feasible(t)[0];
    if (best && best.distance < t.fd) t.fd = best.distance;
    const now = this.standing(t);
    if (now !== t.told) {
      if (t.told !== undefined || best) {
        t.since = this.host.clock;
        for (const i of new Set([...this.neighborTable.values()].filter((n) => n.up).map((n) => n.iface))) this.send(i, { opcode: 'update', routes: [this.tlv(t, i)] });
      }
      t.told = now;
      this.dirty = true;
    }
    if (!best && !t.paths.size) this.topology.delete(prefixKey(t));
  }

  /** The route as told out of `out`: unreachable where it would point back at whoever taught us (split horizon). */
  private tlv(t: Topo, out: Interface): EigrpRouteTlv {
    const best = this.feasible(t)[0];
    const conf = this.tuning(out);
    const back = best?.neighbor?.iface === out;
    const source = { Rconnected: 'connected', Rstatic: 'static' }[best?.neighbor ? '' : (t.local?.via ?? '')];
    if (!best || (back && conf.splitHorizon !== false) || this.withheld(t, best, out) || !admits(this.host, this.filters, 'out', t, { tag: best.vector.tag, types: [best.vector.external ? 'external' : 'internal'] }, out, source)) return { network: t.network, prefix: t.prefix, bandwidth: 1, delay: Infinity, hops: 0 };
    return { network: t.network, prefix: t.prefix, bandwidth: best.vector.bandwidth, delay: best.vector.delay + this.offset('out', t, out), hops: best.vector.hops + 1, external: best.vector.external, ...(best.vector.tag ? { tag: best.vector.tag } : {}), ...(back && conf.nextHopSelf === false ? { nextHop: best.vector.nextHop ?? best.neighbor!.address } : {}) };
  }

  /** End of a round: drop silent neighbors and follow our own interfaces and redistributed routes. */
  settle(): boolean {
    for (const n of [...this.neighborTable.values()]) {
      if (!this.enabled(n.iface)) this.drop(n, 'interface down');
      else if (this.passive.has(n.iface)) this.drop(n, 'interface passive');
      else if (n.heardInRound < this.round) this.drop(n, 'holding time expired');
    }
    const local = new Map<string, NonNullable<Topo['local']> & { network: Ipv4Address; prefix: number }>();
    for (const { route, source, metric, tag } of this.host.offered(this.redistribute.values())) {
      const seed = source.seed ?? this.defaultMetric;
      const direct = source.protocol === 'connected' || source.protocol === 'static' || source.protocol === 'eigrp';
      if (!seed && !direct) continue;
      const i = route.iface;
      void metric;
      local.set(prefixKey(route), { network: route.network, prefix: route.prefix, via: source.protocol === 'connected' ? 'Rconnected' : source.protocol === 'static' ? 'Rstatic' : 'Redistributed', bandwidth: seed?.bandwidth ?? (i ? interfaceBandwidth(i) : 1_000_000), delay: seed ? seed.delay * 10 : i ? interfaceDelay(i) : 10, hops: 0, external: true, ...(tag ? { tag } : {}) });
    }
    for (const i of this.interfaces()) {
      for (const s of this.summaries(i)) {
        // A summary lives as long as something inside it does, with the metric of the nearest part.
        const parts = [...this.topology.values()].filter((t) => covers(s, t) && t.local?.via !== 'Summary').flatMap((t) => this.feasible(t).slice(0, 1));
        const near = parts.sort((a, b) => a.distance - b.distance)[0];
        if (near) local.set(prefixKey(s), { network: s.network, prefix: s.prefix, via: 'Summary', bandwidth: near.vector.bandwidth, delay: near.vector.delay, hops: 0 });
      }
    }
    for (const i of this.interfaces()) {
      for (const n of netsOf(i)) {
        const r = { network: networkAddress(n.address, n.prefix), prefix: n.prefix };
        local.set(prefixKey(r), { ...r, via: 'Connected', iface: i, bandwidth: interfaceBandwidth(i), delay: interfaceDelay(i), hops: 0 });
      }
    }
    for (const [key, l] of local) {
      const t = this.topology.get(key);
      const same = t?.local && t.local.bandwidth === l.bandwidth && t.local.delay === l.delay && t.local.via === l.via && t.local.tag === l.tag && t.local.iface === l.iface;
      if (same) continue;
      // A route we learned from EIGRP comes back through redistribution: that is not a new source.
      if (l.external && t && !t.local && t.paths.size && this.routes.some((r) => prefixKey(r) === key)) continue;
      const e = this.entry(l.network, l.prefix);
      const { network: _n, prefix: _p, ...vector } = l;
      e.local = vector;
      this.dirty = true;
      this.evaluate(e);
    }
    for (const [key, t] of [...this.topology]) {
      if (!t.local || local.has(key)) continue;
      t.local = undefined;
      this.dirty = true;
      this.evaluate(t);
    }
    for (const i of this.interfaces()) {
      const text = JSON.stringify(this.summaries(i));
      const before = this.summarized.get(i) ?? '[]';
      this.summarized.set(i, text);
      if (text === before) continue;
      for (const n of [...this.neighborTable.values()].filter((x) => x.up && x.iface === i)) {
        this.host.log.push(`%DUAL-5-NBRCHANGE: ${this.label} ${this.as}: Neighbor ${n.address} (${i.name}) is resync: summary configured`);
        this.send(i, { opcode: 'update', routes: [...this.topology.values()].filter((t) => !t.active).map((t) => this.tlv(t, i)) }, n);
        this.dirty = true;
      }
    }
    // Metric or variance changes on an interface change every path through it.
    for (const t of [...this.topology.values()]) {
      const best = this.candidates(t)[0];
      if (!t.active && (t.told !== this.standing(t) || (best && best.distance < this.feasible(t)[0]!.distance))) this.evaluate(t);
    }
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  private standing(t: Topo): string {
    const best = this.feasible(t)[0];
    return best ? `${best.neighbor?.address ?? 'local'}|${best.distance}|${best.vector.hops}|${best.vector.tag ?? 0}|${best.vector.nextHop ?? ''}` : 'none';
  }

  reset(reason = 'manually cleared'): void {
    for (const n of [...this.neighborTable.values()]) this.drop(n, reason);
    this.topology.clear();
  }

  /** Successors, plus feasible successors within `variance`. */
  private installed(t: Topo): Candidate[] {
    if (t.active) return [];
    const ok = this.feasible(t);
    const best = ok[0];
    if (!best?.neighbor || t.local?.via === 'Summary') return [];
    return ok.filter((c) => c.neighbor && c.distance <= best.distance * this.variance).slice(0, this.maximumPaths);
  }

  get routes(): Route[] {
    return [...this.topology.values()].flatMap((t): Route[] => (t.local?.via === 'Summary' ? [{ code: 'D', network: t.network, prefix: t.prefix, ad: this.summaryDistance(t), metric: this.rib(this.metric(t.local)), discard: true, learnedAt: t.since, process: this.as }] :
      this.installed(t).map((c): Route => ({ code: 'D', network: t.network, prefix: t.prefix, ad: c.vector.external ? this.distance.external : this.distance.internal, metric: this.rib(c.distance), nextHop: c.vector.nextHop ?? c.neighbor!.address, iface: realOf(c.neighbor!.iface), external: c.vector.external, ...(c.vector.tag ? { tag: c.vector.tag } : {}), learnedAt: t.since, process: this.as }))),
    );
  }

  private summaryDistance(t: Topo): number {
    for (const i of this.interfaces()) for (const s of this.summaries(i)) if (s.ad !== undefined && prefixKey(s) === prefixKey(t)) return s.ad;
    return SUMMARY_AD;
  }

  // ---------------------------------------------------------------- output

  config(): string[] {
    if (this.name !== undefined) return this.familyConfig();
    return [
      `${this.v6 ? 'ipv6 ' : ''}router eigrp ${this.as}`,
      ...(this.shutdown ? [' shutdown'] : []),
      ...(this.k.join() !== DEFAULT_K.join() ? [` metric weights 0 ${this.k.join(' ')}`] : []),
      ...(this.bfdAll ? [' bfd all-interfaces'] : []),
      ...[...this.bfdOn].map((n) => ` bfd interface ${n}`),
      ...(this.variance !== 1 ? [` variance ${this.variance}`] : []),
      ...(this.maximumPaths !== 4 ? [` maximum-paths ${this.maximumPaths}`] : []),
      ...(this.defaultMetric ? [` default-metric ${this.defaultMetric.bandwidth} ${this.defaultMetric.delay} ${this.defaultMetric.reliability} ${this.defaultMetric.load} ${this.defaultMetric.mtu}`] : []),
      ...(this.distance.internal !== 90 || this.distance.external !== 170 ? [` distance eigrp ${this.distance.internal} ${this.distance.external}`] : []),
      ...this.networks.map((n) => ` network ${n.address}${n.wildcard ? ` ${n.wildcard}` : ''}`),
      ...[...this.redistribute.values()].map(redistributionConfig),
      ...this.passive.config(),
      ...this.filters.map(distributeConfig),
      ...this.offsets.map(offsetConfig),
      ...[...this.statics].map(([ip, name]) => ` neighbor ${ip} ${name}`),
      ...(this.autoSummary ? [' auto-summary'] : []),
      ...(this.stub ? [` eigrp stub ${this.stub.join(' ')}`] : []),
      ...(this.configuredRouterId ? [` eigrp router-id ${this.configuredRouterId}`] : []),
      '!',
    ];
  }

  /** Named mode: one address family of `router eigrp <name>`. */
  private familyConfig(): string[] {
    const out = [' !', ` address-family ipv${this.v6 ? 6 : 4} unicast autonomous-system ${this.as}`];
    if (this.shutdown) out.push('  shutdown');
    const each = (name: string, lines: string[]) => lines.length && out.push('  !', `  af-interface ${name}`, ...lines.map((l) => `   ${l}`), '  exit-af-interface');
    const tuned = (c: InterfaceEigrpConfig) => [
      ...(c.hello !== undefined ? [`hello-interval ${c.hello}`] : []),
      ...(c.hold !== undefined ? [`hold-time ${c.hold}`] : []),
      ...(c.authMode ? [`authentication mode ${c.shaKey !== undefined ? `hmac-sha-256 ${c.shaKey}` : c.authMode}`] : []),
      ...(c.keyChain ? [`authentication key-chain ${c.keyChain}`] : []),
      ...(c.summaries ?? []).map((x) => `summary-address ${this.v6 ? `${x.network}/${x.prefix}` : `${x.network} ${prefixToMask(x.prefix)}`}`),
    ];
    const flags = (c: InterfaceEigrpConfig) => [...(c.splitHorizon === false ? ['no split-horizon'] : []), ...(c.nextHopSelf === false ? ['no next-hop-self'] : [])];
    const switched = (c: InterfaceEigrpConfig) => (!this.v6 || c.enabled === undefined ? [] : [c.enabled ? 'no shutdown' : 'shutdown']);
    each('default', [...tuned(this.defaults), ...flags(this.defaults), ...(this.passive.byDefault ? ['passive-interface'] : []), ...switched(this.defaults)]);
    for (const i of this.host.interfaces) {
      const quiet = this.passive.has(i);
      const c = i.eigrp?.[this.as] ?? {};
      each(i.name, [...tuned(c), ...flags(c), ...(quiet !== this.passive.byDefault ? [quiet ? 'passive-interface' : 'no passive-interface'] : []), ...switched(c)]);
    }
    const base = [
      ...(this.variance !== 1 ? [`variance ${this.variance}`] : []),
      ...(this.maximumPaths !== 4 ? [`maximum-paths ${this.maximumPaths}`] : []),
      ...(this.defaultMetric ? [`default-metric ${this.defaultMetric.bandwidth} ${this.defaultMetric.delay} ${this.defaultMetric.reliability} ${this.defaultMetric.load} ${this.defaultMetric.mtu}`] : []),
      ...(this.distance.internal !== 90 || this.distance.external !== 170 ? [`distance eigrp ${this.distance.internal} ${this.distance.external}`] : []),
      ...[...this.redistribute.values()].map((x) => redistributionConfig(x).trim()),
      ...this.filters.map((f) => distributeConfig(f).trim()),
      ...this.offsets.map((o) => offsetConfig(o).trim()),
      ...(this.autoSummary ? ['auto-summary'] : []),
    ];
    out.push('  !', '  topology base', ...base.map((l) => `   ${l}`), '  exit-af-topology');
    if (this.k.join() !== DEFAULT_K.join()) out.push(`  metric weights 0 ${this.k.join(' ')}`);
    out.push(...this.networks.map((n) => `  network ${n.address}${n.wildcard ? ` ${n.wildcard}` : ''}`));
    out.push(...[...this.statics].map(([ip, name]) => `  neighbor ${ip} ${name}`));
    if (this.stub) out.push(`  eigrp stub ${this.stub.join(' ')}`);
    if (this.configuredRouterId) out.push(`  eigrp router-id ${this.configuredRouterId}`);
    return [...out, ' exit-address-family'];
  }

  showNeighbors(detail = false): string {
    const t = this.host.clock;
    const more = (n: EigrpNeighbor) => (!detail ? [] : ['   Version 15.0/2.0, Retrans: 0, Retries: 0, Prefixes: ' + [...this.topology.values()].filter((x) => x.paths.has(n.address)).length, ...(n.stub ? [`   Stub Peer Advertising (${n.stub.map((x) => x.toUpperCase()).join(' ')} ) Routes`, '   Suppressing queries'] : [])]);
    const rows = [...this.neighborTable.values()].filter((n) => n.up).sort((a, b) => a.handle - b.handle).flatMap((n) => [`${String(n.handle).padEnd(4)}${n.address.padEnd(24)}${shortName(n.iface.name).padEnd(23)}${String(n.hold - (Math.floor(t / 1000) % this.helloInterval(n.iface))).padStart(4)} ${age(t - n.upAt)}`, ...more(n)]);
    return [`${this.name !== undefined ? `EIGRP-IPv${this.v6 ? 6 : 4} VR(${this.name}) Address-Family` : this.label} Neighbors for AS(${this.as})`, 'H   Address                 Interface              Hold Uptime', '                                                   (sec)', ...rows].join('\n');
  }

  showInterfaces(): string {
    const rows = this.interfaces().filter((i) => !this.passive.has(i)).map((i) => `${shortName(i.name).padEnd(22)}${String([...this.neighborTable.values()].filter((n) => n.up && n.iface === i).length).padEnd(8)}${String(this.helloInterval(i)).padEnd(8)}${this.holdTime(i)}`);
    return [`${this.label} Interfaces for AS(${this.as})`, 'Interface             Peers   Hello   Hold', ...rows].join('\n');
  }

  showTraffic(): string {
    const pair = (k: keyof EigrpProcess['sent']) => `${this.sent[k]}/${this.received[k]}`;
    return [`${this.label} Traffic Statistics for AS(${this.as})`, `  Hellos sent/received: ${pair('hello')}`, `  Updates sent/received: ${pair('update')}`, `  Queries sent/received: ${pair('query')}`, `  Replies sent/received: ${pair('reply')}`, `  Acks sent/received: ${pair('ack')}`].join('\n');
  }

  /** `all`: also paths that fail the feasibility condition (`all-links`). */
  showTopology(all = false, only?: string): string {
    const out = [`${this.name !== undefined ? `EIGRP-IPv${this.v6 ? 6 : 4} VR(${this.name})` : this.label} Topology Table for AS(${this.as})/ID(${this.routerId})`, 'Codes: P - Passive, A - Active, U - Update, Q - Query, R - Reply,', '       r - reply Status, s - sia Status', ''];
    for (const t of [...this.topology.values()].sort(byPrefix)) {
      if (only && prefixKey(t) !== only) continue;
      const cands = all ? this.candidates(t) : this.feasible(t);
      const best = this.feasible(t)[0];
      if (!best && !t.active) continue;
      const successors = this.feasible(t).filter((c) => c.distance === best?.distance).length;
      out.push(`${t.active ? 'A' : 'P'} ${prefixKey(t)}, ${successors} successors, FD is ${Number.isFinite(t.fd) ? t.fd : 'Inaccessible'}${this.name !== undefined && Number.isFinite(t.fd) ? `, RIB is ${this.rib(t.fd)}` : ''}`);
      for (const c of cands) out.push(c.neighbor ? `        via ${c.neighbor.address} (${c.distance}/${c.reported}), ${c.neighbor.iface.name}` : `        via ${t.local!.via}${t.local!.iface ? `, ${t.local!.iface.name}` : ` (${c.distance}/0)${t.local!.via === 'Summary' ? ', Null0' : ''}`}`);
    }
    return out.join('\n');
  }

  showProtocols(): string[] {
    const t = this.host.clock;
    const passive = this.interfaces().filter((i) => this.passive.has(i));
    return [
      `Routing Protocol is "eigrp ${this.as}"`,
      '  Outgoing update filter list for all interfaces is not set',
      '  Incoming update filter list for all interfaces is not set',
      ...(this.redistribute.size ? [`  Redistributing: ${[...this.redistribute.values()].map((r) => `${r.protocol}${r.id ? ` ${r.id}` : ''}`).join(', ')}`] : []),
      `  ${this.label} Protocol for AS(${this.as})`,
      `    Metric weight K1=${this.k[0]}, K2=${this.k[1]}, K3=${this.k[2]}, K4=${this.k[3]}, K5=${this.k[4]}`,
      `    Router-ID: ${this.routerId}`,
      '    Topology : 0 (base)',
      `      Distance: internal ${this.distance.internal} external ${this.distance.external}`,
      `      Maximum path: ${this.maximumPaths}`,
      `      Maximum metric variance ${this.variance}`,
      ...(this.stub ? [`  EIGRP stub, ${this.stub.join(', ')}`] : []),
      `  Automatic Summarization: ${this.autoSummary ? 'enabled' : 'disabled'}`,
      ...this.interfaces().flatMap((i) => this.summaries(i).map((s) => `    ${s.network}/${s.prefix} for ${i.name}`)),
      '  Routing for Networks:',
      ...this.networks.map((n) => `    ${n.address}${n.wildcard ? `/${32 - Math.log2(ipToInt(n.wildcard) + 1)}` : ''}`),
      ...(passive.length ? ['  Passive Interface(s):', ...passive.map((i) => `    ${i.name}`)] : []),
      '  Routing Information Sources:',
      '    Gateway         Distance      Last Update',
      ...[...this.neighborTable.values()].filter((n) => n.up).map((n) => `    ${n.address.padEnd(16)}${String(this.distance.internal).padEnd(14)}${age(t - n.upAt)}`),
      `  Distance: internal ${this.distance.internal} external ${this.distance.external}`,
      '',
    ];
  }
}

/** Bandwidth in kbps: `bandwidth`, else the port speed; loopbacks count as 8 Gbps. */
export function interfaceBandwidth(i: Interface): number {
  return i.bandwidth ?? (i.kind === 'loopback' ? 8_000_000 : i.kind === 'tunnel' ? 100 : portSpeedMbps(i) * 1000);
}

/** Delay in microseconds: `delay`, else the IOS default for the port speed. */
export function interfaceDelay(i: Interface): number {
  if (i.delay !== undefined) return i.delay * 10;
  if (i.kind === 'loopback') return 5000;
  if (i.kind === 'tunnel') return 50_000;
  const mbps = portSpeedMbps(i);
  return mbps >= 1000 ? 10 : mbps >= 100 ? 100 : 1000;
}
