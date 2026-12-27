import type { MacAddress } from '../core/addressing';
import type { BpduPacket, BridgeId } from '../core/frames';
import { shortName, type Interface } from '../devices/device';

export type StpMode = 'pvst' | 'rapid-pvst' | 'mst';
export type StpRole = 'root' | 'designated' | 'alternate' | 'backup';

/** IOS default bridge priority, before the VLAN is added as the system ID extension. */
export const DEFAULT_BRIDGE_PRIORITY = 32768;
export const DEFAULT_PORT_PRIORITY = 128;
/** BPDUs that have crossed this many bridges are discarded, so stale root information dies out. */
export const MAX_AGE = 20;

export interface StpPort {
  role: StpRole;
  cost: number;
  portId: { priority: number; number: number };
  /** PortFast port that has not heard a BPDU. */
  edge: boolean;
  /** Root guard heard a superior BPDU here, so the port is blocked (root-inconsistent). */
  rootInconsistent: boolean;
  /** Loop guard: BPDUs stopped coming on a port that lived from them. */
  loopInconsistent?: boolean;
  /** Bridge assurance: a network port that hears no switch. */
  assuranceInconsistent?: boolean;
  /** MST: the far end is outside the region. */
  boundary?: 'PVST' | 'RSTP';
}

export interface StpTimers {
  hello: number;
  maxAge: number;
  forward: number;
}

const TIMERS: StpTimers = { hello: 2, maxAge: 20, forward: 15 };

export interface MstRegion {
  name: string;
  revision: number;
  /** VLANs of every instance but 0, which has the rest. */
  instances: Map<number, Set<number>>;
}

const emptyRegion = (): MstRegion => ({ name: '', revision: 0, instances: new Map() });

/** Two switches are in one region when name, revision and this table agree. */
export function mstDigest(r: MstRegion): string {
  let h = [0x811c9dc5, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1];
  for (const [inst, vlans] of [...r.instances].sort(([a], [b]) => a - b)) for (const v of [...vlans].sort((a, b) => a - b)) h = h.map((x, k) => Math.imul(x ^ (inst * 4096 + v + k), 16777619) >>> 0);
  return `0x${h.map((x) => x.toString(16).toUpperCase().padStart(8, '0')).join('')}`;
}

export interface StpVlan {
  /** The VLAN, or the instance in MST mode. */
  vlan: number;
  timers: StpTimers;
  root: BridgeId;
  rootCost: number;
  rootPort?: Interface;
  /** Bridges between the root and us, carried in the BPDUs we send. */
  messageAge: number;
  ports: Map<Interface, StpPort>;
}

/** What the spanning tree needs from its switch. */
export interface StpHost {
  readonly bridgeMac: MacAddress;
  readonly log: string[];
  /** VLANs that exist on the switch. */
  vlanIds(): number[];
  /** Ports STP runs on: physical ports outside a bundle, plus port-channels that are up. */
  logicalPorts(): Interface[];
  carriesVlan(port: Interface, vlan: number): boolean;
  sendBpdu(port: Interface, bpdu: BpduPacket, vlan: number): void;
  /** Port cost from the link speed (short method: 1 Gb/s is 4, a 2-4 Gb/s bundle is 3). */
  defaultCost(port: Interface, long: boolean): number;
  portNumber(port: Interface): number;
  /** Forget MAC addresses in a VLAN after the topology changed (RSTP topology change flush), but those of one port. */
  flushMacs(vlan: number, except?: Interface): void;
}

interface Vector {
  root: BridgeId;
  cost: number;
  bridge: BridgeId;
  port: number;
}

export function compareBridge(a: BridgeId, b: BridgeId): number {
  return a.priority - b.priority || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);
}

const portKey = (p: { priority: number; number: number }) => p.priority * 4096 + p.number;

/** Lower is better at every step: root ID, cost to the root, sender bridge ID, sender port ID. */
function compareVector(a: Vector, b: Vector): number {
  return compareBridge(a.root, b.root) || a.cost - b.cost || compareBridge(a.bridge, b.bridge) || a.port - b.port;
}

/**
 * Per-VLAN spanning tree (PVST+ and Rapid PVST+). Each convergence round, designated ports send
 * BPDUs; at the end of the round every switch elects the root from what it heard, picks its root
 * port, and makes each other port designated (forwarding) or alternate (discarding).
 *
 * In MST mode there is one tree per instance instead, and switches with the same region
 * configuration share them; at the edge of the region every instance follows instance 0.
 *
 * Simplifications: the proposal/agreement handshake and the PVST+ listening and learning timers
 * are not modelled, so both modes converge as soon as the round ends. A BPDU not heard in a
 * round counts as lost, which stands in for max age expiry.
 */
export class SpanningTree {
  mode: StpMode = 'pvst';
  /** `no spanning-tree vlan <id>`. */
  readonly disabled = new Set<number>();
  /** `spanning-tree vlan <id> priority <n>`, without the system ID extension. */
  readonly priorities = new Map<number, number>();
  /** `spanning-tree portfast default`: access ports are edge ports unless told otherwise. */
  portfastDefault = false;
  /** `spanning-tree portfast bpduguard default`: BPDU guard on every operational edge port. */
  bpduGuardDefault = false;
  /** `spanning-tree portfast bpdufilter default`: edge ports send no BPDUs. */
  bpduFilterDefault = false;
  /** `spanning-tree loopguard default`. */
  loopGuardDefault = false;
  /** `spanning-tree pathcost method long`. */
  longCost = false;
  /** `spanning-tree vlan <id> hello-time|max-age|forward-time`; MST timers are under 0. */
  readonly timers = new Map<number, Partial<StpTimers>>();
  /** `spanning-tree mst configuration` and `spanning-tree mst <n> priority`. */
  region: MstRegion = emptyRegion();
  readonly mstPriorities = new Map<number, number>();
  /** The trees, by VLAN, or by instance in MST mode. */
  readonly vlans = new Map<number, StpVlan>();
  /** False until the first round has run, so a switch that never converged still forwards. */
  computed = false;
  /** Ports that heard a BPDU since they came up, and those with PVST+ or another region behind them. */
  private readonly switches = new Set<Interface>();
  private readonly boundary = new Map<Interface, 'PVST' | 'RSTP'>();
  private heard = new Map<number, Map<Interface, BpduPacket>>();
  /** Trees whose topology changed: how many bridges further the news has to go, and the port it came in by. */
  private news = new Map<number, { hops: number; from?: Interface }>();
  /** Ports that took part when the round began, per VLAN. */
  private readonly opened = new Map<number, Set<Interface>>();

  constructor(private readonly host: StpHost) {}

  /** The mode changed: every tree is worked out anew. */
  forget(): void {
    this.vlans.clear();
    this.boundary.clear();
    this.switches.clear();
  }

  get digest(): string {
    return mstDigest(this.region);
  }

  get mst(): boolean {
    return this.mode === 'mst';
  }

  enabled(vlan: number): boolean {
    return this.mst || !this.disabled.has(vlan);
  }

  /** The tree a VLAN follows: its own, or its instance. */
  treeOf(vlan: number): number {
    if (!this.mst) return vlan;
    for (const [inst, vlans] of this.region.instances) if (vlans.has(vlan)) return inst;
    return 0;
  }

  tree(vlan: number): StpVlan | undefined {
    return this.vlans.get(this.treeOf(vlan));
  }

  /** The VLANs that follow a tree. */
  vlansOf(tree: number): number[] {
    return this.mst ? this.host.vlanIds().filter((v) => this.treeOf(v) === tree) : [tree];
  }

  label(tree: number): string {
    return this.mst ? `MST${tree}` : `VLAN${String(tree).padStart(4, '0')}`;
  }

  ownTimers(tree: number): StpTimers {
    return { ...TIMERS, ...this.timers.get(this.mst ? 0 : tree) };
  }

  /** Neither sends nor hears BPDUs. */
  private filtered(port: Interface): boolean {
    return port.stp?.bpduFilter === true;
  }

  private loopGuard(port: Interface): boolean {
    return !port.stp?.guardRoot && (port.stp?.guardLoop ?? this.loopGuardDefault) && !this.portfast(port);
  }

  bridgeId(vlan: number): BridgeId {
    if (this.mst) return { priority: (this.mstPriorities.get(vlan) ?? DEFAULT_BRIDGE_PRIORITY) + vlan, mac: this.host.bridgeMac };
    return { priority: (this.priorities.get(vlan) ?? DEFAULT_BRIDGE_PRIORITY) + vlan, mac: this.host.bridgeMac };
  }

  isRoot(vlan: number): boolean {
    const st = this.vlans.get(vlan);
    return st !== undefined && compareBridge(st.root, this.bridgeId(vlan)) === 0;
  }

  portfast(port: Interface): boolean {
    return port.stp?.portfast ?? (this.portfastDefault && port.mode === 'access' && port.kind === 'physical');
  }

  bpduGuard(port: Interface): boolean {
    return port.stp?.bpduGuard ?? (this.bpduGuardDefault && this.portfast(port));
  }

  private own(port: Interface, tree: number) {
    return port.stp?.trees?.[`${this.mst ? 'mst' : 'vlan'} ${tree}`];
  }

  cost(port: Interface, tree: number): number {
    return this.own(port, tree)?.cost ?? port.stp?.cost ?? this.host.defaultCost(port, this.mst || this.longCost);
  }

  portId(port: Interface, tree: number): { priority: number; number: number } {
    return { priority: this.own(port, tree)?.priority ?? port.stp?.priority ?? DEFAULT_PORT_PRIORITY, number: this.host.portNumber(port) };
  }

  /** Can data frames in `vlan` enter and leave `port`? */
  forwarding(port: Interface, vlan: number): boolean {
    return this.open(port, this.treeOf(vlan));
  }

  /** The same by tree: a VLAN, or an instance in MST mode. */
  open(port: Interface, tree: number): boolean {
    if (!this.enabled(tree) || !this.computed || this.filtered(port)) return true;
    const info = this.vlans.get(tree)?.ports.get(port);
    // A port that came up since the last round waits for the next one, unless it is an edge port.
    if (!info) return this.portfast(port);
    return !info.rootInconsistent && !info.loopInconsistent && !info.assuranceInconsistent && (info.role === 'root' || info.role === 'designated');
  }

  /** VLANs this port discards in (for the topology view). */
  blockedVlans(port: Interface): number[] {
    return [...this.vlans.values()].filter((st) => st.ports.has(port) && !this.open(port, st.vlan)).flatMap((st) => (this.mst ? this.vlansOf(st.vlan).filter((v) => this.host.carriesVlan(port, v)) : [st.vlan]));
  }

  blocking(port: Interface): boolean {
    return this.blockedVlans(port).length > 0;
  }

  private participating(tree: number): Interface[] {
    return this.host.logicalPorts().filter((p) => p.isUp && (this.mst || this.host.carriesVlan(p, tree)));
  }

  private activeVlans(): number[] {
    if (this.mst) return [0, ...[...this.region.instances].filter(([, v]) => v.size).map(([k]) => k).sort((a, b) => a - b)];
    const up = this.host.logicalPorts().filter((p) => p.isUp);
    return this.host.vlanIds().filter((v) => this.enabled(v) && up.some((p) => this.host.carriesVlan(p, v)));
  }

  private sameRegion(m: NonNullable<BpduPacket['mst']>): boolean {
    return m.name === this.region.name && m.revision === this.region.revision && m.digest === mstDigest(this.region);
  }

  receive(port: Interface, bpdu: BpduPacket): void {
    if (this.filtered(port)) return;
    this.switches.add(port);
    let tree = bpdu.vlan;
    if (this.mst) {
      // Outside the region only the common tree counts: instance 0, or VLAN 1 of a PVST+ switch.
      const inside = bpdu.mst && this.sameRegion(bpdu.mst);
      if (inside) this.boundary.delete(port);
      else {
        this.boundary.set(port, bpdu.mst ? 'RSTP' : 'PVST');
        if (bpdu.vlan !== (bpdu.mst ? 0 : 1)) return;
        tree = 0;
      }
      if (tree !== 0 && !this.region.instances.has(tree)) return;
    } else {
      if (bpdu.mst) {
        if (bpdu.vlan !== 0) return;
        tree = 1;
      }
      if (!this.enabled(tree) || !this.host.carriesVlan(port, tree)) return;
    }
    if (bpdu.tc && this.open(port, tree)) {
      for (const v of this.vlansOf(tree)) this.host.flushMacs(v, port);
      const known = this.news.get(tree);
      // From two sides at once: then it goes out on every port.
      if (bpdu.tc > 1) this.news.set(tree, { hops: Math.max(bpdu.tc - 1, known?.hops ?? 0), from: known && known.from !== port ? undefined : port });
    }
    if (bpdu.tcn) return;
    let perVlan = this.heard.get(tree);
    if (!perVlan) this.heard.set(tree, (perVlan = new Map()));
    perVlan.set(port, bpdu);
  }

  /** Start of a round: forget last round's BPDUs and send ours out of every designated port. */
  tick(): void {
    this.heard.clear();
    this.opened.clear();
    const { news } = this;
    this.news = new Map();
    for (const p of [...this.switches, ...this.boundary.keys()]) {
      if (p.isUp) continue;
      this.switches.delete(p);
      this.boundary.delete(p);
    }
    const region = this.mst ? { name: this.region.name, revision: this.region.revision, digest: mstDigest(this.region) } : undefined;
    for (const vlan of this.activeVlans()) {
      const st = this.vlans.get(vlan);
      const me = this.bridgeId(vlan);
      const ports = this.participating(vlan);
      this.opened.set(vlan, new Set(ports));
      for (const port of ports) {
        const info = st?.ports.get(port);
        const change = news.get(vlan);
        const tc = change && change.from !== port && this.open(port, vlan) ? change.hops : undefined;
        const silent = info !== undefined && info.role !== 'designated' && !port.stp?.network;
        if (silent && (info.role !== 'root' || tc === undefined)) continue;
        if (info?.loopInconsistent || this.filtered(port) || (this.bpduFilterDefault && this.portfast(port) && !this.switches.has(port))) continue;
        const timers = st?.timers ?? this.ownTimers(vlan);
        const bpdu: BpduPacket = {
          kind: 'bpdu',
          vlan,
          root: st?.root ?? me,
          rootCost: st?.rootCost ?? 0,
          bridge: me,
          portId: this.portId(port, vlan),
          messageAge: st?.messageAge ?? 0,
          ...(timers.hello !== 2 || timers.maxAge !== 20 || timers.forward !== 15 ? { timers } : {}),
          ...(region ? { mst: region } : {}),
          ...(tc ? { tc } : {}),
          ...(silent ? { tcn: true } : {}),
        };
        if (!region) this.host.sendBpdu(port, bpdu, vlan);
        else if (this.boundary.get(port) !== 'PVST') this.host.sendBpdu(port, bpdu, port.mode === 'trunk' ? port.nativeVlan : port.accessVlan);
        // A PVST+ neighbor hears the common tree once in every VLAN.
        else if (vlan === 0) for (const v of this.host.vlanIds()) if (this.host.carriesVlan(port, v)) this.host.sendBpdu(port, { ...bpdu, vlan: v, mst: undefined }, v);
      }
    }
  }

  /** End of a round: elect the root and assign port roles. Returns true when anything changed. */
  settle(): boolean {
    const wasComputed = this.computed;
    this.computed = true;
    let changed = false;
    const active = new Set(this.activeVlans());
    for (const vlan of [...this.vlans.keys()]) {
      if (active.has(vlan)) continue;
      this.vlans.delete(vlan);
      changed = true;
    }
    for (const vlan of active) changed = this.compute(vlan) || changed;
    return changed || !wasComputed || this.news.size > 0;
  }

  private compute(vlan: number): boolean {
    const me = this.bridgeId(vlan);
    // A port that appeared during this round (a bundle that just formed) had no chance to hear a BPDU. It stays
    // discarding for one more round instead of becoming designated at both ends and closing a loop.
    const up = this.participating(vlan);
    const opened = this.opened.get(vlan);
    const ports = opened ? up.filter((p) => opened.has(p)) : up;
    const heard = this.heard.get(vlan) ?? new Map<Interface, BpduPacket>();
    const usable = (p: Interface) => {
      const b = heard.get(p);
      return b && b.messageAge < MAX_AGE ? b : undefined;
    };
    const designatedVector = (p: Interface, root: BridgeId, cost: number): Vector => ({ root, cost, bridge: me, port: portKey(this.portId(p, vlan)) });
    const theirs = (b: BpduPacket): Vector => ({ root: b.root, cost: b.rootCost, bridge: b.bridge, port: portKey(b.portId) });

    let best = { vector: { root: me, cost: 0, bridge: me, port: 0 } as Vector, local: 0, via: undefined as Interface | undefined, age: 0, timers: this.ownTimers(vlan) };
    const candidate = (p: Interface, b: BpduPacket) => ({
      vector: { root: b.root, cost: b.rootCost + this.cost(p, vlan), bridge: b.bridge, port: portKey(b.portId) },
      local: portKey(this.portId(p, vlan)),
      via: p as Interface | undefined,
      age: b.messageAge + 1,
      timers: b.timers ?? TIMERS,
    });
    const better = (a: typeof best, b: typeof best) => {
      const cmp = compareVector(a.vector, b.vector);
      return cmp < 0 || (cmp === 0 && a.local < b.local);
    };
    for (const p of ports) {
      const b = usable(p);
      if (!b || compareBridge(b.bridge, me) === 0 || p.stp?.guardRoot) continue;
      const cand = candidate(p, b);
      if (better(cand, best)) best = cand;
    }
    // Root guard: a port that would become the root port is blocked (root-inconsistent) instead.
    const inconsistent = new Set<Interface>();
    for (const p of ports) {
      const b = usable(p);
      if (p.stp?.guardRoot && b && compareBridge(b.bridge, me) !== 0 && better(candidate(p, b), best)) inconsistent.add(p);
    }

    const prev = this.vlans.get(vlan);
    // Instances follow the common tree where the region ends.
    const common = this.mst && vlan !== 0 ? this.vlans.get(0) : undefined;
    const next: StpVlan = { vlan, root: best.vector.root, rootCost: best.vector.cost, rootPort: best.via, timers: best.timers, messageAge: best.age, ports: new Map() };
    for (const p of ports) {
      const b = usable(p);
      const before = prev?.ports.get(p);
      const silent = !heard.get(p);
      const loop = silent && this.loopGuard(p) && before !== undefined && (before.loopInconsistent === true || before.role !== 'designated');
      const assurance = silent && p.stp?.network === true && before !== undefined;
      const edgeOfRegion = this.boundary.get(p);
      let role: StpRole;
      if (common && edgeOfRegion) role = common.ports.get(p)?.role ?? 'designated';
      else if (p === best.via) role = 'root';
      else if (!b || inconsistent.has(p) || compareVector(designatedVector(p, next.root, next.rootCost), theirs(b)) < 0) role = 'designated';
      else role = compareBridge(b.bridge, me) === 0 ? 'backup' : 'alternate';
      next.ports.set(p, {
        role,
        cost: this.cost(p, vlan),
        portId: this.portId(p, vlan),
        edge: this.portfast(p) && heard.get(p) === undefined,
        rootInconsistent: inconsistent.has(p),
        ...(loop ? { loopInconsistent: true } : {}),
        ...(assurance ? { assuranceInconsistent: true } : {}),
        ...(edgeOfRegion && this.mst ? { boundary: edgeOfRegion } : {}),
      });
      const was = prev?.ports.get(p);
      if (inconsistent.has(p) && !was?.rootInconsistent) this.host.log.push(`%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port ${p.name} on ${this.label(vlan)}.`);
      if (!inconsistent.has(p) && was?.rootInconsistent) this.host.log.push(`%SPANTREE-2-ROOTGUARD_UNBLOCK: Root guard unblocking port ${p.name} on ${this.label(vlan)}.`);
      if (loop && !was?.loopInconsistent) this.host.log.push(`%SPANTREE-2-LOOPGUARD_BLOCK: Loop guard blocking port ${p.name} on ${this.label(vlan)}.`);
      if (!loop && was?.loopInconsistent) this.host.log.push(`%SPANTREE-2-LOOPGUARD_UNBLOCK: Loop guard unblocking port ${p.name} on ${this.label(vlan)}.`);
      if (assurance && !was?.assuranceInconsistent) this.host.log.push(`%SPANTREE-2-BRIDGE_ASSURANCE_BLOCK: Bridge Assurance blocking port ${p.name} on ${this.label(vlan)}.`);
      if (!assurance && was?.assuranceInconsistent) this.host.log.push(`%SPANTREE-2-BRIDGE_ASSURANCE_UNBLOCK: Bridge Assurance unblocking port ${p.name} on ${this.label(vlan)}.`);
    }
    this.vlans.set(vlan, next);

    const changed =
      ports.length < up.length ||
      !prev ||
      compareBridge(prev.root, next.root) !== 0 ||
      prev.rootCost !== next.rootCost ||
      prev.rootPort !== next.rootPort ||
      prev.ports.size !== next.ports.size ||
      [...next.ports].some(([p, info]) => {
        const was = prev.ports.get(p);
        return !was || was.role !== info.role || was.rootInconsistent !== info.rootInconsistent || was.loopInconsistent !== info.loopInconsistent || was.assuranceInconsistent !== info.assuranceInconsistent;
      });
    if (changed) {
      for (const v of this.vlansOf(vlan)) this.host.flushMacs(v);
      this.news.set(vlan, { hops: MAX_AGE });
    }
    return changed;
  }
}

// ---------------------------------------------------------------- show spanning-tree

const ROLE: Record<StpRole, string> = { root: 'Root', designated: 'Desg', alternate: 'Altn', backup: 'Back' };

function bridgeLines(label: string, id: BridgeId, vlan: number, extra: string[], t: StpTimers): string[] {
  return [
    `  ${label.padEnd(11)}Priority    ${id.priority}${label === 'Bridge ID' ? `  (priority ${id.priority - vlan} sys-id-ext ${vlan})` : ''}`,
    `             Address     ${id.mac}`,
    ...extra.map((l) => `             ${l}`),
    `             Hello Time  ${String(t.hello).padStart(2)} sec  Max Age ${String(t.maxAge).padStart(2)} sec  Forward Delay ${String(t.forward).padStart(2)} sec`,
  ];
}

/** The Sts and Type columns of a port. */
function portState(stp: SpanningTree, tree: number, p: Interface, info: StpPort): [string, string] {
  const broken = info.rootInconsistent ? '*ROOT_Inc' : info.loopInconsistent ? '*LOOP_Inc' : info.assuranceInconsistent ? '*BA_Inc' : '';
  const link = (p.stp?.linkType ?? (p.duplex === 'half' ? 'shared' : 'point-to-point')) === 'shared' ? 'Shr' : 'P2p';
  return [broken ? 'BKN*' : stp.open(p, tree) ? 'FWD' : 'BLK', `${link}${info.edge ? ' Edge' : ''}${p.stp?.network ? ' Network' : ''}${info.boundary ? ` Bound(${info.boundary})` : ''}${broken ? ` ${broken}` : ''}`];
}

const byNumber = (stp: SpanningTree, tree: number) => ([a]: [Interface, StpPort], [b]: [Interface, StpPort]) => stp.portId(a, tree).number - stp.portId(b, tree).number;

function portRows(stp: SpanningTree, st: StpVlan): string[] {
  return [...st.ports].sort(byNumber(stp, st.vlan)).map(([p, info]) => {
    const [sts, type] = portState(stp, st.vlan, p, info);
    return `${shortName(p.name).padEnd(20)}${ROLE[info.role]} ${sts.padEnd(4)}${String(info.cost).padEnd(10)}${`${info.portId.priority}.${info.portId.number}`.padEnd(9)}${type}`;
  });
}

const PORT_HEAD = ['Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------'];

export function showSpanningTreeVlan(stp: SpanningTree, vlan: number): string {
  if (!stp.enabled(vlan) || !stp.tree(vlan)) return `Spanning tree instance(s) for vlan ${vlan} does not exist.`;
  return treeText(stp, stp.treeOf(vlan));
}

/** One tree: a VLAN, or an instance in MST mode. */
export function showSpanningTreeOf(stp: SpanningTree, tree: number): string {
  return stp.vlans.has(tree) ? treeText(stp, tree) : '';
}

function treeText(stp: SpanningTree, vlan: number): string {
  const st = stp.vlans.get(vlan)!;
  const me = stp.bridgeId(vlan);
  const rootExtra = stp.isRoot(vlan)
    ? ['This bridge is the root']
    : [`Cost        ${st.rootCost}`, `Port        ${stp.portId(st.rootPort!, vlan).number} (${st.rootPort!.name})`];
  return [
    stp.label(vlan),
    `  Spanning tree enabled protocol ${stp.mst ? 'mstp' : stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}`,
    ...bridgeLines('Root ID', st.root, vlan, rootExtra, st.timers),
    '',
    ...bridgeLines('Bridge ID', me, vlan, [], stp.ownTimers(vlan)),
    ...(stp.mst ? [] : ['             Aging Time  300 sec']),
    '',
    ...PORT_HEAD,
    ...portRows(stp, st),
  ].join('\n');
}

export function showSpanningTree(stp: SpanningTree): string {
  const vlans = [...stp.vlans.keys()].sort((a, b) => a - b);
  if (!vlans.length) return 'No spanning tree instance exists.';
  return vlans.map((v) => treeText(stp, v)).join('\n\n');
}

const ranges = (list: number[]): string => {
  const out: string[] = [];
  for (let k = 0; k < list.length; k++) {
    let end = k;
    while (list[end + 1] === list[end]! + 1) end++;
    out.push(end > k ? `${list[k]}-${list[end]}` : String(list[k]));
    k = end;
  }
  return out.join(',');
};

export function mstVlans(r: MstRegion, inst: number): string {
  if (inst !== 0) return ranges([...(r.instances.get(inst) ?? [])].sort((a, b) => a - b)) || 'none';
  const taken = new Set([...r.instances.values()].flatMap((v) => [...v]));
  return ranges(Array.from({ length: 4094 }, (_, k) => k + 1).filter((v) => !taken.has(v))) || 'none';
}

/** `show spanning-tree mst [<n>]`. */
export function showMst(stp: SpanningTree, only?: number): string {
  if (!stp.mst) return 'Switch is not in mst mode';
  const trees = [...stp.vlans.values()].filter((t) => only === undefined || t.vlan === only).sort((a, b) => a.vlan - b.vlan);
  if (!trees.length) return `No mst information available for instance ${only ?? 0}`;
  return trees.map((st) => {
    const me = stp.bridgeId(st.vlan);
    const t = stp.ownTimers(0);
    const id = (b: BridgeId) => `address ${b.mac}  priority      ${b.priority} (${b.priority - st.vlan} sysid ${st.vlan})`;
    return [
      '',
      `##### MST${st.vlan}    vlans mapped:   ${mstVlans(stp.region, st.vlan)}`,
      `Bridge        ${id(me)}`,
      stp.isRoot(st.vlan) ? `Root          this switch for ${st.vlan === 0 ? 'the CIST' : `MST${st.vlan}`}` : `Root          ${id(st.root)}\n              port    ${shortName(st.rootPort!.name).padEnd(16)}path cost     ${st.rootCost}`,
      ...(st.vlan === 0 ? [`Operational   hello time ${st.timers.hello} , forward delay ${st.timers.forward}, max age ${st.timers.maxAge}, txholdcount 6`, `Configured    hello time ${t.hello} , forward delay ${t.forward}, max age ${t.maxAge}, max hops    20`] : []),
      '',
      'Interface        Role Sts Cost      Prio.Nbr Type',
      '---------------- ---- --- --------- -------- --------------------------------',
      ...[...st.ports].sort(byNumber(stp, st.vlan)).map(([p, info]) => {
        const [sts, type] = portState(stp, st.vlan, p, info);
        return `${shortName(p.name).padEnd(17)}${st.vlan !== 0 && info.boundary && info.role === 'root' ? 'Mstr' : ROLE[info.role]} ${sts.padEnd(4)}${String(info.cost).padEnd(10)}${`${info.portId.priority}.${info.portId.number}`.padEnd(9)}${type}`;
      }),
    ].join('\n');
  }).join('\n');
}

export function showMstRegion(r: MstRegion, title = ''): string {
  return [...(title ? [title] : []), `Name      [${r.name}]`, `Revision  ${String(r.revision).padEnd(6)}Instances configured ${r.instances.size + 1}`, '', 'Instance  Vlans mapped', '--------  ---------------------------------------------------------------------', ...[0, ...[...r.instances.keys()].sort((a, b) => a - b)].map((k) => `${String(k).padEnd(10)}${mstVlans(r, k)}`), '-------------------------------------------------------------------------------'].join('\n');
}

/** `show spanning-tree inconsistentports`. */
export function showInconsistentPorts(stp: SpanningTree): string {
  const rows = [...stp.vlans.values()].sort((a, b) => a.vlan - b.vlan).flatMap((st) => [...st.ports].flatMap(([p, i]) => {
    const why = i.rootInconsistent ? 'Root Inconsistent' : i.loopInconsistent ? 'Loop Inconsistent' : i.assuranceInconsistent ? 'Bridge Assurance Inconsistent' : undefined;
    return why ? [`${stp.label(st.vlan).padEnd(21)}${p.name.padEnd(25)}${why}`] : [];
  }));
  return ['', 'Name                 Interface                Inconsistency', '-------------------- ------------------------ ------------------', ...rows, '', `Number of inconsistent ports (segments) in the system : ${rows.length}`].join('\n');
}

export function showSpanningTreeSummary(stp: SpanningTree): string {
  const vlans = [...stp.vlans.values()].sort((a, b) => a.vlan - b.vlan);
  const roots = vlans.filter((st) => stp.isRoot(st.vlan)).map((st) => stp.label(st.vlan));
  const rows = vlans.map((st) => {
    const ports = [...st.ports.keys()];
    const blocking = ports.filter((p) => !stp.open(p, st.vlan)).length;
    const fwd = ports.length - blocking;
    return `${stp.label(st.vlan).padEnd(25)}${String(blocking).padStart(8)}${'0'.padStart(10)}${'0'.padStart(9)}${String(fwd).padStart(11)}${String(ports.length).padStart(11)}`;
  });
  const onOff = (b: boolean) => (b ? 'enabled' : 'disabled');
  return [
    `Switch is in ${stp.mode} mode`,
    `Root bridge for: ${roots.join(', ') || 'none'}`,
    `Portfast Default                        is ${onOff(stp.portfastDefault)}`,
    `PortFast BPDU Guard Default             is ${onOff(stp.bpduGuardDefault)}`,
    `PortFast BPDU Filter Default            is ${onOff(stp.bpduFilterDefault)}`,
    `Loopguard Default                       is ${onOff(stp.loopGuardDefault)}`,
    `Pathcost method used                    is ${stp.mst || stp.longCost ? 'long' : 'short'}`,
    '',
    'Name                   Blocking Listening Learning Forwarding STP Active',
    '---------------------- -------- --------- -------- ---------- ----------',
    ...rows,
  ].join('\n');
}
