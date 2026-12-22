import { intToIp, ipToInt, type Ipv4Address } from '../core/addressing';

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
    const size = ipToInt(end) - ipToInt(first) + 1;
    if (size < 1) throw new Error(`${first} is after ${end}`);
    if (size > 65_536) throw new Error('A pool holds at most 65536 addresses');
  }

  get size(): number {
    return ipToInt(this.end) - ipToInt(this.first) + 1;
  }

  contains(ip: Ipv4Address): boolean {
    const n = ipToInt(ip);
    return n >= ipToInt(this.first) && n <= ipToInt(this.end);
  }

  take(user: string, busy: (ip: Ipv4Address) => boolean = () => false): Ipv4Address | undefined {
    const before = this.last.get(user);
    const free = (ip: Ipv4Address) => !this.used.has(ip) && !busy(ip);
    let ip = before && free(before) ? before : undefined;
    for (let n = ipToInt(this.first); !ip && n <= ipToInt(this.end); n++) if (free(intToIp(n))) ip = intToIp(n);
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
