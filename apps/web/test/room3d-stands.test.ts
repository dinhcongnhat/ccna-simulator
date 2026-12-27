import { describe, expect, it } from 'vitest';
import { floorLimits, reducePhysicalCommand, benchLayout, createEmptyPhysicalTopology, standsOf, type Footprint } from '@ccna-sim/lab-domain';
import type { BasicCommand } from '@ccna-sim/contracts';
import { deskBoxes, deskPlace, deskUnder } from '../src/features/rack/room3d/desk';
import { GRID_MM, floorUnder, onFloor } from '../src/features/rack/room3d/floor';
import { ROOM_HIGH, wallSheets, wallsOf } from '../src/features/rack/room3d/lab';
import { pick, type Ray } from '../src/features/rack/room3d/pick';
import { poleBoxes } from '../src/features/rack/room3d/pole';
import type { V3 } from '../src/features/rack/room3d/wire';

const limits: Footprint = { left: -5000, right: 6000, back: -2100, front: 2900 };
const eye: V3 = [0.5, 1.6, 7];
const towards = (at: V3): Ray => {
  const d = at.map((v, i) => v - eye[i]!) as unknown as V3;
  const l = Math.hypot(...d);
  return { from: eye, to: d.map((v) => v / l) as unknown as V3 };
};
/** Two desks, one behind the other, and a pole. */
const room = (() => {
  const steps: BasicCommand[] = [
    { type: 'stand.create', standId: 'near', kind: 'desk', at: [1000, 1500], columns: 3 },
    { type: 'stand.create', standId: 'far', kind: 'desk', at: [1000, -1500], columns: 3 },
    // The desk that every room starts with.
    { type: 'stand.remove', standId: 'desk-1' },
    { type: 'stand.create', standId: 'post', kind: 'pole', at: [-2000, 0] },
  ];
  return steps.reduce((state, command) => {
    const r = reducePhysicalCommand(state, command);
    if (!r.ok) throw new Error(r.error.message);
    return r.state;
  }, createEmptyPhysicalTopology());
})();

describe('desks and poles on the floor of the room', () => {
  it('puts them where the pointer is, on the grid, and never through a wall', () => {
    expect(floorUnder(towards([1.21, 0, -0.52]), limits)).toEqual([1200, -500]);
    expect(floorUnder(towards([1.2, 0, -30]), limits)[1]).toBe(limits.back);
    // Over the horizon there is no floor: it stays at the wall.
    expect(floorUnder(towards([0.5, 4, 0]), limits)[1]).toBe(limits.back);
    expect(floorUnder(towards([60, 0, 0]), limits)[0]).toBe(limits.right);
    expect(floorUnder(towards([0.5, 0, 6.9]), limits)[1]).toBe(limits.front);
    expect(onFloor([1234, -99999], limits)).toEqual([1250, limits.back]);
    expect(1250 % GRID_MM).toBe(0);
  });
  it('tells the places on several desks apart', () => {
    const { desks } = benchLayout(room);
    expect(desks.map((d) => d.id).sort()).toEqual(['far', 'near']);
    const near = desks.find((d) => d.id === 'near')!;
    // An empty desk has one place to offer, wherever on it the pointer is.
    for (const place of [0, 1, 2]) expect(deskUnder(desks, eye, towards(deskPlace(near, place)).to)).toEqual({ desk: 'near', place: 0, middle: false });
    expect(deskUnder(desks, eye, towards([-6, 0.7, 0]).to)).toBeUndefined();
  });
  it('takes a desk or a pole by any of its parts', () => {
    const { desks, posts } = benchLayout(room);
    const stands = [...desks.map((d) => ({ id: d.id, boxes: deskBoxes(d) })), ...posts.map((p) => ({ id: p.id, boxes: poleBoxes(p) }))];
    const scene = { racks: [], places: [], cables: [], shapes: new Map(), stands } as unknown as Parameters<typeof pick>[0];
    for (const { id, boxes } of stands) {
      const hit = pick(scene, towards(boxes[0]!.middle as V3), { pixel: 0.001 });
      expect(hit).toMatchObject({ kind: 'stand', standId: id });
    }
    expect(pick(scene, towards([-4, 1, 0]), { pixel: 0.001 })).toBeUndefined();
  });
  it('has its walls beyond everything that can be put down', () => {
    const reach = floorLimits(room, standsOf(room));
    const walls = wallsOf(reach);
    expect(walls.left * 1000).toBeLessThanOrEqual(reach.left);
    expect(walls.right * 1000).toBeGreaterThanOrEqual(reach.right);
    expect(walls.back * 1000).toBeLessThan(reach.back);
    expect(walls.front * 1000).toBeGreaterThan(reach.front);
    const { long, short } = wallSheets(walls);
    for (const g of [long, short]) {
      g.computeBoundingBox();
      expect(g.boundingBox!.max.y).toBeCloseTo(ROOM_HIGH);
      expect(g.getAttribute('position').count).toBe(12);
    }
  });
});
