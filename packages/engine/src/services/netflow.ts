import type { Ipv4Address } from '../core/addressing';
import type { IpPacket, NetflowRecord } from '../core/frames';

/** Classic NetFlow (`ip flow ingress`, `ip flow-export`) and Flexible NetFlow (record, exporter, monitor). */

export interface FlowRecord {
  name: string;
  description?: string;
  /** `match ipv4 source address`: what tells flows apart. */
  match: string[];
  collect: string[];
}
export interface FlowExporter {
  name: string;
  description?: string;
  destination?: Ipv4Address;
  source?: string;
  port: number;
  protocol?: string;
  dscp?: number;
  ttl?: number;
  template?: number;
  sent: number;
  packets: number;
}
export interface FlowMonitor {
  name: string;
  description?: string;
  /** A record of ours, or `netflow ipv4 original-input`. */
  record?: string;
  exporters: string[];
  active: number;
  inactive: number;
  entries: number;
}

export interface Flow extends NetflowRecord {
  /** What the cache keeps it under. */
  key: string;
}

const NUMBERS: Partial<Record<IpPacket['kind'], number>> = { icmp: 1, igmp: 2, ipip: 4, tcp: 6, udp: 17, gre: 47, esp: 50, eigrp: 88, ospf: 89, pim: 103, vrrp: 112 };

/** The fields of a packet a record can match on, by the words after `match`. */
const FIELDS: Record<string, (f: Omit<Flow, 'key'>) => string> = {
  'ipv4 source address': (f) => f.src,
  'ipv4 destination address': (f) => f.dst,
  'ipv4 protocol': (f) => String(f.protocol),
  'ipv4 tos': (f) => String(f.tos),
  'ipv4 dscp': (f) => String(f.tos >> 2),
  'transport source-port': (f) => String(f.srcPort),
  'transport destination-port': (f) => String(f.dstPort),
  'interface input': (f) => f.input,
  'interface output': (f) => f.output,
  'flow direction': (f) => f.direction,
};
export const MATCHES = Object.keys(FIELDS);
export const COLLECTS = ['counter bytes', 'counter bytes long', 'counter packets', 'counter packets long', 'timestamp sys-uptime first', 'timestamp sys-uptime last', 'transport tcp flags', 'interface input', 'interface output', 'ipv4 source mask', 'ipv4 destination mask', 'routing source as', 'routing destination as', 'routing next-hop address ipv4', 'ipv4 dscp', 'ipv4 tos', 'ipv4 ttl minimum', 'ipv4 ttl maximum'];
const ORIGINAL = ['ipv4 source address', 'ipv4 destination address', 'ipv4 protocol', 'ipv4 tos', 'transport source-port', 'transport destination-port', 'interface input'];

export interface NetflowHost {
  now(): number;
  /** Sends flows to a collector; `source` is an interface. */
  export(to: Ipv4Address, port: number, source: string | undefined, flows: NetflowRecord[], version: number): boolean;
}

/** Name of the monitor behind `ip flow ingress` and `ip flow egress`. */
export const CLASSIC = '';

export class Netflow {
  readonly records = new Map<string, FlowRecord>();
  readonly exporters = new Map<string, FlowExporter>();
  readonly monitors = new Map<string, FlowMonitor>();
  /** `ip flow-export destination`. */
  readonly targets: { address: Ipv4Address; port: number }[] = [];
  source?: string;
  version = 5;
  /** `ip flow-top-talkers`. */
  top?: { count?: number; sortBy?: 'bytes' | 'packets' };
  /** `ip flow-cache timeout`: active in minutes, inactive in seconds. */
  active = 30;
  inactive = 15;
  readonly caches = new Map<string, Map<string, Flow>>();
  readonly stats = { exported: 0, datagrams: 0, failed: 0, ended: 0 };

  constructor(private readonly host: NetflowHost) {}

  private keysOf(monitor: string): string[] {
    const m = this.monitors.get(monitor);
    const r = m?.record === undefined ? undefined : this.records.get(m.record);
    return r?.match.length ? r.match : ORIGINAL;
  }

  /** Counts a packet for a monitor. */
  count(monitor: string, p: IpPacket, input: string, output: string, bytes: number, direction: 'input' | 'output'): void {
    const [srcPort, dstPort] = p.kind === 'tcp' || p.kind === 'udp' ? [p.srcPort, p.dstPort] : p.kind === 'icmp' ? [0, p.type === 'echo-request' ? 2048 : 0] : [0, 0];
    const now = this.host.now();
    const f = { src: p.src, dst: p.dst, protocol: NUMBERS[p.kind] ?? 0, srcPort, dstPort, tos: (p.dscp ?? 0) << 2, input, output, direction, packets: 1, bytes, first: now, last: now };
    const keys = this.keysOf(monitor);
    const key = keys.map((k) => FIELDS[k]!(f)).join('|');
    let cache = this.caches.get(monitor);
    if (!cache) this.caches.set(monitor, (cache = new Map()));
    const had = cache.get(key);
    if (had) {
      had.packets++;
      had.bytes += bytes;
      had.last = now;
      return;
    }
    const limit = this.monitors.get(monitor)?.entries ?? 4096;
    // A full cache sends its oldest flow away early.
    if (cache.size >= limit) this.end(monitor, [cache.values().next().value!]);
    cache.set(key, { ...f, key });
  }

  /** Flows that have been quiet, or have lasted, long enough leave the cache for the collectors. */
  expire(): boolean {
    const now = this.host.now();
    let any = false;
    for (const [name, cache] of this.caches) {
      const m = this.monitors.get(name);
      const inactive = (m?.inactive ?? this.inactive) * 1000;
      const active = (m ? m.active : this.active * 60) * 1000;
      const done = [...cache.values()].filter((f) => now - f.last >= inactive || now - f.first >= active);
      if (done.length) this.end(name, done), (any = true);
    }
    return any;
  }

  private end(name: string, flows: Flow[]): void {
    const cache = this.caches.get(name)!;
    for (const f of flows) cache.delete(f.key);
    this.stats.ended += flows.length;
    const records = flows.map(({ key: _, ...f }) => f);
    const to = name === CLASSIC ? this.targets.map((t) => ({ destination: t.address, port: t.port, source: this.source, exporter: undefined })) : (this.monitors.get(name)?.exporters ?? []).flatMap((n) => {
      const e = this.exporters.get(n);
      return e?.destination ? [{ destination: e.destination, port: e.port, source: e.source, exporter: e }] : [];
    });
    for (const t of to) {
      for (let k = 0; k < records.length; k += 30) {
        const part = records.slice(k, k + 30);
        if (!this.host.export(t.destination, t.port, t.source, part, t.exporter ? 9 : this.version)) {
          this.stats.failed++;
          continue;
        }
        this.stats.datagrams++;
        this.stats.exported += part.length;
        if (t.exporter) {
          t.exporter.sent += part.length;
          t.exporter.packets++;
        }
      }
    }
  }

  flush(name?: string): void {
    for (const [n, cache] of this.caches) if (name === undefined || n === name) this.end(n, [...cache.values()]);
  }

  config(): string[] {
    const out: string[] = [];
    for (const r of this.records.values()) out.push(`flow record ${r.name}`, ...(r.description ? [` description ${r.description}`] : []), ...r.match.map((x) => ` match ${x}`), ...r.collect.map((x) => ` collect ${x}`), '!');
    for (const e of this.exporters.values()) out.push(`flow exporter ${e.name}`, ...(e.description ? [` description ${e.description}`] : []), ...(e.destination ? [` destination ${e.destination}`] : []), ...(e.source ? [` source ${e.source}`] : []), ...(e.dscp !== undefined ? [` dscp ${e.dscp}`] : []), ...(e.ttl !== undefined ? [` ttl ${e.ttl}`] : []), ...(e.port !== 9995 ? [` transport udp ${e.port}`] : []), ...(e.protocol ? [` export-protocol ${e.protocol}`] : []), ...(e.template !== undefined ? [` template data timeout ${e.template}`] : []), '!');
    for (const m of this.monitors.values()) out.push(`flow monitor ${m.name}`, ...(m.description ? [` description ${m.description}`] : []), ...m.exporters.map((x) => ` exporter ${x}`), ...(m.inactive !== 15 ? [` cache timeout inactive ${m.inactive}`] : []), ...(m.active !== 1800 ? [` cache timeout active ${m.active}`] : []), ...(m.entries !== 4096 ? [` cache entries ${m.entries}`] : []), ...(m.record !== undefined ? [` record ${m.record}`] : []), '!');
    if (this.inactive !== 15) out.push(`ip flow-cache timeout inactive ${this.inactive}`);
    if (this.active !== 30) out.push(`ip flow-cache timeout active ${this.active}`);
    if (this.source) out.push(`ip flow-export source ${this.source}`);
    if (this.version !== 5) out.push(`ip flow-export version ${this.version}`);
    for (const t of this.targets) out.push(`ip flow-export destination ${t.address} ${t.port}`);
    if (this.top) out.push('ip flow-top-talkers', ...(this.top.count !== undefined ? [` top ${this.top.count}`] : []), ...(this.top.sortBy ? [` sort-by ${this.top.sortBy}`] : []), '!');
    return out;
  }
}
