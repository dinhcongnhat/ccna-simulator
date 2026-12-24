import type { Ipv4Address } from '../core/addressing';
import type { IgmpMessage, IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { ALL_HOSTS, isGroup, isLinkGroup } from '../services/igmp';

/**
 * IGMP snooping: the switch reads what hosts and routers say about groups, and sends a stream only
 * to the ports that asked for it, and to the routers.
 */

/** How long a port stays in a group, or counts as a router's, without hearing about it. */
export const SNOOP_AGE_MS = 260_000;

export interface SnoopedGroup {
  ports: Map<Interface, { last: number; version: number }>;
  statics: Set<Interface>;
}

export interface SnoopingEnv {
  now(): number;
  vlans(): Iterable<number>;
  /** Our address in a VLAN, for the querier. */
  address(vlan: number): Ipv4Address | undefined;
  /** Sends a query from the switch itself into a VLAN. */
  query(vlan: number, p: IpPacket): void;
}

export class IgmpSnooping {
  enabled: boolean;
  readonly off = new Set<number>();
  /** `ip igmp snooping querier`. */
  querier = false;
  /** `ip igmp snooping vlan <n> querier`. */
  readonly querierIn = new Set<number>();
  /** `vlan|group`. */
  readonly groups = new Map<string, SnoopedGroup>();
  /** Per VLAN: ports a multicast router is behind, and when it was last heard. `Infinity`: configured. */
  readonly routers = new Map<number, Map<Interface, { last: number; how: 'pim' | 'igmp' | 'static' }>>();
  /** The querier heard in each VLAN. */
  readonly heard = new Map<number, { ip: Ipv4Address; port?: Interface; last: number; version: number }>();

  /** With `six`, MLD snooping: the same for IPv6, and off until it is asked for. */
  constructor(private readonly env: SnoopingEnv, private readonly six = false) {
    this.enabled = !six;
  }

  on(vlan: number): boolean {
    return this.enabled && !this.off.has(vlan);
  }

  group(vlan: number, group: Ipv4Address): SnoopedGroup {
    const key = `${vlan}|${group}`;
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = { ports: new Map(), statics: new Set() }));
    return g;
  }

  /** The entries of a VLAN, or of all of them, that still have ports. */
  list(only?: number): { vlan: number; group: Ipv4Address; entry: SnoopedGroup }[] {
    this.age();
    return [...this.groups].map(([k, entry]) => ({ vlan: Number(k.split('|')[0]), group: k.split('|')[1]!, entry })).filter((x) => only === undefined || x.vlan === only);
  }

  routerPorts(vlan: number): Interface[] {
    return [...(this.routers.get(vlan) ?? [])].filter(([i, r]) => i.isUp && this.env.now() - r.last < SNOOP_AGE_MS).map(([i]) => i);
  }

  addRouter(vlan: number, port: Interface, how: 'pim' | 'igmp' | 'static'): void {
    let ports = this.routers.get(vlan);
    if (!ports) this.routers.set(vlan, (ports = new Map()));
    if (ports.get(port)?.how === 'static') return;
    ports.set(port, { last: how === 'static' ? Infinity : this.env.now(), how: how === 'igmp' && ports.get(port)?.how === 'pim' ? 'pim' : how });
  }

  /** Whether somebody asks the hosts of a VLAN what they want. */
  private querying(vlan: number): boolean {
    const q = this.heard.get(vlan);
    return !!q && this.env.now() - q.last < SNOOP_AGE_MS && (!!q.port || this.querier || this.querierIn.size > 0);
  }

  private age(): void {
    const now = this.env.now();
    for (const [key, g] of this.groups) {
      for (const [port, m] of g.ports) if (!port.isUp || now - m.last >= SNOOP_AGE_MS) g.ports.delete(port);
      if (!g.ports.size && !g.statics.size) this.groups.delete(key);
    }
  }

  /**
   * Reads a packet to a group that came in by `port` (or from the switch itself). Returns the ports it
   * goes to, or undefined to flood it.
   */
  steer(vlan: number, port: Interface | undefined, p: IpPacket): Set<Interface> | undefined {
    if (!this.on(vlan) || !isGroup(p.dst)) return undefined;
    if (p.kind === 'pim') {
      if (port && p.pim.type === 'hello') this.addRouter(vlan, port, 'pim');
      return isLinkGroup(p.dst) ? undefined : this.members(vlan, p.dst);
    }
    if (p.kind === 'igmp') return this.igmp(vlan, port, p.igmp, p.src);
    return isLinkGroup(p.dst) ? undefined : this.members(vlan, p.dst);
  }

  /** Undefined floods: nobody asked for the group, and there is neither a router nor a querier that could know who wants it. */
  private members(vlan: number, group: Ipv4Address): Set<Interface> | undefined {
    this.age();
    const g = this.groups.get(`${vlan}|${group}`);
    if (!g && !this.routerPorts(vlan).length && !this.querying(vlan)) return undefined;
    return new Set([...(g ? [...g.ports.keys(), ...g.statics] : []), ...this.routerPorts(vlan)]);
  }

  private igmp(vlan: number, port: Interface | undefined, m: IgmpMessage, from: Ipv4Address): Set<Interface> | undefined {
    const now = this.env.now();
    if (m.type === 'query') {
      if (port) {
        this.addRouter(vlan, port, 'igmp');
        this.heard.set(vlan, { ip: from, port, last: now, version: m.version });
      }
      return undefined;
    }
    // Reports go to routers only, so that hosts do not hear each other.
    if (port) {
      const records = m.type === 'leave' ? [{ group: m.group, mode: 'include' as const, sources: [] }] : m.records;
      for (const r of records) {
        if (isLinkGroup(r.group)) continue;
        if (r.mode === 'include' && !r.sources.length) this.groups.get(`${vlan}|${r.group}`)?.ports.delete(port);
        else this.group(vlan, r.group).ports.set(port, { last: now, version: m.version });
      }
      this.age();
    }
    return new Set(this.routerPorts(vlan));
  }

  tick(): void {
    if (!this.enabled || (!this.querier && !this.querierIn.size)) return;
    for (const vlan of this.env.vlans()) {
      if (!this.querier && !this.querierIn.has(vlan)) continue;
      const [own, other] = [this.env.address(vlan), this.heard.get(vlan)];
      if (!own || !this.on(vlan) || (other?.port && this.env.now() - other.last < SNOOP_AGE_MS)) continue;
      this.heard.set(vlan, { ip: own, last: this.env.now(), version: 2 });
      this.env.query(vlan, { kind: 'igmp', src: own, dst: this.six ? 'ff02::1' : ALL_HOSTS, ttl: 1, igmp: { type: 'query', version: 2, maxResp: 10 } });
    }
  }

  /** Running-config lines. */
  config(): string[] {
    const word = this.six ? 'ipv6 mld snooping' : 'ip igmp snooping';
    return [
      ...(this.enabled === !this.six ? [] : [this.six ? word : `no ${word}`]),
      ...[...this.off].sort((a, b) => a - b).map((v) => `no ${word} vlan ${v}`),
      ...(this.querier ? [`${word} querier`] : []),
      ...[...this.querierIn].sort((a, b) => a - b).map((v) => `${word} vlan ${v} querier`),
      ...[...this.routers].flatMap(([v, ports]) => [...ports].filter(([, r]) => r.how === 'static').map(([i]) => `${word} vlan ${v} mrouter interface ${i.name}`)),
      ...[...this.groups].flatMap(([k, g]) => [...g.statics].map((i) => `${word} vlan ${k.split('|')[0]} static ${this.six ? k.split('|')[1]!.toUpperCase() : k.split('|')[1]} interface ${i.name}`)),
    ];
  }
}
