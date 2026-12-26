import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, useViewport } from '@xyflow/react';
import type { Rect } from './cableLayout';
import { bestPlace, placesBeside } from './portCardPlace';

export interface PortChoice {
  id: string;
  label: string;
  /** Ports of one kind stand together under this name. */
  group: string;
  /** What is plugged in already. */
  peer?: string;
  /** Whether the cable goes in. */
  fits: boolean;
  title?: string;
}

/** A rectangle of the diagram in pixels of the canvas. */
function useOnScreen() {
  const { x, y, zoom } = useViewport();
  return (r: Rect): Rect => ({ x: r.x * zoom + x, y: r.y * zoom + y, w: r.w * zoom, h: r.h * zoom });
}

/** The device under a point of the screen. */
const deviceUnder = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.react-flow__node:has(.device-node)')?.getAttribute('data-id') ?? undefined;

/**
 * The ports of a device, beside it on the diagram. A click on a free one takes a cable from it, or
 * plugs in the cable in the hand; pressed and pulled, the cable goes along to another device.
 */
export function PortCard({ id, name, icon, rects, ports, second, vi, onPick, onDrop, onClose, children }: {
  id: string;
  name: string;
  icon: ReactNode;
  rects: ReadonlyMap<string, Rect>;
  ports: readonly PortChoice[];
  /** The cable in the hand gets its other end here. */
  second: boolean;
  vi: boolean;
  onPick: (port: string) => void;
  /** A cable pulled out of this card was let go over a device. */
  onDrop: (device: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const at = useOnScreen();
  const { zoom } = useViewport();
  const w = useStore((s) => s.width);
  const h = useStore((s) => s.height);
  const ref = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = ref.current!;
    setSize((s) => (s.w === offsetWidth && s.h === offsetHeight ? s : { w: offsetWidth, h: offsetHeight }));
  });
  const device = rects.get(id);
  // Chosen once: the card does not change sides while the diagram is moved about.
  const place = useMemo(
    () => (device && size.w ? bestPlace(at(device), [...rects].flatMap(([k, r]) => (k === id ? [] : [at(r)])), size, { w, h }) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, size, w, h, zoom],
  );
  const spot = device && placesBeside(at(device), size, { w, h })[place]!;

  const groups = useMemo(() => {
    const all = new Map<string, PortChoice[]>();
    for (const p of ports) all.set(p.group, [...(all.get(p.group) ?? []), p]);
    return [...all];
  }, [ports]);
  const most = Math.max(0, ...groups.map(([, list]) => list.length));
  const columns = Math.min(most <= 3 ? 3 : most <= 8 ? 4 : most <= 28 ? 5 : 6, Math.max(3, Math.floor((w - 40) / 71)));
  const free = ports.filter((p) => !p.peer).length;

  const pull = (e: React.PointerEvent, port: string) => {
    if (second || e.button !== 0 || e.pointerType === 'touch') return;
    const from = { x: e.clientX, y: e.clientY };
    let out = false;
    const move = (m: PointerEvent) => {
      if (out || Math.hypot(m.clientX - from.x, m.clientY - from.y) < 8) return;
      out = true;
      onPick(port);
    };
    const end = (u: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      const to = out && u.type === 'pointerup' ? deviceUnder(u.clientX, u.clientY) : undefined;
      if (to && to !== id) onDrop(to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return (
    <section
      ref={ref}
      className="port-card"
      data-testid="port-card"
      aria-label={vi ? `Cổng của ${name}` : `Ports of ${name}`}
      style={{ maxHeight: Math.max(120, Math.min(300, h - 16)), left: spot?.x, top: spot?.y, visibility: size.w && spot ? undefined : 'hidden' }}
    >
      <header>
        {icon}
        <strong>{name}</strong>
        <span>{second ? (vi ? 'Cắm vào cổng nào?' : 'Plug into which port?') : vi ? `${free} cổng trống` : `${free} free`}</span>
        <button type="button" aria-label={vi ? 'Đóng' : 'Close'} onClick={onClose}>
          ×
        </button>
      </header>
      <div className="port-card-list">
        {groups.map(([group, list]) => (
          <div key={group}>
            {groups.length > 1 && <h4>{group}</h4>}
            <div className="port-card-grid" style={{ gridTemplateColumns: `repeat(${columns}, 66px)` }}>
              {list.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`port-chip${p.peer ? ' taken' : ''}`}
                  data-testid={`port-${p.id}`}
                  disabled={!p.fits}
                  title={p.peer ? `${p.label} → ${p.peer}` : p.title}
                  onPointerDown={(e) => pull(e, p.id)}
                  onClick={() => onPick(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {!ports.some((p) => p.fits) && <p>{free ? (vi ? 'Không cổng trống nào hợp với cáp này.' : 'No free port takes this cable.') : vi ? 'Hết cổng trống.' : 'No free ports left.'}</p>}
      {children}
    </section>
  );
}

/** The cable in the hand: from its device to the pointer, or to the device whose port is being chosen. */
export function CableInHand({ from, to }: { from: Rect; to?: Rect }) {
  const at = useOnScreen();
  const ref = useRef<SVGSVGElement>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number }>();
  useEffect(() => {
    const track = (e: PointerEvent) => {
      const box = ref.current?.getBoundingClientRect();
      if (box && e.pointerType !== 'touch') setPointer({ x: e.clientX - box.left, y: e.clientY - box.top });
    };
    window.addEventListener('pointermove', track, { passive: true });
    return () => window.removeEventListener('pointermove', track);
  }, []);
  const [a, b] = [at(from), to && at(to)];
  const start = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const end = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : pointer;
  const line = end && between(start, end, a, b);
  return (
    <svg ref={ref} className="cable-in-hand" aria-hidden="true" data-testid="cable-in-hand">
      {line && (
        <>
          <path d={`M${line[0].x} ${line[0].y}Q${(line[0].x + line[1].x) / 2} ${(line[0].y + line[1].y) / 2 + 26} ${line[1].x} ${line[1].y}`} />
          <circle cx={line[0].x} cy={line[0].y} r={4} />
          <circle cx={line[1].x} cy={line[1].y} r={5} />
        </>
      )}
    </svg>
  );
}

type XY = { x: number; y: number };
/** The line between two points without what lies inside the devices at its ends; nothing while the pointer is still inside. */
function between(p: XY, q: XY, a: Rect, b?: Rect): [XY, XY] | undefined {
  const [dx, dy] = [q.x - p.x, q.y - p.y];
  const reach = (r: Rect) => Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
  const [s, e] = [reach(a), b ? 1 - reach(b) : 1];
  return s < e ? [{ x: p.x + dx * s, y: p.y + dy * s }, { x: p.x + dx * e, y: p.y + dy * e }] : undefined;
}

/** Esc goes back one step, and typing in a console puts the card away: it was the console that was wanted. */
export function useCardKeys(open: boolean, holding: boolean, close: () => void, drop: () => void) {
  const now = useRef({ close, drop });
  now.current = { close, drop };
  useEffect(() => {
    if (!open && !holding) return;
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (open) now.current.close();
        else now.current.drop();
      } else if (open && e.target instanceof Element && e.target.closest('.console, .dc-dock')) now.current.close();
    };
    const press = (e: PointerEvent) => {
      if (open && e.target instanceof Element && e.target.closest('.console, .dc-dock')) now.current.close();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
    };
  }, [open, holding]);
}
