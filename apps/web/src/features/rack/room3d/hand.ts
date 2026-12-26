import type { Id, PhysicalTopology, PortRef, Rack, Vec3Mm } from '@ccna-sim/contracts';
import { RACK_BASE_HEIGHT_MM, UNIT_HEIGHT_MM, computeCableWaypointsMm, portWorldAnchorMm } from '@ccna-sim/lab-domain';
import { getDeviceProfile } from '@ccna-sim/device-catalog';
import type { Ray } from './pick';
import { rackFrame, rackSpot, yawOf } from './scene';
import type { V3 } from './wire';

/** Where things are while they are carried through the room, and the way their cables take meanwhile. */

/** One or more devices taken by a point of one of them. */
export interface Grab {
  id: Id;
  /** Where each of them stood. */
  from: ReadonlyMap<Id, V3>;
  /** The point that was taken: it stays under the pointer. */
  point: V3;
  /** Direction to the viewer. */
  out: V3;
  /** How far it comes out towards the viewer once it is clear of the rack. */
  lift: number;
}

/** Where they are when the pointer points along `ray`. `loose` goes from 0 (still in its place) to 1 (out of the rack). */
export function carried({ from, point, out, lift }: Grab, ray: Ray, loose: number): Map<Id, V3> | undefined {
  const plane = point[0] * out[0] + point[2] * out[2] + lift * loose;
  const slope = ray.to[0] * out[0] + ray.to[2] * out[2];
  if (slope > -1e-3) return undefined;
  const far = (plane - ray.from[0] * out[0] - ray.from[2] * out[2]) / slope;
  if (far <= 0) return undefined;
  const by = [0, 1, 2].map((i) => ray.from[i]! + ray.to[i]! * far - point[i]!);
  return new Map([...from].map(([id, at]) => [id, [at[0] + by[0]!, at[1] + by[1]!, at[2] + by[2]!] as const]));
}

/** The rack a device is held in front of, and the unit its lower edge is at. The unit can be a fraction. */
export function rackAt(racks: readonly Rack[], at: V3, heightU: number): { rack: Rack; startU: number } | undefined {
  let best: { rack: Rack; startU: number; aside: number } | undefined;
  for (const rack of racks) {
    const [dx, dz] = [at[0] - rack.positionMm[0] / 1000, at[2] - rack.positionMm[2] / 1000];
    const { width, depth } = rackFrame(rack);
    const [sin, cos] = [Math.sin(yawOf(rack)), Math.cos(yawOf(rack))];
    const [aside, deep] = [Math.abs(dx * cos - dz * sin), Math.abs(dx * sin + dz * cos)];
    if (aside > width / 2 || deep > depth) continue;
    const startU = 1 + ((at[1] - rack.positionMm[1] / 1000) * 1000 - (heightU * UNIT_HEIGHT_MM) / 2 - RACK_BASE_HEIGHT_MM) / UNIT_HEIGHT_MM;
    if (startU < -0.5 || startU > rack.units - heightU + 2.5) continue;
    if (!best || aside < best.aside) best = { rack, startU, aside };
  }
  return best;
}

/** How much of the way from its place the points of a cable go along with a device that is held out of its rack: all that lie in front of it. */
const FOLLOW = [1, 1, 1, 1];

/**
 * The way of a cable while the device at one of its ends is in the hand: through the rack it is
 * held in front of, as if it were mounted there already, or else straight across with some slack.
 */
export function looseRoute(
  state: PhysicalTopology,
  cable: { id: Id; a: PortRef; b: PortRef },
  lane: number,
  /** Where a device is held, and where it stands according to the lab. */
  held: (deviceId: Id) => V3 | undefined,
  standing: (deviceId: Id) => V3 | undefined,
): Vec3Mm[] {
  const ends = [cable.a, cable.b].map((ref) => {
    const device = state.devices.find((d) => d.id === ref.deviceId);
    const profile = getDeviceProfile(device?.profileId ?? '');
    const at = held(ref.deviceId);
    const placement = state.placements.find((p) => p.deviceId === ref.deviceId);
    const over = at && profile?.rackMountable ? rackAt(state.racks, at, profile.heightU) : undefined;
    const spot = over && { deviceId: ref.deviceId, rackId: over.rack.id, startU: over.startU, heightU: profile!.heightU, mountFace: placement?.mountFace ?? ('front' as const), locked: false };
    return { ref, at, placement, spot, home: spot && rackSpot(over!.rack, spot, profile!.depthMm) };
  });
  const moved = ends.filter((e) => e.at);
  if (!moved.length) return computeCableWaypointsMm(state, cable, lane);

  if (moved.every((e) => e.spot)) {
    const others = state.placements.filter((p) => !moved.some((e) => e.ref.deviceId === p.deviceId));
    const path = computeCableWaypointsMm({ ...state, placements: [...others, ...new Map(moved.map((e) => [e.ref.deviceId, { ...e.placement, ...e.spot! }])).values()] }, cable, lane);
    const out = path.map((p) => [...p] as Vec3Mm);
    ends.forEach(({ at, home }, side) => {
      if (!at || !home) return;
      FOLLOW.forEach((k, i) => {
        const p = out[side ? out.length - 1 - i : i];
        if (p && i < out.length / 2) for (let n = 0; n < 3; n++) p[n] = p[n]! + (at[n]! - home[n]!) * 1000 * k;
      });
    });
    return out;
  }

  const [a, b] = ends.map(({ ref, at }) => {
    const anchor = portWorldAnchorMm(state, ref);
    if (!anchor) return undefined;
    // From where it stands to where it is held, the socket goes along.
    const home = at && standing(ref.deviceId);
    const p = anchor.positionMm.map((v, i) => v + (at && home ? (at[i]! - home[i]!) * 1000 : 0)) as Vec3Mm;
    return { p, out: p.map((v, i) => v + anchor.normal[i]! * 42) as Vec3Mm };
  });
  if (!a || !b) return [];
  const drop = Math.min(260, 40 + Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) * 0.16);
  const sag = (k: number): Vec3Mm => [a.out[0] + (b.out[0] - a.out[0]) * k, a.out[1] + (b.out[1] - a.out[1]) * k - 4 * drop * k * (1 - k), a.out[2] + (b.out[2] - a.out[2]) * k];
  return [a.p, a.out, ...[0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88].map(sag), b.out, b.p];
}
