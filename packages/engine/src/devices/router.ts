import { packetFate } from '../core/packet-fate';
import { Cme } from '../services/cme';
import type { Tcb } from '../core/tcp';
import { isIpv6Packet, type Frame, type IpPacket, type Ipv6Packet, type PppoePacket, type TcpData, type UdpPacket } from '../core/frames';
import { type Ipv4Address } from '../core/addressing';
import { nthPrefix } from '../services/dhcp6';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { evaluateAcl, evaluateAcl6 } from '../services/acl';
import { ZonePolicy } from '../security/zone-policy';
import { IosVpn, rangeOf } from '../security/ios-vpn';
import { NATT_PORT, selectorText } from '../security/vpn';
import { ESP_OVERHEAD, Tunnels } from '../services/tunnels';
import { isV6, toIp, toIpv6 } from '../ipv6/convert';
import { packetBytes } from '../services/qos';
import { displayIfName, normaliseIfName, shortName, type Interface } from './device';
import { ipMtu, type Resolved, type StaticRoute } from './ip-device';
import { L3Device } from './l3-device';
import { Bundles, type ChannelView } from '../switching/etherchannel';
import { Pppoe, PPPOE_MTU, type PppoeClientSpec, type PppoeServerSpec, type PppSession } from '../services/pppoe';
import type { AaaMethod } from '../services/aaa';
import { parseLayout, portNames, setPortType, type PortPlan, type PortType } from './ports';

/** `bba-group pppoe <name>` on a provider's access router. */
export interface BbaGroup {
  name: string;
  /** `virtual-template <n>`. */
  template?: number;
  /** `sessions per-mac limit <n>`. */
  perMac?: number;
  acName?: string;
  service?: string;
}

/**
 * An IOS-style router. Physical GigabitEthernet ports start shut down, like a fresh ISR.
 * Supports 802.1Q sub-interfaces for router-on-a-stick and loopbacks, NAT/PAT, QoS and Call
 * Manager Express, on top of the routing, redundancy and access lists of {@link L3Device}.
 */
export class Router extends L3Device {
  readonly kind: 'router' | 'firewall' = 'router';
  readonly defaultHostname: string = 'Router';
  readonly platform: string = 'Cisco CISCO2911/K9';
  readonly software: string = 'Cisco IOS Software, C2900 Software (C2900-UNIVERSALK9-M), Version 15.7(3)M3, RELEASE SOFTWARE (fc2)';
  readonly cme = new Cme(this);
  protected override get listeningPorts() {
    return this.cme.enabled && this.cme.source ? [...super.listeningPorts,2000] : super.listeningPorts;
  }
  protected override connectionClosed(t:Tcb) { this.cme.drop(t); }
  protected override applicationData(t:Tcb,data:TcpData) {
    if(data.app==='sccp') this.cme.receive(t,data.text,this.now);
  }
  override runTimers(): boolean {
    this.cme.expire(this.now);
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

  /** The zone-based policy firewall. */
  readonly zones = new ZonePolicy({
    aclPermits: (name, p) => {
      const six = isV6(p.src) ? this.acls6.get(name) : undefined;
      if (six) return evaluateAcl6(six, toIpv6(p)!) === 'permit';
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    now: () => this.now,
    log: (line) => void this.log.push(line),
  });

  protected override crosses(from: Interface | undefined, to: Interface, p: IpPacket): boolean {
    return this.zones.allows(from, to, p);
  }

  protected override admits(iface: Interface, p: IpPacket, frame: Frame): boolean {
    if (!this.zones.active || iface.zone === undefined) return true;
    const ours = frame.dst !== iface.mac || this.ownsIp(p.dst) || this.ownsVirtualIp(p.dst);
    // Behind port translation our address also serves hosts inside: those packets are forwarded, not ours.
    if (!ours || (this.ownsIp(p.dst) && this.natInbound(iface, p).dst !== p.dst)) return true;
    return this.zones.allows(iface, undefined, p);
  }

  protected override interceptIpv6(iface: Interface, p: Ipv6Packet): boolean {
    return this.ipv6.owns(p.dst) && !this.zones.allows(iface, undefined, toIp(p));
  }

  /** Most GigabitEthernet ports a router model in the simulator carries (with NIM modules). */
  static readonly MAX_PORTS = 8;

  /** Most ports with modules of any kind. */
  static readonly MAX_WITH_MODULES: number = 24;

  constructor(hostname: string, plan: PortPlan = 3, family: 'router' | 'firewall' = 'router') {
    super(hostname);
    for (const { name, type } of portNames(parseLayout(family, plan), 0)) setPortType(this.addInterface(name, false), type);
  }

  /** Adds `count` ports (shut down, like a new NIM): up to {@link Router.MAX_PORTS} of copper, more with SFP or QSFP modules. */
  addPorts(count: number, type: PortType = 'ge'): Interface[] {
    return this.addModule(count, type, 0, type === 'ge' ? Router.MAX_PORTS : Router.MAX_WITH_MODULES, false);
  }

  // ---------------------------------------------------------------- tunnels and IPsec

  /** Something no other device has: what keys are made from. */
  protected get secretSeed(): string {
    return `${this.interfaces[0]!.mac}|${this.hostname}`;
  }

  /** The router that routes for a VRF, or this one. */
  private side(vrf: string | undefined): Router | undefined {
    return vrf === undefined ? this : (this.vrfs.get(vrf) as Router | undefined);
  }

  /** Sends a packet by our routing table, as if we had made it. */
  launch(p: IpPacket): void {
    this.sendIp(p);
  }

  readonly tunnels: Tunnels = new Tunnels({
    interfaces: () => this.interfaces,
    findIface: (name) => this.findIface(name),
    now: () => this.now,
    log: (line) => void this.log.push(line),
    way: (dst, vrf) => this.side(vrf)?.lookup(dst)?.iface,
    launch: (p, vrf) => this.side(vrf)?.launch(p),
    deliver: (i, frame) => this.receiveL3(i, frame),
    seal: (i, p) => {
      const e = this.ipsec.entries.find((x) => x.tunnel === i.name);
      if (e) this.side(i.tunnel!.vrf)?.seal(e, i, isIpv6Packet(p) ? toIp(p) : p);
    },
    secured: (i) => i.tunnel?.destination !== undefined && this.ipsec.isUp(i.tunnel.destination),
    mtu: (i) => ipMtu(i),
    secure: (i, nbma) => {
      if (this.ipsec.isUp(nbma)) return true;
      this.tunnels.call(i, nbma);
      const e = this.ipsec.entries.find((x) => x.tunnel === i.name && x.peers.includes(nbma));
      if (e) this.ipsec.start(e, i);
      return false;
    },
    route: (i, to) => {
      const box = this.side(i.vrf) ?? this;
      if (box.ownsIp(to)) return { ours: true, tunnel: false, nextHop: to, network: to, prefix: 32 };
      const way = box.lookup(to);
      return way && { ours: false, tunnel: way.iface === i, nextHop: way.arpTarget, network: way.route?.network ?? to, prefix: way.route?.prefix ?? 32 };
    },
  });

  readonly ipsec: IosVpn = new IosVpn({
    interfaces: () => this.interfaces,
    sourceOf: (i) => this.tunnels.sourceOf(i),
    farEnds: (i) => this.tunnels.farEnds(i),
    now: () => this.now,
    log: (line) => this.cryptoEvent(line),
    protects: (e, p) => {
      const i = this.ipsec.tunnelOf(e);
      if (i) return i.tunnel!.mode === 'ipsec' || (p.kind === i.tunnel!.mode && p.dst === e.peers[0] && p.src === this.tunnels.addressOf(i) && p.key === i.tunnel!.key);
      const acl = e.acl === undefined ? undefined : this.acls.get(e.acl);
      return acl !== undefined && evaluateAcl(acl, p) === 'permit';
    },
    selectors: (e) => {
      const text = ([from, to]: [bigint, bigint]) => selectorText({ six: false, from, to });
      const i = this.ipsec.tunnelOf(e);
      if (i) {
        const [own, far] = [this.tunnels.addressOf(i) ?? '0.0.0.0', e.peers[0]!];
        return i.tunnel!.mode === 'ipsec' ? [{ local: text([0n, 0xffffffffn]), remote: text([0n, 0xffffffffn]) }] : [{ local: text(rangeOf(own, '0.0.0.0')), remote: text(rangeOf(far, '0.0.0.0')) }];
      }
      return (this.acls.get(e.acl ?? '')?.entries ?? []).flatMap((x) => (x.action === 'permit' && x.dst ? [{ local: text(rangeOf(x.src.address, x.src.wildcard)), remote: text(rangeOf(x.dst.address, x.dst.wildcard)) }] : []));
    },
    pki: this.pki,
    seed: () => this.secretSeed,
    local: (iface) => this.cryptoAddress(iface),
    interfaceNamed: (n) => this.findIface(n),
    send: (iface, peer, ike, ports) => {
      const t = this.ipsec.entries.find((e) => e.peers.includes(peer) && e.tunnel !== undefined);
      const i = t && this.ipsec.tunnelOf(t);
      const src = i ? this.tunnels.addressOf(i) : this.cryptoAddress(iface);
      if (src) this.side(i ? i.tunnel!.vrf : iface.vrf)?.launch({ kind: 'udp', src, dst: peer, ttl: 255, srcPort: ports.local, dstPort: ports.remote, ike });
    },
    moved: () => {},
    schedule: (ms, label, run) => this.schedule(ms, label, run),
    cancel: (e) => this.cancel(e),
  });

  /** Where the tunnels of the crypto map on an interface start: its own address, or the one `local-address` names. */
  cryptoAddress(iface: Interface): Ipv4Address | undefined {
    const own = this.ipsec.localInterfaces.get(iface.cryptoMap ?? '');
    return own === undefined ? iface.ip?.address : this.findIface(own)?.ip?.address;
  }

  /** What the negotiation has to say, in the words of a router. */
  private cryptoEvent(line: string): void {
    const text = line.replace(/^%FW-\d-\d+: /, '');
    const peer = /Remote:([\d.]+)|IP = ([\d.]+)/.exec(text)?.slice(1).find(Boolean) ?? '';
    const v = this.ipsec.entries.find((e) => e.peers.includes(peer))?.ikev2 === undefined ? 1 : 2;
    const status = (word: string) => this.log.push(`%CRYPTO-5-${v === 2 ? 'IKEV2_' : ''}SESSION_STATUS: Crypto tunnel${v === 2 ? ' v2' : ''} is ${word}.  Peer ${peer}:500       Id: ${peer}`);
    if (/ SA UP\. /.test(text)) status('UP  ');
    else if (/ Session disconnected\. /.test(text)) status('DOWN');
    else if (/unknown SPI|failed authentication|does not protect/.test(text)) this.log.push(`%CRYPTO-4-RECVD_PKT_INV_SPI: decaps: ${text.replace(/^IPSEC: /, '')}`);
    if (/ SA UP\. | Session disconnected\. |^IPSEC/.test(text)) this.debug.event('crypto ipsec', `IPSEC: ${text.replace(/^IPSEC: /, '')}`);
    this.debug.event(v === 2 ? 'crypto ikev2' : 'crypto isakmp', `${v === 2 ? 'IKEv2' : 'ISAKMP'}: ${text}`);
  }

  private readonly toldClear = new Set<string>();

  protected override intercept(iface: Interface, p: IpPacket, frame: Frame): boolean {
    if (super.intercept(iface, p, frame)) return true;
    if (p.kind === 'gre' || p.kind === 'ipip') {
      if (!this.ownsIp(p.dst)) return false;
      this.tunnels.receive(p, iface.vrf);
      return true;
    }
    if (!this.ipsec.active) return false;
    const [esp, ike] = p.kind === 'esp' ? [p, undefined] : p.kind === 'udp' ? [p.esp, p.ike] : [undefined, undefined];
    if ((esp || ike) && this.ownsIp(p.dst)) {
      // Behind port translation the same address also serves a host inside.
      if (p.kind === 'udp' && this.nat.configured && this.natInbound(iface, p).dst !== p.dst) return false;
      const ports = p.kind === 'udp' ? { local: p.dstPort, remote: p.srcPort } : undefined;
      if (ike) this.tunnels.meet(p.src, p.dst);
      if (ike) this.ipsec.receive(iface, p.src, ike, ports);
      else this.unseal(iface, p.src, this.ipsec.decapsulate(iface, { ...esp!, src: p.src }, ports));
      return true;
    }
    if (!this.ipsec.expected(iface, p)) return false;
    const line = `%CRYPTO-4-RECVD_PKT_NOT_IPSEC: Rec'd packet not an IPSEC packet. (ip) vrf/dest_addr= ${iface.vrf ?? ''}/${p.dst}, src_addr= ${p.src}, prot= ${p.kind === 'icmp' ? 1 : p.kind === 'tcp' ? 6 : 17}`;
    if (!this.toldClear.has(line)) this.log.push(line);
    this.toldClear.add(line);
    return true;
  }

  /** What came out of ESP goes to its tunnel, or on as if it had come in by the interface. */
  private unseal(iface: Interface, peer: Ipv4Address, inner: IpPacket | undefined): void {
    if (!inner) return;
    const e = this.ipsec.entryTo(peer);
    const i = e && this.ipsec.tunnelOf(e);
    if (i?.tunnel!.mode === 'ipsec') return this.tunnels.arrive(i, isV6(inner.src) ? toIpv6(inner)! : inner);
    if (i) return inner.kind === 'gre' || inner.kind === 'ipip' ? this.tunnels.receive(inner, i.tunnel!.vrf, true) : undefined;
    const p = this.natInbound(iface, inner);
    if (this.ownsIp(p.dst)) this.deliverLocal(p);
    else this.forward(p, iface);
  }

  /** Puts a packet in ESP and sends it to the peer. While there is no tunnel the packet is lost, and asks for one. */
  seal(e: NonNullable<ReturnType<IosVpn['match']>>, egress: Interface, p: IpPacket): void {
    const peer = this.ipsec.peerOf(e)!;
    const sealed = this.ipsec.encapsulate(peer, p, packetBytes(p));
    if (!sealed) return this.ipsec.start(e, egress);
    const path = this.lookup(peer);
    if (path) super.output(sealed, path, false);
  }

  protected override linkMtu(iface: Interface, p: IpPacket): number {
    return ipMtu(iface) - (this.ipsec.active && this.ipsec.match(iface, p) ? ESP_OVERHEAD : 0);
  }

  protected override output(p: IpPacket, path: Resolved, ours = true): void {
    const plain = p.kind !== 'esp' && !(p.kind === 'udp' && (p.ike || (p.esp && p.srcPort === NATT_PORT)));
    const e = plain && this.ipsec.active ? this.ipsec.match(path.iface, p) : undefined;
    if (ours && this.zones.active && this.contextOf(path.iface) === this && !this.crosses(undefined, path.iface, p)) return;
    if (e) return this.seal(e, path.iface, p);
    super.output(p, path, ours);
  }

  protected override tickServices(): void {
    super.tickServices();
    this.tunnels.tick();
    if (this.zones.sessions.size) this.zones.tick();
    if (this.ipsec.active) this.ipsec.tick();
  }

  protected override settleServices(): boolean {
    const vpn = this.ipsec.active && this.ipsec.settle();
    const tunnels = this.tunnels.settle();
    return super.settleServices() || vpn || tunnels;
  }

  // ---------------------------------------------------------------- PPPoE

  /** `bba-group pppoe <name>`: which virtual template dial-up users get. */
  readonly bbaGroups = new Map<string, BbaGroup>();
  readonly pppoe: Pppoe = new Pppoe({
    hostname: () => this.hostname,
    now: () => this.now,
    frame: (ether, to, p) => this.transmitFrame(ether, to, p),
    deliver: (link, from, p) => this.receiveL3(link, { src: from, dst: link.mac, payload: p }),
    interfaceId: (link) => (this.ipv6.enabled(link) ? this.ipv6.linkLocal(link).replace(/^fe80::/, '') : undefined),
    clients: () => this.dialSpecs(),
    server: (ether) => this.serverSpec(ether),
    authenticate: (login, done) => {
      const methods: AaaMethod[] | undefined = this.aaa.newModel ? this.aaa.ppp.get('default') : [{ kind: 'local' }];
      if (!methods) return done(false);
      this.aaa.authenticate(methods, { ...login, portType: 'PPPoEoE' }, (o) => done(o.status === 'pass'));
    },
    busy: (ip) => this.ownsIp(ip),
    openLink: (spec, s) => this.cloneTemplate(spec, s),
    closeLink: (link) => {
      this.interfaces.splice(this.interfaces.indexOf(link), 1);
      this.log.push(`%LINK-3-UPDOWN: Interface ${link.name}, changed state to down`);
    },
    event: (kind, s, why) => this.pppEvent(kind, s, why),
  });

  protected pppEvent(kind: 'up' | 'down' | 'failed', s: PppSession, why?: string): void {
    if (kind === 'failed') {
      this.debug.event('ppp authentication', `PPP: ${s.link ? shortName(s.link.name) : 'ppp'} ${why}`);
      return;
    }
    if (s.role === 'server') {
      if (kind === 'up') this.log.push(`%LINK-3-UPDOWN: Interface ${s.link!.name}, changed state to up`, `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${s.link!.name}, changed state to up`);
      return;
    }
    const vi = `Vi${2 + [...this.pppoe.dials.keys()].indexOf(s.link!.name)}`;
    if (kind === 'up') this.log.push(`%DIALER-6-BIND: Interface ${vi} bound to profile ${shortName(s.link!.name)}`, `%LINEPROTO-5-UPDOWN: Line protocol on Interface Virtual-Access${vi.slice(2)}, changed state to up`);
    else this.log.push(`%DIALER-6-UNBIND: Interface ${vi} unbound from profile ${shortName(s.link!.name)}`, `%LINEPROTO-5-UPDOWN: Line protocol on Interface Virtual-Access${vi.slice(2)}, changed state to down`);
  }

  /** Dialer interfaces with a pool, and the Ethernet interface that dials for each pool. */
  protected dialSpecs(): PppoeClientSpec[] {
    return this.interfaces.flatMap((link): PppoeClientSpec[] => {
      const p = link.ppp;
      if (link.kind !== 'dialer' || !link.adminUp || !p?.encapsulation || p.dialerPool === undefined) return [];
      const ether = this.interfaces.find((i) => i.pppoe?.dialPool === p.dialerPool);
      if (!ether) return [];
      return [{
        ether,
        link,
        ...(p.chapPassword !== undefined ? { chap: { user: p.chapHost ?? this.hostname, password: p.chapPassword } } : {}),
        ...(p.papUser !== undefined ? { pap: { user: p.papUser, password: p.papPassword ?? '' } } : {}),
        mru: Math.min(PPPOE_MTU, link.mtu ?? PPPOE_MTU),
        dns: Boolean(p.dnsRequest),
        ...(!p.negotiated && link.ip ? { fixed: link.ip.address } : {}),
      }];
    });
  }

  private serverSpec(ether: Interface): PppoeServerSpec | undefined {
    const group = ether.pppoe?.group !== undefined ? this.bbaGroups.get(ether.pppoe.group) : undefined;
    const template = group?.template !== undefined ? this.findIface(`Virtual-Template${group.template}`) : undefined;
    if (!group || !template) return undefined;
    const p = template.ppp ?? {};
    const lender = p.unnumbered ? this.findIface(p.unnumbered) : undefined;
    return {
      group: group.name,
      template,
      address: lender?.ip?.address ?? template.ip?.address,
      auth: p.auth ?? [],
      pool: p.pool ? this.pools.get(p.pool) : undefined,
      dns: p.dns ?? [],
      mru: Math.min(PPPOE_MTU, template.mtu ?? PPPOE_MTU),
      perMac: group.perMac ?? 100,
      acName: group.acName ?? this.hostname,
      service: group.service,
    };
  }

  /** One interface per user, with the template's settings. */
  private cloneTemplate(spec: PppoeServerSpec, s: PppSession): Interface {
    const t = spec.template;
    const base = t.name.replace(/\D/g, '');
    let n = 1;
    while (this.findIface(`Virtual-Access${base}.${n}`)) n++;
    const link = this.addInterface(`Virtual-Access${base}.${n}`, true, 'virtual-access', (i) => i.adminUp);
    link.description = s.user;
    link.ppp = { ...t.ppp, cloned: t.name, unnumbered: t.ppp?.unnumbered ?? t.name };
    if (spec.address) link.ip = { address: spec.address, prefix: 32 };
    link.nat = t.nat;
    if (t.ipv6) {
      const prefixes = t.ppp?.pool6 ? this.dhcp6.prefixes.get(t.ppp.pool6) : undefined;
      const taken = new Set(this.interfaces.flatMap((i) => i.ipv6?.nd?.extra?.map((x) => x.prefix) ?? []));
      let extra: { prefix: string; length: number }[] | undefined;
      for (let k = 0; prefixes && !extra && k < 2 ** Math.min(16, prefixes.length - prefixes.prefix); k++) if (!taken.has(nthPrefix(prefixes, k))) extra = [{ prefix: nthPrefix(prefixes, k), length: prefixes.length }];
      link.ipv6 = { enabled: true, addresses: [], nd: { ...t.ipv6.nd, ...(extra ? { extra } : {}) } };
      link.dhcp6 = t.dhcp6;
      link.trafficFilter = t.trafficFilter;
    }
    link.accessGroup = t.accessGroup;
    link.mtu = t.mtu;
    link.ipMtu = t.ipMtu;
    link.adjustMss = t.adjustMss;
    link.servicePolicy = t.servicePolicy;
    return link;
  }

  protected override handlePppoe(ether: Interface, frame: Frame, p: PppoePacket): void {
    this.pppoe.receive(ether, frame, p);
  }

  /** The prefix each dial-up user got is behind the user's own interface. */
  protected override extraIpv6Statics(): Ipv6StaticRoute[] {
    return [...super.extraIpv6Statics(), ...this.interfaces.flatMap((i) => (i.kind === 'virtual-access' && i.isUp ? (i.ipv6?.nd?.extra ?? []).map((x) => ({ network: x.prefix, prefix: x.length, exitInterface: i.name, ad: 1 })) : []))];
  }

  protected override pppRoutes(): StaticRoute[] {
    return [...this.pppoe.dials.values()].flatMap(({ spec, session }) =>
      session?.state === 'up' && session.peer && (spec.link.ppp?.defaultRoute || spec.link.pppoe?.setroute) ? [{ network: '0.0.0.0', prefix: 0, exitInterface: spec.link.name, nextHop: session.peer, ad: 1 }] : [],
    );
  }

  override tick(): void {
    // A firewall runs its port-channels itself, before its failover.
    if (this.kind === 'router') this.tickSwitching();
    super.tick();
    this.pppoe.tick();
  }

  override settle(): boolean {
    const bundles = this.kind === 'router' && this.settleSwitching();
    const ppp = this.pppoe.settle();
    return super.settle() || ppp || bundles;
  }

  get forwarding(): boolean {
    return true;
  }

  override configureInterface(name: string): Interface {
    const existing = this.findIface(name);
    if (existing) return existing;
    const canonical = normaliseIfName(name);
    const sub = /^(.+)\.(\d+)$/.exec(canonical);
    if (sub) {
      const parent = this.findIface(sub[1]!);
      if (!parent || (parent.kind !== 'physical' && parent.kind !== 'port-channel')) throw new Error(`Invalid interface ${name}`);
      return this.addSubinterface(displayIfName(canonical), parent);
    }
    const po = /^port-channel(\d+)$/.exec(canonical);
    if (po) return this.createPortChannel(Number(po[1]));
    if (/^loopback\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'loopback', (i) => i.adminUp);
    if (this.kind === 'router' && /^dialer\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'dialer', (i) => i.adminUp);
    if (this.kind === 'router' && /^tunnel\d+$/.test(canonical)) {
      const i = this.addInterface(displayIfName(canonical), true, 'tunnel', (x) => x.adminUp && this.tunnels.isUp(x));
      i.tunnel = { mode: 'gre' };
      return i;
    }
    // A template carries nothing itself, so it is never up.
    if (this.kind === 'router' && /^virtual-template\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'virtual-template', () => false);
    throw new Error(`Invalid interface ${name}`);
  }

  // ---------------------------------------------------------------- port-channels

  /** `channel-group <n> mode ...`: ports that work as one, with LACP or without. */
  readonly bundles: Bundles = new Bundles({
    interfaces: this.interfaces,
    system: () => this.interfaces[0]!.mac,
    send: (port, frame) => super.send(port, frame),
    // A member has no settings of its own on a routed port-channel.
    matches: () => true,
    changed: () => this.reportLinks(),
    debug: (line) => this.debug.event('etherchannel', line),
  });
  private bundlesSettled = false;

  protected createPortChannel(id: number): Interface {
    if (id < 1 || id > 64) throw new Error('Invalid port-channel number');
    return this.addInterface(`Port-channel${id}`, true, 'port-channel', (i) => i.adminUp && this.bundles.working(i).length > 0);
  }

  /** `channel-group <id> mode <mode>`. */
  joinChannel(port: Interface, id: number, mode: 'on' | 'active' | 'passive'): string | undefined {
    if (this.kind === 'router' && port.ip) throw new Error(`Command rejected: ${port.name} has an IP address; put it on the port-channel instead`);
    if (this.interfaces.some((i) => i.parent === port)) throw new Error(`${port.name} has sub-interfaces; put them on the port-channel instead`);
    this.bundles.check(port, id, mode);
    const known = this.bundles.find(id);
    const po = known ?? this.createPortChannel(id);
    port.channelGroup = { id, mode };
    port.bundled = false;
    this.bundlesSettled = false;
    this.shareMacs();
    if (known) return undefined;
    return this.kind === 'router' ? `Creating a port-channel interface ${po.name}` : `INFO: ${po.name} was created; give it the name and address (interface ${po.name})`;
  }

  leaveChannel(port: Interface): void {
    this.bundles.leave(port);
    this.shareMacs();
  }

  channels(): ChannelView[] {
    return this.bundles.views();
  }

  /** A port-channel uses the address of its first member, and sub-interfaces that of the port they are on. */
  protected shareMacs(): void {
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
    if (!on.channelGroup) return this.receiveWire(on, frame);
    if (this.receiveDiscovery(on, frame) || !on.bundled) return;
    this.receiveWire(this.bundles.logicalOf(on), frame);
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

  protected addSubinterface(name: string, parent: Interface): Interface {
    const iface = this.addInterface(name, true, 'subinterface', (i) => i.adminUp && i.parent!.isUp && i.encapVlan !== undefined);
    iface.parent = parent;
    iface.mac = parent.mac; // sub-interfaces share the physical port's burned-in address
    return iface;
  }

  /** A frame off a wire or a port-channel, sub-interfaces told apart by their tag. */
  private receiveWire(on: Interface, frame: Frame): void {
    if (this.receiveDiscovery(on, frame)) return;
    const subs = this.interfaces.filter((i) => i.parent === on && i.isUp);
    let target: Interface | undefined;
    if (frame.vlan !== undefined) target = subs.find((i) => i.encapVlan === frame.vlan && !i.encapNative);
    else target = subs.find((i) => i.encapNative) ?? on;
    if (!target) return packetFate.drop(this, on, frame.payload, () => `no subinterface has "encapsulation dot1Q ${frame.vlan}"`, { vlan: frame.vlan }); // tag with no matching sub-interface
    const { vlan: _tag, ...untagged } = frame;
    this.receiveL3(target, untagged);
  }

  protected cdpCapabilities(): string[] {
    return ['R', 'B', 'S', 'I'];
  }

  protected lldpCapabilities(): string[] {
    return ['R'];
  }
}
