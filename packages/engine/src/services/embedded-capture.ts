import { summarize } from '../capture/dissect';
import { ipOf, isIpPacket, type Frame } from '../core/frames';
import { frameBytes } from '../core/latency';

/** `monitor capture <name>`: a packet capture kept in the memory of the device itself. */
export interface EmbeddedCapture {
  name: string;
  interfaces: { name: string; direction: 'in' | 'out' | 'both' }[];
  controlPlane?: boolean;
  /** `match ipv4 any any`, `access-list <name>`; as typed. */
  match?: string;
  test: (f: Frame) => boolean;
  /** Megabytes. */
  size: number;
  circular: boolean;
  limit?: { duration?: number; packets?: number };
  active: boolean;
  startedAt?: number;
  bytes: number;
  frames: { no: number; at: number; frame: Frame }[];
}

const MAX_FRAMES = 5000;

export class EmbeddedCaptures {
  readonly list = new Map<string, EmbeddedCapture>();

  constructor(private readonly now: () => number) {}

  get active(): boolean {
    for (const c of this.list.values()) if (c.active) return true;
    return false;
  }

  watch(direction: 'in' | 'out', iface: string, frame: Frame): void {
    for (const c of this.list.values()) {
      if (!c.active || !c.interfaces.some((i) => i.name === iface && (i.direction === 'both' || i.direction === direction)) || !c.test(frame)) continue;
      const at = this.now() - (c.startedAt ?? 0);
      if (c.limit?.duration !== undefined && at > c.limit.duration * 1000) {
        c.active = false;
        continue;
      }
      const bytes = frameBytes(frame);
      if (c.bytes + bytes > c.size * 1_048_576 || c.frames.length >= MAX_FRAMES) {
        if (!c.circular) {
          c.active = false;
          continue;
        }
        c.bytes -= frameBytes(c.frames.shift()!.frame);
      }
      c.frames.push({ no: (c.frames.at(-1)?.no ?? -1) + 1, at, frame });
      c.bytes += bytes;
      if (c.limit?.packets !== undefined && c.frames.length >= c.limit.packets) c.active = false;
    }
  }
}

/** One line for each frame, as `show monitor capture <name> buffer brief` prints them. */
export function briefBuffer(c: EmbeddedCapture): string {
  const head = [' -'.repeat(39).trim(), ' #   size   timestamp     source             destination      dscp    protocol', '-'.repeat(77)];
  return [...head, ...c.frames.map(({ no, at, frame }) => {
    const s = summarize(frame);
    const p = ipOf(frame.payload);
    const dscp = p && isIpPacket(p) ? String(p.dscp ?? 0) : '';
    return `${String(no).padStart(4)}${String(frameBytes(frame)).padStart(5)}${(at / 1000).toFixed(6).padStart(11)}   ${s.source.padEnd(16)} ->  ${s.destination.padEnd(16)} ${dscp.padEnd(6)}  ${s.protocol}`;
  })].join('\n');
}
