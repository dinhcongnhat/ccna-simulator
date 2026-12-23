/**
 * Where cables leave their devices and where port names go. Every cable gets its own spot on the
 * side of a device it leaves from, so parallel cables never lie on top of each other, and each
 * port name sits on its cable as close to its device as the names around it allow.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Side = 't' | 'b' | 'l' | 'r';
type Pt = [number, number];

export interface CableInput {
  id: string;
  a: string;
  b: string;
  /** Port names. */
  la: string;
  lb: string;
  /** What else there is to say about the cable: distance, channel, spanning tree. */
  mid?: string;
}

export interface Label {
  text: string;
  x: number;
  y: number;
}

export interface CableShape {
  path: string;
  /** Centres of the link lights. */
  lights: [Pt, Pt];
  ends: [Label, Label];
  mid?: Label;
}

const NORMAL: Record<Side, Pt> = { t: [0, -1], b: [0, 1], l: [-1, 0], r: [1, 0] };
const LIGHT = 9;
const LABEL_H = 15;
/** Between two cables that leave the same side, when there is room. */
const GAP = 24;

export const labelWidth = (text: string): number => text.length * 6.3 + 8;

/** The sides that face each other. */
export function facing(a: Rect, b: Rect): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  // Compared as fractions of the space the boxes take, so that wide boxes side by side use their sides.
  if (Math.abs(dy) * (a.w + b.w) >= Math.abs(dx) * (a.h + b.h)) return dy > 0 ? ['b', 't'] : ['t', 'b'];
  return dx > 0 ? ['r', 'l'] : ['l', 'r'];
}

const cubic = (p: Pt[], t: number): Pt => {
  const u = 1 - t;
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1].map((i) => p.reduce((n, q, j) => n + q[i]! * k[j]!, 0)) as Pt;
};

const clash = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const STEPS = 60;

/**
 * `before` is the layout to stay close to, given while something is being dragged: a cable that runs
 * as it did keeps its names where they are, so they do not jump about on the rest of the diagram.
 */
export function layoutCables(rects: ReadonlyMap<string, Rect>, cables: readonly CableInput[], before?: ReadonlyMap<string, CableShape>): Map<string, CableShape> {
  interface End {
    cable: CableInput;
    side: Side;
    at: Pt;
    key: number;
  }
  const sides = new Map<string, End[]>();
  const ends = new Map<string, [End, End]>();
  for (const cable of cables) {
    const [ra, rb] = [rects.get(cable.a), rects.get(cable.b)];
    if (!ra || !rb) continue;
    const [sa, sb] = facing(ra, rb);
    const end = (device: string, side: Side, far: Rect): End => {
      const across = side === 't' || side === 'b';
      const e: End = { cable, side, at: [0, 0], key: across ? far.x + far.w / 2 : far.y + far.h / 2 };
      const k = `${device} ${side}`;
      const list = sides.get(k);
      if (list) list.push(e);
      else sides.set(k, [e]);
      return e;
    };
    ends.set(cable.id, [end(cable.a, sa, rb), end(cable.b, sb, ra)]);
  }
  for (const [k, list] of sides) {
    const at = k.lastIndexOf(' ');
    const r = rects.get(k.slice(0, at))!;
    const side = k.slice(at + 1) as Side;
    const across = side === 't' || side === 'b';
    // Cables to the same device keep the order they were added in at both ends, so they do not cross.
    list.sort((p, q) => p.key - q.key);
    const room = (across ? r.w : r.h) - 20;
    const step = list.length > 1 ? Math.min(GAP, room / (list.length - 1)) : 0;
    list.forEach((e, n) => {
      const off = (n - (list.length - 1) / 2) * step;
      const [nx, ny] = NORMAL[side];
      e.at = [r.x + r.w / 2 + (across ? off : (nx * r.w) / 2), r.y + r.h / 2 + (across ? (ny * r.h) / 2 : off)];
    });
  }

  const taken: Rect[] = [...rects.values()];
  const out = new Map<string, CableShape>();
  const curves = new Map<string, Pt[]>();
  for (const [id, [a, b]] of ends) {
    const lean = (from: End, to: End): Pt => {
      const [nx, ny] = NORMAL[from.side];
      const ahead = (to.at[0] - from.at[0]) * nx + (to.at[1] - from.at[1]) * ny;
      const reach = ahead >= 0 ? ahead * 0.4 : 6 * Math.sqrt(-ahead);
      return [from.at[0] + nx * reach, from.at[1] + ny * reach];
    };
    const p: Pt[] = [a.at, lean(a, b), lean(b, a), b.at];
    curves.set(id, Array.from({ length: STEPS + 1 }, (_, n) => cubic(p, n / STEPS)));
    const light = (e: End): Pt => [e.at[0] + NORMAL[e.side][0] * LIGHT, e.at[1] + NORMAL[e.side][1] * LIGHT];
    const f = (q: Pt) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
    out.set(id, { path: `M${f(p[0]!)} C${f(p[1]!)} ${f(p[2]!)} ${f(p[3]!)}`, lights: [light(a), light(b)], ends: [{ text: a.cable.la, x: 0, y: 0 }, { text: b.cable.lb, x: 0, y: 0 }] });
  }

  // Names keep clear of the link lights as well.
  for (const { lights } of out.values()) for (const [x, y] of lights) taken.push({ x: x - 5, y: y - 5, w: 10, h: 10 });

  const kept = new Set<string>();
  for (const [id, shape] of out) {
    const was = before?.get(id);
    if (!was || was.path !== shape.path || was.ends.some((e, k) => e.text !== shape.ends[k]!.text) || (was.mid?.text ?? '') !== (ends.get(id)![0].cable.mid ?? '')) continue;
    kept.add(id);
    out.set(id, was);
    for (const l of [...was.ends, was.mid]) if (l?.text) taken.push({ x: l.x - labelWidth(l.text) / 2, y: l.y - LABEL_H / 2, w: labelWidth(l.text), h: LABEL_H });
  }

  /** Puts a label at the first of these points where it covers nothing, or where it covers least. */
  const place = (label: Label, points: Iterable<Pt>): Label => {
    const w = labelWidth(label.text);
    let best: Rect | undefined;
    let least = Infinity;
    for (const [x, y] of points) {
      const box = { x: x - w / 2, y: y - LABEL_H / 2, w, h: LABEL_H };
      const covered = taken.reduce((n, r) => n + clash(box, r), 0);
      if (covered < least) [best, least] = [box, covered];
      if (covered === 0) break;
    }
    if (!best) return label;
    taken.push(best);
    return { text: label.text, x: best.x + w / 2, y: best.y + LABEL_H / 2 };
  };
  /** Points along a cable from one end, past its light, never beyond the middle. */
  function* along(points: Pt[], back: boolean): Iterable<Pt> {
    const list = back ? [...points].reverse() : points;
    let gone = 0;
    for (let n = 1; n <= STEPS * 0.46; n++) {
      gone += Math.hypot(list[n]![0] - list[n - 1]![0], list[n]![1] - list[n - 1]![1]);
      if (gone > LIGHT + 5) yield list[n]!;
    }
  }
  for (const side of [0, 1] as const)
    for (const [id, shape] of out) if (shape.ends[side].text && !kept.has(id)) shape.ends[side] = place(shape.ends[side], along(curves.get(id)!, side === 1));
  for (const [id, shape] of out) {
    const mid = ends.get(id)![0].cable.mid;
    if (!mid || kept.has(id)) continue;
    const c = curves.get(id)!;
    shape.mid = place({ text: mid, x: 0, y: 0 }, [0, 3, -3, 6, -6, 9, -9, 12, -12].map((n) => c[STEPS / 2 + n]!));
  }
  return out;
}
