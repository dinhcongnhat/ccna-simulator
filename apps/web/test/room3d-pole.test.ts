import { describe, expect, it } from 'vitest';
import { benchLayout, createEmptyPhysicalTopology, reducePhysicalCommand } from '@ccna-sim/lab-domain';
import { polePlace, polePlaceAt, sightOf } from '../src/features/rack/room3d/pole';

const place = { at: [1, 2, 0.5] as const, yaw: 0, scale: 1.6 } as unknown as Parameters<typeof sightOf>[0];

describe('what a camera on its pole looks at', () => {
  it('follows the way it is turned', () => {
    const ahead = sightOf(place, { pan: 0, tilt: 0, zoom: 1 }).to;
    expect(ahead[2]).toBeCloseTo(-1);
    // To the right of someone who looks into the room is the right of the picture.
    expect(sightOf(place, { pan: 90, tilt: 0, zoom: 1 }).to[0]).toBeCloseTo(1);
    expect(sightOf(place, { pan: -90, tilt: 0, zoom: 1 }).to[0]).toBeCloseTo(-1);
    expect(sightOf(place, { pan: 0, tilt: 90, zoom: 1 }).to[1]).toBeCloseTo(-1);
  });
  it('takes in less when it is zoomed in', () => {
    const wide = sightOf(place, { pan: 0, tilt: 0, zoom: 1 }).fov;
    const close = sightOf(place, { pan: 0, tilt: 0, zoom: 4 }).fov;
    expect(Math.tan((wide * Math.PI) / 360) / Math.tan((close * Math.PI) / 360)).toBeCloseTo(4);
  });
  it('finds the place on a pole under the pointer', () => {
    let state = createEmptyPhysicalTopology();
    for (const id of ['a', 'b', 'c', 'd']) {
      const r = reducePhysicalCommand(state, { type: 'device.create', deviceId: id, profileId: 'generic-ip-camera', hostname: id });
      if (!r.ok) throw new Error(r.error.message);
      state = r.state;
    }
    const layout = benchLayout(state);
    for (const i of [0, 1, 2, 3]) expect(polePlaceAt(layout, ...(polePlace(layout, i).slice(0, 2) as [number, number]))).toBe(i);
    expect(polePlaceAt(layout, -20, 1.5)).toBeUndefined();
  });
});
