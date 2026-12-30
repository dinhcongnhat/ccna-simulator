import type { PortAuth } from '../switching/dot1x';
import { onFresh } from '../core/fresh';
import { cageMbps, portNames, setPortType, type Cage, type PortType, type Transceiver } from './ports';
import type { Frame } from '../core/frames';
import { cableWorks, type Link, type Topology } from '../core/topology';
import type { ScheduledEvent } from '../core/scheduler';
import { nextMac, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { Ipv6Address } from '../core/ipv6';

export type SwitchportMode = 'access' | 'trunk';

/**
 * - `physical`: a port with a cable socket.
 * - `subinterface`: a router sub-interface (Gi0/0.10) that rides its parent's cable with an 802.1Q tag.
 * - `svi`: a switch virtual interface (Vlan10), the switch's own Layer 3 presence in a VLAN.
 * - `loopback`: a virtual interface that is always up once enabled.
 * - `port-channel`: an EtherChannel (Port-channel1), up while at least one member port is bundled.
 * - `radio`: an 802.11 radio. It takes no cable; a client's radio is up while it is associated.
 * - `dialer`, `virtual-template`, `virtual-access`: PPP. A dialer is a client's end of a PPPoE session;
 *   a server clones its virtual template into one virtual-access interface per user.
 * - `ppp`, `vpn`: the adapter a PC gets when it dials in or connects to a VPN.
 */
export type InterfaceKind = 'physical' | 'subinterface' | 'svi' | 'loopback' | 'port-channel' | 'radio' | 'dialer' | 'virtual-template' | 'virtual-access' | 'tunnel' | 'ppp' | 'vpn';

/** An interface whose packets travel inside something else: a PPPoE session or a VPN tunnel. */
export interface Overlay {
  /** The address of the far end, reached directly. */
  peer?: Ipv4Address;
  /** The largest packet that fits. */
  mtu: number;
  send(p: import('../core/frames').IpPacket): void;
  /** Several far ends: the packet and the next hop it goes to. */
  sendTo?(p: import('../core/frames').IpPacket, nextHop: Ipv4Address): void;
  /** Links that carry IPv6 as it is (PPP); without it, what fits in the common form goes through `send`. */
  send6?(p: import('../core/frames').Ipv6Packet): void;
  /** GRE also carries IS-IS. */
  sendIsis?(p: import('../core/frames').IsisPacket): void;
}

/** PPP settings of a dialer or a virtual template. */
export interface PppConfig {
  encapsulation?: boolean;
  /** `ppp authentication chap pap`, in order of preference. */
  auth?: ('chap' | 'pap')[];
  /** `callin`: only check callers, do not ask the provider to prove itself. */
  callin?: boolean;
  chapHost?: string;
  chapPassword?: string;
  papUser?: string;
  papPassword?: string;
  /** `dialer pool <n>` on a dialer. */
  dialerPool?: number;
  dialerGroup?: number;
  /** `ip address negotiated`. */
  negotiated?: boolean;
  /** `ip unnumbered <interface>`. */
  unnumbered?: string;
  /** `ppp ipcp dns request`, `ppp ipcp route default`. */
  dnsRequest?: boolean;
  defaultRoute?: boolean;
  /** Templates: `ppp ipcp dns <first> [second]` and `peer default ip address pool <name>`. */
  dns?: Ipv4Address[];
  pool?: string;
  /** `peer default ipv6 pool <name>`: a prefix of an `ipv6 local pool` for each user. */
  pool6?: string;
  /** Virtual-access interfaces: the template they were made from. */
  cloned?: string;
}

/** Kinds of interface that only ever have one neighbour, and no ARP. */
const POINT_TO_POINT = new Set<InterfaceKind>(['dialer', 'virtual-template', 'virtual-access', 'tunnel', 'ppp', 'vpn']);
export const isPointToPoint = (i: Interface): boolean => i.overlay !== undefined || POINT_TO_POINT.has(i.kind);

/** Every kind of device the simulator can build. */
export type DeviceKind = 'pc' | 'server' | 'switch' | 'router' | 'firewall' | 'wlc' | 'ap';

/** Why a port was err-disabled. `shutdown` then `no shutdown` brings it back. */
export type ErrDisableReason = 'link-state' | 'security-violation' | 'bpduguard' | 'psecure-violation' | 'arp-inspection' | 'storm-control';

export type ChannelMode = 'on' | 'active' | 'passive' | 'desirable' | 'auto';

export type ViolationMode = 'shutdown' | 'restrict' | 'protect' | 'shutdown vlan';

export interface SecureMac {
  mac: MacAddress;
  vlan: number;
  type: 'static' | 'sticky' | 'dynamic';
  /** When it was learned, and last heard. */
  since?: number;
  heard?: number;
}

/** `switchport port-security ...` on an access port. */
export interface PortSecurityConfig {
  enabled: boolean;
  maximum: number;
  violation: ViolationMode;
  sticky: boolean;
  addresses: SecureMac[];
  violations: number;
  /** The source MAC and VLAN of the last frame seen, as `show port-security interface` reports it. */
  lastSource?: { mac: MacAddress; vlan: number };
  /** `aging time <min>`, `aging type inactivity`, `aging static`. */
  aging?: { minutes?: number; inactivity?: boolean; statics?: boolean };
  /** `maximum <n> vlan access|voice`. */
  vlanMax?: { access?: number; voice?: number };
  /** `violation shutdown vlan`: the VLANs a violation closed on this port. */
  shutVlans?: Set<number>;
}

/** Per-port spanning tree settings. */
export interface InterfaceStpConfig {
  portfast?: boolean;
  bpduGuard?: boolean;
  /** `spanning-tree guard loop|none`. */
  guardLoop?: boolean;
  /** `spanning-tree bpdufilter enable|disable`. */
  bpduFilter?: boolean;
  /** `spanning-tree portfast network`: a port to another switch, checked by bridge assurance. */
  network?: boolean;
  linkType?: 'point-to-point' | 'shared';
  /** `spanning-tree vlan|mst <n> cost|port-priority`, by tree: `vlan 10`, `mst 1`. */
  trees?: Record<string, { cost?: number; priority?: number }>;
  /** `spanning-tree guard root`: never let this port become the root port. */
  guardRoot?: boolean;
  cost?: number;
  priority?: number;
}

export interface Ipv6InterfaceAddress {
  address: Ipv6Address;
  prefix: number;
  /** Typed as `<prefix>/64 eui-64`; the interface ID comes from the MAC. */
  eui64?: boolean;
  /** Learned from a router advertisement (SLAAC). */
  slaac?: boolean;
  /** From a DHCPv6 server. */
  dhcp?: boolean;
  /** Built from the delegated prefix of this name. */
  delegated?: string;
  /** Another device on the link had it first. */
  duplicate?: boolean;
}

export interface Ipv6InterfaceConfig {
  /** `ipv6 enable`: a link-local address without any global one. */
  enabled: boolean;
  addresses: Ipv6InterfaceAddress[];
  /** `ipv6 address fe80::1 link-local`; otherwise the link-local address is derived with EUI-64. */
  linkLocal?: Ipv6Address;
  /** `ipv6 address autoconfig` on a router, or SLAAC on a PC. */
  autoconfig?: boolean;
  /** `ipv6 address autoconfig default`: also a default route to the router that advertises. */
  autoconfigDefault?: boolean;
  /** Another device on the link uses our link-local address: IPv6 does not work here. */
  linkLocalDuplicate?: boolean;
  /** `ipv6 address <prefix name> <rest>/<length>`: an address in a prefix that DHCPv6 delegates to us. */
  fromPrefix?: { name: string; rest: Ipv6Address; prefix: number }[];
  /** `ipv6 nd ...`: what our router advertisements say. */
  nd?: {
    managed?: boolean;
    other?: boolean;
    suppress?: boolean;
    /** `ipv6 nd prefix <prefix> no-autoconfig` (or `default`): hosts build no address from it. */
    noAuto?: string[];
    /** Prefixes for a dial-up user, which are not ours. */
    extra?: { prefix: Ipv6Address; length: number }[];
    /** `ipv6 nd prefix <prefix> no-advertise` (or `default`): not in our advertisements. */
    hidden?: string[];
    /** `ipv6 nd ra lifetime` in seconds (0: not a default router) and `ipv6 nd ra interval`. */
    lifetime?: number;
    interval?: number;
    /** `ipv6 nd router-preference`: which of several routers hosts choose. */
    preference?: 'high' | 'low';
    /** `ipv6 nd reachable-time` and `ipv6 nd ns-interval`, in milliseconds; both are advertised. */
    reachable?: number;
    retransmit?: number;
    /** `ipv6 nd dad attempts`: 0 uses addresses unchecked. */
    dad?: number;
  };
  /** `ipv6 unnumbered <interface>`: packets of ours leave with the address of that interface. */
  unnumbered?: string;
  /** `ipv6 mtu`. */
  mtu?: number;
  /** `ipv6 verify unicast source reachable-via rx|any`. */
  verify?: { mode: 'rx' | 'any'; drops: number };
  /** `no ipv6 unreachables` sets this to false. */
  unreachables?: boolean;
}

/** `ipv6 dhcp server|relay|client` and `ipv6 address dhcp`. */
export interface InterfaceDhcp6 {
  server?: string;
  relay?: Ipv6Address[];
  client?: boolean;
  /** `ipv6 dhcp client pd <name>`. */
  prefixName?: string;
}

export interface Interface {
  name: string; // "GigabitEthernet0/1"
  readonly fullName: string; // "SW1 Gi0/1"
  kind: InterfaceKind;
  /** `vrf forwarding <name>`. */
  vrf?: string;
  /** `mpls ip`: LDP and labelled packets here. */
  mpls?: boolean;
  /** `interface Tunnel<n>`. */
  tunnel?: import('../services/tunnels').TunnelConfig;
  /** `crypto map <name>`. */
  cryptoMap?: string;
  device: Device;
  mac: MacAddress;
  adminUp: boolean;
  media: 'copper' | 'fiber';
  /** Ports that take a module: the kind of cage. */
  cage?: Cage;
  /** The optical module in the cage. */
  transceiver?: Transceiver;
  /** Stacks: which member the port is on, counted from the top. */
  place?: number;
  /** The stack member with this port is off or gone. */
  offline?: boolean;
  /** Its stack broke in two: this port of the part that lost touch belongs to another switch now, as this port. */
  lent?: Interface;
  link?: Link;
  /** Line protocol state. Physical ports need a cable; virtual interfaces follow their own rules. */
  readonly isUp: boolean;
  /** Frames sent and received, for SNMP's ifInUcastPkts and ifOutUcastPkts. */
  counters: PortCounters;
  // Layer 3 (routers, PCs, SVIs)
  ip?: { address: Ipv4Address; prefix: number };
  /** `ip address <ip> <mask> secondary`. */
  secondary?: { address: Ipv4Address; prefix: number }[];
  /** `ip policy route-map <name>`: policy routing of packets that come in here. */
  policyMap?: string;
  /** `ip verify unicast source reachable-via rx|any [allow-default] [acl]`, and what it dropped. */
  rpf?: { mode: 'rx' | 'any'; allowDefault?: boolean; acl?: string; drops: number };
  /** `no ip proxy-arp` and `ip local-proxy-arp`. */
  proxyArp?: boolean;
  localProxyArp?: boolean;
  // Sub-interfaces
  parent?: Interface;
  /** `encapsulation dot1Q <vlan>` on a sub-interface. */
  encapVlan?: number;
  encapNative?: boolean;
  // SVIs
  vlan?: number;
  // Layer 2 (switches)
  mode: SwitchportMode;
  /** Set on the IPv6 view of an interface (see `ipv6/view.ts`): the interface itself, and its global prefixes. */
  real?: Interface;
  nets?: Ipv6InterfaceAddress[];
  accessVlan: number;
  /** The VLAN a RADIUS server or the port's fallback put it in, in place of `accessVlan`. */
  authVlan?: number;
  /** `authentication port-control`, `mab` and `dot1x` settings of a switch port. */
  auth?: PortAuth;
  allowedVlans: Set<number> | 'all';
  nativeVlan: number;
  description?: string;
  /** `bandwidth` in kbps, used for the OSPF cost. Defaults to the port speed. */
  bandwidth?: number;
  /** `delay`, in tens of microseconds, used for the EIGRP metric. */
  delay?: number;
  /** EIGRP settings by AS number (`ip hello-interval eigrp`, `ip hold-time eigrp`). */
  eigrp?: Record<number, InterfaceEigrpConfig>;
  /** RIP authentication (`ip rip authentication ...`). */
  rip?: InterfaceRipConfig;
  /** IS-IS: `ip router isis`, `ipv6 router isis` and `isis ...`. */
  isis?: import('../routing/isis').InterfaceIsisConfig;
  /** A switch port turned into a router interface with `no switchport`. */
  routed?: boolean;
  /** Per-interface OSPF settings (`ip ospf ...`). */
  ospf?: InterfaceOspfConfig;
  /** The same for IPv6: `ipv6 ospf ...`, `ipv6 eigrp ...` and `ipv6 rip <name> enable`. */
  ospf6?: InterfaceOspfConfig;
  eigrp6?: Record<number, InterfaceEigrpConfig>;
  rip6?: string[];
  /** `no ip unreachables` sets this to false: packets this interface receives are dropped without an ICMP error. */
  unreachables?: boolean;
  /** `ip access-group <acl> in|out`. */
  accessGroup?: { in?: string; out?: string };
  /** `ipv6 traffic-filter <acl> in|out`. */
  trafficFilter?: { in?: string; out?: string };
  dhcp6?: InterfaceDhcp6;
  /** Firewalls: `nameif`, the name policies know this interface by. Without one the interface passes nothing. */
  nameif?: string;
  /** Firewalls: `security-level`, 0 (untrusted) to 100 (trusted). */
  securityLevel?: number;
  /** Firewalls: `management-only`: traffic to the firewall, never through it. */
  managementOnly?: boolean;
  /** Firewalls: `ip address ... standby ...`: the address of each unit of a failover pair. */
  failoverIp?: { active: Ipv4Address; standby: Ipv4Address; prefix: number };
  /** Set while a PPPoE session or VPN tunnel carries this interface. */
  overlay?: Overlay;
  ppp?: PppConfig;
  /**
   * PPPoE on an Ethernet interface: `pppoe-client dial-pool-number <n>` dials for that dialer pool,
   * `pppoe enable group <name>` serves clients. On a firewall `pppoe client vpdn group <name>` and
   * `ip address pppoe [setroute]`.
   */
  pppoe?: { dialPool?: number; group?: string; vpdn?: string; client?: boolean; setroute?: boolean };
  /** `ip tcp adjust-mss <bytes>`: lowers the segment size connections through here agree on. */
  adjustMss?: number;
  /** `ip nat inside` / `ip nat outside`. */
  nat?: 'inside' | 'outside';
  /** `ip helper-address`: DHCP relay targets. */
  helpers?: Ipv4Address[];
  /** `ip address dhcp`: the address comes from a DHCP server. */
  dhcpClient?: boolean;
  /** Set when a violation shut the port down (BPDU guard, port security). */
  errDisabled?: ErrDisableReason;
  /** `channel-group <n> mode <mode>` on a member port. */
  channelGroup?: { id: number; mode: ChannelMode };
  /** Members only: true while the port is bundled into its port-channel. */
  bundled?: boolean;
  stp?: InterfaceStpConfig;
  portSecurity?: PortSecurityConfig;
  ipv6?: Ipv6InterfaceConfig;
  /** `no cdp enable` sets this to false. */
  cdp?: boolean;
  /** `no mdix auto` sets this to false. Auto-MDIX is on by default, so any cable type works. */
  mdix?: boolean;
  /** `no lldp transmit` / `no lldp receive`. */
  lldp?: { transmit?: boolean; receive?: boolean };
  /** HSRP groups on this interface (`standby ...`). */
  hsrp?: HsrpInterfaceConfig;
  /** `ip dhcp snooping trust` and `ip dhcp snooping limit rate`. */
  dhcpSnooping?: { trust?: boolean; rateLimit?: number };
  /** `ip dhcp relay information trusted`: accept DHCP packets carrying option 82 without a relay address. */
  dhcpRelayTrusted?: boolean;
  /** `ip arp inspection trust` and `ip arp inspection limit rate <pps> [burst interval <s>]` (`none` for no limit). */
  arpInspection?: { trust?: boolean; rate?: number | 'none'; burst?: number };
  /** `ip verify source`: IP Source Guard filters on the source IP, or on IP and MAC with `port-security`. */
  sourceGuard?: 'ip' | 'ip-mac';
  /** VRRP groups on this interface (`vrrp ...`). */
  vrrp?: VrrpGroupConfig[];
  /** GLBP groups on this interface (`glbp ...`). */
  glbp?: GlbpGroupConfig[];
  /** `storm-control ...` thresholds and action. */
  stormControl?: StormControlConfig;
  /** `ipv6 nd raguard attach-policy [name]`: the RA guard policy on this port. */
  raGuard?: string;
  /** `service-policy input|output <policy-map>`. */
  servicePolicy?: { input?: string; output?: string };
  /** `bfd interval ...`. */
  bfd?: import('../services/bfd').BfdTimers;
  /** `ip flow ingress|egress` and `ip flow monitor <name> input|output`. */
  netflow?: { ingress?: boolean; egress?: boolean; input?: string[]; output?: string[] };
  /** `isis bfd`, `ip ospf bfd`: `false` opts out of `bfd all-interfaces`. */
  ospfBfd?: boolean;
  /** What the interface does with groups: memberships of the device itself, and settings of a router. */
  igmp?: {
    joins?: { group: string; source?: string }[];
    statics?: string[];
    version?: number;
    accessGroup?: string;
    limit?: number;
  };
  /** `ip pim ...`: multicast routing on this interface. */
  pim?: { mode: 'sparse' | 'dense' | 'sparse-dense'; priority?: number; passive?: boolean; boundary?: string };
  /** The same for IPv6: MLD, with version 3 standing for MLDv2, and `ipv6 pim`, which is on unless `off`. */
  mld?: Interface['igmp'];
  pim6?: { off?: boolean; priority?: number; passive?: boolean; boundary?: string };
  /** `zone-member security <zone>`. */
  zone?: string;
  /** `switchport voice vlan <id>`: the auxiliary VLAN for an IP phone on an access port. */
  voiceVlan?: number;
  /** `switchport nonegotiate`: DTP frames are not sent. */
  nonegotiate?: boolean;
  /** `switchport trunk encapsulation dot1q|negotiate` (multilayer switches). */
  trunkEncapsulation?: 'dot1q' | 'negotiate';
  /** `mtu <bytes>`; undefined keeps 1500. */
  mtu?: number;
  /** `ip mtu <bytes>`. */
  ipMtu?: number;
  /** `power inline auto|never`: PoE on this port (default auto). */
  powerInline?: 'auto' | 'never';
  /** `udld port [aggressive]`. */
  udld?: boolean;
  udldAggressive?: boolean;
  /** `power inline static max <mW>`. */
  powerMax?: { mode: 'auto' | 'static'; milliwatts: number };
  /** `switchport mode dynamic auto|desirable`: `mode` is then what DTP agreed on. */
  dtp?: 'auto' | 'desirable';
  /** `switchport protected`, `switchport block unicast|multicast`. */
  isolated?: boolean;
  blockUnknown?: { unicast?: boolean; multicast?: boolean };
  /** `switchport mode private-vlan host|promiscuous` and what belongs to it. */
  privateVlan?: { mode?: 'host' | 'promiscuous'; host?: [number, number]; mapping?: { primary: number; secondaries: number[] } };
  /** `private-vlan mapping <list>` on an SVI. */
  privateMapping?: number[];
  /** `switchport mode dot1q-tunnel`. */
  qinq?: boolean;
  /** `switchport backup interface <name> [preemption mode forced [delay]]`. */
  flexBackup?: { name: string; preempt?: boolean; delay?: number };
  /** `link state group <n> upstream|downstream`. */
  linkState?: { group: number; side: 'upstream' | 'downstream' };
  /** `mac access-group <name> in`. */
  macAccessGroup?: string;
  /** `ipv6 dhcp guard attach-policy <name>`. */
  dhcp6Guard?: string;
  /** `no autostate` on an SVI. */
  alwaysUp?: boolean;
  /** `lacp port-priority`, `lacp rate fast`; on a port-channel `port-channel min-links` and `lacp max-bundle`. */
  lacp?: { priority?: number; fast?: boolean; minLinks?: number; maxBundle?: number };
  /** `mls qos trust dscp|cos`: keep the marking that arrives (with `mls qos` on, untrusted ports reset DSCP to 0). */
  qosTrust?: 'dscp' | 'cos';
  /** `speed 10|100|1000` in Mbps: the rate the port really sends at. Unset means auto (the port's full speed). */
  speed?: number;
  /** `duplex full|half`. Unset means auto: negotiated with the far end. */
  duplex?: 'full' | 'half';
  /** Output queue results from traffic generator runs (`show interfaces`). */
  queueStats?: QueueStats;
}

/** Frames and bytes a port sent and received, for `show interfaces` and SNMP. */
export interface PortCounters {
  in: number;
  out: number;
  inBytes: number;
  outBytes: number;
  /** Broadcasts and multicasts. */
  inGroup: number;
  outGroup: number;
  /** Frames the cable lost on the way here. */
  lost: number;
  /** Half duplex: frames that had to wait or be sent again, and those hit late because the other end does not listen first. */
  collisions?: number;
  lateCollisions?: number;
  /** Load over the last 30 seconds, for `show interfaces`. */
  load?: PortLoad;
  /** When the last frame came in and went out, and when `clear counters` last ran. */
  lastIn?: number;
  lastOut?: number;
  clearedAt?: number;
}

export interface PortLoad {
  /** When the running window began, and the counters then. */
  at: number;
  from: [number, number, number, number];
  inBps: number;
  outBps: number;
  inPps: number;
  outPps: number;
}

const LOAD_WINDOW_MS = 30_000;

/** Works out the load of a port once a 30-second window has passed. */
export function sampleLoad(c: PortCounters, now: number): void {
  const totals: PortLoad['from'] = [c.inBytes, c.outBytes, c.in, c.out];
  if (!c.load) c.load = { at: now, from: [0, 0, 0, 0], inBps: 0, outBps: 0, inPps: 0, outPps: 0 };
  const l = c.load;
  const seconds = (now - l.at) / 1000;
  if (seconds * 1000 < LOAD_WINDOW_MS) return;
  const [ib, ob, ip, op] = totals.map((v, k) => Math.max(0, v - l.from[k]!) / seconds) as PortLoad['from'];
  c.load = { at: now, from: totals, inBps: Math.round(ib * 8), outBps: Math.round(ob * 8), inPps: Math.round(ip), outPps: Math.round(op) };
}

export function newCounters(): PortCounters {
  return { in: 0, out: 0, inBytes: 0, outBytes: 0, inGroup: 0, outGroup: 0, lost: 0 };
}

/** `clear counters`: the numbers start again, but not the time since the last frame. */
export function clearCounters(i: Interface): void {
  const { lastIn, lastOut } = i.counters;
  i.counters = { ...newCounters(), lastIn, lastOut, clearedAt: i.device.network?.scheduler.now ?? 0 };
  i.queueStats = undefined;
}

/** What traffic generator runs did to an interface's output queue. */
export interface QueueStats {
  packets: number;
  bytes: number;
  drops: number;
  /** Over the last run, in bps. */
  outputRate: number;
  depth: number;
  /** Queue capacity: the 40-packet hold queue, or the sum of the service policy's class queues. */
  max: number;
}

/** Full rate of a port in Mbps, from its name: Ethernet 10, FastEthernet 100, GigabitEthernet 1000, Serial a T1. */
export function portSpeedMbps(i: Interface): number {
  const base = i.parent ?? i;
  if (base.speed) return base.speed;
  if (base.media === 'fiber') return cageMbps(base);
  const n = base.name.toLowerCase();
  if (n.startsWith('fastethernet')) return 100;
  if (n.startsWith('serial')) return 1.544;
  // A computer calls its gigabit network card Ethernet; on a router the name means the old 10 Mbps port.
  if (n.startsWith('ethernet')) return base.device.kind === 'pc' || base.device.kind === 'server' ? 1000 : 10;
  if (n.startsWith('tengigabit')) return 10_000;
  return 1000;
}

/**
 * How a port really runs. Auto takes the best both ends offer. A far end with speed and duplex both
 * fixed does not negotiate, so below 1000 Mbps an auto port has to assume half duplex: the classic mismatch.
 */
export function duplexOf(i: Interface): 'full' | 'half' {
  const port = i.parent ?? i;
  if (port.duplex) return port.duplex;
  const far = port.link && (port.link.a === port ? port.link.b : port.link.a);
  if (!far?.duplex) return 'full';
  return far.duplex === 'half' || (far.speed !== undefined && far.speed < 1000) ? 'half' : 'full';
}

export interface VrrpGroupConfig {
  group: number;
  vip?: Ipv4Address;
  priority: number;
  /** On by default in VRRP, unlike HSRP. */
  preempt: boolean;
  description?: string;
  /** `vrrp <g> track <object> decrement <n>`. */
  tracks?: { object: number; decrement: number }[];
  auth?: { md5: boolean; key: string };
  /** `vrrp <g> timers advertise <s>`; every member must say the same. */
  advertise?: number;
}

export type GlbpLoadBalancing = 'round-robin' | 'weighted' | 'host-dependent';

export interface GlbpGroupConfig {
  group: number;
  vip?: Ipv4Address;
  priority: number;
  /** AVG preemption: off by default, as in HSRP. */
  preempt: boolean;
  weighting: number;
  loadBalancing: GlbpLoadBalancing;
  /** `weighting <max> lower <n> upper <n>`: below the lower threshold the router stops forwarding, above the upper one it starts again. */
  lower?: number;
  upper?: number;
  tracks?: { object: number; decrement: number }[];
  auth?: { md5: boolean; key: string };
  /** `timers <hello> <hold>` in seconds. */
  timers?: { hello: number; hold: number };
}

/** One storm-control threshold: a percentage of the link, or packets per second. */
export interface StormLevel {
  unit: 'percent' | 'pps';
  rising: number;
  /** Traffic must drop below this before the port forwards again (defaults to `rising`). */
  falling?: number;
}

export interface StormControlConfig {
  broadcast?: StormLevel;
  multicast?: StormLevel;
  unicast?: StormLevel;
  /** `storm-control action shutdown` err-disables the port; `trap` also sends an SNMP trap. Otherwise excess frames are dropped. */
  action?: 'shutdown' | 'trap';
}

export interface HsrpGroupConfig {
  group: number;
  vip?: Ipv4Address;
  priority: number;
  preempt: boolean;
  /** `standby <g> track <interface> [decrement]`: lower the priority while that interface is down. */
  tracks: { iface: string; decrement: number }[];
  /** `standby <g> authentication text <word>` or `md5 key-string <key>`. */
  auth?: { md5: boolean; key: string };
  /** `standby <g> timers`, in milliseconds. */
  timers?: { hello: number; hold: number };
  name?: string;
  /** `preempt delay minimum <s>`. */
  preemptDelay?: number;
  /** `preempt delay reload <s>`: the same after a reload, which every start of a simulation is. */
  preemptReload?: number;
}

export interface HsrpInterfaceConfig {
  version: 1 | 2;
  groups: HsrpGroupConfig[];
}

export interface InterfaceRipConfig {
  authMode?: 'text' | 'md5';
  keyChain?: string;
  /** `ip rip send version ...`, `ip rip receive version ...`. */
  send?: (1 | 2)[];
  receive?: (1 | 2)[];
  /** `ip summary-address rip`. */
  summaries?: { network: string; prefix: number }[];
  /** `no ip split-horizon`. */
  splitHorizon?: false;
}
export interface InterfaceEigrpConfig {
  /** IPv6: `ipv6 eigrp <as>`. */
  enabled?: boolean;
  hello?: number;
  hold?: number;
  /** `ip summary-address eigrp <as> <network> <mask> [distance]`. */
  summaries?: { network: string; prefix: number; ad?: number }[];
  authMode?: 'md5';
  /** `authentication mode hmac-sha-256 <password>` (named mode). */
  shaKey?: string;
  keyChain?: string;
  /** `no ip split-horizon eigrp <as>`, `no ip next-hop-self eigrp <as>`. */
  splitHorizon?: false;
  nextHopSelf?: false;
}

export interface InterfaceOspfConfig {
  /** `ip ospf <pid> area <area>`: enables OSPF here without a `network` statement. */
  process?: { pid: number; area: number };
  cost?: number;
  priority?: number;
  helloInterval?: number;
  deadInterval?: number;
  network?: 'broadcast' | 'point-to-point' | 'non-broadcast' | 'point-to-multipoint';
  /** `ip ospf dead-interval minimal hello-multiplier <n>`: dead after one second, n hellos in it. */
  helloMultiplier?: number;
  retransmit?: number;
  transmitDelay?: number;
  /** `ip ospf authentication key-chain <name>`. */
  keyChain?: string;
  mtuIgnore?: boolean;
  /** `ip ospf database-filter all out`. */
  databaseFilter?: boolean;
  prefixSuppression?: boolean;
  /** `ip ospf authentication [message-digest | null]`; without it the area decides. */
  auth?: 'simple' | 'message-digest' | 'null';
  /** `ip ospf authentication-key`. */
  authKey?: string;
  /** `ip ospf message-digest-key <id> md5 <key>`. */
  mdKeys?: { id: number; key: string }[];
}

/**
 * Ethernet only comes up when both ends of the cable are powered, enabled and the pairs line up; a shut (or
 * err-disabled) far end, a powered-off peer, or the wrong cable with Auto-MDIX off at both ends, leaves us down/down.
 */
export function peerUp(i: Interface): boolean {
  const link = i.link;
  if (!link) return false;
  const far = link.a === i ? link.b : link.a;
  return far.device.powered && !far.offline && far.adminUp && !far.errDisabled && cableWorks(link);
}

const shortNames = new Map<string, string>();
/** "GigabitEthernet0/1" as "Gi0/1". Asked for with every frame, so what was worked out once is kept. */
export function shortName(name: string): string {
  let short = shortNames.get(name);
  if (short === undefined) {
    if (shortNames.size > 5000) shortNames.clear();
    shortNames.set(name, (short = shorten(name)));
  }
  return short;
}
function shorten(name: string): string {
  return name
    .replace(/^GigabitEthernet/, 'Gi')
    .replace(/^TenGigabitEthernet/, 'Te')
    .replace(/^TwentyFiveGigE/, 'Twe')
    .replace(/^HundredGigE/, 'Hu')
    .replace(/^FastEthernet/, 'Fa')
    .replace(/^Ethernet/, 'Eth')
    .replace(/^Loopback/, 'Lo')
    .replace(/^Port-channel/, 'Po')
    .replace(/^Vlan/, 'Vl')
    .replace(/^Dialer/, 'Di')
    .replace(/^Virtual-Access/, 'Vi')
    .replace(/^Virtual-Template/, 'Vt')
    .replace(/^Wireless/, 'Wi');
}

let deviceCounter = 0;
onFresh(() => (deviceCounter = 0));

/** Set while `rebuildInPlace` runs: the next device constructed re-initialises this one instead. */
let reviving: Device | undefined;

/**
 * Re-runs a device's constructors on the existing object, as a power cycle would: every field goes
 * back to its factory value, but the object (its id, and everything that refers to it) stays the
 * same. The base constructor hands back the old object, so every subclass field initialiser and
 * constructor body runs against it and the closures they create point at it.
 */
export function rebuildInPlace(device: Device, build: () => Device): void {
  reviving = device;
  try {
    build();
  } finally {
    reviving = undefined;
  }
}

export abstract class Device {
  abstract readonly kind: DeviceKind;
  /** Stable identity: survives `hostname` changes, so the UI and topology can key on it. */
  readonly id = `dev${++deviceCounter}`;
  /** Physical power state, separate from interface `adminUp` (`shutdown`). When false, all interfaces are down and forwarding stops. */
  powered = true;
  readonly interfaces: Interface[] = [];
  /** The drawing a person chose for it, for whoever draws the network. */
  icon?: string;
  protected topology?: Topology;
  /** Syslog-style messages, shown in the device console and the log panel. */
  readonly log: string[] = [];
  /** Set while `debug` is on: sees every frame that enters or leaves the device. */
  watchFrame?: (dir: 'in' | 'out', iface: Interface, frame: Frame) => void;

  constructor(public hostname: string) {
    if (reviving) {
      const again = reviving;
      reviving = undefined;
      // eslint-disable-next-line no-constructor-return
      return again as this;
    }
  }

  attach(topology: Topology): void {
    this.topology = topology;
  }

  /** The topology this device belongs to, if any. */
  get network(): Topology | undefined {
    return this.topology;
  }

  /**
   * Adds physical ports after the existing ones, as a bigger model or an expansion module would.
   * IOS lists physical ports ahead of virtual interfaces, so the new ports go right after the
   * last physical one rather than after an SVI, loopback or port-channel.
   */
  protected appendPhysicalPorts(names: string[], adminUp: boolean): Interface[] {
    let lastPhysical = -1;
    this.interfaces.forEach((i, idx) => {
      if (i.kind === 'physical') lastPhysical = idx;
    });
    const added = names.map((n) => this.addInterface(n, adminUp));
    this.interfaces.splice(this.interfaces.length - added.length, added.length);
    this.interfaces.splice(lastPhysical + 1, 0, ...added);
    this.topology?.converge();
    return added;
  }

  /** Plugs in a module with `count` ports of one type, numbered on from the ports there are. */
  protected addModule(count: number, type: PortType, first: number, limit: number, adminUp: boolean): Interface[] {
    const have = this.interfaces.filter((i) => i.kind === 'physical').length;
    if (!Number.isInteger(count) || count < 1 || have + count > limit) throw new Error(`${this.hostname} supports at most ${limit} ports (has ${have})`);
    const added = this.appendPhysicalPorts(portNames([{ count, type }], first + have).map((p) => p.name), adminUp);
    for (const p of added) setPortType(p, type);
    return added;
  }

  protected addInterface(name: string, adminUp: boolean, kind: InterfaceKind = 'physical', isUp?: (i: Interface) => boolean): Interface {
    const upRule = isUp ?? ((i: Interface) => i.adminUp && !i.errDisabled && peerUp(i));
    const iface: Interface = {
      name,
      kind,
      get fullName() {
        return `${this.device.hostname} ${shortName(this.name)}`;
      },
      device: this,
      mac: nextMac(),
      adminUp,
      media: 'copper',
      get isUp() {
        return this.device.powered && !this.offline && upRule(this);
      },
      counters: newCounters(),
      mode: 'access',
      accessVlan: 1,
      allowedVlans: 'all',
      nativeVlan: 1,
    };
    this.interfaces.push(iface);
    return iface;
  }

  /** Accepts "Gi0/1", "g0/1", "GigabitEthernet0/1". */
  iface(name: string): Interface {
    const found = this.findIface(name);
    if (!found) throw new Error(`${this.hostname} has no interface ${name}`);
    return found;
  }

  findIface(name: string): Interface | undefined {
    const wanted = normaliseIfName(name);
    return this.interfaces.find((i) => normaliseIfName(i.name) === wanted);
  }

  /**
   * The `interface <name>` command. Devices that support virtual interfaces (sub-interfaces,
   * SVIs, loopbacks) override this to create them on first use, like IOS does.
   */
  configureInterface(name: string): Interface {
    return this.iface(name);
  }

  /** Whether a cable goes into this port. */
  takesCable(port: Interface): boolean {
    return port.kind === 'physical';
  }

  /** A cable has just gone into a port, or come out. A laptop swaps its Wi-Fi for its cable. */
  plugged(_port: Interface, _in: boolean): void {}

  /** Takes out the last `count` physical ports, as pulling a module does. They keep their settings for {@link refit}. */
  pullModule(count: number): Interface[] {
    const out = this.interfaces.filter((i) => i.kind === 'physical').slice(-count);
    if (out.some((i) => i.link)) throw new Error(`${this.hostname} still has a cable in that module`);
    for (const i of out) this.interfaces.splice(this.interfaces.indexOf(i), 1);
    return out;
  }

  /** Puts a module back that {@link pullModule} took out. */
  refit(ports: Interface[]): void {
    const last = this.interfaces.reduce((at, i, k) => (i.kind === 'physical' ? k : at), -1);
    this.interfaces.splice(last + 1, 0, ...ports);
  }

  /** Physical ports without a cable, in order. Used when the UI draws a new link. */
  freePorts(): Interface[] {
    return this.interfaces.filter((i) => i.kind === 'physical' && !i.link);
  }

  protected send(out: Interface, frame: Frame): void {
    if (!this.powered) return;
    this.topology?.transmit(out, frame);
  }

  protected get now(): number {
    return this.topology?.scheduler.now ?? 0;
  }

  protected schedule(delayMs: number, label: string, run: () => void): ScheduledEvent | undefined {
    return this.topology?.scheduler.schedule(delayMs, `${this.hostname}: ${label}`, run);
  }

  protected cancel(event: ScheduledEvent | undefined): void {
    if (event) this.topology?.scheduler.cancel(event);
  }

  /** A frame arrived on `on`. Over the air, `from` is the sending radio. */
  abstract receive(on: Interface, frame: Frame, from?: Interface): void;

  /** Start of a convergence round: send periodic control-plane messages (OSPF hellos). */
  tick(): void {}

  /** False for a switch whose spanning tree or bundles have just changed, or have not run yet. */
  get switchingReady(): boolean {
    return true;
  }

  /** The part of `tick` and `settle` that decides which switch ports forward: bundles and spanning tree. */
  tickSwitching(): void {}

  settleSwitching(): boolean {
    return false;
  }

  /** End of a convergence round. Returns true when state changed and another round is needed. */
  settle(): boolean {
    return false;
  }

  /** The virtual clock moved: run anything that was waiting for a time (a scheduled reload). True when something happened. */
  runTimers(): boolean {
    return false;
  }
}

const IF_PREFIXES: Record<string, string> = {
  gi: 'gigabitethernet',
  fa: 'fastethernet',
  eth: 'ethernet',
  e: 'ethernet',
  g: 'gigabitethernet',
  te: 'tengigabitethernet',
  twe: 'twentyfivegige',
  hu: 'hundredgige',
  f: 'fastethernet',
  lo: 'loopback',
  vl: 'vlan',
  po: 'port-channel',
  di: 'dialer',
  vt: 'virtual-template',
  vi: 'virtual-access',
  tu: 'tunnel',
};

/** Canonical lower-case interface name: "g0/1" and "GigabitEthernet 0/1" both become "gigabitethernet0/1". */
export function normaliseIfName(name: string): string {
  const m = /^([a-z-]+)\s*([\d/.]+)$/i.exec(name.trim());
  if (!m) return name.toLowerCase();
  const [, type = '', num = ''] = m;
  const lower = type.toLowerCase();
  const full = Object.values(IF_PREFIXES).find((p) => p === lower) ?? IF_PREFIXES[lower] ?? Object.values(IF_PREFIXES).find((p) => p.startsWith(lower)) ?? lower;
  return `${full}${num}`;
}

/** Proper-case IOS name for a normalised one: "gigabitethernet0/0.10" -> "GigabitEthernet0/0.10". */
export function displayIfName(name: string): string {
  const n = normaliseIfName(name);
  const proper: Record<string, string> = {
    gigabitethernet: 'GigabitEthernet',
    tengigabitethernet: 'TenGigabitEthernet',
    twentyfivegige: 'TwentyFiveGigE',
    hundredgige: 'HundredGigE',
    fastethernet: 'FastEthernet',
    ethernet: 'Ethernet',
    loopback: 'Loopback',
    vlan: 'Vlan',
    'port-channel': 'Port-channel',
    dialer: 'Dialer',
    'virtual-template': 'Virtual-Template',
    'virtual-access': 'Virtual-Access',
    tunnel: 'Tunnel',
  };
  const m = /^([a-z-]+)(.*)$/.exec(n);
  if (!m) return name;
  return `${proper[m[1]!] ?? m[1]}${m[2]}`;
}
