import { compareIp, ipToInt, type Ipv4Address } from '../core/addressing';
import type { IpPacket, LdpMessage, MplsLabel } from '../core/frames';
import type { Tcb } from '../core/tcp';
import { shortName, type Interface } from '../devices/device';
import type { Resolved, Route } from '../devices/ip-device';
import { age, byPrefix, prefixKey } from '../routing/policy';

/**
 * MPLS: labels for the routes of the global table, told to the neighbors with LDP, and the label
 * switching itself. Labels of VPN routes come from BGP and sit below the LDP label.
 */

export const LDP_PORT = 646;
export const LDP_GROUP = '224.0.0.2';
/** "Take the label off before you send it to me": the last hop but one pops. */
export const IMPLICIT_NULL = 3;
const FIRST_LABEL = 16;
/** Rounds without a hello before a neighbor is given up. */
const HOLD_ROUNDS = 4;

/** Hellos in a row that must miss a mapping before all of them are said again. */
const LOST_AFTER = 2;
/** And how often: whatever keeps them from getting through (an access list) does not go away by itself. */
const REPEATS = 3;

export interface LdpPeer {
  id: Ipv4Address;
  transport: Ipv4Address;
  /** Interfaces it says hello on, with the round and its address there. */
  heard: Map<Interface, { round: number; from: Ipv4Address }>;
  tcb?: Tcb;
  state: 'Nonexistent' | 'Opensent' | 'Operational';
  since: number;
  tries: number;
  /** What it told us: its labels by prefix, and all of its addresses. */
  labels: Map<string, number>;
  addresses: Set<Ipv4Address>;
  /** What we told it. */
  told: Map<string, number>;
  toldAddresses: string;
  /** Mappings of this session: said, heard, and for how many hellos it has been missing some of ours. */
  said: number;
  got: number;
  behind: number;
  repeats: number;
  sent: number;
  received: number;
}

export interface MplsHost {
  readonly interfaces: Interface[];
  now(): number;
  log(line: string): void;
  table(): Route[];
  lookup(ip: Ipv4Address): Resolved | undefined;
  owns(ip: Ipv4Address): boolean;
  findIface(name: string): Interface | undefined;
  hello(i: Interface, m: LdpMessage): void;
  open(local: Ipv4Address, remote: Ipv4Address): Tcb;
  retry(t: Tcb): void;
  send(t: Tcb, m: LdpMessage): void;
  close(t: Tcb): void;
}

export class Mpls {
  /** `no mpls ip` turns label switching off for the whole router. */
  enabled = true;
  /** `mpls ldp router-id <interface>`. */
  routerIdFrom?: string;
  readonly peers = new Map<Ipv4Address, LdpPeer>();
  private readonly labels = new Map<string, number>();
  private next = FIRST_LABEL;
  private round = 0;
  /** The router ID of the last hellos: sessions do not outlive it. */
  private spokeAs?: Ipv4Address;
  /** Bytes switched, by local label. */
  readonly counters = new Map<number, number>();
  changed = false;

  constructor(private readonly host: MplsHost) {}

  /** Interfaces with `mpls ip`. */
  get links(): Interface[] {
    return this.enabled ? this.host.interfaces.filter((i) => i.mpls && i.ip && i.isUp) : [];
  }

  get active(): boolean {
    return this.enabled && this.host.interfaces.some((i) => i.mpls);
  }

  get routerId(): Ipv4Address {
    const named = this.routerIdFrom ? this.host.findIface(this.routerIdFrom) : undefined;
    if (named?.ip && named.isUp) return named.ip.address;
    const up = this.host.interfaces.filter((i) => i.ip && i.isUp);
    const loops = up.filter((i) => i.kind === 'loopback');
    return (loops.length ? loops : up).map((i) => i.ip!.address).sort((a, b) => ipToInt(b) - ipToInt(a))[0] ?? '0.0.0.0';
  }

  /** A label of our own for something: a prefix, or a route in a VRF. The same one for as long as we run. */
  labelFor(key: string): number {
    let l = this.labels.get(key);
    if (l === undefined) this.labels.set(key, (l = this.next++));
    return l;
  }

  /** What stands behind one of our labels. */
  keyOf(label: number): string | undefined {
    return [...this.labels].find(([, l]) => l === label)?.[0];
  }

  /** The routes that get a label: everything in the global table that BGP did not bring. */
  private fecs(): Route[] {
    const seen = new Map<string, Route>();
    for (const r of this.host.table()) if (r.code !== 'B' && r.code !== 'L' && r.prefix > 0 && !r.discard && !seen.has(prefixKey(r))) seen.set(prefixKey(r), r);
    return [...seen.values()].sort(byPrefix);
  }

  /** The label we ask others to use for a prefix. */
  private localLabel(r: Route): number {
    return r.code === 'C' ? IMPLICIT_NULL : this.labelFor(prefixKey(r));
  }

  // ---------------------------------------------------------------- LDP

  tick(): void {
    this.round++;
    if (!this.active) {
      for (const p of [...this.peers.values()]) this.drop(p, 'Received TCP close');
      return;
    }
    const id = this.routerId;
    const transport = id;
    if (this.spokeAs !== undefined && this.spokeAs !== id) for (const p of [...this.peers.values()]) this.drop(p, 'LDP Router ID changed');
    this.spokeAs = id;
    const got = Object.fromEntries([...this.peers.values()].filter((p) => p.state === 'Operational').map((p) => [p.id, p.got]));
    for (const i of this.links) this.host.hello(i, { type: 'hello', id, transport, ...(Object.keys(got).length ? { got } : {}) });
    for (const p of [...this.peers.values()]) {
      for (const [i, h] of p.heard) if (this.round - h.round > HOLD_ROUNDS || !i.isUp || !i.mpls) p.heard.delete(i);
      if (!p.heard.size) {
        this.drop(p, 'Discovery Hello Hold Timer expired');
        this.peers.delete(p.id);
        continue;
      }
      if (p.state === 'Operational') continue;
      // The end with the higher address opens the session, to the other's transport address.
      if (compareIp(transport, p.transport) < 0) continue;
      if (!this.host.lookup(p.transport)) continue;
      p.tries++;
      if (!p.tcb) p.tcb = this.host.open(transport, p.transport);
      else if (p.tcb.state === 'SYN_SENT') this.host.retry(p.tcb);
      else if (p.tries > 6) this.release(p);
    }
  }

  private release(p: LdpPeer): void {
    if (p.tcb) this.host.close(p.tcb);
    p.tcb = undefined;
    p.tries = 0;
  }

  private drop(p: LdpPeer, why: string): void {
    if (p.state === 'Operational') this.host.log(`%LDP-5-NBRCHG: LDP Neighbor ${p.id}:0 (1) is DOWN (${why})`);
    this.release(p);
    Object.assign(p, { state: 'Nonexistent', labels: new Map(), addresses: new Set(), told: new Map(), toldAddresses: '', said: 0, got: 0, behind: 0, repeats: 0 });
    this.changed = true;
  }

  heardHello(i: Interface, from: Ipv4Address, m: LdpMessage): void {
    if (m.type !== 'hello' || !this.enabled || !i.mpls || m.id === this.routerId) return;
    let p = this.peers.get(m.id);
    if (!p) this.peers.set(m.id, (p = { id: m.id, transport: m.transport, heard: new Map(), state: 'Nonexistent', since: 0, tries: 0, labels: new Map(), addresses: new Set(), told: new Map(), toldAddresses: '', said: 0, got: 0, behind: 0, repeats: 0, sent: 0, received: 0 }));
    if (!p.heard.has(i)) this.changed = true;
    p.heard.set(i, { round: this.round, from });
    p.transport = m.transport;
    const got = m.got?.[this.routerId];
    if (p.state !== 'Operational' || got === undefined || got >= p.said) {
      p.behind = 0;
      if (got !== undefined) p.repeats = 0;
    } else if (p.repeats < REPEATS) {
      // It misses a mapping: the segment was lost on the way, and the simulated TCP does not repeat data.
      p.behind++;
      this.changed = true;
    }
  }

  /** Whether a connection from this address is an LDP neighbor's. */
  accepts(from: Ipv4Address): boolean {
    return this.enabled && [...this.peers.values()].some((p) => p.transport === from);
  }

  private say(p: LdpPeer, m: LdpMessage): void {
    if (!p.tcb) return;
    p.sent++;
    this.host.send(p.tcb, m);
  }

  connected(t: Tcb): void {
    const p = [...this.peers.values()].find((x) => x.transport === t.remote);
    if (!p || p.state === 'Operational') return;
    if (p.tcb && p.tcb !== t) this.host.close(p.tcb);
    p.tcb = t;
    p.state = 'Opensent';
    this.say(p, { type: 'init', id: this.routerId });
  }

  disconnected(t: Tcb): void {
    const p = [...this.peers.values()].find((x) => x.tcb === t);
    if (!p) return;
    p.tcb = undefined;
    this.drop(p, 'TCP connection closed by peer');
  }

  receive(t: Tcb, m: LdpMessage): void {
    let p = [...this.peers.values()].find((x) => x.tcb === t);
    if (!p) {
      this.connected(t);
      p = [...this.peers.values()].find((x) => x.tcb === t);
    }
    if (!p) return;
    p.received++;
    if (m.type === 'init') {
      p.state = 'Operational';
      p.got = 0;
      p.since = this.host.now();
      p.tries = 0;
      this.host.log(`%LDP-5-NBRCHG: LDP Neighbor ${p.id}:0 (1) is UP`);
    } else if (m.type === 'mapping') {
      p.got = m.all ? 1 : p.got + 1;
      if (m.all) p.labels.clear();
      for (const w of m.withdrawn) p.labels.delete(prefixKey(w));
      for (const x of m.labels) p.labels.set(prefixKey(x), x.label);
      if (m.addresses) p.addresses = new Set(m.addresses);
    }
    this.changed = true;
  }

  settle(): boolean {
    const was = this.changed;
    this.changed = false;
    const up = [...this.peers.values()].filter((p) => p.state === 'Operational');
    if (!up.length) return was;
    const want = new Map(this.fecs().map((r) => [prefixKey(r), { network: r.network, prefix: r.prefix, label: this.localLabel(r) }]));
    const addresses = this.host.interfaces.filter((i) => i.ip && i.isUp).map((i) => i.ip!.address);
    let sent = false;
    for (const p of up) {
      const all = p.behind >= LOST_AFTER;
      if (all) Object.assign(p, { told: new Map(), toldAddresses: '', said: 0, behind: 0, repeats: p.repeats + 1 });
      const labels = [...want].filter(([k, v]) => p.told.get(k) !== v.label).map(([, v]) => v);
      const withdrawn = [...p.told.keys()].filter((k) => !want.has(k)).map((k) => ({ network: k.split('/')[0]!, prefix: Number(k.split('/')[1]) }));
      const moved = p.toldAddresses !== addresses.join();
      if (!labels.length && !withdrawn.length && !moved) continue;
      p.told = new Map([...want].map(([k, v]) => [k, v.label]));
      p.toldAddresses = addresses.join();
      p.said++;
      this.say(p, { type: 'mapping', ...(all ? { all } : {}), labels, withdrawn, ...(moved ? { addresses } : {}) });
      sent = true;
    }
    return was || sent;
  }

  // ---------------------------------------------------------------- label switching

  /** The neighbor a next hop address belongs to. */
  private peerAt(i: Interface, nextHop: Ipv4Address): LdpPeer | undefined {
    return [...this.peers.values()].find((p) => p.state === 'Operational' && p.heard.has(i) && (p.addresses.has(nextHop) || p.heard.get(i)!.from === nextHop));
  }

  /** What to put on a packet for a route: a label, 3 for none, undefined when the next hop gave us none. */
  outgoing(path: Resolved): number | undefined {
    // Recursive routes (BGP) travel on the label of their next hop.
    if (!this.enabled || !path.iface.mpls || path.route.code === 'C' || path.route.code === 'L') return undefined;
    const r = path.route.iface ? path.route : (path.route.nextHop && this.host.lookup(path.route.nextHop)?.route) || path.route;
    return this.peerAt(path.iface, path.arpTarget)?.labels.get(prefixKey(r));
  }

  /** The labels for one of our own or a forwarded IP packet. */
  impose(path: Resolved, ttl: number, below: MplsLabel[] = []): MplsLabel[] | undefined {
    const top = this.outgoing(path);
    if (top === undefined) return below.length ? undefined : [];
    return [...(top === IMPLICIT_NULL ? [] : [{ label: top, ttl }]), ...below];
  }

  /** The route behind an incoming LDP label. */
  routeOf(label: number): Resolved | undefined {
    const key = this.keyOf(label);
    if (!key || !/^[\d.]+\/\d+$/.test(key)) return undefined;
    const r = this.host.table().find((x) => prefixKey(x) === key);
    if (!r) return undefined;
    const via = this.host.lookup(r.network);
    return via && { ...via, route: r };
  }

  count(label: number, bytes: number): void {
    this.counters.set(label, (this.counters.get(label) ?? 0) + bytes);
  }

  // ---------------------------------------------------------------- show

  showInterfaces(): string {
    return ['Interface              IP            Tunnel   BGP Static Operational', ...this.host.interfaces.filter((i) => i.mpls).map((i) => `${i.name.padEnd(23)}Yes (ldp)     No       No  No     ${this.enabled && i.isUp ? 'Yes' : 'No'}`)].join('\n');
  }

  showNeighbors(): string {
    const t = this.host.now();
    return [...this.peers.values()].filter((p) => p.state === 'Operational').map((p) => [
      `    Peer LDP Ident: ${p.id}:0; Local LDP Ident ${this.routerId}:0`,
      `        TCP connection: ${p.tcb!.remote}.${p.tcb!.remotePort} - ${p.tcb!.local}.${p.tcb!.localPort}`,
      `        State: Oper; Msgs sent/rcvd: ${p.sent}/${p.received}; Downstream`,
      `        Up time: ${age(t - p.since)}`,
      '        LDP discovery sources:',
      ...[...p.heard].map(([i, h]) => `          ${i.name}, Src IP addr: ${h.from}`),
      '        Addresses bound to peer LDP Ident:',
      ...rows([...p.addresses], 4).map((r) => `          ${r.map((a) => a.padEnd(16)).join('').trimEnd()}`),
    ].join('\n')).join('\n');
  }

  showDiscovery(): string {
    return [` Local LDP Identifier:`, `    ${this.routerId}:0`, '    Discovery Sources:', '    Interfaces:', ...this.links.flatMap((i) => {
      const from = [...this.peers.values()].filter((p) => p.heard.has(i));
      return [`        ${i.name} (ldp): xmit${from.length ? '/recv' : ''}`, ...from.map((p) => `            LDP Id: ${p.id}:0${this.host.lookup(p.transport) ? '' : '; no route'}`)];
    })].join('\n');
  }

  showBindings(): string {
    const up = [...this.peers.values()].filter((p) => p.state === 'Operational');
    const text = (l: number) => (l === IMPLICIT_NULL ? 'imp-null' : String(l));
    const mine = new Map(this.active ? this.fecs().map((r) => [prefixKey(r), r]) : []);
    const all = [...new Set([...mine.keys(), ...up.flatMap((p) => [...p.labels.keys()])])].map((k) => ({ key: k, network: k.split('/')[0]!, prefix: Number(k.split('/')[1]) })).sort(byPrefix);
    return all.flatMap(({ key }) => {
      const r = mine.get(key);
      return [`  lib entry: ${key}, rev 2`, ...(r ? [`        local binding:  label: ${text(this.localLabel(r))}`] : []), ...up.filter((p) => p.labels.has(key)).map((p) => `        remote binding: lsr: ${p.id}:0, label: ${text(p.labels.get(key)!)}`)];
    }).join('\n');
  }

  /** `show mpls forwarding-table`; `vpn` are the rows of routes in VRFs. */
  showForwarding(vpn: { label: number; name: string; iface?: Interface; nextHop?: string }[] = []): string {
    const out = ['Local      Outgoing   Prefix           Bytes Label   Outgoing   Next Hop    ', 'Label      Label      or Tunnel Id     Switched      interface              '];
    const row = (local: number, outgoing: string, name: string, i: Interface | undefined, hop: string) => `${String(local).padEnd(11)}${outgoing.padEnd(11)}${name.padEnd(17)}${name.length > 16 ? `\n${' '.repeat(39)}` : ''}${String(this.counters.get(local) ?? 0).padEnd(14)}${(i ? shortName(i.name) : '').padEnd(11)}${hop}`.trimEnd();
    if (this.active && !vpn.length) {
      for (const r of this.fecs()) {
        if (r.code === 'C') continue;
        const local = this.localLabel(r);
        const path = this.routeOf(local);
        if (!path) continue;
        const l = this.outgoing(path);
        out.push(row(local, l === undefined ? 'No Label' : l === IMPLICIT_NULL ? 'Pop Label' : String(l), prefixKey(r), path.iface, path.arpTarget));
      }
    }
    for (const v of vpn) out.push(row(v.label, 'No Label', `${v.name}[V]`, v.iface, v.nextHop ?? 'aggregate'));
    return out.join('\n');
  }
}

const rows = <T>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, k) => list.slice(k * n, k * n + n));

export const packetBytes = (p: IpPacket): number => ('bytes' in p && typeof p.bytes === 'number' ? p.bytes + 28 : 64);
