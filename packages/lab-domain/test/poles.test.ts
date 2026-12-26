import { describe, expect, it } from 'vitest';
import type { PhysicalTopology, Vec3Mm } from '@ccna-sim/contracts';
import { POLE, benchLayout, computeCableWaypointsMm, createEmptyPhysicalTopology, externalDeviceWorldPositionMm, planDesk, poleCount, portWorldAnchorMm, reducePhysicalCommand } from '../src';

type Command = Parameters<typeof reducePhysicalCommand>[1];
function run(state: PhysicalTopology, ...commands: Command[]): PhysicalTopology {
  for (const command of commands) {
    const res = reducePhysicalCommand(state, command);
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    state = res.state;
  }
  return state;
}
const device = (deviceId: string, profileId: string): Command => ({ type: 'device.create', deviceId, profileId, hostname: deviceId.toUpperCase() });
const camera = (id: string) => device(id, 'generic-ip-camera');
const rack: Command = { type: 'rack.create', rackId: 'a', label: 'A', units: 42, widthMm: 600, depthMm: 1000, rotationDeg: 0, frameType: 'open-frame', row: 0, column: 0, reservedU: [] } as Command;

const office = run(
  createEmptyPhysicalTopology(), rack,
  device('sw1', 'generic-switch-24'), { type: 'device.place', deviceId: 'sw1', rackId: 'a', startU: 40, mountFace: 'front' },
  device('sw2', 'generic-switch-24'), device('pc1', 'generic-pc'), device('pdu', 'rack-pdu-8'), { type: 'device.place', deviceId: 'pdu', rackId: 'a', startU: 2, mountFace: 'rear' },
  ...['c1', 'c2', 'c3', 'c4'].map(camera),
);

describe('the poles for cameras', () => {
  it('carry the cameras, three on each, and leave the desk to everything else', () => {
    const { slots, poles } = benchLayout(office);
    // Computers come first until somebody arranges the desk.
    expect([...slots.keys()]).toEqual(['pc1', 'sw2']);
    expect([...poles]).toEqual([['c1', { pole: 0, level: 0 }], ['c2', { pole: 0, level: 1 }], ['c3', { pole: 0, level: 2 }], ['c4', { pole: 1, level: 0 }]]);
    expect(poleCount(benchLayout(office))).toBe(2);
    expect(poleCount(benchLayout(createEmptyPhysicalTopology()))).toBe(0);
  });

  it('stand beside the desk, clear of the rack', () => {
    const [c1, c2, c4] = ['c1', 'c2', 'c4'].map((id) => externalDeviceWorldPositionMm(office, id));
    const right = Math.max(...['sw2', 'pc1'].map((id) => externalDeviceWorldPositionMm(office, id)[0]));
    expect(c1![0]).toBeGreaterThan(right + POLE.gapMm / 2);
    expect(c1![1] - c2![1]).toBe(POLE.stepMm);
    expect(c4![0] - c1![0]).toBe(POLE.pitchMm);
    // Nothing but cameras: there is no desk, and the pole stands next to the rack.
    const alone = run(createEmptyPhysicalTopology(), rack, camera('c1'));
    expect(externalDeviceWorldPositionMm(alone, 'c1')[0]).toBeGreaterThan(300 + POLE.gapMm / 2);
  });

  it('change the order of the cameras and nothing on the desk', () => {
    const plan = planDesk(office, 'c3', 0);
    if (!plan.ok) throw new Error('refused');
    const after = benchLayout(run(office, ...plan.commands));
    expect([...after.poles.keys()]).toEqual(['c3', 'c1', 'c2', 'c4']);
    expect([...after.slots.keys()]).toEqual(['pc1', 'sw2']);
    const moved = planDesk(office, 'sw2', 0);
    if (!moved.ok) throw new Error('refused');
    const desk = benchLayout(run(office, ...moved.commands));
    expect([...desk.slots.keys()]).toEqual(['sw2', 'pc1']);
    expect([...desk.poles.keys()]).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(planDesk(office, 'c1', 0)).toEqual({ ok: true, commands: [] });
  });

  const pair = [['c1', 'eth0', 'sw1', 'eth3'], ['sw1', 'eth3', 'c1', 'eth0'], ['c2', 'eth0', 'sw2', 'eth3'], ['c3', 'eth0', 'pc1', 'eth0'], ['c1', 'eth0', 'c2', 'eth0'], ['c1', 'eth0', 'c4', 'eth0']] as const;
  it.each(pair)('lead a cable from %s %s to %s %s along the pole and the floor', (a, p, b, q) => {
    const ends = [{ deviceId: a, portId: p }, { deviceId: b, portId: q }] as const;
    const path = computeCableWaypointsMm(office, { id: 'x', a: ends[0], b: ends[1] }, 2);
    expect(path[0]).toEqual(portWorldAnchorMm(office, ends[0])!.positionMm);
    expect(path.at(-1)).toEqual(portWorldAnchorMm(office, ends[1])!.positionMm);
    expect(Math.min(...path.map(([, y]) => y))).toBeGreaterThan(0);
    // It never doubles back on itself.
    const step = (i: number): Vec3Mm => path[i + 1]!.map((v, k) => v - path[i]![k]!) as Vec3Mm;
    for (let i = 1; i < path.length - 1; i++) {
      const [u, v] = [step(i - 1), step(i)];
      expect(u.reduce((sum, x, k) => sum + x * v[k]!, 0) / (Math.hypot(...u) * Math.hypot(...v))).toBeGreaterThan(-0.95);
    }
  });
});
