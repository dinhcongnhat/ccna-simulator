import { networkAddress, type Ipv4Address } from '../core/addressing';
import type { IpPacket, NhrpMessage } from '../core/frames';
import type { Interface } from '../devices/device';

/**
 * NHRP on multipoint GRE tunnels (DMVPN): a spoke registers its outside address with the hub (the
 * next hop server), and asks for the outside address of another spoke when it has traffic for it.
 * Phase 1: spokes with a point-to-point tunnel. Phase 2: spokes ask for the next hop in their
 * routing table. Phase 3: the hub answers relayed traffic with a redirect, and the spoke that got
 * it asks for the destination itself and installs a shortcut.
 */
export interface NhrpConfig {
  networkId?: number;
  authentication?: string;
  /** `ip nhrp map <tunnel> <nbma>`. */
  maps: Map<Ipv4Address, Ipv4Address>;
  /** `ip nhrp map multicast <nbma>|dynamic`. */
  multicast: string[];
  /** `ip nhrp nhs <tunnel> [nbma <nbma> [multicast]]`. */
  nhs: { address: Ipv4Address; nbma?: Ipv4Address; multicast?: boolean }[];
  holdtime?: number;
  shortcut?: boolean;
  redirect?: boolean;
  noUnique?: boolean;
}

export const NHRP_HOLD = 7200;

export interface NhrpEntry {
  address: Ipv4Address;
  nbma: Ipv4Address;
  kind: 'static' | 'registered' | 'resolved';
  createdAt: number;
  expires?: number;
}

export interface Shortcut {
  network: Ipv4Address;
  prefix: number;
  nextHop: Ipv4Address;
  nbma: Ipv4Address;
  expires: number;
}

export interface NhrpHost {
  now(): number;
  log(line: string): void;
  own(i: Interface): Ipv4Address | undefined;
  /** Puts a message in GRE and sends it to an outside address. */
  transmit(i: Interface, nbma: Ipv4Address, m: NhrpMessage): void;
  /** Where the routing table sends an address: our own, out of the tunnel to a next hop, or elsewhere. */
  route(i: Interface, to: Ipv4Address): { ours: boolean; tunnel: boolean; nextHop: Ipv4Address; network: Ipv4Address; prefix: number } | undefined;
  /** Whether packets to this outside address get through now; starts IPsec when they need it. */
  ready(i: Interface, nbma: Ipv4Address): boolean;
}

const ASK_AGAIN_MS = 5_000;
const REDIRECT_AGAIN_MS = 8_000;

/** The NHRP side of one tunnel interface. */
export class NhrpPort {
  readonly cache = new Map<Ipv4Address, NhrpEntry>();
  readonly shortcuts: Shortcut[] = [];
  /** Next hop servers that answered our last registration. */
  readonly answered = new Map<Ipv4Address, number>();
  readonly traffic = { sent: { registration: 0, resolution: 0, reply: 0, redirect: 0 }, received: { registration: 0, resolution: 0, reply: 0, redirect: 0 } };
  private readonly registeredAt = new Map<Ipv4Address, number>();
  private readonly asked = new Map<Ipv4Address, number>();
  private readonly redirected = new Map<string, number>();
  private outbox: { nbma: Ipv4Address; message: NhrpMessage; until: number }[] = [];
  private changed = false;

  constructor(
    private readonly iface: Interface,
    private readonly host: NhrpHost,
  ) {}

  get config(): NhrpConfig | undefined {
    return this.iface.tunnel?.nhrp;
  }
  private get hold(): number {
    return (this.config?.holdtime ?? NHRP_HOLD) * 1000;
  }

  /** The outside address of a tunnel address. */
  nbmaOf(address: Ipv4Address): Ipv4Address | undefined {
    const c = this.config;
    return c?.maps.get(address) ?? c?.nhs.find((n) => n.address === address)?.nbma ?? this.cache.get(address)?.nbma;
  }

  /** Outside addresses we know from the configuration: IPsec is brought up to these at once. */
  get fixed(): Ipv4Address[] {
    const c = this.config;
    return c ? [...new Set([...c.maps.values(), ...c.nhs.flatMap((n) => n.nbma ?? [])])] : [];
  }

  /** Where a multicast goes: one copy for each. */
  get groups(): Ipv4Address[] {
    const c = this.config;
    if (!c) return [];
    const out = new Set(c.nhs.flatMap((n) => (n.multicast && n.nbma ? [n.nbma] : [])));
    for (const m of c.multicast) {
      if (m !== 'dynamic') out.add(m);
      else for (const e of this.cache.values()) if (e.kind === 'registered') out.add(e.nbma);
    }
    return [...out];
  }

  entries(): NhrpEntry[] {
    const fixed = [...(this.config?.maps ?? []), ...(this.config?.nhs ?? []).flatMap((n): [string, string][] => (n.nbma ? [[n.address, n.nbma]] : []))];
    return [...new Map(fixed.map(([address, nbma]) => [address, { address, nbma, kind: 'static' as const, createdAt: 0 }])).values(), ...[...this.cache.values()].filter((e) => !fixed.some(([a]) => a === e.address))];
  }

  private message(m: Omit<NhrpMessage, 'authentication' | 'from' | 'nbma' | 'holdtime'>): NhrpMessage {
    return { from: this.iface.ip?.address ?? '0.0.0.0', nbma: this.host.own(this.iface) ?? '0.0.0.0', holdtime: this.hold / 1000, ...(this.config?.authentication !== undefined ? { authentication: this.config.authentication } : {}), ...m };
  }

  /** Sends now, or as soon as IPsec lets it through. */
  private post(nbma: Ipv4Address, message: NhrpMessage): void {
    const kind = message.type === 'registration-request' ? 'registration' : message.type === 'resolution-request' ? 'resolution' : message.type === 'redirect' ? 'redirect' : 'reply';
    this.traffic.sent[kind]++;
    if (this.host.ready(this.iface, nbma)) this.host.transmit(this.iface, nbma, message);
    else this.outbox.push({ nbma, message, until: this.host.now() + 15_000 });
  }

  tick(): void {
    const c = this.config;
    if (!c || !this.iface.ip) return;
    const now = this.host.now();
    for (const n of c.nhs) {
      const nbma = this.nbmaOf(n.address);
      if (!nbma) continue;
      const last = this.registeredAt.get(n.address);
      const heard = this.answered.get(n.address);
      if (heard !== undefined && now - heard >= this.hold) this.answered.delete(n.address);
      // Every third of the holding time once it worked, each round until then.
      if (last !== undefined && heard !== undefined && heard >= last && now - last < this.hold / 3) continue;
      this.registeredAt.set(n.address, now);
      this.post(nbma, this.message({ type: 'registration-request', target: n.address, ...(c.noUnique ? {} : { unique: true }) }));
    }
  }

  settle(): boolean {
    const now = this.host.now();
    const waiting = this.outbox;
    this.outbox = [];
    for (const x of waiting) {
      if (x.until < now) continue;
      if (this.host.ready(this.iface, x.nbma)) {
        this.host.transmit(this.iface, x.nbma, x.message);
        this.changed = true;
      } else this.outbox.push(x);
    }
    for (const [a, e] of this.cache) if (e.expires !== undefined && e.expires <= now) this.cache.delete(a), (this.changed = true);
    for (let k = this.shortcuts.length - 1; k >= 0; k--) if (this.shortcuts[k]!.expires <= now) this.shortcuts.splice(k, 1);
    const was = this.changed;
    this.changed = false;
    return was;
  }

  /** The outside address for a packet leaving by this tunnel, or undefined when it is lost. */
  nextFor(p: { dst: Ipv4Address }, nextHop: Ipv4Address): Ipv4Address | undefined {
    const short = this.shortcuts.filter((x) => networkAddress(p.dst, x.prefix) === x.network).sort((a, b) => b.prefix - a.prefix)[0];
    if (short && this.host.ready(this.iface, short.nbma)) return short.nbma;
    const known = this.nbmaOf(nextHop);
    if (known !== undefined && (this.config?.maps.has(nextHop) || this.host.ready(this.iface, known))) return known;
    const server = this.config?.nhs.find((n) => n.address !== nextHop && this.nbmaOf(n.address));
    if (!server) return known;
    if (known === undefined) this.ask(nextHop);
    // Until the answer comes the next hop server relays.
    return this.nbmaOf(server.address);
  }

  private ask(target: Ipv4Address): void {
    const now = this.host.now();
    if (now - (this.asked.get(target) ?? -Infinity) < ASK_AGAIN_MS) return;
    this.asked.set(target, now);
    const m = this.message({ type: 'resolution-request', target });
    const nh = this.host.route(this.iface, target);
    const via = (nh?.tunnel && nh.nextHop !== target ? this.nbmaOf(nh.nextHop) : undefined) ?? this.config?.nhs.map((n) => this.nbmaOf(n.address)).find(Boolean);
    if (via) this.post(via, m);
  }

  /** `ip nhrp redirect`: a packet came in by this tunnel and goes out by it again. */
  relayed(p: IpPacket, from: Ipv4Address): void {
    if (!this.config?.redirect) return;
    const key = `${from}|${p.dst}`;
    const now = this.host.now();
    if (now - (this.redirected.get(key) ?? -Infinity) < REDIRECT_AGAIN_MS) return;
    if (this.redirected.size > 500) this.redirected.clear();
    this.redirected.set(key, now);
    this.post(from, this.message({ type: 'redirect', target: p.dst }));
  }

  private learn(address: Ipv4Address, nbma: Ipv4Address, kind: NhrpEntry['kind'], holdtime: number): void {
    const now = this.host.now();
    const had = this.cache.get(address);
    if (!had || had.nbma !== nbma) this.changed = true;
    this.cache.set(address, { address, nbma, kind: had?.kind === 'registered' ? 'registered' : kind, createdAt: had?.nbma === nbma ? had.createdAt : now, expires: now + holdtime * 1000 });
  }

  /** `outside`: where the packet really came from, which is another address than it says behind NAT. */
  receive(m: NhrpMessage, outside: Ipv4Address): void {
    const c = this.config;
    if (!c || c.networkId === undefined) return;
    const said = m.type === 'registration-request' ? 'registration' : m.type === 'resolution-request' ? 'resolution' : m.type === 'redirect' ? 'redirect' : 'reply';
    this.traffic.received[said]++;
    if ((c.authentication ?? '') !== (m.authentication ?? '')) {
      this.host.log(`%NHRP-3-PAKERROR: Received Error Indication from ${m.from}, code: authentication failure(12), (trigger src: ${m.from} (nbma: ${outside}) dst: ${m.target})`);
      return;
    }
    switch (m.type) {
      case 'registration-request': {
        if (m.target !== this.iface.ip?.address) return;
        const had = this.cache.get(m.from);
        // `unique`: the address belongs to whoever registered it first, until that expires.
        if (had && had.kind === 'registered' && had.nbma !== outside && m.unique) return this.post(outside, this.message({ type: 'registration-reply', target: m.from, refused: true }));
        this.learn(m.from, outside, 'registered', m.holdtime);
        this.cache.get(m.from)!.kind = 'registered';
        return this.post(outside, this.message({ type: 'registration-reply', target: m.from }));
      }
      case 'registration-reply':
        if (m.refused) return void this.host.log(`%NHRP-3-PAKREPLY: Receive Registration Reply packet with error - unique address registered already(14)`);
        if (!this.answered.has(m.from)) this.changed = true;
        this.answered.set(m.from, this.host.now());
        return;
      case 'resolution-request': {
        const way = this.host.route(this.iface, m.target);
        if (!way || (m.hops ?? 0) > 8) return;
        if (way.ours || !way.tunnel) {
          this.learn(m.from, m.nbma, 'resolved', m.holdtime);
          return this.post(m.nbma, this.message({ type: 'resolution-reply', target: m.target, network: way.ours ? m.target : way.network, prefix: way.ours ? 32 : way.prefix }));
        }
        const next = this.nbmaOf(way.nextHop);
        if (next && next !== outside) this.post(next, { ...m, hops: (m.hops ?? 0) + 1 });
        return;
      }
      case 'resolution-reply': {
        this.learn(m.from, outside, 'resolved', m.holdtime);
        this.changed = true;
        if (m.network === undefined || m.prefix === undefined || (m.prefix === 32 && m.network === m.from)) return;
        const k = this.shortcuts.findIndex((x) => x.network === m.network && x.prefix === m.prefix);
        this.shortcuts.splice(k < 0 ? this.shortcuts.length : k, k < 0 ? 0 : 1, { network: m.network, prefix: m.prefix, nextHop: m.from, nbma: outside, expires: this.host.now() + m.holdtime * 1000 });
        return;
      }
      case 'redirect':
        if (c.shortcut) this.ask(m.target);
    }
  }

  clear(): void {
    this.cache.clear();
    this.shortcuts.length = 0;
    this.asked.clear();
    this.registeredAt.clear();
    this.answered.clear();
  }
}
