import type { Frame } from '../core/frames';
import type { Interface } from '../devices/device';
import type { SpanSession } from '../services/system-extras';

export interface SpanHost {
  readonly sessions: Map<number, SpanSession>;
  findIface(name: string): Interface | undefined;
  members(po: Interface): Interface[];
  send(port: Interface, frame: Frame): void;
  /** Puts a copy into a remote SPAN VLAN. */
  flood(vlan: number, frame: Frame): void;
}

/** SPAN and RSPAN: copies of what passes a port or a VLAN go to a port, or into a VLAN that carries them on. */
export class Span {
  private copying = false;

  constructor(private readonly host: SpanHost) {}

  /** A port that receives copies takes no part in switching. */
  isDestination(port: Interface): boolean {
    for (const s of this.host.sessions.values()) if (s.destination === port.name && !s.ingress) return true;
    return false;
  }

  /** `vlan`: the VLAN the frame is in on this switch, when that is known. */
  copy(port: Interface, dir: 'rx' | 'tx', frame: Frame, vlan?: number): void {
    if (this.copying || !this.host.sessions.size) return;
    for (const s of this.host.sessions.values()) {
      if (!s.destination && s.remote === undefined) continue;
      if (s.filter && (vlan === undefined || !s.filter.includes(vlan))) continue;
      const seen =
        s.sources.some((x) => (x.direction === 'both' || x.direction === dir) && this.covers(x.name, port)) ||
        (vlan !== undefined && (s.vlans ?? []).some((x) => x.vlan === vlan && (x.direction === 'both' || x.direction === dir))) ||
        (dir === 'rx' && s.sourceRemote !== undefined && vlan === s.sourceRemote);
      if (seen) this.deliver(s, port, frame);
    }
  }

  private covers(name: string, port: Interface): boolean {
    if (name === port.name) return true;
    const i = this.host.findIface(name);
    return i?.kind === 'port-channel' && this.host.members(i).includes(port);
  }

  private deliver(s: SpanSession, from: Interface, frame: Frame): void {
    this.copying = true;
    try {
      const { vlan: _tag, ...bare } = frame;
      if (s.remote !== undefined) this.host.flood(s.remote, bare);
      const to = s.destination === undefined ? undefined : this.host.findIface(s.destination);
      if (to?.isUp && to !== from) this.host.send(to, s.replicate ? frame : bare);
    } finally {
      this.copying = false;
    }
  }
}

