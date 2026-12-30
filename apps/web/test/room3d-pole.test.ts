import { describe, expect, it } from 'vitest';
import { benchLayout, createEmptyPhysicalTopology, reducePhysicalCommand } from '@ccna-sim/lab-domain';
import type { V3 } from '../src/features/rack/room3d/wire';
import { panTo } from '../src/features/rack/room3d/aim';
import { polePlace, poleUnder, sightOf } from '../src/features/rack/room3d/pole';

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
  it('is turned towards a spot of the room', () => {
    for (const [from, to] of [[[0, 0], [1000, 0]], [[0, 0], [-700, -700]], [[-2000, 900], [500, -300]], [[0, -900], [300, 800]]] as const) {
      const ahead = sightOf(place, { pan: panTo(from, to), tilt: 0, zoom: 1 }).to;
      const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
      expect(ahead[0]).toBeCloseTo((to[0] - from[0]) / far, 1);
      expect(ahead[2]).toBeCloseTo((to[1] - from[1]) / far, 1);
    }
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
    const { posts } = benchLayout(state);
    const eye = [0.4, 1.4, 6] as const;
    const at = (p: readonly number[]) => p.map((v, i) => v - eye[i]!) as unknown as V3;
    posts.forEach((pole) => pole.items.forEach((_, place) => expect(poleUnder(posts, eye, at(polePlace(pole, place)))).toEqual({ pole: pole.id, place })));
    expect(poleUnder(posts, eye, at([-20, 1.5, 0]))).toBeUndefined();
  });
});
