import type { Ipv4Address, MacAddress } from '../core/addressing';
import { isValidIp } from '../core/addressing';
import { isIpv6Packet, type Frame, type GrePacket, type IpipPacket, type IpPacket, type Ipv6Packet, type IsisPacket } from '../core/frames';
import { ipv6MulticastMac } from '../core/ipv6';
import type { Interface } from '../devices/device';
import { ISIS_L2_MAC } from '../routing/isis';

/** `interface Tunnel<n>`: packets of one network carried inside packets of another. */
export interface TunnelConfig {
  mode: 'gre' | 'ipip' | 'ipsec';
  /** An interface or an address of ours. */
  source?: string;
  destination?: Ipv4Address;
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

  constructor(private readonly host: TunnelHost) {}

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
    const way = t.destination && this.host.way(t.destination, t.vrf);
    const line = way && way !== i ? this.host.mtu(way) : 1500;
    return line - (t.mode === 'ipsec' ? ESP_OVERHEAD : IP + (t.mode === 'gre' ? GRE + (t.key !== undefined ? 4 : 0) : 0));
  }

  private check(i: Interface): string | undefined {
    const t = i.tunnel!;
    if (!i.adminUp) return 'administratively down';
    if (!t.source) return 'no tunnel source';
    if (!t.destination) return 'no tunnel destination';
    const source = this.sourceOf(i);
    if (!source?.isUp || !source.ip) return `tunnel source ${t.source} is down or has no address`;
    if ((source.vrf ?? undefined) !== t.vrf) return `tunnel source ${t.source} is in another VRF (tunnel vrf)`;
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
      i.overlay = { mtu: this.mtuOf(i), send: (p) => this.send(i, p), send6: (p) => this.send(i, p), ...(i.tunnel!.mode === 'gre' ? { sendIsis: (p: IsisPacket) => this.send(i, p) } : {}) };
      const why = this.check(i);
      if (why === RECURSIVE && s.why !== why) this.host.log(`%TUN-5-RECURDOWN: ${i.name} temporarily disabled due to recursive routing`);
      s.why = why;
      if (s.up === (why === undefined)) continue;
      s.up = why === undefined;
      changed = true;
    }
    return changed;
  }

  private send(i: Interface, p: IpPacket | Ipv6Packet | IsisPacket): void {
    const t = i.tunnel!;
    const own = this.addressOf(i);
    // A route learned since the last round may lead into the tunnel itself.
    if (!this.isUp(i) || !own || !t.destination || this.host.way(t.destination, t.vrf) === i) return;
    i.counters.out++;
    if (t.mode !== 'gre' && p.kind === 'isis') return;
    if (t.mode === 'ipsec') return this.host.seal(i, p as IpPacket | Ipv6Packet);
    if (t.mode === 'ipip' && isIpv6Packet(p)) return;
    const dscp = 'dscp' in p ? p.dscp : undefined;
    const outside = { src: own, dst: t.destination, ttl: 255, ...(dscp ? { dscp } : {}), inner: p };
    this.host.launch(t.mode === 'ipip' ? { kind: 'ipip', ...outside, inner: p as IpPacket | Ipv6Packet } : { kind: 'gre', ...outside, ...(t.key !== undefined ? { key: t.key } : {}) }, t.vrf);
  }

  /** A GRE or IP-in-IP packet for one of our addresses. `sealed`: it came inside ESP. */
  receive(p: GrePacket | IpipPacket, vrf: string | undefined, sealed = false): void {
    const i = this.list().find((x) => x.adminUp && x.tunnel!.mode === p.kind && x.tunnel!.vrf === vrf && x.tunnel!.destination === p.src && x.tunnel!.key === p.key && this.addressOf(x) === p.dst);
    if (!i) return;
    if (i.tunnel!.protection && !sealed) {
      const line = `%CRYPTO-4-RECVD_PKT_NOT_IPSEC: Rec'd packet not an IPSEC packet. (ip) vrf/dest_addr= ${vrf ?? ''}/${p.dst}, src_addr= ${p.src}, prot= ${p.kind === 'gre' ? 47 : 4}`;
      if (!this.told.has(line)) this.host.log(line);
      return void this.told.add(line);
    }
    if (!p.inner) {
      const s = this.states.get(i);
      if (s) s.missed = 0;
      return;
    }
    // The far end's keepalive goes home even while we think the tunnel is down.
    if (p.inner.kind === 'gre' && !p.inner.inner && p.inner.dst === p.src) return this.host.launch(p.inner, vrf);
    this.arrive(i, p.inner);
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
