import { Dhcp6, DHCP6_SERVERS, fromDelegated, isDhcp6, type Dhcp6Lease } from '../services/dhcp6';
import { flowTrace } from '../core/flow-trace';
import { packetFate } from '../core/packet-fate';
import {
  BROADCAST_MAC,
  ipToInt,
  networkAddress,
  prefixToMask,
  sameSubnet,
  isValidIp,
  type Ipv4Address,
  type MacAddress,
} from '../core/addressing';
import { isIpPacket, isIpv6Packet } from '../core/frames';
import { normaliseIpv6 } from '../core/ipv6';
import { isV6, toIp, toIpv6 } from '../ipv6/convert';
import { Pki, type PkiMessage } from '../security/pki';
import type { ArpPacket, DnsMessage, DnsType, Frame, EigrpPacket, IcmpPacket, IpPacket, Ipv6Packet, Packet, PimPacket, PppoePacket, TcpData, TcpPacket, TftpMessage, TransferMessage, UdpPacket } from '../core/frames';
import { micro } from '../core/latency';
import type { ScheduledEvent } from '../core/scheduler';
import { DEFAULT_MSS, TcpStack, tcpPacketSize, type Tcb, type TcpEvent } from '../core/tcp';
import { ipv6View, realOf } from '../ipv6/view';
import { Ipv6Stack, type Ipv6StaticRoute } from '../ipv6/stack';
import { Device, isPointToPoint, type Interface } from './device';
import { IgmpHost, echoFrom, groupMac, isGroup, isGroupMac, isLinkGroup } from '../services/igmp';

/** How long a ping or traceroute probe waits for an answer (IOS and Windows both use 2 seconds). */
export const ICMP_TIMEOUT_MS = 2_000;
/** How long an unanswered ARP request stays pending before queued packets are dropped. */
export const ARP_TIMEOUT_MS = 2_000;
/**
 * How a host retries a SYN: the first retransmission after `rto`, doubling each time, giving up
 * after `giveUpMs` (or after `retries` retransmissions and one more doubled wait).
 */
export interface SynTiming {
  rto: number;
  retries?: number;
  giveUpMs?: number;
}

/** When the SYNs of a connection attempt go out (ms after the first), and when it gives up. */
export function synSchedule(t: SynTiming): { resend: number[]; giveUp: number } {
  const giveUp = t.giveUpMs ?? t.rto * (2 ** ((t.retries ?? 0) + 1) - 1);
  const resend: number[] = [];
  for (let at = t.rto, gap = t.rto; at < giveUp; gap *= 2, at += gap) resend.push(at);
  return { resend, giveUp };
}
/** How long a certificate authority has to answer. */
const PKI_WAIT_MS = 20_000;
export const LIMITED_BROADCAST: Ipv4Address = '255.255.255.255';

export type PingStatus = 'pending' | 'success' | 'timeout' | 'unreachable' | 'ttl-exceeded' | 'no-route' | 'frag-needed';

/** What `ping` can ask for beyond a destination and a count. */
export interface PingOptions {
  count?: number;
  timeoutMs?: number;
  dscp?: number;
  /** Data bytes in each echo. */
  bytes?: number;
  /** Set the Don't Fragment bit. */
  df?: boolean;
  ttl?: number;
  /** Source address: one of ours. Unset uses the exit interface's. */
  source?: Ipv4Address;
  /** Echo identifier, when one ping spans several calls. */
  id?: number;
  /** Sequence number of the first echo. */
  seqStart?: number;
}

export interface PingResult {
  seq: number;
  /** Kept for convenience: true when an echo reply came back. */
  success: boolean;
  status: PingStatus;
  rttMs?: number;
  /** TTL of the echo reply as received. */
  ttl?: number;
  /** Why it was unreachable, when the error said. */
  code?: IcmpPacket['code'];
  /** Who answered: the target for a reply, or the router that sent an ICMP error. */
  from?: Ipv4Address;
}

export interface TraceProbe {
  from?: Ipv4Address;
  rttMs?: number;
  unreachable?: boolean;
}

export interface TraceHop {
  ttl: number;
  probes: TraceProbe[];
}

export interface TracerouteResult {
  destination: Ipv4Address;
  hops: TraceHop[];
  done: boolean;
  reached: boolean;
}

/** - `open`: SYN-ACK came back. `refused`: RST (nothing listening). `unreachable`: an ICMP error, such as an ACL deny. */
export type ConnectStatus = 'pending' | 'open' | 'refused' | 'unreachable' | 'timeout' | 'no-route';

export interface ConnectResult {
  destination: Ipv4Address;
  port: number;
  status: ConnectStatus;
  /** Who sent the ICMP error, for `unreachable`. */
  from?: Ipv4Address;
  /** Our source port. */
  localPort: number;
  /** The connection, once the handshake completed. Close it with `tcpClose` when done. */
  conn?: Tcb;
  /** Virtual time the attempt took: up to the SYN-ACK, the reset, the error or the timeout. */
  elapsedMs?: number;
}

/** The outcome of one DNS query: the server's reply, or why there was none. */
export type DnsQueryResult = { status: 'answer'; reply: DnsMessage } | { status: 'timeout' | 'no-route' };

export type TransferProtocol = 'tftp' | 'ftp' | 'scp' | 'sftp';

export interface TransferRequest {
  protocol: TransferProtocol;
  op: 'get' | 'put';
  file: string;
  /** The file's contents, for a put. */
  data?: string;
  username?: string;
  password?: string;
}

export interface TransferResult {
  status: 'ok' | 'not-found' | 'login-failed' | 'refused' | 'timeout' | 'no-route';
  /** The file's contents, for a get. */
  data?: string;
}

/** The TCP port each file transfer protocol uses (SCP and SFTP both run inside SSH). */
export const TRANSFER_PORTS: Record<Exclude<TransferProtocol, 'tftp'>, number> = { ftp: 21, scp: 22, sftp: 22 };

/** What a device starts traffic for, when a command can say which address that comes from. */
export type SourceService = 'radius' | 'tacacs' | 'tftp' | 'ftp' | 'ssh' | 'telnet' | 'http' | 'dns' | 'trap';
const SERVICE_PORTS: Record<number, SourceService> = { 21: 'ftp', 22: 'ssh', 23: 'telnet', 80: 'http', 443: 'http' };

export interface ArpEntry {
  mac: MacAddress;
  iface: Interface;
  learnedAt: number;
  /** Typed in with `arp -s`: never replaced by what the network says. */
  static?: boolean;
}

/** Packet counts behind `show ip traffic` and `netstat -s`. */
export interface IpStats {
  received: number;
  delivered: number;
  sent: number;
  forwarded: number;
  noRoute: number;
  ttlExpired: number;
  denied: number;
  cantFragment: number;
  arpFailed: number;
  icmpIn: Record<IcmpPacket['type'], number>;
  icmpOut: Record<IcmpPacket['type'], number>;
  arpIn: { request: number; reply: number };
  arpOut: { request: number; reply: number };
}

const noIcmp = (): Record<IcmpPacket['type'], number> => ({ 'echo-request': 0, 'echo-reply': 0, 'time-exceeded': 0, unreachable: 0 });

export interface StaticRoute {
  network: Ipv4Address;
  prefix: number;
  nextHop?: Ipv4Address;
  /** Exit interface name as typed, resolved on every lookup so it survives renames and late creation. */
  exitInterface?: string;
  /** Administrative distance; anything above 1 makes a floating static route. */
  ad: number;
  /** `track <n>`: the route is only there while that object is up. */
  track?: number;
  /** `ip route vrf <name> ... global`: the next hop is outside the VRF. */
  global?: boolean;
  /** `name <text>`, `tag <n>` and `permanent`. */
  name?: string;
  tag?: number;
  permanent?: boolean;
}

/** `ip route static bfd <interface> <next hop>`: that way is only good while BFD hears the next hop. */
export interface StaticBfd {
  iface: string;
  address: Ipv4Address;
}

/** The interface that throws everything away. */
export const NULL0 = 'Null0';

export type RouteCode = 'C' | 'L' | 'S' | 'O' | 'R' | 'D' | 'B' | 'V' | 'I' | 'ND';

/** An entry in the routing table (RIB) as `show ip route` prints it. */
export interface Route {
  code: RouteCode;
  network: Ipv4Address;
  prefix: number;
  ad: number;
  metric: number;
  nextHop?: Ipv4Address;
  iface?: Interface;
  /** Redistributed into OSPF or EIGRP: shown as `O E2` or `D EX`. */
  external?: boolean;
  /** OSPF external type 1 or 2. */
  metricType?: 1 | 2;
  /** OSPF: from another area (`O IA`), or external through a not-so-stubby area (`O N2`). */
  interArea?: boolean;
  nssa?: boolean;
  /** Points at Null0: packets that match nothing more specific are thrown away. */
  discard?: boolean;
  /** The OSPF process or the EIGRP or BGP autonomous system it came from. */
  process?: number;
  /** IS-IS: the level it was learned in. */
  level?: 1 | 2;
  /** BGP, in a VRF: the packet goes to this router with this label. */
  vpn?: { pe: Ipv4Address; label: number };
  /** `tag`, carried by OSPF, EIGRP and RIP for route maps to look at. */
  tag?: number;
  /** When a dynamic route was learned, for the age column. */
  learnedAt?: number;
}

export interface Resolved {
  route: Route;
  iface: Interface;
  /** The address to ARP for: the next hop, or the destination itself when it is on-link. */
  arpTarget: Ipv4Address;
}

interface Waiter {
  resolve: (reply: IpPacket) => void;
  timer?: ScheduledEvent;
}

/** A resolver repeats a question nobody answered this many times. */
const DNS_RETRIES = 2;

/**
 * The IPv4 stack shared by PCs, routers and switches (through their SVIs): ARP, a routing
 * table with connected, local, static and dynamic routes, packet forwarding with TTL handling,
 * the ICMP behaviour behind ping and traceroute, and TCP connection attempts. Routers plug
 * ACLs, NAT, DHCP and OSPF in through the protected hooks.
 */
export abstract class IpDevice extends Device {
  readonly arpTable = new Map<Ipv4Address, ArpEntry>();
  readonly staticRoutes: StaticRoute[] = [];
  /** Routes added on a host (`route add`), used next to its default gateway. */
  readonly hostRoutes: StaticRoute[] = [];
  readonly ipStats: IpStats = { received: 0, delivered: 0, sent: 0, forwarded: 0, noRoute: 0, ttlExpired: 0, denied: 0, cantFragment: 0, arpFailed: 0, icmpIn: noIcmp(), icmpOut: noIcmp(), arpIn: { request: 0, reply: 0 }, arpOut: { request: 0, reply: 0 } };
  /** `ip default-gateway` on a switch, or the gateway field on a PC. Ignored while routing. */
  defaultGateway?: Ipv4Address;
  /** Answer ARP for remote addresses we have a route to (IOS default on routed interfaces). */
  proxyArp = true;
  /** `ip arp proxy disable`: no interface answers for others. */
  protected get noProxyArp(): boolean {
    return false;
  }

  /** The DSCP this host's applications mark their own traffic with (a softphone marks EF). */
  marking?: number;

  /** Routers forward packets between interfaces; hosts only send and receive their own. */
  abstract get forwarding(): boolean;
  /** Hosts hold packets while ARP resolves. IOS drops the packet that triggered ARP, hence ".!!!!". */
  protected readonly queueDuringArp: boolean = false;
  /** TTL for locally originated packets: 255 on IOS, 128 on Windows. */
  protected readonly initialTtl: number = 255;
  /** Data bytes in this host's echoes: 32 from Windows, 72 (a 100-byte packet) from IOS. */
  protected readonly echoBytes: number = 72;
  /** TCP ports with a service listening (SYN gets SYN-ACK; anything else gets RST). */
  protected get listeningPorts(): readonly number[] {
    return [];
  }
  /** The ports `show tcp brief all` and `netstat` list as listening. */
  get tcpListening(): readonly number[] {
    return this.listeningPorts;
  }
  /** SYN retransmission: IOS waits 2 s and doubles until `ip tcp synwait-time` (30 s). */
  protected get synTiming(): SynTiming {
    return { rto: 2_000, giveUpMs: 30_000 };
  }
  /** The receive window this host advertises: 4128 bytes on IOS. */
  protected get tcpWindow(): number {
    return 4128;
  }
  /** Connections this host is part of. */
  readonly tcp: TcpStack;

  /** Hop limit for locally originated IPv6 packets: 64 on IOS, 128 on Windows. */
  protected readonly ipv6HopLimit: number = 64;
  readonly ipv6: Ipv6Stack;
  /** DHCP for IPv6: client everywhere; server and relay on routers. */
  readonly dhcp6: Dhcp6;
  /** Keys and certificates of this device, and the authority it may be itself. */
  readonly pki: Pki;
  /** Requests to an authority, by the port they leave from. */
  private readonly pkiAsks = new Map<number, { message: PkiMessage; done: (a: PkiMessage | undefined) => void; timer?: ScheduledEvent }>();

  private pendingArp = new Map<Ipv4Address, (IpPacket | ((mac: MacAddress) => void))[]>();
  private readonly arpTimers = new Map<Ipv4Address, ScheduledEvent | undefined>();
  private waiters = new Map<string, Waiter>();
  private echoId = 1;
  private nextPort = 49152;
  private transferId = 1;
  private readonly transferReplies = new Map<number, TftpMessage | TransferMessage>();
  private dnsId = 0x1a2b;
  private readonly dnsReplies = new Map<number, DnsMessage>();

  constructor(hostname: string) {
    super(hostname);
    const device = this;
    this.tcp = new TcpStack({
      now: () => this.now,
      accepts: (port, src) => this.acceptsConnection({ kind: 'tcp', src, dst: '0.0.0.0', ttl: 0, srcPort: 0, dstPort: port, flags: 'syn' }),
      send: (seg) => this.sendIp({ kind: 'tcp', ttl: this.initialTtl, ...seg }),
      mss: (remote) => Math.min(DEFAULT_MSS, Math.max(68, this.pathMtu(remote)) - 40) - (isV6(remote) ? 20 : 0),
      get window() {
        return device.tcpWindow;
      },
    });
    this.ipv6 = new Ipv6Stack({
      get interfaces() {
        return device.ownInterfaces;
      },
      routing: () => this.routesIpv6,
      get hopLimit() {
        return device.ipv6HopLimit;
      },
      transmit: (iface, mac, p) => this.transmitL3(iface, mac, p),
      deliver: (p) => this.accept(p),
      intercept: (iface, p) => this.interceptIpv6(iface, p),
      permits: (iface, dir, p) => this.permits6(iface, dir, p),
      crosses: (from, to, p) => this.crosses(from, to, toIp(p)),
      tooLong: (p, iface) => this.tooLong(toIp(p), iface),
      proxies: (iface, address) => this.answersNdFor(iface, address),
      extra: () => this.extraIpv6Statics(),
      dynamic: () => this.dynamicIpv6Routes(),
      listens: (iface) => (iface.dhcp6?.server || iface.dhcp6?.relay ? [...this.ipv6Groups(iface), DHCP6_SERVERS] : this.ipv6Groups(iface)),
      toVpn: (p, vpn) => this.sendVpn6(p, vpn),
      group: (iface, p) => this.handleGroup6(iface, p),
      toGroup: (build) => this.originateGroup6((src) => toIp(build(src))),
      control: (iface, p, frame) => (isDhcp6(p) ? this.dhcp6.receive(iface, p, frame) : this.handleIpv6Control(iface, p, frame)),
      log: (line) => this.pkiLog(line),
      schedule: (ms, label, run) => this.schedule(ms, label, run),
      cancel: (e) => this.cancel(e),
      now: () => this.now,
    });
    this.dhcp6 = new Dhcp6({
      get interfaces() {
        return device.ownInterfaces;
      },
      now: () => this.now,
      linkLocal: (i) => this.ipv6.linkLocal(i),
      globals: (i) => this.ipv6.globals(i).map((a) => a.address),
      owns: (address) => this.ipv6.owns(address),
      emit: (iface, p, mac) => (mac ? this.transmitL3(iface, mac, toIpv6(p)!) : this.ipv6.output(toIpv6(p)!, { iface, nextHop: p.dst })),
      route: (p) => this.sendIp(p),
      wants: (i) => this.wantsDhcp6(i),
      changed: (i, lease, before) => this.dhcp6Changed(i, lease, before),
    });
    this.pki = new Pki({
      now: () => this.now,
      log: (line) => this.pkiLog(line),
      get seed() {
        return `${device.interfaces[0]?.mac}|${device.hostname}`;
      },
      hostname: () => this.hostname,
      ask: (host, port, message, done) => this.askAuthority(host, port, message, done),
    });
  }

  /** What to ask DHCPv6 for: a host goes by the flags of the router advertisement. */
  protected wantsDhcp6(i: Interface): { address: boolean; prefix: boolean; other: boolean } | undefined {
    const c = i.dhcp6;
    const ra = i.ipv6?.autoconfig ? this.ipv6.heard.get(i) : undefined;
    const want = { address: Boolean(c?.client || (ra?.managed && !this.routesIpv6)), prefix: c?.prefixName !== undefined, other: Boolean(ra?.other || ra?.managed) };
    return want.address || want.prefix || want.other ? want : undefined;
  }

  protected dhcp6Changed(i: Interface, lease: Dhcp6Lease, before?: Dhcp6Lease): void {
    const v6 = (i.ipv6 ??= { enabled: false, addresses: [] });
    if (before?.address) v6.addresses = v6.addresses.filter((a) => a.address !== before.address);
    if (lease.address) v6.addresses.push({ address: lease.address, prefix: 128, dhcp: true });
    this.renumber(i, lease, before);
  }

  /** The networks behind us get their addresses from the prefix we were given. */
  renumber(i: Interface, lease: Dhcp6Lease, before?: Dhcp6Lease): void {
    const name = i.dhcp6?.prefixName;
    for (const x of this.ownInterfaces) {
      const from = x.ipv6?.fromPrefix;
      if (!from?.length || (name === undefined && !before?.delegated)) continue;
      x.ipv6!.addresses = x.ipv6!.addresses.filter((a) => a.delegated === undefined || a.delegated !== (name ?? a.delegated));
      if (lease.delegated) for (const f of from) if (f.name === name) x.ipv6!.addresses.push({ address: fromDelegated(lease.delegated, f.rest), prefix: f.prefix, delegated: f.name });
    }
  }

  protected pkiLog(_line: string): void {}
  /** The address of a name, where the device can look one up. */
  protected addressOf(name: string): string | undefined {
    return isValidIp(name) || isV6(name) ? name : undefined;
  }

  private askAuthority(host: string, port: number, message: PkiMessage, done: (a: PkiMessage | undefined) => void): void {
    const address = this.addressOf(host);
    if (!address) return done(undefined);
    const r = this.connect(address, port);
    this.pkiAsks.set(r.localPort, { message, done, timer: this.schedule(PKI_WAIT_MS, `pki ${address}`, () => this.pkiAnswer(r.localPort, undefined)) });
  }

  private pkiAnswer(port: number, a: PkiMessage | undefined): void {
    const ask = this.pkiAsks.get(port);
    this.pkiAsks.delete(port);
    this.cancel(ask?.timer);
    ask?.done(a);
  }

  /** `ipv6 unicast-routing`: only routers forward IPv6 and send router advertisements. */
  get routesIpv6(): boolean {
    return false;
  }

  override tick(): void {
    this.ipv6.tick();
    this.dhcp6.tick();
  }

  /** Pings an IPv4 or IPv6 address. */
  pingAny(dst: string, count = 4, timeoutMs = ICMP_TIMEOUT_MS, dscp?: number, options: PingOptions = {}): PingResult[] {
    if (!dst.includes(':')) return this.pingWith(dst, { count, timeoutMs, dscp: dscp ?? this.marking, ...options });
    return this.ipv6.ping(dst, count, timeoutMs, options.source);
  }

  /** Traceroute to an IPv4 or IPv6 address. */
  tracerouteAny(dst: string, maxHops = 30, probesPerHop = 3, timeoutMs = ICMP_TIMEOUT_MS, firstTtl = 1, source?: string): TracerouteResult {
    return dst.includes(':') ? this.ipv6.traceroute(dst, maxHops, probesPerHop, timeoutMs, firstTtl) : this.traceroute(dst, maxHops, probesPerHop, timeoutMs, firstTtl, source);
  }

  /** The interfaces this router routes between: all of them, except those in a VRF. */
  get ownInterfaces(): Interface[] {
    return this.interfaces;
  }

  /** The router that has this interface: this one, or one of its VRFs. */
  contextOf(_iface: Interface): IpDevice {
    return this;
  }

  /** An address of ours, in whichever VRF. */
  answersTo(ip: Ipv4Address): boolean {
    return this.ownsIp(ip);
  }

  /** Interfaces that are up and have an address. */
  ipInterfaces(): Interface[] {
    return this.ownInterfaces.filter((i) => i.ip && i.isUp);
  }

  ownsIp(ip: Ipv4Address): boolean {
    if (isV6(ip)) return this.ipv6.owns(ip);
    return this.ownInterfaces.some((i) => i.ip !== undefined && (i.ip.address === ip || i.secondary?.some((x) => x.address === ip)) && i.isUp);
  }

  // ---------------------------------------------------------------- hooks for routers

  /** `ip policy route-map`: another way for a packet than the routing table says, and its new marking. */
  protected policyRoute(_ingress: Interface | undefined, p: IpPacket): { p: IpPacket; path?: Resolved } {
    return { p };
  }

  /** `ip verify unicast source`: whether the source of a packet may come in here. */
  protected sourceVerified(_iface: Interface, _p: IpPacket): boolean {
    return true;
  }

  /** Extra static routes from the control plane, such as the default route DHCP hands a router. */
  protected extraStatics(): StaticRoute[] {
    return [];
  }

  /** The way out of a VRF for a static route marked `global`. */
  protected globalExit(_s: StaticRoute): Interface | undefined {
    return undefined;
  }

  /** Routes from a routing protocol, competing with statics on administrative distance. */
  protected dynamicRoutes(): Route[] {
    return [];
  }

  /** ACL check for a packet entering or leaving `iface`. */
  /** Whether a TCP SYN gets a SYN-ACK: something listens on the port (and, on IOS, the VTY access-class allows the source). */
  protected acceptsConnection(p: TcpPacket): boolean {
    return this.listeningPorts.includes(p.dstPort);
  }

  protected permits(_iface: Interface, _dir: 'in' | 'out', _p: IpPacket): boolean {
    return true;
  }

  /**
   * A firewall takes every packet that is not control traffic here and decides itself what becomes of
   * it. Returns true when it did.
   */
  protected permits6(_iface: Interface, _dir: 'in' | 'out', _p: Ipv6Packet): boolean {
    return true;
  }

  /** Zones of a router: whether a packet may go from one interface to another. No `from`: we send it ourselves. */
  protected crosses(_from: Interface | undefined, _to: Interface, _p: IpPacket): boolean {
    return true;
  }

  /** Zones of a router: whether a packet for the router itself may come in. */
  protected admits(_iface: Interface, _p: IpPacket, _frame: Frame): boolean {
    return true;
  }

  protected interceptIpv6(_iface: Interface, _p: Ipv6Packet): boolean {
    return false;
  }

  /** Whether a Neighbor Solicitation for an address that is not ours is answered with our MAC (translated addresses). */
  protected answersNdFor(_iface: Interface, _address: string): boolean {
    return false;
  }

  protected extraIpv6Statics(): Ipv6StaticRoute[] {
    return [];
  }

  /** The routing protocols for IPv6: their routes, the groups they listen to, and their packets. */
  protected dynamicIpv6Routes(): Route[] {
    return [];
  }

  protected ipv6Groups(iface: Interface): string[] {
    return (iface.mld?.joins ?? []).map((j) => j.group);
  }

  protected handleIpv6Control(_iface: Interface, _p: IpPacket, _frame: Frame): boolean {
    return false;
  }

  protected intercept(_iface: Interface, _p: IpPacket, _frame: Frame): boolean {
    return false;
  }

  /** A QoS service policy on packets arriving on `iface`: re-marks them, or drops them (a policer). */
  protected qosIn(_iface: Interface, p: IpPacket): IpPacket | undefined {
    return p;
  }

  /** A QoS service policy on packets forwarded out of `iface`. */
  protected qosOut(_iface: Interface, p: IpPacket, _from?: Interface): IpPacket | undefined {
    return p;
  }

  /** NAT outside-to-inside, applied before routing. */
  protected natInbound(_iface: Interface, p: IpPacket): IpPacket {
    return p;
  }

  /** NAT inside-to-outside, applied after routing. `undefined` drops the packet (pool exhausted). */
  protected natOutbound(_ingress: Interface, _egress: Interface, p: IpPacket): IpPacket | undefined {
    return p;
  }

  /** Multicast groups this interface listens to (OSPF's 224.0.0.5). */
  protected acceptsMulticast(mac: MacAddress, iface: Interface): boolean {
    return isGroupMac(mac) && this.igmp.hears(iface, mac);
  }

  /** Virtual MACs this interface also receives frames for (HSRP). */
  protected acceptsMac(_mac: MacAddress, _iface: Interface): boolean {
    return false;
  }

  /**
   * The virtual MAC to answer ARP with when `ip` is a virtual address we own on `iface` (HSRP, VRRP,
   * GLBP). `requester` is the asking host on an ARP request, for GLBP's load balancing.
   */
  protected virtualMacFor(_iface: Interface, _ip: Ipv4Address, _requester?: MacAddress): MacAddress | undefined {
    return undefined;
  }

  /** Virtual addresses delivered locally, such as an HSRP virtual IP while we are active. */
  protected ownsVirtualIp(_ip: Ipv4Address): boolean {
    return false;
  }

  /** UDP control traffic that arrives on an interface (HSRP hellos). Returns true when consumed. */
  protected handleUdpControl(_iface: Interface, _p: UdpPacket, _frame: Frame): boolean {
    return false;
  }

  /** UDP addressed to us (NTP, RADIUS, SNMP, CAPWAP). */
  protected handleUdp(_p: UdpPacket): void {}

  /** PIM sent to one of our addresses. */
  protected handlePim(_p: PimPacket): void {}

  /** A TCP data segment addressed to us (TACACS+). */
  protected connectionClosed(_conn: Tcb): void {}
  protected applicationData(_conn: Tcb, _data: TcpData): void {}

  protected handleTcpData(_p: TcpPacket): void {}

  protected handleEigrp(_iface: Interface, _p: EigrpPacket, _frame: Frame): void {}

  /** Every event of a TCP connection, for protocols that live on one (BGP). */
  protected transportEvent(_ev: TcpEvent, _p: TcpPacket): void {}

  /** A fresh local port. */
  protected newPort(): number {
    return this.nextPort++;
  }

  /** Addresses we answer ARP for besides our own, such as NAT global addresses. */
  protected answersArpFor(_iface: Interface, _ip: Ipv4Address): boolean {
    return false;
  }

  /** DHCP client, server and relay. Returns true when the message was consumed. */
  protected handleDhcp(_iface: Interface, _p: UdpPacket): boolean {
    return false;
  }

  /** PPP over Ethernet: discovery and sessions. */
  protected handlePppoe(_ether: Interface, _frame: Frame, _p: PppoePacket): void {}

  protected handleOspf(_iface: Interface, _p: IpPacket, _frame: Frame): void {}

  /** VRRP advertisements (IP protocol 112). */
  protected handleVrrp(_iface: Interface, _p: IpPacket): void {}

  // ---------------------------------------------------------------- routing table

  /** `ip route static bfd`: false while BFD does not hear the next hop. */
  protected staticAlive(_iface: string, _nextHop: Ipv4Address): boolean {
    return true;
  }

  protected trackUp(_id: number): boolean {
    return true;
  }

  /**
   * One ping for a probe: no timer of its own, the caller looks for the answer when it likes. With `out` it
   * leaves by that interface whatever the routing table says.
   */
  protected probe(dst: Ipv4Address, source: Ipv4Address | undefined, out?: Resolved): (() => number | undefined) | undefined {
    const id = this.newEchoId();
    const key = `icmp:${id}:0`;
    const at = this.now;
    let rtt: number | undefined;
    this.waiters.set(key, { resolve: (reply) => {
      if (reply?.kind === 'icmp' && reply.type === 'echo-reply') rtt = this.now - at;
    } });
    const build = (src: Ipv4Address): IpPacket => ({ kind: 'icmp', type: 'echo-request', src: source ?? src, dst, ttl: this.initialTtl, id, seq: 0, bytes: 28 });
    if (out) {
      if (!out.iface.isUp || !out.iface.ip) return undefined;
      this.output(build(out.iface.ip.address), out);
    } else if (!this.originate(dst, build)) return undefined;
    return () => {
      this.waiters.delete(key);
      return rtt;
    };
  }

  /** Several small UDP packets to an `ip sla responder`; the function gives each round trip that was answered. */
  protected probeUdp(dst: Ipv4Address, port: number, source: Ipv4Address | undefined, count: number): (() => number[]) | undefined {
    const id = this.newEchoId();
    const srcPort = this.nextPort++;
    const times: number[] = [];
    let left = true;
    for (let seq = 0; seq < count; seq++) {
      this.schedule(seq * 20, 'ip sla', () => {
        const at = this.now;
        this.waiters.set(`sla:${id}:${seq}`, { resolve: () => void times.push(this.now - at) });
        left = this.originate(dst, (src) => ({ kind: 'udp', src: source ?? src, dst, ttl: this.initialTtl, srcPort, dstPort: port, sla: { id, seq } })) && left;
      });
    }
    return () => {
      for (let seq = 0; seq < count; seq++) this.waiters.delete(`sla:${id}:${seq}`);
      return left ? times : [];
    };
  }

  /** One DNS question whose answer the caller looks for later. */
  protected probeDns(server: Ipv4Address, name: string): (() => number | undefined) | undefined {
    const id = this.dnsId++ & 0xffff;
    const at = this.now;
    if (!this.originate(server, (src) => ({ kind: 'udp', src, dst: server, ttl: this.initialTtl, srcPort: this.nextPort++, dstPort: 53, dns: { id, response: false, name, qtype: 'A', rd: true } }))) return undefined;
    let took: number | undefined;
    this.dnsWaiting.set(id, () => (took = this.now - at));
    return () => {
      this.dnsWaiting.delete(id);
      this.dnsReplies.delete(id);
      return took;
    };
  }
  private readonly dnsWaiting = new Map<number, () => void>();

  /** The routing table as installed: connected and local routes plus the best static and dynamic routes. */
  routingTable(): Route[] {
    const routes: Route[] = [];
    for (const i of this.ipInterfaces()) {
      const { address, prefix } = i.ip!;
      // The far end of a point-to-point link; an unnumbered interface has no network of its own.
      if (i.overlay?.peer) routes.push({ code: 'C', network: i.overlay.peer, prefix: 32, ad: 0, metric: 0, iface: i });
      if (i.ppp?.unnumbered) continue;
      routes.push({ code: 'C', network: networkAddress(address, prefix), prefix, ad: 0, metric: 0, iface: i });
      if (prefix < 32) routes.push({ code: 'L', network: address, prefix: 32, ad: 0, metric: 0, iface: i });
      for (const x of i.secondary ?? []) routes.push({ code: 'C', network: networkAddress(x.address, x.prefix), prefix: x.prefix, ad: 0, metric: 0, iface: i }, { code: 'L', network: x.address, prefix: 32, ad: 0, metric: 0, iface: i });
    }
    const connected = [...routes];

    const statics = this.forwarding
      ? [...this.staticRoutes, ...this.extraStatics()]
      : [...this.extraStatics(), ...this.hostRoutes, ...(this.defaultGateway ? [{ network: '0.0.0.0', prefix: 0, nextHop: this.defaultGateway, ad: 1 }] : [])];
    const candidates: Route[] = [];
    for (const s of statics) {
      if (s.track !== undefined && !this.trackUp(s.track)) continue;
      if (s.nextHop && s.exitInterface && !this.staticAlive(s.exitInterface, s.nextHop)) continue;
      const tag = s.tag === undefined ? {} : { tag: s.tag };
      if (s.exitInterface === NULL0) {
        candidates.push({ code: 'S', network: s.network, prefix: s.prefix, ad: s.ad, metric: 0, discard: true, ...tag });
        continue;
      }
      const iface = s.global ? this.globalExit(s) : s.exitInterface ? this.findIface(s.exitInterface) : undefined;
      if ((s.exitInterface || s.global) && !iface?.isUp && !(s.permanent && iface)) continue;
      if (!iface && s.nextHop && !this.resolveVia([...connected, ...candidates], s.nextHop, 0)) continue;
      candidates.push({ code: 'S', network: s.network, prefix: s.prefix, ad: s.ad, metric: 0, nextHop: s.nextHop, iface, ...tag });
    }
    // Statics that recurse through other statics are checked again now that all are known.
    const usable = [
      ...candidates.filter((r) => r.iface || r.discard || this.resolveVia([...connected, ...candidates], r.nextHop!, 0)),
      ...(this.forwarding ? this.usableDynamic([...connected, ...candidates]) : []),
    ];
    // For each prefix only the lowest administrative distance is installed (floating statics wait).
    for (const r of usable) {
      const competing = [...routes, ...usable].filter((o) => o.network === r.network && o.prefix === r.prefix);
      if (competing.every((o) => o.ad >= r.ad)) routes.push(r);
    }
    return routes;
  }

  /** Dynamic routes out of an interface that is up. A BGP route names only a next hop, which the rest of the table must reach. */
  private usableDynamic(known: Route[]): Route[] {
    const all = this.dynamicRoutes();
    const direct = all.filter((r) => r.iface?.isUp || r.discard);
    const recursive = all.filter((r) => !r.iface && !r.discard && r.nextHop && this.resolveVia([...known, ...direct], r.nextHop, 0));
    return [...direct, ...recursive];
  }

  /** Longest-prefix match, then recursive resolution of the next hop to an exit interface. */
  lookup(dst: Ipv4Address, table = this.routingTable()): Resolved | undefined {
    return this.resolveVia(table, dst, 0);
  }

  private resolveVia(table: Route[], dst: Ipv4Address, depth: number): Resolved | undefined {
    if (depth > 8) return undefined;
    let best: Route | undefined;
    for (const r of table) {
      if (networkAddress(dst, r.prefix) !== r.network) continue;
      if (!best || r.prefix > best.prefix || (r.prefix === best.prefix && r.ad < best.ad)) best = r;
    }
    if (!best || best.discard) return undefined;
    if (best.code === 'C' || best.code === 'L') return { route: best, iface: best.iface!, arpTarget: dst };
    if (best.iface) return { route: best, iface: best.iface, arpTarget: best.nextHop ?? dst };
    const via = this.resolveVia(table, best.nextHop!, depth + 1);
    return via && { route: best, iface: via.iface, arpTarget: via.arpTarget };
  }

  /** The route a router advertises as its gateway of last resort, if any. */
  gatewayOfLastResort(table = this.routingTable()): Route | undefined {
    return table.find((r) => r.prefix === 0 && r.code !== 'C' && r.code !== 'L');
  }

  // ---------------------------------------------------------------- ping, traceroute, connect

  /** A fresh ICMP echo identifier. */
  newEchoId(): number {
    return this.echoId++;
  }

  /** Sends `count` echo requests one after another. Results fill in as the topology runs. */
  ping(dst: Ipv4Address, count = 4, timeoutMs = ICMP_TIMEOUT_MS, dscp = this.marking): PingResult[] {
    return this.pingWith(dst, { count, timeoutMs, dscp });
  }

  pingWith(dst: Ipv4Address, { count = 4, timeoutMs = ICMP_TIMEOUT_MS, dscp = this.marking, bytes = this.echoBytes, df, ttl = this.initialTtl, source, seqStart = 0, id = this.newEchoId() }: PingOptions): PingResult[] {
    ipToInt(dst); // validates
    const results: PingResult[] = Array.from({ length: count }, (_, seq) => ({ seq, success: false, status: 'pending' }));
    const sendNext = (seq: number) => {
      if (seq >= count) return;
      const result = results[seq]!;
      const sentAt = this.now;
      const done = () => this.schedule(0, `ping ${dst} next`, () => sendNext(seq + 1));
      this.expect(`icmp:${id}:${seq + seqStart}`, timeoutMs, (reply) => {
        result.rttMs = micro(this.now - sentAt);
        result.from = reply?.src;
        if (reply?.kind === 'icmp' && reply.code) result.code = reply.code;
        if (!reply) result.status = 'timeout';
        else if (reply.kind === 'icmp' && reply.type === 'echo-reply') Object.assign(result, { status: 'success', success: true, ttl: reply.ttl });
        else result.status = reply.kind === 'icmp' && reply.type === 'time-exceeded' ? 'ttl-exceeded' : reply.kind === 'icmp' && reply.code === 'frag' ? 'frag-needed' : 'unreachable';
        done();
      });
      if (df && bytes + 28 > this.pathMtu(dst)) {
        // The packet does not fit our own interface: it never leaves.
        this.forget(`icmp:${id}:${seq + seqStart}`);
        Object.assign(result, { status: 'frag-needed', code: 'frag' });
        return done();
      }
      if (!this.originate(dst, (src) => ({ kind: 'icmp', type: 'echo-request', src: source ?? src, dst, ttl, id, seq: seq + seqStart, bytes, ...(df ? { df } : {}), ...(dscp ? { dscp } : {}) }))) {
        this.forget(`icmp:${id}:${seq + seqStart}`);
        result.status = 'no-route';
        done();
      }
    };
    this.schedule(0, `ping ${dst}`, () => sendNext(0));
    return results;
  }

  /** MTU of the interface packets to `dst` leave by. */
  private pathMtu(dst: Ipv4Address): number {
    const out = isV6(dst) ? this.ipv6.lookup(dst)?.iface : this.ownsIp(dst) ? undefined : this.lookup(dst)?.iface;
    return Math.min(ipMtu(out), (isV6(dst) && out?.ipv6?.mtu) || Infinity);
  }

  /** Probes with rising TTL until the destination answers, it is unreachable, or `maxHops` is hit. */
  traceroute(dst: Ipv4Address, maxHops = 30, probesPerHop = 3, timeoutMs = ICMP_TIMEOUT_MS, firstTtl = 1, source?: Ipv4Address): TracerouteResult {
    ipToInt(dst);
    const id = this.echoId++;
    const result: TracerouteResult = { destination: dst, hops: [], done: false, reached: false };
    const probe = (ttl: number, n: number) => {
      if (n === 0) result.hops.push({ ttl, probes: [] });
      const hop = result.hops[result.hops.length - 1]!;
      const seq = ttl * probesPerHop + n;
      const sentAt = this.now;
      const next = () =>
        this.schedule(0, `traceroute ${dst} next`, () => {
          if (n + 1 < probesPerHop) return probe(ttl, n + 1);
          const answered = hop.probes.filter((p) => p.from);
          const finished = answered.some((p) => p.from === dst || p.unreachable) || ttl >= maxHops;
          if (finished) Object.assign(result, { done: true, reached: answered.some((p) => p.from === dst) });
          else probe(ttl + 1, 0);
        });
      this.expect(`icmp:${id}:${seq}`, timeoutMs, (reply) => {
        const unreachable = reply?.kind === 'icmp' && reply.type === 'unreachable';
        hop.probes.push(reply ? { from: reply.src, rttMs: micro(this.now - sentAt), unreachable } : {});
        next();
      });
      if (!this.originate(dst, (src) => ({ kind: 'icmp', type: 'echo-request', src: source ?? src, dst, ttl, id, seq }))) {
        this.forget(`icmp:${id}:${seq}`);
        hop.probes.push({});
        Object.assign(result, { done: true });
      }
    };
    this.schedule(0, `traceroute ${dst}`, () => probe(firstTtl, 0));
    return result;
  }

  /**
   * Opens a TCP connection with the three-way handshake: SYN, then SYN-ACK (and our ACK: `open`),
   * RST (`refused`) or an ICMP error (`unreachable`). An unanswered SYN is resent on the host's
   * schedule until it gives up (`timeout`). The result fills in as the topology runs; close an
   * open connection with `tcpClose` when done with it.
   */
  connect(dst: string, port: number, giveUpMs?: number, service: SourceService | undefined = SERVICE_PORTS[port]): ConnectResult {
    if (isV6(dst)) dst = normaliseIpv6(dst);
    else ipToInt(dst);
    const srcPort = this.nextPort++;
    const result: ConnectResult = { destination: dst, port, status: 'pending', localPort: srcPort };
    const { resend, giveUp } = synSchedule({ ...this.synTiming, ...(giveUpMs !== undefined ? { giveUpMs } : {}) });
    this.schedule(0, `connect ${dst}:${port}`, () => {
      const started = this.now;
      let local: Ipv4Address | undefined;
      const syn = (src: Ipv4Address): IpPacket => {
        local = (service && this.sourceFor(service, dst)) ?? src;
        return { kind: 'tcp', ttl: this.initialTtl, ...this.tcp.open(local, srcPort, dst, port) };
      };
      const drop = () => {
        const t = local && this.tcp.find(local, srcPort, dst, port);
        if (t) this.tcp.forget(t);
      };
      const retries: (ScheduledEvent | undefined)[] = [];
      this.expect(`tcp:${srcPort}`, giveUp, (reply) => {
        // Answered: the copies still waiting are not sent, and nothing has to wait for them.
        for (const r of retries) this.cancel(r);
        result.elapsedMs = Math.round(this.now - started);
        if (!reply) {
          result.status = 'timeout';
          drop();
        } else if (reply.kind === 'tcp') {
          result.status = reply.flags === 'syn-ack' ? 'open' : 'refused';
          if (result.status === 'open') result.conn = this.tcp.find(reply.dst, srcPort, dst, port);
        } else {
          Object.assign(result, { status: 'unreachable', from: reply.src });
          drop();
        }
      });
      if (!this.originate(dst, syn)) {
        this.forget(`tcp:${srcPort}`);
        drop();
        result.status = 'no-route';
        result.elapsedMs = 0;
        return;
      }
      // An unanswered SYN is sent again, which also covers the packets routers drop while they ARP.
      for (const at of resend) {
        retries.push(this.schedule(at, `connect ${dst}:${port} retransmit`, () => {
          if (result.status === 'pending') this.originate(dst, syn);
        }));
      }
    });
    return result;
  }

  /** Connects, runs the network until the handshake settles, and closes again: a port check. */
  probeTcp(dst: Ipv4Address, port: number): ConnectResult {
    const r = this.connect(dst, port);
    this.network?.run();
    this.tcpClose(r);
    return r;
  }

  /** Sends application data on an open connection. */
  tcpSend(conn: ConnectResult | Tcb | undefined, data: TcpData): void {
    const t = conn && 'state' in conn ? conn : conn?.conn;
    if (t) this.tcp.send(t, data);
  }

  /** Closes a connection (FIN) and lets the teardown finish. */
  tcpClose(conn: ConnectResult | Tcb | undefined): void {
    const t = conn && 'state' in conn ? conn : conn?.conn;
    if (!t) return;
    this.tcp.close(t);
    this.network?.run();
  }

  /**
   * A file transfer client (`copy` on IOS): TFTP is one UDP request to port 69; FTP, SCP and SFTP
   * open a TCP connection first, then send one request. Runs the topology until the server answers.
   */
  transfer(dst: Ipv4Address, req: TransferRequest): TransferResult {
    ipToInt(dst);
    const id = this.transferId++;
    const srcPort = this.nextPort++;
    if (req.protocol === 'tftp') {
      const tftp: TftpMessage = { op: req.op === 'get' ? 'rrq' : 'wrq', id, file: req.file, data: req.data };
      if (!this.originate(dst, (src) => ({ kind: 'udp', src: this.sourceFor('tftp', dst) ?? src, dst, ttl: this.initialTtl, srcPort, dstPort: 69, tftp }))) return { status: 'no-route' };
    } else {
      const port = TRANSFER_PORTS[req.protocol];
      const conn = this.connect(dst, port);
      this.network?.run();
      if (conn.status === 'no-route') return { status: 'no-route' };
      if (conn.status === 'refused') return { status: 'refused' };
      if (conn.status !== 'open') return { status: 'timeout' };
      const transfer: TransferMessage = { protocol: req.protocol, op: req.op, id, file: req.file, data: req.data, username: req.username, password: req.password };
      this.originate(dst, (src) => ({ kind: 'tcp', src: conn.conn?.local ?? src, dst, ttl: this.initialTtl, srcPort: conn.localPort, dstPort: port, flags: 'psh', transfer }));
      this.network?.run();
      this.tcpClose(conn);
    }
    this.network?.run();
    const reply = this.transferReplies.get(id);
    this.transferReplies.delete(id);
    if (!reply) return { status: 'timeout' };
    if ('protocol' in reply) return { status: reply.status ?? 'ok', data: reply.data };
    if (reply.op === 'error') return { status: 'not-found' };
    return { status: 'ok', data: reply.data };
  }

  /**
   * Sends one DNS query (UDP 53) and runs the topology until the server answers. A query to
   * 255.255.255.255 is broadcast out of every addressed interface, as IOS does with no name server.
   */
  dnsQuery(server: Ipv4Address, name: string, qtype: DnsType, rd = true): DnsQueryResult {
    const id = this.dnsId++ & 0xffff;
    const dns: DnsMessage = { id, response: false, name, qtype, rd };
    const srcPort = this.nextPort++;
    if (server === LIMITED_BROADCAST) {
      const out = this.ipInterfaces();
      if (!out.length) return { status: 'no-route' };
      for (const i of out) this.transmitL3(i, BROADCAST_MAC, { kind: 'udp', src: i.ip!.address, dst: server, ttl: this.initialTtl, srcPort, dstPort: 53, dns });
      this.network?.run();
    } else {
      const ask = () => this.originate(server, (src) => ({ kind: 'udp', src: this.sourceFor('dns', server) ?? src, dst: server, ttl: this.initialTtl, srcPort, dstPort: 53, dns }));
      if (!ask()) return { status: 'no-route' };
      this.network?.run();
      // The first question may be lost (a tunnel being negotiated): ask again a second later, twice.
      const { retries, waitMs } = this.dnsPatience;
      for (let again = 0; again < retries && !this.dnsReplies.has(id); again++) {
        this.schedule(waitMs, 'dns retry', () => void ask());
        this.network?.run();
      }
    }
    const reply = this.dnsReplies.get(id);
    this.dnsReplies.delete(id);
    return reply ? { status: 'answer', reply } : { status: 'timeout' };
  }

  /** Everybody who answered a ping to a group, by `id:seq`. */
  readonly groupReplies = new Map<string, { from: Ipv4Address; at: number }[]>();

  /** A DNS response addressed to us. Routers running `ip dns server` override this to relay forwarded answers. */
  protected receiveDnsReply(p: UdpPacket): void {
    this.dnsReplies.set(p.dns!.id, p.dns!);
    if (p.dns!.answers?.length) this.dnsWaiting.get(p.dns!.id)?.();
  }

  private expect(key: string, timeoutMs: number, resolve: (reply: IpPacket | undefined) => void): void {
    const waiter: Waiter = { resolve };
    waiter.timer = this.schedule(timeoutMs, `timeout ${key}`, () => {
      this.waiters.delete(key);
      resolve(undefined);
    });
    this.waiters.set(key, waiter);
  }

  private forget(key: string): void {
    this.cancel(this.waiters.get(key)?.timer);
    this.waiters.delete(key);
  }

  protected resolveWaiter(key: string, p: IpPacket): void {
    const waiter = this.waiters.get(key);
    if (!waiter) return;
    this.waiters.delete(key);
    this.cancel(waiter.timer);
    waiter.resolve(p);
  }

  /** Sends a traffic generator probe as if it were this host's own traffic (marked with the host's DSCP unless set). */
  sendFlowProbe(dst: Ipv4Address, build: (src: Ipv4Address) => IpPacket): boolean {
    return this.originate(dst, build);
  }

  /** The address a service of this device speaks from, when a command names the interface; otherwise the one the packet leaves from. */
  protected sourceFor(_service: SourceService, _dst: string): string | undefined {
    return undefined;
  }

  /** How often and after how long an unanswered DNS question is asked again. */
  protected get dnsPatience(): { retries: number; waitMs: number } {
    return { retries: DNS_RETRIES, waitMs: 1000 };
  }

  /** Sends a locally generated packet, sourced from the exit interface. Returns false when there is no route at all. */
  protected originate(dst: Ipv4Address, build: (src: Ipv4Address) => IpPacket): boolean {
    const marked = (src: Ipv4Address): IpPacket => {
      const p = this.numbered(build(src));
      return this.marking && p.dscp === undefined ? { ...p, dscp: this.marking } : p;
    };
    if (isV6(dst)) return this.ipv6.originate(dst, (src) => toIpv6(marked(src))!);
    if (isGroup(dst)) return this.originateGroup(marked);
    if (this.ownsIp(dst)) {
      // Talking to yourself never touches the wire.
      const p = marked(dst);
      this.schedule(0, `local ${dst}`, () => this.deliverLocal(p));
      return true;
    }
    const path = this.lookup(dst);
    if (!path?.iface.ip) return false;
    this.output(marked(path.iface.ip.address), path);
    return true;
  }

  /** TCP segments of a tracked connection get its sequence numbers. */
  private numbered(p: IpPacket): IpPacket {
    return p.kind === 'tcp' && p.flow === undefined ? this.tcp.stamp(p) : p;
  }

  /** Routes a packet we built ourselves (replies, relayed DHCP). Locally generated traffic skips outbound ACLs. */
  protected sendIp(packet: IpPacket): void {
    const p = this.numbered(packet);
    if (isV6(p.dst)) return this.ipv6.send(toIpv6(p)!);
    if (this.ownsIp(p.dst)) {
      this.schedule(0, `local ${p.dst}`, () => this.deliverLocal(p));
      return;
    }
    const policed = this.policyRoute(undefined, p);
    const path = policed.path ?? this.lookup(p.dst);
    if (path) this.output(policed.p, path);
    else packetFate.drop(this, undefined, p, () => `it has no route to ${p.dst}${this.forwarding ? '' : this.defaultGateway ? '' : ' (no default gateway)'}`);
  }

  // ---------------------------------------------------------------- receive path

  /** Entry point for frames that reached this device's Layer 3 on `iface`. */
  protected receiveL3(iface: Interface, frame: Frame): void {
    const p = frame.payload;
    if (isIpv6Packet(p)) return this.ipv6.receive(iface, p, frame);
    if (p.kind === 'bpdu' || p.kind === 'lacp' || p.kind === 'pagp' || p.kind === 'vtp' || p.kind === 'cdp' || p.kind === 'lldp' || p.kind === 'isis' || p.kind === 'eapol' || p.kind === 'dot11') return; // link-local protocols
    const multicast = this.acceptsMulticast(frame.dst, iface);
    if (frame.dst !== iface.mac && frame.dst !== BROADCAST_MAC && !multicast && !this.acceptsMac(frame.dst, iface)) return;
    if (p.kind === 'arp') return this.handleArp(iface, p);
    if (p.kind === 'pppoe') return this.handlePppoe(iface, frame, p);
    const dhcp = p.kind === 'udp' && p.dhcp !== undefined;
    this.ipStats.received++;
    // A DHCP client has no address yet, so DHCP is the one thing an unaddressed interface takes.
    if (!iface.ip) {
      if (dhcp && this.handleDhcp(iface, p)) this.ipStats.delivered++;
      else packetFate.drop(this, iface, p, 'the interface has no IP address');
      return;
    }
    if (!this.permits(iface, 'in', p)) {
      packetFate.drop(this, iface, p, () => this.aclDrop(iface, 'in', p));
      return this.icmpError('unreachable', p, iface, 'admin');
    }
    if (!this.sourceVerified(iface, p)) return packetFate.drop(this, iface, p, 'unicast RPF: the route back to the source does not use this interface');
    if (!this.admits(iface, p, frame)) return packetFate.drop(this, iface, p, 'the zone-based firewall does not let it reach the router itself');
    if (dhcp && this.handleDhcp(iface, p)) return void this.ipStats.delivered++;
    if ((p.kind === 'ospf' && this.ownsIp(p.dst)) || p.kind === 'eigrp' || p.kind === 'vrrp' || multicast) this.ipStats.delivered++;
    if ((multicast || p.kind === 'ospf' || p.kind === 'eigrp' || p.kind === 'vrrp') && !this.polices(p)) return;
    if (p.kind === 'eigrp') return this.handleEigrp(iface, p, frame);
    // OSPF over a virtual link is sent to an address: it passes the routers in between like any packet.
    if (p.kind === 'ospf' && (multicast || this.ownsIp(p.dst))) return this.handleOspf(iface, p, frame);
    if (p.kind === 'vrrp') return this.handleVrrp(iface, p);
    if (p.kind === 'udp' && this.handleUdpControl(iface, p, frame)) return;
    if (isGroup(p.dst)) return this.handleGroup(iface, p);
    if (multicast) return;
    if (this.intercept(iface, p, frame)) return;
    if (p.flow !== undefined && this.forwarding) flowTrace.hop(iface, 'input', p);
    const marked = this.qosIn(iface, p);
    if (!marked) return packetFate.drop(this, iface, p, 'the inbound service policy dropped it');
    const q = this.natInbound(iface, marked);
    if (this.ownsIp(q.dst) || q.dst === LIMITED_BROADCAST || this.ownsVirtualIp(q.dst)) return this.deliverLocal(q);
    if (frame.dst === BROADCAST_MAC) return;
    if (!this.forwarding) return packetFate.drop(this, iface, q, () => `${q.dst} is not one of its addresses and it does not route${this.kind === 'switch' ? ' (no "ip routing")' : ''}`);
    this.forward(q, iface);
  }

  // ---------------------------------------------------------------- multicast

  /** The groups this device is a member of. */
  readonly igmp: IgmpHost = new IgmpHost({
    now: () => this.now,
    emit: (i, p) => this.toGroup(i, p),
    schedule: (ms, label, run) => void this.schedule(ms, label, run),
  });

  /** The same for IPv6 groups (MLD). It works on the IPv6 side of an interface. */
  readonly mld: IgmpHost = new IgmpHost({
    now: () => this.now,
    emit: (i, p) => this.toGroup(i, p),
    schedule: (ms, label, run) => void this.schedule(ms, label, run),
  }, true);

  /** The IPv6 side of an interface. */
  side6(i: Interface): Interface {
    return ipv6View(this.ipv6, i);
  }

  /** Only the VRFs of a provider edge router have routes like this. */
  protected sendVpn6(_p: Ipv6Packet, _vpn: NonNullable<Route['vpn']>): void {}

  protected handleGroup6(iface: Interface, p: IpPacket): boolean {
    const i = this.side6(iface);
    if (p.kind === 'igmp') {
      if (p.igmp.type === 'query') this.mld.query(i, p.igmp);
      return true;
    }
    if (isLinkGroup(p.dst)) return false;
    this.deliverGroup(i, p);
    return true;
  }

  protected originateGroup6(build: (src: string) => IpPacket): boolean {
    const i = this.ipv6.activeInterfaces().find((x) => x.kind !== 'loopback');
    if (!i) return false;
    this.toGroup(this.side6(i), build(this.ipv6.sourceFor(i, '2000::')));
    return true;
  }

  /** Puts a packet to a group on the wire. */
  protected toGroup(i: Interface, p: IpPacket): void {
    this.transmitL3(realOf(i), isPointToPoint(i) ? BROADCAST_MAC : groupMac(p.dst), isV6(p.dst) ? toIpv6(p)! : p);
  }

  /** A packet to a group that is not for a routing protocol. */
  protected handleGroup(iface: Interface, p: IpPacket): void {
    if (p.kind === 'igmp') {
      if (p.igmp.type === 'query') this.igmp.query(iface, p.igmp);
    } else this.deliverGroup(iface, p);
  }

  /** Whether we answer a ping to a group. Windows hosts do not, routers do. */
  protected answersGroupPing = false;

  protected deliverGroup(iface: Interface, p: IpPacket): void {
    const groups = isV6(p.dst) ? this.mld : this.igmp;
    if (!groups.wants(iface, p.dst, p.src)) return;
    this.ipStats.delivered++;
    if (p.kind === 'udp') groups.take(p);
    if (p.kind === 'icmp' && p.type === 'echo-request' && this.answersGroupPing && !this.ownsIp(p.src)) this.sendIp(echoFrom(isV6(p.dst) ? this.ipv6.sourceFor(realOf(iface), p.src) : iface.ip!.address, p, this.initialTtl));
  }

  /** Sends to a group: out of the first interface with an address. False when there is none. */
  protected originateGroup(build: (src: Ipv4Address) => IpPacket): boolean {
    const i = this.ipInterfaces()[0];
    if (!i) return false;
    this.toGroup(i, build(i.ip!.address));
    return true;
  }

  private streams = 0;

  /** Sends a test stream to a group: `count` UDP packets, `interval` milliseconds apart. */
  stream(group: Ipv4Address, { count = 10, interval = 100, ttl = 32, bytes = 200, port = 5004 } = {}): boolean {
    const six = isV6(group);
    if (six ? !this.ipv6.activeInterfaces().length : !this.ipInterfaces().length) return false;
    const id = ++this.streams;
    for (let seq = 0; seq < count; seq++) {
      this.schedule(seq * interval, `stream ${group}`, () => void (six ? this.originateGroup6 : this.originateGroup).call(this, (src: string) => ({ kind: 'udp', src, dst: group, ttl, srcPort: port, dstPort: port, stream: { id, seq, bytes }, ...(this.marking ? { dscp: this.marking } : {}) })));
    }
    return true;
  }

  /** `control-plane`: whether a packet for the device itself gets through its policy. */
  protected polices(_p: IpPacket): boolean {
    return true;
  }

  /** The words for a packet an ACL refused. */
  protected aclDrop(_iface: Interface, dir: 'in' | 'out', _p: IpPacket): string {
    return `an ACL refuses it (${dir})`;
  }

  protected deliverLocal(p: IpPacket): void {
    if (!this.polices(p)) return packetFate.drop(this, undefined, p, 'the control-plane policy dropped it');
    this.ipStats.delivered++;
    if (p.kind === 'icmp') this.ipStats.icmpIn[p.type]++;
    this.accept(p);
  }

  /** A packet for one of our own addresses, whichever version of IP brought it. */
  private accept(p: IpPacket): void {
    if (p.flow !== undefined) return flowTrace.arrive(this, p);
    if (p.kind === 'icmp') {
      if (p.type === 'echo-reply') this.groupReplies.get(`${p.id}:${p.seq}`)?.push({ from: p.src, at: this.now });
      if (p.type === 'echo-request') return this.sendIp({ ...p, type: 'echo-reply', src: p.dst, dst: p.src, ttl: this.initialTtl });
      if (p.type === 'echo-reply') return this.resolveWaiter(`icmp:${p.id}:${p.seq}`, p);
      // An error: match it to whatever we sent, using the quoted original.
      const o = p.original;
      if (p.code === 'frag' && p.mtu && o?.kind === 'tcp') return this.tcp.tooBig(o, p.mtu);
      return this.resolveWaiter(o?.kind === 'tcp' ? `tcp:${o.srcPort}` : `icmp:${p.id}:${p.seq}`, p);
    }
    if (p.kind === 'tcp') {
      const ev = this.tcp.receive(p);
      return this.tcpEvent(p, ev);
    }
    if (p.kind === 'pim') return this.handlePim(p);
    if (p.kind === 'udp' && p.tftp && p.dstPort !== 69) return void this.transferReplies.set(p.tftp.id, p.tftp);
    if (p.kind === 'udp' && p.dns?.response && p.srcPort === 53) return this.receiveDnsReply(p);
    if (p.kind === 'udp') this.handleUdp(p);
  }

  private tcpEvent(p: TcpPacket, ev: TcpEvent): void {
    if (ev.type !== 'none') this.transportEvent(ev, p);
    if (ev.type === 'open' || ev.type === 'refused') {
      this.resolveWaiter(`tcp:${p.dstPort}`, p);
      const ask = this.pkiAsks.get(p.dstPort);
      if (ask && ev.type === 'refused') this.pkiAnswer(p.dstPort, undefined);
      else if (ask) this.tcp.send(ev.tcb, { app: 'http', text: `GET /cgi-bin/pkiclient.exe?operation=${ask.message.op} HTTP/1.1\r\nHost: ${p.src}\r\n\r\n`, pki: ask.message });
      return;
    }
    if (ev.type === 'closed' || ev.type === 'reset') this.connectionClosed(ev.tcb);
    if (ev.type === 'data' && p.data?.pki) {
      const { tcb } = ev;
      if (tcb.active) {
        this.pkiAnswer(tcb.localPort, p.data.pki);
        this.tcp.close(tcb);
        return;
      }
      const a = this.pki.answer(p.data.pki, tcb.remote);
      if (a) this.tcp.send(tcb, { app: 'http', text: `HTTP/1.1 200 OK\r\nContent-Type: application/x-pki-message\r\n\r\n${JSON.stringify(a)}`, pki: a });
      return;
    }
    if (ev.type === 'data' && p.data) return this.applicationData(ev.tcb, p.data);
    if (p.flags !== 'psh') return;
    if (p.transfer?.op === 'reply') return void this.transferReplies.set(p.transfer.id, p.transfer);
    if (p.transfer || p.tacacs) this.handleTcpData(p);
  }

  protected forward(received: IpPacket, ingress: Interface): void {
    const policed = this.policyRoute(ingress, received);
    const { p } = policed;
    const ttl = p.ttl - 1;
    if (ttl <= 0) {
      this.ipStats.ttlExpired++;
      packetFate.drop(this, ingress, p, 'the TTL ran out: the packet goes round in a routing loop');
      return this.icmpError('time-exceeded', p, ingress);
    }
    const path = policed.path ?? this.lookup(p.dst);
    if (!path) {
      this.ipStats.noRoute++;
      packetFate.drop(this, ingress, p, () => `no route to ${p.dst}`);
      return this.icmpError('unreachable', p, ingress, 'net');
    }
    const mtu = this.tooLong(p, path.iface);
    if (mtu) {
      packetFate.drop(this, path.iface, p, () => `too long for the MTU of ${mtu} and not to be fragmented`);
      return this.icmpError('unreachable', p, ingress, 'frag', mtu);
    }
    if (!this.crosses(ingress, path.iface, p)) return packetFate.drop(this, ingress, p, () => `the zone-based firewall does not allow it from ${ingress.name} (zone ${ingress.zone ?? 'none'}) to ${path.iface.name} (zone ${path.iface.zone ?? 'none'})`);
    const out = this.natOutbound(ingress, path.iface, clampMss({ ...p, ttl }, ingress, path.iface));
    if (!out) return packetFate.drop(this, path.iface, p, 'NAT has no free address or port left for it');
    if (!this.permits(path.iface, 'out', out)) {
      packetFate.drop(this, path.iface, out, () => this.aclDrop(path.iface, 'out', out));
      return this.icmpError('unreachable', p, ingress, 'admin');
    }
    if (out.flow !== undefined) flowTrace.hop(path.iface, 'output', out);
    const queued = this.qosOut(path.iface, out, ingress);
    if (queued) {
      this.ipStats.forwarded++;
      this.output(queued, path, false);
    } else packetFate.drop(this, path.iface, out, 'the outbound service policy dropped it');
  }

  /** The largest packet that leaves by an interface whole; less where it is encrypted on the way out. */
  protected linkMtu(iface: Interface, _p: IpPacket): number {
    return ipMtu(iface);
  }

  /** The MTU a packet that may not be fragmented is too long for. TCP always sets Don't Fragment. */
  protected tooLong(p: IpPacket, iface: Interface): number | undefined {
    const size = p.kind === 'icmp' ? (p.df ? (p.bytes ?? 0) + 28 : 0) : p.kind === 'tcp' && p.segment ? tcpPacketSize(p) : 0;
    if (size <= 576) return size > ipMtu(iface) ? ipMtu(iface) : undefined;
    const mtu = Math.min(this.linkMtu(iface, p), (isV6(p.dst) && iface.ipv6?.mtu) || Infinity);
    return size > mtu ? mtu : undefined;
  }

  /** Errors are sourced from the interface the offending packet arrived on. Never error about an error. */
  protected icmpError(type: 'time-exceeded' | 'unreachable', p: IpPacket, ingress: Interface, code?: IcmpPacket['code'], mtu?: number): void {
    if (code === 'admin') this.ipStats.denied++;
    if (code === 'frag') this.ipStats.cantFragment++;
    if (p.kind === 'ospf' || p.kind === 'eigrp' || p.kind === 'vrrp' || p.kind === 'esp' || p.kind === 'gre' || p.kind === 'ipip' || p.kind === 'igmp' || p.kind === 'pim' || p.kind === 'udp' || isGroup(p.dst)) return;
    if (p.kind === 'icmp' && p.type !== 'echo-request' && p.type !== 'echo-reply') return;
    // `no ip unreachables`: drop silently, so the sender has to time out.
    if (type === 'unreachable' && ingress.unreachables === false) return;
    const path = this.lookup(p.src);
    const src = ingress.ip?.address;
    if (!path || !src) return;
    const [id, seq] = p.kind === 'icmp' ? [p.id, p.seq] : [0, 0];
    this.output({ kind: 'icmp', type, src, dst: p.src, ttl: this.initialTtl, id, seq, original: p, ...(code ? { code } : {}), ...(mtu ? { mtu } : {}) }, path);
  }

  // ---------------------------------------------------------------- ARP and transmit

  /** `ours`: we built this packet (rather than forwarding it, or releasing it after ARP). */
  protected output(p: IpPacket, path: Resolved, ours = true): void {
    const { iface, arpTarget } = path;
    // A route that leaks into another VRF: the packet leaves by the router that has the interface.
    const other = this.contextOf(iface);
    if (other !== this) return other.output(p, path, ours);
    if (ours) {
      this.ipStats.sent++;
      if (p.kind === 'icmp') this.ipStats.icmpOut[p.type]++;
    }
    if (iface.overlay?.sendTo) {
      this.countSent(BROADCAST_MAC, p);
      return iface.overlay.sendTo(p, arpTarget);
    }
    if (isPointToPoint(iface)) return this.transmitL3(iface, BROADCAST_MAC, p);
    const known = this.arpTable.has(arpTarget);
    const entry = this.arpEntry(arpTarget);
    if (entry && entry.iface === iface) return this.transmitIp(iface, entry.mac, p, path);

    // Protocols with their own retransmission (RADIUS, SNMP, CAPWAP, DNS, TFTP, and TCP once the SYN is through)
    // survive the dropped first packet on IOS, so they wait for ARP here instead of modeling retries.
    // A SYN is dropped like a ping, and the connection retransmits it.
    // An entry that just ran out is asked for again, and nothing is lost if the neighbor is still there.
    const hold = (known && !entry) || this.queueDuringArp || p.kind === 'pim' || (p.kind === 'tcp' && p.flags !== 'syn' && p.flow === undefined) || (p.kind === 'udp' && (p.dhcp?.op === 'release' || (p.syslog ?? p.radius ?? p.snmp ?? p.capwap ?? p.tftp ?? p.dns ?? p.ike) !== undefined));
    this.askArp(iface, arpTarget, hold ? p : undefined);
  }

  /** Hands an IP packet to the link; a label switching router may put labels in front. */
  protected transmitIp(iface: Interface, mac: MacAddress, p: IpPacket, _path: Resolved): void {
    this.transmitL3(iface, mac, p);
  }

  /** How long an ARP entry learned on this interface lasts, in ms. */
  protected arpLifetime(_iface: Interface): number {
    return Infinity;
  }

  /** What the ARP table says about an address. An entry past its time is gone. */
  arpEntry(ip: Ipv4Address): ArpEntry | undefined {
    const e = this.arpTable.get(ip);
    if (!e || e.static || this.now - e.learnedAt < this.arpLifetime(e.iface)) return e;
    this.arpTable.delete(ip);
    return undefined;
  }

  /** Finds a neighbor's MAC address; `held` waits for it. */
  protected askArp(iface: Interface, arpTarget: Ipv4Address, held?: IpPacket | ((mac: MacAddress) => void)): void {
    const queue = this.pendingArp.get(arpTarget);
    if (queue) {
      if (held) queue.push(held);
      return;
    }
    this.pendingArp.set(arpTarget, held ? [held] : []);
    // Ask from the address on the subnet of the target: the primary one, or a secondary.
    const ip = [iface.ip!, ...(iface.secondary ?? [])].find((x) => sameSubnet(x.address, arpTarget, x.prefix)) ?? iface.ip!;
    this.transmitL3(iface, BROADCAST_MAC, {
      kind: 'arp',
      op: 'request',
      senderMac: iface.mac,
      senderIp: ip.address,
      targetMac: '0000.0000.0000',
      targetIp: arpTarget,
    });
    this.arpTimers.set(
      arpTarget,
      this.schedule(ARP_TIMEOUT_MS, `arp timeout ${arpTarget}`, () => {
        this.ipStats.arpFailed++;
        packetFate.drop(this, iface, undefined, () => `no ARP reply from ${arpTarget}`, { asked: arpTarget });
        this.pendingArp.delete(arpTarget);
        this.arpTimers.delete(arpTarget);
      }),
    );
  }

  private handleArp(iface: Interface, p: ArpPacket): void {
    const ip = iface.ip;
    if (!ip) return;
    this.ipStats.arpIn[p.op]++;
    if (p.senderIp === ip.address && p.senderMac !== iface.mac) {
      // Someone else claims our address: a misconfigured host, or ARP poisoning.
      this.log.push(`%IP-4-DUPADDR: Duplicate address ${ip.address} on ${iface.name}, sourced by ${p.senderMac}`);
      return;
    }
    const virtual = this.virtualMacFor(iface, p.targetIp, p.op === 'request' ? p.senderMac : undefined);
    const forMe = p.targetIp === ip.address || iface.secondary?.some((x) => x.address === p.targetIp) || virtual !== undefined;
    // RFC 826: always refresh an existing entry; only create one when we are the target.
    // Replies to proxy ARP carry an off-subnet sender IP, so no subnet check here.
    if ((forMe || this.arpTable.has(p.senderIp)) && !this.arpTable.get(p.senderIp)?.static) {
      this.arpTable.set(p.senderIp, { mac: p.senderMac, iface, learnedAt: this.now });
      this.flushPending(p.senderIp);
    }
    if (p.op !== 'request') return;
    if (forMe || this.answersArpFor(iface, p.targetIp) || this.shouldProxy(iface, p.targetIp)) {
      this.transmitL3(iface, p.senderMac, {
        kind: 'arp',
        op: 'reply',
        senderMac: virtual ?? iface.mac,
        senderIp: p.targetIp,
        targetMac: p.senderMac,
        targetIp: p.senderIp,
      });
    }
  }

  private shouldProxy(iface: Interface, target: Ipv4Address): boolean {
    if (!this.forwarding || !this.proxyArp || iface.proxyArp === false || this.noProxyArp) return false;
    const ip = iface.ip!;
    if ([ip, ...(iface.secondary ?? [])].some((x) => sameSubnet(target, x.address, x.prefix))) return iface.localProxyArp === true;
    const path = this.lookup(target);
    return path !== undefined && path.iface !== iface;
  }

  private flushPending(ip: Ipv4Address): void {
    const queue = this.pendingArp.get(ip);
    if (!queue) return;
    this.pendingArp.delete(ip);
    // The answer came: the timeout must not drag the clock two seconds forward.
    this.cancel(this.arpTimers.get(ip));
    this.arpTimers.delete(ip);
    for (const p of queue) {
      if (typeof p === 'function') {
        p(this.arpTable.get(ip)!.mac);
        continue;
      }
      const path = this.lookup(p.dst);
      if (path) this.output(p, path, false);
    }
  }

  /** Counts what `output` does not see: ARP, and what goes straight to a group address or an OSPF neighbor. */
  protected countSent(dstMac: MacAddress, p: Packet): void {
    if (p.kind === 'arp') this.ipStats.arpOut[p.op]++;
    else if ((p.kind === 'udp' || p.kind === 'ospf' || p.kind === 'eigrp' || p.kind === 'vrrp') && (p.kind === 'ospf' || p.kind === 'eigrp' || (parseInt(dstMac.slice(0, 2), 16) & 1) === 1)) this.ipStats.sent++;
  }

  /** Puts a packet on the wire from a Layer 3 interface. Sub-interfaces tag; switches override for SVIs. */
  protected transmitL3(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac: MacAddress = iface.mac): void {
    this.countSent(dstMac, payload);
    if (isPointToPoint(iface)) {
      // Only IP fits in the session; without one (still dialling) the packet is lost.
      if (isIpPacket(payload)) iface.overlay?.send(payload);
      else if (payload.kind === 'isis') iface.overlay?.sendIsis?.(payload);
      else if (isIpv6Packet(payload) && iface.overlay?.send6) iface.overlay.send6(payload);
      else if (isIpv6Packet(payload) && (payload.kind === 'ipv6' || payload.type.startsWith('echo') || payload.original)) iface.overlay?.send(toIp(payload));
      return;
    }
    this.transmitFrame(iface, dstMac, payload, srcMac);
  }

  /** Puts a frame on the cable an interface belongs to, tagged for its VLAN. */
  protected transmitFrame(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac: MacAddress = iface.mac): void {
    if (iface.kind === 'subinterface') {
      const parent = iface.parent!;
      const frame: Frame = { src: srcMac, dst: dstMac, payload };
      if (!iface.encapNative) frame.vlan = iface.encapVlan;
      this.send(parent, frame);
      return;
    }
    if (iface.kind === 'loopback') return;
    this.send(iface, { src: srcMac, dst: dstMac, payload });
  }

  // ---------------------------------------------------------------- helpers for the CLI

  addStaticRoute(route: StaticRoute): void {
    const network = networkAddress(route.network, route.prefix);
    if (network !== route.network) throw new Error('Inconsistent address and mask');
    this.removeStaticRoute(route);
    this.staticRoutes.push({ ...route });
  }

  removeStaticRoute(route: Pick<StaticRoute, 'network' | 'prefix' | 'nextHop' | 'exitInterface'>): void {
    const i = this.staticRoutes.findIndex(
      (r) => r.network === route.network && r.prefix === route.prefix && r.nextHop === route.nextHop && r.exitInterface === route.exitInterface,
    );
    if (i >= 0) this.staticRoutes.splice(i, 1);
  }

  /** Assigns an address, rejecting overlaps with other interfaces like IOS does. */
  setIp(iface: Interface, address: Ipv4Address, prefix: number, secondary = false): void {
    ipToInt(address);
    const net = networkAddress(address, prefix);
    if (prefix < 31 && (address === net || address === broadcastOf(address, prefix))) throw new Error('Bad mask /' + prefix + ' for address ' + address);
    for (const other of this.ownInterfaces) {
      if (other === iface || !other.ip || isPointToPoint(other)) continue;
      if ([other.ip, ...(other.secondary ?? [])].some((x) => sameSubnet(address, x.address, Math.min(prefix, x.prefix)))) {
        throw new Error(`${networkAddress(address, prefix)} overlaps with ${other.name}`);
      }
    }
    if (secondary) {
      if (!iface.ip) throw new Error('Primary address must be configured first');
      if (iface.ip.address === address) throw new Error('Secondary can\'t be same as primary');
      iface.secondary = [...(iface.secondary ?? []).filter((x) => x.address !== address), { address, prefix }];
      return;
    }
    iface.ip = { address, prefix };
    iface.dhcpClient = undefined;
  }
}

/** The largest IP packet an interface carries whole: `ip mtu`, else its MTU, else 1500. */
export function ipMtu(i: Interface | undefined): number {
  return Math.min(i?.ipMtu ?? i?.mtu ?? i?.parent?.mtu ?? 1500, i?.overlay?.mtu ?? Infinity);
}

/** `ip tcp adjust-mss`: a SYN through the interface may not promise larger segments than fit. */
export function clampMss(p: IpPacket, ...via: Interface[]): IpPacket {
  if (p.kind !== 'tcp' || p.mss === undefined) return p;
  const mss = Math.min(p.mss, ...via.map((i) => i.adjustMss ?? Infinity));
  return mss === p.mss ? p : { ...p, mss };
}

export function broadcastOf(ip: Ipv4Address, prefix: number): Ipv4Address {
  const mask = ipToInt(prefixToMask(prefix));
  const n = (ipToInt(ip) & mask) | (~mask >>> 0);
  return [24, 16, 8, 0].map((s) => (n >>> s) & 0xff).join('.');
}


