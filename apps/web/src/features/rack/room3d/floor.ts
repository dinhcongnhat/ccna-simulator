import type { Stand } from '@ccna-sim/contracts';
import type { Footprint } from '@ccna-sim/lab-domain';
import type { Ray } from './pick';

/** Desks and poles are put down on a grid this fine, so it is easy to line them up. */
export const GRID_MM = 50;
const snap = (mm: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, mm)) / GRID_MM) * GRID_MM;

/** The spot on the floor that a ray points at. Over the edge of the floor it stays at the wall, or at the line nearest to the viewer. */
export function floorUnder(ray: Ray, limits: Footprint): Stand['at'] {
  const [back, front] = [limits.back / 1000, limits.front / 1000];
  const down = ray.to[1] < -1e-4 ? -ray.from[1] / ray.to[1] : Infinity;
  let z = ray.from[2] + ray.to[2] * down;
  let far = down;
  if (!Number.isFinite(z) || z < back || z > front) {
    z = ray.to[2] < 0 ? (z > front ? front : back) : z < back ? back : front;
    far = Math.abs(ray.to[2]) > 1e-4 ? (z - ray.from[2]) / ray.to[2] : 0;
  }
  return [snap((ray.from[0] + ray.to[0] * far) * 1000, limits.left, limits.right), snap(z * 1000, limits.back, limits.front)];
}
/** The same grid and the same limits for a spot that is given in numbers. */
export const onFloor = ([x, z]: Stand['at'], limits: Footprint): Stand['at'] => [snap(x, limits.left, limits.right), snap(z, limits.back, limits.front)];
