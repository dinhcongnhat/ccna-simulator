import type { Frame, IpPacket } from '../core/frames';
import { isV6 } from '../ipv6/convert';
import type { DropCode } from './engine';
import type { FwAcl, FwAce, PolicyStore } from './policy';

/** `capture <name> ...`: a copy of what passes an interface, or of what the firewall drops, kept in a small buffer. */

export interface CapturedPacket {
  at: number;
  text: string;
  detail: string;
  bytes: number;
}

export interface Capture {
  name: string;
  type: 'raw-data' | 'asp-drop';
  interfaces: string[];
  /** `match ...`: either direction of a flow. */
  matches: FwAce[];
  acl?: string;
  buffer: number;
  circular: boolean;
  /** The one drop reason wanted; undefined for all. */
  reason?: string;
  stopped?: boolean;
  packets: CapturedPacket[];
  /** Everything seen, whether kept or not. */
  seen: number;
  bytes: number;
}

const FLAG: Record<string, string> = { syn: 'S', 'syn-ack': 'S', ack: '.', psh: 'P', fin: 'F', rst: 'R', 'rst-ack': 'R' };

const sizeOf = (p: IpPacket): number => (p.kind === 'tcp' ? (p.data?.text.length ?? 0) + (p.data?.web?.body.length ?? 0) : p.kind === 'icmp' ? (p.bytes ?? 32) : 32);

/** One line, as tcpdump would write it. */
export function packetText(p: IpPacket): string {
  const port = (ip: string, n: number) => `${ip}${isV6(ip) ? '/' : '.'}${n}`;
  if (p.kind === 'tcp') {
    const n = sizeOf(p);
    const seq = p.seq ?? 0;
    return `${port(p.src, p.srcPort)} > ${port(p.dst, p.dstPort)}: ${FLAG[p.flags] ?? '.'} ${seq}:${seq + n}(${n})${p.flags === 'syn' ? '' : ` ack ${p.ack ?? 0}`} win ${p.window ?? 8192}`;
  }
  if (p.kind === 'udp') return `${port(p.src, p.srcPort)} > ${port(p.dst, p.dstPort)}:  udp ${sizeOf(p)}`;
  if (p.kind === 'icmp') return `${p.src} > ${p.dst} ${isV6(p.src) ? 'icmp6' : 'icmp'}: ${p.type.replace('-', ' ')}`;
  return `${p.src} > ${p.dst}:  ip-proto-${{ ospf: 89, eigrp: 88, esp: 50, gre: 47, ipip: 4, igmp: 2, pim: 103, vrrp: 112 }[p.kind as string] ?? 0}`;
}

export class Captures {
  readonly list = new Map<string, Capture>();

  constructor(private readonly policy: PolicyStore, private readonly now: () => number) {}

  open(name: string): Capture {
    let c = this.list.get(name);
    if (!c) this.list.set(name, (c = { name, type: 'raw-data', interfaces: [], matches: [], buffer: 524_288, circular: false, packets: [], seen: 0, bytes: 0 }));
    return c;
  }

  private wanted(c: Capture, p: IpPacket): boolean {
    if (c.acl) {
      const acl: FwAcl | undefined = this.policy.acls.get(c.acl);
      return acl !== undefined && this.policy.check(acl, p)?.action === 'permit';
    }
    if (!c.matches.length) return true;
    const ports = p.kind === 'tcp' || p.kind === 'udp' ? { srcPort: p.dstPort, dstPort: p.srcPort } : {};
    const back = { ...p, src: p.dst, dst: p.src, ...ports } as IpPacket;
    return c.matches.some((m) => this.policy.matches(m, p) || this.policy.matches(m, back));
  }

  private keep(c: Capture, p: IpPacket, frame?: Pick<Frame, 'src' | 'dst'>, tail = ''): void {
    c.seen++;
    const bytes = sizeOf(p) + 54;
    if (c.stopped || (!c.circular && c.bytes + bytes > c.buffer)) return;
    const text = packetText(p) + tail;
    const mac = frame ? `${frame.src} ${frame.dst} 0x${isV6(p.src) ? '86dd' : '0800'} Length: ${bytes}\n      ` : '';
    c.packets.push({ at: this.now(), text, detail: `${mac}${text} (ttl ${p.ttl})`, bytes });
    c.bytes += bytes;
    while (c.bytes > c.buffer && c.packets.length > 1) c.bytes -= c.packets.shift()!.bytes;
  }

  pass(nameif: string, p: IpPacket, frame: Pick<Frame, 'src' | 'dst'>): void {
    for (const c of this.list.values()) if (c.type === 'raw-data' && c.interfaces.includes(nameif) && this.wanted(c, p)) this.keep(c, p, frame);
  }

  dropped(code: DropCode, why: string, p: IpPacket): void {
    for (const c of this.list.values()) if (c.type === 'asp-drop' && (!c.reason || c.reason === code) && this.wanted(c, p)) this.keep(c, p, undefined, ` Drop-reason: (${code}) ${why}`);
  }
}
