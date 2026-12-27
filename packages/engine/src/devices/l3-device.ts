import type { DebugFlag } from '../services/debug';
import type { LdpMessage, MplsLabel, Packet, PimPacket } from '../core/frames';
import { LDP_GROUP, LDP_PORT, Mpls, packetBytes } from '../services/mpls';
import type { BgpPath } from '../core/frames';
import type { Resolved } from './ip-device';
import type { Vrf } from './vrf';
import type { Tcb, TcpEvent } from '../core/tcp';
import { BROADCAST_MAC, ipToInt, sameSubnet, networkAddress, prefixToMask, type Ipv4Address, type MacAddress } from '../core/addressing';
import { packetFate } from '../core/packet-fate';
import { Ipv6Packet,
  EIGRP_GROUP,
  EIGRP_MAC,
  GLBP_GROUP,
  HSRP_V1_GROUP,
  HSRP_V1_MAC,
  HSRP_V2_GROUP,
  HSRP_V2_MAC,
  OSPF_ALL_ROUTERS,
  OSPF_ALL_ROUTERS_MAC,
  EIGRP6_GROUP,
  OSPF6_GROUP,
  RIP6_GROUP,
  RIP_GROUP,
  RIP_MAC,
  VRRP_GROUP,
  VRRP_MAC,
  type BgpMessage,
  type DhcpMessage,
  type EigrpMessage,
  type IsisPdu,
  type EigrpPacket,
  isIpPacket, isIpv6Packet,
  type Frame,
  type IpPacket,
  type TcpPacket,
  type OspfMessage,
  type RipMessage,
  type UdpPacket,
} from '../core/frames';
import { BgpProcess, BGP_PORT, type BgpHost } from '../routing/bgp';
import { EigrpProcess } from '../routing/eigrp';
import { IsisProcess } from '../routing/isis';
import { asPathPermits, prefixListPermits, type DistributeList, runRouteMap, setMetric, type AsPathEntry, type OfferedRoute, type RouteFacts, type RouteType, type PrefixListEntry, type Redistribution, type RouteMapEntry, type RoutingHost } from '../routing/policy';
import { RipProcess } from '../routing/rip';
import { Glbp } from '../routing/glbp';
import { Hsrp } from '../routing/hsrp';
import { Vrrp } from '../routing/vrrp';
import { OspfProcess } from '../routing/ospf';
import { isGroupMac, isLinkGroup } from '../services/igmp';
import { Multicast } from '../services/multicast';
import { Msdp, MSDP_PORT } from '../services/msdp';
import { Qos } from '../services/qos';
import { aclLogLine, evaluateAcl, evaluateAcl6, formatAclEntry, matchingEntry, type Acl, type AclEntry, type IosObjectGroup } from '../services/acl';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { ipv6View, realOf } from '../ipv6/view';
import { ipv6MulticastMac } from '../core/ipv6';
import { toIp, toIpv6 } from '../ipv6/convert';
import { ipv6InPrefix } from '../core/ipv6';
import { DhcpClient, DhcpServer } from '../services/dhcp';
import { Nat } from '../services/nat';
import { inTimeRange, type TimeRange } from '../services/time-range';
import { Bfd } from '../services/bfd';
import { CLASSIC, Netflow } from '../services/netflow';
import { usableKeys, type KeyLife } from '../services/key-chains';
import { Tracking, type SlaProbe, type SlaResult } from '../services/tracking';
import type { IpPool } from '../services/ip-pool';
import type { Interface } from './device';
import { IosDevice } from './ios-device';
import { LIMITED_BROADCAST, type Route, type StaticBfd, type StaticRoute } from './ip-device';

const RIP_PORT = 520;
const RIP6_PORT = 521;

/** `ip access-list log-update` default: how often counts of a logged flow are reported. */
const ACL_LOG_INTERVAL_MS = 300_000;

/**
 * What a router and a Layer 3 switch share: OSPF, EIGRP, RIP and BGP with their route maps, first
 * hop redundancy (HSRP, VRRP, GLBP), IPv4 access lists, IPv6 routing, and DHCP as a server, relay
 * and client.
 */
export abstract class L3Device extends IosDevice {
  /** `vrf definition <name>`: routers of their own inside this one. */
  readonly vrfs = new Map<string, Vrf>();
  /** `ownInterfaces` as one array that follows it, for what is built once and asks again and again. */
  private readonly ownView: Interface[] = new Proxy([] as Interface[], {
    get: (_t, key) => {
      const list = this.ownInterfaces;
      const v = Reflect.get(list, key, list) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(list) : v;
    },
  });
  /** The same, as IPv6 sees them. */
  private readonly sixView: Interface[] = new Proxy([] as Interface[], {
    get: (_t, key) => {
      const list = this.ownInterfaces.map((i) => this.side6(i));
      const v = Reflect.get(list, key, list) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(list) : v;
    },
  });
  readonly ospf = new Map<number, OspfProcess>();
  /** `router rip`, `router eigrp <as>` and `router bgp <as>`. */
  rip?: RipProcess;
  readonly eigrp = new Map<number, EigrpProcess>();
  bgp?: BgpProcess;
  /** `router isis [tag]`, by tag. */
  readonly isis = new Map<string, IsisProcess>();
  /** The same for IPv6: `ipv6 router ospf <pid>`, `ipv6 router eigrp <as>`, `ipv6 router rip <name>`. */
  readonly ospf6 = new Map<number, OspfProcess>();
  readonly eigrp6 = new Map<number, EigrpProcess>();
  readonly rip6 = new Map<string, RipProcess>();
  /** `router eigrp <name>`: the names in use; the processes carry them. */
  readonly eigrpNames = new Set<string>();
  readonly routeMaps = new Map<string, RouteMapEntry[]>();
  readonly prefixLists = new Map<string, PrefixListEntry[]>();
  /** `ip prefix-list <name> description`. */
  readonly prefixNotes = new Map<string, string>();
  /** `ip community-list`. */
  readonly communityLists = new Map<string, { action: 'permit' | 'deny'; values: string[]; expanded?: boolean }[]>();
  /** `key chain <name>`: passwords by key number, for RIP and EIGRP. */
  readonly keyChains = new Map<string, Map<number, string>>();
  /** `accept-lifetime`, `send-lifetime` and the algorithm of a key, by `<chain>|<key>`. */
  readonly keyLives = new Map<string, KeyLife>();
  private readonly reportedOnce = new Set<string>();
  /** `ip as-path access-list`. */
  readonly asPathLists = new Map<string, AsPathEntry[]>();
  readonly acls = new Map<string, Acl>();
  /** `object-group network|service <name>`, which access list entries may name. */
  readonly objectGroups = new Map<string, IosObjectGroup>();
  /** `ip local policy route-map <name>`: policy routing of what this device sends itself. */
  localPolicy?: string;
  /** `ipv6 access-list <name>`. */
  readonly acls6 = new Map<string, Acl>();
  readonly dhcpServer: DhcpServer = Object.assign(new DhcpServer(), { trace: (line: string) => this.debug.event('ip dhcp server events', line) });
  /** `ip local pool`: addresses for dial-up and VPN clients. */
  readonly pools = new Map<string, IpPool>();
  /** `time-range`: when access list entries apply. */
  readonly timeRanges = new Map<string, TimeRange>();
  /** `ip sla` probes and `track` objects. */
  readonly tracking: Tracking = new Tracking({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    findIface: (name) => this.findIface(name),
    ping: (target, source) => this.slaPing(target, source),
    launch: (p) => this.slaLaunch(p),
    route: (network, prefix) => this.routingTable().find((x) => x.network === network && x.prefix === prefix),
    tag: this.trackTag,
  });
  private readonly tellsAutomation = (this.tracking.onChange = (t) => this.automation.tracked(t.id, t.up));

  protected get trackTag(): string {
    return 'TRACK-6-STATE';
  }

  protected slaPing(target: Ipv4Address, source: string | undefined): (() => number | undefined) | undefined {
    const from = source === undefined ? undefined : this.findIface(source);
    return source !== undefined && (!from?.isUp || !from.ip) ? undefined : this.probe(target, from?.ip?.address);
  }

  /** The operations beyond a ping: a TCP handshake, a DNS question, a burst of UDP. */
  private slaLaunch(p: SlaProbe): (() => SlaResult | undefined) | undefined {
    const from = p.source === undefined ? undefined : this.findIface(p.source);
    if (p.source !== undefined && (!from?.isUp || !from.ip)) return undefined;
    const source = p.sourceIp ?? from?.ip?.address;
    const once = (f: (() => number | undefined) | undefined) => f && (() => {
      const rtt = f();
      return rtt === undefined ? undefined : { rtt };
    });
    switch (p.kind) {
      case 'icmp-echo':
        return once(this.probe(p.target!, source));
      case 'dns':
        return once(this.probeDns(p.target!, p.name!));
      case 'udp-jitter':
      case 'udp-echo': {
        const count = p.kind === 'udp-echo' ? 1 : 10;
        const f = this.probeUdp(p.target!, p.port!, source, count);
        return f && (() => {
          const t = f();
          if (!t.length) return undefined;
          const gaps = t.slice(1).map((x, k) => Math.abs(x - t[k]!));
          return { rtt: t.reduce((a, b) => a + b, 0) / t.length, min: Math.min(...t), max: Math.max(...t), jitter: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0, sent: count, received: t.length };
        });
      }
      case 'tcp-connect':
      case 'http': {
        const c = this.connect(p.target!, p.port!, p.timeout);
        return () => {
          if (c.conn) this.tcp.close(c.conn);
          return c.status === 'open' ? { rtt: c.elapsedMs ?? 0 } : undefined;
        };
      }
    }
  }
  /** `ip sla responder`: answer other routers' UDP operations. */
  slaResponder = false;

  protected override trackUp(id: number): boolean {
    return this.tracking.isUp(id);
  }

  /** Whether an access list entry with this time range applies now. */
  readonly rangeActive = (name: string): boolean => {
    const r = this.timeRanges.get(name);
    return r !== undefined && inTimeRange(r, this.localTime);
  };

  /** The clock on the wall here, in milliseconds. */
  get localTime(): number {
    return this.ntp.time + this.ntp.zoneOffsetMs;
  }
  override runTimers(): boolean {
    this.reportAclFlows();
    for (const v of this.vrfs.values()) v.runTimers();
    const flows = this.netflow.expire();
    return super.runTimers() || this.tracking.due() || flows;
  }
  /** `access-class <acl> in` on the VTY lines filters Telnet and SSH by source address. An ACL that does not exist permits all. */
  protected override acceptsConnection(p: TcpPacket): boolean {
    if (p.dstPort === BGP_PORT) return this.bgp?.accepts(p.src, p.ttl) ?? false;
    if (p.dstPort === LDP_PORT) return this.mpls.accepts(p.src);
    if (p.dstPort === MSDP_PORT) return this.msdp.accepts(p.src);
    if (!super.acceptsConnection(p)) return false;
    // An IPv4 access-class says nothing about IPv6 (`ipv6 access-class` does): a gap real networks forget about too.
    const six = p.src.includes(':');
    const name = six ? this.mgmt.vty.accessClass6 : this.mgmt.vty.accessClass;
    const acl = name !== undefined && (p.dstPort === 22 || p.dstPort === 23) ? (six ? this.acls6 : this.acls).get(name) : undefined;
    return !acl || evaluateAcl(acl, p) === 'permit';
  }
  readonly dhcpClients = new Map<Interface, DhcpClient>();
  readonly hsrp = new Hsrp({
    interfaces: this.ownView,
    log: this.log,
    now: () => this.now,
    debug: (line) => this.debug.event('standby', line),
    // `standby track <n>` names a track object.
    findIface: (name) => (/^\d+$/.test(name) ? { isUp: this.tracking.isUp(Number(name)) } : this.findIface(name)),
    send: (iface, msg, srcMac) => {
      if (!iface.ip) return;
      const v2 = msg.version === 2;
      const packet: IpPacket = { kind: 'udp', src: iface.ip.address, dst: v2 ? HSRP_V2_GROUP : HSRP_V1_GROUP, ttl: 1, srcPort: 1985, dstPort: 1985, hsrp: msg };
      this.transmitL3(iface, v2 ? HSRP_V2_MAC : HSRP_V1_MAC, packet, srcMac);
    },
  });
  readonly vrrp = new Vrrp({
    interfaces: this.ownView,
    log: this.log,
    now: () => this.now,
    debug: (line) => this.debug.event('vrrp', line),
    trackUp: (n) => this.tracking.isUp(n),
    send: (iface, vrrp, srcMac) => {
      if (!iface.ip) return;
      this.transmitL3(iface, VRRP_MAC, { kind: 'vrrp', src: iface.ip.address, dst: VRRP_GROUP, ttl: 255, vrrp }, srcMac);
    },
  });
  readonly glbp = new Glbp({
    interfaces: this.ownView,
    log: this.log,
    now: () => this.now,
    debug: (line) => this.debug.event('glbp', line),
    trackUp: (n) => this.tracking.isUp(n),
    send: (iface, glbp, srcMac) => {
      if (!iface.ip) return;
      this.transmitL3(iface, HSRP_V2_MAC, { kind: 'udp', src: iface.ip.address, dst: GLBP_GROUP, ttl: 255, srcPort: 3222, dstPort: 3222, glbp }, srcMac);
    },
  });
  /** `ipv6 unicast-routing`. */
  ipv6Routing = false;
  /** DHCP client interfaces that were down at the last round, so a lease is requested when they come up. */
  private readonly dhcpWasDown = new Set<Interface>();

  override get routesIpv6(): boolean {
    return this.ipv6Routing;
  }

  // ---------------------------------------------------------------- VRFs

  override get ownInterfaces(): Interface[] {
    return this.vrfs.size ? this.interfaces.filter((i) => i.vrf === undefined) : this.interfaces;
  }

  override contextOf(iface: Interface): L3Device {
    return (iface.vrf !== undefined && this.vrfs.get(iface.vrf)) || this;
  }

  override answersTo(ip: Ipv4Address): boolean {
    return this.ownsIp(ip) || [...this.vrfs.values()].some((v) => v.ownsIp(ip));
  }

  protected override receiveL3(iface: Interface, frame: Frame): void {
    if (frame.mpls?.length) return this.receiveMpls(iface, frame);
    const at = this.contextOf(iface);
    // The box itself dials and answers PPPoE; what comes out of the session belongs to the VRF.
    if (at !== this && frame.payload.kind !== 'pppoe') return at.receiveL3(iface, frame);
    if (frame.payload.kind === 'isis') {
      if (!this.routingSuspended) for (const p of this.isis.values()) p.receive(iface, frame.src, frame.payload.isis);
      return;
    }
    super.receiveL3(iface, frame);
  }

  // ---------------------------------------------------------------- multicast

  protected override answersGroupPing = true;

  readonly multicast: Multicast = new Multicast({
    interfaces: this.ownView,
    now: () => this.now,
    log: (line) => void this.log.push(line),
    debug: (what, line) => this.debug.event(what, line),
    lookup: (ip) => this.lookup(ip),
    speak: (_to, i) => i.ip!.address,
    owns: (ip) => this.ownsIp(ip),
    findIface: (name) => this.findIface(name),
    aclGroup: (name, group, source) => {
      const acl = this.acls.get(name);
      // A standard list names groups; an extended one names the source and the group.
      return acl && evaluateAcl(acl, { kind: 'udp', src: acl.type === 'standard' ? group : (source ?? '0.0.0.0'), dst: group, ttl: 1, srcPort: 0, dstPort: 0 }) === 'permit';
    },
    aclPrefixes: (name) => (this.acls.get(name)?.entries ?? []).flatMap((e) => (e.action === 'permit' ? [{ network: e.src.address, prefix: 32 - ipToInt(e.src.wildcard).toString(2).replace(/^0$/, '').length }] : [])),
    emit: (i, p) => this.toGroup(i, p),
    route: (p) => this.sendIp(p),
    forward: (i, p) => {
      if (!this.permits(i, 'out', p)) return;
      const q = this.qosOut(i, p);
      if (!q) return;
      this.ipStats.forwarded++;
      this.toGroup(i, q);
    },
    deliver: (i, p) => this.deliverGroup(i, p),
    schedule: (ms, label, run) => void this.schedule(ms, label, run),
    told: (group) => (this.msdp?.active ? this.msdp.sourcesOf(group) : []),
    tell: () => this.msdp?.announce(),
    msdpOn: () => this.msdp?.active ?? false,
  });

  /** Multicast routing for IPv6: `ipv6 multicast-routing`, MLD and PIM. */
  readonly multicast6: Multicast = new Multicast({
    interfaces: this.sixView,
    now: () => this.now,
    log: (line) => void this.log.push(line),
    debug: (what, line) => this.debug.event(what === 'ip pim' ? 'ipv6 pim' : 'ipv6 mld', line.replace(/^IGMP/, 'MLD')),
    lookup: (ip) => {
      const path = this.ipv6.lookup(ip);
      if (!path) return undefined;
      const route = this.ipv6.routingTable().filter((x) => ipv6InPrefix(ip, x.network, x.prefix)).sort((a, b) => b.prefix - a.prefix || a.ad - b.ad)[0]!;
      return { iface: this.side6(path.iface), arpTarget: path.nextHop, route };
    },
    speak: (to, i) => this.ipv6.sourceFor(realOf(i), to),
    owns: (ip) => this.ipv6.owns(ip),
    findIface: (name) => {
      const i = this.findIface(name);
      return i && this.side6(i);
    },
    aclGroup: (name, group, source) => {
      const acl = this.acls6.get(name);
      return acl && evaluateAcl6(acl, { kind: 'ipv6', src: source ?? '::', dst: group, hopLimit: 1, inner: { kind: 'udp', src: source ?? '::', dst: group, ttl: 1, srcPort: 0, dstPort: 0 } }) === 'permit';
    },
    aclPrefixes: (name) => (this.acls6.get(name)?.entries ?? []).flatMap((e) => (e.action === 'permit' && e.dst?.prefix !== undefined ? [{ network: e.dst.address, prefix: e.dst.prefix }] : [])),
    emit: (i, p) => this.toGroup(i, p),
    route: (p) => this.sendIp(p),
    forward: (i, p) => {
      if (!this.permits6(realOf(i), 'out', toIpv6(p)!)) return;
      const q = this.qosOut(realOf(i), p);
      if (q) this.toGroup(i, q);
    },
    deliver: (i, p) => this.deliverGroup(i, p),
    schedule: (ms, label, run) => void this.schedule(ms, label, run),
    told: () => [],
    tell: () => undefined,
    msdpOn: () => false,
  }, true);

  /** `ipv6 multicast-routing`: PIM starts on every interface with IPv6. */
  setMulticast6(on: boolean): void {
    this.multicast6.enabled = on;
    this.ipv6.multicastRouting = on;
    if (!on) this.multicast6.clear();
    this.multicast6.update();
  }

  readonly msdp: Msdp = new Msdp({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    debug: (line) => this.debug.event('ip msdp', line),
    findIface: (name) => this.findIface(name),
    sourceFor: (peer) => this.lookup(peer)?.iface.ip?.address,
    owns: (ip) => this.ownsIp(ip),
    towards: (ip) => {
      const path = this.lookup(ip);
      if (!path) return undefined;
      const best = path.route.code === 'B' ? this.bgp?.best(`${path.route.network}/${path.route.prefix}`) : undefined;
      return { nextHop: path.route.code === 'C' ? undefined : path.arpTarget, advertiser: best?.from?.address, origin: best?.asPath[0] };
    },
    permits: (list, src, dst) => {
      const acl = this.acls.get(list);
      return acl === undefined || evaluateAcl(acl, { kind: 'udp', src, dst, ttl: 1, srcPort: 0, dstPort: 0 }) === 'permit';
    },
    local: () => this.multicast.ownSources,
    rp: (group) => this.multicast.rp(group),
    changed: () => void this.multicast.update(),
    open: (local, remote) => {
      const port = this.newPort();
      this.sendIp({ kind: 'tcp', ttl: 255, ...this.tcp.open(local, port, remote, MSDP_PORT) });
      return this.tcp.find(local, port, remote, MSDP_PORT)!;
    },
    retry: (t) => this.sendIp({ kind: 'tcp', ttl: 255, ...this.tcp.open(t.local, t.localPort, t.remote, MSDP_PORT) }),
    send: (t, msdp) => this.sendIp({ kind: 'tcp', ttl: 255, src: t.local, dst: t.remote, srcPort: t.localPort, dstPort: t.remotePort, flags: 'psh', msdp }),
    close: (t) => this.tcp.close(t),
  });

  // ---------------------------------------------------------------- policy routing, uRPF

  /** Whether a route map entry takes a packet (policy routing and NAT). */
  private packetMatches(e: RouteMapEntry, p: IpPacket, egress?: string): boolean {
    if (e.matchLength && (packetBytes(p) < e.matchLength[0] || packetBytes(p) > e.matchLength[1])) return false;
    if (e.matchInterfaces?.length && !(egress !== undefined && e.matchInterfaces.includes(egress))) return false;
    // As for access groups: a list that does not exist takes everything.
    return !e.matchAcls.length || e.matchAcls.some((a) => this.listTakes(a, p));
  }

  /** Whether an access list permits a packet; one that does not exist takes everything. */
  protected listTakes(name: string, p: IpPacket): boolean {
    return this.acls.has(name) ? evaluateAcl(this.acls.get(name)!, p) === 'permit' : true;
  }

  private entryFor(map: string, p: IpPacket, egress?: string): RouteMapEntry | undefined {
    const e = this.routeMaps.get(map)?.find((x) => this.packetMatches(x, p, egress));
    return e?.action === 'permit' ? e : undefined;
  }

  protected override policyRoute(ingress: Interface | undefined, p: IpPacket): { p: IpPacket; path?: Resolved } {
    const name = ingress ? ingress.policyMap : this.localPolicy;
    if (name === undefined || p.dst.includes(':')) return { p };
    const e = this.entryFor(name, p);
    const about = `IP: s=${p.src} (${ingress ? ingress.name : 'local'}), d=${p.dst}, len ${packetBytes(p)}`;
    if (!e) {
      this.debug.event('ip policy', `${about}, policy rejected -- normal forwarding`);
      return { p };
    }
    e.hits ??= { packets: 0, bytes: 0 };
    e.hits.packets++;
    e.hits.bytes += packetBytes(p);
    const { dscp, precedence } = e.set;
    const mark = dscp ?? (precedence === undefined ? undefined : precedence << 3);
    const q = mark === undefined ? p : { ...p, dscp: mark };
    const path = this.policyPath(e.set, p.dst);
    this.debug.event('ip policy', `${about}, policy match${path ? `\nIP: route map ${name}, item ${e.seq}, permit\n${about}, policy routed\nIP: ${ingress?.name ?? 'local'} to ${path.iface.name} ${path.arpTarget}` : ''}`);
    return { p: q, path };
  }

  /** Where the `set` lines of policy routing send a packet; undefined leaves it to the routing table. */
  private policyPath(set: RouteMapEntry['set'], dst: Ipv4Address): Resolved | undefined {
    const near = (ip: Ipv4Address): Resolved | undefined => {
      const way = this.lookup(ip);
      return way?.route.code === 'C' ? { ...way, arpTarget: ip } : undefined;
    };
    const via = (name: string): Resolved | undefined => {
      const i = this.findIface(name);
      return i?.isUp ? { route: { code: 'S', network: dst, prefix: 32, ad: 0, metric: 0, iface: i }, iface: i, arpTarget: dst } : undefined;
    };
    for (const t of set.tracked ?? []) if (this.tracking.isUp(t.track) && near(t.ip)) return near(t.ip);
    for (const h of [...(set.nextHop ? [set.nextHop] : []), ...(set.moreHops ?? [])]) if (near(h) && (!set.verify || this.arpTable.has(h))) return near(h);
    const far = set.recursive === undefined ? undefined : this.lookup(set.recursive);
    if (far && far.route.prefix > 0) return far.route.code === 'C' ? { ...far, arpTarget: set.recursive! } : far;
    for (const n of set.interfaces ?? []) if (via(n)) return via(n);
    if (set.vrf !== undefined) return (set.vrf === 'global' ? this : this.vrfs.get(set.vrf))?.lookup(dst);
    const known = this.lookup(dst);
    if (known && known.route.prefix > 0) return undefined;
    for (const h of set.defaultNextHops ?? []) if (near(h)) return near(h);
    return set.defaultInterface === undefined ? undefined : via(set.defaultInterface);
  }

  /** `ip verify unicast source reachable-via`: the source must be reachable, with `rx` out of this very interface. */
  protected override sourceVerified(iface: Interface, p: IpPacket): boolean {
    const rpf = iface.rpf;
    if (!rpf || p.src === '0.0.0.0' || p.dst === LIMITED_BROADCAST) return true;
    const table = this.routingTable().filter((r) => networkAddress(p.src, r.prefix) === r.network);
    const longest = Math.max(-1, ...table.map((r) => r.prefix));
    const best = table.filter((r) => r.prefix === longest && !r.discard);
    const ways = best.map((r) => r.iface ?? (r.nextHop ? this.lookup(r.nextHop)?.iface : undefined));
    if ((longest > 0 || (longest === 0 && rpf.allowDefault)) && (rpf.mode === 'any' ? ways.length > 0 : ways.includes(iface))) return true;
    const acl = rpf.acl === undefined ? undefined : this.acls.get(rpf.acl);
    if (acl && evaluateAcl(acl, p, (e, q) => this.logAcl(acl, e, q)) === 'permit') return true;
    rpf.drops++;
    return false;
  }

  // ---------------------------------------------------------------- NAT

  readonly nat: Nat = new Nat({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    mapPermits: (map, p, egress) => (this.routeMaps.has(map) ? this.entryFor(map, p, egress) !== undefined : undefined),
    interfaceAddress: (name) => this.findIface(name)?.ip?.address,
    now: () => this.now,
  });

  protected override natInbound(iface: Interface, p: IpPacket): IpPacket {
    if (iface.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.inbound(p);
    if (out.dst !== p.dst) this.debug.event('ip nat', `NAT*: s=${p.src}, d=${p.dst}->${out.dst} [0]`);
    return out;
  }

  protected override natOutbound(ingress: Interface, egress: Interface, p: IpPacket): IpPacket | undefined {
    if (ingress.nat !== 'inside' || egress.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.outbound(p, egress.name);
    if (out && out.src !== p.src) this.debug.event('ip nat', `NAT*: s=${p.src}->${out.src}, d=${p.dst} [0]`);
    return out;
  }

  /** Answer ARP on the outside for NAT global addresses (static and pool), as IOS does. */
  protected override answersArpFor(iface: Interface, ip: Ipv4Address): boolean {
    if (iface.nat !== 'outside' || !iface.ip || !sameSubnet(ip, iface.ip.address, iface.ip.prefix)) return false;
    return this.nat.globals().includes(ip) && !this.ownsIp(ip);
  }

  /** Class maps, policy maps and service policies. */
  readonly qos = new Qos({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    now: () => this.now,
  });

  // ---------------------------------------------------------------- watching: BFD, NetFlow and the control plane policy

  /** `ip route static bfd <interface> <next hop>`. */
  readonly staticBfd: StaticBfd[] = [];
  readonly bfd: Bfd = new Bfd({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    wanted: () => [
      ...[...this.ospf.values()].flatMap((p) => p.bfdPeers().map((x) => ({ ...x, client: 'OSPF' as const }))),
      ...[...this.eigrp.values()].flatMap((p) => p.bfdPeers().map((x) => ({ ...x, client: 'EIGRP' as const }))),
      ...[...(this.bgp?.neighbors.values() ?? [])].filter((n) => n.fallOver === 'bfd' && n.state === 'Established').flatMap((n) => {
        const way = this.lookup(n.address);
        return way && way.arpTarget === n.address ? [{ iface: way.iface, address: n.address, client: 'BGP' as const }] : [];
      }),
      ...this.staticBfd.flatMap((x) => {
        const iface = this.findIface(x.iface);
        return iface ? [{ iface, address: x.address, client: 'STATIC' as const }] : [];
      }),
    ],
    send: (iface, to, bfd) => {
      const p: IpPacket = { kind: 'udp', src: iface.ip!.address, dst: to, ttl: 255, srcPort: 49152, dstPort: 3784, bfd };
      this.sendIp(p);
    },
    lost: (iface, address, clients) => {
      if (clients.has('OSPF')) for (const p of this.ospf.values()) p.bfdDown(iface, address);
      if (clients.has('EIGRP')) for (const p of this.eigrp.values()) p.bfdDown(iface, address);
      if (clients.has('BGP')) this.bgp?.bfdDown(address);
    },
  });

  readonly netflow: Netflow = new Netflow({
    now: () => this.now,
    export: (to, port, source, flows, version) => {
      const from = source === undefined ? undefined : this.findIface(source)?.ip?.address;
      return this.originate(to, (src) => ({ kind: 'udp', src: from ?? src, dst: to, ttl: 255, srcPort: 51000, dstPort: port, netflow: { version, flows } }));
    },
  });

  private flowSeen(iface: Interface, dir: 'input' | 'output', p: IpPacket): void {
    const f = iface.netflow;
    if (!f || p.flow !== undefined) return;
    const names = [...((dir === 'input' ? f.ingress : f.egress) ? [CLASSIC] : []), ...(f[dir] ?? [])];
    if (!names.length) return;
    const out = dir === 'output' ? iface.name : this.ownsIp(p.dst) ? 'Local' : (this.lookup(p.dst)?.iface.name ?? 'Null');
    for (const n of names) this.netflow.count(n, p, dir === 'input' ? iface.name : 'Null', out, packetBytes(p), dir);
  }

  /** `control-plane` with `service-policy input|output <name>`. */
  readonly controlPlane = { name: 'Control Plane', servicePolicy: {} } as Pick<Interface, 'name' | 'servicePolicy'> as Interface;

  protected override staticAlive(iface: string, nextHop: Ipv4Address): boolean {
    if (!this.staticBfd.length) return true;
    const i = this.findIface(iface);
    return !this.staticBfd.some((x) => x.address === nextHop && x.iface === i?.name) || this.bfd.sessions.get(`${i!.name}|${nextHop}`)?.state === 'Up';
  }

  protected override polices(p: IpPacket): boolean {
    return this.controlPlane.servicePolicy?.input === undefined || this.ownsIp(p.src) || this.qos.apply(this.controlPlane, 'input', p) !== undefined;
  }

  protected override qosIn(iface: Interface, p: IpPacket): IpPacket | undefined {
    if (iface.netflow) this.flowSeen(iface, 'input', p);
    return this.qos.apply(iface, 'input', p);
  }

  protected override qosOut(iface: Interface, p: IpPacket, from?: Interface): IpPacket | undefined {
    if (iface.netflow) this.flowSeen(iface, 'output', p);
    return this.qos.apply(iface, 'output', p, from);
  }

  protected override handleGroup(iface: Interface, p: IpPacket): void {
    if (p.kind === 'pim') return this.multicast.receive(iface, p.src, p.pim);
    if (p.kind === 'igmp') this.multicast.igmp(iface, p.src, p.igmp);
    if (p.kind === 'udp' && p.autorp) return this.multicast.receiveAutoRp(iface, p);
    if (p.kind === 'igmp' || isLinkGroup(p.dst)) return super.handleGroup(iface, p);
    const q = this.qosIn(iface, p);
    if (q) this.multicast.data(iface, q);
  }

  protected override handleGroup6(iface: Interface, p: IpPacket): boolean {
    const i = this.side6(iface);
    if (p.kind === 'pim') {
      this.multicast6.receive(i, p.src, p.pim);
      return true;
    }
    if (p.kind === 'igmp') this.multicast6.igmp(i, p.src, p.igmp);
    if (p.kind === 'igmp' || isLinkGroup(p.dst)) return super.handleGroup6(iface, p);
    const q = this.qosIn(iface, p);
    if (q) this.multicast6.data(i, q);
    return true;
  }

  protected override originateGroup6(build: (src: string) => IpPacket): boolean {
    const links = this.multicast6.links;
    if (!links.length) return super.originateGroup6(build);
    for (const i of links) {
      const p = build(this.ipv6.sourceFor(realOf(i), '2000::'));
      if (i.kind !== 'loopback') this.toGroup(i, p);
      this.multicast6.data(i, p);
    }
    return true;
  }

  protected override handlePim(p: PimPacket): void {
    (p.dst.includes(':') ? this.multicast6 : this.multicast).unicast(p.src, p.dst, p.pim);
  }

  /** A router sends to a group out of every interface that runs PIM, and forwards it like a stream from there. */
  protected override originateGroup(build: (src: Ipv4Address) => IpPacket): boolean {
    const links = this.multicast.links;
    if (!links.length) return super.originateGroup(build);
    for (const i of links) {
      const p = build(i.ip!.address);
      if (i.kind !== 'loopback') this.toGroup(i, p);
      this.multicast.data(i, p);
    }
    return true;
  }

  // ---------------------------------------------------------------- MPLS

  readonly mpls: Mpls = new Mpls({
    interfaces: this.ownView,
    now: () => this.now,
    log: (line) => void this.log.push(line),
    table: () => this.routingTable(),
    lookup: (ip) => this.lookup(ip),
    owns: (ip) => this.ownsIp(ip),
    findIface: (name) => this.findIface(name),
    hello: (i, ldp) => this.transmitL3(i, HSRP_V1_MAC, { kind: 'udp', src: i.ip!.address, dst: LDP_GROUP, ttl: 1, srcPort: LDP_PORT, dstPort: LDP_PORT, ldp }),
    open: (local, remote) => {
      const port = this.newPort();
      this.sendIp({ kind: 'tcp', ttl: 255, ...this.tcp.open(local, port, remote, LDP_PORT) });
      return this.tcp.find(local, port, remote, LDP_PORT)!;
    },
    retry: (t) => this.sendIp({ kind: 'tcp', ttl: 255, ...this.tcp.open(t.local, t.localPort, t.remote, LDP_PORT) }),
    send: (t: Tcb, ldp: LdpMessage) => this.sendIp({ kind: 'tcp', ttl: 255, src: t.local, dst: t.remote, srcPort: t.localPort, dstPort: t.remotePort, flags: 'psh', ldp }),
    close: (t) => this.tcp.close(t),
  });

  protected override transmitIp(iface: Interface, mac: MacAddress, p: IpPacket, path: Resolved): void {
    // LDP itself, and whatever stays on the link, goes without a label.
    const stack = this.mpls.active && !(p.kind === 'tcp' && p.ldp) ? this.mpls.impose(path, p.ttl) : [];
    if (stack?.length) return this.sendLabelled(iface, mac, p, stack);
    super.transmitIp(iface, mac, p, path);
  }

  private sendLabelled(iface: Interface, mac: MacAddress, p: IpPacket | Ipv6Packet, mpls: MplsLabel[]): void {
    const vlan = iface.kind === 'subinterface' && !iface.encapNative ? { vlan: iface.encapVlan } : {};
    this.send(iface.kind === 'subinterface' ? iface.parent! : iface, { src: iface.mac, dst: mac, ...vlan, mpls, payload: p });
  }

  /** Sends a packet along a path with these labels under the one the next hop wants; without that label it is lost. */
  private sendOn(path: Resolved, p: IpPacket | Ipv6Packet, below: MplsLabel[]): void {
    const stack = this.mpls.impose(path, below[0]?.ttl ?? ('ttl' in p ? p.ttl : p.hopLimit), below);
    if (!stack) {
      const { network, prefix } = path.route;
      return packetFate.drop(this, path.iface, p, () => `MPLS: ${path.iface.mpls ? `the next hop ${path.arpTarget} gave no label for ${network}/${prefix} (no LDP session with it, or it does not know that prefix)` : `the way to ${network}/${prefix} leaves by an interface without "mpls ip"`}, and a packet with a VPN label cannot go on without one`);
    }
    const go = (mac: MacAddress) => (stack.length ? this.sendLabelled(path.iface, mac, p, stack) : this.transmitL3(path.iface, mac, p));
    const known = this.arpEntry(path.arpTarget);
    if (known && known.iface === path.iface) return go(known.mac);
    this.askArp(path.iface, path.arpTarget, go);
  }

  /** A packet from a VRF for a site behind another provider edge router. */
  sendVpn(p: IpPacket | Ipv6Packet, { pe, label }: { pe: Ipv4Address; label: number }): void {
    const path = this.lookup(pe);
    if (path) this.sendOn(path, p, [{ label, ttl: 'ttl' in p ? p.ttl : p.hopLimit }]);
    else packetFate.drop(this, undefined, p, `MPLS VPN: no route to the BGP next hop ${pe}`);
  }

  private receiveMpls(iface: Interface, frame: Frame): void {
    const [top, ...rest] = frame.mpls!;
    const p = frame.payload;
    if (!top || frame.dst !== iface.mac) return;
    if (!this.mpls.enabled || !iface.mpls) return packetFate.drop(this, iface, p, 'a packet with an MPLS label arrives on an interface without "mpls ip"');
    if (isIpv6Packet(p)) return this.receiveMpls6(iface, p, top, rest);
    if (!isIpPacket(p)) return;
    this.mpls.count(top.label, packetBytes(p));
    const ttl = top.ttl - 1;
    const vrf = this.vpnLabel(top.label);
    if (ttl <= 0) {
      // The answer follows the labels to the end of the path, and comes back from there.
      // At the end of a VPN the customer sees the address on its own side.
      const from = (vrf ? (vrf.lookup(p.dst)?.iface ?? vrf.ipInterfaces()[0]) : iface)?.ip?.address;
      const err = from && this.timeExceeded(p, from);
      if (!err) return;
      const path = this.mpls.routeOf(top.label);
      if (path && rest.length) return this.sendOn(path, err, rest.map((l) => ({ ...l, ttl: 255 })));
      if (vrf) return vrf.fromCore({ ...err, ttl: 255 });
      return this.sendIp(err);
    }
    if (vrf) return vrf.fromCore({ ...p, ttl: ttl + 1 });
    const path = this.mpls.routeOf(top.label);
    if (!path) return packetFate.drop(this, iface, p, `MPLS: no route any more behind label ${top.label}`);
    if (rest.length) return this.sendOn(path, p, [{ ...rest[0]!, ttl: Math.min(ttl, rest[0]!.ttl) }, ...rest.slice(1)]);
    this.output({ ...p, ttl }, path, false);
  }

  /** IPv6 of a VPN: the provider's own routers only see the labels, and need no IPv6 themselves (6VPE). */
  private receiveMpls6(iface: Interface, p: Ipv6Packet, top: MplsLabel, rest: MplsLabel[]): void {
    this.mpls.count(top.label, packetBytes(toIp(p)));
    const ttl = top.ttl - 1;
    const vrf = this.vpnLabel(top.label);
    const path = this.mpls.routeOf(top.label);
    if (vrf && ttl > 0) return vrf.ipv6.fromCore({ ...p, hopLimit: ttl + 1 });
    if (ttl <= 0) {
      if (p.kind !== 'icmpv6' || p.type !== 'echo-request') return;
      // A router in the middle has only an IPv4 address to answer from.
      const own = vrf ? vrf.ipv6.activeInterfaces().flatMap((i) => vrf.ipv6.globals(i))[0]?.address : iface.ip && `::ffff:${iface.ip.address}`;
      if (!own) return;
      const err: Ipv6Packet = { kind: 'icmpv6', type: 'time-exceeded', src: own, dst: p.src, hopLimit: 255, id: p.id, seq: p.seq, original: p };
      if (vrf) return vrf.ipv6.fromCore(err);
      if (path && rest.length) this.sendOn(path, err, rest.map((l) => ({ ...l, ttl: 255 })));
      return;
    }
    if (path && rest.length) this.sendOn(path, p, [{ ...rest[0]!, ttl: Math.min(ttl, rest[0]!.ttl) }, ...rest.slice(1)]);
  }

  protected timeExceeded(p: IpPacket, src: Ipv4Address): IpPacket | undefined {
    if (p.kind !== 'icmp' && p.kind !== 'udp' && p.kind !== 'tcp') return undefined;
    if (p.kind === 'udp' || (p.kind === 'icmp' && p.type !== 'echo-request' && p.type !== 'echo-reply')) return undefined;
    const [id, seq] = p.kind === 'icmp' ? [p.id, p.seq] : [0, 0];
    return { kind: 'icmp', type: 'time-exceeded', src, dst: p.src, ttl: 255, id, seq, original: p };
  }

  /** The VRF a label of ours stands for. */
  private vpnLabel(label: number): Vrf | undefined {
    const key = this.mpls.keyOf(label);
    return key?.startsWith('vrf ') ? this.vrfs.get(key.slice(4, key.lastIndexOf(' '))) : undefined;
  }

  /** Lets a VRF use the ports of the box. */
  transmitFor(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac?: MacAddress): void {
    this.transmitL3(iface, dstMac, payload, srcMac);
  }

  sendFor(out: Interface, frame: Frame): void {
    this.send(out, frame);
  }

  // ---------------------------------------------------------------- control plane rounds

  /** True on the standby unit of a firewall pair, and on a switch without `ip routing`: no routing protocol speaks. */
  protected get routingSuspended(): boolean {
    return false;
  }

  /** Puts the typed-in ARP entries in the table, each on the interface whose subnet it is in. */
  syncStaticArps(): void {
    const { staticArps } = this.extras;
    for (const [ip, e] of this.arpTable) if (e.static && !staticArps.has(ip)) this.arpTable.delete(ip);
    for (const [ip, mac] of staticArps) {
      const iface = this.ipInterfaces().find((i) => i.isUp && sameSubnet(ip, i.ip!.address, i.ip!.prefix));
      if (iface) this.arpTable.set(ip, { mac, iface, learnedAt: this.now, static: true });
      else this.arpTable.delete(ip);
    }
  }

  override tick(): void {
    super.tick();
    this.syncStaticArps();
    this.tickServices();
    this.tracking.tick();
    this.bfd.tick();
    this.hsrp.tick();
    this.vrrp.tick();
    this.glbp.tick();
    if (!this.routingSuspended) this.tickRouting();
    for (const [iface, client] of this.dhcpClients) {
      if (!iface.isUp) this.dhcpWasDown.add(iface);
      else if (this.dhcpWasDown.delete(iface) && client.state !== 'bound') client.start();
    }
    for (const v of this.vrfs.values()) v.tick();
  }

  private tickRouting(): void {
    for (const p of [...this.ospf.values(), ...(this.routesIpv6 ? this.ospf6.values() : [])]) p.tick();
    for (const p of [...(this.rip ? [this.rip] : []), ...this.rip6.values()]) p.tick();
    for (const p of [...this.eigrp.values(), ...this.eigrp6.values()]) p.tick();
    for (const p of this.isis.values()) p.tick();
    this.mpls.tick();
    this.bgp?.tick();
    this.multicast.tick();
    if (this.multicast6.enabled) this.multicast6.tick();
    if (this.msdp.active) this.msdp.tick();
    for (const i of this.ownInterfaces) if (i.igmp?.joins) this.igmp.announce(i);
  }

  override settle(): boolean {
    let changed = this.settleServices();
    for (const v of this.vrfs.values()) changed = v.settle() || changed;
    changed = this.tracking.settle() || changed;
    changed = this.bfd.settle() || changed;
    changed = this.hsrp.settle() || changed;
    changed = this.vrrp.settle() || changed;
    changed = this.glbp.settle() || changed;
    if (this.routingSuspended) return changed;
    for (const p of [...this.ospf.values(), ...(this.routesIpv6 ? this.ospf6.values() : [])]) changed = p.settle() || changed;
    for (const p of [...(this.rip ? [this.rip] : []), ...this.rip6.values()]) changed = p.settle() || changed;
    for (const p of [...this.eigrp.values(), ...this.eigrp6.values()]) changed = p.settle() || changed;
    for (const p of this.isis.values()) changed = p.settle() || changed;
    changed = this.mpls.settle() || changed;
    changed = this.bgp?.settle() || changed;
    changed = this.multicast.settle() || changed;
    if (this.multicast6.enabled || this.multicast6.neighbors.size) changed = this.multicast6.settle() || changed;
    if (!changed) this.traceRoutes();
    return changed;
  }

  override setDebug(flags: DebugFlag[], on: boolean): void {
    super.setDebug(flags, on);
    this.traceRoutes();
  }

  /** The routing table when `debug ip routing` last looked at it. */
  private tracedRoutes?: Map<string, string>;

  /** `debug ip routing`: what came into the table and what left it since the network last came to rest. */
  traceRoutes(): void {
    if (!this.debug.flags.has('ip routing')) return void (this.tracedRoutes = undefined);
    const words: Partial<Record<Route['code'], string>> = { C: 'connected', S: 'static', R: 'rip', D: 'eigrp', O: 'ospf', B: 'bgp', I: 'isis' };
    const table = new Map<string, string>(this.routingTable().map((r) => {
      const text = `${r.network}/${r.prefix} via ${r.nextHop ?? '0.0.0.0'}${r.nextHop || !r.iface ? '' : `, ${r.iface.name}`}, ${words[r.code] ?? r.code} metric [${r.ad}/${r.metric}]`;
      return [`${r.code} ${text}`, text];
    }));
    const before = this.tracedRoutes;
    this.tracedRoutes = table;
    if (!before) return;
    for (const [key, text] of before) if (!table.has(key)) this.debug.event('ip routing', `RT: del ${text}`);
    for (const [key, text] of table) if (!before.has(key)) this.debug.event('ip routing', `RT: add ${text}`);
  }

  // ---------------------------------------------------------------- first hop redundancy: HSRP, VRRP and GLBP

  protected override handleUdpControl(iface: Interface, p: UdpPacket): boolean {
    if (p.sla) {
      if (p.sla.reply) this.resolveWaiter(`sla:${p.sla.id}:${p.sla.seq}`, p);
      else if (this.slaResponder) this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 255, srcPort: p.dstPort, dstPort: p.srcPort, sla: { ...p.sla, reply: true } });
      else return false;
      return true;
    }
    if (p.bfd) {
      this.bfd.receive(iface, p.src, p.bfd);
      return true;
    }
    if (p.hsrp && p.dstPort === 1985) {
      this.hsrp.receive(iface, p.hsrp, p.src);
      return true;
    }
    if (p.rip && p.dstPort === RIP_PORT) {
      this.rip?.receive(iface, p.src, p.rip);
      return true;
    }
    if (p.ldp && p.dstPort === LDP_PORT) {
      this.mpls.heardHello(iface, p.src, p.ldp);
      return true;
    }
    if (p.glbp && p.dstPort === 3222) {
      this.glbp.receive(iface, p.glbp, p.src);
      return true;
    }
    return false;
  }

  protected override handleVrrp(iface: Interface, p: IpPacket): void {
    if (p.kind === 'vrrp') this.vrrp.receive(iface, p.vrrp, p.src);
  }

  protected override acceptsMac(mac: MacAddress, iface: Interface): boolean {
    const at = this.contextOf(iface);
    if (at !== this) return at.acceptsMac(mac, iface);
    return this.hsrp.ownsMac(iface, mac) || this.vrrp.ownsMac(iface, mac) || this.glbp.ownsMac(iface, mac);
  }

  protected override virtualMacFor(iface: Interface, ip: Ipv4Address, requester?: MacAddress): MacAddress | undefined {
    return this.hsrp.activeMacFor(iface, ip) ?? this.vrrp.activeMacFor(iface, ip) ?? this.glbp.activeMacFor(iface, ip, requester);
  }

  protected override ownsVirtualIp(ip: Ipv4Address): boolean {
    return this.hsrp.ownsVip(ip) || this.vrrp.ownsVip(ip) || this.glbp.ownsVip(ip);
  }

  /** What RIP, EIGRP and BGP share (the clock, the table, the routes other sources offer), plus what `extra` adds. */
  protected routingHost<T extends object>(extra: T, six = false): RoutingHost & T {
    const now = () => this.now;
    const mine = () => this.routedInterfaces(six);
    const host: RoutingHost = {
      get interfaces() {
        return mine();
      },
      log: this.log,
      get clock() {
        return now();
      },
      table: () => (six ? this.ipv6.routingTable() : this.routingTable()),
      offered: (sources) => this.offered(sources, six),
      permits: (f, network, prefix, facts) => this.listPermits(f, network, prefix, facts),
      keyChain: (name, use = 'accept') => usableKeys(name, this.keyChains.get(name), this.keyLives, use, this.ntp.time),
      report: (key, message) => {
        if (this.reportedOnce.has(key)) return;
        this.reportedOnce.add(key);
        this.log.push(message);
      },
      debug: (flag, line) => this.debug.event(flag, line),
    };
    return Object.defineProperties(extra, Object.getOwnPropertyDescriptors(host)) as RoutingHost & T;
  }

  /** What the routing protocols run on: our interfaces, or their IPv6 side. */
  protected routedInterfaces(six: boolean): Interface[] {
    return six ? this.ownInterfaces.map((i) => ipv6View(this.ipv6, i)) : this.ownInterfaces;
  }

  /** Multicasts a routing protocol packet over IPv6 from the link-local address, or sends it to one neighbor. */
  private send6(iface: Interface, group: string, p: IpPacket, to?: { ip: string; mac: MacAddress }): void {
    this.transmitL3(iface.real!, to?.mac ?? ipv6MulticastMac(group), toIpv6(p)!);
  }

  rip6Process(name: string): RipProcess {
    let p = this.rip6.get(name);
    if (!p) {
      p = new RipProcess(this.routingHost({
        sendRip: (iface: Interface, rip: RipMessage) => this.send6(iface, RIP6_GROUP, { kind: 'udp', src: iface.ip!.address, dst: RIP6_GROUP, ttl: 255, srcPort: RIP6_PORT, dstPort: RIP6_PORT, rip }),
      }, true), name);
      this.rip6.set(name, p);
    }
    return p;
  }

  eigrp6Process(as: number): EigrpProcess {
    let p = this.eigrp6.get(as);
    if (!p) {
      p = new EigrpProcess(as, this.routingHost({
        sendEigrp: (iface: Interface, eigrp: EigrpMessage, to?: { ip: string; mac: MacAddress }) => this.send6(iface, EIGRP6_GROUP, { kind: 'eigrp', src: iface.ip!.address, dst: to?.ip ?? EIGRP6_GROUP, ttl: 1, eigrp }, to),
      }, true), true);
      this.eigrp6.set(as, p);
    }
    return p;
  }

  ospf6Process(pid: number): OspfProcess {
    let p = this.ospf6.get(pid);
    if (!p) {
      p = new OspfProcess(pid, this.routingHost({
        sendOspf: (iface: Interface, ospf: OspfMessage, to?: { ip: string; mac: MacAddress; routed?: boolean }) => {
          if (!to?.routed) return this.send6(iface, OSPF6_GROUP, { kind: 'ospf', src: iface.ip!.address, dst: to?.ip ?? OSPF6_GROUP, ttl: 1, ospf }, to);
          const src = this.ipv6.globals(iface.real!)[0]?.address;
          if (src) this.sendIp({ kind: 'ospf', src, dst: to.ip, ttl: 64, ospf });
        },
        hasNonOspfDefault: () => this.ipv6.routingTable().some((r) => r.prefix === 0 && r.code !== 'O'),
      }, true), true);
      this.ospf6.set(pid, p);
    }
    return p;
  }

  protected override dynamicIpv6Routes(): Route[] {
    if (this.routingSuspended) return [];
    return [...[...this.ospf6.values()].flatMap((p) => p.routes), ...[...this.rip6.values()].flatMap((p) => p.routes), ...[...this.eigrp6.values()].flatMap((p) => p.routes), ...[...this.isis.values()].flatMap((p) => p.routes6), ...(this.bgp?.family('ipv6')?.routes ?? [])];
  }

  protected override ipv6Groups(iface: Interface): string[] {
    const v = ipv6View(this.ipv6, iface);
    return [
      ...super.ipv6Groups(iface),
      ...([...this.ospf6.values()].some((p) => p.ifaces.get(v)?.passive === false) ? [OSPF6_GROUP] : []),
      ...([...this.rip6.values()].some((p) => p.enabled(v)) ? [RIP6_GROUP] : []),
      ...([...this.eigrp6.values()].some((p) => p.enabled(v)) ? [EIGRP6_GROUP] : []),
    ];
  }

  protected override handleIpv6Control(iface: Interface, p: IpPacket, frame: Frame): boolean {
    const v = ipv6View(this.ipv6, iface);
    if (p.kind === 'ospf') for (const proc of this.ospf6.values()) proc.receive(v, p, frame.src);
    else if (p.kind === 'eigrp') for (const proc of this.eigrp6.values()) proc.receive(v, p.src, frame.src, p.eigrp);
    else if (p.kind === 'udp' && p.rip && p.dstPort === RIP6_PORT) for (const proc of this.rip6.values()) proc.receive(v, p.src, p.rip);
    else return false;
    return true;
  }

  ripProcess(): RipProcess {
    return (this.rip ??= new RipProcess(this.routingHost({
      sendRip: (iface: Interface, rip: RipMessage, to?: Ipv4Address) => {
        if (to) return this.sendIp({ kind: 'udp', src: iface.ip!.address, dst: to, ttl: 2, srcPort: RIP_PORT, dstPort: RIP_PORT, rip });
        const v2 = rip.version === 2;
        this.transmitL3(iface, v2 ? RIP_MAC : BROADCAST_MAC, { kind: 'udp', src: iface.ip!.address, dst: v2 ? RIP_GROUP : LIMITED_BROADCAST, ttl: 2, srcPort: RIP_PORT, dstPort: RIP_PORT, rip });
      },
    })));
  }

  eigrpProcess(as: number): EigrpProcess {
    let p = this.eigrp.get(as);
    if (!p) {
      p = new EigrpProcess(as, this.routingHost({
        sendEigrp: (iface: Interface, eigrp: EigrpMessage, to?: { ip: Ipv4Address; mac: MacAddress }) =>
          to?.mac === '' ? this.sendIp({ kind: 'eigrp', src: iface.ip!.address, dst: to.ip, ttl: 2, eigrp }) : this.transmitL3(iface, to?.mac ?? EIGRP_MAC, { kind: 'eigrp', src: iface.ip!.address, dst: to?.ip ?? EIGRP_GROUP, ttl: 2, eigrp }),
      }));
      this.eigrp.set(as, p);
    }
    return p;
  }

  isisProcess(tag: string): IsisProcess {
    let p = this.isis.get(tag);
    if (!p) {
      p = new IsisProcess(this.routingHost({
        sendIsis: (iface: Interface, mac: MacAddress, isis: IsisPdu) => this.transmitL3(iface, mac, { kind: 'isis', isis }),
        hostname: () => this.hostname,
        six: (iface: Interface) => (this.routesIpv6 && this.ipv6.enabled(iface) ? { linkLocal: this.ipv6.linkLocal(iface), nets: this.ipv6.globals(iface) } : undefined),
        offered6: (sources: Iterable<Redistribution>) => this.offered(sources, true),
        leaks: ({ list, map }: { list?: string; map?: string }, network: string, prefix: number) => {
          if (list !== undefined) return this.standardAclPermits(list, network) ?? true;
          return map === undefined || this.routeMaps.get(map)?.find((e) => this.routeMapMatches(e, network, prefix))?.action === 'permit';
        },
      }), tag);
      this.isis.set(tag, p);
    }
    return p;
  }

  bgpProcess(as: number): BgpProcess {
    const syn = (local: Ipv4Address, port: number, remote: Ipv4Address, ttl: number) => this.sendIp({ kind: 'tcp', ttl, ...this.tcp.open(local, port, remote, BGP_PORT) });
    return (this.bgp ??= new BgpProcess(as, this.routingHost({
      findIface: (name: string) => this.findIface(name),
      six: { table: () => this.ipv6.routingTable(), offered: (sources: Iterable<Redistribution>) => this.offered(sources, true) },
      exports: (v6: boolean) => this.vpnRoutes(v6),
      imports: (v6: boolean) => this.importedRoutes(v6),
      addressOn: (i: Interface, peer: string) => (peer.includes(':') ? this.ipv6.globals(i)[0]?.address : i.ip?.address),
      pathTo: (ip: Ipv4Address) => {
        if (ip.includes(':')) {
          const table = this.ipv6.routingTable();
          const way = this.ipv6.lookup(ip, table);
          const route = way && table.filter((r) => networkAddress(ip, r.prefix) === r.network).sort((a, b) => b.prefix - a.prefix || a.ad - b.ad)[0];
          return route && { iface: way.iface, connected: route.code === 'C', metric: route.code === 'C' ? 0 : route.metric, code: route.code };
        }
        const path = this.lookup(ip);
        if (!path) return undefined;
        const { route } = path;
        return { iface: path.iface, connected: route.code === 'C', metric: route.code === 'C' ? 0 : route.metric, code: route.code };
      },
      open: (local: Ipv4Address, remote: Ipv4Address, ttl: number) => {
        const port = this.newPort();
        syn(local, port, remote, ttl);
        return this.tcp.find(local, port, remote, BGP_PORT)!;
      },
      retry: (t: Tcb, ttl: number) => syn(t.local, t.localPort, t.remote, ttl),
      send: (t: Tcb, bgp: BgpMessage, ttl: number) => this.sendIp({ kind: 'tcp', ttl, src: t.local, dst: t.remote, srcPort: t.localPort, dstPort: t.remotePort, flags: 'psh', bgp }),
      close: (t: Tcb) => this.tcp.close(t),
      routeMap: (name: string) => this.routeMaps.get(name),
      matches: (e: RouteMapEntry, network: Ipv4Address, prefix: number, facts?: RouteFacts) => this.routeMapMatches(e, network, prefix, facts),
      asPathPermits: (list: string, path: number[]) => asPathPermits(this.asPathLists.get(list), path),
      prefixPermits: (list: string, network: Ipv4Address, prefix: number) => !this.prefixLists.has(list) || prefixListPermits(this.prefixLists.get(list)!, network, prefix),
      aclPermits: (list: string, network: Ipv4Address) => this.standardAclPermits(list, network) ?? true,
      communityMatch: (list: string, one: string) => this.communityMatch(list, [one]),
    })));
  }

  /** Routes of this router's VRFs that BGP carries to other provider edge routers. */
  protected vpnRoutes(v6 = false): ReturnType<BgpHost['exports']> {
    return [...this.vrfs.values()].flatMap((v) => (v.rd === undefined || !v.exportTargets.size ? [] : v.exported(v6).map((p) => ({ network: p.network, prefix: p.prefix, rd: v.rd, label: this.mpls.labelFor(`vrf ${v.vrfName} ${p.network}/${p.prefix}`), routeTargets: [...v.exportTargets], med: p.med, asPath: p.asPath, origin: p.origin }))));
  }

  /** The routes a VRF takes in: from the other VRFs here, and from VPNv4, by route target. */
  vpnImports(v: Vrf, v6 = false): ReturnType<NonNullable<BgpHost['imports']>> {
    if (!v.importTargets.size) return [];
    const wanted = (targets: Iterable<string>) => [...targets].some((t) => v.importTargets.has(t));
    const near = [...this.vrfs.values()].filter((o) => o !== v && wanted(o.exportTargets)).flatMap((o) => o.exported(v6).flatMap((p) => {
      const r = (v6 ? o.ipv6.routingTable() : o.routingTable()).find((x) => x.network === p.network && x.prefix === p.prefix && x.code !== 'L');
      const at = r && (r.iface ? { iface: r.iface, nextHop: r.nextHop } : r.nextHop ? { iface: (v6 ? o.ipv6 : o).lookup(r.nextHop)?.iface, nextHop: r.nextHop } : undefined);
      return at?.iface ? [{ network: p.network, prefix: p.prefix, nextHop: at.nextHop ?? (v6 ? '::' : '0.0.0.0'), asPath: p.asPath, origin: p.origin, med: p.med, ebgp: true, way: { iface: at.iface, nextHop: at.nextHop } }] : [];
    }));
    const vpn = this.bgp?.family(v6 ? 'vpnv6' : 'vpnv4');
    const far = [...(vpn?.table.values() ?? [])].flatMap((ps): (BgpPath | undefined)[] => [ps[0]]).flatMap((p) => {
      if (!p || !p.rd || !wanted(p.routeTargets ?? []) || !vpn!.best(`${p.rd}:${p.network}/${p.prefix}`)?.from || p.label === undefined) return [];
      const iface = this.lookup(p.nextHop)?.iface;
      return iface ? [{ network: p.network, prefix: p.prefix, nextHop: p.nextHop, asPath: p.asPath, origin: p.origin, med: p.med, localPref: p.localPref, ebgp: false, way: { iface, vpn: { pe: p.nextHop, label: p.label } } }] : [];
    });
    return [...near, ...far];
  }

  /** In a VRF: what `vpnImports` found for it. */
  protected importedRoutes(_v6: boolean): ReturnType<NonNullable<BgpHost['imports']>> {
    return [];
  }

  /** A community list line matches a route that carries every community on it. */
  private communityMatch(list: string, communities: string[]): boolean {
    const hit = this.communityLists.get(list)?.find((l) => l.expanded ? new RegExp(l.values.join(' ').replace(/_/g, '(?:^|[ ,]|$)')).test(communities.join(' ')) : l.values.every((v) => v === 'internet' || communities.includes(v)));
    return hit?.action === 'permit';
  }

  /** Every kind of `match` line there is must agree; of the values on one kind, one is enough. */
  private routeMapMatches(e: RouteMapEntry, network: Ipv4Address, prefix: number, f: RouteFacts = {}): boolean {
    const any = <T>(want: T[] | undefined, ok: (v: T) => boolean) => !want?.length || want.some(ok);
    if (!any(e.matchCommunities, (l) => this.communityMatch(l, f.communities ?? []))) return false;
    if (!any(e.matchTags, (t) => t === (f.tag ?? 0)) || !any(e.matchMetrics, (m) => m === f.metric) || !any(e.matchInterfaces, (i) => i === f.iface)) return false;
    if (!any(e.matchNextHops, (l) => f.nextHop !== undefined && (this.standardAclPermits(l, f.nextHop) ?? prefixListPermits(this.prefixLists.get(l) ?? [], f.nextHop, 32)))) return false;
    if (!any(e.matchAsPaths, (l) => asPathPermits(this.asPathLists.get(l), f.asPath ?? []))) return false;
    if (!any(e.matchLocalPrefs, (l) => l === f.localPref) || !any(e.matchRouteTypes, (t) => f.types?.includes(t) ?? false)) return false;
    if (!e.matchAcls.length && !e.matchPrefixLists.length) return true;
    return e.matchAcls.some((a) => this.standardAclPermits(a, network) ?? true) || e.matchPrefixLists.some((l) => prefixListPermits(this.prefixLists.get(l) ?? [], network, prefix));
  }

  /** Whether any route in the table passes a route map, for `default-information originate route-map`. */
  private mapHits(name: string): boolean {
    const map = this.routeMaps.get(name);
    return !map || this.routingTable().some((x) => runRouteMap(map, (e) => this.routeMapMatches(e, x.network, x.prefix, this.factsOf(x))) !== undefined);
  }

  /** What a `distribute-list` says about a network. */
  private listPermits(f: DistributeList, network: Ipv4Address, prefix: number, facts: RouteFacts): boolean {
    if (f.kind === 'acl') return this.standardAclPermits(f.list, network) ?? true;
    if (f.kind === 'prefix') return !this.prefixLists.has(f.list) || prefixListPermits(this.prefixLists.get(f.list)!, network, prefix);
    const map = this.routeMaps.get(f.list);
    return !map || runRouteMap(map, (e) => this.routeMapMatches(e, network, prefix, facts)) !== undefined;
  }

  /** What route maps can ask about a route in the table. */
  private factsOf(r: Route): RouteFacts {
    const types: RouteType[] = r.code === 'O' || r.code === 'D' ? (r.external ? ['external', ...(r.metricType ? [`external type-${r.metricType}` as const] : [])] : ['internal']) : r.code === 'I' ? [`level-${r.level ?? 2}` as const] : r.code === 'B' ? [r.ad === this.bgp?.distance.external ? 'external' : 'internal'] : [];
    return { tag: r.tag, metric: r.metric, nextHop: r.nextHop, iface: (r.iface?.real ?? r.iface)?.name, types };
  }

  /** The routes `redistribute` lines take in: installed routes of that source, plus the networks it runs on. */
  private offered(sources: Iterable<Redistribution>, six = false): OfferedRoute[] {
    const list = [...sources];
    if (!list.length) return [];
    const table = six ? this.ipv6.routingTable() : this.routingTable();
    const [ospf, eigrp] = six ? [this.ospf6, this.eigrp6] : [this.ospf, this.eigrp];
    const connected = table.filter((r) => r.code === 'C');
    const routesOf = ({ protocol, id, name, includeConnected, levels, match }: Redistribution): Route[] => {
      const from = (code: Route['code'], enabled: (i: Interface) => boolean, pid?: number) => [...table.filter((r) => r.code === code && (pid === undefined || r.process === pid)), ...(six && !includeConnected ? [] : connected.filter((r) => enabled(six ? ipv6View(this.ipv6, r.iface!) : r.iface!)))];
      switch (protocol) {
        case 'connected':
          return connected;
        case 'static':
          return table.filter((r) => r.code === 'S');
        case 'rip':
          return from('R', (i) => (six ? this.rip6.get(name!) : this.rip)?.enabled(i) ?? false);
        case 'eigrp':
          return from('D', (i) => eigrp.get(id!)?.enabled(i) ?? false, id);
        case 'ospf':
          return from('O', (i) => ospf.get(id!)?.ifaces.has(i) ?? false, id).filter((r) => !match?.length || match.some((m) => (m === 'internal' ? !r.external : r.external === true && Number(m.at(-1)) === (r.metricType ?? 2) && m.startsWith('nssa') === (r.nssa === true))));
        case 'bgp':
          // Only external BGP routes leave BGP, or an iBGP mesh would feed itself through the IGP.
          return table.filter((r) => r.code === 'B' && r.process === id && (r.ad === (six ? this.bgp?.family('ipv6') : this.bgp)?.distance.external || r.vpn !== undefined));
        case 'isis':
          // Not the networks IS-IS itself runs on: those need `redistribute connected`, as on IOS.
          return table.filter((r) => r.code === 'I' && (r.level === undefined || (levels ?? [2]).includes(r.level)));
      }
    };
    const out: OfferedRoute[] = [];
    for (const source of list) {
      const seen = new Set<string>();
      for (const route of routesOf(source)) {
        const key = `${route.network}/${route.prefix}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const map = source.routeMap === undefined ? undefined : this.routeMaps.get(source.routeMap);
        const sets = map ? runRouteMap(map, (e) => this.routeMapMatches(e, route.network, route.prefix, this.factsOf(route))) : [];
        if (!sets) continue;
        const o: OfferedRoute = { route, source, metric: source.metric, metricType: source.metricType, tag: source.tag ?? route.tag };
        for (const set of sets) Object.assign(o, { metric: setMetric(set, o.metric ?? (set.metricStep ? route.metric : undefined)), metricType: set.metricType ?? o.metricType, tag: set.tag ?? o.tag });
        out.push(o);
      }
    }
    return out;
  }

  protected override handleEigrp(iface: Interface, p: EigrpPacket, frame: Frame): void {
    for (const proc of this.eigrp.values()) proc.receive(iface, p.src, frame.src, p.eigrp, p.dst !== EIGRP_GROUP);
  }

  /** BGP lives on TCP port 179, on either side of the connection. */
  protected override transportEvent(ev: TcpEvent, p: TcpPacket): void {
    if (ev.type !== 'none' && (ev.tcb.localPort === LDP_PORT || ev.tcb.remotePort === LDP_PORT)) {
      if (ev.type === 'open' || ev.type === 'accepted') this.mpls.connected(ev.tcb);
      else if (ev.type === 'data' && p.ldp) this.mpls.receive(ev.tcb, p.ldp);
      else if (ev.type !== 'data') this.mpls.disconnected(ev.tcb);
      return;
    }
    if (ev.type !== 'none' && (ev.tcb.localPort === MSDP_PORT || ev.tcb.remotePort === MSDP_PORT)) {
      if (ev.type === 'open' || ev.type === 'accepted') this.msdp.connected(ev.tcb);
      else if (ev.type === 'data' && p.msdp) this.msdp.receive(ev.tcb, p.msdp);
      else if (ev.type !== 'data') this.msdp.disconnected(ev.tcb);
      return;
    }
    if (ev.type === 'none' || !this.bgp || (ev.tcb.localPort !== BGP_PORT && ev.tcb.remotePort !== BGP_PORT) || !this.bgp.ttlAccepted(p.src, p.ttl)) return;
    if (ev.type === 'open' || ev.type === 'accepted') this.bgp.connected(ev.tcb);
    else if (ev.type === 'data' && p.bgp) this.bgp.receive(ev.tcb, p.bgp);
    else if (ev.type !== 'data') this.bgp.disconnected(ev.tcb);
  }

  ospfProcess(pid: number): OspfProcess {
    let p = this.ospf.get(pid);
    if (!p) {
      p = new OspfProcess(pid, this.routingHost({
        sendOspf: (iface: Interface, msg: OspfMessage, to?: { ip: Ipv4Address; mac: MacAddress; routed?: boolean }) => this.sendOspf(iface, msg, to),
        hasNonOspfDefault: () => this.routingTable().some((r) => r.prefix === 0 && r.code !== 'O'),
        mapHits: (name: string) => this.mapHits(name),
      }));
      this.ospf.set(pid, p);
    }
    return p;
  }

  private sendOspf(iface: Interface, ospf: OspfMessage, to?: { ip: Ipv4Address; mac: MacAddress; routed?: boolean }): void {
    if (!iface.ip) return;
    if (to?.routed) return this.sendIp({ kind: 'ospf', src: iface.ip.address, dst: to.ip, ttl: 255, ospf });
    const packet: IpPacket = { kind: 'ospf', src: iface.ip.address, dst: to?.ip ?? OSPF_ALL_ROUTERS, ttl: 1, ospf };
    this.transmitL3(iface, to?.mac ?? OSPF_ALL_ROUTERS_MAC, packet);
  }

  protected override acceptsMulticast(mac: MacAddress, iface: Interface): boolean {
    if (iface.pim && isGroupMac(mac)) return true;
    if (super.acceptsMulticast(mac, iface)) return true;
    if (mac === VRRP_MAC) return (iface.vrrp?.length ?? 0) > 0;
    if (mac === RIP_MAC) return this.rip?.enabled(iface) ?? false;
    if (mac === EIGRP_MAC) return [...this.eigrp.values()].some((p) => p.enabled(iface));
    const hsrp = (v: 1 | 2) => (iface.hsrp?.groups.length ?? 0) > 0 && iface.hsrp!.version === v;
    if (mac === HSRP_V1_MAC) return hsrp(1) || iface.mpls === true;
    if (mac === HSRP_V2_MAC) return hsrp(2) || (iface.glbp?.length ?? 0) > 0;
    if (mac !== OSPF_ALL_ROUTERS_MAC) return false;
    return [...this.ospf.values()].some((p) => {
      const oi = p.ifaces.get(iface);
      return oi !== undefined && !oi.passive;
    });
  }

  protected override handleOspf(iface: Interface, p: IpPacket, frame: Frame): void {
    if (p.kind !== 'ospf') return;
    for (const proc of this.ospf.values()) proc.receive(iface, p, frame.src);
  }

  protected override dynamicRoutes(): Route[] {
    if (this.routingSuspended) return [];
    return [...[...this.ospf.values()].flatMap((p) => p.routes), ...(this.rip?.routes ?? []), ...[...this.eigrp.values()].flatMap((p) => p.routes), ...[...this.isis.values()].flatMap((p) => p.routes), ...(this.bgp?.routes ?? [])];
  }

  // ---------------------------------------------------------------- ACLs and NAT

  protected override standardAclPermits(name: string, src: Ipv4Address): boolean | undefined {
    const acl = this.acls.get(name);
    return acl ? evaluateAcl(acl, { kind: 'udp', src, dst: '0.0.0.0', ttl: 255, srcPort: 0, dstPort: 161 }) === 'permit' : undefined;
  }

  protected override permits(iface: Interface, dir: 'in' | 'out', p: IpPacket): boolean {
    const name = iface.accessGroup?.[dir];
    const acl = name ? this.acls.get(name) : undefined;
    // An access-group pointing at an ACL that does not exist filters nothing.
    return !acl || evaluateAcl(acl, p, (e, packet) => this.logAcl(acl, e, packet, dir === 'in' ? iface.name : undefined)) === 'permit';
  }

  protected override aclDrop(iface: Interface, dir: 'in' | 'out', p: IpPacket): string {
    const name = iface.accessGroup?.[dir] ?? '';
    const acl = this.acls.get(name);
    const e = acl && matchingEntry(acl, p);
    return `ACL ${name} (${dir}) refuses it: ${acl && e ? `${e.seq} ${formatAclEntry(e, acl.type)}` : 'no line permits it, so the implicit deny at the end applies'}`;
  }

  protected override permits6(iface: Interface, dir: 'in' | 'out', p: Ipv6Packet): boolean {
    const name = iface.trafficFilter?.[dir];
    const acl = name ? this.acls6.get(name) : undefined;
    return !acl || evaluateAcl6(acl, p, (e, packet) => this.logAcl(acl, e, packet)) === 'permit';
  }

  /** ACL entries with `log`: the first packet of a flow at once, the rest as a count every five minutes. */
  private readonly aclFlows = new Map<string, { acl: Acl; entry: AclEntry; packet: IpPacket; count: number; at: number }>();

  private logAcl(acl: Acl, entry: AclEntry, packet: IpPacket, from?: string): void {
    // Source ports of a new connection differ each time; IOS keys on them too.
    const key = `${acl.name}|${entry.seq}|${packet.kind}|${packet.src}|${packet.dst}|${'dstPort' in packet ? `${packet.srcPort}>${packet.dstPort}` : ''}`;
    const flow = this.aclFlows.get(key);
    if (flow) return void flow.count++;
    if (this.aclFlows.size >= 500) this.aclFlows.delete(this.aclFlows.keys().next().value!);
    this.aclFlows.set(key, { acl, entry, packet, count: 0, at: this.now });
    this.log.push(aclLogLine(acl, entry, packet, 1, from));
  }

  protected reportAclFlows(): void {
    for (const [key, f] of this.aclFlows) {
      if (this.now - f.at < ACL_LOG_INTERVAL_MS) continue;
      if (f.count) this.log.push(aclLogLine(f.acl, f.entry, f.packet, f.count));
      if (!f.count) this.aclFlows.delete(key);
      else Object.assign(f, { count: 0, at: this.now });
    }
  }

  protected override extraIpv6Statics(): Ipv6StaticRoute[] {
    return this.dhcp6.routes();
  }

  // ---------------------------------------------------------------- DHCP

  protected override extraStatics(): StaticRoute[] {
    // A DHCP-learned default route is installed with administrative distance 254.
    const out: StaticRoute[] = [];
    for (const [iface, c] of this.dhcpClients) {
      if (c.state === 'bound' && c.lease?.router && iface.ip) out.push({ network: '0.0.0.0', prefix: 0, nextHop: c.lease.router, ad: 254 });
    }
    out.push(...this.pppRoutes());
    for (const o of this.nat.outsides) if (o.addRoute) out.push({ network: o.local, prefix: 32, nextHop: o.global, ad: 1 });
    return out;
  }

  /** `ppp ipcp route default` and `ip address pppoe setroute`: the default route a dial-up session brings. */
  protected pppRoutes(): StaticRoute[] {
    return [];
  }

  /** `ip address dhcp`: become a DHCP client on this interface and ask for a lease now. */
  enableDhcpClient(iface: Interface): void {
    iface.ip = undefined;
    iface.dhcpClient = true;
    let client = this.dhcpClients.get(iface);
    if (!client) {
      client = new DhcpClient(iface.mac, {
        send: (msg) => this.dhcpBroadcast(iface, { kind: 'udp', src: '0.0.0.0', dst: LIMITED_BROADCAST, ttl: 255, srcPort: 68, dstPort: 67, dhcp: msg }),
        bound: (ack) => {
          iface.ip = { address: ack.yiaddr!, prefix: ack.prefix ?? 24 };
          this.log.push(`%DHCP-6-ADDRESS_ASSIGN: Interface ${iface.name} assigned DHCP address ${ack.yiaddr}, mask ${prefixToMask(ack.prefix ?? 24)}, hostname ${this.hostname}`);
        },
        failed: () => {},
        schedule: (ms, label, run) => this.schedule(ms, label, run),
        cancel: (e) => this.cancel(e),
        trace: (line) => this.debug.event('dhcp', line),
      });
      this.dhcpClients.set(iface, client);
    }
    if (iface.isUp) client.start();
    else this.dhcpWasDown.add(iface);
  }

  disableDhcpClient(iface: Interface): void {
    const client = this.dhcpClients.get(iface);
    const release = client?.release();
    if (release && iface.ip && release.serverId) {
      this.sendIp({ kind: 'udp', src: iface.ip.address, dst: release.serverId, ttl: 255, srcPort: 68, dstPort: 67, dhcp: release });
    }
    this.dhcpClients.delete(iface);
    this.dhcpWasDown.delete(iface);
    iface.dhcpClient = undefined;
    iface.ip = undefined;
  }

  private dhcpBroadcast(iface: Interface, p: UdpPacket): void {
    this.transmitL3(iface, BROADCAST_MAC, p);
  }

  protected override handleDhcp(iface: Interface, p: UdpPacket): boolean {
    const msg = p.dhcp!;
    // Server-to-client traffic: either for our own DHCP client, or for a client behind us we relay for.
    if (p.dstPort === 68) return this.dhcpClients.get(iface)?.receive(msg) ?? false;
    if (!iface.ip || this.dhcpOff) return false;
    const toUs = this.ownsIp(p.dst);
    if (msg.op === 'offer' || msg.op === 'ack' || msg.op === 'nak') {
      return super.handleDhcp(iface, p);
    }
    if (p.dst !== LIMITED_BROADCAST && !toUs) return false;
    // Option 82 with no relay address means a snooping switch added it. IOS drops such packets
    // unless the interface (or the whole router) trusts relay information.
    if (msg.option82 && !msg.giaddr && !iface.dhcpRelayTrusted && !this.dhcpRelayTrustAll) return true;
    // Client-to-server. Serve it if a pool covers the client's subnet, otherwise relay it.
    const via = msg.giaddr ?? iface.ip.address;
    if (this.dhcpServer.serves(via) || msg.op === 'release') {
      const reply = this.dhcpServer.respond(msg, via, iface.ip.address, this.ownInterfaces.flatMap((i) => (i.ip ? [i.ip.address] : [])), this.now);
      if (reply) this.dhcpReply(iface, reply);
      return true;
    }
    super.handleDhcp(iface, p);
    return true;
  }

  private dhcpReply(iface: Interface, reply: DhcpMessage): void {
    if (reply.giaddr) {
      this.sendIp({ kind: 'udp', src: iface.ip!.address, dst: reply.giaddr, ttl: 255, srcPort: 67, dstPort: 67, dhcp: reply });
    } else {
      this.dhcpBroadcast(iface, { kind: 'udp', src: iface.ip!.address, dst: LIMITED_BROADCAST, ttl: 255, srcPort: 67, dstPort: 68, dhcp: reply });
    }
  }
}
