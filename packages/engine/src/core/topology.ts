import { Scheduler } from './scheduler';
import { onFresh } from './fresh';
import { LatencyModel, frameBytes, type LinkConditions } from './latency';
import type { Frame } from './frames';
import type { Device, Interface } from '../devices/device';
import { signalErrors, signalFault } from './signal';
import { PORT_TYPES, cageOf, isCopper, sameFormFactor } from '../devices/ports';

export { fitOptic } from '../devices/ports';

let linkCounter = 0;
onFresh(() => (linkCounter = 0));

/** Broadcast and multicast MAC addresses have the lowest bit of the first byte set. */
function isGroup(mac: string): boolean {
  return (parseInt(mac.slice(0, 2), 16) & 1) === 1;
}

/**
 * Copper Ethernet cable wiring. Hosts and routers transmit on the pins switches receive on (MDI
 * vs MDI-X), so unlike devices take a straight-through cable and like devices a crossover.
 * Auto-MDIX on either end swaps the pairs itself, so the wrong cable only matters when both
 * ends have it turned off (`no mdix auto`).
 */
export type CableType = 'straight' | 'crossover' | 'fiber-sm' | 'fiber-mm' | 'sfp-dac';

export interface Link {
  id: string;
  a: Interface;
  b: Interface;
  cable: CableType;
  /** Length, extra delay, jitter and loss of a WAN circuit. Unset is a short patch cable. */
  conditions?: LinkConditions;
}

/** Which pin-out a port uses: switch ports are MDI-X, everything else (PCs, routers, APs) is MDI. */
export function portWiring(i: Interface): 'mdi' | 'mdix' {
  return i.device.kind === 'switch' ? 'mdix' : 'mdi';
}

/** The cable the textbook rule picks: like devices crossover, unlike devices straight-through. */
export function correctCable(a: Interface, b: Interface): CableType {
  // Two empty cages are taken for a fiber job; a copper module makes a cage an RJ45 port.
  if (!isCopper(a) && !isCopper(b)) return (a.transceiver??b.transceiver)?.fiber==='sm'?'fiber-sm':'fiber-mm';
  return portWiring(a) === portWiring(b) ? 'crossover' : 'straight';
}

/** The cable to reach for when nobody says which: a direct attach cable between two empty cages that take one. */
export function handyCable(a: Interface, b: Interface): CableType {
  const [ca, cb] = [cageOf(a), cageOf(b)];
  return ca && cb && !a.transceiver && !b.transceiver && sameFormFactor(ca, cb) ? 'sfp-dac' : correctCable(a, b);
}

export function compatibleMedia(a: Interface, b: Interface, cable: CableType): boolean {
  const copper = isCopper(a);
  return copper === isCopper(b) && (cable === 'straight' || cable === 'crossover') === copper;
}

/** Why a cable carries nothing: the wrong plug or module, or a signal that does not get across. */
export function mediaFault(link: Pick<Link,'a'|'b'|'cable'|'conditions'>): string|undefined {
  return plugFault(link) ?? signalFault(link);
}

function plugFault({a,b,cable}: Pick<Link,'a'|'b'|'cable'>): string|undefined {
  const fiber=cable==='fiber-mm'||cable==='fiber-sm';
  if (!compatibleMedia(a,b,cable)) return 'Cable and port media mismatch';
  const cages = [cageOf(a), cageOf(b)] as const;
  if (cages[0] && cages[1] && cable==='sfp-dac' && !sameFormFactor(cages[0], cages[1])) return `A direct attach cable does not fit both ${PORT_TYPES[cages[0]].label} and ${PORT_TYPES[cages[1]].label}`;
  if (cable==='sfp-dac' && (a.transceiver || b.transceiver)) return 'Remove both optical modules before installing a direct attach cable';
  if (!fiber) return;
  if (!a.transceiver || !b.transceiver) return 'Missing SFP transceiver';
  if (a.transceiver.type!==b.transceiver.type || a.transceiver.wavelength!==b.transceiver.wavelength) return `Incompatible SFP transceivers: ${a.transceiver.type} and ${b.transceiver.type}`;
  if (cable!=='fiber-'+a.transceiver.fiber || a.transceiver.fiber!==b.transceiver.fiber) return 'Fiber mismatch: '+a.transceiver.type+' requires '+a.transceiver.fiber.toUpperCase();
}

export function cableWorks(link: Link): boolean {
  if (mediaFault(link)) return false;
  if (link.cable !== 'straight' && link.cable !== 'crossover') return true;
  return link.cable === correctCable(link.a, link.b) || link.a.mdix !== false || link.b.mdix !== false;
}

export interface TraceEntry {
  /** Frame number, counting from 1 since the topology was built. Keeps counting when old entries are trimmed. */
  no: number;
  at: number;
  /** The cable the frame crossed, or `air:<ap id>` for a wireless hop. */
  link: string;
  from: string; // "SW1 Gi0/1"
  to: string;
  frame: Frame;
}

/** While the clock runs on its own, the network re-converges this often (in virtual ms). */
export const CONVERGE_EVERY_MS = 30_000;

/**
 * Rounds a convergence may take. It stops as soon as nothing changes; the limit is for RIP, whose news
 * travels one router per round (up to 15) and whose lost routes are held down, and for real loops.
 */
export const MAX_ROUNDS = 40;

/** The trace keeps this many recent frames; older ones are dropped in chunks. */
export const TRACE_LIMIT = 20_000;

/** Frames on their way at once. Beyond this every buffer is full (a forwarding loop) and frames are dropped. */
export const MAX_IN_FLIGHT = 4_000;

/** Events one run may take before it counts as a forwarding loop. */
const RUN_LIMIT = 10_000;

/** Owns devices, cables and the clock. The UI and the lab grader talk to the network through this. */
export class Topology {
  readonly scheduler = new Scheduler();
  /** Works out how long every frame takes, from port speeds, frame sizes and cable conditions. */
  readonly latency = new LatencyModel();
  /** Keyed by `Device.id`, so renaming a device with `hostname` does not orphan it. */
  readonly devices = new Map<string, Device>();
  readonly links: Link[] = [];
  /** Recent frames that crossed a cable, in order (up to `TRACE_LIMIT`). Feeds the packet capture panel. */
  readonly trace: TraceEntry[] = [];
  private framesSeen = 0;

  add<T extends Device>(device: T): T {
    if (this.find(device.hostname)) throw new Error(`Duplicate hostname ${device.hostname}`);
    this.devices.set(device.id, device);
    device.attach(this);
    return device;
  }

  find(hostname: string): Device | undefined {
    const wanted = hostname.toLowerCase();
    return [...this.devices.values()].find((d) => d.hostname.toLowerCase() === wanted);
  }

  /** Looks a device up by hostname (case-insensitive) or by id. */
  get(hostnameOrId: string): Device {
    const d = this.devices.get(hostnameOrId) ?? this.find(hostnameOrId);
    if (!d) throw new Error(`No device named ${hostnameOrId}`);
    return d;
  }

  remove(device: Device): void {
    for (const link of this.links.filter((l) => l.a.device === device || l.b.device === device)) this.disconnect(link);
    this.devices.delete(device.id);
  }

  /** Cables two ports. With no `cable`, the right one for the device pair is used. */
  connect(a: Interface, b: Interface, cable: CableType = correctCable(a, b)): Link {
    if (!['straight','crossover','fiber-mm','fiber-sm','sfp-dac'].includes(cable)) throw new Error('Unknown cable');
    if (a.link || b.link) throw new Error('Interface already cabled');
    if (a.device === b.device) throw new Error('Cannot cable a device to itself');
    if (!a.device.takesCable(a) || !b.device.takesCable(b)) throw new Error('Only physical ports take a cable');
    const link: Link = { id: `link${++linkCounter}`, a, b, cable };
    a.link = link;
    b.link = link;
    this.links.push(link);
    for (const i of [a, b]) i.device.plugged(i, true);
    return link;
  }

  disconnect(link: Link): void {
    const i = this.links.indexOf(link);
    if (i < 0) return;
    this.links.splice(i, 1);
    link.a.link = undefined;
    link.b.link = undefined;
    for (const i of [link.a, link.b]) i.device.plugged(i, false);
  }

  /** Called by a device to put a frame on the wire. Delivery happens on a later tick. */
  transmit(from: Interface, frame: Frame): void {
    const link = from.link;
    if (!link || !from.isUp) return;
    const to = link.a === from ? link.b : link.a;
    if (!to.isUp) return;
    this.deliver(from, to, link.id, frame);
  }

  /**
   * Sends a frame over the air between two radios: a client and the AP it is associated with.
   * There is no cable, so the AP names the channel; the capture panel shows it as `air:<ap id>`.
   */
  transmitAir(from: Interface, to: Interface, channel: string, frame: Frame): void {
    if (!from.adminUp || !to.adminUp) return;
    this.deliver(from, to, channel, frame);
  }

  private deliver(from: Interface, to: Interface, link: string, frame: Frame): void {
    const air = link.startsWith('air');
    const bytes = frameBytes(frame);
    from.counters.out++;
    from.counters.outBytes += bytes;
    from.counters.lastOut = this.scheduler.now;
    if (isGroup(frame.dst)) from.counters.outGroup++;
    from.device.watchFrame?.('out', from, frame);
    if (this.scheduler.pending >= MAX_IN_FLIGHT) return void to.counters.lost++;
    const at = this.latency.arrival(this.scheduler.now, from, to, frame, air, air ? undefined : from.link?.conditions, air || !from.link ? 0 : signalErrors(from.link));
    if (at === undefined) return void to.counters.lost++;
    this.scheduler.schedule(at - this.scheduler.now, `${from.fullName} -> ${to.fullName}`, () => {
      // Drop frames whose wired link was unplugged or whose endpoints went down/powered-off while in flight.
      if (!link.startsWith('air')) {
        if (from.link?.id !== link || to.link?.id !== link || !from.isUp || !to.isUp) return;
      } else if (!from.device.powered || !to.device.powered) {
        return;
      }
      this.trace.push({ no: ++this.framesSeen, at: this.scheduler.now, link, from: from.fullName, to: to.fullName, frame });
      if (this.trace.length > TRACE_LIMIT + 1000) this.trace.splice(0, this.trace.length - TRACE_LIMIT);
      to.counters.in++;
      to.counters.inBytes += bytes;
      to.counters.lastIn = this.scheduler.now;
      if (isGroup(frame.dst)) to.counters.inGroup++;
      to.device.watchFrame?.('in', to, frame);
      // Radio receivers learn who sent the frame; a cable already says that.
      to.device.receive(to, frame, link.startsWith('air') ? from : undefined);
    });
  }

  /**
   * Lets `ms` of virtual time pass, as the web app does once a second of real time. Devices run
   * their timers (a scheduled reload, errdisable recovery), and every 30 seconds the control plane
   * re-converges so neighbor holdtimes stay fresh. Returns true when the network may have changed.
   */
  advance(ms: number): boolean {
    const before = this.scheduler.now;
    this.scheduler.advanceTo(before + ms);
    let fired = false;
    for (const d of [...this.devices.values()]) {
      if (d.powered) fired = d.runTimers() || fired;
    }
    const periodic = Math.floor(this.scheduler.now / CONVERGE_EVERY_MS) !== Math.floor(before / CONVERGE_EVERY_MS);
    if (fired || periodic) this.converge();
    return fired || periodic;
  }

  run(): number {
    return this.scheduler.runUntilIdle(RUN_LIMIT);
  }

  private held = 0;

  /**
   * Runs `build` without letting the network react in between, then converges once: a saved lab
   * powers on as a whole, not one configuration line at a time.
   */
  hold<T>(build: () => T): T {
    this.held++;
    try {
      return build();
    } finally {
      if (--this.held === 0) this.converge();
    }
  }

  /** Runs `change` as part of a convergence that is already under way: nothing converges inside it. */
  quiet<T>(change: () => T): T {
    this.held++;
    try {
      return change();
    } finally {
      this.held--;
    }
  }

  /**
   * While spanning tree is working something out, two ends of a cable may both think they should forward.
   * Real switches block meanwhile (the forward delay, or the RSTP handshake). Here bundles and spanning
   * tree run to an answer first, and the traffic already on its way waits for them.
   */
  private openSwitches(maxRounds: number): void {
    const devices = [...this.devices.values()].filter((d) => d.powered);
    if (devices.every((d) => d.switchingReady)) return;
    this.scheduler.before(() => {
      for (let round = 0; round < maxRounds; round++) {
        for (const d of devices) d.tickSwitching();
        this.run();
        let changed = false;
        for (const d of devices) changed = d.settleSwitching() || changed;
        if (!changed) return;
      }
    });
  }

  /**
   * Lets control-plane protocols (OSPF) catch up after a change. Each round stands in for one
   * hello interval: every device sends its periodic messages, the network runs, then each device
   * reacts (expires silent neighbors, elects a DR, floods LSAs, runs SPF). Rounds repeat until
   * nothing changes, so the CLI and the grader always see a converged network.
   */
  converge(maxRounds = MAX_ROUNDS): void {
    if (this.held) return;
    this.openSwitches(maxRounds);
    // In a storm nothing settles, however many rounds it gets.
    let storms = this.run() >= RUN_LIMIT ? 1 : 0;
    for (let round = 0; round < maxRounds && storms < 3; round++) {
      for (const d of this.devices.values()) {
        if (d.powered) d.tick();
      }
      if (this.run() >= RUN_LIMIT) storms++;
      let changed = false;
      for (const d of this.devices.values()) {
        if (d.powered) changed = d.settle() || changed;
      }
      this.openSwitches(maxRounds);
      this.run();
      if (!changed) break;
    }
  }
}
