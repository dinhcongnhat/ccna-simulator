import type * as THREE from 'three';
import type { ProjectedDevice } from '@ccna-sim/contracts';
import type { Lamp } from './gpu';
import type { Bounds, Placed } from './scene';
import { HEAD } from './pole';
import { Solid } from './solid';

/**
 * What stands on the desk: computers, phones, printers and so on, original generic shapes.
 * Measures are metres around the point the device stands on, 43 mm above the desk, and the
 * sockets are where the device profile says.
 */
export interface Model {
  solid: THREE.BufferGeometry;
  /** What turns by itself: the head of a camera, around its joint. */
  head?: THREE.BufferGeometry;
  /** For the pointer. */
  bounds: Bounds;
  /** The lit part of a computer: opens it. The turn is around the x axis. */
  screen?: Bounds & { tilt: number };
  /** Lamps that show whether it is on. */
  lamps: readonly Lamp[];
}

const FLOOR = -0.043;
const BLACK = '#171d27';
const GREY = '#364251';
const METAL = '#98a5b4';
const WHITE = '#eef2f6';

/** Rows of keys, a little smaller than their places. */
function keys(s: Solid, x: number, y: number, z: number, w: number, d: number, rows: number, columns: number, color: string) {
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const space = r === rows - 1 && c > 2 && c < columns - 3;
      if (space && c !== 3) continue;
      const wide = space ? columns - 6 : 1;
      s.box([(w / columns) * wide - 0.0022, 0.003, d / rows - 0.0022], [x - w / 2 + (w / columns) * (c + wide / 2), y, z - d / 2 + (d / rows) * (r + 0.5)], color);
    }
  }
}

function pc(): Model {
  const s = new Solid();
  const [mx, mz] = [-0.062, -0.02];
  // Screen on a slim foot.
  s.soft([0.258, 0.158, 0.012], [mx, 0.102, mz], BLACK, 0.004);
  s.soft([0.17, 0.09, 0.014], [mx, 0.1, mz - 0.01], GREY, 0.006);
  s.soft([0.026, 0.092, 0.01], [mx, 0.016, mz - 0.017], METAL, 0.003);
  s.soft([0.112, 0.006, 0.074], [mx, FLOOR + 0.003, mz], METAL, 0.003);
  // Keyboard and mouse.
  s.soft([0.17, 0.007, 0.06], [mx - 0.012, FLOOR + 0.0035, 0.088], GREY, 0.003);
  keys(s, mx - 0.012, FLOOR + 0.0082, 0.088, 0.162, 0.052, 4, 14, '#5b6878');
  s.soft([0.022, 0.011, 0.036], [0.034, FLOOR + 0.0055, 0.09], GREY, 0.0055);
  // Tower with an air inlet, and the plate its sockets are in.
  s.soft([0.078, 0.165, 0.186], [0.095, FLOOR + 0.0855, -0.024], '#2c3644', 0.005);
  s.soft([0.068, 0.092, 0.003], [0.095, FLOOR + 0.113, 0.0695], '#0c1016', 0.0014);
  for (let i = 0; i < 9; i++) s.box([0.056, 0.0022, 0.0012], [0.095, FLOOR + 0.079 + i * 0.0085, 0.0715], '#4a5767');
  s.soft([0.068, 0.032, 0.003], [0.095, -0.024, 0.0695], '#4a5767', 0.0014);
  return {
    solid: s.build(),
    bounds: { middle: [-0.03, 0.068, 0], size: [0.33, 0.225, 0.236] },
    screen: { middle: [mx, 0.1035, mz + 0.0068], size: [0.246, 0.143, 0.002], tilt: 0 },
    lamps: [[0.125, FLOOR + 0.153, 0.0715, '#4fd8ff', 0.008]],
  };
}

function laptop(): Model {
  const s = new Solid();
  s.soft([0.288, 0.012, 0.194], [0, FLOOR + 0.006, -0.026], '#c3ccd6', 0.005);
  s.box([0.262, 0.0006, 0.084], [0, FLOOR + 0.0121, -0.058], '#8b96a3');
  keys(s, 0, FLOOR + 0.0132, -0.058, 0.258, 0.08, 5, 14, '#20272f');
  s.soft([0.082, 0.0008, 0.05], [0, FLOOR + 0.0122, 0.034], '#a7b2bf', 0.0004);
  const tilt = -0.24;
  s.soft([0.288, 0.186, 0.007], [0, 0.056, -0.144], '#c3ccd6', 0.004, { rx: tilt });
  s.soft([0.28, 0.178, 0.002], [0, 0.0567, -0.1403], BLACK, 0.001, { rx: tilt });
  // The dock in front of it holds its sockets.
  s.soft([0.222, 0.027, 0.022], [0, FLOOR + 0.0145, 0.0895], '#39444f', 0.004);
  return {
    solid: s.build(),
    bounds: { middle: [0, 0.05, -0.03], size: [0.29, 0.19, 0.27] },
    screen: { middle: [0, 0.0574, -0.1386], size: [0.262, 0.16, 0.002], tilt },
    lamps: [[0.052, FLOOR + 0.02, 0.1015, '#4fd8ff', 0.007]],
  };
}

function printer(): Model {
  const s = new Solid();
  s.soft([0.26, 0.1, 0.22], [0, FLOOR + 0.05, 0], WHITE, 0.012);
  s.soft([0.264, 0.03, 0.224], [0, FLOOR + 0.112, 0], '#d5dde6', 0.01);
  s.soft([0.2, 0.006, 0.12], [0, FLOOR + 0.128, 0.018], BLACK, 0.003);
  s.box([0.17, 0.0016, 0.1], [0, FLOOR + 0.1335, 0.022], '#ffffff', { rx: 0.06 });
  s.soft([0.17, 0.09, 0.005], [0, FLOOR + 0.165, -0.085], '#c5ced8', 0.002, { rx: -0.35 });
  s.box([0.15, 0.084, 0.002], [0, FLOOR + 0.168, -0.0805], '#ffffff', { rx: -0.35 });
  s.soft([0.21, 0.026, 0.003], [-0.005, FLOOR + 0.022, 0.11], '#c5ced8', 0.001);
  s.box([0.06, 0.004, 0.004], [-0.005, FLOOR + 0.026, 0.112], '#8b96a3');
  return { solid: s.build(), bounds: { middle: [0, 0.03, 0], size: [0.27, 0.19, 0.24] }, lamps: [[0.106, FLOOR + 0.112, 0.114, '#5dff9a', 0.012], [0.09, FLOOR + 0.112, 0.114, '#4fd8ff', 0.009]] };
}

function scanner(): Model {
  const s = new Solid();
  s.soft([0.27, 0.05, 0.24], [0, FLOOR + 0.025, 0], GREY, 0.01);
  s.soft([0.232, 0.002, 0.19], [0, FLOOR + 0.0515, 0], '#9fd6e2', 0.001);
  s.soft([0.268, 0.014, 0.23], [0, FLOOR + 0.112, -0.058], WHITE, 0.006, { rx: -0.62 });
  s.soft([0.09, 0.006, 0.02], [0.07, FLOOR + 0.05, 0.108], BLACK, 0.002);
  return { solid: s.build(), bounds: { middle: [0, 0.03, 0], size: [0.28, 0.17, 0.25] }, lamps: [[0.1, FLOOR + 0.055, 0.11, '#5dff9a', 0.012]] };
}

/** On its pole: the box with its sockets, and an arm. The head is a piece of its own, for it turns. */
function camera(): Model {
  const s = new Solid();
  const [px, py, pz] = HEAD;
  s.soft([0.086, 0.056, 0.026], [0.0125, -0.03, 0.0122], WHITE, 0.006);
  s.soft([0.074, 0.04, 0.002], [0.0125, -0.0305, 0.0252], '#d5dde6', 0.001);
  for (const x of [-0.026, 0.051]) s.round(0.0021, 0.0021, 0.0016, [x, -0.0075, 0.0255], METAL, { rx: Math.PI / 2 }, 12);
  // Clamps around the tube.
  for (const y of [-0.05, -0.012, 0.05]) s.round(0.0252, 0.0252, 0.009, [0, y, pz], '#8b96a3', undefined, 40);
  s.soft([0.02, 0.03, 0.012], [0, 0.046, 0.004], WHITE, 0.003);
  // The arm, and the joint the head hangs from.
  s.round(0.0092, 0.0092, -px, [px / 2, 0.05, pz], WHITE, { rz: Math.PI / 2 }, 28);
  s.round(0.0135, 0.0135, 0.022, [px, 0.05, pz], '#d5dde6', undefined, 32);
  s.round(0.0085, 0.0085, 0.05 - py - 0.02, [px, (0.05 + py) / 2 + 0.008, pz], METAL, undefined, 24);
  // The lead from the box into the head.
  s.round(0.0024, 0.0024, 0.036, [-0.032, 0.012, 0.004], BLACK, { rz: 0.75 }, 12);
  return { solid: s.build(), head: cameraHead(), bounds: { middle: [-0.036, 0.004, 0.006], size: [0.2, 0.13, 0.17] }, lamps: [[0.043, -0.0115, 0.0268, '#5dff9a', 0.009]] };
}

/** The part that turns, around the joint; its glass looks along z. */
function cameraHead(): THREE.BufferGeometry {
  const s = new Solid();
  const flat = { rx: Math.PI / 2 };
  s.soft([0.02, 0.012, 0.034], [0, 0.0285, -0.004], '#d5dde6', 0.004);
  s.round(0.0255, 0.0255, 0.098, [0, 0, 0.006], WHITE, flat, 48);
  s.round(0.0255, 0.018, 0.016, [0, 0, -0.051], '#d5dde6', flat, 48);
  s.round(0.0272, 0.0272, 0.012, [0, 0, 0.05], '#c5ced8', flat, 48);
  s.round(0.0235, 0.0235, 0.003, [0, 0, 0.0565], BLACK, flat, 48);
  s.round(0.0115, 0.0135, 0.007, [0, 0, 0.059], '#0a0e14', flat, 40);
  s.round(0.0085, 0.0095, 0.003, [0, 0, 0.0632], '#28508c', flat, 36);
  s.round(0.0035, 0.004, 0.0012, [-0.0025, 0.003, 0.0648], '#8fc2ff', flat, 20);
  // The ring of lamps for the dark.
  for (let i = 0; i < 10; i++) s.round(0.0021, 0.0021, 0.0016, [Math.cos((i * Math.PI) / 5) * 0.0186, Math.sin((i * Math.PI) / 5) * 0.0186, 0.0586], '#7a2733', flat, 10);
  // A roof against sun and rain.
  s.soft([0.058, 0.0028, 0.126], [0, 0.0292, 0.013], WHITE, 0.0014);
  for (const x of [-1, 1]) s.soft([0.0028, 0.013, 0.126], [x * 0.0288, 0.0235, 0.013], WHITE, 0.0014);
  return s.build();
}

function phone(): Model {
  const s = new Solid();
  const tilt = -0.5;
  s.soft([0.186, 0.15, 0.02], [0, 0.012, 0], '#1c232d', 0.008, { rx: tilt });
  s.soft([0.15, 0.09, 0.012], [0, -0.004, -0.04], GREY, 0.004, { rx: 0.7 });
  s.soft([0.04, 0.148, 0.02], [-0.064, 0.022, 0.018], BLACK, 0.01, { rx: tilt });
  for (const y of [-0.052, 0.052]) s.soft([0.044, 0.036, 0.026], [-0.064, 0.02 + y * Math.cos(tilt), 0.0185 + y * Math.sin(tilt)], BLACK, 0.01, { rx: tilt });
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const y = -0.012 - r * 0.0145;
    s.soft([0.017, 0.0095, 0.004], [0.012 + c * 0.0225, 0.012 + y * Math.cos(tilt) + 0.0055, y * Math.sin(tilt) + 0.0095], '#59677a', 0.0015, { rx: tilt });
  }
  s.soft([0.1, 0.058, 0.004], [0.032, 0.0505, -0.0125], '#05080d', 0.002, { rx: tilt });
  s.soft([0.036, 0.026, 0.05], [0, -0.03, 0.037], '#1c232d', 0.003);
  return { solid: s.build(), bounds: { middle: [0, 0.02, 0], size: [0.19, 0.16, 0.15] }, lamps: [[0.083, 0.083, -0.022, '#5dff9a', 0.012]] };
}

function ap(): Model {
  const s = new Solid();
  // On a short stand, as it would hang from a ceiling.
  s.round(0.05, 0.064, 0.03, [0, FLOOR + 0.015, 0], '#c5ced8', undefined, 40);
  s.round(0.088, 0.104, 0.022, [0, 0.003, 0], WHITE, undefined, 48);
  s.round(0.104, 0.1, 0.007, [0, -0.0115, 0], '#c5ced8', undefined, 48);
  s.round(0.03, 0.03, 0.002, [0, 0.0148, 0], '#dde4ec', undefined, 36);
  s.soft([0.036, 0.024, 0.03], [0, -0.001, 0.0905], '#c5ced8', 0.003);
  return { solid: s.build(), bounds: { middle: [0, -0.01, 0], size: [0.22, 0.07, 0.22] }, lamps: [[0, 0.019, 0.012, '#4fd8ff', 0.034]] };
}

const makers: Record<string, () => Model> = { pc, laptop, printer, scanner, camera, voip: phone, ap };

export const modelName = (d: ProjectedDevice): string => (d.profileId === 'generic-network-scanner' ? 'scanner' : d.category in makers ? d.category : 'pc');

/** Each model is made once, when the first of its kind is on the desk. */
export class Models {
  private readonly made = new Map<string, Model>();
  of(place: Placed): Model {
    const name = modelName(place.device);
    let model = this.made.get(name);
    if (!model) this.made.set(name, (model = makers[name]!()));
    return model;
  }
  dispose(): void {
    for (const m of this.made.values()) [m.solid, m.head].forEach((g) => g?.dispose());
    this.made.clear();
  }
}
