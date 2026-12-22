import { ipToInt, type Ipv4Address } from '../core/addressing';
import { digest } from '../core/digest';
import type { DtlsMessage, IpPacket, UdpPacket, VpnControl } from '../core/frames';
import type { Interface } from '../devices/device';
import type { IpPool } from '../services/ip-pool';
import { intToPrefixes } from './prefixes';
import type { PolicyStore } from './policy';

/**
 * Remote-access VPN: staff at home connect to the firewall over TLS (TCP 443), log in, and get an
 * address from a pool. Their traffic then travels in DTLS (UDP 443). The connection profile
 * (`tunnel-group`) says who checks the password and which pool is used; the group policy says what
 * goes through the tunnel, which DNS servers to use and what the users may reach.
 */

export const VPN_PORT = 443;
export const VPN_MTU = 1406;
const SILENT_ROUNDS = 3;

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
}

export interface RemoteAccessHost {
  now(): number;
  log(line: string): void;
  policy: PolicyStore;
  pools: Map<string, IpPool>;
  interfaceNamed(nameif: string): Interface | undefined;
  busy(ip: Ipv4Address): boolean;
  authenticate(profile: ConnectionProfile, username: string, password: string, done: (ok: 'pass' | 'fail' | 'error') => void): void;
  send(iface: Interface, to: Ipv4Address, port: number, dtls: DtlsMessage): void;
  changed(): void;
}

export const DEFAULT_POLICY = 'DfltGrpPolicy';

/** The default policy as it comes out of the box. */
export const plainPolicy = (): GroupPolicy => ({ name: DEFAULT_POLICY, split: 'tunnelall', dns: [], logins: 3, idle: 30 });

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

  /** A client asks to log in. `reply` may be called later, once a server has answered. */
  login(iface: Interface, from: { ip: Ipv4Address; port: number }, m: Extract<VpnControl, { op: 'login' }>, reply: (r: VpnControl) => void): void {
    const refuse = (reason: string, groups?: string[]) => {
      this.host.log(`%FW-6-113015: AAA user authentication Rejected : reason = ${reason} : user = ${m.username} : user IP = ${from.ip}`);
      reply({ op: 'reject', reason, ...(groups ? { groups } : {}) });
    };
    if (!this.tunnels) return refuse('VPN client access is not enabled on this server');
    const profiles = [...this.profiles.values()];
    const profile = m.group === undefined || m.group === '' ? (profiles.length === 1 ? profiles[0] : undefined) : profiles.find((p) => p.name === m.group || p.aliases.includes(m.group!));
    if (!profile) return refuse(m.group ? `there is no group "${m.group}"` : 'choose a group', this.choices);
    this.host.authenticate(profile, m.username, m.password, (ok) => {
      if (ok !== 'pass') return refuse(ok === 'error' ? 'the authentication server does not answer' : 'wrong user name or password');
      const g = this.policyOf(profile);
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
    if (tell && iface?.isUp && iface.ip && s.publicPort) this.host.send(iface, s.publicIp, s.publicPort, { type: 'bye', session: s.id, reason });
    for (const p of this.host.pools.values()) if (p.used.get(s.address) === s.user) p.release(s.address);
    this.host.log(`%FW-4-113019: Group = ${s.profile}, Username = ${s.user}, IP = ${s.publicIp}, Session disconnected. Session Type: SSL, Bytes xmt: ${s.sent.bytes}, Bytes rcv: ${s.received.bytes}, Reason: ${reason}`);
    this.host.changed();
  }

  /** A DTLS packet for us. Returns the packet inside, checked, or nothing. */
  receive(iface: Interface, p: UdpPacket, bytes: number): { inner: IpPacket; session: VpnUserSession; allowed: boolean } | undefined {
    const m = p.dtls!;
    const s = [...this.sessions.values()].find((x) => x.id === m.session);
    if (!s) {
      if (m.type !== 'bye') this.host.send(iface, p.src, p.srcPort, { type: 'bye', session: m.session, reason: 'The session is no longer known to the server' });
      return undefined;
    }
    // The user may have moved to another network: answer where the last packet came from.
    Object.assign(s, { publicIp: p.src, publicPort: p.srcPort, silent: 0 });
    if (m.type === 'dpd') this.host.send(iface, p.src, p.srcPort, { type: 'dpd-ack', session: s.id });
    if (m.type === 'bye') this.end(s, 'User Requested', false);
    if (m.type !== 'data' || !m.inner) return undefined;
    s.received.packets++;
    s.received.bytes += bytes;
    s.last = this.host.now();
    if (m.inner.src !== s.address) {
      this.host.log(`%FW-4-722041: User <${s.user}> IP <${s.publicIp}> sent a packet from ${m.inner.src}, which is not its address`);
      return undefined;
    }
    const filter = this.policies.get(s.policy)?.filter;
    const acl = filter ? this.host.policy.acls.get(filter) : undefined;
    const rule = acl && this.host.policy.check(acl, m.inner);
    if (rule) rule.hits++;
    return { inner: m.inner, session: s, allowed: !acl || rule?.action === 'permit' };
  }

  /** Sends a packet to a user. False when nobody has that address. */
  carry(address: Ipv4Address, p: IpPacket, bytes: number): boolean {
    const s = this.sessions.get(address);
    const iface = s && this.host.interfaceNamed(s.iface);
    if (!s || !iface?.ip || !s.publicPort) return false;
    s.sent.packets++;
    s.sent.bytes += bytes;
    s.last = this.host.now();
    this.host.send(iface, s.publicIp, s.publicPort, { type: 'data', session: s.id, inner: p });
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
      const why = !profile || !this.enabled.has(s.iface) || !this.tunnels ? 'Configuration changed' : s.silent >= SILENT_ROUNDS ? 'Lost Service (the client does not answer)' : idle !== undefined && this.host.now() - s.last >= idle * 60_000 ? 'Idle Timeout' : undefined;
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
    }
    return out;
  }
}

export const inside = (ip: Ipv4Address, r: { network: Ipv4Address; prefix: number }): boolean => r.prefix === 0 || ipToInt(ip) >>> (32 - r.prefix) === ipToInt(r.network) >>> (32 - r.prefix);
