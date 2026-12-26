import { dotted, leaseText } from '../services/dhcp';
import { routing6InterfaceConfig } from './commands-routing6';
import { Firewall } from '../devices/firewall';
import { firewallDialect } from './commands-firewall-admin';
import { firewallConfig, firewallInterfaceConfig } from './show-firewall';
import { routeTrack, trackingConfig } from './commands-tracking';
import { bbaConfig, pppInterfaceConfig } from './commands-ppp';
import type { LogTimestamps } from '../devices/ios-device';
import { classfulPrefix, networkAddress, prefixToMask } from '../core/addressing';
import { peerUp, shortName, type Device, type Interface } from '../devices/device';
import type { IpDevice, PingResult, Route, TracerouteResult } from '../devices/ip-device';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { observeConfig, observeInterfaceConfig } from './commands-observe';
import { campusConfig, campusPortConfig, flexConfig, lacpLines, vlanDetailConfig } from './commands-campus';
import { ospfConfig } from '../routing/ospf';
import { natConfig } from '../services/nat';
import { keyLifeLines } from './commands-config-more';
import { groupLines, policyInterfaceConfig } from './commands-policy';
import { matchClauses, setClauses } from './commands-routing';
import { formatAclEntry } from '../services/acl';
import { Switch } from '../devices/switch';
import { md5Crypt } from '../services/management';
import { commandAaaConfig } from './commands-manage';
import { DEFAULT_CONFIG_REGISTER, IosDevice } from '../devices/ios-device';
import type { Vrf } from '../devices/vrf';
import { mplsConfig } from './commands-mpls';
import { isisConfig, isisInterfaceConfig } from './commands-isis';
import { multicast6Config, multicast6InterfaceConfig } from './commands-multicast6';
import { msdpConfig } from './commands-msdp';
import { multicastConfig, multicastInterfaceConfig } from './commands-multicast';
import { zoneConfig } from './commands-zone';
import { tunnelConfig } from './commands-tunnel';
import { vrfConfig, vrfFamilies } from './commands-vrf';
import { dhcp6Config, dhcp6InterfaceConfig } from './commands-dhcp6';
import { ipv6InterfaceConfig, ipv6RouteConfig } from './commands-ipv6';
import { daiInterfaceConfig } from '../switching/arp-inspection';
import { TRAFFIC_CLASSES, stormLevelConfig } from '../switching/storm-control';

/** Formatters for IOS show commands and ping/traceroute output. Pure functions of engine state. */

export function interfaceStatus(i: Interface): { status: string; protocol: string } {
  if (!i.adminUp) return { status: 'administratively down', protocol: 'down' };
  if (i.errDisabled) return { status: 'down', protocol: 'down' };
  if (i.kind === 'virtual-template') return { status: 'down', protocol: 'down' };
  const linkUp = i.kind === 'physical' ? peerUp(i) : i.kind === 'subinterface' ? i.parent!.isUp : i.kind === 'port-channel' ? i.isUp : true;
  return { status: linkUp ? 'up' : 'down', protocol: i.isUp ? 'up' : 'down' };
}

export function showIpIntBrief(d: Device): string {
  const rows = d.interfaces.map((i) => {
    const { status, protocol } = interfaceStatus(i);
    const method = i.ppp?.negotiated || i.pppoe?.client ? 'IPCP' : i.dhcpClient ? 'DHCP' : i.ppp?.unnumbered ? 'unset' : i.ip ? 'manual' : 'unset';
    return `${i.name.padEnd(23)}${(i.ip?.address ?? 'unassigned').padEnd(16)}YES ${method.padEnd(7)}${status.padEnd(22)}${protocol}`;
  });
  return ['Interface              IP-Address      OK? Method Status                Protocol', ...rows].join('\n');
}

const ROUTE_CODES = `Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP
       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area
       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2
       E1 - OSPF external type 1, E2 - OSPF external type 2
       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2
       ia - IS-IS inter area, * - candidate default, U - per-user static route
       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP
       + - replicated route, % - next hop override`;

function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

/** One route line. Inside a group the code column is wider, and single-mask groups drop the prefix. */
function routeLine(r: Route, indent: boolean, showPrefix: boolean, now: number, continuation: boolean): string {
  const star = r.prefix === 0 && r.code !== 'C' && r.code !== 'L' ? '*' : '';
  const kind = r.code === 'I' ? (r.discard ? 'su' : r.interArea ? 'ia' : `L${r.level}`) : r.external ? (r.code === 'D' ? 'EX' : `${r.nssa ? 'N' : 'E'}${r.metricType ?? 2}`) : r.interArea ? 'IA' : '';
  const code = (r.code === 'I' ? 'i' : r.code) + (star || (kind && ' ')) + kind;
  const dest = `${code.padEnd(indent ? 9 : 6)}${r.network}${showPrefix ? `/${r.prefix}` : ''}`;
  if (r.discard && r.code === 'S') return `${dest} is directly connected, Null0`;
  if (r.discard) return r.code === 'B' || r.code === 'I' ? `${dest} [${r.ad}/${r.metric}] via 0.0.0.0, ${age(now - (r.learnedAt ?? now))}, Null0` : `${dest} is a summary, ${age(now - (r.learnedAt ?? now))}, Null0`;
  if (r.code === 'V') return `${dest} connected by VPN (advertised), ${r.iface!.name}`;
  if (r.code === 'C' || r.code === 'L' || !r.nextHop) return `${dest} is directly connected, ${r.iface!.name}`;
  const learned = r.learnedAt !== undefined ? `, ${age(now - r.learnedAt)}` : '';
  const via = `[${r.ad}/${r.metric}] via ${r.nextHop}${learned}${r.iface && !r.vpn ? `, ${r.iface.name}` : ''}`;
  // Equal-cost paths: IOS prints the extra next hops under the first, aligned with its "[AD/metric]".
  return continuation ? `${' '.repeat(dest.length + 1)}${via}` : `${dest} ${via}`;
}

export function showIpRoute(d: IpDevice, codes?: string[], only: (r: Route) => boolean = () => true): string {
  const full = d.routingTable();
  const table = full.filter((r) => (!codes || codes.includes(r.code)) && only(r));
  const now = d.network?.scheduler.now ?? 0;
  const glr = d.gatewayOfLastResort(full);
  const lines = [ROUTE_CODES, ''];
  if (!glr) lines.push('Gateway of last resort is not set');
  else if (glr.nextHop) lines.push(`Gateway of last resort is ${glr.nextHop} to network 0.0.0.0`);
  else lines.push(`Gateway of last resort is 0.0.0.0 to network 0.0.0.0`);
  lines.push('');

  const ipNum = (ip: string) => ip.split('.').reduce((a, p) => a * 256 + Number(p), 0);
  const sorted = [...table].sort((a, b) => ipNum(a.network) - ipNum(b.network) || a.prefix - b.prefix || (a.code === 'C' ? -1 : 1));
  // IOS groups everything inside a classful network under one header line once that network is
  // subnetted ("10.0.0.0/8 is variably subnetted, 2 subnets, 2 masks"); other routes print flat.
  const groups = new Map<string, Route[]>();
  for (const r of sorted) {
    const cp = classfulPrefix(r.network);
    const key = r.prefix >= cp && r.prefix > 0 ? `${networkAddress(r.network, cp)}/${cp}` : `${r.network}/${r.prefix}#flat`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, routes] of groups) {
    const [net = '', cp = ''] = key.split('/');
    const render = (indent: boolean, showPrefix: boolean) =>
      routes.map((r, k) => {
        const prev = routes[k - 1];
        const same = prev !== undefined && prev.network === r.network && prev.prefix === r.prefix && prev.code === r.code;
        return routeLine(r, indent, showPrefix, now, same);
      });
    if (key.endsWith('#flat') || routes.every((r) => r.prefix === Number(cp))) {
      lines.push(...render(false, true));
      continue;
    }
    // `show ip route ospf` still counts the whole network, not just the OSPF part of it.
    const inside = full.filter((r) => r.prefix >= Number(cp) && networkAddress(r.network, Number(cp)) === net);
    const masks = new Set(inside.map((r) => r.prefix));
    const subnets = new Set(inside.map((r) => `${r.network}/${r.prefix}`)).size;
    const plural = subnets > 1 ? 's' : '';
    if (masks.size === 1) lines.push(`      ${net}/${[...masks][0]} is subnetted, ${subnets} subnet${plural}`);
    else lines.push(`      ${net}/${cp} is variably subnetted, ${subnets} subnet${plural}, ${masks.size} masks`);
    lines.push(...render(true, masks.size > 1));
  }
  return lines.join('\n');
}

export function showArp(d: IpDevice): string {
  const now = d.network?.scheduler.now ?? 0;
  const rows: [ip: string, age: string, mac: string, iface: string][] = [];
  for (const i of d.ipInterfaces()) if (i.kind !== 'loopback') rows.push([i.ip!.address, '-', i.mac, i.name]);
  for (const [ip, e] of [...d.arpTable]) if (d.arpEntry(ip)) rows.push([ip, e.static ? '-' : String(Math.floor((now - e.learnedAt) / 60_000)), e.mac, e.iface.name]);
  const ipNum = (ip: string) => ip.split('.').reduce((a, p) => a * 256 + Number(p), 0);
  rows.sort((a, b) => ipNum(a[0]) - ipNum(b[0]));
  return [
    'Protocol  Address          Age (min)  Hardware Addr   Type   Interface',
    ...rows.map(([ip, age, mac, iface]) => `Internet  ${ip.padEnd(17)}${age.padStart(8)}   ${mac}  ARPA   ${iface}`),
  ].join('\n');
}

/** The FDDI and Token Ring VLANs that every Catalyst lists. They carry nothing and cannot be removed. */
export const LEGACY_VLANS: readonly { id: number; name: string; type: string; stp: string }[] = [
  { id: 1002, name: 'fddi-default', type: 'fddi', stp: '-' },
  { id: 1003, name: 'token-ring-default', type: 'tr', stp: '-' },
  { id: 1004, name: 'fddinet-default', type: 'fdnet', stp: 'ieee' },
  { id: 1005, name: 'trnet-default', type: 'trnet', stp: 'ibm' },
];

const VLAN_HEADER = ['VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
const PORTS_PER_LINE = 4;

/** One VLAN of `show vlan`: four ports to a line, the next ones under the first. */
export function vlanRow(id: number, name: string, status: string, ports: string[]): string {
  const lines: string[] = [];
  for (let k = 0; k < ports.length; k += PORTS_PER_LINE) lines.push(ports.slice(k, k + PORTS_PER_LINE).join(', '));
  return `${String(id).padEnd(5)}${name.padEnd(33)}${status.padEnd(10)}${lines.join(`\n${' '.repeat(48)}`)}`;
}

export function vlanStatus(sw: Switch, id: number): string {
  const info = sw.vlanInfo.get(id);
  return info?.shutdown ? `${info.suspended ? 'sus' : 'act'}/lshut` : info?.suspended ? 'suspended' : 'active';
}

export function showVlanBrief(sw: Switch): string {
  const ports = [...sw.ports.filter((i) => !i.channelGroup), ...sw.portChannels].filter((i) => !i.routed && i.mode === 'access');
  const rows: [number, string][] = [
    // Bundled members are listed as their port-channel.
    ...[...sw.vlans].map(([id, name]): [number, string] => [id, vlanRow(id, name, vlanStatus(sw, id), ports.filter((i) => i.accessVlan === id).map((i) => shortName(i.name)))]),
    ...LEGACY_VLANS.filter((v) => !sw.vlans.has(v.id)).map((v): [number, string] => [v.id, vlanRow(v.id, v.name, 'act/unsup', [])]),
  ];
  return [...VLAN_HEADER, ...rows.sort(([a], [b]) => a - b).map(([, row]) => row)].join('\n');
}

export function showMacTable(sw: Switch): string {
  const live = sw.macTable.filter((e) => sw.macLookup(e.vlan, e.mac) === e).sort((a, b) => a.vlan - b.vlan);
  const rows = live.map((e) => `${String(e.vlan).padStart(4)}    ${e.mac}    DYNAMIC     ${shortName(e.port.name)}`);
  return ['          Mac Address Table', '-------------------------------------------', '', 'Vlan    Mac Address       Type        Ports', '----    -----------       --------    -----', ...rows, `Total Mac Addresses for this criterion: ${rows.length}`].join('\n');
}

/** "1,2,3,5,10-20" style compression used by IOS for VLAN lists. */
export function formatVlanList(vlans: Iterable<number>): string {
  const sorted = [...new Set(vlans)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    parts.push(j - i >= 2 ? `${sorted[i]}-${sorted[j]}` : sorted.slice(i, j + 1).join(','));
    i = j;
  }
  return parts.join(',') || 'none';
}

/** `show interfaces trunk` (the ports that are trunking now) and `show interfaces <name> trunk` (that port, whatever it does). */
export function showTrunks(sw: Switch, only?: Interface): string {
  const trunks = only ? [only] : [...sw.ports.filter((i) => !i.channelGroup), ...sw.portChannels].filter((i) => !i.routed && i.mode === 'trunk' && i.isUp);
  if (!trunks.length) return '';
  const trunking = (i: Interface) => !i.routed && i.mode === 'trunk' && i.isUp;
  const mode = (i: Interface) => i.dtp ?? (i.mode === 'trunk' ? 'on' : 'off');
  const allowed = (i: Interface) => (i.mode !== 'trunk' ? String(i.accessVlan) : i.allowedVlans === 'all' ? '1-4094' : formatVlanList(i.allowedVlans));
  const active = (i: Interface) => [...sw.vlans.keys()].filter((v) => sw.carriesVlan(i, v));
  const forwarding = (i: Interface) => (i.isUp ? active(i).filter((v) => sw.stp.forwarding(i, v)) : []);
  const part = (title: string, of: (i: Interface) => string) => ['', `Port        ${title}`, ...trunks.map((i) => `${shortName(i.name).padEnd(12)}${of(i)}`)];
  return [
    'Port        Mode             Encapsulation  Status        Native vlan',
    ...trunks.map((i) => `${shortName(i.name).padEnd(12)}${mode(i).padEnd(17)}802.1q         ${(trunking(i) ? 'trunking' : 'not-trunking').padEnd(14)}${i.nativeVlan}`),
    ...part('Vlans allowed on trunk', allowed),
    ...part('Vlans allowed and active in management domain', (i) => formatVlanList(active(i))),
    ...part('Vlans in spanning tree forwarding state and not pruned', (i) => formatVlanList(forwarding(i))),
  ].join('\n');
}

export function showInterfacesSwitchport(sw: Switch, i: Interface): string {
  if (i.routed) return `Name: ${shortName(i.name)}\nSwitchport: Disabled`;
  const admin = i.dtp ? `dynamic ${i.dtp}` : i.privateVlan?.mode ? `private-vlan ${i.privateVlan.mode}` : i.qinq ? 'tunnel' : i.mode === 'trunk' ? 'trunk' : 'static access';
  const oper = i.isUp ? (i.mode === 'trunk' ? 'trunk' : 'static access') : 'down';
  return [
    `Name: ${shortName(i.name)}`,
    'Switchport: Enabled',
    `Administrative Mode: ${admin}`,
    `Operational Mode: ${oper}`,
    'Administrative Trunking Encapsulation: dot1q',
    `Negotiation of Trunking: ${i.nonegotiate || (!i.dtp && i.mode === 'access') ? 'Off' : 'On'}`,
    `Access Mode VLAN: ${i.accessVlan} (${sw.vlans.get(i.accessVlan) ?? 'Inactive'})`,
    `Trunking Native Mode VLAN: ${i.nativeVlan} (${sw.vlans.get(i.nativeVlan) ?? 'Inactive'})`,
    ...(i.voiceVlan !== undefined ? [`Voice VLAN: ${i.voiceVlan} (${sw.vlans.get(i.voiceVlan) ?? 'Inactive'})`] : []),
    ...(i.privateVlan?.host ? [`Administrative private-vlan host-association: ${i.privateVlan.host.join(' ')}`] : []),
    ...(i.privateVlan?.mapping ? [`Administrative private-vlan mapping: ${i.privateVlan.mapping.primary} ${formatVlanList(i.privateVlan.mapping.secondaries)}`] : []),
    `Trunking VLANs Enabled: ${i.allowedVlans === 'all' ? 'ALL' : formatVlanList(i.allowedVlans)}`,
    `Protected: ${!!i.isolated}`,
    `Unknown unicast blocked: ${i.blockUnknown?.unicast ? 'enabled' : 'disabled'}`,
    `Unknown multicast blocked: ${i.blockUnknown?.multicast ? 'enabled' : 'disabled'}`,
  ].join('\n');
}

// ---------------------------------------------------------------- running-config

/** Running-config lines for interface settings kept outside any protocol module (voice VLAN, DTP, PoE, MTU). */
function interfaceExtrasConfig(d: Device, i: Interface): string[] {
  const out: string[] = [];
  if (d instanceof Switch && !i.routed && (i.kind === 'physical' || i.kind === 'port-channel')) {
    if (i.voiceVlan !== undefined) out.push(` switchport voice vlan ${i.voiceVlan}`);
    if (i.nonegotiate) out.push(' switchport nonegotiate');
    if (i.powerInline === 'never') out.push(' power inline never');
    if (i.udld) out.push(` udld port${i.udldAggressive ? ' aggressive' : ''}`);
  }
  if (i.mtu !== undefined) out.push(` mtu ${i.mtu}`);
  if (i.ipMtu !== undefined && !(d instanceof Firewall && i.nameif)) out.push(` ip mtu ${i.ipMtu}`);
  if (!(d instanceof Firewall)) out.push(...pppInterfaceConfig(i));
  return out;
}

/** VTP lines IOS writes into the running-config (a named domain, or a non-server mode). */
function vtpConfig(sw: Switch): string[] {
  const v = sw.extras.vtp;
  const out: string[] = [];
  if (v.domain) out.push(`vtp domain ${v.domain}`);
  if (v.mode !== 'server') out.push(`vtp mode ${v.mode}`);
  if (v.version !== 1) out.push(`vtp version ${v.version}`);
  return out;
}

export function runningConfig(d: Device & IpDevice): string {
  const ios = d instanceof IosDevice ? d : undefined;
  const out: string[] = ['Building configuration...', '', 'Current configuration : {bytes} bytes', '!', 'version 15.2'];
  if (ios) {
    const stamps = (what: string, t: LogTimestamps | undefined) => (t ? `service timestamps ${what} ${t.kind}${t.msec ? ' msec' : ''}${t.localtime ? ' localtime' : ''}${t.showTimezone ? ' show-timezone' : ''}` : `no service timestamps ${what}`);
    out.push(stamps('debug', ios.debugTimestamps), stamps('log', ios.logTimestamps));
    if (ios.extras.sequenceNumbers) out.push('service sequence-numbers');
  }
  if (ios?.mgmt.passwordEncryption) out.push('service password-encryption');
  out.push('!', `hostname ${d.hostname}`, '!');
  if (d instanceof Switch && d.stack) out.push(...d.stack.config(), '!');
  if (ios?.bootSystem.length) out.push('boot-start-marker', ...ios.bootSystem.map((f) => `boot system flash:${f}`), 'boot-end-marker', '!');
  if (ios) {
    const access = [...ios.mgmt.globalConfig().filter((l) => l !== 'service password-encryption'), ...ios.privileges.config((pw) => md5Crypt(pw)), ...ios.loginGuard.config()];
    if (access.length) out.push(...access, '!');
    const dns = ios.dns.config();
    if (dns.length) out.push(...dns, '!');
    const aaa = [...ios.aaa.config(), ...(ios.aaa.newModel ? commandAaaConfig(ios) : [])];
    if (aaa.length) out.push(...aaa, '!', ...ios.privileges.viewConfig((pw) => md5Crypt(pw)));
    const tz = ios.ntp.config().filter((l) => l.startsWith('clock'));
    if (tz.length) out.push(...tz, '!');
    const discovery = [...(ios.discovery.cdpEnabled ? [] : ['no cdp run']), ...(ios.discovery.lldpEnabled ? ['lldp run'] : [])];
    if (discovery.length) out.push(...discovery, '!');
    if (ios.synWaitSeconds !== 30) out.push(`ip tcp synwait-time ${ios.synWaitSeconds}`, '!');
    const archive = ios.archive.config();
    if (archive.length) out.push(...archive, '!');
    const ftp = [...(ios.ftpLogin.username ? [`ip ftp username ${ios.ftpLogin.username}`] : []), ...(ios.ftpLogin.password ? [`ip ftp password ${ios.ftpLogin.password}`] : [])];
    if (ftp.length) out.push(...ftp, '!');
    const extras = ios.extras.globalConfig();
    if (extras.length) out.push(...extras, '!');
  }
  if (d instanceof L3Device && d.dhcpRelayTrustAll) out.push('ip dhcp relay information trust-all', '!');
  if (d instanceof Switch && (d.snooping.vlans.size || d.snooping.enabled || !d.snooping.option82)) {
    if (d.snooping.vlans.size) out.push(`ip dhcp snooping vlan ${formatVlanList(d.snooping.vlans)}`);
    if (!d.snooping.option82) out.push('no ip dhcp snooping information option');
    if (d.snooping.enabled) out.push('ip dhcp snooping');
    out.push('!');
  }
  if (d instanceof Switch) {
    const l2 = [
      ...d.staticBindings.map((b) => `ip source binding ${b.mac} vlan ${b.vlan} ${b.ip} interface ${shortName(b.port.name)}`),
      ...d.dai.runningConfig(),
      ...[...d.errRecovery.causes].map((c) => `errdisable recovery cause ${c}`),
      ...(d.errRecovery.interval !== 300 ? [`errdisable recovery interval ${d.errRecovery.interval}`] : []),
    ];
    if (l2.length) out.push(...l2, '!');
    if (d.mlsQos) out.push('mls qos', '!');
    for (const p of d.raGuardPolicies.values()) if (p.name !== 'default') out.push(`ipv6 nd raguard policy ${p.name}`, ` device-role ${p.role}`, '!');
  }
  if (d instanceof L3Device) out.push(...d.qos.config());
  if (d instanceof Router) out.push(...d.cme.config());
  if (d instanceof L3Device && !(d instanceof Firewall)) out.push(...d.netflow.config());
  if (d instanceof Router && !(d instanceof Firewall)) out.push(...zoneConfig(d));
  if (d instanceof L3Device) out.push(...vrfConfig(d));
  if (d instanceof L3Device && d.ipv6Routing) out.push('ipv6 unicast-routing', '!');
  if (d instanceof L3Device) out.push(...dhcp6Config(d));
  if (d instanceof Switch) {
    const snooping = [...d.igmpSnooping.config(), ...d.mldSnooping.config()];
    if (snooping.length) out.push(...snooping, '!');
    const vtp = vtpConfig(d);
    if (vtp.length) out.push(...vtp, '!');
    const stp = d.stp;
    out.push(`spanning-tree mode ${stp.mode}`);
    if (stp.portfastDefault) out.push('spanning-tree portfast default');
    if (stp.bpduGuardDefault) out.push('spanning-tree portfast bpduguard default');
    if (stp.disabled.size) out.push(`no spanning-tree vlan ${formatVlanList(stp.disabled)}`);
    const byPriority = new Map<number, number[]>();
    for (const [v, p] of stp.priorities) byPriority.set(p, [...(byPriority.get(p) ?? []), v]);
    for (const [p, vlans] of [...byPriority].sort(([a], [b]) => a - b)) out.push(`spanning-tree vlan ${formatVlanList(vlans)} priority ${p}`);
    out.push('!');
    const campus = campusConfig(d);
    if (campus.length) out.push(...campus, '!');
    if (d.ipRouting) out.push('ip routing', '!');
    for (const [id, name] of [...d.vlans].sort(([a], [b]) => a - b)) {
      if (id === 1) continue;
      out.push(`vlan ${id}`);
      if (name !== `VLAN${String(id).padStart(4, '0')}`) out.push(` name ${name}`);
      out.push(...vlanDetailConfig(d, id));
      out.push('!');
    }
  }
  if (d instanceof L3Device) {
    const excluded = [d, ...d.vrfs.values()].flatMap((x) => x.dhcpServer.excluded.map(([lo, hi]) => `ip dhcp excluded-address ${x === d ? '' : `vrf ${(x as Vrf).vrfName} `}${lo}${hi !== lo ? ` ${hi}` : ''}`));
    if (excluded.length) out.push(...excluded, '!');
    const servers = [d, ...d.vrfs.values()].flatMap((x) => [...x.dhcpServer.pools.values()].filter((p) => p.nameif === undefined).map((p) => [p, x === d ? undefined : (x as Vrf).vrfName] as const));
    for (const [pool, vrf] of servers) {
      out.push(`ip dhcp pool ${pool.name}`);
      if (vrf) out.push(` vrf ${vrf}`);
      if (pool.network) out.push(` network ${pool.network} ${prefixToMask(pool.prefix!)}`);
      if (pool.host) out.push(` host ${pool.host.address} ${prefixToMask(pool.host.prefix)}`);
      if (pool.host?.mac) out.push(pool.host.byClientId ? ` client-identifier ${dotted(`01${pool.host.mac.replace(/\./g, '')}`)}` : ` hardware-address ${pool.host.mac}`);
      if (pool.defaultRouter) out.push(` default-router ${[pool.defaultRouter, ...(pool.moreRouters ?? [])].join(' ')}`);
      if (pool.dns) out.push(` dns-server ${[pool.dns, ...(pool.moreDns ?? [])].join(' ')}`);
      if (pool.domain) out.push(` domain-name ${pool.domain}`);
      if (pool.option150) out.push(` option 150 ip ${pool.option150}`);
      if (pool.option43) out.push(` option 43 hex ${pool.option43}`);
      for (const [k, v] of Object.entries(pool.options ?? {})) out.push(` option ${k} ${v}`);
      if (pool.nextServer) out.push(` next-server ${pool.nextServer}`);
      if (pool.bootfile) out.push(` bootfile ${pool.bootfile}`);
      if (pool.leaseDays !== 1) out.push(` lease ${leaseText(pool.leaseDays)}`);
      out.push('!');
    }
  }
  if (d instanceof L3Device && !(d instanceof Firewall)) for (const p of d.pools.values()) out.push(`ip local pool ${p.name} ${p.first} ${p.end}`);
  if (d instanceof Router && !(d instanceof Firewall)) out.push(...bbaConfig(d), ...d.ipsec.config());
  // A probe names an interface, so on a firewall it waits for the names.
  if (d instanceof L3Device && !(d instanceof Firewall)) out.push(...trackingConfig(d));
  const listed = d instanceof Switch && d.stack ? [...d.stack.configuredPorts(), ...d.interfaces.filter((i) => i.kind !== 'physical')] : d.interfaces;
  for (const i of listed) {
    // Made for a dial-up user, from the template; not part of the configuration.
    if (i.kind === 'virtual-access') continue;
    out.push(`interface ${i.name}`);
    if (i.vrf !== undefined) out.push(` ${d instanceof L3Device && (d.vrfs.get(i.vrf) as Vrf | undefined)?.oldStyle ? 'ip ' : ''}vrf forwarding ${i.vrf}`);
    if (i.description) out.push(` description ${i.description}`);
    if (i.kind === 'subinterface' && i.encapVlan !== undefined) out.push(` encapsulation dot1Q ${i.encapVlan}${i.encapNative ? ' native' : ''}`);
    if (i.routed) out.push(' no switchport');
    if (d instanceof Switch && !i.routed && (i.kind === 'physical' || i.kind === 'port-channel')) {
      if (i.accessVlan !== 1) out.push(` switchport access vlan ${i.accessVlan}`);
      if (i.trunkEncapsulation) out.push(` switchport trunk encapsulation ${i.trunkEncapsulation}`);
      if (i.nativeVlan !== 1) out.push(` switchport trunk native vlan ${i.nativeVlan}`);
      if (i.allowedVlans !== 'all') out.push(` switchport trunk allowed vlan ${formatVlanList(i.allowedVlans)}`);
      if (i.dtp) out.push(` switchport mode dynamic ${i.dtp}`);
      else if (i.privateVlan?.mode) out.push(` switchport mode private-vlan ${i.privateVlan.mode}`);
      else if (i.qinq) out.push(' switchport mode dot1q-tunnel');
      else if (i.mode === 'trunk') out.push(' switchport mode trunk');
      else if (i.mode === 'access') out.push(' switchport mode access');
      const ps = i.portSecurity;
      if (ps?.enabled) {
        out.push(' switchport port-security');
        if (ps.maximum !== 1) out.push(` switchport port-security maximum ${ps.maximum}`);
        if (ps.violation !== 'shutdown') out.push(` switchport port-security violation ${ps.violation}`);
        if (ps.sticky) out.push(' switchport port-security mac-address sticky');
      }
      for (const a of ps?.addresses ?? []) {
        if (a.type !== 'dynamic') out.push(` switchport port-security mac-address ${a.type === 'sticky' ? 'sticky ' : ''}${a.mac}`);
      }
      if (i.channelGroup) out.push(` channel-group ${i.channelGroup.id} mode ${i.channelGroup.mode}`);
      const st = i.stp;
      if (st?.portfast === true) out.push(' spanning-tree portfast');
      if (st?.portfast === false) out.push(' spanning-tree portfast disable');
      if (st?.bpduGuard !== undefined) out.push(` spanning-tree bpduguard ${st.bpduGuard ? 'enable' : 'disable'}`);
      if (st?.guardRoot) out.push(' spanning-tree guard root');
      if (st?.cost) out.push(` spanning-tree cost ${st.cost}`);
      if (st?.priority !== undefined) out.push(` spanning-tree port-priority ${st.priority}`);
      if (i.dhcpSnooping?.rateLimit) out.push(` ip dhcp snooping limit rate ${i.dhcpSnooping.rateLimit}`);
      if (i.dhcpSnooping?.trust) out.push(' ip dhcp snooping trust');
      out.push(...daiInterfaceConfig(i));
      if (i.sourceGuard) out.push(` ip verify source${i.sourceGuard === 'ip-mac' ? ' port-security' : ''}`);
      if (i.qosTrust) out.push(` mls qos trust ${i.qosTrust}`);
      if (i.raGuard) out.push(` ipv6 nd raguard attach-policy${i.raGuard === 'default' ? '' : ` ${i.raGuard}`}`);
      out.push(...campusPortConfig(i));
      const sc = i.stormControl;
      for (const cls of TRAFFIC_CLASSES) if (sc?.[cls]) out.push(stormLevelConfig(cls, sc[cls]));
      if (sc?.action) out.push(` storm-control action ${sc.action}`);
    } else {
      if (d instanceof Firewall) out.push(...firewallInterfaceConfig(i));
      const pair = i.failoverIp;
      out.push(i.ppp?.negotiated ? ' ip address negotiated' : i.ppp?.unnumbered ? ` ip unnumbered ${i.ppp.unnumbered}` : i.dhcpClient ? ' ip address dhcp' : i.pppoe?.client ? ` ip address pppoe${i.pppoe.setroute ? ' setroute' : ''}` : pair ? ` ip address ${pair.active} ${prefixToMask(pair.prefix)} standby ${pair.standby}` : i.ip ? ` ip address ${i.ip.address} ${prefixToMask(i.ip.prefix)}` : ' no ip address', ...(i.secondary ?? []).map((x) => ` ip address ${x.address} ${prefixToMask(x.prefix)} secondary`));
      if (i.privateMapping) out.push(` private-vlan mapping ${formatVlanList(i.privateMapping)}`);
      if (i.alwaysUp) out.push(' no autostate');
      out.push(...ipv6InterfaceConfig(i), ...dhcp6InterfaceConfig(i));
      if ((i.routed || d.kind === 'router') && i.channelGroup) out.push(` channel-group ${i.channelGroup.id} mode ${i.channelGroup.mode}`);
      if (d.kind === 'router') out.push(...lacpLines(i));
    }
    out.push(...interfaceExtrasConfig(d, i));
    for (const h of i.helpers ?? []) out.push(` ip helper-address ${h}`);
    if (i.accessGroup?.in) out.push(` ip access-group ${i.accessGroup.in} in`);
    if (i.accessGroup?.out) out.push(` ip access-group ${i.accessGroup.out} out`);
    for (const dir of ['in', 'out'] as const) if (i.trafficFilter?.[dir]) out.push(` ipv6 traffic-filter ${i.trafficFilter[dir]} ${dir}`);
    if (i.nat) out.push(` ip nat ${i.nat}`);
    out.push(...policyInterfaceConfig(i));
    out.push(...multicastInterfaceConfig(i), ...multicast6InterfaceConfig(i));
    if (i.zone !== undefined) out.push(` zone-member security ${i.zone}`);
    if (i.mpls) out.push(' mpls ip');
    out.push(...tunnelConfig(i), ...observeInterfaceConfig(i));
    if (i.servicePolicy?.input) out.push(` service-policy input ${i.servicePolicy.input}`);
    if (i.servicePolicy?.output) out.push(` service-policy output ${i.servicePolicy.output}`);
    if (i.bandwidth) out.push(` bandwidth ${i.bandwidth}`);
    const o = i.ospf;
    if (i.delay !== undefined) out.push(` delay ${i.delay}`);
    if (i.rip?.authMode) out.push(` ip rip authentication mode ${i.rip.authMode}`);
    if (i.rip?.keyChain) out.push(` ip rip authentication key-chain ${i.rip.keyChain}`);
    if (i.rip?.send) out.push(` ip rip send version ${i.rip.send.join(' ')}`);
    if (i.rip?.receive) out.push(` ip rip receive version ${i.rip.receive.join(' ')}`);
    for (const x of i.rip?.summaries ?? []) out.push(` ip summary-address rip ${x.network} ${prefixToMask(x.prefix)}`);
    if (i.rip?.splitHorizon === false) out.push(' no ip split-horizon');
    out.push(...isisInterfaceConfig(i));
    out.push(...routing6InterfaceConfig(d, i));
    for (const [as, t] of Object.entries(i.eigrp ?? {})) {
      // Named mode has these under af-interface.
      if (d instanceof L3Device && d.eigrp.get(Number(as))?.name !== undefined) continue;
      if (t.hello !== undefined) out.push(` ip hello-interval eigrp ${as} ${t.hello}`);
      if (t.hold !== undefined) out.push(` ip hold-time eigrp ${as} ${t.hold}`);
      if (t.authMode) out.push(` ip authentication mode eigrp ${as} ${t.authMode}`);
      if (t.keyChain) out.push(` ip authentication key-chain eigrp ${as} ${t.keyChain}`);
      if (t.splitHorizon === false) out.push(` no ip split-horizon eigrp ${as}`);
      if (t.nextHopSelf === false) out.push(` no ip next-hop-self eigrp ${as}`);
      for (const x of t.summaries ?? []) out.push(` ip summary-address eigrp ${as} ${x.network} ${prefixToMask(x.prefix)}${x.ad ? ` ${x.ad}` : ''}`);
    }
    if (o?.process) out.push(` ip ospf ${o.process.pid} area ${o.process.area}`);
    if (o?.network) out.push(` ip ospf network ${o.network}`);
    if (o?.cost) out.push(` ip ospf cost ${o.cost}`);
    if (o?.priority !== undefined) out.push(` ip ospf priority ${o.priority}`);
    if (o?.helloInterval) out.push(` ip ospf hello-interval ${o.helloInterval}`);
    if (o?.helloMultiplier) out.push(` ip ospf dead-interval minimal hello-multiplier ${o.helloMultiplier}`);
    else if (o?.deadInterval) out.push(` ip ospf dead-interval ${o.deadInterval}`);
    if (o?.retransmit) out.push(` ip ospf retransmit-interval ${o.retransmit}`);
    if (o?.transmitDelay) out.push(` ip ospf transmit-delay ${o.transmitDelay}`);
    if (o?.mtuIgnore) out.push(' ip ospf mtu-ignore');
    if (o?.databaseFilter) out.push(' ip ospf database-filter all out');
    if (o?.prefixSuppression !== undefined) out.push(` ip ospf prefix-suppression${o.prefixSuppression ? '' : ' disable'}`);
    if (o?.keyChain) out.push(` ip ospf authentication key-chain ${o.keyChain}`);
    if (o?.auth) out.push(` ip ospf authentication${o.auth === 'simple' ? '' : ` ${o.auth}`}`);
    if (o?.authKey) out.push(` ip ospf authentication-key ${o.authKey}`);
    for (const k of o?.mdKeys ?? []) out.push(` ip ospf message-digest-key ${k.id} md5 ${k.key}`);
    if (i.dhcpRelayTrusted) out.push(' ip dhcp relay information trusted');
    if (i.unreachables === false) out.push(' no ip unreachables');
    if (i.hsrp) {
      if (i.hsrp.version === 2) out.push(' standby version 2');
      for (const g of i.hsrp.groups) {
        const n = g.group === 0 ? '' : ` ${g.group}`;
        out.push(` standby${n} ip${g.vip ? ` ${g.vip}` : ''}`);
        if (g.priority !== 100) out.push(` standby${n} priority ${g.priority}`);
        if (g.preempt) out.push(` standby${n} preempt${g.preemptDelay || g.preemptReload ? ' delay' : ''}${g.preemptDelay ? ` minimum ${g.preemptDelay}` : ''}${g.preemptReload ? ` reload ${g.preemptReload}` : ''}`);
        if (g.timers) out.push(` standby${n} timers ${[g.timers.hello, g.timers.hold].map((t) => (t % 1000 || t < 1000 ? `msec ${t}` : t / 1000)).join(' ')}`);
        if (g.auth) out.push(` standby${n} authentication ${g.auth.md5 ? 'md5 key-string ' : ''}${g.auth.key}`);
        if (g.name) out.push(` standby${n} name ${g.name}`);
        for (const t of g.tracks) out.push(` standby${n} track ${t.iface}${t.decrement !== 10 ? `${/^\d+$/.test(t.iface) ? ' decrement' : ''} ${t.decrement}` : ''}`);
      }
    }
    for (const g of i.vrrp ?? []) {
      if (g.description) out.push(` vrrp ${g.group} description ${g.description}`);
      if (g.vip) out.push(` vrrp ${g.group} ip ${g.vip}`);
      if (g.priority !== 100) out.push(` vrrp ${g.group} priority ${g.priority}`);
      if (!g.preempt) out.push(` no vrrp ${g.group} preempt`);
      if (g.advertise) out.push(` vrrp ${g.group} timers advertise ${g.advertise}`);
      if (g.auth) out.push(` vrrp ${g.group} authentication ${g.auth.md5 ? 'md5 key-string ' : 'text '}${g.auth.key}`);
      for (const t of g.tracks ?? []) out.push(` vrrp ${g.group} track ${t.object} decrement ${t.decrement}`);
    }
    for (const g of i.glbp ?? []) {
      out.push(` glbp ${g.group} ip${g.vip ? ` ${g.vip}` : ''}`);
      if (g.priority !== 100) out.push(` glbp ${g.group} priority ${g.priority}`);
      if (g.preempt) out.push(` glbp ${g.group} preempt`);
      if (g.timers) out.push(` glbp ${g.group} timers ${g.timers.hello} ${g.timers.hold}`);
      if (g.auth) out.push(` glbp ${g.group} authentication ${g.auth.md5 ? 'md5 key-string ' : 'text '}${g.auth.key}`);
      if (g.weighting !== 100 || g.lower !== undefined || g.upper !== undefined) out.push(` glbp ${g.group} weighting ${g.weighting}${g.lower !== undefined ? ` lower ${g.lower}` : ''}${g.upper !== undefined ? ` upper ${g.upper}` : ''}`);
      for (const t of g.tracks ?? []) out.push(` glbp ${g.group} weighting track ${t.object} decrement ${t.decrement}`);
      if (g.loadBalancing !== 'round-robin') out.push(` glbp ${g.group} load-balancing ${g.loadBalancing}`);
    }
    if (i.cdp === false) out.push(' no cdp enable');
    if (i.mdix === false) out.push(' no mdix auto');
    if (i.lldp?.transmit === false) out.push(' no lldp transmit');
    if (i.lldp?.receive === false) out.push(' no lldp receive');
    if (!i.adminUp) out.push(' shutdown');
    if (d instanceof Router && i.kind === 'physical') out.push(...(i.duplex ? [] : [' duplex auto']), ` speed ${i.speed ?? 'auto'}`, ...(i.duplex ? [` duplex ${i.duplex}`] : []));
    else if (i.speed || i.duplex) out.push(...(i.speed ? [` speed ${i.speed}`] : []), ...(i.duplex ? [` duplex ${i.duplex}`] : []));
    out.push('!');
  }
  if (d instanceof Firewall) out.push(...trackingConfig(d), ...firewallConfig(d));
  if (d instanceof L3Device) {
    const inside = (lines: string[], more: string[]) => (more.length ? [...(lines.at(-1) === '!' ? lines.slice(0, -1) : lines), ...more, '!'] : lines);
    const vrfs = [...d.vrfs.values()] as Vrf[];
    [...d.eigrp.values()].filter((p) => p.name === undefined).forEach((p, k) => out.push(...inside(p.config(), k ? [] : vrfFamilies(d, 'eigrp'))));
    for (const name of d.eigrpNames) out.push(`router eigrp ${name}`, ...[...d.eigrp.values(), ...d.eigrp6.values()].filter((p) => p.name === name).flatMap((p) => p.config()), '!');
    for (const p of d.ospf.values()) out.push(...ospfConfig(p));
    for (const v of vrfs) for (const p of v.ospf.values()) out.push(...ospfConfig(p).map((l, k) => (k ? l : `${l} vrf ${v.vrfName}`)));
    out.push(...isisConfig(d));
    if (d.rip) out.push(...inside(d.rip.config(), vrfFamilies(d, 'rip')));
    if (d.bgp) out.push(...inside(d.bgp.config(), vrfFamilies(d, 'bgp')));
    for (const p of d.ospf6.values()) out.push(...ospfConfig(p));
    for (const p of d.eigrp6.values()) if (p.name === undefined) out.push(...p.config());
    for (const p of d.rip6.values()) out.push(...p.config());
  }
  if (d instanceof Switch && d.defaultGateway) out.push(`ip default-gateway ${d.defaultGateway}`);
  const routers: [IpDevice, string][] = [[d, ''], ...(d instanceof L3Device ? ([...d.vrfs.values()] as Vrf[]).map((v): [IpDevice, string] => [v, ` vrf ${v.vrfName}`]) : [])];
  for (const [x, vrf] of routers) if (x instanceof L3Device && !(d instanceof Firewall)) {
    out.push(...natConfig(x.nat, vrf, prefixToMask, x === d));
  }
  if (!(d instanceof Firewall)) for (const [x] of routers) if (x instanceof L3Device) out.push(...multicastConfig(x, x === d ? undefined : (x as Vrf).vrfName));
  if (d instanceof L3Device && !(d instanceof Firewall)) out.push(...msdpConfig(d.msdp), ...multicast6Config(d));
  for (const [x, vrf] of routers) for (const r of x.staticRoutes) {
    const via = [r.exitInterface, r.nextHop].filter(Boolean).join(' ');
    const zoneName = d instanceof Firewall && r.nextHop && r.exitInterface ? d.findIface(r.exitInterface)?.nameif : undefined;
    if (zoneName) {
      out.push(`route ${zoneName} ${r.network} ${prefixToMask(r.prefix)} ${r.nextHop} ${r.ad}${routeTrack(r)}`);
      continue;
    }
    out.push(`ip route${vrf} ${r.network} ${prefixToMask(r.prefix)} ${via}${r.ad !== 1 ? ` ${r.ad}` : ''}${r.global ? ' global' : ''}${r.tag !== undefined ? ` tag ${r.tag}` : ''}${r.name !== undefined ? ` name ${r.name}` : ''}${r.permanent ? ' permanent' : ''}${routeTrack(r)}`);
  }
  for (const [x, vrf] of routers) for (const r of x.ipv6.statics) out.push(d instanceof Firewall ? `ipv6 route ${d.interfaces.find((i) => i.name === r.exitInterface)?.nameif ?? r.exitInterface} ${r.network}/${r.prefix} ${r.nextHop} ${r.ad}` : ipv6RouteConfig(r).replace('ipv6 route', `ipv6 route${vrf}`));
  if (d instanceof L3Device) {
    if (d.localPolicy !== undefined) out.push(`ip local policy route-map ${d.localPolicy}`);
    for (const [n, es] of d.asPathLists) for (const e of es) out.push(`ip as-path access-list ${n} ${e.action} ${e.regexp}`);
    for (const [n, t] of d.prefixNotes) out.push(`ip prefix-list ${n} description ${t}`);
    for (const [name, es] of d.prefixLists) for (const e of es) out.push(`${e.network.includes(':') ? 'ipv6' : 'ip'} prefix-list ${name} seq ${e.seq} ${e.action} ${e.network}/${e.prefix}${e.ge ? ` ge ${e.ge}` : ''}${e.le ? ` le ${e.le}` : ''}`);
    for (const [name, es] of d.routeMaps) for (const e of es) {
      out.push('!', `route-map ${name} ${e.action} ${e.seq}`);
      if (e.description) out.push(` description ${e.description}`);
      for (const c of matchClauses(e, (p) => d.prefixLists.get(p)?.[0]?.network.includes(':') ?? false)) out.push(` match ${c.typed}`);
      if (e.continue !== undefined) out.push(` continue${e.continue === true ? '' : ` ${e.continue}`}`);
      for (const c of setClauses(e)) out.push(` set ${c}`);
    }
    for (const [name, es] of d.communityLists) for (const e of es) out.push(`ip community-list ${/^\d+$/.test(name) ? '' : e.expanded ? 'expanded ' : 'standard '}${name} ${e.action} ${e.values.join(' ')}`);
    if (d.kind === 'router' && (d as Router).bundles.systemPriority !== 32_768) out.push(`lacp system-priority ${(d as Router).bundles.systemPriority}`);
    for (const [name, keys] of d.keyChains) {
      out.push('!', `key chain ${name}`);
      for (const [id, text] of keys) out.push(` key ${id}`, ...(text ? [`  key-string ${text}`] : []), ...keyLifeLines(d.keyLives.get(`${name}|${id}`)));
    }
    if (!(d instanceof Firewall)) for (const [n, g] of d.objectGroups) out.push('!', `object-group ${g.kind} ${n}`, ...(g.description ? [` description ${g.description}`] : []), ...groupLines(g).map((l) => ` ${l}`));
    for (const acl of d.acls.values()) {
      if (/^\d+$/.test(acl.name)) {
        out.push('!');
        for (const e of acl.entries) out.push(`access-list ${acl.name} ${formatAclEntry(e, acl.type, true)}`);
      } else {
        out.push('!', `ip access-list ${acl.type} ${acl.name}`);
        for (const e of acl.entries) out.push(` ${e.action === 'remark' ? '' : `${e.seq} `}${formatAclEntry(e, acl.type, true)}`);
      }
    }
  }
  if (d instanceof L3Device) for (const acl of d.acls6.values()) out.push('!', `ipv6 access-list ${acl.name}`, ...acl.entries.map((e) => ` ${e.action === 'remark' ? '' : `sequence ${e.seq} `}${formatAclEntry(e, acl.type, true)}`));
  if (ios) {
    const http = [
      ...(ios.http.server ? ['ip http server'] : []),
      ...(ios.http.authLocal ? ['ip http authentication local'] : []),
      ...(ios.http.secure ? ['ip http secure-server'] : []),
    ];
    if (http.length) out.push('!', ...http);
    const snmp = ios.snmp.config();
    if (snmp.length) out.push('!', ...snmp);
    if (ios.http.restconf) out.push('!', 'restconf');
    if (ios.netconf.enabled) out.push('!', 'netconf-yang');
    if (ios.nextConfigRegister !== DEFAULT_CONFIG_REGISTER) out.push('!', `config-register ${IosDevice.register(ios.nextConfigRegister).toLowerCase()}`);
  }
  const pki = ios?.pki.config('pki') ?? [];
  if (pki.length) out.push('!', ...pki);
  const trailing = ios?.extras.trailingConfig() ?? [];
  if (trailing.length) out.push('!', ...trailing);
  if (d instanceof L3Device) out.push(...mplsConfig(d));
  if (d instanceof Switch) out.push(...d.l2.config((v) => formatVlanList([...v])), ...flexConfig(d));
  if (d instanceof L3Device && !(d instanceof Firewall)) out.push(...observeConfig(d));
  out.push('!', ...(ios ? ios.mgmt.lineConfig() : ['line con 0', '!', 'line vty 0 4', ' login']), '!');
  const ntp = ios?.ntp.config().filter((l) => l.startsWith('ntp')) ?? [];
  if (ntp.length) out.push(...ntp, '!');
  out.push('end');
  const woven = ios ? ios.kept.weave(out) : out;
  const text = (d instanceof Firewall ? firewallDialect(d, woven) : woven).join('\n');
  return text.replace('{bytes}', String(text.length));
}

// ---------------------------------------------------------------- show ip interface and logging

export function showIpInterface(i: Interface): string {
  const { status, protocol } = interfaceStatus(i);
  const lines = [`${i.name} is ${status}, line protocol is ${protocol}`];
  if (!i.ip) return [...lines, '  Internet protocol processing disabled'].join('\n');
  lines.push(`  Internet address is ${i.ip.address}/${i.ip.prefix}`, '  Broadcast address is 255.255.255.255');
  if (i.dhcpClient) lines.push('  Address determined by DHCP');
  else lines.push('  Address determined by non-volatile memory');
  lines.push('  MTU is 1500 bytes');
  if (i.helpers?.length) lines.push(`  Helper addresses are ${i.helpers.join(' ')}`);
  else lines.push('  Helper address is not set');
  lines.push(`  Outgoing Common access list is not set`, `  Outgoing access list is ${i.accessGroup?.out ?? 'not set'}`);
  lines.push(`  Inbound Common access list is not set`, `  Inbound  access list is ${i.accessGroup?.in ?? 'not set'}`);
  lines.push(`  Proxy ARP is enabled`, `  ICMP unreachables are ${i.unreachables === false ? 'never' : 'always'} sent`);
  lines.push(`  IP NAT ${i.nat ? `${i.nat === 'inside' ? 'Inside' : 'Outside'} interface` : 'disabled'}`);
  return lines.join('\n');
}

export function showLogging(d: Device): string {
  return d instanceof IosDevice ? d.syslog.show() : d.log.join('\n');
}
