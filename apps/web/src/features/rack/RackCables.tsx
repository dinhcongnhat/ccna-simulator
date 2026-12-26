import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CableSegment, Id, PortRef } from '@ccna-sim/contracts';
import type { CableLook } from './cableLook';
import { usePlugTip } from './usePlugDrag';

interface End {
  x?: number;
  portY?: number;
  /** Height of the horizontal run next to the port, or where the cable leaves the picture. */
  y: number;
  /** On the other side of the chassis: the cable goes round the edge. */
  behind?: boolean;
  bench?: boolean;
  /** Which of the cabinets on screen. */
  cab?: number;
}
type Side = 'left' | 'right';
interface Wire {
  id: Id;
  d: string;
  lane: string;
  dots: { x: number; y: number }[];
}

const LANES = 6;
const LANE_PX = 4;

const rounded = (pts: [number, number][]) => {
  const p = pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1]![0], q[1] - pts[i - 1]![1]) > 0.5);
  let d = `M${p[0]![0]} ${p[0]![1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1]!, p[i]!, p[i + 1]!];
    const cut = (q: [number, number]) => {
      const len = Math.hypot(q[0] - b[0], q[1] - b[1]);
      const r = Math.min(5, len / 2) / len;
      return `${(b[0] + (q[0] - b[0]) * r).toFixed(1)} ${(b[1] + (q[1] - b[1]) * r).toFixed(1)}`;
    };
    d += `L${cut(a)}Q${b[0]} ${b[1]} ${cut(c)}`;
  }
  const last = p.at(-1)!;
  return `${d}L${last[0]} ${last[1]}`;
};

/**
 * The cables over the 2D racks. Each one leaves its port into the gap beside the row, then runs down
 * the duct at the left or right of the rack, so it never lies across a label or another port. A cable
 * to another cabinet goes over the tray above them.
 */
export const RackCables = memo(function RackCables({
  stage,
  scroller,
  bench,
  cables,
  looks,
  related,
  selectedId,
  lifted,
  layoutKey,
  scale = 1,
  onSelect,
}: {
  stage: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  bench: RefObject<HTMLElement | null>;
  cables: CableSegment[];
  looks: Map<Id, CableLook>;
  related?: Set<Id>;
  selectedId?: Id;
  /** The cable in somebody's hand: not drawn in its old place. */
  lifted?: Id;
  layoutKey: string;
  /** How far the cabinets are zoomed. */
  scale?: number;
  onSelect: (id: Id) => void;
}) {
  const [wires, setWires] = useState<Wire[]>([]);
  const latest = useRef(cables);
  latest.current = cables;

  const measure = useCallback(() => {
    const root = stage.current;
    const slots = [...(scroller.current?.querySelectorAll<HTMLElement>('.r2d-slots') ?? [])];
    // Without racks the desk takes their place, with ducts along its edges.
    const alone = !slots.length;
    const view = alone ? bench.current : scroller.current;
    if (!root || !view) return setWires([]);
    const o = root.getBoundingClientRect();
    const v = view.getBoundingClientRect();
    const b = bench.current?.getBoundingClientRect();
    /** The ducts of each cabinet, left and right of its devices. */
    const cabinets = alone ? [{ left: v.left - o.left + 22, right: v.right - o.left - 2 }] : slots.map((el) => {
      const s = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const num = parseFloat(style.getPropertyValue('--u-num')) * scale || 34;
      const rail = parseFloat(style.getPropertyValue('--u-rail')) * scale || 12;
      return { left: s.left - o.left + num, right: s.right - o.left - rail };
    });
    const [top, bottom] = [v.top - o.top, v.bottom - o.top];
    const tray = (view.querySelector('.r2d-tray')?.getBoundingClientRect().top ?? v.top) - o.top + 5 * scale;
    const centre = (v.left + v.right) / 2 - o.left;
    const nearest = cabinets.reduce((best, c, i) => (Math.abs((c.left + c.right) / 2 - centre) < Math.abs((cabinets[best]!.left + cabinets[best]!.right) / 2 - centre) ? i : best), 0);

    const ports = new Map<string, HTMLElement>();
    root.querySelectorAll<HTMLElement>('.r2d-port-btn[data-cable]:not(.big)').forEach((el) => ports.set(el.dataset.portKey!, el));
    const boxes = new Map<string, HTMLElement>();
    root.querySelectorAll<HTMLElement>('[data-chassis]').forEach((el) => boxes.set(el.dataset.chassis!, el));

    const endOf = (ref: PortRef, n: number): End | undefined => {
      const el = ports.get(`${ref.deviceId}::${ref.portId}`);
      const box = boxes.get(ref.deviceId);
      const home = (el ?? box)?.closest<HTMLElement>('.r2d-slots');
      const cab = home ? slots.indexOf(home) : undefined;
      if (!el) {
        if (!box) return undefined;
        const at = box.getBoundingClientRect();
        const y = (at.top + at.bottom) / 2 - o.top;
        return y < top || y > bottom ? { cab, y: Math.min(bottom, Math.max(top, y)) } : { cab, y, behind: true };
      }
      const r = el.getBoundingClientRect();
      const up = el.dataset.exit === 'up';
      const onBench = !alone && b && el.closest('.r2d-bench');
      const area = (el.closest('.r2d-block') ?? el).getBoundingClientRect();
      const nudge = (n % 3) * 2;
      const y = (up ? area.top - 3 - nudge : area.bottom + 3 + nudge) - o.top;
      const portY = (up ? r.top : r.bottom) - o.top;
      if (onBench) {
        const x = Math.min(b.right - 4, Math.max(b.left + 4, r.left + r.width / 2)) - o.left;
        return r.top < b.top || r.bottom > b.bottom + 2 ? { x, portY: b.top - o.top + 4, y: b.top - o.top + 2, bench: true } : { x, portY, y, bench: true };
      }
      const x = r.left + r.width / 2 - o.left;
      const mid = (r.top + r.bottom) / 2 - o.top;
      if (alone) return { cab: 0, x, portY, y };
      return mid < top || mid > bottom ? { cab, y: mid < top ? top : bottom } : { cab, x, portY, y };
    };

    const drawn = latest.current.flatMap((c, n) => {
      if (c.id === lifted) return [];
      const a = endOf(c.a, n);
      const z = endOf(c.b, n);
      if (!a && !z) return [];
      const ends = [a ?? { y: top }, z ?? { y: top }] as const;
      const cabs = [ends[0].cab ?? ends[1].cab ?? nearest, ends[1].cab ?? ends[0].cab ?? nearest] as const;
      const cross = cabs[0] !== cabs[1];
      if (!cross && ends.every((e) => e.x === undefined && !e.behind) && ends[0].y === ends[1].y) return [];
      const xs = ends.flatMap((e) => (e.x !== undefined && !e.bench ? [e.x] : []));
      const home = cabinets[cabs[0]]!;
      const near = (xs.length ? xs.reduce((m, x) => m + x, 0) / xs.length : (ends[0].x ?? ends[1].x ?? 0)) <= (home.left + home.right) / 2 ? 'left' : 'right';
      // To another cabinet: up the duct on its side, over the tray, and down the facing duct.
      const sides: [Side, Side] = !cross ? [near, near] : cabs[0] < cabs[1] ? ['right', 'left'] : ['left', 'right'];
      const span = (cross ? Math.abs(cabs[0] - cabs[1]) * 10_000 : 0) + Math.abs(ends[0].y - ends[1].y);
      return [{ id: c.id, ends, cabs, sides, cross, span }];
    });
    // Longest runs take the outermost lanes; runs that do not overlap share one.
    const used = new Map<string, { from: number; to: number; lane: number }[]>();
    const laneIn = (duct: string, p: number, q: number, i: number) => {
      const [from, to] = [Math.min(p, q), Math.max(p, q)];
      const taken = used.get(duct) ?? [];
      used.set(duct, taken);
      let lane = 0;
      while (lane < LANES && taken.some((t) => t.lane === lane && t.from < to + 4 && t.to > from - 4)) lane++;
      if (lane === LANES) lane = i % LANES;
      taken.push({ from, to, lane });
      return lane;
    };
    setWires(
      drawn
        .sort((p, q) => q.span - p.span)
        .map((w, i) => {
          const [a, z] = w.ends;
          // Side by side on the desk: straight along the gap under them.
          if (alone && a.x !== undefined && z.x !== undefined && Math.abs(a.y - z.y) < 40) {
            const y = Math.max(a.y, z.y) + 3 + laneIn(`row${Math.round(Math.max(a.y, z.y) / 40)}`, a.x, z.x, i) * 3;
            return { id: w.id, d: rounded([[a.x, a.portY!], [a.x, y], [z.x, y], [z.x, z.portY!]]), lane: `M${a.x} ${y}H${z.x}`, dots: [a, z].map((e) => ({ x: e.x!, y: e.portY! })) };
          }
          const ductX = (k: 0 | 1, to: number) => {
            const cab = cabinets[w.cabs[k]]!;
            const lane = laneIn(`${w.cabs[k]}${w.sides[k]}`, w.ends[k].y, to, i);
            const x = Math.round(w.sides[k] === 'left' ? cab.left + (4 + lane * LANE_PX) * scale : cab.right - (4 + lane * LANE_PX) * scale);
            // A cable to the bench stays in sight when its cabinet is scrolled aside.
            return w.ends.some((e) => e.bench) ? Math.min(v.right - o.left - 5, Math.max(v.left - o.left + 5, x)) : x;
          };
          const xa = ductX(0, w.cross ? tray : w.ends[1].y);
          const xb = w.cross ? ductX(1, tray) : xa;
          const over = w.cross ? tray + laneIn('tray', xa, xb, i) * 3 * scale : 0;
          const dots: Wire['dots'] = [];
          const leg = (e: End, k: 0 | 1, x: number): [number, number][] => {
            if (e.x !== undefined) {
              dots.push({ x: e.x, y: e.portY! });
              return [[e.x, e.portY!], [e.x, e.y], [x, e.y]];
            }
            const cab = cabinets[w.cabs[k]]!;
            if (e.behind) return [[w.sides[k] === 'left' ? cab.left + 28 * scale : cab.right - 28 * scale, e.y], [x, e.y]];
            return [[x, e.y]];
          };
          const bridge: [number, number][] = w.cross ? [[xa, over], [xb, over]] : [];
          const pts = [...leg(w.ends[0], 0, xa), ...bridge, ...leg(w.ends[1], 1, xb).reverse()];
          const lane = w.cross ? `M${xa} ${w.ends[0].y}V${over}H${xb}V${w.ends[1].y}` : `M${xa} ${w.ends[0].y}V${w.ends[1].y}`;
          return { id: w.id, d: rounded(pts), lane, dots };
        }),
    );
  }, [stage, scroller, bench, lifted, scale]);

  useLayoutEffect(measure, [measure, layoutKey, cables]);
  useEffect(() => {
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const watch = new ResizeObserver(soon);
    const els = [stage.current, scroller.current, ...(scroller.current?.querySelectorAll('.r2d-slots') ?? []), bench.current];
    for (const el of els) if (el) watch.observe(el);
    scroller.current?.addEventListener('scroll', soon, { passive: true });
    const strip = bench.current;
    strip?.addEventListener('scroll', soon, { passive: true });
    const view = scroller.current;
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      view?.removeEventListener('scroll', soon);
      strip?.removeEventListener('scroll', soon);
    };
  }, [measure, stage, scroller, bench, layoutKey]);

  const sorted = related || selectedId ? [...wires].sort((a, b) => Number(related?.has(a.id) ?? 0) - Number(related?.has(b.id) ?? 0)) : wires;
  return (
    <svg className="r2d-wires" aria-hidden="true">
      {sorted.map((w) => (
        <g
          key={w.id}
          data-testid={`rack2d-wire-${w.id}`}
          className={w.id === selectedId ? 'picked' : related && !related.has(w.id) ? 'dim' : ''}
          style={{ color: looks.get(w.id)?.color }}
        >
          <path className="edge" d={w.d} />
          <path className="core" d={w.d} />
          {w.dots.map((p, i) => (
            <rect key={i} x={p.x - 3} y={p.y - 3} width={6} height={6} rx={1.5} />
          ))}
          <path className="hit" data-wire={w.id} d={w.lane} onClick={() => onSelect(w.id)}>
            <title>{looks.get(w.id)?.label}</title>
          </path>
        </g>
      ))}
      <Pulled stage={stage} />
    </svg>
  );
});

/** The cable between a port and the pointer. */
function Pulled({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const tip = usePlugTip((s) => s.tip);
  const o = tip && stage.current?.getBoundingClientRect();
  if (!tip || !o) return null;
  const { start, at, over } = tip;
  return (
    <g className={`pull${over ? (over.ok ? ' ok' : ' no') : ''}`}>
      <path
        d={`M${start.x - o.left} ${start.y - o.top}Q${(start.x + at.x) / 2 - o.left} ${Math.max(start.y, at.y) - o.top + 40} ${at.x - o.left} ${at.y - o.top}`}
      />
      <circle cx={at.x - o.left} cy={at.y - o.top} r={5} />
    </g>
  );
}
