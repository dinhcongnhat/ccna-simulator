import { describe, expect, it } from 'vitest';
import type { PhysicalTopology } from '@ccna-sim/contracts';
import { BENCH, benchLayout, createEmptyPhysicalTopology, externalDeviceWorldPositionMm, reducePhysicalCommand } from '../src';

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
    const { leftMm, slots } = benchLayout(state);
    expect(state.racks).toHaveLength(2);
    for (const r of state.racks) expect(leftMm).toBeGreaterThan(r.positionMm[0] + r.widthMm / 2);
    const row = [...slots].filter(([, s]) => s.tier === 0).map(([id]) => externalDeviceWorldPositionMm(state, id)[0]);
    row.sort((a, b) => a - b);
    for (let i = 1; i < row.length; i++) expect(row[i]! - row[i - 1]!).toBeCloseTo(BENCH.pitchMm);
  });
});
