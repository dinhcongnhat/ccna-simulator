import type * as THREE from 'three';
import { CAMERA_LENS_DEG } from '@ccna-sim/engine';
import { POLE, type Pole } from '@ccna-sim/lab-domain';
import { Solid } from './solid';
import type { Bounds, Placed } from './scene';
import { toRoom } from './scene';
import type { V3 } from './wire';

/** The poles that carry the cameras, and where each camera looks from. Measures in metres. */

const m = (mm: number) => mm / 1000;
const TUBE = '#c3ccd6';
const DARK = '#38434f';
const FOOT = '#2a333e';

export const poleFoot = (pole: Pole): V3 => [m(pole.xMm), 0, m(pole.zMm)];

/** What a pole takes of the room. */
export function poleSpan(pole: Pole): { left: number; right: number; back: number; front: number } {
  const [half, x, z] = [m(POLE.baseMm) / 2, m(pole.xMm), m(pole.zMm)];
  return { left: x - half - 0.12, right: x + half, back: z - half, front: z + half };
}
/** The middle of a place on a pole, from the top down. */
export const polePlace = (pole: Pole, place: number): V3 => [m(pole.xMm), m(POLE.topMm - Math.min(POLE.perPole - 1, place) * POLE.stepMm), m(pole.zMm + POLE.radiusMm)];
/** The pole that somebody who looks along this ray means, and how high on it. */
export function poleUnder(posts: readonly Pole[], from: V3, to: V3): { pole: string; place: number } | undefined {
  let best: { pole: string; place: number; off: number } | undefined;
  for (const pole of posts) {
    const far = (m(pole.zMm) - from[2]) / to[2];
    if (!(far > 0)) continue;
    const y = from[1] + to[1] * far;
    const off = Math.abs(from[0] + to[0] * far - m(pole.xMm));
    if (y < 0.5 || off > 0.5 || (best && best.off <= off)) continue;
    const level = Math.max(0, Math.min(POLE.perPole - 1, Math.round((m(POLE.topMm) - y) / m(POLE.stepMm))));
    best = { pole: pole.id, place: Math.min(pole.items.length, level), off };
  }
  return best && { pole: best.pole, place: best.place };
}
/** What of it the pointer can take. A little wider than it is, for it is thin. */
export const poleBoxes = (pole: Pole): Bounds[] => [
  { middle: [m(pole.xMm), m(POLE.heightMm) / 2, m(pole.zMm)], size: [m(POLE.radiusMm) * 2 + 0.03, m(POLE.heightMm), m(POLE.radiusMm) * 2] },
  { middle: [m(pole.xMm), 0.02, m(pole.zMm)], size: [m(POLE.baseMm), 0.04, m(POLE.baseMm)] },
];

/** One pole: a plate bolted to the floor, a tube with a cap, and clips for the cables down its side. */
export function poleSolid(): THREE.BufferGeometry {
  const s = new Solid();
  const [r, high, base] = [m(POLE.radiusMm), m(POLE.heightMm), m(POLE.baseMm)];
  s.soft([base, 0.012, base], [0, 0.006, 0], FOOT, 0.005);
  s.round(r + 0.012, r + 0.03, 0.05, [0, 0.036, 0], DARK, undefined, 40);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      s.round(0.0105, 0.0105, 0.009, [x * (base / 2 - 0.035), 0.0165, z * (base / 2 - 0.035)], TUBE, undefined, 6);
      s.round(0.016, 0.016, 0.002, [x * (base / 2 - 0.035), 0.013, z * (base / 2 - 0.035)], '#8b96a3', undefined, 24);
    }
    // Ribs that hold the tube upright.
    s.box([0.05, 0.05, 0.006], [x * (r + 0.026), 0.034, 0], DARK);
    s.box([0.006, 0.05, 0.05], [0, 0.034, x * (r + 0.026)], DARK);
  }
  s.round(r, r, high - 0.03, [0, high / 2, 0], TUBE, undefined, 48);
  s.round(r * 0.55, r + 0.003, 0.014, [0, high - 0.008, 0], DARK, undefined, 48);
  s.round(r + 0.003, r + 0.003, 0.012, [0, high - 0.021, 0], DARK, undefined, 48);
  // The door over the wiring, near the foot.
  s.soft([0.044, 0.15, 0.006], [0, 0.34, r - 0.0005], DARK, 0.003);
  s.round(0.0035, 0.0035, 0.003, [0, 0.395, r + 0.0035], TUBE, { rx: Math.PI / 2 }, 12);
  // Straps around tube and cables.
  for (let y = 0.24; y < m(POLE.topMm) - 0.2; y += 0.27) s.round(r + 0.0022, r + 0.0022, 0.013, [0, y, 0], '#161c24', undefined, 40).soft([0.022, 0.012, 0.036], [r + 0.0075, y, 0], '#161c24', 0.004);
  return s.build();
}

/** Where the head of a camera turns, in its own measures. */
export const HEAD: V3 = [-0.102, 0.006, -0.0225];
/** From there to the glass. */
const LENS = 0.074;
const rad = (deg: number) => (deg * Math.PI) / 180;

export interface Aim {
  pan: number;
  tilt: number;
  zoom: number;
}
/** The turn of the head around the upright axis: at 0 it looks into the room, away from the viewer. */
export const headYaw = (place: Pick<Placed, 'yaw'>, aim: Aim) => place.yaw + Math.PI - rad(aim.pan);

/** Where a camera sees from, which way, and how much. */
export function sightOf(place: Pick<Placed, 'at' | 'yaw' | 'scale'>, aim: Aim): { eye: V3; to: V3; fov: number } {
  const [yaw, tilt] = [headYaw(place, aim), rad(aim.tilt)];
  const to: V3 = [Math.sin(yaw) * Math.cos(tilt), -Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)];
  const pivot = toRoom(place, HEAD);
  return { eye: pivot.map((v, i) => v + to[i]! * LENS * place.scale) as unknown as V3, to, fov: (2 * Math.atan(Math.tan(rad(CAMERA_LENS_DEG) / 2) / aim.zoom) * 180) / Math.PI };
}

/** How far a camera has to turn to look from one spot of the floor (mm) to another. At 0 it looks away from the viewer, and to the right it is more. */
export const panTo = (from: readonly [number, number], to: readonly [number, number]) => Math.round((Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI);
