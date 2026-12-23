import { flowTrace } from '../core/flow-trace';
import { BROADCAST_MAC, networkAddress, type Ipv4Address, type MacAddress } from '../core/addressing';
import { isIpv6Packet, type Frame, type IpPacket, type Ipv6Packet, type Packet, type TcpData, type TcpPacket, type VpnControl } from '../core/frames';
import { ipv6InPrefix } from '../core/ipv6';
import { isV6, toIp, toIpv6 } from '../ipv6/convert';
import type { Tcb } from '../core/tcp';
import { RemoteAccess, VPN_PORT, type FromUser, type VpnUserSession } from '../security/remote-access';
import { ThreatDetection } from '../security/threats';
import type { AaaMethod } from '../services/aaa';
import { PPPOE_MTU, type MirroredDial, type PppoeClientSpec, type PppSession } from '../services/pppoe';
import { FirewallEngine, resets, type DropCode, type FwConn } from '../security/engine';
import { Failover } from '../security/failover';
import { FirewallAdmin } from '../security/admin';
import type { Xlate } from '../security/nat';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { commonName, DAY, PKI_EPOCH } from '../security/pki';
import { TlsSession } from '../security/tls-session';
import { NATT_PORT, selectorText, type Tunnel } from '../security/vpn';
import type { LoginResult, Transport } from '../services/management';
import { FwVpn } from '../security/fw-vpn';
import { blockPrefixes } from '../security/prefixes';
import { BGP_PORT } from '../routing/bgp';
import { Bundles, type ChannelView } from '../switching/etherchannel';
import { displayIfName, normaliseIfName, type Interface } from './device';
import { ESP_OVERHEAD, Tunnels } from '../services/tunnels';
import { ipMtu, LIMITED_BROADCAST, type ArpEntry, type Resolved, type Route } from './ip-device';
import type { PortPlan } from './ports';
import { Router } from './router';

/** `ssh|telnet|http <network> <mask> <nameif>`: who may manage the firewall, and from where. */
export interface ManagementRule {
  service: 'ssh' | 'telnet' | 'http';
  network: Ipv4Address;
  prefix: number;
  nameif: string;
}

/** `icmp permit|deny any|host|<net> <nameif>`: who may ping the firewall itself. */
export interface IcmpRule {
  action: 'permit' | 'deny';
  network: Ipv4Address;
  prefix: number;
  nameif: string;
}

/** `vpdn group`: the login for one provider. */
export interface VpdnGroup {
  name: string;
  /** `request dialout pppoe`. */
  dialout?: boolean;
  localname?: string;
  auth?: 'chap' | 'pap';
}

const isIpPayload = (p: Packet): p is IpPacket | Ipv6Packet => isIpv6Packet(p) || ('ttl' in p && 'src' in p);

/** Refusals that look like somebody trying doors. */
const SCANS = new Set<DropCode>(['acl-drop', 'level-drop', 'to-the-box', 'inspect-icmp']);
const ANY_V4 = selectorText({ six: false, from: 0n, to: 0xffffffffn });
const sizeOf = (p: IpPacket): number => (p.kind === 'tcp' ? 40 + (p.data?.text.length ?? 0) : 28 + (p.kind === 'icmp' ? (p.bytes ?? 32) : 48));

const SERVICE_PORTS: Record<ManagementRule['service'], number[]> = { ssh: [22, 830], telnet: [23], http: [80, 443] };
/** Above this many connections the standby is brought up to date once a round, not after every change. */
const LIVE_REPLICATION = 200;

interface SharedState {
  conns: (Omit<FwConn, 'inIf' | 'outIf'> & { inIf: string; outIf: string })[];
  xlates: Xlate[];
  tunnels: Tunnel[];
  users: VpnUserSession[];
  dials: MirroredDial[];
  arp: { ip: Ipv4Address; mac: MacAddress; iface: string }[];
}

/**
 * A stateful firewall. It routes like a router (static routes, OSPF, EIGRP, RIP, BGP, DHCP), but
 * nothing crosses it unless its policy says so: every interface has a name and a security level,
 * new flows are judged by access lists or by those levels, and what is allowed is remembered as a
 * connection. It translates addresses, filters web sites, builds IPsec tunnels to other firewalls
 * and can work as one half of an active/standby pair.
 */
export class Firewall extends Router {
  override readonly kind = 'firewall' as const;
  override readonly defaultHostname = 'Firewall';
  override readonly platform = 'OneNetLab FW-1000';
  override readonly software = 'OneNetLab Firewall Software, Version 9.16(4), RELEASE SOFTWARE';
  /** The running-config as the other unit of a pair may copy it, and how a copy is applied. Set by the CLI module. */
  static sharedConfig?: (d: Firewall) => string;
  static applyShared?: (d: Firewall, text: string) => void;

  /** `channel-group <n> mode ...`: ports that work as one, with LACP or without. */
  readonly bundles: Bundles = new Bundles({
    interfaces: this.interfaces,
    system: () => this.interfaces[0]!.mac,
    send: (port, frame) => super.send(port, frame),
    // A member has no settings of its own on a firewall.
    matches: () => true,
    changed: () => this.reportLinks(),
  });
  private bundlesSettled = false;
  readonly management: ManagementRule[] = [];
  readonly icmpRules: IcmpRule[] = [];
  /** Names, DHCP, console logins and which messages are logged. */
  readonly admin: FirewallAdmin = new FirewallAdmin();
  readonly engine: FirewallEngine = new FirewallEngine(
    {
      now: () => this.now,
      log: (line) => void this.log.push(line),
      path: (dst) => (isV6(dst) ? this.six(this.ipv6.lookup(dst), dst) : this.lookup(dst)),
      policyPath: (ingress, p) => (ingress.policyMap === undefined || isV6(p.dst) ? undefined : this.policyRoute(ingress, p).path),
      pathVia: (egress, dst) => this.pathVia(egress, dst),
      owns: (ip) => this.ownsIp(ip),
      vpnPeer: (egress, p) => {
        const user = this.users.holder(p.dst);
        return user?.iface === egress.nameif ? user!.address : this.vpnPeer(egress, p);
      },
      vpnReady: (egress, peer, ask) => {
        if (this.users.sessions.has(peer)) return true;
        if (ask) this.bringUp(egress, peer);
        return this.vpn.isUp(peer, egress.nameif);
      },
      vpnBypass: () => this.vpn.permitVpn,
      localAllowed: (ingress, p, tunnelled) => this.localAllowed(ingress, p, tunnelled),
      tunnelGroup: (peer) => this.users.sessions.get(peer)?.profile ?? (this.vpn.groups.has(peer) ? peer : undefined),
      changed: () => {
        if (this.engine.conns.size < LIVE_REPLICATION) this.failover.replicate();
      },
      refused: (ingress, p, why) => {
        if (SCANS.has(why)) this.threats.refused(p.src, p.dst, 'dstPort' in p ? p.dstPort : undefined, ingress.nameif ?? ingress.name);
      },
    },
    (nameif) => this.interfaceNamed(nameif)?.ip?.address,
    this.pki,
  );
  /** `ssl trust-point`: the certificate VPN users are shown. */
  sslTrust?: string;
  private readonly portal = new WeakMap<Tcb, TlsSession>();
  /** `interface tunnel <n>`: IPsec with routes instead of a crypto map. */
  readonly tunnels: Tunnels = new Tunnels({
    interfaces: () => this.interfaces,
    findIface: (name) => this.findIface(name),
    now: () => this.now,
    log: (line) => void this.log.push(line),
    way: (dst) => this.lookup(dst)?.iface,
    launch: (p) => this.sendIp(p),
    deliver: (i, frame) => this.receiveL3(i, frame),
    seal: (i, p) => this.sealFor(i, isIpv6Packet(p) ? toIp(p) : p),
    secured: (i) => !this.failover.passive && i.tunnel?.destination !== undefined && this.vpn.isUp(i.tunnel.destination),
    mtu: (i) => ipMtu(i),
    secure: () => false,
    route: () => undefined,
  });

  readonly vpn: FwVpn = new FwVpn({
    interfaces: () => this.interfaces,
    sourceOf: (i) => this.tunnels.sourceOf(i),
    policy: (name) => {
      const g = this.users.policies.get(name);
      // A policy that says nothing about protocols allows every kind of tunnel.
      return g && { ...(g.protocols.join() === 'ssl-client' ? {} : { protocols: g.protocols }), idle: g.idle };
    },
    now: () => this.now,
    log: (line) => {
      this.log.push(line);
      const peer = /Remote:([\d.a-f:]+?):\d+ |IP = ([^,]+)/.exec(line)?.slice(1).find(Boolean) ?? '';
      const v = this.vpn.tunnels.get(peer)?.v ?? 2;
      const text = line.replace(/^%FW-\d-\d+: /, '');
      this.debug.event(/^IPSEC/.test(text) ? 'crypto ipsec' : v === 1 ? 'crypto isakmp' : 'crypto ikev2', `IKEv${v}: ${text}`);
    },
    protects: (e, p) => {
      if (e.tunnel !== undefined) return true;
      const acl = e.acl ? this.engine.policy.acls.get(e.acl) : undefined;
      return acl !== undefined && this.engine.policy.check(acl, p)?.action === 'permit';
    },
    selectors: (e) => {
      if (e.tunnel !== undefined) return [{ local: ANY_V4, remote: ANY_V4 }];
      const { policy } = this.engine;
      const lines = policy.acls.get(e.acl ?? '')?.entries.filter((r) => r.action === 'permit' && !r.inactive) ?? [];
      return lines.flatMap((r) => policy.blocks(r.src).flatMap((l) => policy.blocks(r.dst).filter((x) => x.six === l.six).map((x) => ({ local: selectorText(l), remote: selectorText(x) }))));
    },
    pki: this.pki,
    seed: () => this.secretSeed,
    local: (iface, peer) => this.localFor(iface, peer),
    interfaceNamed: (n) => this.interfaceNamed(n),
    send: (iface, peer, ike, ports) => this.sendFrom(iface, { kind: 'udp', src: this.localFor(iface, peer) ?? '0.0.0.0', dst: peer, ttl: 255, srcPort: ports.local, dstPort: ports.remote, ike }),
    moved: (from, to) => this.engine.movePeer(from, to),
    schedule: (ms, label, run) => this.schedule(ms, label, run),
    cancel: (e) => this.cancel(e),
  });
  /** Staff connecting from home. */
  readonly users: RemoteAccess = new RemoteAccess({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    policy: this.engine.policy,
    pki: this.pki,
    seed: () => this.secretSeed,
    local: (iface, client) => this.localFor(iface, client),
    pools: this.pools,
    interfaceNamed: (n) => this.interfaceNamed(n),
    busy: (ip) => this.ownsIp(ip),
    authenticate: (profile, username, password, done) => {
      const methods: AaaMethod[] = [...(profile.servers ? [{ kind: 'group' as const, group: profile.servers }] : []), ...(!profile.servers || profile.fallback ? [{ kind: 'local' as const }] : [])];
      this.aaa.authenticate(methods, { username, password }, (o) => done(o.status === 'error' && !profile.servers ? 'fail' : o.status));
    },
    send: (iface, dst, dstPort, m, local) => {
      const src = this.localFor(iface, dst);
      if (src) this.sendFrom(iface, { kind: 'udp', src, dst, ttl: 255, srcPort: local ?? (m.dtls ? VPN_PORT : NATT_PORT), dstPort, ...m });
    },
    offers: (nameif) => this.vpn.forUsers(nameif),
    changed: () => this.failover.replicate(),
  });
  readonly threats: ThreatDetection = new ThreatDetection({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    shun: (ip, on) => {
      if (on) {
        this.engine.shunned.add(ip);
        this.engine.clear((c) => c.src === ip || c.mappedSrc === ip);
      } else this.engine.shunned.delete(ip);
    },
  });
  /** `vpdn group <name>` and `vpdn username`: how the firewall dials a provider. */
  readonly vpdnGroups = new Map<string, VpdnGroup>();
  readonly vpdnUsers = new Map<string, string>();
  /** The provider sessions of the active unit, to go on with if it fails. */
  private dialMirror: MirroredDial[] = [];
  /** `sysopt connection tcpmss <bytes>`. */
  tcpMss?: number;
  readonly failover: Failover = new Failover({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    hostname: () => this.hostname,
    interfaces: () => this.interfaces,
    sharedConfig: () => Firewall.sharedConfig?.(this) ?? '',
    applyConfig: (text) => void this.network?.quiet(() => Firewall.applyShared?.(this, text)),
    send: (iface, failover) => super.transmitL3(iface, BROADCAST_MAC, { kind: 'udp', src: iface.ip?.address ?? '0.0.0.0', dst: LIMITED_BROADCAST, ttl: 1, srcPort: 8, dstPort: 8, failover }),
    takeRole: (active, macs) => this.takeRole(active, macs),
    exportState: () => this.exportState(),
    importState: (s) => this.importState(s as SharedState),
  });

  constructor(hostname: string, plan: PortPlan = 8) {
    super(hostname, plan, 'firewall');
    this.engine.policy.inRange = this.rangeActive;
    this.proxyArp = false;
    // Quiet by default: a neighbour on the Internet side learns nothing, and built connections stay off the console.
    this.discovery.cdpEnabled = false;
    this.extras.logging.consoleLevel = 'notifications';
    this.syslog.adjust = (line, severity) => this.admin.severity(line, severity);
  }

  /** Our address on an interface, in the version of IP the other end uses. */
  private localFor(iface: Interface, peer: string): string | undefined {
    return isV6(peer) ? this.ipv6.globals(iface)[0]?.address : iface.ip?.address;
  }

  protected override pkiLog(line: string): void {
    this.log.push(line);
  }

  interfaceNamed(nameif: string): Interface | undefined {
    return this.interfaces.find((i) => i.nameif === nameif);
  }

  /** An interface without a name does not take part in anything. */
  override ipInterfaces(): Interface[] {
    return super.ipInterfaces().filter((i) => i.nameif !== undefined);
  }

  override get imageName(): string {
    return 'onenetlab-fw-9.16.4.bin';
  }

  // ---------------------------------------------------------------- port-channels

  /** Every connected VPN user is a host behind the interface they came in by, whatever the other routes say. */
  override routingTable(): Route[] {
    const users = [...(this.users?.sessions.values() ?? [])].flatMap((s): Route[] => {
      const iface = this.interfaceNamed(s.iface);
      return iface?.isUp && !isV6(s.address) ? [{ code: 'V', network: s.address, prefix: 32, ad: 1, metric: 0, iface }] : [];
    });
    return [...super.routingTable(), ...users, ...this.reverseRoutes()];
  }

  /** `set reverse-route`: static routes to what is behind each peer. */
  private reverseRoutes(): Route[] {
    return (this.vpn?.maps ?? []).filter((e) => e.reverseRoute).flatMap((e) => [...this.vpn.mapOn].filter(([, map]) => map === e.map).flatMap(([name]): Route[] => {
      const iface = this.interfaceNamed(name);
      const peer = this.vpn.peerOf(e);
      if (!iface?.isUp || !peer) return [];
      const way = this.staticRoutes.filter((r) => r.exitInterface === iface.name || r.nextHop !== undefined).find((r) => r.nextHop && iface.ip && networkAddress(r.nextHop, iface.ip.prefix) === networkAddress(iface.ip.address, iface.ip.prefix));
      const direct = iface.ip && !isV6(peer) && networkAddress(peer, iface.ip.prefix) === networkAddress(iface.ip.address, iface.ip.prefix) ? peer : way?.nextHop;
      const rules = this.engine.policy.acls.get(e.acl ?? '')?.entries.filter((r) => r.action === 'permit' && !r.inactive) ?? [];
      return rules.flatMap((r) => this.engine.policy.blocks(r.dst)).filter((b) => !b.six).flatMap(blockPrefixes).filter((n) => n.prefix > 0).map((n) => ({ code: 'S', ...n, ad: 1, metric: 0, iface, ...(direct ? { nextHop: direct } : {}) }));
    }));
  }

  override configureInterface(name: string): Interface {
    const existing = this.findIface(name);
    if (existing) return existing;
    const canonical = normaliseIfName(name);
    const sub = /^(port-channel\d+)\.(\d+)$/.exec(canonical);
    if (sub) {
      const parent = this.findIface(sub[1]!);
      if (!parent) throw new Error(`Invalid interface ${name}`);
      return this.addSubinterface(displayIfName(canonical), parent);
    }
    if (/^tunnel\d+$/.test(canonical)) {
      if (Number(canonical.slice(6)) > 10_413) throw new Error(`Invalid interface ${name}`);
      const i = this.addInterface(displayIfName(canonical), true, 'tunnel', (x) => x.adminUp && this.tunnels.isUp(x));
      i.tunnel = { mode: 'ipsec' };
      return i;
    }
    const po = /^port-channel(\d+)$/.exec(canonical);
    return po ? this.createPortChannel(Number(po[1])) : super.configureInterface(name);
  }

  private createPortChannel(id: number): Interface {
    if (id < 1 || id > 48) throw new Error('Invalid port-channel number');
    return this.addInterface(`Port-channel${id}`, true, 'port-channel', (i) => i.adminUp && this.bundles.working(i).length > 0);
  }

  /** `channel-group <id> mode <mode>`. */
  joinChannel(port: Interface, id: number, mode: 'on' | 'active' | 'passive'): string | undefined {
    if (port.nameif || port.ip || port.pppoe?.client || port.dhcpClient) throw new Error(`${port.name} is in use${port.nameif ? ` as "${port.nameif}"` : ''}; a member of a port-channel has no name or address of its own (no nameif, no ip address)`);
    if (this.interfaces.some((i) => i.parent === port)) throw new Error(`${port.name} has sub-interfaces; put them on the port-channel instead`);
    if (this.failover.link?.iface === port.name) throw new Error('This interface is the failover link');
    this.bundles.check(port, id, mode);
    const known = this.bundles.find(id);
    const po = known ?? this.createPortChannel(id);
    port.channelGroup = { id, mode };
    port.bundled = false;
    this.bundlesSettled = false;
    this.shareMacs();
    return known ? undefined : `INFO: ${po.name} was created; give it the name and address (interface ${po.name})`;
  }

  leaveChannel(port: Interface): void {
    this.bundles.leave(port);
    this.shareMacs();
  }

  channels(): ChannelView[] {
    return this.bundles.views();
  }

  /** A port-channel uses the address of its first member, and sub-interfaces that of the port they are on. */
  private shareMacs(): void {
    for (const po of this.bundles.channels) {
      const first = this.bundles.members(po)[0];
      if (first) po.mac = first.mac;
    }
    for (const i of this.interfaces) if (i.parent) i.mac = i.parent.mac;
  }

  protected override send(out: Interface, frame: Frame): void {
    if (out.kind === 'port-channel') return this.bundles.carry(out, frame);
    super.send(out, frame);
  }

  override receive(on: Interface, frame: Frame): void {
    const p = frame.payload;
    if (p.kind === 'lacp' || p.kind === 'pagp') return this.bundles.hear(on, p);
    if (!on.channelGroup) return super.receive(on, frame);
    if (this.receiveDiscovery(on, frame) || !on.bundled) return;
    super.receive(this.bundles.logicalOf(on), frame);
  }

  override get switchingReady(): boolean {
    return this.bundlesSettled || !this.bundles.channels.length;
  }

  override tickSwitching(): void {
    this.bundles.tick();
  }

  override settleSwitching(): boolean {
    const changed = this.bundles.settle();
    this.bundlesSettled = !changed;
    return changed;
  }

  // ---------------------------------------------------------------- packets

  protected override receiveL3(iface: Interface, frame: Frame): void {
    const p = frame.payload;
    if (p.kind === 'udp' && p.failover) return this.failover.receive(iface, p.failover);
    if (!iface.nameif) return;
    if (this.engine.captures.list.size && isIpPayload(p)) this.engine.captures.pass(iface.nameif, isIpv6Packet(p) ? toIp(p) : p, frame);
    if (this.failover.negotiating || (this.failover.passive && isIpv6Packet(p))) return;
    if (this.failover.passive && (p.kind === 'ospf' || p.kind === 'eigrp' || (p.kind === 'udp' && p.rip))) return;
    super.receiveL3(iface, frame);
  }

  protected override transmitL3(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac?: MacAddress): void {
    // The unit in reserve has the same IPv6 addresses as the active one, so it stays silent.
    if (!iface.nameif || (isIpv6Packet(payload) && (this.failover.passive || this.failover.negotiating))) return;
    if (this.engine.captures.list.size && isIpPayload(payload)) this.engine.captures.pass(iface.nameif, isIpv6Packet(payload) ? toIp(payload) : payload, { src: srcMac ?? iface.mac, dst: dstMac });
    super.transmitL3(iface, dstMac, payload, srcMac);
  }

  override get routesIpv6(): boolean {
    return true;
  }

  /** IPv6 meets the same rules, zones and connection table as IPv4. */
  protected override interceptIpv6(iface: Interface, p: Ipv6Packet): boolean {
    const plain = toIp(p);
    if (!this.unsealed(iface, plain)) this.pass(iface, plain);
    return true;
  }

  protected override extraIpv6Statics(): Ipv6StaticRoute[] {
    const own = super.extraIpv6Statics();
    return own.concat([...(this.users?.sessions.values() ?? [])].flatMap((s) => {
      const [iface, six] = [this.interfaceNamed(s.iface), isV6(s.address) ? s.address : s.address6];
      return six && iface?.isUp ? [{ network: six, prefix: 128, exitInterface: iface.name, ad: 1 }] : [];
    }));
  }

  private six(path: { iface: Interface; nextHop: string } | undefined, dst: string): Resolved | undefined {
    return path && { route: { code: 'S', network: dst, prefix: 128, ad: 1, metric: 0, iface: path.iface }, iface: path.iface, arpTarget: path.nextHop };
  }

  protected override intercept(iface: Interface, p: IpPacket, frame: Frame): boolean {
    if (frame.dst === BROADCAST_MAC || p.dst === LIMITED_BROADCAST) return false;
    if (!this.unsealed(iface, p) && !(this.failover.passive && !this.ownsIp(p.dst))) this.pass(iface, p);
    return true;
  }

  /** Takes a packet for us out of its tunnel. True when it was one. */
  private unsealed(iface: Interface, p: IpPacket): boolean {
    const local = this.localFor(iface, p.src);
    const esp = p.kind === 'esp' ? p : p.kind === 'udp' ? p.esp : undefined;
    const user = p.kind === 'udp' && esp && local === p.dst ? this.users.bySpi(esp.spi) : undefined;
    if (user && p.kind === 'udp') {
      this.fromUser(iface, this.users.receiveEsp(user, p));
      return true;
    }
    if (esp && this.ownsIp(p.dst)) {
      const inner = this.vpn.decapsulate(iface, { ...esp, src: p.src }, p.kind === 'udp' ? { local: p.dstPort, remote: p.srcPort } : undefined);
      const t = inner && this.vpn.tunnels.get(p.src);
      const tunnel = t && this.vpn.entryAt(t)?.tunnel;
      if (inner && tunnel !== undefined) this.tunnels.arrive(this.findIface(tunnel)!, isV6(inner.src) ? toIpv6(inner)! : inner);
      else if (inner && this.siteAllows(p.src, inner)) this.pass(iface, inner, p.src);
      return true;
    }
    if (p.kind === 'udp' && p.dtls && local === p.dst) {
      if (this.failover.passive || !this.users.enabled.has(iface.nameif!)) return true;
      this.fromUser(iface, this.users.receive(iface, p));
      return true;
    }
    return false;
  }

  /** `vpn-filter` of the group policy of another site. */
  private siteAllows(peer: Ipv4Address, inner: IpPacket): boolean {
    const name = this.vpn.groups.get(peer)?.policy;
    const acl = this.engine.policy.acls.get((name !== undefined && this.users.policies.get(name)?.filter) || '');
    const rule = acl && this.engine.policy.check(acl, inner);
    if (rule) rule.hits++;
    if (!acl || rule?.action === 'permit') return true;
    this.engine.drops.set('vpn-filter', (this.engine.drops.get('vpn-filter') ?? 0) + 1);
    this.log.push(`%FW-4-106103: vpn-filter denied ${inner.kind} for user '${peer}' ${inner.src} -> ${inner.dst}`);
    return false;
  }

  /** Out of a tunnel interface: sealed for its far end. */
  private sealFor(i: Interface, p: IpPacket): void {
    const [e, source] = [this.vpn.guardOf(i), this.tunnels.sourceOf(i)];
    const peer = e?.peers[0];
    if (!e || !peer || !source?.nameif) return;
    const sealed = this.vpn.encapsulate(peer, p, sizeOf(p));
    if (!sealed) return this.failover.passive ? undefined : this.vpn.initiate(e, source.nameif);
    const path = this.pathVia(source, peer);
    if (path) this.output(sealed, path, false);
  }

  private fromUser(iface: Interface, got: FromUser | undefined): void {
    if (!got) return;
    if (got.allowed) return this.pass(iface, got.inner, got.session.address);
    this.engine.drops.set('vpn-filter', (this.engine.drops.get('vpn-filter') ?? 0) + 1);
    this.log.push(`%FW-4-106103: vpn-filter denied ${got.inner.kind} for user '${got.session.user}' ${got.inner.src} -> ${got.inner.dst}`);
  }

  private pass(iface: Interface, p: IpPacket, vpn?: Ipv4Address): void {
    const v = this.engine.process(iface, p, { vpn });
    if (v.local) {
      if (p.kind === 'udp' && p.ike && !this.failover.passive && this.users.receiveIke(iface, p)) return;
      if (p.kind === 'udp' && p.ike) return this.vpn.receive(iface, p.src, p.ike, { local: p.dstPort, remote: p.srcPort });
      if (isV6(p.dst)) return this.ipv6.deliverLocal(toIpv6(p)!, iface);
      return this.deliverLocal(p);
    }
    if (v.drop) {
      this.ipStats.denied++;
      if (v.drop === 'no-route') this.ipStats.noRoute++;
      if (v.drop === 'ttl-exceeded' && isV6(p.src)) this.ipv6.error('time-exceeded', toIpv6(p)!, iface);
      else if (v.drop === 'ttl-exceeded') this.icmpError('time-exceeded', p, iface);
      if ((v.drop === 'web-filter' || v.drop === 'ips-drop' || v.drop === 'file-drop') && v.conn) this.refuse(v.conn);
      return;
    }
    const { out, path, egress } = v;
    if (!out || !path || !egress) return;
    const mtu = out.kind === 'tcp' ? this.tooLong(out, egress) : undefined;
    if (mtu) return isV6(p.src) ? this.ipv6.error('unreachable', toIpv6(p)!, iface, 'frag', mtu) : this.icmpError('unreachable', p, iface, 'frag', mtu);
    if (p.flow !== undefined) {
      flowTrace.hop(iface, 'input', p);
      flowTrace.hop(egress, 'output', out);
    }
    this.ipStats.forwarded++;
    this.leave(this.fitMss(out), egress, v.conn?.outVpn, v.conn?.hop === undefined ? undefined : path);
  }

  /** Puts a packet on its way, through the tunnel when its connection belongs in one. */
  private leave(p: IpPacket, egress: Interface, peer: Ipv4Address | undefined, steered?: Resolved): void {
    if (!peer) {
      if (steered) return this.output(p, steered, false);
      const path = this.pathVia(egress, p.dst);
      if (path && isV6(p.dst)) this.ipv6.output(toIpv6(p)!, { iface: path.iface, nextHop: path.arpTarget });
      else if (path) this.output(p, path, false);
      return;
    }
    if (this.users.carry(peer, p, sizeOf(p))) return;
    const sealed = this.vpn.encapsulate(peer, p, sizeOf(p), egress.nameif);
    if (!sealed) {
      // The packet that wakes the tunnel is lost, as the one that triggers ARP is.
      this.engine.drops.set('vpn-down', (this.engine.drops.get('vpn-down') ?? 0) + 1);
      return this.bringUp(egress, peer);
    }
    const path = this.pathVia(egress, peer);
    if (path && isV6(peer)) this.ipv6.output(toIpv6(sealed)!, { iface: path.iface, nextHop: path.arpTarget });
    else if (path) this.output(sealed, path, false);
  }

  protected override linkMtu(iface: Interface, p: IpPacket): number {
    return ipMtu(iface) - (this.vpn.match(iface, p) ? ESP_OVERHEAD : 0);
  }

  private vpnPeer(egress: Interface, p: IpPacket): Ipv4Address | undefined {
    const entry = this.vpn.match(egress, p);
    return entry && this.vpn.peerOf(entry);
  }

  /**
   * The way to `dst` out of one interface: what the routing table says when it agrees, else the best static or
   * provider route there, installed or waiting. This is how an answer leaves by the line its question came in by.
   */
  private pathVia(iface: Interface, dst: Ipv4Address): Resolved | undefined {
    if (isV6(dst)) return this.six(this.ipv6.lookupVia(iface, dst), dst);
    const usual = this.lookup(dst);
    if (!iface.ip || !iface.isUp || usual?.iface === iface) return usual;
    const here = (ip: Ipv4Address) => networkAddress(ip, iface.ip!.prefix) === networkAddress(iface.ip!.address, iface.ip!.prefix);
    const route = [...this.staticRoutes, ...this.extraStatics()]
      .filter((r) => r.nextHop && networkAddress(dst, r.prefix) === r.network && (r.exitInterface === iface.name || (!r.exitInterface && here(r.nextHop))))
      .sort((a, b) => b.prefix - a.prefix)[0];
    const arpTarget = here(dst) || iface.overlay ? dst : route?.nextHop;
    return arpTarget ? { route: { code: 'S', network: dst, prefix: 32, ad: 1, metric: 0, iface }, iface, arpTarget } : undefined;
  }

  protected override listTakes(name: string, p: IpPacket): boolean {
    const acl = this.engine.policy.acls.get(name);
    return acl ? this.engine.policy.check(acl, p)?.action === 'permit' : super.listTakes(name, p);
  }

  /** The interface an address is behind. */
  outOf(ip: string): Interface | undefined {
    return (isV6(ip) ? this.six(this.ipv6.lookup(ip), ip) : this.lookup(ip))?.iface;
  }

  /** Our own packets for a peer or a user leave by the interface they belong to. */
  private sendFrom(iface: Interface, p: IpPacket): void {
    const path = this.localFor(iface, p.dst) && !this.ownsIp(p.dst) ? this.pathVia(iface, p.dst) : undefined;
    if (path && isV6(p.dst)) this.ipv6.output(toIpv6(p)!, { iface: path.iface, nextHop: path.arpTarget });
    else if (path) this.output(p, path);
  }

  private fitMss(p: IpPacket): IpPacket {
    return p.kind === 'tcp' && p.mss !== undefined && this.tcpMss !== undefined && p.mss > this.tcpMss ? { ...p, mss: this.tcpMss } : p;
  }

  // ---------------------------------------------------------------- dialling a provider, and users dialling us

  /** `ip address pppoe` on a named interface: the interface itself gets the provider's address. */
  protected override dialSpecs(): PppoeClientSpec[] {
    if (this.failover.passive) return [];
    return this.interfaces.flatMap((i): PppoeClientSpec[] => {
      const g = i.pppoe?.client && i.nameif && i.pppoe.vpdn ? this.vpdnGroups.get(i.pppoe.vpdn) : undefined;
      if (!g) return [];
      const login = g.localname === undefined ? undefined : { user: g.localname, password: this.vpdnUsers.get(g.localname) ?? '' };
      return [{ ether: i, link: i, ...(login ? { [g.auth ?? 'pap']: login } : {}), mru: PPPOE_MTU, dns: true }];
    });
  }

  protected override pppEvent(kind: 'up' | 'down' | 'failed', s: PppSession, why?: string): void {
    const name = s.link?.nameif ?? s.ether.name;
    this.log.push(kind === 'up' ? `%FW-6-403504: PPPoE:PPP link up: address ${s.local} on interface ${name}` : `%FW-4-403503: PPPoE:PPP link down:${why ?? ''} on interface ${name}`);
  }

  /** TLS on 443 is answered where VPN clients may connect. */
  protected override acceptsConnection(p: TcpPacket): boolean {
    return (p.dstPort === VPN_PORT && this.users.enabled.size > 0) || super.acceptsConnection(p);
  }

  protected override applicationData(conn: Tcb, data: TcpData): void {
    if (data.app !== 'https' || conn.active) return super.applicationData(conn, data);
    const iface = this.interfaces.find((i) => i.nameif && this.localFor(i, conn.local) === conn.local);
    if (!iface || !this.users.enabled.has(iface.nameif!)) return;
    if (data.tls === 'ClientHello') {
      const tls = new TlsSession('server', `${this.secretSeed}|${conn.remote}|${conn.remotePort}|${this.now}`);
      if (!tls.finish(data.share)) return;
      this.portal.set(conn, tls);
      const point = this.pki.trustpoints.get(this.sslTrust ?? '');
      const chain = this.pki.chainOf(point);
      const own = chain[0];
      const certificate = own ? { cn: commonName(own.subject), san: own.san ?? [], issuer: own.issuer, expires: own.to, chain } : { cn: this.hostname, san: [conn.local], issuer: this.hostname, expires: PKI_EPOCH + 3650 * DAY };
      this.tcpSend(conn, { app: 'https', tls: 'ServerHello', text: 'ServerHello', share: tls.share });
      return this.tcpSend(conn, { app: 'https', tls: 'Certificate', text: JSON.stringify(certificate), certificate, ...(own ? { proof: tls.prove(this.pki.secretOf(point!)!) } : {}) });
    }
    const tls = this.portal.get(conn);
    const m = tls?.open(data)?.vpn;
    if (!tls || m?.op !== 'login') return;
    const reply = (r: VpnControl) => this.tcpSend(conn, tls.seal({ app: 'https', text: '', vpn: r }));
    let subject: string | undefined;
    if (m.cert?.length) {
      const wrong = this.pki.problem(m.cert) ?? (tls.proves(m.cert[0]!, m.proof) ? undefined : 'its key is not there');
      if (wrong) this.log.push(`%FW-3-717009: Certificate validation failed for ${m.cert[0]!.subject}: ${wrong}`);
      else subject = m.cert[0]!.subject;
    }
    this.users.login(iface, { ip: conn.remote, port: conn.remotePort }, m, reply, tls.tunnelKeys(), 'ssl-client', subject);
  }

  private bringUp(egress: Interface, peer: Ipv4Address): void {
    const entry = this.vpn.entryFor(peer, egress.nameif ?? '');
    if (entry && !this.failover.passive) this.vpn.initiate(entry, egress.nameif!);
  }

  /** `service-type` says who may manage the firewall, once logins are authorized. */
  protected override checkLogin(line: 'console' | 'vty', protocol: Transport | 'console', username: string | undefined, password: string | undefined): LoginResult {
    const result = super.checkLogin(line, protocol, username, password);
    const service = this.users.attributes.get(username ?? '')?.service;
    return result.ok && service === 'remote-access' && this.aaa.authorization.size > 0 ? { ok: false, reason: '% Authorization failed.' } : result;
  }

  /** The web filter said no: both ends get a reset. */
  private refuse(c: FwConn): void {
    const { toOpener, toResponder } = resets(c);
    this.leave(toOpener, c.inIf, c.inVpn);
    this.leave(toResponder, c.outIf, c.outVpn);
  }

  /** Whether a packet addressed to the firewall itself is let in. */
  private localAllowed(iface: Interface, p: IpPacket, tunnelled = false): boolean {
    const control = this.engine.policy.acls.get(this.engine.groups.control.get(iface.nameif ?? '') ?? '');
    if (control && this.engine.policy.check(control, p)?.action === 'deny') return false;
    const six = isV6(p.src);
    const inner = this.admin.managementAccess === undefined ? undefined : this.interfaceNamed(this.admin.managementAccess);
    const reached = tunnelled && inner && !six && inner.ip?.address === p.dst;
    const matches = (r: { network: Ipv4Address; prefix: number; nameif: string }) => (r.nameif === iface.nameif || (reached === true && r.nameif === inner!.nameif)) && isV6(r.network) === six && (six ? ipv6InPrefix(p.src, r.network, r.prefix) : networkAddress(p.src, r.prefix) === r.network);
    // Only the address of the interface the packet came in by: the others are "behind" the firewall.
    const own = six ? this.ipv6.ownsOn(iface, p.dst) : iface.ip?.address === p.dst || reached === true;
    if (p.kind === 'icmp') {
      if (p.type !== 'echo-request') return true;
      if (!own) return false;
      const rules = this.icmpRules.filter((r) => r.nameif === iface.nameif && isV6(r.network) === six);
      return !rules.length || rules.find(matches)?.action === 'permit';
    }
    if (p.kind !== 'tcp') return true;
    if (this.tcp.find(p.dst, p.dstPort, p.src, p.srcPort)) return true;
    if (own && p.flags === 'syn') {
      if (p.dstPort === BGP_PORT && !six) return true;
      if (p.dstPort === VPN_PORT && this.users.enabled.has(iface.nameif ?? '')) return true;
      if (p.dstPort === 80 && this.pki.serving) return true;
      if (this.management.some((r) => SERVICE_PORTS[r.service].includes(p.dstPort) && matches(r))) return true;
    }
    this.log.push(`%FW-3-710003: TCP access denied by ACL from ${p.src}/${p.srcPort} to ${iface.nameif}:${p.dst}/${p.dstPort}`);
    return false;
  }

  protected override answersArpFor(iface: Interface, ip: Ipv4Address): boolean {
    return !this.failover.passive && !this.admin.noProxyArp.has(iface.nameif ?? '') && this.engine.nat.answersFor(iface, ip);
  }

  protected override answersNdFor(iface: Interface, address: string): boolean {
    return !this.failover.passive && !this.failover.negotiating && this.engine.nat.answersFor(iface, address);
  }

  // ---------------------------------------------------------------- rounds and timers

  protected override get trackTag(): string {
    return 'FW-6-622001';
  }

  /** Out of the named interface, through the provider behind it, whatever the routing table says now. */
  protected override slaPing(target: Ipv4Address, source: string | undefined): (() => number | undefined) | undefined {
    const iface = this.findIface(source ?? '');
    if (!iface?.isUp || !iface.ip || this.failover.passive) return undefined;
    const path = this.pathVia(iface, target);
    return path?.iface === iface ? this.probe(target, undefined, path) : undefined;
  }

  protected override get routingSuspended(): boolean {
    return this.failover.passive;
  }

  override tick(): void {
    this.tickSwitching();
    this.failover.tick();
    if (!this.failover.passive) {
      this.vpn.tick();
      this.users.tick();
      this.pki.tick();
    }
    super.tick();
  }

  override settle(): boolean {
    const bundles = this.settleSwitching();
    const failover = this.failover.settle();
    const vpn = !this.failover.passive && this.vpn.settle();
    const users = !this.failover.passive && this.users.settle();
    const tunnels = this.tunnels.settle();
    return super.settle() || bundles || failover || vpn || users || tunnels;
  }

  /** Brings the DHCP pools and relays in line with `dhcpd` and `dhcprelay`. */
  serveDhcp(): void {
    this.admin.serve(this.dhcpServer, (n) => this.interfaceNamed(n));
    for (const n of this.admin.relay.enabled) {
      const i = this.interfaceNamed(n);
      if (i) i.helpers = this.admin.relay.servers.map((x) => x.ip);
    }
  }

  override runTimers(): boolean {
    if (this.admin.dhcpd.enabled.size) this.serveDhcp();
    if (!this.failover.passive) this.engine.expire();
    this.threats.expire();
    this.engine.sandbox.finish();
    if (!this.failover.passive) this.resolveObjects();
    return super.runTimers();
  }

  /** Asks for the addresses of `fqdn` objects now and then. */
  resolveObjects(only?: string): void {
    if (this.resolving || !this.dns.nameServers.length) return;
    this.resolving = true;
    for (const o of this.engine.policy.networks.values()) {
      const v = o.value;
      if (v?.k !== 'fqdn' || (only !== undefined && only !== o.name) || v.next > this.now) continue;
      v.next = this.now + 60_000;
      const found: string[] = [];
      let ttl = 240;
      for (const type of v.only === 6 ? (['AAAA'] as const) : v.only === 4 ? (['A'] as const) : (['A', 'AAAA'] as const)) {
        const r = this.dnsQuery(this.dns.nameServers[0]!, v.name, type);
        if (r.status !== 'answer') break;
        for (const a of r.reply.answers ?? []) {
          if (a.type !== type) continue;
          found.push(a.data);
          ttl = Math.min(ttl, a.ttl ?? 240);
        }
      }
      // An unanswered question keeps what was known.
      if (found.length) Object.assign(v, { ips: found, next: this.now + Math.max(60, ttl) * 1000 });
    }
    this.resolving = false;
  }
  private resolving = false;

  // ---------------------------------------------------------------- failover

  private takeRole(active: boolean, macs: Record<string, MacAddress>): void {
    for (const i of this.interfaces) {
      if (i.failoverIp) i.ip = { address: active ? i.failoverIp.active : i.failoverIp.standby, prefix: i.failoverIp.prefix };
      if (i.kind === 'physical' && macs[i.name]) i.mac = macs[i.name]!;
    }
    this.shareMacs();
    if (active) this.pppoe.adopt(this.dialMirror);
    else {
      const own = this.pppoe.abandon();
      if (own.length) this.dialMirror = own;
    }
    if (this.failover.negotiating) return;
    if (active) for (const c of this.engine.conns.values()) c.replicated = undefined;
    for (const i of this.ipInterfaces()) {
      // Gratuitous ARP: switches learn the new port, hosts the new address.
      this.transmitL3(i, BROADCAST_MAC, { kind: 'arp', op: 'request', senderMac: i.mac, senderIp: i.ip!.address, targetMac: '0000.0000.0000', targetIp: i.ip!.address });
    }
  }

  private exportState(): SharedState {
    return {
      conns: [...this.engine.conns.values()].map((c) => ({ ...c, classes: undefined, fin: { ...c.fin }, inIf: c.inIf.name, outIf: c.outIf.name })),
      xlates: this.engine.nat.xlates.map((x) => ({ ...x })),
      tunnels: [...this.vpn.tunnels.values()].filter((t) => t.state === 'up').map((t) => ({ ...t, sent: { ...t.sent }, received: { ...t.received } })),
      users: [...this.users.sessions.values()].map((s) => ({ ...s, sent: { ...s.sent }, received: { ...s.received } })),
      dials: this.pppoe.mirror(),
      arp: [...this.arpTable].map(([ip, e]) => ({ ip, mac: e.mac, iface: e.iface.name })),
    };
  }

  private importState(s: SharedState): void {
    this.engine.restore(
      s.conns.flatMap((c) => {
        const [inIf, outIf] = [this.findIface(c.inIf), this.findIface(c.outIf)];
        return inIf && outIf ? [{ ...c, inIf, outIf, replicated: true }] : [];
      }),
      s.xlates,
    );
    this.vpn.tunnels.clear();
    for (const t of s.tunnels) this.vpn.tunnels.set(t.peer, t);
    this.dialMirror = s.dials;
    this.users.sessions.clear();
    for (const u of s.users) this.users.sessions.set(u.address, u);
    for (const a of s.arp) {
      const iface = this.findIface(a.iface);
      if (iface && !this.arpTable.has(a.ip)) this.arpTable.set(a.ip, { mac: a.mac, iface, learnedAt: this.now } satisfies ArpEntry);
    }
  }
}
