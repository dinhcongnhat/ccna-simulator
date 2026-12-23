import { Ips } from './threats';
import type { Ipv4Address } from '../core/addressing';
import type { IcmpPacket, IpPacket, TcpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import type { Resolved } from '../devices/ip-device';
import { portOf, withPort } from '../services/nat';
import { FwNat, formatNat, type FwNatRule, type Xlate } from './nat';
import { Captures } from './capture';
import { httpMatchText, ServicePolicies } from './service-policy';
import { PolicyStore, formatAce, type FwAce } from './policy';
import { isV6 } from '../ipv6/convert';
import { fileIn, Sandbox } from './sandbox';
import { requestedHost, type WebFilter } from './web-filter';
import type { TcpData } from '../core/frames';
import { publicKey } from './crypto';
import type { Pki, Trustpoint } from './pki';
import { resign, type SslPolicy } from './tls';
import { TlsSession } from './tls-session';
import type { SiteCertificate } from '../services/http';

/**
 * The stateful part of a firewall. The first packet of a flow is checked against the policy
 * (access lists, or the security levels when an interface has none), translated and remembered as
 * a connection; everything after it, in both directions, only has to match that connection.
 */

export interface FwConn {
  id: number;
  /** The path of the last web request, to name the file in the answer. */
  asked?: string;
  protocol: 'tcp' | 'udp' | 'icmp';
  /** Where the side that opened it sits, and where the other side does. */
  inIf: Interface;
  outIf: Interface;
  src: Ipv4Address;
  srcPort: number;
  /** The real address and port of the far end. */
  dst: Ipv4Address;
  dstPort: number;
  /** The opener's address as the far end sees it. */
  mappedSrc: Ipv4Address;
  mappedSrcPort: number;
  /** The far end's address as the opener knows it. */
  mappedDst: Ipv4Address;
  mappedDstPort: number;
  state: 'embryonic' | 'up' | 'closing';
  /** Who has sent a FIN. */
  fin: { opener: boolean; responder: boolean };
  bytes: number;
  packets: number;
  created: number;
  last: number;
  /** The VPN peer each side is behind. */
  inVpn?: Ipv4Address;
  outVpn?: Ipv4Address;
  /** The firewall reads this TLS connection, and how. */
  tls?: 'resign' | 'known-key';
  /** The two halves of a session that is read: towards the client and towards the server. */
  relay?: { client: TlsSession; server: TlsSession };
  /** Learned from the other unit of a failover pair. */
  replicated?: boolean;
  /** Policy routing sends it to this neighbour. */
  hop?: Ipv4Address;
  /** The classes of the policy maps it falls in. */
  classes?: ReturnType<ServicePolicies['select']>;
}

export type DropCode =
  | 'acl-drop'
  | 'level-drop'
  | 'tcp-not-syn'
  | 'no-route'
  | 'nat-xlate-failed'
  | 'nat-rpf-failed'
  | 'inspect-icmp'
  | 'web-filter'
  | 'conn-limit'
  | 'interface-down'
  | 'management-only'
  | 'to-the-box'
  | 'vpn-spoof'
  | 'vpn-down'
  | 'shunned'
  | 'ttl-exceeded'
  | 'ips-drop'
  | 'file-drop'
  | 'vpn-filter'
  | 'police-drop'
  | 'inspect-http'
  | 'rpf-violated'
  | 'no-connection';

export const DROP_TEXT: Record<DropCode, string> = {
  'acl-drop': 'Flow is denied by configured rule',
  'level-drop': 'Flow is denied by the security levels (no access list permits it)',
  'tcp-not-syn': 'First TCP packet not SYN',
  'no-route': 'No route to host',
  'nat-xlate-failed': 'NAT failed: no address left in the pool',
  'nat-rpf-failed': 'NAT reverse path failed: the answer would be translated differently',
  'inspect-icmp': 'ICMP answer with no matching request (inspect icmp is off)',
  'web-filter': 'Blocked by the web filter',
  'conn-limit': 'Connection limit reached',
  'interface-down': 'Interface is down or has no name',
  'management-only': 'Interface is management-only',
  'to-the-box': 'Traffic to the firewall itself is not allowed',
  'vpn-spoof': 'Clear text packet for a flow that must be encrypted',
  'vpn-down': 'VPN tunnel is being negotiated',
  shunned: 'Source address is shunned',
  'ips-drop': 'Attack blocked by intrusion prevention',
  'file-drop': 'File blocked by the sandbox',
  'vpn-filter': 'Not allowed by the vpn-filter of the group policy',
  'ttl-exceeded': 'Time to live exceeded',
  'police-drop': 'Over the rate of a police command',
  'inspect-http': 'Closed by HTTP inspection',
  'rpf-violated': 'Reverse-path verify failed',
  'no-connection': 'No matching connection',
};

/** One step of `packet-tracer`. */
export interface TracePhase {
  type: 'FLOW-LOOKUP' | 'SHUN' | 'UN-NAT' | 'ROUTE-LOOKUP' | 'PBR-LOOKUP' | 'ACCESS-LIST' | 'SECURITY-LEVEL' | 'NAT' | 'INSPECT' | 'VPN' | 'CONN-LIMIT' | 'FLOW-CREATION' | 'TO-THE-BOX';
  subtype?: string;
  result: 'ALLOW' | 'DROP';
  config: string[];
  info?: string;
}

export interface Verdict {
  drop?: DropCode;
  phases: TracePhase[];
  egress?: Interface;
  path?: Resolved;
  /** For us rather than through us. */
  local?: boolean;
  /** The packet as it leaves. */
  out?: IpPacket;
  conn?: FwConn;
}

export interface EngineHost {
  now(): number;
  log(line: string): void;
  path(dst: Ipv4Address): Resolved | undefined;
  /** `policy-route route-map` of the interface a flow comes in by. */
  policyPath?(ingress: Interface, p: IpPacket): Resolved | undefined;
  /** The way out of one interface, for the answers of a connection that came in there. */
  pathVia(egress: Interface, dst: Ipv4Address): Resolved | undefined;
  /** Addresses that belong to the firewall itself. */
  owns(ip: Ipv4Address): boolean;
  /** The peer whose tunnel takes this packet when it leaves `egress`. */
  vpnPeer(egress: Interface, p: IpPacket): Ipv4Address | undefined;
  /** Whether the tunnel can carry traffic now; asking brings it up. */
  vpnReady(egress: Interface, peer: Ipv4Address, ask: boolean): boolean;
  /** Whether a tunnel's traffic skips the interface access list (`sysopt connection permit-vpn`). */
  vpnBypass(): boolean;
  /** Whether the firewall takes this packet itself. */
  localAllowed(ingress: Interface, p: IpPacket, tunnelled?: boolean): boolean;
  /** A connection appeared or went, for the other unit. */
  changed(conn: FwConn, alive: boolean): void;
  /** A new flow was refused: threat detection counts these. */
  refused?(ingress: Interface, p: IpPacket, why: DropCode): void;
  /** The tunnel-group of a VPN peer or user. */
  tunnelGroup?(peer: string): string | undefined;
}

export interface Timeouts {
  conn: number;
  halfClosed: number;
  embryonic: number;
  udp: number;
  icmp: number;
}
export const DEFAULT_TIMEOUTS: Timeouts = { conn: 3_600_000, halfClosed: 600_000, embryonic: 30_000, udp: 120_000, icmp: 2_000 };

export const MAX_CONNS = 10_000;
const PROTOCOL_ID = { tcp: [302013, 302014], udp: [302015, 302016], icmp: [302020, 302021] } as const;

const name = (i: Interface) => i.nameif ?? i.name;
const key = (protocol: string, src: Ipv4Address, srcPort: number, dst: Ipv4Address, dstPort: number) => `${protocol}|${src}:${srcPort}>${dst}:${dstPort}`;
const size = (p: IpPacket): number => (p.kind === 'tcp' ? (p.data?.text.length ?? 0) + (p.data?.web?.body.length ?? 0) + (p.transfer?.data?.length ?? 0) : p.kind === 'icmp' ? (p.bytes ?? 32) : 64);
const hms = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export class FirewallEngine {
  readonly policy: PolicyStore;
  readonly nat: FwNat;
  readonly mpf: ServicePolicies;
  readonly captures: Captures;
  /** `ip verify reverse-path interface <nameif>`. */
  readonly rpf = new Set<string>();
  readonly conns = new Map<number, FwConn>();
  /** Both directions of every connection, by addresses and ports as seen on the wire. */
  private readonly index = new Map<string, FwConn>();
  /** `access-group <acl> in|out interface <nameif>`, and `access-group <acl> global`. */
  readonly groups = { in: new Map<string, string>(), out: new Map<string, string>(), global: undefined as string | undefined, control: new Map<string, string>() };
  /** `same-security-traffic permit inter-interface|intra-interface`. */
  readonly sameSecurity = { inter: false, intra: false };
  /** The protocols the global policy inspects. DNS and FTP are on out of the box; ping is not. */
  readonly inspect = new Set<string>(['dns', 'ftp']);
  readonly inspected = new Map<string, { packets: number; drops: number }>();
  /** `url-filter <name>` lists, and the one the global policy uses. */
  readonly filters = new Map<string, WebFilter>();
  activeFilter?: string;
  /** `ssl-policy <name>` lists, the one in use, and the CAs the firewall signs with. */
  readonly sslPolicies = new Map<string, SslPolicy>();
  activeSsl?: string;
  /** Trustpoints: authorities, and certificates of our own. */
  get cas(): Map<string, Trustpoint> {
    return this.pki.trustpoints;
  }
  /** `set connection conn-max` and `embryonic-conn-max`. */
  readonly limits: { conns?: number; embryonic?: number; perClient?: number } = {};
  /** `set connection decrement-ttl`: off by default, so the firewall does not show in a traceroute. */
  decrementTtl = false;
  readonly timeouts: Timeouts = { ...DEFAULT_TIMEOUTS };
  readonly shunned = new Set<Ipv4Address>();
  readonly ips = new Ips();
  readonly sandbox: Sandbox;
  readonly drops = new Map<DropCode, number>();
  created = 0;
  peak = 0;
  private nextId = 1;
  private readonly said = new WeakMap<FwAce, number>();

  constructor(
    private readonly host: EngineHost,
    interfaceIp: (nameif: string) => Ipv4Address | undefined,
    private readonly pki: Pki,
  ) {
    this.sandbox = new Sandbox(host);
    this.policy = new PolicyStore(interfaceIp);
    this.nat = new FwNat(this.policy, () => host.now());
    this.mpf = new ServicePolicies(this.policy, () => host.now());
    this.captures = new Captures(this.policy, () => host.now());
  }

  // ---------------------------------------------------------------- connections

  private wire(c: FwConn): [string, string] {
    return [key(c.protocol, c.src, c.srcPort, c.mappedDst, c.mappedDstPort), key(c.protocol, c.dst, c.dstPort, c.mappedSrc, c.mappedSrcPort)];
  }

  /** The connection a packet belongs to, and which side sent it. */
  private find(ingress: Interface, p: IpPacket): { conn: FwConn; side: 'opener' | 'responder' } | undefined {
    const [sport, dport] = [portOf(p, 'src'), portOf(p, 'dst')];
    if (sport === undefined || dport === undefined) return undefined;
    const conn = this.index.get(key(p.kind, p.src, sport, p.dst, dport));
    if (!conn) return undefined;
    const opener = conn.src === p.src && conn.srcPort === sport && conn.mappedDst === p.dst && conn.inIf === ingress;
    if (!opener && conn.outIf !== ingress) return undefined;
    return { conn, side: opener ? 'opener' : 'responder' };
  }

  private expired(c: FwConn, now: number): boolean {
    const t = this.timeouts;
    const own = (k: 'idle' | 'halfClosed' | 'halfOpen') => c.classes?.find((x) => x.act[k])?.act[k];
    const limit = c.protocol === 'icmp' ? t.icmp : c.protocol === 'udp' ? (own('idle') ?? t.udp) : c.state === 'embryonic' ? (own('halfOpen') ?? t.embryonic) : c.state === 'closing' ? (own('halfClosed') ?? t.halfClosed) : (own('idle') ?? t.conn);
    return now - c.last >= limit;
  }

  /** Drops connections that have been silent for too long. */
  expire(): void {
    const now = this.host.now();
    for (const c of [...this.conns.values()]) if (this.expired(c, now)) this.close(c, c.state === 'embryonic' && c.protocol === 'tcp' ? 'SYN Timeout' : 'Connection timeout');
    const held = new Set([...this.conns.values()].flatMap((c) => [`${c.protocol}|${c.mappedSrc}:${c.mappedSrcPort}`, `ip|${c.mappedSrc}`]));
    this.nat.expire((x: Xlate) => held.has(x.pat ? `${x.protocol}|${x.mapped}:${x.mappedPort}` : `ip|${x.mapped}`));
  }

  add(c: FwConn): void {
    this.conns.set(c.id, c);
    for (const k of this.wire(c)) this.index.set(k, c);
    this.nextId = Math.max(this.nextId, c.id + 1);
    this.peak = Math.max(this.peak, this.conns.size);
  }

  /** Replaces the table with what the active unit of a failover pair sent. */
  restore(conns: FwConn[], xlates: Xlate[]): void {
    this.conns.clear();
    this.index.clear();
    for (const c of conns) this.add(c);
    this.nat.xlates.splice(0, this.nat.xlates.length, ...xlates.map((x) => ({ ...x })));
  }

  /** Forgets a connection; `reason` is what the log says ended it. */
  close(c: FwConn, reason: string): void {
    if (!this.conns.delete(c.id)) return;
    for (const k of this.wire(c)) if (this.index.get(k) === c) this.index.delete(k);
    const length = c.protocol === 'icmp' ? '' : ` duration ${hms(this.host.now() - c.created)} bytes ${c.bytes}${c.protocol === 'tcp' ? ` ${reason}` : ''}`;
    if (!c.replicated) this.host.log(`%FW-6-${PROTOCOL_ID[c.protocol][1]}: Teardown ${c.protocol.toUpperCase()} connection ${c.id} for ${this.ends(c)}${length}`);
    this.host.changed(c, false);
  }

  /** A site-to-site tunnel was replaced by one to another address of the same site: its connections go on there. */
  movePeer(from: Ipv4Address[], to: Ipv4Address): void {
    for (const c of this.conns.values()) {
      if (c.inVpn && from.includes(c.inVpn)) c.inVpn = to;
      if (c.outVpn && from.includes(c.outVpn)) c.outVpn = to;
    }
  }

  clear(which: (c: FwConn) => boolean = () => true): number {
    const gone = [...this.conns.values()].filter(which);
    for (const c of gone) this.close(c, 'Cleared by administrator');
    return gone.length;
  }

  private ends(c: FwConn, mapped = false): string {
    const far = `${name(c.outIf)}:${c.dst}/${c.dstPort}${mapped ? ` (${c.mappedDst}/${c.mappedDstPort})` : ''}`;
    const near = `${name(c.inIf)}:${c.src}/${c.srcPort}${mapped ? ` (${c.mappedSrc}/${c.mappedSrcPort})` : ''}`;
    return this.outbound(c.inIf, c.outIf) ? `${far} to ${near}` : `${near} to ${far}`;
  }

  private outbound(from: Interface, to: Interface): boolean {
    return (from.securityLevel ?? 0) >= (to.securityLevel ?? 0);
  }

  // ---------------------------------------------------------------- the packet path

  /**
   * Decides what happens to a packet that arrived on `ingress`. With `dry` (packet-tracer) nothing
   * is counted, logged or remembered.
   */
  process(ingress: Interface, packet: IpPacket, { vpn, dry = false }: { vpn?: Ipv4Address; dry?: boolean } = {}): Verdict {
    const phases: TracePhase[] = [];
    const pass = (phase: Omit<TracePhase, 'result' | 'config'> & { config?: string[] }) => void phases.push({ config: [], ...phase, result: 'ALLOW' });
    const deny = (drop: DropCode, phase?: Omit<TracePhase, 'result' | 'config'> & { config?: string[] }): Verdict => {
      if (phase) phases.push({ config: [], ...phase, result: 'DROP' });
      if (!dry) {
        this.drops.set(drop, (this.drops.get(drop) ?? 0) + 1);
        this.host.refused?.(ingress, packet, drop);
        if (this.captures.list.size) this.captures.dropped(drop, DROP_TEXT[drop], packet);
      }
      return { drop, phases, egress };
    };
    let egress: Interface | undefined;

    if (this.shunned.has(packet.src)) {
      if (!dry) this.host.log(`%FW-4-401004: Shunned packet: ${packet.src} ==> ${packet.dst} on interface ${name(ingress)}`);
      return deny('shunned', { type: 'SHUN', config: [`shun ${packet.src}`] });
    }

    // An ICMP error about a packet of a connection belongs to that connection.
    if (packet.kind === 'icmp' && packet.original) return this.error(ingress, packet, vpn, phases, deny);

    const known = this.find(ingress, packet);
    if (known && !(known.conn.protocol !== 'tcp' && this.expired(known.conn, this.host.now()))) {
      const { conn, side } = known;
      if (!dry || packet.kind !== 'tcp' || packet.flags !== 'syn') {
        pass({ type: 'FLOW-LOOKUP', info: `Found flow with id ${conn.id}, using existing flow` });
        return this.existing(conn, side, packet, vpn, dry, phases, deny, (e) => (egress = e));
      }
    } else if (known) this.close(known.conn, 'Connection timeout');
    if (!known) pass({ type: 'FLOW-LOOKUP', info: 'Found no matching flow, creating a new flow' });

    // ---- a new flow
    if (this.rpf.has(ingress.nameif ?? '') && vpn === undefined && this.host.path(packet.src)?.iface !== ingress) {
      if (!dry) this.host.log(`%FW-1-106021: Deny ${packet.kind.toUpperCase()} reverse path check from ${packet.src} to ${packet.dst} on interface ${name(ingress)}`);
      return deny('rpf-violated', { type: 'ROUTE-LOOKUP', subtype: 'reverse path', config: [`ip verify reverse-path interface ${name(ingress)}`] });
    }
    const un = this.nat.untranslate(ingress, packet);
    let p: IpPacket = packet;
    if (un) {
      p = withPort({ ...p, dst: un.ip, src: un.src ?? p.src } as IpPacket, 'dst', un.port);
      if (!dry) un.rule.untranslated++;
      if (un.ip !== packet.dst || un.port !== portOf(packet, 'dst')) {
        pass({ type: 'UN-NAT', subtype: un.rule.kind, config: un.xlate ? [] : ruleConfig(un.rule), info: `Untranslate ${packet.dst}/${portOf(packet, 'dst') ?? 0} to ${un.ip}/${un.port ?? 0}` });
      }
    }
    if (!un?.xlate && this.host.owns(p.dst)) {
      const ok = this.host.localAllowed(ingress, p, vpn !== undefined);
      if (!ok) return deny('to-the-box', { type: 'TO-THE-BOX', info: `${p.dst} is an address of the firewall` });
      pass({ type: 'TO-THE-BOX', info: `${p.dst} is an address of the firewall` });
      return { phases, local: true };
    }

    const steered = this.host.policyPath?.(ingress, p);
    const path = steered ?? this.host.path(p.dst);
    if (!path) return deny('no-route', { type: 'ROUTE-LOOKUP' });
    egress = path.iface;
    if (!egress.nameif) return deny('interface-down', { type: 'ROUTE-LOOKUP', info: `Next hop is out of ${egress.name}, which has no name` });
    pass({ type: steered ? 'PBR-LOOKUP' : 'ROUTE-LOOKUP', ...(steered ? { subtype: 'policy-route', config: [`policy-route route-map ${ingress.policyMap}`] } : {}), info: `Found next-hop ${path.arpTarget} using egress ifc ${egress.nameif}` });
    if (ingress.managementOnly || egress.managementOnly) return deny('management-only', { type: 'ACCESS-LIST', config: ['management-only'] });

    // A reply with nothing to belong to (a TCP segment of a connection we never saw open) is refused before the rules.
    const probe = p.flow !== undefined;
    const classes = this.mpf.select(ingress, egress, p, vpn && this.host.tunnelGroup?.(vpn));
    const bypass = classes.some((c) => c.act.stateBypass);
    if (p.kind === 'tcp' && p.flags !== 'syn' && !probe && !bypass) {
      if (!dry) this.host.log(`%FW-6-106015: Deny TCP (no connection) from ${p.src}/${p.srcPort} to ${p.dst}/${p.dstPort} flags ${p.flags.toUpperCase().replace('-', ' ')} on interface ${name(ingress)}`);
      return deny('tcp-not-syn', { type: 'FLOW-CREATION' });
    }

    // What comes out of a tunnel interface arrived encrypted as well.
    const trusted = (vpn !== undefined || ingress.kind === 'tunnel') && this.host.vpnBypass();
    const refused = trusted ? undefined : this.access(ingress, egress, p, dry, phases);
    if (trusted) pass({ type: 'VPN', subtype: 'decrypt', config: ['sysopt connection permit-vpn'], info: `Arrived through ${vpn === undefined ? ingress.name : `the tunnel from ${vpn}`}` });
    if (refused) return deny(refused);

    // Source translation, then a check that the answer would be translated back the same way.
    let mapped = { ip: p.src, port: portOf(p, 'src') };
    const nat = this.nat.translate(ingress, egress, p, dry);
    if (nat === 'full') {
      if (!dry) this.host.log(`%FW-3-202010: NAT pool exhausted. Unable to create ${p.kind.toUpperCase()} connection from ${name(ingress)}:${p.src} to ${name(egress)}:${p.dst}`);
      return deny('nat-xlate-failed', { type: 'NAT', subtype: 'dynamic' });
    }
    if (nat) {
      mapped = { ip: nat.ip, port: nat.port };
      if (!dry) {
        nat.rule.translated++;
        if (nat.xlate && nat.xlate.created === this.host.now() && nat.xlate.last === nat.xlate.created) this.host.log(`%FW-6-305011: Built dynamic ${p.kind.toUpperCase()} translation from ${name(ingress)}:${p.src}/${portOf(p, 'src') ?? 0} to ${name(egress)}:${nat.ip}/${nat.port ?? 0}`);
        if (nat.xlate) nat.xlate.last = this.host.now();
      }
      const same = nat.ip === p.src && nat.port === portOf(p, 'src');
      pass({ type: 'NAT', subtype: same ? 'identity' : nat.rule.kind, config: ruleConfig(nat.rule), info: same ? `${p.src} keeps its address` : `${nat.rule.kind === 'dynamic' ? 'Dynamic' : 'Static'} translate ${p.src}/${portOf(p, 'src') ?? 0} to ${nat.ip}/${nat.port ?? 0}` });
    }
    if (!un) {
      const back = this.nat.translate(egress, ingress, withPort(withPort({ ...p, src: p.dst, dst: p.src } as IpPacket, 'src', portOf(p, 'dst')), 'dst', portOf(p, 'src')), true);
      if (back === 'full' || (back && (back.ip !== p.dst || back.port !== portOf(p, 'dst')))) {
        if (!dry) this.host.log(`%FW-5-305013: Asymmetric NAT rules matched for forward and reverse flows; Connection for ${p.kind} src ${name(ingress)}:${p.src} dst ${name(egress)}:${p.dst} denied due to NAT reverse path failure`);
        return deny('nat-rpf-failed', { type: 'NAT', subtype: 'rpf-check', config: back === 'full' ? [] : ruleConfig(back.rule) });
      }
    }
    let out = withPort({ ...p, src: mapped.ip } as IpPacket, 'src', mapped.port);

    const outAcl = this.groups.out.get(egress.nameif);
    if (outAcl && !trusted) {
      const r = this.rule(outAcl, p, dry);
      const config = [`access-group ${outAcl} out interface ${egress.nameif}`, r ? `access-list ${outAcl} extended ${formatAce(r)}` : 'Implicit rule: deny ip any any'];
      if (r?.action !== 'permit') {
        this.denied(ingress, egress, p, outAcl, dry);
        return deny('acl-drop', { type: 'ACCESS-LIST', subtype: 'out', config });
      }
      pass({ type: 'ACCESS-LIST', subtype: 'out', config });
    }

    // Does the global policy look inside?
    const protocol = p.kind;
    const inspects = protocol === 'icmp' ? this.inspect.has('icmp') || classes.some((c) => c.act.inspect.has('icmp')) : true;
    if (protocol === 'icmp' && inspects) {
      this.count('icmp', dry);
      pass({ type: 'INSPECT', subtype: 'icmp', config: ['policy-map global_policy', ' class inspection_default', '  inspect icmp'] });
    }

    const ttl = this.ttl(p, ingress === egress, classes);
    if (ttl <= 0) return { ...deny('ttl-exceeded', { type: 'FLOW-CREATION' }), path, out: p };
    out = { ...out, ttl };

    const outVpn = this.host.vpnPeer(egress, out);
    if (outVpn) {
      const up = this.host.vpnReady(egress, outVpn, !dry);
      pass({ type: 'VPN', subtype: 'encrypt', info: up ? `Leaves through the tunnel to ${outVpn}` : `Belongs in the tunnel to ${outVpn}, which this packet would bring up` });
    }

    if (probe || (protocol !== 'tcp' && protocol !== 'udp' && protocol !== 'icmp') || (protocol === 'icmp' && (!inspects || packet.kind !== 'icmp' || packet.type !== 'echo-request'))) {
      // Nothing to remember: the way back is judged on its own.
      return { phases, egress, path, out, conn: outVpn ? ({ outVpn } as FwConn) : undefined };
    }

    const over = classes.find((c) => this.over(c, p));
    if (over) {
      const said = this.over(over, p)!;
      if (!dry) {
        over.act.drops++;
        this.host.log(`%FW-3-201011: Connection limit exceeded ${said} for input packet from ${p.src} to ${p.dst} on interface ${name(ingress)}`);
      }
      const [map, cls] = over.name.split(' ');
      return deny('conn-limit', { type: 'CONN-LIMIT', config: [`policy-map ${map}`, ` class ${cls}`, `  set connection ${said}`] });
    }
    if (!dry && !this.rate(classes, ingress, egress, p)) return deny('police-drop');
    const limit = this.limit(p, packet.kind === 'tcp');
    if (limit) {
      if (!dry) this.host.log(`%FW-3-201011: Connection limit exceeded ${limit} for input packet from ${p.src} to ${p.dst} on interface ${name(ingress)}`);
      return deny('conn-limit', { type: 'CONN-LIMIT', config: ['policy-map global_policy', ' class inspection_default', `  set connection ${limit}`] });
    }
    const now = this.host.now();
    const conn: FwConn = {
      id: this.nextId,
      protocol,
      inIf: ingress,
      outIf: egress,
      src: p.src,
      srcPort: portOf(p, 'src')!,
      dst: p.dst,
      // Ping has one number for both ends: the far end answers with the one it was sent.
      dstPort: protocol === 'icmp' ? mapped.port! : portOf(p, 'dst')!,
      mappedSrc: mapped.ip,
      mappedSrcPort: mapped.port!,
      mappedDst: packet.dst,
      mappedDstPort: portOf(packet, 'dst')!,
      state: protocol === 'tcp' ? 'embryonic' : 'up',
      fin: { opener: false, responder: false },
      bytes: size(p),
      packets: 1,
      created: now,
      last: now,
      ...(vpn ? { inVpn: vpn } : {}),
      ...(outVpn ? { outVpn } : {}),
      ...(classes.length ? { classes } : {}),
      ...(steered ? { hop: steered.arpTarget } : {}),
    };
    if (bypass && protocol === 'tcp') conn.state = 'up';
    if (!dry) for (const c of classes) c.act.packets++;
    if (!dry) this.countPort(p);
    // A source rewritten on the way in (twice NAT) is still the opener on the wire.
    if (un?.src) conn.src = packet.src;
    pass({ type: 'FLOW-CREATION', info: `New flow created with id ${conn.id}` });
    if (!dry) {
      this.created++;
      this.add(conn);
      if (protocol === 'icmp') this.host.log(`%FW-6-302020: Built ${this.outbound(ingress, egress) ? 'outbound' : 'inbound'} ICMP connection ${conn.id} for ${this.ends(conn)}`);
      else this.host.log(`%FW-6-${PROTOCOL_ID[protocol][0]}: Built ${this.outbound(ingress, egress) ? 'outbound' : 'inbound'} ${protocol.toUpperCase()} connection ${conn.id} for ${this.ends(conn, true)}`);
      this.host.changed(conn, true);
    }
    return { phases, egress, path, out, conn };
  }

  /** A packet of a connection we know. */
  private existing(conn: FwConn, side: 'opener' | 'responder', p: IpPacket, vpn: Ipv4Address | undefined, dry: boolean, phases: TracePhase[], deny: (d: DropCode, phase?: Omit<TracePhase, 'result' | 'config'> & { config?: string[] }) => Verdict, leaves: (e: Interface) => void): Verdict {
    const from = side === 'opener' ? conn.inVpn : conn.outVpn;
    if (from !== vpn) return deny('vpn-spoof', { type: 'VPN' });
    const egress = side === 'opener' ? conn.outIf : conn.inIf;
    leaves(egress);
    let out = side === 'opener' ? withPort(withPort({ ...p, src: conn.mappedSrc, dst: conn.dst } as IpPacket, 'src', conn.mappedSrcPort), 'dst', conn.dstPort) : withPort(withPort({ ...p, src: conn.mappedDst, dst: conn.src } as IpPacket, 'src', conn.mappedDstPort), 'dst', conn.srcPort);
    // ICMP has one number for both sides, so the second rewrite above wins: that is the receiver's.
    if (p.kind === 'icmp') out = { ...(out as IcmpPacket), id: side === 'opener' ? conn.mappedSrcPort : conn.srcPort };
    // The side that was called answers by the line the call came in by, whichever line is the usual one.
    if (!dry && conn.classes && !this.rate(conn.classes, side === 'opener' ? conn.inIf : conn.outIf, egress, p)) return deny('police-drop');
    const path = side === 'responder' ? this.host.pathVia(egress, out.dst) : conn.hop !== undefined && egress.isUp ? { route: { code: 'S' as const, network: out.dst, prefix: 32, ad: 1, metric: 0, iface: egress }, iface: egress, arpTarget: conn.hop } : this.host.path(out.dst);
    if (!path || path.iface !== egress) {
      // The route moved to another interface: the connection cannot follow it, a new one can.
      if (!dry) this.close(conn, 'Route changed');
      return deny('no-route', { type: 'ROUTE-LOOKUP' });
    }
    // The greeting decides whether a TLS session is read. What was inside is sealed again for the other side.
    let data = p.kind === 'tcp' ? p.data : undefined;
    if (p.kind === 'tcp' && data?.app === 'https' && !dry) {
      const relayed = this.tls(conn, side, data);
      if (relayed) {
        data = relayed.read;
        out = { ...(out as TcpPacket), data: relayed.sent };
      }
    }
    const attack = data ? this.ips.match(data, conn.tls !== undefined) : undefined;
    if (attack && p.kind === 'tcp') {
      const blocked = this.ips.mode === 'inline';
      if (!dry) {
        this.ips.record({ at: this.host.now(), signature: attack.id, src: p.src, dst: p.dst, blocked, request: data!.text.split('\r\n')[0]!.slice(0, 120) });
        this.host.log(`%FW-4-400${String(attack.id).slice(-3)}: IPS:${attack.id} ${attack.name} from ${p.src} to ${p.dst} on interface ${name(side === 'opener' ? conn.inIf : conn.outIf)}${blocked ? ' (blocked)' : ''}`);
      }
      if (blocked) {
        if (!dry) this.close(conn, 'TCP Reset by IPS');
        return { ...deny('ips-drop', { type: 'INSPECT', subtype: 'ips', config: ['policy-map global_policy', ' class inspection_default', '  ips inline fail-open'], info: attack.name }), conn };
      }
    }
    if (p.kind === 'tcp' && side === 'opener' && data && !dry) conn.asked = data.text.split(' ')[1];
    const file = p.kind === 'tcp' && this.sandbox.mode ? fileIn({ ...p, data }, conn.asked) : undefined;
    const held = file && this.sandbox.check(file, p.src, p.dst, dry);
    if (held !== undefined) {
      if (!dry) this.close(conn, 'TCP Reset by file inspection');
      return { ...deny('file-drop', { type: 'INSPECT', subtype: 'file', config: ['policy-map global_policy', ' class inspection_default', `  inspect file ${this.sandbox.mode}`], info: held }), conn };
    }
    const http = data && side === 'opener' && (data.app === 'http' || conn.tls) && !data.tls ? conn.classes?.find((c) => c.act.httpMap) : undefined;
    const rule = http && this.mpf.http(http.act.httpMap!, data!);
    if (rule && !dry) {
      const what = typeof rule.what === 'string' ? `class ${rule.what}` : httpMatchText(rule.what);
      if (rule.log || rule.action === 'log') this.host.log(`%FW-5-415006: HTTP - matched ${what} in policy-map ${http!.act.httpMap}, URI matched - ${rule.action === 'reset' ? 'Resetting' : rule.action === 'log' ? 'Logging' : 'Dropping'} connection from ${name(conn.inIf)}:${conn.src}/${conn.srcPort} to ${name(conn.outIf)}:${conn.dst}/${conn.dstPort}`);
      if (rule.action && rule.action !== 'log') {
        http!.act.drops++;
        this.close(conn, 'TCP Reset by HTTP inspection');
        // A dropped connection just goes quiet; a reset one is told.
        return { ...deny('inspect-http', { type: 'INSPECT', subtype: 'http', config: [`policy-map type inspect http ${http!.act.httpMap}`, ` ${what}`] }), ...(rule.action === 'reset' ? { conn } : {}) };
      }
    }
    if (data && side === 'opener' && this.activeFilter) {
      const asked = requestedHost(data, conn.tls !== undefined);
      const verdict = asked && this.filters.get(this.activeFilter)?.check(asked, conn.tls !== undefined);
      if (verdict) {
        this.count('http', dry, verdict.action === 'deny');
        if (verdict.action === 'deny') {
          if (!dry) {
            this.host.log(`%FW-5-304002: Access denied URL ${asked!.url} SRC ${conn.src} DEST ${conn.dst} on interface ${name(conn.inIf)} by url-filter ${this.activeFilter}`);
            this.close(conn, 'TCP Reset by web filter');
          }
          return { ...deny('web-filter', { type: 'INSPECT', subtype: 'http', config: [`url-filter ${this.activeFilter}`, ` ${verdict.rule}`] }), conn };
        }
      }
    }
    if (p.kind === 'udp' && p.dns) {
      this.count('dns', dry);
      if (out.kind === 'udp' && out.dns) out = { ...out, dns: this.nat.rewriteDns(out.dns, side === 'opener' ? conn.inIf : conn.outIf, egress) };
    }
    if (p.kind === 'tcp' && p.transfer?.protocol === 'ftp') this.count('ftp', dry);
    const ttl = this.ttl(p, conn.inIf === conn.outIf, conn.classes);
    if (ttl <= 0) return { ...deny('ttl-exceeded'), path, out: p };
    out = { ...out, ttl };
    if (!dry) this.advance(conn, side, p);
    return { phases, egress, path, out, conn: { ...conn, outVpn: side === 'opener' ? conn.outVpn : conn.inVpn, hop: side === 'opener' ? conn.hop : undefined } };
  }

  /**
   * A TLS message of a connection. Decides at the greeting whether the session is read; if so, the firewall is the
   * server for the client and the client for the server. Undefined for a session that is left alone.
   */
  private tls(conn: FwConn, side: 'opener' | 'responder', data: TcpData): { read: TcpData; sent: TcpData } | undefined {
    const policy = this.sslPolicies.get(this.activeSsl ?? '');
    if (side === 'opener' && data.tls === 'ClientHello') {
      if (!policy) return undefined;
      const host = requestedHost(data)?.host ?? conn.dst;
      conn.tls = policy.decide(this.policy, conn.dst, host);
      this.count('tls', false);
      if (!conn.tls) return undefined;
      this.host.log(`%FW-6-725002: TLS session with ${name(conn.outIf)}:${conn.dst}/${conn.dstPort} (${host}) is decrypted for ${conn.src} by ssl-policy ${policy.name}, ${conn.tls === 'resign' ? `certificate signed again by ${policy.ca}` : 'with the key of the server'}`);
      const seed = `${this.pki.trustpoints.size}|${conn.id}|${this.host.now()}|${data.share}`;
      conn.relay = { client: new TlsSession('server', `c|${seed}`), server: new TlsSession('client', `s|${seed}`) };
      if (!conn.relay.client.finish(data.share)) return undefined;
      return { read: data, sent: { ...data, share: conn.relay.server.share } };
    }
    const { relay } = conn;
    if (!relay) return undefined;
    if (data.tls === 'ServerHello') {
      relay.server.finish(data.share);
      return { read: data, sent: { ...data, share: relay.client.share } };
    }
    if (data.certificate) {
      const again = this.certificateFor(conn, data.certificate, relay.client);
      return { read: data, sent: { ...data, ...again, text: JSON.stringify(again.certificate) } };
    }
    const [from, to] = side === 'opener' ? [relay.client, relay.server] : [relay.server, relay.client];
    const read = from.open(data);
    return read ? { read, sent: to.seal(read) } : { read: data, sent: data };
  }

  /** The certificate the client is shown, and proof that its key is here. */
  private certificateFor(conn: FwConn, cert: SiteCertificate, towards: TlsSession): { certificate: SiteCertificate; proof?: string } {
    if (conn.tls === 'resign') {
      const ca = this.cas.get(this.sslPolicies.get(this.activeSsl ?? '')?.ca ?? '');
      if (!ca || !this.pki.isAuthority(ca)) return { certificate: cert };
      const { certificate, secret } = resign(this.pki, ca, cert);
      return { certificate, proof: towards.prove(secret) };
    }
    const key = cert.chain?.[0]?.key;
    const secret = key && [...this.pki.keys.values()].find((k) => publicKey(k) === key);
    if (key && !secret) this.host.log(`%FW-3-725015: No copy of the private key of ${cert.cn}; import it with crypto key import, or visitors get an error`);
    return { certificate: cert, ...(secret ? { proof: towards.prove(secret) } : {}) };
  }

  /** Follows the life of a connection: open, half closed, gone. */
  private advance(conn: FwConn, side: 'opener' | 'responder', p: IpPacket): void {
    conn.last = this.host.now();
    conn.packets++;
    conn.bytes += size(p);
    if (p.kind === 'icmp') {
      // One answer for each request.
      if (p.type === 'echo-reply') this.close(conn, '');
      return;
    }
    if (p.kind !== 'tcp') return;
    if (p.flags === 'rst' || p.flags === 'rst-ack') return this.close(conn, side === 'opener' ? 'TCP Reset-I' : 'TCP Reset-O');
    if (conn.state === 'embryonic' && side === 'opener' && p.flags !== 'syn') {
      conn.state = 'up';
      this.host.changed(conn, true);
    }
    if (p.flags === 'fin') {
      conn.fin[side] = true;
      conn.state = 'closing';
    } else if (p.flags === 'ack' && conn.fin.opener && conn.fin.responder) this.close(conn, 'TCP FINs');
  }

  /** An ICMP error (time exceeded, unreachable): it may pass if it is about a connection of ours. */
  private error(ingress: Interface, p: IcmpPacket, vpn: Ipv4Address | undefined, phases: TracePhase[], deny: (d: DropCode, phase?: Omit<TracePhase, 'result' | 'config'> & { config?: string[] }) => Verdict): Verdict {
    const o = p.original!;
    const [sport, dport] = [portOf(o, 'src'), portOf(o, 'dst')];
    // The quoted packet left through `ingress`, so its answer would arrive there.
    const conn = sport !== undefined && dport !== undefined ? this.index.get(key(o.kind, o.dst, dport, o.src, sport)) : undefined;
    if (!conn || (conn.inIf !== ingress && conn.outIf !== ingress)) {
      if (this.host.owns(p.dst)) return { phases, local: true };
      const x = this.nat.xlates.find((e) => e.pat && e.protocol === o.kind && e.mapped === o.src && e.mappedPort === sport);
      const dst = x?.real ?? p.dst;
      const path = this.host.path(dst);
      if (!path?.iface.nameif) return deny('no-route');
      const q = { ...p, dst, ...(x ? { id: x.realPort ?? p.id, original: withPort({ ...o, src: x.real } as IpPacket, 'src', x.realPort) } : {}) };
      const refused = this.access(ingress, path.iface, q, false, phases);
      return refused ? deny(refused) : { phases, egress: path.iface, path, out: q };
    }
    if (!this.inspect.has('icmp')) return deny('inspect-icmp', { type: 'INSPECT', subtype: 'icmp', config: [] });
    const outward = conn.outIf === ingress;
    if ((outward ? conn.outVpn : conn.inVpn) !== vpn) return deny('vpn-spoof');
    const to = outward ? { ip: conn.src, port: conn.srcPort, far: conn.mappedDst, farPort: conn.mappedDstPort } : { ip: conn.dst, port: conn.dstPort, far: conn.mappedSrc, farPort: conn.mappedSrcPort };
    const original = withPort(withPort({ ...o, src: to.ip, dst: to.far } as IpPacket, 'dst', to.farPort), 'src', to.port);
    const path = this.host.path(to.ip);
    if (!path) return deny('no-route');
    this.count('icmp', false);
    return { phases, egress: path.iface, path, out: { ...p, dst: to.ip, id: conn.protocol === 'icmp' ? to.port : p.id, original }, conn: { ...conn, outVpn: outward ? conn.inVpn : conn.outVpn } };
  }

  /** The rules for a new flow. Returns why it is refused, or undefined. */
  private access(ingress: Interface, egress: Interface, p: IpPacket, dry: boolean, phases: TracePhase[]): DropCode | undefined {
    const [from, to] = [ingress.securityLevel ?? 0, egress.securityLevel ?? 0];
    const add = (result: TracePhase['result'], type: TracePhase['type'], config: string[], info?: string) => void phases.push({ type, result, config, info });
    if (ingress === egress ? !this.sameSecurity.intra : from === to && !this.sameSecurity.inter) {
      const which = ingress === egress ? 'intra-interface' : 'inter-interface';
      if (!dry) this.host.log(`%FW-3-106014: Deny ${p.kind} src ${name(ingress)}:${p.src} dst ${name(egress)}:${p.dst} (same security level, ${which})`);
      add('DROP', 'SECURITY-LEVEL', [`no same-security-traffic permit ${which}`], `${name(ingress)} (${from}) to ${name(egress)} (${to})`);
      return 'level-drop';
    }
    const lists = [this.groups.in.get(ingress.nameif ?? ''), this.groups.global].filter((l) => l !== undefined);
    for (const list of lists) {
      const r = this.rule(list, p, dry);
      if (!r) continue;
      const bind = list === this.groups.in.get(ingress.nameif ?? '') ? `access-group ${list} in interface ${ingress.nameif}` : `access-group ${list} global`;
      add(r.action === 'permit' ? 'ALLOW' : 'DROP', 'ACCESS-LIST', [bind, `access-list ${list} extended ${formatAce(r)}`]);
      if (r.action === 'permit') return undefined;
      this.denied(ingress, egress, p, list, dry, r);
      return 'acl-drop';
    }
    if (lists.length) {
      add('DROP', 'ACCESS-LIST', [`access-group ${lists[0]!} in interface ${name(ingress)}`, 'Implicit rule: deny ip any any']);
      this.denied(ingress, egress, p, lists[0]!, dry);
      return 'acl-drop';
    }
    const text = `${name(ingress)} (${from}) to ${name(egress)} (${to})`;
    if (from < to) {
      add('DROP', 'SECURITY-LEVEL', ['Implicit rule: a lower level may not open flows to a higher one'], text);
      if (!dry) {
        if (p.kind === 'icmp') this.host.log(`%FW-3-106014: Deny inbound icmp src ${name(ingress)}:${p.src} dst ${name(egress)}:${p.dst} (type ${p.type})`);
        else if (p.kind === 'tcp' || p.kind === 'udp') this.host.log(`%FW-2-10600${p.kind === 'tcp' ? 1 : 6}: Deny inbound ${p.kind.toUpperCase()} from ${p.src}/${p.srcPort} to ${p.dst}/${p.dstPort} on interface ${name(ingress)}`);
        else this.host.log(`%FW-3-106010: Deny inbound protocol ${p.kind} src ${name(ingress)}:${p.src} dst ${name(egress)}:${p.dst}`);
      }
      // A ping answer that no inspection was waiting for deserves a clearer reason.
      return p.kind === 'icmp' && p.type === 'echo-reply' ? 'inspect-icmp' : 'level-drop';
    }
    add('ALLOW', 'SECURITY-LEVEL', ['Implicit rule: a higher level may open flows to a lower one'], text);
    return undefined;
  }

  private rule(list: string, p: IpPacket, dry: boolean): FwAce | undefined {
    const acl = this.policy.acls.get(list);
    if (!acl) return undefined;
    const e = this.policy.check(acl, p);
    if (e && !dry) {
      e.hits++;
      if (e.log) {
        const [s, d] = [portOf(p, 'src') ?? 0, portOf(p, 'dst') ?? 0];
        const last = this.said.get(e);
        // One message for a flow of hits, then one after each interval.
        if (last !== undefined && this.host.now() - last < (e.logInterval ?? 300) * 1000 && e.logInterval !== undefined) return e;
        this.said.set(e, this.host.now());
        this.host.log(`%FW-${e.logLevel ?? 6}-106100: access-list ${list} ${e.action === 'permit' ? 'permitted' : 'denied'} ${p.kind} ${p.src}(${s}) -> ${p.dst}(${d}) hit-cnt ${e.hits}`);
      }
    }
    return e;
  }

  private denied(ingress: Interface, egress: Interface, p: IpPacket, list: string, dry: boolean, r?: FwAce): void {
    if (dry || r?.log !== undefined) return;
    const [s, d] = [portOf(p, 'src'), portOf(p, 'dst')];
    const port = (n: number | undefined) => (p.kind === 'tcp' || p.kind === 'udp' ? `/${n}` : '');
    this.host.log(`%FW-4-106023: Deny ${p.kind} src ${name(ingress)}:${p.src}${port(s)} dst ${name(egress)}:${p.dst}${port(d)}${p.kind === 'icmp' ? ` (type ${p.type})` : ''} by access-group "${list}"`);
  }

  private count(what: string, dry: boolean, drop = false): void {
    if (dry) return;
    const c = this.inspected.get(what) ?? { packets: 0, drops: 0 };
    c.packets++;
    if (drop) c.drops++;
    this.inspected.set(what, c);
  }

  private limit(p: IpPacket, tcp: boolean): string | undefined {
    const { conns, embryonic, perClient } = this.limits;
    if (this.conns.size >= Math.min(conns ?? MAX_CONNS, MAX_CONNS)) return `conn-max ${Math.min(conns ?? MAX_CONNS, MAX_CONNS)}`;
    if (tcp && embryonic !== undefined && [...this.conns.values()].filter((c) => c.state === 'embryonic').length >= embryonic) return `embryonic-conn-max ${embryonic}`;
    if (perClient !== undefined && [...this.conns.values()].filter((c) => c.src === p.src).length >= perClient) return `per-client-max ${perClient}`;
    return undefined;
  }

  /** The limit of a class this flow would break. */
  private over(c: NonNullable<FwConn['classes']>[number], p: IpPacket): string | undefined {
    const { conns, embryonic, perClient } = c.act;
    if (!conns && !embryonic && !perClient) return undefined;
    const same = [...this.conns.values()].filter((x) => x.classes?.some((y) => y.act === c.act));
    if (conns && same.length >= conns) return `conn-max ${conns}`;
    if (embryonic && p.kind === 'tcp' && same.filter((x) => x.state === 'embryonic').length >= embryonic) return `embryonic-conn-max ${embryonic}`;
    if (perClient && same.filter((x) => x.src === p.src).length >= perClient) return `per-client-max ${perClient}`;
    return undefined;
  }

  private rate(classes: NonNullable<FwConn['classes']>, from: Interface, to: Interface, p: IpPacket): boolean {
    const bytes = size(p) + 40;
    return classes.every((c) => {
      const map = c.name.split(' ')[0]!;
      const at = (i: Interface) => c.global || this.mpf.on.get(i.nameif ?? '') === map;
      const ok = (!at(from) || this.mpf.within(c.act.policeIn, bytes)) && (!at(to) || this.mpf.within(c.act.policeOut, bytes));
      if (!ok) c.act.drops++;
      return ok;
    });
  }

  /** Flows of protocols that are only recognised by their port. */
  private countPort(p: IpPacket): void {
    if (p.kind !== 'tcp' && p.kind !== 'udp') return;
    const what = PORT_INSPECT[`${p.kind} ${p.dstPort}`];
    if (what && this.inspect.has(what)) this.count(what, false);
  }

  /** A packet sent back out of the interface it came from always loses a hop, or two firewalls could pass it for ever. */
  private ttl(p: IpPacket, sameWay: boolean, classes?: FwConn['classes']): number {
    return this.decrementTtl || sameWay || classes?.some((c) => c.act.decrementTtl) ? p.ttl - 1 : p.ttl;
  }
}

const PORT_INSPECT: Record<string, string> = { 'tcp 25': 'esmtp', 'tcp 1521': 'sqlnet', 'tcp 5060': 'sip', 'udp 5060': 'sip', 'tcp 2000': 'skinny', 'tcp 554': 'rtsp', 'udp 137': 'netbios', 'udp 138': 'netbios', 'udp 69': 'tftp', 'udp 161': 'snmp', 'tcp 514': 'rsh', 'udp 177': 'xdmcp', 'tcp 1720': 'h323 h225', 'udp 1719': 'h323 ras', 'tcp 1723': 'pptp', 'udp 111': 'sunrpc', 'udp 500': 'ipsec-pass-thru' };

const ruleConfig = (r: FwNatRule): string[] => (r.object ? [`object network ${r.object}`, ` ${formatNat(r)}`] : [formatNat(r)]);

/** The two resets that end a connection the web filter refused. */
export function resets(c: FwConn): { toOpener: TcpPacket; toResponder: TcpPacket } {
  const rst = { kind: 'tcp', ttl: 255, flags: 'rst-ack' } as const;
  return {
    toOpener: { ...rst, src: c.mappedDst, srcPort: c.mappedDstPort, dst: c.src, dstPort: c.srcPort },
    toResponder: { ...rst, src: c.mappedSrc, srcPort: c.mappedSrcPort, dst: c.dst, dstPort: c.dstPort },
  };
}
