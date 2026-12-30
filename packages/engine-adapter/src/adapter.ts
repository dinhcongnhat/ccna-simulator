import {
  CliSession,
  Server,
  IosDevice,
  LightweightAp,
  Pc,
  Router,
  Switch,
  Topology,
  WirelessController,
  createDevice, fitOptic, mediaFault, opticOf, setPortType, type PortType,
  createShell,
  takesExecEverywhere,
  LINK_LIMITS,
  PATCH_M,
  linkConditions,
  runningConfig,
  shortName,
  summarize,
  type CableType,
  type Device,
  type Interface,
  type Link,
  type LinkConditions,
  type Shell,
} from '@ccna-sim/engine';
import {
  SAFETY_LIMITS,
  type DeviceProfile,
  type Id,
  type PhysicalDevice,
  type PhysicalTopology,
  type PortLedState,
  type ProjectedDevice,
  type ProjectedLogicalLink,
  type ProjectedPort,
  type ProjectedTraceEntry,
  type ResolvedPath,
  type SessionProjection,
} from '@ccna-sim/contracts';
import { DEVICE_PROFILES, getDeviceProfile, portsOf } from '@ccna-sim/device-catalog';
import {
  mediaEver,
  portKey,
  resolveConsoleGraph,
  resolveDevicePortSpec,
  resolvePhysicalPaths,
  resolvePowerGraph,
  stackGroups,
  type StackGroup,
} from '@ccna-sim/lab-domain';

export interface ProfileVerificationEntry {
  profileId: string;
  ok: boolean;
  verifiedPorts: { portId: string; nativeName: string }[];
  errors: string[];
}

/** As many removed devices as there are undo steps. */
const MAX_REMOVED = 60;

/** Resolves a profile port's `engineInterfaceSelector` against a live engine `Device`. */
export function resolveEngineInterfaceForSelector(
  engineDevice: Device,
  selector: string,
): Interface | undefined {
  const physicalPorts = engineDevice.interfaces.filter((i) => i.kind === 'physical');
  const idxMatch = /^physical-ethernet:(\d+)$/.exec(selector);
  if (idxMatch) {
    return physicalPorts[Number(idxMatch[1])];
  }
  const ordinals: Record<string, number> = {
    'first-supported-physical-ethernet': 0,
    'second-supported-physical-ethernet': 1,
    'third-supported-physical-ethernet': 2,
    'fourth-supported-physical-ethernet': 3,
  };
  if (selector in ordinals) {
    return physicalPorts[ordinals[selector]!];
  }
  return engineDevice.findIface(selector);
}

/** Multilayer models that leave the factory routing. */
const ROUTING_SWITCHES = new Set(['generic-core-switch-24', 'generic-core-switch-fiber', 'generic-spine-switch', 'generic-core-chassis']);

/** Instantiates a live upstream engine `Device` from an Academy `DeviceProfile`. */
export function instantiateEngineDevice(profile: DeviceProfile, hostname: string): Device | null {
  if (!profile.engineFactoryKey) return null;
  if (profile.engineFactoryKey === 'laptop') {
    return createDevice('pc', hostname, { wireless: true });
  }
  if (profile.engineFactoryKey === 'camera') {
    return createDevice('pc', hostname, { camera: true });
  }
  if (profile.engineFactoryKey === 'printer') {
    return createDevice('pc', hostname, { printer: true, scannerOnly:profile.id==='generic-network-scanner' });
  }
  if (profile.engineFactoryKey === 'voip') {
    return createDevice('pc', hostname, { voip: true });
  }
  const dev=createDevice(profile.engineFactoryKey, hostname, {portCount:profile.engineLayout ?? profile.enginePortCount, nic:profile.engineNic});
  if (dev instanceof Switch && (ROUTING_SWITCHES.has(profile.id) || dev.stack)) dev.ipRouting = true;
  for(const spec of profile.ports) if(spec.connector==='sfp' && spec.engineInterfaceSelector) {
    const port=resolveEngineInterfaceForSelector(dev,spec.engineInterfaceSelector);
    if (port && !port.cage) setPortType(port, spec.cage ?? 'sfp');
  }
  return dev;
}

/** Launch-time / test-time verification proving every supported profile port binds to a real engine interface. */
export function verifyCatalogAgainstEngine(): ProfileVerificationEntry[] {
  const report: ProfileVerificationEntry[] = [];
  for (const profile of DEVICE_PROFILES) {
    if (!profile.engineFactoryKey) {
      report.push({ profileId: profile.id, ok: true, verifiedPorts: [], errors: [] });
      continue;
    }
    const dev = instantiateEngineDevice(profile, `TEST_${profile.id.replace(/[^a-zA-Z0-9]/g, '_')}`);
    const verifiedPorts: { portId: string; nativeName: string }[] = [];
    const errors: string[] = [];
    if (!dev) {
      errors.push('Factory returned null for active profile');
    } else {
      const usedIfaces = new Set<Interface>();
      for (const port of profile.ports) {
        if (port.role !== 'network' || !port.supported) continue;
        if (!port.engineInterfaceSelector) {
          errors.push(`Port ${port.id} missing engineInterfaceSelector`);
          continue;
        }
        const iface = resolveEngineInterfaceForSelector(dev, port.engineInterfaceSelector);
        if (!iface) {
          errors.push(`Port ${port.id} selector "${port.engineInterfaceSelector}" did not match any engine interface`);
        } else if (usedIfaces.has(iface)) {
          errors.push(`Port ${port.id} duplicates engine interface ${iface.name}`);
        } else {
          usedIfaces.add(iface);
          verifiedPorts.push({ portId: port.id, nativeName: iface.name });
        }
      }
    }
    report.push({ profileId: profile.id, ok: errors.length === 0, verifiedPorts, errors });
  }
  return report;
}

export interface EngineAdapterOptions {
  /** Inject failure for transaction rollback tests. */
  failNextConnect?: boolean;
  /** Boot policy when restoring power to an IOS device that has startup-config saved. */
  powerCycleBootPolicy?: 'cold-reload-if-saved' | 'resume-running';
}

/** Adds up the conditions of cables joined through patch panels: delays and lengths add, every panel is one more pair of connectors, and each cable may lose the frame. */
export function combineConditions(parts: (LinkConditions | undefined)[]): LinkConditions | undefined {
  const sum: Required<LinkConditions> = { distanceKm: 0, extraDelayMs: 0, jitterMs: 0, lossPct: 0, cableM: 0, couplers: 0, splices: 0, attenuatorDb: 0 };
  const laid = parts.some((p) => p?.cableM || p?.couplers || p?.splices || p?.attenuatorDb);
  let survives = 1;
  for (const p of parts) {
    if (laid) sum.cableM += p?.cableM ?? PATCH_M;
    if (!p) continue;
    for (const key of ['couplers', 'splices', 'attenuatorDb'] as const) sum[key] += p[key] ?? 0;
    sum.distanceKm += p.distanceKm ?? 0;
    sum.extraDelayMs += p.extraDelayMs ?? 0;
    sum.jitterMs += p.jitterMs ?? 0;
    survives *= 1 - (p.lossPct ?? 0) / 100;
  }
  sum.lossPct = Math.round((1 - survives) * 1e6) / 1e4;
  if (laid) sum.couplers += parts.length - 1;
  for (const key of ['distanceKm', 'extraDelayMs', 'jitterMs', 'cableM', 'couplers', 'splices', 'attenuatorDb'] as const) sum[key] = Math.min(sum[key], LINK_LIMITS[key]);
  return linkConditions(sum);
}

/**
 * Typed adapter isolating `@ccna-sim/engine` behind stable Academy device/port/path IDs.
 * Enforces transactional link diff reconciliation with rollback, power-state gating,
 * console cable gating, and unified projection for 2D/3D/Rack2D/CLI views.
 */
export class EngineAdapter {
  readonly topology: Topology;
  private readonly devicesByAcademyId = new Map<Id, Device>();
  private readonly academyIdByEngineId = new Map<string, Id>();
  private readonly linksByPathId = new Map<Id, Link>();
  private readonly shells = new Map<string, Shell>();
  private readonly lastPowerState = new Map<Id, boolean>();
  private readonly cliSequence = new Map<string, number>();
  /** Devices taken out of the lab, kept whole so that undoing the removal brings their configuration back. */
  private readonly removed = new Map<Id, Device>();
  public options: EngineAdapterOptions;

  constructor(topology?: Topology, options: EngineAdapterOptions = {}) {
    this.topology = topology ?? new Topology();
    this.options = { powerCycleBootPolicy: 'cold-reload-if-saved', ...options };
  }

  /** The engine device something runs in: for a switch in a stack, the stack. */
  getEngineDevice(academyDeviceId: Id): Device | undefined {
    return this.devicesByAcademyId.get(this.leadOf.get(academyDeviceId) ?? academyDeviceId);
  }

  /** A device by itself. While a switch is a member of a stack this keeps the settings it had before, and gets back when it leaves. */
  ownDevice(academyDeviceId: Id): Device | undefined {
    return this.devicesByAcademyId.get(academyDeviceId);
  }

  /** The switch that leads the stack a device is in, or the device itself. */
  leadId(academyDeviceId: Id): Id {
    return this.leadOf.get(academyDeviceId) ?? academyDeviceId;
  }

  /** Whether a switch is part of a stack that another one leads. */
  isStacked(academyDeviceId: Id): boolean {
    return this.leadOf.has(academyDeviceId);
  }

  getAcademyDeviceId(engineDeviceId: string): Id | undefined {
    return this.academyIdByEngineId.get(engineDeviceId);
  }

  getEngineLink(pathId: Id): Link | undefined {
    return this.linksByPathId.get(pathId);
  }

  /** Registers an already-constructed engine device (e.g. from upstream `LabRun`) under a stable Academy ID. */
  bindExistingDevice(academyDeviceId: Id, device: Device, modules: string[] = []): void {
    this.fitted.set(device, modules);
    this.origin.set(device, academyDeviceId);
    this.devicesByAcademyId.set(academyDeviceId, device);
    this.academyIdByEngineId.set(device.id, academyDeviceId);
    this.lastPowerState.set(academyDeviceId, device.powered);
  }

  /** Registers an already-constructed engine link (e.g. from upstream `LabRun`) under a resolved path ID. */
  bindExistingLink(pathId: Id, link: Link): void {
    this.linksByPathId.set(pathId, link);
  }

  /** Resolves an Academy `(deviceId, portId)` reference to its live `@ccna-sim/engine` `Interface`. */
  resolveInterface(physicalDevice: PhysicalDevice, portId: Id): Interface | undefined {
    const engineDev = this.getEngineDevice(physicalDevice.id);
    if (!engineDev) return undefined;
    const spec = resolveDevicePortSpec(physicalDevice, portId);
    if (!spec || spec.role !== 'network' || !spec.supported || !spec.engineInterfaceSelector) return undefined;
    const place = this.placeOf(physicalDevice.id);
    const port =
      place !== undefined && engineDev instanceof Switch
        ? engineDev.ports.filter((p) => p.place === place)[Number(spec.engineInterfaceSelector.split(':')[1])]
        : resolveEngineInterfaceForSelector(engineDev, spec.engineInterfaceSelector);
    // A stack that broke in two: the port works for the part that lost touch.
    return port?.lent ?? port;
  }

  // ---------------------------------------------------------------- switches joined by stack cables

  /** Members of a stack that another switch leads, with that switch. */
  private readonly leadOf = new Map<Id, Id>();
  /** What stands in the ring of every stackable switch that leads (or stands alone). */
  private readonly rings = new Map<Id, { members: Id[]; cables: string }>();
  /** Whose machine an engine device was first. A stack outlives the switch it began with; when that comes back it gets it back. */
  private readonly origin = new WeakMap<Device, Id>();

  /** Which member of its stack a switch is. Undefined for everything without stack ports. */
  private placeOf(id: Id): number | undefined {
    const at = this.rings.get(this.leadOf.get(id) ?? id)?.members.indexOf(id);
    return at === undefined || at < 0 ? undefined : at;
  }

  /** `to` leads the stack `from` led, with its machine. */
  private handOver(from: Id, to: Id): void {
    this.swapMachines(from, to);
    for (const id of this.rings.get(to)?.members ?? []) if (id !== to) this.leadOf.set(id, to);
    this.leadOf.delete(to);
  }

  private swapMachines(x: Id, y: Id): void {
    const [ex, ey] = [this.devicesByAcademyId.get(x)!, this.devicesByAcademyId.get(y)!];
    this.devicesByAcademyId.set(x, ey);
    this.devicesByAcademyId.set(y, ex);
    this.academyIdByEngineId.set(ey.id, x);
    this.academyIdByEngineId.set(ex.id, y);
    [ex.hostname, ey.hostname] = [ey.hostname, ex.hostname];
    const [px, py] = [this.lastPowerState.get(x) ?? true, this.lastPowerState.get(y) ?? true];
    this.lastPowerState.set(x, py);
    this.lastPowerState.set(y, px);
    const [ring, other] = [this.rings.get(x), this.rings.get(y)];
    for (const [id, r] of [[x, other], [y, ring]] as const) {
      if (r) this.rings.set(id, r);
      else this.rings.delete(id);
    }
  }

  /**
   * Makes the stacks of the engine those the stack cables form. The lead's machine takes the others in
   * as members and goes on without a break; their own machines wait outside the network, settings and
   * all, until the last stack cable is pulled.
   */
  private formStacks(state: PhysicalTopology, created: ReadonlySet<Id>, survivors: ReadonlyMap<Id, Id>): void {
    const groups = stackGroups(state);
    const layout = (id: Id) => getDeviceProfile(state.devices.find((d) => d.id === id)!.profileId)!.engineLayout!.replace('|', '');
    for (const g of groups) {
      // The first switch of a stack left the lab: its machine, which knows everything, goes to who leads now.
      const heir = g.members.find((id) => survivors.has(id));
      if (heir && heir !== g.lead) this.handOver(heir, g.lead);
      // It came back: so does its machine.
      const mine = this.devicesByAcademyId.get(g.lead)!;
      const holder = g.members.find((id) => id !== g.lead && this.origin.get(this.devicesByAcademyId.get(id)!) === g.lead);
      if (created.has(g.lead) && holder && this.origin.get(mine) !== g.lead) this.handOver(this.leadOf.get(holder) ?? holder, g.lead);
    }
    const wanted = new Map(groups.map((g) => [g.lead, g]));
    const same = (g: StackGroup) => {
      const now = this.rings.get(g.lead);
      return now?.members.length === g.members.length && now.members.every((id, i) => id === g.members[i]) && g.members.every((id) => id === g.lead || this.leadOf.get(id) === g.lead);
    };
    const changing = groups.filter((g) => !same(g));
    // Who leaves goes first, so that no switch is in two stacks.
    const restack = (g: StackGroup, members: Id[], cables: boolean[]) => {
      const sw = this.devicesByAcademyId.get(g.lead);
      if (!(sw instanceof Switch) || !sw.stack) return;
      const now = this.rings.get(g.lead)?.members ?? [g.lead];
      for (const id of now) if (!members.includes(id)) this.unplugAll(sw.ports.filter((p) => p.place === now.indexOf(id)));
      sw.restack(members.map((id) => ({ from: now.includes(id) ? now.indexOf(id) : undefined, layout: layout(id) })), cables, !created.has(g.lead));
      this.rings.set(g.lead, { members, cables: '' });
    };
    for (const g of changing) {
      const now = this.rings.get(g.lead)?.members;
      if (!now) {
        this.rings.set(g.lead, { members: [g.lead], cables: '' });
        continue;
      }
      const stay = now.filter((id) => g.members.includes(id) && (id === g.lead || this.leadOf.get(id) === g.lead));
      if (stay.length < now.length) restack(g, stay, stay.map(() => true));
    }
    // A switch that led and is now a member of another stack puts its own members away.
    for (const [id, ring] of [...this.rings]) {
      const sw = this.devicesByAcademyId.get(id);
      if (!(sw instanceof Switch) || !sw.stack) {
        this.rings.delete(id);
      } else if (!wanted.has(id)) {
        this.unplugAll(sw.ports);
        if (ring.members.length > 1) sw.restack([{ from: ring.members.indexOf(id), layout: layout(id) }], [false]);
        this.rings.delete(id);
      }
    }
    for (const d of state.devices) {
      const before = this.leadOf.get(d.id);
      const group = groups.find((g) => g.members.includes(d.id));
      const lead = group && group.lead !== d.id ? group.lead : undefined;
      const own = this.devicesByAcademyId.get(d.id);
      if (!own) continue;
      const inside = this.topology.devices.has(own.id);
      if (before === lead && inside === !lead) continue;
      if (lead) {
        this.leadOf.set(d.id, lead);
        if (inside) this.topology.remove(own);
      } else {
        this.leadOf.delete(d.id);
        if (!inside) this.topology.add(own);
      }
      for (const key of [...this.shells.keys()]) if (key.startsWith(`${d.id}::`)) this.shells.delete(key);
    }
    for (const id of [...this.leadOf.keys()]) if (!state.devices.some((d) => d.id === id)) this.leadOf.delete(id);
    for (const g of changing) if (!same(g)) restack(g, g.members, g.cables.map(Boolean));
    for (const g of groups) {
      const ring = this.rings.get(g.lead);
      const cables = g.cables.map((c) => (c ? 'x' : '-')).join('');
      const sw = this.devicesByAcademyId.get(g.lead);
      // Only when a cable was plugged or pulled: a stack port somebody disabled on the CLI stays disabled.
      if (!ring || ring.cables === cables || !(sw instanceof Switch)) continue;
      ring.cables = cables;
      sw.stack?.wire(g.cables.map(Boolean));
    }
  }

  private unplugAll(ports: readonly Interface[]): void {
    for (const [pathId, link] of [...this.linksByPathId]) {
      if (!ports.includes(link.a) && !ports.includes(link.b)) continue;
      this.topology.disconnect(link);
      this.linksByPathId.delete(pathId);
    }
  }

  /** The expansion modules an engine device has, and the ports of those that were taken out, to put back on undo. */
  private readonly fitted = new WeakMap<Device, string[]>();
  private readonly pulledModules = new WeakMap<Device, Map<string, Interface[]>>();

  /** Makes the expansion modules of an engine device those of the physical one. Returns what went wrong, if anything. */
  private fitModules(pdev: PhysicalDevice, dev: Device): string | undefined {
    const want = pdev.modules ?? [];
    let have = this.fitted.get(dev) ?? [];
    if (want.length === have.length && want.every((m, i) => m === have[i])) return undefined;
    if (!(dev instanceof Switch || dev instanceof Router || dev instanceof Server)) return want.length ? `${pdev.hostname} takes no expansion modules.` : undefined;
    const shelf = this.pulledModules.get(dev) ?? new Map<string, Interface[]>();
    this.pulledModules.set(dev, shelf);
    try {
      while (have.some((m, i) => m !== want[i])) {
        const count = parseInt(have.at(-1)!, 10);
        const out = dev.interfaces.filter((i) => i.kind === 'physical').slice(-count);
        for (const [pathId, link] of [...this.linksByPathId]) {
          if (!out.includes(link.a) && !out.includes(link.b)) continue;
          this.topology.disconnect(link);
          this.linksByPathId.delete(pathId);
        }
        shelf.set(have.join(','), dev.pullModule(count));
        have = have.slice(0, -1);
      }
      for (const module of want.slice(have.length)) {
        have = [...have, module];
        const kept = shelf.get(have.join(','));
        if (kept) dev.refit(kept);
        else dev.addPorts(parseInt(module, 10), module.replace(/^\d+/, '') as PortType);
        shelf.delete(have.join(','));
      }
    } catch (err) {
      return (err as Error).message;
    } finally {
      this.fitted.set(dev, have);
    }
    return undefined;
  }

  /**
   * Atomically reconciles physical devices, passive-resolved paths, and power states into `@ccna-sim/engine`.
   * Disconnects removed/changed paths before connecting new ones; rolls back on engine error so no partial state leaks.
   */
  reconcile(state: PhysicalTopology, { bringBack = false } = {}): { ok: true; resolvedPaths: ResolvedPath[] } | { ok: false; message: string } {
    // 1. Reconcile active devices (create new, remove deleted, sync renames)
    const desiredIds = new Set(state.devices.map((d) => d.id));
    // A stack whose first switch is taken away goes on in the hands of the next.
    const survivors = new Map<Id, Id>();
    for (const [id, ring] of [...this.rings]) {
      if (desiredIds.has(id)) continue;
      const heir = ring.members.find((m) => desiredIds.has(m));
      if (!heir) continue;
      this.handOver(id, heir);
      survivors.set(heir, id);
    }
    const created = new Set<Id>();
    for (const [id, dev] of [...this.devicesByAcademyId.entries()]) {
      if (!desiredIds.has(id)) {
        this.topology.remove(dev);
        this.removed.set(id, dev);
        if (this.removed.size > MAX_REMOVED) this.removed.delete(this.removed.keys().next().value!);
        this.devicesByAcademyId.delete(id);
        this.academyIdByEngineId.delete(dev.id);
        this.lastPowerState.delete(id);
        this.leadOf.delete(id);
        this.rings.delete(id);
        for (const key of [...this.shells.keys()]) {
          if (key.startsWith(`${id}::`)) this.shells.delete(key);
        }
        for (const [pid, link] of [...this.linksByPathId.entries()]) {
          if (link.a.device === dev || link.b.device === dev) this.linksByPathId.delete(pid);
        }
      }
    }

    for (const pdev of state.devices) {
      const profile = getDeviceProfile(pdev.profileId);
      if (!profile || !profile.engineFactoryKey) continue;
      let engineDev = this.devicesByAcademyId.get(pdev.id);
      if (!engineDev) {
        engineDev = (bringBack ? this.removed.get(pdev.id) : undefined) ?? instantiateEngineDevice(profile, pdev.hostname) ?? undefined;
        if (!engineDev) continue;
        this.removed.delete(pdev.id);
        engineDev.hostname = pdev.hostname;
        this.topology.add(engineDev);
        this.devicesByAcademyId.set(pdev.id, engineDev);
        this.academyIdByEngineId.set(engineDev.id, pdev.id);
        this.lastPowerState.set(pdev.id, engineDev.powered);
        if (!this.origin.has(engineDev)) this.origin.set(engineDev, pdev.id);
        created.add(pdev.id);
      } else if (engineDev.hostname !== pdev.hostname) {
        engineDev.hostname = pdev.hostname;
      }
    }
    this.formStacks(state, created, survivors);
    for (const pdev of state.devices) {
      const engineDev = this.devicesByAcademyId.get(pdev.id);
      if (!engineDev) continue;
      const pulled = this.fitModules(pdev, engineDev);
      if (pulled) return { ok: false, message: pulled };
      for (const spec of portsOf(pdev)) if (spec.connector==='sfp') {
        const port=this.resolveInterface(pdev,spec.id);
        if(port && port.media==='fiber') fitOptic(port,pdev.optics?.[spec.id]);
      }
    }

    // 2. Resolve physical paths (direct + multi-segment passive patch panels)
    const resolution = resolvePhysicalPaths(state);
    const deviceMap = new Map(state.devices.map((d) => [d.id, d]));

    // Build desired complete engine links keyed by deterministic pathId
    interface DesiredLink {
      pathId: Id;
      a: Interface;
      b: Interface;
      cable: CableType;
    }
    const desiredLinks = new Map<Id, DesiredLink>();
    for (const path of resolution.complete) {
      if (!path.b || !path.engineCableType) continue;
      const da = deviceMap.get(path.a.deviceId);
      const db = deviceMap.get(path.b.deviceId);
      if (!da || !db) continue;
      const ia = this.resolveInterface(da, path.a.portId);
      const ib = this.resolveInterface(db, path.b.portId);
      if (!ia || !ib) {
        return {
          ok: false,
          message: `Adapter failed to bind engine interfaces for path ${path.pathId} (${da.hostname}:${path.a.portId} <-> ${db.hostname}:${path.b.portId}).`,
        };
      }
      desiredLinks.set(path.pathId, { pathId: path.pathId, a: ia, b: ib, cable: path.engineCableType });
    }

    // 3. Diff existing links vs desired links: disconnect removed/changed first, then connect new.
    // Record transaction log for rollback if any connect throws.
    const disconnectedForRollback: { pathId: Id; a: Interface; b: Interface; cable: CableType }[] = [];
    const connectedInTx: { pathId: Id; link: Link }[] = [];

    try {
      for (const [pathId, existing] of [...this.linksByPathId.entries()]) {
        const want = desiredLinks.get(pathId);
        const unchanged =
          want &&
          want.cable === existing.cable &&
          ((existing.a === want.a && existing.b === want.b) || (existing.a === want.b && existing.b === want.a));
        if (!unchanged) {
          disconnectedForRollback.push({
            pathId,
            a: existing.a,
            b: existing.b,
            cable: existing.cable,
          });
          this.topology.disconnect(existing);
          this.linksByPathId.delete(pathId);
        }
      }

      for (const [pathId, want] of desiredLinks.entries()) {
        if (this.linksByPathId.has(pathId)) continue;
        if (this.options.failNextConnect) {
          this.options.failNextConnect = false;
          throw new Error('Injected engine connect failure');
        }
        const created = this.topology.connect(want.a, want.b, want.cable);
        this.linksByPathId.set(pathId, created);
        connectedInTx.push({ pathId, link: created });
      }
    } catch (err) {
      // Atomic rollback!
      for (const item of connectedInTx) {
        this.topology.disconnect(item.link);
        this.linksByPathId.delete(item.pathId);
      }
      for (const old of disconnectedForRollback) {
        try {
          const restored = this.topology.connect(old.a, old.b, old.cable);
          this.linksByPathId.set(old.pathId, restored);
        } catch {
          // Best-effort restore
        }
      }
      return { ok: false, message: (err as Error).message };
    }

    // 3b. Distance, delay, jitter and loss: a path through patch panels adds up its segments.
    const cableById = new Map(state.cables.map((c) => [c.id, c]));
    for (const path of resolution.complete) {
      const link = this.linksByPathId.get(path.pathId);
      if (link) link.conditions = combineConditions(path.segmentIds.map((id) => cableById.get(id)?.conditions));
    }

    // 4. Reconcile physical power state (PDU feeds + device switch)
    const powerRes = resolvePowerGraph(state);
    for (const pdev of state.devices) {
      const engineDev = this.devicesByAcademyId.get(pdev.id);
      if (!engineDev) continue;
      // The power supply of a member feeds that member only; the stack runs while any of them does.
      if (this.leadOf.has(pdev.id)) continue;
      const ring = this.rings.get(pdev.id);
      const powers = (ring?.members ?? [pdev.id]).map((id) => powerRes.devicePower.get(id)?.powered ?? true);
      const nextPowered = powers.some(Boolean);
      const prevPowered = this.lastPowerState.get(pdev.id) ?? engineDev.powered;
      if (engineDev instanceof Switch && engineDev.stack && nextPowered) {
        // Every member of a stack has a power supply of its own.
        const cables = powerRes.powerLinks.filter((l) => l.targetDeviceId === pdev.id);
        const fed = ring ? powers : engineDev.stack.members.map((m) => !cables.length || cables.some((l) => l.deliveringPower && l.targetPortId === `psu${m.place + 1}`));
        if (prevPowered) engineDev.stack.feed(fed);
        else engineDev.stack.powerUp(fed);
      }
      if (nextPowered !== prevPowered) {
        engineDev.powered = nextPowered;
        this.lastPowerState.set(pdev.id, nextPowered);
        if (!nextPowered) {
          engineDev.log.push(`%POWER-1-LOSS: ${engineDev.hostname} lost physical power supply.`);
        } else {
          engineDev.log.push(`%POWER-5-RESTORED: ${engineDev.hostname} power restored.`);
          if (
            this.options.powerCycleBootPolicy === 'cold-reload-if-saved' &&
            engineDev instanceof IosDevice &&
            engineDev.startupConfig !== undefined
          ) {
            engineDev.reload('power-on');
          }
        }
      }
    }

    // 5. Run bounded convergence so STP/OSPF/CDP/ARP react cleanly
    this.topology.converge();

    // Attach live engineLinkId onto resolved paths
    const enrichedPaths: ResolvedPath[] = resolution.paths.map((p) => ({
      ...p,
      engineLinkId: this.linksByPathId.get(p.pathId)?.id,
    }));

    return { ok: true, resolvedPaths: enrichedPaths };
  }

  /** Gets or creates the shared CLI shell for an Academy device (shared across 2D, 3D, and Rack 2D views!). */
  shellFor(academyDeviceId: Id, sessionId = 'console'): Shell | undefined {
    const own = this.devicesByAcademyId.get(academyDeviceId);
    const dev = this.getEngineDevice(academyDeviceId);
    if (!own || !dev) return undefined;
    // `stack:<place>` is the console port of one member, which matters once the stack is in two parts.
    const place = /^stack:(\d+)$/.exec(sessionId)?.[1] ?? this.placeOf(academyDeviceId);
    const unit = place !== undefined && dev instanceof Switch && dev.stack ? dev.unitOf(Number(place)) : dev;
    const key = `${academyDeviceId}::${sessionId}${unit === own ? '' : `::${unit.id}`}`;
    let shell = this.shells.get(key);
    if (!shell) {
      // As NX-OS does: `show` in configuration mode needs no `do` here.
      shell = takesExecEverywhere(createShell(unit));
      this.shells.set(key, shell);
    }
    return shell;
  }

  /** Executes a single CLI command line through the real upstream parser (no fake/LLM output!). */
  executeCli(
    state: PhysicalTopology,
    academyDeviceId: Id,
    line: string,
    sessionId = 'console',
  ): { ok: true; output: string; prompt: string; masked: boolean; instantHelp: boolean; sequence: number; renamedTo?: string } | { ok: false; code: 'DEVICE_NOT_FOUND' | 'DEVICE_POWERED_OFF' | 'CONSOLE_REQUIRED'; message: string } {
    const dev = this.getEngineDevice(academyDeviceId);
    const pdev = state.devices.find((d) => d.id === academyDeviceId);
    if (!dev || !pdev) {
      return { ok: false, code: 'DEVICE_NOT_FOUND', message: `Device "${academyDeviceId}" has no CLI console.` };
    }
    if (!dev.powered) {
      return {
        ok: false,
        code: 'DEVICE_POWERED_OFF',
        message: `${dev.hostname} is powered off. Restore power / PDU outlet before accessing console.`,
      };
    }

    // Enforce physical console cable requirement when lab policy requires it (applies to infrastructure devices, not PCs/laptops)
    const profile = getDeviceProfile(pdev.profileId);
    const isEndHost =
      profile?.category === 'pc' ||
      profile?.category === 'laptop' ||
      profile?.category === 'camera' ||
      profile?.category === 'printer' ||
      profile?.category === 'voip';
    if (state.requireConsoleCable && !isEndHost) {
      const consoleLinks = resolveConsoleGraph(state);
      const hasConsole = consoleLinks.some((c) => c.targetDeviceId === academyDeviceId || c.hostDeviceId === academyDeviceId);
      if (!hasConsole) {
        return {
          ok: false,
          code: 'CONSOLE_REQUIRED',
          message: `Console cable required: connect a PC/Laptop console port to ${dev.hostname} CON port first.`,
        };
      }
    }

    const shell = this.shellFor(academyDeviceId, sessionId)!;
    const beforeName = dev.hostname;
    const output = shell.execute(line);
    const seqKey = `${academyDeviceId}::${sessionId}`;
    const sequence = (this.cliSequence.get(seqKey) ?? 0) + 1;
    this.cliSequence.set(seqKey, sequence);

    return {
      ok: true,
      output,
      prompt: shell.prompt,
      masked: Boolean(shell.masked),
      instantHelp: Boolean(shell.instantHelp),
      sequence,
      renamedTo: dev.hostname !== beforeName ? dev.hostname : undefined,
    };
  }

  /** Completes a partial CLI line using upstream Tab grammar. */
  completeCli(academyDeviceId: Id, partialLine: string, sessionId = 'console'): string | undefined {
    const shell = this.shellFor(academyDeviceId, sessionId);
    return shell?.complete?.(partialLine);
  }

  /** Sends Ctrl+Break to console (ROMMON password recovery). */
  sendBreak(academyDeviceId: Id, sessionId = 'console'): string {
    const shell = this.shellFor(academyDeviceId, sessionId);
    return shell?.sendBreak?.() ?? '';
  }

  /** Exports current running-config lines for IOS devices (for snapshot persistence & replay). */
  exportDeviceRunningConfig(academyDeviceId: Id): string | undefined {
    const dev = this.ownDevice(academyDeviceId);
    if (!dev || !(dev instanceof IosDevice)) return undefined;
    return runningConfig(dev);
  }

  /** Replays IOS/PC/Server config commands during snapshot restoration. */
  replayConfigCommands(academyDeviceId: Id, commands: string[]): void {
    const dev = this.devicesByAcademyId.get(academyDeviceId);
    if (!dev || commands.length === 0) return;
    const shell = dev instanceof IosDevice ? new CliSession(dev, { loggedIn: true, internal: true }) : createShell(dev);
    for (const line of commands) {
      shell.execute(line);
    }
  }

  /** What a switch is in its stack, for the views. Undefined for one that stands alone. */
  private memberOf(id: Id): ProjectedDevice['stack'] {
    const leadId = this.leadOf.get(id) ?? id;
    const ring = this.rings.get(leadId);
    const sw = this.devicesByAcademyId.get(leadId);
    if (!ring || ring.members.length < 2 || !(sw instanceof Switch) || !sw.stack) return undefined;
    const place = ring.members.indexOf(id);
    const m = sw.stack.members[place]!;
    // In a part that lost touch it has the role it got there.
    const unit = sw.unitOf(place).stack!;
    const seen = unit.members[place]!;
    return { leadId, number: m.number, role: seen.role, state: unit.stateOf(seen), members: [...ring.members], ring: sw.stack.fullRing };
  }

  /** Builds a complete, serializable `SessionProjection` shared across 2D, 3D, Rack 2D, Inspector, and Capture. */
  buildProjection(
    state: PhysicalTopology,
    meta: { sessionId: Id; revision: number; undoDepth: number; redoDepth: number },
  ): SessionProjection {
    const pathRes = resolvePhysicalPaths(state);
    const powerRes = resolvePowerGraph(state);
    const consoleLinks = resolveConsoleGraph(state);

    const enrichedPaths: ResolvedPath[] = pathRes.paths.map((p) => ({
      ...p,
      engineLinkId: this.linksByPathId.get(p.pathId)?.id,
    }));

    // Map each portKey -> attached cable for quick lookup
    const cableByPortKey = new Map<string, { cableId: Id; peerSummary: string }>();
    const devById = new Map(state.devices.map((d) => [d.id, d]));
    for (const c of state.cables) {
      const da = devById.get(c.a.deviceId);
      const db = devById.get(c.b.deviceId);
      const pa = da ? resolveDevicePortSpec(da, c.a.portId) : undefined;
      const pb = db ? resolveDevicePortSpec(db, c.b.portId) : undefined;
      const ka = pa ? `${c.a.deviceId}::${pa.id}` : portKey(c.a);
      const kb = pb ? `${c.b.deviceId}::${pb.id}` : portKey(c.b);
      cableByPortKey.set(ka, { cableId: c.id, peerSummary: `${db?.hostname ?? c.b.deviceId}:${pb?.label ?? c.b.portId}` });
      cableByPortKey.set(kb, { cableId: c.id, peerSummary: `${da?.hostname ?? c.a.deviceId}:${pa?.label ?? c.a.portId}` });
    }

    const devices: ProjectedDevice[] = state.devices.map((pdev) => {
      const profile = getDeviceProfile(pdev.profileId)!;
      const engineDev = this.getEngineDevice(pdev.id);
      const member = this.memberOf(pdev.id);
      const placement = state.placements.find((p) => p.deviceId === pdev.id);
      const pwr = powerRes.devicePower.get(pdev.id) ?? {
        powered: pdev.powerSwitchOn,
        sourceSummary: 'Virtual Bench Power (Default)',
        connectedPduFeeds: 0,
        activePduFeeds: 0,
      };
      const conLink = consoleLinks.find((c) => c.targetDeviceId === pdev.id || c.hostDeviceId === pdev.id);

      const ports: ProjectedPort[] = portsOf(pdev).map((spec) => {
        const key = `${pdev.id}::${spec.id}`;
        const attached = cableByPortKey.get(key);
        const bound = spec.role === 'network' && spec.supported && engineDev ? this.resolveInterface(pdev, spec.id) : undefined;
        // A laptop's network adapter is only there while a cable is in it.
        const iface = bound?.kind === 'radio' ? undefined : bound;

        let adminUp = true;
        let operUp = false;
        let forwarding = false;
        let stpBlockedVlans: number[] = [];
        let errDisabled: string | undefined;
        let led: PortLedState = 'off';
        let statusLabel = 'Disconnected';
        let vlanSummary: string | undefined;
        let ipSummary: string | undefined;
        let channelGroup: string | undefined;
        let outletOn: boolean | undefined;

        if (!spec.supported) {
          led = 'gray';
          statusLabel = 'Unsupported';
        } else if (spec.role === 'power') {
          if (spec.connector === 'iec-c13') {
            outletOn = pdev.pduOutlets?.[spec.id] !== false;
            const live = pdev.powerSwitchOn && outletOn;
            operUp = live && Boolean(attached);
            led = live ? (attached ? 'green' : 'amber') : 'off';
            statusLabel = live ? (attached ? 'Power Delivering' : 'Outlet ON (Free)') : 'Outlet OFF';
          } else {
            const pLink = powerRes.powerLinks.find(
              (pl) => pl.targetDeviceId === pdev.id && pl.targetPortId === spec.id,
            );
            operUp = Boolean(pLink?.deliveringPower);
            led = operUp ? 'green' : attached ? 'amber' : 'off';
            statusLabel = operUp ? 'PSU Fed' : attached ? 'No Power from PDU' : 'Unplugged';
          }
        } else if (spec.role === 'stack') {
          const m = member && engineDev instanceof Switch ? engineDev.stack?.members[this.placeOf(pdev.id)!] : undefined;
          const far = m && engineDev instanceof Switch ? engineDev.stack!.neighbor(m, spec.id === 'stack2' ? 2 : 1) : undefined;
          operUp = Boolean(far);
          led = operUp ? 'green' : attached && pwr.powered ? 'amber' : 'off';
          statusLabel = operUp ? 'Stack Link OK' : attached ? 'Stack Link Down' : 'Stack Port Free';
        } else if (spec.role === 'console') {
          operUp = Boolean(attached) && pwr.powered;
          led = operUp ? 'green' : 'off';
          statusLabel = operUp ? 'Console Attached' : 'Console Free';
        } else if (spec.role === 'passive') {
          const pathId = attached ? pathRes.segmentToPathId.get(attached.cableId) : undefined;
          const rPath = pathId ? enrichedPaths.find((p) => p.pathId === pathId) : undefined;
          const link = rPath?.engineLinkId ? this.linksByPathId.get(rPath.pathId) : undefined;
          operUp = Boolean(link && link.a.isUp && link.b.isUp);
          led = operUp ? 'green' : attached ? 'amber' : 'off';
          statusLabel = operUp ? 'Patch Through (Active)' : attached ? 'Patched (No Active Link)' : 'Passive Port Free';
        } else if (iface && engineDev) {
          adminUp = iface.adminUp;
          operUp = iface.isUp;
          errDisabled = iface.errDisabled;
          const sw = iface.device;
          if (sw instanceof Switch) {
            stpBlockedVlans = operUp ? sw.stp.blockedVlans(sw.logicalOf(iface)) : [];
            vlanSummary = iface.mode === 'trunk' ? `Trunk (native ${iface.nativeVlan})` : `Access VLAN ${iface.accessVlan}`;
          }
          if (iface.ip) {
            ipSummary = `${iface.ip.address}/${iface.ip.prefix}`;
          }
          if (iface.bundled && iface.channelGroup) {
            channelGroup = `Po${iface.channelGroup.id}`;
          }
          forwarding = operUp && stpBlockedVlans.length === 0 && !errDisabled;

          if (!pwr.powered) {
            led = 'off';
            statusLabel = 'Power OFF';
          } else if (iface.offline) {
            led = 'off';
            statusLabel = 'Stack Member Down';
          } else if (errDisabled) {
            led = 'amber';
            statusLabel = `Err-Disabled (${errDisabled})`;
          } else if (!adminUp) {
            led = 'off';
            statusLabel = 'Admin Down (shutdown)';
          } else if (!operUp) {
            led = 'off';
            statusLabel = attached ? 'Down (No Peer/Mismatch)' : 'Not Connected';
          } else if (stpBlockedVlans.length > 0) {
            led = 'amber';
            statusLabel = `STP Blocking VLAN ${stpBlockedVlans.join(',')}`;
          } else {
            led = 'green';
            statusLabel = 'Up / Forwarding';
          }
        }

        return {
          id: spec.id,
          label: spec.label,
          nativeName: iface ? shortName(iface.name) : undefined,
          role: spec.role,
          connector: spec.connector,
          media: mediaEver(spec),
          face: spec.face,
          anchorMm: spec.anchorMm,
          outwardNormal: spec.outwardNormal,
          supported: spec.supported,
          unsupportedReason: spec.unsupportedReason,
          cabled: Boolean(attached),
          cableId: attached?.cableId,
          peerSummary: attached?.peerSummary,
          powered: pwr.powered,
          adminUp,
          operUp,
          forwarding,
          stpBlockedVlans,
          errDisabled,
          led,
          optic:iface && opticOf(iface),
          cage:spec.connector==='sfp' ? (spec.cage ?? 'sfp') : undefined,
          statusLabel:iface?.link ? mediaFault(iface.link)??statusLabel : statusLabel,
          vlanSummary,
          ipSummary,
          channelGroup,
          outletOn,
        };
      });

      return {
        id: pdev.id,
        hostname: this.devicesByAcademyId.get(pdev.id)?.hostname ?? pdev.hostname,
        profileId: pdev.profileId,
        category: profile.category,
        engineKind: engineDev?.kind,
        icon: pdev.icon ?? engineDev?.icon ?? profile.icon,
        modules: pdev.modules,
        ipRouting: engineDev instanceof Switch && engineDev.ipRouting,
        phoneRegistered: engineDev instanceof Pc && engineDev.voipConfig?.registered,
        wifiConnected: engineDev instanceof Pc && engineDev.wifi?.connected,
        hasFault: engineDev?.interfaces.some(i => i.errDisabled || (i.link && mediaFault(i.link))),
        rackMountable: profile.rackMountable,
        heightU: profile.heightU,
        widthMm: profile.widthMm,
        depthMm: profile.depthMm,
        chassisColor: profile.chassisColor,
        accentColor: profile.accentColor,
        logicalPosition: pdev.logicalPosition,
        placement,
        powerSwitchOn: pdev.powerSwitchOn,
        powerMode: pdev.powerMode,
        powered: pwr.powered,
        powerSourceSummary: pwr.sourceSummary,
        consoleConnected: Boolean(conLink),
        consolePeerId: conLink ? (conLink.hostDeviceId === pdev.id ? conLink.targetDeviceId : conLink.hostDeviceId) : undefined,
        subtitle: computeSubtitle(engineDev, pwr.powered),
        ...(member ? { stack: member } : {}),
        ...(engineDev instanceof Pc && engineDev.isCamera ? { aim: engineDev.cameraAim } : {}),
        ports,
      };
    });

    // Build Logical 2D links strictly as a projection of resolved complete physical paths + wireless air links
    const logicalLinks: ProjectedLogicalLink[] = [];
    for (const path of enrichedPaths) {
      if (path.status !== 'complete' || !path.b || !path.engineCableType) continue;
      const link = this.linksByPathId.get(path.pathId);
      const da = devById.get(path.a.deviceId);
      const db = devById.get(path.b.deviceId);
      if (!da || !db) continue;
      const ia = this.resolveInterface(da, path.a.portId);
      const ib = this.resolveInterface(db, path.b.portId);
      const blockedA = ia && ia.device instanceof Switch && ia.isUp ? ia.device.stp.blockedVlans(ia.device.logicalOf(ia)) : [];
      const blockedB = ib && ib.device instanceof Switch && ib.isUp ? ib.device.stp.blockedVlans(ib.device.logicalOf(ib)) : [];
      const blockedVlans = [...new Set([...blockedA, ...blockedB])].sort((x, y) => x - y);
      const up = Boolean(ia?.isUp && ib?.isUp);
      const errDisabled = ia?.errDisabled ?? ib?.errDisabled;
      const po =
        (ia?.bundled && ia.channelGroup ? `Po${ia.channelGroup.id}` : undefined) ??
        (ib?.bundled && ib.channelGroup ? `Po${ib.channelGroup.id}` : undefined);

      const lightOf = (iface: Interface | undefined, blk: number[]): 'up' | 'blocked' | 'down' => {
        if (!iface?.isUp) return 'down';
        return blk.length > 0 ? 'blocked' : 'up';
      };

      logicalLinks.push({
        pathId: path.pathId,
        engineLinkId: link?.id,
        sourceDeviceId: path.a.deviceId,
        sourcePortId: path.a.portId,
        sourceNativeName: ia ? shortName(ia.name) : path.a.portId,
        targetDeviceId: path.b.deviceId,
        targetPortId: path.b.portId,
        targetNativeName: ib ? shortName(ib.name) : path.b.portId,
        cable: path.engineCableType,
        segmentIds: path.segmentIds,
        viaPatchPanels: path.viaPatchPanels,
        sourceLight: lightOf(ia, blockedA),
        targetLight: lightOf(ib, blockedB),
        up,
        blockedVlans,
        errDisabled,
        channelGroup: po,
      });
    }

    // Stack cables join two switches on the diagram too.
    for (const c of state.cables) {
      if (c.media !== 'stack') continue;
      const ends = [c.a, c.b].map((e) => {
        const sw = this.getEngineDevice(e.deviceId);
        const m = sw instanceof Switch ? sw.stack?.members[this.placeOf(e.deviceId) ?? -1] : undefined;
        return { up: Boolean(m && sw instanceof Switch && sw.stack!.neighbor(m, e.portId === 'stack2' ? 2 : 1)), boots: m?.bootsAt !== undefined };
      });
      const light = ends.every((e) => e.up) ? 'up' : ends.some((e) => e.boots) ? 'blocked' : 'down';
      logicalLinks.push({
        pathId: `stack:${c.id}`,
        sourceDeviceId: c.a.deviceId,
        sourcePortId: c.a.portId,
        sourceNativeName: c.a.portId === 'stack2' ? 'Stack 2' : 'Stack 1',
        targetDeviceId: c.b.deviceId,
        targetPortId: c.b.portId,
        targetNativeName: c.b.portId === 'stack2' ? 'Stack 2' : 'Stack 1',
        cable: 'straight',
        segmentIds: [c.id],
        viaPatchPanels: [],
        sourceLight: light,
        targetLight: light,
        up: light === 'up',
        blockedVlans: [],
        isStack: true,
      });
    }

    // Add wireless air associations (pure engine projection)
    for (const [academyId, dev] of this.devicesByAcademyId.entries()) {
      const bss = dev instanceof Pc && dev.wifi?.connected ? dev.wifi.bss : undefined;
      if (!bss) continue;
      const apAcademyId = this.academyIdByEngineId.get(bss.radio.device.id);
      if (!apAcademyId) continue;
      logicalLinks.push({
        pathId: `air:${apAcademyId}:${academyId}`,
        engineLinkId: `air:${bss.radio.device.id}`,
        sourceDeviceId: academyId,
        sourcePortId: 'wifi0',
        sourceNativeName: 'Wi0',
        targetDeviceId: apAcademyId,
        targetPortId: 'radio',
        targetNativeName: 'Radio',
        cable: 'straight',
        segmentIds: [],
        viaPatchPanels: [],
        sourceLight: 'up',
        targetLight: 'up',
        up: true,
        blockedVlans: [],
        isWirelessAir: true,
        wirelessLabel: `${bss.wlan.ssid} · ch ${bss.channel}`,
      });
    }

    // Bounded trace summary projection (never clone full raw frames on every update)
    const linkIdToPathId = new Map<string, Id>();
    for (const [pid, link] of this.linksByPathId.entries()) linkIdToPathId.set(link.id, pid);

    const recentTraces = this.topology.trace.slice(-SAFETY_LIMITS.MAX_TRACE_RETURN);
    const traces: ProjectedTraceEntry[] = recentTraces.map((entry) => {
      const info = summarize(entry.frame);
      return {
        no: entry.no,
        at: entry.at,
        link: entry.link,
        pathId: linkIdToPathId.get(entry.link),
        from: entry.from,
        to: entry.to,
        protocol: info.protocol,
        summary: info.info,
      };
    });

    return {
      sessionId: meta.sessionId,
      revision: meta.revision,
      virtualTimeMs: this.topology.scheduler.now,
      pendingEvents: this.topology.scheduler.pending,
      requireConsoleCable: state.requireConsoleCable,
      requirePhysicalPower: state.requirePhysicalPower,
      annotations: state.annotations ?? [],
      racks: state.racks,
      devices,
      cables: state.cables,
      passivePairs: state.passivePairs,
      resolvedPaths: enrichedPaths,
      logicalLinks,
      consoleLinks,
      powerLinks: powerRes.powerLinks,
      traces,
      totalTraceCount: this.topology.trace.length,
      undoDepth: meta.undoDepth,
      redoDepth: meta.redoDepth,
    };
  }
}

function computeSubtitle(d: Device | undefined, powered: boolean): string | undefined {
  if (!d) return undefined;
  if (!powered) return 'POWER OFF';
  if (d instanceof LightweightAp) {
    return d.controller ? `joined ${d.controller.name}` : d.nic.ip && !d.apipa ? 'not joined' : 'no IP';
  }
  if (d instanceof WirelessController) {
    return d.management.ip ? d.management.ip.address : 'no mgmt IP';
  }
  if (d instanceof Pc) {
    if (d.wifi && !d.wifi.connected) return 'Wi-Fi off';
    const addr = d.nic.ip;
    const v6 = d.nic.ipv6?.addresses[0];
    return addr ? `${addr.address}/${addr.prefix}` : v6 ? `${v6.address}/${v6.prefix}` : 'no IP';
  }
  if (d instanceof Router) {
    const upCount = d.interfaces.filter((i) => i.kind === 'physical' && i.isUp).length;
    return `${upCount} up`;
  }
  if (d instanceof Switch) {
    const vlanCount = d.vlans.size;
    return `${vlanCount} VLAN${vlanCount === 1 ? '' : 's'}`;
  }
  return undefined;
}
