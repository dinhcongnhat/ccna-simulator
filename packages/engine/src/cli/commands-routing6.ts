import { leaveVrf } from './commands-vrf';
import { iosIpv6, compareIpv6 } from '../core/ipv6';
import type { BgpFamily, Lsa, RouterLsa } from '../core/frames';
import type { Interface, InterfaceEigrpConfig, InterfaceOspfConfig } from '../devices/device';
import type { IpDevice } from '../devices/ip-device';
import { L3Device } from '../devices/l3-device';
import { ipv6View } from '../ipv6/view';
import { FAMILY_NAMES, type BgpProcess, type BgpTable } from '../routing/bgp';
import type { EigrpProcess } from '../routing/eigrp';
import { showIpOspf, type OspfInterface, type OspfProcess } from '../routing/ospf';
import { interfaceStatus } from './show';
import { area, ipsecKey } from './commands-ospf';
import { known, ROUTERS, running } from './commands-routing';
import { networkAddress, parsePrefix } from '../core/addressing';
import { EXEC, IF_MODES, INVALID, NoSuchCommand, abbrev, iface, int, requireL3, requireRouting, type Command, type Mode, type Session } from './common';

/** Routing for IPv6 (OSPFv3, EIGRP, RIPng, BGP), address families, and EIGRP named mode. */

const AF_IF: Mode[] = ['config-router-af-if'];

function routing6(s: Session): L3Device {
  const r = requireRouting(s);
  if (!r.routesIpv6) throw new Error('IPv6 routing not enabled');
  return r;
}

function setOspf6(s: Session, patch: Partial<InterfaceOspfConfig>): void {
  const i = iface(s);
  i.ospf6 = { ...i.ospf6, ...patch };
  for (const k of Object.keys(patch) as (keyof InterfaceOspfConfig)[]) if (patch[k] === undefined) delete i.ospf6[k];
}

function setEigrp6(i: Interface, as: number, patch: Partial<InterfaceEigrpConfig>): void {
  i.eigrp6 = { ...i.eigrp6, [as]: { ...i.eigrp6?.[as], ...patch } };
}

/** `ip` in the IPv4 form of a per-interface OSPF number, `ipv6` here. */
const ospfNumber = (word: string, key: 'cost' | 'priority' | 'helloInterval' | 'deadInterval', lo: number, hi: number, help: string): Command[] => [
  { syntax: `ipv6 ospf ${word} <${lo}-${hi}>`, modes: IF_MODES, help, run: (s, [n]) => setOspf6(s, { [key]: int(n, lo, hi) }) },
  { syntax: `no ipv6 ospf ${word}`, modes: IF_MODES, help: `Default ${word}`, run: (s) => setOspf6(s, { [key]: undefined }) },
];

/** The settings of the interface named by `af-interface`; undefined for `default`. */
function target(s: Session): { p: EigrpProcess; i?: Interface } {
  return { p: s.currentEigrp!, i: s.currentInterface };
}

function perInterface(s: Session, patch: Partial<InterfaceEigrpConfig>): void {
  const { p, i } = target(s);
  const merge = (had: InterfaceEigrpConfig | undefined) => Object.fromEntries(Object.entries({ ...had, ...patch }).filter(([, v]) => v !== undefined)) as InterfaceEigrpConfig;
  if (!i) p.defaults = merge(p.defaults);
  else if (p.v6) i.eigrp6 = { ...i.eigrp6, [p.as]: merge(i.eigrp6?.[p.as]) };
  else i.eigrp = { ...i.eigrp, [p.as]: merge(i.eigrp?.[p.as]) };
}

function enterFamily(s: Session, family: BgpFamily): void {
  s.currentBgp!.family(family, true);
  s.currentFamily = family;
  s.mode = 'config-router-af';
}

function eigrpFamily(s: Session, v6: boolean, asText: string | undefined): void {
  const r = v6 ? routing6(s) : requireRouting(s);
  const as = int(asText, 1, 65535);
  const had = (v6 ? r.eigrp6 : r.eigrp).get(as);
  if (had && had.name !== s.currentName) throw new Error(`EIGRP-IPv${v6 ? 6 : 4} address-family for autonomous-system ${as} already configured`);
  const p = v6 ? r.eigrp6Process(as) : r.eigrpProcess(as);
  p.name = s.currentName;
  s.currentEigrp = p;
  s.mode = 'config-router-eigrp-af';
}

const summary6 = (s: Session, text: string | undefined, mask: string | undefined, add: boolean): void => {
  const { p, i } = target(s);
  if (!i) throw new Error(INVALID);
  const [address = '', len] = text!.split('/');
  const prefix = p.v6 ? int(len, 0, 128) : parsePrefix(mask ?? '');
  const network = networkAddress(address, prefix);
  const have = ((p.v6 ? i.eigrp6 : i.eigrp)?.[p.as]?.summaries ?? []).filter((x) => x.network !== network || x.prefix !== prefix);
  perInterface(s, { summaries: add ? [...have, { network, prefix }] : have });
};

const table6 = (s: Session, family: BgpFamily): BgpTable => {
  const t = running(s).family(family);
  if (!t) throw new Error(`BGP: ${FAMILY_NAMES[family]} is not configured`);
  return t;
};

const showFamily = (name: string, family: BgpFamily): Command[] => [
  { syntax: `show bgp ${name}`, modes: EXEC, help: `BGP table, ${FAMILY_NAMES[family]}`, run: (s) => table6(s, family).showTable() },
  { syntax: `show bgp ${name} summary`, modes: EXEC, help: 'Summary of BGP neighbor status', run: (s) => table6(s, family).showSummary() },
  { syntax: `show bgp ${name} neighbors`, modes: EXEC, help: 'BGP neighbors', run: (s) => [...running(s).neighbors.values()].filter((n) => table6(s, family).of(n).active).map((n) => table6(s, family).showNeighbor(n)).join('\n\n') },
  { syntax: `show bgp ${name} neighbors <ip> advertised-routes`, modes: EXEC, help: 'Routes advertised to a neighbor', run: (s, [a]) => table6(s, family).showNeighborRoutes(known(s, a), 'out') },
  { syntax: `show bgp ${name} neighbors <ip> routes`, modes: EXEC, help: 'Routes accepted from a neighbor', run: (s, [a]) => table6(s, family).showNeighborRoutes(known(s, a), 'in') },
];

export const ROUTING6_COMMANDS: Command[] = [
  // ------------------------------------------------------------- OSPFv3
  { syntax: 'ipv6 router ospf <pid>', modes: ROUTERS, help: 'OSPFv3 routing process', run: (s, [pid]) => {
    s.currentOspf = routing6(s).ospf6Process(int(pid, 1, 65535));
    s.mode = 'config-rtr';
  } },
  { syntax: 'no ipv6 router ospf <pid>', modes: ['config'], help: 'Remove an OSPFv3 process', run: (s, [pid]) => {
    const r = requireL3(s);
    r.ospf6.get(int(pid, 1, 65535))?.reset();
    r.ospf6.delete(Number(pid));
  } },
  { syntax: 'ipv6 ospf <pid> area <area>', modes: IF_MODES, help: 'Enable OSPFv3 on this interface', run: (s, [pid, a]) => {
    routing6(s).ospf6Process(int(pid, 1, 65535));
    setOspf6(s, { process: { pid: Number(pid), area: area(a) } });
  } },
  { syntax: 'no ipv6 ospf <pid> area <area>', modes: IF_MODES, help: 'Disable OSPFv3 on this interface', run: (s) => setOspf6(s, { process: undefined }) },
  ...ospfNumber('cost', 'cost', 1, 65535, 'Interface cost'),
  ...ospfNumber('priority', 'priority', 0, 255, 'DR election priority (0 = never DR)'),
  ...ospfNumber('hello-interval', 'helloInterval', 1, 65535, 'Seconds between hellos'),
  ...ospfNumber('dead-interval', 'deadInterval', 1, 65535, 'Seconds before a silent neighbor is declared down'),
  { syntax: 'ipv6 ospf network <type>', modes: IF_MODES, help: 'broadcast | point-to-point', choices: ['broadcast', 'point-to-point'], run: (s, [t]) => {
    const network = (['broadcast', 'point-to-point'] as const).find((x) => abbrev(t, x));
    if (!network) throw new Error(INVALID);
    setOspf6(s, { network });
  } },
  { syntax: 'no ipv6 ospf network', modes: IF_MODES, help: 'Network type from the interface', run: (s) => setOspf6(s, { network: undefined }) },
  { syntax: 'ipv6 ospf authentication ipsec spi <spi> md5 <key>', modes: IF_MODES, help: 'Authenticate with IPsec; the same SPI and key at both ends', run: (s, [spi, key]) => setOspf6(s, { auth: 'message-digest', mdKeys: [ipsecKey(spi, key)] }) },
  { syntax: 'no ipv6 ospf authentication', modes: IF_MODES, help: 'As the area says', run: (s) => setOspf6(s, { auth: undefined, mdKeys: undefined }) },
  { syntax: 'show ipv6 ospf', modes: EXEC, help: 'OSPFv3 process summary', run: (s) => each(s).map((p) => showIpOspf(p).replace('"ospf ', '"ospfv3 ')).join('\n\n') },
  { syntax: 'show ipv6 ospf neighbor', modes: EXEC, help: 'OSPFv3 neighbors and adjacency state', run: (s) => each(s).map(showNeighbor6).join('\n') },
  { syntax: 'show ipv6 ospf interface', modes: EXEC, help: 'OSPFv3 settings per interface', run: (s) => each(s).flatMap((p) => [...p.ifaces.values()].map((oi) => showInterface6(p, oi))).join('\n') },
  { syntax: 'show ipv6 ospf interface <name...>', modes: EXEC, help: 'brief | <interface>', choices: ['brief'], run: (s, [name]) => {
    if (abbrev(name, 'brief')) return ['Interface    PID   Area            Intf ID    Cost  State Nbrs F/C', ...each(s).flatMap((p) => [...p.ifaces.values()].map((oi) => brief6(p, oi)))].join('\n');
    const r = requireL3(s);
    const v = ipv6View(r.ipv6, r.iface(name!));
    for (const p of each(s)) if (p.ifaces.has(v)) return showInterface6(p, p.ifaces.get(v)!);
    return `%OSPFv3: OSPFv3 not enabled on ${v.name}`;
  } },
  { syntax: 'show ipv6 ospf database', modes: EXEC, help: 'Link-state database', run: (s) => each(s).map((p) => database6(p, s.device.network?.scheduler.now ?? 0)).join('\n') },
  { syntax: 'clear ipv6 ospf process', modes: ['privileged'], help: 'Restart OSPFv3', run: (s) => {
    for (const p of requireL3(s).ospf6.values()) p.reset();
    return 'Reset ALL OSPFv3 processes? [no]: yes';
  } },

  // ------------------------------------------------------------- RIPng
  { syntax: 'ipv6 router rip <name>', modes: ROUTERS, help: 'RIP for IPv6 (RIPng) process', run: (s, [n]) => {
    s.currentRip = routing6(s).rip6Process(n!);
    s.mode = 'config-rtr-rip';
  } },
  { syntax: 'no ipv6 router rip <name>', modes: ['config'], help: 'Remove RIPng', run: (s, [n]) => {
    const r = requireL3(s);
    r.rip6.delete(n!);
    for (const i of r.interfaces) if (i.rip6) i.rip6 = i.rip6.filter((x) => x !== n);
  } },
  { syntax: 'ipv6 rip <name> enable', modes: IF_MODES, help: 'Run RIPng on this interface', run: (s, [n]) => {
    routing6(s).rip6Process(n!);
    const i = iface(s);
    if (!i.rip6?.includes(n!)) i.rip6 = [...(i.rip6 ?? []), n!];
  } },
  { syntax: 'no ipv6 rip <name> enable', modes: IF_MODES, help: 'Stop RIPng on this interface', run: (s, [n]) => void (iface(s).rip6 = iface(s).rip6?.filter((x) => x !== n)) },
  { syntax: 'show ipv6 rip', modes: EXEC, help: 'RIPng processes', run: (s) => [...requireL3(s).rip6.values()].map((p) => [`RIP process "${p.name}", port 521, multicast-group FF02::9`, `     Administrative distance is ${p.distance}. Maximum paths is 16`, '     Updates every 30 seconds, expire after 180', '     Holddown lasts 0 seconds, garbage collect after 120', '     Split horizon is on; poison reverse is off', '  Interfaces:', ...p.interfaces().map((i) => `    ${i.name}`), '  Redistribution:', ...(p.redistribute.size ? [...p.redistribute.values()].map((x) => `    ${x.protocol}`) : ['    None'])].join('\n')).join('\n') },
  { syntax: 'show ipv6 rip database', modes: EXEC, help: 'RIPng routes', run: (s) => [...requireL3(s).rip6.values()].map((p) => `RIP process "${p.name}", local RIB\n${p.showDatabase()}`).join('\n') },

  // ------------------------------------------------------------- EIGRP for IPv6
  { syntax: 'ipv6 router eigrp <as>', modes: ROUTERS, help: 'EIGRP for IPv6', run: (s, [as]) => {
    s.currentEigrp = routing6(s).eigrp6Process(int(as, 1, 65535));
    s.mode = 'config-rtr-eigrp';
  } },
  { syntax: 'no ipv6 router eigrp <as>', modes: ['config'], help: 'Remove an EIGRP process', run: (s, [as]) => {
    const r = requireL3(s);
    r.eigrp6.get(int(as, 1, 65535))?.reset('EIGRP removed');
    r.eigrp6.delete(Number(as));
  } },
  { syntax: 'ipv6 eigrp <as>', modes: IF_MODES, help: 'Run EIGRP for IPv6 on this interface', run: (s, [as]) => {
    routing6(s).eigrp6Process(int(as, 1, 65535));
    setEigrp6(iface(s), Number(as), { enabled: true });
  } },
  { syntax: 'no ipv6 eigrp <as>', modes: IF_MODES, help: 'Stop EIGRP for IPv6 here', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { enabled: undefined }) },
  { syntax: 'ipv6 hello-interval eigrp <as> <seconds>', modes: IF_MODES, help: 'EIGRP hello interval', run: (s, [as, n]) => setEigrp6(iface(s), int(as, 1, 65535), { hello: int(n, 1, 65535) }) },
  { syntax: 'no ipv6 hello-interval eigrp <as>', modes: IF_MODES, help: 'Default EIGRP hello time', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { hello: undefined }) },
  { syntax: 'ipv6 hold-time eigrp <as> <seconds>', modes: IF_MODES, help: 'EIGRP hold time', run: (s, [as, n]) => setEigrp6(iface(s), int(as, 1, 65535), { hold: int(n, 1, 65535) }) },
  { syntax: 'no ipv6 hold-time eigrp <as>', modes: IF_MODES, help: 'Default EIGRP hold time', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { hold: undefined }) },
  { syntax: 'ipv6 authentication mode eigrp <as> md5', modes: IF_MODES, help: 'Keyed message digest', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { authMode: 'md5' }) },
  { syntax: 'no ipv6 authentication mode eigrp <as> md5', modes: IF_MODES, help: 'No authentication', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { authMode: undefined }) },
  { syntax: 'ipv6 authentication key-chain eigrp <as> <chain>', modes: IF_MODES, help: 'Key chain with the authentication keys', run: (s, [as, c]) => setEigrp6(iface(s), int(as, 1, 65535), { keyChain: c }) },
  { syntax: 'no ipv6 authentication key-chain eigrp <as> <chain>', modes: IF_MODES, help: 'Remove the key chain', run: (s, [as]) => setEigrp6(iface(s), int(as, 1, 65535), { keyChain: undefined }) },
  ...([true, false] as const).map((add): Command => ({ syntax: `${add ? '' : 'no '}ipv6 summary-address eigrp <as> <prefix>`, modes: IF_MODES, help: add ? 'Perform address summarization' : 'Advertise the parts again', run: (s, [as, text]) => {
    const [address = '', len] = text!.split('/');
    const prefix = int(len, 0, 128);
    const network = networkAddress(address, prefix);
    const rest = (iface(s).eigrp6?.[int(as, 1, 65535)]?.summaries ?? []).filter((x) => x.network !== network || x.prefix !== prefix);
    setEigrp6(iface(s), Number(as), { summaries: add ? [...rest, { network, prefix }] : rest });
  } })),
  ...(['neighbors', 'topology', 'interfaces', 'traffic'] as const).map((what): Command => ({ syntax: `show ipv6 eigrp ${what}`, modes: EXEC, help: `EIGRP for IPv6: ${what}`, run: (s) => [...requireL3(s).eigrp6.values()].map((p) => (what === 'neighbors' ? p.showNeighbors() : what === 'interfaces' ? p.showInterfaces() : what === 'traffic' ? p.showTraffic() : p.showTopology())).join('\n\n') })),
  { syntax: 'clear ipv6 eigrp neighbors', modes: ['privileged'], help: 'Reset all EIGRP adjacencies', run: (s) => {
    for (const p of requireL3(s).eigrp6.values()) p.reset();
  } },

  // ------------------------------------------------------------- EIGRP named mode
  { syntax: 'address-family ipv4 unicast autonomous-system <as>', modes: ['config-router-named'], help: 'EIGRP for IPv4 in this instance', run: (s, [as]) => eigrpFamily(s, false, as) },
  { syntax: 'address-family ipv4 autonomous-system <as>', modes: ['config-router-named'], help: 'EIGRP for IPv4 in this instance', run: (s, [as]) => eigrpFamily(s, false, as) },
  { syntax: 'address-family ipv6 unicast autonomous-system <as>', modes: ['config-router-named'], help: 'EIGRP for IPv6 in this instance', run: (s, [as]) => eigrpFamily(s, true, as) },
  { syntax: 'address-family ipv6 autonomous-system <as>', modes: ['config-router-named'], help: 'EIGRP for IPv6 in this instance', run: (s, [as]) => eigrpFamily(s, true, as) },
  ...(['ipv4', 'ipv6'] as const).map((v): Command => ({ syntax: `no address-family ${v} unicast autonomous-system <as>`, modes: ['config-router-named'], help: 'Remove an address family', run: (s, [as]) => {
    const map = v === 'ipv6' ? requireL3(s).eigrp6 : requireL3(s).eigrp;
    const p = map.get(int(as, 1, 65535));
    if (p?.name !== s.currentName) return;
    p!.reset('EIGRP removed');
    map.delete(p!.as);
  } })),
  { syntax: 'af-interface <name...>', modes: ['config-router-eigrp-af'], help: 'default, or an interface: timers, authentication, summaries', choices: ['default'], run: (s, [n]) => {
    s.currentInterface = abbrev(n, 'default') ? undefined : requireL3(s).iface(n!);
    s.mode = 'config-router-af-if';
  } },
  { syntax: 'topology base', modes: ['config-router-eigrp-af'], help: 'Metrics, redistribution and load balancing', run: (s) => void (s.mode = 'config-router-af-topo') },
  { syntax: 'exit-af-interface', modes: AF_IF, help: 'Back to the address family', run: (s) => void (s.mode = 'config-router-eigrp-af') },
  { syntax: 'exit-af-topology', modes: ['config-router-af-topo'], help: 'Back to the address family', run: (s) => void (s.mode = 'config-router-eigrp-af') },
  { syntax: 'hello-interval <seconds>', modes: AF_IF, help: 'EIGRP hello interval', run: (s, [n]) => perInterface(s, { hello: int(n, 1, 65535) }) },
  { syntax: 'no hello-interval', modes: AF_IF, help: 'Default hello time', run: (s) => perInterface(s, { hello: undefined }) },
  { syntax: 'hold-time <seconds>', modes: AF_IF, help: 'EIGRP hold time', run: (s, [n]) => perInterface(s, { hold: int(n, 1, 65535) }) },
  { syntax: 'no hold-time', modes: AF_IF, help: 'Default hold time', run: (s) => perInterface(s, { hold: undefined }) },
  { syntax: 'authentication mode md5', modes: AF_IF, help: 'Keyed message digest', run: (s) => perInterface(s, { authMode: 'md5', shaKey: undefined }) },
  { syntax: 'authentication mode hmac-sha-256 <password>', modes: AF_IF, help: 'HMAC-SHA-256 with this password', run: (s, [k]) => perInterface(s, { authMode: 'md5', shaKey: k }) },
  { syntax: 'authentication mode hmac-sha-256 <0-7> <password>', modes: AF_IF, help: '0: the password as it is', run: (s, [t, k]) => {
    if (t !== '0') throw new Error('Only an unencrypted password (type 0) can be typed here');
    perInterface(s, { authMode: 'md5', shaKey: k });
  } },
  { syntax: 'no authentication mode', modes: AF_IF, help: 'No authentication', run: (s) => perInterface(s, { authMode: undefined, shaKey: undefined }) },
  { syntax: 'authentication key-chain <chain>', modes: AF_IF, help: 'Key chain with the authentication keys', run: (s, [c]) => perInterface(s, { keyChain: c }) },
  { syntax: 'no authentication key-chain', modes: AF_IF, help: 'Remove the key chain', run: (s) => perInterface(s, { keyChain: undefined }) },
  { syntax: 'summary-address <network>', modes: AF_IF, help: 'Summarize, as X:X::/n', run: (s, [n]) => summary6(s, n, undefined, true) },
  { syntax: 'summary-address <network> <mask>', modes: AF_IF, help: 'Summarize, with a mask', run: (s, [n, m]) => summary6(s, n, m, true) },
  { syntax: 'no summary-address <network>', modes: AF_IF, help: 'Advertise the parts again', run: (s, [n]) => summary6(s, n, undefined, false) },
  { syntax: 'no summary-address <network> <mask>', modes: AF_IF, help: 'Advertise the parts again', run: (s, [n, m]) => summary6(s, n, m, false) },
  { syntax: 'split-horizon', modes: AF_IF, help: 'Do not send routes back where they came from (the default)', run: (s) => perInterface(s, { splitHorizon: undefined }) },
  { syntax: 'no split-horizon', modes: AF_IF, help: 'Send routes back out where they came from', run: (s) => perInterface(s, { splitHorizon: false }) },
  { syntax: 'next-hop-self', modes: AF_IF, help: 'Announce this router as the next hop (the default)', run: (s) => perInterface(s, { nextHopSelf: undefined }) },
  { syntax: 'no next-hop-self', modes: AF_IF, help: 'Keep the real next hop', run: (s) => perInterface(s, { nextHopSelf: false }) },
  ...([true, false] as const).map((on): Command => ({ syntax: `${on ? '' : 'no '}passive-interface`, modes: AF_IF, help: on ? 'Suppress address family hellos here' : 'Send hellos here', run: (s) => target(s).p.passive.set(target(s).i?.name, on) })),
  ...([true, false] as const).map((on): Command => ({ syntax: `${on ? '' : 'no '}shutdown`, modes: AF_IF, help: on ? 'Leave this interface out of the address family' : 'Take this interface in', run: (s) => {
    if (!target(s).p.v6) throw new NoSuchCommand();
    // An interface that says nothing itself follows `default`.
    const { p, i } = target(s);
    perInterface(s, { enabled: on ? false : i && p.defaults.enabled === false ? true : undefined });
  } })),

  // ------------------------------------------------------------- BGP address families
  { syntax: 'address-family ipv4', modes: ['config-router-bgp', 'config-router-af'], help: 'IPv4 unicast', run: (s) => {
    leaveVrf(s);
    enterFamily(s, 'ipv4');
  } },
  { syntax: 'address-family ipv4 unicast', modes: ['config-router-bgp', 'config-router-af'], help: 'IPv4 unicast', run: (s) => {
    leaveVrf(s);
    enterFamily(s, 'ipv4');
  } },
  ...['address-family ipv6', 'address-family ipv6 unicast'].map((syntax): Command => ({ syntax, modes: ['config-router-bgp', 'config-router-af'], help: 'IPv6 unicast', run: (s) => {
    routing6(s);
    enterFamily(s, 'ipv6');
  } })),
  ...['address-family vpnv4', 'address-family vpnv4 unicast'].map((syntax): Command => ({ syntax, modes: ['config-router-bgp', 'config-router-af'], help: 'Routes of the VRFs, to the other provider edge routers', run: (s) => {
    leaveVrf(s);
    enterFamily(s, 'vpnv4');
  } })),
  ...['address-family vpnv6', 'address-family vpnv6 unicast'].map((syntax): Command => ({ syntax, modes: ['config-router-bgp', 'config-router-af'], help: 'IPv6 routes of the VRFs, to the other provider edge routers', run: (s) => {
    leaveVrf(s);
    enterFamily(s, 'vpnv6');
  } })),
  { syntax: 'no address-family vpnv6', modes: ['config-router-bgp'], help: 'Remove the VPNv6 address family', run: (s) => s.currentBgp!.removeFamily('vpnv6') },
  { syntax: 'no address-family vpnv4', modes: ['config-router-bgp'], help: 'Remove the VPNv4 address family', run: (s) => s.currentBgp!.removeFamily('vpnv4') },
  { syntax: 'no address-family ipv6', modes: ['config-router-bgp'], help: 'Remove the IPv6 address family', run: (s) => s.currentBgp!.removeFamily('ipv6') },
  { syntax: 'exit-address-family', modes: ['config-router-af', 'config-router-eigrp-af', 'config-router-af-if', 'config-router-af-topo'], help: 'Exit from address family configuration mode', run: (s) => leaveFamily(s) },
  ...showFamily('ipv6 unicast', 'ipv6'),
  { syntax: 'show bgp all summary', modes: EXEC, help: 'Every address family', run: (s) => running(s).families.map((t) => `For address family: ${FAMILY_NAMES[t.family_]}\n${t.showSummary()}`).join('\n\n') },
  { syntax: 'show ip bgp peer-group', modes: EXEC, help: 'BGP peer groups and their members', run: (s) => groups(running(s)) },
  { syntax: 'show ipv6 protocols', modes: EXEC, help: 'IPv6 routing protocols', run: (s) => {
    const r = requireL3(s);
    const on = (enabled: (v: Interface) => boolean) => r.interfaces.filter((i) => enabled(ipv6View(r.ipv6, i))).map((i) => `    ${i.name}`);
    return [
      'IPv6 Routing Protocol is "connected"',
      'IPv6 Routing Protocol is "static"',
      ...[...r.rip6.values()].flatMap((p) => [`IPv6 Routing Protocol is "rip ${p.name}"`, '  Interfaces:', ...on((v) => p.enabled(v))]),
      ...[...r.eigrp6.values()].flatMap((p) => [`IPv6 Routing Protocol is "eigrp ${p.as}"`, `  Router-ID: ${p.routerId}`, '  Interfaces:', ...on((v) => p.enabled(v))]),
      ...[...r.ospf6.values()].flatMap((p) => [`IPv6 Routing Protocol is "ospf ${p.pid}"`, `  Router ID ${p.routerId ?? '0.0.0.0'}`, ...p.areas.flatMap((a) => [`  Interfaces (Area ${a}):`, ...on((v) => p.ifaces.get(v)?.area === a)])]),
      ...(r.bgp?.family('ipv6') ? [`IPv6 Routing Protocol is "bgp ${r.bgp.as}"`] : []),
    ].join('\n');
  } },
];

function leaveFamily(s: Session): void {
  leaveVrf(s);
  s.mode = s.mode === 'config-router-af' ? 'config-router-bgp' : 'config-router-named';
}

function groups(p: BgpProcess): string {
  return [...p.groups.values()].map((g) => [
    `BGP peer-group is ${g.address}${g.remoteAs ? `,  remote AS ${g.remoteAs}` : ''}`,
    '  BGP version 4',
    `  Default information originate, default ${g.defaultOriginate ? 'sent' : 'not sent'}`,
    ...(g.updateSource ? [`  Update source is ${g.updateSource}`] : []),
    `  Members: ${[...p.neighbors.values()].filter((n) => n.group === g.address).map((n) => n.address).join(' ') || 'none'}`,
  ].join('\n')).join('\n\n');
}

function each(s: Session): OspfProcess[] {
  return [...requireL3(s).ospf6.values()];
}

// ---------------------------------------------------------------- OSPFv3 output

const heading = (p: OspfProcess) => `            OSPFv3 Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`;

function showNeighbor6(p: OspfProcess): string {
  const rows = p.neighbors().map(({ oi, n }) => {
    const left = p.deadIn(oi);
    const dead = `00:${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
    return `${n.routerId.padEnd(16)}${String(p.networkType(oi.iface) === 'point-to-point' ? 0 : n.priority).padStart(3)}   ${p.neighborState(oi, n).padEnd(16)}${dead.padEnd(12)}${String(n.ifId ?? 0).padEnd(16)}${oi.iface.name}`;
  });
  return ['', heading(p), '', 'Neighbor ID     Pri   State           Dead Time   Interface ID    Interface', ...rows].join('\n');
}

function brief6(p: OspfProcess, oi: OspfInterface): string {
  const full = [...oi.neighbors.values()].filter((n) => n.state === 'FULL').length;
  const name = oi.iface.name.replace('GigabitEthernet', 'Gi').replace('Loopback', 'Lo');
  return `${name.padEnd(13)}${String(p.pid).padEnd(6)}${String(oi.area).padEnd(16)}${String(p.interfaceId(oi.iface)).padEnd(11)}${String(p.cost(oi.iface)).padEnd(6)}${p.interfaceState(oi).padEnd(6)}${full}/${oi.neighbors.size}`;
}

function showInterface6(p: OspfProcess, oi: OspfInterface): string {
  const i = oi.iface;
  const type = p.networkType(i);
  const state = p.interfaceState(oi);
  const { status, protocol } = interfaceStatus(i.real ?? i);
  const lines = [`${i.name} is ${status}, line protocol is ${protocol}`, `  Link Local Address ${iosIpv6(i.ip!.address)}, Interface ID ${p.interfaceId(i)}`, `  Area ${oi.area}, Process ID ${p.pid}, Instance ID 0, Router ID ${p.routerId}`, `  Network Type ${type.toUpperCase().replace(/-/g, '_')}, Cost: ${p.cost(i)}`];
  if (type === 'loopback') return [...lines, '  Loopback interface is treated as a stub Host'].join('\n');
  lines.push(`  Transmit Delay is 1 sec, State ${state === 'WAIT' ? 'WAITING' : state === 'P2P' ? 'POINT_TO_POINT' : state}${type === 'broadcast' ? `, Priority ${p.priority(i)}` : ''}`);
  if (type === 'broadcast') {
    const who = (rid: string) => (rid === p.routerId ? i.ip!.address : (oi.neighbors.get(rid)?.address ?? '::'));
    lines.push(oi.dr !== '0.0.0.0' ? `  Designated Router (ID) ${oi.dr}, local address ${iosIpv6(who(oi.dr))}` : '  No designated router on this network');
    lines.push(oi.bdr !== '0.0.0.0' ? `  Backup Designated router (ID) ${oi.bdr}, local address ${iosIpv6(who(oi.bdr))}` : '  No backup designated router on this network');
  }
  lines.push(`  Timer intervals configured, Hello ${p.helloInterval(i)}, Dead ${p.deadInterval(i)}, Wait ${p.deadInterval(i)}, Retransmit 5`, oi.passive ? '    No Hellos (Passive interface)' : `    Hello due in 00:00:0${Math.min(9, p.helloInterval(i) - 1)}`);
  if (p.authType(i, oi.area) !== 'null') lines.push('  MD5 authentication, IPsec');
  const full = [...oi.neighbors.values()].filter((n) => n.state === 'FULL');
  lines.push(`  Neighbor Count is ${oi.neighbors.size}, Adjacent neighbor count is ${full.length}`, ...full.map((n) => `    Adjacent with neighbor ${n.routerId}${n.routerId === oi.dr ? '  (Designated Router)' : n.routerId === oi.bdr ? '  (Backup Designated Router)' : ''}`));
  return lines.join('\n');
}

function database6(p: OspfProcess, now: number): string {
  const out = ['', heading(p)];
  const all = [...p.lsdb.values()];
  const age = (l: Lsa) => String(Math.min(3600, Math.floor((now - l.originatedAt) / 1000))).padEnd(12);
  const seq = (l: Lsa) => `0x${l.seq.toString(16).toUpperCase()}`.padEnd(12);
  const block = (title: string, head: string, list: Lsa[], tail: (l: Lsa) => string) => {
    if (list.length) out.push('', `                ${title}`, '', `ADV Router       Age         Seq#        ${head}`, ...list.map((l) => ` ${l.advRouter.padEnd(16)}${age(l)}${seq(l)}${tail(l)}`));
  };
  const net = (l: Lsa) => ('prefix' in l && l.lsType !== 'network' ? `${iosIpv6(l.id)}/${l.prefix}` : '');
  for (const area of p.areas) {
    const of = (type: Lsa['lsType']) => all.filter((l) => l.lsType === type && l.area === area);
    block(`Router Link States (Area ${area})`, 'Fragment ID  Link count  Bits', of('router'), (l) => `${'0'.padEnd(13)}${String((l as RouterLsa).links.length).padEnd(12)}${[(l as RouterLsa).abr && 'B', (l as RouterLsa).asbr && 'E'].filter(Boolean).join(' ') || 'None'}`);
    block(`Net Link States (Area ${area})`, 'Link ID    Rtr count', of('network'), (l) => `${l.id.padEnd(11)}${l.lsType === 'network' ? l.attached.length : ''}`);
    block(`Inter Area Prefix Link States (Area ${area})`, 'Prefix', of('summary'), net);
    block(`Inter Area Router Link States (Area ${area})`, 'Dest RtrID', of('asbr-summary'), (l) => l.id);
    block(`Type-7 AS External Link States (Area ${area})`, 'Prefix', of('nssa'), net);
    block(`Link (Type-8) Link States (Area ${area})`, 'Link ID    Interface', of('link'), (l) => `${l.id.padEnd(11)}${l.lsType === 'link' ? l.link : ''}`);
    block(`Intra Area Prefix Link States (Area ${area})`, 'Link ID    Ref-lstype', of('prefix'), (l) => `${l.id.padEnd(11)}${l.lsType === 'prefix' ? (l.ref === 'router' ? '0x2001' : '0x2002') : ''}`);
  }
  block('Type-5 AS External Link States', 'Prefix', all.filter((l) => l.lsType === 'external'), net);
  return out.join('\n');
}

/** Running-config lines for `ipv6 ospf`, `ipv6 rip` and `ipv6 eigrp` on an interface. */
export function routing6InterfaceConfig(d: IpDevice, i: Interface): string[] {
  const out: string[] = [];
  const o = i.ospf6;
  if (o?.process) out.push(` ipv6 ospf ${o.process.pid} area ${o.process.area}`);
  if (o?.network) out.push(` ipv6 ospf network ${o.network}`);
  if (o?.cost) out.push(` ipv6 ospf cost ${o.cost}`);
  if (o?.priority !== undefined) out.push(` ipv6 ospf priority ${o.priority}`);
  if (o?.helloInterval) out.push(` ipv6 ospf hello-interval ${o.helloInterval}`);
  if (o?.deadInterval) out.push(` ipv6 ospf dead-interval ${o.deadInterval}`);
  if (o?.mdKeys?.[0]) out.push(` ipv6 ospf authentication ipsec spi ${o.mdKeys[0].id} md5 ${o.mdKeys[0].key}`);
  for (const n of i.rip6 ?? []) out.push(` ipv6 rip ${n} enable`);
  for (const [as, t] of Object.entries(i.eigrp6 ?? {})) {
    if (d instanceof L3Device && d.eigrp6.get(Number(as))?.name !== undefined) continue;
    if (t.enabled) out.push(` ipv6 eigrp ${as}`);
    if (t.hello !== undefined) out.push(` ipv6 hello-interval eigrp ${as} ${t.hello}`);
    if (t.hold !== undefined) out.push(` ipv6 hold-time eigrp ${as} ${t.hold}`);
    if (t.authMode) out.push(` ipv6 authentication mode eigrp ${as} ${t.authMode}`);
    if (t.keyChain) out.push(` ipv6 authentication key-chain eigrp ${as} ${t.keyChain}`);
    for (const x of [...(t.summaries ?? [])].sort((a, b) => compareIpv6(a.network, b.network))) out.push(` ipv6 summary-address eigrp ${as} ${x.network}/${x.prefix}`);
  }
  return out;
}

