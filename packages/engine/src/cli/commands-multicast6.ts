import { isValidIpv6, iosIpv6, normaliseIpv6 } from '../core/ipv6';
import { shortName, type Interface } from '../devices/device';
import { L3Device } from '../devices/l3-device';
import type { Switch } from '../devices/switch';
import { checkGroup6, isGroup } from '../services/igmp';
import { HELLO_HOLD_MS, MEMBER_MS, type Multicast } from '../services/multicast';
import { EXEC, IF_MODES, abbrev, iface, int, requireL3, requireSwitch, wrong, type Command, type Mode, type Session } from './common';

/** Multicast for IPv6: PIM and MLD on routers and Layer 3 switches, MLD snooping on switches. */

const CONFIG: Mode[] = ['config'];
const mc = (s: Session): Multicast => requireL3(s).multicast6;
const v6 = (text: string | undefined): string => {
  if (!isValidIpv6(text ?? '')) throw wrong(text);
  return normaliseIpv6(text!);
};
const hms = (ms: number): string => {
  const t = Math.max(0, Math.floor(ms / 1000));
  if (t >= 86_400) return `${Math.floor(t / 86_400)}d${String(Math.floor((t % 86_400) / 3600)).padStart(2, '0')}h`;
  return [t / 3600, (t / 60) % 60, t % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
};
const clock = (d: L3Device): number => d.network?.scheduler.now ?? 0;
const after = (s: Session, run: () => void): void => {
  run();
  mc(s).update();
};
/** The settings of PIM on the interface we are at. */
const pim = (s: Session): NonNullable<Interface['pim6']> => (iface(s).pim6 ??= {});
const mld = (s: Session): NonNullable<Interface['mld']> => (iface(s).mld ??= {});
/** One command, and the ways to take it back. */
const off = (syntaxes: string[], modes: Mode[], help: string, run: Command['run']): Command[] => syntaxes.map((syntax) => ({ syntax: `no ${syntax}`, modes, help, run }));

// ---------------------------------------------------------------- show

function showMroute(d: L3Device, group?: string): string {
  const m = d.multicast6;
  if (!m.enabled) return 'IPv6 multicast routing is not enabled (ipv6 multicast-routing).';
  const now = clock(d);
  const all = [...m.entries.values()].filter((e) => group === undefined || e.group === group).sort((a, b) => a.group.localeCompare(b.group) || (a.source ?? '').localeCompare(b.source ?? ''));
  return [
    'Multicast Routing Table',
    'Flags: D - Dense, S - Sparse, B - Bidir Group, s - SSM Group,',
    '       C - Connected, L - Local, I - Received Source Specific Host Report,',
    '       P - Pruned, R - RP-bit set, F - Register flag, T - SPT-bit set,',
    '       J - Join SPT',
    'Timers: Uptime/Expires',
    'Interface state: Interface, State',
    '',
    ...all.flatMap((e) => {
      const rp = m.rp(e.group);
      const towards = e.source ?? rp;
      const self = towards !== undefined && d.answersTo(towards);
      const back = towards === undefined || self ? undefined : m.rpf(towards);
      const out = [...m.outgoing(e)];
      const left = e.lastData === undefined ? MEMBER_MS : MEMBER_MS + 30_000 - (now - e.lastData);
      return [
        `(${e.source ? iosIpv6(e.source) : '*'}, ${iosIpv6(e.group)}), ${hms(now - e.since)}/${e.source === undefined ? 'never' : hms(left)}${e.source === undefined ? `, RP ${rp ? iosIpv6(rp) : '::'}` : ''}, flags: ${m.flags(e)}`,
        `  Incoming interface: ${back?.iface.name ?? (self ? 'Tunnel2' : 'Null')}${e.registering ? ', Registering' : ''}`,
        `  RPF nbr: ${back?.neighbor && !(back.connected && e.source !== undefined) ? iosIpv6(back.neighbor) : self && towards ? iosIpv6(towards) : '::'}`,
        `  Immediate Outgoing interface list:${out.length ? '' : ' Null'}`,
        ...out.map((i) => `    ${i.name}, Forward, ${hms(now - e.since)}/${e.joins.get(i)?.size ? hms(MEMBER_MS) : 'never'}`),
        '',
      ];
    }),
  ].join('\n').trimEnd();
}

function showNeighbors(d: L3Device): string {
  const m = d.multicast6;
  const now = clock(d);
  return [
    'PIM Neighbor Table',
    'Mode: B - Bidir Capable, G - GenID Capable',
    'Neighbor Address           Interface          Uptime    Expires  Mode DR pri DR',
    '',
    ...m.links.flatMap((i) => m.neighborsOn(i).map((n) => `${iosIpv6(n.address).padEnd(27)}${i.name.padEnd(19)}${hms(now - n.since).padEnd(10)}${hms(HELLO_HOLD_MS - (now - n.last)).padEnd(9)}B G  ${String(n.priority).padEnd(7)}${m.dr(i) === n.address ? 'DR' : ''}`.trimEnd())),
  ].join('\n');
}

function showInterfaces(d: L3Device): string {
  const m = d.multicast6;
  return [
    'Interface          PIM   Nbr   Hello  DR',
    '                         Count Intvl  Prior',
    ...d.ownInterfaces.filter((i) => d.ipv6.enabled(i)).map((i) => d.side6(i)).flatMap((i) => [
      `${i.name.padEnd(19)}${(i.pim ? 'on' : 'off').padEnd(6)}${String(m.neighborsOn(i).length).padEnd(6)}30     ${i.pim6?.priority ?? 1}`,
      `    Address: ${iosIpv6(i.ip!.address)}`,
      `    DR     : ${!i.pim || !i.isUp ? 'not elected' : m.isDr(i) ? 'this system' : iosIpv6(m.dr(i))}`,
    ]),
  ].join('\n');
}

function showGroupMap(d: L3Device, group?: string): string {
  const m = d.multicast6;
  const now = clock(d);
  const count = (rp: string) => new Set([...m.entries.values()].filter((e) => m.rp(e.group) === rp).map((e) => e.group)).size;
  const row = (range: string, rp: string, how: string, up: number) => {
    const back = d.answersTo(rp) ? 'Tunnel2, us' : (() => {
      const r = m.rpf(rp);
      return r ? `${shortName(r.iface.name)},${r.neighbor ? iosIpv6(r.neighbor) : '::'}` : 'none';
    })();
    return [`${range}*`, `    SM, RP: ${iosIpv6(rp)}`, `    RPF: ${back}`, `    Info source: ${how}`, `    Uptime: ${hms(up)}, Groups: ${count(rp)}`];
  };
  if (group !== undefined) {
    if (m.isSsm(group)) return [`${iosIpv6(group)}/128*`, '    SSM'].join('\n');
    const best = m.rpMappings(group)[0];
    return best ? row(`${iosIpv6(group)}/128`, best.rp, { static: 'Static', bsr: 'BSR', embedded: 'Embedded', autorp: 'Auto-RP' }[best.how], 0).join('\n') : `No rendezvous point is known for ${iosIpv6(group)}`;
  }
  const embedded = new Map([...m.entries.values()].flatMap((e) => (m.rpMappings(e.group)[0]?.how === 'embedded' ? [[e.group, m.rp(e.group)!] as const] : [])));
  return [
    'IP PIM Group Mapping Table',
    '(* indicates group mappings being used)',
    '',
    'FF33::/32*', '    SSM', '    Info source: Default',
    ...[...embedded].flatMap(([g, rp]) => row(`${iosIpv6(g)}/128`, rp, 'Embedded', now - (m.find(g)?.since ?? now))),
    ...(m.bsr?.rps ?? []).flatMap((x) => x.groups.flatMap((g) => row(`${iosIpv6(g.network)}/${g.prefix}`, x.address, `BSR From: ${iosIpv6(m.bsr!.address)}(00:02:00), Priority: ${x.priority}`, now - m.bsr!.since))),
    ...m.staticRps.flatMap((x) => row(x.acl === undefined ? 'FF00::/8' : `access list ${x.acl}`, x.rp, 'Static', now)),
  ].join('\n');
}

function showBsr(d: L3Device): string {
  const { bsr } = d.multicast6;
  if (!bsr) return 'PIMv2 BSR information\n\nNo bootstrap router is known';
  return ['PIMv2 BSR information', '', 'BSR Election Information', '  Scope Range List: ff00::/8', `${bsr.mine ? '  This system is the Bootstrap Router (BSR)\n' : ''}     BSR Address: ${iosIpv6(bsr.address)}`, `     Uptime: ${hms(clock(d) - bsr.since)}, BSR Priority: ${bsr.priority}, Hash mask length: ${bsr.hash}`].join('\n');
}

function showGroups(d: L3Device, group?: string, detail = false): string {
  const now = clock(d);
  const m = d.multicast6;
  const rows: string[] = [];
  for (const i of m.links) {
    const seen = m.members.get(i);
    for (const [g, x] of seen ?? []) {
      if (group !== undefined && g !== group) continue;
      if (detail) rows.push(`Interface:\t${i.name}`, `Group:\t\t${iosIpv6(g)}`, `Uptime:\t\t${hms(now - x.since)}`, `Router mode:\t${x.any ? 'EXCLUDE' : 'INCLUDE'} (Expires: ${hms(MEMBER_MS - (now - x.last))})`, `Host mode:\t${x.any ? 'EXCLUDE' : 'INCLUDE'}`, `Last reporter:\t${iosIpv6(x.reporter)}`, ...(x.sources.size ? ['Group source list:', ...[...x.sources.keys()].map((a) => `  ${iosIpv6(a)}`)] : ['Source list is empty']), '');
      else rows.push(`${iosIpv6(g).padEnd(40)}${shortName(i.name).padEnd(13)}${hms(now - x.since).padEnd(10)}${hms(MEMBER_MS - (now - x.last))}`);
    }
    for (const g of new Set([...(i.igmp?.joins ?? []).map((j) => j.group), ...(i.igmp?.statics ?? [])])) if (!detail && !seen?.has(g) && (group === undefined || g === group)) rows.push(`${iosIpv6(g).padEnd(40)}${shortName(i.name).padEnd(13)}${hms(now).padEnd(10)}never`);
  }
  return detail ? rows.join('\n').trimEnd() : ['MLD Connected Group Membership', `${'Group Address'.padEnd(40)}Interface    Uptime    Expires`, ...rows].join('\n');
}

function showMldInterfaces(d: L3Device, only?: Interface): string {
  const m = d.multicast6;
  return d.ownInterfaces.filter((i) => d.ipv6.enabled(i) && (!only || i === only)).map((i) => d.side6(i)).flatMap((i) => [
    `${i.name} is ${i.isUp ? 'up' : i.adminUp ? 'down' : 'administratively down'}, line protocol is ${i.isUp ? 'up' : 'down'}`,
    `  Internet address is ${iosIpv6(i.ip!.address)}/10`,
    `  MLD is ${m.enabled ? 'enabled' : 'disabled'} on interface`,
    `  Current MLD version is ${m.igmpVersion(i) - 1}`,
    '  MLD query interval is 125 seconds',
    '  MLD querier timeout is 255 seconds',
    '  MLD max query response time is 10 seconds',
    '  Last member query response interval is 1 seconds',
    ...(i.igmp?.accessGroup ? [`  Inbound MLD access group is: ${i.igmp.accessGroup}`] : []),
    `  Interface State Limit : ${m.members.get(i)?.size ?? 0} active out of ${i.igmp?.limit ?? 65535} max`,
    `  MLD activity: ${m.members.get(i)?.size ?? 0} joins`,
    ...(m.enabled && i.pim && i.isUp ? [`  MLD querying router is ${iosIpv6(m.querier(i))}${m.querier(i) === i.ip!.address ? ' (this system)' : ''}`] : []),
  ]).join('\n');
}

function showRpf(d: L3Device, address: string): string {
  const r = d.multicast6.rpf(address);
  if (!r) return `RPF information for ${iosIpv6(address)} failed, no route exists`;
  return [`RPF information for ${iosIpv6(address)}`, `  RPF interface: ${r.iface.name}`, `  RPF neighbor: ${r.neighbor ? iosIpv6(r.neighbor) : '::'}${r.connected ? ' - directly connected' : ''}`, '  RPF type: Unicast', '  RPF recursion count: 0', `  Metric preference: ${r.ad}`, `  Metric: ${r.metric}`].join('\n');
}

const vlanOf = (sw: Switch, text: string | undefined): number => {
  const v = int(text, 1, 4094);
  if (!sw.vlans.has(v)) throw new Error(`Vlan ${v} does not exist`);
  return v;
};

function showSnooping(sw: Switch): string {
  const x = sw.mldSnooping;
  const row = (k: string, v: string) => `${k.padEnd(29)}: ${v}`;
  return ['Global MLD Snooping configuration:', '-------------------------------------------', row('MLD snooping', x.enabled ? 'Enabled' : 'Disabled'), row('MLDv2 snooping (minimal)', x.enabled ? 'Enabled' : 'Disabled'), row('Listener message suppression', 'Disabled'), row('TCN solicit query', 'Disabled'), '',
    ...[...sw.vlans.keys()].flatMap((v) => [`Vlan ${v}:`, '--------', row('MLD snooping', x.on(v) ? 'Enabled' : 'Disabled'), row('MLDv1 immediate leave', 'Disabled'), ''])].join('\n').trimEnd();
}

function showSnooped(sw: Switch): string {
  const rows = sw.mldSnooping.list().map(({ vlan, group, entry }) => `${String(vlan).padEnd(10)}${iosIpv6(group).padEnd(25)}${(entry.ports.size ? 'mld' : 'user').padEnd(12)}${(entry.ports.size ? `v${Math.max(...[...entry.ports.values()].map((p) => p.version)) - 1}` : '').padEnd(12)}${[...new Set([...entry.ports.keys(), ...entry.statics])].map((p) => shortName(p.name)).join(', ')}`);
  return ['Vlan      Group                    Type        Version     Port List', '-----------------------------------------------------------------------', ...rows].join('\n');
}

function showSnoopedRouters(sw: Switch): string {
  const x = sw.mldSnooping;
  return ['Vlan    ports', '----    -----', ...[...sw.vlans.keys()].flatMap((v) => {
    const ports = x.routerPorts(v);
    return ports.length ? [`${String(v).padStart(4)}    ${ports.map((p) => `${shortName(p.name)}(${x.routers.get(v)!.get(p)!.how === 'static' ? 'static' : 'dynamic'})`).join(', ')}`] : [];
  })].join('\n');
}

// ---------------------------------------------------------------- running-config

export function multicast6Config(d: L3Device): string[] {
  const m = d.multicast6;
  const c = m.bsrCandidate;
  return [
    ...(m.enabled ? ['ipv6 multicast-routing'] : []),
    ...m.staticRps.map((r) => `ipv6 pim rp-address ${iosIpv6(r.rp)}${r.acl === undefined ? '' : ` ${r.acl}`}`),
    ...(c ? [`ipv6 pim bsr candidate bsr ${iosIpv6(c.iface)} ${c.hash}${c.priority ? ` priority ${c.priority}` : ''}`] : []),
    ...m.rpCandidates.map((r) => `ipv6 pim bsr candidate rp ${iosIpv6(r.iface)}${r.acl === undefined ? '' : ` group-list ${r.acl}`}${r.priority === 192 ? '' : ` priority ${r.priority}`}`),
    ...(m.sptInfinity ? ['ipv6 pim spt-threshold infinity'] : []),
    ...(m.embedded ? [] : ['no ipv6 pim rp embedded']),
  ];
}

export function multicast6InterfaceConfig(i: Interface): string[] {
  const { pim6: p, mld: x } = i;
  return [
    ...(p?.off ? [' no ipv6 pim'] : []),
    ...(p?.priority === undefined ? [] : [` ipv6 pim dr-priority ${p.priority}`]),
    ...(p?.passive ? [' ipv6 pim passive'] : []),
    ...(x?.version === undefined ? [] : [` ipv6 mld version ${x.version - 1}`]),
    ...(x?.accessGroup === undefined ? [] : [` ipv6 mld access-group ${x.accessGroup}`]),
    ...(x?.limit === undefined ? [] : [` ipv6 mld limit ${x.limit}`]),
    ...(x?.joins ?? []).map((j) => ` ipv6 mld join-group ${iosIpv6(j.group)}${j.source === undefined ? '' : ` ${iosIpv6(j.source)}`}`),
    ...(x?.statics ?? []).map((g) => ` ipv6 mld static-group ${iosIpv6(g)}`),
  ];
}

// ---------------------------------------------------------------- commands

const setRp = (s: Session, a: string | undefined, acl?: string): void => after(s, () => {
  const list = mc(s).staticRps;
  const next = { rp: v6(a), ...(acl === undefined ? {} : { acl }), override: false };
  const at = list.findIndex((r) => r.acl === acl);
  list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, next);
});

function options(rest: string | undefined, names: string[]): Record<string, string> {
  const w = (rest ?? '').split(/\s+/).filter(Boolean);
  const out: Record<string, string> = {};
  for (let k = 0; k < w.length; k += 2) {
    const name = names.find((n) => abbrev(w[k], n));
    if (!name) throw wrong(w[k]);
    if (w[k + 1] === undefined) throw new Error('Incomplete command.');
    out[name] = w[k + 1]!;
  }
  return out;
}

export const MULTICAST6_COMMANDS: Command[] = [
  { syntax: 'ipv6 multicast-routing', modes: CONFIG, help: 'Forward IPv6 multicast: PIM and MLD start on every interface with IPv6', run: (s) => {
    requireL3(s).setMulticast6(true);
    if (!requireL3(s).routesIpv6) return 'WARNING: "ipv6 unicast-routing" is not configured, IPv6 packets will not be forwarded.';
  } },
  { syntax: 'no ipv6 multicast-routing', modes: CONFIG, help: 'Stop forwarding IPv6 multicast', run: (s) => requireL3(s).setMulticast6(false) },
  { syntax: 'ipv6 pim rp-address <ipv6>', modes: CONFIG, help: 'The rendezvous point for all groups', run: (s, [a]) => setRp(s, a) },
  { syntax: 'ipv6 pim rp-address <ipv6> <acl>', modes: CONFIG, help: 'The rendezvous point for the groups an IPv6 access list permits as destination', run: (s, [a, acl]) => setRp(s, a, acl) },
  ...off(['ipv6 pim rp-address <ipv6>', 'ipv6 pim rp-address <ipv6> <acl>'], CONFIG, 'Remove a rendezvous point', (s, [a, acl]) => after(s, () => {
    const list = mc(s).staticRps;
    for (let k = list.length - 1; k >= 0; k--) if (list[k]!.rp === v6(a) && (acl === undefined || list[k]!.acl === acl)) list.splice(k, 1);
  })),
  { syntax: 'ipv6 pim rp embedded', modes: CONFIG, help: 'Read the rendezvous point out of FF7x: groups (on by default)', run: (s) => after(s, () => void (mc(s).embedded = true)) },
  { syntax: 'no ipv6 pim rp embedded', modes: CONFIG, help: 'Do not read it out of the group', run: (s) => after(s, () => void (mc(s).embedded = false)) },
  { syntax: 'ipv6 pim spt-threshold infinity', modes: CONFIG, help: 'Stay on the shared tree', run: (s) => after(s, () => void (mc(s).sptInfinity = true)) },
  { syntax: 'no ipv6 pim spt-threshold infinity', modes: CONFIG, help: 'Leave the shared tree at the first packet', run: (s) => after(s, () => void (mc(s).sptInfinity = false)) },
  ...['ipv6 pim bsr candidate bsr <ipv6>', 'ipv6 pim bsr candidate bsr <ipv6> <hash>', 'ipv6 pim bsr candidate bsr <ipv6> <hash> priority <0-255>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Offer to be the bootstrap router, with this address of ours', run: (s, [a, hash, p]) => {
    if (!requireL3(s).answersTo(v6(a))) throw new Error('The address must be one of this router');
    mc(s).bsrCandidate = { iface: v6(a), hash: hash === undefined ? 126 : int(hash, 0, 128), priority: p === undefined ? 0 : int(p, 0, 255) };
  } })),
  ...off(['ipv6 pim bsr candidate bsr', 'ipv6 pim bsr candidate bsr <rest...>'], CONFIG, 'Do not offer to be the bootstrap router', (s) => void (mc(s).bsrCandidate = undefined)),
  ...['ipv6 pim bsr candidate rp <ipv6>', 'ipv6 pim bsr candidate rp <ipv6> <options...>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Offer to be a rendezvous point: [group-list <acl>] [priority <0-255>]', run: (s, [a, rest]) => {
    if (!requireL3(s).answersTo(v6(a))) throw new Error('The address must be one of this router');
    const o = options(rest, ['group-list', 'priority']);
    const list = mc(s).rpCandidates;
    const at = list.findIndex((r) => r.iface === v6(a));
    list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, { iface: v6(a), priority: o.priority === undefined ? 192 : int(o.priority, 0, 255), ...(o['group-list'] === undefined ? {} : { acl: o['group-list'] }) });
  } })),
  ...off(['ipv6 pim bsr candidate rp <ipv6>', 'ipv6 pim bsr candidate rp <ipv6> <rest...>'], CONFIG, 'Do not offer to be a rendezvous point', (s, [a]) => {
    const list = mc(s).rpCandidates;
    const at = list.findIndex((r) => r.iface === v6(a));
    if (at >= 0) list.splice(at, 1);
  }),

  // Interfaces
  { syntax: 'ipv6 pim', modes: IF_MODES, help: 'PIM for IPv6 here (on with ipv6 multicast-routing)', run: (s) => after(s, () => void delete pim(s).off) },
  { syntax: 'no ipv6 pim', modes: IF_MODES, help: 'No PIM for IPv6 here', run: (s) => after(s, () => void (pim(s).off = true)) },
  { syntax: 'ipv6 pim dr-priority <0-4294967295>', modes: IF_MODES, help: 'Highest becomes the designated router (default 1)', run: (s, [n]) => after(s, () => void (pim(s).priority = int(n, 0, 4_294_967_295))) },
  ...off(['ipv6 pim dr-priority', 'ipv6 pim dr-priority <0-4294967295>'], IF_MODES, 'Priority 1', (s) => after(s, () => void delete pim(s).priority)),
  { syntax: 'ipv6 pim passive', modes: IF_MODES, help: 'Hosts only: no PIM neighbors here', run: (s) => void (pim(s).passive = true) },
  { syntax: 'no ipv6 pim passive', modes: IF_MODES, help: 'Meet PIM neighbors again', run: (s) => void delete pim(s).passive },
  { syntax: 'ipv6 mld version <1-2>', modes: IF_MODES, help: 'MLD version: 2 (default) knows source-specific joins', choices: ['1', '2'], run: (s, [n]) => {
    if (int(n, 1, 2) === 2) delete mld(s).version;
    else mld(s).version = 2;
  } },
  ...off(['ipv6 mld version', 'ipv6 mld version <1-2>'], IF_MODES, 'MLD version 2', (s) => void delete mld(s).version),
  { syntax: 'ipv6 mld join-group <group>', modes: IF_MODES, help: 'The device itself joins, and answers pings to the group', run: (s, [g]) => after(s, () => requireL3(s).mld.join(requireL3(s).side6(iface(s)), checkGroup6(g))) },
  { syntax: 'ipv6 mld join-group <group> <source>', modes: IF_MODES, help: 'Join for one sender only', run: (s, [g, a]) => after(s, () => requireL3(s).mld.join(requireL3(s).side6(iface(s)), checkGroup6(g), v6(a))) },
  ...off(['ipv6 mld join-group <group>', 'ipv6 mld join-group <group> <source>'], IF_MODES, 'Leave the group', (s, [g, a]) => after(s, () => void requireL3(s).mld.leave(requireL3(s).side6(iface(s)), checkGroup6(g), a === undefined ? undefined : v6(a)))),
  { syntax: 'ipv6 mld static-group <group>', modes: IF_MODES, help: 'Always send the group here, asked or not', run: (s, [g]) => after(s, () => {
    const list = (mld(s).statics ??= []);
    if (!list.includes(checkGroup6(g))) list.push(checkGroup6(g));
  }) },
  { syntax: 'no ipv6 mld static-group <group>', modes: IF_MODES, help: 'Remove a static group', run: (s, [g]) => after(s, () => void (mld(s).statics = (mld(s).statics ?? []).filter((x) => x !== v6(g)))) },
  { syntax: 'ipv6 mld access-group <acl>', modes: IF_MODES, help: 'Groups hosts here may join (IPv6 access list)', run: (s, [acl]) => void (mld(s).accessGroup = acl) },
  ...off(['ipv6 mld access-group', 'ipv6 mld access-group <acl>'], IF_MODES, 'Any group', (s) => void delete mld(s).accessGroup),
  { syntax: 'ipv6 mld limit <1-64000>', modes: IF_MODES, help: 'Most groups on the interface', run: (s, [n]) => void (mld(s).limit = int(n, 1, 64_000)) },
  ...off(['ipv6 mld limit', 'ipv6 mld limit <1-64000>'], IF_MODES, 'No limit', (s) => void delete mld(s).limit),

  // Snooping
  { syntax: 'ipv6 mld snooping', modes: CONFIG, help: 'Send IPv6 groups only to the ports that asked (off by default)', run: (s) => void (requireSwitch(s).mldSnooping.enabled = true) },
  { syntax: 'no ipv6 mld snooping', modes: CONFIG, help: 'Flood every IPv6 group', run: (s) => void (requireSwitch(s).mldSnooping.enabled = false) },
  { syntax: 'ipv6 mld snooping vlan <1-4094>', modes: CONFIG, help: 'MLD snooping in one VLAN', run: (s, [v]) => void requireSwitch(s).mldSnooping.off.delete(vlanOf(requireSwitch(s), v)) },
  { syntax: 'no ipv6 mld snooping vlan <1-4094>', modes: CONFIG, help: 'Flood IPv6 groups in one VLAN', run: (s, [v]) => void requireSwitch(s).mldSnooping.off.add(vlanOf(requireSwitch(s), v)) },
  { syntax: 'ipv6 mld snooping querier', modes: CONFIG, help: 'Ask the hosts where there is no multicast router', run: (s) => void (requireSwitch(s).mldSnooping.querier = true) },
  { syntax: 'no ipv6 mld snooping querier', modes: CONFIG, help: 'Leave asking to the routers', run: (s) => void (requireSwitch(s).mldSnooping.querier = false) },
  { syntax: 'ipv6 mld snooping vlan <1-4094> mrouter interface <name...>', modes: CONFIG, help: 'A port with a multicast router behind it', run: (s, [v, n]) => requireSwitch(s).mldSnooping.addRouter(vlanOf(requireSwitch(s), v), requireSwitch(s).iface(n!), 'static') },
  { syntax: 'no ipv6 mld snooping vlan <1-4094> mrouter interface <name...>', modes: CONFIG, help: 'Remove a router port', run: (s, [v, n]) => void requireSwitch(s).mldSnooping.routers.get(Number(v))?.delete(requireSwitch(s).iface(n!)) },
  { syntax: 'ipv6 mld snooping vlan <1-4094> static <group> interface <name...>', modes: CONFIG, help: 'A port that always gets the group', run: (s, [v, g, n]) => void requireSwitch(s).mldSnooping.group(vlanOf(requireSwitch(s), v), checkGroup6(g)).statics.add(requireSwitch(s).iface(n!)) },
  { syntax: 'no ipv6 mld snooping vlan <1-4094> static <group> interface <name...>', modes: CONFIG, help: 'Remove a static member', run: (s, [v, g, n]) => void requireSwitch(s).mldSnooping.groups.get(`${Number(v)}|${v6(g)}`)?.statics.delete(requireSwitch(s).iface(n!)) },

  // Show and clear
  { syntax: 'show ipv6 mroute', modes: EXEC, help: 'IPv6 multicast routing table', run: (s) => showMroute(requireL3(s)) },
  { syntax: 'show ipv6 mroute <group>', modes: EXEC, help: 'One group', run: (s, [g]) => {
    if (!isGroup(v6(g))) throw wrong(g);
    return showMroute(requireL3(s), v6(g));
  } },
  { syntax: 'show ipv6 pim neighbor', modes: EXEC, help: 'PIM neighbors', run: (s) => showNeighbors(requireL3(s)) },
  { syntax: 'show ipv6 pim interface', modes: EXEC, help: 'Interfaces that run PIM', run: (s) => showInterfaces(requireL3(s)) },
  { syntax: 'show ipv6 pim group-map', modes: EXEC, help: 'Which rendezvous point serves which groups', run: (s) => showGroupMap(requireL3(s)) },
  { syntax: 'show ipv6 pim group-map <group>', modes: EXEC, help: 'The rendezvous point of one group', run: (s, [g]) => showGroupMap(requireL3(s), v6(g)) },
  { syntax: 'show ipv6 pim range-list', modes: EXEC, help: 'Group ranges and their mode', run: (s) => showGroupMap(requireL3(s)) },
  { syntax: 'show ipv6 pim bsr election', modes: EXEC, help: 'The bootstrap router', run: (s) => showBsr(requireL3(s)) },
  { syntax: 'show ipv6 rpf <ipv6>', modes: EXEC, help: 'Where packets from an address should come in', run: (s, [a]) => showRpf(requireL3(s), v6(a)) },
  { syntax: 'show ipv6 mld groups', modes: EXEC, help: 'Groups the hosts joined', run: (s) => showGroups(requireL3(s)) },
  { syntax: 'show ipv6 mld groups detail', modes: EXEC, help: 'With the sources they asked for', run: (s) => showGroups(requireL3(s), undefined, true) },
  { syntax: 'show ipv6 mld groups <group>', modes: EXEC, help: 'One group', run: (s, [g]) => showGroups(requireL3(s), v6(g)) },
  { syntax: 'show ipv6 mld interface', modes: EXEC, help: 'MLD settings and querier', run: (s) => showMldInterfaces(requireL3(s)) },
  { syntax: 'show ipv6 mld interface <name...>', modes: EXEC, help: 'One interface', run: (s, [n]) => {
    const i = requireL3(s).findIface(n!);
    if (!i) throw wrong(n);
    return showMldInterfaces(requireL3(s), i);
  } },
  { syntax: 'show ipv6 mld snooping', modes: EXEC, help: 'MLD snooping settings', run: (s) => showSnooping(requireSwitch(s)) },
  { syntax: 'show ipv6 mld snooping address', modes: EXEC, help: 'IPv6 groups and their ports', run: (s) => showSnooped(requireSwitch(s)) },
  { syntax: 'show ipv6 mld snooping mrouter', modes: EXEC, help: 'Ports with an IPv6 multicast router', run: (s) => showSnoopedRouters(requireSwitch(s)) },
  { syntax: 'clear ipv6 mroute <group>', modes: ['privileged'], help: '* or one group', run: (s, [g]) => {
    if (g !== '*' && !isGroup(v6(g))) throw wrong(g);
    mc(s).clear((e) => g === '*' || e.group === v6(g));
  } },
  { syntax: 'clear ipv6 mld groups', modes: ['privileged'], help: 'Forget the memberships until hosts report again', run: (s) => after(s, () => mc(s).members.clear()) },
];

