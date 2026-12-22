import { Firewall } from '../devices/firewall';
import type { L3Device } from '../devices/l3-device';
import { parseMoment, parsePeriodic, showTimeRange, timeRangeConfig, type TimeRange } from '../services/time-range';
import { showSlaStatistics, showTrack, type SlaProbe } from '../services/tracking';
import { CONFIG_MODES, EXEC, INVALID, int, ip, requireL3, type Command, type Mode, type Session } from './common';

/** Probes and track objects (`ip sla` on routers, `sla monitor` on firewalls), and time ranges. */

const SLA: Mode[] = ['config-ip-sla'];
const RANGE: Mode[] = ['config-time-range'];

const probe = (s: Session): SlaProbe => requireL3(s).tracking.sla(Number(s.currentName));
const range = (s: Session): TimeRange => {
  const r = requireL3(s).timeRanges.get(s.currentName ?? '');
  if (!r) throw new Error(INVALID);
  return r;
};

function openSla(s: Session, id: string | undefined): void {
  requireL3(s).tracking.sla(int(id, 1, 2_147_483_647));
  s.currentName = String(Number(id));
  s.mode = 'config-ip-sla';
}

function schedule(s: Session, id: string | undefined, on: boolean): void {
  const t = requireL3(s).tracking;
  const p = t.slas.get(int(id, 1, 2_147_483_647));
  if (!p?.target) throw new Error(`Entry ${id} is not configured`);
  p.running = on;
}

/** Routes tied to a track object, for `show track`. */
const users = (d: L3Device) => (id: number) => d.staticRoutes.filter((r) => r.track === id).map((r) => `${r.network}/${r.prefix}`);

const setFrequency: Command['run'] = (s, [n]) => void (probe(s).frequency = int(n, 1, 604_800));
const setTimeoutMs: Command['run'] = (s, [n]) => void (probe(s).timeout = int(n, 1, 604_800_000));

/** Both families: track objects by interface, time ranges, `show track`. */
const SHARED: Command[] = [
  { syntax: 'frequency <1-604800>', modes: SLA, help: 'Seconds between probes (a probe also runs each time the network changes)', run: setFrequency },
  { syntax: 'timeout <1-604800000>', modes: SLA, help: 'Milliseconds to wait for the answer', run: setTimeoutMs },
  { syntax: 'track <1-1000> interface <name> line-protocol', modes: ['config'], help: 'Follow the state of an interface', run: (s, [id, n]) => {
    requireL3(s).tracking.track(int(id, 1, 1000), { iface: s.device.iface(n!).name });
  } },
  { syntax: 'no track <1-1000>', modes: ['config'], help: 'Remove a track object', run: (s, [id]) => void requireL3(s).tracking.tracks.delete(int(id, 1, 1000)) },
  { syntax: 'show track', modes: EXEC, help: 'Track objects and what depends on them', run: (s) => showTrack(requireL3(s).tracking, requireL3(s).network?.scheduler.now ?? 0, users(requireL3(s))) },
  { syntax: 'time-range <name>', modes: CONFIG_MODES, help: 'When access list entries apply', run: (s, [n]) => {
    const { timeRanges } = requireL3(s);
    if (!timeRanges.has(n!)) timeRanges.set(n!, { name: n!, periodic: [] });
    s.currentName = n!;
    s.mode = 'config-time-range';
  } },
  { syntax: 'no time-range <name>', modes: ['config'], help: 'Remove a time range', run: (s, [n]) => void requireL3(s).timeRanges.delete(n!) },
  { syntax: 'periodic <when...>', modes: RANGE, help: 'daily | weekdays | weekend | <days> hh:mm to hh:mm', run: (s, [t]) => {
    const p = parsePeriodic(t!);
    const r = range(s);
    if (!r.periodic.some((x) => JSON.stringify(x) === JSON.stringify(p))) r.periodic.push(p);
  } },
  { syntax: 'no periodic <when...>', modes: RANGE, help: 'Remove a period', run: (s, [t]) => {
    const r = range(s);
    const p = JSON.stringify(parsePeriodic(t!));
    r.periodic = r.periodic.filter((x) => JSON.stringify(x) !== p);
  } },
  { syntax: 'absolute <when...>', modes: RANGE, help: '[start hh:mm day month year] [end hh:mm day month year]', run: (s, [t]) => {
    const m = /^(?:start\s+(\S+\s+\S+\s+\S+\s+\S+))?\s*(?:end\s+(\S+\s+\S+\s+\S+\s+\S+))?$/i.exec(t!.trim());
    if (!m || (!m[1] && !m[2])) throw new Error(INVALID);
    const [start, end] = [m[1] ? parseMoment(m[1]) : undefined, m[2] ? parseMoment(m[2]) : undefined];
    if (start !== undefined && end !== undefined && end <= start) throw new Error('The end must be after the start');
    Object.assign(range(s), { start, end });
  } },
  { syntax: 'no absolute', modes: RANGE, help: 'Remove the dates', run: (s) => void Object.assign(range(s), { start: undefined, end: undefined }) },
  { syntax: 'show time-range', modes: EXEC, help: 'Time ranges, and whether they apply now', run: (s) => ranges(requireL3(s)) },
  { syntax: 'show time-range <name>', modes: EXEC, help: 'One time range', run: (s, [n]) => ranges(requireL3(s), n) },
];

function ranges(d: L3Device, only?: string): string {
  const used = (name: string): string[] => (d instanceof Firewall ? [...d.engine.policy.acls.values()] : [...d.acls.values()]).flatMap((a: { name: string; entries: { timeRange?: string }[] }) => (a.entries.some((e) => e.timeRange === name) ? [`IP ACL entry (${a.name})`] : []));
  return showTimeRange([...d.timeRanges.values()].filter((r) => !only || r.name === only), d.localTime, used);
}

export const TRACKING_COMMANDS: Command[] = [
  ...SHARED,
  { syntax: 'ip sla <1-2147483647>', modes: CONFIG_MODES, help: 'A probe that measures a path', run: (s, [id]) => openSla(s, id) },
  { syntax: 'no ip sla <1-2147483647>', modes: ['config'], help: 'Remove a probe', run: (s, [id]) => void requireL3(s).tracking.slas.delete(int(id, 1, 2_147_483_647)) },
  { syntax: 'icmp-echo <ip>', modes: SLA, help: 'Ping this address', run: (s, [a]) => void Object.assign(probe(s), { target: ip(a), source: undefined }) },
  { syntax: 'icmp-echo <ip> source-interface <name...>', modes: SLA, help: 'Ping this address from an interface', run: (s, [a, n]) => void Object.assign(probe(s), { target: ip(a), source: s.device.iface(n!).name }) },
  { syntax: 'ip sla schedule <1-2147483647> life forever start-time now', modes: ['config'], help: 'Start the probe', run: (s, [id]) => schedule(s, id, true) },
  { syntax: 'no ip sla schedule <1-2147483647>', modes: ['config'], help: 'Stop the probe', run: (s, [id]) => schedule(s, id, false) },
  { syntax: 'track <1-1000> ip sla <1-2147483647> reachability', modes: ['config'], help: 'Follow a probe', run: (s, [id, sla]) => void requireL3(s).tracking.track(int(id, 1, 1000), { sla: int(sla, 1, 2_147_483_647) }) },
  { syntax: 'show ip sla statistics', modes: EXEC, help: 'What the probes measured', run: (s) => showSlaStatistics(requireL3(s).tracking) },
];

const fw = (s: Session): Firewall => s.device as Firewall;

export const FIREWALL_TRACKING_COMMANDS: Command[] = [
  ...SHARED,
  { syntax: 'sla monitor <1-2147483647>', modes: CONFIG_MODES, help: 'A probe that watches a provider', run: (s, [id]) => openSla(s, id) },
  { syntax: 'no sla monitor <1-2147483647>', modes: ['config'], help: 'Remove a probe', run: (s, [id]) => void fw(s).tracking.slas.delete(int(id, 1, 2_147_483_647)) },
  { syntax: 'type echo protocol ipicmpecho <ip> interface <nameif>', modes: SLA, help: 'Ping this address out of a named interface', run: (s, [a, n]) => {
    const i = fw(s).interfaceNamed(n!);
    if (!i) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
    Object.assign(probe(s), { target: ip(a), source: i.name });
  } },
  { syntax: 'sla monitor schedule <1-2147483647> life forever start-time now', modes: ['config'], help: 'Start the probe', run: (s, [id]) => schedule(s, id, true) },
  { syntax: 'no sla monitor schedule <1-2147483647>', modes: ['config'], help: 'Stop the probe', run: (s, [id]) => schedule(s, id, false) },
  { syntax: 'track <1-1000> rtr <1-2147483647> reachability', modes: ['config'], help: 'Follow a probe', run: (s, [id, sla]) => void fw(s).tracking.track(int(id, 1, 1000), { sla: int(sla, 1, 2_147_483_647) }) },
  { syntax: 'show sla monitor operational-state', modes: EXEC, help: 'What the probes measured', run: (s) => showSlaStatistics(fw(s).tracking) },
];

/** Probes, track objects and time ranges as configuration; they come before the routes and lists that use them. */
export function trackingConfig(d: L3Device): string[] {
  const f = d instanceof Firewall ? d : undefined;
  const out = timeRangeConfig(d.timeRanges.values());
  for (const p of d.tracking.slas.values()) {
    out.push(f ? `sla monitor ${p.id}` : `ip sla ${p.id}`);
    if (p.target) out.push(f ? ` type echo protocol ipIcmpEcho ${p.target} interface ${f.findIface(p.source ?? '')?.nameif ?? p.source}` : ` icmp-echo ${p.target}${p.source ? ` source-interface ${p.source}` : ''}`);
    if (p.frequency !== 60) out.push(` frequency ${p.frequency}`);
    if (p.timeout !== 5000) out.push(` timeout ${p.timeout}`);
    if (p.running) out.push(`${f ? 'sla monitor' : 'ip sla'} schedule ${p.id} life forever start-time now`);
  }
  for (const t of d.tracking.tracks.values()) out.push(t.iface !== undefined ? `track ${t.id} interface ${t.iface} line-protocol` : `track ${t.id} ${f ? 'rtr' : 'ip sla'} ${t.sla} reachability`);
  return out.length ? [...out, '!'] : out;
}

export const routeTrack = (r: { track?: number }): string => (r.track !== undefined ? ` track ${r.track}` : '');
