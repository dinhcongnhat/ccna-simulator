import { describe, expect, it } from 'vitest';
import type { PhysicalTopology } from '@ccna-sim/contracts';
import { BENCH, benchLayout, planDesk, planWithoutRacks, createEmptyPhysicalTopology, externalDeviceWorldPositionMm, reducePhysicalCommand } from '../src';

function run(state: PhysicalTopology, command: Parameters<typeof reducePhysicalCommand>[1]): PhysicalTopology {
  const res = reducePhysicalCommand(state, command);
  if (!res.ok) throw new Error(res.error.message);
  return res.state;
}

const add = (state: PhysicalTopology, id: string, profileId: string) =>
  run(state, { type: 'device.create', deviceId: id, profileId, hostname: id.toUpperCase() });
const rack = (state: PhysicalTopology, rackId: string, column: number) =>
  run(state, { type: 'rack.create', rackId, label: rackId, units: 42, widthMm: 600, depthMm: 1000, rotationDeg: 0, frameType: 'closed-cabinet', row: 0, column, reservedU: [] });

describe('the desk beside the racks', () => {
  const others = ['generic-network-printer', 'generic-network-scanner', 'generic-ip-phone', 'generic-ap'];
  let state = rack(rack(createEmptyPhysicalTopology(), 'a', 0), 'b', 1);
  others.forEach((profile, i) => (state = add(state, `x${i}`, profile)));
  ['generic-pc', 'generic-pc', 'generic-laptop'].forEach((profile, i) => (state = add(state, `c${i}`, profile)));

  it('gives every device a place of its own, computers on the desk itself', () => {
    const { slots } = benchLayout(state);
    expect(slots.size).toBe(7);
    expect(new Set([...slots.values()].map((s) => `${s.column}/${s.tier}`)).size).toBe(7);
    for (const id of ['c0', 'c1', 'c2']) expect(slots.get(id)!.tier).toBe(0);
  });

  it('stands to the right of the last rack, with devices a full pitch apart', () => {
    const { desks: [desk], slots } = benchLayout(state);
    const { leftMm } = desk!;
    expect(state.racks).toHaveLength(2);
    for (const r of state.racks) expect(leftMm).toBeGreaterThan(r.positionMm[0] + r.widthMm / 2);
    const row = [...slots].filter(([, s]) => s.tier === 0).map(([id]) => externalDeviceWorldPositionMm(state, id)[0]);
    row.sort((a, b) => a - b);
    for (let i = 1; i < row.length; i++) expect(row[i]! - row[i - 1]!).toBeCloseTo(BENCH.pitchMm);
  });
});

describe('a room without racks', () => {
  let state = rack(createEmptyPhysicalTopology(), 'a', 0);
  for (const [id, profileId, startU] of [['r1', 'generic-router-1u', 10], ['sw1', 'generic-switch-8', 8], ['cm1', 'cable-manager-1u', 7]] as const)
    state = run(state, { type: 'device.create', deviceId: id, profileId, placement: { rackId: 'a', startU, mountFace: 'front' } });
  state = add(state, 'pc1', 'generic-pc');
  state = run(state, { type: 'cable.connect', cableId: 'c1', a: { deviceId: 'r1', portId: 'eth0' }, b: { deviceId: 'sw1', portId: 'eth0' }, media: 'copper-straight' });
  const bare = run(state, { type: 'batch', commands: planWithoutRacks(state) });

  it('keeps routers, switches and their cables on the desk, and drops what only a rack holds', () => {
    expect(bare.racks).toEqual([]);
    expect(bare.placements).toEqual([]);
    expect([...benchLayout(bare).slots.keys()]).toEqual(['pc1', 'r1', 'sw1']);
    expect(bare.cables).toHaveLength(1);
    expect(bare.cables[0]!.routeWaypoints.length).toBeGreaterThan(2);
  });

  it('puts a device where it is asked for, and the cable follows', () => {
    const plan = planDesk(bare, 'sw1', 0);
    if (!plan.ok) throw new Error();
    const next = run(bare, { type: 'batch', commands: plan.commands });
    expect([...benchLayout(next).slots.keys()]).toEqual(['sw1', 'pc1', 'r1']);
    expect(next.cables[0]!.routeWaypoints).not.toEqual(bare.cables[0]!.routeWaypoints);
    // Somebody new comes after those who have a place.
    expect([...benchLayout(add(next, 'pc2', 'generic-pc')).slots.keys()].at(-1)).toBe('pc2');
    expect(planDesk(next, 'sw1', 0)).toEqual({ ok: true, commands: [] });
  });

  it('takes a device out of a rack in the same step, unless it is locked', () => {
    const plan = planDesk(state, 'r1', 0);
    expect(plan.ok && plan.commands.map((c) => c.type)).toEqual(['device.unplace', 'desk.arrange']);
    const locked = run(state, { type: 'device.lockPlacement', deviceId: 'r1', locked: true });
    expect(planDesk(locked, 'r1', 0)).toMatchObject({ ok: false, error: { code: 'DEVICE_LOCKED' } });
  });
});
