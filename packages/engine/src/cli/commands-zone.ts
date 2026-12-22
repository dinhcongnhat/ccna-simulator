import type { Interface } from '../devices/device';
import { Router } from '../devices/router';
import { Firewall } from '../devices/firewall';
import { CLASS_DEFAULT, INSPECT_PROTOCOLS, PARAM_DEFAULTS, SELF, type InspectClass, type InspectClassMap, type InspectMatch, type InspectParams, type InspectPolicy, type ZonePair, type ZoneSession } from '../security/zone-policy';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, requireRouter, wrong, type Command, type Mode, type Session } from './common';

/** The zone-based policy firewall of a router: zones, zone pairs, and the `type inspect` class and policy maps. */

const CMAP: Mode[] = ['config-cmap-inspect'];
const PMAP: Mode[] = ['config-pmap-inspect'];
const PMAP_C: Mode[] = ['config-pmap-c-inspect'];
const ZONE: Mode[] = ['config-sec-zone'];
const PAIR: Mode[] = ['config-sec-zone-pair'];
const PARAM: Mode[] = ['config-profile'];

function router(s: Session): Router {
  const d = requireRouter(s);
  if (d instanceof Firewall) throw new Error(INVALID);
  return d;
}
const zbf = (s: Session) => {
  const z = router(s).zones;
  z.tick();
  return z;
};
function named<T>(map: Map<string, T>, name: string | undefined, what: string): T {
  const x = map.get(name ?? '');
  if (x === undefined) throw new Error(`${what} ${name} not configured`);
  return x;
}
const cmap = (s: Session): InspectClassMap => named(zbf(s).classMaps, s.currentName, 'class-map');
const pmap = (s: Session): InspectPolicy => named(zbf(s).policies, s.currentName?.split('\n')[0], 'policy-map');
const pclass = (s: Session): InspectClass => pmap(s).classes.find((c) => c.name === s.currentName!.split('\n')[1])!;
const pair = (s: Session): ZonePair => named(zbf(s).pairs, s.currentName, 'zone-pair');
const param = (s: Session): InspectParams => named(zbf(s).params, s.currentName, 'parameter-map');

function classMap(s: Session, name: string, matchAll: boolean | undefined): void {
  const maps = zbf(s).classMaps;
  const old = maps.get(name);
  if (!old) maps.set(name, { name, matchAll: matchAll ?? true, matches: [] });
  else if (matchAll !== undefined) old.matchAll = matchAll;
  s.currentName = name;
  s.mode = 'config-cmap-inspect';
}

function matchLine(s: Session, text: string): InspectMatch {
  const [kw, a, b, ...more] = text.trim().split(/\s+/);
  if (more.length || a === undefined) throw new Error('Incomplete command.');
  if (abbrev(kw, 'protocol') && b === undefined) {
    const protocol = INSPECT_PROTOCOLS.find((x) => x === a.toLowerCase());
    if (!protocol) throw wrong(a);
    return { kind: 'protocol', protocol };
  }
  if (abbrev(kw, 'access-group')) {
    if (b !== undefined && abbrev(a, 'name')) return { kind: 'access-group', acl: b };
    if (b === undefined) return { kind: 'access-group', acl: String(int(a, 1, 2699)) };
  }
  if (abbrev(kw, 'class-map') && b === undefined) {
    named(zbf(s).classMaps, a, 'class-map');
    if (zbf(s).contains(a, s.currentName!)) throw new Error(`class-map ${a} cannot contain itself`);
    return { kind: 'class-map', name: a };
  }
  throw wrong(kw);
}
const matchText = (m: InspectMatch) => (m.kind === 'protocol' ? `protocol ${m.protocol}` : m.kind === 'class-map' ? `class-map ${m.name}` : `access-group ${/^\d+$/.test(m.acl) ? '' : 'name '}${m.acl}`);
const same = (a: InspectMatch, b: InspectMatch) => matchText(a) === matchText(b);

/** The protocols a class is about, through the class maps inside it. */
function protocolsIn(s: Session, name: string): boolean {
  return zbf(s).classMaps.get(name)?.matches.some((m) => m.kind === 'protocol' || (m.kind === 'class-map' && protocolsIn(s, m.name))) ?? false;
}

function act(s: Session, action: InspectClass['action'], { log, params }: { log?: boolean; params?: string } = {}): string | void {
  const c = pclass(s);
  if (action === 'inspect' && c.name === CLASS_DEFAULT) throw new Error('Inspect is not allowed on class-default: only drop and pass are');
  if (params !== undefined) named(zbf(s).params, params, 'parameter-map');
  c.action = action;
  c.log = log || undefined;
  c.params = params;
  if (action === 'inspect' && !protocolsIn(s, c.name)) return `% No specific protocol configured in class ${c.name} for inspection. All protocols will be inspected`;
}

/** What crossed between these zones was judged by rules that have changed. */
const forget = (s: Session, name: string) => zbf(s).clear((x) => x.pair === name);

function setPair(s: Session, name: string, from?: string, to?: string): void {
  const z = zbf(s);
  const old = z.pairs.get(name);
  if (from === undefined || to === undefined) {
    if (!old) throw new Error('Incomplete command.');
  } else if (!old) {
    for (const x of [from, to]) if (x !== SELF && !z.zones.has(x)) throw new Error(`Zone ${x} not configured`);
    if (from === to && from === SELF) throw new Error('Source and destination cannot both be self');
    const other = z.pairOf(from, to);
    if (other) throw new Error(`Zone-pair ${other.name} already exists for source ${from} and destination ${to}`);
    z.pairs.set(name, { name, source: from, destination: to });
  } else if (old.source !== from || old.destination !== to) throw new Error(`Zone-pair ${name} already exists with other zones`);
  s.currentName = name;
  s.mode = 'config-sec-zone-pair';
}

/** `parameter-map type inspect` lines: the field, the words, and the largest value. */
const PARAMS: [keyof typeof PARAM_DEFAULTS | 'sessions', string, number, string][] = [
  ['tcpIdle', 'tcp idle-time', 2_147_483, 'How long a silent TCP session lasts, in seconds'],
  ['synWait', 'tcp synwait-time', 2_147_483, 'How long a TCP session may take to open'],
  ['finWait', 'tcp finwait-time', 2_147_483, 'How long a TCP session lasts after a FIN'],
  ['udpIdle', 'udp idle-time', 2_147_483, 'How long a silent UDP session lasts'],
  ['icmpIdle', 'icmp idle-time', 2_147_483, 'How long a silent ping session lasts'],
  ['sessions', 'sessions maximum', 2_147_483_647, 'Most sessions of a class at a time'],
];

// ---------------------------------------------------------------- show

const time = (ms: number) => [ms / 3_600_000, (ms / 60_000) % 60, (ms / 1000) % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
const members = (d: Router, zone: string): Interface[] => d.interfaces.filter((i) => i.zone === zone);

function showZone(d: Router, only?: string): string {
  if (only !== undefined && only !== SELF && !d.zones.zones.has(only)) throw new Error(`Zone ${only} not configured`);
  const out: string[] = [];
  if (only === undefined || only === SELF) out.push('zone self', '  Description: System defined zone', '');
  for (const [z, note] of d.zones.zones) {
    if (only !== undefined && z !== only) continue;
    const own = members(d, z);
    out.push(`zone ${z}`, ...(note ? [`  Description: ${note}`] : []), ...(own.length ? ['  Member Interfaces:', ...own.map((i) => `    ${i.name}`)] : []), '');
  }
  return out.join('\n').trimEnd();
}

const showPairs = (d: Router, from?: string, to?: string): string =>
  [...d.zones.pairs.values()].filter((p) => (from === undefined || p.source === from) && (to === undefined || p.destination === to))
    .flatMap((p) => [`Zone-pair name ${p.name}`, ...(p.note ? [`    Description: ${p.note}`] : []), `    Source-Zone ${p.source}  Destination-Zone ${p.destination}`, `    service-policy ${p.policy ?? 'not configured'}`]).join('\n');

const classText = (d: Router, name: string): string[] => {
  const cm = d.zones.classMaps.get(name);
  return cm ? [` Class Map type inspect match-${cm.matchAll ? 'all' : 'any'} ${cm.name}`, ...(cm.matches.length ? cm.matches.map((m) => `   Match ${matchText(m)}`) : ['   Match none'])] : [];
};

/** Every class of a policy, with the class-default it always has. */
const classesOf = (p: InspectPolicy): InspectClass[] => [...p.classes.filter((c) => c.name !== CLASS_DEFAULT), p.classes.find((c) => c.name === CLASS_DEFAULT) ?? { name: CLASS_DEFAULT }];
const actionText = (c: InspectClass) => `${c.action ?? 'drop'}${c.log ? ' log' : ''}${c.params !== undefined ? ` ${c.params}` : ''}`;
const cap = (x: string) => x[0]!.toUpperCase() + x.slice(1);

function sessionLines(d: Router, list: ZoneSession[]): string[] {
  const now = d.network?.scheduler.now ?? 0;
  const state = (s: ZoneSession) => (s.state === 'opening' ? 'SIS_OPENING' : s.state === 'closing' ? 'SIS_CLOSING' : 'SIS_OPEN') + (s.protocol !== 'tcp' ? '' : `/TCP_${s.state === 'opening' ? 'SYNSENT' : s.state === 'closing' ? 'CLOSEWAIT' : 'ESTAB'}`);
  return list.flatMap((s) => [
    `Session ${(0x2a000000 + s.id * 0x40).toString(16).toUpperCase()} (${s.src}:${s.srcPort})=>(${s.dst}:${s.dstPort}) ${s.service === s.protocol ? s.protocol : `${s.service}:${s.protocol}`} ${state(s)}`,
    `  Created ${time(now - s.created)}, Last heard ${time(now - s.last)}`,
    `  Bytes sent (initiator:responder) [${s.bytes.initiator}:${s.bytes.responder}]`,
  ]);
}

function showPairPolicy(d: Router, only?: string, sessionsOnly = false): string {
  const z = d.zones;
  if (only !== undefined) named(z.pairs, only, 'Zone-pair');
  const out: string[] = [];
  for (const p of z.pairs.values()) {
    if (only !== undefined && p.name !== only) continue;
    out.push('', 'policy exists on zp ' + p.name, `  Zone-pair: ${p.name}`);
    const policy = z.policies.get(p.policy ?? '');
    if (!policy) {
      out.push('', '  No service-policy: everything is dropped');
      continue;
    }
    out.push('', `  Service-policy inspect : ${policy.name}`);
    for (const c of classesOf(policy)) {
      const n = z.counter(p.name, c.name);
      const cm = z.classMaps.get(c.name);
      const live = [...z.sessions.values()].filter((s) => s.pair === p.name && s.className === c.name);
      if (sessionsOnly && !live.length) continue;
      out.push('', `    Class-map: ${c.name} (match-${cm?.matchAll ? 'all' : 'any'})`, ...(cm ? cm.matches.map((m) => `      Match: ${matchText(m)}`) : ['      Match: any ']));
      if (c.action === 'inspect') {
        if (!sessionsOnly) out.push('', '   Inspect', `        Packet inspection statistics [process switch:fast switch]`, `        packets: [0:${n.packets}]`, `        Session creations since subsystem startup or last reset ${n.sessions}`);
        const groups: [string, ZoneSession[]][] = [['Established', live.filter((s) => s.state === 'open')], ['Half-open', live.filter((s) => s.state === 'opening')], ['Terminating', live.filter((s) => s.state === 'closing')]];
        for (const [name, list] of groups) if (list.length) out.push('', `      Number of ${name} Sessions = ${list.length}`, `      ${name} Sessions`, ...sessionLines(d, list).map((l) => `        ${l}`));
      } else out.push(`      ${cap(c.action ?? 'drop')}`, `        ${n.packets} packets, ${n.bytes} bytes`);
    }
  }
  return out.join('\n').replace(/^\n/, '');
}

function showParams(d: Router, only?: string): string {
  if (only !== undefined) named(d.zones.params, only, 'parameter-map');
  return [...d.zones.params.values()].filter((p) => only === undefined || p.name === only).flatMap((p) => {
    const t = { ...PARAM_DEFAULTS, ...p };
    return [`parameter-map type inspect ${p.name}`, `  audit-trail ${p.audit ? 'on' : 'off'}`, '  alert on', `  sessions maximum ${p.sessions ?? 2147483647}`, `  udp idle-time ${t.udpIdle}`, `  icmp idle-time ${t.icmpIdle}`, `  tcp idle-time ${t.tcpIdle}`, `  tcp finwait-time ${t.finWait}`, `  tcp synwait-time ${t.synWait}`];
  }).join('\n');
}

function showStats(d: Router): string {
  const z = d.zones;
  const all = [...z.sessions.values()];
  return [
    'Global Stats:',
    `    Session creations since subsystem startup or last reset ${[...z.counters.values()].reduce((n, c) => n + c.sessions, 0)}`,
    `    Current session counts (estab/half-open/terminating) [${all.filter((s) => s.state === 'open').length}:${all.filter((s) => s.state === 'opening').length}:${all.filter((s) => s.state === 'closing').length}]`,
    '    Packets dropped before a policy was applied:',
    ...([...z.drops].length ? [...z.drops].map(([why, n]) => `      ${why}: ${n}`) : ['      none']),
  ].join('\n');
}

// ---------------------------------------------------------------- running-config

export function zoneConfig(d: Router): string[] {
  const z = d.zones;
  // A class map may be made of others, so those come first.
  const ordered: InspectClassMap[] = [];
  const place = (cm: InspectClassMap | undefined): void => {
    if (!cm || ordered.includes(cm)) return;
    for (const m of cm.matches) if (m.kind === 'class-map') place(z.classMaps.get(m.name));
    ordered.push(cm);
  };
  for (const cm of z.classMaps.values()) place(cm);
  return [
    ...[...z.params.values()].flatMap((p) => [`parameter-map type inspect ${p.name}`, ...(p.audit ? [' audit-trail on'] : []), ...PARAMS.flatMap(([k, words]) => (p[k] === undefined ? [] : [` ${words} ${p[k]}`])), '!']),
    ...(z.logDrops ? ['ip inspect log drop-pkt', '!'] : []),
    ...ordered.flatMap((cm) => [`class-map type inspect match-${cm.matchAll ? 'all' : 'any'} ${cm.name}`, ...cm.matches.map((m) => ` match ${matchText(m)}`), '!']),
    ...[...z.policies.values()].flatMap((p) => [`policy-map type inspect ${p.name}`, ...classesOf(p).flatMap((c) => [` class ${c.name === CLASS_DEFAULT ? '' : 'type inspect '}${c.name}`, ...(c.action || c.name === CLASS_DEFAULT ? [`  ${actionText(c)}`] : [])]), '!']),
    ...[...z.zones].flatMap(([name, note]) => [`zone security ${name}`, ...(note ? [` description ${note}`] : []), '!']),
    ...[...z.pairs.values()].flatMap((p) => [`zone-pair security ${p.name} source ${p.source} destination ${p.destination}`, ...(p.note ? [` description ${p.note}`] : []), ...(p.policy !== undefined ? [` service-policy type inspect ${p.policy}`] : []), '!']),
  ];
}

// ---------------------------------------------------------------- commands

export const ZONE_COMMANDS: Command[] = [
  // Zones
  { syntax: 'zone security <name>', modes: ['config'], help: 'Security zone: a group of interfaces that trust each other', run: (s, [name]) => {
    if (name === SELF) throw new Error('Zone self is system defined');
    const z = zbf(s).zones;
    if (!z.has(name!)) z.set(name!, undefined);
    s.currentName = name!;
    s.mode = 'config-sec-zone';
  } },
  { syntax: 'no zone security <name>', modes: ['config'], help: 'Remove a zone, its zone pairs and its members', run: (s, [name]) => {
    const d = router(s);
    if (!d.zones.zones.has(name!)) throw new Error(`Zone ${name} not configured`);
    for (const p of [...d.zones.pairs.values()]) if (p.source === name || p.destination === name) forget(s, p.name), d.zones.pairs.delete(p.name);
    for (const i of members(d, name!)) i.zone = undefined;
    d.zones.zones.delete(name!);
  } },
  { syntax: 'description <text...>', modes: ZONE, help: 'What the zone is for', run: (s, [text]) => void zbf(s).zones.set(s.currentName!, text) },
  { syntax: 'no description', modes: ZONE, help: 'Remove the description', run: (s) => void zbf(s).zones.set(s.currentName!, undefined) },
  { syntax: 'zone-member security <zone>', modes: IF_MODES, help: 'Put the interface in a security zone', run: (s, [zone]) => {
    if (!zbf(s).zones.has(zone!)) throw new Error(`Zone ${zone} not configured`);
    iface(s).zone = zone;
  } },
  { syntax: 'no zone-member security <zone>', modes: IF_MODES, help: 'Take the interface out of its zone', run: (s) => void (iface(s).zone = undefined) },
  { syntax: 'no zone-member security', modes: IF_MODES, help: 'Take the interface out of its zone', run: (s) => void (iface(s).zone = undefined) },

  // Zone pairs
  { syntax: 'zone-pair security <name> source <zone> destination <zone>', modes: ['config'], help: 'Policy for traffic from one zone to another; self is the router', run: (s, [name, from, to]) => setPair(s, name!, from, to) },
  { syntax: 'zone-pair security <name>', modes: ['config'], help: 'Edit a zone pair', run: (s, [name]) => setPair(s, name!) },
  { syntax: 'no zone-pair security <args...>', modes: ['config'], help: 'Remove a zone pair', run: (s, [args]) => {
    const name = args!.split(/\s+/)[0]!;
    named(zbf(s).pairs, name, 'Zone-pair');
    forget(s, name);
    zbf(s).pairs.delete(name);
  } },
  { syntax: 'description <text...>', modes: PAIR, help: 'What the zone pair is for', run: (s, [text]) => void (pair(s).note = text) },
  { syntax: 'no description', modes: PAIR, help: 'Remove the description', run: (s) => void (pair(s).note = undefined) },
  { syntax: 'service-policy type inspect <name>', modes: PAIR, help: 'The policy map that decides', run: (s, [name]) => {
    named(zbf(s).policies, name, 'policy map');
    pair(s).policy = name;
    forget(s, s.currentName!);
  } },
  { syntax: 'no service-policy type inspect <name>', modes: PAIR, help: 'Remove the policy: nothing passes', run: (s) => {
    pair(s).policy = undefined;
    forget(s, s.currentName!);
  } },
  { syntax: 'no service-policy type inspect', modes: PAIR, help: 'Remove the policy: nothing passes', run: (s) => {
    pair(s).policy = undefined;
    forget(s, s.currentName!);
  } },

  // Class maps
  { syntax: 'class-map type inspect <name>', modes: ['config'], help: 'Traffic to inspect (match-all)', run: (s, [name]) => classMap(s, name!, undefined) },
  { syntax: 'class-map type inspect match-all <name>', modes: ['config'], help: 'Every match line must match', run: (s, [name]) => classMap(s, name!, true) },
  { syntax: 'class-map type inspect match-any <name>', modes: ['config'], help: 'Any match line may match', run: (s, [name]) => classMap(s, name!, false) },
  { syntax: 'no class-map type inspect <args...>', modes: ['config'], help: 'Delete a class map', run: (s, [args]) => {
    const z = zbf(s);
    const name = args!.split(/\s+/).at(-1)!;
    named(z.classMaps, name, 'class-map');
    const user = [...z.policies.values()].find((p) => p.classes.some((c) => c.name === name)) ?? [...z.classMaps.values()].find((c) => c.matches.some((m) => m.kind === 'class-map' && m.name === name));
    if (user) throw new Error(`Class-map ${name} is being used by ${user.name}`);
    z.classMaps.delete(name);
  } },
  { syntax: 'match <args...>', modes: CMAP, help: `protocol <name> | access-group [name] <acl> | class-map <name>. Protocols: ${INSPECT_PROTOCOLS.join(', ')}`, run: (s, [args]) => {
    const m = matchLine(s, args!);
    if (!cmap(s).matches.some((x) => same(x, m))) cmap(s).matches.push(m);
  } },
  { syntax: 'no match <args...>', modes: CMAP, help: 'Remove a match line', run: (s, [args]) => {
    const gone = args!.trim().replace(/\s+/g, ' ');
    cmap(s).matches = cmap(s).matches.filter((x) => matchText(x) !== gone);
  } },

  // Policy maps
  { syntax: 'policy-map type inspect <name>', modes: ['config'], help: 'What to do with each class: inspect, pass or drop', run: (s, [name]) => {
    const all = zbf(s).policies;
    if (!all.has(name!)) all.set(name!, { name: name!, classes: [] });
    s.currentName = name!;
    s.mode = 'config-pmap-inspect';
  } },
  { syntax: 'no policy-map type inspect <name>', modes: ['config'], help: 'Delete a policy map', run: (s, [name]) => {
    const z = zbf(s);
    named(z.policies, name, 'policy map');
    const user = [...z.pairs.values()].find((p) => p.policy === name);
    if (user) throw new Error(`Policy map ${name} is in use by zone-pair ${user.name}`);
    z.policies.delete(name!);
  } },
  ...(['class type inspect <name>', 'class <name>'] as const).map((syntax): Command => ({ syntax, modes: [...PMAP, ...PMAP_C], help: syntax === 'class <name>' ? 'class-default: everything no other class matched' : 'Actions for a class map', run: (s, [name]) => {
    if ((syntax === 'class <name>') !== (name === CLASS_DEFAULT)) throw wrong(name);
    const p = pmap(s);
    if (name !== CLASS_DEFAULT) named(zbf(s).classMaps, name, 'class-map');
    if (!p.classes.some((c) => c.name === name)) p.classes.push({ name: name! });
    s.currentName = `${p.name}\n${name}`;
    s.mode = 'config-pmap-c-inspect';
  } })),
  ...(['no class type inspect <name>', 'no class <name>'] as const).map((syntax): Command => ({ syntax, modes: [...PMAP, ...PMAP_C], help: 'Remove a class from the policy', run: (s, [name]) => {
    const p = pmap(s);
    p.classes = p.classes.filter((c) => c.name !== name);
    s.currentName = p.name;
    s.mode = 'config-pmap-inspect';
  } })),
  { syntax: 'inspect', modes: PMAP_C, help: 'Let it pass and remember the session, so the answers come back', run: (s) => act(s, 'inspect') },
  { syntax: 'inspect <parameter-map>', modes: PMAP_C, help: 'Inspect with the limits of a parameter map', run: (s, [params]) => act(s, 'inspect', { params }) },
  { syntax: 'pass', modes: PMAP_C, help: 'Let it pass in this direction only', run: (s) => act(s, 'pass') },
  { syntax: 'drop', modes: PMAP_C, help: 'Drop it', run: (s) => act(s, 'drop') },
  { syntax: 'drop log', modes: PMAP_C, help: 'Drop it and write it to the log', run: (s) => act(s, 'drop', { log: true }) },
  ...['no inspect', 'no pass', 'no drop', 'no drop log', 'no inspect <parameter-map>'].map((syntax): Command => ({ syntax, modes: PMAP_C, help: 'No action: the class is dropped', run: (s) => act(s, undefined) })),

  // Parameter maps
  { syntax: 'parameter-map type inspect <name>', modes: ['config'], help: 'Timeouts and limits for inspected sessions', run: (s, [name]) => {
    const all = zbf(s).params;
    if (!all.has(name!)) all.set(name!, { name: name! });
    s.currentName = name!;
    s.mode = 'config-profile';
  } },
  { syntax: 'no parameter-map type inspect <name>', modes: ['config'], help: 'Delete a parameter map', run: (s, [name]) => {
    const z = zbf(s);
    named(z.params, name, 'parameter-map');
    const user = [...z.policies.values()].find((p) => p.classes.some((c) => c.params === name));
    if (user) throw new Error(`parameter-map ${name} is in use by policy-map ${user.name}`);
    z.params.delete(name!);
  } },
  { syntax: 'audit-trail <state>', modes: PARAM, help: 'Log every session that starts and stops', choices: ['on', 'off'], run: (s, [w]) => {
    if (!abbrev(w, 'on') && !abbrev(w, 'off')) throw wrong(w);
    param(s).audit = w!.toLowerCase() === 'on' || undefined;
  } },
  ...PARAMS.flatMap(([field, words, max, help]): Command[] => [
    { syntax: `${words} <n>`, modes: PARAM, help, run: (s, [n]) => void (param(s)[field] = int(n, 1, max)) },
    { syntax: `no ${words}`, modes: PARAM, help: 'Back to the default', run: (s) => void (param(s)[field] = undefined) },
  ]),
  { syntax: 'ip inspect log drop-pkt', modes: ['config'], help: 'Log every packet the zone policy drops', run: (s) => void (zbf(s).logDrops = true) },
  { syntax: 'no ip inspect log drop-pkt', modes: ['config'], help: 'Stop logging dropped packets', run: (s) => void (zbf(s).logDrops = false) },

  // Show and clear
  { syntax: 'show zone security', modes: EXEC, help: 'Zones and their interfaces', run: (s) => showZone(router(s)) },
  { syntax: 'show zone security <name>', modes: EXEC, help: 'One zone', run: (s, [name]) => showZone(router(s), name) },
  { syntax: 'show zone-pair security', modes: EXEC, help: 'Zone pairs and their policies', run: (s) => showPairs(router(s)) },
  { syntax: 'show zone-pair security source <zone> destination <zone>', modes: EXEC, help: 'The zone pair between two zones', run: (s, [a, b]) => showPairs(router(s), a, b) },
  { syntax: 'show class-map type inspect', modes: EXEC, help: 'Class maps of the zone policy', run: (s) => [...zbf(s).classMaps.keys()].flatMap((n) => [...classText(router(s), n), '']).join('\n').trimEnd() },
  { syntax: 'show class-map type inspect <name>', modes: EXEC, help: 'One class map', run: (s, [n]) => classText(router(s), named(zbf(s).classMaps, n, 'class-map').name).join('\n') },
  ...['show policy-map type inspect', 'show policy-map type inspect <name>'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Policy maps of the zone policy', run: (s, [n]) => {
    if (n !== undefined) named(zbf(s).policies, n, 'policy map');
    return [...zbf(s).policies.values()].filter((p) => n === undefined || p.name === n).flatMap((p) => [`  Policy Map type inspect ${p.name}`, ...classesOf(p).flatMap((c) => [`    Class ${c.name}`, `      ${cap(actionText(c))}`]), '']).join('\n').trimEnd();
  } })),
  { syntax: 'show policy-map type inspect zone-pair', modes: EXEC, help: 'What the zone policy did, with its sessions', run: (s) => (zbf(s), showPairPolicy(router(s))) },
  { syntax: 'show policy-map type inspect zone-pair <name>', modes: EXEC, help: 'One zone pair', run: (s, [n]) => (zbf(s), showPairPolicy(router(s), n)) },
  { syntax: 'show policy-map type inspect zone-pair sessions', modes: EXEC, help: 'Only the sessions', run: (s) => (zbf(s), showPairPolicy(router(s), undefined, true)) },
  { syntax: 'show policy-map type inspect zone-pair <name> sessions', modes: EXEC, help: 'Only the sessions of one zone pair', run: (s, [n]) => (zbf(s), showPairPolicy(router(s), n, true)) },
  { syntax: 'show policy-firewall sessions', modes: EXEC, help: 'Sessions of the zone policy', run: (s) => sessionLines(router(s), [...zbf(s).sessions.values()]).join('\n') || 'No sessions' },
  { syntax: 'show policy-firewall stats', modes: EXEC, help: 'Session counts and drops outside any policy', run: (s) => (zbf(s), showStats(router(s))) },
  { syntax: 'show parameter-map type inspect', modes: EXEC, help: 'Timeouts and limits', run: (s) => showParams(router(s)) },
  { syntax: 'show parameter-map type inspect <name>', modes: EXEC, help: 'One parameter map', run: (s, [n]) => showParams(router(s), n) },
  { syntax: 'clear zone-pair inspect sessions', modes: ['privileged'], help: 'End every session', run: (s) => zbf(s).clear() },
  { syntax: 'clear zone-pair counter', modes: ['privileged'], help: 'Reset the packet counters', run: (s) => (zbf(s).counters.clear(), zbf(s).drops.clear()) },
];
