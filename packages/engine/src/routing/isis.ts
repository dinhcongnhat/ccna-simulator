import { networkAddress, prefixToMask, sameSubnet, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { IsisHello, IsisLevel, IsisLsp, IsisPdu, IsisPrefix, IsisSeq, IsisStyle, KeyedAuth } from '../core/frames';
import { ipv6Network } from '../core/ipv6';
import { isPointToPoint, shortName, type Interface } from '../devices/device';
import type { Route } from '../devices/ip-device';
import { age, byPrefix, PassiveSet, prefixKey, redistributionConfig, signedBy, signWith, type OfferedRoute, type Redistribution, type RoutingHost } from './policy';

/**
 * IS-IS (ISO 10589, RFC 1195, RFC 5308): link state routing in two levels, right on top of Ethernet.
 * One process carries IPv4 and IPv6. Hellos go out once a round; a neighbor that misses a round is gone.
 */

export const ISIS_AD = 115;
export const ISIS_L1_MAC: MacAddress = '0180.c200.0014';
export const ISIS_L2_MAC: MacAddress = '0180.c200.0015';
export const DEFAULT_METRIC = 10;
/** The most a narrow metric can say of one link. */
const NARROW_MAX = 63;
const MAX_AGE_S = 1200;
const REFRESH_S = 900;
/** How long an LSP that was withdrawn is remembered. */
const ZERO_AGE_MS = 60_000;
const LEVELS: IsisLevel[] = [1, 2];

/** `isis ...` on an interface, with `ip router isis` and `ipv6 router isis`. */
export interface InterfaceIsisConfig {
  /** The process that runs here, by tag ('' without one). */
  ip?: string;
  ipv6?: string;
  circuit?: 'level-1' | 'level-1-2' | 'level-2-only';
  /** Index 0 is both levels; 1 and 2 are one level. */
  metric?: Partial<Record<0 | IsisLevel, number>>;
  priority?: Partial<Record<0 | IsisLevel, number>>;
  hello?: number;
  multiplier?: number;
  pointToPoint?: boolean;
  password?: string;
  authMode?: 'md5' | 'text';
  keyChain?: string;
  /** `no isis hello padding`. */
  noPadding?: boolean;
}

export interface IsisHost extends RoutingHost {
  sendIsis(i: Interface, mac: MacAddress, pdu: IsisPdu): void;
  hostname(): string;
  /** IPv6 on an interface: the link-local address and the networks, or undefined when it is off. */
  six(i: Interface): { linkLocal: string; nets: { address: string; prefix: number }[] } | undefined;
  offered6(sources: Iterable<Redistribution>): OfferedRoute[];
  /** Whether an access list or a route map lets a prefix leak between levels. */
  leaks(filter: { list?: string; map?: string }, network: string, prefix: number): boolean;
}

export interface Adjacency {
  iface: Interface;
  level: IsisLevel;
  system: string;
  mac: MacAddress;
  areas: string[];
  priority: number;
  lanId?: string;
  ip?: Ipv4Address;
  ip6?: string;
  state: 'INIT' | 'UP';
  heardInRound: number;
  heardAt: number;
  hold: number;
  upAt: number;
}

interface Stored {
  lsp: IsisLsp;
  /** When its lifetime was `lsp.lifetime`. */
  at: number;
}

interface Hop {
  iface: Interface;
  adj?: Adjacency;
}

interface Node {
  dist: number;
  hops: Hop[];
}

export interface Summary {
  network: string;
  prefix: number;
  levels: IsisLevel[];
}

/** What is set per address family. */
export interface IsisFamily {
  redistribute: Map<string, Redistribution>;
  defaultOriginate: boolean;
  summaries: Summary[];
  distance: number;
}

const family = (): IsisFamily => ({ redistribute: new Map(), defaultOriginate: false, summaries: [], distance: ISIS_AD });

export const isisSourceKey = (r: Redistribution): string => `${r.protocol}${r.id ?? r.name ?? ''}`;

/** `49.0001.1921.6800.1001.00` in its parts; undefined when it is not a network entity title. */
export function parseNet(net: string): { net: string; area: string; system: string } | undefined {
  const digits = net.replace(/\./g, '').toLowerCase();
  if (!/^[\da-f.]+$/i.test(net) || digits.length < 16 || digits.length > 40 || digits.length % 2 || !digits.endsWith('00')) return undefined;
  const area = digits.slice(0, -14);
  const system = digits.slice(-14, -2);
  const areaText = [area.slice(0, 2), ...(area.slice(2).match(/.{1,4}/g) ?? [])].join('.');
  const systemText = system.match(/.{4}/g)!.join('.');
  return { net: `${areaText}.${systemText}.00`, area: areaText, system: systemText };
}

const two = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
const nodeOf = (lspId: string) => lspId.slice(0, -3);
const levelName = (levels: readonly IsisLevel[]) => levels.map((l) => `L${l}`).join('');

export class IsisProcess {
  readonly nets: string[] = [];
  isType: 'level-1' | 'level-1-2' | 'level-2-only' = 'level-1-2';
  style: IsisStyle = 'narrow';
  metric = DEFAULT_METRIC;
  maximumPaths = 4;
  overload = false;
  logChanges = true;
  multiTopology = false;
  readonly passive = new PassiveSet();
  /** `area-password` (level 1) and `domain-password` (level 2). */
  readonly passwords: Partial<Record<IsisLevel, string>> = {};
  /** `authentication mode|key-chain ... [level-1|level-2]`; index 0 is both levels. */
  readonly auth: Partial<Record<0 | IsisLevel, { mode?: 'md5' | 'text'; keyChain?: string }>> = {};
  /** `redistribute isis ip level-2 into level-1`. */
  leak?: { list?: string; map?: string };
  readonly ip = family();
  readonly ip6 = family();

  readonly adjacencies = new Map<string, Adjacency>();
  readonly db: Record<IsisLevel, Map<string, Stored>> = { 1: new Map(), 2: new Map() };
  routes: Route[] = [];
  routes6: Route[] = [];
  private nodes: Record<IsisLevel, Map<string, Node>> = { 1: new Map(), 2: new Map() };
  private round = 0;
  private readonly circuits = new Map<Interface, number>();
  private readonly learned = new Map<string, number>();
  private spfRuns: Record<IsisLevel, number> = { 1: 0, 2: 0 };
  /** Highest sequence number used for an LSP that was withdrawn, so that a new one is believed. */
  private readonly sequences = new Map<string, number>();
  private sent = '';

  constructor(private readonly host: IsisHost, readonly tag: string) {}

  // ---------------------------------------------------------------- who and where

  get system(): string | undefined {
    return this.nets[0] === undefined ? undefined : parseNet(this.nets[0])!.system;
  }

  get areas(): string[] {
    return this.nets.map((n) => parseNet(n)!.area);
  }

  get levels(): IsisLevel[] {
    return this.isType === 'level-1' ? [1] : this.isType === 'level-2-only' ? [2] : LEVELS;
  }

  setNet(net: string): void {
    const parsed = parseNet(net);
    if (!parsed) throw new Error('Invalid NET: use area.system-id.00, as 49.0001.1921.6800.1001.00');
    if (this.nets.includes(parsed.net)) return;
    if (this.system !== undefined && parsed.system !== this.system) throw new Error('The system ID must be the same in every NET of a process');
    if (this.nets.length === 3) throw new Error('A process has at most 3 NETs');
    this.nets.push(parsed.net);
  }

  removeNet(net: string): void {
    const k = this.nets.indexOf(parseNet(net)?.net ?? '');
    if (k < 0) return;
    this.nets.splice(k, 1);
    if (!this.nets.length) this.reset();
  }

  /** Whether the process sends hellos on an interface. */
  enabled(i: Interface): boolean {
    return this.system !== undefined && i.isUp && !this.passive.has(i) && ((i.isis?.ip === this.tag && i.ip !== undefined) || (i.isis?.ipv6 === this.tag && this.host.six(i) !== undefined));
  }

  runs(i: Interface): boolean {
    return i.isis?.ip === this.tag || i.isis?.ipv6 === this.tag;
  }

  interfaces(): Interface[] {
    return this.host.interfaces.filter((i) => this.enabled(i));
  }

  levelsOn(i: Interface): IsisLevel[] {
    const c = i.isis?.circuit ?? 'level-1-2';
    return this.levels.filter((l) => c === 'level-1-2' || c === (l === 1 ? 'level-1' : 'level-2-only'));
  }

  metricOf(i: Interface, level: IsisLevel): number {
    const m = i.isis?.metric?.[level] ?? i.isis?.metric?.[0] ?? this.metric;
    return this.style === 'wide' ? m : Math.min(NARROW_MAX, m);
  }

  priorityOf(i: Interface, level: IsisLevel): number {
    return i.isis?.priority?.[level] ?? i.isis?.priority?.[0] ?? 64;
  }

  private p2p(i: Interface): boolean {
    return isPointToPoint(i) || i.isis?.pointToPoint === true;
  }

  private circuit(i: Interface): number {
    let n = this.circuits.get(i);
    if (n === undefined) this.circuits.set(i, (n = this.circuits.size + 1));
    return n;
  }

  private pseudonode(i: Interface): string {
    return `${this.system}.${two(this.circuit(i))}`;
  }

  neighborsOn(i: Interface, level: IsisLevel, up = true): Adjacency[] {
    return [...this.adjacencies.values()].filter((a) => a.iface === i && a.level === level && (!up || a.state === 'UP'));
  }

  /** The designated system of a LAN: highest priority, then highest MAC. Undefined is ourselves. */
  dis(i: Interface, level: IsisLevel): Adjacency | undefined {
    let [best, prio, mac]: [Adjacency | undefined, number, string] = [undefined, this.priorityOf(i, level), i.mac];
    for (const a of this.neighborsOn(i, level)) if (a.priority > prio || (a.priority === prio && a.mac > mac)) [best, prio, mac] = [a, a.priority, a.mac];
    return best;
  }

  private lanId(i: Interface, level: IsisLevel): string {
    const dis = this.dis(i, level);
    if (!dis) return this.pseudonode(i);
    return dis.lanId?.startsWith(dis.system) ? dis.lanId : `${dis.system}.00`;
  }

  // ---------------------------------------------------------------- authentication

  private helloAuth(i: Interface, use: 'accept' | 'send' = 'accept'): { mode: 'text' | 'md5'; chain?: Map<number, string> } | undefined {
    const c = i.isis;
    if (c?.keyChain !== undefined) return { mode: c.authMode ?? 'text', chain: this.host.keyChain(c.keyChain, use) };
    return c?.password === undefined ? undefined : { mode: 'text', chain: new Map([[0, c.password]]) };
  }

  private levelAuth(level: IsisLevel, use: 'accept' | 'send' = 'accept'): { mode: 'text' | 'md5'; chain?: Map<number, string> } | undefined {
    const a = { ...this.auth[0], ...this.auth[level] };
    if (a.keyChain !== undefined) return { mode: a.mode ?? 'text', chain: this.host.keyChain(a.keyChain, use) };
    const password = this.passwords[level];
    return password === undefined ? undefined : { mode: 'text', chain: new Map([[0, password]]) };
  }

  private static sign(a: { mode: 'text' | 'md5'; chain?: Map<number, string> } | undefined): { auth?: KeyedAuth } {
    return a ? { auth: signWith(a.mode, a.chain) } : {};
  }

  // ---------------------------------------------------------------- hellos

  tick(): void {
    this.round++;
    if (this.system === undefined) return;
    for (const i of this.interfaces()) {
      if (i.kind === 'loopback') continue;
      const levels = this.levelsOn(i);
      if (!levels.length) continue;
      const six = i.isis?.ipv6 === this.tag ? this.host.six(i) : undefined;
      const base = {
        type: 'hello' as const, system: this.system, areas: this.areas, hold: (i.isis?.hello ?? 10) * (i.isis?.multiplier ?? 3),
        mtu: i.isis?.noPadding ? 0 : (i.mtu ?? 1500),
        ...(i.isis?.ip === this.tag && i.ip ? { ip: i.ip.address, prefix: i.ip.prefix } : {}), ...(six ? { ip6: six.linkLocal } : {}),
        ...IsisProcess.sign(this.helloAuth(i, 'send')),
      };
      if (this.p2p(i)) {
        this.host.sendIsis(i, levels[0] === 1 ? ISIS_L1_MAC : ISIS_L2_MAC, { ...base, lan: false, levels, priority: 0, heard: [...new Set(levels.flatMap((l) => this.neighborsOn(i, l, false)).map((a) => a.system))] });
        for (const level of levels) if (this.neighborsOn(i, level).length) this.csnp(i, level);
        continue;
      }
      for (const level of levels) {
        this.host.sendIsis(i, macOf(level), { ...base, lan: true, levels: [level], priority: this.priorityOf(i, level), lanId: this.lanId(i, level), heard: this.neighborsOn(i, level, false).map((a) => a.mac) });
        if (this.neighborsOn(i, level).length && !this.dis(i, level)) this.csnp(i, level);
      }
    }
    this.refresh();
  }

  receive(i: Interface, mac: MacAddress, pdu: IsisPdu): void {
    if (!this.enabled(i) || i.kind === 'loopback') return;
    if (pdu.type === 'hello') return this.hello(i, mac, pdu);
    const from = this.neighborsOn(i, pdu.level).find((a) => a.mac === mac || this.p2p(i));
    if (!from) return;
    const auth = this.levelAuth(pdu.level);
    if (!signedBy(auth?.mode, auth?.chain, pdu.auth)) return this.host.report(`isis-lsp${from.system}${pdu.level}`, `%CLNS-4-AUTH_FAIL: ISIS: ${pdu.type === 'lsp' ? 'LSP' : 'Serial number packet'} authentication failed (level ${pdu.level}, from ${this.nameOf(from.system)})`);
    if (pdu.type === 'lsp') this.take(i, pdu.level, pdu.lsp);
    else if (pdu.type === 'csnp') this.compare(i, pdu.level, pdu.entries);
    else if (this.p2p(i) || !this.dis(i, pdu.level)) this.answer(i, pdu.level, pdu.entries);
  }

  private hello(i: Interface, mac: MacAddress, h: IsisHello): void {
    if (h.lan === this.p2p(i)) return this.host.report(`isis-type${i.name}${h.system}`, `%CLNS-4-ISIS: ${h.lan ? 'LAN' : 'Point-to-point'} hello from ${h.system} on ${i.name}, which is ${h.lan ? 'point-to-point' : 'a LAN'} here (isis network point-to-point)`);
    if (h.system === this.system) return this.host.report(`isis-dup${i.name}`, `%CLNS-4-DUPSYSTEM: ISIS: possible duplicate system ID ${h.system} detected`);
    const auth = this.helloAuth(i);
    if (!signedBy(auth?.mode, auth?.chain, h.auth)) return this.host.report(`isis-hello${i.name}${h.system}`, `%CLNS-4-AUTH_FAIL: ISIS: ${h.lan ? 'LAN' : 'P2P'} IIH authentication failed`);
    // IPv4 on both sides needs a common subnet.
    if (h.ip && i.ip && i.isis?.ip === this.tag && !isPointToPoint(i) && !(sameSubnet(h.ip, i.ip.address, i.ip.prefix) && sameSubnet(h.ip, i.ip.address, h.prefix!))) return;
    for (const level of this.levelsOn(i)) {
      if (!h.levels.includes(level)) continue;
      if (level === 1 && !h.areas.some((a) => this.areas.includes(a))) continue;
      const key = `${i.name}|${level}|${h.system}`;
      const had = this.adjacencies.get(key);
      // Hellos are padded to the MTU until the adjacency is up: a side that takes less never gets them.
      if (had?.state !== 'UP' && h.mtu > (i.mtu ?? 1500)) continue;
      const seesUs = h.heard.includes(h.lan ? i.mac : this.system!);
      const a: Adjacency = {
        ...(had ?? { iface: i, level, system: h.system, state: 'INIT' as const, upAt: 0 }),
        mac, areas: h.areas, priority: h.priority, lanId: h.lanId, ip: h.ip, ip6: h.ip6, hold: h.hold, heardInRound: this.round, heardAt: this.host.clock,
      };
      if (seesUs && a.state !== 'UP') {
        Object.assign(a, { state: 'UP', upAt: this.host.clock });
        this.tell(a, 'Up, new adjacency');
      } else if (!seesUs && a.state === 'UP') {
        a.state = 'INIT';
        this.tell(a, 'Down, neighbor forgot us');
      }
      this.adjacencies.set(key, a);
    }
  }

  private tell(a: Adjacency, what: string): void {
    if (this.logChanges) this.host.log.push(`%CLNS-5-ADJCHANGE: ISIS: Adjacency to ${this.nameOf(a.system)} (${a.iface.name}) ${what}${this.levels.length > 1 ? ` (L${a.level})` : ''}`);
  }

  /** The hostname a system announces, or its ID. */
  nameOf(system: string): string {
    for (const level of LEVELS) {
      const h = this.db[level].get(`${system}.00-00`)?.lsp;
      if (h?.hostname && h.lifetime > 0) return h.hostname;
    }
    return system === this.system ? this.host.hostname() : system;
  }

  /** `R2.01-00` for `0000.0000.0002.01-00`. */
  shown(id: string): string {
    return `${this.nameOf(id.slice(0, 14))}${id.slice(14)}`;
  }

  // ---------------------------------------------------------------- the database

  private left(s: Stored): number {
    return s.lsp.lifetime === 0 ? 0 : Math.max(0, s.lsp.lifetime - Math.floor((this.host.clock - s.at) / 1000));
  }

  private emit(i: Interface, pdu: IsisPdu & { level: IsisLevel }): void {
    this.host.sendIsis(i, macOf(pdu.level), { ...pdu, ...IsisProcess.sign(this.levelAuth(pdu.level, 'send')) } as IsisPdu);
  }

  private sendLsp(i: Interface, level: IsisLevel, id: string): void {
    const s = this.db[level].get(id);
    if (s) this.emit(i, { type: 'lsp', level, lsp: { ...s.lsp, lifetime: this.left(s) } });
  }

  private flood(level: IsisLevel, id: string, except?: Interface): void {
    for (const i of this.interfaces()) if (i !== except && this.levelsOn(i).includes(level) && this.neighborsOn(i, level).length) this.sendLsp(i, level, id);
  }

  private csnp(i: Interface, level: IsisLevel): void {
    this.emit(i, { type: 'csnp', level, system: this.system!, entries: [...this.db[level]].map(([id, s]): IsisSeq => ({ id, seq: s.lsp.seq, lifetime: this.left(s) })) });
  }

  private compare(i: Interface, level: IsisLevel, entries: IsisSeq[]): void {
    const db = this.db[level];
    const theirs = new Map(entries.map((e) => [e.id, e]));
    const wanted = entries.filter((e) => e.lifetime > 0 && (db.get(e.id)?.lsp.seq ?? 0) < e.seq);
    if (wanted.length) this.emit(i, { type: 'psnp', level, system: this.system!, entries: wanted.map((e) => ({ ...e, seq: db.get(e.id)?.lsp.seq ?? 0 })) });
    for (const [id, s] of db) if (this.left(s) > 0 && (theirs.get(id)?.seq ?? 0) < s.lsp.seq) this.sendLsp(i, level, id);
  }

  private answer(i: Interface, level: IsisLevel, entries: IsisSeq[]): void {
    for (const e of entries) if ((this.db[level].get(e.id)?.lsp.seq ?? 0) > e.seq) this.sendLsp(i, level, e.id);
  }

  private take(i: Interface, level: IsisLevel, lsp: IsisLsp): void {
    const db = this.db[level];
    const have = db.get(lsp.id);
    const newer = !have || lsp.seq > have.lsp.seq || (lsp.seq === have.lsp.seq && lsp.lifetime === 0 && this.left(have) > 0);
    if (nodeOf(lsp.id).startsWith(this.system!)) {
      // Somebody still has an LSP from before we restarted: outbid it, or withdraw it.
      if (!newer) return;
      if (have && this.left(have) > 0) {
        db.set(lsp.id, { lsp: { ...have.lsp, seq: lsp.seq + 1, lifetime: MAX_AGE_S }, at: this.host.clock });
        this.flood(level, lsp.id);
      } else {
        this.sequences.set(`${level}|${lsp.id}`, lsp.seq);
        if (lsp.lifetime > 0) {
          db.set(lsp.id, { lsp: { ...lsp, seq: lsp.seq + 1, lifetime: 0 }, at: this.host.clock });
          this.sequences.set(`${level}|${lsp.id}`, lsp.seq + 1);
          this.flood(level, lsp.id);
        }
      }
      return;
    }
    if (newer) {
      if (!have && lsp.lifetime === 0) return;
      db.set(lsp.id, { lsp, at: this.host.clock });
      this.flood(level, lsp.id, i);
    } else if (lsp.seq < have.lsp.seq) this.sendLsp(i, level, lsp.id);
  }

  /** Renews our own LSPs in time, and forgets those nobody renewed. */
  private refresh(): void {
    const now = this.host.clock;
    for (const level of LEVELS) {
      for (const [id, s] of this.db[level]) {
        const left = this.left(s);
        if (left > 0 && nodeOf(id).startsWith(this.system!)) {
          if (now - s.at < REFRESH_S * 1000) continue;
          this.db[level].set(id, { lsp: { ...s.lsp, seq: s.lsp.seq + 1, lifetime: MAX_AGE_S }, at: now });
          this.flood(level, id);
        } else if (left === 0 && now - s.at >= s.lsp.lifetime * 1000 + ZERO_AGE_MS) this.db[level].delete(id);
      }
    }
  }

  // ---------------------------------------------------------------- our own LSPs

  /** The networks on our interfaces, and what comes from elsewhere, for one level. */
  private announced(level: IsisLevel, six: boolean): IsisPrefix[] {
    const out = new Map<string, IsisPrefix>();
    const add = (p: IsisPrefix): void => {
      const have = out.get(prefixKey(p));
      if (!have || p.metric < have.metric) out.set(prefixKey(p), p);
    };
    const net = six ? ipv6Network : networkAddress;
    const cap = (n: number) => (this.style === 'wide' ? n : Math.min(NARROW_MAX, n));
    const f = six ? this.ip6 : this.ip;
    for (const i of this.host.interfaces) {
      if (!i.isUp) continue;
      const passive = this.passive.has(i);
      if (!passive && !((six ? i.isis?.ipv6 : i.isis?.ip) === this.tag && this.levelsOn(i).includes(level))) continue;
      const nets = six ? (this.host.six(i)?.nets ?? []) : i.ip ? [i.ip] : [];
      for (const n of nets) add({ network: net(n.address, n.prefix), prefix: n.prefix, metric: passive ? 0 : this.metricOf(i, level) });
    }
    for (const o of six ? this.host.offered6(f.redistribute.values()) : this.host.offered(f.redistribute.values())) {
      if (!(o.source.levels ?? [2]).includes(level) || out.has(prefixKey(o.route))) continue;
      add({ network: o.route.network, prefix: o.route.prefix, metric: cap(o.metric ?? 0), external: true });
    }
    if (level === 2 && f.defaultOriginate) add({ network: six ? '::' : '0.0.0.0', prefix: 0, metric: 0, external: true });
    if (this.levels.length > 1) {
      // Up to level 2 goes everything this area has; down to level 1 only what `redistribute isis` lets through.
      for (const r of this.found(level === 2 ? 1 : 2, six)) {
        if (r.discard || out.has(prefixKey(r)) || r.prefix === 0 || r.interArea) continue;
        if (level === 1 && (six || !this.leak || !this.host.leaks(this.leak, r.network, r.prefix))) continue;
        add({ network: r.network, prefix: r.prefix, metric: cap(r.metric), ...(level === 1 ? { down: true } : {}) });
      }
    }
    for (const s of f.summaries) {
      if (!s.levels.includes(level)) continue;
      const parts = [...out.values()].filter((p) => p.prefix > s.prefix && net(p.network, s.prefix) === s.network);
      if (!parts.length) continue;
      for (const p of parts) out.delete(prefixKey(p));
      out.set(prefixKey(s), { network: s.network, prefix: s.prefix, metric: Math.min(...parts.map((p) => p.metric)) });
    }
    return [...out.values()].sort(six ? (a, b) => (prefixKey(a) < prefixKey(b) ? -1 : 1) : byPrefix);
  }

  /** The best route of one level to every prefix, before the levels compete. */
  private bests: Record<string, Route[]> = {};
  private found(level: IsisLevel, six: boolean): Route[] {
    return this.bests[`${level}${six}`] ?? [];
  }

  /** Level 1 routers send what they do not know to a router that reaches other areas. */
  private get attached(): boolean {
    return this.levels.length > 1 && [...this.nodes[2].keys()].some((id) => {
      const l = this.lspOf(2, id);
      return l !== undefined && l.areas.length > 0 && !l.areas.some((a) => this.areas.includes(a));
    });
  }

  private own(level: IsisLevel): Omit<IsisLsp, 'seq' | 'lifetime'>[] {
    const me = `${this.system}.00`;
    const neighbors: IsisLsp['neighbors'] = [];
    const pseudo: Omit<IsisLsp, 'seq' | 'lifetime'>[] = [];
    const base = { areas: this.areas, attached: false, overload: false, style: this.style, ip: [], ip6: [], mt: this.multiTopology };
    for (const i of this.interfaces()) {
      if (i.kind === 'loopback' || !this.levelsOn(i).includes(level)) continue;
      const near = this.neighborsOn(i, level);
      if (!near.length) continue;
      const metric = this.metricOf(i, level);
      const six = i.isis?.ipv6 === this.tag;
      if (this.p2p(i)) {
        neighbors.push(...near.map((a) => ({ id: `${a.system}.00`, metric, six })));
        continue;
      }
      const lan = this.lanId(i, level);
      // Until the designated system says which number the LAN has, there is nothing to point at.
      if (!lan.endsWith('.00')) neighbors.push({ id: lan, metric, six });
      if (!this.dis(i, level)) pseudo.push({ ...base, areas: [], id: `${this.pseudonode(i)}-00`, neighbors: [me, ...near.map((a) => `${a.system}.00`)].sort().map((id) => ({ id, metric: 0, six: true })) });
    }
    return [{ ...base, id: `${me}-00`, hostname: this.host.hostname(), attached: level === 1 && this.attached, overload: this.overload, neighbors, ip: this.announced(level, false), ip6: this.announced(level, true) }, ...pseudo];
  }

  /** Publishes our LSPs again where something in them changed. */
  private originate(level: IsisLevel): void {
    const db = this.db[level];
    const mine = this.levels.includes(level) ? this.own(level) : [];
    const plain = (l: IsisLsp) => JSON.stringify({ ...l, seq: 0, lifetime: 0 });
    for (const l of mine) {
      const have = db.get(l.id);
      const lsp: IsisLsp = { ...l, seq: Math.max(have?.lsp.seq ?? 0, this.sequences.get(`${level}|${l.id}`) ?? 0) + 1, lifetime: MAX_AGE_S };
      if (have && this.left(have) > 0 && plain(have.lsp) === plain(lsp)) continue;
      db.set(l.id, { lsp, at: this.host.clock });
      this.flood(level, l.id);
    }
    for (const [id, s] of db) {
      if (!nodeOf(id).startsWith(this.system!) || mine.some((l) => l.id === id) || this.left(s) === 0) continue;
      db.set(id, { lsp: { ...s.lsp, seq: s.lsp.seq + 1, lifetime: 0, neighbors: [], ip: [], ip6: [] }, at: this.host.clock });
      this.flood(level, id);
    }
  }

  // ---------------------------------------------------------------- shortest paths

  private lspOf(level: IsisLevel, node: string): IsisLsp | undefined {
    const s = this.db[level].get(`${node}-00`);
    return s && this.left(s) > 0 ? s.lsp : undefined;
  }

  /** Whether we understand the metrics in an LSP. */
  private reads(l: IsisLsp): boolean {
    return this.style === 'transition' || l.style === 'transition' || l.style === this.style;
  }

  private spf(level: IsisLevel, six: boolean): Map<string, Node> {
    const root = `${this.system}.00`;
    const done = new Map<string, Node>();
    const open = new Map<string, Node>([[root, { dist: 0, hops: [] }]]);
    const links = (id: string) => {
      const l = this.lspOf(level, id);
      if (!l || !this.reads(l)) return [];
      return l.neighbors.filter((n) => !six || !this.multiTopology || !l.mt || n.six);
    };
    while (open.size) {
      const [id, at] = [...open].reduce((a, b) => (b[1].dist < a[1].dist || (b[1].dist === a[1].dist && b[0] < a[0]) ? b : a));
      open.delete(id);
      done.set(id, at);
      if (id !== root && this.lspOf(level, id)?.overload) continue;
      for (const n of links(id)) {
        if (done.has(n.id) || !links(n.id).some((back) => back.id === id)) continue;
        const dist = at.dist + n.metric;
        const have = open.get(n.id);
        if (have && have.dist < dist) continue;
        const hops = id === root ? this.firstHops(level, n.id, n.metric) : at.hops.flatMap((h): Hop[] => (h.adj ? [h] : this.neighborsOn(h.iface, level).filter((a) => `${a.system}.00` === n.id).map((adj) => ({ iface: h.iface, adj }))));
        if (!hops.length) continue;
        const all = have && have.dist === dist ? [...have.hops, ...hops] : hops;
        open.set(n.id, { dist, hops: all.filter((h, k) => all.findIndex((o) => o.iface === h.iface && o.adj === h.adj) === k) });
      }
    }
    return done;
  }

  private firstHops(level: IsisLevel, node: string, metric: number): Hop[] {
    return this.interfaces().filter((i) => i.kind !== 'loopback' && this.levelsOn(i).includes(level) && this.metricOf(i, level) === metric).flatMap((i): Hop[] => {
      if (!this.p2p(i)) return this.neighborsOn(i, level).length && this.lanId(i, level) === node ? [{ iface: i }] : [];
      return this.neighborsOn(i, level).filter((a) => `${a.system}.00` === node).map((adj) => ({ iface: i, adj }));
    });
  }

  private compute(level: IsisLevel, six: boolean): Route[] {
    const nodes = this.spf(level, six);
    if (!six) {
      this.nodes[level] = nodes;
      this.spfRuns[level]++;
    }
    const f = six ? this.ip6 : this.ip;
    const best = new Map<string, { metric: number; hops: Hop[]; p: IsisPrefix }>();
    const usable = (hops: Hop[]) => hops.filter((h) => (six ? h.adj?.ip6 : h.adj?.ip) !== undefined);
    const offer = (p: IsisPrefix, metric: number, hops: Hop[]): void => {
      const key = prefixKey(p);
      const have = best.get(key);
      const rank = (x: IsisPrefix) => (x.down ? 1 : 0);
      if (!usable(hops).length || (have && (rank(have.p) < rank(p) || (rank(have.p) === rank(p) && have.metric < metric)))) return;
      if (have && have.metric === metric && rank(have.p) === rank(p)) have.hops.push(...usable(hops));
      else best.set(key, { metric, hops: [...usable(hops)], p });
    };
    const root = `${this.system}.00`;
    for (const [id, n] of nodes) {
      const l = this.lspOf(level, id);
      if (id === root || !l || !this.reads(l)) continue;
      for (const p of six ? l.ip6 : l.ip) offer(p, n.dist + p.metric, n.hops);
    }
    // A default route towards the nearest way out of the area.
    if (level === 1 && !this.attached) {
      const anywhere: IsisPrefix = { network: six ? '::' : '0.0.0.0', prefix: 0, metric: 0 };
      if (!best.has(prefixKey(anywhere))) for (const [id, n] of nodes) if (id !== root && this.lspOf(level, id)?.attached) offer(anywhere, n.dist, n.hops);
    }
    return [...best.values()].flatMap(({ metric, hops, p }) => {
      const key = `${level}${prefixKey(p)}`;
      const learnedAt = this.learned.get(key) ?? this.host.clock;
      this.learned.set(key, learnedAt);
      return hops.filter((h, k) => hops.findIndex((o) => o.adj === h.adj) === k).slice(0, this.maximumPaths).map((h): Route => ({
        code: 'I', network: p.network, prefix: p.prefix, ad: f.distance, metric, nextHop: six ? h.adj!.ip6 : h.adj!.ip, iface: h.iface, level, ...(p.down ? { interArea: true } : {}), learnedAt,
      }));
    });
  }

  /** Level 1 wins over level 2, and level 2 over what leaked down from it. */
  private install(six: boolean): Route[] {
    const f = six ? this.ip6 : this.ip;
    const rank = (r: Route) => (r.interArea ? 3 : r.level!);
    const all = this.levels.flatMap((l) => this.found(l, six));
    const best = new Map<string, number>();
    for (const r of all) best.set(prefixKey(r), Math.min(best.get(prefixKey(r)) ?? 9, rank(r)));
    const out = all.filter((r) => rank(r) === best.get(prefixKey(r)));
    for (const s of f.summaries) {
      const made = s.levels.map((l) => this.lspOf(l, `${this.system}.00`)).flatMap((l) => (six ? l?.ip6 : l?.ip) ?? []).find((p) => prefixKey(p) === prefixKey(s));
      if (made) out.push({ code: 'I', network: s.network, prefix: s.prefix, ad: f.distance, metric: made.metric, discard: true, learnedAt: this.learned.get(`s${prefixKey(s)}`) ?? (this.learned.set(`s${prefixKey(s)}`, this.host.clock), this.host.clock) });
    }
    return out;
  }

  // ---------------------------------------------------------------- the end of a round

  settle(): boolean {
    if (this.system === undefined) return this.changed();
    for (const [key, a] of this.adjacencies) {
      const alive = this.enabled(a.iface) && this.levelsOn(a.iface).includes(a.level);
      if (alive && a.heardInRound >= this.round) continue;
      this.adjacencies.delete(key);
      if (a.state === 'UP') this.tell(a, alive ? 'Down, hold time expired' : 'Down, interface deleted(non-iih)');
    }
    this.bests = {};
    for (const level of this.levels) for (const six of [false, true]) this.bests[`${level}${six}`] = this.compute(level, six);
    for (const level of LEVELS) this.originate(level);
    this.routes = this.install(false);
    this.routes6 = this.install(true);
    const known = new Set([...this.levels.flatMap((l) => [false, true].flatMap((six) => this.found(l, six).map((r) => `${l}${prefixKey(r)}`))), ...[...this.ip.summaries, ...this.ip6.summaries].map((s) => `s${prefixKey(s)}`)]);
    for (const key of this.learned.keys()) if (!known.has(key)) this.learned.delete(key);
    return this.changed();
  }

  private changed(): boolean {
    const now = JSON.stringify([
      [...this.adjacencies.values()].map((a) => [a.iface.name, a.level, a.system, a.state, a.lanId, a.priority, a.ip, a.ip6]),
      LEVELS.map((l) => [...this.db[l]].map(([id, s]) => (this.left(s) === 0 ? [id] : { ...s.lsp, seq: 0, lifetime: 0 })).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))),
      [...this.routes, ...this.routes6].map((r) => [r.network, r.prefix, r.metric, r.nextHop, r.level]),
    ]);
    const was = this.sent;
    this.sent = now;
    return now !== was;
  }

  /** `clear isis *`, or the process going away. */
  reset(): void {
    for (const a of this.adjacencies.values()) if (a.state === 'UP') this.tell(a, 'Down, IS-IS process restarted');
    this.adjacencies.clear();
    for (const level of LEVELS) this.db[level].clear();
    this.nodes = { 1: new Map(), 2: new Map() };
    this.learned.clear();
    this.sequences.clear();
    this.bests = {};
    this.routes = [];
    this.routes6 = [];
  }

  // ---------------------------------------------------------------- running-config

  config(vrf?: string): string[] {
    const lv = (l: 0 | IsisLevel) => (l ? ` level-${l}` : '');
    const redist = (f: IsisFamily) => [...f.redistribute.values()].map(redistributionConfig);
    const summary = (l: IsisLevel[]) => (l.length === 2 ? ' level-1-2' : l[0] === 1 ? ' level-1' : '');
    const six = [
      ...(this.multiTopology ? ['  multi-topology'] : []),
      ...redist(this.ip6).map((l) => ` ${l}`),
      ...this.ip6.summaries.map((s) => `  summary-prefix ${s.network}/${s.prefix}${summary(s.levels)}`),
      ...(this.ip6.defaultOriginate ? ['  default-information originate'] : []),
      ...(this.ip6.distance !== ISIS_AD ? [`  distance ${this.ip6.distance}`] : []),
    ];
    return [
      `router isis${this.tag ? ` ${this.tag}` : ''}`,
      ...(vrf !== undefined ? [` vrf ${vrf}`] : []),
      ...this.nets.map((n) => ` net ${n}`),
      ...(this.isType !== 'level-1-2' ? [` is-type ${this.isType}`] : []),
      ...(this.passwords[2] !== undefined ? [` domain-password ${this.passwords[2]}`] : []),
      ...(this.passwords[1] !== undefined ? [` area-password ${this.passwords[1]}`] : []),
      ...([0, 1, 2] as const).flatMap((l) => (this.auth[l]?.mode ? [` authentication mode ${this.auth[l]!.mode}${lv(l)}`] : [])),
      ...([0, 1, 2] as const).flatMap((l) => (this.auth[l]?.keyChain !== undefined ? [` authentication key-chain ${this.auth[l]!.keyChain}${lv(l)}`] : [])),
      ...(this.style !== 'narrow' ? [` metric-style ${this.style}`] : []),
      ...(this.metric !== DEFAULT_METRIC ? [` metric ${this.metric}`] : []),
      ...(this.overload ? [' set-overload-bit'] : []),
      ...(this.logChanges ? [] : [' no log-adjacency-changes']),
      ...redist(this.ip),
      ...(this.leak ? [` redistribute isis ip level-2 into level-1${this.leak.list !== undefined ? ` distribute-list ${this.leak.list}` : this.leak.map !== undefined ? ` route-map ${this.leak.map}` : ''}`] : []),
      ...this.ip.summaries.map((s) => ` summary-address ${s.network} ${prefixToMask(s.prefix)}${summary(s.levels)}`),
      ...this.passive.config(),
      ...(this.ip.defaultOriginate ? [' default-information originate'] : []),
      ...(this.ip.distance !== ISIS_AD ? [` distance ${this.ip.distance}`] : []),
      ...(this.maximumPaths !== 4 ? [` maximum-paths ${this.maximumPaths}`] : []),
      ...(six.length ? [' !', ' address-family ipv6', ...six, ' exit-address-family'] : []),
      '!',
    ];
  }

  // ---------------------------------------------------------------- show

  private get title(): string {
    return `Tag ${this.tag || 'null'}:`;
  }

  showNeighbors(detail = false): string {
    const groups = new Map<string, Adjacency[]>();
    for (const a of this.adjacencies.values()) {
      const key = this.p2p(a.iface) ? `${a.iface.name}|${a.system}` : `${a.iface.name}|${a.system}|${a.level}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    const rows = [...groups.values()].flatMap((g) => {
      const a = g[0]!;
      const up = g.some((x) => x.state === 'UP');
      const holds = Math.max(0, a.hold - Math.floor((this.host.clock - a.heardAt) / 1000) % 10);
      return [
        `${this.nameOf(a.system).padEnd(15)}${levelName(g.map((x) => x.level)).padEnd(5)}${shortName(a.iface.name).padEnd(12)}${(a.ip ?? '').padEnd(16)}${up ? 'UP   ' : 'INIT '} ${String(holds).padEnd(9)}${this.p2p(a.iface) ? two(this.circuit(a.iface)) : this.shown(a.lanId ?? '')}`,
        ...(detail ? [`  Area Address(es): ${a.areas.join(' ')}`, `  SNPA: ${a.mac}`, ...(a.ip ? [`  IP Address(es):  ${a.ip}*`] : []), ...(a.ip6 ? [`  IPv6 Address(es): ${a.ip6}`] : []), `  State Changed: ${age(this.host.clock - a.upAt)}`, `  LAN Priority: ${a.priority}`, '  Format: Phase V', `  Interface name: ${a.iface.name}`] : []),
      ];
    });
    return ['', this.title, 'System Id      Type Interface   IP Address      State Holdtime Circuit Id', ...rows].join('\n');
  }

  /** `show clns neighbors`. */
  showClns(): string {
    return ['', this.title, 'System Id      Interface     SNPA                State  Holdtime  Type Protocol', ...[...this.adjacencies.values()].map((a) => `${this.nameOf(a.system).padEnd(15)}${shortName(a.iface.name).padEnd(14)}${a.mac.padEnd(20)}${(a.state === 'UP' ? 'Up' : 'Init').padEnd(7)}${String(a.hold).padEnd(10)}${`L${a.level}`.padEnd(5)}${this.multiTopology ? 'M-ISIS' : 'IS-IS'}`)].join('\n');
  }

  showDatabase(detail = false, only?: string, levels: readonly IsisLevel[] = LEVELS): string {
    const out = ['', this.title];
    const wanted = only?.toLowerCase();
    for (const level of levels) {
      if (!this.levels.includes(level)) continue;
      out.push(`IS-IS Level-${level} Link State Database:`, 'LSPID                 LSP Seq Num  LSP Checksum  LSP Holdtime/Rcvd      ATT/P/OL');
      for (const [id, s] of [...this.db[level]].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (wanted !== undefined && this.shown(id).toLowerCase() !== wanted && id !== wanted) continue;
        const l = s.lsp;
        const mine = id.startsWith(this.system ?? ' ');
        const left = this.left(s);
        out.push(`${this.shown(id).padEnd(20)}${mine ? '* ' : '  '}0x${l.seq.toString(16).padStart(8, '0').toUpperCase()}   0x${checksum(l)}        ${`${left === 0 ? '0 (0)' : left}/${mine ? '*' : MAX_AGE_S}`.padEnd(22)} ${l.attached ? 1 : 0}/0/${l.overload ? 1 : 0}`);
        if (detail) out.push(...this.contents(l));
      }
    }
    return out.join('\n');
  }

  private contents(l: IsisLsp): string[] {
    const wide = l.style === 'wide';
    const nets = (ps: IsisPrefix[], six: boolean) => ps.map((p) => `  Metric: ${String(p.metric).padEnd(10)} ${six ? 'IPv6' : wide ? 'IP' : p.external ? 'IP-External' : p.down ? 'IP-Interarea' : 'IP'} ${six || wide ? `${p.network}/${p.prefix}` : `${p.network} ${prefixToMask(p.prefix)}`}`);
    return [
      ...l.areas.map((a) => `  Area Address: ${a}`),
      ...(l.hostname ? [`  NLPID:        ${[...(l.ip.length ? ['0xCC'] : []), ...(l.ip6.length ? ['0x8E'] : [])].join(' ') || '0xCC'}`, `  Hostname: ${l.hostname}`] : []),
      ...l.neighbors.map((n) => `  Metric: ${String(n.metric).padEnd(10)} ${wide ? 'IS-Extended' : 'IS'} ${this.shown(n.id)}`),
      ...nets(l.ip, false), ...nets(l.ip6, true),
    ];
  }

  showTopology(six = false): string {
    const paths = (l: IsisLevel) => (six ? this.spf(l, true) : this.nodes[l]);
    const out = ['', this.title];
    for (const level of this.levels) {
      out.push('', `IS-IS ${six ? (this.multiTopology ? 'TID 2' : 'IPv6') : 'TID 0'} paths to level-${level} routers`, 'System Id            Metric     Next-Hop             Interface   SNPA');
      const nodes = paths(level);
      for (const [id, n] of [...nodes].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (!id.endsWith('.00')) continue;
        const name = this.nameOf(id.slice(0, 14)).padEnd(21);
        if (id === `${this.system}.00`) out.push(`${name}--`);
        else n.hops.forEach((h, k) => out.push(`${k ? ' '.repeat(21) : name}${String(k ? '' : n.dist).padEnd(11)}${this.nameOf(h.adj?.system ?? '').padEnd(21)}${shortName(h.iface.name).padEnd(12)}${h.adj?.mac ?? ''}`));
      }
      for (const [id] of this.db[level]) if (id.endsWith('.00-00') && this.lspOf(level, nodeOf(id)) && !nodes.has(nodeOf(id))) out.push(`${this.nameOf(id.slice(0, 14)).padEnd(21)}**`);
    }
    return out.join('\n');
  }

  showHostnames(): string {
    const all = new Map<string, { name: string; level: IsisLevel }>();
    for (const level of LEVELS) for (const [id, s] of this.db[level]) if (s.lsp.hostname && this.left(s) > 0 && !all.has(id.slice(0, 14))) all.set(id.slice(0, 14), { name: s.lsp.hostname, level });
    return ['Level  System ID      Dynamic Hostname', ...[...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([system, x]) => ` ${system === this.system ? '    * ' : `${x.level}     `}${system} ${x.name}`)].join('\n');
  }

  showProtocol(): string {
    const on = this.host.interfaces.filter((i) => this.runs(i));
    return [
      '', `IS-IS Router: ${this.tag || '<Null Tag>'}`,
      `  System Id: ${this.system ?? '0000.0000.0000'}.00  IS-Type: ${this.isType === 'level-2-only' ? 'level-2' : this.isType}`,
      '  Manual area address(es):', ...this.areas.map((a) => `        ${a}`),
      '  Routing for area address(es):', ...this.areas.map((a) => `        ${a}`),
      '  Interfaces supported by IS-IS:', ...on.map((i) => `        ${i.name} - ${[...(i.isis?.ip === this.tag ? ['IP'] : []), ...(i.isis?.ipv6 === this.tag ? ['IPv6'] : [])].join(' - ')}`),
      `  Redistribute:\n    static (on by default)`,
      `  Distance for L2 CLNS routes: 110`,
      `  RRR level: none`,
      `  Generate narrow metrics: ${this.style === 'wide' ? 'none' : levelsText(this.levels)}`,
      `  Accept narrow metrics:   ${this.style === 'wide' ? 'none' : levelsText(this.levels)}`,
      `  Generate wide metrics:   ${this.style === 'narrow' ? 'none' : levelsText(this.levels)}`,
      `  Accept wide metrics:     ${this.style === 'narrow' ? 'none' : levelsText(this.levels)}`,
    ].join('\n');
  }

  /** The IS-IS part of `show clns interface`. */
  showInterface(i: Interface): string[] {
    const levels = this.levelsOn(i);
    const out = [`  Routing Protocol: IS-IS${this.tag ? ` (${this.tag})` : ''}`, `    Circuit Type: ${i.isis?.circuit ?? 'level-1-2'}`, `    Interface number 0x${(this.circuit(i) - 1).toString(16)}, local circuit ID 0x${this.circuit(i).toString(16)}`];
    if (this.passive.has(i)) return [...out, '    Passive interface'];
    for (const l of levels) {
      out.push(`    Level-${l} Metric: ${this.metricOf(i, l)}, ${this.p2p(i) ? '' : `Priority: ${this.priorityOf(i, l)}, `}Circuit ID: ${this.shown(this.p2p(i) ? `${this.system}.00` : this.lanId(i, l))}`);
      if (!this.p2p(i)) out.push(`    DR ID: ${this.neighborsOn(i, l).length ? this.shown(this.lanId(i, l)) : '0000.0000.0000.00'}`);
      out.push(`    Number of active level-${l} adjacencies: ${this.neighborsOn(i, l).length}`);
    }
    return [...out, `    Next IS-IS ${this.p2p(i) ? '' : 'LAN '}Hello in ${10 - (Math.floor(this.host.clock / 1000) % 10)} seconds`];
  }

  showProtocols(): string[] {
    const sources = new Map<string, string>();
    for (const r of this.routes) if (r.nextHop) sources.set(r.nextHop, age(this.host.clock - (r.learnedAt ?? 0)));
    return [
      `Routing Protocol is "isis${this.tag ? ` ${this.tag}` : ''}"`,
      '  Outgoing update filter list for all interfaces is not set',
      '  Incoming update filter list for all interfaces is not set',
      `  Redistributing: isis${this.tag ? ` ${this.tag}` : ''}${[...this.ip.redistribute.values()].map((r) => `, ${r.protocol}${r.id ? ` ${r.id}` : ''}`).join('')}`,
      '  Address Summarization:', ...(this.ip.summaries.length ? this.ip.summaries.map((s) => `    ${s.network}/${prefixToMask(s.prefix)} into ${levelsText(s.levels)}`) : ['    None']),
      `  Maximum path: ${this.maximumPaths}`,
      '  Routing for Networks:', ...this.host.interfaces.filter((i) => i.isis?.ip === this.tag).map((i) => `    ${i.name}`),
      ...(this.host.interfaces.some((i) => this.passive.has(i)) ? ['  Passive Interface(s):', ...this.host.interfaces.filter((i) => this.passive.has(i)).map((i) => `    ${i.name}`)] : []),
      '  Routing Information Sources:', '    Gateway         Distance      Last Update', ...[...sources].map(([gw, at]) => `    ${gw.padEnd(16)}${String(this.ip.distance).padEnd(14)}${at}`),
      `  Distance: (default is ${ISIS_AD})`, '',
    ];
  }

  showSpfLog(): string {
    return ['', this.title, ...this.levels.map((l) => `   Level ${l} SPF runs: ${this.spfRuns[l]}, nodes: ${this.nodes[l].size}`)].join('\n');
  }
}

const macOf = (level: IsisLevel): MacAddress => (level === 1 ? ISIS_L1_MAC : ISIS_L2_MAC);
const levelsText = (l: readonly IsisLevel[]) => (l.length === 2 ? 'level-1-2' : `level-${l[0]}`);

/** Stands in for the Fletcher checksum: any change in the LSP changes it. */
function checksum(l: IsisLsp): string {
  let h = 7;
  for (const c of JSON.stringify({ ...l, lifetime: 0 })) h = (h * 31 + c.charCodeAt(0)) & 0xffff;
  return h.toString(16).padStart(4, '0').toUpperCase();
}
