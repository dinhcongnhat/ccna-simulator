import * as THREE from 'three';
import type { CableSegment, PhysicalTopology, Rack } from '@ccna-sim/contracts';
import { BENCH, DESK_TRAY, ladderHeightMm, rackTotalHeightMm, type BenchLayout } from '@ccna-sim/lab-domain';
import type { Box } from './gpu';
import { Solid } from './solid';

/** The desk with its shelves, and what carries the cables between it and the racks. Measures in metres. */

const m = (mm: number) => mm / 1000;
const STEEL = '#222b36';
const LIGHTER = '#3b4756';

export const deskSpan = (layout: BenchLayout) => ({ left: m(layout.leftMm), right: m(layout.leftMm + layout.columns * BENCH.pitchMm), back: m(layout.zMm - BENCH.backMm), front: m(layout.zMm + BENCH.frontMm) });

/** The middle of the board at a place on the desk, and which place a point of the room belongs to. */
export function deskPlace(layout: BenchLayout, index: number): [x: number, y: number, z: number] {
  const [column, tier] = [index % layout.columns, Math.min(layout.tiers - 1, Math.floor(index / layout.columns))];
  return [m(layout.leftMm + BENCH.pitchMm * (column + 0.5)), m(BENCH.surfaceMm + tier * BENCH.tierMm), m(layout.zMm + (BENCH.frontMm - BENCH.backMm) / 2)];
}
export function deskPlaceAt(layout: BenchLayout, x: number, y: number): number | undefined {
  const { left, right } = deskSpan(layout);
  if (x < left - 0.2 || x > right + 0.2 || y < 0) return undefined;
  const column = Math.max(0, Math.min(layout.columns - 1, Math.floor((x - left) / m(BENCH.pitchMm))));
  const tier = Math.max(0, Math.min(layout.tiers - 1, Math.floor((y - m(BENCH.surfaceMm) + 0.05) / m(BENCH.tierMm))));
  return Math.min(layout.slots.size, tier * layout.columns + column);
}

/** Legs, uprights, baskets and the panel at the back. */
export function deskFrame(layout: BenchLayout): THREE.BufferGeometry {
  const { left, right, back, front } = deskSpan(layout);
  const top = m(BENCH.surfaceMm - BENCH.boardMm);
  const high = m(BENCH.surfaceMm + (layout.tiers - 1) * BENCH.tierMm);
  const [w, x0, z0] = [right - left, (left + right) / 2, (back + front) / 2];
  const s = new Solid();
  // A leg about every two metres, so a long row does not float.
  const spans = Math.max(1, Math.round(w / 2));
  for (let i = 0; i <= spans; i++) {
    const x = left + 0.03 + (i * (w - 0.06)) / spans;
    for (const z of [back + 0.06, front - 0.09]) s.soft([0.04, top, 0.04], [x, top / 2, z], STEEL, 0.004);
    s.soft([0.04, 0.03, front - back - 0.11], [x, 0.018, z0 - 0.015], STEEL, 0.004);
    s.soft([0.04, 0.034, front - back - 0.11], [x, top - 0.018, z0 - 0.015], STEEL, 0.004);
    if (layout.tiers > 1) s.soft([0.036, high - top, 0.036], [x, (top + high) / 2, back + 0.03], STEEL, 0.004);
  }
  s.box([w - 0.08, top * 0.46, 0.01], [x0, top * 0.7, back + 0.07], '#1a222d');
  for (let tier = 0; tier < layout.tiers; tier++) {
    const y = m(BENCH.surfaceMm + tier * BENCH.tierMm - BENCH.boardMm - DESK_TRAY.belowMm) - 0.008;
    const z = front - m(DESK_TRAY.fromEdgeMm) - 0.026;
    s.box([w - 0.05, 0.003, 0.062], [x0, y, z], LIGHTER);
    for (const side of [-1, 1]) s.box([w - 0.05, 0.012, 0.003], [x0, y + 0.005, z + side * 0.031], LIGHTER);
    for (let i = 0; i <= spans * 3; i++) s.box([0.008, 0.028, 0.003], [left + 0.06 + (i * (w - 0.12)) / (spans * 3), y + 0.014, z - 0.032], STEEL);
  }
  return s.build();
}

/** The boards, to be covered with wood. The grain runs along them. */
export function deskBoards(layout: BenchLayout): THREE.BufferGeometry {
  const { left, right, back, front } = deskSpan(layout);
  const s = new Solid();
  for (let tier = 0; tier < layout.tiers; tier++) {
    const depth = (front - back) * (tier ? 0.94 : 1);
    s.soft([right - left + 0.06, m(BENCH.boardMm), depth], [(left + right) / 2, m(BENCH.surfaceMm + tier * BENCH.tierMm - BENCH.boardMm / 2), front - depth / 2], '#ffffff', 0.006);
  }
  const g = s.build();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) uv.set([p.getX(i) / 1.6, Math.abs(n.getY(i)) > 0.7 ? p.getZ(i) / 0.42 : p.getY(i) / 0.42 + 0.31], i * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** The tray from a rack to the desk and the ladder over the row, where cables really use them. */
export function cableways(state: Pick<PhysicalTopology, 'placements'>, racks: readonly Rack[], cables: readonly Pick<CableSegment, 'a' | 'b'>[], layout: BenchLayout): Box[] {
  const rackOf = new Map(state.placements.map((p) => [p.deviceId, p.rackId]));
  const last = racks.reduce<Rack | undefined>((best, r) => (!best || r.positionMm[0] > best.positionMm[0] ? r : best), undefined);
  if (!last) return [];
  const out: Box[] = [];
  const span = deskSpan(layout);
  let toDesk = false;
  let over = false;
  for (const { a, b } of cables) {
    const [p, q] = [rackOf.get(a.deviceId), rackOf.get(b.deviceId)];
    if (p && q) over ||= p !== q;
    else if (p ?? q) (p ?? q) === last.id ? (toDesk = true) : (over = true);
  }
  if (toDesk && layout.slots.size) {
    const [x0, x1] = [m(last.positionMm[0] + last.widthMm / 2), span.left + 0.02];
    const y = m(BENCH.surfaceMm - BENCH.boardMm - DESK_TRAY.belowMm) - 0.008;
    const z = m(last.positionMm[2] + last.depthMm / 2) - 0.055;
    out.push([(x0 + x1) / 2, y, z, x1 - x0, 0.003, 0.1, LIGHTER]);
    for (const side of [-1, 1]) out.push([(x0 + x1) / 2, y + 0.007, z + side * 0.05, x1 - x0, 0.017, 0.003, LIGHTER]);
  }
  if (over) {
    const row = racks.filter((r) => Math.abs(r.positionMm[2] - last.positionMm[2]) < 300);
    const left = Math.min(...row.map((r) => m(r.positionMm[0] - r.widthMm / 2)));
    const right = Math.max(...row.map((r) => m(r.positionMm[0] + r.widthMm / 2)));
    const y = m(ladderHeightMm(racks)) - 0.016;
    const z = m(last.positionMm[2] + last.depthMm / 2) - 0.06;
    for (const side of [-1, 1]) out.push([(left + right) / 2, y, z + side * 0.07, right - left, 0.03, 0.006, LIGHTER]);
    const rungs = Math.max(2, Math.round((right - left) / 0.24));
    for (let i = 0; i <= rungs; i++) out.push([left + 0.02 + (i * (right - left - 0.04)) / rungs, y - 0.006, z, 0.018, 0.006, 0.14, LIGHTER]);
    for (const r of row) {
      const roof = m(rackTotalHeightMm(r.units));
      for (const side of [-1, 1]) out.push([m(r.positionMm[0]) + side * (m(r.widthMm) / 2 - 0.012), (roof + y) / 2, z - 0.1, 0.012, y - roof, 0.012, LIGHTER], [m(r.positionMm[0]) + side * (m(r.widthMm) / 2 - 0.012), y - 0.014, z - 0.04, 0.012, 0.008, 0.13, LIGHTER]);
    }
  }
  return out;
}
