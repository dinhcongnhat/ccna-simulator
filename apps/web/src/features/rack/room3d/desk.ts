import * as THREE from 'three';
import type { CableSegment, Rack } from '@ccna-sim/contracts';
import { BENCH, DESK_TRAY, ladderHeightMm, rackTotalHeightMm, type Desk } from '@ccna-sim/lab-domain';
import type { Box } from './gpu';
import type { Bounds } from './scene';
import { Solid } from './solid';
import type { V3 } from './wire';

/** The desks with their shelves, and what carries the cables between the racks. Measures in metres. */

const m = (mm: number) => mm / 1000;
const STEEL = '#303b49';
const LIGHTER = '#4b5969';

export const deskSpan = (desk: Desk) => ({ left: m(desk.leftMm), right: m(desk.leftMm + desk.columns * BENCH.pitchMm), back: m(desk.zMm - BENCH.backMm), front: m(desk.zMm + BENCH.frontMm) });
export const deskTop = (desk: Pick<Desk, 'tiers'>) => m(BENCH.surfaceMm + desk.tiers * BENCH.tierMm);
/** Where its own drawing stands on the floor. */
export const deskFoot = (desk: Desk): V3 => [m(desk.leftMm + (desk.columns * BENCH.pitchMm) / 2), 0, m(desk.zMm)];

/** The middle of the board at a place on the desk, counted from the left, a shelf at a time. */
export function deskPlace(desk: Desk, place: number): V3 {
  const [column, tier] = [place % desk.columns, Math.min(desk.tiers - 1, Math.floor(place / desk.columns))];
  return [m(desk.leftMm + BENCH.pitchMm * (column + 0.5)), m(BENCH.surfaceMm + tier * BENCH.tierMm), m(desk.zMm + (BENCH.frontMm - BENCH.backMm) / 2)];
}
/** This near to the middle of a device one means the top of it, farther aside the place it stands at. */
const OVER_M = 0.17;
/** The desk that somebody who looks along this ray means, and the place on it. */
export function deskUnder(desks: readonly Desk[], from: V3, to: V3): { desk: string; place: number; middle: boolean } | undefined {
  let best: { desk: string; place: number; middle: boolean; off: number } | undefined;
  for (const desk of desks) {
    // Where the ray meets the upright plane through the middle of the desk.
    const far = (m(desk.zMm) - from[2]) / to[2];
    if (!(far > 0)) continue;
    const [x, y] = [from[0] + to[0] * far, from[1] + to[1] * far];
    const { left, right } = deskSpan(desk);
    if (x < left - 0.2 || x > right + 0.2 || y < 0) continue;
    // Of two desks behind each other the one whose boards the ray goes over.
    const off = Math.max(0, m(BENCH.surfaceMm) - 0.08 - y, y - deskTop(desk)) + far * 1e-4;
    if (best && best.off <= off) continue;
    const column = Math.max(0, Math.min(desk.columns - 1, Math.floor((x - left) / m(BENCH.pitchMm))));
    const tier = Math.max(0, Math.min(desk.tiers - 1, Math.floor((y - m(BENCH.surfaceMm) + 0.05) / m(BENCH.tierMm))));
    const aside = Math.abs(x - left - m(BENCH.pitchMm) * (column + 0.5));
    best = { desk: desk.id, place: Math.min(desk.items.length, tier * desk.columns + column), middle: aside < OVER_M && tier * desk.columns + column < desk.items.length, off };
  }
  return best && { desk: best.desk, place: best.place, middle: best.middle };
}

/** What of it the pointer can take: the boards, the panel at the back and the legs at the sides. */
export function deskBoxes(desk: Desk): Bounds[] {
  const { left, right, back, front } = deskSpan(desk);
  const [w, x, z, d] = [right - left + 0.06, (left + right) / 2, (back + front) / 2, front - back];
  const top = m(BENCH.surfaceMm - BENCH.boardMm);
  return [
    ...Array.from({ length: desk.tiers }, (_, tier): Bounds => ({ middle: [x, m(BENCH.surfaceMm + tier * BENCH.tierMm) - 0.035, z], size: [w, 0.07, d] })),
    { middle: [x, top * 0.7, back + 0.07], size: [w - 0.08, top * 0.46, 0.02] },
    ...[left + 0.03, right - 0.03].map((leg): Bounds => ({ middle: [leg, top / 2, z], size: [0.06, top, d] })),
  ];
}

/** A desk in its own measures: desks of the same size are one drawing. */
const ownSpan = ({ columns }: Pick<Desk, 'columns'>) => ({ left: -m(columns * BENCH.pitchMm) / 2, right: m(columns * BENCH.pitchMm) / 2, back: -m(BENCH.backMm), front: m(BENCH.frontMm) });

/** Legs, uprights, baskets and the panel at the back. */
export function deskFrame(layout: Pick<Desk, 'columns' | 'tiers'>): THREE.BufferGeometry {
  const { left, right, back, front } = ownSpan(layout);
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
  s.box([w - 0.08, top * 0.46, 0.01], [x0, top * 0.7, back + 0.07], '#273241');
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
export function deskBoards(layout: Pick<Desk, 'columns' | 'tiers'>): THREE.BufferGeometry {
  const { left, right, back, front } = ownSpan(layout);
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

/** The ladder over the row, where cables really use it. */
export function cableways(racks: readonly Rack[], cables: readonly Pick<CableSegment, 'routeWaypoints'>[]): Box[] {
  const last = racks.reduce<Rack | undefined>((best, r) => (!best || r.positionMm[0] > best.positionMm[0] ? r : best), undefined);
  if (!last) return [];
  const out: Box[] = [];
  const top = ladderHeightMm(racks);
  const over = cables.some((c) => c.routeWaypoints.some((p) => p[1] >= top - 1));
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
