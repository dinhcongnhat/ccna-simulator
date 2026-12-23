import * as THREE from 'three';
import { GEAR_WIDTH } from './scene';
import { SKIN } from './skins';

/**
 * The metal case of rack gear: a front plate with ears and a body behind it. Real width, but one
 * metre high and deep, so one shape serves every device. The picture on it is made by `paintSkin`.
 */
export function gearCase(): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const [ear, body, lip] = [GEAR_WIDTH / 2, 0.22, 0.5 - 0.0078];
  type P = [number, number, number];
  const quad = (a: P, b: P, c: P, d: P, n: P, place: (p: P) => [number, number]) => {
    for (const p of [a, b, c, a, c, d]) {
      position.push(...p);
      normal.push(...n);
      uv.push(...place(p));
    }
  };
  const front = ([x, y]: P): [number, number] => [(x + ear) / (2 * ear), 1 - (0.5 - y) * SKIN.front];
  const rear = ([x, y]: P): [number, number] => [(ear - x) / (2 * ear), (y + 0.5) * SKIN.front];
  const plain = (): [number, number] => [0.5, 0.5];
  quad([-ear, -0.5, 0.5], [ear, -0.5, 0.5], [ear, 0.5, 0.5], [-ear, 0.5, 0.5], [0, 0, 1], front);
  quad([body, -0.5, -0.5], [-body, -0.5, -0.5], [-body, 0.5, -0.5], [body, 0.5, -0.5], [0, 0, -1], rear);
  for (const s of [-1, 1] as const) {
    const side = (x: number, z0: number, z1: number) => (s > 0 ? quad([x, -0.5, z1], [x, -0.5, z0], [x, 0.5, z0], [x, 0.5, z1], [1, 0, 0], plain) : quad([-x, -0.5, z0], [-x, -0.5, z1], [-x, 0.5, z1], [-x, 0.5, z0], [-1, 0, 0], plain));
    side(ear, lip, 0.5);
    side(body, -0.5, lip);
    const cap = (x: number, z0: number, z1: number) => (s > 0 ? quad([-x, 0.5, z1], [x, 0.5, z1], [x, 0.5, z0], [-x, 0.5, z0], [0, 1, 0], plain) : quad([-x, -0.5, z0], [x, -0.5, z0], [x, -0.5, z1], [-x, -0.5, z1], [0, -1, 0], plain));
    cap(ear, lip, 0.5);
    cap(body, -0.5, lip);
    // The back of the ears.
    const [x0, x1] = s > 0 ? [body, ear] : [-ear, -body];
    quad([x1, -0.5, lip], [x0, -0.5, lip], [x0, 0.5, lip], [x1, 0.5, lip], [0, 0, -1], plain);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
