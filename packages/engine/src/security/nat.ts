import type { Ipv4Address } from '../core/addressing';
import type { DnsMessage, IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { portOf } from '../services/nat';
import { isV6 } from '../ipv6/convert';
import { addressNumber, formatAddr, numberAddress, type AddrSpec, type AddressBlock, type PolicyStore } from './policy';

/** Where a translation sends the address: the interface's own address (`interface ipv6`: its IPv6 one), or an object, host or range. */
export type NatTarget = AddrSpec | { k: 'egress'; six?: true };

/**
 * One firewall NAT rule, `nat (real,mapped) ...`. Object NAT hangs off a network object; twice NAT
 * (`source static A B destination static C D`) can also look at the far end, which is how traffic
 * into a VPN is kept out of the Internet translation.
 *
 * Both versions of IP are translated the same way. With twice NAT the two can meet (NAT64): the real server
 * is IPv4, computers inside see it at an IPv6 address, and they leave with an IPv4 address.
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
  /** The far end's port, as the real side asks for it and as it really is. */
  farService?: { protocol: 'tcp' | 'udp'; asked: number; real: number };
  /** The service objects of a twice NAT rule, as typed. */
  services?: [string, string];
  /** `after-auto`: tried after object NAT. */
  after?: boolean;
  /** `dns`: addresses in DNS answers are translated too. */
  dns?: boolean;
  inactive?: boolean;
  /** `unidirectional`: only for flows the real side opens. */
  oneWay?: boolean;
  /** `pat-pool`: port translation over a pool, `round-robin` over its addresses, and `interface` when it is full. */
  patPool?: { roundRobin?: boolean; fallback?: boolean };
  description?: string;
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
/** Defaults of `timeout pat-xlate` and `timeout xlate`. */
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
  patIdle = PAT_IDLE_MS;
  xlateIdle = XLATE_IDLE_MS;
  /** Where `round-robin` is. */
  private turn = 0;

  constructor(
    private readonly policy: PolicyStore,
    private readonly now: () => number,
  ) {}

  /** The order rules are tried in: twice NAT as typed, then static object NAT (smallest first), then dynamic. */
  rules(): FwNatRule[] {
    const size = (r: FwNatRule) => this.policy.blocks(r.source).reduce((n, b) => n + b.to - b.from + 1n, 0n);
    const auto = [...this.byObject.values()].sort((a, b) => Number(a.kind === 'dynamic') - Number(b.kind === 'dynamic') || Number(size(a) > size(b)) - Number(size(a) < size(b)));
    const manual = this.manual.filter((r) => !r.inactive);
    return [...manual.filter((r) => !r.after), ...auto, ...manual.filter((r) => r.after)];
  }

  private target(r: FwNatRule, mappedIf: Interface): AddressBlock[] {
    if (r.to.k !== 'egress') return this.policy.blocks(r.to);
    const own = r.to.six ? mappedIf.ipv6?.addresses[0]?.address : mappedIf.ip?.address;
    return own ? [{ six: Boolean(r.to.six), from: addressNumber(own), to: addressNumber(own) }] : [];
  }

  /** Moves `ip` from one block of addresses to the same place in another. */
  private shift(ip: Ipv4Address, from: AddressBlock[], to: AddressBlock[]): Ipv4Address | undefined {
    const [n, six] = [addressNumber(ip), isV6(ip)];
    let at = 0n;
    for (const f of from) {
      if (f.six === six && n >= f.from && n <= f.to) {
        let offset = at + n - f.from;
        for (const t of to) {
          if (offset <= t.to - t.from) return numberAddress(t.from + offset, t.six);
          offset -= t.to - t.from + 1n;
        }
        return undefined;
      }
      at += f.to - f.from + 1n;
    }
    return undefined;
  }

  /** A new packet arriving on `ingress`: the real address behind the one it is sent to. */
  untranslate(ingress: Interface, p: IpPacket): (Translation & { src?: Ipv4Address }) | undefined {
    const dport = portOf(p, 'dst');
    for (const r of this.rules()) {
      if (r.kind === 'static' && !r.oneWay && onInterface(r.mapped, ingress)) {
        const farOk = !r.destination || this.policy.covers(r.destination.real, p.src);
        const portOk = !r.service || (r.service.protocol === p.kind && r.service.mapped === dport);
        const ip = farOk && portOk ? this.shift(p.dst, this.target(r, ingress), this.policy.blocks(r.source)) : undefined;
        // `static interface` without a service would hide the firewall itself.
        if (ip && (r.to.k !== 'egress' || r.service)) {
          const src = r.destination ? this.shift(p.src, this.policy.blocks(r.destination.real), this.policy.blocks(r.destination.mapped)) : undefined;
          return { ip, port: r.service ? r.service.real : dport, rule: r, src };
        }
      }
      if (r.destination && onInterface(r.real, ingress) && this.policy.covers(r.source, p.src)) {
        const ip = this.shift(p.dst, this.policy.blocks(r.destination.mapped), this.policy.blocks(r.destination.real));
        const port = r.farService?.protocol === p.kind && r.farService.asked === dport ? r.farService.real : r.farService ? undefined : dport;
        if (ip && (ip !== p.dst || port !== dport) && (!r.farService || port !== undefined)) return { ip, port, rule: r };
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
      // The packet leaves in the version of IP its destination has.
      const six = isV6(p.dst);
      const all = this.target(r, egress);
      const to = all.filter((t) => t.six === six);
      if (!to.length) continue;
      if (r.kind === 'static') {
        const ip = this.shift(p.src, this.policy.blocks(r.source), all);
        if (ip && isV6(ip) === six) return { ip, port: r.service ? r.service.mapped : sport, rule: r };
        continue;
      }
      const base = { protocol: p.kind, realIf: ingress.nameif!, mappedIf: egress.nameif!, real: p.src, created: this.now(), last: this.now() };
      if (r.patPool) {
        const hit = this.fromPool(r, to, p, sport, egress, base, dry);
        if (hit) return hit;
        if (!r.patPool.fallback) return 'full';
        const own = six ? egress.ipv6?.addresses[0]?.address : egress.ip?.address;
        if (!own) return 'full';
        to.splice(0, to.length, { six, from: addressNumber(own), to: addressNumber(own) });
      }
      if (to.length > 1 || to[0]!.from !== to[0]!.to) {
        // A range: one address for each inside host.
        const known = this.xlates.find((x) => !x.pat && x.real === p.src && x.mappedIf === egress.nameif && isV6(x.mapped) === six);
        const mapped = known?.mapped ?? this.freeAddress(to);
        if (!mapped) return 'full';
        const xlate = known ?? { ...base, protocol: 'ip', mapped, pat: false };
        if (!known && !dry) this.keep(xlate);
        return { ip: mapped, port: sport, rule: r, xlate };
      }
      const mapped = numberAddress(to[0]!.from, six);
      const known = this.xlates.find((x) => x.pat && x.protocol === p.kind && x.real === p.src && x.realPort === sport && x.mappedIf === egress.nameif && x.mapped === mapped);
      const xlate = known ?? { ...base, realPort: sport, mapped, mappedPort: this.freePort(p.kind, mapped, sport), pat: true };
      if (!known && !dry) this.keep(xlate);
      return { ip: mapped, port: xlate.mappedPort, rule: r, xlate };
    }
    return undefined;
  }

  /** One address of a pool with ports: the one this computer already has, else the next with a free port. */
  private fromPool(r: FwNatRule, blocks: AddressBlock[], p: IpPacket, sport: number | undefined, egress: Interface, base: Pick<Xlate, 'protocol' | 'realIf' | 'mappedIf' | 'real' | 'created' | 'last'>, dry: boolean): Translation | undefined {
    const pool = blocks.flatMap((b) => Array.from({ length: Number(b.to - b.from > 255n ? 256n : b.to - b.from + 1n) }, (_, k) => numberAddress(b.from + BigInt(k), b.six)));
    const mine = this.xlates.filter((x) => x.pat && x.real === p.src && x.mappedIf === egress.nameif && pool.includes(x.mapped));
    const known = mine.find((x) => x.protocol === p.kind && x.realPort === sport);
    if (known) return { ip: known.mapped, port: known.mappedPort, rule: r, xlate: known };
    const start = mine.length ? pool.indexOf(mine[0]!.mapped) : r.patPool!.roundRobin ? this.turn % pool.length : 0;
    for (let k = 0; k < pool.length; k++) {
      const mapped = pool[(start + k) % pool.length]!;
      if (this.xlates.filter((x) => x.pat && x.protocol === p.kind && x.mapped === mapped).length >= 64_000) continue;
      const xlate: Xlate = { ...base, realPort: sport, mapped, mappedPort: this.freePort(p.kind, mapped, sport), pat: true };
      if (!dry) {
        this.turn++;
        this.keep(xlate);
      }
      return { ip: mapped, port: xlate.mappedPort, rule: r, xlate };
    }
    return undefined;
  }

  /** `dns` on a static rule: an answer that names the other side's address of a server is corrected on the way. */
  rewriteDns(m: DnsMessage, ingress: Interface, egress: Interface): DnsMessage {
    if (!m.response || !m.answers?.length) return m;
    let changed = false;
    const answers = m.answers.map((a) => {
      if (a.type !== 'A' && a.type !== 'AAAA') return a;
      for (const r of this.rules()) {
        if (!r.dns || r.kind !== 'static' || r.to.k === 'egress') continue;
        const [real, mapped] = [this.policy.blocks(r.source), this.policy.blocks(r.to)];
        const ip = onInterface(r.mapped, ingress) && onInterface(r.real, egress) ? this.shift(a.data, mapped, real) : onInterface(r.real, ingress) && onInterface(r.mapped, egress) ? this.shift(a.data, real, mapped) : undefined;
        if (!ip) continue;
        changed = true;
        return { ...a, data: ip };
      }
      return a;
    });
    return changed ? { ...m, answers } : m;
  }

  /** Addresses other hosts on `iface` must find at the firewall: static and pool addresses that are not its own. */
  answersFor(iface: Interface, ip: Ipv4Address): boolean {
    if (ip === iface.ip?.address || iface.ipv6?.addresses.some((a) => a.address === ip)) return false;
    const [n, six] = [addressNumber(ip), isV6(ip)];
    return this.rules().some((r) => {
      if (r.to.k === 'egress' || r.to.k === 'any' || !onInterface(r.mapped, iface)) return false;
      const to = this.policy.blocks(r.to);
      if (!to.some((t) => t.six === six && n >= t.from && n <= t.to)) return false;
      // An identity rule maps addresses to themselves: they are not here.
      return this.policy.blocks(r.source).every((b, k) => b.six !== to[k]?.six || b.from !== to[k]?.from || b.to !== to[k]?.to);
    });
  }

  /** Forgets translations nothing used for a while; `busy` says a connection still holds one. */
  expire(busy: (x: Xlate) => boolean): void {
    const now = this.now();
    for (let i = this.xlates.length - 1; i >= 0; i--) {
      const x = this.xlates[i]!;
      if (busy(x)) x.last = now;
      else if (now - x.last >= (x.pat ? this.patIdle : this.xlateIdle)) this.xlates.splice(i, 1);
    }
  }

  private keep(x: Xlate): void {
    if (this.xlates.length >= MAX_XLATES) this.xlates.shift();
    this.xlates.push(x);
  }

  private freeAddress(blocks: AddressBlock[]): Ipv4Address | undefined {
    const used = new Set(this.xlates.filter((x) => !x.pat).map((x) => x.mapped));
    // Address zero of an IPv6 network belongs to its routers.
    for (const b of blocks) for (let n = b.six && b.from !== b.to ? b.from + 1n : b.from; n <= b.to; n++) if (!used.has(numberAddress(n, b.six))) return numberAddress(n, b.six);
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

const objectName = (s: NatTarget) => (s.k === 'egress' ? `interface${s.six ? ' ipv6' : ''}` : s.k === 'object' || s.k === 'group' ? s.name : s.k === 'host' ? s.ip : s.k === 'any' ? 'any' : formatAddr(s));

/** The rule as typed. */
export function formatNat(r: FwNatRule): string {
  const pair = `nat (${r.real},${r.mapped})${r.after ? ' after-auto' : ''}`;
  if (r.object) {
    const service = r.service ? ` service ${r.service.protocol} ${r.service.real} ${r.service.mapped}` : '';
    return `${pair} ${r.kind} ${r.patPool ? 'pat-pool ' : ''}${objectName(r.to)}${r.patPool?.fallback ? ' interface' : ''}${r.patPool?.roundRobin ? ' round-robin' : ''}${service}${r.dns ? ' dns' : ''}`;
  }
  const far = r.destination ? ` destination static ${objectName(r.destination.mapped)} ${objectName(r.destination.real)}` : '';
  const tail = `${r.services ? ` service ${r.services.join(' ')}` : ''}${r.oneWay ? ' unidirectional' : ''}${r.dns ? ' dns' : ''}${r.inactive ? ' inactive' : ''}${r.description ? ` description ${r.description}` : ''}`;
  return `${pair} source ${r.kind} ${objectName(r.source)} ${r.patPool ? 'pat-pool ' : ''}${objectName(r.to)}${r.patPool?.fallback ? ' interface' : ''}${r.patPool?.roundRobin ? ' round-robin' : ''}${far}${tail}`;
}
