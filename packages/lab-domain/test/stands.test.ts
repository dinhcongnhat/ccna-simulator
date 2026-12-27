import { describe, expect, it } from 'vitest';
import { PhysicalTopologySchema, type PhysicalTopology, type PortRef, type Vec3Mm } from '@ccna-sim/contracts';
import { BENCH, benchLayout, computeCableWaypointsMm, createEmptyPhysicalTopology, externalDeviceWorldPositionMm, floorLimits, inTheWay, planStand, planWithoutRacks, portWorldAnchorMm, rackFootprint, rackTotalHeightMm, reducePhysicalCommand, standFootprint, standsOf } from '../src';

type Command = Parameters<typeof reducePhysicalCommand>[1];
function run(state: PhysicalTopology, ...commands: Command[]): PhysicalTopology {
  for (const command of commands) {
    const res = reducePhysicalCommand(state, command);
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    state = res.state;
  }
  return state;
}
const refused = (state: PhysicalTopology, command: Command) => {
  const res = reducePhysicalCommand(state, command);
  return res.ok ? undefined : res.error.code;
};
const device = (deviceId: string, profileId: string): Command => ({ type: 'device.create', deviceId, profileId, hostname: deviceId.toUpperCase() });
const camera = (id: string) => device(id, 'generic-ip-camera');
const rack = (rackId: string, x: number, z = 0): Command => ({ type: 'rack.create', rackId, label: rackId, units: 42, widthMm: 600, depthMm: 1000, positionMm: [x, 0, z], rotationDeg: 0, frameType: 'open-frame', row: 0, column: 0, reservedU: [] });
const move = (standId: string, x: number, z: number): Command => ({ type: 'stand.move', standId, at: [x, z] });

const office = run(createEmptyPhysicalTopology(), device('pc1', 'generic-pc'), device('pc2', 'generic-pc'), device('sw1', 'generic-switch-24'), ...['c1', 'c2', 'c3'].map(camera));
const where = (state: PhysicalTopology) => Object.fromEntries(state.devices.map((d) => [d.id, externalDeviceWorldPositionMm(state, d.id)]));

describe('desks and poles put in the room by hand', () => {
  it('changes nothing for what stood there when the first one is added', () => {
    const more = run(office, { type: 'stand.create', standId: 'd2', kind: 'desk' }, { type: 'stand.create', standId: 'p2', kind: 'pole' });
    expect(where(more)).toEqual(where(office));
    expect(benchLayout(more).desks.map((d) => d.id)).toEqual(['desk-1', 'd2']);
    expect(benchLayout(more).posts.map((p) => p.id)).toEqual(['pole-1', 'p2']);
    // Each has a piece of the floor of its own, and the lab can be saved and read again.
    for (const s of standsOf(more)) expect(inTheWay(more, standsOf(more), s)).toBeUndefined();
    expect(PhysicalTopologySchema.parse(JSON.parse(JSON.stringify(more)))).toEqual(JSON.parse(JSON.stringify(more)));
  });

  it('takes what stands on it along, and nobody else', () => {
    const moved = run(office, move('pole-1', 6000, 1800));
    for (const id of ['c1', 'c2', 'c3']) expect(where(moved)[id]![0]).toBe(6000);
    for (const id of ['pc1', 'pc2', 'sw1']) expect(where(moved)[id]).toEqual(where(office)[id]);
  });

  it('refuses a spot that is taken, and leaves the room as it was', () => {
    const more = run(office, { type: 'stand.create', standId: 'd2', kind: 'desk' });
    const first = standsOf(more)[0]!;
    expect(refused(more, move('d2', ...first.at))).toBe('SPOT_TAKEN');
    expect(refused(run(office, rack('a', 9000)), move('pole-1', 9000, 0))).toBe('SPOT_TAKEN');
    expect(refused(office, move('nobody', 0, 0))).toBe('STAND_NOT_FOUND');
  });

  it('puts devices on the desk and cameras on the pole they are meant for', () => {
    let state = run(office, { type: 'stand.create', standId: 'd2', kind: 'desk' }, { type: 'stand.create', standId: 'p2', kind: 'pole' });
    for (const [id, stand] of [['pc2', 'd2'], ['c3', 'p2']] as const) {
      const plan = planStand(state, id, stand, 0);
      if (!plan.ok) throw new Error(plan.error.message);
      state = run(state, ...plan.commands);
    }
    expect(benchLayout(state).desks.map((d) => d.items)).toEqual([['pc1', 'sw1'], ['pc2']]);
    expect(benchLayout(state).posts.map((p) => p.items)).toEqual([['c1', 'c2'], ['c3']]);
    expect(refused(state, { type: 'stand.put', deviceId: 'pc1', standId: 'p2', place: 0 })).toBe('VALIDATION_ERROR');
    expect(planStand(state, 'pc2', 'd2', 5)).toEqual({ ok: true, commands: [] });
    const full = run(state, ...['c4', 'c5'].map(camera), ...['c4', 'c5'].map((deviceId): Command => ({ type: 'stand.put', deviceId, standId: 'p2', place: 0 })));
    expect(refused(full, { type: 'stand.put', deviceId: 'c1', standId: 'p2', place: 0 })).toBe('STAND_FULL');
  });

  it('gives a new camera the emptiest pole, and puts up another when all are full', () => {
    const two = run(office, { type: 'stand.create', standId: 'p2', kind: 'pole' }, ...['c4', 'c5', 'c6'].map(camera));
    expect(benchLayout(two).posts.map((p) => p.items.length)).toEqual([3, 3]);
    const seventh = run(two, camera('c7'));
    expect(benchLayout(seventh).posts.map((p) => p.items)).toEqual([['c1', 'c2', 'c3'], ['c4', 'c5', 'c6'], ['c7']]);
    // Written down, so a pole that is added later does not call it over.
    expect(seventh.stands).toHaveLength(4);
    const later = run(seventh, { type: 'stand.create', standId: 'p9', kind: 'pole' });
    expect(where(later).c7).toEqual(where(seventh).c7);
  });

  it('never leaves anybody without a place', () => {
    let state = run(office, { type: 'stand.create', standId: 'd2', kind: 'desk' }, { type: 'stand.put', deviceId: 'pc1', standId: 'd2', place: 0 });
    state = run(state, { type: 'stand.remove', standId: 'desk-1' });
    expect(benchLayout(state).desks.map((d) => d.items)).toEqual([['pc1', 'pc2', 'sw1']]);
    expect(refused(state, { type: 'stand.remove', standId: 'd2' })).toBe('STAND_IN_USE');
    const crowd = run(state, ...Array.from({ length: 40 }, (_, i) => device(`x${i}`, 'generic-pc')));
    expect(benchLayout(crowd).slots.size).toBe(43);
    for (const s of standsOf(crowd)) expect(inTheWay(crowd, standsOf(crowd), s)).toBeUndefined();
    // Who is deleted leaves the desk as well.
    expect(benchLayout(run(crowd, { type: 'device.remove', deviceId: 'pc1' })).slots.has('pc1')).toBe(false);
  });

  it('makes a desk wider without moving what stands on it', () => {
    const wide = run(office, { type: 'stand.move', standId: 'pole-1', at: [6000, 830] }, { type: 'stand.resize', standId: 'desk-1', columns: 5 });
    expect(where(wide).pc1).toEqual(where(office).pc1);
    expect(benchLayout(wide).desks[0]!.columns).toBe(5);
  });

  it('moves on when a new rack needs the floor, and takes in what comes out of one', () => {
    const state = run(createEmptyPhysicalTopology(), rack('a', 0), device('sw1', 'generic-switch-24'), { type: 'device.place', deviceId: 'sw1', rackId: 'a', startU: 9, mountFace: 'front' }, device('pc1', 'generic-pc'), { type: 'stand.create', standId: 'd2', kind: 'desk' });
    const more = run(state, rack('b', 680));
    const racks = more.racks.map(rackFootprint);
    for (const s of standsOf(more)) for (const r of racks) expect(standFootprint(s).left).toBeGreaterThan(r.right);
    const bare = run(more, { type: 'batch', commands: planWithoutRacks(more) });
    expect([...benchLayout(bare).slots.keys()].sort()).toEqual(['pc1', 'sw1']);
  });

  it('can go back to the way it stands by itself', () => {
    const back = run(office, move('pole-1', 6000, 1800), { type: 'stand.reset' });
    expect(back.stands).toBeUndefined();
    expect(where(back)).toEqual(where(office));
  });

  it('lets things reach the wall and not beyond, however often they are moved', () => {
    const limits = floorLimits(office, standsOf(office));
    const moved = run(office, move('desk-1', 640, limits.back + BENCH.backMm));
    expect(floorLimits(moved, standsOf(moved)).back).toBe(limits.back);
  });
});

describe('cables between things that stand apart', () => {
  const base = run(
    createEmptyPhysicalTopology(), rack('a', 0), rack('b', 680), rack('c', 1360),
    device('sw1', 'generic-switch-24'), { type: 'device.place', deviceId: 'sw1', rackId: 'a', startU: 40, mountFace: 'front' },
    device('sw2', 'generic-switch-24'), { type: 'device.place', deviceId: 'sw2', rackId: 'b', startU: 20, mountFace: 'front' },
    device('sw3', 'generic-switch-24'), { type: 'device.place', deviceId: 'sw3', rackId: 'c', startU: 20, mountFace: 'front' },
    device('pc1', 'generic-pc'), device('pc2', 'generic-pc'), camera('c1'),
    { type: 'stand.create', standId: 'd2', kind: 'desk' }, { type: 'stand.put', deviceId: 'pc2', standId: 'd2', place: 0 },
  );
  const rooms: [string, PhysicalTopology][] = [
    ['in a row', base],
    ['left of the racks', run(base, move('d2', -2600, 200), move('pole-1', -600, 1500))],
    ['in front of them', run(base, move('d2', 600, 2400), move('pole-1', 5200, 2300))],
    ['behind them', run(base, move('d2', 700, -1600), move('pole-1', 700, -1000))],
  ];
  const ends: [PortRef, PortRef][] = [['sw1', 'pc2'], ['sw2', 'pc2'], ['sw3', 'pc2'], ['pc1', 'pc2'], ['c1', 'pc2'], ['c1', 'sw1'], ['c1', 'sw2'], ['c1', 'sw3'], ['c1', 'pc1']].map(([a, b]) => [{ deviceId: a!, portId: 'eth0' }, { deviceId: b!, portId: 'eth0' }]);
  const along = (path: Vec3Mm[]) => path.slice(1).flatMap((p, i) => Array.from({ length: 40 }, (_, k) => path[i]!.map((v, n) => v + ((p[n]! - v) * k) / 40) as Vec3Mm));

  it.each(rooms)('run from socket to socket and through no cabinet but their own: %s', (_name, state) => {
    for (const [a, b] of ends) {
      const own = state.placements.filter((p) => p.deviceId === a.deviceId || p.deviceId === b.deviceId).map((p) => p.rackId);
      for (const lane of [0, 4, 9, 14]) {
        const path = computeCableWaypointsMm(state, { id: 'x', a, b }, lane);
        const name = `${a.deviceId} to ${b.deviceId}, lane ${lane}`;
        expect(path[0], name).toEqual(portWorldAnchorMm(state, a)!.positionMm);
        expect(path.at(-1), name).toEqual(portWorldAnchorMm(state, b)!.positionMm);
        for (const p of along(path)) {
          expect(p[1], name).toBeGreaterThan(0);
          for (const r of state.racks) {
            if (own.includes(r.id)) continue;
            const f = rackFootprint(r);
            expect(p[0] > f.left && p[0] < f.right && p[2] > f.back && p[2] < f.front && p[1] < rackTotalHeightMm(r.units), `${name} through ${r.id} at ${p.join()}`).toBe(false);
          }
        }
        // The other way round it is the same cable.
        expect(computeCableWaypointsMm(state, { id: 'x', a: b, b: a }, lane).length, name).toBe(path.length);
      }
    }
  });
});
