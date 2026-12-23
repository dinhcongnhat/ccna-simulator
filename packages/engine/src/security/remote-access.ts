import { ipToInt, prefixToMask, type Ipv4Address } from '../core/addressing';
import { digest } from '../core/digest';
import type { IkeMessage, IpPacket, UdpPacket, VpnControl } from '../core/frames';
import { ipv6InPrefix } from '../core/ipv6';
import type { Interface } from '../devices/device';
import { isV6 } from '../ipv6/convert';
import type { IpPool } from '../services/ip-pool';
import { dhKey, dhShared } from './crypto';
import { certProof, certProves, espKeys, groupOf, ikeKeys, keyProof, openIke, openPacket, sealIke, sealPacket, type EspKeys, type IkeKeys } from './ike';
import { commonName, type Pki } from './pki';
import { blockPrefixes } from './prefixes';
import type { PolicyStore } from './policy';

/**
 * Remote-access VPN: staff at home connect to the firewall over TLS (TCP 443), log in, and get an
 * address from a pool. Their traffic then travels in DTLS (UDP 443). The connection profile
 * (`tunnel-group`) says who checks the password and which pool is used; the group policy says what
 * goes through the tunnel, which DNS servers to use and what the users may reach.
 *
 * With `vpn-tunnel-protocol ikev2` they may use IPsec instead: IKEv2 on UDP 500, then everything in UDP
 * 4500. The firewall first proves who it is, with its certificate or the group's pre-shared key; only then does
 * the computer send the user name and password (EAP), a certificate of the user, or both. A `crypto map` with a dynamic entry says which encryption is allowed.
 */

export const VPN_PORT = 443;
export const VPN_MTU = 1406;
const SILENT_ROUNDS = 3;
/** Negotiations that have not finished: more than this and the oldest is forgotten. */
const HANDSHAKES = 200;

export const TUNNEL_PROTOCOLS = ['ikev1', 'ikev2', 'l2tp-ipsec', 'ssl-client', 'ssl-clientless'] as const;
export type TunnelProtocol = (typeof TUNNEL_PROTOCOLS)[number];

export interface GroupPolicy {
  name: string;
  /** `split-tunnel-policy`: everything through the tunnel, only the listed networks, or all but them. */
  split: 'tunnelall' | 'tunnelspecified' | 'excludespecified';
  /** The standard access list with the networks behind the tunnel. */
  splitList?: string;
  dns: Ipv4Address[];
  domain?: string;
  banner?: string;
  /** `vpn-filter value <acl>`: what the users may reach. */
  filter?: string;
  /** `vpn-tunnel-protocol`: how the users may connect. */
  protocols: TunnelProtocol[];
  /** `vpn-simultaneous-logins`. */
  logins: number;
  /** `vpn-idle-timeout`, in minutes; undefined for none. */
  idle?: number;
  /** `vpn-session-timeout`, in minutes. */
  session?: number;
  /** `address-pools value`: instead of the pool of the connection profile. */
  pools?: string[];
  /** `group-lock value`: only users who come by this connection profile. */
  lock?: string;
  /** Settings that are only kept, by name. */
  extras?: Map<string, string>;
}

/** `username <name> attributes`: what is different for one user. */
export interface UserAttributes {
  policy?: string;
  /** `service-type`: admin may do everything, nas-prompt only the command line, remote-access only the VPN. */
  service?: 'admin' | 'nas-prompt' | 'remote-access';
  filter?: string;
  address?: Ipv4Address;
  mask?: number;
  lock?: string;
  logins?: number;
  idle?: number | 'none';
  session?: number;
  extras?: Map<string, string>;
}

export interface ConnectionProfile {
  name: string;
  pool?: string;
  /** `ipv6-address-pool`: users get an IPv6 address as well. */
  pool6?: string;
  policy?: string;
  /** `authentication-server-group <group> [LOCAL]`; LOCAL when not set. */
  servers?: string;
  /** Local users when the servers do not answer. */
  fallback?: boolean;
  /** `group-alias <name> enable`: the names users pick from. */
  aliases: string[];
  /** What users show: a name and password (the default), a certificate, or both. */
  proof?: 'certificate' | 'both';
  /** `ikev2 local-authentication certificate <trustpoint>`: instead of a key every computer has to know. */
  trustpoint?: string;
  /** `ikev2 local-authentication pre-shared-key`: how the firewall proves who it is. */
  key?: string;
  /** `ikev2 remote-authentication eap query-identity`: users log in with a name and password. */
  eap?: boolean;
  /** `strip-realm`: `an@corp.vn` logs in as `an`. */
  stripRealm?: boolean;
  /** Settings that are only kept, by section and name. */
  extras?: Map<string, string>;
}

export interface VpnUserSession {
  id: string;
  number: number;
  user: string;
  profile: string;
  policy: string;
  /** What the session is known by: the IPv4 address, or the IPv6 one when there is no other. */
  address: Ipv4Address;
  address6?: string;
  /** What seals the tunnel. */
  cipher: EspKeys;
  publicIp: Ipv4Address;
  publicPort: number;
  iface: string;
  client: string;
  since: number;
  last: number;
  silent: number;
  sent: { packets: number; bytes: number };
  received: { packets: number; bytes: number };
  /** Connected with IKEv2 and IPsec instead of TLS. */
  ike?: { session: number; suite: string; esp: string; spiIn: number; spiOut: number; keys: IkeKeys };
}

/** An IKEv2 negotiation with a computer. */
interface Handshake {
  suite: string;
  nonces: [string, string];
  keys: IkeKeys;
  /** The user's certificate, checked. */
  subject?: string;
  profile?: ConnectionProfile;
  esp?: string;
  spiOut: number;
  /** The login is being checked, or this was the answer. */
  busy?: boolean;
  answer?: Partial<IkeMessage>;
}

export type UserMessage = Pick<UdpPacket, 'dtls' | 'ike' | 'esp'>;

export interface RemoteAccessHost {
  now(): number;
  log(line: string): void;
  policy: PolicyStore;
  pki: Pki;
  /** Something only this device has. */
  seed(): string;
  /** Our address on an interface, in the version of IP the client uses. */
  local(iface: Interface, client: Ipv4Address): Ipv4Address | undefined;
  pools: Map<string, IpPool>;
  interfaceNamed(nameif: string): Interface | undefined;
  busy(ip: Ipv4Address): boolean;
  authenticate(profile: ConnectionProfile, username: string, password: string, done: (ok: 'pass' | 'fail' | 'error') => void): void;
  /** From UDP 443 for DTLS; IKE and ESP leave from 4500 unless `local` says otherwise. */
  send(iface: Interface, to: Ipv4Address, port: number, m: UserMessage, local?: number): void;
  /** The encryption computers may use here; undefined where IKEv2 is off. */
  offers(iface: string): { ike: string[]; esp: string[] } | undefined;
  changed(): void;
}

export const DEFAULT_POLICY = 'DfltGrpPolicy';

/** The default policy as it comes out of the box. */
export const plainPolicy = (): GroupPolicy => ({ name: DEFAULT_POLICY, split: 'tunnelall', dns: [], protocols: ['ssl-client'], logins: 3, idle: 30 });

/** A packet out of a user's tunnel, and whether `vpn-filter` lets it through. */
export interface FromUser {
  inner: IpPacket;
  session: VpnUserSession;
  allowed: boolean;
}

export class RemoteAccess {
  /** `webvpn` / `enable <nameif>`: where clients may connect. */
  readonly enabled = new Set<string>();
  /** `anyconnect enable`: tunnels, not only the login page. */
  tunnels = false;
  readonly policies = new Map<string, GroupPolicy>([[DEFAULT_POLICY, plainPolicy()]]);
  readonly profiles = new Map<string, ConnectionProfile>();
  /** By user name. */
  readonly attributes = new Map<string, UserAttributes>();
  /** Settings of `webvpn` that are only kept. */
  readonly extras = new Map<string, string>();
  /** By the address each user was given. */
  readonly sessions = new Map<Ipv4Address, VpnUserSession>();
  total = 0;
  peak = 0;
  private readonly handshakes = new Map<string, Handshake>();
  private counter = 0;

  constructor(private readonly host: RemoteAccessHost) {}

  get configured(): boolean {
    return this.enabled.size > 0 || this.profiles.size > 0;
  }

  /** Removing a profile logs its users off. */
  removeProfile(name: string): boolean {
    const found = this.profiles.delete(name);
    if (found) this.endAll((x) => x.profile === name);
    return found;
  }

  endAll(which: (s: VpnUserSession) => boolean): void {
    for (const s of [...this.sessions.values()].filter(which)) this.end(s, 'Administrator Reset');
  }

  /** The policy of a user: their own, else that of the connection profile. */
  policyOf(p: ConnectionProfile, user?: string): GroupPolicy {
    const own = user === undefined ? undefined : this.policies.get(this.attributes.get(user)?.policy ?? '');
    return own ?? this.policies.get(p.policy ?? DEFAULT_POLICY) ?? this.policies.get(DEFAULT_POLICY)!;
  }

  /** The names a login window offers. */
  get choices(): string[] {
    return [...this.profiles.values()].flatMap((p) => p.aliases);
  }

  /** The user who has this address, of either version. */
  holder(ip: Ipv4Address): VpnUserSession | undefined {
    return this.sessions.get(ip) ?? (ip.includes(':') ? [...this.sessions.values()].find((s) => s.address6 === ip) : undefined);
  }

  /** The networks a policy sends through the tunnel; undefined for everything. */
  routes(g: GroupPolicy): { network: Ipv4Address; prefix: number }[] | undefined {
    if (g.split === 'tunnelall') return undefined;
    const acl = g.splitList ? this.host.policy.acls.get(g.splitList) : undefined;
    const blocks = (acl?.entries ?? []).filter((e) => e.action === 'permit' && !e.inactive).flatMap((e) => this.host.policy.blocks(e.src));
    if (g.split === 'tunnelspecified') return blocks.flatMap(blockPrefixes);
    // Everything but these: the gaps between them.
    const out: ReturnType<typeof blockPrefixes> = [];
    let at = 0n;
    for (const b of blocks.filter((x) => !x.six).sort((x, y) => (x.from < y.from ? -1 : 1))) {
      if (b.from > at) out.push(...blockPrefixes({ six: false, from: at, to: b.from - 1n }));
      if (b.to + 1n > at) at = b.to + 1n;
    }
    if (at <= 0xffffffffn) out.push(...blockPrefixes({ six: false, from: at, to: 0xffffffffn }));
    return out;
  }

  private profileFor(group: string | undefined): ConnectionProfile | undefined {
    const profiles = [...this.profiles.values()];
    return group ? profiles.find((p) => p.name === group || p.aliases.includes(group)) : profiles.length === 1 ? profiles[0] : undefined;
  }

  /** A client asks to log in. `reply` may be called later, once a server has answered. */
  login(iface: Interface, from: { ip: Ipv4Address; port: number }, m: Extract<VpnControl, { op: 'login' }>, reply: (r: VpnControl) => void, cipher: EspKeys, protocol: TunnelProtocol = 'ssl-client', certified?: string): void {
    const refuse = (reason: string, groups?: string[]) => {
      this.host.log(`%FW-6-113015: AAA user authentication Rejected : reason = ${reason} : user = ${m.username} : user IP = ${from.ip}`);
      reply({ op: 'reject', reason, ...(groups ? { groups } : {}) });
    };
    if (protocol === 'ssl-client' && !this.tunnels) return refuse('VPN client access is not enabled on this server');
    const profile = this.profileFor(m.group);
    if (!profile) return refuse(m.group ? `there is no group "${m.group}"` : 'choose a group', this.choices);
    // Who the certificate says it is; the name typed in has to be the same person.
    const holder = certified === undefined ? undefined : commonName(certified);
    if (profile.proof && holder === undefined) return refuse('this group needs a certificate of the user');
    if (profile.proof && m.username && m.username !== holder) return refuse(`the certificate belongs to ${holder}`);
    const typed = profile.proof ? holder! : m.username;
    const username = profile.stripRealm ? typed.split('@')[0]! : typed;
    const own = this.attributes.get(username);
    const checked = (ok: 'pass' | 'fail' | 'error') => {
      if (ok !== 'pass') return refuse(ok === 'error' ? 'the authentication server does not answer' : 'wrong user name or password');
      const g = this.policyOf(profile, username);
      const lock = own?.lock ?? g.lock;
      if (lock !== undefined && lock !== profile.name) return refuse(`this user belongs to group ${lock} (group-lock)`);
      if (!g.protocols.includes(protocol)) return refuse(`group policy ${g.name} does not allow ${protocol}`);
      const running = [...this.sessions.values()].filter((s) => s.user === username).sort((a, b) => a.since - b.since);
      // One login too many: the oldest session makes room.
      while (running.length >= Math.max(1, own?.logins ?? g.logins)) this.end(running.shift()!, 'Preempted by a new login');
      const named = [...(g.pools ?? []), ...(profile.pool ? [profile.pool] : [])].flatMap((n) => this.host.pools.get(n) ?? []);
      const pool = named.find((x) => x.used.size < x.size) ?? named[0];
      const pool6 = profile.pool6 ? this.host.pools.get(profile.pool6) : undefined;
      const busy = (ip: Ipv4Address) => this.host.busy(ip) || this.holder(ip) !== undefined;
      if (own?.address !== undefined) for (const s of [...this.sessions.values()]) if (s.address === own.address && s.user === username) this.end(s, 'Preempted by a new login');
      const [address4, address6] = [own?.address !== undefined && !busy(own.address) ? own.address : pool?.take(username, busy), pool6?.take(username, busy)];
      const address = address4 ?? address6;
      if (!address) {
        this.host.log(`%FW-3-722020: Group <${g.name}> User <${username}> IP <${from.ip}> No address available for SVC connection`);
        return reply({ op: 'reject', reason: pool || pool6 ? 'the server has no address left' : 'no address pool is set for this group' });
      }
      const number = ++this.total;
      const s: VpnUserSession = {
        id: digest(`${number}|${username}|${this.host.now()}`), number, user: username, profile: profile.name, policy: g.name, address, ...(address6 ? { address6 } : {}), cipher, publicIp: from.ip, publicPort: 0, iface: iface.nameif!, client: m.client,
        since: this.host.now(), last: this.host.now(), silent: 0, sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 },
      };
      this.sessions.set(address, s);
      this.peak = Math.max(this.peak, this.sessions.size);
      this.host.log(`%FW-6-113039: Group <${g.name}> User <${s.user}> IP <${from.ip}> VPN client parent session started.`);
      this.host.log(`%FW-4-722051: Group <${g.name}> User <${s.user}> IP <${from.ip}> IPv4 Address <${address4 ?? '-'}> IPv6 address <${address6 ?? '-'}> assigned to session`);
      this.host.changed();
      reply({ op: 'accept', session: s.id, ...(address4 ? { address: address4 } : {}), prefix: (own?.address === address4 ? own?.mask : undefined) ?? pool?.prefix ?? 24, ...(address6 ? { address6, prefix6: pool6!.prefix ?? 64 } : {}), dns: g.dns, domain: g.domain, banner: g.banner, routes: this.routes(g), mtu: VPN_MTU, group: profile.aliases[0] ?? profile.name });
    };
    if (profile.proof === 'certificate') checked('pass');
    else this.host.authenticate(profile, username, m.password, checked);
  }

  end(s: VpnUserSession, reason: string, tell = true): void {
    if (this.sessions.get(s.address) !== s) return;
    this.sessions.delete(s.address);
    const iface = this.host.interfaceNamed(s.iface);
    if (tell && s.ike && iface?.isUp) this.host.send(iface, s.publicIp, s.publicPort, { ike: sealIke(s.ike.keys, false, { exchange: 'INFORMATIONAL', response: false, session: s.ike.session, notify: 'DELETE', reason }) });
    else if (tell && iface?.isUp && s.publicPort) this.host.send(iface, s.publicIp, s.publicPort, { dtls: { type: 'bye', session: s.id, reason } });
    for (const p of this.host.pools.values()) for (const ip of [s.address, s.address6]) if (ip && p.used.get(ip) === s.user) p.release(ip);
    this.host.log(`%FW-4-113019: Group = ${s.profile}, Username = ${s.user}, IP = ${s.publicIp}, Session disconnected. Session Type: ${s.ike ? 'IKEv2' : 'SSL'}, Bytes xmt: ${s.sent.bytes}, Bytes rcv: ${s.received.bytes}, Reason: ${reason}`);
    this.host.changed();
  }

  /** A DTLS packet for us. Returns the packet inside, checked, or nothing. */
  receive(iface: Interface, p: UdpPacket): FromUser | undefined {
    const m = p.dtls!;
    const s = [...this.sessions.values()].find((x) => x.id === m.session);
    if (!s) {
      if (m.type !== 'bye') this.host.send(iface, p.src, p.srcPort, { dtls: { type: 'bye', session: m.session, reason: 'The session is no longer known to the server' } });
      return undefined;
    }
    // The user may have moved to another network: answer where the last packet came from.
    if (m.type !== 'data') this.moved(s, p);
    if (m.type === 'dpd') this.host.send(iface, p.src, p.srcPort, { dtls: { type: 'dpd-ack', session: s.id } });
    if (m.type === 'bye') this.end(s, 'User Requested', false);
    if (m.type !== 'data' || !m.esp) return undefined;
    return this.unwrap(s, p, m.esp);
  }

  /** ESP from a computer; undefined when the SPI belongs to nobody here. */
  bySpi(spi: number): VpnUserSession | undefined {
    return [...this.sessions.values()].find((s) => s.ike?.spiIn === spi);
  }

  receiveEsp(s: VpnUserSession, p: UdpPacket): FromUser | undefined {
    return this.unwrap(s, p, p.esp!);
  }

  private moved(s: VpnUserSession, p: UdpPacket): void {
    Object.assign(s, { publicIp: p.src, publicPort: p.srcPort, silent: 0 });
  }

  private unwrap(s: VpnUserSession, p: UdpPacket, esp: NonNullable<UdpPacket['esp']>): FromUser | undefined {
    const inner = openPacket(s.cipher, esp);
    if (!inner) {
      this.host.log(`%FW-4-402119: Received a packet from ${p.src} for the session of ${s.user} that failed authentication`);
      return undefined;
    }
    this.moved(s, p);
    s.received.packets++;
    s.received.bytes += esp.size;
    s.last = this.host.now();
    if (inner.src !== s.address && inner.src !== s.address6) {
      this.host.log(`%FW-4-722041: User <${s.user}> IP <${s.publicIp}> sent a packet from ${inner.src}, which is not its address`);
      return undefined;
    }
    const filter = this.attributes.get(s.user)?.filter ?? this.policies.get(s.policy)?.filter;
    const acl = filter ? this.host.policy.acls.get(filter) : undefined;
    const rule = acl && this.host.policy.check(acl, inner);
    if (rule) rule.hits++;
    return { inner, session: s, allowed: !acl || rule?.action === 'permit' };
  }

  /** Sends a packet to a user. False when nobody has that address. */
  carry(address: Ipv4Address, p: IpPacket, bytes: number): boolean {
    const s = this.holder(address);
    const iface = s && this.host.interfaceNamed(s.iface);
    if (!s || !iface || !s.publicPort) return false;
    s.sent.packets++;
    s.sent.bytes += bytes;
    s.last = this.host.now();
    this.host.send(iface, s.publicIp, s.publicPort, s.ike ? { esp: sealPacket(s.cipher, s.ike.spiOut, s.sent.packets, p, bytes) } : { dtls: { type: 'data', session: s.id, esp: sealPacket(s.cipher, 0, s.sent.packets, p, bytes) } });
    return true;
  }

  // ---------------------------------------------------------------- IKEv2

  private nonce(): string {
    return digest(`${this.host.seed()}|users|${++this.counter}|${this.host.now()}`) + digest(`${this.counter}|${this.host.seed()}`);
  }

  /** An IKE message. False when it is not from a computer of ours, so it may be from another site. */
  receiveIke(iface: Interface, p: UdpPacket): boolean {
    const wire = p.ike!;
    const at = iface.nameif ?? '';
    const live = [...this.sessions.values()].find((s) => s.ike?.session === wire.session);
    const id = `${p.src}|${wire.session}`;
    const h = this.handshakes.get(id);
    const keys = live?.ike?.keys ?? h?.keys;
    const m = wire.sealed === undefined ? wire : keys && openIke(keys, true, wire);
    const local = this.host.local(iface, p.src);
    if (!m) return keys !== undefined;
    const reply = (fields: Partial<IkeMessage>) => {
      const answer: IkeMessage = { exchange: m.exchange, response: true, session: m.session, ...fields };
      this.host.send(iface, p.src, p.srcPort, { ike: keys && m.exchange !== 'SA_INIT' ? sealIke(keys, false, answer) : answer }, p.dstPort);
    };
    if (m.exchange === 'INFORMATIONAL') {
      if (!live || wire.sealed === undefined) return false;
      this.moved(live, p);
      if (m.notify === 'DELETE') this.end(live, 'User Requested', false);
      else if (!m.response) reply({ notify: 'ALIVE' });
      return true;
    }
    if (m.exchange === 'SA_INIT' ? !m.client : !h) return false;
    const offers = this.host.offers(at);
    if (!offers) return true;
    const no = (notify: NonNullable<IkeMessage['notify']>, why: string, reason?: string) => {
      this.handshakes.delete(id);
      this.host.log(`%FW-4-750003: Local:${local}:${p.dstPort} Remote:${p.src}:${p.srcPort} Negotiation aborted due to ERROR: ${why}`);
      reply({ notify, ...(reason ? { reason } : {}) });
      return true;
    };
    if (m.exchange === 'SA_INIT') {
      const suite = offers.ike.find((x) => m.proposals?.includes(x));
      if (!suite || !m.ke) return no('NO_PROPOSAL_CHOSEN', 'Failed to find a matching IKEv2 policy');
      if (m.ke.group !== groupOf(suite)) {
        reply({ notify: 'INVALID_KE_PAYLOAD', proposals: [suite] });
        return true;
      }
      if (this.handshakes.size >= HANDSHAKES) this.handshakes.delete(this.handshakes.keys().next().value!);
      const nonce = h?.nonces[1] ?? this.nonce();
      const own = dhKey(m.ke.group, `${this.host.seed()}|${nonce}|${p.src}`);
      const nonces: [string, string] = [m.nonce ?? '', nonce];
      try {
        this.handshakes.set(id, { suite, nonces, keys: ikeKeys(suite, nonces, [m.ke.share, own.share], dhShared(own, m.ke.share)), spiOut: 0 });
      } catch {
        return no('NO_PROPOSAL_CHOSEN', 'invalid Diffie-Hellman share');
      }
      reply({ proposals: [suite], nonce, ke: { group: own.group, share: own.share }, from: local, seen: p.src });
      return true;
    }
    if (!h || h.busy) return true;
    if (h.answer) {
      reply(h.answer);
      return true;
    }
    if (typeof m.eap !== 'object') {
      const profile = this.profileFor(m.group);
      const point = profile?.trustpoint ? this.host.pki.trustpoints.get(profile.trustpoint) : undefined;
      const chain = this.host.pki.chainOf(point);
      const ready = profile && (profile.key || chain.length) && (profile.eap || profile.proof);
      if (!ready) return no('AUTHENTICATION_FAILED', !profile ? `no tunnel-group for "${m.group ?? ''}"` : `tunnel-group ${profile.name} has no ${profile.key || chain.length ? 'ikev2 remote-authentication' : profile.trustpoint ? `certificate in trustpoint ${profile.trustpoint}` : 'ikev2 local-authentication'}`);
      const esp = offers.esp.find((x) => m.child?.proposals.includes(x));
      if (!esp) return no('NO_PROPOSAL_CHOSEN', offers.esp.length ? 'Failed to find a matching IPsec proposal' : `the crypto map on ${at} has no dynamic entry with an ipsec-proposal`);
      Object.assign(h, { profile, esp, spiOut: m.child!.spi });
      const proof = point && chain.length ? { auth: certProof(h.keys, this.host.pki.secretOf(point)!, 'r'), cert: chain } : { auth: keyProof(h.keys, profile.key!, 'r') };
      reply({ ...proof, eap: 'request', ...(profile.proof ? { wants: profile.proof } : {}) });
      return true;
    }
    if (!h.profile) return true;
    if (m.cert) {
      const wrong = this.host.pki.problem(m.cert) ?? (certProves(h.keys, m.cert[0]!, m.auth ?? '', 'i') ? undefined : 'the user does not hold the key of the certificate');
      if (wrong) return no('AUTHENTICATION_FAILED', `certificate of the user refused: ${wrong}`, `the certificate was refused: ${wrong}`);
      h.subject = m.cert[0]!.subject;
    }
    h.busy = true;
    const cipher = espKeys(h.keys, h.esp!, false);
    this.login(iface, { ip: p.src, port: p.srcPort }, { op: 'login', ...m.eap, group: h.profile.name, client: m.client ?? 'IKEv2 client' }, (r) => {
      h.busy = false;
      if (r.op !== 'accept') return void no('AUTHENTICATION_FAILED', 'EAP authentication failed', r.op === 'reject' ? r.reason : undefined);
      const s = [...this.sessions.values()].find((x) => x.id === r.session)!;
      s.ike = { session: m.session, suite: h.suite, esp: h.esp!, spiIn: parseInt(this.nonce().slice(0, 8), 16) || 1, spiOut: h.spiOut, keys: h.keys };
      s.publicPort = p.srcPort;
      h.answer = { config: r, child: { spi: s.ike.spiIn, proposals: [h.esp!], selectors: [] } };
      this.host.log(`%FW-5-750006: Local:${local}:${p.dstPort} Remote:${p.src}:${p.srcPort} Username:${s.user} IKEv2 SA UP. Reason: New Connection Established`);
      this.host.changed();
      reply(h.answer);
    }, cipher, 'ikev2', h.subject);
    return true;
  }

  tick(): void {
    for (const s of this.sessions.values()) s.silent++;
  }

  settle(): boolean {
    let changed = false;
    for (const s of [...this.sessions.values()]) {
      const profile = this.profiles.get(s.profile);
      const [own, g] = [this.attributes.get(s.user), this.policies.get(s.policy)];
      const idle = own?.idle === 'none' ? undefined : (own?.idle ?? g?.idle);
      const longest = own?.session ?? g?.session;
      const why = !profile || !(s.ike ? this.host.offers(s.iface) && (profile.key || profile.trustpoint) && (profile.eap || profile.proof) : this.enabled.has(s.iface) && this.tunnels) ? 'Configuration changed' : s.silent >= SILENT_ROUNDS ? 'Lost Service (the client does not answer)' : idle !== undefined && this.host.now() - s.last >= idle * 60_000 ? 'Idle Timeout' : longest !== undefined && this.host.now() - s.since >= longest * 60_000 ? 'Max time exceeded' : undefined;
      if (why) this.end(s, why);
      if (why || s.silent > 0) changed = true;
    }
    return changed;
  }

  config(): string[] {
    const out: string[] = [];
    if (this.enabled.size || this.tunnels || this.extras.size) out.push('webvpn', ...[...this.enabled].map((n) => ` enable ${n}`), ...(this.tunnels ? [' anyconnect enable'] : []), ...[...this.extras.values()].map((l) => ` ${l}`), ...(this.choices.length ? [' tunnel-group-list enable'] : []));
    for (const g of this.policies.values()) {
      const lines = [
        ...(g.dns.length ? [` dns-server value ${g.dns.join(' ')}`] : []),
        ...(g.protocols.join() !== 'ssl-client' ? [` vpn-tunnel-protocol ${g.protocols.join(' ')}`] : []),
        ...(g.logins !== 3 ? [` vpn-simultaneous-logins ${g.logins}`] : []),
        ...(g.idle !== 30 ? [` vpn-idle-timeout ${g.idle ?? 'none'}`] : []),
        ...(g.filter ? [` vpn-filter value ${g.filter}`] : []),
        ...(g.split !== 'tunnelall' ? [` split-tunnel-policy ${g.split}`] : []),
        ...(g.splitList ? [` split-tunnel-network-list value ${g.splitList}`] : []),
        ...(g.domain ? [` default-domain value ${g.domain}`] : []),
        ...(g.banner ? [` banner value ${g.banner}`] : []),
        ...(g.session !== undefined ? [` vpn-session-timeout ${g.session}`] : []),
        ...(g.lock ? [` group-lock value ${g.lock}`] : []),
        ...(g.pools?.length ? [` address-pools value ${g.pools.join(' ')}`] : []),
        ...[...(g.extras?.values() ?? [])].map((l) => ` ${l}`),
      ];
      if (g.name !== DEFAULT_POLICY) out.push(`group-policy ${g.name} internal`);
      if (lines.length) out.push(`group-policy ${g.name} attributes`, ...lines);
    }
    for (const p of this.profiles.values()) {
      out.push(`tunnel-group ${p.name} type remote-access`);
      const extra = (section: string) => [...(p.extras ?? [])].filter(([k]) => k.startsWith(section)).map(([, l]) => ` ${l}`);
      const general = [
        ...(p.pool ? [` address-pool ${p.pool}`] : []),
        ...(p.pool6 ? [` ipv6-address-pool ${p.pool6}`] : []),
        ...(p.servers ? [` authentication-server-group ${p.servers}${p.fallback ? ' LOCAL' : ''}`] : []),
        ...(p.policy ? [` default-group-policy ${p.policy}`] : []),
        ...(p.stripRealm ? [' strip-realm'] : []),
        ...extra('general '),
      ];
      if (general.length) out.push(`tunnel-group ${p.name} general-attributes`, ...general);
      const portal = [...(p.proof ? [` authentication ${p.proof === 'both' ? 'aaa certificate' : 'certificate'}`] : []), ...p.aliases.map((a) => ` group-alias ${a} enable`), ...extra('webvpn ')];
      if (portal.length) out.push(`tunnel-group ${p.name} webvpn-attributes`, ...portal);
      if (p.key || p.eap || p.trustpoint) out.push(`tunnel-group ${p.name} ipsec-attributes`, ...(p.eap ? [' ikev2 remote-authentication eap query-identity'] : []), ...(p.trustpoint ? [` ikev2 local-authentication certificate ${p.trustpoint}`] : p.key ? [` ikev2 local-authentication pre-shared-key ${p.key}`] : []));
    }
    for (const [name, a] of this.attributes) {
      out.push(`username ${name} attributes`,
        ...(a.policy ? [` vpn-group-policy ${a.policy}`] : []),
        ...(a.logins !== undefined ? [` vpn-simultaneous-logins ${a.logins}`] : []),
        ...(a.idle !== undefined ? [` vpn-idle-timeout ${a.idle}`] : []),
        ...(a.session !== undefined ? [` vpn-session-timeout ${a.session}`] : []),
        ...(a.filter ? [` vpn-filter value ${a.filter}`] : []),
        ...(a.address ? [` vpn-framed-ip-address ${a.address} ${prefixToMask(a.mask ?? 24)}`] : []),
        ...(a.lock ? [` group-lock value ${a.lock}`] : []),
        ...(a.service ? [` service-type ${a.service}`] : []),
        ...[...(a.extras?.values() ?? [])].map((l) => ` ${l}`));
    }
    return out;
  }
}

export const inside = (ip: Ipv4Address, r: { network: Ipv4Address; prefix: number }): boolean => isV6(ip) || isV6(r.network) ? isV6(ip) && isV6(r.network) && ipv6InPrefix(ip, r.network, r.prefix) : r.prefix === 0 || ipToInt(ip) >>> (32 - r.prefix) === ipToInt(r.network) >>> (32 - r.prefix);
