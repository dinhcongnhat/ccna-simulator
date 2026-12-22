import type { Ipv4Address } from '../core/addressing';
import type { EspPacket, IkeMessage, IpPacket, UdpPacket } from '../core/frames';
import { digest } from '../core/digest';
import type { ScheduledEvent } from '../core/scheduler';
import type { Interface } from '../devices/device';
import type { PolicyStore } from './policy';

/**
 * Site-to-site IPsec: a crypto map on the outside interface says which traffic (an access list) goes
 * through a tunnel to which peer. The first such packet makes the firewall negotiate with IKEv2; from
 * then on the traffic travels in ESP. The simulator does not encrypt: ESP packets carry the original
 * packet, and the capture panel shows only what an eavesdropper would see.
 *
 * An entry may name several peers (`set peer A B`): the far end's main line and its backup. The first that
 * answers is used; when it goes silent the next one is tried. When a NAT sits between the two ends, SA_INIT
 * notices and everything after it, ESP included, travels in UDP 4500.
 */

export const IKE_ENCRYPTION = ['aes-256', 'aes-192', 'aes', '3des'] as const;
export const IKE_INTEGRITY = ['sha512', 'sha384', 'sha256', 'sha'] as const;
export const DH_GROUPS = [1, 2, 5, 14, 15, 16, 19, 20, 21] as const;

export interface IkePolicy {
  seq: number;
  encryption: string;
  integrity: string;
  group: number;
  /** Seconds. */
  lifetime: number;
}

export interface IpsecProposal {
  name: string;
  encryption: string;
  integrity: string;
}

export interface CryptoEntry {
  map: string;
  seq: number;
  acl?: string;
  /** The far end, best first: its main address, then the ones to fall back to. */
  peers: Ipv4Address[];
  proposals: string[];
  /** Which peer is used or tried next. */
  turn: number;
  /** Peers that have failed since the last tunnel. */
  failed: number;
  /** `ipsec-isakmp dynamic <map>`: for computers that connect from anywhere. */
  dynamic?: string;
}

/** The UDP ports a negotiation runs between: ours, and the peer's as we see it. */
export interface IkePorts {
  local: number;
  remote: number;
}
const PLAIN: IkePorts = { local: 500, remote: 500 };
/** NAT traversal. */
export const NATT_PORT = 4500;

export interface TunnelGroup {
  peer: Ipv4Address;
  key?: string;
}

export interface Tunnel {
  peer: Ipv4Address;
  /** The interface the crypto map is on, by name. */
  iface: string;
  map: string;
  seq: number;
  state: 'down' | 'init' | 'auth' | 'up';
  initiator: boolean;
  session: number;
  nonces: [string, string];
  ike?: string;
  esp?: string;
  spiIn: number;
  spiOut: number;
  sent: { packets: number; bytes: number };
  received: { packets: number; bytes: number };
  upSince?: number;
  /** Why the last negotiation failed. */
  error?: string;
  attempts: number;
  tried: number;
  /** Rounds the peer has not answered. */
  silent: number;
  /** The peer's UDP port when there is a NAT on the way; undefined when ESP travels on its own. */
  natt?: number;
}

export interface VpnHost {
  now(): number;
  log(line: string): void;
  policy: PolicyStore;
  interfaceNamed(nameif: string): Interface | undefined;
  send(iface: Interface, peer: Ipv4Address, msg: IkeMessage, ports: IkePorts): void;
  /** Traffic that used one of these peers now goes through another. */
  moved(from: Ipv4Address[], to: Ipv4Address): void;
  schedule(ms: number, label: string, run: () => void): ScheduledEvent | undefined;
  cancel(e: ScheduledEvent | undefined): void;
}

const RETRY_MS = [2_000, 4_000, 8_000];
/** How long a failed negotiation is left alone before traffic starts another. */
const HOLDOFF_MS = 1_000;

export class Vpn {
  readonly policies = new Map<number, IkePolicy>();
  readonly proposals = new Map<string, IpsecProposal>();
  readonly maps: CryptoEntry[] = [];
  /** `crypto dynamic-map <name> <seq> set ikev2 ipsec-proposal ...`. */
  readonly dynamic = new Map<string, Map<number, string[]>>();
  /** `crypto map NAME interface <nameif>`. */
  readonly mapOn = new Map<string, string>();
  /** `crypto ikev2 enable <nameif>`. */
  readonly enabled = new Set<string>();
  readonly groups = new Map<Ipv4Address, TunnelGroup>();
  /** `sysopt connection permit-vpn`: on by default. */
  permitVpn = true;
  readonly tunnels = new Map<Ipv4Address, Tunnel>();
  private readonly timers = new Map<Ipv4Address, ScheduledEvent | undefined>();
  private counter = 0;

  constructor(private readonly host: VpnHost) {}

  get configured(): boolean {
    return this.maps.length > 0 || this.enabled.size > 0;
  }

  entry(map: string, seq: number): CryptoEntry {
    let e = this.maps.find((m) => m.map === map && m.seq === seq);
    if (!e) {
      e = { map, seq, peers: [], proposals: [], turn: 0, failed: 0 };
      this.maps.push(e);
      this.maps.sort((a, b) => (a.map === b.map ? a.seq - b.seq : a.map < b.map ? -1 : 1));
    }
    return e;
  }

  private entryOf(t: Tunnel): CryptoEntry | undefined {
    return this.maps.find((m) => m.map === t.map && m.seq === t.seq && m.peers.includes(t.peer));
  }

  /** The peer an entry uses now: the one with a tunnel, else the one whose turn it is. */
  peerOf(e: CryptoEntry): Ipv4Address | undefined {
    return e.peers.find((p) => this.tunnels.get(p)?.state === 'up') ?? e.peers[e.turn % Math.max(1, e.peers.length)];
  }

  /** The crypto map entry that wants this packet, on the interface it leaves by. */
  match(egress: Interface, p: IpPacket): CryptoEntry | undefined {
    const map = this.mapOn.get(egress.nameif ?? '');
    if (!map || p.kind === 'esp' || p.src.includes(':')) return undefined;
    return this.maps.find((e) => {
      const acl = e.map === map && e.peers.length && e.acl ? this.host.policy.acls.get(e.acl) : undefined;
      return acl !== undefined && this.host.policy.check(acl, p)?.action === 'permit';
    });
  }

  /** The networks an entry protects, ours and theirs. */
  private selectors(e: CryptoEntry): { local: [number, number]; remote: [number, number] }[] {
    const acl = e.acl ? this.host.policy.acls.get(e.acl) : undefined;
    return (acl?.entries ?? [])
      .filter((r) => r.action === 'permit' && !r.inactive)
      .flatMap((r) => this.host.policy.spans(r.src).flatMap((local) => this.host.policy.spans(r.dst).map((remote) => ({ local, remote }))));
  }

  /** What computers connecting on this interface may use; undefined where IKEv2 is not enabled. */
  forUsers(iface: string): { ike: string[]; esp: string[] } | undefined {
    if (!this.enabled.has(iface)) return undefined;
    const map = this.mapOn.get(iface);
    const names = this.maps.filter((e) => e.map === map && e.dynamic).flatMap((e) => [...(this.dynamic.get(e.dynamic!) ?? [])].sort(([a], [b]) => a - b).flatMap(([, list]) => list));
    return { ike: this.ikeOffers(), esp: this.suites(names) };
  }

  private ikeOffers(): string[] {
    return [...this.policies.values()].sort((a, b) => a.seq - b.seq).map((p) => `${p.encryption}/${p.integrity}/group ${p.group}`);
  }

  private espOffers(e: CryptoEntry): string[] {
    return this.suites(e.proposals);
  }

  private suites(names: string[]): string[] {
    return names.flatMap((n) => {
      const p = this.proposals.get(n);
      return p ? [`${p.encryption}/${p.integrity}`] : [];
    });
  }

  private tunnel(e: CryptoEntry, peer: Ipv4Address, iface: string): Tunnel {
    let t = this.tunnels.get(peer);
    if (!t || t.map !== e.map || t.seq !== e.seq || t.iface !== iface) {
      if (t) this.stop(t);
      t = { peer, iface, map: e.map, seq: e.seq, state: 'down', initiator: false, session: 0, nonces: ['', ''], spiIn: 0, spiOut: 0, sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 }, attempts: 0, tried: -Infinity, silent: 0 };
      this.tunnels.set(peer, t);
    }
    return t;
  }

  /** Whether the tunnel to a peer works, on this interface when one is named. */
  isUp(peer: Ipv4Address, iface?: string): boolean {
    const t = this.tunnels.get(peer);
    return t?.state === 'up' && (iface === undefined || t.iface === iface);
  }

  /** Whether the site behind this peer can be reached, by this address or by one of its backups. */
  reaches(peer: Ipv4Address): boolean {
    return this.isUp(peer) || this.maps.some((e) => e.peers.includes(peer) && e.peers.some((p) => this.isUp(p)));
  }

  // ---------------------------------------------------------------- negotiation

  /** Starts IKEv2 towards the peer of `e`, unless that is under way or just failed. */
  initiate(e: CryptoEntry, iface: string): void {
    const peer = this.peerOf(e);
    if (!peer) return;
    const t = this.tunnel(e, peer, iface);
    if (t.state !== 'down' || this.host.now() - t.tried < HOLDOFF_MS) return;
    const missing = !this.enabled.has(iface) ? `crypto ikev2 is not enabled on ${iface}` : !this.policies.size ? 'no crypto ikev2 policy' : !this.groups.get(peer)?.key ? `no pre-shared key in tunnel-group ${peer}` : !this.espOffers(e).length ? 'no ipsec-proposal in the crypto map' : undefined;
    t.tried = this.host.now();
    if (missing) {
      this.fail(t, missing);
      return;
    }
    Object.assign(t, { state: 'init', initiator: true, session: ++this.counter, attempts: 0, error: undefined, natt: undefined, nonces: [this.nonce(), ''] });
    this.host.log(`%FW-5-750001: Local:${this.address(t)}:500 Remote:${t.peer}:500 Received request to establish an IPsec tunnel`);
    this.transmit(t, { exchange: 'SA_INIT', response: false, session: t.session, proposals: this.ikeOffers(), nonce: t.nonces[0], from: this.host.interfaceNamed(iface)?.ip?.address });
  }

  private address(t: Tunnel): string {
    return this.host.interfaceNamed(t.iface)?.ip?.address ?? 'unassigned';
  }

  private ports(t: Tunnel): IkePorts {
    return t.natt === undefined ? PLAIN : { local: NATT_PORT, remote: t.natt };
  }

  private nonce(): string {
    return digest(`${++this.counter}|${this.host.now()}`);
  }

  /** Sends a request and repeats it until it is answered or the peer is given up. */
  private transmit(t: Tunnel, msg: IkeMessage): void {
    const iface = this.host.interfaceNamed(t.iface);
    this.stop(t);
    if (!iface?.isUp || !iface.ip) return this.fail(t, `interface ${t.iface} is down`);
    this.host.send(iface, t.peer, msg, this.ports(t));
    const wait = RETRY_MS[t.attempts++];
    this.timers.set(t.peer, this.host.schedule(wait ?? 8_000, `ike ${t.peer} retransmit`, () => {
      if (t.state !== 'init' && t.state !== 'auth') return;
      if (wait === undefined || t.attempts >= RETRY_MS.length) this.fail(t, 'peer does not answer');
      else this.transmit(t, msg);
    }));
  }

  private stop(t: Tunnel): void {
    this.host.cancel(this.timers.get(t.peer));
    this.timers.delete(t.peer);
  }

  private fail(t: Tunnel, why: string): void {
    this.stop(t);
    const news = t.error !== why;
    Object.assign(t, { state: 'down', error: why, tried: this.host.now(), spiIn: 0, spiOut: 0, upSince: undefined });
    if (news) this.host.log(`%FW-4-750003: Local:${this.address(t)}:500 Remote:${t.peer}:500 Negotiation aborted due to ERROR: ${why}`);
    // Another address of the same site may answer. Each is asked once before traffic has to ask again.
    const e = this.entryOf(t);
    if (!e || !t.initiator || e.peers.length < 2) return;
    this.next(e, t.peer);
    if (++e.failed < e.peers.length) this.initiate(e, t.iface);
    else e.failed = 0;
  }

  /** The peer after this one has its turn. */
  private next(e: CryptoEntry, peer: Ipv4Address): void {
    e.turn = (e.peers.indexOf(peer) + 1) % e.peers.length;
    if (e.peers.length > 1) this.host.log(`%FW-5-713904: Group = ${peer}, IP = ${peer}, trying the next peer of crypto map ${e.map} ${e.seq}: ${e.peers[e.turn]}`);
  }

  /** Takes a tunnel down and tells the peer. */
  drop(peer: Ipv4Address, reason: string, tell = true): void {
    const t = this.tunnels.get(peer);
    if (!t || t.state === 'down') return;
    const iface = this.host.interfaceNamed(t.iface);
    if (tell && iface?.isUp && iface.ip) this.host.send(iface, peer, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'DELETE' }, this.ports(t));
    this.stop(t);
    const was = t.state;
    Object.assign(t, { state: 'down', spiIn: 0, spiOut: 0, upSince: undefined, silent: 0, error: undefined, tried: -Infinity });
    if (was === 'up') this.host.log(`%FW-4-113019: Group = ${peer}, IP = ${peer}, Session disconnected. Session Type: LAN-to-LAN, Bytes xmt: ${t.sent.bytes}, Bytes rcv: ${t.received.bytes}, Reason: ${reason}`);
  }

  private up(t: Tunnel): void {
    this.stop(t);
    const e = this.entryOf(t);
    if (e) {
      Object.assign(e, { turn: e.peers.indexOf(t.peer), failed: 0 });
      const others = e.peers.filter((p) => p !== t.peer);
      for (const p of others) this.drop(p, 'Replaced by the tunnel to another peer of the same site');
      if (others.length) this.host.moved(others, t.peer);
    }
    Object.assign(t, { state: 'up', upSince: this.host.now(), silent: 0, error: undefined, sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 } });
    this.host.log(`%FW-5-750006: Local:${this.address(t)}:500 Remote:${t.peer}:500 SA UP. Reason: ${t.initiator ? 'New Connection Established by us' : 'New Connection Established by the peer'}`);
  }

  receive(iface: Interface, peer: Ipv4Address, m: IkeMessage, ports: IkePorts = PLAIN): void {
    const reply = (fields: Partial<IkeMessage>) => this.host.send(iface, peer, { exchange: m.exchange, response: true, session: m.session, ...fields }, ports);
    // A NAT may hand the peer another port at any time: answer where the last message came from.
    const known = this.tunnels.get(peer);
    if (known && ports.local === NATT_PORT && known.session === m.session) known.natt = ports.remote;
    const name = iface.nameif ?? '';
    if (m.exchange === 'INFORMATIONAL') {
      const t = this.tunnels.get(peer);
      if (m.notify === 'DELETE' || m.notify === 'INVALID_SPI') {
        // About the tunnel we have, not one this replaced.
        if (t?.state === 'up' && (m.session === t.session || m.session === 0)) this.drop(peer, m.notify === 'DELETE' ? 'Peer Terminate' : 'Peer lost the tunnel', false);
      } else if (m.response) {
        if (t) t.silent = 0;
      } else if (t?.state === 'up' && t.session === m.session) reply({ notify: 'ALIVE' });
      else reply({ notify: 'INVALID_SPI', response: false });
      return;
    }
    const entry = this.maps.find((e) => e.map === this.mapOn.get(name) && e.peers.includes(peer));
    if (m.response) {
      const t = this.tunnels.get(peer);
      if (!t || !t.initiator || t.session !== m.session || (t.state !== 'init' && t.state !== 'auth')) return;
      if (m.notify) return this.fail(t, NOTIFY_TEXT[m.notify] ?? m.notify);
      if (m.exchange === 'SA_INIT' && t.state === 'init') {
        const e = this.entryOf(t);
        if (!e) return this.fail(t, 'the crypto map entry is gone');
        t.ike = m.proposals?.[0];
        t.nonces = [t.nonces[0], m.nonce ?? ''];
        t.state = 'auth';
        t.attempts = 0;
        if ((m.seen !== undefined && m.seen !== iface.ip?.address) || (m.from !== undefined && m.from !== peer)) t.natt = NATT_PORT;
        t.spiIn = this.spi();
        return this.transmit(t, { exchange: 'AUTH', response: false, session: t.session, auth: this.proof(t, 'i'), child: { spi: t.spiIn, proposals: this.espOffers(e), selectors: this.selectors(e) } });
      }
      if (m.exchange === 'AUTH' && t.state === 'auth') {
        if (m.auth !== this.proof(t, 'r')) return this.fail(t, NOTIFY_TEXT.AUTHENTICATION_FAILED!);
        t.spiOut = m.child?.spi ?? 0;
        t.esp = m.child?.proposals[0];
        this.up(t);
      }
      return;
    }
    // ---- we answer
    if (!this.enabled.has(name)) return;
    if (!entry) return void this.host.log(`%FW-4-750014: Remote:${peer}:500 no crypto map entry on ${name} names this peer; request ignored`);
    if (m.exchange === 'SA_INIT') {
      const chosen = m.proposals?.find((p) => this.ikeOffers().includes(p));
      if (!chosen) {
        this.host.log(`%FW-4-750003: Local:${iface.ip?.address}:500 Remote:${peer}:500 Negotiation aborted due to ERROR: Failed to find a matching IKEv2 policy`);
        return reply({ notify: 'NO_PROPOSAL_CHOSEN' });
      }
      const t = this.tunnel(entry, peer, name);
      // Both sides started at once: the higher address gives way.
      if (t.state === 'init' || t.state === 'auth') {
        if (t.initiator && (iface.ip?.address ?? '') < peer) return;
        this.stop(t);
      }
      const [ours] = [this.nonce()];
      Object.assign(t, { state: 'auth', initiator: false, session: m.session, ike: chosen, nonces: [m.nonce ?? '', ours], error: undefined, natt: undefined });
      return reply({ proposals: [chosen], nonce: ours, from: iface.ip?.address, seen: peer });
    }
    const t = this.tunnel(entry, peer, name);
    if (ports.local === NATT_PORT) t.natt = ports.remote;
    if (t.initiator || t.session !== m.session || !m.child || (t.state !== 'auth' && t.state !== 'up')) return;
    const refuse = (notify: NonNullable<IkeMessage['notify']>) => {
      this.fail(t, NOTIFY_TEXT[notify]!);
      reply({ notify });
    };
    if (!this.groups.get(peer)?.key || m.auth !== this.proof(t, 'i')) return refuse('AUTHENTICATION_FAILED');
    const esp = m.child.proposals.find((p) => this.espOffers(entry).includes(p));
    if (!esp) return refuse('NO_PROPOSAL_CHOSEN');
    const mine = this.selectors(entry);
    const inside = (a: [number, number], b: [number, number]) => a[0] >= b[0] && a[1] <= b[1];
    if (!m.child.selectors.length || !m.child.selectors.every((s) => mine.some((o) => inside(s.local, o.remote) && inside(s.remote, o.local)))) return refuse('TS_UNACCEPTABLE');
    if (t.state === 'auth') {
      Object.assign(t, { spiIn: this.spi(), spiOut: m.child.spi, esp });
      this.up(t);
    }
    reply({ auth: this.proof(t, 'r'), child: { spi: t.spiIn, proposals: [esp], selectors: mine } });
  }

  private proof(t: Tunnel, side: 'i' | 'r'): string {
    return digest(`${this.groups.get(t.peer)?.key ?? ''}|${t.nonces.join('|')}|${side}`);
  }

  private spi(): number {
    return parseInt(this.nonce().slice(0, 8), 16) || 1;
  }

  // ---------------------------------------------------------------- traffic

  /** Wraps a packet for the peer. Undefined while the tunnel is not up. */
  encapsulate(peer: Ipv4Address, p: IpPacket, bytes: number, egress?: string): EspPacket | UdpPacket | undefined {
    const t = this.tunnels.get(peer);
    const iface = t && this.host.interfaceNamed(t.iface);
    if (t?.state !== 'up' || !iface?.ip || (egress !== undefined && egress !== t.iface)) return undefined;
    t.sent.packets++;
    t.sent.bytes += bytes;
    const head = { src: iface.ip.address, dst: peer, ttl: 255, ...(p.dscp ? { dscp: p.dscp } : {}) };
    const esp = { spi: t.spiOut, seq: t.sent.packets, inner: p };
    return t.natt === undefined ? { kind: 'esp', ...head, ...esp } : { kind: 'udp', ...head, srcPort: NATT_PORT, dstPort: t.natt, esp };
  }

  /** Unwraps ESP addressed to us, checking that the packet inside is one the tunnel is for. */
  decapsulate(iface: Interface, p: Pick<EspPacket, 'src' | 'spi' | 'seq' | 'inner'>, bytes: number, ports: IkePorts = PLAIN): IpPacket | undefined {
    const t = this.tunnels.get(p.src);
    if (t?.state !== 'up' || t.spiIn !== p.spi) {
      this.host.log(`%FW-4-402116: IPSEC: Received an ESP packet (SPI= 0x${p.spi.toString(16)}, sequence number= ${p.seq}) from ${p.src} with an unknown SPI`);
      if (iface.ip) this.host.send(iface, p.src, { exchange: 'INFORMATIONAL', response: false, session: 0, notify: 'INVALID_SPI' }, ports);
      return undefined;
    }
    t.received.packets++;
    t.received.bytes += bytes;
    const e = this.entryOf(t);
    const acl = e?.acl ? this.host.policy.acls.get(e.acl) : undefined;
    const back = { ...p.inner, src: p.inner.dst, dst: p.inner.src, ...('srcPort' in p.inner ? { srcPort: p.inner.dstPort, dstPort: p.inner.srcPort } : {}) } as IpPacket;
    if (!acl || this.host.policy.check(acl, back)?.action !== 'permit') {
      this.host.log(`%FW-4-402117: IPSEC: Received a packet from ${p.src} for ${p.inner.src} -> ${p.inner.dst}, which the crypto map does not protect`);
      return undefined;
    }
    return p.inner;
  }

  /** Each round: is the peer of every tunnel still there? */
  tick(): void {
    for (const t of this.tunnels.values()) {
      if (t.state !== 'up') continue;
      const iface = this.host.interfaceNamed(t.iface);
      t.silent++;
      if (iface?.isUp && iface.ip) this.host.send(iface, t.peer, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'ALIVE' }, this.ports(t));
    }
  }

  settle(): boolean {
    let changed = false;
    for (const t of [...this.tunnels.values()]) {
      if (t.state === 'up') {
        const e = this.entryOf(t);
        if (!e || this.mapOn.get(t.iface) !== t.map || !this.groups.get(t.peer)?.key) this.drop(t.peer, 'Configuration changed');
        else if (t.silent >= 3) {
          this.drop(t.peer, 'Lost Service (the peer does not answer)', false);
          this.next(e, t.peer);
        }
        else if (this.host.now() - t.upSince! >= this.lifetime(t) * 1000) this.drop(t.peer, 'SA lifetime expired');
        // A silent peer is asked again at once instead of waiting for the next round.
        if (t.state !== 'up' || t.silent > 0) changed = true;
      } else if (!this.entryOf(t)) this.tunnels.delete(t.peer);
    }
    return changed;
  }

  lifetime(t: Tunnel): number {
    return [...this.policies.values()].find((p) => `${p.encryption}/${p.integrity}/group ${p.group}` === t.ike)?.lifetime ?? 86_400;
  }

  config(): string[] {
    const out: string[] = [];
    for (const p of this.proposals.values()) out.push(`crypto ipsec ikev2 ipsec-proposal ${p.name}`, ` protocol esp encryption ${p.encryption}`, ` protocol esp integrity ${p.integrity}`);
    for (const [name, entries] of this.dynamic) for (const [seq, list] of [...entries].sort(([a], [b]) => a - b)) out.push(`crypto dynamic-map ${name} ${seq} set ikev2 ipsec-proposal ${list.join(' ')}`);
    for (const e of this.maps) {
      const head = `crypto map ${e.map} ${e.seq}`;
      if (e.dynamic) out.push(`${head} ipsec-isakmp dynamic ${e.dynamic}`);
      if (e.acl) out.push(`${head} match address ${e.acl}`);
      if (e.peers.length) out.push(`${head} set peer ${e.peers.join(' ')}`);
      if (e.proposals.length) out.push(`${head} set ikev2 ipsec-proposal ${e.proposals.join(' ')}`);
    }
    for (const [iface, map] of this.mapOn) out.push(`crypto map ${map} interface ${iface}`);
    for (const p of [...this.policies.values()].sort((a, b) => a.seq - b.seq)) out.push(`crypto ikev2 policy ${p.seq}`, ` encryption ${p.encryption}`, ` integrity ${p.integrity}`, ` group ${p.group}`, ` lifetime seconds ${p.lifetime}`);
    for (const i of this.enabled) out.push(`crypto ikev2 enable ${i}`);
    if (!this.permitVpn) out.push('no sysopt connection permit-vpn');
    for (const g of this.groups.values()) {
      out.push(`tunnel-group ${g.peer} type ipsec-l2l`);
      if (g.key) out.push(`tunnel-group ${g.peer} ipsec-attributes`, ` ikev2 pre-shared-key ${g.key}`);
    }
    return out;
  }
}

const NOTIFY_TEXT: Partial<Record<NonNullable<IkeMessage['notify']>, string>> = {
  NO_PROPOSAL_CHOSEN: 'the two sides have no encryption proposal in common',
  AUTHENTICATION_FAILED: 'authentication failed (the pre-shared keys differ)',
  TS_UNACCEPTABLE: 'the protected networks do not mirror each other',
};
