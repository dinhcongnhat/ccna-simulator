import { ipToInt, isValidIp, type Ipv4Address, type MacAddress } from '../core/addressing';
import { ipv6MulticastMac, isIpv6Multicast, isValidIpv6, normaliseIpv6, parseIpv6 } from '../core/ipv6';
import type { IcmpPacket, IgmpMessage, IgmpRecord, IpPacket, UdpPacket } from '../core/frames';
import type { Interface } from '../devices/device';

/** The host side of multicast: which groups this device listens to, and what it received. */

export const ALL_HOSTS = '224.0.0.1';
export const ALL_PIM = '224.0.0.13';
export const IGMP_V3_GROUP = '224.0.0.22';
const ALL_ROUTERS = '224.0.0.2';

export const isGroup = (ip: Ipv4Address): boolean => {
  if (ip.includes(':')) return isIpv6Multicast(ip);
  const first = Number(ip.split('.', 1)[0]);
  return first >= 224 && first <= 239;
};
/** 224.0.0.x (IPv6: scope 1 and 2) stays on the link, and every switch floods it. */
export const isLinkGroup = (ip: Ipv4Address): boolean => (ip.includes(':') ? /^ff.[0-2]/.test(ip) : ip.startsWith('224.0.0.'));

/** 0100.5e and the low 23 bits of the group: 32 groups share each address. */
export function groupMac(group: Ipv4Address): MacAddress {
  if (group.includes(':')) return ipv6MulticastMac(group);
  const low = (ipToInt(group) & 0x7fffff).toString(16).padStart(6, '0');
  return `0100.5e${low.slice(0, 2)}.${low.slice(2)}`;
}
export const isGroupMac = (mac: MacAddress): boolean => mac.startsWith('0100.5e');

/** A group a host may join. */
export function checkGroup(text: string | undefined): Ipv4Address {
  if (!isValidIp(text ?? '') || !isGroup(text!)) throw new Error('Illegal multicast group address');
  if (isLinkGroup(text!)) throw new Error('Group 224.0.0.x is reserved for the local link');
  return text!;
}

/** The same for IPv6. */
export function checkGroup6(text: string | undefined): string {
  if (!isValidIpv6(text ?? '') || !isIpv6Multicast(normaliseIpv6(text!))) throw new Error('Illegal multicast group address');
  const g = normaliseIpv6(text!);
  if (isLinkGroup(g)) throw new Error(`Group ${g.toUpperCase()} is reserved for the local link`);
  return g;
}

/** The addresses MLD and PIM use on a link where IPv4 has 224.0.0.1, .2, .13 and .22. */
export const ALL_PIM6 = 'ff02::d';
export const MLD_V2_GROUP = 'ff02::16';

export interface GroupJoin {
  group: Ipv4Address;
  /** Only from this sender (IGMPv3). */
  source?: Ipv4Address;
}

/** What arrived of one stream. */
export interface ReceivedStream {
  group: Ipv4Address;
  source: Ipv4Address;
  packets: number;
  /** Packets that came twice. */
  duplicates: number;
  /** How many the sender says it sent so far. */
  expected: number;
  first: number;
  last: number;
  seen: Set<number>;
  id: number;
}

export interface IgmpHostEnv {
  now(): number;
  emit(i: Interface, p: IpPacket): void;
  schedule(ms: number, label: string, run: () => void): void;
}

export class IgmpHost {
  /** The version of the last query on each interface: a host speaks what the router speaks. */
  private readonly heard = new Map<Interface, number>();
  readonly received = new Map<string, ReceivedStream>();
  private pending = new Set<string>();

  constructor(private readonly env: IgmpHostEnv, private readonly six = false) {}

  private get reports(): Ipv4Address {
    return this.six ? MLD_V2_GROUP : IGMP_V3_GROUP;
  }

  joins(i: Interface): GroupJoin[] {
    return i.igmp?.joins ?? [];
  }

  /** Whether the network card lets a group address through: 32 groups look the same to it. */
  hears(i: Interface, mac: MacAddress): boolean {
    // Every host is in 224.0.0.1: that is how it knows which version the router speaks.
    return (!this.six && mac === groupMac(ALL_HOSTS)) || this.joins(i).some((j) => groupMac(j.group) === mac);
  }

  wants(i: Interface, group: Ipv4Address, source: Ipv4Address): boolean {
    return this.joins(i).some((j) => j.group === group && (j.source === undefined || j.source === source));
  }

  private send(i: Interface, dst: Ipv4Address, igmp: IgmpMessage): void {
    this.env.emit(i, { kind: 'igmp', src: i.ip?.address ?? '0.0.0.0', dst, ttl: 1, igmp });
  }

  /** Says which groups we listen to: all, or one. */
  announce(i: Interface, only?: Ipv4Address): void {
    if (!i.isUp || !i.ip) return;
    const groups = [...new Set(this.joins(i).map((j) => j.group))].filter((g) => only === undefined || g === only);
    if (!groups.length) return;
    if ((this.heard.get(i) ?? 3) < 3) {
      for (const group of groups) this.send(i, group, { type: 'report', version: 2, records: [{ group, mode: 'exclude', sources: [] }] });
      return;
    }
    this.send(i, this.reports, { type: 'report', version: 3, records: groups.map((g) => this.record(i, g)) });
  }

  private record(i: Interface, group: Ipv4Address): IgmpRecord {
    const mine = this.joins(i).filter((j) => j.group === group);
    return mine.some((j) => j.source === undefined) ? { group, mode: 'exclude', sources: [] } : { group, mode: 'include', sources: mine.map((j) => j.source!) };
  }

  join(i: Interface, group: Ipv4Address, source?: Ipv4Address): void {
    const joins = ((i.igmp ??= {}).joins ??= []);
    if (joins.some((j) => j.group === group && j.source === source)) return;
    joins.push({ group, ...(source !== undefined ? { source } : {}) });
    this.announce(i, group);
  }

  /** False when we were not in the group. */
  leave(i: Interface, group: Ipv4Address, source?: Ipv4Address): boolean {
    const before = this.joins(i);
    const left = before.filter((j) => !(j.group === group && (source === undefined || j.source === source)));
    if (left.length === before.length) return false;
    i.igmp!.joins = left.length ? left : undefined;
    if (!i.isUp || !i.ip) return true;
    if (left.some((j) => j.group === group)) this.announce(i, group);
    else if ((this.heard.get(i) ?? 3) < 3) this.send(i, this.six ? 'ff02::2' : ALL_ROUTERS, { type: 'leave', version: 2, group });
    else this.send(i, this.reports, { type: 'report', version: 3, records: [{ group, mode: 'include', sources: [] }] });
    return true;
  }

  /** A router asks: answer a moment later. */
  query(i: Interface, m: Extract<IgmpMessage, { type: 'query' }>): void {
    this.heard.set(i, m.version);
    const key = `${i.name}|${m.group ?? ''}`;
    if (!this.joins(i).length || this.pending.has(key)) return;
    this.pending.add(key);
    this.env.schedule(1 + ((!i.ip ? 0 : this.six ? Number(parseIpv6(i.ip.address) % 5n) : ipToInt(i.ip.address)) % 5), 'igmp report', () => {
      this.pending.delete(key);
      this.announce(i, m.group);
    });
  }

  /** Keeps count of a stream sent to a group we are in. */
  take(p: UdpPacket): void {
    const m = p.stream;
    if (!m) return;
    const key = `${p.src}|${p.dst}`;
    let r = this.received.get(key);
    if (!r || r.id !== m.id) {
      r = { group: p.dst, source: p.src, packets: 0, duplicates: 0, expected: 0, first: this.env.now(), last: 0, seen: new Set(), id: m.id };
      if (!this.received.has(key) && this.received.size >= 64) this.received.delete(this.received.keys().next().value!);
      this.received.set(key, r);
    }
    if (r.seen.has(m.seq)) r.duplicates++;
    else r.packets++;
    r.seen.add(m.seq);
    r.expected = Math.max(r.expected, m.seq + 1);
    r.last = this.env.now();
  }
}

/** The answer of a group member to a ping. */
export const echoFrom = (own: Ipv4Address, p: IcmpPacket, ttl: number): IcmpPacket => ({ ...p, type: 'echo-reply', src: own, dst: p.src, ttl });
