import {
  SAFETY_LIMITS,
  type CableSegment,
  type DevicePlacement,
  type PhysicalDevice,
  type PhysicalTopology,
  type PortRef,
  type Rack,
  type Vec3Mm,
} from '@ccna-sim/contracts';
import { getDeviceProfile } from '@ccna-sim/device-catalog';

export const UNIT_HEIGHT_MM = SAFETY_LIMITS.UNIT_HEIGHT_MM; // 44.45 mm
export const RACK_BASE_HEIGHT_MM = 90; // Plinth / caster clearance from floor
export const RACK_TOP_CAP_MM = 60;
export const RAIL_FRONT_INSET_MM = 55; // Front mounting rail setback from cabinet front face

export function mmToMeters(mm: number): number {
  return mm / 1000;
}

/** Center Y height (mm from floor) of a device mounted at [startU .. startU + heightU - 1]. */
export function placementCenterYMm(startU: number, heightU: number): number {
  return RACK_BASE_HEIGHT_MM + (startU - 1 + heightU / 2) * UNIT_HEIGHT_MM;
}

/** Total external cabinet height in mm. */
export function rackTotalHeightMm(units: number): number {
  return RACK_BASE_HEIGHT_MM + units * UNIT_HEIGHT_MM + RACK_TOP_CAP_MM;
}

/** Resolves a device's port ID (accounting for semantic alias overrides on the device). */
export function resolveDevicePortSpec(device: PhysicalDevice, portId: string) {
  const profile = getDeviceProfile(device.profileId);
  if (!profile) return undefined;
  const aliased = device.portAliases?.[portId] ?? portId;
  return profile.ports.find((p) => p.id === aliased) ?? profile.ports.find((p) => p.id === portId);
}

/** Computes a workbench position (mm) for an unplaced external device (PC, Laptop, AP, etc.). */
export function externalDeviceWorldPositionMm(state: PhysicalTopology, deviceId: string): Vec3Mm {
  const unplaced = state.devices.filter((d) => !state.placements.some((p) => p.deviceId === d.id));
  const idx = Math.max(0, unplaced.findIndex((d) => d.id === deviceId));
  // Place external workbench neatly to the right of the rightmost rack
  const maxRackX = state.racks.reduce((acc, r) => Math.max(acc, r.positionMm[0] + r.widthMm / 2), 300);
  const col = idx % 3;
  const row = Math.floor(idx / 3);
  return [maxRackX + 680 + col * 520, 780, -260 + row * 520];
}

/** Computes world coordinates (mm) and outward unit normal for a physical port anchor. */
export function portWorldAnchorMm(
  state: PhysicalTopology,
  ref: PortRef,
): { positionMm: Vec3Mm; normal: Vec3Mm; rack?: Rack; placement?: DevicePlacement } | undefined {
  const device = state.devices.find((d) => d.id === ref.deviceId);
  if (!device) return undefined;
  const profile = getDeviceProfile(device.profileId);
  const port = resolveDevicePortSpec(device, ref.portId);
  if (!profile || !port) return undefined;

  const placement = state.placements.find((p) => p.deviceId === device.id);
  if (!placement) {
    const base = externalDeviceWorldPositionMm(state, device.id);
    return {
      positionMm: [
        base[0] + port.anchorMm[0],
        base[1] + port.anchorMm[1],
        base[2] + port.anchorMm[2],
      ],
      normal: [...port.outwardNormal] as Vec3Mm,
    };
  }

  const rack = state.racks.find((r) => r.id === placement.rackId);
  if (!rack) return undefined;

  const centerY = placementCenterYMm(placement.startU, placement.heightU);
  // Front-mounted chassis sits aligned near front rail (+Z); rear-mounted sits near rear rail (-Z).
  const frontRailZ = rack.depthMm / 2 - RAIL_FRONT_INSET_MM;
  const rearRailZ = -rack.depthMm / 2 + RAIL_FRONT_INSET_MM;
  const chassisCenterZ =
    placement.mountFace === 'front'
      ? frontRailZ - profile.depthMm / 2
      : rearRailZ + profile.depthMm / 2;

  const rotRad = (rack.rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const localX = port.anchorMm[0];
  const localY = centerY + port.anchorMm[1];
  const localZ = chassisCenterZ + port.anchorMm[2];

  const worldX = rack.positionMm[0] + localX * cosR + localZ * sinR;
  const worldY = rack.positionMm[1] + localY;
  const worldZ = rack.positionMm[2] - localX * sinR + localZ * cosR;

  const [nx, ny, nz] = port.outwardNormal;
  const worldNormal: Vec3Mm = [nx * cosR + nz * sinR, ny, -nx * sinR + nz * cosR];

  return {
    positionMm: [Number(worldX.toFixed(2)), Number(worldY.toFixed(2)), Number(worldZ.toFixed(2))],
    normal: worldNormal,
    rack,
    placement,
  };
}

/**
 * Generates clean, deterministic 3D routing waypoints (in mm) for a cable so it exits perpendicular
 * to the port connector, routes via side cable management channels when vertical span is non-trivial,
 * and avoids slicing straight through rack equipment chassis.
 */
export function computeCableWaypointsMm(
  state: PhysicalTopology,
  cable: Pick<CableSegment, 'id' | 'a' | 'b'>,
  laneIndex = 0,
): Vec3Mm[] {
  const anchorA = portWorldAnchorMm(state, cable.a);
  const anchorB = portWorldAnchorMm(state, cable.b);
  if (!anchorA || !anchorB) return [];

  const [ax, ay, az] = anchorA.positionMm;
  const [bx, by, bz] = anchorB.positionMm;
  const [anx, any, anz] = anchorA.normal;
  const [bnx, bny, bnz] = anchorB.normal;

  const stubMm = 48 + (laneIndex % 5) * 9;
  const exitA: Vec3Mm = [ax + anx * stubMm, ay + any * stubMm, az + anz * stubMm];
  const exitB: Vec3Mm = [bx + bnx * stubMm, by + bny * stubMm, bz + bnz * stubMm];

  // Same rack: route neatly via side rail vertical cable channel (left or right depending on x average)
  if (anchorA.rack && anchorB.rack && anchorA.rack.id === anchorB.rack.id) {
    const rack = anchorA.rack;
    const sameFace = Math.sign(anz || 1) === Math.sign(bnz || 1);
    const dy = Math.abs(ay - by);
    if (sameFace && dy < 75 && Math.abs(ax - bx) < 260) {
      // Short adjacent patch cord: gentle forward bow
      const midZ = (exitA[2] + exitB[2]) / 2 + Math.sign(anz || 1) * (25 + (laneIndex % 4) * 8);
      const midY = (ay + by) / 2 - 12;
      return [anchorA.positionMm, exitA, [(ax + bx) / 2, midY, midZ], exitB, anchorB.positionMm];
    }

    const sideSign = (ax + bx) / 2 >= rack.positionMm[0] ? 1 : -1;
    const sideX = rack.positionMm[0] + sideSign * (rack.widthMm / 2 - 22 - (laneIndex % 4) * 7);
    const midA: Vec3Mm = [sideX, exitA[1], exitA[2]];
    const midB: Vec3Mm = [sideX, exitB[1], exitB[2]];
    return [anchorA.positionMm, exitA, midA, midB, exitB, anchorB.positionMm];
  }

  // Different racks or external workbench: route up/over cable tray or cleanly around rack side
  const rackA = anchorA.rack;
  const rackB = anchorB.rack;
  if (rackA && rackB) {
    const trayY = Math.max(rackTotalHeightMm(rackA.units), rackTotalHeightMm(rackB.units)) + 45 + (laneIndex % 4) * 10;
    const sideA: Vec3Mm = [rackA.positionMm[0] + rackA.widthMm / 2 - 24, exitA[1], exitA[2]];
    const topA: Vec3Mm = [sideA[0], trayY, rackA.positionMm[2]];
    const sideB: Vec3Mm = [rackB.positionMm[0] - rackB.widthMm / 2 + 24, exitB[1], exitB[2]];
    const topB: Vec3Mm = [sideB[0], trayY, rackB.positionMm[2]];
    return [anchorA.positionMm, exitA, sideA, topA, topB, sideB, exitB, anchorB.positionMm];
  }

  // A long diagonal between a high switch and the desk would cross the
  // faceplates. Keep the bend and descent outside the frame in rack coordinates.
  const cabinet=rackA??rackB;
  if(cabinet){
    const inside=rackA?exitA:exitB;
    const outside=rackA?exitB:exitA;
    const normal=rackA?anchorA.normal:anchorB.normal;
    const angle=cabinet.rotationDeg*Math.PI/180;
    const sin=Math.sin(angle),cos=Math.cos(angle);
    const [x,,z]=cabinet.positionMm;
    const sign=(outside[0]-x)*cos-(outside[2]-z)*sin>=0?1:-1;
    const lane=(laneIndex%6)*8;
    const side=sign*(cabinet.widthMm/2+35+lane);
    const face=(normal[0]*sin+normal[2]*cos>0?1:-1)*(cabinet.depthMm/2+45+lane);
    const point=(lx:number,y:number,lz:number):Vec3Mm=>[x+cos*lx+sin*lz,y,z-sin*lx+cos*lz];
    const y=inside[1],desk=Math.max(150,outside[1]-38-lane);
    const route=[
      inside,point(side*.72,y-12,face),point(side,y-30,face),
      point(side,desk,face),point(side,desk,face*.7),
      [(outside[0]+x+cos*side)/2,desk,(outside[2]+z-sin*side)/2] as Vec3Mm,outside,
    ];
    return [anchorA.positionMm,...(rackA?route:route.reverse()),anchorB.positionMm];
  }
  // Two workbench devices.
  const midX = (exitA[0] + exitB[0]) / 2;
  const floorOrDeskY = Math.min(exitA[1], exitB[1]) - 60;
  const midZ = (exitA[2] + exitB[2]) / 2 + (laneIndex % 5) * 14;
  return [
    anchorA.positionMm,
    exitA,
    [midX, Math.max(120, floorOrDeskY), midZ],
    exitB,
    anchorB.positionMm,
  ];
}

/** Estimates cable path length in meters from waypoint polyline (informative only). */
export function estimateCableLengthMeters(waypointsMm: Vec3Mm[]): number {
  let totalMm = 0;
  for (let i = 1; i < waypointsMm.length; i++) {
    const prev = waypointsMm[i - 1]!;
    const curr = waypointsMm[i]!;
    const dx = curr[0] - prev[0];
    const dy = curr[1] - prev[1];
    const dz = curr[2] - prev[2];
    totalMm += Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  return Number((totalMm / 1000).toFixed(2));
}
