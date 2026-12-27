import type { Packet } from './frames';
import type { Device, Interface } from '../devices/device';

/** Where a packet ended, and why the device did not pass it on. */
export interface Drop {
  device: Device;
  iface?: Interface;
  /** The address asked for in vain, for an ARP request or a neighbor solicitation without an answer. */
  asked?: string;
  why: string;
  packet?: Packet;
  /** The VLAN a switch had the frame in. */
  vlan?: number;
}

const LIMIT = 4_000;

/**
 * Notes where packets are dropped while somebody watches, so a failed ping can be explained by what the
 * network really did. Real devices drop most packets without a word. Off, it costs one comparison.
 */
class FateRecorder {
  private log?: Drop[];

  get watching(): boolean {
    return this.log !== undefined;
  }

  /** Everything dropped anywhere while `run` lasts. */
  watch(run: () => void): Drop[] {
    const outer = this.log;
    const mine: Drop[] = (this.log = []);
    try {
      run();
    } finally {
      this.log = outer;
    }
    return mine;
  }

  /** `why` is only worked out when somebody watches. */
  drop(device: Device, iface: Interface | undefined, packet: Packet | undefined, why: string | (() => string), more: Pick<Drop, 'asked' | 'vlan'> = {}): void {
    if (!this.log || this.log.length >= LIMIT) return;
    this.log.push({ device, iface, packet, why: typeof why === 'string' ? why : why(), ...more });
  }
}

export const packetFate = new FateRecorder();
