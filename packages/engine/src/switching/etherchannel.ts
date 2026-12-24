import type { MacAddress } from '../core/addressing';
import { SLOW_PROTOCOLS_MAC, type ChannelPdu, type Frame } from '../core/frames';
import { shortName, type ChannelMode, type Interface } from '../devices/device';

export type ChannelProtocol = 'lacp' | 'pagp' | 'on';

export function channelProtocol(mode: ChannelMode): ChannelProtocol {
  if (mode === 'active' || mode === 'passive') return 'lacp';
  if (mode === 'desirable' || mode === 'auto') return 'pagp';
  return 'on';
}

/**
 * Do these two ends agree to bundle? LACP needs at least one active side, PAgP at least one
 * desirable side, and both ends must speak the same protocol. Mode `on` sends nothing and never
 * negotiates, so it is handled by the caller.
 */
export function negotiates(local: ChannelMode, peer: ChannelPdu | undefined): boolean {
  if (!peer || channelProtocol(local) !== peer.kind) return false;
  if (peer.kind === 'lacp') return local === 'active' || peer.mode === 'active';
  return local === 'desirable' || peer.mode === 'desirable';
}

/** The Layer 2 settings every member of a bundle must share with its port-channel. */
export function sameL2(a: Interface, b: Interface): boolean {
  const allowed = (i: Interface) => (i.allowedVlans === 'all' ? 'all' : [...i.allowedVlans].sort((x, y) => x - y).join(','));
  if (!!a.routed !== !!b.routed) return false;
  if (a.routed) return true;
  if (a.mode !== b.mode) return false;
  if (a.mode === 'access') return a.accessVlan === b.accessVlan;
  return a.nativeVlan === b.nativeVlan && allowed(a) === allowed(b);
}

export function copyL2(from: Interface, to: Interface): void {
  to.routed = from.routed;
  to.mode = from.mode;
  to.accessVlan = from.accessVlan;
  to.nativeVlan = from.nativeVlan;
  to.allowedVlans = from.allowedVlans === 'all' ? 'all' : new Set(from.allowedVlans);
}

/** Why a member is or is not in its bundle, as the flags in `show etherchannel summary`. */
export type MemberFlag = 'P' | 'I' | 's' | 'D' | 'H';

export const LOAD_BALANCE = ['src-mac', 'dst-mac', 'src-dst-mac', 'src-ip', 'dst-ip', 'src-dst-ip'] as const;
export type LoadBalance = (typeof LOAD_BALANCE)[number];

/** Which link a frame takes. Without an IPv4 header the IP methods fall back to the MAC addresses. */
export function bundleHash(method: LoadBalance, f: Frame): number {
  const p = f.payload as { src?: string; dst?: string };
  const ip = method.endsWith('ip') && typeof p.src === 'string' && p.src.includes('.') && typeof p.dst === 'string';
  const low = (x: string) => (ip ? Number(x.split('.')[3]) : parseInt(x.slice(-4), 16));
  const [src, dst] = ip ? [low(p.src!), low(p.dst!)] : [low(f.src), low(f.dst)];
  return method.startsWith('src-dst') ? src ^ dst : method.startsWith('src') ? src : dst;
}

export interface ChannelView {
  id: number;
  po: Interface;
  members: { port: Interface; flag: MemberFlag }[];
  protocol: ChannelProtocol;
}

export interface BundleHost {
  readonly interfaces: Interface[];
  /** The address this device gives as its LACP system. */
  system(): MacAddress;
  send(port: Interface, frame: Frame): void;
  /** Whether a member's settings are the ones its port-channel has. */
  matches(member: Interface, po: Interface): boolean;
  /** The port-channel went up or down. */
  changed(po: Interface): void;
  /** A line for `debug etherchannel`. */
  debug?(line: string): void;
}

/** The port-channels of one device: who is a member, what the far end said, and which links carry traffic. */
export class Bundles {
  /** `port-channel load-balance <method>` and `lacp system-priority`. */
  method: LoadBalance = 'src-mac';
  systemPriority = 32768;
  /** What arrived on each member since the last round. */
  private readonly heard = new Map<Interface, ChannelPdu>();
  private readonly last = new Map<Interface, ChannelPdu>();
  private readonly flags = new Map<Interface, MemberFlag>();
  private readonly up = new Map<Interface, boolean>();

  /** Negotiation frames per member, for `show lacp counters`. */
  private readonly frames = new Map<Interface, { sent: number; received: number }>();

  constructor(private readonly host: BundleHost) {}

  counters(port: Interface): { sent: number; received: number } {
    return this.frames.get(port) ?? { sent: 0, received: 0 };
  }

  clearCounters(kind: 'lacp' | 'pagp'): void {
    for (const p of [...this.frames.keys()]) if (!p.channelGroup || channelProtocol(p.channelGroup.mode) === kind) this.frames.delete(p);
  }

  private count(port: Interface, what: 'sent' | 'received'): void {
    const n = this.frames.get(port) ?? { sent: 0, received: 0 };
    n[what]++;
    this.frames.set(port, n);
  }

  get channels(): Interface[] {
    return this.host.interfaces.filter((i) => i.kind === 'port-channel');
  }

  id(po: Interface): number {
    return Number(/(\d+)$/.exec(po.name)![1]);
  }

  find(id: number): Interface | undefined {
    return this.channels.find((po) => this.id(po) === id);
  }

  members(po: Interface): Interface[] {
    const id = this.id(po);
    return this.host.interfaces.filter((p) => p.kind === 'physical' && p.channelGroup?.id === id);
  }

  /** The members traffic runs over now. */
  working(po: Interface): Interface[] {
    return this.members(po).filter((p) => p.bundled && p.isUp);
  }

  /** The port a frame from `port` belongs to: its port-channel while bundled, otherwise itself. */
  logicalOf(port: Interface): Interface {
    return port.bundled && port.channelGroup ? (this.find(port.channelGroup.id) ?? port) : port;
  }

  /** A member whose settings do not match its port-channel, or that waits in reserve, passes no traffic at all. */
  suspended(p: Interface): boolean {
    return p.channelGroup !== undefined && (this.flags.get(p) === 's' || this.flags.get(p) === 'H');
  }

  /** Refuses a mode that speaks another protocol than the members there are. */
  check(port: Interface, id: number, mode: ChannelMode): void {
    if (port.kind !== 'physical') throw new Error('Invalid input detected');
    const po = this.find(id);
    const others = po ? this.members(po).filter((p) => p !== port) : [];
    if (others.some((p) => channelProtocol(p.channelGroup!.mode) !== channelProtocol(mode))) {
      throw new Error(`Command rejected (Channel protocol mismatch for interface ${port.name} in group ${id}): the interface can not be added to the channel group`);
    }
  }

  leave(port: Interface): void {
    port.channelGroup = undefined;
    port.bundled = undefined;
    this.flags.delete(port);
    this.last.delete(port);
  }

  views(): ChannelView[] {
    return this.channels.map((po) => {
      const members = this.members(po);
      return { id: this.id(po), po, members: members.map((port) => ({ port, flag: this.flags.get(port) ?? 'D' })), protocol: members[0] ? channelProtocol(members[0].channelGroup!.mode) : 'on' };
    });
  }

  hear(on: Interface, p: ChannelPdu): void {
    if (!on.channelGroup) return;
    this.count(on, 'received');
    this.heard.set(on, p);
    this.last.set(on, p);
  }

  /** What the far end of a member last said. */
  partner(port: Interface): ChannelPdu | undefined {
    return this.last.get(port);
  }

  /** Sends a frame over one member: the same conversation always takes the same link. */
  carry(po: Interface, out: Frame): void {
    const members = this.working(po);
    const member = members[bundleHash(this.method, out) % members.length];
    if (member) this.host.send(member, out);
  }

  /** Says hello on every member that negotiates. */
  tick(): void {
    this.heard.clear();
    for (const p of this.host.interfaces) {
      const cg = p.channelGroup;
      // A suspended member stays quiet, so the far end does not bundle a link this end will not use.
      if (!cg || cg.mode === 'on' || !p.isUp || this.flags.get(p) === 's') continue;
      const kind = channelProtocol(cg.mode) as 'lacp' | 'pagp';
      this.count(p, 'sent');
      this.host.send(p, { src: p.mac, dst: SLOW_PROTOCOLS_MAC, payload: { kind, mode: cg.mode as ChannelPdu['mode'], system: this.host.system(), group: cg.id, priority: p.lacp?.priority ?? 32768, fast: p.lacp?.fast } });
    }
  }

  /** Decides which member ports are bundled, from what the far end said this round. */
  settle(): boolean {
    let changed = false;
    for (const po of this.channels) {
      const wasUp = this.up.get(po) ?? false;
      const before = this.members(po).map((m) => m.bundled);
      let partner: string | undefined;
      for (const m of this.members(po)) {
        const mode = m.channelGroup!.mode;
        const heard = this.heard.get(m);
        let flag: MemberFlag;
        if (!m.isUp) this.last.delete(m);
        if (!m.isUp) flag = 'D';
        else if (mode !== 'on' && !negotiates(mode, heard)) flag = 'I';
        else if (!this.host.matches(m, po)) flag = 's';
        else if (heard && partner !== undefined && heard.system !== partner) flag = 's';
        else flag = 'P';
        if (flag === 'P' && heard) partner ??= heard.system;
        const bundled = flag === 'P';
        m.bundled = bundled;
        this.flags.set(m, flag);
      }
      // `lacp max-bundle`: the ports with the lowest priority carry traffic, the others stand by.
      const max = po.lacp?.maxBundle ?? (po.lacp?.minLinks ? 8 : undefined) ?? 8;
      const working = this.members(po).filter((m) => m.bundled).sort((a, b) => (a.lacp?.priority ?? 32768) - (b.lacp?.priority ?? 32768) || this.host.interfaces.indexOf(a) - this.host.interfaces.indexOf(b));
      for (const m of working.slice(max)) {
        m.bundled = false;
        this.flags.set(m, 'H');
      }
      // `port-channel min-links`: too few links left take the whole bundle down.
      if (working.length && working.length < (po.lacp?.minLinks ?? 1)) for (const m of working) {
        m.bundled = false;
        this.flags.set(m, 's');
      }
      this.members(po).forEach((m, k) => {
        if (!!before[k] === !!m.bundled) return;
        changed = true;
        this.host.debug?.(m.bundled ? `FEC: Bndl msg to PM for port ${shortName(m.name)} to Agport ${shortName(po.name)}` : `FEC: Un-Bndl msg to PM for port ${shortName(m.name)} from ${shortName(po.name)}`);
      });
      this.up.set(po, po.isUp);
      if (po.isUp !== wasUp) this.host.changed(po);
    }
    return changed;
  }
}

export function showEtherchannelSummary(channels: ChannelView[], routed = false): string {
  const proto: Record<ChannelProtocol, string> = { lacp: 'LACP', pagp: 'PAgP', on: '-' };
  const rows = channels.map((c) => {
    const ports = c.members.map((m) => `${shortName(m.port.name)}(${m.flag})`.padEnd(12)).join('');
    return `${String(c.id).padEnd(7)}${`Po${c.id}(${routed || c.po.routed ? 'R' : 'S'}${c.po.isUp ? 'U' : 'D'})`.padEnd(16)}${proto[c.protocol].padEnd(10)}${ports.trimEnd()}`;
  });
  return [
    'Flags:  D - down        P - bundled in port-channel',
    '        I - stand-alone s - suspended',
    '        H - Hot-standby (LACP only)',
    '        R - Layer3      S - Layer2',
    '        U - in use      f - failed to allocate aggregator',
    '',
    `Number of channel-groups in use: ${channels.length}`,
    `Number of aggregators:           ${channels.length}`,
    '',
    'Group  Port-channel  Protocol    Ports',
    '------+-------------+-----------+-----------------------------------------------',
    ...rows,
  ].join('\n');
}
