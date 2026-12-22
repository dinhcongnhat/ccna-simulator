import type { Ipv4Address } from '../core/addressing';
import { isV6 } from '../ipv6/convert';
import { addressNumber, numberAddress } from '../security/policy';

/** `ip local pool NAME first last`: addresses handed to dial-up and VPN clients, one each. */
export class IpPool {
  /** Who holds each address. */
  readonly used = new Map<Ipv4Address, string>();
  /** The address each user had last: they get it again while it is free. */
  private readonly last = new Map<string, Ipv4Address>();

  constructor(
    readonly name: string,
    readonly first: Ipv4Address,
    readonly end: Ipv4Address,
    /** Firewalls: `mask` of the pool. */
    readonly prefix?: number,
  ) {
    if (isV6(first) !== isV6(end)) throw new Error(`${first} and ${end} are not the same version of IP`);
    if (this.size < 1) throw new Error(`${first} is after ${end}`);
    if (this.size > 65_536) throw new Error('A pool holds at most 65536 addresses');
  }

  get six(): boolean {
    return isV6(this.first);
  }

  get size(): number {
    return Number(addressNumber(this.end) - addressNumber(this.first)) + 1;
  }

  contains(ip: Ipv4Address): boolean {
    if (isV6(ip) !== this.six) return false;
    const n = addressNumber(ip);
    return n >= addressNumber(this.first) && n <= addressNumber(this.end);
  }

  take(user: string, busy: (ip: Ipv4Address) => boolean = () => false): Ipv4Address | undefined {
    const before = this.last.get(user);
    const free = (ip: Ipv4Address) => !this.used.has(ip) && !busy(ip);
    let ip = before && free(before) ? before : undefined;
    for (let n = addressNumber(this.first), end = addressNumber(this.end); !ip && n <= end; n++) {
      const next = numberAddress(n, this.six);
      if (free(next)) ip = next;
    }
    if (!ip) return undefined;
    this.used.set(ip, user);
    this.last.set(user, ip);
    return ip;
  }

  release(ip: Ipv4Address): void {
    this.used.delete(ip);
  }
}

export function showIpLocalPool(pools: Iterable<IpPool>): string {
  const rows = [...pools].map((p) => ` ${p.name.padEnd(24)} ${p.first.padEnd(15)}  ${p.end.padEnd(15)}  ${String(p.size - p.used.size).padStart(5)}  ${String(p.used.size).padStart(6)}`);
  const held = [...pools].flatMap((p) => [...p.used].map(([ip, user]) => `   ${ip.padEnd(16)} ${user}`));
  return [' Pool                     Begin           End              Free  In use   Blocked', ...rows.map((r) => `${r}        0`), ...(held.length ? ['', ' Inuse addresses:', ...held] : [])].join('\n');
}
