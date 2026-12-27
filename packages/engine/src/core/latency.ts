import type { Device, Interface } from '../devices/device';
import { bgpBytes } from './tcp';
import { duplexOf, portSpeedMbps } from '../devices/device';
import { isIpPacket, type Frame, type Packet } from './frames';

/**
 * How long a frame takes to cross one hop, built from what really costs time on a network:
 * the sender's processing, waiting behind earlier frames on the same port, putting the bits on
 * the wire (size over port speed), and the signal travelling down the cable. Everything random
 * comes from a seeded generator, so the same lab gives the same answers every time.
 */

/** Conditions set on a cable: a WAN circuit's length, extra delay, jitter and loss. */
export interface LinkConditions {
  distanceKm?: number;
  extraDelayMs?: number;
  jitterMs?: number;
  /** Chance of losing a user packet, in percent. Control protocols and TCP data are not dropped (see `lossFor`). */
  lossPct?: number;
  /** A cable laid from end to end: its length in metres, and what else takes signal on the way (see `signal.ts`). */
  cableM?: number;
  /** Pairs of connectors besides those at the ends, as in a patch panel. */
  couplers?: number;
  splices?: number;
  /** An attenuator in the line. */
  attenuatorDb?: number;
}

export const LINK_LIMITS = { distanceKm: 40_000, extraDelayMs: 2_000, jitterMs: 1_000, lossPct: 100, cableM: 200_000, couplers: 40, splices: 200, attenuatorDb: 40 } as const;
/** Things one counts. */
const WHOLE: readonly (keyof LinkConditions)[] = ['couplers', 'splices'];

/** Light in fibre (and signals in copper) covers a kilometre in about 5 microseconds. */
export const PROPAGATION_MS_PER_KM = 0.005;
/** A patch cable. */
export const DEFAULT_CABLE_KM = 0.003;
/** Preamble, start delimiter and the gap between frames: bytes the wire is busy for besides the frame. */
const WIRE_OVERHEAD = 20;
/** A Wi-Fi client's usable rate, and the wait for airtime every frame pays. */
const AIR_MBPS = 144;
const AIR_ACCESS_MS = 0.9;
/** Ethernet's slot time at 100 Mbps, and the share of frames a duplex mismatch ruins on a quiet link. */
const SLOT_MS = 0.005;
const MISMATCH_LOSS = 0.1;
/** How long TCP waits before it resends a lost segment. */
export const TCP_RTO_MS = 200;

/** Checks and tidies conditions typed by a person or read from a file. Undefined when nothing is set. */
export function linkConditions(input: LinkConditions | undefined): LinkConditions | undefined {
  if (!input) return undefined;
  const out: LinkConditions = {};
  for (const key of Object.keys(LINK_LIMITS) as (keyof typeof LINK_LIMITS)[]) {
    const v = input[key];
    if (v === undefined || v === 0) continue;
    if (!Number.isFinite(v) || v < 0 || v > LINK_LIMITS[key]) throw new Error(`${key} must be between 0 and ${LINK_LIMITS[key]}`);
    if (WHOLE.includes(key) && !Number.isInteger(v)) throw new Error(`${key} must be a whole number`);
    out[key] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Mulberry32: small, fast and repeatable. */
export class Random {
  private state: number;
  constructor(seed = 1) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** Bytes of application data a packet carries. */
function dataBytes(p: Packet): number {
  switch (p.kind) {
    case 'icmp':
      return 8 + (p.bytes ?? 32);
    case 'ipv6':
      return dataBytes(p.inner);
    case 'icmpv6':
      return 8 + (p.type.startsWith('echo') ? 32 : 24);
    case 'tcp': {
      const body = (p.data?.record ? p.data.record.sealed.length / 2 : (p.data?.text.length ?? 0) + (p.data?.web?.body.length ?? 0)) + (p.transfer?.data?.length ?? 0) + (p.bgp ? bgpBytes(p.bgp) : 0);
      return 20 + Math.min(body, p.segment ?? 1460);
    }
    case 'udp':
      return 8 + (p.esp ? p.esp.size : p.dtls ? 13 + (p.dtls.esp?.size ?? 24) : p.dhcp ? 300 : p.syslog ? p.syslog.text.length + 5 : p.rip ? 4 + 20 * p.rip.routes.length : p.rtp !== undefined ? 172 : p.stream ? p.stream.bytes : (p.tftp?.data?.length ?? 0) > 0 ? 516 : 48);
    case 'ospf':
      return 64;
    case 'eigrp':
      return 40 + 28 * (p.eigrp.routes?.length ?? 0);
    case 'isis': {
      const m = p.isis;
      // Hellos are padded to the MTU.
      if (m.type === 'hello') return Math.max(60, m.mtu);
      return m.type === 'lsp' ? 30 + 11 * m.lsp.neighbors.length + 9 * m.lsp.ip.length + 14 * m.lsp.ip6.length : 36 + 16 * m.entries.length;
    }
    case 'vrrp':
      return 20;
    case 'esp':
      // The whole inner packet, plus the ESP header, IV, padding and integrity check.
      return p.size;
    case 'gre':
    case 'ipip':
      return (p.kind === 'gre' ? 4 + (p.key === undefined ? 0 : 4) : 0) + (p.inner ? (isIpPacket(p.inner) ? 20 : 40) + dataBytes(p.inner) : 0);
    case 'pim':
      return p.pim.type === 'register' ? 8 + (p.pim.inner ? 20 + dataBytes(p.pim.inner) : 20) : 34;
    case 'pppoe':
      // Six bytes of PPPoE and two of PPP in front of what they carry.
      return p.ppp?.protocol === 'IP' ? 8 + 20 + dataBytes(p.ppp.packet) : 32;
    default:
      return 28;
  }
}

/** Size of the Ethernet frame, header and checksum included (64 bytes at least). */
export function frameBytes(frame: Frame): number {
  const p = frame.payload;
  const ip = p.kind === 'icmpv6' || p.kind === 'ipv6' ? 40 : isIpPacket(p) ? 20 : 0;
  return Math.max(64, 18 + (frame.vlan !== undefined ? 4 : 0) + 4 * (frame.mpls?.length ?? 0) + ip + dataBytes(p));
}

/** Milliseconds to clock `bytes` out of a port. */
export function serialisationMs(bytes: number, mbps: number): number {
  return ((bytes + WIRE_OVERHEAD) * 8) / (mbps * 1000);
}

/** Time the sending device spends on a frame before it reaches the port, before jitter. */
function processingMs(device: Device, frame: Frame): number {
  const p = frame.payload;
  const own = 'src' in p && 'answersTo' in device && (device as unknown as { answersTo(ip: string): boolean }).answersTo(p.src);
  switch (device.kind) {
    case 'switch':
      // Hardware switching; anything the switch itself writes comes from its CPU.
      return own ? 0.35 : 0.012;
    case 'router':
      // Transit traffic is fast switched. Echo replies and TTL errors are built by the CPU, at low priority.
      return own ? 0.3 : 0.06;
    case 'firewall':
      // Every packet is looked up in the connection table and inspected.
      return own ? 0.3 : 0.09;
    case 'ap':
    case 'wlc':
      return 0.15;
    default:
      return 0.05;
  }
}

/** What a frame does to a link: when it arrives, or that it was lost. */
export class LatencyModel {
  private random: Random;
  /** Per direction (the sending port): when the port is free, and when the last frame lands. */
  private readonly ports = new WeakMap<Interface, { freeAt: number; lastArrival: number }>();

  constructor(seed = 1) {
    this.random = new Random(seed);
  }

  /** Restarts the random sequence, so a run can be repeated. */
  reseed(seed: number): void {
    this.random = new Random(seed);
  }

  /** Virtual time at which `frame`, sent now, reaches the far end; undefined when the link loses it. */
  arrival(now: number, from: Interface, to: Interface, frame: Frame, air: boolean, c: LinkConditions | undefined, errorPct = 0): number | undefined {
    const rnd = () => this.random.next();
    let processing = processingMs(from.device, frame) * (0.7 + 0.9 * rnd());
    // Now and then the CPU of a router or switch is busy with something else.
    if ((from.device.kind === 'router' || from.device.kind === 'firewall' || from.device.kind === 'switch') && processing > 0.2 && rnd() < 0.04) processing += 0.5 + 1.5 * rnd();
    const mbps = air ? AIR_MBPS : Math.min(portSpeedMbps(from), portSpeedMbps(to));
    const state = this.ports.get(from) ?? { freeAt: 0, lastArrival: 0 };
    let start = Math.max(now + processing, state.freeAt);
    if (!air && (duplexOf(from) === 'half' || duplexOf(to) === 'half')) {
      const busyUntil = this.ports.get(to)?.freeAt ?? 0;
      const mismatch = duplexOf(from) !== duplexOf(to);
      if (mismatch && (busyUntil > start || rnd() < MISMATCH_LOSS) && lossFor(frame.payload) !== 'keep') {
        // One end talks while the other is still talking: a late collision at the half-duplex end, and a broken frame.
        const half = duplexOf(from) === 'half' ? from : to;
        half.counters.lateCollisions = (half.counters.lateCollisions ?? 0) + 1;
        if (lossFor(frame.payload) === 'drop') return undefined;
        start += TCP_RTO_MS;
      } else if (busyUntil > start) {
        // Half duplex shares the wire: wait for the far end to finish, then back off a little.
        from.counters.collisions = (from.counters.collisions ?? 0) + 1;
        start = busyUntil + SLOT_MS * (1 + 3 * rnd());
      }
    }
    const sent = start + serialisationMs(frameBytes(frame), mbps);
    let travel = air ? AIR_ACCESS_MS * (0.5 + 1.5 * rnd()) : ((c?.distanceKm ?? 0) + (c?.cableM ? c.cableM / 1000 : c?.distanceKm ? 0 : DEFAULT_CABLE_KM)) * PROPAGATION_MS_PER_KM;
    travel += c?.extraDelayMs ?? 0;
    if (c?.jitterMs) travel += c.jitterMs * rnd();
    const lossPct = (c?.lossPct ?? 0) + errorPct;
    if (lossPct && rnd() * 100 < lossPct) {
      const fate = lossFor(frame.payload);
      if (fate === 'drop') {
        this.ports.set(from, { freeAt: sent, lastArrival: state.lastArrival });
        return undefined;
      }
      if (fate === 'resend') travel += TCP_RTO_MS;
    }
    // Frames on one wire never overtake each other.
    const at = Math.max(micro(sent + travel), micro(state.lastArrival + 0.001));
    this.ports.set(from, { freeAt: sent, lastArrival: at });
    return at;
  }
}

/** Whole microseconds, so adding many delays never drifts. */
export function micro(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}

/**
 * What loss does to a packet. Pings and UDP disappear. A lost TCP segment is resent after a
 * timeout, so it arrives late. Routing, spanning tree and discovery packets are spared: one
 * convergence round stands for a whole hello interval, where a single lost hello changes nothing.
 */
function lossFor(p: Packet): 'drop' | 'resend' | 'keep' {
  if (p.kind === 'icmp') return 'drop';
  if (p.kind === 'ipv6') return lossFor(p.inner);
  if (p.kind === 'icmpv6') return p.type.startsWith('echo') ? 'drop' : 'keep';
  if (p.kind === 'tcp') return p.flags === 'syn' ? 'drop' : 'resend';
  if (p.kind === 'udp') return p.hsrp || p.glbp || p.capwap || p.rip ? 'keep' : 'drop';
  return 'keep';
}
