import { flowTrace } from '../core/flow-trace';
import { BROADCAST_MAC, networkAddress, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { Frame, IpPacket, Packet, TcpData, TcpPacket, VpnControl } from '../core/frames';
import type { Tcb } from '../core/tcp';
import { RemoteAccess, VPN_PORT, type VpnUserSession } from '../security/remote-access';
import { ThreatDetection } from '../security/threats';
import type { AaaMethod } from '../services/aaa';
import { PPPOE_MTU, type PppoeClientSpec, type PppSession } from '../services/pppoe';
import { FirewallEngine, resets, type DropCode, type FwConn } from '../security/engine';
import { Failover } from '../security/failover';
import type { Xlate } from '../security/nat';
import { Vpn, type Tunnel } from '../security/vpn';
import { BGP_PORT } from '../routing/bgp';
import type { Interface } from './device';
import { LIMITED_BROADCAST, type ArpEntry } from './ip-device';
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

/** Refusals that look like somebody trying doors. */
const SCANS = new Set<DropCode>(['acl-drop', 'level-drop', 'to-the-box', 'inspect-icmp']);
const sizeOf = (p: IpPacket): number => (p.kind === 'tcp' ? 40 + (p.data?.text.length ?? 0) : 28 + (p.kind === 'icmp' ? (p.bytes ?? 32) : 48));

const SERVICE_PORTS: Record<ManagementRule['service'], number[]> = { ssh: [22, 830], telnet: [23], http: [80, 443] };
/** Above this many connections the standby is brought up to date once a round, not after every change. */
const LIVE_REPLICATION = 200;

interface SharedState {
  conns: (Omit<FwConn, 'inIf' | 'outIf'> & { inIf: string; outIf: string })[];
  xlates: Xlate[];
  tunnels: Tunnel[];
  users: VpnUserSession[];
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
  override readonly platform = 'CNETLAB FW-1000';
  override readonly software = 'CNETLAB Firewall Software, Version 9.16(4), RELEASE SOFTWARE';
  /** The running-config as the other unit of a pair may copy it, and how a copy is applied. Set by the CLI module. */
  static sharedConfig?: (d: Firewall) => string;
  static applyShared?: (d: Firewall, text: string) => void;

  readonly management: ManagementRule[] = [];
  readonly icmpRules: IcmpRule[] = [];
  readonly engine: FirewallEngine = new FirewallEngine(
    {
      now: () => this.now,
      log: (line) => void this.log.push(line),
      path: (dst) => this.lookup(dst),
      owns: (ip) => this.ownsIp(ip),
      vpnPeer: (egress, p) => (this.users.sessions.get(p.dst)?.iface === egress.nameif ? p.dst : this.vpn.match(egress, p)?.peer),
      vpnReady: (egress, peer, ask) => {
        if (this.users.sessions.has(peer)) return true;
        if (ask) this.bringUp(egress, peer);
        return this.vpn.isUp(peer);
      },
      vpnBypass: () => this.vpn.permitVpn,
      localAllowed: (ingress, p) => this.localAllowed(ingress, p),
      changed: () => {
        if (this.engine.conns.size < LIVE_REPLICATION) this.failover.replicate();
      },
      refused: (ingress, p, why) => {
        if (SCANS.has(why)) this.threats.refused(p.src, p.dst, 'dstPort' in p ? p.dstPort : undefined, ingress.nameif ?? ingress.name);
      },
    },
    (nameif) => this.interfaceNamed(nameif)?.ip?.address,
  );
  readonly vpn: Vpn = new Vpn({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    policy: this.engine.policy,
    interfaceNamed: (n) => this.interfaceNamed(n),
    send: (iface, peer, ike) => {
      if (iface.ip) this.sendIp({ kind: 'udp', src: iface.ip.address, dst: peer, ttl: 255, srcPort: 500, dstPort: 500, ike });
    },
    schedule: (ms, label, run) => this.schedule(ms, label, run),
    cancel: (e) => this.cancel(e),
  });
  /** Staff connecting from home. */
  readonly users: RemoteAccess = new RemoteAccess({
    now: () => this.now,
    log: (line) => void this.log.push(line),
    policy: this.engine.policy,
    pools: this.pools,
    interfaceNamed: (n) => this.interfaceNamed(n),
    busy: (ip) => this.ownsIp(ip),
    authenticate: (profile, username, password, done) => {
      const methods: AaaMethod[] = [...(profile.servers ? [{ kind: 'group' as const, group: profile.servers }] : []), ...(!profile.servers || profile.fallback ? [{ kind: 'local' as const }] : [])];
      this.aaa.authenticate(methods, { username, password }, (o) => done(o.status === 'error' && !profile.servers ? 'fail' : o.status));
    },
    send: (iface, dst, dstPort, dtls) => {
      if (iface.ip) this.sendIp({ kind: 'udp', src: iface.ip.address, dst, ttl: 255, srcPort: VPN_PORT, dstPort, dtls });
    },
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
  }

  interfaceNamed(nameif: string): Interface | undefined {
    return this.interfaces.find((i) => i.nameif === nameif);
  }

  /** An interface without a name does not take part in anything. */
  override ipInterfaces(): Interface[] {
    return super.ipInterfaces().filter((i) => i.nameif !== undefined);
  }

  override get imageName(): string {
    return 'cnetlab-fw-9.16.4.bin';
  }

  // ---------------------------------------------------------------- packets

  protected override receiveL3(iface: Interface, frame: Frame): void {
    const p = frame.payload;
    if (p.kind === 'udp' && p.failover) return this.failover.receive(iface, p.failover);
    if (!iface.nameif || p.kind === 'icmpv6') return;
    if (this.failover.negotiating) return;
    if (this.failover.passive && (p.kind === 'ospf' || p.kind === 'eigrp' || (p.kind === 'udp' && p.rip))) return;
    super.receiveL3(iface, frame);
  }

  protected override transmitL3(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac?: MacAddress): void {
    if (!iface.nameif) return;
    super.transmitL3(iface, dstMac, payload, srcMac);
  }

  protected override intercept(iface: Interface, p: IpPacket, frame: Frame): boolean {
    if (frame.dst === BROADCAST_MAC || p.dst === LIMITED_BROADCAST) return false;
    if (p.kind === 'esp' && this.ownsIp(p.dst)) {
      const inner = this.vpn.decapsulate(iface, p, 57);
      if (inner) this.pass(iface, inner, p.src);
      return true;
    }
    if (this.failover.passive && !this.ownsIp(p.dst)) return true;
    if (p.kind === 'udp' && p.dtls && iface.ip?.address === p.dst) {
      if (this.failover.passive || !this.users.enabled.has(iface.nameif!)) return true;
      const got = this.users.receive(iface, p, p.dtls.inner ? sizeOf(p.dtls.inner) : 0);
      if (got && !got.allowed) {
        this.engine.drops.set('vpn-filter', (this.engine.drops.get('vpn-filter') ?? 0) + 1);
        this.log.push(`%FW-4-106103: vpn-filter denied ${got.inner.kind} for user '${got.session.user}' ${got.inner.src} -> ${got.inner.dst}`);
      } else if (got) this.pass(iface, got.inner, got.session.address);
      return true;
    }
    this.pass(iface, p);
    return true;
  }

  private pass(iface: Interface, p: IpPacket, vpn?: Ipv4Address): void {
    const v = this.engine.process(iface, p, { vpn });
    if (v.local) {
      if (p.kind === 'udp' && p.ike) return this.vpn.receive(iface, p.src, p.ike);
      return this.deliverLocal(p);
    }
    if (v.drop) {
      this.ipStats.denied++;
      if (v.drop === 'no-route') this.ipStats.noRoute++;
      if (v.drop === 'ttl-exceeded') this.icmpError('time-exceeded', p, iface);
      if ((v.drop === 'web-filter' || v.drop === 'ips-drop') && v.conn) this.refuse(v.conn);
      return;
    }
    const { out, path, egress } = v;
    if (!out || !path || !egress) return;
    if (p.flow !== undefined) {
      flowTrace.hop(iface, 'input', p);
      flowTrace.hop(egress, 'output', out);
    }
    this.ipStats.forwarded++;
    this.leave(this.fitMss(out), egress, v.conn?.outVpn);
  }

  /** Puts a packet on its way, through the tunnel when its connection belongs in one. */
  private leave(p: IpPacket, egress: Interface, peer: Ipv4Address | undefined): void {
    if (!peer) {
      const path = this.lookup(p.dst);
      if (path) this.output(p, path, false);
      return;
    }
    if (this.users.carry(peer, p, sizeOf(p))) return;
    const sealed = this.vpn.encapsulate(peer, p, sizeOf(p));
    if (!sealed) {
      // The packet that wakes the tunnel is lost, as the one that triggers ARP is.
      this.engine.drops.set('vpn-down', (this.engine.drops.get('vpn-down') ?? 0) + 1);
      return this.bringUp(egress, peer);
    }
    const path = this.lookup(peer);
    if (path) this.output(sealed, path, false);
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
    const m = data.vpn;
    if (m?.op !== 'login') return super.applicationData(conn, data);
    const iface = this.interfaces.find((i) => i.nameif && i.ip?.address === conn.local);
    const reply = (r: VpnControl) => this.tcpSend(conn, { app: 'https', text: 'x'.repeat(180), vpn: r });
    if (iface && this.users.enabled.has(iface.nameif!)) this.users.login(iface, { ip: conn.remote, port: conn.remotePort }, m, reply);
  }

  private bringUp(egress: Interface, peer: Ipv4Address): void {
    const entry = this.vpn.maps.find((e) => e.peer === peer && e.map === this.vpn.mapOn.get(egress.nameif ?? ''));
    if (entry && !this.failover.passive) this.vpn.initiate(entry, egress.nameif!);
  }

  /** The web filter said no: both ends get a reset. */
  private refuse(c: FwConn): void {
    const { toOpener, toResponder } = resets(c);
    this.leave(toOpener, c.inIf, c.inVpn);
    this.leave(toResponder, c.outIf, c.outVpn);
  }

  /** Whether a packet addressed to the firewall itself is let in. */
  private localAllowed(iface: Interface, p: IpPacket): boolean {
    const matches = (r: { network: Ipv4Address; prefix: number; nameif: string }) => r.nameif === iface.nameif && networkAddress(p.src, r.prefix) === r.network;
    // Only the address of the interface the packet came in by: the others are "behind" the firewall.
    const own = iface.ip?.address === p.dst;
    if (p.kind === 'icmp') {
      if (p.type !== 'echo-request') return true;
      if (!own) return false;
      const rules = this.icmpRules.filter((r) => r.nameif === iface.nameif);
      return !rules.length || rules.find(matches)?.action === 'permit';
    }
    if (p.kind !== 'tcp') return true;
    if (this.tcp.find(p.dst, p.dstPort, p.src, p.srcPort)) return true;
    if (own && p.flags === 'syn') {
      if (p.dstPort === BGP_PORT) return true;
      if (p.dstPort === VPN_PORT && this.users.enabled.has(iface.nameif ?? '')) return true;
      if (this.management.some((r) => SERVICE_PORTS[r.service].includes(p.dstPort) && matches(r))) return true;
    }
    this.log.push(`%FW-3-710003: TCP access denied by ACL from ${p.src}/${p.srcPort} to ${iface.nameif}:${p.dst}/${p.dstPort}`);
    return false;
  }

  protected override answersArpFor(iface: Interface, ip: Ipv4Address): boolean {
    return !this.failover.passive && this.engine.nat.answersFor(iface, ip);
  }

  // ---------------------------------------------------------------- rounds and timers

  protected override get trackTag(): string {
    return 'FW-6-622001';
  }

  /** Out of the named interface, through the provider behind it, whatever the routing table says now. */
  protected override slaPing(target: Ipv4Address, source: string | undefined): (() => number | undefined) | undefined {
    const iface = this.findIface(source ?? '');
    if (!iface?.isUp || !iface.ip || this.failover.passive) return undefined;
    const near = networkAddress(target, iface.ip.prefix) === networkAddress(iface.ip.address, iface.ip.prefix);
    const route = [...this.staticRoutes, ...this.extraStatics()]
      .filter((r) => r.nextHop && networkAddress(target, r.prefix) === r.network && (r.exitInterface === iface.name || (!r.exitInterface && networkAddress(r.nextHop, iface.ip!.prefix) === networkAddress(iface.ip!.address, iface.ip!.prefix))))
      .sort((a, b) => b.prefix - a.prefix)[0];
    const arpTarget = near || iface.overlay ? target : route?.nextHop;
    return arpTarget ? this.probe(target, undefined, { route: { code: 'S', network: target, prefix: 32, ad: 1, metric: 0, iface }, iface, arpTarget }) : undefined;
  }

  protected override get routingSuspended(): boolean {
    return this.failover.passive;
  }

  override tick(): void {
    this.failover.tick();
    if (!this.failover.passive) {
      this.vpn.tick();
      this.users.tick();
    }
    super.tick();
  }

  override settle(): boolean {
    const failover = this.failover.settle();
    const vpn = !this.failover.passive && this.vpn.settle();
    const users = !this.failover.passive && this.users.settle();
    return super.settle() || failover || vpn || users;
  }

  override runTimers(): boolean {
    if (!this.failover.passive) this.engine.expire();
    this.threats.expire();
    return super.runTimers();
  }

  // ---------------------------------------------------------------- failover

  private takeRole(active: boolean, macs: Record<string, MacAddress>): void {
    for (const i of this.interfaces) {
      if (i.failoverIp) i.ip = { address: active ? i.failoverIp.active : i.failoverIp.standby, prefix: i.failoverIp.prefix };
      if (i.kind === 'physical' && macs[i.name]) i.mac = macs[i.name]!;
    }
    for (const i of this.interfaces) if (i.parent) i.mac = i.parent.mac;
    if (this.failover.negotiating) return;
    if (active) for (const c of this.engine.conns.values()) c.replicated = undefined;
    for (const i of this.ipInterfaces()) {
      // Gratuitous ARP: switches learn the new port, hosts the new address.
      this.transmitL3(i, BROADCAST_MAC, { kind: 'arp', op: 'request', senderMac: i.mac, senderIp: i.ip!.address, targetMac: '0000.0000.0000', targetIp: i.ip!.address });
    }
  }

  private exportState(): SharedState {
    return {
      conns: [...this.engine.conns.values()].map((c) => ({ ...c, fin: { ...c.fin }, inIf: c.inIf.name, outIf: c.outIf.name })),
      xlates: this.engine.nat.xlates.map((x) => ({ ...x })),
      tunnels: [...this.vpn.tunnels.values()].filter((t) => t.state === 'up').map((t) => ({ ...t, sent: { ...t.sent }, received: { ...t.received } })),
      users: [...this.users.sessions.values()].map((s) => ({ ...s, sent: { ...s.sent }, received: { ...s.received } })),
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
    this.users.sessions.clear();
    for (const u of s.users) this.users.sessions.set(u.address, u);
    for (const a of s.arp) {
      const iface = this.findIface(a.iface);
      if (iface && !this.arpTable.has(a.ip)) this.arpTable.set(a.ip, { mac: a.mac, iface, learnedAt: this.now } satisfies ArpEntry);
    }
  }
}
