import { intToIp, ipToInt, type Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { portOf } from '../services/nat';
import { formatAddr, type AddrSpec, type PolicyStore } from './policy';

/** Where a translation sends the address: the interface's own address, or an object, host or range. */
export type NatTarget = AddrSpec | { k: 'egress' };

/**
 * One firewall NAT rule, `nat (real,mapped) ...`. Object NAT hangs off a network object; twice NAT
 * (`source static A B destination static C D`) can also look at the far end, which is how traffic
 * into a VPN is kept out of the Internet translation.
 */
export interface FwNatRule {
  real: string;
  mapped: string;
  kind: 'static' | 'dynamic';
  source: AddrSpec;
  to: NatTarget;
  /** As the real side sees the far end, and as it really is. */
  destination?: { mapped: AddrSpec; real: AddrSpec };
  /** Port forwarding: `service tcp <real> <mapped>`. */
  service?: { protocol: 'tcp' | 'udp'; real: number; mapped: number };
  /** The network object this rule belongs to (object NAT). */
  object?: string;
  translated: number;
  untranslated: number;
}

/** A dynamic translation in use. */
export interface Xlate {
  protocol: string;
  realIf: string;
  mappedIf: string;
  real: Ipv4Address;
  realPort?: number;
  mapped: Ipv4Address;
  mappedPort?: number;
  /** Port translation (many hosts on one address), or one address each. */
  pat: boolean;
  created: number;
  last: number;
}

export interface Translation {
  ip: Ipv4Address;
  port: number | undefined;
  rule: FwNatRule;
  xlate?: Xlate;
}

/** How long an unused port translation, and an unused address translation, is kept. */
export const PAT_IDLE_MS = 30_000;
export const XLATE_IDLE_MS = 3 * 3_600_000;
const MAX_XLATES = 10_000;

const onInterface = (name: string, i: Interface) => name === 'any' || name === i.nameif;

export class FwNat {
  /** Twice NAT, in the order typed. */
  readonly manual: FwNatRule[] = [];
  /** Object NAT, by object name. */
  readonly byObject = new Map<string, FwNatRule>();
  readonly xlates: Xlate[] = [];

  constructor(
    private readonly policy: PolicyStore,
    private readonly now: () => number,
  ) {}

  /** The order rules are tried in: twice NAT as typed, then static object NAT (smallest first), then dynamic. */
  rules(): FwNatRule[] {
    const size = (r: FwNatRule) => this.policy.spans(r.source).reduce((n, [a, b]) => n + b - a + 1, 0);
    const auto = [...this.byObject.values()].sort((a, b) => Number(a.kind === 'dynamic') - Number(b.kind === 'dynamic') || size(a) - size(b));
    return [...this.manual, ...auto];
  }

  private target(r: FwNatRule, mappedIf: Interface): [number, number][] {
    if (r.to.k !== 'egress') return this.policy.spans(r.to);
    return mappedIf.ip ? [[ipToInt(mappedIf.ip.address), ipToInt(mappedIf.ip.address)]] : [];
  }

  /** Moves `ip` from one block of addresses to the same place in another. */
  private shift(ip: Ipv4Address, from: [number, number][], to: [number, number][]): Ipv4Address | undefined {
    const n = ipToInt(ip);
    let at = 0;
    for (const [a, b] of from) {
      if (n >= a && n <= b) {
        let offset = at + n - a;
        for (const [c, d] of to) {
          if (offset <= d - c) return intToIp(c + offset);
          offset -= d - c + 1;
        }
        return undefined;
      }
      at += b - a + 1;
    }
    return undefined;
  }

  /** A new packet arriving on `ingress`: the real address behind the one it is sent to. */
  untranslate(ingress: Interface, p: IpPacket): (Translation & { src?: Ipv4Address }) | undefined {
    const dport = portOf(p, 'dst');
    for (const r of this.rules()) {
      if (r.kind === 'static' && onInterface(r.mapped, ingress)) {
        const farOk = !r.destination || this.policy.covers(r.destination.real, p.src);
        const portOk = !r.service || (r.service.protocol === p.kind && r.service.mapped === dport);
        const ip = farOk && portOk ? this.shift(p.dst, this.target(r, ingress), this.policy.spans(r.source)) : undefined;
        // `static interface` without a service would hide the firewall itself.
        if (ip && (r.to.k !== 'egress' || r.service)) {
          const src = r.destination ? this.shift(p.src, this.policy.spans(r.destination.real), this.policy.spans(r.destination.mapped)) : undefined;
          return { ip, port: r.service ? r.service.real : dport, rule: r, src };
        }
      }
      if (r.destination && onInterface(r.real, ingress) && this.policy.covers(r.source, p.src)) {
        const ip = this.shift(p.dst, this.policy.spans(r.destination.mapped), this.policy.spans(r.destination.real));
        if (ip && ip !== p.dst) return { ip, port: dport, rule: r };
      }
    }
    // An answer to something a dynamic rule sent out (ping, when no connection remembers it).
    const x = this.xlates.find((e) => onInterface(e.mappedIf, ingress) && e.mapped === p.dst && (!e.pat || (e.protocol === p.kind && e.mappedPort === dport)));
    if (!x) return undefined;
    x.last = this.now();
    return { ip: x.real, port: x.pat ? x.realPort : dport, rule: DYNAMIC, xlate: x };
  }

  /**
   * The address a new flow from `ingress` to `egress` leaves with. Undefined: no rule applies.
   * `full`: a rule applies but its pool has no address left. `dry` looks without keeping anything.
   */
  translate(ingress: Interface, egress: Interface, p: IpPacket, dry = false): Translation | 'full' | undefined {
    const sport = portOf(p, 'src');
    for (const r of this.rules()) {
      if (!onInterface(r.real, ingress) || !onInterface(r.mapped, egress)) continue;
      if (!this.policy.covers(r.source, p.src)) continue;
      if (r.destination && !this.policy.covers(r.destination.real, p.dst)) continue;
      if (r.service && (r.service.protocol !== p.kind || r.service.real !== sport)) continue;
      const to = this.target(r, egress);
      if (!to.length) continue;
      if (r.kind === 'static') {
        const ip = this.shift(p.src, this.policy.spans(r.source), to);
        if (ip) return { ip, port: r.service ? r.service.mapped : sport, rule: r };
        continue;
      }
      const base = { protocol: p.kind, realIf: ingress.nameif!, mappedIf: egress.nameif!, real: p.src, created: this.now(), last: this.now() };
      if (to.length > 1 || to[0]![0] !== to[0]![1]) {
        // A range: one address for each inside host.
        const known = this.xlates.find((x) => !x.pat && x.real === p.src && x.mappedIf === egress.nameif);
        const mapped = known?.mapped ?? this.freeAddress(to);
        if (!mapped) return 'full';
        const xlate = known ?? { ...base, protocol: 'ip', mapped, pat: false };
        if (!known && !dry) this.keep(xlate);
        return { ip: mapped, port: sport, rule: r, xlate };
      }
      const mapped = intToIp(to[0]![0]);
      const known = this.xlates.find((x) => x.pat && x.protocol === p.kind && x.real === p.src && x.realPort === sport && x.mappedIf === egress.nameif && x.mapped === mapped);
      const xlate = known ?? { ...base, realPort: sport, mapped, mappedPort: this.freePort(p.kind, mapped, sport), pat: true };
      if (!known && !dry) this.keep(xlate);
      return { ip: mapped, port: xlate.mappedPort, rule: r, xlate };
    }
    return undefined;
  }

  /** Addresses other hosts on `iface` must find at the firewall: static and pool addresses that are not its own. */
  answersFor(iface: Interface, ip: Ipv4Address): boolean {
    if (ip === iface.ip?.address) return false;
    const n = ipToInt(ip);
    return this.rules().some((r) => {
      if (r.to.k === 'egress' || r.to.k === 'any' || !onInterface(r.mapped, iface)) return false;
      const to = this.policy.spans(r.to);
      if (!to.some(([a, b]) => n >= a && n <= b)) return false;
      // An identity rule maps addresses to themselves: they are not here.
      return this.policy.spans(r.source).every(([a, b], k) => a !== to[k]?.[0] || b !== to[k]?.[1]);
    });
  }

  /** Forgets translations nothing used for a while; `busy` says a connection still holds one. */
  expire(busy: (x: Xlate) => boolean): void {
    const now = this.now();
    for (let i = this.xlates.length - 1; i >= 0; i--) {
      const x = this.xlates[i]!;
      if (busy(x)) x.last = now;
      else if (now - x.last >= (x.pat ? PAT_IDLE_MS : XLATE_IDLE_MS)) this.xlates.splice(i, 1);
    }
  }

  private keep(x: Xlate): void {
    if (this.xlates.length >= MAX_XLATES) this.xlates.shift();
    this.xlates.push(x);
  }

  private freeAddress(spans: [number, number][]): Ipv4Address | undefined {
    const used = new Set(this.xlates.filter((x) => !x.pat).map((x) => x.mapped));
    for (const [a, b] of spans) for (let n = a; n <= b; n++) if (!used.has(intToIp(n))) return intToIp(n);
    return undefined;
  }

  /** Keeps the inside port when it is free on the shared address, otherwise the next one that is. */
  private freePort(protocol: string, mapped: Ipv4Address, wanted: number | undefined): number | undefined {
    if (wanted === undefined) return undefined;
    const used = new Set(this.xlates.filter((x) => x.pat && x.protocol === protocol && x.mapped === mapped).map((x) => x.mappedPort));
    // Ports the firewall forwards to a server on this address are taken too.
    for (const r of this.rules()) if (r.service?.protocol === protocol) used.add(r.service.mapped);
    let port = wanted;
    while (used.has(port)) port = port >= 65535 ? 1024 : port + 1;
    return port;
  }
}

/** Stands in for the rule of a dynamic translation found by its address. */
const DYNAMIC: FwNatRule = { real: 'any', mapped: 'any', kind: 'dynamic', source: { k: 'any' }, to: { k: 'egress' }, translated: 0, untranslated: 0 };

const objectName = (s: NatTarget) => (s.k === 'egress' ? 'interface' : s.k === 'object' || s.k === 'group' ? s.name : s.k === 'host' ? s.ip : s.k === 'any' ? 'any' : formatAddr(s));

/** The rule as typed. */
export function formatNat(r: FwNatRule): string {
  const pair = `nat (${r.real},${r.mapped})`;
  if (r.object) {
    const service = r.service ? ` service ${r.service.protocol} ${r.service.real} ${r.service.mapped}` : '';
    return `${pair} ${r.kind} ${objectName(r.to)}${service}`;
  }
  const far = r.destination ? ` destination static ${objectName(r.destination.mapped)} ${objectName(r.destination.real)}` : '';
  return `${pair} source ${r.kind} ${objectName(r.source)} ${objectName(r.to)}${far}`;
}
