import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rgb } from './gpu';
import type { V3 } from './wire';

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
    return this.add(new RoundedBoxGeometry(...size, 3, Math.min(radius, ...size.map((s) => s / 2.01))), at, color, turn);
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
