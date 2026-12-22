import { ipToInt, type Ipv4Address } from '../core/addressing';
import { digest } from '../core/digest';
import type { IkeMessage, IpPacket, UdpPacket, VpnControl } from '../core/frames';
import type { Interface } from '../devices/device';
import type { IpPool } from '../services/ip-pool';
import { intToPrefixes } from './prefixes';
import type { PolicyStore } from './policy';

/**
 * Remote-access VPN: staff at home connect to the firewall over TLS (TCP 443), log in, and get an
 * address from a pool. Their traffic then travels in DTLS (UDP 443). The connection profile
 * (`tunnel-group`) says who checks the password and which pool is used; the group policy says what
 * goes through the tunnel, which DNS servers to use and what the users may reach.
 *
 * With `vpn-tunnel-protocol ikev2` they may use IPsec instead: IKEv2 on UDP 500, then everything in UDP
 * 4500. The firewall first proves it knows the group's pre-shared key; only then does the computer send
 * the user name and password (EAP). A `crypto map` with a dynamic entry says which encryption is allowed.
 */

export const VPN_PORT = 443;
export const VPN_MTU = 1406;
const SILENT_ROUNDS = 3;
/** Negotiations that have not finished: more than this and the oldest is forgotten. */
const HANDSHAKES = 200;

export const TUNNEL_PROTOCOLS = ['ikev2', 'ssl-client'] as const;
export type TunnelProtocol = (typeof TUNNEL_PROTOCOLS)[number];

export interface GroupPolicy {
  name: string;
  /** `split-tunnel-policy`: everything through the tunnel, only the listed networks, or all but them. */
  split: 'tunnelall' | 'tunnelspecified';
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
}

export interface ConnectionProfile {
  name: string;
  pool?: string;
  policy?: string;
  /** `authentication-server-group <group> [LOCAL]`; LOCAL when not set. */
  servers?: string;
  /** Local users when the servers do not answer. */
  fallback?: boolean;
  /** `group-alias <name> enable`: the names users pick from. */
  aliases: string[];
  /** `ikev2 local-authentication pre-shared-key`: how the firewall proves who it is. */
  key?: string;
  /** `ikev2 remote-authentication eap query-identity`: users log in with a name and password. */
  eap?: boolean;
}

export interface VpnUserSession {
  id: string;
  number: number;
  user: string;
  profile: string;
  policy: string;
  address: Ipv4Address;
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
  ike?: { session: number; suite: string; esp: string; spiIn: number; spiOut: number };
}

/** An IKEv2 negotiation with a computer. */
interface Handshake {
  suite: string;
  nonces: [string, string];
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

/** Shows that the firewall holds the key of the group, without sending it. */
export const proof = (key: string, nonces: [string, string]): string => digest(`users|${key}|${nonces.join('|')}`);

export class RemoteAccess {
  /** `webvpn` / `enable <nameif>`: where clients may connect. */
  readonly enabled = new Set<string>();
  /** `anyconnect enable`: tunnels, not only the login page. */
  tunnels = false;
  readonly policies = new Map<string, GroupPolicy>([[DEFAULT_POLICY, plainPolicy()]]);
  readonly profiles = new Map<string, ConnectionProfile>();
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

  policyOf(p: ConnectionProfile): GroupPolicy {
    return this.policies.get(p.policy ?? DEFAULT_POLICY) ?? this.policies.get(DEFAULT_POLICY)!;
  }

  /** The names a login window offers. */
  get choices(): string[] {
    return [...this.profiles.values()].flatMap((p) => p.aliases);
  }

  /** The networks a policy sends through the tunnel; undefined for everything. */
  routes(g: GroupPolicy): { network: Ipv4Address; prefix: number }[] | undefined {
    if (g.split === 'tunnelall') return undefined;
    const acl = g.splitList ? this.host.policy.acls.get(g.splitList) : undefined;
    return (acl?.entries ?? []).filter((e) => e.action === 'permit' && !e.inactive).flatMap((e) => this.host.policy.spans(e.src)).flatMap(([a, b]) => intToPrefixes(a, b));
  }

  private profileFor(group: string | undefined): ConnectionProfile | undefined {
    const profiles = [...this.profiles.values()];
    return group ? profiles.find((p) => p.name === group || p.aliases.includes(group)) : profiles.length === 1 ? profiles[0] : undefined;
  }

  /** A client asks to log in. `reply` may be called later, once a server has answered. */
  login(iface: Interface, from: { ip: Ipv4Address; port: number }, m: Extract<VpnControl, { op: 'login' }>, reply: (r: VpnControl) => void, protocol: TunnelProtocol = 'ssl-client'): void {
    const refuse = (reason: string, groups?: string[]) => {
      this.host.log(`%FW-6-113015: AAA user authentication Rejected : reason = ${reason} : user = ${m.username} : user IP = ${from.ip}`);
      reply({ op: 'reject', reason, ...(groups ? { groups } : {}) });
    };
    if (protocol === 'ssl-client' && !this.tunnels) return refuse('VPN client access is not enabled on this server');
    const profile = this.profileFor(m.group);
    if (!profile) return refuse(m.group ? `there is no group "${m.group}"` : 'choose a group', this.choices);
    this.host.authenticate(profile, m.username, m.password, (ok) => {
      if (ok !== 'pass') return refuse(ok === 'error' ? 'the authentication server does not answer' : 'wrong user name or password');
      const g = this.policyOf(profile);
      if (!g.protocols.includes(protocol)) return refuse(`group policy ${g.name} does not allow ${protocol}`);
      const own = [...this.sessions.values()].filter((s) => s.user === m.username).sort((a, b) => a.since - b.since);
      // One login too many: the oldest session makes room.
      while (own.length >= Math.max(1, g.logins)) this.end(own.shift()!, 'Preempted by a new login');
      const pool = profile.pool ? this.host.pools.get(profile.pool) : undefined;
      const address = pool?.take(m.username, (ip) => this.host.busy(ip) || this.sessions.has(ip));
      if (!pool || !address) {
        this.host.log(`%FW-3-722020: Group <${g.name}> User <${m.username}> IP <${from.ip}> No address available for SVC connection`);
        return reply({ op: 'reject', reason: pool ? 'the server has no address left' : 'no address pool is set for this group' });
      }
      const number = ++this.total;
      const s: VpnUserSession = {
        id: digest(`${number}|${m.username}|${this.host.now()}`), number, user: m.username, profile: profile.name, policy: g.name, address, publicIp: from.ip, publicPort: 0, iface: iface.nameif!, client: m.client,
        since: this.host.now(), last: this.host.now(), silent: 0, sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 },
      };
      this.sessions.set(address, s);
      this.peak = Math.max(this.peak, this.sessions.size);
      this.host.log(`%FW-6-113039: Group <${g.name}> User <${s.user}> IP <${from.ip}> VPN client parent session started.`);
      this.host.log(`%FW-4-722051: Group <${g.name}> User <${s.user}> IP <${from.ip}> IPv4 Address <${address}> assigned to session`);
      this.host.changed();
      reply({ op: 'accept', session: s.id, address, prefix: pool.prefix ?? 24, dns: g.dns, domain: g.domain, banner: g.banner, routes: this.routes(g), mtu: VPN_MTU, group: profile.aliases[0] ?? profile.name });
    });
  }

  end(s: VpnUserSession, reason: string, tell = true): void {
    if (this.sessions.get(s.address) !== s) return;
    this.sessions.delete(s.address);
    const iface = this.host.interfaceNamed(s.iface);
    if (tell && s.ike && iface?.isUp && iface.ip) this.host.send(iface, s.publicIp, s.publicPort, { ike: { exchange: 'INFORMATIONAL', response: false, session: s.ike.session, notify: 'DELETE', reason } });
    else if (tell && iface?.isUp && iface.ip && s.publicPort) this.host.send(iface, s.publicIp, s.publicPort, { dtls: { type: 'bye', session: s.id, reason } });
    for (const p of this.host.pools.values()) if (p.used.get(s.address) === s.user) p.release(s.address);
    this.host.log(`%FW-4-113019: Group = ${s.profile}, Username = ${s.user}, IP = ${s.publicIp}, Session disconnected. Session Type: ${s.ike ? 'IKEv2' : 'SSL'}, Bytes xmt: ${s.sent.bytes}, Bytes rcv: ${s.received.bytes}, Reason: ${reason}`);
    this.host.changed();
  }

  /** A DTLS packet for us. Returns the packet inside, checked, or nothing. */
  receive(iface: Interface, p: UdpPacket, bytes: number): FromUser | undefined {
    const m = p.dtls!;
    const s = [...this.sessions.values()].find((x) => x.id === m.session);
    if (!s) {
      if (m.type !== 'bye') this.host.send(iface, p.src, p.srcPort, { dtls: { type: 'bye', session: m.session, reason: 'The session is no longer known to the server' } });
      return undefined;
    }
    // The user may have moved to another network: answer where the last packet came from.
    Object.assign(s, { publicIp: p.src, publicPort: p.srcPort, silent: 0 });
    if (m.type === 'dpd') this.host.send(iface, p.src, p.srcPort, { dtls: { type: 'dpd-ack', session: s.id } });
    if (m.type === 'bye') this.end(s, 'User Requested', false);
    if (m.type !== 'data' || !m.inner) return undefined;
    return this.unwrap(s, m.inner, bytes);
  }

  /** ESP from a computer; undefined when the SPI belongs to nobody here. */
  bySpi(spi: number): VpnUserSession | undefined {
    return [...this.sessions.values()].find((s) => s.ike?.spiIn === spi);
  }

  receiveEsp(s: VpnUserSession, p: UdpPacket, bytes: number): FromUser | undefined {
    Object.assign(s, { publicIp: p.src, publicPort: p.srcPort, silent: 0 });
    return this.unwrap(s, p.esp!.inner, bytes);
  }

  private unwrap(s: VpnUserSession, inner: IpPacket, bytes: number): FromUser | undefined {
    s.received.packets++;
    s.received.bytes += bytes;
    s.last = this.host.now();
    if (inner.src !== s.address) {
      this.host.log(`%FW-4-722041: User <${s.user}> IP <${s.publicIp}> sent a packet from ${inner.src}, which is not its address`);
      return undefined;
    }
    const filter = this.policies.get(s.policy)?.filter;
    const acl = filter ? this.host.policy.acls.get(filter) : undefined;
    const rule = acl && this.host.policy.check(acl, inner);
    if (rule) rule.hits++;
    return { inner, session: s, allowed: !acl || rule?.action === 'permit' };
  }

  /** Sends a packet to a user. False when nobody has that address. */
  carry(address: Ipv4Address, p: IpPacket, bytes: number): boolean {
    const s = this.sessions.get(address);
    const iface = s && this.host.interfaceNamed(s.iface);
    if (!s || !iface?.ip || !s.publicPort) return false;
    s.sent.packets++;
    s.sent.bytes += bytes;
    s.last = this.host.now();
    this.host.send(iface, s.publicIp, s.publicPort, s.ike ? { esp: { spi: s.ike.spiOut, seq: s.sent.packets, inner: p } } : { dtls: { type: 'data', session: s.id, inner: p } });
    return true;
  }

  // ---------------------------------------------------------------- IKEv2

  private nonce(): string {
    return digest(`users|${++this.counter}|${this.host.now()}`);
  }

  /** An IKE message. False when it is not from a computer of ours, so it may be from another site. */
  receiveIke(iface: Interface, p: UdpPacket): boolean {
    const m = p.ike!;
    const at = iface.nameif ?? '';
    const reply = (fields: Partial<IkeMessage>) => this.host.send(iface, p.src, p.srcPort, { ike: { exchange: m.exchange, response: true, session: m.session, ...fields } }, p.dstPort);
    const live = [...this.sessions.values()].find((s) => s.ike?.session === m.session);
    if (m.exchange === 'INFORMATIONAL') {
      if (!live) return false;
      Object.assign(live, { publicIp: p.src, publicPort: p.srcPort, silent: 0 });
      if (m.notify === 'DELETE') this.end(live, 'User Requested', false);
      else if (!m.response) reply({ notify: 'ALIVE' });
      return true;
    }
    const id = `${p.src}|${m.session}`;
    const h = this.handshakes.get(id);
    if (m.exchange === 'SA_INIT' ? !m.client : !h) return false;
    const offers = this.host.offers(at);
    if (!offers) return true;
    const no = (notify: NonNullable<IkeMessage['notify']>, why: string, reason?: string) => {
      this.handshakes.delete(id);
      this.host.log(`%FW-4-750003: Local:${iface.ip?.address}:${p.dstPort} Remote:${p.src}:${p.srcPort} Negotiation aborted due to ERROR: ${why}`);
      reply({ notify, ...(reason ? { reason } : {}) });
      return true;
    };
    if (m.exchange === 'SA_INIT') {
      const suite = offers.ike.find((x) => m.proposals?.includes(x));
      if (!suite) return no('NO_PROPOSAL_CHOSEN', 'Failed to find a matching IKEv2 policy');
      if (this.handshakes.size >= HANDSHAKES) this.handshakes.delete(this.handshakes.keys().next().value!);
      const nonce = h?.nonces[1] ?? this.nonce();
      this.handshakes.set(id, { suite, nonces: [m.nonce ?? '', nonce], spiOut: 0 });
      reply({ proposals: [suite], nonce, from: iface.ip?.address, seen: p.src });
      return true;
    }
    if (!h || h.busy) return true;
    if (h.answer) {
      reply(h.answer);
      return true;
    }
    if (typeof m.eap !== 'object') {
      const profile = this.profileFor(m.group);
      if (!profile?.key || !profile.eap) return no('AUTHENTICATION_FAILED', !profile ? `no tunnel-group for "${m.group ?? ''}"` : `tunnel-group ${profile.name} has no ${profile.key ? 'ikev2 remote-authentication eap' : 'ikev2 local-authentication pre-shared-key'}`);
      const esp = offers.esp.find((x) => m.child?.proposals.includes(x));
      if (!esp) return no('NO_PROPOSAL_CHOSEN', offers.esp.length ? 'Failed to find a matching IPsec proposal' : `the crypto map on ${at} has no dynamic entry with an ipsec-proposal`);
      Object.assign(h, { profile, esp, spiOut: m.child!.spi });
      reply({ auth: proof(profile.key, h.nonces), eap: 'request' });
      return true;
    }
    if (!h.profile) return true;
    h.busy = true;
    this.login(iface, { ip: p.src, port: p.srcPort }, { op: 'login', ...m.eap, group: h.profile.name, client: m.client ?? 'IKEv2 client' }, (r) => {
      h.busy = false;
      if (r.op !== 'accept') return void no('AUTHENTICATION_FAILED', 'EAP authentication failed', r.op === 'reject' ? r.reason : undefined);
      const s = [...this.sessions.values()].find((x) => x.id === r.session)!;
      s.ike = { session: m.session, suite: h.suite, esp: h.esp!, spiIn: parseInt(this.nonce().slice(0, 8), 16) || 1, spiOut: h.spiOut };
      s.publicPort = p.srcPort;
      h.answer = { config: r, child: { spi: s.ike.spiIn, proposals: [h.esp!], selectors: [] } };
      this.host.log(`%FW-5-750006: Local:${iface.ip?.address}:${p.dstPort} Remote:${p.src}:${p.srcPort} Username:${s.user} IKEv2 SA UP. Reason: New Connection Established`);
      this.host.changed();
      reply(h.answer);
    }, 'ikev2');
    return true;
  }

  tick(): void {
    for (const s of this.sessions.values()) s.silent++;
  }

  settle(): boolean {
    let changed = false;
    for (const s of [...this.sessions.values()]) {
      const profile = this.profiles.get(s.profile);
      const idle = this.policies.get(s.policy)?.idle;
      const why = !profile || !(s.ike ? this.host.offers(s.iface) && profile.key && profile.eap : this.enabled.has(s.iface) && this.tunnels) ? 'Configuration changed' : s.silent >= SILENT_ROUNDS ? 'Lost Service (the client does not answer)' : idle !== undefined && this.host.now() - s.last >= idle * 60_000 ? 'Idle Timeout' : undefined;
      if (why) this.end(s, why);
      if (why || s.silent > 0) changed = true;
    }
    return changed;
  }

  config(): string[] {
    const out: string[] = [];
    if (this.enabled.size || this.tunnels) out.push('webvpn', ...[...this.enabled].map((n) => ` enable ${n}`), ...(this.tunnels ? [' anyconnect enable'] : []), ...(this.choices.length ? [' tunnel-group-list enable'] : []));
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
      ];
      if (g.name !== DEFAULT_POLICY) out.push(`group-policy ${g.name} internal`);
      if (lines.length) out.push(`group-policy ${g.name} attributes`, ...lines);
    }
    for (const p of this.profiles.values()) {
      out.push(`tunnel-group ${p.name} type remote-access`);
      const general = [
        ...(p.pool ? [` address-pool ${p.pool}`] : []),
        ...(p.servers ? [` authentication-server-group ${p.servers}${p.fallback ? ' LOCAL' : ''}`] : []),
        ...(p.policy ? [` default-group-policy ${p.policy}`] : []),
      ];
      if (general.length) out.push(`tunnel-group ${p.name} general-attributes`, ...general);
      if (p.aliases.length) out.push(`tunnel-group ${p.name} webvpn-attributes`, ...p.aliases.map((a) => ` group-alias ${a} enable`));
      if (p.key || p.eap) out.push(`tunnel-group ${p.name} ipsec-attributes`, ...(p.eap ? [' ikev2 remote-authentication eap query-identity'] : []), ...(p.key ? [` ikev2 local-authentication pre-shared-key ${p.key}`] : []));
    }
    return out;
  }
}

export const inside = (ip: Ipv4Address, r: { network: Ipv4Address; prefix: number }): boolean => r.prefix === 0 || ipToInt(ip) >>> (32 - r.prefix) === ipToInt(r.network) >>> (32 - r.prefix);
