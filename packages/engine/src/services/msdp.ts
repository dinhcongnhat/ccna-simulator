import { compareIp, type Ipv4Address } from '../core/addressing';
import type { MsdpMessage } from '../core/frames';
import type { Tcb } from '../core/tcp';
import type { Interface } from '../devices/device';
import type { MrouteEntry } from './multicast';

/**
 * MSDP: rendezvous points tell each other which sources they know (RFC 3618). A router whose hosts want a group
 * then joins the tree of a source in another domain, or behind another RP with the same address (Anycast RP).
 */

export const MSDP_PORT = 639;
const HOLD_ROUNDS = 4;
/** How long a source that nobody repeats is remembered. */
export const SA_MS = 390_000;

export interface MsdpPeer {
  address: Ipv4Address;
  /** `connect-source <interface>`. */
  source?: string;
  remoteAs?: number;
  description?: string;
  shutdown?: boolean;
  /** `sa-filter in|out <peer> [list <acl>]`: without a list nothing passes. */
  filterIn?: { list?: string };
  filterOut?: { list?: string };
  /** `sa-limit`. */
  limit?: number;
  password?: string;
  state: 'Down' | 'Connect' | 'Listen' | 'Up' | 'Shutdown' | 'Inactive';
  tcb?: Tcb;
  tries: number;
  heard: number;
  since: number;
  resets: number;
  sent: number;
  received: number;
  /** SA messages from it that did not come the right way. */
  rpfFailed: number;
}

export interface SaEntry {
  source: Ipv4Address;
  group: Ipv4Address;
  rp: Ipv4Address;
  peer: Ipv4Address;
  since: number;
  last: number;
}

export interface MsdpHost {
  now(): number;
  log(line: string): void;
  debug(line: string): void;
  findIface(name: string): Interface | undefined;
  /** The address we speak from towards a peer. */
  sourceFor(peer: Ipv4Address): Ipv4Address | undefined;
  owns(ip: Ipv4Address): boolean;
  /** The router to go through towards an address, and the BGP neighbor that told us of it. */
  towards(ip: Ipv4Address): { nextHop?: Ipv4Address; advertiser?: Ipv4Address; origin?: number } | undefined;
  permits(list: string, source: Ipv4Address, group: Ipv4Address): boolean;
  /** Our own sources: known to us as their rendezvous point. */
  local(): MrouteEntry[];
  /** The rendezvous point address we have for a group. */
  rp(group: Ipv4Address): Ipv4Address | undefined;
  /** Something was learned or forgotten: joins may have to change. */
  changed(): void;
  open(local: Ipv4Address, remote: Ipv4Address): Tcb;
  retry(t: Tcb): void;
  send(t: Tcb, m: MsdpMessage): void;
  close(t: Tcb): void;
}

const keyOf = (source: Ipv4Address, group: Ipv4Address, rp: Ipv4Address) => `${source}|${group}|${rp}`;

export class Msdp {
  readonly peers = new Map<Ipv4Address, MsdpPeer>();
  /** `mesh-group <name> <peer>`. */
  readonly meshes = new Map<string, Set<Ipv4Address>>();
  /** `originator-id <interface>`. */
  originator?: string;
  /** `redistribute [list <acl>]`: which of our sources are told; without a list, none. */
  redistribute?: { list?: string };
  /** `default-peer <peer> [prefix-list <list>]`. */
  readonly defaults: { peer: Ipv4Address; list?: string }[] = [];
  /** `cache-rejected-sa <n>` is only remembered. */
  readonly cache = new Map<string, SaEntry>();
  private round = 0;

  constructor(private readonly host: MsdpHost) {}

  get active(): boolean {
    return this.peers.size > 0;
  }

  peer(address: Ipv4Address): MsdpPeer {
    let p = this.peers.get(address);
    if (!p) this.peers.set(address, (p = { address, state: 'Inactive', tries: 0, heard: 0, since: this.host.now(), resets: 0, sent: 0, received: 0, rpfFailed: 0 }));
    return p;
  }

  remove(address: Ipv4Address): void {
    const p = this.peers.get(address);
    if (!p) return;
    this.down(p, 'peer removed', 'Inactive');
    this.peers.delete(address);
    for (const m of this.meshes.values()) m.delete(address);
    this.forget((e) => e.peer === address);
  }

  forget(which: (e: SaEntry) => boolean): void {
    let gone = false;
    for (const [k, e] of this.cache) if (which(e)) gone = this.cache.delete(k) || gone;
    if (gone) this.host.changed();
  }

  /** The sources of a group that other rendezvous points tell of. */
  sourcesOf(group: Ipv4Address): Ipv4Address[] {
    return [...new Set([...this.cache.values()].flatMap((e) => (e.group === group ? [e.source] : [])))];
  }

  meshOf(address: Ipv4Address): string | undefined {
    return [...this.meshes].find(([, m]) => m.has(address))?.[0];
  }

  private own(p: MsdpPeer): Ipv4Address | undefined {
    const i = p.source === undefined ? undefined : this.host.findIface(p.source);
    return p.source === undefined ? this.host.sourceFor(p.address) : i?.isUp ? i.ip?.address : undefined;
  }

  // ---------------------------------------------------------------- the session

  private down(p: MsdpPeer, why: string, state: MsdpPeer['state'] = 'Down'): void {
    if (p.state === 'Up') {
      this.host.log(`%MSDP-5-PEER_UPDOWN: Session to peer ${p.address} going down`);
      this.host.debug(`MSDP(0): ${p.address}: closed, ${why}`);
      p.resets++;
      p.since = this.host.now();
    }
    if (p.tcb) this.host.close(p.tcb);
    Object.assign(p, { state, tcb: undefined, tries: 0 });
  }

  accepts(from: Ipv4Address): boolean {
    const p = this.peers.get(from);
    return p !== undefined && !p.shutdown;
  }

  connected(t: Tcb): void {
    const p = this.peers.get(t.remote);
    if (!p || p.shutdown || p.state === 'Up') return;
    if (this.own(p) !== t.local) return void this.host.close(t);
    if (p.tcb && p.tcb !== t) this.host.close(p.tcb);
    Object.assign(p, { tcb: t, state: 'Up', since: this.host.now(), heard: this.round, tries: 0 });
    this.host.log(`%MSDP-5-PEER_UPDOWN: Session to peer ${p.address} going up`);
    this.tell(p);
  }

  disconnected(t: Tcb): void {
    const p = this.peers.get(t.remote);
    if (p?.tcb !== t) return;
    p.tcb = undefined;
    this.down(p, 'the peer closed the connection');
  }

  private say(p: MsdpPeer, m: MsdpMessage): void {
    if (p.state !== 'Up' || !p.tcb) return;
    p.sent++;
    this.host.send(p.tcb, m);
  }

  tick(): void {
    this.round++;
    for (const p of this.peers.values()) {
      if (p.shutdown) {
        this.down(p, 'shut down', 'Shutdown');
        continue;
      }
      const own = this.own(p);
      if (!own) {
        this.down(p, 'no source address', 'Inactive');
        continue;
      }
      if (p.state === 'Up') {
        if (p.tcb && p.tcb.local !== own) this.down(p, 'the source address changed');
        else if (this.round - p.heard > HOLD_ROUNDS) this.down(p, 'nothing heard');
        else this.tell(p);
        continue;
      }
      // The end with the higher address waits for the other.
      if (compareIp(own, p.address) > 0) {
        p.state = 'Listen';
        continue;
      }
      p.state = 'Connect';
      if (!p.tcb) p.tcb = this.host.open(own, p.address);
      else if (p.tcb.state === 'SYN_SENT' && p.tries < 6) this.host.retry(p.tcb);
      else if (p.tries >= 6) this.down(p, 'no answer');
      p.tries++;
    }
    for (const [k, e] of this.cache) {
      if (this.host.now() - e.last < SA_MS) continue;
      this.cache.delete(k);
      this.host.changed();
    }
  }

  // ---------------------------------------------------------------- sources

  /** Our address in SA messages. */
  originId(group: Ipv4Address): Ipv4Address | undefined {
    const i = this.originator === undefined ? undefined : this.host.findIface(this.originator);
    return i?.ip?.address ?? this.host.rp(group);
  }

  private lets(filter: { list?: string } | undefined, source: Ipv4Address, group: Ipv4Address): boolean {
    return filter === undefined || (filter.list !== undefined && this.host.permits(filter.list, source, group));
  }

  /** Our own sources go to every peer again each round, and serve as the keepalive. */
  private tell(p: MsdpPeer): void {
    const byRp = new Map<Ipv4Address, { source: Ipv4Address; group: Ipv4Address }[]>();
    for (const e of this.host.local()) {
      const rp = this.originId(e.group);
      if (!rp || !this.lets(this.redistribute, e.source!, e.group) || !this.lets(p.filterOut, e.source!, e.group)) continue;
      byRp.set(rp, [...(byRp.get(rp) ?? []), { source: e.source!, group: e.group }]);
    }
    if (!byRp.size) return this.say(p, { type: 'keepalive' });
    for (const [rp, sources] of byRp) this.say(p, { type: 'sa', rp, sources });
  }

  /** A new source of ours is told at once. */
  announce(): void {
    for (const p of this.peers.values()) if (p.state === 'Up') this.tell(p);
  }

  /** RFC 3618, 10.1.3: whether news about this rendezvous point may come from this peer. */
  rightWay(p: MsdpPeer, rp: Ipv4Address): boolean {
    if (p.address === rp || this.meshOf(p.address) !== undefined || this.peers.size === 1) return true;
    const byDefault = this.defaults.find((d) => this.peers.get(d.peer)?.state === 'Up' && (d.list === undefined || this.host.permits(d.list, rp, rp)));
    if (byDefault) return byDefault.peer === p.address;
    const way = this.host.towards(rp);
    if (!way) return false;
    if (way.nextHop === p.address || way.advertiser === p.address) return true;
    // The peer in the AS next on the way to the rendezvous point, when it says which AS it is in.
    return p.remoteAs !== undefined && way.origin === p.remoteAs;
  }

  receive(t: Tcb, m: MsdpMessage): void {
    const p = this.peers.get(t.remote);
    if (!p || p.shutdown) return;
    if (p.state !== 'Up') this.connected(t);
    p.heard = this.round;
    p.received++;
    if (m.type !== 'sa' || this.host.owns(m.rp)) return;
    if (!this.rightWay(p, m.rp)) {
      p.rpfFailed += m.sources.length;
      return this.host.debug(`MSDP(0): ${p.address}: RPF failure for RP ${m.rp}, SA dropped`);
    }
    const kept = m.sources.filter((x) => this.lets(p.filterIn, x.source, x.group));
    const now = this.host.now();
    const fresh: typeof kept = [];
    for (const x of kept) {
      const key = keyOf(x.source, x.group, m.rp);
      const known = this.cache.get(key);
      if (!known && p.limit !== undefined && [...this.cache.values()].filter((e) => e.peer === p.address).length >= p.limit) {
        this.host.log(`%MSDP-4-SA_LIMIT: SA from peer ${p.address}, RP ${m.rp} for (${x.source}, ${x.group}) exceeded sa-limit of ${p.limit}`);
        continue;
      }
      if (known) known.last = now;
      else {
        this.cache.set(key, { ...x, rp: m.rp, peer: p.address, since: now, last: now });
        fresh.push(x);
        this.host.debug(`MSDP(0): ${p.address}: SA for (${x.source}, ${x.group}), RP ${m.rp}`);
      }
    }
    const mesh = this.meshOf(p.address);
    for (const o of this.peers.values()) {
      if (o === p || o.state !== 'Up' || o.address === m.rp || (mesh !== undefined && this.meshOf(o.address) === mesh)) continue;
      const sources = kept.filter((x) => this.cache.has(keyOf(x.source, x.group, m.rp)) && this.lets(o.filterOut, x.source, x.group));
      if (sources.length) this.say(o, { type: 'sa', rp: m.rp, sources });
    }
    if (fresh.length) this.host.changed();
  }
}
