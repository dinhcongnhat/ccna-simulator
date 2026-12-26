import { classfulPrefix, networkAddress, sameSubnet, type Ipv4Address } from '../core/addressing';
import type { RipMessage, RipRoute } from '../core/frames';
import type { Interface } from '../devices/device';
import { netsOf, realOf } from '../ipv6/view';
import type { Route } from '../devices/ip-device';
import { admits, age, byPrefix, distributeConfig, filterText, offsetConfig, offsetFor, type DistributeList, type OffsetList, PassiveSet, prefixKey, signedBy, signWith, redistributionConfig, type Redistribution, type RoutingHost } from './policy';

export const RIP_AD = 120;
export const RIP_INFINITY = 16;
/** Rounds a lost route is held down (it stands in for the 180 s hold-down timer), so bad news outruns stale news. */
const HOLD_ROUNDS = 6;
const MAX_PATHS = 4;
const ROUTES_PER_PACKET = 25;

export interface RipHost extends RoutingHost {
  sendRip(iface: Interface, msg: RipMessage, to?: Ipv4Address): void;
}

interface Gateway {
  address: Ipv4Address;
  iface: Interface;
}

export interface RipEntry {
  network: Ipv4Address;
  prefix: number;
  /** Hops as `show ip route` prints it; 16 while the route is held down. */
  metric: number;
  gateways: Gateway[];
  heardAt: number;
  /** The metric it had before it was lost, and the rounds of hold-down left. */
  was?: number;
  hold?: number;
  tag?: number;
}

const classfulOf = (ip: Ipv4Address) => networkAddress(ip, classfulPrefix(ip));

/** `router rip`: distance vector with split horizon, triggered poison and hold-down. */
export class RipProcess {
  /** Classful networks from `network` statements. */
  readonly networks: Ipv4Address[] = [];
  version?: 1 | 2;
  autoSummary = true;
  defaultOriginate = false;
  defaultMetric?: number;
  distance = RIP_AD;
  readonly filters: DistributeList[] = [];
  readonly offsets: OffsetList[] = [];
  /** `neighbor <ip>`: updates sent straight to a router, also on passive interfaces. */
  readonly statics: Ipv4Address[] = [];
  maximumPaths = MAX_PATHS;
  readonly passive = new PassiveSet();
  readonly redistribute = new Map<string, Redistribution>();
  readonly table = new Map<string, RipEntry>();

  private readonly heard = new Map<string, { gw: Gateway; routes: RipRoute[] }>();
  /** Local networks that went away and are announced as unreachable for a few rounds. */
  private readonly poisoned = new Map<string, { route: RipRoute; left: number }>();
  private local = new Map<string, RipRoute>();
  private readonly asked = new Set<Interface>();

  constructor(
    private readonly host: RipHost,
    /** RIPng: the name of an `ipv6 router rip` process. Its interfaces are IPv6 views. */
    readonly name?: string,
  ) {}

  private get v6(): boolean {
    return this.name !== undefined;
  }
  private get anywhere(): string {
    return this.v6 ? '::' : '0.0.0.0';
  }

  enabled(i: Interface): boolean {
    if (this.v6) return i.ip !== undefined && i.isUp && (realOf(i).rip6?.includes(this.name!) ?? false);
    return i.ip !== undefined && i.isUp && this.networks.includes(classfulOf(i.ip.address));
  }

  interfaces(): Interface[] {
    return this.host.interfaces.filter((i) => this.enabled(i));
  }

  private get sends(): 1 | 2 {
    return this.v6 ? 2 : (this.version ?? 1);
  }

  /** Start of a round: the regular update out of every active interface. */
  tick(): void {
    this.heard.clear();
    for (const i of this.interfaces()) {
      if (i.kind === 'loopback') continue;
      if (!this.v6) for (const ip of this.statics) if (sameSubnet(ip, i.ip!.address, i.ip!.prefix)) this.advertise(i, ip);
      if (this.passive.has(i)) continue;
      if (!this.asked.has(i)) {
        this.asked.add(i);
        this.transmit(i, { command: 'request', version: this.sends, routes: [] });
      }
      this.advertise(i);
    }
    for (const i of this.asked) if (!this.enabled(i)) this.asked.delete(i);
  }

  /** Only version 2 can carry authentication. */
  private authOf(i: Interface): 'text' | 'md5' | undefined {
    return i.rip?.keyChain && this.versionsOut(i).includes(2) ? (i.rip.authMode ?? 'text') : undefined;
  }

  private transmit(i: Interface, msg: RipMessage, to?: Ipv4Address): void {
    const mode = this.authOf(i);
    this.host.sendRip(i, mode && msg.version === 2 ? { ...msg, auth: signWith(mode, this.host.keyChain(i.rip!.keyChain!, 'send')) } : msg, to);
  }

  /** The versions an interface sends: `ip rip send version`, or what the process says. */
  private versionsOut(i: Interface): (1 | 2)[] {
    return i.rip?.send ?? [this.sends];
  }

  private advertise(out: Interface, to?: Ipv4Address): void {
    for (const version of this.versionsOut(out)) {
      const routes = this.update(out, version);
      for (let k = 0; k < routes.length; k += ROUTES_PER_PACKET) this.transmit(out, { command: 'response', version, routes: routes.slice(k, k + ROUTES_PER_PACKET) }, to);
    }
  }

  /** What an update out of `out` carries, after split horizon and summarization. */
  private update(out: Interface, version: 1 | 2 = this.sends): RipRoute[] {
    const best = new Map<string, RipRoute>();
    const v1 = version === 1;
    const summaries = out.rip?.summaries ?? [];
    const outMajor = classfulOf(out.ip!.address);
    const add = (r: RipRoute, source?: string) => {
      let { network, prefix } = r;
      if (r.metric < RIP_INFINITY && !admits(this.host, this.filters, 'out', r, { tag: r.tag, metric: r.metric }, out, source)) return;
      const inside = summaries.find((x) => prefix > x.prefix && networkAddress(network, x.prefix) === x.network);
      if (inside) [network, prefix] = [inside.network, inside.prefix];
      const cp = classfulPrefix(network);
      if (prefix > 0 && prefix > cp && (v1 || this.autoSummary) && classfulOf(network) !== outMajor) [network, prefix] = [classfulOf(network), cp];
      // RIPv1 carries no mask: a subnet only makes sense to a receiver that uses the same one.
      if (v1 && prefix > cp && prefix !== out.ip!.prefix && prefix !== 32) return;
      if (v1 && prefix > 0 && prefix < cp) return;
      const key = `${network}/${prefix}`;
      const have = best.get(key);
      if (!have || r.metric < have.metric) best.set(key, { network, prefix, metric: Math.min(RIP_INFINITY, r.metric + (this.offsets.length ? offsetFor(this.host, this.offsets, 'out', r, out) : 0)), ...(r.tag && !v1 && !inside ? { tag: r.tag } : {}) });
    };
    const own = new Set(netsOf(out).map((n) => `${networkAddress(n.address, n.prefix)}/${n.prefix}`));
    for (const [key, r] of this.local) if (!own.has(key)) add(r, this.sourceOf.get(key));
    for (const p of this.poisoned.values()) if (!this.local.has(prefixKey(p.route))) add(p.route);
    for (const [key, e] of this.table) {
      if (this.local.has(key)) continue;
      // Split horizon: never tell a network about a route learned from it. Poison is the exception.
      if (out.rip?.splitHorizon !== false && e.metric < RIP_INFINITY && e.gateways.some((g) => g.iface === out)) continue;
      add({ network: e.network, prefix: e.prefix, metric: Math.min(RIP_INFINITY, e.metric + (this.v6 ? 0 : 1)), ...(e.tag ? { tag: e.tag } : {}) });
    }
    return [...best.values()].sort(byPrefix);
  }

  receive(iface: Interface, src: Ipv4Address, msg: RipMessage): void {
    if (!this.enabled(iface) || !sameSubnet(src, iface.ip!.address, iface.ip!.prefix) || src === iface.ip!.address) return;
    const takes = this.v6 ? undefined : (iface.rip?.receive ?? (this.version !== undefined ? [this.version] : undefined));
    if (takes && !takes.includes(msg.version as 1 | 2)) return this.host.report(`rip-v${src}`, `%RIP-4-VERSION: ignored v${msg.version} update from ${src} (illegal version) on ${iface.name}`);
    if (!signedBy(this.authOf(iface), this.host.keyChain(iface.rip?.keyChain ?? ''), msg.auth)) return this.host.report(`rip-auth${src}`, `%RIP-4-AUTH: ignored v${msg.version} packet from ${src} (invalid authentication) on ${iface.name}`);
    if (msg.command === 'request') {
      if (!this.passive.has(iface)) this.advertise(iface);
      return;
    }
    const routes = msg.routes.map((r) => {
      // RIPng adds the link when it receives a route, RIP when it sends one.
      if (this.v6) return { ...r, metric: Math.min(RIP_INFINITY, r.metric + 1) };
      if (msg.version === 2 || r.network === '0.0.0.0') return r;
      // RIPv1: the mask is the interface's own inside the same major network, the class elsewhere.
      const major = classfulOf(r.network);
      const prefix = major === classfulOf(iface.ip!.address) && r.network !== major ? iface.ip!.prefix : classfulPrefix(r.network);
      return { ...r, network: networkAddress(r.network, prefix), prefix };
    });
    const taken = routes.flatMap((r) => (r.metric < RIP_INFINITY && !admits(this.host, this.filters, 'in', r, { tag: r.tag, metric: r.metric, nextHop: src }, iface) ? [] : [this.offsets.length ? { ...r, metric: Math.min(RIP_INFINITY, r.metric + offsetFor(this.host, this.offsets, 'in', r, iface)) } : r]));
    const key = `${iface.name}|${src}`;
    const have = this.heard.get(key);
    if (have) {
      const keys = new Set(taken.map(prefixKey));
      have.routes = [...have.routes.filter((r) => !keys.has(prefixKey(r))), ...taken];
    } else this.heard.set(key, { gw: { address: src, iface }, routes: taken });
  }

  /** Where a redistributed network came from, for `distribute-list ... out <source>`. */
  private readonly sourceOf = new Map<string, string>();

  /** Networks this router injects itself: its RIP interfaces, redistributed routes and the default route. */
  private localRoutes(): Map<string, RipRoute> {
    this.sourceOf.clear();
    const out = new Map<string, RipRoute>();
    for (const o of this.host.offered(this.redistribute.values())) {
      const { route } = o;
      const metric = o.metric ?? this.defaultMetric ?? (o.source.protocol === 'connected' || o.source.protocol === 'static' ? 1 : RIP_INFINITY);
      if (metric < RIP_INFINITY && !this.table.has(prefixKey(route))) {
        out.set(prefixKey(route), { network: route.network, prefix: route.prefix, metric, ...(o.tag ? { tag: o.tag } : {}) });
        this.sourceOf.set(prefixKey(route), `${o.source.protocol}${o.source.id !== undefined ? ` ${o.source.id}` : ''}`);
      }
    }
    for (const i of this.interfaces()) {
      for (const n of netsOf(i)) {
        const r = { network: networkAddress(n.address, n.prefix), prefix: n.prefix, metric: 1 };
        out.set(prefixKey(r), r);
      }
    }
    if (this.defaultOriginate) out.set(`${this.anywhere}/0`, { network: this.anywhere, prefix: 0, metric: 1 });
    return out;
  }

  /** End of a round: rebuild the table from what the neighbors said. Returns true while anything still moves. */
  settle(): boolean {
    const before = this.signature();
    const local = this.localRoutes();
    for (const [key, r] of this.local) if (!local.has(key)) this.poisoned.set(key, { route: { ...r, metric: RIP_INFINITY }, left: HOLD_ROUNDS });
    for (const [key, p] of this.poisoned) if (local.has(key) || p.left-- <= 0) this.poisoned.delete(key);
    this.local = local;

    const offers = new Map<string, { network: Ipv4Address; prefix: number; metric: number; gateways: Gateway[]; tag?: number }>();
    // In a fixed order: which update came in first must not look like a change of an equal-cost route.
    for (const [, { gw, routes }] of [...this.heard].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!this.enabled(gw.iface)) continue;
      for (const r of routes) {
        const key = prefixKey(r);
        if (r.metric >= RIP_INFINITY || local.has(key)) continue;
        const have = offers.get(key);
        if (!have || r.metric < have.metric) offers.set(key, { network: r.network, prefix: r.prefix, metric: r.metric, gateways: [gw], tag: r.tag });
        else if (r.metric === have.metric && have.gateways.length < this.maximumPaths) have.gateways.push(gw);
      }
    }
    for (const [key, e] of this.table) {
      const offer = offers.get(key);
      const install = () => Object.assign(e, { metric: offer!.metric, gateways: offer!.gateways, tag: offer!.tag, heardAt: this.host.clock, hold: undefined, was: undefined });
      if (local.has(key)) {
        this.table.delete(key);
      } else if (e.hold !== undefined) {
        // Held down: only news at least as good as the lost route is believed before the timer ends.
        if (offer && offer.metric <= e.was!) install();
        else if (e.hold-- <= 0) offer ? install() : this.table.delete(key);
      } else if (offer && (offer.metric <= e.metric || offer.gateways.some((g) => e.gateways.some((h) => h.address === g.address)))) {
        install();
      } else {
        Object.assign(e, { was: e.metric, metric: RIP_INFINITY, hold: HOLD_ROUNDS });
      }
      offers.delete(key);
    }
    for (const [key, o] of offers) this.table.set(key, { ...o, heardAt: this.host.clock });
    return this.signature() !== before || this.poisoned.size > 0 || [...this.table.values()].some((e) => e.hold !== undefined);
  }

  private signature(): string {
    return JSON.stringify([[...this.local.values()], [...this.table.values()].map((e) => [e.network, e.prefix, e.metric, e.gateways.map((g) => g.address)])]);
  }

  /** `clear ip route *`, or the process going away. */
  reset(): void {
    this.table.clear();
    this.heard.clear();
    this.asked.clear();
  }

  get routes(): Route[] {
    return [...this.table.values()].filter((e) => e.metric < RIP_INFINITY).flatMap((e) => e.gateways.map((g): Route => ({ code: 'R', network: e.network, prefix: e.prefix, ad: this.distance, metric: e.metric, nextHop: g.address, iface: realOf(g.iface), ...(e.tag ? { tag: e.tag } : {}), learnedAt: e.heardAt })));
  }

  config(): string[] {
    if (this.v6) return [`ipv6 router rip ${this.name}`, ...[...this.redistribute.values()].map(redistributionConfig), ...(this.distance !== RIP_AD ? [` distance ${this.distance}`] : []), '!'];
    return [
      'router rip',
      ...(this.version ? [` version ${this.version}`] : []),
      ...[...this.redistribute.values()].map(redistributionConfig),
      ...this.passive.config(),
      ...this.filters.map(distributeConfig),
      ...this.offsets.map(offsetConfig),
      ...(this.maximumPaths !== MAX_PATHS ? [` maximum-paths ${this.maximumPaths}`] : []),
      ...this.networks.map((n) => ` network ${n}`),
      ...this.statics.map((n) => ` neighbor ${n}`),
      ...(this.defaultMetric !== undefined ? [` default-metric ${this.defaultMetric}`] : []),
      ...(this.defaultOriginate ? [' default-information originate'] : []),
      ...(this.distance !== RIP_AD ? [` distance ${this.distance}`] : []),
      ...(this.autoSummary ? [] : [' no auto-summary']),
      '!',
    ];
  }

  showProtocols(): string[] {
    const t = this.host.clock;
    const recv = this.version ? String(this.version) : '1 2';
    const sources = new Map<Ipv4Address, number>();
    for (const e of this.table.values()) for (const g of e.gateways) sources.set(g.address, Math.max(sources.get(g.address) ?? 0, e.heardAt));
    return [
      'Routing Protocol is "rip"',
      ...filterText(this.filters),
      `  Sending updates every 30 seconds, next due in ${30 - (Math.floor(t / 1000) % 30)} seconds`,
      '  Invalid after 180 seconds, hold down 180, flushed after 240',
      `  Redistributing: rip${[...this.redistribute.values()].map((r) => `, ${r.protocol}${r.id ? ` ${r.id}` : ''}`).join('')}`,
      `  Default version control: send version ${this.sends}, receive ${this.version ? `version ${this.version}` : 'any version'}`,
      '    Interface             Send  Recv  Triggered RIP  Key-chain',
      ...this.interfaces().filter((i) => !this.passive.has(i)).map((i) => `    ${i.name.padEnd(22)}${this.versionsOut(i).join(' ').padEnd(6)}${(i.rip?.receive?.join(' ') ?? recv).padEnd(21)}${i.rip?.keyChain ?? ''}`.trimEnd()),
      `  Automatic network summarization is ${this.autoSummary ? 'in effect' : 'not in effect'}`,
      `  Maximum path: ${this.maximumPaths}`,
      '  Routing for Networks:',
      ...this.networks.map((n) => `    ${n}`),
      ...(this.interfaces().some((i) => this.passive.has(i)) ? ['  Passive Interface(s):', ...this.interfaces().filter((i) => this.passive.has(i)).map((i) => `    ${i.name}`)] : []),
      '  Routing Information Sources:',
      '    Gateway         Distance      Last Update',
      ...[...sources].map(([gw, at]) => `    ${gw.padEnd(16)}${String(this.distance).padEnd(14)}${age(t - at)}`),
      `  Distance: (default is ${RIP_AD})`,
      '',
    ];
  }

  showDatabase(): string {
    const t = this.host.clock;
    const rows: { network: Ipv4Address; prefix: number; lines: string[] }[] = [];
    for (const r of this.local.values()) {
      const i = this.interfaces().find((x) => netsOf(x).some((n) => networkAddress(n.address, n.prefix) === r.network && n.prefix === r.prefix));
      rows.push({ ...r, lines: [`${prefixKey(r)}    ${i ? `directly connected, ${i.name}` : 'redistributed'}`] });
    }
    for (const e of this.table.values()) {
      if (e.hold !== undefined) rows.push({ ...e, lines: [`${prefixKey(e)} is possibly down`] });
      else rows.push({ ...e, lines: [prefixKey(e), ...e.gateways.map((g) => `    [${e.metric}] via ${g.address}, ${age(t - e.heardAt)}, ${g.iface.name}`)] });
    }
    return rows.sort(byPrefix).flatMap((r) => r.lines).join('\n');
  }
}
