import type { Ipv4Address } from '../core/addressing';
import type { BfdMessage } from '../core/frames';
import type { Interface } from '../devices/device';

/** `bfd interval <ms> min_rx <ms> multiplier <n>` on an interface. */
export interface BfdTimers {
  interval: number;
  minRx: number;
  multiplier: number;
}

export type BfdClient = 'OSPF' | 'EIGRP' | 'BGP' | 'STATIC' | 'IS-IS' | 'HSRP';

export interface BfdSession {
  iface: Interface;
  address: Ipv4Address;
  state: 'Down' | 'Init' | 'Up';
  local: number;
  remote: number;
  clients: Set<BfdClient>;
  heard: boolean;
  farTimers?: BfdTimers;
  since: number;
  sent: number;
  received: number;
}

export interface BfdHost {
  now(): number;
  log(line: string): void;
  /** Neighbors that a routing protocol wants watched. */
  wanted(): { iface: Interface; address: Ipv4Address; client: BfdClient }[];
  send(iface: Interface, to: Ipv4Address, m: BfdMessage): void;
  /** The session broke: the protocols drop their neighbor. */
  lost(iface: Interface, address: Ipv4Address, clients: Set<BfdClient>): void;
}

/**
 * Bidirectional forwarding detection (asynchronous mode). A session exists while a protocol that
 * asked for it has the neighbor. A round of the control plane stands for the detection time.
 */
export class Bfd {
  readonly sessions = new Map<string, BfdSession>();
  private next = 1;

  constructor(private readonly host: BfdHost) {}

  tick(): void {
    const wanted = this.host.wanted().filter((w) => w.iface.bfd && w.iface.isUp && w.iface.ip);
    const keys = new Set(wanted.map((w) => `${w.iface.name}|${w.address}`));
    // A neighbor that is gone from its protocol for another reason needs no session, once this one is down.
    for (const [k, s] of this.sessions) if (!keys.has(k) && s.state === 'Up') this.sessions.delete(k);
    for (const [k, s] of this.sessions) if (!keys.has(k) && !s.clients.has('BGP') && !s.clients.has('STATIC')) this.sessions.delete(k);
    for (const s of this.sessions.values()) {
      s.clients.clear();
      s.heard = false;
    }
    for (const w of wanted) {
      const key = `${w.iface.name}|${w.address}`;
      let s = this.sessions.get(key);
      if (!s) this.sessions.set(key, (s = { iface: w.iface, address: w.address, state: 'Down', local: this.next++, remote: 0, clients: new Set(), heard: false, since: this.host.now(), sent: 0, received: 0 }));
      s.clients.add(w.client);
    }
    for (const s of this.sessions.values()) this.say(s);
  }

  private say(s: BfdSession): void {
    s.sent++;
    this.host.send(s.iface, s.address, { state: s.state, mine: s.local, yours: s.remote, ...s.iface.bfd! });
  }

  receive(iface: Interface, from: Ipv4Address, m: BfdMessage): void {
    const s = this.sessions.get(`${iface.name}|${from}`);
    if (!s || !iface.bfd) return;
    s.received++;
    s.heard = true;
    s.remote = m.mine;
    s.farTimers = { interval: m.interval, minRx: m.minRx, multiplier: m.multiplier };
    const was = s.state;
    if (was === 'Down') s.state = m.state === 'Down' ? 'Init' : m.state === 'Init' ? 'Up' : 'Down';
    else if (was === 'Init') s.state = m.state === 'Down' ? 'Init' : 'Up';
    else if (m.state === 'Down') return this.down(s, 'Neighbor Signaled Session Down');
    if (s.state === was) return;
    s.since = this.host.now();
    if (s.state === 'Up') this.host.log(`%BFDFSM-6-BFD_SESS_UP: BFD-SYSLOG: BFD session ld:${s.local} handle:${s.local} is going UP`);
    this.say(s);
  }

  settle(): boolean {
    let changed = false;
    for (const s of this.sessions.values()) {
      if (s.state === 'Down' || (s.heard && s.iface.isUp)) continue;
      if (s.state === 'Up') this.down(s, 'ECHO FAILURE');
      else s.state = 'Down';
      changed = true;
    }
    return changed;
  }

  private down(s: BfdSession, reason: string): void {
    s.state = 'Down';
    s.since = this.host.now();
    this.host.log(`%BFDFSM-6-BFD_SESS_DOWN: BFD-SYSLOG: BFD session ld:${s.local} handle:${s.local},is going Down Reason: ${reason}`);
    this.host.lost(s.iface, s.address, s.clients);
  }
}
