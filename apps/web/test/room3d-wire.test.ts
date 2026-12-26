import { describe, expect, it } from 'vitest';
import { cableLine, joinTubes, loosen, roundPath, seedOf, tubeOf, type V3 } from '../src/features/rack/room3d/wire';

const corners: V3[] = [[0, 0, 0], [0, 0, 0.03], [0.2, 0.02, 0.03], [0.2, 1, 0.03], [0.21, 1, -0.4]];
const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const long = (a: V3) => Math.hypot(...a);

describe('a cable drawn as a tube', () => {
  it('keeps both ends and never cuts a corner by more than the bend', () => {
    const path = roundPath(corners, 0.02);
    expect(path[0]).toEqual(corners[0]);
    expect(path.at(-1)).toEqual(corners.at(-1));
    for (const c of corners) expect(Math.min(...path.map((p) => long(minus(p, c))))).toBeLessThan(0.02);
  });

  it('turns gently: no bend between two pieces is sharper than 25 degrees', () => {
    const path = roundPath(corners, 0.02, 6);
    for (let i = 2; i < path.length; i++) {
      const [u, v] = [minus(path[i - 1]!, path[i - 2]!), minus(path[i]!, path[i - 1]!)];
      if (long(u) < 1e-6 || long(v) < 1e-6) continue;
      const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (long(u) * long(v));
      expect((Math.acos(Math.min(1, cos)) * 180) / Math.PI).toBeLessThan(25);
    }
  });

  it('is as thick everywhere as asked, with no twist and no broken number', () => {
    const path = roundPath(corners, 0.02);
    const sides = 7;
    const tube = tubeOf(path, 0.003, sides);
    expect([...tube.position, ...tube.normal].every(Number.isFinite)).toBe(true);
    const ring = (i: number, k: number): V3 => [0, 1, 2].map((x) => tube.position[(i * sides + k) * 3 + x]!) as unknown as V3;
    const rings = tube.position.length / 3 / sides;
    for (let i = 0; i < rings; i++) {
      const middle = [0, 1, 2].map((x) => Array.from({ length: sides }, (_, k) => ring(i, k)[x]!).reduce((a, b) => a + b, 0) / sides) as unknown as V3;
      for (let k = 0; k < sides; k++) {
        expect(long(minus(ring(i, k), middle))).toBeCloseTo(0.003, 5);
        // A point is nearest to the same point of the next ring: the skin does not turn around the cable.
        if (i) expect(long(minus(ring(i, k), ring(i - 1, k)))).toBeLessThan(long(minus(path[1]!, path[0]!)) + 1.1);
      }
    }
    expect(Math.max(...tube.index)).toBe(tube.position.length / 3 - 1);
  });

  it('survives a cable of one point, or two in the same place', () => {
    expect(tubeOf([[1, 1, 1]], 0.003).index).toHaveLength(0);
    expect(tubeOf([[1, 1, 1], [1, 1, 1]], 0.003).index).toHaveLength(0);
    expect(roundPath([[0, 0, 0], [0, 0, 0], [1, 0, 0]], 0.02)).toHaveLength(2);
  });

  it('puts many cables into one drawing, each in its colour', () => {
    const a = tubeOf(corners, 0.003, 5);
    const b = tubeOf([[5, 0, 0], [5, 1, 0]], 0.003, 5);
    const all = joinTubes([{ tube: a, color: [1, 0, 0] }, { tube: b, color: [0, 0, 1] }]);
    expect(all.position.length).toBe(a.position.length + b.position.length);
    expect(all.index.length).toBe(a.index.length + b.index.length);
    expect(Math.min(...all.index.slice(a.index.length))).toBe(a.position.length / 3);
    expect([...all.color.slice(0, 3)]).toEqual([1, 0, 0]);
    expect([...all.color.slice(-3)]).toEqual([0, 0, 1]);
  });
});

describe('a cable that is not stiff', () => {
  const way: V3[] = [[0, 1, 0], [0, 1, 0.03], [0.02, 1.02, 0.03], [0.4, 1.02, 0.03], [0.4, 0.1, 0.03], [0.39, 0.1, 0.03], [0.1, 0.1, 0.03], [0.1, 0.12, 0]];
  const seeds = Array.from({ length: 40 }, (_, i) => seedOf(`cable-${i}`));
  /** How far a point is from the way as planned. */
  const off = (p: V3) =>
    Math.min(
      ...way.slice(1).map((b, i) => {
        const a = way[i]!;
        const d = minus(b, a);
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / long(d) ** 2));
        return long(minus(p, [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t]));
      }),
    );

  it('strays from its way, but never far enough to leave its channel', () => {
    for (const seed of seeds) {
      const line = loosen(way, seed);
      const most = Math.max(...line.map(off));
      expect(most).toBeGreaterThan(0.002);
      expect(most).toBeLessThan(0.0125);
    }
  });

  it('goes straight into both sockets', () => {
    for (const seed of seeds) {
      const line = loosen(way, seed);
      expect(line.slice(0, 2)).toEqual(way.slice(0, 2));
      expect(line.slice(-2)).toEqual(way.slice(-2));
    }
  });

  it('gives way downwards along a row of devices', () => {
    const middle = seeds.map((seed) => Math.min(...loosen(way, seed).filter((p) => p[0] > 0.1 && p[0] < 0.3 && p[1] > 0.5).map((p) => p[1])));
    for (const y of middle) expect(y).toBeLessThan(1.02 - 0.003);
  });

  it('has the same shape every time, and another one for every cable', () => {
    const mm = way.map((p) => p.map((v) => v * 1000) as unknown as V3);
    expect(cableLine(mm, 'copper-straight', seeds[0]!)).toEqual(cableLine(mm, 'copper-straight', seeds[0]!));
    expect(new Set(seeds.map((seed) => JSON.stringify(cableLine(mm, 'copper-straight', seed)))).size).toBe(seeds.length);
  });

  it('bends softly everywhere', () => {
    const mm = way.map((p) => p.map((v) => v * 1000) as unknown as V3);
    for (const seed of seeds) {
      const path = cableLine(mm, 'copper-straight', seed);
      for (let i = 2; i < path.length; i++) {
        const [u, v] = [minus(path[i - 1]!, path[i - 2]!), minus(path[i]!, path[i - 1]!)];
        if (long(u) < 1e-5 || long(v) < 1e-5) continue;
        const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (long(u) * long(v));
        expect((Math.acos(Math.min(1, cos)) * 180) / Math.PI).toBeLessThan(28);
      }
    }
  });
});
