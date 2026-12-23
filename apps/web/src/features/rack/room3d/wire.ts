/** Cables as geometry: corners made round, then a tube around the line. Plain numbers, so it can be tested without a screen. */

export type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a: V3, d: V3, k: number): [number, number, number] => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): [number, number, number] => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** The path with every corner bent, at most `radius` wide, in short pieces. Both ends stay where they are. */
export function roundPath(corners: readonly V3[], radius: number, steps = 5): V3[] {
  if (corners.length < 3) return [...corners];
  const out: V3[] = [corners[0]!];
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, p, b] = [corners[i - 1]!, corners[i]!, corners[i + 1]!];
    const [back, on] = [sub(a, p), sub(b, p)];
    const [far, near] = [Math.hypot(...back), Math.hypot(...on)];
    if (far < 1e-6 || near < 1e-6) continue;
    const cut = Math.min(radius, far / 2, near / 2);
    const [from, to] = [along(p, unit(back), cut), along(p, unit(on), cut)];
    if (dot(unit(back), unit(on)) < -0.9995) continue; // straight on
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [u, v, w] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      out.push([from[0] * u + p[0] * v + to[0] * w, from[1] * u + p[1] * v + to[1] * w, from[2] * u + p[2] * v + to[2] * w]);
    }
  }
  out.push(corners.at(-1)!);
  return out;
}

export interface Tube {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
}

/** A round tube along a path. The ring of points never twists, whatever way the path turns. */
export function tubeOf(path: readonly V3[], radius: number, sides = 7): Tube {
  const line = path.filter((p, i) => i === 0 || Math.hypot(...sub(p, path[i - 1]!)) > 1e-7);
  const n = line.length;
  if (n < 2) return { position: new Float32Array(), normal: new Float32Array(), index: new Uint32Array() };
  const position = new Float32Array(n * sides * 3);
  const normal = new Float32Array(n * sides * 3);
  const index = new Uint32Array((n - 1) * sides * 6);
  let up: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const before = unit(sub(line[Math.max(1, i)]!, line[Math.max(1, i) - 1]!));
    const after = unit(sub(line[Math.min(n - 1, i + 1)]!, line[Math.min(n - 1, i + 1) - 1]!));
    let tangent = unit([before[0] + after[0], before[1] + after[1], before[2] + after[2]]);
    if (Math.hypot(...tangent) < 0.5) tangent = after;
    // What is left of the last direction when the part along the path is taken away.
    let side = along(up, tangent, -dot(up, tangent));
    if (Math.hypot(...side) < 1e-4) side = cross(tangent, Math.abs(tangent[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    up = unit(side);
    const across = cross(tangent, up);
    for (let k = 0; k < sides; k++) {
      const angle = (k / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const at = (i * sides + k) * 3;
      for (let x = 0; x < 3; x++) {
        const out = up[x]! * c + across[x]! * s;
        normal[at + x] = out;
        position[at + x] = line[i]![x]! + out * radius;
      }
    }
  }
  for (let i = 0, at = 0; i < n - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const [a, b] = [i * sides + k, i * sides + ((k + 1) % sides)];
      index.set([a, b, a + sides, b, b + sides, a + sides], at);
      at += 6;
    }
  }
  return { position, normal, index };
}

/** Many tubes as one, each in its colour (red, green and blue from 0 to 1). */
export function joinTubes(items: readonly { tube: Tube; color: V3 }[]): Tube & { color: Float32Array } {
  const points = items.reduce((sum, x) => sum + x.tube.position.length, 0);
  const corners = items.reduce((sum, x) => sum + x.tube.index.length, 0);
  const out = { position: new Float32Array(points), normal: new Float32Array(points), color: new Float32Array(points), index: new Uint32Array(corners) };
  let [p, c] = [0, 0];
  for (const { tube, color } of items) {
    out.position.set(tube.position, p);
    out.normal.set(tube.normal, p);
    for (let i = 0; i < tube.position.length; i += 3) out.color.set(color, p + i);
    const first = p / 3;
    for (let i = 0; i < tube.index.length; i++) out.index[c + i] = tube.index[i]! + first;
    p += tube.position.length;
    c += tube.index.length;
  }
  return out;
}

/** Millimetres of the lab to metres of the picture. */
export const toMetres = (path: readonly V3[]): V3[] => path.map(([x, y, z]) => [x / 1000, y / 1000, z / 1000]);

/** Thickness of a cable in metres. */
export function cableRadius(media: string): number {
  return media === 'power' ? 0.0046 : media === 'sfp-dac' ? 0.0034 : media.startsWith('fiber') ? 0.0019 : media === 'console' ? 0.0026 : 0.003;
}
/** How tight a cable may bend: glass least of all. */
export const bendRadius = (media: string) => (media === 'power' ? 0.03 : media.startsWith('fiber') ? 0.024 : 0.02);
