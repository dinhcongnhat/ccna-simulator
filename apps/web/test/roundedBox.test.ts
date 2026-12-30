import { describe, expect, it } from 'vitest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { roundedBox } from '../src/features/rack/room3d/solid';

describe('the quick rounded box', () => {
  it.each([[[0.3, 0.1, 0.02], 0.004], [[0.04, 1.2, 0.04], 0.01], [[0.002, 0.09, 0.05], 0.004]] as const)('%j has the points and the light of the one from three', (size, radius) => {
    const mine = roundedBox([...size], radius);
    const theirs = new RoundedBoxGeometry(...size, 3, Math.min(radius, ...size.map((s) => s / 2.01)));
    for (const name of ['position', 'normal']) {
      const [a, b] = [mine, theirs].map((g) => g.getAttribute(name).array);
      expect(a!.length).toBe(b!.length);
      expect(Math.max(...Array.from(a!, (v, i) => Math.abs(v - b![i]!)))).toBeLessThan(1e-6);
    }
  });
});
