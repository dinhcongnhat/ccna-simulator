import type { Ipv4Address } from '../core/addressing';
import type { Interface } from '../devices/device';

/**
 * IP SLA and object tracking: a probe pings an address through one provider, a track object follows the
 * result, and a static route tied to it leaves the table when the provider is dead, even though the
 * cable is still up. That is how a business with two Internet lines moves to the second one.
 */

export type SlaKind = 'icmp-echo' | 'udp-jitter' | 'udp-echo' | 'tcp-connect' | 'http' | 'dns';

/** What one operation measured, in milliseconds. */
export interface SlaResult {
  rtt: number;
  min?: number;
  max?: number;
  jitter?: number;
  sent?: number;
  received?: number;
}

/** `ip sla reaction-configuration`: what to report about a probe. */
export interface SlaReaction {
  what: 'timeout' | 'rtt' | 'connectionLoss';
  /** For `rtt`: too slow above the first, fine again below the second. */
  upper?: number;
  lower?: number;
  action: 'trapOnly' | 'none';
}

export interface SlaProbe {
  id: number;
  kind: SlaKind;
  port?: number;
  /** The question of a DNS operation, or the address of an HTTP one. */
  name?: string;
  sourceIp?: Ipv4Address;
  codec?: string;
  threshold?: number;
  tos?: number;
  tag?: string;
  result?: SlaResult;
  reactions: SlaReaction[];
  /** Reactions that are in effect now. */
  alarms: Set<string>;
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
  /** `state`: the last answer was also under the threshold. */
  slaState?: boolean;
  /** `track <n> interface <if> ip routing`. */
  ipRouting?: boolean;
  /** `track <n> ip route <network> <mask> reachability`. */
  route?: { network: Ipv4Address; prefix: number };
  /** `track <n> list ...`. */
  list?: { kind: 'and' | 'or' | 'percentage' | 'weight'; members: { id: number; not?: boolean; weight?: number }[]; up?: number; down?: number };
  /** `delay up <s> down <s>`. */
  delay?: { up?: number; down?: number };
  /** When it began to look different from what it says. */
  turningAt?: number;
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
  launch?(p: SlaProbe): (() => SlaResult | undefined) | undefined;
  route?(network: Ipv4Address, prefix: number): { metric: number } | undefined;
  /** What a change of state is logged as. */
  tag: string;
}

export class Tracking {
  readonly slas = new Map<number, SlaProbe>();
  readonly tracks = new Map<number, TrackObject>();
  private readonly waiting = new Map<SlaProbe, (() => SlaResult | undefined) | undefined>();

  /** Called when an object changes, for event manager applets. */
  onChange?: (t: TrackObject) => void;

  constructor(private readonly host: TrackingHost) {}

  sla(id: number): SlaProbe {
    let s = this.slas.get(id);
    if (!s) this.slas.set(id, (s = { id, kind: 'icmp-echo', reactions: [], alarms: new Set(), frequency: 60, timeout: 5000, running: false, successes: 0, failures: 0 }));
    return s;
  }

  track(id: number, what: Pick<TrackObject, 'sla' | 'slaState' | 'iface' | 'ipRouting' | 'route' | 'list'>): TrackObject {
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
    if (t.iface !== undefined) {
      const i = this.host.findIface(t.iface);
      return (i?.isUp ?? false) && (!t.ipRouting || i!.ip !== undefined);
    }
    if (t.route) return this.host.route?.(t.route.network, t.route.prefix) !== undefined;
    if (t.list) return this.listState(t);
    const s = t.sla === undefined ? undefined : this.slas.get(t.sla);
    if (t.slaState && s?.running && s.ok && s.threshold !== undefined && (s.rttMs ?? 0) > s.threshold) return false;
    return s?.running ? s.ok : false;
  }

  private listState(t: TrackObject): boolean {
    const { kind, members, up = 0, down = 0 } = t.list!;
    const on = members.filter((m) => (this.tracks.get(m.id)?.up ?? false) !== (m.not ?? false));
    if (kind === 'and') return on.length === members.length;
    if (kind === 'or') return on.length > 0;
    const now = kind === 'weight' ? on.reduce((n, m) => n + (m.weight ?? 10), 0) : members.length ? (100 * on.length) / members.length : 0;
    return now >= up ? true : now <= down ? false : t.up;
  }

  tick(): void {
    for (const s of this.slas.values()) if (s.running && s.target) this.waiting.set(s, this.start(s));
  }

  private start(s: SlaProbe): (() => SlaResult | undefined) | undefined {
    if (this.host.launch && (s.kind !== 'icmp-echo' || s.sourceIp)) return this.host.launch(s);
    const answer = this.host.ping(s.target!, s.source);
    return answer && (() => {
      const rtt = answer();
      return rtt === undefined ? undefined : { rtt };
    });
  }

  /** `ip sla reaction-configuration`: one message when it starts, one when it is over. */
  private react(s: SlaProbe): void {
    for (const x of s.reactions) {
      const had = s.alarms.has(x.what);
      const bad = x.what !== 'rtt' ? !s.ok : had ? (s.rttMs ?? 0) >= (x.lower ?? 3000) : (s.rttMs ?? 0) > (x.upper ?? 5000);
      if (bad === had) continue;
      if (bad) s.alarms.add(x.what);
      else s.alarms.delete(x.what);
      if (x.action !== 'none') this.host.log(`%RTT-3-IPSLATHRESHOLD: IP SLAs(${s.id}): Threshold ${bad ? 'Occurred' : 'Cleared'} for ${x.what}`);
    }
  }

  settle(): boolean {
    for (const [s, answer] of this.waiting) {
      s.result = answer?.();
      const rtt = s.result?.rtt;
      s.ok = rtt !== undefined && rtt <= s.timeout;
      s.rttMs = rtt;
      s.lastAt = this.host.now();
      if (s.ok) s.successes++;
      else s.failures++;
      this.react(s);
    }
    this.waiting.clear();
    let changed = false;
    // Lists look at other objects, so they come after them.
    for (const t of [...this.tracks.values()].sort((a, b) => Number(!!a.list) - Number(!!b.list))) {
      const up = this.state(t) ?? t.up;
      if (up === t.up) {
        t.turningAt = undefined;
        continue;
      }
      const wait = (up ? t.delay?.up : t.delay?.down) ?? 0;
      t.turningAt ??= this.host.now();
      if (this.host.now() - t.turningAt < wait * 1000) continue;
      Object.assign(t, { up, changes: t.changes + 1, since: this.host.now(), turningAt: undefined });
      this.host.log(`%${this.host.tag}: ${t.id} ${trackTitle(t)} ${up ? 'Down -> Up' : 'Up -> Down'}`);
      this.onChange?.(t);
      changed = true;
    }
    return changed;
  }

  /** Whether a probe is due before the next round. */
  due(): boolean {
    const now = this.host.now();
    if ([...this.tracks.values()].some((t) => t.turningAt !== undefined && now - t.turningAt >= (((t.up ? t.delay?.down : t.delay?.up) ?? 0) * 1000))) return true;
    return [...this.slas.values()].some((s) => s.running && s.target && now - (s.lastAt ?? -Infinity) >= Math.max(10, s.frequency) * 1000);
  }
}

const uptime = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

export function trackTitle(t: TrackObject): string {
  if (t.iface !== undefined) return `interface ${t.iface} ${t.ipRouting ? 'ip routing' : 'line-protocol'}`;
  if (t.route) return `ip route ${t.route.network}/${t.route.prefix} reachability`;
  if (t.list) return `list ${t.list.kind === 'and' || t.list.kind === 'or' ? `boolean ${t.list.kind}` : `threshold ${t.list.kind}`}`;
  return `ip sla ${t.sla} ${t.slaState ? 'state' : 'reachability'}`;
}

export function showTrackBrief(t: Tracking, now: number): string {
  const kind = (o: TrackObject): [string, string] => (o.iface !== undefined ? [`interface ${o.iface}`, o.ipRouting ? 'ip routing' : 'line-protocol'] : o.route ? [`ip route  ${o.route.network}/${o.route.prefix}`, 'reachability'] : o.list ? ['list', o.list.kind === 'and' || o.list.kind === 'or' ? 'boolean' : 'threshold'] : [`ip sla    ${o.sla}`, o.slaState ? 'state' : 'reachability']);
  return ['Track Type        Instance                   Parameter        State Last Change', ...[...t.tracks.values()].map((o) => {
    const [what, how] = kind(o);
    const [type = '', ...rest] = what.split(' ');
    const two = type === 'ip' ? `${type} ${rest.shift()}` : type;
    return `${String(o.id).padEnd(6)}${two.padEnd(12)}${rest.join(' ').trim().padEnd(27)}${how.padEnd(17)}${(o.up ? 'Up' : 'Down').padEnd(6)}${uptime(now - o.since)}`;
  })].join('\n');
}

export function showTrack(t: Tracking, now: number, routes: (id: number) => string[]): string {
  return [...t.tracks.values()]
    .map((o) => [
      `Track ${o.id}`,
      `  ${o.iface !== undefined ? 'Interface' : o.sla !== undefined ? 'IP SLA' : o.route ? 'IP route' : 'List'} ${trackTitle(o).replace(/^(interface|ip sla|ip route|list) /, '')}`,
      `  ${o.iface === undefined ? 'Reachability' : o.ipRouting ? 'IP routing' : 'Line protocol'} is ${o.up ? 'Up' : 'Down'}`,
      `    ${o.changes} change${o.changes === 1 ? '' : 's'}, last change ${uptime(now - o.since)}`,
      ...(o.delay ? [`  Delay${o.delay.up !== undefined ? ` up ${o.delay.up} secs` : ''}${o.delay.up !== undefined && o.delay.down !== undefined ? ',' : ''}${o.delay.down !== undefined ? ` down ${o.delay.down} secs` : ''}`] : []),
      ...(o.list?.members ?? []).map((m) => `    object ${m.id} ${t.tracks.get(m.id)?.up ? 'Up' : 'Down'}${m.not ? ' (negated)' : ''}${m.weight !== undefined ? ` weight ${m.weight}` : ''}`),
      ...(o.sla !== undefined ? [`  Latest operation return code: ${t.slas.get(o.sla)?.ok ? 'OK' : 'Timeout'}`, ...(t.slas.get(o.sla)?.rttMs !== undefined ? [`  Latest RTT (millisecs) ${Math.max(1, Math.round(t.slas.get(o.sla)!.rttMs!))}`] : [])] : []),
      ...(routes(o.id).length ? ['  Tracked by:', ...routes(o.id).map((r) => `    Static IP Routing ${r}`)] : []),
    ].join('\n'))
    .join('\n');
}

export function showSlaStatistics(t: Tracking): string {
  return ['IPSLAs Latest Operation Statistics', '', ...[...t.slas.values()].flatMap((s) => [
    `IPSLA operation id: ${s.id}`,
    ...(s.kind !== 'icmp-echo' ? [`Type of operation: ${s.kind}`] : []),
    `        Latest RTT: ${s.rttMs !== undefined ? `${Math.max(1, Math.round(s.rttMs))} milliseconds` : 'NoConnection/Busy/Timeout'}`,
    `Latest operation return code: ${!s.running ? 'Unknown' : s.ok ? 'OK' : 'Timeout'}`,
    ...(s.kind === 'udp-jitter' && s.result ? [`RTT Values:`, `        Number Of RTT: ${s.result.received}               RTT Min/Avg/Max: ${Math.round(s.result.min!)}/${Math.round(s.result.rtt)}/${Math.round(s.result.max!)} milliseconds`, 'Jitter Time:', `        Average Jitter: ${(s.result.jitter ?? 0).toFixed(1)} milliseconds`, 'Packet Loss Values:', `        Loss Source to Destination: ${s.result.sent! - s.result.received!}`] : []),
    `Number of successes: ${s.successes}`,
    `Number of failures: ${s.failures}`,
    `Operation time to live: ${s.running ? 'Forever' : '0'}`,
    '',
  ])].join('\n').trimEnd();
}

export function showSlaSummary(t: Tracking, now: number): string {
  return ['IPSLAs Latest Operation Summary', 'Codes: * active, ^ inactive, ~ pending', '', 'ID           Type        Destination       Stats       Return      Last', '                                           (ms)        Code        Run', '-----------------------------------------------------------------------', ...[...t.slas.values()].map((s) => `${`${s.running ? '*' : '^'}${s.id}`.padEnd(13)}${s.kind.padEnd(12)}${(s.target ?? '-').padEnd(18)}${(s.rttMs !== undefined ? `RTT=${Math.max(1, Math.round(s.rttMs))}` : '-').padEnd(12)}${(!s.running || s.ok === undefined ? 'Unknown' : s.ok ? 'OK' : 'Timeout').padEnd(12)}${s.lastAt === undefined ? '-' : `${Math.round((now - s.lastAt) / 1000)} seconds ago`}`)].join('\n');
}

export function showSlaConfiguration(t: Tracking): string {
  return ['IP SLAs Infrastructure Engine-III', ...[...t.slas.values()].flatMap((s) => [`Entry number: ${s.id}`, `Owner:`, `Tag: ${s.tag ?? ''}`, `Operation timeout (milliseconds): ${s.timeout}`, `Type of operation to perform: ${s.kind}`, `Target address/Source ${s.kind === 'icmp-echo' ? 'address' : 'port'}: ${s.target ?? '-'}${s.port !== undefined ? `:${s.port}` : ''}/${s.sourceIp ?? s.source ?? '0.0.0.0'}`, `Type Of Service parameter: 0x${(s.tos ?? 0).toString(16)}`, 'Schedule:', `   Operation frequency (seconds): ${s.frequency}`, `   Entry Ageout (seconds): never`, `   Status of entry (SNMP RowStatus): ${s.running ? 'Active' : 'notInService'}`, `Threshold (milliseconds): ${s.threshold ?? s.timeout}`, ''])].join('\n');
}
