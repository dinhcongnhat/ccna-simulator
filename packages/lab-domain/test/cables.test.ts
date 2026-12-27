import { describe, expect, it } from 'vitest';
import type { PhysicalTopology, PortRef, Vec3Mm } from '@ccna-sim/contracts';
import { portsOf } from '@ccna-sim/device-catalog';
import {
  BENCH,
  RACK_SIGN_MM,
  SWAG_MM,
  benchLayout,
  cableLanes,
  computeCableWaypointsMm,
  createEmptyPhysicalTopology,
  ladderHeightMm,
  portWorldAnchorMm,
  rackTotalHeightMm,
  reducePhysicalCommand,
} from '../src';

type Command = Parameters<typeof reducePhysicalCommand>[1];
function run(state: PhysicalTopology, ...commands: Command[]): PhysicalTopology {
  for (const command of commands) {
    const res = reducePhysicalCommand(state, command);
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    state = res.state;
  }
  return state;
}
const rack = (rackId: string, column: number, size: { units?: number; widthMm?: number; depthMm?: number; rotationDeg?: number } = {}): Command => ({
  type: 'rack.create', rackId, label: rackId, units: 42, widthMm: 600, depthMm: 1000, rotationDeg: 0, frameType: 'open-frame', row: 0, column, reservedU: [], ...size,
} as Command);
const device = (deviceId: string, profileId: string): Command => ({ type: 'device.create', deviceId, profileId, hostname: deviceId.toUpperCase() });
const mount = (deviceId: string, rackId: string, startU: number, mountFace: 'front' | 'rear' = 'front'): Command => ({ type: 'device.place', deviceId, rackId, startU, mountFace });

/** Every place on the cable, not only its corners. */
function along(path: Vec3Mm[]): Vec3Mm[] {
  return path.flatMap((p, i) => (i ? Array.from({ length: 10 }, (_, k) => p.map((v, n) => path[i - 1]![n]! + ((v - path[i - 1]![n]!) * (k + 1)) / 10) as Vec3Mm) : [p]));
}
const wire = (state: PhysicalTopology, a: PortRef, b: PortRef, lane = 0) => computeCableWaypointsMm(state, { id: 'x', a, b }, lane);
const at = (deviceId: string, portId: string): PortRef => ({ deviceId, portId });
const bends = (path: Vec3Mm[]) =>
  path.slice(2).map((p, i) => {
    const [a, b] = [path[i]!, path[i + 1]!];
    const [u, v] = [b.map((x, k) => x - a[k]!), p.map((x, k) => x - b[k]!)];
    return u.reduce((sum, x, k) => sum + x * v[k]!, 0) / (Math.hypot(...u) * Math.hypot(...v));
  });

describe('the way of a cable', () => {
  const state = run(
    createEmptyPhysicalTopology(),
    rack('a', 0), rack('b', 1), rack('short', 2, { units: 24, depthMm: 800 }), rack('narrow', 3, { widthMm: 500, units: 12, depthMm: 600 }),
    device('r1', 'generic-router-1u'), mount('r1', 'a', 40),
    device('sw1', 'generic-switch-24'), mount('sw1', 'a', 36),
    device('sw2', 'generic-switch-24'), mount('sw2', 'a', 35),
    device('sw3', 'generic-switch-24'), mount('sw3', 'b', 4),
    device('sw4', 'generic-switch-24'), mount('sw4', 'short', 20),
    device('sw5', 'generic-switch-24'), mount('sw5', 'narrow', 2),
    device('sw6', 'generic-switch-24'), mount('sw6', 'narrow', 10),
    device('pdu', 'rack-pdu-8'), mount('pdu', 'a', 2, 'rear'),
    device('pc1', 'generic-pc'), device('pc2', 'generic-pc'), device('ap', 'generic-ap'),
  );
  const ports = (id: string, role = 'network') => {
    const found = portsOfDevice(state, id).filter((p) => p.role === role && p.supported);
    return [found[0]!, found[Math.floor(found.length / 2)]!, found.at(-1)!].map((p) => at(id, p.id));
  };
  const frame = (id: string) => state.racks.find((r) => r.id === id)!;
  const inside = (rackId: string, p: Vec3Mm) => {
    const r = frame(rackId);
    // Rotation is 0 for every cabinet here, so the frame can be compared directly.
    return Math.abs(p[0] - r.positionMm[0]) <= r.widthMm / 2 - 20 && Math.abs(p[2] - r.positionMm[2]) <= r.depthMm / 2 && p[1] >= 0 && p[1] <= rackTotalHeightMm(r.units);
  };

  it('starts in the one socket and ends in the other', () => {
    for (const [a, b] of [[ports('r1')[0]!, ports('sw1')[0]!], [ports('sw1')[1]!, ports('pc1')[0]!], [ports('sw3')[0]!, ports('sw1')[2]!], [ports('pc1')[0]!, ports('pc2')[0]!]] as const) {
      const path = wire(state, a, b, 3);
      expect(path[0]).toEqual(portWorldAnchorMm(state, a)!.positionMm);
      expect(path.at(-1)).toEqual(portWorldAnchorMm(state, b)!.positionMm);
    }
  });

  it('never leaves the frame of a cabinet, whichever lane it has', () => {
    const pairs: [string, PortRef, PortRef][] = [
      ...ports('r1').flatMap((a) => ports('sw1').map((b): [string, PortRef, PortRef] => ['a', a, b])),
      ...ports('sw1').flatMap((a) => ports('sw2').map((b): [string, PortRef, PortRef] => ['a', a, b])),
      ...ports('sw1', 'power').flatMap((a) => ports('pdu', 'power').map((b): [string, PortRef, PortRef] => ['a', a, b])),
      ...ports('sw5').flatMap((a) => ports('sw6').map((b): [string, PortRef, PortRef] => ['narrow', a, b])),
    ];
    expect(pairs.length).toBeGreaterThan(20);
    for (const [id, a, b] of pairs) {
      for (let lane = 0; lane < 60; lane++) {
        const outside = along(wire(state, a, b, lane)).filter((p) => !inside(id, p));
        expect(outside, `${a.deviceId}:${a.portId} to ${b.deviceId}:${b.portId}, lane ${lane}`).toEqual([]);
      }
    }
  });

  it('leaves a cabinet only over the roof to another one, and hangs over to the desk beside it', () => {
    const top = ladderHeightMm(state.racks);
    for (const end of [...ports('sw3'), ...ports('sw4')]) {
      const other = end.deviceId === 'sw3' ? 'b' : 'short';
      for (const p of along(wire(state, ports('sw1')[0]!, end, 5))) {
        if (inside('a', p) || inside(other, p)) continue;
        expect(p[1], `${end.deviceId}:${end.portId}`).toBeGreaterThanOrEqual(rackTotalHeightMm(24));
        // Between the cabinets it lies on the ladder, above every sign.
        if (Math.abs(p[0] - frame('a').positionMm[0]) > 300 && Math.abs(p[0] - frame(other).positionMm[0]) > 300) expect(p[1]).toBeGreaterThanOrEqual(top);
      }
    }
    const alone = run(createEmptyPhysicalTopology(), rack('a', 0), device('sw1', 'generic-switch-24'), mount('sw1', 'a', 36), device('pc1', 'generic-pc'));
    const { leftMm } = benchLayout(alone).desks[0]!;
    const between = along(wire(alone, ports('sw1')[0]!, ports('pc1')[0]!, 7)).filter((p) => p[0] > 300 && p[0] < leftMm - 60);
    expect(between.length).toBeGreaterThan(0);
    for (const p of between) {
      expect(p[1]).toBeLessThan(BENCH.surfaceMm - BENCH.boardMm);
      expect(p[1]).toBeGreaterThan(BENCH.surfaceMm - BENCH.boardMm - 40 - SWAG_MM.most);
    }
    const lowest = Math.min(...between.map((p) => p[1]));
    expect(lowest).toBeLessThan(BENCH.surfaceMm - BENCH.boardMm - SWAG_MM.least);
  });

  it('has some length to spare: a loop under the lower device, a belly between neighbours', () => {
    const [up, down] = [ports('r1')[0]!, ports('sw1')[0]!];
    const socket = (ref: PortRef) => portWorldAnchorMm(state, ref)!.positionMm[1];
    const loops = Array.from({ length: 15 }, (_, lane) => socket(down) - Math.min(...wire(state, up, down, lane).map((p) => p[1])));
    // Out over the top of the device first, so below its socket there is less of the loop to see.
    expect(Math.min(...loops)).toBeGreaterThan(12);
    // No two cords are cut to the same length.
    expect(Math.max(...loops) - Math.min(...loops)).toBeGreaterThan(25);
    // The other way round it is the same cable.
    expect(Math.min(...wire(state, down, up, 4).map((p) => p[1]))).toBeCloseTo(Math.min(...wire(state, up, down, 4).map((p) => p[1])), 1);
    const row = portsOfDevice(state, 'sw1').filter((p) => p.role === 'network' && p.supported);
    const [first, next, farther] = [row[0]!, row[1]!, row.filter((p) => p.anchorMm[1] === row[0]!.anchorMm[1])[6]!].map((p) => at('sw1', p.id));
    const belly = (b: PortRef) => Math.min(socket(first!), socket(b)) - Math.min(...wire(state, first!, b, 4).map((p) => p[1]));
    expect(belly(farther!)).toBeGreaterThan(20);
    expect(belly(farther!)).toBeGreaterThan(belly(next!));
  });

  it('goes over cabinets that stand between it and the desk, never through them', () => {
    for (const p of along(wire(state, ports('sw1')[0]!, ports('pc1')[0]!, 2))) {
      for (const other of ['b', 'short', 'narrow']) expect(inside(other, p), `${other} at ${p.join(', ')}`).toBe(false);
    }
  });

  it('never folds back on itself', () => {
    const all = [...ports('r1'), ...ports('sw1'), ...ports('sw2'), ...ports('sw3'), ...ports('pc1'), ...ports('pc2'), ...ports('ap')];
    for (const a of all) {
      for (const b of all) {
        if (a === b || (a.deviceId === b.deviceId && a.portId === b.portId)) continue;
        const sharpest = Math.min(...bends(wire(state, a, b, 4)));
        expect(sharpest, `${a.deviceId}:${a.portId} to ${b.deviceId}:${b.portId}`).toBeGreaterThan(-0.95);
      }
    }
  });

  it('turns with its cabinet', () => {
    const make = (rotationDeg: number) =>
      run(createEmptyPhysicalTopology(), rack('a', 0, { rotationDeg }), device('sw1', 'generic-switch-24'), mount('sw1', 'a', 36), device('sw2', 'generic-switch-24'), mount('sw2', 'a', 5));
    const [straight, turned] = [make(0), make(180)].map((s) => wire(s, ports('sw1')[0]!, ports('sw2')[2]!, 6));
    expect(turned).toHaveLength(straight!.length);
    const [x, , z] = make(180).racks[0]!.positionMm;
    turned!.forEach((p, i) => {
      expect(p[0] - x).toBeCloseTo(-(straight![i]![0] - x), 0);
      expect(p[1]).toBeCloseTo(straight![i]![1], 0);
      expect(p[2] - z).toBeCloseTo(-(straight![i]![2] - z), 0);
    });
  });

  it('gives every cable a lane, and a new cable leaves the others in theirs', () => {
    const ids = Array.from({ length: 40 }, (_, i) => ({ id: `cable-${i}` }));
    const lanes = cableLanes(ids);
    expect(new Set(lanes.values()).size).toBe(40);
    const before = cableLanes(ids.slice(0, 12));
    for (const [id, lane] of before) expect(lanes.get(id)).toBe(lane);
  });

  it('keeps clear of the sign on the roof', () => {
    expect(ladderHeightMm(state.racks)).toBeGreaterThan(rackTotalHeightMm(42) + RACK_SIGN_MM);
  });
});

function portsOfDevice(state: PhysicalTopology, id: string) {
  return portsOf(state.devices.find((d) => d.id === id)!);
}
