import type { MacAddress } from '../core/addressing';
import { digest } from '../core/digest';
import type { Dhcp6Message, Frame, IpPacket, UdpPacket } from '../core/frames';
import { formatIpv6, iosIpv6, ipv6InPrefix, ipv6MulticastMac, ipv6Network, parseIpv6 } from '../core/ipv6';
import type { Interface } from '../devices/device';

/**
 * DHCP for IPv6: addresses (stateful), only DNS and the domain (stateless), whole prefixes for the
 * networks behind a customer's router (prefix delegation), and the relay in between.
 */

export const DHCP6_SERVERS = 'ff02::1:2';
const CLIENT_PORT = 546;
const SERVER_PORT = 547;

/** `ipv6 dhcp pool <name>`. */
export interface Dhcp6Pool {
  name: string;
  /** `address prefix <prefix>/<length>`: without one the pool only tells about DNS and the domain. */
  address?: { network: string; prefix: number };
  /** `prefix-delegation pool <name>`: a local pool of prefixes. */
  delegation?: string;
  dns: string[];
  domain?: string;
}

/** `ipv6 local pool <name> <prefix>/<length> <assigned length>`: prefixes to give away. */
export interface PrefixPool {
  name: string;
  network: string;
  prefix: number;
  length: number;
}

export interface Dhcp6Binding {
  duid: string;
  /** The client's link-local address. */
  peer: string;
  iface: Interface;
  pool: string;
  address?: string;
  delegated?: { network: string; prefix: number };
  at: number;
}

export interface Dhcp6Lease {
  state: 'solicit' | 'request' | 'bound';
  xid: number;
  server?: string;
  peer?: string;
  address?: string;
  delegated?: { network: string; prefix: number };
  dns: string[];
  domain?: string;
  /** Only asked for DNS and the domain. */
  stateless?: boolean;
}

export interface Dhcp6Host {
  readonly interfaces: Interface[];
  now(): number;
  linkLocal(i: Interface): string;
  globals(i: Interface): string[];
  owns(address: string): boolean;
  /** Puts a packet on one link: to a group, or to a neighbor by link-local address. */
  emit(i: Interface, p: UdpPacket, mac?: MacAddress): void;
  /** Sends a packet by the routing table. */
  route(p: UdpPacket): void;
  /** What a client wants on an interface: an address, a prefix, or only the other settings. */
  wants(i: Interface): { address: boolean; prefix: boolean; other: boolean } | undefined;
  /** The lease of a client changed. */
  changed(i: Interface, lease: Dhcp6Lease, before?: Dhcp6Lease): void;
}

export const duidOf = (mac: MacAddress): string => `00030001${mac.replace(/[^\da-f]/gi, '').toUpperCase()}`;

/** The n-th prefix of a pool. */
export function nthPrefix(p: PrefixPool, n: number): string {
  return formatIpv6(parseIpv6(p.network) + (BigInt(n) << BigInt(128 - p.length)));
}

export class Dhcp6 {
  readonly pools = new Map<string, Dhcp6Pool>();
  readonly prefixes = new Map<string, PrefixPool>();
  readonly bindings: Dhcp6Binding[] = [];
  readonly leases = new Map<Interface, Dhcp6Lease>();
  readonly relayed = { up: 0, down: 0 };
  private counter = 0;

  constructor(private readonly host: Dhcp6Host) {}

  // ---------------------------------------------------------------- client

  /** Asks again each round until there is an answer. */
  tick(): void {
    for (const i of this.host.interfaces) {
      const want = i.isUp ? this.host.wants(i) : undefined;
      const lease = this.leases.get(i);
      if (!want) {
        if (lease) this.drop(i, lease);
        continue;
      }
      const stateless = !want.address && !want.prefix;
      const enough = lease?.state === 'bound' && !!lease.stateless === stateless && (!want.address || lease.address) && (!want.prefix || lease.delegated);
      if (enough) continue;
      const next: Dhcp6Lease = { state: stateless ? 'request' : 'solicit', xid: this.xid(i), dns: [], ...(stateless ? { stateless } : {}) };
      if (lease) this.drop(i, lease);
      this.leases.set(i, next);
      this.ask(i, next, stateless ? 'information-request' : 'solicit', want);
    }
  }

  private xid(i: Interface): number {
    return parseInt(digest(`${i.mac}|${++this.counter}`).slice(0, 6), 16);
  }

  private ask(i: Interface, l: Dhcp6Lease, type: Dhcp6Message['type'], want: { address: boolean; prefix: boolean }): void {
    this.toServers(i, { type, xid: l.xid, duid: duidOf(i.mac), ...(l.server ? { serverDuid: l.server } : {}), ...(want.address ? { wantAddress: true } : {}), ...(want.prefix ? { wantPrefix: true } : {}), ...(l.address ? { address: l.address } : {}), ...(l.delegated ? { delegated: l.delegated } : {}) });
  }

  private toServers(i: Interface, dhcp6: Dhcp6Message): void {
    this.host.emit(i, { kind: 'udp', src: this.host.linkLocal(i), dst: DHCP6_SERVERS, ttl: 1, srcPort: CLIENT_PORT, dstPort: SERVER_PORT, dhcp6 }, ipv6MulticastMac(DHCP6_SERVERS));
  }

  private drop(i: Interface, lease: Dhcp6Lease): void {
    this.leases.delete(i);
    this.host.changed(i, { ...lease, address: undefined, delegated: undefined, dns: [], domain: undefined }, lease);
  }

  /** Gives the lease back and asks for a new one at the next round. */
  release(i: Interface): void {
    const l = this.leases.get(i);
    if (!l) return;
    if (l.state === 'bound' && !l.stateless && i.isUp) this.toServers(i, { type: 'release', xid: this.xid(i), duid: duidOf(i.mac), serverDuid: l.server });
    this.drop(i, l);
  }

  private answered(i: Interface, m: Dhcp6Message, from: string): void {
    const l = this.leases.get(i);
    const want = this.host.wants(i);
    if (!l || !want || m.xid !== l.xid || m.duid !== duidOf(i.mac) || l.state === 'bound') return;
    if (m.status) return;
    if (m.type === 'advertise' && l.state === 'solicit') {
      Object.assign(l, { state: 'request', server: m.serverDuid, peer: from, address: m.address, delegated: m.delegated });
      return this.ask(i, l, 'request', want);
    }
    if (m.type !== 'reply' || l.state !== 'request') return;
    Object.assign(l, { state: 'bound', server: m.serverDuid, peer: from, address: m.address, delegated: m.delegated, dns: m.dns ?? [], domain: m.domain });
    this.host.changed(i, l);
  }

  // ---------------------------------------------------------------- receive

  receive(i: Interface, p: UdpPacket, _frame: Frame): boolean {
    const m = p.dhcp6!;
    if (p.dstPort === CLIENT_PORT) {
      this.answered(i, m, p.src);
      return true;
    }
    // An answer for a client behind us, from the server we relay to.
    if (m.relay && (m.type === 'advertise' || m.type === 'reply')) {
      const link = this.host.interfaces.find((x) => this.host.globals(x).includes(m.relay!.link));
      if (!link) return true;
      this.relayed.down++;
      const { relay, ...plain } = m;
      this.host.emit(link, { kind: 'udp', src: this.host.linkLocal(link), dst: relay.peer, ttl: 64, srcPort: SERVER_PORT, dstPort: CLIENT_PORT, dhcp6: plain });
      return true;
    }
    const conf = i.dhcp6;
    const pool = m.relay ? [...this.pools.values()].find((x) => x.address && ipv6InPrefix(m.relay!.link, x.address.network, x.address.prefix)) ?? (conf?.server ? this.pools.get(conf.server) : undefined) : conf?.server ? this.pools.get(conf.server) : undefined;
    if (pool) {
      const reply = this.serve(i, pool, m, m.relay?.peer ?? p.src);
      if (!reply) return true;
      if (m.relay) this.host.route({ kind: 'udp', src: p.dst, dst: p.src, ttl: 64, srcPort: SERVER_PORT, dstPort: SERVER_PORT, dhcp6: { ...reply, relay: m.relay } });
      else this.host.emit(i, { kind: 'udp', src: this.host.linkLocal(i), dst: p.src, ttl: 64, srcPort: SERVER_PORT, dstPort: CLIENT_PORT, dhcp6: reply });
      return true;
    }
    const link = this.host.globals(i)[0];
    if (conf?.relay?.length && link && !m.relay) {
      this.relayed.up++;
      for (const dst of conf.relay) this.host.route({ kind: 'udp', src: link, dst, ttl: 64, srcPort: SERVER_PORT, dstPort: SERVER_PORT, dhcp6: { ...m, relay: { link, peer: p.src } } });
    }
    return true;
  }

  // ---------------------------------------------------------------- server

  private serve(i: Interface, pool: Dhcp6Pool, m: Dhcp6Message, peer: string): Dhcp6Message | undefined {
    const serverDuid = duidOf(this.host.interfaces[0]!.mac);
    // The client chose another server.
    if (m.serverDuid && m.serverDuid !== serverDuid) return undefined;
    const at = this.bindings.findIndex((b) => b.duid === m.duid && b.pool === pool.name && b.iface === i);
    const head = { xid: m.xid, duid: m.duid, serverDuid, ...(pool.dns.length ? { dns: pool.dns } : {}), ...(pool.domain ? { domain: pool.domain } : {}) };
    if (m.type === 'information-request') return { type: 'reply', ...head };
    if (m.type === 'release') {
      if (at >= 0) this.bindings.splice(at, 1);
      return { type: 'reply', ...head };
    }
    if (m.type !== 'solicit' && m.type !== 'request') return undefined;
    const held = this.bindings[at];
    const address = m.wantAddress && pool.address ? (held?.address ?? this.freeAddress(pool.address, m.duid)) : undefined;
    const delegated = m.wantPrefix && pool.delegation ? (held?.delegated ?? this.freePrefix(pool.delegation)) : undefined;
    if (!address && !delegated) return { type: m.type === 'solicit' ? 'advertise' : 'reply', ...head, status: m.wantAddress ? 'NoAddrsAvail' : 'NoPrefixAvail' };
    const given = { ...(address ? { address } : {}), ...(delegated ? { delegated } : {}) };
    if (m.type === 'solicit') return { type: 'advertise', ...head, ...given };
    if (at >= 0) this.bindings.splice(at, 1);
    this.bindings.push({ duid: m.duid, peer, iface: i, pool: pool.name, at: this.host.now(), ...given });
    return { type: 'reply', ...head, ...given };
  }

  /** An address without a pattern anybody could guess, yet the same each time the simulation runs. */
  private freeAddress({ network, prefix }: { network: string; prefix: number }, duid: string): string | undefined {
    const bits = BigInt(Math.min(64, 128 - prefix));
    for (let n = 0; n < 64; n++) {
      const host = BigInt(`0x${(digest(`${duid}|${n}|a`) + digest(`${duid}|${n}|b`)).slice(0, 16)}`) & ((1n << bits) - 1n);
      const address = formatIpv6(parseIpv6(network) | host);
      if (host > 0n && !this.bindings.some((b) => b.address === address) && !this.host.owns(address)) return address;
    }
    return undefined;
  }

  private freePrefix(name: string): { network: string; prefix: number } | undefined {
    const p = this.prefixes.get(name);
    if (!p) return undefined;
    const count = Math.min(65_536, 2 ** (p.length - p.prefix));
    for (let n = 0; n < count; n++) {
      const network = nthPrefix(p, n);
      if (!this.bindings.some((b) => b.delegated?.network === network)) return { network, prefix: p.length };
    }
    return undefined;
  }

  /** The way to the prefixes given away: through the routers that hold them. */
  routes(): { network: string; prefix: number; nextHop: string; exitInterface: string; ad: number }[] {
    return this.bindings.flatMap((b) => (b.delegated ? [{ ...b.delegated, nextHop: b.peer, exitInterface: b.iface.name, ad: 1 }] : []));
  }
}

// ---------------------------------------------------------------- show

export function showDhcp6Pool(d: Dhcp6): string {
  return [...d.pools.values()].map((p) => [
    `DHCPv6 pool: ${p.name}`,
    ...(p.delegation ? [`  Prefix pool: ${p.delegation}`, '               preferred lifetime 604800, valid lifetime 2592000'] : []),
    ...(p.address ? [`  Address allocation prefix: ${iosIpv6(p.address.network)}/${p.address.prefix} valid 172800 preferred 86400 (${d.bindings.filter((b) => b.pool === p.name && b.address).length} in use, 0 conflicts)`] : []),
    ...p.dns.map((x) => `  DNS server: ${iosIpv6(x)}`),
    ...(p.domain ? [`  Domain name: ${p.domain}`] : []),
    `  Active clients: ${d.bindings.filter((b) => b.pool === p.name).length}`,
  ].join('\n')).join('\n');
}

export function showDhcp6Binding(d: Dhcp6): string {
  return d.bindings.map((b) => [
    `Client: ${iosIpv6(b.peer)}`,
    `  DUID: ${b.duid}`,
    '  Username : unassigned',
    '  VRF : default',
    ...(b.address ? ['  IA NA: IA ID 0x00030001, T1 43200, T2 69120', `    Address: ${iosIpv6(b.address)}`, '            preferred lifetime 86400, valid lifetime 172800'] : []),
    ...(b.delegated ? [`  Interface : ${b.iface.name}`, '  IA PD: IA ID 0x00030001, T1 302400, T2 483840', `    Prefix: ${iosIpv6(b.delegated.network)}/${b.delegated.prefix}`, '            preferred lifetime 604800, valid lifetime 2592000'] : []),
  ].join('\n')).join('\n');
}

export function showDhcp6Interface(d: Dhcp6, interfaces: Interface[]): string {
  return interfaces.flatMap((i) => {
    const c = i.dhcp6;
    const l = d.leases.get(i);
    if (c?.server) return [`${i.name} is in server mode`, `  Using pool: ${c.server}`, '  Preference value: 0', '  Hint from client: ignored', '  Rapid-Commit: disabled'];
    if (c?.relay?.length) return [`${i.name} is in relay mode`, '  Relay destinations:', ...c.relay.map((x) => `    ${iosIpv6(x)}`)];
    if (!l) return [];
    return [
      `${i.name} is in client mode`,
      `  Prefix State is ${l.delegated ? 'OPEN' : 'IDLE'}`,
      `  Address State is ${l.address ? 'OPEN' : l.state === 'bound' ? 'IDLE' : 'SOLICIT'}`,
      ...(l.peer ? ['  List of known servers:', `    Reachable via address: ${iosIpv6(l.peer)}`, `    DUID: ${l.server}`] : []),
      ...(l.address ? [`      Address: ${iosIpv6(l.address)}/128`] : []),
      ...(l.delegated ? [`      Prefix: ${iosIpv6(l.delegated.network)}/${l.delegated.prefix}`] : []),
      ...l.dns.map((x) => `    DNS server: ${iosIpv6(x)}`),
      ...(l.domain ? [`    Domain name: ${l.domain}`] : []),
      ...(c?.prefixName ? [`  Prefix name: ${c.prefixName}`] : []),
    ];
  }).join('\n');
}

export const isDhcp6 = (p: IpPacket): p is UdpPacket & { dhcp6: Dhcp6Message } => p.kind === 'udp' && p.dhcp6 !== undefined;

/** The address an interface builds from a delegated prefix: `ipv6 address <name> ::1:0:0:0:1/64`. */
export function fromDelegated(delegated: { network: string; prefix: number }, rest: string): string {
  const mask = (1n << BigInt(128 - delegated.prefix)) - 1n;
  return formatIpv6(parseIpv6(ipv6Network(delegated.network, delegated.prefix)) | (parseIpv6(rest) & mask));
}

