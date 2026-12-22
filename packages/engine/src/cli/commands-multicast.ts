import { isValidIp, maskToPrefix, networkAddress, prefixToMask, type Ipv4Address } from '../core/addressing';
import { shortName, type Interface } from '../devices/device';
import { L3Device } from '../devices/l3-device';
import { Switch } from '../devices/switch';
import { checkGroup, isGroup } from '../services/igmp';
import { HELLO_HOLD_MS, MEMBER_MS, type MrouteEntry, type Multicast, type PimMode, type StaticMroute } from '../services/multicast';
import { SNOOP_AGE_MS } from '../switching/igmp-snooping';
import { EXEC, IF_MODES, abbrev, iface, int, requireL3, requireSwitch, wrong, type Command, type Mode, type Session } from './common';

/** Multicast: PIM and IGMP on routers and Layer 3 switches, IGMP snooping on switches. */

const CONFIG: Mode[] = ['config'];
const mc = (s: Session): Multicast => requireL3(s).multicast;
const ip = (text: string | undefined): Ipv4Address => {
  if (!isValidIp(text ?? '')) throw wrong(text);
  return text!;
};
const known = (s: Session, name: string): Interface => {
  const i = requireL3(s).findIface(name);
  if (!i) throw wrong(name);
  return i;
};
const hms = (ms: number): string => {
  const t = Math.max(0, Math.floor(ms / 1000));
  if (t >= 86_400) return `${Math.floor(t / 86_400)}d${String(Math.floor((t % 86_400) / 3600)).padStart(2, '0')}h`;
  return [t / 3600, (t / 60) % 60, t % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
};
const clock = (d: L3Device): number => d.network?.scheduler.now ?? 0;

function setMode(s: Session, mode: PimMode): string | void {
  const i = iface(s);
  i.pim = { ...i.pim, mode };
  mc(s).update();
  if (!mc(s).enabled) return 'WARNING: "ip multicast-routing" is not configured,\n         IP Multicast packets will not be forwarded.';
}
const pim = (s: Session): NonNullable<Interface['pim']> => {
  const i = iface(s);
  if (!i.pim) throw new Error('Enable PIM on the interface first (ip pim sparse-mode)');
  return i.pim;
};
/** Changes a setting and lets the trees follow. */
const after = (s: Session, run: () => void): void => {
  run();
  mc(s).update();
};

function mroute(s: Session, network: string, mask: string, to: string, distance?: string): StaticMroute {
  const prefix = maskToPrefix(ip(mask));
  if (networkAddress(ip(network), prefix) !== network) throw new Error('Inconsistent address and mask');
  return { network, prefix, ...(isValidIp(to) ? { neighbor: to } : { iface: known(s, to).name }), distance: distance === undefined ? 0 : int(distance, 0, 255) };
}

// ---------------------------------------------------------------- show

const modeName = (m: PimMode | undefined) => (m === 'dense' ? 'Dense' : 'Sparse');

function showMroute(d: L3Device, group?: string): string {
  const m = d.multicast;
  if (!m.enabled) return 'IP Multicast Forwarding is not enabled.';
  const now = clock(d);
  const head = [
    'IP Multicast Routing Table',
    'Flags: D - Dense, S - Sparse, s - SSM Group, C - Connected,',
    '       L - Local, P - Pruned, F - Register flag, T - SPT-bit set,',
    '       J - Join SPT',
    ' Timers: Uptime/Expires',
    ' Interface state: Interface, Forward/Mode, Uptime/Expires',
    '',
  ];
  const all = [...m.entries.values()].filter((e) => group === undefined || e.group === group);
  all.sort((a, b) => (a.group === b.group ? (a.source ?? '').localeCompare(b.source ?? '') : a.group.localeCompare(b.group, undefined, { numeric: true })));
  const text = all.flatMap((e) => {
    const rp = m.rp(e.group);
    const towards = e.source ?? rp;
    const self = towards !== undefined && d.answersTo(towards);
    const back = towards === undefined || self ? undefined : m.rpf(towards);
    const won = back && e.asserts.get(back.iface);
    const nbr = back ? (won && !won.mine ? won.winner : back.connected && e.source !== undefined ? '0.0.0.0' : back.neighbor) : '0.0.0.0';
    const left = e.lastData === undefined ? MEMBER_MS : MEMBER_MS + 30_000 - (now - e.lastData);
    const out = [...m.outgoing(e)];
    return [
      `(${e.source ?? '*'}, ${e.group}), ${hms(now - e.since)}/${e.source === undefined && out.length ? 'stopped' : hms(left)}${e.source === undefined && !e.dense ? `, RP ${rp ?? '0.0.0.0'}` : ''}, flags: ${m.flags(e)}`,
      `  Incoming interface: ${back?.iface.name ?? 'Null'}, RPF nbr ${nbr ?? '0.0.0.0'}${e.registering ? ', Registering' : ''}${back?.via === 'static mroute' ? ', Mroute' : ''}${won && !won.mine ? '*' : ''}`,
      `  Outgoing interface list:${out.length ? '' : ' Null'}`,
      ...out.map((i) => `    ${i.name}, Forward/${modeName(i.pim?.mode === 'sparse-dense' ? (e.dense ? 'dense' : 'sparse') : i.pim?.mode)}, ${hms(now - e.since)}/${e.dense ? 'stopped' : hms(MEMBER_MS)}${e.asserts.get(i)?.mine ? ', A' : ''}`),
      '',
    ];
  });
  return [...head, ...text].join('\n').trimEnd();
}

function showCount(d: L3Device): string {
  const m = d.multicast;
  const groups = [...new Set([...m.entries.values()].map((e) => e.group))];
  const of = (e: MrouteEntry) => `${e.packets}/0/${e.packets ? Math.round(e.bytes / e.packets) : 0}/0, Other: ${e.rpfFailed}/${e.rpfFailed}/0`;
  const lines = groups.flatMap((g) => {
    const mine = [...m.entries.values()].filter((e) => e.group === g);
    const star = mine.find((e) => e.source === undefined);
    return ['', `Group: ${g}, Source count: ${mine.filter((e) => e.source !== undefined).length}, Packets forwarded: ${mine.reduce((n, e) => n + e.packets, 0)}`, ...(star ? [`  RP-tree: Forwarding: ${of(star)}`] : []), ...mine.filter((e) => e.source !== undefined).map((e) => `  Source: ${e.source}/32, Forwarding: ${of(e)}`)];
  });
  return ['IP Multicast Statistics', `${m.entries.size} routes using ${m.entries.size * 312} bytes of memory`, `${groups.length} groups, ${(groups.length ? [...m.entries.values()].filter((e) => e.source !== undefined).length / groups.length : 0).toFixed(2)} average sources per group`, 'Forwarding Counts: Pkt Count/Pkts per second/Avg Pkt Size/Kilobits per second', 'Other counts: Total/RPF failed/Other drops(OIF-null, rate-limit etc)', ...lines].join('\n');
}

function showPimInterfaces(d: L3Device): string {
  const m = d.multicast;
  const rows = d.ownInterfaces.filter((i) => i.pim && i.ip).map((i) => `${i.ip!.address.padEnd(17)}${i.name.padEnd(25)}v2/${(i.pim!.mode === 'sparse-dense' ? 'SD' : i.pim!.mode === 'dense' ? 'D' : 'S').padEnd(5)}${String(m.neighborsOn(i).length).padEnd(7)}30     ${String(i.pim!.priority ?? 1).padEnd(11)}${i.isUp ? m.dr(i) : '0.0.0.0'}`);
  return ['Address          Interface                Ver/   Nbr    Query  DR         DR', '                                          Mode   Count  Intvl  Prior', ...rows].join('\n');
}

function showPimNeighbors(d: L3Device): string {
  const m = d.multicast;
  const now = clock(d);
  const rows = m.links.flatMap((i) => m.neighborsOn(i).map((n) => `${n.address.padEnd(18)}${i.name.padEnd(25)}${`${hms(now - n.since)}/${hms(HELLO_HOLD_MS - (now - n.last))}`.padEnd(21)}v2    ${n.priority} /${m.dr(i) === n.address ? ' DR' : ''} S P G`));
  return ['PIM Neighbor Table', 'Mode: B - Bidir Capable, DR - Designated Router, N - Default DR Priority,', '      P - Proxy Capable, S - State Refresh Capable, G - GenID Capable', 'Neighbor          Interface                Uptime/Expires       Ver   DR', 'Address                                                               Prio/Mode', ...rows].join('\n');
}

function showMapping(d: L3Device): string {
  const m = d.multicast;
  const now = clock(d);
  const self = [...m.staticRps.map((r) => r.rp), ...(m.autorp?.rps ?? []).map((r) => r.address), ...(m.bsr?.rps ?? []).map((r) => r.address)].some((a) => d.answersTo(a));
  const ranges = new Map<string, string[]>();
  for (const r of m.autorp?.rps ?? []) for (const g of r.groups) {
    const key = `${g.network}/${g.prefix}`;
    ranges.set(key, [...(ranges.get(key) ?? []), `  RP ${r.address} (?), v2v1`, `    Info source: ${m.autorp!.agent} (?), elected via Auto-RP`, `         Uptime: ${hms(now - m.autorp!.since)}, expires: 00:02:${String(Math.max(0, 59 - (Math.floor(now / 1000) % 60))).padStart(2, '0')}`]);
  }
  for (const r of m.bsr?.rps ?? []) for (const g of r.groups) {
    const key = `${g.network}/${g.prefix}`;
    ranges.set(key, [...(ranges.get(key) ?? []), `  RP ${r.address} (?), v2`, `    Info source: ${m.bsr!.address} (?), via bootstrap, priority ${r.priority}, holdtime 150`, `         Uptime: ${hms(now - m.bsr!.since)}, expires: 00:02:${String(Math.max(0, 29 - (Math.floor(now / 1000) % 30))).padStart(2, '0')}`]);
  }
  return ['PIM Group-to-RP Mappings', ...(self ? ['This system is an RP'] : []), ...(m.autorp?.mine ? ['This system is an RP-mapping agent'] : []), ...(m.bsr?.mine ? ['This system is the Bootstrap Router (v2)'] : []), '', ...[...ranges].flatMap(([g, lines]) => [`Group(s) ${g}`, ...lines]), ...m.staticRps.flatMap((r) => [...(r.acl === undefined ? ['Group(s): 224.0.0.0/4, Static'] : [`Acl: ${r.acl}, Static${r.override ? '-Override' : ''}`]), `    RP: ${r.rp} (?)`])].join('\n');
}

function showRp(d: L3Device): string {
  const m = d.multicast;
  const now = clock(d);
  const groups = [...new Set([...m.entries.values()].map((e) => e.group))].filter((g) => m.rp(g) !== undefined);
  return groups.map((g) => {
    const best = m.rpMappings(g)[0]!;
    const star = m.find(g);
    return d.answersTo(best.rp) ? `Group: ${g}, RP: ${best.rp}, next RP-reachable in 00:01:15` : `Group: ${g}, RP: ${best.rp}, ${best.how === 'bsr' ? 'v2, ' : ''}uptime ${hms(now - (star?.since ?? now))}, expires never`;
  }).join('\n');
}

function showBsr(d: L3Device): string {
  const m = d.multicast;
  const { bsr } = m;
  const own = m.rpCandidates.map((c) => `  Candidate RP: ${d.findIface(c.iface)?.ip?.address ?? '0.0.0.0'}(${c.iface}), priority ${c.priority}${c.acl ? `\n    Group acl: ${c.acl}` : ''}`);
  if (!bsr) return own.join('\n');
  return ['PIMv2 Bootstrap information', ...(bsr.mine ? ['This system is the Bootstrap Router (BSR)'] : []), `  BSR address: ${bsr.address} (?)`, `  Uptime:      ${hms(clock(d) - bsr.since)}, BSR Priority: ${bsr.priority}, Hash mask length: ${bsr.hash}`, ...(bsr.mine ? ['  Next bootstrap message in 00:00:30'] : ['  Expires:     00:02:10']), ...own].join('\n');
}

function showGroups(d: L3Device, group?: string): string {
  const now = clock(d);
  const rows: string[] = [];
  const row = (g: string, i: Interface, up: number, last: number | undefined, who: string) => rows.push(`${g.padEnd(17)}${i.name.padEnd(25)}${hms(up).padEnd(10)}${(last === undefined ? 'stopped' : hms(MEMBER_MS - last)).padEnd(10)}${who}`);
  for (const i of d.multicast.links) {
    for (const [g, m] of d.multicast.members.get(i) ?? []) if (group === undefined || g === group) row(g, i, now - m.since, now - m.last, m.reporter);
    for (const g of new Set([...(i.igmp?.joins ?? []).map((j) => j.group), ...(i.igmp?.statics ?? [])])) if ((group === undefined || g === group) && !d.multicast.members.get(i)?.has(g)) row(g, i, now, undefined, i.ip!.address);
  }
  return ['IGMP Connected Group Membership', 'Group Address    Interface                Uptime    Expires   Last Reporter   Group Accounted', ...rows].join('\n');
}

function showGroupDetail(d: L3Device): string {
  const now = clock(d);
  return d.multicast.links.flatMap((i) => [...(d.multicast.members.get(i) ?? [])].flatMap(([g, m]) => ['', `Interface:\t${i.name}`, `Group:\t\t${g}`, `Uptime:\t\t${hms(now - m.since)}`, `Group mode:\t${m.any ? 'EXCLUDE' : 'INCLUDE'} (Expires: ${hms(MEMBER_MS - (now - m.last))})`, `Last reporter:\t${m.reporter}`, m.sources.size ? 'Group source list:' : 'Source list is empty', ...[...m.sources.keys()].map((x) => `  ${x}`)])).join('\n').trimStart();
}

function showIgmpInterface(d: L3Device, only?: Interface): string {
  const m = d.multicast;
  return d.ownInterfaces.filter((i) => i.pim && i.ip && (!only || only === i)).flatMap((i) => [
    `${i.name} is ${i.isUp ? 'up' : i.adminUp ? 'down' : 'administratively down'}, line protocol is ${i.isUp ? 'up' : 'down'}`,
    `  Internet address is ${i.ip!.address}/${i.ip!.prefix}`,
    '  IGMP is enabled on interface',
    `  Current IGMP host version is ${m.igmpVersion(i)}`,
    `  Current IGMP router version is ${m.igmpVersion(i)}`,
    '  IGMP query interval is 60 seconds',
    `  Inbound IGMP access group is ${i.igmp?.accessGroup ?? 'not set'}`,
    ...(i.igmp?.limit !== undefined ? [`  Interface IGMP State Limit : ${m.members.get(i)?.size ?? 0} active out of ${i.igmp.limit} max`] : []),
    `  IGMP activity: ${m.members.get(i)?.size ?? 0} joins`,
    `  Multicast routing is ${m.enabled ? 'enabled' : 'disabled'} on interface`,
    '  Multicast TTL threshold is 0',
    `  Multicast designated router (DR) is ${m.dr(i)}${m.isDr(i) ? ' (this system)' : ''}`,
    `  IGMP querying router is ${m.querier(i)}${m.querier(i) === i.ip!.address ? ' (this system)' : ''}`,
    ...(i.igmp?.joins?.length ? ['  Multicast groups joined by this system (number of users):', ...i.igmp.joins.map((j) => `      ${j.group}(1)`)] : ['  No multicast groups joined by this system']),
  ]).join('\n');
}

function showRpf(d: L3Device, address: string): string {
  const r = d.multicast.rpf(ip(address));
  if (!r) return `RPF information for ? (${address}) failed, no route exists`;
  return [`RPF information for ? (${address})`, `  RPF interface: ${r.iface.name}`, `  RPF neighbor: ? (${r.neighbor ?? '0.0.0.0'})${r.connected ? ' - directly connected' : ''}`, `  RPF type: ${r.via === 'unicast' ? `unicast (${d.lookup(address)?.route.code ?? ''})` : 'multicast (static)'}`, '  Doing distance-preferred lookups across tables', `  RPF topology: ipv4 multicast base${r.via === 'unicast' ? ', originated from ipv4 unicast base' : ''}`].join('\n');
}

const vlanOf = (sw: Switch, text: string | undefined): number => {
  const v = int(text, 1, 4094);
  if (!sw.vlans.has(v)) throw new Error(`Vlan ${v} does not exist`);
  return v;
};

function showSnooping(sw: Switch, only?: number): string {
  const x = sw.igmpSnooping;
  const row = (k: string, v: string) => `${k.padEnd(29)}: ${v}`;
  return [
    'Global IGMP Snooping configuration:', '-------------------------------------------',
    row('IGMP snooping', x.enabled ? 'Enabled' : 'Disabled'), row('Report suppression', 'Disabled'), row('Querier', x.querier ? 'Enabled' : 'Disabled'), '',
    ...[...sw.vlans.keys()].filter((v) => only === undefined || v === only).flatMap((v) => [`Vlan ${v}:`, '--------', row('IGMP snooping', x.on(v) ? 'Enabled' : 'Disabled'), row('Multicast router learning mode', 'pim-dvmrp'), '']),
  ].join('\n').trimEnd();
}

function showSnoopedGroups(sw: Switch, only?: number): string {
  const rows = sw.igmpSnooping.list(only).map(({ vlan, group, entry }) => {
    const ports = [...new Set([...entry.ports.keys(), ...entry.statics])];
    const v = Math.max(0, ...[...entry.ports.values()].map((p) => p.version));
    return `${String(vlan).padEnd(10)}${group.padEnd(25)}${(entry.ports.size ? 'igmp' : 'user').padEnd(12)}${(v ? `v${v}` : '').padEnd(12)}${ports.map((p) => shortName(p.name)).join(', ')}`;
  });
  return ['Vlan      Group                    Type        Version     Port List', '-----------------------------------------------------------------------', ...rows].join('\n');
}

function showSnoopedRouters(sw: Switch): string {
  const x = sw.igmpSnooping;
  const rows = [...sw.vlans.keys()].flatMap((v) => {
    const ports = x.routerPorts(v);
    return ports.length ? [`${String(v).padStart(4)}    ${ports.map((p) => `${shortName(p.name)}(${x.routers.get(v)!.get(p)!.how === 'static' ? 'static' : 'dynamic'})`).join(', ')}`] : [];
  });
  return ['Vlan    ports', '----    -----', ...rows].join('\n');
}

function showSnoopedQueriers(sw: Switch): string {
  const x = sw.igmpSnooping;
  const now = clock(sw);
  const rows = [...x.heard].filter(([, h]) => now - h.last < SNOOP_AGE_MS).map(([v, h]) => `${String(v).padEnd(10)}${h.ip.padEnd(25)}v${String(h.version).padEnd(15)}${h.port ? shortName(h.port.name) : 'Switch'}`);
  return ['Vlan      IP Address               IGMP Version   Port', '-------------------------------------------------------------', ...rows].join('\n');
}

// ---------------------------------------------------------------- running-config

export function multicastConfig(d: L3Device, vrf?: string): string[] {
  const m = d.multicast;
  const v = vrf === undefined ? '' : `vrf ${vrf} `;
  const c = m.bsrCandidate;
  return [
    ...(m.enabled ? [`ip multicast-routing${vrf === undefined ? '' : ` vrf ${vrf}`}`] : []),
    ...m.staticRps.map((r) => `ip pim ${v}rp-address ${r.rp}${r.acl === undefined ? '' : ` ${r.acl}`}${r.override ? ' override' : ''}`),
    ...(c ? [`ip pim ${v}bsr-candidate ${c.iface} ${c.hash}${c.priority ? ` ${c.priority}` : ''}`] : []),
    ...m.rpCandidates.map((r) => `ip pim ${v}rp-candidate ${r.iface}${r.acl === undefined ? '' : ` group-list ${r.acl}`}${r.priority ? ` priority ${r.priority}` : ''}`),
    ...m.announces.map((r) => `ip pim ${v}send-rp-announce ${r.iface} scope ${r.scope}${r.acl === undefined ? '' : ` group-list ${r.acl}`}`),
    ...(m.discovery ? [`ip pim ${v}send-rp-discovery ${m.discovery.iface === undefined ? '' : `${m.discovery.iface} `}scope ${m.discovery.scope}`] : []),
    ...(m.autorpListener ? [`ip pim ${v}autorp listener`] : []),
    ...(m.ssm ? [`ip pim ${v}ssm ${m.ssm.acl === undefined ? 'default' : `range ${m.ssm.acl}`}`] : []),
    ...(m.sptInfinity ? [`ip pim ${v}spt-threshold infinity`] : []),
    ...m.mroutes.map((r) => `ip mroute ${v}${r.network} ${prefixToMask(r.prefix)} ${r.neighbor ?? r.iface}${r.distance ? ` ${r.distance}` : ''}`),
  ];
}

export function multicastInterfaceConfig(i: Interface): string[] {
  return [
    ...(i.pim ? [` ip pim ${i.pim.mode}-mode`, ...(i.pim.priority !== undefined ? [` ip pim dr-priority ${i.pim.priority}`] : []), ...(i.pim.passive ? [' ip pim passive'] : []), ...(i.pim.boundary !== undefined ? [` ip multicast boundary ${i.pim.boundary}`] : [])] : []),
    ...(i.igmp?.version !== undefined ? [` ip igmp version ${i.igmp.version}`] : []),
    ...(i.igmp?.accessGroup !== undefined ? [` ip igmp access-group ${i.igmp.accessGroup}`] : []),
    ...(i.igmp?.limit !== undefined ? [` ip igmp limit ${i.igmp.limit}`] : []),
    ...(i.igmp?.joins ?? []).map((j) => ` ip igmp join-group ${j.group}${j.source === undefined ? '' : ` source ${j.source}`}`),
    ...(i.igmp?.statics ?? []).map((g) => ` ip igmp static-group ${g}`),
  ];
}

// ---------------------------------------------------------------- commands

const setRp = (s: Session, address: string, acl?: string, override = false): void => after(s, () => {
  const list = mc(s).staticRps;
  const rp = ip(address);
  const at = list.findIndex((r) => r.acl === acl);
  const next = { rp, ...(acl !== undefined ? { acl } : {}), override };
  if (at >= 0) list[at] = next;
  else list.push(next);
});

function rpCandidate(s: Session, name: string, rest = ''): void {
  const i = known(s, name);
  const w = rest.split(/\s+/).filter(Boolean);
  const c: { iface: string; acl?: string; priority: number } = { iface: i.name, priority: 0 };
  for (let k = 0; k < w.length; k += 2) {
    if (w[k + 1] === undefined) throw new Error('Incomplete command.');
    if (abbrev(w[k], 'group-list')) c.acl = w[k + 1]!;
    else if (abbrev(w[k], 'priority')) c.priority = int(w[k + 1], 0, 255);
    else throw wrong(w[k]);
  }
  const list = mc(s).rpCandidates;
  const at = list.findIndex((r) => r.iface === i.name);
  if (at >= 0) list[at] = c;
  else list.push(c);
}

/** The commands with an optional form with a VRF in it are made by `vrfForms`. */
export const MULTICAST_COMMANDS: Command[] = [
  { syntax: 'ip multicast-routing', modes: CONFIG, help: 'Forward multicast', run: (s) => after(s, () => void (mc(s).enabled = true)) },
  { syntax: 'ip multicast-routing distributed', modes: CONFIG, help: 'Forward multicast (Layer 3 switches)', run: (s) => after(s, () => void (mc(s).enabled = true)) },
  { syntax: 'no ip multicast-routing', modes: CONFIG, help: 'Stop forwarding multicast', run: (s) => {
    mc(s).enabled = false;
    mc(s).clear();
  } },
  { syntax: 'ip pim rp-address <ip>', modes: CONFIG, help: 'The rendezvous point for all groups', run: (s, [a]) => setRp(s, a!) },
  { syntax: 'ip pim rp-address <ip> override', modes: CONFIG, help: 'Prefer it to what the bootstrap router says', run: (s, [a]) => setRp(s, a!, undefined, true) },
  { syntax: 'ip pim rp-address <ip> <acl>', modes: CONFIG, help: 'The rendezvous point for the groups of an access list', run: (s, [a, acl]) => setRp(s, a!, acl) },
  { syntax: 'ip pim rp-address <ip> <acl> override', modes: CONFIG, help: 'For these groups, whatever the bootstrap router says', run: (s, [a, acl]) => setRp(s, a!, acl, true) },
  { syntax: 'no ip pim rp-address <ip> <rest...>', modes: CONFIG, help: 'Remove a rendezvous point', run: (s, [a, rest]) => after(s, () => {
    const list = mc(s).staticRps;
    const acl = rest!.split(/\s+/).find((w) => !abbrev(w, 'override'));
    for (let k = list.length - 1; k >= 0; k--) if (list[k]!.rp === a && list[k]!.acl === acl) list.splice(k, 1);
  }) },
  { syntax: 'no ip pim rp-address <ip>', modes: CONFIG, help: 'Remove a rendezvous point', run: (s, [a]) => after(s, () => {
    const list = mc(s).staticRps;
    for (let k = list.length - 1; k >= 0; k--) if (list[k]!.rp === a) list.splice(k, 1);
  }) },
  { syntax: 'ip pim ssm default', modes: CONFIG, help: 'Source-specific multicast for 232.0.0.0/8', run: (s) => after(s, () => void (mc(s).ssm = {})) },
  { syntax: 'ip pim ssm range <acl>', modes: CONFIG, help: 'Source-specific multicast for the groups of an access list', run: (s, [acl]) => after(s, () => void (mc(s).ssm = { acl })) },
  ...['no ip pim ssm', 'no ip pim ssm default', 'no ip pim ssm range <acl>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'No source-specific range', run: (s) => after(s, () => void (mc(s).ssm = undefined)) })),
  { syntax: 'ip pim spt-threshold <when>', modes: CONFIG, help: 'When to leave the shared tree: 0 (first packet) or infinity (never)', choices: ['0', 'infinity'], run: (s, [w]) => after(s, () => {
    if (w !== '0' && !abbrev(w, 'infinity')) throw wrong(w);
    mc(s).sptInfinity = w !== '0';
  }) },
  { syntax: 'no ip pim spt-threshold <when>', modes: CONFIG, help: 'Leave the shared tree at the first packet', run: (s) => after(s, () => void (mc(s).sptInfinity = false)) },
  { syntax: 'no ip pim spt-threshold', modes: CONFIG, help: 'Leave the shared tree at the first packet', run: (s) => after(s, () => void (mc(s).sptInfinity = false)) },
  ...(['ip pim bsr-candidate <interface>', 'ip pim bsr-candidate <interface> <hash>', 'ip pim bsr-candidate <interface> <hash> <priority>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Offer to be the bootstrap router, which tells everybody the rendezvous points', run: (s, [i, hash, priority]) => void (mc(s).bsrCandidate = { iface: known(s, i!).name, hash: hash === undefined ? 0 : int(hash, 0, 32), priority: priority === undefined ? 0 : int(priority, 0, 255) }) })),
  ...(['ip pim send-rp-announce <interface> scope <ttl>', 'ip pim send-rp-announce <interface> scope <ttl> group-list <acl>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Auto-RP: offer to be a rendezvous point', run: (s, [i, ttl, acl]) => {
    const list = mc(s).announces;
    const iface = known(s, i!).name;
    const at = list.findIndex((r) => r.iface === iface);
    list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, { iface, scope: int(ttl, 1, 255), ...(acl === undefined ? {} : { acl }) });
  } })),
  ...(['no ip pim send-rp-announce <interface>', 'no ip pim send-rp-announce <interface> <rest...>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Auto-RP: do not offer to be a rendezvous point', run: (s, [i]) => {
    const list = mc(s).announces;
    const at = list.findIndex((r) => r.iface === known(s, i!).name);
    if (at >= 0) list.splice(at, 1);
  } })),
  { syntax: 'ip pim send-rp-discovery scope <ttl>', modes: CONFIG, help: 'Auto-RP: be the mapping agent, which tells everybody the rendezvous points', run: (s, [ttl]) => void (mc(s).discovery = { scope: int(ttl, 1, 255) }) },
  { syntax: 'ip pim send-rp-discovery <interface> scope <ttl>', modes: CONFIG, help: 'Auto-RP: be the mapping agent, with the address of this interface', run: (s, [i, ttl]) => void (mc(s).discovery = { iface: known(s, i!).name, scope: int(ttl, 1, 255) }) },
  ...(['no ip pim send-rp-discovery', 'no ip pim send-rp-discovery <rest...>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Auto-RP: do not be the mapping agent', run: (s) => void (mc(s).discovery = undefined) })),
  { syntax: 'ip pim autorp listener', modes: CONFIG, help: 'Pass Auto-RP on through sparse-mode interfaces', run: (s) => void (mc(s).autorpListener = true) },
  { syntax: 'no ip pim autorp listener', modes: CONFIG, help: 'Auto-RP only where dense mode is allowed', run: (s) => void (mc(s).autorpListener = false) },
  { syntax: 'no ip pim bsr-candidate <rest...>', modes: CONFIG, help: 'Do not offer to be the bootstrap router', run: (s) => void (mc(s).bsrCandidate = undefined) },
  { syntax: 'no ip pim bsr-candidate', modes: CONFIG, help: 'Do not offer to be the bootstrap router', run: (s) => void (mc(s).bsrCandidate = undefined) },
  { syntax: 'ip pim rp-candidate <interface>', modes: CONFIG, help: 'Offer to be a rendezvous point', run: (s, [i]) => rpCandidate(s, i!) },
  { syntax: 'ip pim rp-candidate <interface> <options...>', modes: CONFIG, help: '[group-list <acl>] [priority <0-255>], lowest first', run: (s, [i, rest]) => rpCandidate(s, i!, rest) },
  ...(['no ip pim rp-candidate <interface>', 'no ip pim rp-candidate <interface> <rest...>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Do not offer to be a rendezvous point', run: (s, [i]) => {
    const list = mc(s).rpCandidates;
    const at = list.findIndex((r) => r.iface === known(s, i!).name);
    if (at >= 0) list.splice(at, 1);
  } })),
  ...(['ip mroute <network> <mask> <next-hop>', 'ip mroute <network> <mask> <next-hop> <distance>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Where packets from these sources should come in (RPF)', run: (s, [n, m, to, dist]) => after(s, () => {
    const r = mroute(s, n!, m!, to!, dist);
    const list = mc(s).mroutes;
    const at = list.findIndex((x) => x.network === r.network && x.prefix === r.prefix && x.neighbor === r.neighbor && x.iface === r.iface);
    if (at >= 0) list[at] = r;
    else list.push(r);
  }) })),
  ...(['no ip mroute <network> <mask> <next-hop>', 'no ip mroute <network> <mask> <next-hop> <distance>'] as const).map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Remove a static RPF route', run: (s, [n, m, to]) => after(s, () => {
    const r = mroute(s, n!, m!, to!);
    const list = mc(s).mroutes;
    const at = list.findIndex((x) => x.network === r.network && x.prefix === r.prefix && x.neighbor === r.neighbor && x.iface === r.iface);
    if (at >= 0) list.splice(at, 1);
  }) })),

  // Interfaces
  ...(['sparse', 'dense', 'sparse-dense'] as const).flatMap((mode): Command[] => [
    { syntax: `ip pim ${mode}-mode`, modes: IF_MODES, help: mode === 'sparse' ? 'Send only where asked, by a rendezvous point' : mode === 'dense' ? 'Send everywhere until told to stop' : 'Sparse for groups with a rendezvous point, dense for the rest', run: (s) => setMode(s, mode) },
    { syntax: `no ip pim ${mode}-mode`, modes: IF_MODES, help: 'No PIM on the interface', run: (s) => after(s, () => void (iface(s).pim = undefined)) },
  ]),
  { syntax: 'ip pim dr-priority <n>', modes: IF_MODES, help: 'Highest becomes the designated router (default 1)', run: (s, [n]) => after(s, () => void (pim(s).priority = int(n, 0, 4_294_967_294))) },
  { syntax: 'no ip pim dr-priority', modes: IF_MODES, help: 'Priority 1', run: (s) => after(s, () => void (pim(s).priority = undefined)) },
  { syntax: 'no ip pim dr-priority <n>', modes: IF_MODES, help: 'Priority 1', run: (s) => after(s, () => void (pim(s).priority = undefined)) },
  { syntax: 'ip pim passive', modes: IF_MODES, help: 'Hosts only: no PIM neighbors here', run: (s) => {
    iface(s).pim ??= { mode: 'sparse' };
    pim(s).passive = true;
  } },
  { syntax: 'no ip pim passive', modes: IF_MODES, help: 'Meet PIM neighbors again', run: (s) => void (pim(s).passive = undefined) },
  { syntax: 'ip multicast boundary <acl>', modes: IF_MODES, help: 'Only the groups of a standard access list may pass', run: (s, [acl]) => after(s, () => void (pim(s).boundary = acl)) },
  { syntax: 'no ip multicast boundary', modes: IF_MODES, help: 'No boundary', run: (s) => after(s, () => void (pim(s).boundary = undefined)) },
  { syntax: 'no ip multicast boundary <acl>', modes: IF_MODES, help: 'No boundary', run: (s) => after(s, () => void (pim(s).boundary = undefined)) },
  { syntax: 'ip igmp version <n>', modes: IF_MODES, help: 'IGMP version: 2 (default), or 3 for source-specific groups', choices: ['2', '3'], run: (s, [n]) => {
    const v = int(n, 2, 3);
    (iface(s).igmp ??= {}).version = v === 2 ? undefined : v;
  } },
  { syntax: 'no ip igmp version', modes: IF_MODES, help: 'IGMP version 2', run: (s) => void ((iface(s).igmp ??= {}).version = undefined) },
  { syntax: 'ip igmp join-group <group>', modes: IF_MODES, help: 'The device itself joins, and answers pings to the group', run: (s, [g]) => after(s, () => requireL3(s).igmp.join(iface(s), checkGroup(g))) },
  { syntax: 'ip igmp join-group <group> source <ip>', modes: IF_MODES, help: 'Join for one sender only (IGMPv3)', run: (s, [g, src]) => after(s, () => requireL3(s).igmp.join(iface(s), checkGroup(g), ip(src))) },
  { syntax: 'no ip igmp join-group <group>', modes: IF_MODES, help: 'Leave the group', run: (s, [g]) => after(s, () => void requireL3(s).igmp.leave(iface(s), g!)) },
  { syntax: 'no ip igmp join-group <group> source <ip>', modes: IF_MODES, help: 'Leave for this sender', run: (s, [g, src]) => after(s, () => void requireL3(s).igmp.leave(iface(s), g!, src)) },
  { syntax: 'ip igmp static-group <group>', modes: IF_MODES, help: 'Always send the group here, asked or not', run: (s, [g]) => after(s, () => {
    const list = ((iface(s).igmp ??= {}).statics ??= []);
    if (!list.includes(checkGroup(g))) list.push(g!);
  }) },
  { syntax: 'no ip igmp static-group <group>', modes: IF_MODES, help: 'Remove a static group', run: (s, [g]) => after(s, () => {
    const x = iface(s).igmp;
    if (x?.statics) x.statics = x.statics.filter((y) => y !== g);
  }) },
  { syntax: 'ip igmp access-group <acl>', modes: IF_MODES, help: 'Groups hosts here may join (standard access list)', run: (s, [acl]) => void ((iface(s).igmp ??= {}).accessGroup = acl) },
  { syntax: 'no ip igmp access-group', modes: IF_MODES, help: 'Any group', run: (s) => void ((iface(s).igmp ??= {}).accessGroup = undefined) },
  { syntax: 'no ip igmp access-group <acl>', modes: IF_MODES, help: 'Any group', run: (s) => void ((iface(s).igmp ??= {}).accessGroup = undefined) },
  { syntax: 'ip igmp limit <n>', modes: IF_MODES, help: 'Most groups on the interface', run: (s, [n]) => void ((iface(s).igmp ??= {}).limit = int(n, 1, 64_000)) },
  { syntax: 'no ip igmp limit', modes: IF_MODES, help: 'No limit', run: (s) => void ((iface(s).igmp ??= {}).limit = undefined) },
  { syntax: 'no ip igmp limit <n>', modes: IF_MODES, help: 'No limit', run: (s) => void ((iface(s).igmp ??= {}).limit = undefined) },

  // Snooping
  { syntax: 'ip igmp snooping', modes: CONFIG, help: 'Send groups only to the ports that asked (on by default)', run: (s) => void (requireSwitch(s).igmpSnooping.enabled = true) },
  { syntax: 'no ip igmp snooping', modes: CONFIG, help: 'Flood every group', run: (s) => void (requireSwitch(s).igmpSnooping.enabled = false) },
  { syntax: 'ip igmp snooping vlan <id>', modes: CONFIG, help: 'Snooping in one VLAN', run: (s, [v]) => void requireSwitch(s).igmpSnooping.off.delete(vlanOf(requireSwitch(s), v)) },
  { syntax: 'no ip igmp snooping vlan <id>', modes: CONFIG, help: 'Flood groups in one VLAN', run: (s, [v]) => void requireSwitch(s).igmpSnooping.off.add(vlanOf(requireSwitch(s), v)) },
  { syntax: 'ip igmp snooping querier', modes: CONFIG, help: 'Ask the hosts where there is no multicast router (needs an address in the VLAN)', run: (s) => void (requireSwitch(s).igmpSnooping.querier = true) },
  { syntax: 'no ip igmp snooping querier', modes: CONFIG, help: 'Leave asking to the routers', run: (s) => void (requireSwitch(s).igmpSnooping.querier = false) },
  { syntax: 'ip igmp snooping vlan <id> mrouter interface <name...>', modes: CONFIG, help: 'A port with a multicast router behind it', run: (s, [v, name]) => requireSwitch(s).igmpSnooping.addRouter(vlanOf(requireSwitch(s), v), requireSwitch(s).logicalOf(requireSwitch(s).iface(name!)), 'static') },
  { syntax: 'no ip igmp snooping vlan <id> mrouter interface <name...>', modes: CONFIG, help: 'Remove a router port', run: (s, [v, name]) => void requireSwitch(s).igmpSnooping.routers.get(Number(v))?.delete(requireSwitch(s).iface(name!)) },
  { syntax: 'ip igmp snooping vlan <id> static <group> interface <name...>', modes: CONFIG, help: 'A port that always gets the group', run: (s, [v, g, name]) => void requireSwitch(s).igmpSnooping.group(vlanOf(requireSwitch(s), v), checkGroup(g)).statics.add(requireSwitch(s).logicalOf(requireSwitch(s).iface(name!))) },
  { syntax: 'no ip igmp snooping vlan <id> static <group> interface <name...>', modes: CONFIG, help: 'Remove a static member', run: (s, [v, g, name]) => void requireSwitch(s).igmpSnooping.groups.get(`${Number(v)}|${g}`)?.statics.delete(requireSwitch(s).iface(name!)) },

  // Show and clear
  { syntax: 'show ip mroute', modes: EXEC, help: 'Multicast routing table', run: (s) => showMroute(requireL3(s)) },
  { syntax: 'show ip mroute <group>', modes: EXEC, help: 'One group', run: (s, [g]) => {
    if (!isGroup(ip(g))) throw wrong(g);
    return showMroute(requireL3(s), g);
  } },
  { syntax: 'show ip mroute count', modes: EXEC, help: 'Packets per source and group', run: (s) => showCount(requireL3(s)) },
  { syntax: 'show ip pim interface', modes: EXEC, help: 'Interfaces that run PIM', run: (s) => showPimInterfaces(requireL3(s)) },
  { syntax: 'show ip pim neighbor', modes: EXEC, help: 'PIM neighbors', run: (s) => showPimNeighbors(requireL3(s)) },
  { syntax: 'show ip pim rp', modes: EXEC, help: 'Rendezvous points in use', run: (s) => showRp(requireL3(s)) },
  { syntax: 'show ip pim rp mapping', modes: EXEC, help: 'Which rendezvous point serves which groups', run: (s) => showMapping(requireL3(s)) },
  { syntax: 'show ip pim bsr-router', modes: EXEC, help: 'The bootstrap router', run: (s) => showBsr(requireL3(s)) },
  { syntax: 'show ip rpf <ip>', modes: EXEC, help: 'Where packets from an address should come in', run: (s, [a]) => showRpf(requireL3(s), a!) },
  { syntax: 'show ip igmp groups', modes: EXEC, help: 'Groups the hosts joined', run: (s) => showGroups(requireL3(s)) },
  { syntax: 'show ip igmp groups detail', modes: EXEC, help: 'With the sources they asked for', run: (s) => showGroupDetail(requireL3(s)) },
  { syntax: 'show ip igmp groups <group>', modes: EXEC, help: 'One group', run: (s, [g]) => showGroups(requireL3(s), ip(g)) },
  { syntax: 'show ip igmp interface', modes: EXEC, help: 'IGMP settings, querier and designated router', run: (s) => showIgmpInterface(requireL3(s)) },
  { syntax: 'show ip igmp interface <name...>', modes: EXEC, help: 'One interface', run: (s, [n]) => showIgmpInterface(requireL3(s), known(s, n!)) },
  { syntax: 'show ip igmp snooping', modes: EXEC, help: 'IGMP snooping settings', run: (s) => showSnooping(requireSwitch(s)) },
  { syntax: 'show ip igmp snooping vlan <id>', modes: EXEC, help: 'Settings of one VLAN', run: (s, [v]) => showSnooping(requireSwitch(s), vlanOf(requireSwitch(s), v)) },
  { syntax: 'show ip igmp snooping groups', modes: EXEC, help: 'Groups and their ports', run: (s) => showSnoopedGroups(requireSwitch(s)) },
  { syntax: 'show ip igmp snooping groups vlan <id>', modes: EXEC, help: 'Groups of one VLAN', run: (s, [v]) => showSnoopedGroups(requireSwitch(s), int(v, 1, 4094)) },
  { syntax: 'show ip igmp snooping mrouter', modes: EXEC, help: 'Ports with a multicast router', run: (s) => showSnoopedRouters(requireSwitch(s)) },
  { syntax: 'show ip igmp snooping querier', modes: EXEC, help: 'Who asks in each VLAN', run: (s) => showSnoopedQueriers(requireSwitch(s)) },
  { syntax: 'clear ip mroute <group>', modes: ['privileged'], help: '* or one group', run: (s, [g]) => {
    if (g !== '*' && !isGroup(ip(g))) throw wrong(g);
    mc(s).clear((e) => g === '*' || e.group === g);
  } },
  { syntax: 'clear ip igmp group', modes: ['privileged'], help: 'Forget the memberships until hosts report again', run: (s) => after(s, () => mc(s).members.clear()) },
];
