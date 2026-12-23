import type { MacAddress } from '../core/addressing';
import type { FailoverMessage } from '../core/frames';
import type { Interface } from '../devices/device';
import { digest } from '../core/digest';

/**
 * Active/standby failover: two firewalls act as one. The active unit owns the addresses and MAC
 * addresses everybody uses; the standby copies its configuration, connections and tunnels, and
 * takes over when the active unit goes silent or has fewer working interfaces.
 */

export type FailoverRole = FailoverMessage['role'];

export interface FailoverHost {
  now(): number;
  log(line: string): void;
  hostname(): string;
  interfaces(): Interface[];
  /** The configuration both units share, without the lines that say which unit this is. */
  sharedConfig(): string;
  applyConfig(text: string): void;
  send(iface: Interface, msg: FailoverMessage): void;
  /** Puts the addresses of the new role on the interfaces and tells the switches. */
  takeRole(active: boolean, macs: Record<string, MacAddress>): void;
  exportState(): unknown;
  importState(state: unknown): void;
}

export class Failover {
  enabled = false;
  unit: 'primary' | 'secondary' = 'secondary';
  /** `failover lan interface <name> <interface>`: the link between the two units. */
  link?: { name: string; iface: string };
  /** `failover interface ip`: the addresses of that link. */
  linkIp?: { active: string; standby: string; mask: string };
  /** Interfaces left out of the health check (`no monitor-interface <nameif>`). */
  readonly unmonitored = new Set<string>();
  role: FailoverRole = 'negotiation';
  since = 0;
  lastReason = 'Never';
  switches = 0;
  /** `show failover history`, oldest first. */
  readonly history: { at: number; from: string; to: string; reason: string }[] = [];
  peer?: FailoverMessage;
  private term = 0;
  private heard = false;
  private yielding = false;
  private ownMacs: Record<string, MacAddress> = {};
  private peerMacs: Record<string, MacAddress> = {};
  private incoming?: string;
  private syncedDigest = '';
  /** Rounds spent looking for the other unit. */
  private looking = 0;

  constructor(private readonly host: FailoverHost) {}

  /** True for the unit that must not pass traffic or speak routing protocols. */
  get passive(): boolean {
    return this.enabled && this.role !== 'active';
  }

  private monitored(): Interface[] {
    return this.host.interfaces().filter((i) => i.nameif && !this.unmonitored.has(i.nameif) && i.adminUp);
  }

  get health(): number {
    return this.monitored().filter((i) => i.isUp).length;
  }

  /** Interfaces that should be up and are not. One that was shut down on purpose is not a failure. */
  get failures(): number {
    return this.monitored().filter((i) => !i.isUp).length;
  }

  /** The primary's burned-in addresses are the ones in use, whichever unit is active. */
  private macsFor(active: boolean): Record<string, MacAddress> {
    const mine = this.unit === 'primary' ? this.ownMacs : this.peerMacs;
    const theirs = this.unit === 'primary' ? this.peerMacs : this.ownMacs;
    return Object.keys(active ? mine : theirs).length ? (active ? mine : theirs) : this.ownMacs;
  }

  enable(): void {
    if (this.enabled) return;
    if (!this.link) throw new Error('Configure "failover lan interface <name> <interface>" first');
    this.enabled = true;
    this.ownMacs = Object.fromEntries(this.host.interfaces().filter((i) => i.kind === 'physical').map((i) => [i.name, i.mac]));
    Object.assign(this, { role: 'negotiation', looking: 0, peer: undefined, term: 0, peerMacs: {}, since: this.host.now() });
    this.host.takeRole(false, this.ownMacs);
  }

  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.host.takeRole(true, this.ownMacs);
    this.role = 'negotiation';
    this.peer = undefined;
  }

  /** Still looking for the other unit: the interfaces stay quiet, their addresses may be in use. */
  get negotiating(): boolean {
    return this.enabled && this.role === 'negotiation';
  }

  /** `failover active` on the standby, `no failover active` on the active unit. */
  request(active: boolean): void {
    if (!this.enabled) throw new Error('Failover is not enabled');
    if (active && this.role !== 'active') this.become('active', 'Set by the config command', this.term + 1);
    else if (!active && this.role === 'active') {
      if (!this.peer) throw new Error('No standby unit to hand over to');
      this.yielding = true;
    }
  }

  private message(extra: Partial<FailoverMessage> = {}): FailoverMessage {
    return { unit: this.unit, hostname: this.host.hostname(), role: this.role, term: this.term, health: this.health, failures: this.failures, ...(this.yielding ? { yield: true } : {}), macs: this.ownMacs, configDigest: digest(this.host.sharedConfig()), ...extra };
  }

  linkInterface(): Interface | undefined {
    return this.host.interfaces().find((i) => i.name === this.link?.iface);
  }

  tick(): void {
    if (!this.enabled) return;
    this.heard = false;
    const link = this.linkInterface();
    const plain = this.message();
    // The state of the connections only goes over the failover link.
    if (link?.isUp) this.host.send(link, this.role === 'active' ? { ...plain, state: this.host.exportState() } : plain);
    for (const i of this.host.interfaces()) if (i !== link && i.nameif && i.isUp) this.host.send(i, plain);
  }

  receive(iface: Interface, m: FailoverMessage): void {
    if (!this.enabled) return;
    if (m.unit === this.unit) {
      if (this.lastReason !== 'conflict') this.host.log(`%FW-1-105020: (${this.unitName}) Both units are configured as ${this.unit}`);
      this.lastReason = 'conflict';
      return;
    }
    this.heard = true;
    this.peer = m;
    this.peerMacs = m.macs;
    if (m.config !== undefined) this.incoming = m.config;
    if (m.state !== undefined && this.role !== 'active' && iface === this.linkInterface()) this.host.importState(m.state);
  }

  /** Copies a connection to the other unit as soon as it opens or closes. */
  replicate(): void {
    const link = this.linkInterface();
    if (this.enabled && this.role === 'active' && this.peer && link?.isUp) this.host.send(link, this.message({ state: this.host.exportState() }));
  }

  private get unitName(): string {
    return this.unit === 'primary' ? 'Primary' : 'Secondary';
  }

  private become(role: FailoverRole, reason: string, term = this.term): void {
    const was = this.role;
    this.role = role;
    this.term = term;
    this.yielding = false;
    this.since = this.host.now();
    this.lastReason = reason;
    if (was !== 'negotiation') this.switches++;
    const title = (r: FailoverRole) => (r === 'active' ? 'Active' : r === 'standby' ? 'Standby Ready' : 'Negotiation');
    this.history.push({ at: this.since, from: title(was), to: title(role), reason });
    if (this.history.length > 60) this.history.shift();
    this.host.takeRole(role === 'active', this.macsFor(role === 'active'));
    this.host.log(role === 'active' ? `%FW-1-104001: (${this.unitName}) Switching to ACTIVE - ${reason}.` : `%FW-1-104002: (${this.unitName}) Switching to STANDBY - ${reason}.`);
  }

  settle(): boolean {
    if (!this.enabled) return false;
    const peer = this.heard ? this.peer : undefined;
    const before = this.role;
    if (!peer && this.peer) {
      this.host.log(`%FW-1-105043: (${this.unitName}) Failover interface failed: no hello from the other unit`);
      this.peer = undefined;
    }
    const theirs = peer?.role === 'active';
    if (this.role === 'negotiation') {
      if (theirs) this.become('standby', 'Detected an Active mate', peer!.term);
      // Give the cables and switches a moment before deciding that there is nobody else.
      else if (peer ? this.unit === 'primary' : ++this.looking > 2) this.become('active', peer ? 'Primary unit, no Active mate' : 'No Active mate detected', this.term + 1);
      return true;
    }
    if (this.role === 'active' && theirs) {
      const wins = this.term > peer!.term || (this.term === peer!.term && this.unit === 'primary');
      if (!wins) this.become('standby', 'Other unit is active with a newer state', peer!.term);
    } else if (this.role !== 'active') {
      if (!peer) {
        if (this.health > 0) this.become('active', 'No hello from the active unit', this.term + 1);
        else this.role = 'failed';
      } else if (theirs && (peer.yield || (this.failures < peer.failures && this.health > peer.health))) {
        this.become('active', peer.yield ? 'Other unit wants me Active' : 'Other unit has more failed interfaces', Math.max(this.term, peer.term) + 1);
      } else if (!theirs && peer.role !== 'negotiation' && this.unit === 'primary') this.become('active', 'No Active mate', Math.max(this.term, peer.term) + 1);
      else if (theirs) {
        this.term = peer.term;
        const role = this.failures > peer.failures ? 'failed' : 'standby';
        if (role !== this.role) {
          this.role = role;
          this.host.log(role === 'failed' ? `%FW-1-105006: (${this.unitName}) Standby unit has failed interfaces` : `%FW-1-105003: (${this.unitName}) Standby unit is ready`);
        }
      }
    }
    return this.sync(peer) || this.role !== before;
  }

  /** `write standby`: send the configuration once more, whatever the other unit says it runs. */
  resync(): void {
    const link = this.linkInterface();
    if (this.role !== 'active' || !link?.isUp) throw new Error('Only the active unit copies its configuration, over the failover link');
    this.host.send(link, this.message({ config: this.host.sharedConfig() }));
  }

  /** The active unit sends its configuration whenever the other one runs something else. */
  private sync(peer: FailoverMessage | undefined): boolean {
    if (this.role === 'active' && peer && peer.role !== 'active' && peer.role !== 'negotiation') {
      const config = this.host.sharedConfig();
      const mine = digest(config);
      if (peer.configDigest === mine) {
        this.syncedDigest = '';
        return false;
      }
      const link = this.linkInterface();
      // A configuration the other unit cannot take is offered once, not for ever.
      const attempt = `${mine}|${peer.configDigest}`;
      if (!link?.isUp || attempt === this.syncedDigest) return false;
      this.syncedDigest = attempt;
      this.host.log(`%FW-6-720027: (${this.unitName}) Beginning configuration replication: Sending to mate.`);
      this.host.send(link, this.message({ config }));
      return true;
    }
    if (this.role !== 'active' && this.incoming !== undefined) {
      const text = this.incoming;
      this.incoming = undefined;
      this.host.applyConfig(text);
      this.host.log(`%FW-6-720028: (${this.unitName}) Configuration replication from mate complete.`);
      return true;
    }
    return false;
  }

  config(): string[] {
    const out: string[] = [];
    if (this.link || this.enabled || this.unit === 'primary') out.push(`failover lan unit ${this.unit}`);
    if (this.link) out.push(`failover lan interface ${this.link.name} ${this.link.iface}`);
    if (this.link && this.linkIp) out.push(`failover interface ip ${this.link.name} ${this.linkIp.active} ${this.linkIp.mask} standby ${this.linkIp.standby}`);
    for (const n of this.unmonitored) out.push(`no monitor-interface ${n}`);
    if (this.enabled) out.push('failover');
    return out;
  }
}
