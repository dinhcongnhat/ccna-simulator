import type { Ipv4Address } from '../core/addressing';
import type { Interface } from '../devices/device';

/**
 * IP SLA and object tracking: a probe pings an address through one provider, a track object follows the
 * result, and a static route tied to it leaves the table when the provider is dead, even though the
 * cable is still up. That is how a business with two Internet lines moves to the second one.
 */

export interface SlaProbe {
  id: number;
  target?: Ipv4Address;
  /** Router: the interface whose address is the source. Firewall: the interface the ping leaves by. */
  source?: string;
  /** Seconds between pings. */
  frequency: number;
  /** Milliseconds to wait. */
  timeout: number;
  running: boolean;
  ok?: boolean;
  rttMs?: number;
  successes: number;
  failures: number;
  lastAt?: number;
}

export interface TrackObject {
  id: number;
  sla?: number;
  /** Follow the line protocol of an interface instead. */
  iface?: string;
  up: boolean;
  changes: number;
  since: number;
}

export interface TrackingHost {
  now(): number;
  log(line: string): void;
  findIface(name: string): Interface | undefined;
  /** Sends one ping; the function tells how long the answer took, once it is there. */
  ping(target: Ipv4Address, source: string | undefined): (() => number | undefined) | undefined;
  /** What a change of state is logged as. */
  tag: string;
}

export class Tracking {
  readonly slas = new Map<number, SlaProbe>();
  readonly tracks = new Map<number, TrackObject>();
  private readonly waiting = new Map<SlaProbe, (() => number | undefined) | undefined>();

  constructor(private readonly host: TrackingHost) {}

  sla(id: number): SlaProbe {
    let s = this.slas.get(id);
    if (!s) this.slas.set(id, (s = { id, frequency: 60, timeout: 5000, running: false, successes: 0, failures: 0 }));
    return s;
  }

  track(id: number, what: Pick<TrackObject, 'sla' | 'iface'>): TrackObject {
    // Down until a probe says otherwise would drop the route while the network starts, so it begins as the probe stands.
    const t: TrackObject = { id, ...what, up: true, changes: 0, since: this.host.now() };
    t.up = this.state(t) ?? true;
    this.tracks.set(id, t);
    return t;
  }

  /** Whether something tied to a track object may be used. An object that does not exist holds nothing back. */
  isUp(id: number | undefined): boolean {
    return id === undefined || (this.tracks.get(id)?.up ?? true);
  }

  private state(t: TrackObject): boolean | undefined {
    if (t.iface !== undefined) return this.host.findIface(t.iface)?.isUp ?? false;
    const s = t.sla === undefined ? undefined : this.slas.get(t.sla);
    return s?.running ? s.ok : false;
  }

  tick(): void {
    for (const s of this.slas.values()) if (s.running && s.target) this.waiting.set(s, this.host.ping(s.target, s.source));
  }

  settle(): boolean {
    for (const [s, answer] of this.waiting) {
      const rtt = answer?.();
      s.ok = rtt !== undefined && rtt <= s.timeout;
      s.rttMs = rtt;
      s.lastAt = this.host.now();
      if (s.ok) s.successes++;
      else s.failures++;
    }
    this.waiting.clear();
    let changed = false;
    for (const t of this.tracks.values()) {
      const up = this.state(t) ?? t.up;
      if (up === t.up) continue;
      Object.assign(t, { up, changes: t.changes + 1, since: this.host.now() });
      this.host.log(`%${this.host.tag}: ${t.id} ${t.iface !== undefined ? `interface ${t.iface} line-protocol` : `ip sla ${t.sla} reachability`} ${up ? 'Down -> Up' : 'Up -> Down'}`);
      changed = true;
    }
    return changed;
  }

  /** Whether a probe is due before the next round. */
  due(): boolean {
    const now = this.host.now();
    return [...this.slas.values()].some((s) => s.running && s.target && now - (s.lastAt ?? -Infinity) >= Math.max(10, s.frequency) * 1000);
  }
}

const uptime = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

export function showTrack(t: Tracking, now: number, routes: (id: number) => string[]): string {
  return [...t.tracks.values()]
    .map((o) => [
      `Track ${o.id}`,
      o.iface !== undefined ? `  Interface ${o.iface} line-protocol` : `  IP SLA ${o.sla} reachability`,
      `  Reachability is ${o.up ? 'Up' : 'Down'}`,
      `    ${o.changes} change${o.changes === 1 ? '' : 's'}, last change ${uptime(now - o.since)}`,
      ...(o.sla !== undefined ? [`  Latest operation return code: ${t.slas.get(o.sla)?.ok ? 'OK' : 'Timeout'}`, ...(t.slas.get(o.sla)?.rttMs !== undefined ? [`  Latest RTT (millisecs) ${Math.max(1, Math.round(t.slas.get(o.sla)!.rttMs!))}`] : [])] : []),
      ...(routes(o.id).length ? ['  Tracked by:', ...routes(o.id).map((r) => `    Static IP Routing ${r}`)] : []),
    ].join('\n'))
    .join('\n');
}

export function showSlaStatistics(t: Tracking): string {
  return ['IPSLAs Latest Operation Statistics', '', ...[...t.slas.values()].flatMap((s) => [
    `IPSLA operation id: ${s.id}`,
    `        Latest RTT: ${s.rttMs !== undefined ? `${Math.max(1, Math.round(s.rttMs))} milliseconds` : 'NoConnection/Busy/Timeout'}`,
    `Latest operation return code: ${!s.running ? 'Unknown' : s.ok ? 'OK' : 'Timeout'}`,
    `Number of successes: ${s.successes}`,
    `Number of failures: ${s.failures}`,
    `Operation time to live: ${s.running ? 'Forever' : '0'}`,
    '',
  ])].join('\n').trimEnd();
}
