import type { Interface } from '../devices/device';
import type { IpDevice } from '../devices/ip-device';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { defineVrf, moveInterface, type Vrf } from '../devices/vrf';
import { shortName } from '../devices/device';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, iface, int, requireL3, requireRouting, type Command, type Mode, type Session, wrong } from './common';

/** VRFs: defining them, putting interfaces in them, and running the ordinary commands inside one. */

const VRF: Mode[] = ['config-vrf'];
const IN_VRF: Mode[] = ['config-vrf', 'config-vrf-af'];

export function vrfNamed(s: Session, name: string | undefined): Vrf {
  const v = requireL3(s).vrfs.get(name ?? '');
  if (!v) throw new Error(`VRF ${name} does not exist or is not configured`);
  return v as Vrf;
}
const current = (s: Session): Vrf => vrfNamed(s, s.currentName);

/** Runs `run` as if typed on another router: what it changes about the session stays changed. */
export function on(s: Session, device: IpDevice, run: (s: Session) => string | void): string | void {
  const there = Object.create(s, { device: { value: device, enumerable: false } }) as Session;
  const out = run(there);
  for (const key of Object.keys(there) as (keyof Session)[]) (s as unknown as Record<string, unknown>)[key] = there[key];
  return out;
}

/** The router a command is about: the VRF of the interface or routing process being configured, or the device. */
export function commandContext(s: Session, c: Command): IpDevice | undefined {
  const d = s.device;
  if (!(d instanceof L3Device) || !d.vrfs.size || c.modes.includes('config')) return undefined;
  const syntax = c.syntax.replace(/^no /, '');
  if (IF_MODES.includes(s.mode)) return s.currentInterface?.vrf !== undefined && /^(ip (?!vrf)|ipv6 |standby|vrrp|glbp)/.test(syntax) ? d.contextOf(s.currentInterface) : undefined;
  if (!s.mode.startsWith('config-router') && !s.mode.startsWith('config-rtr')) return undefined;
  // Going from one family to another is up to the router itself.
  return /^(exit-)?address-family( |$)/.test(syntax) ? undefined : processVrf(s);
}

/** The VRF whose routing process the session is in. */
export function processVrf(s: Session): Vrf | undefined {
  const d = s.device as L3Device;
  const has = (v: Vrf): boolean => {
    if (/^config-(rtr|router)$/.test(s.mode)) return [...v.ospf.values(), ...v.ospf6.values()].includes(s.currentOspf!);
    if (/rip/.test(s.mode)) return s.currentRip !== undefined && (v.rip === s.currentRip || [...v.rip6.values()].includes(s.currentRip));
    if (s.mode === 'config-router-af' || s.mode === 'config-router-bgp') return v.bgp !== undefined && v.bgp === s.currentBgp;
    return s.currentEigrp !== undefined && [...v.eigrp.values(), ...v.eigrp6.values()].includes(s.currentEigrp);
  };
  return ([...(d.vrfs?.values() ?? [])] as Vrf[]).find(has);
}

/** `exit-address-family` and `exit`: from the VRF back to the process of the router itself. */
export function leaveVrf(s: Session): void {
  const v = s.device instanceof L3Device ? processVrf(s) : undefined;
  if (!v) return;
  const d = s.device as L3Device;
  if (s.mode === 'config-router-af') s.currentBgp = d.bgp;
  else if (/rip/.test(s.mode)) s.currentRip = d.rip;
  else if (s.currentEigrp) s.currentEigrp = [...d.eigrp.values()].find((p) => String(p.as) === s.currentName) ?? d.eigrp.values().next().value;
}

/** Commands that exist once more with `vrf <name>` in them: the syntax they come from, and after how many words it goes. */
const MIRRORED: [RegExp, number][] = [
  [/^ping( <host>( <options\.\.\.>)?)$/, 1],
  [/^traceroute <host>( <options\.\.\.>)?$/, 1],
  [/^show ip (route|arp|protocols|cef)( |$)/, 3],
  [/^show ipv6 (route|neighbors)( |$)/, 3],
  [/^show ip (dhcp|nat) (binding|translations)$/, 4],
  [/^show ip rip database$/, 4],
  [/^show ip eigrp /, 3],
  [/^clear ip (route|arp)( |$)/, 3],
  [/^clear ip eigrp neighbors$/, 3],
  [/^show ip (mroute|rpf)( |$)/, 3],
  [/^show ip (pim|igmp) (?!snooping)/, 3],
  [/^clear ip mroute /, 3],
  [/^(no )?ip multicast-routing$/, 2],
  [/^(no )?ip pim (rp-address|ssm|spt-threshold|bsr-candidate|rp-candidate|send-rp-announce|send-rp-discovery|autorp)( |$)/, 2],
  [/^(no )?ip mroute <network>/, 2],
  [/^(no )?ip route <network>/, 2],
  [/^(no )?ip dhcp excluded-address /, 3],
  [/^(no )?ipv6 route <prefix>/, 2],
];

export function vrfForms(commands: Command[]): Command[] {
  const again = (c: Command, syntax: string, help: string, at: number): Command => ({ ...c, syntax, help, run: (s, args) => on(s, vrfNamed(s, args[at]), (x) => c.run(x, args.filter((_, k) => k !== at))) });
  return commands.flatMap((c): Command[] => {
    if (/ vrf( |$)/.test(c.syntax)) return [];
    const bare = c.syntax.replace(/^no /, '');
    const no = bare === c.syntax ? '' : 'no ';
    if (/^(show|clear) ip bgp/.test(bare) && !/peer-group/.test(bare)) {
      const [verb, , , ...rest] = bare.split(' ');
      return [again(c, [verb, 'ip bgp vpnv4 vrf <vrf>', ...rest].join(' '), `${c.help}, in a VRF`, 0)];
    }
    const hit = MIRRORED.find(([re]) => re.test(c.syntax));
    if (!hit) return [];
    const words = bare.split(' ');
    const n = Math.min(hit[1], words.length);
    const at = words.slice(0, n).filter((w) => w.startsWith('<')).length;
    return [again(c, no + [...words.slice(0, n), 'vrf', '<vrf>', ...words.slice(n)].join(' '), `${c.help}, in a VRF`, at)];
  });
}

const target = (text: string | undefined): string => {
  const m = /^(?:(\d{1,10})|(\d{1,3}(?:\.\d{1,3}){3})):(\d{1,10})$/.exec(text ?? '');
  if (!m) throw wrong(text);
  return text!;
};

const enter = (oldStyle: boolean) => (s: Session, [name]: string[]): void => {
  const d = requireL3(s);
  const fresh = !d.vrfs.has(name!);
  const v = defineVrf(d, name!);
  if (fresh) v.oldStyle = oldStyle;
  if (oldStyle) v.families.add('ipv4');
  s.currentName = name!;
  s.mode = 'config-vrf';
};
const remove = (s: Session, [name]: string[]): string | void => {
  const d = requireL3(s);
  const v = vrfNamed(s, name);
  const said = v.interfaces.map((i) => moveInterface(d, i, undefined)).filter(Boolean);
  d.vrfs.delete(name!);
  return said.join('\n') || undefined;
};

/** `address-family ipv4 vrf <name>` in a routing process: the same protocol, run by the VRF. */
const family = (syntax: string, modes: Mode[], help: string, run: (s: Session, v: Vrf, as?: string) => void): Command => ({ syntax, modes, help, run: (s, [name, as]) => run(s, vrfNamed(s, name), as) });

export const VRF_COMMANDS: Command[] = [
  { syntax: 'vrf definition <name>', modes: CONFIG_MODES, help: 'VRF: a routing table, and a router, of its own', run: enter(false) },
  { syntax: 'no vrf definition <name>', modes: ['config'], help: 'Remove a VRF; its interfaces go back to the global table', run: remove },
  { syntax: 'ip vrf <name>', modes: CONFIG_MODES, help: 'VRF for IPv4 (older form of vrf definition)', run: enter(true) },
  { syntax: 'no ip vrf <name>', modes: ['config'], help: 'Remove a VRF', run: remove },
  { syntax: 'rd <rd>', modes: VRF, help: 'Route distinguisher, as <asn>:<n>', run: (s, [rd]) => {
    const v = current(s);
    const taken = [...requireL3(s).vrfs.values()].find((o) => o !== v && o.rd === target(rd));
    if (taken) throw new Error(`Cannot set RD, ${rd} is already in use by VRF ${taken.vrfName}`);
    v.rd = rd;
  } },
  ...['no rd', 'no rd <rd>'].map((syntax): Command => ({ syntax, modes: VRF, help: 'Remove the route distinguisher', run: (s) => void (current(s).rd = undefined) })),
  { syntax: 'description <text...>', modes: VRF, help: 'Describe the VRF', run: (s, [t]) => void (current(s).note = t) },
  { syntax: 'no description', modes: VRF, help: 'Remove the description', run: (s) => void (current(s).note = undefined) },
  ...(['export', 'import', 'both'] as const).flatMap((dir): Command[] => {
    const sets = (s: Session) => [...(dir !== 'import' ? [current(s).exportTargets] : []), ...(dir !== 'export' ? [current(s).importTargets] : [])];
    return [
      { syntax: `route-target ${dir} <target>`, modes: IN_VRF, help: `${dir === 'both' ? 'Export and import' : dir === 'export' ? 'Mark our routes with' : 'Take in routes marked with'} this community, as <asn>:<n>`, run: (s, [t]) => sets(s).forEach((x) => x.add(target(t))) },
      { syntax: `no route-target ${dir} <target>`, modes: IN_VRF, help: 'Remove the route target', run: (s, [t]) => sets(s).forEach((x) => x.delete(t!)) },
    ];
  }),
  ...(['ipv4', 'ipv6'] as const).flatMap((v): Command[] => [
    { syntax: `address-family ${v}`, modes: IN_VRF, help: `The VRF carries ${v === 'ipv4' ? 'IPv4' : 'IPv6'}`, run: (s) => {
      current(s).families.add(v);
      s.mode = 'config-vrf-af';
    } },
    { syntax: `no address-family ${v}`, modes: VRF, help: 'Remove the address family', run: (s) => void current(s).families.delete(v) },
  ]),
  { syntax: 'exit-address-family', modes: ['config-vrf-af'], help: 'Back to the VRF', run: (s) => void (s.mode = 'config-vrf') },
  ...['vrf forwarding <name>', 'ip vrf forwarding <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Put the interface in a VRF (its address goes)', run: (s, [name]) => moveInterface(requireL3(s), layer3(s), name) })),
  ...['no vrf forwarding', 'no vrf forwarding <name>', 'no ip vrf forwarding', 'no ip vrf forwarding <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Back to the global routing table (its address goes)', run: (s) => moveInterface(requireL3(s), iface(s), undefined) })),

  // ---- routing protocols in a VRF
  { syntax: 'router ospf <pid> vrf <vrf>', modes: ['config', 'config-router', 'config-router-rip', 'config-router-eigrp', 'config-router-bgp', 'config-route-map'], help: 'OSPF process of a VRF', run: (s, [pid, name]) => {
    const d = requireRouting(s);
    const n = int(pid, 1, 65535);
    const v = vrfNamed(s, name);
    if (d.ospf.has(n) || [...d.vrfs.values()].some((o) => o !== v && o.ospf.has(n))) throw new Error(`OSPF process ${n} is already in use in another VRF`);
    s.currentOspf = v.ospfProcess(n);
    s.mode = 'config-router';
  } },
  { syntax: 'no router ospf <pid> vrf <vrf>', modes: ['config'], help: 'Remove the OSPF process of a VRF', run: (s, [pid, name]) => {
    const v = vrfNamed(s, name);
    v.ospf.get(int(pid, 1, 65535))?.reset();
    v.ospf.delete(int(pid, 1, 65535));
  } },
  family('address-family ipv4 vrf <vrf>', ['config-router-rip'], 'RIP in a VRF', (s, v) => void (s.currentRip = v.ripProcess())),
  ...['address-family ipv4 vrf <vrf> autonomous-system <as>', 'address-family ipv4 unicast vrf <vrf> autonomous-system <as>'].map((syntax) => family(syntax, ['config-router-eigrp', 'config-router-named'], 'EIGRP in a VRF', (s, v, as) => {
    const n = int(as, 1, 65535);
    const p = v.eigrpProcess(n);
    if (s.mode === 'config-router-named') {
      p.name = s.currentName;
      s.mode = 'config-router-eigrp-af';
    }
    s.currentEigrp = p;
  })),
  ...(['ipv4', 'ipv6'] as const).map((v6) => family(`address-family ${v6} vrf <vrf>`, ['config-router-bgp', 'config-router-af'], `BGP in a VRF, ${v6 === 'ipv4' ? 'IPv4' : 'IPv6'}`, (s, v) => {
    const as = requireL3(s).bgp?.as ?? s.currentBgp!.as;
    s.currentBgp = v.bgpProcess(as);
    s.currentBgp.family(v6, true);
    s.currentFamily = v6;
    s.mode = 'config-router-af';
  })),
  { syntax: 'no address-family ipv4 vrf <vrf>', modes: ['config-router-bgp', 'config-router-rip', 'config-router-eigrp'], help: 'Remove the protocol from a VRF', run: (s, [name]) => {
    const v = vrfNamed(s, name);
    if (s.mode === 'config-router-bgp') {
      v.bgp?.reset();
      v.bgp = undefined;
    } else if (s.mode === 'config-router-rip') v.rip = undefined;
    else {
      for (const p of v.eigrp.values()) p.reset('EIGRP removed');
      v.eigrp.clear();
    }
  } },
  { syntax: 'no address-family ipv6 vrf <vrf>', modes: ['config-router-bgp'], help: 'Remove BGP for IPv6 from a VRF', run: (s, [name]) => void vrfNamed(s, name).bgp?.removeFamily('ipv6') },
  { syntax: 'exit-address-family', modes: ['config-router-rip', 'config-router-eigrp'], help: 'From a VRF back to the process', run: leaveVrf },
  { syntax: 'vrf <name>', modes: ['dhcp-config'], help: 'The pool serves clients in this VRF', run: (s, [name]) => {
    const d = requireL3(s);
    const pool = s.currentPool!;
    for (const server of [d.dhcpServer, ...[...d.vrfs.values()].map((v) => v.dhcpServer)]) server.pools.delete(pool.name);
    vrfNamed(s, name).dhcpServer.pools.set(pool.name, pool);
  } },

  // ---- looking
  ...['show vrf', 'show vrf brief', 'show ip vrf'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'VRFs and their interfaces', run: (s) => showVrf(requireL3(s)) })),
  ...['show vrf detail', 'show ip vrf detail'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'VRFs with route targets', run: (s) => showDetail(requireL3(s)) })),
  ...['show vrf interfaces', 'show ip vrf interfaces'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Interfaces in VRFs', run: (s) => showInterfaces(requireL3(s)) })),
];

export function layer3(s: Session): Interface {
  const i = iface(s);
  if (i.kind === 'port-channel' && !i.routed && !(s.device instanceof Router)) throw new Error(INVALID);
  if (i.kind === 'physical' && !i.routed && !(s.device instanceof Router)) throw new Error(INVALID);
  return i;
}

function showVrf(d: L3Device): string {
  if (!d.vrfs.size) return '';
  const out = ['  Name                             Default RD            Protocols   Interfaces'];
  for (const v of d.vrfs.values()) {
    const names = v.interfaces.map((i) => shortName(i.name));
    out.push(`  ${v.vrfName.padEnd(33)}${(v.rd ?? '<not set>').padEnd(22)}${[...v.families].sort().join(',').padEnd(12)}${names[0] ?? ''}`.trimEnd());
    for (const n of names.slice(1)) out.push(`${' '.repeat(69)}${n}`);
  }
  return out.join('\n');
}

function showDetail(d: L3Device): string {
  const list = (x: Set<string>) => (x.size ? [...x].map((t) => `RT:${t}`).join('    ') : '');
  return ([...d.vrfs.values()] as Vrf[]).map((v, k) => [
    `VRF ${v.vrfName} (VRF Id = ${k + 1}); default RD ${v.rd ?? '<not set>'}; default VPNID <not set>`,
    ...(v.note ? [`  Description: ${v.note}`] : []),
    `  ${v.oldStyle ? 'Old' : 'New'} CLI format, supports ${v.oldStyle ? 'IPv4 only' : 'multiple address-families'}`,
    v.interfaces.length ? `  Interfaces:\n    ${v.interfaces.map((i) => shortName(i.name).padEnd(24)).join(' ').trimEnd()}` : '  No interfaces',
    ...[...v.families].sort().flatMap((f) => [
      `Address family ${f} unicast (Table ID = 0x${(k + 1).toString(16).toUpperCase()}):`,
      ...(v.exportTargets.size ? ['  Export VPN route-target communities', `    ${list(v.exportTargets)}`] : ['  No Export VPN route-target communities']),
      ...(v.importTargets.size ? ['  Import VPN route-target communities', `    ${list(v.importTargets)}`] : ['  No Import VPN route-target communities']),
      '  No import route-map',
    ]),
  ].join('\n')).join('\n\n');
}

function showInterfaces(d: L3Device): string {
  return ['Interface              IP-Address      VRF                              Protocol', ...([...d.vrfs.values()] as Vrf[]).flatMap((v) => v.interfaces.map((i) => `${shortName(i.name).padEnd(23)}${(i.ip?.address ?? 'unassigned').padEnd(16)}${v.vrfName.padEnd(33)}${i.isUp ? 'up' : 'down'}`))].join('\n');
}

// ---------------------------------------------------------------- running-config

export function vrfConfig(d: L3Device): string[] {
  return ([...d.vrfs.values()] as Vrf[]).flatMap((v) => {
    const targets = [...[...v.exportTargets].map((t) => ` route-target export ${t}`), ...[...v.importTargets].map((t) => ` route-target import ${t}`)];
    return [
      `${v.oldStyle ? 'ip vrf' : 'vrf definition'} ${v.vrfName}`,
      ...(v.note ? [` description ${v.note}`] : []),
      ...(v.rd ? [` rd ${v.rd}`] : []),
      ...targets,
      ...(v.oldStyle ? [] : [...v.families].sort().flatMap((f) => [' !', ` address-family ${f}`, ' exit-address-family'])),
      '!',
    ];
  });
}

/** What a VRF adds inside `router rip`, `router eigrp` and `router bgp` of the device. */
export function vrfFamilies(d: L3Device, protocol: 'rip' | 'eigrp' | 'bgp'): string[] {
  const body = (lines: string[]) => lines.slice(1).filter((l) => l !== '!' && l.trim() !== 'bgp log-neighbor-changes').map((l) => ` ${l}`);
  return ([...d.vrfs.values()] as Vrf[]).flatMap((v) => {
    const wrap = (head: string, lines: string[]) => [' !', ` address-family ${head}`, ...lines, ' exit-address-family'];
    if (protocol === 'rip') return v.rip ? wrap(`ipv4 vrf ${v.vrfName}`, body(v.rip.config())) : [];
    if (protocol === 'eigrp') return [...v.eigrp.values()].filter((p) => p.name === undefined).flatMap((p) => wrap(`ipv4 vrf ${v.vrfName} autonomous-system ${p.as}`, body(p.config())));
    if (!v.bgp) return [];
    const lines = v.bgp.config();
    const six = lines.indexOf(' address-family ipv6');
    const end = six < 0 ? -1 : lines.indexOf(' exit-address-family', six);
    const four = six < 0 ? lines : [...lines.slice(0, six - 1), ...lines.slice(end + 1)];
    // The IPv4 family of the VRF is the block itself.
    const flat = body(four).filter((l) => l !== '  !' && l !== '  address-family ipv4' && l !== '  exit-address-family').map((l) => l.replace(/^ {3}/, '  '));
    return [...wrap(`ipv4 vrf ${v.vrfName}`, flat), ...(six < 0 ? [] : wrap(`ipv6 vrf ${v.vrfName}`, lines.slice(six + 1, end)))];
  });
}
