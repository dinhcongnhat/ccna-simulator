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
import { getDeviceProfile, portsOf } from '@ccna-sim/device-catalog';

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
  const ports = portsOf(device);
  const aliased = device.portAliases?.[portId] ?? portId;
  return ports.find((p) => p.id === aliased) ?? ports.find((p) => p.id === portId);
}

/** The desk beside the racks: everything stands in one row facing the viewer, with shelves above it, so nothing hides anything. */
export const BENCH = { surfaceMm: 737, pitchMm: 640, tierMm: 560, gapMm: 460, maxColumns: 10, backMm: 330, frontMm: 270, boardMm: 32 } as const;
/** Cameras hang on poles to the right of the desk, a little in front of it, so they look at the fronts of everything. */
export const POLE = { perPole: 3, topMm: 1880, stepMm: 430, radiusMm: 36, heightMm: 2060, gapMm: 430, pitchMm: 640, frontMm: 560, baseMm: 300 } as const;
/** Desk devices are drawn and wired larger than their catalog size: they are what people click most. */
const DESK_SCALE = 1.6;
/** Height of a device's own origin above what it stands on. */
const STAND_MM = 43;

export interface BenchLayout {
  /** Left edge, and the middle line the devices stand on. */
  leftMm: number;
  zMm: number;
  columns: number;
  tiers: number;
  slots: Map<string, { column: number; tier: number }>;
  /** The first pole, and which camera hangs where: level 0 is the highest. */
  poleMm: { x: number; z: number };
  poles: Map<string, { pole: number; level: number }>;
}

/** Cameras are mounted on a pole, everything else that is not in a rack stands on the desk. */
export const hangs = (profileId: string) => getDeviceProfile(profileId)?.category === 'camera';
/** Without a rack the desk is where everything goes, so it is there from the start. */
const deskStands = (state: Pick<PhysicalTopology, 'racks'>, slots: BenchLayout['slots']) => slots.size > 0 || !state.racks.length;
/** The foot of a pole. */
export const poleFootMm = (layout: Pick<BenchLayout, 'poleMm'>, pole: number): Vec3Mm => [layout.poleMm.x + pole * POLE.pitchMm, 0, layout.poleMm.z];
export const poleCount = (layout: Pick<BenchLayout, 'poles'>) => Math.ceil(layout.poles.size / POLE.perPole);

const layouts = new WeakMap<PhysicalTopology, BenchLayout>();

/** Who stands where: as they were put; else computers on the desk, the rest beside them while there is room, then on the shelves. */
export function benchLayout(state: PhysicalTopology): BenchLayout {
  const known = layouts.get(state);
  if (known) return known;
  const mounted = new Set(state.placements.map((p) => p.deviceId));
  const all = state.devices.filter((d) => !mounted.has(d.id));
  const loose = all.filter((d) => !hangs(d.profileId));
  const isComputer = (d: PhysicalDevice) => ['pc', 'laptop'].includes(getDeviceProfile(d.profileId)?.category ?? '');
  const computers = loose.filter(isComputer);
  const columns = Math.min(BENCH.maxColumns, Math.max(2, computers.length, Math.ceil(loose.length / 2)));
  const slots: BenchLayout['slots'] = new Map();
  const put = new Map(state.deskOrder?.map((id, i) => [id, i]));
  const rank = (d: PhysicalDevice) => put.get(d.id) ?? Infinity;
  const row = [...computers, ...loose.filter((d) => !isComputer(d))];
  if (put.size) row.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
  row.forEach((d, i) => slots.set(d.id, { column: i % columns, tier: Math.floor(i / columns) }));
  const poles: BenchLayout['poles'] = new Map();
  const cameras = all.filter((d) => hangs(d.profileId));
  if (put.size) cameras.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
  cameras.forEach((d, i) => poles.set(d.id, { pole: Math.floor(i / POLE.perPole), level: i % POLE.perPole }));
  const right = state.racks.length ? Math.max(...state.racks.map((r) => r.positionMm[0] + r.widthMm / 2)) : -BENCH.gapMm;
  const first = state.racks[0];
  const leftMm = right + BENCH.gapMm;
  // The front edge of the desk lines up with the front doors.
  const zMm = first ? first.positionMm[2] + first.depthMm / 2 - BENCH.frontMm : 0;
  const deskRight = deskStands(state, slots) ? leftMm + columns * BENCH.pitchMm : right;
  const layout: BenchLayout = {
    leftMm,
    zMm,
    columns,
    tiers: Math.max(1, Math.ceil(loose.length / columns)),
    slots,
    poleMm: { x: deskRight + POLE.gapMm, z: zMm + BENCH.frontMm + POLE.frontMm },
    poles,
  };
  layouts.set(state, layout);
  return layout;
}

/** How a device's own drawing (mm around its origin) sits at its place on the desk. */
export function benchPose(profile: { rackMountable: boolean; heightU: number; depthMm: number; category?: string } | undefined): { scale: number; offsetMm: Vec3Mm } {
  if (profile?.rackMountable) return { scale: 1, offsetMm: [0, (profile.heightU * UNIT_HEIGHT_MM) / 2 - STAND_MM, BENCH.frontMm - 20 - profile.depthMm / 2] };
  if (profile?.category === 'camera') return { scale: DESK_SCALE, offsetMm: [0, 0, 0] };
  return { scale: DESK_SCALE, offsetMm: [0, STAND_MM * (DESK_SCALE - 1), 0] };
}

/** Where a device that is not in a rack (PC, printer, AP, a router still to be mounted) stands, in mm. */
export function externalDeviceWorldPositionMm(state: PhysicalTopology, deviceId: string): Vec3Mm {
  const layout = benchLayout(state);
  const hung = layout.poles.get(deviceId);
  if (hung) {
    const [x, , z] = poleFootMm(layout, hung.pole);
    return [x, POLE.topMm - hung.level * POLE.stepMm, z + POLE.radiusMm];
  }
  const { column, tier } = layout.slots.get(deviceId) ?? { column: 0, tier: 0 };
  return [layout.leftMm + BENCH.pitchMm * (column + 0.5), BENCH.surfaceMm + tier * BENCH.tierMm + STAND_MM, layout.zMm];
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
    const { scale, offsetMm } = benchPose(profile);
    return {
      positionMm: base.map((v, i) => Number((v + offsetMm[i]! + port.anchorMm[i]! * scale).toFixed(2))) as Vec3Mm,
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

/** The lit sign that stands on the roof of every cabinet. */
export const RACK_SIGN_MM = 96;
/** The channel between the mounting rails and the front posts, on both sides: every cable has a lane in it. */
const CHANNEL = { insetMm: 40, across: 3, acrossMm: 6.5, deep: 5, deepMm: 6.5, fromRailMm: 12 } as const;
const LANES = CHANNEL.across * CHANNEL.deep;
/** The basket under the front edge of the desk, which reaches to the cabinet beside it. */
export const DESK_TRAY = { belowMm: 24, fromEdgeMm: 40 } as const;
/** How far the cords hang through between a cabinet and the desk beside it. */
export const SWAG_MM = { least: 46, most: 150 } as const;
/** Height of the ladder that joins the cabinets of a row: clear of the sign of the tallest. */
export function ladderHeightMm(racks: readonly Rack[]): number {
  return Math.max(0, ...racks.map((r) => rackTotalHeightMm(r.units))) + RACK_SIGN_MM + 40;
}

interface Lane {
  /** Across and into the channel. */
  x: number;
  z: number;
  /** How far in front of the sockets it crosses the device. */
  out: number;
  /** Below the edge of the device it follows. */
  edge: number;
  /** How much longer than needed it is, from 0 to 1: nobody cuts a cord to the millimetre. */
  slack: number;
}
function laneOf(n: number): Lane {
  // More cables than lanes: the next ones lie almost on top, never exactly, or the surfaces would flicker.
  const again = Math.floor(n / LANES) % 16;
  return {
    x: (n % CHANNEL.across) * CHANNEL.acrossMm + (again % 4) * 0.8,
    z: CHANNEL.fromRailMm + (Math.floor(n / CHANNEL.across) % CHANNEL.deep) * CHANNEL.deepMm + Math.floor(again / 4) * 0.8,
    out: 28 + (n % 4) * 4,
    edge: (n % 3) * 2 + again * 0.1,
    slack: ((n * 7) % LANES) / (LANES - 1),
  };
}

/** A cord that hangs between two points, `drop` below the line between them, without the points themselves. */
function hang(a: Vec3Mm, b: Vec3Mm, drop: number, pieces = 6): Vec3Mm[] {
  return Array.from({ length: pieces - 1 }, (_, i) => {
    const t = (i + 1) / pieces;
    const [x, y, z] = [0, 1, 2].map((k) => a[k]! + (b[k]! - a[k]!) * t) as Vec3Mm;
    return [x, y - 4 * drop * t * (1 - t), z];
  });
}
/** Lowest a spare loop may hang over the floor of a cabinet. */
const LOOP_FLOOR_MM = 46;
/** The spare length of a cord hangs as a loop in the channel, under the lower of its two devices: how deep, and how wide towards the front or the back. */
function loopOf(low: number, apart: number, lane: Lane): { deep: number; wide: number } {
  const deep = Math.max(0, Math.min((26 + lane.slack * 52) * Math.min(1, apart / 130), low - LOOP_FLOOR_MM));
  return { deep, wide: (lane.z > 28 ? -1 : 1) * 22 * Math.min(1, deep / 24) };
}

/** A lane for every cable. It hardly depends on the others, so plugging one does not move the rest. */
export function cableLanes(cables: readonly { id: string }[]): Map<string, number> {
  const lanes = new Map<string, number>();
  const taken = new Set<number>();
  for (const { id } of cables) {
    let hash = 7;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    let lane = hash % LANES;
    while (taken.has(lane)) lane = (lane + 1) % LANES;
    taken.add(lane);
    lanes.set(id, lane + LANES * Math.floor(lanes.size / LANES));
    if (taken.size === LANES) taken.clear();
  }
  return lanes;
}

type Anchor = NonNullable<ReturnType<typeof portWorldAnchorMm>>;

/** Turns a point of a cabinet (from the middle of its floor) into one of the room, and back. */
function frameOf(rack: Rack) {
  const angle = (rack.rotationDeg * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const [x, y, z] = rack.positionMm;
  return {
    out: ([lx, ly, lz]: Vec3Mm): Vec3Mm => [x + lx * cos + lz * sin, y + ly, z - lx * sin + lz * cos],
    in: ([wx, wy, wz]: Vec3Mm): Vec3Mm => [(wx - x) * cos - (wz - z) * sin, wy - y, (wx - x) * sin + (wz - z) * cos],
  };
}

/** From a socket along the edge of its device to the channel at the side, in the cabinet's own measures. */
function toChannel(end: Anchor, side: 1 | -1, goesUp: boolean, lane: Lane): Vec3Mm[] {
  const rack = end.rack!;
  const { startU, heightU } = end.placement!;
  const frame = frameOf(rack);
  const at = frame.in(end.positionMm);
  const middle = frame.in([end.positionMm[0] + end.normal[0], end.positionMm[1], end.positionMm[2] + end.normal[2]]);
  const outward = middle[2] >= at[2] ? 1 : -1;
  const center = placementCenterYMm(startU, heightU);
  const above = at[1] - center;
  // Out over the top for an upper row of ports, under it for a lower one: the ports stay in sight.
  const up = Math.abs(above) > 3 ? above > 0 : goesUp;
  const run = center + (up ? 1 : -1) * ((heightU * UNIT_HEIGHT_MM) / 2 - 3.5 - lane.edge);
  const z = at[2] + outward * lane.out;
  const x = side * (rack.widthMm / 2 - CHANNEL.insetMm + lane.x);
  // It leaves the socket in a slope, not around a corner.
  const slope = Math.min(18 + lane.slack * 34, Math.max(14, Math.abs(x - at[0]) * 0.4));
  return [at, [at[0], at[1], z], [at[0] + side * slope, run, z], [x - side * 30, run, z], [x, run, at[2] + outward * lane.z]];
}

/** From a socket on the desk over the edge of the board into the basket under it. */
function toTray(state: PhysicalTopology, ref: PortRef, end: Anchor, lane: Lane): { path: Vec3Mm[]; trayY: number; trayZ: number } {
  const layout = benchLayout(state);
  const tier = layout.slots.get(ref.deviceId)?.tier ?? 0;
  const surface = BENCH.surfaceMm + tier * BENCH.tierMm;
  const [x, y, z] = end.positionMm;
  const front = end.normal[2] >= 0;
  const s = front ? 1 : -1;
  const edge = front ? layout.zMm + BENCH.frontMm : layout.zMm - BENCH.backMm;
  const drop = edge + s * (11 + lane.edge * 2);
  const path: Vec3Mm[] = [[x, y, z], [x, y, z + s * 26]];
  // Lies on the desk from the device to the edge, when there is any desk between them.
  const deep = s * (edge - z);
  // It lies in a bend, to the side it was dropped on.
  const aside = (lane.slack - 0.5) * Math.min(64, deep * 0.36);
  if (deep > 70) path.push([x, surface + 5, z + s * 50], [x + aside, surface + 5, z + s * (50 + (deep - 56) * 0.45)], [x + aside * 0.3, surface + 5, edge - s * 6]);
  const y0 = trayY(tier, lane);
  const z0 = edge - s * (DESK_TRAY.fromEdgeMm + lane.z);
  path.push([x, Math.min(y, surface - 4), drop], [x, y0, drop], [x - 24, y0, z0]);
  return { path, trayY: y0, trayZ: z0 };
}
const trayY = (tier: number, lane: Lane) => BENCH.surfaceMm + tier * BENCH.tierMm - BENCH.boardMm - DESK_TRAY.belowMm + lane.x * 0.8;

/** From a camera to the side of its pole and down to the floor. */
function downPole(state: PhysicalTopology, ref: PortRef, end: Anchor, lane: Lane): Vec3Mm[] {
  const layout = benchLayout(state);
  const [px, , pz] = poleFootMm(layout, layout.poles.get(ref.deviceId)!.pole);
  const [x, y, z] = end.positionMm;
  const side = px + POLE.radiusMm + 5 + (lane.x % 6.5);
  const at = pz + (lane.z - 28) * 0.7;
  return [[x, y, z], [x, y, z + 26], [x + (side - x) * 0.45, y - 62 - lane.slack * 26, z + 30], [side, y - 150 - lane.slack * 30, at], [side, 74, at], [side - 4, FLOOR_MM, pz - 90]];
}
/** Height at which a cable lies on the floor. */
const FLOOR_MM = 12;

/** Leaves out points that lie on top of the one before. */
const tidy = (path: Vec3Mm[]): Vec3Mm[] =>
  path
    .filter((p, i) => i === 0 || Math.hypot(...p.map((v, k) => v - path[i - 1]![k]!)) > 0.5)
    .map((p) => p.map((v) => Number(v.toFixed(2))) as Vec3Mm);

/**
 * The way of a cable through the room (mm), corner by corner, the same every time. In a cabinet it
 * follows the edge of the device to the channel at the side and never leaves the frame; to the desk
 * it goes through the basket under the board; to another cabinet over the ladder above the roofs.
 */
export function computeCableWaypointsMm(state: PhysicalTopology, cable: Pick<CableSegment, 'id' | 'a' | 'b'>, laneIndex = 0): Vec3Mm[] {
  const a = portWorldAnchorMm(state, cable.a);
  const b = portWorldAnchorMm(state, cable.b);
  if (!a || !b) return [];
  const lane = laneOf(laneIndex);

  if (a.rack && a.rack.id === b.rack?.id) {
    const frame = frameOf(a.rack);
    const [from, to] = [frame.in(a.positionMm), frame.in(b.positionMm)];
    const sameFace = a.normal[0] * b.normal[0] + a.normal[2] * b.normal[2] > 0 && Math.abs(from[2] - to[2]) < 40;
    if (sameFace && Math.abs(from[1] - to[1]) < 75 && Math.abs(from[0] - to[0]) < 260) {
      // Neighbours: the cord hangs between them.
      const outward = frame.in([a.positionMm[0] + a.normal[0], 0, a.positionMm[2] + a.normal[2]])[2] >= from[2] ? 1 : -1;
      const z = from[2] + outward * lane.out;
      const quarter = (to[0] - from[0]) / 4;
      const [p, q]: [Vec3Mm, Vec3Mm] = [[from[0], from[1], z], [to[0], to[1], z]];
      const bow = 6 + lane.slack * 8;
      // Side by side it hangs, the deeper the farther apart. One above the other the spare length stands out to the side and the front.
      const slack: Vec3Mm[] =
        Math.abs(from[1] - to[1]) < 20
          ? hang(p, q, 12 + Math.abs(to[0] - from[0]) * (0.1 + lane.slack * 0.08) + lane.edge)
          : [[from[0] + quarter + bow, (from[1] * 2 + to[1]) / 3, z + outward * 9], [to[0] - quarter + bow, (from[1] + to[1] * 2) / 3, z + outward * 9]];
      return tidy([from, p, ...slack, q, to].map(frame.out));
    }
    const side = from[0] + to[0] >= 0 ? 1 : -1;
    const start = toChannel(a, side, to[1] > from[1], lane);
    const end = toChannel(b, side, from[1] > to[1], lane);
    const [p, q] = [start.at(-1)!, end.at(-1)!];
    const { deep, wide: open } = loopOf(Math.min(p[1], q[1]), Math.abs(p[1] - q[1]), lane);
    const lower = q[1] <= p[1] ? end : start;
    // Away from the rail, whether it is the one in front or the one at the back.
    const wide = open * (lower.at(-1)![2] >= lower[0]![2] ? 1 : -1);
    const low = Math.min(p[1], q[1]) - deep;
    const way: Vec3Mm[] =
      q[1] <= p[1]
        ? [...start, [p[0], low, p[2]], [q[0], low, q[2] + wide], [q[0], q[1], q[2] + wide], ...end.slice(0, -1).reverse()]
        : [...start.slice(0, -1), [p[0], p[1], p[2] + wide], [p[0], low, p[2] + wide], [p[0], low, p[2]], [p[0], q[1], p[2]], ...end.reverse()];
    return tidy(way.map(frame.out));
  }

  const top = ladderHeightMm(state.racks) + lane.x;
  if (a.rack && b.rack) {
    const right = b.rack.positionMm[0] >= a.rack.positionMm[0];
    const up = (end: Anchor, side: 1 | -1): Vec3Mm[] => {
      const path = toChannel(end, side, true, lane);
      const last = path.at(-1)!;
      return [...path, [last[0], top, last[2]] as Vec3Mm].map(frameOf(end.rack!).out);
    };
    const [start, end] = [up(a, right ? 1 : -1), up(b, right ? -1 : 1)];
    return tidy([...start, [end.at(-1)![0], top, start.at(-1)![2]], ...end.reverse()]);
  }

  const layout = benchLayout(state);
  const onPole = (ref: PortRef) => layout.poles.has(ref.deviceId);
  if (onPole(cable.a) || onPole(cable.b)) return tidy(poleRoute(state, cable, a, b, lane, top));
  // Along the leg of the desk to the basket of another shelf, or to the one at the back.
  const leg = layout.leftMm - 22 - lane.x;
  if (!a.rack && !b.rack) {
    const [start, end] = [toTray(state, cable.a, a, lane), toTray(state, cable.b, b, lane)];
    const same = start.trayY === end.trayY && start.trayZ === end.trayZ;
    const between: Vec3Mm[] = same ? [] : [[leg, start.trayY, start.trayZ], [leg, end.trayY, end.trayZ]];
    return tidy([...start.path, ...between, ...end.path.reverse()]);
  }

  // A cabinet and the desk.
  const mounted = a.rack ? a : b;
  const loose = a.rack ? b : a;
  const rack = mounted.rack!;
  const desk = toTray(state, a.rack ? cable.b : cable.a, loose, lane);
  const frame = frameOf(rack);
  const middle = layout.leftMm + (layout.columns * BENCH.pitchMm) / 2;
  const side = (middle - rack.positionMm[0]) * Math.cos((rack.rotationDeg * Math.PI) / 180) >= 0 ? 1 : -1;
  const start = toChannel(mounted, side, mounted.positionMm[1] < BENCH.surfaceMm, lane);
  const last = start.at(-1)!;
  const trayZ = layout.zMm + BENCH.frontMm - DESK_TRAY.fromEdgeMm - lane.z;
  const nextToDesk = !state.racks.some(
    (r) => r.id !== rack.id && Math.abs(r.positionMm[2] - rack.positionMm[2]) < r.depthMm && r.positionMm[0] > rack.positionMm[0] && r.positionMm[0] < layout.leftMm,
  );
  const between: Vec3Mm[] = [];
  if (nextToDesk) {
    const low = trayY(0, lane);
    const out = frame.out([side * (rack.widthMm / 2 + 24), low, last[2]]);
    const desk0: Vec3Mm = [leg, low, trayZ];
    // Nothing carries it across the gap: it hangs, each cord as deep as it is long.
    between.push(frame.out([last[0], low, last[2]]), out, ...hang(out, desk0, SWAG_MM.least + lane.slack * (SWAG_MM.most - SWAG_MM.least), 8), desk0);
  } else {
    // Other cabinets stand in between: over them, and down beside the desk.
    const over = frame.out([last[0], top, last[2]]);
    // It comes down free, so it does not hang quite straight.
    const bow = 10 + lane.slack * 26;
    between.push(over, [leg, top, over[2]], [leg, top, trayZ], [leg - bow, top * 0.72 + desk.trayY * 0.28, trayZ + bow * 0.5], [leg - bow * 0.4, top * 0.36 + desk.trayY * 0.64, trayZ - bow * 0.3]);
  }
  between.push([leg, desk.trayY, desk.trayZ]);
  const path = [...start.map(frame.out), ...between, ...desk.path.reverse()];
  return tidy(a.rack ? path : path.reverse());
}

/** The way of a cable with a camera at one end or both: down the pole, over the floor in front of the desk, and up again where it is needed. */
function poleRoute(state: PhysicalTopology, cable: Pick<CableSegment, 'a' | 'b'>, a: Anchor, b: Anchor, lane: Lane, top: number): Vec3Mm[] {
  const layout = benchLayout(state);
  const hung = layout.poles.get(cable.a.deviceId);
  if (!hung) return poleRoute(state, { a: cable.b, b: cable.a }, b, a, lane, top).reverse();
  const start = downPole(state, cable.a, a, lane);
  const other = layout.poles.get(cable.b.deviceId);
  if (other) {
    const end = downPole(state, cable.b, b, lane);
    // On one pole they meet halfway down.
    if (other.pole === hung.pole) {
      const low = Math.min(start[3]![1], end[3]![1]) - 60;
      const turn = (path: Vec3Mm[], z: number): Vec3Mm[] => [...path.slice(0, 4), [path[3]![0], low, z]];
      const z = start[3]![2];
      return [...turn(start, z - 12), ...turn(end, z + 12).reverse()];
    }
    return [...start, ...end.reverse()];
  }
  const floorZ = layout.zMm + BENCH.frontMm - 14 - lane.x;
  // It lies on the floor in a wide bend, as it was thrown down.
  const bend = 40 + lane.slack * 120;
  const down = start.at(-1)!;
  const over = (x: number): Vec3Mm[] => (Math.abs(down[0] - x) > 500 ? [[down[0] + (x - down[0]) * 0.3, FLOOR_MM, floorZ + bend], [down[0] + (x - down[0]) * 0.72, FLOOR_MM, floorZ + bend * 0.25]] : []);
  if (!b.rack) {
    // Up the right leg of the desk into the basket of its shelf.
    const desk = toTray(state, cable.b, b, lane);
    const leg = layout.leftMm + layout.columns * BENCH.pitchMm + 14 + lane.x;
    return [...start, [leg, FLOOR_MM, floorZ + 30], [leg, 90, desk.trayZ], [leg, desk.trayY, desk.trayZ], ...desk.path.reverse()];
  }
  const rack = b.rack;
  const frame = frameOf(rack);
  const side = (layout.leftMm - rack.positionMm[0]) * Math.cos((rack.rotationDeg * Math.PI) / 180) >= 0 ? 1 : -1;
  const end = toChannel(b, side, b.positionMm[1] < 300, lane);
  const last = end.at(-1)!;
  const right = Math.max(...state.racks.map((r) => r.positionMm[0] + r.widthMm / 2));
  const next = right - (rack.positionMm[0] + rack.widthMm / 2) < 1;
  if (next) {
    // In through the foot of the cabinet, at the front of its side.
    const low = 210 + lane.slack * 60;
    const at = frame.out([side * (rack.widthMm / 2 + 16), low, last[2]]);
    return [...start, ...over(at[0]), [at[0] + 40, FLOOR_MM, at[2]], [at[0], 80, at[2]], at, frame.out([last[0], low, last[2]]), ...end.reverse().map(frame.out)];
  }
  const up = frame.out([last[0], top, last[2]]);
  const riser = right + 26 + lane.x;
  return [...start, ...over(riser), [riser, FLOOR_MM, up[2]], [riser, top, up[2]], up, ...end.reverse().map(frame.out)];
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
