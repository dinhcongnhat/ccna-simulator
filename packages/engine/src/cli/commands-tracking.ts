import { Firewall } from '../devices/firewall';
import type { L3Device } from '../devices/l3-device';
import { parseMoment, parsePeriodic, showTimeRange, timeRangeConfig, type TimeRange } from '../services/time-range';
import { showSlaConfiguration, showSlaStatistics, showSlaSummary, showTrack, showTrackBrief, trackTitle, type SlaKind, type SlaProbe, type SlaReaction, type TrackObject } from '../services/tracking';
import { networkAddress, parsePrefix, prefixToMask } from '../core/addressing';
import { knobs } from './kept';
import { CONFIG_MODES, EXEC, INVALID, abbrev, int, ip, requireL3, wrong, type Command, type Mode, type Session } from './common';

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

const TRACK: Mode[] = ['config-track'];
const words = (t: string | undefined) => (t ?? '').trim().split(/\s+/).filter(Boolean);

/** One operation, its port and where it starts. */
function operation(s: Session, kind: SlaKind, target: string | undefined, o: { port?: number; name?: string }, rest: string | undefined): void {
  const w = words(rest);
  const p = probe(s);
  const more: Partial<SlaProbe> = {};
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'source-ip') && word.length > 7) more.sourceIp = ip(w[k++]);
    else if (abbrev(word, 'source-interface') && word.length > 7) {
      more.source = s.device.iface(w.slice(k).join(' ')).name;
      k = w.length;
    } else if (abbrev(word, 'source-port') && word.length > 7) int(w[k++], 1, 65535);
    else if (kind === 'udp-jitter' && abbrev(word, 'codec')) more.codec = w[k++];
    else if (kind === 'udp-jitter' && (abbrev(word, 'num-packets') || abbrev(word, 'interval'))) int(w[k++], 1, 60000);
    else if (kind !== 'icmp-echo' && abbrev(word, 'control')) k++;
    else throw wrong(word);
  }
  Object.assign(p, { kind, target: ip(target), port: undefined, name: undefined, source: undefined, sourceIp: undefined, codec: undefined, ...o, ...more });
}

function reaction(s: Session, id: string | undefined, rest: string): void {
  const p = requireL3(s).tracking.slas.get(int(id, 1, 2_147_483_647));
  if (!p) throw new Error(`Entry ${id} is not configured`);
  const w = words(rest);
  const x: SlaReaction = { what: 'timeout', action: 'none' };
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'react')) {
      const what = (['timeout', 'rtt', 'connectionLoss'] as const).find((y) => abbrev(w[k], y.toLowerCase()));
      if (!what) throw wrong(w[k] ?? word);
      x.what = what;
      k++;
    } else if (abbrev(word, 'threshold-type')) k++;
    else if (abbrev(word, 'threshold-value')) {
      x.upper = int(w[k++], 0, 60000);
      x.lower = int(w[k++], 0, 60000);
    } else if (abbrev(word, 'action-type')) x.action = abbrev(w[k++], 'none') ? 'none' : 'trapOnly';
    else throw wrong(word);
  }
  p.reactions = [...p.reactions.filter((y) => y.what !== x.what), x];
}

function openTrack(s: Session, id: string | undefined, what?: Parameters<L3Device['tracking']['track']>[1]): void {
  const t = requireL3(s).tracking;
  const n = int(id, 1, 1000);
  const had = t.tracks.get(n);
  if (!what && !had) throw new Error(`Track object ${n} does not exist`);
  // Typing the same line again opens the object; it does not start it over.
  const same = had && what && JSON.stringify([had.sla, had.slaState, had.iface, had.ipRouting, had.route, had.list?.kind]) === JSON.stringify([what.sla, what.slaState, what.iface, what.ipRouting, what.route, what.list?.kind]);
  if (what && !same) t.track(n, what);
  // On a firewall the object has nothing more to set.
  if (s.device instanceof Firewall) return;
  s.currentName = String(n);
  s.mode = 'config-track';
}
const tracked = (s: Session): TrackObject => {
  const t = requireL3(s).tracking.tracks.get(Number(s.currentName));
  if (!t) throw new Error(INVALID);
  return t;
};
function listed(s: Session): NonNullable<TrackObject['list']> {
  const { list } = tracked(s);
  if (!list) throw new Error(INVALID);
  return list;
}

const clockOf = (s: Session) => requireL3(s).network?.scheduler.now ?? 0;

/** Routes tied to a track object, for `show track`. */
const users = (d: L3Device) => (id: number) => d.staticRoutes.filter((r) => r.track === id).map((r) => `${r.network}/${r.prefix}`);

const setFrequency: Command['run'] = (s, [n]) => void (probe(s).frequency = int(n, 1, 604_800));
const setTimeoutMs: Command['run'] = (s, [n]) => void (probe(s).timeout = int(n, 1, 604_800_000));

/** Both families: track objects by interface, time ranges, `show track`. */
const SHARED: Command[] = [
  { syntax: 'frequency <1-604800>', modes: SLA, help: 'Seconds between probes (a probe also runs each time the network changes)', run: setFrequency },
  { syntax: 'timeout <1-604800000>', modes: SLA, help: 'Milliseconds to wait for the answer', run: setTimeoutMs },
  { syntax: 'track <1-1000> interface <name> line-protocol', modes: CONFIG_MODES, help: 'Follow the state of an interface', run: (s, [id, n]) => {
    openTrack(s, id, { iface: s.device.iface(n!).name });
  } },
  { syntax: 'track <1-1000> interface <name> ip routing', modes: CONFIG_MODES, help: 'Up while the interface is up and has an address', run: (s, [id, n]) => openTrack(s, id, { iface: s.device.iface(n!).name, ipRouting: true }) },
  { syntax: 'track <1-1000>', modes: CONFIG_MODES, help: 'Open a track object', run: (s, [id]) => openTrack(s, id) },
  { syntax: 'track <1-1000> list boolean <how>', modes: CONFIG_MODES, help: 'Up when all (and) or one (or) of its objects are', choices: ['and', 'or'], run: (s, [id, how]) => {
    if (how !== 'and' && how !== 'or') throw wrong(how!);
    openTrack(s, id, { list: { kind: how, members: [] } });
  } },
  { syntax: 'track <1-1000> list threshold <how>', modes: CONFIG_MODES, help: 'Up when enough of its objects are', choices: ['percentage', 'weight'], run: (s, [id, how]) => {
    const kind = abbrev(how, 'percentage') ? 'percentage' : abbrev(how, 'weight') ? 'weight' : undefined;
    if (!kind) throw wrong(how!);
    openTrack(s, id, { list: { kind, members: [] } });
  } },
  { syntax: 'object <1-1000>', modes: TRACK, help: 'An object of this list', run: (s, [n]) => {
    const l = listed(s);
    l.members = [...l.members.filter((m) => m.id !== int(n, 1, 1000)), { id: Number(n) }];
  } },
  { syntax: 'object <1-1000> not', modes: TRACK, help: 'An object that has to be down', run: (s, [n]) => {
    const l = listed(s);
    l.members = [...l.members.filter((m) => m.id !== int(n, 1, 1000)), { id: Number(n), not: true }];
  } },
  { syntax: 'object <1-1000> weight <1-255>', modes: TRACK, help: 'An object and what it counts for', run: (s, [n, w]) => {
    const l = listed(s);
    l.members = [...l.members.filter((m) => m.id !== int(n, 1, 1000)), { id: Number(n), weight: int(w, 1, 255) }];
  } },
  { syntax: 'no object <1-1000>', modes: TRACK, help: 'Remove an object', run: (s, [n]) => void (listed(s).members = listed(s).members.filter((m) => m.id !== Number(n))) },
  { syntax: 'threshold <kind> up <1-255> down <0-255>', modes: TRACK, help: 'percentage | weight: when the list goes up and down', choices: ['percentage', 'weight'], run: (s, [, u, d]) => void Object.assign(listed(s), { up: int(u, 1, 255), down: int(d, 0, 255) }) },
  { syntax: 'delay up <0-180>', modes: TRACK, help: 'Seconds to stay down after it came back', run: (s, [u]) => void (tracked(s).delay = { ...tracked(s).delay, up: int(u, 0, 180) }) },
  { syntax: 'delay down <0-180>', modes: TRACK, help: 'Seconds to stay up after it failed', run: (s, [d]) => void (tracked(s).delay = { ...tracked(s).delay, down: int(d, 0, 180) }) },
  { syntax: 'delay down <0-180> up <0-180>', modes: TRACK, help: 'Both', run: (s, [d, u]) => void (tracked(s).delay = { up: int(u, 0, 180), down: int(d, 0, 180) }) },
  { syntax: 'delay up <0-180> down <0-180>', modes: TRACK, help: 'Both', run: (s, [u, d]) => void (tracked(s).delay = { up: int(u, 0, 180), down: int(d, 0, 180) }) },
  { syntax: 'no delay', modes: TRACK, help: 'Change at once', run: (s) => void (tracked(s).delay = undefined) },
  { syntax: 'show track brief', modes: EXEC, help: 'One line for each track object', run: (s) => showTrackBrief(requireL3(s).tracking, clockOf(s)) },
  { syntax: 'show track <1-1000>', modes: EXEC, help: 'One track object', run: (s, [id]) => {
    const d = requireL3(s);
    const t = d.tracking.tracks.get(int(id, 1, 1000));
    return t ? showTrack(Object.assign(Object.create(d.tracking) as typeof d.tracking, { tracks: new Map([[t.id, t]]) }), clockOf(s), users(d)) : '';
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
  { syntax: 'icmp-echo <ip>', modes: SLA, help: 'Ping this address', run: (s, [a]) => operation(s, 'icmp-echo', a, {}, '') },
  { syntax: 'icmp-echo <ip> <options...>', modes: SLA, help: 'source-ip <ip> | source-interface <name>', choices: ['source-ip', 'source-interface'], run: (s, [a, rest]) => operation(s, 'icmp-echo', a, {}, rest) },
  ...(['udp-jitter', 'udp-echo', 'tcp-connect'] as const).flatMap((kind): Command[] => {
    const help = { 'udp-jitter': 'Delay, jitter and loss to a router with ip sla responder', 'udp-echo': 'One UDP packet to a router with ip sla responder', 'tcp-connect': 'Time to open a TCP connection' }[kind];
    return [
      { syntax: `${kind} <ip> <port>`, modes: SLA, help, run: (s, [a, p]) => operation(s, kind, a, { port: int(p, 1, 65535) }, '') },
      { syntax: `${kind} <ip> <port> <options...>`, modes: SLA, help, choices: ['source-ip', 'source-port', 'control', ...(kind === 'udp-jitter' ? ['codec', 'num-packets', 'interval'] : [])], run: (s, [a, p, rest]) => operation(s, kind, a, { port: int(p, 1, 65535) }, rest) },
    ];
  }),
  { syntax: 'http get <url>', modes: SLA, help: 'Time to open a connection to a web server', run: (s, [url]) => {
    const m = /^https?:\/\/([^/:]+)(?::(\d+))?/i.exec(url!);
    if (!m) throw wrong(url!);
    const host = /^[\d.]+$/.test(m[1]!) ? m[1]! : requireL3(s).dns.host(m[1]!)?.addresses[0];
    if (!host) throw new Error(`${m[1]} is not in the host table (ip host), and an operation does not ask DNS`);
    operation(s, 'http', host, { port: m[2] ? int(m[2], 1, 65535) : url!.startsWith('https') ? 443 : 80, name: url }, '');
  } },
  { syntax: 'dns <name> name-server <ip>', modes: SLA, help: 'Time for a name server to answer', run: (s, [n, a]) => operation(s, 'dns', a, { name: n }, '') },
  { syntax: 'threshold <0-60000>', modes: SLA, help: 'Milliseconds above which an answer is too slow', run: (s, [n]) => void (probe(s).threshold = int(n, 0, 60000)) },
  { syntax: 'tos <0-255>', modes: SLA, help: 'Type of service of the packets', run: (s, [n]) => void (probe(s).tos = int(n, 0, 255)) },
  { syntax: 'tag <text...>', modes: SLA, help: 'A note about this operation', run: (s, [t]) => void (probe(s).tag = t) },
  { syntax: 'ip sla responder', modes: ['config'], help: 'Answer the UDP operations of other routers', run: (s) => void (requireL3(s).slaResponder = true) },
  { syntax: 'no ip sla responder', modes: ['config'], help: 'Stop answering them', run: (s) => void (requireL3(s).slaResponder = false) },
  { syntax: 'ip sla reaction-configuration <1-2147483647> <options...>', modes: ['config'], help: 'react timeout|rtt [threshold-value <up> <down>] action-type trapOnly: log when it goes wrong', choices: ['react'], run: (s, [id, rest]) => reaction(s, id, rest!) },
  { syntax: 'no ip sla reaction-configuration <1-2147483647>', modes: ['config'], help: 'Remove the reactions', run: (s, [id]) => {
    const p = requireL3(s).tracking.slas.get(int(id, 1, 2_147_483_647));
    if (p) p.reactions = [];
  } },
  { syntax: 'show ip sla responder', modes: EXEC, help: 'Whether this router answers operations', run: (s) => `General IP SLA Responder on Control port 1967\nGeneral IP SLA Responder is: ${requireL3(s).slaResponder ? 'Enabled' : 'Disabled'}` },
  { syntax: 'show ip sla summary', modes: EXEC, help: 'One line for each probe', run: (s) => showSlaSummary(requireL3(s).tracking, clockOf(s)) },
  { syntax: 'show ip sla configuration', modes: EXEC, help: 'How the probes are set up', run: (s) => showSlaConfiguration(requireL3(s).tracking) },
  { syntax: 'show ip sla statistics <1-2147483647>', modes: EXEC, help: 'What one probe measured', run: (s, [id]) => {
    const { tracking } = requireL3(s);
    const p = tracking.slas.get(int(id, 1, 2_147_483_647));
    return showSlaStatistics(Object.assign(Object.create(tracking) as typeof tracking, { slas: new Map(p ? [[p.id, p]] : []) }));
  } },
  { syntax: 'clear ip sla statistics', modes: ['privileged'], help: 'Start counting again', run: (s) => {
    for (const p of requireL3(s).tracking.slas.values()) Object.assign(p, { successes: 0, failures: 0 });
  } },
  { syntax: 'track <1-1000> ip route <network> <mask> reachability', modes: CONFIG_MODES, help: 'Up while the route is in the table', run: (s, [id, n, m]) => openTrack(s, id, { route: { network: networkAddress(ip(n), parsePrefix(ip(m))), prefix: parsePrefix(ip(m)) } }) },
  { syntax: 'track <1-1000> ip sla <1-2147483647>', modes: CONFIG_MODES, help: 'Follow a probe: up while it answers in time', run: (s, [id, sla]) => openTrack(s, id, { sla: int(sla, 1, 2_147_483_647), slaState: true }) },
  { syntax: 'track <1-1000> ip sla <1-2147483647> state', modes: CONFIG_MODES, help: 'Follow a probe: up while it answers in time', run: (s, [id, sla]) => openTrack(s, id, { sla: int(sla, 1, 2_147_483_647), slaState: true }) },
  ...knobs([
    { syntax: 'request-data-size <0-16384>', modes: SLA, help: 'Bytes in the packets' },
    { syntax: 'history lives-kept <0-2>', modes: SLA, help: 'History kept' },
    { syntax: 'history hours-of-statistics-kept <0-25>', modes: SLA, help: 'Hours of statistics kept' },
    { syntax: 'verify-data', modes: SLA, help: 'Check the contents of the answers' },
    { syntax: 'owner <text...>', modes: SLA, help: 'Who runs this operation' },
    { syntax: 'vrf <name>', modes: SLA, help: 'VRF of the operation' },
    { syntax: 'ip sla logging traps', modes: ['config'], help: 'Log reactions as traps' },
    { syntax: 'ip sla enable reaction-alerts', modes: ['config'], help: 'Send reactions as alerts' },
  ]),
  { syntax: 'ip sla schedule <1-2147483647> life forever start-time now', modes: ['config'], help: 'Start the probe', run: (s, [id]) => schedule(s, id, true) },
  { syntax: 'ip sla schedule <1-2147483647> start-time now', modes: ['config'], help: 'Start the probe', run: (s, [id]) => schedule(s, id, true) },
  { syntax: 'ip sla schedule <1-2147483647> start-time now life forever', modes: ['config'], help: 'Start the probe', run: (s, [id]) => schedule(s, id, true) },
  { syntax: 'no ip sla schedule <1-2147483647>', modes: ['config'], help: 'Stop the probe', run: (s, [id]) => schedule(s, id, false) },
  { syntax: 'track <1-1000> ip sla <1-2147483647> reachability', modes: ['config'], help: 'Follow a probe', run: (s, [id, sla]) => openTrack(s, id, { sla: int(sla, 1, 2_147_483_647) }) },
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
  { syntax: 'track <1-1000> rtr <1-2147483647> reachability', modes: ['config'], help: 'Follow a probe', run: (s, [id, sla]) => openTrack(s, id, { sla: int(sla, 1, 2_147_483_647) }) },
  ...knobs([
    { syntax: 'num-packets <1-100>', modes: SLA, help: 'Packets for each probe' },
    { syntax: 'request-data-size <0-16384>', modes: SLA, help: 'Bytes in the packets' },
  ]),
  { syntax: 'threshold <0-2147483647>', modes: SLA, help: 'Milliseconds above which an answer is too slow', run: (s, [n]) => void (probe(s).threshold = int(n, 0, 2_147_483_647)) },
  { syntax: 'tos <0-255>', modes: SLA, help: 'Type of service of the packets', run: (s, [n]) => void (probe(s).tos = int(n, 0, 255)) },
  { syntax: 'show sla monitor configuration', modes: EXEC, help: 'How the probes are set up', run: (s) => showSlaConfiguration(fw(s).tracking) },
  { syntax: 'show sla monitor operational-state', modes: EXEC, help: 'What the probes measured', run: (s) => showSlaStatistics(fw(s).tracking) },
];

function operationLine(p: SlaProbe): string {
  const from = `${p.sourceIp ? ` source-ip ${p.sourceIp}` : ''}${p.source ? ` source-interface ${p.source}` : ''}`;
  if (p.kind === 'http') return ` http get ${p.name}`;
  if (p.kind === 'dns') return ` dns ${p.name} name-server ${p.target}`;
  return ` ${p.kind} ${p.target}${p.port !== undefined ? ` ${p.port}` : ''}${p.codec ? ` codec ${p.codec}` : ''}${from}`;
}

/** Probes, track objects and time ranges as configuration; they come before the routes and lists that use them. */
export function trackingConfig(d: L3Device): string[] {
  const f = d instanceof Firewall ? d : undefined;
  const out = timeRangeConfig(d.timeRanges.values());
  for (const p of d.tracking.slas.values()) {
    out.push(f ? `sla monitor ${p.id}` : `ip sla ${p.id}`);
    if (p.target) out.push(f ? ` type echo protocol ipIcmpEcho ${p.target} interface ${f.findIface(p.source ?? '')?.nameif ?? p.source}` : operationLine(p));
    if (p.frequency !== 60) out.push(` frequency ${p.frequency}`);
    if (p.timeout !== 5000) out.push(` timeout ${p.timeout}`);
    if (p.threshold !== undefined) out.push(` threshold ${p.threshold}`);
    if (p.tos !== undefined) out.push(` tos ${p.tos}`);
    if (p.tag) out.push(` tag ${p.tag}`);
    for (const x of p.reactions) out.push(`ip sla reaction-configuration ${p.id} react ${x.what}${x.upper !== undefined ? ` threshold-value ${x.upper} ${x.lower}` : ''} action-type ${x.action}`);
    if (p.running) out.push(`${f ? 'sla monitor' : 'ip sla'} schedule ${p.id} life forever start-time now`);
  }
  if (d.slaResponder) out.push('ip sla responder');
  for (const t of d.tracking.tracks.values()) {
    out.push(`track ${t.id} ${t.route ? `ip route ${t.route.network} ${prefixToMask(t.route.prefix)} reachability` : f && t.sla !== undefined ? `rtr ${t.sla} reachability` : trackTitle(t)}`);
    for (const m of t.list?.members ?? []) out.push(` object ${m.id}${m.not ? ' not' : ''}${m.weight !== undefined ? ` weight ${m.weight}` : ''}`);
    if (t.list?.up !== undefined) out.push(` threshold ${t.list.kind} up ${t.list.up} down ${t.list.down ?? 0}`);
    if (t.delay) out.push(` delay${t.delay.down !== undefined ? ` down ${t.delay.down}` : ''}${t.delay.up !== undefined ? ` up ${t.delay.up}` : ''}`);
  }
  return out.length ? [...out, '!'] : out;
}

export const routeTrack = (r: { track?: number }): string => (r.track !== undefined ? ` track ${r.track}` : '');
