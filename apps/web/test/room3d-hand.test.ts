import { describe, expect, it } from 'vitest';
import type { Rack } from '@ccna-sim/contracts';
import { computeCableWaypointsMm, portWorldAnchorMm } from '@ccna-sim/lab-domain';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { carried, looseRoute, rackAt, type Grab } from '../src/features/rack/room3d/hand';
import type { Ray } from '../src/features/rack/room3d/pick';
import { placeOf, rackSpot, toRoom } from '../src/features/rack/room3d/scene';
import type { V3 } from '../src/features/rack/room3d/wire';

const runtime = LabSessionRuntime.createVerticalSliceDemo();
const state = runtime.currentPhysical;
const { racks, devices, cables } = runtime.getProjection();
const rack = racks[0]!;
const r1 = devices.find((d) => d.id === 'r1')!;
const at = (id: string) => placeOf(state, racks, devices.find((d) => d.id === id)!).at;
const aim = (from: V3, to: V3): Ray => {
  const d = [0, 1, 2].map((i) => to[i]! - from[i]!);
  const n = Math.hypot(...d);
  return { from, to: d.map((v) => v / n) as unknown as V3 };
};
const far = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));

describe('a device in the hand', () => {
  const home = at('r1');
  const eye: V3 = [0.2, 1.4, 3];
  const point: V3 = [home[0] + 0.19, home[1] + 0.004, home[2] + r1.depthMm / 2000];
  const grab: Grab = { id: 'r1', from: new Map([['r1', home]]), point, out: [0, 0, 1], lift: 0.075 };

  it('stays under the pointer where it was taken, and comes out of the rack', () => {
    const still = carried(grab, aim(eye, point), 0)!.get('r1')!;
    expect(far(still, home)).toBeLessThan(1e-9);
    const out = carried(grab, aim(eye, [0.4, 1, 0.5]), 1)!.get('r1')!;
    expect(out[2] - home[2]).toBeCloseTo(0.075, 9);
    // The point that was taken is on the line from the eye through the pointer.
    const taken = point.map((v, i) => v + out[i]! - home[i]!);
    const line = aim(eye, [0.4, 1, 0.5]);
    const k = (taken[2]! - eye[2]) / line.to[2];
    expect(far(taken, eye.map((v, i) => v + line.to[i]! * k))).toBeLessThan(1e-9);
  });

  it('is not carried off when the pointer looks past the room', () => {
    expect(carried(grab, { from: eye, to: [0, 0, 1] }, 1)).toBeUndefined();
    expect(carried(grab, { from: eye, to: [1, 0, 0] }, 1)).toBeUndefined();
  });

  it('knows the unit it is held at, to a fraction, and leaves the rack at the side', () => {
    const { startU } = r1.placement!;
    expect(rackAt(racks, home, 1)).toMatchObject({ rack: { id: rack.id } });
    expect(rackAt(racks, home, 1)!.startU).toBeCloseTo(startU, 6);
    expect(rackAt(racks, [home[0], home[1] - 0.04445 * 2.5, home[2] + 0.07], 1)!.startU).toBeCloseTo(startU - 2.5, 6);
    expect(rackAt(racks, [home[0] + 0.5, home[1], home[2]], 1)).toBeUndefined();
    expect(rackAt(racks, [home[0], 2.6, home[2]], 1)).toBeUndefined();
  });

  it('finds the nearest of two racks, also when they are turned', () => {
    const turned: Rack = { ...rack, id: 'other', positionMm: [700, 0, 0], rotationDeg: 180 };
    const spot = rackSpot(turned, { startU: 12, heightU: 2, mountFace: 'front' }, 400);
    expect(rackAt([rack, turned], spot, 2)).toMatchObject({ rack: { id: 'other' } });
    expect(rackAt([rack, turned], spot, 2)!.startU).toBeCloseTo(12, 6);
  });
});

describe('the cables of a device in the hand', () => {
  const lane = 3;
  const mine = cables.filter((c) => c.a.deviceId === 'r1' || c.b.deviceId === 'r1');
  const held = (p: V3 | undefined) => (id: string) => (id === 'r1' ? p : undefined);
  const route = (cable: (typeof cables)[number], p?: V3) => looseRoute(state, cable, lane, held(p), at);

  it('lie as the lab has them while it is in its place', () => {
    expect(mine.length).toBeGreaterThan(0);
    for (const c of mine) {
      expect(route(c)).toEqual(computeCableWaypointsMm(state, c, lane));
      const same = route(c, at('r1'));
      computeCableWaypointsMm(state, c, lane).forEach((p, i) => expect(far(p, same[i]!)).toBeLessThan(0.05));
    }
  });

  it('end at its socket wherever it is held, and at the other device as before', () => {
    const home = at('r1');
    const places: V3[] = [[home[0], home[1] - 0.3, home[2] + 0.075], [home[0] + 0.1, home[1] - 0.713, home[2] + 0.075], [home[0] + 0.9, 1.1, home[2] + 0.075], [home[0] - 2, 0.4, home[2] + 0.075]];
    for (const c of mine) {
      for (const p of places) {
        const path = route(c, p);
        const [near, other] = c.a.deviceId === 'r1' ? [path[0]!, path.at(-1)!] : [path.at(-1)!, path[0]!];
        const [socket, there] = c.a.deviceId === 'r1' ? [c.a, c.b] : [c.b, c.a];
        const from = portWorldAnchorMm(state, socket)!.positionMm;
        expect(far(near, from.map((v, i) => v + (p[i]! - home[i]!) * 1000))).toBeLessThan(0.05);
        expect(far(other, portWorldAnchorMm(state, there)!.positionMm)).toBeLessThan(0.05);
        expect(path.flat().every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('follow without a jump while it goes up and down', () => {
    const home = at('r1');
    for (const c of mine) {
      let before = route(c, home);
      for (let k = 1; k <= 200; k++) {
        const now = route(c, [home[0], home[1] - k * 0.002, home[2] + 0.075 * Math.min(1, k / 20)]);
        // The same corners, each a little farther on; only where it turns over the edge of the device may it be more.
        if (now.length === before.length) now.forEach((p, i) => expect(far(p, before[i]!)).toBeLessThan(60));
        before = now;
      }
    }
  });
});

describe('places in a rack that is turned', () => {
  it('are the same for the picture as for the lab', () => {
    for (const rotationDeg of [0, 90, 180, 270]) {
      const turned = { ...state, racks: state.racks.map((r) => ({ ...r, rotationDeg, positionMm: [400, 0, -900] as [number, number, number] })) };
      for (const d of devices.filter((x) => x.placement)) {
        const place = placeOf(turned, turned.racks, d);
        for (const p of d.ports) {
          const lab = portWorldAnchorMm(turned, { deviceId: d.id, portId: p.id })!.positionMm;
          const mine = toRoom(place, p.anchorMm.map((v) => v / 1000) as unknown as V3);
          expect(far(mine.map((v) => v * 1000), lab)).toBeLessThan(0.05);
        }
      }
    }
  });
});
