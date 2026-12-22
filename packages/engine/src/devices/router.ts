import { Cme } from '../services/cme';
import type { Tcb, TcpEvent } from '../core/tcp';
import type { TcpData } from '../core/frames';
import { BROADCAST_MAC, prefixToMask, sameSubnet, type Ipv4Address, type MacAddress } from '../core/addressing';
import {
  EIGRP_GROUP,
  EIGRP_MAC,
  GLBP_GROUP,
  HSRP_V1_GROUP,
  HSRP_V1_MAC,
  HSRP_V2_GROUP,
  HSRP_V2_MAC,
  OSPF_ALL_ROUTERS,
  OSPF_ALL_ROUTERS_MAC,
  RIP_GROUP,
  RIP_MAC,
  VRRP_GROUP,
  VRRP_MAC,
  type BgpMessage,
  type DhcpMessage,
  type EigrpMessage,
  type EigrpPacket,
  type Frame,
  type IpPacket,
  type TcpPacket,
  type OspfMessage,
  type RipMessage,
  type UdpPacket,
} from '../core/frames';
import { BgpProcess, BGP_PORT } from '../routing/bgp';
import { EigrpProcess } from '../routing/eigrp';
import { prefixListPermits, type OfferedRoute, type PrefixListEntry, type Redistribution, type RouteMapEntry, type RoutingHost } from '../routing/policy';
import { RipProcess } from '../routing/rip';
import { Glbp } from '../routing/glbp';
import { Hsrp } from '../routing/hsrp';
import { Vrrp } from '../routing/vrrp';
import { OspfProcess } from '../routing/ospf';
import { aclLogLine, evaluateAcl, type Acl, type AclEntry } from '../services/acl';
import { DhcpClient, DhcpServer } from '../services/dhcp';
import { Nat } from '../services/nat';
import { Qos } from '../services/qos';
import { displayIfName, normaliseIfName, type Interface } from './device';
import { IosDevice } from './ios-device';
import { LIMITED_BROADCAST, type Route, type StaticRoute } from './ip-device';

const RIP_PORT = 520;

/** `ip access-list log-update` default: how often counts of a logged flow are reported. */
const ACL_LOG_INTERVAL_MS = 300_000;

/**
 * An IOS-style router. Physical GigabitEthernet ports start shut down, like a fresh ISR.
 * Supports 802.1Q sub-interfaces for router-on-a-stick and loopbacks, single-area OSPFv2,
 * IPv4 ACLs, NAT/PAT, DHCP as a server, relay and client, and HSRP.
 */
export class Router extends IosDevice {
  readonly kind: 'router' | 'firewall' = 'router';
  readonly defaultHostname: string = 'Router';
  readonly platform: string = 'cisco ISR4331';
  readonly software: string = 'Cisco IOS Software, ISR Software (X86_64_LINUX_IOSD-UNIVERSALK9-M), Version 15.2(4)M, RELEASE SOFTWARE (fc1)';
  readonly ospf = new Map<number, OspfProcess>();
  /** `router rip`, `router eigrp <as>` and `router bgp <as>`. */
  rip?: RipProcess;
  readonly eigrp = new Map<number, EigrpProcess>();
  bgp?: BgpProcess;
  readonly routeMaps = new Map<string, RouteMapEntry[]>();
  readonly prefixLists = new Map<string, PrefixListEntry[]>();
  private readonly reportedOnce = new Set<string>();
  readonly acls = new Map<string, Acl>();
  readonly dhcpServer = new DhcpServer();
  readonly cme = new Cme(this);
  protected override get listeningPorts() {
    return this.cme.enabled && this.cme.source ? [...super.listeningPorts,2000] : super.listeningPorts;
  }
  protected override connectionClosed(t:Tcb) { this.cme.drop(t); }
  protected override applicationData(t:Tcb,data:TcpData) {
    if(data.app==='sccp') this.cme.receive(t,data.text,this.now);
  }
  override runTimers() {
    this.cme.expire(this.now);
    this.reportAclFlows();
    return super.runTimers();
  }
  protected override handleUdp(p:UdpPacket) {
    if(p.tftp?.op==='rrq' && p.dstPort===69 && this.cme.ready) {
      const {file,id}=p.tftp;
      const data=this.cme.file(file);
      this.sendIp({kind:'udp',src:p.dst,dst:p.src,ttl:64,srcPort:69,dstPort:p.srcPort,tftp:{id,file,op:data?'data':'error',data}});
      return;
    }
    super.handleUdp(p);
  }

  /** `access-class <acl> in` on the VTY lines filters Telnet and SSH by source address. An ACL that does not exist permits all. */
  protected override acceptsConnection(p: TcpPacket): boolean {
    if (p.dstPort === BGP_PORT) return this.bgp?.accepts(p.src) ?? false;
    if (!super.acceptsConnection(p)) return false;
    const name = this.mgmt.vty.accessClass;
    const acl = name !== undefined && (p.dstPort === 22 || p.dstPort === 23) ? this.acls.get(name) : undefined;
    return !acl || evaluateAcl(acl, p) === 'permit';
  }
  readonly dhcpClients = new Map<Interface, DhcpClient>();
  readonly nat = new Nat({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    interfaceAddress: (name) => this.findIface(name)?.ip?.address,
  });
  readonly hsrp = new Hsrp({
    interfaces: this.interfaces,
    log: this.log,
    now: () => this.now,
    findIface: (name) => this.findIface(name),
    send: (iface, msg, srcMac) => {
      if (!iface.ip) return;
      const v2 = msg.version === 2;
      const packet: IpPacket = { kind: 'udp', src: iface.ip.address, dst: v2 ? HSRP_V2_GROUP : HSRP_V1_GROUP, ttl: 1, srcPort: 1985, dstPort: 1985, hsrp: msg };
      this.transmitL3(iface, v2 ? HSRP_V2_MAC : HSRP_V1_MAC, packet, srcMac);
    },
  });
  readonly qos = new Qos({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    now: () => this.now,
  });
  readonly vrrp = new Vrrp({
    interfaces: this.interfaces,
    log: this.log,
    now: () => this.now,
    send: (iface, vrrp, srcMac) => {
      if (!iface.ip) return;
      this.transmitL3(iface, VRRP_MAC, { kind: 'vrrp', src: iface.ip.address, dst: VRRP_GROUP, ttl: 255, vrrp }, srcMac);
    },
  });
  readonly glbp = new Glbp({
    interfaces: this.interfaces,
    log: this.log,
    now: () => this.now,
    send: (iface, glbp, srcMac) => {
      if (!iface.ip) return;
      this.transmitL3(iface, HSRP_V2_MAC, { kind: 'udp', src: iface.ip.address, dst: GLBP_GROUP, ttl: 255, srcPort: 3222, dstPort: 3222, glbp }, srcMac);
    },
  });
  /** `ip dhcp relay information trust-all`. */
  /** `ipv6 unicast-routing`. */
  ipv6Routing = false;
  /** DHCP client interfaces that were down at the last round, so a lease is requested when they come up. */
  private readonly dhcpWasDown = new Set<Interface>();

  /** Most GigabitEthernet ports a router model in the simulator carries (with NIM modules). */
  static readonly MAX_PORTS = 8;

  constructor(hostname: string, portCount = 3) {
    super(hostname);
    for (let i = 0; i < portCount; i++) {
      const port=this.addInterface(`GigabitEthernet0/${i}`,false);
      if (portCount===5 && i>=3) port.media='fiber';
    }
  }

  /** Adds `count` GigabitEthernet ports (shut down, like a new NIM), up to {@link Router.MAX_PORTS}. */
  addPorts(count: number): Interface[] {
    const have = this.interfaces.filter((i) => i.kind === 'physical').length;
    if (!Number.isInteger(count) || count < 1 || have + count > Router.MAX_PORTS) {
      throw new Error(`${this.hostname} supports at most ${Router.MAX_PORTS} ports (has ${have})`);
    }
    const names = Array.from({ length: count }, (_, k) => `GigabitEthernet0/${have + k}`);
    return this.appendPhysicalPorts(names, false);
  }

  get forwarding(): boolean {
    return true;
  }

  protected override get routesIpv6(): boolean {
    return this.ipv6Routing;
  }

  override configureInterface(name: string): Interface {
    const existing = this.findIface(name);
    if (existing) return existing;
    const canonical = normaliseIfName(name);
    const sub = /^(.+)\.(\d+)$/.exec(canonical);
    if (sub) {
      const parent = this.findIface(sub[1]!);
      if (!parent || parent.kind !== 'physical') throw new Error(`Invalid interface ${name}`);
      const iface = this.addInterface(displayIfName(canonical), true, 'subinterface', (i) => i.adminUp && i.parent!.isUp && i.encapVlan !== undefined);
      iface.parent = parent;
      iface.mac = parent.mac; // sub-interfaces share the physical port's burned-in address
      return iface;
    }
    if (/^loopback\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'loopback', (i) => i.adminUp);
    throw new Error(`Invalid interface ${name}`);
  }

  receive(on: Interface, frame: Frame): void {
    if (this.receiveDiscovery(on, frame)) return;
    const subs = this.interfaces.filter((i) => i.parent === on && i.isUp);
    let target: Interface | undefined;
    if (frame.vlan !== undefined) target = subs.find((i) => i.encapVlan === frame.vlan && !i.encapNative);
    else target = subs.find((i) => i.encapNative) ?? on;
    if (!target) return; // tag with no matching sub-interface: dropped
    const { vlan: _tag, ...untagged } = frame;
    this.receiveL3(target, untagged);
  }

  // ---------------------------------------------------------------- control plane rounds

  /** The standby unit of a firewall pair speaks no routing protocol. */
  protected get routingSuspended(): boolean {
    return false;
  }

  override tick(): void {
    super.tick();
    this.tickServices();
    this.hsrp.tick();
    this.vrrp.tick();
    this.glbp.tick();
    if (!this.routingSuspended) this.tickRouting();
    for (const [iface, client] of this.dhcpClients) {
      if (!iface.isUp) this.dhcpWasDown.add(iface);
      else if (this.dhcpWasDown.delete(iface) && client.state !== 'bound') client.start();
    }
  }

  private tickRouting(): void {
    for (const p of this.ospf.values()) p.tick();
    this.rip?.tick();
    for (const p of this.eigrp.values()) p.tick();
    this.bgp?.tick();
  }

  override settle(): boolean {
    let changed = this.settleServices();
    changed = this.hsrp.settle() || changed;
    changed = this.vrrp.settle() || changed;
    changed = this.glbp.settle() || changed;
    if (this.routingSuspended) return changed;
    for (const p of this.ospf.values()) changed = p.settle() || changed;
    changed = this.rip?.settle() || changed;
    for (const p of this.eigrp.values()) changed = p.settle() || changed;
    changed = this.bgp?.settle() || changed;
    return changed;
  }

  protected cdpCapabilities(): string[] {
    return ['R', 'B', 'S', 'I'];
  }

  protected lldpCapabilities(): string[] {
    return ['R'];
  }

  // ---------------------------------------------------------------- first hop redundancy: HSRP, VRRP and GLBP

  protected override handleUdpControl(iface: Interface, p: UdpPacket): boolean {
    if (p.hsrp && p.dstPort === 1985) {
      this.hsrp.receive(iface, p.hsrp, p.src);
      return true;
    }
    if (p.rip && p.dstPort === RIP_PORT) {
      this.rip?.receive(iface, p.src, p.rip);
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
    return this.hsrp.ownsMac(iface, mac) || this.vrrp.ownsMac(iface, mac) || this.glbp.ownsMac(iface, mac);
  }

  protected override virtualMacFor(iface: Interface, ip: Ipv4Address, requester?: MacAddress): MacAddress | undefined {
    return this.hsrp.activeMacFor(iface, ip) ?? this.vrrp.activeMacFor(iface, ip) ?? this.glbp.activeMacFor(iface, ip, requester);
  }

  protected override ownsVirtualIp(ip: Ipv4Address): boolean {
    return this.hsrp.ownsVip(ip) || this.vrrp.ownsVip(ip) || this.glbp.ownsVip(ip);
  }

  /** What RIP, EIGRP and BGP share (the clock, the table, the routes other sources offer), plus what `extra` adds. */
  protected routingHost<T extends object>(extra: T): RoutingHost & T {
    const now = () => this.now;
    const host: RoutingHost = {
      interfaces: this.interfaces,
      log: this.log,
      get clock() {
        return now();
      },
      table: () => this.routingTable(),
      offered: (sources) => this.offered(sources),
      report: (key, message) => {
        if (this.reportedOnce.has(key)) return;
        this.reportedOnce.add(key);
        this.log.push(message);
      },
    };
    return Object.assign(host, extra);
  }

  ripProcess(): RipProcess {
    return (this.rip ??= new RipProcess(this.routingHost({
      sendRip: (iface: Interface, rip: RipMessage) => {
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
          this.transmitL3(iface, to?.mac ?? EIGRP_MAC, { kind: 'eigrp', src: iface.ip!.address, dst: to?.ip ?? EIGRP_GROUP, ttl: 2, eigrp }),
      }));
      this.eigrp.set(as, p);
    }
    return p;
  }

  bgpProcess(as: number): BgpProcess {
    const syn = (local: Ipv4Address, port: number, remote: Ipv4Address, ttl: number) => this.sendIp({ kind: 'tcp', ttl, ...this.tcp.open(local, port, remote, BGP_PORT) });
    return (this.bgp ??= new BgpProcess(as, this.routingHost({
      findIface: (name: string) => this.findIface(name),
      pathTo: (ip: Ipv4Address) => {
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
      matches: (e: RouteMapEntry, network: Ipv4Address, prefix: number) => this.routeMapMatches(e, network, prefix),
    })));
  }

  private routeMapMatches(e: RouteMapEntry, network: Ipv4Address, prefix: number): boolean {
    if (!e.matchAcls.length && !e.matchPrefixLists.length) return true;
    return e.matchAcls.some((a) => this.standardAclPermits(a, network) ?? true) || e.matchPrefixLists.some((l) => prefixListPermits(this.prefixLists.get(l) ?? [], network, prefix));
  }

  /** The routes `redistribute` lines take in: installed routes of that source, plus the networks it runs on. */
  private offered(sources: Iterable<Redistribution>): OfferedRoute[] {
    const list = [...sources];
    if (!list.length) return [];
    const table = this.routingTable();
    const connected = table.filter((r) => r.code === 'C');
    const from = (code: Route['code'], enabled: (i: Interface) => boolean, id?: number) => [...table.filter((r) => r.code === code && (id === undefined || r.process === id)), ...connected.filter((r) => enabled(r.iface!))];
    const routesOf = ({ protocol, id }: Redistribution): Route[] => {
      switch (protocol) {
        case 'connected':
          return connected;
        case 'static':
          return table.filter((r) => r.code === 'S');
        case 'rip':
          return from('R', (i) => this.rip?.enabled(i) ?? false);
        case 'eigrp':
          return from('D', (i) => this.eigrp.get(id!)?.enabled(i) ?? false, id);
        case 'ospf':
          return from('O', (i) => this.ospf.get(id!)?.ifaces.has(i) ?? false, id);
        case 'bgp':
          // Only external BGP routes leave BGP, or an iBGP mesh would feed itself through the IGP.
          return table.filter((r) => r.code === 'B' && r.process === id && r.ad === this.bgp?.distance.external);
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
        const entry = map?.find((e) => this.routeMapMatches(e, route.network, route.prefix));
        if (map && entry?.action !== 'permit') continue;
        out.push({ route, source, metric: entry?.set.metric ?? source.metric, metricType: entry?.set.metricType ?? source.metricType });
      }
    }
    return out;
  }

  protected override handleEigrp(iface: Interface, p: EigrpPacket, frame: Frame): void {
    for (const proc of this.eigrp.values()) proc.receive(iface, p.src, frame.src, p.eigrp);
  }

  /** BGP lives on TCP port 179, on either side of the connection. */
  protected override transportEvent(ev: TcpEvent, p: TcpPacket): void {
    if (ev.type === 'none' || !this.bgp || (ev.tcb.localPort !== BGP_PORT && ev.tcb.remotePort !== BGP_PORT)) return;
    if (ev.type === 'open' || ev.type === 'accepted') this.bgp.connected(ev.tcb);
    else if (ev.type === 'data' && p.bgp) this.bgp.receive(ev.tcb, p.bgp);
    else if (ev.type !== 'data') this.bgp.disconnected(ev.tcb);
  }

  ospfProcess(pid: number): OspfProcess {
    let p = this.ospf.get(pid);
    if (!p) {
      const clock = () => this.now;
      p = new OspfProcess(pid, {
        interfaces: this.interfaces,
        log: this.log,
        get clock() {
          return clock();
        },
        sendOspf: (iface, msg, to) => this.sendOspf(iface, msg, to),
        offered: (sources) => this.offered(sources),
        hasNonOspfDefault: () => this.routingTable().some((r) => r.prefix === 0 && r.code !== 'O'),
      });
      this.ospf.set(pid, p);
    }
    return p;
  }

  private sendOspf(iface: Interface, ospf: OspfMessage, to?: { ip: Ipv4Address; mac: MacAddress }): void {
    if (!iface.ip) return;
    const packet: IpPacket = { kind: 'ospf', src: iface.ip.address, dst: to?.ip ?? OSPF_ALL_ROUTERS, ttl: 1, ospf };
    this.transmitL3(iface, to?.mac ?? OSPF_ALL_ROUTERS_MAC, packet);
  }

  protected override acceptsMulticast(mac: MacAddress, iface: Interface): boolean {
    if (mac === VRRP_MAC) return (iface.vrrp?.length ?? 0) > 0;
    if (mac === RIP_MAC) return this.rip?.enabled(iface) ?? false;
    if (mac === EIGRP_MAC) return [...this.eigrp.values()].some((p) => p.enabled(iface));
    const hsrp = (v: 1 | 2) => (iface.hsrp?.groups.length ?? 0) > 0 && iface.hsrp!.version === v;
    if (mac === HSRP_V1_MAC) return hsrp(1);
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
    return [...[...this.ospf.values()].flatMap((p) => p.routes), ...(this.rip?.routes ?? []), ...[...this.eigrp.values()].flatMap((p) => p.routes), ...(this.bgp?.routes ?? [])];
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
    return !acl || evaluateAcl(acl, p, (e, packet) => this.logAcl(acl, e, packet)) === 'permit';
  }

  /** ACL entries with `log`: the first packet of a flow at once, the rest as a count every five minutes. */
  private readonly aclFlows = new Map<string, { acl: Acl; entry: AclEntry; packet: IpPacket; count: number; at: number }>();

  private logAcl(acl: Acl, entry: AclEntry, packet: IpPacket): void {
    // Source ports of a new connection differ each time; IOS keys on them too.
    const key = `${acl.name}|${entry.seq}|${packet.kind}|${packet.src}|${packet.dst}|${'dstPort' in packet ? `${packet.srcPort}>${packet.dstPort}` : ''}`;
    const flow = this.aclFlows.get(key);
    if (flow) return void flow.count++;
    if (this.aclFlows.size >= 500) this.aclFlows.delete(this.aclFlows.keys().next().value!);
    this.aclFlows.set(key, { acl, entry, packet, count: 0, at: this.now });
    this.log.push(aclLogLine(acl, entry, packet, 1));
  }

  private reportAclFlows(): void {
    for (const [key, f] of this.aclFlows) {
      if (this.now - f.at < ACL_LOG_INTERVAL_MS) continue;
      if (f.count) this.log.push(aclLogLine(f.acl, f.entry, f.packet, f.count));
      if (!f.count) this.aclFlows.delete(key);
      else Object.assign(f, { count: 0, at: this.now });
    }
  }

  protected override qosIn(iface: Interface, p: IpPacket): IpPacket | undefined {
    return this.qos.apply(iface, 'input', p);
  }

  protected override qosOut(iface: Interface, p: IpPacket): IpPacket | undefined {
    return this.qos.apply(iface, 'output', p);
  }

  protected override natInbound(iface: Interface, p: IpPacket): IpPacket {
    if (iface.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.inbound(p);
    if (out.dst !== p.dst) this.debug.event('ip nat', `NAT*: s=${p.src}, d=${p.dst}->${out.dst} [0]`);
    return out;
  }

  protected override natOutbound(ingress: Interface, egress: Interface, p: IpPacket): IpPacket | undefined {
    if (ingress.nat !== 'inside' || egress.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.outbound(p);
    if (out && out.src !== p.src) this.debug.event('ip nat', `NAT*: s=${p.src}->${out.src}, d=${p.dst} [0]`);
    return out;
  }

  /** Answer ARP on the outside for NAT global addresses (static and pool), as IOS does. */
  protected override answersArpFor(iface: Interface, ip: Ipv4Address): boolean {
    if (iface.nat !== 'outside' || !iface.ip || !sameSubnet(ip, iface.ip.address, iface.ip.prefix)) return false;
    return this.nat.globals().includes(ip);
  }

  // ---------------------------------------------------------------- DHCP

  protected override extraStatics(): StaticRoute[] {
    // A DHCP-learned default route is installed with administrative distance 254.
    const out: StaticRoute[] = [];
    for (const [iface, c] of this.dhcpClients) {
      if (c.state === 'bound' && c.lease?.router && iface.ip) out.push({ network: '0.0.0.0', prefix: 0, nextHop: c.lease.router, ad: 254 });
    }
    return out;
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
    if (!iface.ip) return false;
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
    if (this.dhcpServer.poolFor(via) || msg.op === 'release') {
      const reply = this.dhcpServer.respond(msg, via, iface.ip.address, this.interfaces.flatMap((i) => (i.ip ? [i.ip.address] : [])), this.now);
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
