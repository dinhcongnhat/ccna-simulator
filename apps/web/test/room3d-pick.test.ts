import { describe, expect, it } from 'vitest';
import { portWorldAnchorMm } from '@ccna-sim/lab-domain';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { nearestSocket, pick, rackSpotUnder, type PickScene, type Ray } from '../src/features/rack/room3d/pick';
import { gearHeight, placeOf, portKey, rackSpot, toRoom } from '../src/features/rack/room3d/scene';
import { cableRadius, toMetres, type V3 } from '../src/features/rack/room3d/wire';

const runtime = LabSessionRuntime.createVerticalSliceDemo();
const { racks, devices, cables } = runtime.getProjection();
const scene: PickScene = {
  racks,
  places: devices.map((d) => placeOf(runtime.currentPhysical, racks, d)),
  cables: cables.map((c) => ({ id: c.id, a: c.a, b: c.b, path: toMetres(c.routeWaypoints), radius: cableRadius(c.media) })),
  model: () => ({ bounds: { middle: [-0.02, 0.05, 0], size: [0.32, 0.2, 0.26] }, screen: { middle: [-0.06, 0.1, -0.008], size: [0.22, 0.13, 0.004] } }),
};
const bare: PickScene = { ...scene, cables: [] };
/** A pixel of a view 500 high, one metre away. */
const pixel = (2 * Math.tan(Math.PI / 9)) / 500;

const aim = (from: V3, to: V3): Ray => {
  const d = [0, 1, 2].map((i) => to[i]! - from[i]!);
  const n = Math.hypot(...d);
  return { from, to: d.map((v) => v / n) as unknown as V3 };
};
/** From where the camera would be: in front, a little above, a bit to the side. */
const eye = (p: V3, away: number, front = 1): V3 => [p[0] + 0.05, p[1] + away * 0.1, p[2] + front * away];
const world = (deviceId: string, portId: string) => toMetres([portWorldAnchorMm(runtime.currentPhysical, { deviceId, portId })!.positionMm])[0]!;

describe('what the pointer is on in the 3D room', () => {
  it('finds every socket from close by, and its device from across the room', () => {
    let sockets = 0;
    for (const place of scene.places) {
      for (const port of place.device.ports) {
        const front = port.outwardNormal[2]! >= 0 ? 1 : -1;
        const p = world(place.device.id, port.id);
        const close = pick(bare, aim(eye(p, 0.6, front), p), { pixel });
        // Something may stand in front of a socket at the back; what is never right is another socket.
        if (close?.kind === 'port') {
          expect(close).toMatchObject({ deviceId: place.device.id, portId: port.id });
          sockets++;
        }
        const far = pick(bare, aim(eye(p, 5, front), p), { pixel });
        expect(far?.kind).not.toBe('port');
        if (front > 0 && place.gear) expect(far).toMatchObject({ kind: 'device', deviceId: place.device.id });
        if (front > 0) expect(pick(bare, aim(eye(p, 5, front), p), { pixel, anySize: true })).toMatchObject({ kind: 'port', portId: port.id });
      }
    }
    expect(sockets).toBeGreaterThan(40);
  });

  it('reaches the rack itself through an empty unit, by its frame, its side and its sign', () => {
    const rack = racks[0]!;
    const rackHit = { kind: 'rack', rackId: rack.id };
    for (const [x, y] of [[0, 0.5], [0.29, 1], [-0.29, 1], [0, 0.05], [0, 1.99], [0, 2.06]] as const) {
      const p: V3 = [x, y, 0.5];
      expect(pick(scene, aim(eye(p, 3), p), { pixel, cables: false }), `${x}, ${y}`).toMatchObject(rackHit);
    }
    const side: V3 = [0.3, 1, 0.1];
    expect(pick(scene, aim([2.5, 1.1, 2], side), { pixel, cables: false })).toMatchObject(rackHit);
    expect(pick(scene, aim([0.9, 1.1, 3], [0.9, 1.4, 0.4]), { pixel })).toBeUndefined();
  });

  it('gives a plug to its socket, and every other part of a cable to the cable', () => {
    let plugs = 0;
    let runs = 0;
    for (const cable of scene.cables) {
      for (const end of [cable.a, cable.b]) {
        const p = world(end.deviceId, end.portId);
        if (runtime.getProjection().devices.find((d) => d.id === end.deviceId)!.ports.find((x) => x.id === end.portId)!.face !== 'front') continue;
        const hit = pick(scene, aim(eye(p, 0.6), p), { pixel });
        if (hit?.kind === 'cable') expect(hit.cableId).not.toBe(cable.id);
        else expect(hit).toMatchObject({ kind: 'port', deviceId: end.deviceId, portId: end.portId });
        plugs++;
      }
      // Halfway along its longest stretch.
      const long = cable.path.slice(1).map((b, i) => ({ a: cable.path[i]!, b, l: Math.hypot(...[0, 1, 2].map((k) => b[k]! - cable.path[i]![k]!)) })).sort((x, y) => y.l - x.l)[0]!;
      const middle = [0, 1, 2].map((k) => (long.a[k]! + long.b[k]!) / 2) as unknown as V3;
      const hit = pick(scene, aim(eye(middle, 1), middle), { pixel });
      if (hit?.kind === 'cable') runs++;
      expect(pick(scene, aim(eye(middle, 1), middle), { pixel, cables: false })?.kind).not.toBe('cable');
    }
    expect(plugs).toBeGreaterThan(3);
    expect(runs).toBeGreaterThan(2);
  });

  it('opens a computer by its screen only', () => {
    const pc = scene.places.find((p) => p.device.category === 'pc')!;
    const screen = toRoom(pc, [-0.06, 0.1, 0]);
    expect(pick(scene, aim(eye(screen, 3), screen), { pixel })).toMatchObject({ kind: 'screen', deviceId: pc.device.id });
    const tower = toRoom(pc, [0.1, 0.08, 0.1]);
    expect(pick(scene, aim(eye(tower, 3), tower), { pixel })).toMatchObject({ kind: 'device', deviceId: pc.device.id });
  });

  it('snaps to the nearest free socket within reach, and only to the given ones', () => {
    const [r1] = scene.places.filter((p) => p.device.id === 'r1');
    const [first, second] = r1!.device.ports.filter((p) => p.role === 'network');
    const p = world('r1', first!.id);
    const beside: V3 = [p[0] - 0.02, p[1] + 0.012, p[2]];
    const ray = aim(eye(beside, 3), beside);
    expect(nearestSocket(scene, ray, new Set([portKey('r1', first!.id), portKey('r1', second!.id)]), pixel, 14)).toEqual({ deviceId: 'r1', portId: first!.id });
    expect(nearestSocket(scene, ray, new Set([portKey('r1', second!.id)]), pixel, 4)).toBeUndefined();
    // Never through the back of a device.
    const power = r1!.device.ports.find((x) => x.face === 'rear')!;
    const q = world('r1', power.id);
    expect(nearestSocket(scene, aim(eye(q, 3), q), new Set([portKey('r1', power.id)]), pixel, 14)).toBeUndefined();
  });

  it('reads the unit under the pointer, front and rear', () => {
    const rack = racks[0]!;
    for (let u = 1; u <= rack.units; u++) {
      const [x, y, z] = rackSpot(rack, { startU: u, heightU: 1, mountFace: 'front' }, 0);
      const spot = rackSpotUnder(racks, aim(eye([x, y, z], 3), [x, y, z]))!;
      expect([Math.floor(spot.u), spot.mountFace]).toEqual([u, 'front']);
      const behind = rackSpotUnder(racks, aim(eye([x, y, -z], 3, -1), [x, y, -z]))!;
      expect([Math.floor(behind.u), behind.mountFace]).toEqual([u, 'rear']);
    }
    const outside: V3 = [0.5, 1, 0.445];
    expect(rackSpotUnder(racks, aim(eye(outside, 3), outside))).toBeUndefined();
    expect(rackSpotUnder(racks, aim(eye(outside, 3), outside), true)?.x).toBeCloseTo(0.5, 2);
  });

  it('leaves no two devices of a rack in the same place', () => {
    expect(gearHeight(1)).toBeLessThan(0.04445);
    expect(gearHeight(2)).toBeLessThan(0.0889);
  });
});
