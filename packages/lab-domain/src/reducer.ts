import {
  SAFETY_LIMITS,
  type CableSegment,
  type DomainCommand,
  type DomainError,
  type Id,
  type PhysicalDevice,
  type PhysicalTopology,
  type Rack,
} from '@ccna-sim/contracts';
import { getDeviceProfile, modulesFor, portsOf, resolveProfileId } from '@ccna-sim/device-catalog';
import { cableLanes, computeCableWaypointsMm } from './geometry';
import { planAutoArrange, planRackGeneration } from './rack-generator';
import { validateCableConnect, validateRackPlacement } from './validation';

export type ReduceResult =
  | {
      ok: true;
      state: PhysicalTopology;
      mutatesEngine: boolean;
      undoable: boolean;
      autoArrangeReport?: { placedDeviceIds: Id[]; unplaced: { deviceId: Id; reason: string }[] };
    }
  | { ok: false; error: DomainError };

export function createEmptyPhysicalTopology(): PhysicalTopology {
  return {
    racks: [],
    devices: [],
    placements: [],
    cables: [],
    passivePairs: [],
    requireConsoleCable: false,
    requirePhysicalPower: false,
  };
}

/** Recomputes deterministic routing waypoints for all cables after rack/placement mutations. */
export function recomputeAllCableWaypoints(state: PhysicalTopology): PhysicalTopology {
  const lanes = cableLanes(state.cables);
  const cables = state.cables.map((c) => ({
    ...c,
    routeWaypoints: computeCableWaypointsMm(state, c, lanes.get(c.id)),
  }));
  return { ...state, cables };
}

function defaultHostnameForCategory(state: PhysicalTopology, profileId: string): string {
  const profile = getDeviceProfile(profileId);
  const prefixMap: Record<string, string> = {
    router: 'R',
    firewall: 'FW',
    switch: 'SW',
    pc: 'PC',
    laptop: 'LAPTOP',
    camera: 'CAM',
    printer: 'PRT',
    voip: 'PHONE',
    server: 'SRV',
    wlc: 'WLC',
    ap: 'AP',
    'patch-panel': 'PP',
    pdu: 'PDU',
    'cable-manager': 'CM',
    'blank-panel': 'BLK',
  };
  const prefix = profileId.startsWith('generic-switch-stack-') ? 'STACK' : profileId.startsWith('generic-core-switch-') ? 'CORE' : prefixMap[profile?.category ?? ''] ?? 'DEV';
  const existing = new Set(state.devices.map((d) => d.hostname.toLowerCase()));
  for (let n = 1; ; n++) {
    const candidate = `${prefix}${n}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
}

/** The first place on the diagram, in reading order from where the nth device would go, that covers no other device. */
function freeSpot(state: PhysicalTopology, n: number): { x: number; y: number } {
  for (let k = n; ; k++) {
    const at = { x: 80 + (k % 5) * 170, y: 100 + Math.floor(k / 5) * 150 };
    if (!state.devices.some((d) => Math.abs(d.logicalPosition.x - at.x) < 160 && Math.abs(d.logicalPosition.y - at.y) < 135)) return at;
  }
}

/**
 * Pure domain reducer for all physical, rack, cabling, power, and layout commands.
 * CLI & simulation-clock commands are handled by the runtime/engine-adapter layer.
 */
export function reducePhysicalCommand(state: PhysicalTopology, command: DomainCommand): ReduceResult {
  switch (command.type) {
    case 'rack.create': {
      if (state.racks.length >= SAFETY_LIMITS.MAX_RACKS) {
        return {
          ok: false,
          error: { code: 'LIMIT_EXCEEDED', message: `Maximum rack limit (${SAFETY_LIMITS.MAX_RACKS}) reached.` },
        };
      }
      if (state.racks.some((r) => r.id === command.rackId)) {
        return { ok: false, error: { code: 'DUPLICATE_ID', message: `Rack ID "${command.rackId}" already exists.` } };
      }
      const col = command.column ?? state.racks.length;
      const defaultPos: [number, number, number] = [col * (command.widthMm + 80), 0, (command.row ?? 0) * (command.depthMm + 1200)];
      const rack: Rack = {
        id: command.rackId,
        roomId: 'room-main',
        label: command.label,
        units: command.units,
        widthMm: command.widthMm,
        depthMm: command.depthMm,
        positionMm: command.positionMm ?? defaultPos,
        rotationDeg: command.rotationDeg,
        frameType: command.frameType,
        row: command.row,
        column: command.column,
        reservedU: command.reservedU,
      };
      return {
        ok: true,
        // The desk stands to the right of the last rack.
        state: recomputeAllCableWaypoints({ ...state, racks: [...state.racks, rack] }),
        mutatesEngine: false,
        undoable: true,
      };
    }

    case 'rack.rename': {
      if (!state.racks.some((r) => r.id === command.rackId))
        return { ok: false, error: { code: 'RACK_NOT_FOUND', message: `Rack "${command.rackId}" not found.` } };
      const racks = state.racks.map((r) => (r.id === command.rackId ? { ...r, label: command.label } : r));
      return { ok: true, state: { ...state, racks }, mutatesEngine: false, undoable: true };
    }

    case 'rack.delete': {
      if (!state.racks.some((r) => r.id === command.rackId)) {
        return { ok: false, error: { code: 'RACK_NOT_FOUND', message: `Rack "${command.rackId}" not found.` } };
      }
      // Safe delete: unplace devices in the deleted rack without deleting network devices or configs!
      const next: PhysicalTopology = {
        ...state,
        racks: state.racks.filter((r) => r.id !== command.rackId),
        placements: state.placements.filter((p) => p.rackId !== command.rackId),
      };
      return { ok: true, state: recomputeAllCableWaypoints(next), mutatesEngine: false, undoable: true };
    }

    case 'rack.generate': {
      if (state.racks.length + command.rackCount > SAFETY_LIMITS.MAX_RACKS) {
        return {
          ok: false,
          error: { code: 'LIMIT_EXCEEDED', message: `Cannot exceed ${SAFETY_LIMITS.MAX_RACKS} racks.` },
        };
      }
      const plan = planRackGeneration(state, command);
      const next: PhysicalTopology = {
        ...state,
        racks: [...state.racks, ...plan.newRacks],
        devices: [...state.devices, ...plan.newInfrastructureDevices],
        placements: plan.placements,
      };
      return {
        ok: true,
        state: recomputeAllCableWaypoints(next),
        mutatesEngine: false,
        undoable: true,
        autoArrangeReport: {
          placedDeviceIds: plan.placedDeviceIds,
          unplaced: plan.unplaced,
        },
      };
    }

    case 'layout.autoArrange': {
      const report = planAutoArrange(state, {
        rackId: command.rackId,
        seed: command.seed,
        respectLocked: command.respectLocked,
      });
      const next: PhysicalTopology = {
        ...state,
        placements: report.placements,
      };
      return {
        ok: true,
        state: recomputeAllCableWaypoints(next),
        mutatesEngine: false,
        undoable: true,
        autoArrangeReport: {
          placedDeviceIds: report.placedDeviceIds,
          unplaced: report.unplaced,
        },
      };
    }

    case 'device.create': {
      if (state.devices.length >= SAFETY_LIMITS.MAX_DEVICES) {
        return {
          ok: false,
          error: { code: 'LIMIT_EXCEEDED', message: `Maximum device limit (${SAFETY_LIMITS.MAX_DEVICES}) reached.` },
        };
      }
      if (state.devices.some((d) => d.id === command.deviceId)) {
        return {
          ok: false,
          error: { code: 'DUPLICATE_ID', message: `Device ID "${command.deviceId}" already exists.` },
        };
      }
      const resolvedProfileId = resolveProfileId(command.profileId);
      const profile = getDeviceProfile(resolvedProfileId);
      if (!profile) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: `Unknown device profile "${command.profileId}".` },
        };
      }
      const hostname = command.hostname?.trim() || defaultHostnameForCategory(state, resolvedProfileId);
      if (state.devices.some((d) => d.hostname.toLowerCase() === hostname.toLowerCase())) {
        return {
          ok: false,
          error: { code: 'DUPLICATE_HOSTNAME', message: `Hostname "${hostname}" is already in use.` },
        };
      }

      const n = state.devices.length;
      const device: PhysicalDevice = {
        id: command.deviceId,
        hostname,
        profileId: resolvedProfileId,
        logicalPosition: command.logicalPosition ?? freeSpot(state, n),
        powerSwitchOn: true,
        powerMode: command.powerMode ?? (state.requirePhysicalPower ? 'physical-pdu' : 'virtual-default'),
        ...(profile.category === 'pdu'
          ? {
              pduOutlets: Object.fromEntries(profile.ports.map((p) => [p.id, true])),
            }
          : {}),
      };

      const nextDevices = [...state.devices, device];
      let nextPlacements = state.placements;
      if (command.placement) {
        const proposal = {
          deviceId: device.id,
          rackId: command.placement.rackId,
          startU: command.placement.startU,
          heightU: profile.heightU,
          mountFace: command.placement.mountFace,
          locked: false,
        };
        const check = validateRackPlacement({ ...state, devices: nextDevices }, proposal);
        if (!check.ok) return check;
        nextPlacements = [...state.placements, proposal];
      }

      return {
        ok: true,
        // One more device on the desk may move the others along.
        state: recomputeAllCableWaypoints({ ...state, devices: nextDevices, placements: nextPlacements }),
        mutatesEngine: profile.engineFactoryKey !== null,
        undoable: true,
      };
    }

    case 'device.remove': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      const profile = getDeviceProfile(target.profileId);
      const next: PhysicalTopology = {
        ...state,
        devices: state.devices.filter((d) => d.id !== command.deviceId),
        placements: state.placements.filter((p) => p.deviceId !== command.deviceId),
        cables: state.cables.filter((c) => c.a.deviceId !== command.deviceId && c.b.deviceId !== command.deviceId),
        passivePairs: state.passivePairs.filter(
          (p) => p.a.deviceId !== command.deviceId && p.b.deviceId !== command.deviceId,
        ),
      };
      return {
        ok: true,
        state: recomputeAllCableWaypoints(next),
        mutatesEngine: profile?.engineFactoryKey !== null || state.cables.some((c) => c.a.deviceId === command.deviceId || c.b.deviceId === command.deviceId),
        undoable: true,
      };
    }

    case 'device.optic': {
      const target=state.devices.find(d=>d.id===command.deviceId);
      if (!target || !portsOf(target).some(p=>p.id===command.portId && p.connector==='sfp' && p.supported))
        return {ok:false,error:{code:'PORT_UNSUPPORTED',message:'Select an optical port.'}};
      if(command.fiber && state.cables.some(c=>c.media==='sfp-dac'&&[c.a,c.b].some(end=>end.deviceId===target.id&&end.portId===command.portId))){
        return {ok:false,error:{code:'PORT_OCCUPIED',message:'Disconnect the SFP DAC before installing an optical module.'}};
      }
      const optics={...target.optics};
      if (command.fiber) optics[command.portId]=command.fiber;
      else delete optics[command.portId];
      return {ok:true,state:{...state,devices:state.devices.map(d=>d===target?{...target,optics}:d)},mutatesEngine:true,undoable:true};
    }
    case 'device.addModule': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      if (!modulesFor(target).includes(command.module))
        return { ok: false, error: { code: 'LIMIT_EXCEEDED', message: `${target.hostname} has no room for the module ${command.module}.` } };
      const modules = [...(target.modules ?? []), command.module];
      return { ok: true, state: { ...state, devices: state.devices.map((d) => (d === target ? { ...d, modules } : d)) }, mutatesEngine: true, undoable: true };
    }
    case 'device.removeModule': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      const slot = target?.modules?.length;
      if (!target || !slot) return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'There is no expansion module to take out.' } };
      const mine = (id: string) => id.startsWith(`m${slot}p`);
      if (state.cables.some((c) => [c.a, c.b].some((e) => e.deviceId === target.id && mine(e.portId))))
        return { ok: false, error: { code: 'PORT_OCCUPIED', message: `Unplug the cables in module ${slot} of ${target.hostname} first.` } };
      const optics = Object.fromEntries(Object.entries(target.optics ?? {}).filter(([id]) => !mine(id)));
      return { ok: true, state: { ...state, devices: state.devices.map((d) => (d === target ? { ...d, optics, modules: target.modules!.slice(0, -1) } : d)) }, mutatesEngine: true, undoable: true };
    }
    case 'device.icon': {
      if (!state.devices.some((d) => d.id === command.deviceId))
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      return {
        ok: true,
        state: { ...state, devices: state.devices.map((d) => (d.id === command.deviceId ? { ...d, icon: command.icon ?? undefined } : d)) },
        mutatesEngine: false,
        undoable: true,
      };
    }

    case 'annotations.set':
      return {
        ok: true,
        state: { ...state, annotations: command.annotations },
        mutatesEngine: false,
        // Every letter typed in a note is a command: only adding and removing are steps to undo.
        undoable: command.annotations.length !== (state.annotations?.length ?? 0),
      };

    case 'device.rename': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      const nextName = command.hostname.trim();
      if (!nextName) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Hostname cannot be empty.' } };
      }
      if (state.devices.some((d) => d.id !== target.id && d.hostname.toLowerCase() === nextName.toLowerCase())) {
        return { ok: false, error: { code: 'DUPLICATE_HOSTNAME', message: `Hostname "${nextName}" already exists.` } };
      }
      const next: PhysicalTopology = {
        ...state,
        devices: state.devices.map((d) => (d.id === target.id ? { ...d, hostname: nextName } : d)),
      };
      return { ok: true, state: next, mutatesEngine: true, undoable: true };
    }

    case 'device.place': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      const profile = getDeviceProfile(target.profileId);
      const existing = state.placements.find((p) => p.deviceId === command.deviceId);
      if (existing?.locked) {
        return {
          ok: false,
          error: {
            code: 'DEVICE_LOCKED',
            message: `${target.hostname} placement is locked. Unlock it before moving.`,
          },
        };
      }
      const proposal = {
        deviceId: command.deviceId,
        rackId: command.rackId,
        startU: command.startU,
        heightU: profile?.heightU ?? 1,
        mountFace: command.mountFace,
        locked: false,
      };
      const check = validateRackPlacement(state, proposal, command.deviceId);
      if (!check.ok) return check;

      const nextPlacements = [
        ...state.placements.filter((p) => p.deviceId !== command.deviceId),
        proposal,
      ];
      // Moving rack placement updates cable geometry only — zero protocol/CLI reset!
      return {
        ok: true,
        state: recomputeAllCableWaypoints({ ...state, placements: nextPlacements }),
        mutatesEngine: false,
        undoable: true,
      };
    }

    case 'device.unplace': {
      const existing = state.placements.find((p) => p.deviceId === command.deviceId);
      if (!existing) {
        return { ok: true, state, mutatesEngine: false, undoable: false };
      }
      if (existing.locked) {
        return { ok: false, error: { code: 'DEVICE_LOCKED', message: 'Device placement is locked.' } };
      }
      const next: PhysicalTopology = {
        ...state,
        placements: state.placements.filter((p) => p.deviceId !== command.deviceId),
      };
      return { ok: true, state: recomputeAllCableWaypoints(next), mutatesEngine: false, undoable: true };
    }

    case 'desk.arrange': {
      const known = new Set(state.devices.map((d) => d.id));
      const deskOrder = [...new Set(command.order)].filter((id) => known.has(id));
      return { ok: true, state: recomputeAllCableWaypoints({ ...state, deskOrder }), mutatesEngine: false, undoable: true };
    }

    case 'device.lockPlacement': {
      const existing = state.placements.find((p) => p.deviceId === command.deviceId);
      if (!existing) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Device is not currently placed in a rack.' } };
      }
      return {
        ok: true,
        state: {
          ...state,
          placements: state.placements.map((p) =>
            p.deviceId === command.deviceId ? { ...p, locked: command.locked } : p,
          ),
        },
        mutatesEngine: false,
        undoable: true,
      };
    }

    case 'device.moveLogical': {
      if (!state.devices.some((d) => d.id === command.deviceId)) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      return {
        ok: true,
        state: {
          ...state,
          devices: state.devices.map((d) =>
            d.id === command.deviceId ? { ...d, logicalPosition: command.position } : d,
          ),
        },
        mutatesEngine: false,
        undoable: false,
      };
    }

    case 'device.power': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      return {
        ok: true,
        state: {
          ...state,
          devices: state.devices.map((d) =>
            d.id === command.deviceId ? { ...d, powerSwitchOn: command.on } : d,
          ),
        },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'device.setPowerMode': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };
      }
      return {
        ok: true,
        state: {
          ...state,
          devices: state.devices.map((d) =>
            d.id === command.deviceId ? { ...d, powerMode: command.powerMode } : d,
          ),
        },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'pdu.outletPower': {
      const target = state.devices.find((d) => d.id === command.deviceId);
      if (!target) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `PDU "${command.deviceId}" not found.` } };
      }
      return {
        ok: true,
        state: {
          ...state,
          devices: state.devices.map((d) =>
            d.id === command.deviceId
              ? { ...d, pduOutlets: { ...(d.pduOutlets ?? {}), [command.portId]: command.on } }
              : d,
          ),
        },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'cable.connect': {
      const defaultColorByMedia: Record<string, string> = {
        'copper-straight': '#2563eb',
        'copper-crossover': '#d97706',
        'fiber-sm': '#eab308',
        'fiber-mm': '#06b6d4',
        'sfp-dac': '#2dd4bf',
        console: '#0284c7',
        power: '#1e293b',
      };
      const cable: CableSegment = {
        id: command.cableId,
        a: command.a,
        b: command.b,
        media: command.media,
        label: command.label ?? command.cableId,
        color: command.color ?? defaultColorByMedia[command.media] ?? '#2563eb',
        routeWaypoints: [],
        createdAt: Date.now(),
        virtualSynthesized: false,
      };
      const check = validateCableConnect(state, cable);
      if (!check.ok) return check;
      const waypoints = computeCableWaypointsMm(state, cable, cableLanes([...state.cables, cable]).get(cable.id));
      const committed: CableSegment = { ...cable, routeWaypoints: waypoints };
      return {
        ok: true,
        state: { ...state, cables: [...state.cables, committed] },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'cable.setConditions': {
      const current = state.cables.find((c) => c.id === command.cableId);
      if (!current) {
        return { ok: false, error: { code: 'CABLE_NOT_FOUND', message: `Cable "${command.cableId}" not found.` } };
      }
      if (current.media === 'console' || current.media === 'power') {
        return { ok: false, error: { code: 'WRONG_MEDIA', message: 'Only network cables have distance, delay and loss.' } };
      }
      const { conditions: _old, ...rest } = current;
      void _old;
      const next: CableSegment = command.conditions ? { ...rest, conditions: command.conditions } : rest;
      return {
        ok: true,
        state: { ...state, cables: state.cables.map((c) => (c.id === current.id ? next : c)) },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'cable.update': {
      if (!state.cables.some((c) => c.id === command.cableId)) {
        return { ok: false, error: { code: 'CABLE_NOT_FOUND', message: `Cable "${command.cableId}" not found.` } };
      }
      return {
        ok: true,
        state: {
          ...state,
          cables: state.cables.map((c) =>
            c.id === command.cableId ? { ...c, label: command.label ?? c.label, color: command.color ?? c.color } : c,
          ),
        },
        mutatesEngine: false,
        undoable: true,
      };
    }

    // The runtime applies the configuration to the engine once the physical part has gone through.
    case 'device.configure':
      return state.devices.some((d) => d.id === command.deviceId)
        ? { ok: true, state, mutatesEngine: true, undoable: false }
        : { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${command.deviceId}" not found.` } };

    case 'batch': {
      let next = state;
      let mutatesEngine = false;
      for (const step of command.commands) {
        const res = reducePhysicalCommand(next, step);
        if (!res.ok) return res;
        next = res.state;
        mutatesEngine ||= res.mutatesEngine;
      }
      return { ok: true, state: next, mutatesEngine, undoable: next !== state };
    }

    case 'cable.disconnect': {
      if (!state.cables.some((c) => c.id === command.cableId)) {
        return { ok: false, error: { code: 'CABLE_NOT_FOUND', message: `Cable "${command.cableId}" not found.` } };
      }
      return {
        ok: true,
        state: { ...state, cables: state.cables.filter((c) => c.id !== command.cableId) },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'cable.disconnectMany': {
      const removeSet = new Set(command.cableIds);
      const found = state.cables.some((c) => removeSet.has(c.id));
      if (!found) {
        return { ok: false, error: { code: 'CABLE_NOT_FOUND', message: 'None of the specified cables exist.' } };
      }
      return {
        ok: true,
        state: { ...state, cables: state.cables.filter((c) => !removeSet.has(c.id)) },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'patch.setPairs': {
      const dev = state.devices.find((d) => d.id === command.deviceId);
      if (!dev) {
        return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Patch panel "${command.deviceId}" not found.` } };
      }
      // Replace explicit passivePairs for this device while checking for duplicate endpoints
      const seen = new Set<string>();
      for (const p of command.pairs) {
        const ka = `${p.a.deviceId}::${p.a.portId}`;
        const kb = `${p.b.deviceId}::${p.b.portId}`;
        if (ka === kb || seen.has(ka) || seen.has(kb)) {
          return {
            ok: false,
            error: { code: 'PASSIVE_BRANCH', message: 'Each passive patch port may belong to at most one internal pair.' },
          };
        }
        seen.add(ka);
        seen.add(kb);
      }
      const others = state.passivePairs.filter(
        (p) => p.a.deviceId !== command.deviceId && p.b.deviceId !== command.deviceId,
      );
      return {
        ok: true,
        state: { ...state, passivePairs: [...others, ...command.pairs] },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'session.setPolicy': {
      return {
        ok: true,
        state: {
          ...state,
          requireConsoleCable: command.requireConsoleCable ?? state.requireConsoleCable,
          requirePhysicalPower: command.requirePhysicalPower ?? state.requirePhysicalPower,
        },
        mutatesEngine: true,
        undoable: true,
      };
    }

    case 'session.clear': {
      return {
        ok: true,
        state: createEmptyPhysicalTopology(),
        mutatesEngine: true,
        undoable: true,
      };
    }

    default:
      return {
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: `Command "${command.type}" is not a physical domain command.` },
      };
  }
}
