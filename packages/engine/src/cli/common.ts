import { INVALID, NoSuchCommand, wrong } from '../core/input-error';
import type { ShellJob } from './job';
import { isValidIp } from '../core/addressing';
import type { Device, Interface } from '../devices/device';
import { IpDevice } from '../devices/ip-device';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { Switch, type RaGuardPolicy } from '../devices/switch';
import type { ClassMap, PolicyClass, PolicyMap } from '../services/qos';
import type { BgpProcess } from '../routing/bgp';
import type { EigrpProcess } from '../routing/eigrp';
import type { BgpFamily } from '../core/frames';
import type { OspfProcess } from '../routing/ospf';
import type { RouteMapEntry } from '../routing/policy';
import type { RipProcess } from '../routing/rip';
import type { Acl } from '../services/acl';
import type { ArpAcl } from '../switching/arp-inspection';
import type { DhcpPool } from '../services/dhcp';
import type { LineConfig } from '../services/management';
import type { AaaGroup, AaaServer } from '../services/aaa';
import { IosDevice } from '../devices/ios-device';
import type { Interaction, Shell, VtyPlace } from './remote';

/** IOS command modes. */
export type Mode =
  | 'user'
  | 'privileged'
  | 'config'
  | 'config-if'
  | 'config-if-range'
  | 'config-subif'
  | 'config-vlan'
  | 'config-router'
  | 'config-router-rip'
  | 'config-router-eigrp'
  | 'config-router-bgp'
  | 'config-router-isis'
  | 'config-router-isis-af'
  | 'config-rtr'
  | 'config-rtr-eigrp'
  | 'config-rtr-rip'
  | 'config-router-af'
  | 'config-router-named'
  | 'config-router-eigrp-af'
  | 'config-router-af-if'
  | 'config-router-af-topo'
  | 'config-route-map'
  | 'config-keychain'
  | 'config-keychain-key'
  | 'dhcp-config'
  | 'config-dhcpv6'
  | 'config-vrf'
  | 'config-vrf-af'
  | 'config-telephony'
  | 'config-ephone-dn'
  | 'config-ephone'
  | 'config-std-nacl'
  | 'config-ext-nacl'
  | 'config-ipv6-acl'
  | 'config-arp-nacl'
  | 'config-line'
  | 'config-radius-server'
  | 'config-server-tacacs'
  | 'config-sg-radius'
  | 'config-sg-tacacs+'
  | 'config-ra-guard'
  | 'config-cmap'
  | 'config-pmap'
  | 'config-pmap-c'
  | 'config-archive'
  | 'config-archive-log-cfg'
  | 'config-network-object'
  | 'config-service-object'
  | 'config-network-object-group'
  | 'config-service-object-group'
  | 'config-url-filter'
  | 'config-fw-pmap'
  | 'config-fw-pmap-c'
  | 'config-ipsec-proposal'
  | 'config-tunnel-ipsec'
  | 'config-bba-group'
  | 'config-ip-sla'
  | 'config-time-range'
  | 'config-webvpn'
  | 'config-group-policy'
  | 'config-tunnel-general'
  | 'config-tunnel-webvpn'
  | 'config-isakmp'
  | 'config-crypto-map'
  | 'ipsec-profile'
  | 'cfg-crypto-trans'
  | 'config-ikev2-proposal'
  | 'config-ikev2-policy'
  | 'config-ikev2-keyring'
  | 'config-ikev2-keyring-peer'
  | 'config-ikev2-profile'
  | 'config-cmap-inspect'
  | 'config-pmap-inspect'
  | 'config-pmap-c-inspect'
  | 'config-sec-zone'
  | 'config-sec-zone-pair'
  | 'config-profile'
  | 'config-ca-trustpoint'
  | 'config-ca-chain'
  | 'config-ca-server'
  | 'config-network-group'
  | 'config-service-group'
  | 'config-track'
  | 'config-view'
  | 'config-flow-record'
  | 'config-flow-exporter'
  | 'config-flow-monitor'
  | 'config-flow-top-talkers'
  | 'config-cp'
  | 'config-applet'
  | 'config-kron-policy'
  | 'config-kron-occurrence'
  | 'config-mst'
  | 'config-ext-macl'
  | 'config-access-map'
  | 'config-dhcp-guard'
  | 'config-fw-cmap'
  | 'config-http-cmap'
  | 'config-regex-cmap'
  | 'config-http-pmap'
  | 'config-dns-pmap'
  | 'config-protocol-object-group'
  | 'config-icmp-object-group'
  | 'config-http-pmap-c'
  | 'config-dns-pmap-p'
  | 'config-http-pmap-p'
  | 'config-aaa-server-host'
  | 'config-aaa-server-group'
  | 'config-dns-server-group'
  | 'config-ikev1-policy'
  | 'config-fw-ipsec-profile'
  | 'config-username'
  | 'config-ssl-policy';

/** The parts of a CLI session that commands read and change. */
export interface Session {
  readonly device: Device;
  mode: Mode;
  currentInterface?: Interface;
  /** `interface range`: interface commands run once per port in the range. */
  currentRange?: Interface[];
  currentVlan?: number;
  currentOspf?: OspfProcess;
  currentRip?: RipProcess;
  currentEigrp?: EigrpProcess;
  currentBgp?: BgpProcess;
  currentIsis?: import('../routing/isis').IsisProcess;
  /** `address-family ...` inside `router bgp`. */
  currentFamily?: BgpFamily;
  /** `route-map <name> permit <seq>`. */
  currentRouteMap?: RouteMapEntry;
  voiceId?: number;
  currentPool?: DhcpPool;
  currentAcl?: Acl;
  /** `arp access-list <name>`. */
  currentArpAcl?: ArpAcl;
  /** `line vty` or `line con`. */
  currentLine?: LineConfig;
  /** `radius server <name>` or `tacacs server <name>`. */
  currentAaaServer?: AaaServer;
  /** `aaa group server radius|tacacs+ <name>`. */
  currentAaaGroup?: AaaGroup;
  /** `ipv6 nd raguard policy <name>`. */
  /** `spanning-tree mst configuration` being typed; it counts from `exit` on. */
  mstDraft?: import('../switching/stp').MstRegion;
  currentMacAcl?: import('../switching/filters').MacAcl;
  currentAccessMap?: import('../switching/filters').AccessMapEntry;
  currentRaGuard?: RaGuardPolicy;
  /** `class-map <name>`, `policy-map <name>` and a `class` inside it. */
  currentClassMap?: ClassMap;
  currentPolicyMap?: PolicyMap;
  currentPolicyClass?: PolicyClass;
  /** Firewalls: the object, group, filter, proposal or peer being edited. */
  currentName?: string;
  /** Questions the session is waiting on (`Password:`) and the telnet or SSH session it opened. */
  readonly io: Interaction;
  /** True for a telnet or SSH session, false on the console. */
  readonly remote: boolean;
  /** The VTY line of a telnet or SSH session, and the address it comes from. */
  readonly place?: VtyPlace;
  /** Set by `exit` in a remote session: the connection closes. */
  closed: boolean;
  /** Set while a live terminal runs a line: takes commands whose output arrives over time. */
  onJob?: (job: ShellJob) => void;
  /** Set by `reload` once confirmed: the session restarts the device after the command finishes. */
  reloadRequested?: string;
  /** Privilege level; unset is 1 in user EXEC and 15 in privileged EXEC. */
  level?: number;
  /** The folder in flash this session is in (`cd`). */
  cwd?: string;
  /** The parser view this session is in. */
  view?: string;
  /** Who typed into this session, for the configuration change logger (`console`, or a VTY user). */
  readonly user: string;
  /** Opens a session on another device, for telnet and SSH. */
  spawn(device: IosDevice, privilege: number, user?: string, place?: VtyPlace): Shell;
  /** Runs a line as if it had been typed here. */
  execute(line: string): string;
  /** Ends a console EXEC session: back to user EXEC, or to the login prompt when the console has one. */
  logOut(): string | void;
}

export interface Command {
  /**
   * Keywords, each matched by unambiguous prefix like IOS ("sh run", "conf t"). `<x>` is a free
   * argument; a final `<x...>` swallows the rest of the line.
   */
  syntax: string;
  modes: Mode[];
  help: string;
  /** Keywords the last argument takes ("access", "trunk"), so Tab and `?` can offer them. */
  choices?: string[];
  run: (s: Session, args: string[]) => string | void;
}

export const CONFIG_MODES: Mode[] = [
  'config',
  'config-archive',
  'config-archive-log-cfg',
  'config-if',
  'config-if-range',
  'config-subif',
  'config-vlan',
  'config-router',
  'config-router-rip',
  'config-router-eigrp',
  'config-router-bgp',
  'config-router-isis',
  'config-router-isis-af',
  'config-rtr',
  'config-rtr-eigrp',
  'config-rtr-rip',
  'config-router-af',
  'config-router-named',
  'config-router-eigrp-af',
  'config-router-af-if',
  'config-router-af-topo',
  'config-route-map',
  'config-keychain',
  'config-keychain-key',
  'dhcp-config',
  'config-dhcpv6',
  'config-vrf',
  'config-vrf-af',
  'config-telephony',
  'config-ephone-dn',
  'config-ephone',
  'config-std-nacl',
  'config-ext-nacl',
  'config-ipv6-acl',
  'config-arp-nacl',
  'config-line',
  'config-radius-server',
  'config-server-tacacs',
  'config-sg-radius',
  'config-sg-tacacs+',
  'config-ra-guard',
  'config-cmap',
  'config-cmap-inspect',
  'config-pmap-inspect',
  'config-pmap-c-inspect',
  'config-sec-zone',
  'config-sec-zone-pair',
  'config-profile',
  'config-pmap',
  'config-pmap-c',
  'config-network-object',
  'config-service-object',
  'config-network-object-group',
  'config-service-object-group',
  'config-url-filter',
  'config-fw-pmap',
  'config-fw-pmap-c',
  'config-ipsec-proposal',
  'config-tunnel-ipsec',
  'config-bba-group',
  'config-ip-sla',
  'config-time-range',
  'config-webvpn',
  'config-group-policy',
  'config-tunnel-general',
  'config-tunnel-webvpn',
  'config-isakmp',
  'config-crypto-map',
  'ipsec-profile',
  'cfg-crypto-trans',
  'config-ikev2-proposal',
  'config-ikev2-policy',
  'config-ikev2-keyring',
  'config-ikev2-keyring-peer',
  'config-ikev2-profile',
  'config-ca-trustpoint',
  'config-ca-chain',
  'config-ca-server',
  'config-network-group',
  'config-service-group',
  'config-track',
  'config-view',
  'config-flow-record',
  'config-flow-exporter',
  'config-flow-monitor',
  'config-flow-top-talkers',
  'config-cp',
  'config-applet',
  'config-kron-policy',
  'config-kron-occurrence',
  'config-mst',
  'config-ext-macl',
  'config-access-map',
  'config-dhcp-guard',
  'config-fw-cmap',
  'config-http-cmap',
  'config-regex-cmap',
  'config-http-pmap',
  'config-dns-pmap',
  'config-protocol-object-group',
  'config-icmp-object-group',
  'config-http-pmap-c',
  'config-dns-pmap-p',
  'config-http-pmap-p',
  'config-aaa-server-host',
  'config-aaa-server-group',
  'config-dns-server-group',
  'config-ikev1-policy',
  'config-fw-ipsec-profile',
  'config-username',
  'config-ssl-policy',
];
export const IF_MODES: Mode[] = ['config-if', 'config-if-range', 'config-subif'];
/** Switchport commands: one interface, or a range of them. */
export const L2_IF_MODES: Mode[] = ['config-if', 'config-if-range'];
export const EXEC: Mode[] = ['user', 'privileged'];

export { INVALID, NoSuchCommand, wrong };

export function requireSwitch(s: Session): Switch {
  if (!(s.device instanceof Switch)) throw new NoSuchCommand();
  return s.device;
}

/** A device with port-channels: a switch, or a router (a firewall has commands of its own). */
export function bundling(s: Session): Switch | Router {
  if (!(s.device instanceof Switch) && s.device.kind !== 'router') throw new NoSuchCommand();
  return s.device as Switch | Router;
}

/** The address a device names itself with in LACP and PAgP. */
export const bundleMac = (d: Device): string => (d instanceof Switch ? d.bridgeMac : (d.interfaces[0]?.mac ?? ''));

/** A router, a firewall or a switch: whatever can route, filter and stand in for a gateway. */
export function requireL3(s: Session): L3Device {
  if (!(s.device instanceof L3Device)) throw new NoSuchCommand();
  return s.device;
}

/** As {@link requireL3}, for commands that start a routing protocol: a switch needs `ip routing` first. */
export function requireRouting(s: Session): L3Device {
  const d = requireL3(s);
  if (d instanceof Switch && !d.ipRouting) throw new Error('IP routing not enabled');
  return d;
}

export function requireRouter(s: Session): Router {
  if (!(s.device instanceof Router)) throw new NoSuchCommand();
  return s.device;
}

export function requireIos(s: Session): IosDevice {
  if (!(s.device instanceof IosDevice)) throw new NoSuchCommand();
  return s.device;
}

export function requireIp(s: Session): IpDevice {
  if (!(s.device instanceof IpDevice)) throw new Error('Command not supported on this device');
  return s.device;
}

export function vlanId(arg: string | undefined): number {
  const n = Number(arg);
  if (!Number.isInteger(n) || n < 1 || n > 4094) throw wrong(arg);
  return n;
}

export function ip(arg: string | undefined): string {
  if (!arg || !isValidIp(arg)) throw wrong(arg);
  return arg;
}

export function int(arg: string | undefined, min: number, max: number): number {
  const n = Number(arg);
  if (!Number.isInteger(n) || n < min || n > max) throw wrong(arg);
  return n;
}

export function iface(s: Session): Interface {
  return s.currentInterface!;
}

/** True when `word` is an abbreviation of `keyword` ("ov" for "overload"). */
export function abbrev(word: string | undefined, keyword: string): boolean {
  return word !== undefined && word.length > 0 && keyword.startsWith(word.toLowerCase());
}

export function parseVlanList(list: string): Set<number> {
  const out = new Set<number>();
  for (const part of list.split(',')) {
    if (!/^\d+(-\d+)?$/.test(part)) throw wrong(list);
    const [a, b] = part.split('-').map(Number);
    if (a! < 1 || (b ?? a!) > 4094) throw new Error('Bad VLAN list');
    for (let v = a!; v <= (b ?? a!); v++) out.add(v);
  }
  return out;
}
