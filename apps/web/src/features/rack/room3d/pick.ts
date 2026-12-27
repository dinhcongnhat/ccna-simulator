import type { Id, PortRef, ProjectedPort, Rack } from '@ccna-sim/contracts';
import { RACK_BASE_HEIGHT_MM, RACK_SIGN_MM, UNIT_HEIGHT_MM } from '@ccna-sim/lab-domain';
import { boundsOf, portKey, rackFrame, socketSize, toRoom, yawOf, type Bounds, type Placed } from './scene';
import type { V3 } from './wire';

/** What the pointer is on, worked out from where things stand instead of from what was drawn. */

export interface Ray {
  from: V3;
  /** Length 1. */
  to: V3;
}
export interface PickCable {
  id: Id;
  a: PortRef;
  b: PortRef;
  path: readonly V3[];
  radius: number;
}
export interface PickScene {
  places: readonly Placed[];
  /** Desks and poles, as boxes in the room. */
  stands?: readonly { id: Id; boxes: readonly Bounds[] }[];
  racks: readonly Rack[];
  cables: readonly PickCable[];
  /** Shapes of what stands on the desk, by category. */
  model: (place: Placed) => { bounds: Bounds; screen?: Bounds } | undefined;
}
export type Hit = { distance: number } & (
  | { kind: 'port'; deviceId: Id; portId: Id }
  | { kind: 'screen'; deviceId: Id }
  | { kind: 'device'; deviceId: Id }
  | { kind: 'cable'; cableId: Id }
  | { kind: 'rack'; rackId: Id }
  | { kind: 'stand'; standId: Id }
);

/** Closer than this a socket is big enough on the screen to be aimed at; farther away a click on it means the device. */
export const AIM_M = 1.7;
export const DESK_AIM_M = 4.1;

const at = (ray: Ray, k: number): V3 => [ray.from[0] + ray.to[0] * k, ray.from[1] + ray.to[1] * k, ray.from[2] + ray.to[2] * k];

/** The ray as seen from something that stands at `spot`, turned and scaled. Lengths along it stay as they were. */
function inside(ray: Ray, spot: { at: V3; yaw: number; scale: number }): Ray {
  const [sin, cos] = [Math.sin(spot.yaw), Math.cos(spot.yaw)];
  const turn = ([x, y, z]: V3): V3 => [(x * cos - z * sin) / spot.scale, y / spot.scale, (x * sin + z * cos) / spot.scale];
  return { from: turn([ray.from[0] - spot.at[0], ray.from[1] - spot.at[1], ray.from[2] - spot.at[2]]), to: turn(ray.to) };
}

/** Where the ray goes into a box and out of it, and through which side (0, 1 or 2 for x, y or z). */
function throughBox(ray: Ray, { middle, size }: Bounds): { near: number; far: number; side: number } | undefined {
  let [near, far, side] = [-Infinity, Infinity, 0];
  for (let i = 0; i < 3; i++) {
    const [o, d] = [ray.from[i]! - middle[i]!, ray.to[i]!];
    const half = size[i]! / 2;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(o) > half) return undefined;
      continue;
    }
    const [a, b] = [(-half - o) / d, (half - o) / d];
    const [first, last] = a < b ? [a, b] : [b, a];
    if (first > near) [near, side] = [first, i];
    far = Math.min(far, last);
  }
  return near <= far && far > 0 ? { near: Math.max(near, 0), far, side } : undefined;
}

/** The socket a ray meets, in the measures of its device. The nearest wins where two almost touch. */
function socketOn(ray: Ray, ports: readonly ProjectedPort[], gear: boolean): { port: ProjectedPort; distance: number } | undefined {
  let best: { port: ProjectedPort; distance: number; off: number } | undefined;
  for (const port of ports) {
    const out = port.outwardNormal[2] || 1;
    if (ray.to[2] * out >= 0) continue;
    const distance = (port.anchorMm[2] / 1000 + out * 0.003 - ray.from[2]) / ray.to[2];
    if (distance <= 0) continue;
    const p = at(ray, distance);
    const [w, h] = socketSize(port, gear);
    const [dx, dy] = [Math.abs(p[0] - port.anchorMm[0] / 1000), Math.abs(p[1] - port.anchorMm[1] / 1000)];
    if (dx > w / 2 + 0.0015 || dy > h / 2 + 0.0015) continue;
    const off = Math.hypot(dx, dy);
    if (!best || off < best.off) best = { port, distance, off };
  }
  return best;
}

/** Shortest way between a ray and a piece of cable: how far apart, and how far along the ray. */
function nearCable(ray: Ray, a: V3, b: V3): { gap: number; distance: number } {
  const v: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w: V3 = [ray.from[0] - a[0], ray.from[1] - a[1], ray.from[2] - a[2]];
  const uv = ray.to[0] * v[0] + ray.to[1] * v[1] + ray.to[2] * v[2];
  const vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
  const uw = ray.to[0] * w[0] + ray.to[1] * w[1] + ray.to[2] * w[2];
  const vw = v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
  const flat = vv - uv * uv;
  const t = Math.min(1, Math.max(0, flat > 1e-12 ? (vw - uv * uw) / flat : 0));
  const s = Math.max(0, t * uv - uw);
  const p = at(ray, s);
  return { gap: Math.hypot(p[0] - a[0] - v[0] * t, p[1] - a[1] - v[1] * t, p[2] - a[2] - v[2] * t), distance: s };
}

/** A cable the ray touches, or passes by within `slack` (metres for each metre away). */
function cableOn(ray: Ray, cables: readonly PickCable[], slack: number): { cable: PickCable; distance: number; touched: boolean } | undefined {
  let best: { cable: PickCable; distance: number; touched: boolean } | undefined;
  for (const cable of cables) {
    for (let i = 1; i < cable.path.length; i++) {
      const { gap, distance } = nearCable(ray, cable.path[i - 1]!, cable.path[i]!);
      const touched = gap <= cable.radius;
      if (!touched && gap > cable.radius + slack * distance) continue;
      if (!best || (touched && !best.touched) || (touched === best.touched && distance < best.distance)) best = { cable, distance, touched };
    }
  }
  return best;
}

/** Where a ray meets a cabinet. Through the open front it goes on to the back, so whatever is inside comes first. */
export function rackOn(ray: Ray, rack: Rack): number | undefined {
  const frame = rackFrame(rack);
  const local = inside(ray, { at: [rack.positionMm[0] / 1000, rack.positionMm[1] / 1000, rack.positionMm[2] / 1000], yaw: yawOf(rack), scale: 1 });
  const body = throughBox(local, { middle: [0, frame.height / 2, 0], size: [frame.width, frame.height, frame.depth] });
  const sign = throughBox(local, { middle: [0, frame.height + RACK_SIGN_MM / 2000, 0], size: [0.5, RACK_SIGN_MM / 1000, frame.depth] });
  if (!body) return sign?.near;
  const p = at(local, body.near);
  const open = body.side === 2 && Math.abs(p[0]) < frame.open && p[1] > frame.floor && p[1] < frame.ceiling;
  return Math.min(open ? body.far : body.near, sign?.near ?? Infinity);
}

export interface PickOptions {
  /** Metres of the room that one pixel covers, one metre away. */
  pixel: number;
  /** While a cable is in the hand the others are not in the way. */
  cables?: boolean;
  /** While a cable is in the hand any socket can be aimed at, however small. */
  anySize?: boolean;
}

/** The first thing under the pointer. */
export function pick(scene: PickScene, ray: Ray, { pixel, cables = true, anySize = false }: PickOptions): Hit | undefined {
  let best: Hit | undefined;
  const offer = (hit: Hit) => {
    if (!best || hit.distance < best.distance) best = hit;
  };
  for (const rack of scene.racks) {
    const distance = rackOn(ray, rack);
    if (distance !== undefined) offer({ kind: 'rack', rackId: rack.id, distance });
  }
  for (const { id, boxes } of scene.stands ?? []) {
    for (const box of boxes) {
      const on = throughBox(ray, box);
      if (on) offer({ kind: 'stand', standId: id, distance: on.near });
    }
  }
  let socket: { port: ProjectedPort; deviceId: Id; distance: number } | undefined;
  for (const place of scene.places) {
    const { device, gear } = place;
    const model = gear ? undefined : scene.model(place);
    const local = inside(ray, place);
    const box = throughBox(local, boundsOf(place, model?.bounds));
    if (!box) continue;
    const on = model?.screen && throughBox(local, model.screen);
    if (on) offer({ kind: 'screen', deviceId: device.id, distance: on.near });
    else offer({ kind: 'device', deviceId: device.id, distance: box.near });
    const found = socketOn(local, device.ports, gear);
    if (!found || (!anySize && found.distance > (gear ? AIM_M : DESK_AIM_M))) continue;
    // A socket stands a little out of the box, or a little into it.
    if (best && best.distance < found.distance - 0.03 && !('deviceId' in best && best.deviceId === device.id)) continue;
    if (!socket || found.distance < socket.distance) socket = { ...found, deviceId: device.id };
  }
  if (socket) {
    const behind = best && best.distance < socket.distance - 0.03 && !('deviceId' in best && best.deviceId === socket.deviceId);
    if (!behind) best = { kind: 'port', deviceId: socket.deviceId, portId: socket.port.id, distance: socket.distance };
  }
  if (cables) {
    const wire = cableOn(ray, scene.cables, 3 * pixel);
    // The plug belongs to its socket; any other cable that hangs in front of a socket hides it.
    const own = wire && best?.kind === 'port' && [wire.cable.a, wire.cable.b].some((e) => e.deviceId === (best as { deviceId: Id }).deviceId && e.portId === (best as { portId: Id }).portId);
    if (wire && !own && (wire.touched || best?.kind !== 'port') && (!best || wire.distance < best.distance + 0.004)) best = { kind: 'cable', cableId: wire.cable.id, distance: wire.distance };
  }
  return best;
}

/** The nearest of the given sockets on this side of the room, no farther than `reach` pixels from the pointer. */
export function nearestSocket(scene: PickScene, ray: Ray, keys: ReadonlySet<string>, pixel: number, reach: number): PortRef | undefined {
  let best: { ref: PortRef; off: number } | undefined;
  for (const place of scene.places) {
    for (const port of place.device.ports) {
      if (!keys.has(portKey(place.device.id, port.id))) continue;
      const [p, tip] = [0, 0.01].map((z) => toRoom(place, [port.anchorMm[0] / 1000, port.anchorMm[1] / 1000, port.anchorMm[2] / 1000 + z * (port.outwardNormal[2] || 1)])) as [V3, V3];
      if ((tip[0] - p[0]) * ray.to[0] + (tip[1] - p[1]) * ray.to[1] + (tip[2] - p[2]) * ray.to[2] >= 0) continue;
      const w: V3 = [p[0] - ray.from[0], p[1] - ray.from[1], p[2] - ray.from[2]];
      const deep = w[0] * ray.to[0] + w[1] * ray.to[1] + w[2] * ray.to[2];
      if (deep <= 0) continue;
      const on = at(ray, deep);
      const off = Math.hypot(on[0] - p[0], on[1] - p[1], on[2] - p[2]) / (pixel * deep);
      if (off <= reach && (!best || off < best.off)) best = { ref: { deviceId: place.device.id, portId: port.id }, off };
    }
  }
  return best?.ref;
}

export interface Spot {
  rack: Rack;
  mountFace: 'front' | 'rear';
  /** Where the pointer is on the front of the rack: across, and in units from the floor of the rack (1 is the lowest). */
  x: number;
  u: number;
  distance: number;
}

/** The place on the front (or the back) of the racks that the pointer is at. Outside a rack only with `loose`. */
export function rackSpotUnder(racks: readonly Rack[], ray: Ray, loose = false): Spot | undefined {
  let best: Spot | undefined;
  for (const rack of racks) {
    const frame = rackFrame(rack);
    const local = inside(ray, { at: [rack.positionMm[0] / 1000, rack.positionMm[1] / 1000, rack.positionMm[2] / 1000], yaw: yawOf(rack), scale: 1 });
    if (Math.abs(local.to[2]) < 1e-6) continue;
    const front = local.to[2] < 0;
    const distance = ((front ? frame.railZ : -frame.railZ) - local.from[2]) / local.to[2];
    if (distance <= 0) continue;
    const p = at(local, distance);
    const u = 1 + (p[1] - RACK_BASE_HEIGHT_MM / 1000) / (UNIT_HEIGHT_MM / 1000);
    const within = Math.abs(p[0]) <= frame.width / 2 && u >= 1 && u < rack.units + 1;
    if (!within && !loose) continue;
    const spot: Spot = { rack, mountFace: front ? 'front' : 'rear', x: p[0], u, distance };
    const aside = (s: Spot) => Math.max(0, Math.abs(s.x) - s.rack.widthMm / 2000);
    if (!best || (loose ? aside(spot) < aside(best) : distance < best.distance)) best = spot;
  }
  return best;
}
