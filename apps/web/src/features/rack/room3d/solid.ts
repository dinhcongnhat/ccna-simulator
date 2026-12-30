import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rgb } from './gpu';
import type { V3 } from './wire';

/** One rounded box, taken apart: every other one is the same net with another size, which is much quicker to stretch than to build. */
let net: { normal: Float32Array; side: Float32Array; uv: Float32Array } | undefined;
export function roundedBox([w, h, d]: V3, wanted: number): THREE.BufferGeometry {
  if (!net) {
    const g = new RoundedBoxGeometry(2, 2, 2, 3, 0.5);
    const [position, normal, uv] = ['position', 'normal', 'uv'].map((k) => g.getAttribute(k).array as Float32Array);
    // Which corner a point belongs to: what is left of it once the rounding is taken off.
    net = { normal: normal!.slice(), side: position!.map((v, i) => Math.sign(v - normal![i]! * 0.5)), uv: uv!.slice() };
    g.dispose();
  }
  const radius = Math.min(wanted, w / 2.01, h / 2.01, d / 2.01);
  const half = [w / 2 - radius, h / 2 - radius, d / 2 - radius];
  const { normal, side } = net;
  const position = new Float32Array(normal.length);
  for (let i = 0; i < position.length; i++) position[i] = side[i]! * half[i % 3]! + normal[i]! * radius;
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.BufferAttribute(position, 3))
    .setAttribute('normal', new THREE.BufferAttribute(normal.slice(), 3))
    .setAttribute('uv', new THREE.BufferAttribute(net.uv.slice(), 2));
}

/** Builds one solid out of many coloured pieces, so a whole cabinet or computer is drawn in one call. */
export class Solid {
  private readonly pieces: THREE.BufferGeometry[] = [];

  /** Adds any shape: turned around x and z, then moved. */
  add(shape: THREE.BufferGeometry, at: V3, color: string, { rx = 0, ry = 0, rz = 0 } = {}): this {
    const g = shape.index ? shape.toNonIndexed() : shape;
    if (g !== shape) shape.dispose();
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(at[0], at[1], at[2]));
    const n = g.getAttribute('position').count;
    const paint = new Float32Array(n * 3);
    const c = rgb(color);
    for (let i = 0; i < n; i++) paint.set(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(paint, 3));
    this.pieces.push(g);
    return this;
  }
  box(size: V3, at: V3, color: string, turn?: { rx?: number; ry?: number; rz?: number }): this {
    return this.add(new THREE.BoxGeometry(...size), at, color, turn);
  }
  /** A box with soft edges, which catch the light. */
  soft(size: V3, at: V3, color: string, radius = 0.004, turn?: { rx?: number; ry?: number; rz?: number }): this {
    return this.add(roundedBox(size, radius), at, color, turn);
  }
  /** A cylinder or a cone, standing up unless turned. */
  round(top: number, bottom: number, height: number, at: V3, color: string, turn?: { rx?: number; rz?: number }, sides = 28): this {
    return this.add(new THREE.CylinderGeometry(top, bottom, height, sides), at, color, turn);
  }
  /** A flat sheet seen from one side only, darker at the bottom when two colours are given. */
  sheet(w: number, h: number, at: V3, color: string, { ry = 0, rx = 0, bottom = color } = {}): this {
    this.add(new THREE.PlaneGeometry(w, h), at, color, { ry, rx });
    if (bottom !== color) {
      const g = this.pieces.at(-1)!;
      const p = g.getAttribute('position');
      const paint = g.getAttribute('color');
      const middle = at[1];
      for (let i = 0; i < p.count; i++) if (p.getY(i) < middle) paint.setXYZ(i, ...(rgb(bottom) as [number, number, number]));
    }
    return this;
  }
  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.pieces, false);
    this.pieces.forEach((p) => p.dispose());
    this.pieces.length = 0;
    return g ?? new THREE.BufferGeometry();
  }
}
