import { intToIp, ipToInt, networkAddress, prefixToMask, type Ipv4Address, type MacAddress } from '../core/addressing';
import { onFresh } from '../core/fresh';
import type { DhcpMessage } from '../core/frames';
import type { ScheduledEvent } from '../core/scheduler';

/** How long a client waits for an offer and an ack before giving up. */
export const DHCP_TIMEOUT_MS = 4_000;
/** With a self-assigned address a PC keeps looking for a server. Windows waits five minutes; here it is half a minute. */
export const DHCP_ASK_AGAIN_MS = 30_000;
/** Messages sent per attempt before giving up. */
const DHCP_RETRIES = 4;

export interface DhcpPool {
  name: string;
  /** Made by `dhcpd` on a firewall for this interface: only these addresses, and not written as a pool. */
  nameif?: string;
  range?: [Ipv4Address, Ipv4Address];
  network?: Ipv4Address;
  prefix?: number;
  defaultRouter?: Ipv4Address;
  dns?: Ipv4Address;
  domain?: string;
  /** `option 43 hex f104.<ip>`: tells Cisco lightweight APs where their controller is. */
  option150?: string;
  option43?: string;
  /** Days, with hours and minutes as a fraction; Infinity for `lease infinite`. */
  leaseDays: number;
  moreRouters?: Ipv4Address[];
  moreDns?: Ipv4Address[];
  /** `option <n> ascii|hex|ip ...`, as typed. */
  options?: Record<number, string>;
  nextServer?: Ipv4Address;
  bootfile?: string;
  /** A manual binding: this address for that one client. */
  host?: { address: Ipv4Address; prefix: number; mac?: MacAddress; byClientId?: boolean };
}

/** `0100.1122.3344.55`: hex in groups of four. */
export const dotted = (hex: string): string => hex.replace(/(.{4})(?=.)/g, '$1.');

/** `1 12 30`: days, hours, minutes. */
export function leaseText(days: number): string {
  if (!Number.isFinite(days)) return 'infinite';
  const m = Math.round(days * 1440);
  const [d, h, min] = [Math.floor(m / 1440), Math.floor(m / 60) % 24, m % 60];
  return min ? `${d} ${h} ${min}` : h ? `${d} ${h}` : String(d);
}

export interface DhcpBinding {
  address: Ipv4Address;
  mac: MacAddress;
  pool: string;
  leasedAt: number;
  leaseDays?: number;
  manual?: boolean;
}

/** The IOS DHCP server: pools, excluded ranges and bindings. */
export class DhcpServer {
  readonly pools = new Map<string, DhcpPool>();
  /** `ip dhcp excluded-address low [high]`, as integer ranges. */
  readonly excluded: [Ipv4Address, Ipv4Address][] = [];
  readonly bindings = new Map<Ipv4Address, DhcpBinding>();
  /** Messages by type, for `show ip dhcp server statistics`. */
  readonly received = new Map<string, number>();
  readonly sent = new Map<string, number>();
  private readonly offers = new Map<MacAddress, Ipv4Address>();
  /** A line for `debug ip dhcp server events`. */
  trace?: (line: string) => void;

  /** The pool serving a subnet, chosen by the relay address (giaddr) or the receiving interface. */
  poolFor(address: Ipv4Address): DhcpPool | undefined {
    return [...this.pools.values()].find((p) => p.network && networkAddress(address, p.prefix!) === p.network);
  }

  /** A pool or a manual binding covers this subnet. */
  serves(address: Ipv4Address): boolean {
    return !!this.poolFor(address) || [...this.pools.values()].some((p) => p.host && networkAddress(address, p.host.prefix) === networkAddress(p.host.address, p.host.prefix));
  }

  isExcluded(ip: Ipv4Address): boolean {
    const n = ipToInt(ip);
    return this.excluded.some(([lo, hi]) => n >= ipToInt(lo) && n <= ipToInt(hi));
  }

  /**
   * Answers a client message. `via` is the address that identifies the client's subnet (giaddr,
   * or our interface on that subnet) and `serverId` our address the client will talk to.
   */
  respond(msg: DhcpMessage, via: Ipv4Address, serverId: Ipv4Address, ownAddresses: Ipv4Address[], now: number): DhcpMessage | undefined {
    const reply = this.answer(msg, via, serverId, ownAddresses, now);
    this.received.set(msg.op, (this.received.get(msg.op) ?? 0) + 1);
    if (reply) this.sent.set(reply.op, (this.sent.get(reply.op) ?? 0) + 1);
    return reply;
  }

  private answer(msg: DhcpMessage, via: Ipv4Address, serverId: Ipv4Address, ownAddresses: Ipv4Address[], now: number): DhcpMessage | undefined {
    if (msg.op === 'release') {
      for (const [ip, b] of this.bindings) {
        if (b.mac !== msg.chaddr) continue;
        this.bindings.delete(ip);
        this.trace?.(`DHCPD: returned ${ip} to address pool ${b.pool}.`);
      }
      return undefined;
    }
    const net = this.poolFor(via);
    const manual = [...this.pools.values()].find((p) => p.host?.mac === msg.chaddr && networkAddress(via, p.host.prefix) === networkAddress(p.host.address, p.host.prefix));
    // A manual binding takes what it does not set itself from the pool of the subnet.
    const own = manual && Object.fromEntries(Object.entries(manual).filter(([, v]) => v !== undefined));
    const pool: DhcpPool | undefined = manual ? { ...net, ...own, name: manual.name, leaseDays: Infinity, network: networkAddress(manual.host!.address, manual.host!.prefix), prefix: manual.host!.prefix } : net;
    if (!pool) {
      this.trace?.(`DHCPD: there is no address pool for ${via}.`);
      return undefined;
    }
    const reply = (op: DhcpMessage['op'], yiaddr?: Ipv4Address): DhcpMessage => ({
      op,
      xid: msg.xid,
      chaddr: msg.chaddr,
      yiaddr,
      giaddr: msg.giaddr,
      serverId,
      prefix: pool.prefix,
      router: pool.defaultRouter,
      dns: pool.dns,
      option43: pool.option43,
      option150: pool.option150,
      domain: pool.domain,
      leaseDays: pool.leaseDays,
      options: pool.options,
      siaddr: pool.nextServer,
      bootfile: pool.bootfile,
    });
    if (msg.op === 'discover') {
      const bound = [...this.bindings.values()].find((b) => b.mac === msg.chaddr && b.pool === pool.name)?.address;
      const address = manual?.host!.address ?? bound ?? this.offers.get(msg.chaddr) ?? this.allocate(pool, ownAddresses);
      if (!address) {
        this.trace?.(`DHCPD: address pool ${pool.name} is empty.`);
        return undefined;
      }
      this.offers.set(msg.chaddr, address);
      return reply('offer', address);
    }
    if (msg.op === 'request') {
      // The client picked another server's offer.
      if (msg.serverId && msg.serverId !== serverId) {
        this.offers.delete(msg.chaddr);
        return undefined;
      }
      const ip = msg.requested;
      const holder = ip ? this.bindings.get(ip) : undefined;
      if (!ip || ownAddresses.includes(ip) || networkAddress(ip, pool.prefix!) !== pool.network || (manual ? ip !== manual.host!.address : this.isExcluded(ip) || this.reserved(ip)) || (holder && holder.mac !== msg.chaddr)) return reply('nak');
      this.offers.delete(msg.chaddr);
      this.trace?.(`DHCPD: assigned IP address ${ip} to client ${dotted(`01${msg.chaddr.replace(/\./g, '')}`)}.`);
      this.bindings.set(ip, { address: ip, mac: msg.chaddr, pool: pool.name, leasedAt: now, leaseDays: pool.leaseDays, manual: manual && true });
      return reply('ack', ip);
    }
    return undefined;
  }

  /** An address kept for one client by a manual binding. */
  private reserved(ip: Ipv4Address): boolean {
    return [...this.pools.values()].some((p) => p.host?.address === ip);
  }

  /** The lowest free host address in the pool: not excluded, not leased, not one of ours. */
  private allocate(pool: DhcpPool, ownAddresses: Ipv4Address[]): Ipv4Address | undefined {
    const first = pool.range ? ipToInt(pool.range[0]) : ipToInt(pool.network!) + 1;
    const last = pool.range ? ipToInt(pool.range[1]) : ipToInt(pool.network!) + 2 ** (32 - pool.prefix!) - 2;
    const offered = new Set(this.offers.values());
    const reserved = this.excluded.map(([lo, hi]) => [ipToInt(lo), ipToInt(hi)] as const);
    for (let n = first; n <= last; n++) {
      const skip = reserved.find(([lo, hi]) => lo <= n && n <= hi);
      if (skip) {
        n = skip[1];
        continue;
      }
      const ip = intToIp(n);
      if (!this.bindings.has(ip) && !offered.has(ip) && !this.reserved(ip) && !ownAddresses.includes(ip)) return ip;
    }
    return undefined;
  }
}

export interface DhcpClientHooks {
  send(msg: DhcpMessage): void;
  bound(ack: DhcpMessage): void;
  failed(): void;
  schedule(delayMs: number, label: string, run: () => void): ScheduledEvent | undefined;
  cancel(event: ScheduledEvent | undefined): void;
  /** A line for `debug dhcp`. */
  trace?(line: string): void;
}

let xidCounter = 0x1000;
onFresh(() => (xidCounter = 0x1000));

/** DHCP client state machine (DORA) for one interface. */
export class DhcpClient {
  state: 'idle' | 'selecting' | 'requesting' | 'bound' = 'idle';
  lease?: DhcpMessage;
  private xid = 0;
  private timer?: ScheduledEvent;
  private last?: DhcpMessage;

  constructor(
    /** A function when the interface's address can still change. */
    private readonly hardware: MacAddress | (() => MacAddress),
    private readonly hooks: DhcpClientHooks,
  ) {}

  private get mac(): MacAddress {
    return typeof this.hardware === 'function' ? this.hardware() : this.hardware;
  }

  start(timeoutMs = DHCP_TIMEOUT_MS): void {
    this.hooks.cancel(this.timer);
    this.xid = xidCounter++;
    this.state = 'selecting';
    this.last = { op: 'discover', xid: this.xid, chaddr: this.mac };
    this.hooks.trace?.(`DHCP: SDiscover attempt # 1 for entry:\nDHCP: SDiscover: sending 300 byte length DHCP packet`);
    this.hooks.send(this.last);
    this.retransmit(this.xid, 1);
    this.timer = this.hooks.schedule(timeoutMs, 'dhcp timeout', () => {
      if (this.state === 'bound') return;
      this.state = 'idle';
      this.hooks.failed();
    });
  }

  /** Clients resend until answered: routers drop the first packet while they ARP for the next hop. */
  private retransmit(xid: number, attempt: number): void {
    if (attempt >= DHCP_RETRIES) return;
    this.hooks.schedule(DHCP_TIMEOUT_MS / DHCP_RETRIES, 'dhcp retransmit', () => {
      if (this.xid !== xid || this.state === 'bound' || this.state === 'idle' || !this.last) return;
      this.hooks.trace?.(`DHCP: S${this.last.op === 'discover' ? 'Discover' : 'Request'} attempt # ${attempt + 1} for entry:`);
      this.hooks.send(this.last);
      this.retransmit(xid, attempt + 1);
    });
  }

  /** Returns true when the message was for this client. */
  receive(msg: DhcpMessage): boolean {
    if (msg.xid !== this.xid || msg.chaddr !== this.mac) return false;
    this.hooks.trace?.('DHCP: Received a BOOTREP pkt');
    if (msg.op === 'offer' && this.state === 'selecting') {
      this.state = 'requesting';
      this.hooks.trace?.(`DHCP: offer received from ${msg.serverId}\nDHCP: SRequest attempt # 1 for entry:\nDHCP: SRequest- Requested IP addr option: ${msg.yiaddr}`);
      this.last = { op: 'request', xid: this.xid, chaddr: this.mac, requested: msg.yiaddr, serverId: msg.serverId };
      this.hooks.send(this.last);
    } else if (msg.op === 'ack' && this.state === 'requesting') {
      this.state = 'bound';
      this.lease = msg;
      this.hooks.trace?.(`Allocated IP address = ${msg.yiaddr}  ${prefixToMask(msg.prefix ?? 24)}`);
      this.hooks.cancel(this.timer);
      this.hooks.bound(msg);
    } else if (msg.op === 'nak') {
      this.hooks.trace?.('DHCP: Received a NAK, the address asked for is refused');
      this.state = 'idle';
      this.hooks.cancel(this.timer);
      this.hooks.failed();
    }
    return true;
  }

  /** Forgets the lease. Returns the release message to send to the server, if there was a lease. */
  release(): DhcpMessage | undefined {
    const lease = this.lease;
    this.state = 'idle';
    this.lease = undefined;
    return lease && { op: 'release', xid: this.xid, chaddr: this.mac, serverId: lease.serverId, yiaddr: lease.yiaddr };
  }
}

export function showDhcpBinding(server: DhcpServer, date: (ms: number) => string = () => 'Infinite'): string {
  const rows = [...server.bindings.values()]
    .sort((a, b) => ipToInt(a.address) - ipToInt(b.address))
    .map((b) => `${b.address.padEnd(21)}${`01${b.mac.replace(/\./g, '')}`.replace(/(.{4})(?=.)/g, '$1.').padEnd(24)}${(b.manual || !Number.isFinite(b.leaseDays ?? 1) ? 'Infinite' : date(b.leasedAt + (b.leaseDays ?? 1) * 86_400_000)).padEnd(24)}${b.manual ? 'Manual   ' : 'Automatic'}  Active     Unknown`);
  return [
    'Bindings from all pools not associated with VRF:',
    'IP address           Client-ID/              Lease expiration        Type       State      Interface',
    '                     Hardware address/',
    '                     User name',
    ...rows,
  ].join('\n');
}

export function showDhcpPool(server: DhcpServer): string {
  const out: string[] = [];
  for (const pool of server.pools.values()) {
    const leased = [...server.bindings.values()].filter((b) => b.pool === pool.name).length;
    out.push('', `Pool ${pool.name} :`);
    if (pool.host) {
      out.push(' Total addresses                : 1', ` Leased addresses               : ${leased}`, ` Manual binding                 : ${pool.host.address}/${pool.host.prefix}`);
      continue;
    }
    if (!pool.network) {
      out.push(' Total addresses                : 0');
      continue;
    }
    const size = 2 ** (32 - pool.prefix!) - 2;
    const first = intToIp(ipToInt(pool.network) + 1);
    const last = intToIp(ipToInt(pool.network) + size);
    out.push(
      ` Utilization mark (high/low)    : 100 / 0`,
      ` Subnet size (first/next)       : 0 / 0`,
      ` Total addresses                : ${size}`,
      ` Leased addresses               : ${leased}`,
      ` Excluded addresses             : ${countExcluded(server, pool)}`,
      ` Pending event                  : none`,
      ` 1 subnet is currently in the pool :`,
      ` Current index        IP address range                    Leased/Excluded/Total`,
      ` ${first.padEnd(21)}${first} - ${last.padEnd(17)}${leased} / ${countExcluded(server, pool)} / ${size}`,
      ` Network ${pool.network} ${prefixToMask(pool.prefix!)}${pool.defaultRouter ? `, default router ${pool.defaultRouter}` : ''}`,
    );
  }
  return out.join('\n').trimStart();
}

function countExcluded(server: DhcpServer, pool: DhcpPool): number {
  let n = 0;
  const base = ipToInt(pool.network!);
  for (let k = 1; k < 2 ** (32 - pool.prefix!) - 1; k++) if (server.isExcluded(intToIp(base + k))) n++;
  return n;
}
