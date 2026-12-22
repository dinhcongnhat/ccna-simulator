import { compileFilter } from '../capture/filter';
import { summarize, dissect } from '../capture/dissect';
import { ipOf, isIpPacket } from '../core/frames';
import { shortName, type Interface } from '../devices/device';
import { L3Device } from '../devices/l3-device';
import { evaluateAcl } from '../services/acl';
import { age } from '../routing/policy';
import { ACTIONS, type Applet, type EemEvent } from '../services/automation';
import { briefBuffer, type EmbeddedCapture } from '../services/embedded-capture';
import { CLASSIC, COLLECTS, MATCHES, type Flow, type FlowExporter, type FlowMonitor, type FlowRecord } from '../services/netflow';
import { showPolicyMapInterface } from '../services/qos';
import { knobs } from './kept';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireIos, requireL3, wrong, type Command, type Mode, type Session } from './common';

/** Watching and automating a network: BFD, NetFlow, control plane policing, packet capture on the box, EEM and kron. */

const RECORD: Mode[] = ['config-flow-record'];
const EXPORTER: Mode[] = ['config-flow-exporter'];
const MONITOR: Mode[] = ['config-flow-monitor'];
const FLOW_MODES: Mode[] = [...RECORD, ...EXPORTER, ...MONITOR];
const TOP: Mode[] = ['config-flow-top-talkers'];
const CP: Mode[] = ['config-cp'];
const APPLET: Mode[] = ['config-applet'];
const KRON_LIST: Mode[] = ['config-kron-policy'];
const KRON_OCC: Mode[] = ['config-kron-occurrence'];

const words = (t: string | undefined) => (t ?? '').trim().split(/\s+/).filter(Boolean);
const now = (s: Session): number => s.device.network?.scheduler.now ?? 0;
function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error(INVALID);
  return x;
}

/** A field as IOS spells it, from abbreviated words. */
function field(text: string, all: string[]): string {
  const w = words(text.toLowerCase());
  const hits = all.filter((f) => {
    const t = f.split(' ');
    return t.length === w.length && t.every((x, i) => x.startsWith(w[i]!));
  });
  const exact = hits.find((h) => h === w.join(' '));
  if (!exact && hits.length !== 1) throw wrong(w.at(-1));
  return exact ?? hits[0]!;
}

// ---------------------------------------------------------------- BFD

function showBfd(s: Session, details: boolean): string {
  const list = [...requireL3(s).bfd.sessions.values()];
  if (!list.length) return '';
  const head = ['', 'IPv4 Sessions', 'NeighAddr                              LD/RD         RH/RS     State     Int'];
  return [...(details ? [] : head), ...list.map((x) => {
    const row = `${x.address.padEnd(39)}${`${x.local}/${x.remote}`.padEnd(14)}${(x.state === 'Up' ? 'Up' : 'Down').padEnd(10)}${x.state.padEnd(10)}${shortName(x.iface.name)}`;
    if (!details) return row;
    const mine = x.iface.bfd!;
    const far = x.farTimers;
    const tx = Math.max(mine.interval, far?.minRx ?? mine.interval);
    return [...head, row, `Session state is ${x.state.toUpperCase()} and not using echo function.`, `Session Host: Software`, `OurAddr: ${x.iface.ip?.address}`, `Local Diag: 0, Demand mode: 0, Poll bit: 0`, `MinTxInt: ${mine.interval * 1000}, MinRxInt: ${mine.minRx * 1000}, Multiplier: ${mine.multiplier}`, ...(far ? [`Received MinRxInt: ${far.minRx * 1000}, Received Multiplier: ${far.multiplier}`, `Holddown (hits): ${Math.max(mine.minRx, far.interval) * far.multiplier}(0), Hello (hits): ${tx}(${x.sent})`] : []), `Rx Count: ${x.received}`, `Tx Count: ${x.sent}`, `Registered protocols: ${[...x.clients].join(' ') || 'none'}`, `Uptime: ${x.state === 'Up' ? age(now(s) - x.since) : '00:00:00'}`, ''].join('\n');
  })].join('\n');
}

const BFD: Command[] = [
  { syntax: 'bfd interval <50-9999> min_rx <50-9999> multiplier <3-50>', modes: IF_MODES, help: 'Notice a dead neighbor within milliseconds', run: (s, [i, r, m]) => {
    requireL3(s);
    iface(s).bfd = { interval: int(i, 50, 9999), minRx: int(r, 50, 9999), multiplier: int(m, 3, 50) };
  } },
  { syntax: 'no bfd interval', modes: IF_MODES, help: 'No BFD on this interface', run: (s) => void (iface(s).bfd = undefined) },
  { syntax: 'no bfd interval <rest...>', modes: IF_MODES, help: 'No BFD on this interface', run: (s) => void (iface(s).bfd = undefined) },
  ...(['config-router', 'config-router-eigrp'] as const).flatMap((mode): Command[] => {
    const of = (s: Session) => (mode === 'config-router' ? s.currentOspf! : s.currentEigrp!);
    return [
      { syntax: 'bfd all-interfaces', modes: [mode], help: 'Watch every neighbor with BFD', run: (s) => void (of(s).bfdAll = true) },
      { syntax: 'no bfd all-interfaces', modes: [mode], help: 'Do not use BFD', run: (s) => void (of(s).bfdAll = false) },
    ];
  }),
  { syntax: 'bfd interface <name...>', modes: ['config-router-eigrp'], help: 'Watch the neighbors on one interface', run: (s, [n]) => void s.currentEigrp!.bfdOn.add(s.device.iface(n!).name) },
  { syntax: 'no bfd interface <name...>', modes: ['config-router-eigrp'], help: 'Do not use BFD there', run: (s, [n]) => void s.currentEigrp!.bfdOn.delete(s.device.iface(n!).name) },
  { syntax: 'ip ospf bfd', modes: IF_MODES, help: 'Watch the OSPF neighbors here with BFD', run: (s) => void (iface(s).ospfBfd = true) },
  { syntax: 'ip ospf bfd disable', modes: IF_MODES, help: 'No BFD here, whatever the process says', run: (s) => void (iface(s).ospfBfd = false) },
  { syntax: 'no ip ospf bfd', modes: IF_MODES, help: 'As the process says', run: (s) => void (iface(s).ospfBfd = undefined) },
  { syntax: 'ip route static bfd <interface> <ip>', modes: ['config'], help: 'Static routes to this next hop follow BFD', run: (s, [n, a]) => {
    const d = requireL3(s);
    const x = { iface: d.iface(n!).name, address: ip(a) };
    if (!d.staticBfd.some((y) => y.iface === x.iface && y.address === x.address)) d.staticBfd.push(x);
  } },
  { syntax: 'no ip route static bfd <interface> <ip>', modes: ['config'], help: 'Do not follow BFD', run: (s, [n, a]) => {
    const d = requireL3(s);
    const k = d.staticBfd.findIndex((y) => y.iface === d.iface(n!).name && y.address === a);
    if (k >= 0) d.staticBfd.splice(k, 1);
  } },
  { syntax: 'show bfd neighbors', modes: EXEC, help: 'BFD sessions', run: (s) => showBfd(s, false) },
  { syntax: 'show bfd neighbors details', modes: EXEC, help: 'BFD sessions, with timers and users', run: (s) => showBfd(s, true) },
  { syntax: 'show bfd summary', modes: EXEC, help: 'Number of BFD sessions', run: (s) => {
    const l = [...requireL3(s).bfd.sessions.values()];
    return `                    Session          Up          Down\n\nTotal${String(l.length).padStart(22)}${String(l.filter((x) => x.state === 'Up').length).padStart(12)}${String(l.filter((x) => x.state !== 'Up').length).padStart(14)}`;
  } },
  ...knobs([
    { syntax: 'bfd echo', modes: IF_MODES, help: 'Echo packets', on: true },
    { syntax: 'bfd slow-timers <1000-30000>', modes: ['config'], help: 'Timer of the control packets while echo runs' },
  ]),
];

// ---------------------------------------------------------------- NetFlow

const flowOf = (s: Session) => requireL3(s).netflow;
const record = (s: Session): FlowRecord => must(flowOf(s).records.get(s.currentName ?? ''));
const exporter = (s: Session): FlowExporter => must(flowOf(s).exporters.get(s.currentName ?? ''));
const monitor = (s: Session): FlowMonitor => must(flowOf(s).monitors.get(s.currentName ?? ''));

function enter(s: Session, mode: Mode, name: string): void {
  s.currentName = name;
  s.mode = mode;
}

/** `ip flow monitor M input` and `ip flow ingress`. */
function attach(s: Session, dir: 'input' | 'output', name: string): void {
  const f = (iface(s).netflow ??= {});
  if (!flowOf(s).monitors.has(name)) throw new Error(`Flow Monitor: '${name}' does not exist`);
  f[dir] = [...new Set([...(f[dir] ?? []), name])];
}

const PROTO: Record<number, string> = { 1: '01', 6: '06', 17: '11', 47: '2F', 50: '32', 88: '58', 89: '59' };
const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');

function classicRows(flows: Flow[], bytes = false): string[] {
  return flows.map((f) => `${shortName(f.input).padEnd(14)}${f.src.padEnd(16)}${shortName(f.output).padEnd(14)}${f.dst.padEnd(16)}${PROTO[f.protocol] ?? f.protocol.toString(16).toUpperCase().padStart(2, '0')} ${hex(f.srcPort)} ${hex(f.dstPort)} ${String(bytes ? f.bytes : f.packets).padStart(5)}`);
}

function showClassic(s: Session): string {
  const n = flowOf(s);
  const flows = [...(n.caches.get(CLASSIC)?.values() ?? [])];
  const packets = flows.reduce((a, f) => a + f.packets, 0);
  return [`IP packet size distribution (${packets} total packets):`, '', `IP Flow Switching Cache, 278544 bytes`, `  ${flows.length} active, ${4096 - flows.length} inactive, ${n.stats.ended + flows.length} added`, `  Active flows timeout in ${n.active} minutes`, `  Inactive flows timeout in ${n.inactive} seconds`, '', 'SrcIf         SrcIPaddress    DstIf         DstIPaddress    Pr SrcP DstP  Pkts', ...classicRows(flows)].join('\n');
}

function showMonitorCache(s: Session, name: string): string {
  const n = flowOf(s);
  const m = n.monitors.get(name);
  if (!m) throw new Error(`Flow Monitor: '${name}' does not exist`);
  const flows = [...(n.caches.get(name)?.values() ?? [])];
  const r = m.record === undefined ? undefined : n.records.get(m.record);
  const keys = r?.match ?? ['ipv4 source address', 'ipv4 destination address', 'transport source-port', 'transport destination-port', 'interface input', 'ipv4 tos', 'ipv4 protocol'];
  const value: Record<string, (f: Flow) => string> = { 'ipv4 source address': (f) => f.src, 'ipv4 destination address': (f) => f.dst, 'transport source-port': (f) => String(f.srcPort), 'transport destination-port': (f) => String(f.dstPort), 'interface input': (f) => shortName(f.input), 'interface output': (f) => shortName(f.output), 'ipv4 tos': (f) => `0x${f.tos.toString(16).toUpperCase().padStart(2, '0')}`, 'ipv4 dscp': (f) => `0x${(f.tos >> 2).toString(16).toUpperCase().padStart(2, '0')}`, 'ipv4 protocol': (f) => String(f.protocol), 'flow direction': (f) => (f.direction === 'input' ? 'Input' : 'Output') };
  const label = (k: string) => k.toUpperCase().replace(/-/g, ' ');
  return [`  Cache type:                               Normal (Platform cache)`, `  Cache size:                               ${m.entries}`, `  Current entries:                          ${flows.length}`, '', `  Flows added:                              ${flows.length + n.stats.ended}`, `  Flows aged:                               ${n.stats.ended}`, '', ...flows.map((f) => [...keys.map((k) => `${`${label(k)}:`.padEnd(28)}${value[k]!(f)}`), `${'counter bytes:'.padEnd(28)}${f.bytes}`, `${'counter packets:'.padEnd(28)}${f.packets}`, ''].join('\n'))].join('\n');
}

const NETFLOW: Command[] = [
  ...(['ingress', 'egress'] as const).flatMap((d): Command[] => [
    { syntax: `ip flow ${d}`, modes: IF_MODES, help: `Count flows ${d === 'ingress' ? 'coming in' : 'going out'} here (NetFlow)`, run: (s) => {
      requireL3(s);
      (iface(s).netflow ??= {})[d] = true;
    } },
    { syntax: `no ip flow ${d}`, modes: IF_MODES, help: 'Stop counting', run: (s) => void delete iface(s).netflow?.[d] },
  ]),
  { syntax: 'ip route-cache flow', modes: IF_MODES, help: 'Old form of ip flow ingress', run: (s) => s.execute('ip flow ingress') },
  { syntax: 'ip flow monitor <name> <direction>', modes: IF_MODES, help: 'input | output: count flows with a flow monitor', choices: ['input', 'output'], run: (s, [n, d]) => attach(s, must((['input', 'output'] as const).find((x) => abbrev(d, x))), n!) },
  { syntax: 'no ip flow monitor <name> <direction>', modes: IF_MODES, help: 'Take the monitor off', run: (s, [n, d]) => {
    const f = iface(s).netflow;
    const dir = abbrev(d, 'input') ? 'input' : 'output';
    if (f?.[dir]) f[dir] = f[dir]!.filter((x) => x !== n);
  } },
  { syntax: 'ip flow-export destination <ip> <1-65535>', modes: ['config'], help: 'Send finished flows to a collector', run: (s, [a, p]) => {
    const { targets } = flowOf(s);
    if (targets.some((t) => t.address === a && t.port === Number(p))) return;
    if (targets.length >= 2) throw new Error('Exceeding maximum export destinations');
    targets.push({ address: ip(a), port: int(p, 1, 65535) });
  } },
  { syntax: 'no ip flow-export destination <ip> <1-65535>', modes: ['config'], help: 'Remove the collector', run: (s, [a]) => {
    const { targets } = flowOf(s);
    const k = targets.findIndex((t) => t.address === a);
    if (k >= 0) targets.splice(k, 1);
  } },
  { syntax: 'ip flow-export source <name...>', modes: ['config'], help: 'Address the export comes from', run: (s, [n]) => void (flowOf(s).source = s.device.iface(n!).name) },
  { syntax: 'no ip flow-export source', modes: ['config'], help: 'The interface it leaves by', run: (s) => void (flowOf(s).source = undefined) },
  { syntax: 'ip flow-export version <1-9>', modes: ['config'], help: 'Format: 1, 5 or 9', run: (s, [v]) => {
    if (!['1', '5', '9'].includes(v!)) throw wrong(v);
    flowOf(s).version = Number(v);
  } },
  { syntax: 'no ip flow-export version', modes: ['config'], help: 'Version 5', run: (s) => void (flowOf(s).version = 5) },
  { syntax: 'ip flow-cache timeout active <1-60>', modes: ['config'], help: 'Minutes after which a long flow is exported', run: (s, [n]) => void (flowOf(s).active = int(n, 1, 60)) },
  { syntax: 'ip flow-cache timeout inactive <10-600>', modes: ['config'], help: 'Seconds of silence that end a flow', run: (s, [n]) => void (flowOf(s).inactive = int(n, 10, 600)) },
  { syntax: 'no ip flow-cache timeout active', modes: ['config'], help: '30 minutes', run: (s) => void (flowOf(s).active = 30) },
  { syntax: 'no ip flow-cache timeout inactive', modes: ['config'], help: '15 seconds', run: (s) => void (flowOf(s).inactive = 15) },
  { syntax: 'ip flow-top-talkers', modes: ['config'], help: 'The busiest flows', run: (s) => {
    flowOf(s).top ??= {};
    s.mode = 'config-flow-top-talkers';
  } },
  { syntax: 'no ip flow-top-talkers', modes: ['config'], help: 'Do not keep them', run: (s) => void (flowOf(s).top = undefined) },
  { syntax: 'top <1-200>', modes: TOP, help: 'How many', run: (s, [n]) => void (must(flowOf(s).top).count = int(n, 1, 200)) },
  { syntax: 'sort-by <key>', modes: TOP, help: 'bytes | packets', choices: ['bytes', 'packets'], run: (s, [k]) => void (must(flowOf(s).top).sortBy = abbrev(k, 'bytes') ? 'bytes' : abbrev(k, 'packets') ? 'packets' : must(undefined)) },
  { syntax: 'flow record <name>', modes: ['config', ...FLOW_MODES], help: 'What tells flows apart, and what to count', run: (s, [n]) => {
    const f = flowOf(s);
    if (!f.records.has(n!)) f.records.set(n!, { name: n!, match: [], collect: [] });
    enter(s, 'config-flow-record', n!);
  } },
  { syntax: 'no flow record <name>', modes: ['config'], help: 'Remove a record', run: (s, [n]) => {
    if ([...flowOf(s).monitors.values()].some((m) => m.record === n)) throw new Error(`Flow Record: Record ${n} is in use. Remove from all clients before deleting`);
    flowOf(s).records.delete(n!);
  } },
  { syntax: 'match <field...>', modes: RECORD, help: 'A field that tells flows apart', choices: MATCHES, run: (s, [f]) => {
    const r = record(s);
    const x = field(f!, MATCHES);
    if (!r.match.includes(x)) r.match.push(x);
  } },
  { syntax: 'no match <field...>', modes: RECORD, help: 'Remove a field', run: (s, [f]) => void (record(s).match = record(s).match.filter((x) => x !== field(f!, MATCHES))) },
  { syntax: 'collect <field...>', modes: RECORD, help: 'What to keep about each flow', choices: COLLECTS, run: (s, [f]) => {
    const r = record(s);
    const x = field(f!, COLLECTS);
    if (!r.collect.includes(x)) r.collect.push(x);
  } },
  { syntax: 'no collect <field...>', modes: RECORD, help: 'Remove a field', run: (s, [f]) => void (record(s).collect = record(s).collect.filter((x) => x !== field(f!, COLLECTS))) },
  { syntax: 'flow exporter <name>', modes: ['config', ...FLOW_MODES], help: 'Where flows are sent', run: (s, [n]) => {
    const f = flowOf(s);
    if (!f.exporters.has(n!)) f.exporters.set(n!, { name: n!, port: 9995, sent: 0, packets: 0 });
    enter(s, 'config-flow-exporter', n!);
  } },
  { syntax: 'no flow exporter <name>', modes: ['config'], help: 'Remove an exporter', run: (s, [n]) => void flowOf(s).exporters.delete(n!) },
  { syntax: 'destination <ip>', modes: EXPORTER, help: 'Address of the collector', run: (s, [a]) => void (exporter(s).destination = ip(a)) },
  { syntax: 'source <name...>', modes: EXPORTER, help: 'Address the export comes from', run: (s, [n]) => void (exporter(s).source = s.device.iface(n!).name) },
  { syntax: 'transport udp <1-65535>', modes: EXPORTER, help: 'Port of the collector', run: (s, [p]) => void (exporter(s).port = int(p, 1, 65535)) },
  { syntax: 'export-protocol <protocol>', modes: EXPORTER, help: 'netflow-v5 | netflow-v9 | ipfix', choices: ['netflow-v5', 'netflow-v9', 'ipfix'], run: (s, [p]) => void (exporter(s).protocol = must(['netflow-v5', 'netflow-v9', 'ipfix'].find((x) => x === p!.toLowerCase()))) },
  { syntax: 'dscp <0-63>', modes: EXPORTER, help: 'Marking of the export', run: (s, [n]) => void (exporter(s).dscp = int(n, 0, 63)) },
  { syntax: 'ttl <1-255>', modes: EXPORTER, help: 'Hops of the export', run: (s, [n]) => void (exporter(s).ttl = int(n, 1, 255)) },
  { syntax: 'template data timeout <1-86400>', modes: EXPORTER, help: 'Seconds between templates', run: (s, [n]) => void (exporter(s).template = int(n, 1, 86400)) },
  { syntax: 'flow monitor <name>', modes: ['config', ...FLOW_MODES], help: 'A cache: a record, and exporters', run: (s, [n]) => {
    const f = flowOf(s);
    if (!f.monitors.has(n!)) f.monitors.set(n!, { name: n!, exporters: [], active: 1800, inactive: 15, entries: 4096 });
    enter(s, 'config-flow-monitor', n!);
  } },
  { syntax: 'no flow monitor <name>', modes: ['config'], help: 'Remove a monitor', run: (s, [n]) => {
    if (s.device.interfaces.some((i) => i.netflow?.input?.includes(n!) || i.netflow?.output?.includes(n!))) throw new Error(`Flow Monitor: Monitor ${n} is in use. Remove from all interfaces before deleting`);
    flowOf(s).monitors.delete(n!);
    flowOf(s).caches.delete(n!);
  } },
  { syntax: 'record <name>', modes: MONITOR, help: 'The record to use', run: (s, [n]) => {
    if (!flowOf(s).records.has(n!)) throw new Error(`Flow Monitor: failed to add record to monitor: Record ${n} does not exist`);
    monitor(s).record = n;
    flowOf(s).caches.delete(monitor(s).name);
  } },
  { syntax: 'record netflow ipv4 original-input', modes: MONITOR, help: 'The seven fields of classic NetFlow', run: (s) => void (monitor(s).record = 'netflow ipv4 original-input') },
  { syntax: 'record netflow-original', modes: MONITOR, help: 'The seven fields of classic NetFlow', run: (s) => void (monitor(s).record = 'netflow-original') },
  { syntax: 'no record', modes: MONITOR, help: 'No record', run: (s) => void (monitor(s).record = undefined) },
  { syntax: 'exporter <name>', modes: MONITOR, help: 'Send finished flows there', run: (s, [n]) => {
    if (!flowOf(s).exporters.has(n!)) throw new Error(`Flow Monitor: Exporter ${n} does not exist`);
    if (!monitor(s).exporters.includes(n!)) monitor(s).exporters.push(n!);
  } },
  { syntax: 'no exporter <name>', modes: MONITOR, help: 'Do not send there', run: (s, [n]) => void (monitor(s).exporters = monitor(s).exporters.filter((x) => x !== n)) },
  { syntax: 'cache timeout active <1-604800>', modes: MONITOR, help: 'Seconds after which a long flow is exported', run: (s, [n]) => void (monitor(s).active = int(n, 1, 604800)) },
  { syntax: 'cache timeout inactive <1-604800>', modes: MONITOR, help: 'Seconds of silence that end a flow', run: (s, [n]) => void (monitor(s).inactive = int(n, 1, 604800)) },
  { syntax: 'cache entries <16-1048576>', modes: MONITOR, help: 'Size of the cache', run: (s, [n]) => void (monitor(s).entries = int(n, 16, 1048576)) },
  { syntax: 'description <text...>', modes: FLOW_MODES, help: 'A note', run: (s, [t]) => {
    const x = s.mode === 'config-flow-record' ? record(s) : s.mode === 'config-flow-exporter' ? exporter(s) : monitor(s);
    x.description = t;
  } },
  ...['show ip cache flow', 'show ip cache verbose flow', 'show ip flow cache'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Flows in the cache', run: showClassic })),
  { syntax: 'show ip flow export', modes: EXEC, help: 'What was sent to collectors', run: (s) => {
    const n = flowOf(s);
    if (!n.targets.length) return 'Flow export is disabled';
    return [`Flow export v${n.version} is enabled for main cache`, `  Export source and destination details :`, `  VRF ID : Default`, ...n.targets.map((t, k) => `    Destination(${k + 1})  ${t.address} (${t.port})`), ...(n.source ? [`    Source(1)       ${s.device.iface(n.source).ip?.address ?? n.source} (${n.source})`] : []), `  Version ${n.version} flow records`, `  ${n.stats.exported} flows exported in ${n.stats.datagrams} udp datagrams`, `  ${n.stats.failed} flows failed due to lack of export packet`].join('\n');
  } },
  { syntax: 'show ip flow interface', modes: EXEC, help: 'Interfaces that count flows', run: (s) => s.device.interfaces.filter((i) => i.netflow?.ingress || i.netflow?.egress).flatMap((i) => [i.name, ...(i.netflow!.ingress ? ['  ip flow ingress'] : []), ...(i.netflow!.egress ? ['  ip flow egress'] : [])]).join('\n') },
  { syntax: 'show ip flow top-talkers', modes: EXEC, help: 'The busiest flows', run: (s) => {
    const n = flowOf(s);
    if (!n.top?.count || !n.top.sortBy) return '% Top talkers not configured';
    const by = n.top.sortBy;
    const all = [...(n.caches.get(CLASSIC)?.values() ?? [])];
    const list = [...all].sort((a, b) => b[by] - a[by]).slice(0, n.top.count);
    return ['', `SrcIf         SrcIPaddress    DstIf         DstIPaddress    Pr SrcP DstP ${by === 'bytes' ? 'Bytes' : ' Pkts'}`, ...classicRows(list, by === 'bytes'), `${list.length} of ${n.top.count} top talkers shown. ${all.length} flows processed.`].join('\n');
  } },
  { syntax: 'clear ip flow stats', modes: ['privileged'], help: 'Empty the cache', run: (s) => flowOf(s).flush(CLASSIC) },
  { syntax: 'show flow record', modes: EXEC, help: 'Flow records', run: (s) => [...flowOf(s).records.values()].map((r) => [`flow record ${r.name}:`, `  Description:        ${r.description ?? 'User defined'}`, `  No. of users:       ${[...flowOf(s).monitors.values()].filter((m) => m.record === r.name).length}`, '  Fields:', ...r.match.map((x) => `    match ${x}`), ...r.collect.map((x) => `    collect ${x}`)].join('\n')).join('\n\n') },
  { syntax: 'show flow exporter', modes: EXEC, help: 'Flow exporters', run: (s) => [...flowOf(s).exporters.values()].map((e) => [`Flow Exporter ${e.name}:`, `  Description:              ${e.description ?? 'User defined'}`, `  Export protocol:          ${e.protocol === 'ipfix' ? 'IPFIX (Version 10)' : e.protocol === 'netflow-v5' ? 'NetFlow Version 5' : 'NetFlow Version 9'}`, '  Transport Configuration:', `    Destination IP address: ${e.destination ?? 'not set'}`, ...(e.source ? [`    Source Interface:       ${e.source}`] : []), '    Transport Protocol:     UDP', `    Destination Port:       ${e.port}`].join('\n')).join('\n\n') },
  { syntax: 'show flow exporter statistics', modes: EXEC, help: 'What the exporters sent', run: (s) => [...flowOf(s).exporters.values()].map((e) => `Flow Exporter ${e.name}:\n  Packet send statistics:\n    Successfully sent:         ${e.packets}\n  Client send statistics:\n    Records sent: ${e.sent}`).join('\n\n') },
  { syntax: 'show flow monitor', modes: EXEC, help: 'Flow monitors', run: (s) => [...flowOf(s).monitors.values()].map((m) => [`Flow Monitor ${m.name}:`, `  Description:       ${m.description ?? 'User defined'}`, `  Flow Record:       ${m.record ?? 'not configured'}`, ...m.exporters.map((e) => `  Flow Exporter:     ${e}`), '  Cache:', '    Type:                 normal', `    Status:               ${s.device.interfaces.some((i) => i.netflow?.input?.includes(m.name) || i.netflow?.output?.includes(m.name)) ? 'allocated' : 'not allocated'}`, `    Size:                 ${m.entries} entries`, `    Inactive Timeout:     ${m.inactive} secs`, `    Active Timeout:       ${m.active} secs`].join('\n')).join('\n\n') },
  { syntax: 'show flow monitor <name> cache', modes: EXEC, help: 'Flows a monitor holds', run: (s, [n]) => showMonitorCache(s, n!) },
  { syntax: 'show flow interface', modes: EXEC, help: 'Interfaces with a monitor', run: (s) => s.device.interfaces.flatMap((i) => (['input', 'output'] as const).flatMap((d) => (i.netflow?.[d] ?? []).map((m) => `Interface ${i.name}\n  FNF:  monitor:          ${m}\n        direction:        ${d === 'input' ? 'Input' : 'Output'}\n        traffic(ip):      on`))).join('\n') },
  { syntax: 'clear flow monitor <name> cache', modes: ['privileged'], help: 'Send its flows out and empty it', run: (s, [n]) => flowOf(s).flush(n!) },
];

// ---------------------------------------------------------------- control plane policing

const CONTROL: Command[] = [
  { syntax: 'control-plane', modes: ['config', ...CP], help: 'Policy for packets to the device itself', run: (s) => {
    requireL3(s);
    s.mode = 'config-cp';
  } },
  { syntax: 'control-plane host', modes: ['config', ...CP], help: 'Policy for packets to the device itself', run: (s) => {
    requireL3(s);
    s.mode = 'config-cp';
  } },
  { syntax: 'service-policy input <name>', modes: CP, help: 'Limit what reaches the processor (CoPP)', run: (s, [n]) => {
    const d = requireL3(s);
    const pm = d.qos.policyMaps.get(n!);
    if (!pm) throw new Error(`policy map ${n} not configured`);
    const err = d.qos.admission(pm, d.controlPlane, 'input', 1_000_000);
    if (err) throw new Error(err);
    d.controlPlane.servicePolicy!.input = n;
  } },
  { syntax: 'no service-policy input <name>', modes: CP, help: 'No limit', run: (s) => void (requireL3(s).controlPlane.servicePolicy!.input = undefined) },
  ...['show policy-map control-plane', 'show policy-map control-plane input'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'What the control plane policy did', run: (s) => showPolicyMapInterface(requireL3(s).qos, [requireL3(s).controlPlane], () => 1_000_000) })),
  { syntax: 'show control-plane host open-ports', modes: EXEC, help: 'Ports the device listens on', run: (s) => {
    const d = requireL3(s);
    const tcp = [...d.mgmt.listeningPorts(), ...(d.http.server ? [80] : []), ...(d.http.secure ? [443] : []), ...(d.bgp ? [179] : [])];
    const udp: [number, string][] = [...(d.dhcpServer.pools.size ? [[67, 'DHCPD Receive'] as [number, string]] : []), ...(d.ntp.configured ? [[123, 'NTP'] as [number, string]] : []), ...(d.snmp.communities?.size ? [[161, 'IP SNMP'] as [number, string]] : []), ...(d.slaResponder ? [[1967, 'IP SLA'] as [number, string]] : [])];
    const names: Record<number, string> = { 22: 'SSH-Server', 23: 'Telnet', 80: 'HTTP CORE', 443: 'HTTP CORE', 179: 'BGP' };
    const row = (proto: string, port: number, what: string, state: string) => ` ${proto}${`*:${port}`.padStart(27)}${'*:0'.padStart(22)}${what.padStart(20)}   ${state}`;
    return ['Active internet connections (servers and established)', 'Prot               Local Address             Foreign Address                  Service    State', ...tcp.map((p) => row('tcp', p, names[p] ?? '', 'LISTEN')), ...udp.map(([p, n]) => row('udp', p, n, 'LISTEN'))].join('\n');
  } },
];

// ---------------------------------------------------------------- packet capture on the box

const captures = (s: Session) => requireIos(s).captures;
function capture(s: Session, name: string): EmbeddedCapture {
  const { list } = captures(s);
  let c = list.get(name);
  if (!c) list.set(name, (c = { name, interfaces: [], test: () => true, size: 10, circular: false, active: false, bytes: 0, frames: [] }));
  return c;
}
const known = (s: Session, name: string): EmbeddedCapture => {
  const c = captures(s).list.get(name);
  if (!c) throw new Error(`Capture ${name} does not exist`);
  return c;
};

function setCapture(s: Session, name: string, rest: string): string | void {
  const w = words(rest);
  const c = w[0] && (abbrev(w[0], 'start') || abbrev(w[0], 'stop')) ? known(s, name) : capture(s, name);
  if (abbrev(w[0], 'start') && w[0]!.length > 2) {
    if (!c.interfaces.length) throw new Error('Unable to activate Capture: no attachment point (interface) specified');
    Object.assign(c, { active: true, startedAt: now(s), frames: [], bytes: 0 });
    requireIos(s).watchFrames();
    return `Started capture point : ${name}`;
  }
  if (abbrev(w[0], 'stop') && w[0]!.length > 2) {
    c.active = false;
    requireIos(s).watchFrames();
    return `Stopped capture point : ${name}`;
  }
  if (c.active) throw new Error('Capture is active, stop it before making changes');
  if (abbrev(w[0], 'clear')) return void Object.assign(c, { frames: [], bytes: 0 });
  if (abbrev(w[0], 'interface')) {
    const last = w.at(-1)!.toLowerCase();
    const direction = must((['in', 'out', 'both'] as const).find((x) => x === last));
    const i = s.device.iface(w.slice(1, -1).join(' '));
    c.interfaces = [...c.interfaces.filter((x) => x.name !== i.name), { name: i.name, direction }];
    return;
  }
  if (abbrev(w[0], 'buffer')) {
    for (let k = 1; k < w.length; k++) {
      if (abbrev(w[k], 'circular')) c.circular = true;
      else if (abbrev(w[k], 'size')) c.size = int(w[++k], 1, 100);
      else throw wrong(w[k]);
    }
    return;
  }
  if (abbrev(w[0], 'limit')) {
    c.limit ??= {};
    for (let k = 1; k < w.length; k++) {
      if (abbrev(w[k], 'duration')) c.limit.duration = int(w[++k], 1, 1_000_000);
      else if (abbrev(w[k], 'packets')) c.limit.packets = int(w[++k], 1, 100_000);
      else throw wrong(w[k]);
    }
    return;
  }
  if (abbrev(w[0], 'access-list')) {
    const d = requireL3(s);
    const acl = must(w[1]);
    if (!d.acls.has(acl)) throw new Error(`Access-list ${acl} does not exist`);
    c.match = `access-list ${acl}`;
    c.test = (f) => {
      const p = ipOf(f.payload);
      const list = d.acls.get(acl);
      return p !== undefined && isIpPacket(p) && list !== undefined && evaluateAcl(list, p) === 'permit';
    };
    return;
  }
  if (abbrev(w[0], 'match')) {
    const m = w.slice(1).map((x) => x.toLowerCase());
    if (m[0] === 'any') return void Object.assign(c, { match: 'match any', test: () => true });
    if (!abbrev(m[0], 'ipv4')) throw wrong(m[0]);
    const proto = ['tcp', 'udp', 'icmp'].find((x) => x === m[1]) ?? (m[1] === 'protocol' ? m[2] : undefined);
    const ends = m.slice(proto === undefined ? 1 : m[1] === 'protocol' ? 3 : 2);
    const terms: string[] = [];
    const side = (field: 'src' | 'dst') => {
      let a = ends.shift();
      if (a === undefined) throw new Error('Incomplete command.');
      if (a === 'host') a = ends.shift();
      if (a !== 'any') terms.push(`ip.${field} == ${/\//.test(a!) ? a : ip(a)}`);
      if (ends[0] === 'eq') (ends.shift(), terms.push(`${proto}.port == ${int(ends.shift(), 1, 65535)}`));
    };
    side('src');
    side('dst');
    if (ends.length) throw wrong(ends[0]);
    const text = [proto ?? 'ip', ...terms].join(' && ');
    c.test = compileFilter(text);
    c.match = w.join(' ');
    return;
  }
  if (abbrev(w[0], 'export')) {
    const file = must(w[1]).replace(/^flash:\/?/, '');
    // The file holds what the capture holds, as text.
    requireIos(s).flash.set(file, briefBuffer(c));
    return 'Exported Successfully';
  }
  throw wrong(w[0]);
}

const CAPTURE: Command[] = [
  { syntax: 'monitor capture <name> <what...>', modes: ['privileged'], help: 'interface <if> in|out|both | match ipv4 any any | buffer size <MB> | limit | start | stop | clear | export flash:<file>', choices: ['interface', 'match', 'access-list', 'buffer', 'limit', 'start', 'stop', 'clear', 'export'], run: (s, [n, rest]) => setCapture(s, n!, rest!) },
  { syntax: 'no monitor capture <name>', modes: ['privileged'], help: 'Remove a capture', run: (s, [n]) => void captures(s).list.delete(n!) },
  { syntax: 'show monitor capture', modes: EXEC, help: 'Packet captures', run: (s) => [...captures(s).list.keys()].map((n) => showCapture(s, n)).join('\n') },
  { syntax: 'show monitor capture <name>', modes: EXEC, help: 'One packet capture', run: (s, [n]) => showCapture(s, n!) },
  ...['show monitor capture <name> buffer', 'show monitor capture <name> buffer brief'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Captured packets, one line each', run: (s, [n]) => briefBuffer(known(s, n!)) })),
  { syntax: 'show monitor capture <name> buffer detailed', modes: EXEC, help: 'Captured packets, field by field', run: (s, [n]) => known(s, n!).frames.slice(-50).map((f) => [`Packet ${f.no}: ${summarize(f.frame).info}`, ...dissect(f.frame).flatMap((l) => [`  ${l.title}`, ...l.fields.map(([k, v]) => `    ${k}: ${v}`)])].join('\n')).join('\n\n') },
];

function showCapture(s: Session, name: string): string {
  const c = known(s, name);
  return [`Status Information for Capture ${c.name}`, '  Target Type:', ...(c.interfaces.length ? c.interfaces.map((i) => `   Interface: ${i.name}, Direction: ${i.direction}`) : ['   Interface: none']), `   Status : ${c.active ? 'Active' : 'Inactive'}`, '  Filter Details:', `    ${c.match ?? 'Capture all packets'}`, '  Buffer Details:', `   Buffer Type: ${c.circular ? 'CIRCULAR' : 'LINEAR (default)'}`, `   Buffer Size (in MB): ${c.size}`, '  Limit Details:', `   Number of Packets to capture: ${c.limit?.packets ?? '0 (no limit)'}`, `   Packet Capture duration: ${c.limit?.duration ?? '0 (no limit)'}`, `   Packets captured: ${c.frames.length}`].join('\n');
}

// ---------------------------------------------------------------- EEM and kron

const auto = (s: Session) => requireIos(s).automation;
const applet = (s: Session): Applet => must(auto(s).applets.get(s.currentName ?? ''));

const quoted = (t: string): string => t.replace(/^"(.*)"$/, '$1');

/** The words after `event`. */
function parseEvent(s: Session, text: string): EemEvent {
  const m = /^(\S+)\s*(.*)$/.exec(text.trim())!;
  const [, kind = '', rest = ''] = m;
  if (abbrev(kind, 'syslog') && kind.length > 1) return { kind: 'syslog', pattern: quoted(must(/pattern\s+("[^"]*"|\S+)/.exec(rest)?.[1])) };
  if (abbrev(kind, 'none')) return { kind: 'none' };
  if (abbrev(kind, 'track') && kind.length > 1) {
    const t = /^(\d+)(?:\s+state\s+(up|down|any))?$/.exec(rest);
    if (!t) throw wrong(rest);
    requireL3(s);
    return { kind: 'track', id: int(t[1], 1, 1000), state: (t[2] ?? 'any') as 'any' };
  }
  if (abbrev(kind, 'cli')) {
    return { kind: 'cli', pattern: quoted(must(/pattern\s+("[^"]*"|\S+)/.exec(rest)?.[1])), sync: /\bsync\s+yes\b/.test(rest), skip: /\bskip\s+yes\b/.test(rest) };
  }
  if (abbrev(kind, 'timer') && kind.length > 1) {
    const t = /^(watchdog|countdown)\s+(?:name\s+\S+\s+)?time\s+(\d+)/.exec(rest);
    if (t) return { kind: t[1] as 'watchdog', seconds: int(t[2], 1, 4_294_967) };
    const c = /^cron\s+(?:name\s+\S+\s+)?cron-entry\s+"([^"]*)"/.exec(rest);
    if (!c) throw wrong(rest);
    if (c[1]!.trim().split(/\s+/).length !== 5) throw new Error('Invalid cron entry: five fields are needed (minute hour day month weekday)');
    return { kind: 'cron', entry: c[1]! };
  }
  throw wrong(kind);
}

const DEFAULT_EVERY = 86_400_000;

/** `in 1:30`, `in 2:01:30`, `at 3:00`, each with `oneshot` or `recurring`. */
function parseKron(s: Session, text: string): { next: number; every?: number; recurring: boolean; when: string } {
  const w = words(text.toLowerCase());
  const user = w.indexOf('user');
  if (user >= 0) w.splice(user, 2);
  const recurring = abbrev(w.at(-1), 'recurring');
  if (!recurring && !abbrev(w.at(-1), 'oneshot')) throw new Error('Incomplete command.');
  const parts = must(w[1]).split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) throw wrong(w[1]);
  if (w[0] === 'in') {
    const [m = 0, h = 0, d = 0] = [...parts].reverse();
    const ms = (d * 1440 + h * 60 + m) * 60_000;
    if (!ms) throw wrong(w[1]);
    return { next: now(s) + ms, every: ms, recurring, when: `in ${w[1]} ${recurring ? 'recurring' : 'oneshot'}` };
  }
  if (w[0] !== 'at') throw wrong(w[0]);
  const [h = 0, m = 0] = parts;
  if (h > 23 || m > 59) throw wrong(w[1]);
  const { ntp } = requireIos(s);
  const local = ntp.time + ntp.zoneOffsetMs;
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const day = days.findIndex((x) => w[2]?.startsWith(x));
  const today = Math.floor(local / DEFAULT_EVERY) * DEFAULT_EVERY + (h * 60 + m) * 60_000;
  let wait = today - local;
  if (day >= 0) wait += ((day - new Date(local).getUTCDay() + 7) % 7) * DEFAULT_EVERY;
  const every = day >= 0 ? 7 * DEFAULT_EVERY : DEFAULT_EVERY;
  if (wait <= 0) wait += every;
  return { next: now(s) + wait, every, recurring, when: `at ${w[1]}${day >= 0 ? ` ${w[2]}` : ''} ${recurring ? 'recurring' : 'oneshot'}` };
}

const AUTOMATION: Command[] = [
  { syntax: 'event manager applet <name>', modes: ['config', ...APPLET], help: 'Actions the device takes by itself (EEM)', run: (s, [n]) => {
    const { applets } = auto(s);
    if (!applets.has(n!)) applets.set(n!, { name: n!, actions: new Map(), since: now(s) });
    enter(s, 'config-applet', n!);
  } },
  { syntax: 'event manager applet <name> authorization bypass', modes: ['config', ...APPLET], help: 'Do not ask AAA about its commands', run: (s, [n]) => s.execute(`event manager applet ${n}`) },
  { syntax: 'no event manager applet <name>', modes: ['config'], help: 'Remove an applet', run: (s, [n]) => void auto(s).applets.delete(n!) },
  { syntax: 'event manager environment <name> <value...>', modes: ['config'], help: 'A variable for applets', run: (s, [n, v]) => void auto(s).environment.set(n!, v!) },
  { syntax: 'no event manager environment <name>', modes: ['config'], help: 'Remove a variable', run: (s, [n]) => void auto(s).environment.delete(n!) },
  { syntax: 'event <what...>', modes: APPLET, help: 'syslog pattern "..." | track <n> state down | timer watchdog time <s> | timer cron cron-entry "..." | cli pattern "..." sync yes | none', choices: ['syslog', 'track', 'timer', 'cli', 'none'], run: (s, [t]) => {
    const a = applet(s);
    a.event = parseEvent(s, t!);
    a.eventLine = t;
    a.since = now(s);
    a.lastRun = undefined;
  } },
  { syntax: 'no event', modes: APPLET, help: 'No event', run: (s) => void Object.assign(applet(s), { event: undefined, eventLine: undefined }) },
  { syntax: 'no event <what...>', modes: APPLET, help: 'No event', run: (s) => void Object.assign(applet(s), { event: undefined, eventLine: undefined }) },
  { syntax: 'action <label> <what...>', modes: APPLET, help: 'syslog msg "..." | cli command "..." | set | if | else | end | regexp | puts | mail | reload | exit', choices: ACTIONS, run: (s, [l, t]) => {
    const verb = words(t)[0]!;
    const hit = ACTIONS.find((x) => x === verb) ?? ACTIONS.find((x) => abbrev(verb, x) && verb.length > 2);
    if (!hit) throw wrong(verb);
    applet(s).actions.set(l!, `${hit}${t!.trim().slice(verb.length)}`);
  } },
  { syntax: 'no action <label>', modes: APPLET, help: 'Remove an action', run: (s, [l]) => void applet(s).actions.delete(l!) },
  { syntax: 'no action <label> <what...>', modes: APPLET, help: 'Remove an action', run: (s, [l]) => void applet(s).actions.delete(l!) },
  { syntax: 'description <text...>', modes: APPLET, help: 'A note', run: (s, [t]) => void (applet(s).description = t) },
  { syntax: 'event manager run <name>', modes: ['privileged'], help: 'Run an applet now (event none)', run: (s, [n]) => {
    const a = auto(s).applets.get(n!);
    if (!a) throw new Error(`Embedded Event Manager configuration: policy ${n} not found`);
    if (a.event?.kind !== 'none') throw new Error(`EEM policy ${n} not registered with event none Event Detector`);
    auto(s).run(a, { _event_type_string: 'none' });
  } },
  { syntax: 'show event manager policy registered', modes: EXEC, help: 'Applets', run: (s) => ['No.  Class     Type    Event Type          Trap  Time Registered           Name', ...[...auto(s).applets.values()].filter((a) => a.event).map((a, k) => [`${String(k + 1).padEnd(5)}applet    user    ${a.event!.kind.padEnd(20)}Off   ${requireIos(s).ntp.format(requireIos(s).ntp.time - (now(s) - a.since)).slice(0, 24).padEnd(26)}${a.name}`, ` ${a.eventLine}`, ' maxrun 20.000', ...[...a.actions].map(([l, t]) => ` action ${l} ${t}`)].join('\n'))].join('\n') },
  { syntax: 'show event manager history events', modes: EXEC, help: 'Applets that ran', run: (s) => ['No.  Job Id Proc Status  Time of Event            Event Type        Name', ...auto(s).history.map((h, k) => `${String(k + 1).padEnd(5)}${String(k + 1).padEnd(7)}Actv success ${new Date(h.at).toUTCString().slice(0, 25).padEnd(25)}${h.event.padEnd(18)}applet: ${h.name}`)].join('\n') },
  { syntax: 'show event manager environment', modes: EXEC, help: 'Variables', run: (s) => ['No.  Name                          Value', ...[...auto(s).environment].map(([n, v], k) => `${String(k + 1).padEnd(5)}${n.padEnd(30)}${v}`)].join('\n') },
  { syntax: 'kron policy-list <name>', modes: ['config', ...KRON_LIST, ...KRON_OCC], help: 'Commands to run on a schedule', run: (s, [n]) => {
    if (!auto(s).policyLists.has(n!)) auto(s).policyLists.set(n!, []);
    enter(s, 'config-kron-policy', n!);
  } },
  { syntax: 'no kron policy-list <name>', modes: ['config'], help: 'Remove it', run: (s, [n]) => void auto(s).policyLists.delete(n!) },
  { syntax: 'cli <command...>', modes: KRON_LIST, help: 'An EXEC command', run: (s, [c]) => void must(auto(s).policyLists.get(s.currentName ?? '')).push(c!) },
  { syntax: 'no cli <command...>', modes: KRON_LIST, help: 'Remove a command', run: (s, [c]) => {
    const l = must(auto(s).policyLists.get(s.currentName ?? ''));
    const k = l.indexOf(c!);
    if (k >= 0) l.splice(k, 1);
  } },
  { syntax: 'kron occurrence <name> <when...>', modes: ['config', ...KRON_LIST, ...KRON_OCC], help: 'in <hh:mm> | at <hh:mm> [day], then oneshot | recurring', choices: ['in', 'at'], run: (s, [n, t]) => {
    const had = auto(s).occurrences.get(n!);
    auto(s).occurrences.set(n!, { name: n!, ...parseKron(s, t!), lists: had?.lists ?? [], runs: had?.runs ?? 0 });
    enter(s, 'config-kron-occurrence', n!);
  } },
  { syntax: 'no kron occurrence <name>', modes: ['config'], help: 'Remove it', run: (s, [n]) => void auto(s).occurrences.delete(n!) },
  { syntax: 'policy-list <name>', modes: KRON_OCC, help: 'The commands to run', run: (s, [n]) => {
    const o = must(auto(s).occurrences.get(s.currentName ?? ''));
    if (!o.lists.includes(n!)) o.lists.push(n!);
  } },
  { syntax: 'show kron schedule', modes: EXEC, help: 'When jobs run next', run: (s) => ['Kron Occurrence Schedule', ...[...auto(s).occurrences.values()].map((o) => {
    const m = Math.max(0, Math.ceil((o.next - now(s)) / 60_000));
    return `${o.name} inactive, will run ${o.recurring ? 'again ' : 'once '}in ${Math.floor(m / 1440)} days ${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`;
  })].join('\n') },
];

export const OBSERVE_COMMANDS: Command[] = [...BFD, ...NETFLOW, ...CONTROL, ...CAPTURE, ...AUTOMATION];

/** Lines of one interface. */
export function observeInterfaceConfig(i: Interface): string[] {
  const f = i.netflow;
  return [
    ...(f?.ingress ? [' ip flow ingress'] : []),
    ...(f?.egress ? [' ip flow egress'] : []),
    ...(f?.input ?? []).map((m) => ` ip flow monitor ${m} input`),
    ...(f?.output ?? []).map((m) => ` ip flow monitor ${m} output`),
    ...(i.bfd ? [` bfd interval ${i.bfd.interval} min_rx ${i.bfd.minRx} multiplier ${i.bfd.multiplier}`] : []),
    ...(i.ospfBfd === undefined ? [] : [i.ospfBfd ? ' ip ospf bfd' : ' ip ospf bfd disable']),
  ];
}

/** Global lines that come after routes and policies. */
export function observeConfig(d: L3Device): string[] {
  const cp = d.controlPlane.servicePolicy?.input;
  return [
    ...d.staticBfd.map((x) => `ip route static bfd ${x.iface} ${x.address}`),
    ...(cp !== undefined ? ['control-plane', ` service-policy input ${cp}`, '!'] : []),
    ...d.automation.config(),
  ];
}
