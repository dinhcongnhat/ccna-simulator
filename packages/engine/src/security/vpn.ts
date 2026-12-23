import type { Ipv4Address } from '../core/addressing';
import type { EspPacket, IkeMessage, IpPacket, UdpPacket } from '../core/frames';
import { digest } from '../core/digest';
import type { ScheduledEvent } from '../core/scheduler';
import type { Interface } from '../devices/device';
import { dhKey, dhShared, type DhKey } from './crypto';
import { certProof, certProves, espKeys, groupOf, ikeKeys, keyProof, openIke, openPacket, sealIke, sealPacket, type EspKeys, type IkeKeys } from './ike';
import type { Pki, Trustpoint } from './pki';

/**
 * Site-to-site IPsec: a crypto map on the outside interface says which traffic (an access list) goes
 * through a tunnel to which peer. The first such packet makes the firewall negotiate with IKEv2; from
 * then on the traffic travels in ESP. Both ends agree on keys with Diffie-Hellman, prove who they are with a
 * shared key or a certificate, and encrypt each packet: on the way there is only ciphertext to see. Peers and
 * protected networks may be IPv4 or IPv6, in any combination.
 *
 * An entry may name several peers (`set peer A B`): the far end's main line and its backup. The first that
 * answers is used; when it goes silent the next one is tried. When a NAT sits between the two ends, SA_INIT
 * notices and everything after it, ESP included, travels in UDP 4500.
 */

export const IKE_ENCRYPTION = ['aes-256', 'aes-192', 'aes', '3des'] as const;
/** These sign as well: the integrity algorithm is `null`. */
export const GCM_ENCRYPTION = ['aes-gcm-256', 'aes-gcm-192', 'aes-gcm'] as const;
export const IKE_INTEGRITY = ['sha512', 'sha384', 'sha256', 'sha'] as const;
export const DH_GROUPS = [1, 2, 5, 14, 15, 16, 19, 20, 21] as const;

export interface IkePolicy {
  seq: number;
  /** One or more, best first, with spaces between them. */
  encryption: string;
  integrity: string;
  group: number;
  /** More Diffie-Hellman groups, after `group`. */
  groups?: number[];
  /** What keys are made with, when it is not the integrity algorithm. */
  prf?: string;
  /** Seconds. */
  lifetime: number;
}

const split = (list: string): string[] => list.split(' ').filter(Boolean);
/** The pairs of encryption and integrity that go together: GCM with `null`, the others with a hash. */
export const pairs = (encryption: string, integrity: string): string[] =>
  split(encryption).flatMap((c) => (c.startsWith('aes-gcm') ? [`${c}/null`] : split(integrity).filter((h) => h !== 'null').map((h) => `${c}/${h}`)));
export const offersOf = (p: IkePolicy): string[] =>
  pairs(p.encryption, p.integrity).flatMap((x) => [p.group, ...(p.groups ?? [])].map((g) => `${x}${p.prf && (x.endsWith('/null') || !x.endsWith(`/${p.prf}`)) ? `/prf ${p.prf}` : ''}/group ${g}`));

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
  /** Routers: `set ikev2-profile`, and `set pfs`. Without a profile the entry uses IKEv1. */
  ikev2?: string;
  pfs?: number;
  /** Firewalls: `set ikev1 transform-set`. */
  v1?: string[];
  /** Firewalls, with both versions: IKEv2 did not work, so IKEv1 has its turn. */
  second?: boolean;
  /** `set connection-type`. */
  direction?: 'originate-only' | 'answer-only';
  /** `set reverse-route`: the networks behind the peer get a route. */
  reverseRoute?: boolean;
  /** `set nat-t-disable`. */
  noNatt?: boolean;
  /** `set security-association lifetime seconds`. */
  saLifetime?: number;
  /** `set trustpoint`. */
  trustpoint?: string;
  /** `tunnel protection`. The entry is for the GRE between the two ends instead of an access list. */
  tunnel?: string;
}

/** Networks one line protects, ours and theirs, as `6:<first>-<last>` in hex. */
export interface Selector {
  local: string;
  remote: string;
}
export const selectorText = (b: { six: boolean; from: bigint; to: bigint }): string => {
  const n = (x: bigint) => x.toString(16).padStart(b.six ? 32 : 8, '0');
  return `${b.six ? 6 : 4}:${n(b.from)}-${n(b.to)}`;
};
function within(a: string, b: string): boolean {
  const [av, af, at] = a.split(/[:-]/) as [string, string, string];
  const [bv, bf, bt] = b.split(/[:-]/) as [string, string, string];
  return av === bv && af >= bf && at <= bt;
}

/** The UDP ports a negotiation runs between: ours, and the peer's as we see it. */
export interface IkePorts {
  local: number;
  remote: number;
}
/** Exchanges from before there are keys. */
const IN_CLEAR = new Set<IkeMessage['exchange']>(['SA_INIT', 'MM_SA', 'MM_KE']);
const PLAIN: IkePorts = { local: 500, remote: 500 };
/** NAT traversal. */
export const NATT_PORT = 4500;

export interface TunnelGroup {
  peer: Ipv4Address;
  /** The key we prove ourselves with, and the one we expect from the peer. */
  key?: string;
  remoteKey?: string;
  /** `ikev2 local-authentication certificate <trustpoint>`. */
  trustpoint?: string;
  /** `ikev2 remote-authentication certificate`: the peer shows a certificate one of our authorities signed. */
  certificate?: boolean;
  /** `ikev1 pre-shared-key` and `ikev1 trust-point`. */
  v1key?: string;
  v1trustpoint?: string;
  /** `default-group-policy`: which filter and which protocols the tunnel has. */
  policy?: string;
  /** `isakmp keepalive threshold`, or `disable`. */
  keepalive?: { threshold: number; retry: number } | 'disable';
  /** Settings that are only kept, by name. */
  extras?: Map<string, string>;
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
  /** Which version of IKE this negotiation speaks. */
  v?: 1 | 2;
  /** When traffic last went through. */
  last?: number;
  /** Why the last negotiation failed. */
  error?: string;
  attempts: number;
  tried: number;
  /** Rounds the peer has not answered. */
  silent: number;
  /** What the encryption uses; absent until both sides have a key. */
  keys?: IkeKeys;
  cipher?: EspKeys;
  /** Who the peer is, by its certificate. */
  identity?: string;
  /** The peer's UDP port when there is a NAT on the way; undefined when ESP travels on its own. */
  natt?: number;
  /** IKEv1: who the peer is has been settled, so quick mode may follow; and our half of a second key exchange. */
  phase1?: boolean;
  pfs?: DhKey;
}

export interface VpnHost {
  now(): number;
  log(line: string): void;
  /** What an entry protects: whether this packet is part of it, and its networks. */
  protects(e: CryptoEntry, p: IpPacket): boolean;
  selectors(e: CryptoEntry): Selector[];
  pki: Pki;
  /** Something only this device has. */
  seed(): string;
  /** Our address on an interface, in the version of IP the peer uses. */
  local(iface: Interface, peer: Ipv4Address): Ipv4Address | undefined;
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
  private readonly dh = new Map<Ipv4Address, DhKey>();
  private counter = 0;

  constructor(protected readonly host: VpnHost) {}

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

  // ---- what a router does differently from a firewall

  /** The name an interface goes by in the configuration. */
  protected nameOf(iface: Interface): string {
    return iface.nameif ?? '';
  }

  /** Every entry there is, and those that count on an interface. */
  protected get all(): CryptoEntry[] {
    return this.maps;
  }

  protected entriesOn(name: string): CryptoEntry[] {
    const map = this.mapOn.get(name);
    return map === undefined ? [] : this.maps.filter((e) => e.map === map);
  }

  protected listens(name: string, _v: 1 | 2 = 2): boolean {
    return this.enabled.has(name);
  }

  protected version(_e: CryptoEntry): 1 | 2 {
    return 2;
  }

  /** Whether an entry accepts this version from its peer. */
  protected speaks(e: CryptoEntry, v: 1 | 2): boolean {
    return this.version(e) === v;
  }

  /** After a failure: whether the same peer is worth another try, in another way. */
  protected fallback(_e: CryptoEntry, _t: Tunnel): boolean {
    return false;
  }

  protected groupFor(peer: Ipv4Address, _v?: 1 | 2): TunnelGroup | undefined {
    return this.groups.get(peer);
  }

  /** The interface an entry talks from, when a message came in on `name`. */
  protected home(_e: CryptoEntry, name: string): string {
    return name;
  }

  protected localAddress(_e: CryptoEntry | undefined, iface: Interface, peer: Ipv4Address): Ipv4Address | undefined {
    return this.host.local(iface, peer);
  }

  /** Whether we ask this peer now and then if it is still there. */
  protected probes(_t: Tunnel): boolean {
    return true;
  }

  protected entryOf(t: Tunnel): CryptoEntry | undefined {
    return this.all.find((m) => m.map === t.map && m.seq === t.seq && m.peers.includes(t.peer));
  }

  /** The peer an entry uses now: the one with a tunnel, else the one whose turn it is. */
  peerOf(e: CryptoEntry): Ipv4Address | undefined {
    return e.peers.find((p) => this.tunnels.get(p)?.state === 'up') ?? e.peers[e.turn % Math.max(1, e.peers.length)];
  }

  /** The crypto map entry that wants this packet, on the interface it leaves by. */
  match(egress: Interface, p: IpPacket): CryptoEntry | undefined {
    if (p.kind === 'esp') return undefined;
    return this.entriesOn(this.nameOf(egress)).find((e) => e.peers.length > 0 && this.host.protects(e, p));
  }

  /** What computers connecting on this interface may use; undefined where IKEv2 is not enabled. */
  forUsers(iface: string): { ike: string[]; esp: string[] } | undefined {
    if (!this.enabled.has(iface)) return undefined;
    const map = this.mapOn.get(iface);
    const names = this.maps.filter((e) => e.map === map && e.dynamic).flatMap((e) => [...(this.dynamic.get(e.dynamic!) ?? [])].sort(([a], [b]) => a - b).flatMap(([, list]) => list));
    return { ike: this.ikeOffers(), esp: this.suites(names) };
  }

  protected ikeOffers(_e?: CryptoEntry, _v?: 1 | 2): string[] {
    return [...new Set([...this.policies.values()].sort((a, b) => a.seq - b.seq).flatMap(offersOf))];
  }

  protected espOffers(e: CryptoEntry, _v?: 1 | 2): string[] {
    return this.suites(e.proposals);
  }

  protected suites(names: string[]): string[] {
    return names.flatMap((n) => {
      const p = this.proposals.get(n);
      return p ? pairs(p.encryption, p.integrity) : [];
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
    return this.isUp(peer) || this.all.some((e) => e.peers.includes(peer) && e.peers.some((p) => this.isUp(p)));
  }

  // ---------------------------------------------------------------- negotiation

  /** Starts IKEv2 towards the peer of `e`, unless that is under way or just failed. */
  initiate(e: CryptoEntry, iface: string): void {
    const peer = this.peerOf(e);
    if (!peer) return;
    const t = this.tunnel(e, peer, iface);
    if (t.state !== 'down' || this.host.now() - t.tried < HOLDOFF_MS) return;
    const missing = this.lacking(e, peer, iface);
    t.tried = this.host.now();
    if (missing) {
      this.fail(t, missing);
      return;
    }
    const v1 = this.version(e) === 1;
    Object.assign(t, { v: v1 ? 1 : 2, state: 'init', initiator: true, ike: undefined, phase1: undefined, pfs: undefined, session: ++this.counter, attempts: 0, error: undefined, natt: undefined, nonces: [this.nonce(), ''], keys: undefined, cipher: undefined, identity: undefined });
    this.host.log(`%FW-5-750001: Local:${this.localOf(t)}:500 Remote:${t.peer}:500 Received request to establish an IPsec tunnel`);
    if (v1) this.transmit(t, { exchange: 'MM_SA', response: false, session: t.session, proposals: this.ikeOffers(e, 1) });
    else this.greet(t, groupOf(this.ikeOffers(e, 2)[0]!));
  }

  /** What the configuration still lacks for this entry to work. */
  protected lacking(e: CryptoEntry, peer: Ipv4Address, iface: string): string | undefined {
    return !this.enabled.has(iface) ? `crypto ikev2 is not enabled on ${iface}` : !this.policies.size ? 'no crypto ikev2 policy' : this.unready(peer, 2) ? this.unready(peer, 2) : !this.espOffers(e).length ? 'no ipsec-proposal in the crypto map' : undefined;
  }

  /** The first message, with our half of the key exchange. */
  private greet(t: Tunnel, group: number): void {
    const key = dhKey(group, `${this.host.seed()}|${t.nonces[0]}|${t.peer}`);
    this.dh.set(t.peer, key);
    this.transmit(t, { exchange: 'SA_INIT', response: false, session: t.session, proposals: this.ikeOffers(this.entryOf(t), 2), nonce: t.nonces[0], ke: { group, share: key.share }, from: this.own(t) });
  }

  /** What is missing to prove who we are to this peer, or to know who it is. */
  protected unready(peer: Ipv4Address, v?: 1 | 2): string | undefined {
    const g = this.groupFor(peer, v);
    if (!g || (!g.key && !g.trustpoint)) return `no pre-shared key or certificate in tunnel-group ${peer}`;
    if (g.trustpoint && !this.identityOf(g)) return `trustpoint ${g.trustpoint} has no certificate`;
    if (!g.certificate && !g.remoteKey) return `tunnel-group ${peer} does not say how the peer proves who it is`;
    return undefined;
  }

  private identityOf(g: TunnelGroup): { point: Trustpoint; chain: ReturnType<Pki['chainOf']> } | undefined {
    const point = this.host.pki.trustpoints.get(g.trustpoint ?? '');
    const chain = this.host.pki.chainOf(point);
    return point && chain.length ? { point, chain } : undefined;
  }

  /** Our proof, and our certificate when that is what we use. */
  private present(t: Tunnel, side: 'i' | 'r'): Pick<IkeMessage, 'auth' | 'cert'> {
    const g = this.groupFor(t.peer, t.v)!;
    const id = this.identityOf(g);
    return id ? { auth: certProof(t.keys!, this.host.pki.secretOf(id.point)!, side), cert: id.chain } : { auth: keyProof(t.keys!, g.key ?? '', side) };
  }

  /** Why the peer has not shown who it is; undefined when it has. */
  private doubt(t: Tunnel, m: IkeMessage, side: 'i' | 'r'): string | undefined {
    const g = this.groupFor(t.peer, t.v);
    if (!g) return 'there is no tunnel-group for it';
    if (!g.certificate) return !m.cert && g.remoteKey && m.auth === keyProof(t.keys!, g.remoteKey, side) ? undefined : m.cert ? 'the peer shows a certificate, but a pre-shared key is expected' : 'the pre-shared keys differ';
    const [cert] = m.cert ?? [];
    if (!cert) return 'the peer shows no certificate';
    const problem = this.host.pki.problem(m.cert!) ?? (certProves(t.keys!, cert, m.auth ?? '', side) ? undefined : 'the peer does not hold the key of its certificate');
    if (!problem) t.identity = cert.subject;
    return problem;
  }

  private own(t: Tunnel): Ipv4Address | undefined {
    const iface = this.host.interfaceNamed(t.iface);
    return iface && this.localAddress(this.entryOf(t), iface, t.peer);
  }

  localOf(t: Tunnel): string {
    return this.own(t) ?? 'unassigned';
  }

  /** Sends to a peer, encrypted as soon as there are keys. */
  private out(iface: Interface, t: Tunnel, m: IkeMessage, ports = this.ports(t)): void {
    this.host.send(iface, t.peer, t.keys && !IN_CLEAR.has(m.exchange) ? sealIke(t.keys, t.initiator, m) : m, ports);
  }

  private ports(t: Tunnel): IkePorts {
    return t.natt === undefined ? PLAIN : { local: NATT_PORT, remote: t.natt };
  }

  private nonce(): string {
    return digest(`${this.host.seed()}|${++this.counter}|${this.host.now()}`) + digest(`${this.counter}|${this.host.seed()}`);
  }

  /** Sends a request and repeats it until it is answered or the peer is given up. */
  private transmit(t: Tunnel, msg: IkeMessage): void {
    const iface = this.host.interfaceNamed(t.iface);
    this.stop(t);
    if (!iface?.isUp || !this.own(t)) return this.fail(t, `interface ${t.iface} is down or has no address`);
    this.out(iface, t, msg);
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
    if (news) this.host.log(`%FW-4-750003: Local:${this.localOf(t)}:500 Remote:${t.peer}:500 Negotiation aborted due to ERROR: ${why}`);
    // Another address of the same site may answer. Each is asked once before traffic has to ask again.
    const e = this.entryOf(t);
    if (e && t.initiator && this.fallback(e, t)) return this.initiate(e, t.iface);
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
    if (tell && iface?.isUp && this.own(t)) this.out(iface, t, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'DELETE' });
    this.stop(t);
    const was = t.state;
    Object.assign(t, { state: 'down', spiIn: 0, spiOut: 0, upSince: undefined, silent: 0, error: undefined, tried: -Infinity, keys: undefined, cipher: undefined });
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
    Object.assign(t, { state: 'up', upSince: this.host.now(), last: this.host.now(), silent: 0, error: undefined, sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 } });
    this.host.log(`%FW-5-750006: Local:${this.localOf(t)}:500 Remote:${t.peer}:500 SA UP. Reason: ${t.initiator ? 'New Connection Established by us' : 'New Connection Established by the peer'}`);
  }

  receive(iface: Interface, peer: Ipv4Address, wire: IkeMessage, ports: IkePorts = PLAIN): void {
    const known = this.tunnels.get(peer);
    const mine = known !== undefined && known.session === wire.session ? known : undefined;
    let m = wire;
    if (wire.sealed !== undefined) {
      // A key we no longer have: the peer still believes in a tunnel that is gone.
      if (!mine?.keys) return wire.response ? undefined : this.host.send(iface, peer, { exchange: 'INFORMATIONAL', response: false, session: 0, notify: 'INVALID_SPI' }, ports);
      const opened = openIke(mine.keys, !mine.initiator, wire);
      if (!opened) return void this.host.log(`%FW-4-750003: Local:${this.localOf(mine)}:${ports.local} Remote:${peer}:${ports.remote} A message that is not sealed with our keys was dropped`);
      m = opened;
    } else if (mine?.keys && !IN_CLEAR.has(wire.exchange) && wire.session !== 0) return;
    const reply = (fields: Partial<IkeMessage>) => {
      const answer: IkeMessage = { exchange: m.exchange, response: true, session: m.session, ...fields };
      if (known) this.out(iface, known, answer, ports);
      else this.host.send(iface, peer, answer, ports);
    };
    // A NAT may hand the peer another port at any time: answer where the last message came from.
    if (mine && ports.local === NATT_PORT) mine.natt = ports.remote;
    const arrived = this.nameOf(iface);
    if (m.exchange === 'INFORMATIONAL') {
      const t = known;
      if (m.notify === 'DELETE' || m.notify === 'INVALID_SPI') {
        // About the tunnel we have, not one this replaced.
        if (t?.state === 'up' && (m.session === t.session || m.session === 0)) this.drop(peer, m.notify === 'DELETE' ? 'Peer Terminate' : 'Peer lost the tunnel', false);
      } else if (m.response) {
        if (t) t.silent = 0;
      } else if (t?.state === 'up' && t.session === m.session) reply({ notify: 'ALIVE' });
      return;
    }
    const entry = this.entriesOn(arrived).find((e) => e.peers.includes(peer));
    const name = entry ? this.home(entry, arrived) : arrived;
    if (m.exchange === 'MM_SA' || m.exchange === 'MM_KE' || m.exchange === 'MM_AUTH' || m.exchange === 'QM') return this.receiveV1(iface, name, peer, m, known, entry, ports, reply);
    if (m.response) {
      const t = known;
      if (!t || !t.initiator || t.session !== m.session || (t.state !== 'init' && t.state !== 'auth')) return;
      if (m.notify === 'INVALID_KE_PAYLOAD' && t.state === 'init' && m.proposals?.[0] && this.ikeOffers(this.entryOf(t), 2).includes(m.proposals[0]) && t.attempts < RETRY_MS.length) return this.greet(t, groupOf(m.proposals[0]));
      if (m.notify) return this.fail(t, m.reason ?? NOTIFY_TEXT[m.notify] ?? m.notify);
      if (m.exchange === 'SA_INIT' && t.state === 'init') {
        const e = this.entryOf(t);
        if (!e) return this.fail(t, 'the crypto map entry is gone');
        const suite = m.proposals?.[0];
        const key = this.dh.get(peer);
        if (!suite || !m.ke || !key || !this.ikeOffers(e, 2).includes(suite) || m.ke.group !== key.group) return this.fail(t, NOTIFY_TEXT.NO_PROPOSAL_CHOSEN!);
        const nonces: [string, string] = [t.nonces[0], m.nonce ?? ''];
        const keys = this.agree(suite, nonces, [key.share, m.ke.share], key, m.ke.share);
        if (!keys) return this.fail(t, 'the peer sent an invalid Diffie-Hellman share');
        Object.assign(t, { ike: suite, nonces, keys, state: 'auth', attempts: 0 });
        if ((m.seen !== undefined && m.seen !== this.own(t)) || (m.from !== undefined && m.from !== peer)) t.natt = e.noNatt ? undefined : NATT_PORT;
        t.spiIn = this.spi();
        return this.transmit(t, { exchange: 'AUTH', response: false, session: t.session, ...this.present(t, 'i'), child: { spi: t.spiIn, proposals: this.espOffers(e, 2), selectors: this.host.selectors(e) } });
      }
      if (m.exchange === 'AUTH' && t.state === 'auth') {
        const doubt = this.doubt(t, m, 'r');
        const esp = m.child?.proposals[0];
        const e = this.entryOf(t);
        if (doubt || !esp || !e || !this.espOffers(e, 2).includes(esp)) {
          // The peer thinks this worked: tell it that it did not.
          this.out(iface, t, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'DELETE' });
          return this.fail(t, doubt ? `authentication failed (${doubt})` : NOTIFY_TEXT.NO_PROPOSAL_CHOSEN!);
        }
        t.spiOut = m.child!.spi;
        t.esp = esp;
        t.cipher = espKeys(t.keys!, esp, true);
        this.up(t);
      }
      return;
    }
    // ---- we answer
    if (!this.listens(name, 2)) return;
    if (!entry) return void this.host.log(`%FW-4-750014: Remote:${peer}:500 no crypto map entry on ${name} names this peer; request ignored`);
    if (!this.speaks(entry, 2)) return void this.host.log(`%FW-4-750014: Remote:${peer}:500 asks for IKEv2, but the entry for this peer uses IKEv1; request ignored`);
    if (m.exchange === 'SA_INIT') {
      const init = (fields: Partial<IkeMessage>) => this.host.send(iface, peer, { exchange: 'SA_INIT', response: true, session: m.session, ...fields }, ports);
      const chosen = m.proposals?.find((p) => this.ikeOffers(entry, 2).includes(p));
      const local = this.localAddress(entry, iface, peer);
      if (!chosen || !m.ke) {
        this.host.log(`%FW-4-750003: Local:${local}:500 Remote:${peer}:500 Negotiation aborted due to ERROR: Failed to find a matching IKEv2 policy`);
        return init({ notify: 'NO_PROPOSAL_CHOSEN' });
      }
      if (m.ke.group !== groupOf(chosen)) return init({ notify: 'INVALID_KE_PAYLOAD', proposals: [chosen] });
      const t = this.tunnel(entry, peer, name);
      // Both sides started at once: the higher address gives way.
      if (t.state === 'init' || t.state === 'auth') {
        if (t.initiator && (local ?? '') < peer) return;
        this.stop(t);
      }
      const ours = this.nonce();
      const key = dhKey(m.ke.group, `${this.host.seed()}|${ours}|${peer}`);
      const nonces: [string, string] = [m.nonce ?? '', ours];
      const keys = this.agree(chosen, nonces, [m.ke.share, key.share], key, m.ke.share);
      if (!keys) return init({ notify: 'NO_PROPOSAL_CHOSEN' });
      Object.assign(t, { v: 2, state: 'auth', initiator: false, session: m.session, ike: chosen, nonces, keys, cipher: undefined, identity: undefined, error: undefined, natt: undefined });
      return init({ proposals: [chosen], nonce: ours, ke: { group: key.group, share: key.share }, from: local, seen: peer });
    }
    const t = this.tunnel(entry, peer, name);
    if (ports.local === NATT_PORT) t.natt = ports.remote;
    if (t.initiator || t.session !== m.session || !t.keys || !m.child || (t.state !== 'auth' && t.state !== 'up')) return;
    const refuse = (notify: NonNullable<IkeMessage['notify']>, why = NOTIFY_TEXT[notify]!) => {
      reply({ notify, reason: why });
      this.fail(t, why);
    };
    const doubt = this.unready(peer, 2) ?? this.doubt(t, m, 'i');
    if (doubt) return refuse('AUTHENTICATION_FAILED', `authentication failed (${doubt})`);
    const esp = m.child.proposals.find((p) => this.espOffers(entry, 2).includes(p));
    if (!esp) return refuse('NO_PROPOSAL_CHOSEN');
    const selectors = this.host.selectors(entry);
    if (!m.child.selectors.length || !m.child.selectors.every((s) => selectors.some((o) => within(s.local, o.remote) && within(s.remote, o.local)))) return refuse('TS_UNACCEPTABLE');
    if (t.state === 'auth') {
      Object.assign(t, { spiIn: this.spi(), spiOut: m.child.spi, esp, cipher: espKeys(t.keys, esp, false) });
      this.up(t);
    }
    reply({ ...this.present(t, 'r'), child: { spi: t.spiIn, proposals: [esp], selectors } });
  }

  /** IKEv1. Main mode takes three round trips (proposals, keys, identities), and quick mode then makes the tunnel. */
  private receiveV1(iface: Interface, name: string, peer: Ipv4Address, m: IkeMessage, known: Tunnel | undefined, entry: CryptoEntry | undefined, ports: IkePorts, reply: (m: Partial<IkeMessage>) => void): void {
    if (m.response) {
      const t = known;
      const e = t && this.entryOf(t);
      if (!t || !t.initiator || t.session !== m.session || (t.state !== 'init' && t.state !== 'auth')) return;
      if (m.notify) return this.fail(t, m.reason ?? NOTIFY_TEXT[m.notify] ?? m.notify);
      if (!e) return this.fail(t, 'the crypto map entry is gone');
      if (m.exchange === 'MM_SA' && !t.ike) {
        const suite = m.proposals?.[0];
        if (!suite || !this.ikeOffers(e, 1).includes(suite)) return this.fail(t, NOTIFY_TEXT.NO_PROPOSAL_CHOSEN!);
        const key = dhKey(groupOf(suite), `${this.host.seed()}|${t.nonces[0]}|${peer}`);
        this.dh.set(peer, key);
        Object.assign(t, { ike: suite, attempts: 0 });
        return this.transmit(t, { exchange: 'MM_KE', response: false, session: t.session, nonce: t.nonces[0], ke: { group: key.group, share: key.share }, from: this.own(t) });
      }
      if (m.exchange === 'MM_KE' && t.ike && !t.keys) {
        const key = this.dh.get(peer);
        const nonces: [string, string] = [t.nonces[0], m.nonce ?? ''];
        const keys = key && m.ke && this.agree(t.ike, nonces, [key.share, m.ke.share], key, m.ke.share);
        if (!keys) return this.fail(t, 'the peer sent an invalid Diffie-Hellman share');
        Object.assign(t, { nonces, keys, state: 'auth', attempts: 0 });
        if ((m.seen !== undefined && m.seen !== this.own(t)) || (m.from !== undefined && m.from !== peer)) t.natt = e.noNatt ? undefined : NATT_PORT;
        return this.transmit(t, { exchange: 'MM_AUTH', response: false, session: t.session, ...this.present(t, 'i') });
      }
      const abandon = (why: string) => {
        this.out(iface, t, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'DELETE' });
        this.fail(t, why);
      };
      if (m.exchange === 'MM_AUTH' && t.keys && !t.phase1) {
        const doubt = this.doubt(t, m, 'r');
        if (doubt) return abandon(`authentication failed (${doubt})`);
        const pfs = e.pfs === undefined ? undefined : dhKey(e.pfs, `${this.host.seed()}|pfs|${t.nonces[0]}|${peer}`);
        Object.assign(t, { phase1: true, attempts: 0, spiIn: this.spi(), pfs });
        return this.transmit(t, { exchange: 'QM', response: false, session: t.session, child: { spi: t.spiIn, proposals: this.espOffers(e, 1), selectors: this.host.selectors(e), ...(pfs ? { ke: { group: pfs.group, share: pfs.share } } : {}) } });
      }
      if (m.exchange === 'QM' && t.phase1 && m.child) {
        const esp = m.child.proposals[0];
        const secret = t.pfs && m.child.ke ? this.shared(t.pfs, m.child.ke.share) : undefined;
        if (!esp || !this.espOffers(e, 1).includes(esp) || (t.pfs && !secret)) return abandon(NOTIFY_TEXT.NO_PROPOSAL_CHOSEN!);
        Object.assign(t, { spiOut: m.child.spi, esp, cipher: espKeys(t.keys!, esp, true, secret) });
        this.out(iface, t, { exchange: 'QM', response: false, session: t.session, notify: 'ALIVE' });
        this.up(t);
      }
      return;
    }
    // ---- we answer
    if (!this.listens(name, 1) || m.notify) return;
    if (!entry) return void this.host.log(`%FW-4-750014: Remote:${peer}:500 no crypto map entry on ${name} names this peer; request ignored`);
    if (!this.speaks(entry, 1)) return void this.host.log(`%FW-4-750014: Remote:${peer}:500 asks for IKEv1, but the entry for this peer uses IKEv2; request ignored`);
    const plain = (fields: Partial<IkeMessage>) => this.host.send(iface, peer, { exchange: m.exchange, response: true, session: m.session, ...fields }, ports);
    const local = this.localAddress(entry, iface, peer);
    if (m.exchange === 'MM_SA') {
      const chosen = m.proposals?.find((p) => this.ikeOffers(entry, 1).includes(p));
      if (!chosen) {
        this.host.log(`%FW-4-750003: Local:${local}:500 Remote:${peer}:500 Negotiation aborted due to ERROR: no ISAKMP policy in common`);
        return plain({ notify: 'NO_PROPOSAL_CHOSEN' });
      }
      const t = this.tunnel(entry, peer, name);
      if (t.state === 'init' || t.state === 'auth') {
        if (t.initiator && (local ?? '') < peer) return;
        this.stop(t);
      }
      Object.assign(t, { v: 1, state: 'init', initiator: false, session: m.session, ike: chosen, keys: undefined, cipher: undefined, identity: undefined, error: undefined, natt: undefined, phase1: undefined, pfs: undefined });
      return plain({ proposals: [chosen] });
    }
    const t = known;
    if (!t || t.initiator || t.session !== m.session || !t.ike) return;
    if (m.exchange === 'MM_KE') {
      if (!m.ke || m.ke.group !== groupOf(t.ike)) return;
      const ours = this.nonce();
      const key = dhKey(m.ke.group, `${this.host.seed()}|${ours}|${peer}`);
      const nonces: [string, string] = [m.nonce ?? '', ours];
      const keys = this.agree(t.ike, nonces, [m.ke.share, key.share], key, m.ke.share);
      if (!keys) return plain({ notify: 'NO_PROPOSAL_CHOSEN' });
      Object.assign(t, { nonces, keys, state: 'auth' });
      return plain({ nonce: ours, ke: { group: key.group, share: key.share }, from: local, seen: peer });
    }
    if (!t.keys || (t.state !== 'auth' && t.state !== 'up')) return;
    if (ports.local === NATT_PORT) t.natt = ports.remote;
    const refuse = (notify: NonNullable<IkeMessage['notify']>, why = NOTIFY_TEXT[notify]!) => {
      reply({ notify, reason: why });
      this.fail(t, why);
    };
    if (m.exchange === 'MM_AUTH') {
      const doubt = this.unready(peer, 1) ?? this.doubt(t, m, 'i');
      if (doubt) return refuse('AUTHENTICATION_FAILED', `authentication failed (${doubt})`);
      t.phase1 = true;
      return reply(this.present(t, 'r'));
    }
    if (!t.phase1 || !m.child) return;
    const esp = m.child.proposals.find((p) => this.espOffers(entry, 1).includes(p));
    if (!esp || (entry.pfs !== undefined && m.child.ke?.group !== entry.pfs)) return refuse('NO_PROPOSAL_CHOSEN');
    const selectors = this.host.selectors(entry);
    if (!m.child.selectors.length || !m.child.selectors.every((s) => selectors.some((o) => within(s.local, o.remote) && within(s.remote, o.local)))) return refuse('TS_UNACCEPTABLE');
    if (t.state === 'auth') {
      const pfs = m.child.ke && dhKey(m.child.ke.group, `${this.host.seed()}|pfs|${t.nonces[1]}|${peer}`);
      const secret = pfs && this.shared(pfs, m.child.ke!.share);
      if (pfs && !secret) return refuse('NO_PROPOSAL_CHOSEN');
      Object.assign(t, { spiIn: this.spi(), spiOut: m.child.spi, esp, pfs, cipher: espKeys(t.keys, esp, false, secret) });
      this.up(t);
    }
    reply({ child: { spi: t.spiIn, proposals: [esp], selectors, ...(t.pfs ? { ke: { group: t.pfs.group, share: t.pfs.share } } : {}) } });
  }

  private shared(own: DhKey, share: string): Uint8Array | undefined {
    try {
      return dhShared(own, share);
    } catch {
      return undefined;
    }
  }

  private agree(suite: string, nonces: [string, string], shares: [string, string], own: DhKey, theirs: string): IkeKeys | undefined {
    try {
      return ikeKeys(suite, nonces, shares, dhShared(own, theirs));
    } catch {
      return undefined;
    }
  }

  private spi(): number {
    return parseInt(this.nonce().slice(0, 8), 16) || 1;
  }

  // ---------------------------------------------------------------- traffic

  /** Wraps a packet for the peer. Undefined while the tunnel is not up. */
  encapsulate(peer: Ipv4Address, p: IpPacket, bytes: number, egress?: string): EspPacket | UdpPacket | undefined {
    const t = this.tunnels.get(peer);
    const own = t && this.own(t);
    if (t?.state !== 'up' || !own || !t.cipher || (egress !== undefined && egress !== t.iface)) return undefined;
    t.sent.packets++;
    t.last = this.host.now();
    t.sent.bytes += bytes;
    const head = { src: own, dst: peer, ttl: 255, ...(p.dscp ? { dscp: p.dscp } : {}) };
    const esp = sealPacket(t.cipher, t.spiOut, t.sent.packets, p, bytes);
    return t.natt === undefined ? { kind: 'esp', ...head, ...esp } : { kind: 'udp', ...head, srcPort: NATT_PORT, dstPort: t.natt, esp };
  }

  /** Unwraps ESP addressed to us, checking that the packet inside is one the tunnel is for. */
  decapsulate(iface: Interface, p: Pick<EspPacket, 'src' | 'spi' | 'seq' | 'sealed' | 'size'>, ports: IkePorts = PLAIN): IpPacket | undefined {
    const t = this.tunnels.get(p.src);
    if (t?.state !== 'up' || t.spiIn !== p.spi) {
      this.host.log(`%FW-4-402116: IPSEC: Received an ESP packet (SPI= 0x${p.spi.toString(16)}, sequence number= ${p.seq}) from ${p.src} with an unknown SPI`);
      if (this.localAddress(this.all.find((e) => e.peers.includes(p.src)), iface, p.src)) this.host.send(iface, p.src, { exchange: 'INFORMATIONAL', response: false, session: 0, notify: 'INVALID_SPI' }, ports);
      return undefined;
    }
    const inner = t.cipher && openPacket(t.cipher, p);
    if (!inner) {
      this.host.log(`%FW-4-402119: IPSEC: Received an ESP packet (SPI= 0x${p.spi.toString(16)}, sequence number= ${p.seq}) from ${p.src} that failed authentication`);
      return undefined;
    }
    t.received.packets++;
    t.last = this.host.now();
    t.received.bytes += p.size;
    const e = this.entryOf(t);
    const back = { ...inner, src: inner.dst, dst: inner.src, ...('srcPort' in inner ? { srcPort: inner.dstPort, dstPort: inner.srcPort } : {}) } as IpPacket;
    if (!e || !this.host.protects(e, back)) {
      this.host.log(`%FW-4-402117: IPSEC: Received a packet from ${p.src} for ${inner.src} -> ${inner.dst}, which the crypto map does not protect`);
      return undefined;
    }
    return inner;
  }

  /** Each round: is the peer of every tunnel still there? */
  tick(): void {
    for (const t of this.tunnels.values()) {
      if (t.state !== 'up' || !this.probes(t)) continue;
      const iface = this.host.interfaceNamed(t.iface);
      t.silent++;
      if (iface?.isUp && this.own(t)) this.out(iface, t, { exchange: 'INFORMATIONAL', response: false, session: t.session, notify: 'ALIVE' });
    }
  }

  settle(): boolean {
    let changed = false;
    for (const t of [...this.tunnels.values()]) {
      if (t.state === 'up') {
        const e = this.entryOf(t);
        if (!e || !this.entriesOn(t.iface).includes(e) || this.unready(t.peer, t.v)) this.drop(t.peer, 'Configuration changed');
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
    return [...this.policies.values()].find((p) => offersOf(p).includes(t.ike ?? ''))?.lifetime ?? 86_400;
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
      if (e.direction) out.push(`${head} set connection-type ${e.direction}`);
      if (e.v1?.length) out.push(`${head} set ikev1 transform-set ${e.v1.join(' ')}`);
      if (e.proposals.length) out.push(`${head} set ikev2 ipsec-proposal ${e.proposals.join(' ')}`);
      if (e.pfs !== undefined) out.push(`${head} set pfs group${e.pfs}`);
      if (e.saLifetime !== undefined) out.push(`${head} set security-association lifetime seconds ${e.saLifetime}`);
      if (e.trustpoint) out.push(`${head} set trustpoint ${e.trustpoint}`);
      if (e.noNatt) out.push(`${head} set nat-t-disable`);
      if (e.reverseRoute) out.push(`${head} set reverse-route`);
    }
    for (const [iface, map] of this.mapOn) out.push(`crypto map ${map} interface ${iface}`);
    for (const p of [...this.policies.values()].sort((a, b) => a.seq - b.seq)) out.push(`crypto ikev2 policy ${p.seq}`, ` encryption ${p.encryption}`, ` integrity ${p.integrity}`, ...(p.prf ? [` prf ${p.prf}`] : []), ` group ${[p.group, ...(p.groups ?? [])].join(' ')}`, ` lifetime seconds ${p.lifetime}`);
    for (const i of this.enabled) out.push(`crypto ikev2 enable ${i}`);
    if (!this.permitVpn) out.push('no sysopt connection permit-vpn');
    for (const g of this.groups.values()) {
      out.push(`tunnel-group ${g.peer} type ipsec-l2l`);
      const both = g.key !== undefined && g.key === g.remoteKey && !g.trustpoint && !g.certificate;
      const lines = both ? [` ikev2 pre-shared-key ${g.key}`] : [
        ...(g.certificate ? [' ikev2 remote-authentication certificate'] : g.remoteKey ? [` ikev2 remote-authentication pre-shared-key ${g.remoteKey}`] : []),
        ...(g.trustpoint ? [` ikev2 local-authentication certificate ${g.trustpoint}`] : g.key ? [` ikev2 local-authentication pre-shared-key ${g.key}`] : []),
      ];
      if (g.v1key !== undefined) lines.push(` ikev1 pre-shared-key ${g.v1key}`);
      if (g.v1trustpoint) lines.push(` ikev1 trust-point ${g.v1trustpoint}`);
      if (g.keepalive) lines.push(g.keepalive === 'disable' ? ' isakmp keepalive disable' : ` isakmp keepalive threshold ${g.keepalive.threshold} retry ${g.keepalive.retry}`);
      lines.push(...[...(g.extras ?? [])].filter(([k]) => k.startsWith('ipsec ')).map(([, l]) => ` ${l}`));
      if (lines.length) out.push(`tunnel-group ${g.peer} ipsec-attributes`, ...lines);
    }
    return out;
  }
}

const NOTIFY_TEXT: Partial<Record<NonNullable<IkeMessage['notify']>, string>> = {
  NO_PROPOSAL_CHOSEN: 'the two sides have no encryption proposal in common',
  AUTHENTICATION_FAILED: 'authentication failed (the pre-shared keys differ)',
  TS_UNACCEPTABLE: 'the protected networks do not mirror each other',
};
