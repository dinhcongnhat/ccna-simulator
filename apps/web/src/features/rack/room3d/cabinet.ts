import * as THREE from 'three';
import type { Rack } from '@ccna-sim/contracts';
import { RACK_SIGN_MM, UNIT_HEIGHT_MM } from '@ccna-sim/lab-domain';
import type { Box } from './gpu';
import { RAIL } from './skins';
import { rackFrame } from './scene';
import { Solid } from './solid';

/** The cabinet: an open frame of black steel with a line of light down both posts and a lit sign on the roof. */

const STEEL = '#28323f';
const EDGE = '#354151';
const DARK = '#0b0f15';
const PIT = '#05070a';
/** The colours of the name, from the top of the light line to its foot. */
const LIGHT = ['#37eeff', '#0098ff'] as const;

export const SIGN = { width: 0.47, height: RACK_SIGN_MM / 1000 - 0.014, deep: 0.02 } as const;
/** The strip on the roof edge that carries the name of the rack. */
export const HEADER = { height: 0.036, inset: 0.05 } as const;

/** Racks of the same shape share their steel. */
export const shapeOf = (r: Rack) => [r.units, r.widthMm, r.depthMm, r.frameType].join('x');

/** `ultra` cuts every hole of the rails and hangs a real grille on the sides, for whoever goes near. */
export function cabinetSolid(rack: Rack, ultra = false): THREE.BufferGeometry {
  const { width: w, depth: d, height: h, floor, ceiling, railZ, open } = rackFrame(rack);
  const s = new Solid();
  const mount = ceiling - floor;
  const middle = floor + mount / 2;
  const closed = rack.frameType === 'closed-cabinet';
  const both = [-1, 1] as const;

  for (const x of both) {
    for (const z of both) {
      s.soft([0.02, h - 0.075, 0.026], [x * (w / 2 - 0.01), h / 2 - 0.008, z * (d / 2 - 0.013)], STEEL, 0.004);
      s.round(0.02, 0.024, 0.02, [x * (w / 2 - 0.05), 0.01, z * (d / 2 - 0.06)], '#59636f');
      s.round(0.008, 0.008, 0.03, [x * (w / 2 - 0.05), 0.024, z * (d / 2 - 0.06)], '#8b96a3', undefined, 10);
    }
  }
  // Roof and foot, a little rounded.
  s.soft([w, h - ceiling, d], [0, (h + ceiling) / 2, 0], EDGE, 0.006);
  s.soft([w, floor - 0.032, d], [0, (floor + 0.032) / 2, 0], EDGE, 0.006);
  for (const z of both) s.box([w * 0.62, 0.012, 0.002], [0, 0.06, z * (d / 2)], PIT);
  if (closed) {
    for (const x of both) {
      s.box([0.003, h - 0.11, d - 0.054], [x * (w / 2 - 0.0045), h / 2 + 0.006, 0], '#202a36');
      for (const f of [0.36, 0.68]) s.box([0.0016, 0.005, d - 0.07], [x * (w / 2 - 0.0026), h * f, 0], PIT);
      for (const f of [0.2, 0.52, 0.84]) s.soft([0.006, 0.05, 0.016], [x * (w / 2 - 0.002), h * f, d / 2 - 0.09], '#323d4b', 0.003);
    }
    // Nothing closes the front or the back; looking in, the far side is dark. Each sheet is seen from inside only.
    for (const z of both) {
      const ry = z > 0 ? Math.PI : 0;
      s.sheet(open * 2, mount, [0, middle, z * (d / 2 - 0.02)], '#131b27', { ry, bottom: '#090d14' });
      // The ribs of the door over there. Finer or brighter ones shimmer while the picture moves.
      for (let i = 0; i < 9; i++) s.sheet(0.024, mount - 0.09, [(i - 4) * ((open * 2 - 0.07) / 8), middle, z * (d / 2 - 0.0215)], '#1b2533', { ry, bottom: '#0e141d' });
      for (const f of [0.04, 0.5, 0.96]) s.sheet(open * 2 - 0.02, 0.03, [0, floor + mount * f, z * (d / 2 - 0.0225)], '#364557', { ry, bottom: '#263242' });
    }
  } else {
    for (const x of both) for (const y of [floor + 0.012, h * 0.5, ceiling - 0.012]) s.soft([0.014, 0.024, d - 0.05], [x * (w / 2 - 0.01), y, 0], STEEL, 0.003);
  }
  // Fingers that hold the cables beside the rails.
  const [inner, outer] = [(RAIL.inside + RAIL.width) / 1000 + 0.001, open];
  if (outer - inner > 0.012) {
    for (const x of both) {
      for (const z of both) {
        const at = x * (inner + (outer - inner) / 2);
        s.box([outer - inner, mount, 0.03], [at, middle, z * (railZ - 0.02)], DARK);
        for (let u = 0; u <= rack.units; u++) s.box([outer - inner - 0.004, 0.013, 0.006], [at, floor + (u * UNIT_HEIGHT_MM) / 1000 + (u ? (u === rack.units ? -0.007 : 0) : 0.007), z * (railZ - 0.003)], '#202833');
      }
    }
  }
  if (ultra) {
    const u = UNIT_HEIGHT_MM / 1000;
    for (const z of both) {
      for (const x of both) {
        const at = x * (RAIL.inside + RAIL.width / 2) / 1000;
        // Three square holes to a unit, each with its rim.
        for (let i = 0; i < rack.units * 3; i++) {
          const y = floor + u * (Math.floor(i / 3) + [1 / 6, 1 / 2, 5 / 6][i % 3]!);
          s.box([0.0104, 0.0014, 0.0016], [at, y + 0.0054, z * (railZ - 0.0026)], '#8b98a6').box([0.0104, 0.0014, 0.0016], [at, y - 0.0054, z * (railZ - 0.0026)], '#5b6774');
          for (const e of both) s.box([0.0014, 0.0094, 0.0016], [at + e * 0.0054, y, z * (railZ - 0.0026)], '#6f7c8a');
        }
        // Bolts of the frame, and what the cabinet rolls on.
        for (const y of [0.13, h / 2, h - 0.12]) s.round(0.0042, 0.0042, 0.003, [x * (w / 2 - 0.01), y, z * (d / 2 + 0.0012)], '#8b96a3', { rx: Math.PI / 2 }, 12);
        s.round(0.026, 0.026, 0.018, [x * (w / 2 - 0.09), 0.026, z * (d / 2 - 0.12)], '#11161d', { rz: Math.PI / 2 }, 24);
      }
    }
    // Fans in the roof under a round guard.
    for (const x of both) for (const z of both) {
      for (const r of [0.028, 0.044, 0.06]) s.add(new THREE.TorusGeometry(r, 0.0016, 6, 36), [x * w * 0.2, h + 0.003, z * d * 0.2], '#7f8b99', { rx: Math.PI / 2 });
      for (let i = 0; i < 4; i++) s.add(new THREE.BoxGeometry(0.124, 0.002, 0.003), [x * w * 0.2, h + 0.003, z * d * 0.2], '#5b6774', { ry: (i * Math.PI) / 4 });
    }
    if (closed) for (const x of both) for (let i = 0; i < 64; i++) s.box([0.003, 0.0045, d - 0.16], [x * (w / 2 - 0.0012), 0.16 + (i * (h - 0.32)) / 63, 0], '#161e29');
  }
  // The sign: a black bar on two feet, front and rear.
  for (const z of both) {
    s.soft([SIGN.width, SIGN.height, SIGN.deep], [0, h + 0.012 + SIGN.height / 2, z * (d / 2 - SIGN.deep / 2 - 0.004)], '#060a11', 0.006);
    for (const x of both) s.box([0.03, 0.014, 0.012], [x * SIGN.width * 0.36, h + 0.006, z * (d / 2 - SIGN.deep / 2 - 0.004)], EDGE);
  }
  return s.build();
}

/** The four rails of a cabinet with the picture of `paintRails` on them. That picture has `most` units. */
export function railSheets(rack: Rack, most: number): THREE.BufferGeometry {
  const { railZ, floor, ceiling } = rackFrame(rack);
  const position: number[] = [];
  const uv: number[] = [];
  const normal: number[] = [];
  const top = rack.units / most;
  for (const back of [1, -1]) {
    for (const side of [0, 1]) {
      // Seen from the front, the left rail stands at minus x. The rear pair is the same, turned around.
      const [a, b] = side ? [RAIL.inside, RAIL.inside + RAIL.width] : [-RAIL.inside - RAIL.width, -RAIL.inside];
      const [x0, x1] = [(a / 1000) * back, (b / 1000) * back];
      const [u0, u1] = [side / 2, (side + 1) / 2];
      const z = back * (railZ - 0.0032);
      const [p, q, r, s] = [[x0, floor, z], [x1, floor, z], [x1, ceiling, z], [x0, ceiling, z]] as const;
      position.push(...p, ...q, ...r, ...p, ...r, ...s);
      uv.push(u0, 0, u1, 0, u1, top, u0, 0, u1, top, u0, top);
      for (let i = 0; i < 6; i++) normal.push(0, 0, back);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

const mix = (k: number, strength: number) => {
  const c = new THREE.Color(LIGHT[0]).lerp(new THREE.Color(LIGHT[1]), k).multiplyScalar(strength);
  return `#${c.getHexString()}`;
};

/** The lines of light on the posts, brighter on the rack that is looked at. */
export function lightLines(rack: Rack, bright: boolean): Box[] {
  const { width: w, depth: d, height: h } = rackFrame(rack);
  const [from, to] = [0.1, h - 0.068];
  const pieces = 14;
  const out: Box[] = [];
  for (const z of [-1, 1]) {
    for (const x of [-1, 1]) {
      for (let i = 0; i < pieces; i++) out.push([x * (w / 2 - 0.01), to - ((i + 0.5) * (to - from)) / pieces, z * (d / 2 + 0.0006), 0.0038, (to - from) / pieces + 0.0004, 0.002, mix(i / (pieces - 1), bright ? 1 : 0.42)]);
    }
  }
  return out;
}

/** The shine around the lines and the sign, on the side that is looked at (1 is the front). */
export function shines(rack: Rack, bright: boolean, z: 1 | -1): Box[] {
  const { width: w, depth: d, height: h } = rackFrame(rack);
  const k = bright ? 1 : 0.45;
  const turn = z < 0 ? Math.PI : 0;
  const out = [-1, 1].map((x): Box => [x * (w / 2 - 0.01), h * 0.5, z * (d / 2 + 0.003), 0.1, h * 1.12, 1, mix(0.5, 0.36 * k), turn]);
  out.push([0, h + 0.05, z * (d / 2 - 0.03), 0.95, 0.34, 1, mix(0.4, 0.34 * k), turn]);
  // On the floor in front.
  out.push([0, 0.002, z * (d / 2 + 0.26), 1.5, 1.05, 1, mix(0.6, 0.26 * k), -Math.PI / 2]);
  return out;
}
