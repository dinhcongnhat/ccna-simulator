import type {
  DeviceCategory,
  DevicePlacement,
  Id,
  PhysicalDevice,
  PhysicalTopology,
  Rack,
  RackFrameType,
  RackTemplatePreset,
} from '@ccna-sim/contracts';
import { getDeviceProfile } from '@ccna-sim/device-catalog';
import { validateRackPlacement } from './validation';

/** Deterministic seeded PRNG (Mulberry32) for reproducible room/rack generation. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Priority order for deterministic rack vertical arrangement (highest U at top -> lowest U at bottom). */
const CATEGORY_PRIORITY: Record<DeviceCategory, number> = {
  'patch-panel': 10,
  'cable-manager': 20,
  switch: 30,
  router: 40,
  firewall: 45,
  wlc: 50,
  'blank-panel': 60,
  server: 70,
  pdu: 90,
  pc: 100,
  laptop: 100,
  camera: 100,
  printer: 100,
  voip: 100,
  ap: 100,
};

export interface RackGenerationInput {
  preset: RackTemplatePreset;
  rackCount: number;
  units: number;
  widthMm: number;
  depthMm: number;
  frameType: RackFrameType;
  racksPerRow: number;
  aisleGapMm: number;
  seed: number;
  autoPlaceUnplaced: boolean;
  respectLocked: boolean;
  addInfrastructure: boolean;
}

export interface AutoArrangeReport {
  placements: DevicePlacement[];
  placedDeviceIds: Id[];
  unplaced: { deviceId: Id; reason: string }[];
}

export interface RackGenerationPlan {
  newRacks: Rack[];
  newInfrastructureDevices: PhysicalDevice[];
  placements: DevicePlacement[];
  placedDeviceIds: Id[];
  unplaced: { deviceId: Id; reason: string }[];
  conflicts: string[];
}

export function presetDefaults(preset: RackTemplatePreset): { units: number; widthMm: number; depthMm: number; frameType: RackFrameType } {
  switch (preset) {
    case 'branch-12u':
      return { units: 12, widthMm: 600, depthMm: 600, frameType: 'open-frame' };
    case 'closet-24u':
      return { units: 24, widthMm: 600, depthMm: 800, frameType: 'closed-cabinet' };
    case 'datacenter-42u':
      return { units: 42, widthMm: 600, depthMm: 1000, frameType: 'closed-cabinet' };
    default:
      return { units: 42, widthMm: 600, depthMm: 1000, frameType: 'closed-cabinet' };
  }
}

/**
 * Deterministically plans auto-arrangement of rack-mountable devices across available racks
 * without duplicating devices, modifying cables/CLI, or moving locked placements.
 */
export function planAutoArrange(
  state: PhysicalTopology,
  options: { rackId?: Id; seed?: number; respectLocked?: boolean; onlyUnplaced?: boolean } = {},
): AutoArrangeReport {
  const respectLocked = options.respectLocked ?? true;
  const onlyUnplaced = options.onlyUnplaced ?? false;
  const targetRacks = options.rackId ? state.racks.filter((r) => r.id === options.rackId) : [...state.racks];

  // Keep placements that are locked or outside the scope of this operation
  const preservedPlacements: DevicePlacement[] = [];
  const fixedDeviceIds = new Set<Id>();

  for (const p of state.placements) {
    const inScope = !options.rackId || p.rackId === options.rackId;
    if (!inScope || (respectLocked && p.locked) || onlyUnplaced) {
      preservedPlacements.push(p);
      fixedDeviceIds.add(p.deviceId);
    }
  }

  // Sort candidate devices deterministically: category priority -> heightU desc -> id asc
  const candidates = state.devices
    .filter((d) => !fixedDeviceIds.has(d.id))
    .map((d) => ({ device: d, profile: getDeviceProfile(d.profileId) }))
    .sort((a, b) => {
      const pa = a.profile ? CATEGORY_PRIORITY[a.profile.category] : 999;
      const pb = b.profile ? CATEGORY_PRIORITY[b.profile.category] : 999;
      if (pa !== pb) return pa - pb;
      const ha = a.profile?.heightU ?? 0;
      const hb = b.profile?.heightU ?? 0;
      if (ha !== hb) return hb - ha;
      return a.device.id.localeCompare(b.device.id);
    });

  const workingPlacements = [...preservedPlacements];
  const placedDeviceIds: Id[] = [];
  const unplaced: { deviceId: Id; reason: string }[] = [];

  for (const { device, profile } of candidates) {
    if (!profile || !profile.rackMountable || profile.heightU <= 0) {
      unplaced.push({
        deviceId: device.id,
        reason: `${device.hostname} is an external/desktop device (kept on workbench).`,
      });
      continue;
    }

    // PDUs and heavy servers pack from bottom up; networking/patch panels pack from top down.
    const bottomUp = profile.category === 'pdu' || profile.category === 'server';
    let placed = false;
    let lastReason = 'No rack with sufficient free contiguous U slots or depth.';

    for (const rack of targetRacks) {
      if (profile.depthMm > rack.depthMm) {
        lastReason = `Chassis depth (${profile.depthMm}mm) exceeds ${rack.label} depth (${rack.depthMm}mm).`;
        continue;
      }

      const startCandidates: number[] = [];
      if (bottomUp) {
        for (let u = 1; u <= rack.units - profile.heightU + 1; u++) startCandidates.push(u);
      } else {
        for (let u = rack.units - profile.heightU + 1; u >= 1; u--) startCandidates.push(u);
      }

      for (const startU of startCandidates) {
        const proposal: DevicePlacement = {
          deviceId: device.id,
          rackId: rack.id,
          startU,
          heightU: profile.heightU,
          mountFace: profile.defaultMountFace,
          locked: false,
        };
        const probeState: PhysicalTopology = { ...state, placements: workingPlacements };
        const check = validateRackPlacement(probeState, proposal);
        if (check.ok) {
          workingPlacements.push(proposal);
          placedDeviceIds.push(device.id);
          placed = true;
          break;
        } else {
          lastReason = check.error.message;
        }
      }
      if (placed) break;
    }

    if (!placed) {
      unplaced.push({ deviceId: device.id, reason: lastReason });
    }
  }

  return { placements: workingPlacements, placedDeviceIds, unplaced };
}

/**
 * Deterministically plans a new room/rack row layout and optional infrastructure + auto-placement.
 * Previewable before committing; never duplicates existing devices or creates surprise cables/CLI.
 */
export function planRackGeneration(state: PhysicalTopology, input: RackGenerationInput): RackGenerationPlan {
  const rng = mulberry32(input.seed);
  const existingRackIds = new Set(state.racks.map((r) => r.id));
  const existingDeviceIds = new Set(state.devices.map((d) => d.id));
  const existingHostnames = new Set(state.devices.map((d) => d.hostname.toLowerCase()));

  const newRacks: Rack[] = [];
  const newInfrastructureDevices: PhysicalDevice[] = [];
  const conflicts: string[] = [];

  const rowBaseOffset = state.racks.length > 0 ? Math.max(...state.racks.map((r) => r.row)) + 1 : 0;
  const pitchX = input.widthMm + 80;
  const pitchZ = input.depthMm + input.aisleGapMm;

  for (let i = 0; i < input.rackCount; i++) {
    const row = rowBaseOffset + Math.floor(i / input.racksPerRow);
    const col = i % input.racksPerRow;
    const rowLetter = String.fromCharCode(65 + (row % 26));
    const colNum = String(col + 1).padStart(2, '0');
    let rackNum = state.racks.length + i + 1;
    let rackId = `rack-${rackNum}`;
    while (existingRackIds.has(rackId)) {
      rackNum++;
      rackId = `rack-${rackNum}`;
    }
    existingRackIds.add(rackId);

    // Deterministic jitter-free grid coordinates (rng reserved for deterministic ID/slot tie-breaking)
    void rng();
    const xMm = col * pitchX;
    const zMm = row * pitchZ;

    newRacks.push({
      id: rackId,
      roomId: 'room-main',
      label: `RACK ${rowLetter}${colNum}`,
      units: input.units,
      widthMm: input.widthMm,
      depthMm: input.depthMm,
      positionMm: [xMm, 0, zMm],
      rotationDeg: row % 2 === 1 ? 180 : 0, // Hot/cold aisle orientation
      frameType: input.frameType,
      row,
      column: col,
      reservedU: [],
    });

    if (input.addInfrastructure && input.units >= 6) {
      const makeInfra = (prefix: string, profileId: string) => {
        let idx = 1;
        while (
          existingDeviceIds.has(`${prefix.toLowerCase()}${idx}`) ||
          existingHostnames.has(`${prefix.toLowerCase()}${idx}`)
        ) {
          idx++;
        }
        const id = `${prefix.toLowerCase()}${idx}`;
        const hostname = `${prefix}${idx}`;
        existingDeviceIds.add(id);
        existingHostnames.add(hostname.toLowerCase());
        newInfrastructureDevices.push({
          id,
          hostname,
          profileId,
          logicalPosition: { x: col * 220, y: -120 - row * 120 },
          powerSwitchOn: true,
          powerMode: 'virtual-default',
          ...(profileId === 'rack-pdu-8'
            ? {
                pduOutlets: {
                  out01: true,
                  out02: true,
                  out03: true,
                  out04: true,
                  out05: true,
                  out06: true,
                  out07: true,
                  out08: true,
                },
              }
            : {}),
        });
      };
      makeInfra('PP', 'passive-patch-24');
      makeInfra('CM', 'cable-manager-1u');
      makeInfra('PDU', 'rack-pdu-8');
    }
  }

  const combinedState: PhysicalTopology = {
    ...state,
    racks: [...state.racks, ...newRacks],
    devices: [...state.devices, ...newInfrastructureDevices],
  };

  if (!input.autoPlaceUnplaced && newInfrastructureDevices.length === 0) {
    return {
      newRacks,
      newInfrastructureDevices,
      placements: state.placements,
      placedDeviceIds: [],
      unplaced: [],
      conflicts,
    };
  }

  // If autoPlaceUnplaced is false but addInfrastructure is true, place only the newly created infrastructure devices.
  if (!input.autoPlaceUnplaced && newInfrastructureDevices.length > 0) {
    const infraState: PhysicalTopology = {
      ...combinedState,
      devices: newInfrastructureDevices,
      placements: [],
    };
    const infraPlaced = planAutoArrange(infraState, { seed: input.seed, respectLocked: true, onlyUnplaced: true });
    return {
      newRacks,
      newInfrastructureDevices,
      placements: [...state.placements, ...infraPlaced.placements],
      placedDeviceIds: infraPlaced.placedDeviceIds,
      unplaced: infraPlaced.unplaced,
      conflicts,
    };
  }

  const arranged = planAutoArrange(combinedState, {
    seed: input.seed,
    respectLocked: input.respectLocked,
    onlyUnplaced: true,
  });

  return {
    newRacks,
    newInfrastructureDevices,
    placements: arranged.placements,
    placedDeviceIds: arranged.placedDeviceIds,
    unplaced: arranged.unplaced,
    conflicts,
  };
}
