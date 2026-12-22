import { flowTrace } from '../core/flow-trace';
import { BROADCAST_MAC, networkAddress, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { Frame, IpPacket, Packet } from '../core/frames';
import { FirewallEngine, resets, type FwConn } from '../security/engine';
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

const SERVICE_PORTS: Record<ManagementRule['service'], number[]> = { ssh: [22, 830], telnet: [23], http: [80, 443] };
/** Above this many connections the standby is brought up to date once a round, not after every change. */
const LIVE_REPLICATION = 200;

interface SharedState {
  conns: (Omit<FwConn, 'inIf' | 'outIf'> & { inIf: string; outIf: string })[];
  xlates: Xlate[];
  tunnels: Tunnel[];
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
      vpnPeer: (egress, p) => this.vpn.match(egress, p)?.peer,
      vpnReady: (egress, peer, ask) => {
        if (ask) this.bringUp(egress, peer);
        return this.vpn.isUp(peer);
      },
      vpnBypass: () => this.vpn.permitVpn,
      localAllowed: (ingress, p) => this.localAllowed(ingress, p),
      changed: () => {
        if (this.engine.conns.size < LIVE_REPLICATION) this.failover.replicate();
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
      if (v.drop === 'web-filter' && v.conn) this.refuse(v.conn);
      return;
    }
    const { out, path, egress } = v;
    if (!out || !path || !egress) return;
    if (p.flow !== undefined) {
      flowTrace.hop(iface, 'input', p);
      flowTrace.hop(egress, 'output', out);
    }
    this.ipStats.forwarded++;
    this.leave(out, egress, v.conn?.outVpn);
  }

  /** Puts a packet on its way, through the tunnel when its connection belongs in one. */
  private leave(p: IpPacket, egress: Interface, peer: Ipv4Address | undefined): void {
    if (!peer) {
      const path = this.lookup(p.dst);
      if (path) this.output(p, path, false);
      return;
    }
    const sealed = this.vpn.encapsulate(peer, p, p.kind === 'tcp' ? 40 + (p.data?.text.length ?? 0) : 28 + (p.kind === 'icmp' ? (p.bytes ?? 32) : 48));
    if (!sealed) {
      // The packet that wakes the tunnel is lost, as the one that triggers ARP is.
      this.engine.drops.set('vpn-down', (this.engine.drops.get('vpn-down') ?? 0) + 1);
      return this.bringUp(egress, peer);
    }
    const path = this.lookup(peer);
    if (path) this.output(sealed, path, false);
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
    if (!this.failover.passive) this.vpn.tick();
    super.tick();
  }

  override settle(): boolean {
    const failover = this.failover.settle();
    const vpn = !this.failover.passive && this.vpn.settle();
    return super.settle() || failover || vpn;
  }

  override runTimers(): boolean {
    if (!this.failover.passive) this.engine.expire();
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
    for (const a of s.arp) {
      const iface = this.findIface(a.iface);
      if (iface && !this.arpTable.has(a.ip)) this.arpTable.set(a.ip, { mac: a.mac, iface, learnedAt: this.now } satisfies ArpEntry);
    }
  }
}
