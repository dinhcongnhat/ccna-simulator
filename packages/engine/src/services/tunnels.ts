import type { Ipv4Address, MacAddress } from '../core/addressing';
import { isValidIp } from '../core/addressing';
import { isIpv6Packet, type Frame, type GrePacket, type IpipPacket, type IpPacket, type Ipv6Packet, type IsisPacket } from '../core/frames';
import { ipv6MulticastMac } from '../core/ipv6';
import type { Interface } from '../devices/device';
import { ISIS_L2_MAC } from '../routing/isis';
import { NhrpPort, type NhrpConfig } from './nhrp';

/** `interface Tunnel<n>`: packets of one network carried inside packets of another. */
export interface TunnelConfig {
  mode: 'gre' | 'ipip' | 'ipsec';
  /** `tunnel mode ipv6ip`: the packet inside is IPv6 only. */
  six?: boolean;
  /** An interface or an address of ours. */
  source?: string;
  destination?: Ipv4Address;
  /** `tunnel mode gre multipoint`: many far ends, found by NHRP. */
  multipoint?: boolean;
  nhrp?: NhrpConfig;
  /** `tunnel protection ... shared`: several tunnels from one source share their security associations. */
  shared?: boolean;
  /** `if-state nhrp`. */
  ifState?: boolean;
  key?: number;
  /** `keepalive <seconds> <retries>`. */
  keepalive?: { period: number; retries: number };
  /** `tunnel protection ipsec profile <name>`. */
  protection?: string;
  /** `tunnel vrf <name>`: the routing table the outside packets use. */
  vrf?: string;
}

export interface TunnelHost {
  interfaces(): Interface[];
  findIface(name: string): Interface | undefined;
  now(): number;
  log(line: string): void;
  /** The interface the outside packets to `dst` leave by, in this VRF. */
  way(dst: Ipv4Address, vrf: string | undefined): Interface | undefined;
  /** Sends an outside packet by the routing table of this VRF. */
  launch(p: IpPacket, vrf: string | undefined): void;
  /** A packet came out of the tunnel. */
  deliver(i: Interface, frame: Frame): void;
  /** Seals a packet for an IPsec tunnel; false while there is no security association. */
  seal(i: Interface, p: IpPacket | Ipv6Packet): void;
  secured(i: Interface): boolean;
  mtu(i: Interface): number;
  /** Whether IPsec to a far end is up; starts it when it is not. */
  secure(i: Interface, nbma: Ipv4Address): boolean;
  route(i: Interface, to: Ipv4Address): { ours: boolean; tunnel: boolean; nextHop: Ipv4Address; network: Ipv4Address; prefix: number } | undefined;
}

/** What each header costs. */
const IP = 20;
const GRE = 4;
/** ESP in tunnel mode with AES and SHA, padding included: IOS answers 1438 for a 1500 byte line. */
export const ESP_OVERHEAD = 62;

const RECURSIVE = 'recursive routing';

interface State {
  up: boolean;
  why?: string;
  /** Keepalives sent since the last one came back. */
  missed: number;
}

export class Tunnels {
  private readonly states = new WeakMap<Interface, State>();
  private readonly told = new Set<string>();

  private readonly ports = new WeakMap<Interface, NhrpPort>();
  /** Outside addresses that opened IPsec to a multipoint tunnel. */
  private readonly callers = new WeakMap<Interface, Set<Ipv4Address>>();
  /** The packet that is coming in: a hub may send it out by the same tunnel. */
  private inbound?: { i: Interface; nbma: Ipv4Address };

  constructor(private readonly host: TunnelHost) {}

  nhrp(i: Interface): NhrpPort {
    let p = this.ports.get(i);
    if (!p) {
      p = new NhrpPort(i, {
        now: () => this.host.now(),
        log: (line) => this.host.log(line),
        own: (x) => this.addressOf(x),
        transmit: (x, nbma, nhrp) => this.wrap(x, nbma, { nhrp }),
        route: (x, to) => this.host.route(x, to),
        ready: (x, nbma) => x.tunnel!.protection === undefined || this.host.secure(x, nbma),
      });
      this.ports.set(i, p);
    }
    return p;
  }

  /** The far ends of a tunnel that IPsec has to know; `active` ones are called without waiting for traffic. */
  farEnds(i: Interface): { peer: Ipv4Address; active: boolean }[] {
    const t = i.tunnel!;
    if (!t.multipoint) return t.destination ? [{ peer: t.destination, active: true }] : [];
    const port = this.nhrp(i);
    const fixed = port.fixed;
    const others = new Set([...port.entries().map((e) => e.nbma), ...port.shortcuts.map((x) => x.nbma), ...(this.callers.get(i) ?? [])]);
    return [...fixed.map((peer) => ({ peer, active: true })), ...[...others].filter((x) => !fixed.includes(x)).map((peer) => ({ peer, active: false }))];
  }

  /** Somebody starts IPsec to one of our addresses: a multipoint tunnel with protection takes anybody with the key. */
  meet(peer: Ipv4Address, own: Ipv4Address): void {
    const i = this.list().find((x) => x.adminUp && x.tunnel!.multipoint && x.tunnel!.protection !== undefined && this.addressOf(x) === own);
    if (!i || this.farEnds(i).some((f) => f.peer === peer)) return;
    if (!this.callers.has(i)) this.callers.set(i, new Set());
    this.callers.get(i)!.add(peer);
  }

  /** Starts IPsec to a far end nobody called yet. */
  call(i: Interface, peer: Ipv4Address): void {
    if (this.farEnds(i).some((f) => f.peer === peer)) return;
    if (!this.callers.has(i)) this.callers.set(i, new Set());
    this.callers.get(i)!.add(peer);
  }

  forget(i: Interface): void {
    this.callers.delete(i);
    this.nhrp(i).clear();
  }

  list(): Interface[] {
    return this.host.interfaces().filter((i) => i.tunnel !== undefined);
  }

  isUp(i: Interface): boolean {
    return this.states.get(i)?.up ?? false;
  }

  /** Why the line protocol is down. */
  problem(i: Interface): string | undefined {
    return this.states.get(i)?.why;
  }

  sourceOf(i: Interface): Interface | undefined {
    const s = i.tunnel?.source;
    if (s === undefined) return undefined;
    return isValidIp(s) ? this.host.interfaces().find((x) => x.ip?.address === s) : this.host.findIface(s);
  }

  addressOf(i: Interface): Ipv4Address | undefined {
    return this.sourceOf(i)?.ip?.address;
  }

  /** The largest packet that goes through whole. */
  mtuOf(i: Interface): number {
    const t = i.tunnel!;
    const target = t.destination ?? (t.multipoint ? this.nhrp(i).fixed[0] : undefined);
    const way = target && this.host.way(target, t.vrf);
    const line = way && way !== i ? this.host.mtu(way) : 1500;
    return line - (t.mode === 'ipsec' ? ESP_OVERHEAD : IP + (t.mode === 'gre' ? GRE + (t.key !== undefined ? 4 : 0) : 0));
  }

  private check(i: Interface): string | undefined {
    const t = i.tunnel!;
    if (!i.adminUp) return 'administratively down';
    if (!t.source) return 'no tunnel source';
    if (!t.destination && !t.multipoint) return 'no tunnel destination';
    const source = this.sourceOf(i);
    if (!source?.isUp || !source.ip) return `tunnel source ${t.source} is down or has no address`;
    if ((source.vrf ?? undefined) !== t.vrf) return `tunnel source ${t.source} is in another VRF (tunnel vrf)`;
    if (t.multipoint && t.ifState && t.nhrp?.nhs.length && !this.nhrp(i).answered.size) return 'no next hop server answers (if-state nhrp)';
    if (t.multipoint || !t.destination) return undefined;
    const way = this.host.way(t.destination, t.vrf);
    if (!way) return `no route to tunnel destination ${t.destination}`;
    if (way === i) return RECURSIVE;
    if (t.mode === 'ipsec' && !this.host.secured(i)) return t.protection ? 'no IPsec security association' : 'no tunnel protection';
    if (t.keepalive && (this.states.get(i)?.missed ?? 0) > t.keepalive.retries) return 'the far end does not answer keepalives';
    return undefined;
  }

  tick(): void {
    for (const i of this.list()) {
      const t = i.tunnel!;
      const s = this.states.get(i);
      if (t.nhrp && s && (s.up || t.ifState)) this.nhrp(i).tick();
      if (!s || !t.keepalive || t.mode !== 'gre') continue;
      const own = this.addressOf(i);
      if (!i.adminUp || !own || !t.destination || this.host.way(t.destination, t.vrf) === i) continue;
      s.missed++;
      // A packet to ourselves, inside one to the far end: it comes back without the far end knowing what it is.
      const home: GrePacket = { kind: 'gre', src: t.destination, dst: own, ttl: 255, ...(t.key !== undefined ? { key: t.key } : {}) };
      this.host.launch({ ...home, src: own, dst: t.destination, inner: home }, t.vrf);
    }
  }

  settle(): boolean {
    let changed = false;
    for (const i of this.list()) {
      const s: State = this.states.get(i) ?? { up: false, missed: 0 };
      this.states.set(i, s);
      i.overlay = { mtu: this.mtuOf(i), send: (p) => this.send(i, p), send6: (p) => this.send(i, p), ...(i.tunnel!.multipoint ? { sendTo: (p: IpPacket, nextHop: Ipv4Address) => this.send(i, p, nextHop) } : {}), ...(i.tunnel!.mode === 'gre' ? { sendIsis: (p: IsisPacket) => this.send(i, p) } : {}) };
      const why = this.check(i);
      if (why === RECURSIVE && s.why !== why) this.host.log(`%TUN-5-RECURDOWN: ${i.name} temporarily disabled due to recursive routing`);
      s.why = why;
      if (i.tunnel!.nhrp && this.nhrp(i).settle()) changed = true;
      if (s.up === (why === undefined)) continue;
      s.up = why === undefined;
      changed = true;
    }
    return changed;
  }

  /** One GRE packet to one far end. */
  private wrap(i: Interface, dst: Ipv4Address, body: Pick<GrePacket, 'inner' | 'nhrp' | 'dscp'>): void {
    const src = this.addressOf(i);
    const t = i.tunnel!;
    if (!src || this.host.way(dst, t.vrf) === i) return;
    this.host.launch({ kind: 'gre', src, dst, ttl: 255, ...body, ...(t.key !== undefined ? { key: t.key } : {}) }, t.vrf);
  }

  private sendMultipoint(i: Interface, p: IpPacket | Ipv6Packet | IsisPacket, nextHop: Ipv4Address | undefined): void {
    if (!this.isUp(i)) return;
    const port = this.nhrp(i);
    const dscp = 'dscp' in p && p.dscp ? { dscp: p.dscp } : {};
    i.counters.out++;
    const [a = 0] = p.kind === 'isis' || p.dst.includes(':') ? [255] : p.dst.split('.').map(Number);
    // NHRP here knows IPv4 only, so IPv6 goes where multicast goes.
    if (a >= 224) return port.groups.forEach((nbma) => this.wrap(i, nbma, { inner: p, ...dscp }));
    const ip = p as IpPacket;
    if (this.inbound?.i === i) port.relayed(ip, this.inbound.nbma);
    const nbma = port.nextFor(ip, nextHop ?? ip.dst);
    if (nbma) this.wrap(i, nbma, { inner: p, ...dscp });
  }

  private send(i: Interface, p: IpPacket | Ipv6Packet | IsisPacket, nextHop?: Ipv4Address): void {
    if (i.tunnel!.multipoint) return this.sendMultipoint(i, p, nextHop);
    const t = i.tunnel!;
    const own = this.addressOf(i);
    // A route learned since the last round may lead into the tunnel itself.
    if (!this.isUp(i) || !own || !t.destination || this.host.way(t.destination, t.vrf) === i) return;
    i.counters.out++;
    if (t.mode !== 'gre' && p.kind === 'isis') return;
    if (t.mode === 'ipsec') return this.host.seal(i, p as IpPacket | Ipv6Packet);
    if (t.mode === 'ipip' && isIpv6Packet(p) !== !!t.six) return;
    const dscp = 'dscp' in p ? p.dscp : undefined;
    const outside = { src: own, dst: t.destination, ttl: 255, ...(dscp ? { dscp } : {}), inner: p };
    this.host.launch(t.mode === 'ipip' ? { kind: 'ipip', ...outside, inner: p as IpPacket | Ipv6Packet } : { kind: 'gre', ...outside, ...(t.key !== undefined ? { key: t.key } : {}) }, t.vrf);
  }

  /** A GRE or IP-in-IP packet for one of our addresses. `sealed`: it came inside ESP. */
  receive(p: GrePacket | IpipPacket, vrf: string | undefined, sealed = false): void {
    const fits = (x: Interface) => x.adminUp && x.tunnel!.mode === p.kind && x.tunnel!.vrf === vrf && x.tunnel!.key === p.key && this.addressOf(x) === p.dst;
    const i = this.list().find((x) => fits(x) && !x.tunnel!.multipoint && x.tunnel!.destination === p.src) ?? this.list().find((x) => fits(x) && x.tunnel!.multipoint);
    if (!i) return;
    if (i.tunnel!.protection && !sealed) {
      const line = `%CRYPTO-4-RECVD_PKT_NOT_IPSEC: Rec'd packet not an IPSEC packet. (ip) vrf/dest_addr= ${vrf ?? ''}/${p.dst}, src_addr= ${p.src}, prot= ${p.kind === 'gre' ? 47 : 4}`;
      if (!this.told.has(line)) this.host.log(line);
      return void this.told.add(line);
    }
    if (p.kind === 'gre' && p.nhrp) return void ((this.isUp(i) || i.tunnel!.ifState) && this.nhrp(i).receive(p.nhrp, p.src));
    if (!p.inner) {
      const s = this.states.get(i);
      if (s) s.missed = 0;
      return;
    }
    // The far end's keepalive goes home even while we think the tunnel is down.
    if (p.inner.kind === 'gre' && !p.inner.inner && p.inner.dst === p.src) return this.host.launch(p.inner, vrf);
    const before = this.inbound;
    this.inbound = { i, nbma: p.src };
    try {
      this.arrive(i, p.inner);
    } finally {
      this.inbound = before;
    }
  }

  arrive(i: Interface, inner: IpPacket | Ipv6Packet | IsisPacket): void {
    if (!this.isUp(i)) return;
    i.counters.in++;
    this.host.deliver(i, { src: i.mac, dst: macFor(inner, i.mac), payload: inner });
  }
}

/** The MAC address a multicast would have had on Ethernet: protocols look at it to know what is for them. */
function macFor(p: IpPacket | Ipv6Packet | IsisPacket, own: MacAddress): MacAddress {
  if (p.kind === 'isis') return ISIS_L2_MAC;
  if (p.dst.includes(':')) return /^ff/i.test(p.dst) ? ipv6MulticastMac(p.dst) : own;
  const [a, b, c, d] = p.dst.split('.').map(Number) as [number, number, number, number];
  if (a < 224 || a > 239) return own;
  const x = (n: number) => n.toString(16).padStart(2, '0');
  return `0100.5e${x(b & 127)}.${x(c)}${x(d)}`;
}
