import type { Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { portOf } from '../services/nat';
import { packetBytes } from '../services/qos';

/**
 * The zone-based policy firewall of a router. Interfaces belong to zones; a zone pair says what may
 * go from one zone to another. Traffic that is inspected gets a session, and the answers come back
 * by it. Without a zone pair nothing crosses between zones; the router itself is the zone `self`,
 * which is open until a zone pair names it.
 */

export type InspectMatch = { kind: 'protocol'; protocol: string } | { kind: 'access-group'; acl: string } | { kind: 'class-map'; name: string };

export interface InspectClassMap {
  name: string;
  matchAll: boolean;
  matches: InspectMatch[];
}

export interface InspectClass {
  name: string;
  action?: 'inspect' | 'pass' | 'drop';
  /** `drop log`. */
  log?: boolean;
  /** `inspect <parameter-map>`. */
  params?: string;
}

export interface InspectPolicy {
  name: string;
  /** In order; `class-default` comes last and drops unless told to pass. */
  classes: InspectClass[];
}

export interface ZonePair {
  name: string;
  source: string;
  destination: string;
  policy?: string;
  note?: string;
}

/** `parameter-map type inspect`: times in seconds. */
export interface InspectParams {
  name: string;
  tcpIdle?: number;
  synWait?: number;
  finWait?: number;
  udpIdle?: number;
  icmpIdle?: number;
  sessions?: number;
  audit?: boolean;
}

export const PARAM_DEFAULTS = { tcpIdle: 3600, synWait: 30, finWait: 5, udpIdle: 30, icmpIdle: 10 } as const;

export interface ZoneSession {
  id: number;
  protocol: 'tcp' | 'udp' | 'icmp';
  pair: string;
  className: string;
  service: string;
  from: string;
  to: string;
  src: Ipv4Address;
  srcPort: number;
  dst: Ipv4Address;
  dstPort: number;
  state: 'opening' | 'open' | 'closing';
  fins: { initiator: boolean; responder: boolean };
  bytes: { initiator: number; responder: number };
  created: number;
  last: number;
  params?: string;
}

export const SELF = 'self';
export const CLASS_DEFAULT = 'class-default';

/** `match protocol`: the transport and the port the server listens on. */
const SERVICES: Record<string, { tcp?: number[]; udp?: number[] }> = {
  http: { tcp: [80] }, https: { tcp: [443] }, ssh: { tcp: [22] }, telnet: { tcp: [23] }, ftp: { tcp: [21] },
  smtp: { tcp: [25] }, pop3: { tcp: [110] }, imap: { tcp: [143] }, dns: { udp: [53], tcp: [53] }, ntp: { udp: [123] },
  snmp: { udp: [161] }, snmptrap: { udp: [162] }, syslog: { udp: [514] }, tftp: { udp: [69] }, radius: { udp: [1812, 1813] },
  tacacs: { tcp: [49] }, ldap: { tcp: [389] }, 'ms-sql': { tcp: [1433] }, mysql: { tcp: [3306] }, cifs: { tcp: [445] },
  sip: { tcp: [5060], udp: [5060] }, skinny: { tcp: [2000] }, isakmp: { udp: [500] }, 'ipsec-msft': { udp: [4500] },
  bootpc: { udp: [68] }, bootps: { udp: [67] },
};
export const INSPECT_PROTOCOLS = ['tcp', 'udp', 'icmp', ...Object.keys(SERVICES)];

const speaks = (protocol: string, p: IpPacket): boolean => {
  if (protocol === p.kind) return true;
  return (p.kind === 'tcp' || p.kind === 'udp') && (SERVICES[protocol]?.[p.kind]?.includes(p.dstPort) ?? false);
};

/** The name a session is shown with: its service, or its transport. */
const serviceOf = (p: IpPacket): string => Object.keys(SERVICES).find((s) => speaks(s, p)) ?? p.kind;

export interface ZoneHost {
  now(): number;
  log(line: string): void;
  /** Whether an access list permits a packet; undefined when there is no such list. */
  aclPermits(name: string, p: IpPacket): boolean | undefined;
}

const MAX_SESSIONS = 10_000;
const endpoint = (ip: Ipv4Address, port: number | undefined) => `${ip}:${port ?? 0}`;
const key = (kind: string, src: Ipv4Address, sport: number, dst: Ipv4Address, dport: number) => `${kind}|${src}:${sport}>${dst}:${dport}`;

export class ZonePolicy {
  /** `zone security <name>`, with its description. */
  readonly zones = new Map<string, string | undefined>();
  readonly pairs = new Map<string, ZonePair>();
  readonly classMaps = new Map<string, InspectClassMap>();
  readonly policies = new Map<string, InspectPolicy>();
  readonly params = new Map<string, InspectParams>();
  readonly sessions = new Map<number, ZoneSession>();
  /** Both directions of every session. */
  private readonly index = new Map<string, ZoneSession>();
  /** Per zone pair and class. */
  readonly counters = new Map<string, { packets: number; bytes: number; sessions: number }>();
  /** Dropped before any policy was asked. */
  readonly drops = new Map<string, number>();
  /** `ip inspect log drop-pkt`. */
  logDrops = false;
  private nextId = 1;
  private readonly told = new Map<string, number>();

  constructor(private readonly host: ZoneHost) {}

  pairOf(from: string, to: string): ZonePair | undefined {
    return [...this.pairs.values()].find((p) => p.source === from && p.destination === to);
  }

  /** Whether anything can be refused at all. */
  get active(): boolean {
    return this.zones.size > 0;
  }

  counter(pair: string, cls: string): { packets: number; bytes: number; sessions: number } {
    const id = `${pair}|${cls}`;
    let c = this.counters.get(id);
    if (!c) this.counters.set(id, (c = { packets: 0, bytes: 0, sessions: 0 }));
    return c;
  }

  private matches(m: InspectMatch, p: IpPacket): boolean {
    if (m.kind === 'protocol') return speaks(m.protocol, p);
    if (m.kind === 'access-group') return this.host.aclPermits(m.acl, p) ?? false;
    const inner = this.classMaps.get(m.name);
    return inner !== undefined && this.inClass(inner, p);
  }

  private inClass(cm: InspectClassMap, p: IpPacket): boolean {
    if (!cm.matches.length) return false;
    return cm.matchAll ? cm.matches.every((m) => this.matches(m, p)) : cm.matches.some((m) => this.matches(m, p));
  }

  /** Whether a class map would contain itself through `match class-map`. */
  contains(outer: string, name: string): boolean {
    return outer === name || (this.classMaps.get(outer)?.matches.some((m) => m.kind === 'class-map' && this.contains(m.name, name)) ?? false);
  }

  classify(policy: InspectPolicy, p: IpPacket): InspectClass {
    const hit = policy.classes.find((c) => c.name !== CLASS_DEFAULT && this.classMaps.has(c.name) && this.inClass(this.classMaps.get(c.name)!, p));
    return hit ?? policy.classes.find((c) => c.name === CLASS_DEFAULT) ?? { name: CLASS_DEFAULT };
  }

  private refuse(p: IpPacket, why: string, where = '', always = false): false {
    if (p.flow !== undefined) return false;
    if (!where) this.drops.set(why, (this.drops.get(why) ?? 0) + 1);
    if (!always && !this.logDrops) return false;
    const line = `%FW-6-DROP_PKT: Dropping ${p.kind === 'icmp' || p.kind === 'tcp' || p.kind === 'udp' ? p.kind : 'Unknown-l4'} session ${endpoint(p.src, portOf(p, 'src'))} ${endpoint(p.dst, portOf(p, 'dst'))} ${where}due to  ${why} with ip ident 0`;
    // The same refusal over and over is written once in 30 seconds.
    const now = this.host.now();
    if (now - (this.told.get(line) ?? -Infinity) < 30_000) return false;
    if (this.told.size > 200) this.told.clear();
    this.told.set(line, now);
    this.host.log(line);
    return false;
  }

  /**
   * Whether a packet may go from one interface to another. Leave `from` out for what the router
   * sends itself, and `to` for what is addressed to it.
   */
  allows(from: Interface | undefined, to: Interface | undefined, p: IpPacket): boolean {
    if (!this.active) return true;
    const [a, b] = [from ? from.zone : SELF, to ? to.zone : SELF];
    if (a === undefined && b === undefined) return true;
    if (a === SELF || b === SELF) {
      if (a === undefined || b === undefined) return true;
      // Open both ways until a zone pair says otherwise, but answers always follow their session.
      const pair = this.pairOf(a, b);
      if (!pair) return this.follow(a, b, p) || true;
      return this.follow(a, b, p) || this.judge(pair, a, b, p);
    }
    if (a === undefined || b === undefined) return this.refuse(p, 'One of the interfaces not being cfged for zoning');
    const pair = this.pairOf(a, b);
    if (a === b && !pair) return true;
    if (this.follow(a, b, p)) return true;
    return pair ? this.judge(pair, a, b, p) : this.refuse(p, 'No zone-pair between zones');
  }

  /** A packet of a session we know, or an ICMP error about one. */
  private follow(a: string, b: string, p: IpPacket): boolean {
    if (p.kind === 'icmp' && p.original) {
      const o = p.original;
      const s = this.find(o);
      return s !== undefined && ((s.from === a && s.to === b) || (s.from === b && s.to === a) || a === SELF || b === SELF);
    }
    const s = this.find(p);
    if (!s) return false;
    const forth = s.from === a && s.to === b && s.src === p.src;
    if (!forth && !(s.from === b && s.to === a)) return false;
    if (this.host.now() - s.last >= this.limit(s)) {
      this.end(s);
      return false;
    }
    if (p.kind === 'tcp' && p.flags === 'syn' && s.state === 'closing') {
      this.end(s);
      return false;
    }
    if (p.kind === 'icmp' && !forth && p.type === 'echo-request') return false;
    const side = forth ? 'initiator' : 'responder';
    s.last = this.host.now();
    s.bytes[side] += packetBytes(p);
    const c = this.counter(s.pair, s.className);
    c.packets++;
    c.bytes += packetBytes(p);
    if (p.kind === 'tcp') {
      if (p.flags === 'rst' || p.flags === 'rst-ack') this.end(s);
      else if (p.flags === 'fin') {
        s.fins[side] = true;
        s.state = 'closing';
      } else if (s.state === 'opening' && p.flags !== 'syn' && p.flags !== 'syn-ack') s.state = 'open';
      else if (s.fins.initiator && s.fins.responder) this.end(s);
    } else if (!forth) s.state = 'open';
    return true;
  }

  private judge(pair: ZonePair, a: string, b: string, p: IpPacket): boolean {
    const policy = pair.policy === undefined ? undefined : this.policies.get(pair.policy);
    if (!policy) return this.refuse(p, 'No policy-map attached to the zone-pair');
    const cls = this.classify(policy, p);
    const action = cls.action ?? 'drop';
    const where = `on zone-pair ${pair.name} class ${cls.name} `;
    const bytes = packetBytes(p);
    const c = this.counter(pair.name, cls.name);
    const count = () => {
      if (p.flow !== undefined) return;
      c.packets++;
      c.bytes += bytes;
    };
    if (action === 'drop') {
      count();
      return this.refuse(p, 'DROP action found in policy-map', where, cls.log);
    }
    if (action === 'pass') {
      count();
      return true;
    }
    if (p.kind !== 'tcp' && p.kind !== 'udp' && p.kind !== 'icmp') return this.refuse(p, 'Invalid Segment', where);
    // A traffic generator probe only traces the path.
    if (p.flow !== undefined) return true;
    if (p.kind === 'icmp' && p.type !== 'echo-request') return this.refuse(p, 'Stray Segment', where);
    // File transfers and TACACS+ are one request and one answer here, without a handshake.
    if (p.kind === 'tcp' && p.flags !== 'syn' && !(p.flags === 'psh' && (p.transfer || p.tacacs))) return this.refuse(p, 'Stray Segment', where);
    const params = cls.params === undefined ? undefined : this.params.get(cls.params);
    this.tick();
    const mine = [...this.sessions.values()].filter((s) => s.pair === pair.name && s.className === cls.name).length;
    if (this.sessions.size >= MAX_SESSIONS || (params?.sessions !== undefined && mine >= params.sessions)) return this.refuse(p, 'session limit reached', where, true);
    count();
    c.sessions++;
    const now = this.host.now();
    const s: ZoneSession = {
      id: this.nextId++, protocol: p.kind, pair: pair.name, className: cls.name, service: serviceOf(p), from: a, to: b,
      src: p.src, srcPort: portOf(p, 'src')!, dst: p.dst, dstPort: portOf(p, 'dst')!,
      state: p.kind === 'tcp' && p.flags !== 'syn' ? 'open' : 'opening', fins: { initiator: false, responder: false },
      bytes: { initiator: bytes, responder: 0 }, created: now, last: now, ...(cls.params !== undefined ? { params: cls.params } : {}),
    };
    this.sessions.set(s.id, s);
    for (const k of this.wire(s)) this.index.set(k, s);
    if (params?.audit) this.host.log(`%FW-6-SESS_AUDIT_TRAIL_START: (target:class)-(${s.pair}:${s.className}):Start ${s.service} session: initiator (${s.src}:${s.srcPort}) -- responder (${s.dst}:${s.dstPort})`);
    return true;
  }

  private wire(s: ZoneSession): [string, string] {
    return [key(s.protocol, s.src, s.srcPort, s.dst, s.dstPort), key(s.protocol, s.dst, s.dstPort, s.src, s.srcPort)];
  }

  private find(p: IpPacket): ZoneSession | undefined {
    const [sport, dport] = [portOf(p, 'src'), portOf(p, 'dst')];
    return sport === undefined || dport === undefined ? undefined : this.index.get(key(p.kind, p.src, sport, p.dst, dport));
  }

  /** How long a session may be silent, in milliseconds. */
  limit(s: ZoneSession): number {
    const t = { ...PARAM_DEFAULTS, ...Object.fromEntries(Object.entries(this.params.get(s.params ?? '') ?? {}).filter(([, v]) => typeof v === 'number')) } as Record<keyof typeof PARAM_DEFAULTS, number>;
    if (s.protocol === 'icmp') return t.icmpIdle * 1000;
    if (s.protocol === 'udp') return t.udpIdle * 1000;
    return (s.state === 'opening' ? t.synWait : s.state === 'closing' ? t.finWait : t.tcpIdle) * 1000;
  }

  end(s: ZoneSession): void {
    if (!this.sessions.delete(s.id)) return;
    for (const k of this.wire(s)) if (this.index.get(k) === s) this.index.delete(k);
    if (this.params.get(s.params ?? '')?.audit) this.host.log(`%FW-6-SESS_AUDIT_TRAIL: (target:class)-(${s.pair}:${s.className}):Stop ${s.service} session: initiator (${s.src}:${s.srcPort}) sent ${s.bytes.initiator} bytes -- responder (${s.dst}:${s.dstPort}) sent ${s.bytes.responder} bytes`);
  }

  clear(which: (s: ZoneSession) => boolean = () => true): void {
    for (const s of [...this.sessions.values()].filter(which)) this.end(s);
  }

  tick(): void {
    const now = this.host.now();
    this.clear((s) => now - s.last >= this.limit(s));
  }
}
