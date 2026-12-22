import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CableSegment, Id, PortRef } from '@ccna-sim/contracts';
import type { CableLook } from './cableLook';
import type { PlugDrag } from './usePlugDrag';

interface End {
  x?: number;
  portY?: number;
  /** Height of the horizontal run next to the port, or where the cable leaves the picture. */
  y: number;
  /** On the other side of the chassis: the cable goes round the edge. */
  behind?: boolean;
  bench?: boolean;
}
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
 * The cables over the 2D rack. Each one leaves its port into the gap beside the row, then runs down
 * the duct at the left or right of the rack, so it never lies across a label or another port.
 */
export function RackCables({
  stage,
  scroller,
  bench,
  cables,
  looks,
  related,
  selectedId,
  drag,
  layoutKey,
  onSelect,
}: {
  stage: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  bench: RefObject<HTMLElement | null>;
  cables: CableSegment[];
  looks: Map<Id, CableLook>;
  related?: Set<Id>;
  selectedId?: Id;
  drag?: PlugDrag;
  layoutKey: string;
  onSelect: (id: Id) => void;
}) {
  const [wires, setWires] = useState<Wire[]>([]);
  const latest = useRef(cables);
  latest.current = cables;

  const measure = useCallback(() => {
    const root = stage.current;
    const view = scroller.current;
    const slots = view?.querySelector<HTMLElement>('.r2d-slots');
    if (!root || !view || !slots) return setWires([]);
    const o = root.getBoundingClientRect();
    const v = view.getBoundingClientRect();
    const b = bench.current?.getBoundingClientRect();
    const s = slots.getBoundingClientRect();
    const num = parseFloat(getComputedStyle(slots).getPropertyValue('--u-num')) || 34;
    const rail = parseFloat(getComputedStyle(slots).getPropertyValue('--u-rail')) || 12;
    const inner = { left: s.left - o.left + num, right: s.right - o.left - rail };
    const [top, bottom] = [v.top - o.top, v.bottom - o.top];

    const ports = new Map<string, HTMLElement>();
    root.querySelectorAll<HTMLElement>('.r2d-port-btn[data-cable]:not(.big)').forEach((el) => ports.set(el.dataset.portKey!, el));
    const boxes = new Map<string, DOMRect>();
    root.querySelectorAll<HTMLElement>('[data-chassis]').forEach((el) => boxes.set(el.dataset.chassis!, el.getBoundingClientRect()));

    const endOf = (ref: PortRef, n: number): End | undefined => {
      const el = ports.get(`${ref.deviceId}::${ref.portId}`);
      const box = boxes.get(ref.deviceId);
      if (!el) {
        if (!box) return undefined;
        const y = (box.top + box.bottom) / 2 - o.top;
        return y < top || y > bottom ? { y: Math.min(bottom, Math.max(top, y)) } : { y, behind: true };
      }
      const r = el.getBoundingClientRect();
      const up = el.dataset.exit === 'up';
      const onBench = b && el.closest('.r2d-bench');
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
      return mid < top || mid > bottom ? { y: mid < top ? top : bottom, x: undefined } : { x, portY, y };
    };

    const drawn = latest.current.flatMap((c, n) => {
      const a = endOf(c.a, n);
      const z = endOf(c.b, n);
      if (!a && !z) return [];
      const ends = [a ?? { y: top }, z ?? { y: top }] as const;
      if (ends.every((e) => e.x === undefined && !e.behind) && ends[0].y === ends[1].y) return [];
      const xs = ends.flatMap((e) => (e.x !== undefined && !e.bench ? [e.x] : []));
      const middle = (inner.left + inner.right) / 2;
      const side = (xs.length ? xs.reduce((m, x) => m + x, 0) / xs.length : (ends[0].x ?? ends[1].x ?? 0)) <= middle ? 'left' : 'right';
      return [{ id: c.id, ends, side, y1: Math.min(ends[0].y, ends[1].y), y2: Math.max(ends[0].y, ends[1].y) }];
    });
    // Longest runs take the outermost lanes; runs that do not overlap share one.
    const used: Record<string, { y1: number; y2: number; lane: number }[]> = { left: [], right: [] };
    setWires(
      drawn
        .sort((p, q) => q.y2 - q.y1 - (p.y2 - p.y1))
        .map((w, i) => {
          const taken = used[w.side]!;
          let lane = 0;
          while (lane < LANES && taken.some((t) => t.lane === lane && t.y1 < w.y2 + 4 && t.y2 > w.y1 - 4)) lane++;
          if (lane === LANES) lane = i % LANES;
          taken.push({ y1: w.y1, y2: w.y2, lane });
          const x = Math.round(w.side === 'left' ? inner.left + 4 + lane * LANE_PX : inner.right - 4 - lane * LANE_PX);
          const edge = w.side === 'left' ? inner.left + 28 : inner.right - 28;
          const dots: Wire['dots'] = [];
          const leg = (e: End): [number, number][] => {
            if (e.x !== undefined) {
              dots.push({ x: e.x, y: e.portY! });
              return [[e.x, e.portY!], [e.x, e.y], [x, e.y]];
            }
            if (e.behind) return [[edge, e.y], [x, e.y]];
            return [[x, e.y]];
          };
          const pts = [...leg(w.ends[0]), ...leg(w.ends[1]).reverse()];
          return { id: w.id, d: rounded(pts), lane: `M${x} ${w.y1}V${w.y2}`, dots };
        }),
    );
  }, [stage, scroller, bench]);

  useLayoutEffect(measure, [measure, layoutKey, cables]);
  useEffect(() => {
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const watch = new ResizeObserver(soon);
    const els = [stage.current, scroller.current, scroller.current?.querySelector('.r2d-slots'), bench.current];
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

  const o = drag && stage.current?.getBoundingClientRect();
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
      {drag && o && (
        <g className={`pull${drag.over ? (drag.over.ok ? ' ok' : ' no') : ''}`}>
          <path
            d={`M${drag.start.x - o.left} ${drag.start.y - o.top}Q${(drag.start.x + drag.at.x) / 2 - o.left} ${Math.max(drag.start.y, drag.at.y) - o.top + 40} ${drag.at.x - o.left} ${drag.at.y - o.top}`}
          />
          <circle cx={drag.at.x - o.left} cy={drag.at.y - o.top} r={5} />
        </g>
      )}
    </svg>
  );
}
