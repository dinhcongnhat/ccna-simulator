import { intToIp, ipToInt, networkAddress, type Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';

/** `ip nat inside source static ...`: a whole address, one port of it, or a whole subnet. */
export interface NatStatic {
  local: Ipv4Address;
  global: Ipv4Address;
  proto?: 'tcp' | 'udp';
  localPort?: number;
  globalPort?: number;
  /** `static network <local> <global> /<n>`: every host of the subnet keeps its last bits. */
  prefix?: number;
  /** `... interface <if>`: the global address is whatever that interface has. */
  iface?: string;
  extendable?: boolean;
  noAlias?: boolean;
  routeMap?: string;
}

/** `ip nat outside source static <global> <local>`: how an outside host is called inside. */
export interface NatOutside {
  global: Ipv4Address;
  local: Ipv4Address;
  /** `add-route`: a host route for the local address, through the outside. */
  addRoute?: boolean;
}

export interface NatPool {
  name: string;
  start: Ipv4Address;
  end: Ipv4Address;
  prefix: number;
  /** `type rotary`: for `ip nat inside destination`, load sharing over real servers. */
  rotary?: boolean;
}

/** `ip nat inside source list <acl>|route-map <map> pool <name>|interface <if> [overload]`. */
export interface NatRule {
  acl: string;
  /** `acl` names a route map. */
  map?: boolean;
  pool?: string;
  iface?: string;
  overload: boolean;
}

export interface NatEntry {
  /** Absent for simple (address-only) entries: statics and one-to-one dynamic mappings. */
  proto?: 'icmp' | 'tcp' | 'udp';
  insideLocal: Ipv4Address;
  insideGlobal: Ipv4Address;
  localPort?: number;
  globalPort?: number;
  outside?: Ipv4Address;
  outsidePort?: number;
  /** The outside host as the inside knows it, with `ip nat outside source`. */
  outsideLocal?: Ipv4Address;
  dynamic: boolean;
  created?: number;
  used?: number;
  /** TCP: a FIN or RST went by, so the entry goes soon. */
  closing?: boolean;
}

/** What NAT needs from its router: ACL checks and interface addresses. */
export interface NatHost {
  /** `undefined` when the ACL does not exist. */
  aclPermits(acl: string, p: IpPacket): boolean | undefined;
  /** The same for a route map, with the interface the packet leaves by. */
  mapPermits?(map: string, p: IpPacket, egress: string | undefined): boolean | undefined;
  interfaceAddress(name: string): Ipv4Address | undefined;
  now(): number;
}

type Ported = Extract<IpPacket, { kind: 'icmp' | 'tcp' | 'udp' }>;

/** `ip nat translation <what>-timeout`, in seconds; `never` is Infinity. */
export const NAT_TIMEOUTS = { timeout: 86_400, 'tcp-timeout': 86_400, 'udp-timeout': 300, 'icmp-timeout': 60, 'finrst-timeout': 60, 'syn-timeout': 60, 'dns-timeout': 60 };
export type NatTimeout = keyof typeof NAT_TIMEOUTS;

/** The port NAT tracks: TCP/UDP ports, or the echo identifier for ping (which is how PAT handles ICMP). */
export function portOf(p: IpPacket, side: 'src' | 'dst'): number | undefined {
  if (p.kind === 'tcp' || p.kind === 'udp') return side === 'src' ? p.srcPort : p.dstPort;
  if (p.kind === 'icmp' && (p.type === 'echo-request' || p.type === 'echo-reply')) return p.id;
  return undefined;
}

export function withPort<T extends IpPacket>(p: T, side: 'src' | 'dst', port: number | undefined): T {
  if (port === undefined) return p;
  if (p.kind === 'tcp' || p.kind === 'udp') return { ...p, [side === 'src' ? 'srcPort' : 'dstPort']: port };
  if (p.kind === 'icmp') return { ...p, id: port };
  return p;
}

/** The address with the network of `to` and the host bits of `ip`. */
const moved = (ip: Ipv4Address, to: Ipv4Address, prefix: number): Ipv4Address => {
  const host = prefix >= 32 ? 0 : 0xffffffff >>> prefix;
  return intToIp(((ipToInt(to) & ~host) | (ipToInt(ip) & host)) >>> 0);
};

const isPorted = (p: IpPacket): p is Ported => p.kind === 'icmp' || p.kind === 'tcp' || p.kind === 'udp';

/** NAT as on IOS: static (address, port, subnet), dynamic pools, PAT, outside source, and rotary pools. */
export class Nat {
  readonly statics: NatStatic[] = [];
  readonly pools = new Map<string, NatPool>();
  readonly rules: NatRule[] = [];
  readonly outsides: NatOutside[] = [];
  /** `ip nat outside source list <acl> pool <name>`. */
  readonly outsideRules: { acl: string; pool: string; addRoute?: boolean }[] = [];
  /** `ip nat inside destination list <acl> pool <rotary pool>`. */
  readonly rotaries: { acl: string; pool: string }[] = [];
  readonly entries: NatEntry[] = [];
  /** Only what was typed. */
  readonly timeouts = new Map<NatTimeout, number>();
  /** `ip nat translation max-entries <n>`. */
  maxEntries?: number;
  hits = 0;
  misses = 0;
  expired = 0;
  private turn = 0;

  constructor(private readonly host: NatHost) {}

  get now(): number {
    return this.host.now();
  }

  get configured(): boolean {
    return this.statics.length > 0 || this.rules.length > 0 || this.outsides.length > 0 || this.outsideRules.length > 0 || this.rotaries.length > 0;
  }

  /** The global address of a static entry now. */
  globalOf(s: NatStatic): Ipv4Address | undefined {
    return s.iface === undefined ? s.global : this.host.interfaceAddress(s.iface);
  }

  private staticFor(p: Ported, egress: string | undefined): { global: Ipv4Address; port: number | undefined } | undefined {
    const port = portOf(p, 'src');
    // The entry for one port goes before the one for the whole address.
    const hit = [...this.statics].sort((a, b) => Number(!a.proto) - Number(!b.proto)).find((s) => {
      if (s.proto ? s.proto !== p.kind || s.localPort !== port : false) return false;
      if (s.routeMap !== undefined && !this.host.mapPermits?.(s.routeMap, p, egress)) return false;
      return s.prefix === undefined ? s.local === p.src : networkAddress(p.src, s.prefix) === s.local;
    });
    const global = hit && (hit.prefix === undefined ? this.globalOf(hit) : moved(p.src, hit.global, hit.prefix));
    return global ? { global, port: hit.globalPort ?? port } : undefined;
  }

  /** Inside-to-outside: rewrites the source. `undefined` means drop (no address left in the pool). */
  outbound(p: IpPacket, egress?: string): IpPacket | undefined {
    if (!isPorted(p)) return p;
    this.expire();
    const back = this.outsideGlobal(p.dst);
    const q = back === undefined ? p : { ...p, dst: back };
    const out = this.source(q, egress);
    if (out && back !== undefined) {
      const e = this.entries.find((x) => x.proto === p.kind && x.insideLocal === p.src && x.localPort === portOf(p, 'src') && x.outside === back);
      if (e) e.outsideLocal = p.dst;
    }
    return out;
  }

  private source(p: Ported, egress: string | undefined): IpPacket | undefined {
    const proto = p.kind;
    const localPort = portOf(p, 'src');
    const existing = this.entries.find((e) => e.proto === proto && e.insideLocal === p.src && e.localPort === localPort && e.outside === p.dst);
    if (existing) return this.hit(withPort({ ...p, src: existing.insideGlobal }, 'src', existing.globalPort), existing);

    const fixed = this.staticFor(p, egress);
    if (fixed) return this.translate(p, fixed.global, fixed.port, false);

    for (const rule of this.rules) {
      if (!(rule.map ? this.host.mapPermits?.(rule.acl, p, egress) : this.host.aclPermits(rule.acl, p))) continue;
      if (this.maxEntries !== undefined && this.entries.length >= this.maxEntries) {
        this.misses++;
        return undefined;
      }
      const pool = rule.pool ? this.pools.get(rule.pool) : undefined;
      if (rule.overload) {
        const global = rule.iface ? this.host.interfaceAddress(rule.iface) : pool?.start;
        if (!global) break;
        return this.translate(p, global, this.freePort(proto, global, localPort), true);
      }
      if (!pool) break;
      const mapped = this.entries.find((e) => !e.proto && e.dynamic && e.insideLocal === p.src);
      const global = mapped?.insideGlobal ?? this.freeAddress(pool);
      if (!global) {
        this.misses++;
        return undefined;
      }
      if (!mapped) this.entries.push({ insideLocal: p.src, insideGlobal: global, dynamic: true, created: this.host.now(), used: this.host.now() });
      else mapped.used = this.host.now();
      return this.translate(p, global, localPort, true);
    }
    return p;
  }

  /** Outside-to-inside: rewrites the destination of return traffic, and of traffic to static globals. */
  inbound(p: IpPacket): IpPacket {
    this.expire();
    if (p.kind === 'icmp' && p.original && isPorted(p.original)) {
      // An ICMP error about a translated packet: fix the quoted header and send it to the inside host.
      const o = p.original;
      const e = this.find(o.kind, o.src, portOf(o, 'src'));
      if (!e) return p;
      return this.hit({ ...p, dst: e.insideLocal, original: withPort({ ...o, src: e.insideLocal }, 'src', e.localPort) }, e);
    }
    if (!isPorted(p)) return p;
    const out = this.destination(p);
    const known = this.outsideLocal(p);
    return known === undefined ? out : { ...out, src: known };
  }

  private destination(p: Ported): IpPacket {
    const port = portOf(p, 'dst');
    // A translation belongs to one far end: somebody else sending to the same port does not reach the inside.
    const e = this.entries.find((x) => x.proto === p.kind && x.insideGlobal === p.dst && x.globalPort === port && (x.outside === undefined || x.outside === p.src));
    if (e) return this.hit(withPort({ ...p, dst: e.insideLocal }, 'dst', e.localPort), e);
    const simple = this.entries.find((x) => !x.proto && x.insideGlobal === p.dst);
    const fixed = simple ? { local: simple.insideLocal, port } : this.published(p, port) ?? this.rotary(p, port);
    if (!fixed) return p;
    // Traffic started from outside (to a static global): remember the flow so replies match it.
    this.remember({ proto: p.kind, insideLocal: fixed.local, insideGlobal: p.dst, localPort: fixed.port, globalPort: port, outside: p.src, outsidePort: portOf(p, 'src'), dynamic: true });
    return this.hit(withPort({ ...p, dst: fixed.local }, 'dst', fixed.port));
  }

  /** The inside host a static entry publishes at the address a packet from outside goes to. */
  private published(p: Ported, port: number | undefined): { local: Ipv4Address; port: number | undefined } | undefined {
    const one = this.statics.find((s) => s.proto === p.kind && s.globalPort === port && this.globalOf(s) === p.dst);
    if (one) return { local: one.local, port: one.localPort };
    const all = this.statics.find((s) => !s.proto && (s.prefix === undefined ? s.global === p.dst : networkAddress(p.dst, s.prefix) === s.global));
    return all && { local: all.prefix === undefined ? all.local : moved(p.dst, all.local, all.prefix), port };
  }

  /** `ip nat inside destination list`: new TCP connections go to the servers of a pool in turn. */
  private rotary(p: Ported, port: number | undefined): { local: Ipv4Address; port: number | undefined } | undefined {
    if (p.kind !== 'tcp') return undefined;
    const pool = this.pools.get(this.rotaries.find((r) => this.host.aclPermits(r.acl, p))?.pool ?? '');
    if (!pool) return undefined;
    const size = ipToInt(pool.end) - ipToInt(pool.start) + 1;
    return { local: intToIp(ipToInt(pool.start) + (this.turn++ % size)), port };
  }

  // ---------------------------------------------------------------- outside source

  /** What the inside calls an outside host; undefined when it has no other name. */
  private outsideLocal(p: Ported): Ipv4Address | undefined {
    const fixed = this.outsides.find((o) => o.global === p.src)?.local;
    if (fixed !== undefined) return fixed;
    for (const r of this.outsideRules) {
      if (!this.host.aclPermits(r.acl, p)) continue;
      const have = this.learned.get(p.src);
      const pool = this.pools.get(r.pool);
      if (have !== undefined || !pool) return have;
      const used = new Set(this.learned.values());
      for (let n = ipToInt(pool.start); n <= ipToInt(pool.end); n++) {
        if (used.has(intToIp(n))) continue;
        this.learned.set(p.src, intToIp(n));
        return intToIp(n);
      }
    }
    return undefined;
  }

  /** Outside hosts named from a pool. */
  private readonly learned = new Map<Ipv4Address, Ipv4Address>();

  /** The real address behind the name the inside uses for an outside host. */
  outsideGlobal(local: Ipv4Address): Ipv4Address | undefined {
    return this.outsides.find((o) => o.local === local)?.global ?? [...this.learned].find(([, l]) => l === local)?.[0];
  }

  /** Global addresses we must answer ARP for on the outside. */
  globals(): Ipv4Address[] {
    const out = this.statics.flatMap((s) => (s.noAlias || s.iface !== undefined ? [] : s.prefix === undefined ? [s.global] : Array.from({ length: Math.min(1024, 2 ** (32 - s.prefix)) }, (_, k) => intToIp(ipToInt(s.global) + k))));
    for (const pool of this.pools.values()) {
      if (pool.rotary) continue;
      for (let n = ipToInt(pool.start); n <= ipToInt(pool.end); n++) out.push(intToIp(n));
    }
    return out;
  }

  // ---------------------------------------------------------------- the table

  clearDynamic(): void {
    for (let i = this.entries.length - 1; i >= 0; i--) if (this.entries[i]!.dynamic) this.entries.splice(i, 1);
    this.learned.clear();
  }

  /** `clear ip nat translation inside ...`: the entries `which` picks. */
  clearWhere(which: (e: NatEntry) => boolean): number {
    const before = this.entries.length;
    for (let i = before - 1; i >= 0; i--) if (which(this.entries[i]!)) this.entries.splice(i, 1);
    return before - this.entries.length;
  }

  /** How long an entry stays without traffic, in milliseconds. */
  lifetime(e: NatEntry): number {
    const what: NatTimeout = !e.proto ? 'timeout' : e.proto === 'icmp' ? 'icmp-timeout' : e.proto === 'udp' ? (e.outsidePort === 53 ? 'dns-timeout' : 'udp-timeout') : e.closing ? 'finrst-timeout' : 'tcp-timeout';
    return (this.timeouts.get(what) ?? NAT_TIMEOUTS[what]) * 1000;
  }

  /** Drops what nobody used for too long. */
  expire(): void {
    const now = this.host.now();
    this.expired += this.clearWhere((e) => now - (e.used ?? now) > this.lifetime(e));
  }

  /** Every translation, with static mappings listed as simple entries like IOS does. */
  table(): NatEntry[] {
    this.expire();
    return [
      ...this.entries,
      ...this.statics.flatMap((s): NatEntry[] => {
        const global = this.globalOf(s);
        return global ? [{ ...(s.proto ? { proto: s.proto, localPort: s.localPort, globalPort: s.globalPort } : {}), insideLocal: s.local, insideGlobal: global, dynamic: false }] : [];
      }),
    ];
  }

  private find(proto: IpPacket['kind'], global: Ipv4Address, port: number | undefined): NatEntry | undefined {
    return this.entries.find((e) => e.proto === proto && e.insideGlobal === global && e.globalPort === port);
  }

  private remember(e: NatEntry): void {
    this.entries.push({ ...e, created: this.host.now(), used: this.host.now() });
  }

  private translate(p: Ported, global: Ipv4Address, globalPort: number | undefined, dynamic: boolean): IpPacket {
    this.remember({ proto: p.kind, insideLocal: p.src, insideGlobal: global, localPort: portOf(p, 'src'), globalPort, outside: p.dst, outsidePort: portOf(p, 'dst'), dynamic });
    return this.hit(withPort({ ...p, src: global }, 'src', globalPort));
  }

  private hit<T extends IpPacket>(p: T, e?: NatEntry): T {
    this.hits++;
    if (e) {
      e.used = this.host.now();
      if (p.kind === 'tcp' && /fin|rst/.test(p.flags)) e.closing = true;
    }
    return p;
  }

  /** PAT keeps the inside port when it is free on the global address, otherwise takes the next one. */
  private freePort(proto: IpPacket['kind'], global: Ipv4Address, wanted: number | undefined): number | undefined {
    if (wanted === undefined) return undefined;
    let port = wanted;
    while (this.find(proto, global, port) || this.statics.some((s) => s.proto === proto && s.globalPort === port && this.globalOf(s) === global)) port++;
    return port;
  }

  private freeAddress(pool: NatPool): Ipv4Address | undefined {
    const used = new Set([...this.entries.map((e) => e.insideGlobal), ...this.statics.map((s) => s.global)]);
    for (let n = ipToInt(pool.start); n <= ipToInt(pool.end); n++) if (!used.has(intToIp(n))) return intToIp(n);
    return undefined;
  }
}

export function showNatTranslations(nat: Nat, only: (e: NatEntry) => boolean = () => true): string {
  const cell = (ip: Ipv4Address | undefined, port: number | undefined) => (ip ? `${ip}${port !== undefined ? `:${port}` : ''}` : '---');
  const rows = nat.table().filter(only).map((e) => {
    const cols = [(e.proto ?? '---').padEnd(5), cell(e.insideGlobal, e.globalPort).padEnd(22), cell(e.insideLocal, e.localPort).padEnd(22)];
    cols.push(cell(e.outsideLocal ?? e.outside, e.outsidePort).padEnd(22), cell(e.outside, e.outsidePort));
    return cols.join('');
  });
  const names = nat.outsides.map((o) => `${'---'.padEnd(5)}${'---'.padEnd(22)}${'---'.padEnd(22)}${o.local.padEnd(22)}${o.global}`);
  return ['Pro  Inside global         Inside local          Outside local         Outside global', ...rows, ...names, `Total number of translations: ${rows.length + names.length}`].join('\n');
}

/** The lines of the configuration; `vrf` is ` vrf NAME` or nothing. */
export function natConfig(nat: Nat, vrf: string, maskOf: (prefix: number) => string, pools: boolean): string[] {
  const out: string[] = [];
  const secs = (n: number) => (n === Infinity ? 'never' : String(n));
  if (pools) {
    for (const [what, n] of nat.timeouts) out.push(`ip nat translation ${what} ${secs(n)}`);
    if (nat.maxEntries !== undefined) out.push(`ip nat translation max-entries ${nat.maxEntries}`);
    for (const p of nat.pools.values()) out.push(`ip nat pool ${p.name} ${p.start} ${p.end} netmask ${maskOf(p.prefix)}${p.rotary ? ' type rotary' : ''}`);
  }
  for (const r of nat.rules) out.push(`ip nat inside source ${r.map ? 'route-map' : 'list'} ${r.acl} ${r.iface ? `interface ${r.iface}` : `pool ${r.pool}`}${vrf}${r.overload ? ' overload' : ''}`);
  for (const st of nat.statics) {
    const tail = `${vrf}${st.routeMap !== undefined ? ` route-map ${st.routeMap}` : ''}${st.extendable ? ' extendable' : ''}${st.noAlias ? ' no-alias' : ''}`;
    if (st.prefix !== undefined) out.push(`ip nat inside source static network ${st.local} ${st.global} /${st.prefix}${tail}`);
    else if (st.proto) out.push(`ip nat inside source static ${st.proto} ${st.local} ${st.localPort} ${st.iface !== undefined ? `interface ${st.iface}` : st.global} ${st.globalPort}${tail}`);
    else out.push(`ip nat inside source static ${st.local} ${st.iface !== undefined ? `interface ${st.iface}` : st.global}${tail}`);
  }
  for (const o of nat.outsides) out.push(`ip nat outside source static ${o.global} ${o.local}${vrf}${o.addRoute ? ' add-route' : ''}`);
  for (const o of nat.outsideRules) out.push(`ip nat outside source list ${o.acl} pool ${o.pool}${vrf}${o.addRoute ? ' add-route' : ''}`);
  for (const r of nat.rotaries) out.push(`ip nat inside destination list ${r.acl} pool ${r.pool}${vrf}`);
  return out;
}
