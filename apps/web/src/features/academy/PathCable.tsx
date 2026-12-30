import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import './path-cable.css';

/**
 * The CCNA path as one network cable: its jacket ends under the banner and the eight conductors, in T568B order, run
 * down to the eight stages. Each ends in an RJ45 plug that goes into the port of the stage being pointed at.
 */

/** Pins 1 to 8 of T568B. The first of each pair is white with a stripe. */
const WIRES = [
  ['#f59a3c', true],
  ['#f28a1f', false],
  ['#3fc98c', true],
  ['#3f8cff', false],
  ['#5aa2ff', true],
  ['#2bb673', false],
  ['#c08a5a', true],
  ['#a9703f', false],
] as const;

export interface CableStage {
  slug: string;
  done: boolean;
  body: ReactNode;
}

/** Where everything is, in pixels. The style sheet lays the cards out on the same numbers. */
const WIDE = { width: 460, scale: 1, top: 48, pitch: 76, half: 66, trunk: 230, lane: 5.5, edge: 80, jacket: 58 };
const NARROW = { width: 124, scale: 0.58, top: 48, pitch: 146, half: 66, trunk: 21, lane: 3.2, edge: 84, jacket: 58 };
type Layout = typeof WIDE;

const PLUG = 62;

function placeOf(layout: Layout, index: number, wide: boolean) {
  const left = wide && index % 2 === 0;
  // The outermost conductor always leaves first, so none crosses another.
  const lane = wide ? (left ? index / 2 : 7 - (index - 1) / 2) : 7 - index;
  return {
    /** Towards the port: left or right. */
    side: left ? -1 : 1,
    edge: wide && !left ? layout.width - layout.edge : layout.edge,
    y: layout.top + layout.half + index * layout.pitch,
    x: layout.trunk + (lane - 3.5) * layout.lane,
  };
}
type Place = ReturnType<typeof placeOf>;

/** The plug and its conductor, `t` of the way from hanging loose (0) to fully in the port (1). */
function pose({ side, edge, y, x }: Place, k: number, t: number) {
  const away = 22 - 48 * t;
  const angle = 15 * (1 - t);
  const tip = { x: edge - side * away * k, y: y + 20 * k * (1 - t) };
  const dir = { x: side * Math.cos((angle * Math.PI) / 180), y: Math.sin((angle * Math.PI) / 180) };
  const tail = { x: tip.x - dir.x * PLUG * k, y: tip.y - dir.y * PLUG * k };
  const reach = Math.max(14, Math.abs(tail.x - x) * 0.55);
  const f = (n: number) => n.toFixed(1);
  return {
    plug: `translate(${f(tip.x)} ${f(tip.y)}) scale(${side * k} ${k}) rotate(${f(angle)})`,
    wire: `M${f(x)} 0V${f(tail.y - 54)}C${f(x)} ${f(tail.y - 8)} ${f(tail.x - dir.x * reach)} ${f(tail.y - dir.y * reach)} ${f(tail.x)} ${f(tail.y)}`,
  };
}

function Strand({ place, k, wire: [color, striped], plugged, live }: { place: Place; k: number; wire: (typeof WIRES)[number]; plugged: boolean; live: boolean }) {
  // The wire and its plug must share a pose on the first render, before any effects run.
  const [position, setPosition] = useState(plugged ? 1 : 0);
  const at = useRef(position);
  const { plug, wire } = pose(place, k, position);

  useLayoutEffect(() => {
    const from = at.current;
    const to = plugged ? 1 : 0;
    if (from === to) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      at.current = to;
      setPosition(to);
      return;
    }
    let frame = 0;
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const p = Math.min(1, (now - start) / 280);
      at.current = from + (to - from) * (1 - (1 - p) ** 3);
      setPosition(at.current);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [plugged]);

  const width = 4.2 * Math.max(k, 0.7);
  return (
    <g>
      <path d={wire} className="wire wire-edge" strokeWidth={width + 2} />
      <path d={wire} className="wire" stroke={striped ? '#eef3fa' : color} strokeWidth={width} />
      {striped && <path d={wire} className="wire" stroke={color} strokeWidth={width} strokeDasharray="7 7" />}
      {live && <path d={wire} className="wire wire-signal" strokeWidth={width * 0.6} />}
      <g className="plug" transform={plug}>
        <Connector color={color} />
      </g>
    </g>
  );
}

const Connector = memo(function Connector({ color }: { color: string }) {
  return (
    <>
      {/* strain relief, boot, clear body, latch, conductors, contacts */}
      <path d="M-64-4h8v8h-8z" fill={color} />
      <path d="M-58-8q0-3 3-3l20-3v28l-20-3q-3 0-3-3z" fill={color} />
      <path d="M-52-8.500v17M-46-9.500v19M-40-10.500v21" stroke="#0006" strokeWidth="2" />
      <rect x="-36" y="-15" width="36" height="30" rx="2.500" className="plug-body" />
      {WIRES.map(([c, s], i) => (
        <path key={i} d={`M-34 ${-10.5 + i * 3}h22`} stroke={c} strokeWidth="1.7" strokeDasharray={s ? '3 2' : undefined} />
      ))}
      {WIRES.map((_, i) => (
        <path key={i} d={`M-10 ${-10.5 + i * 3}h9`} stroke="#ffd166" strokeWidth="1.700" />
      ))}
      <rect x="-33" y="-5.500" width="17" height="11" rx="2" className="plug-latch" />
    </>
  );
});

/** A port on the edge of a card, seen from above with its cover cut away. The opening is at x = 0. */
function Port({ place, k, lit, front }: { place: Place; k: number; lit: boolean; front?: boolean }) {
  return (
    <g transform={`translate(${place.edge} ${place.y}) scale(${place.side * k} ${k})`}>
      {front ? (
        <path d="M0-17h7v34h-7z" className="port-lip" />
      ) : (
        <>
          <path d="M0-26h50q6 0 6 6v40q0 6-6 6h-50z" className="port-shell" />
          <path d="M0-17h34q3 0 3 3v28q0 3-3 3h-34z" className="port-hole" />
          {WIRES.map((_, i) => (
            <path key={i} d={`M20 ${-10.5 + i * 3}h22`} stroke="#c99a35" strokeWidth="1.400" />
          ))}
          <circle cx="48" cy="-18" r="3" className="port-led" data-lit={lit} />
          <circle cx="48" cy="18" r="3" className="port-led" data-lit={lit} />
        </>
      )}
    </g>
  );
}

const WIDE_SCREEN = '(min-width: 980px)';
function watchWidth(update: () => void) {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
}

export function PathCable({ stages, next }: { stages: CableStage[]; next?: string }) {
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE_SCREEN).matches);
  const [pointed, setPointed] = useState<string>();
  const layout = wide ? WIDE : NARROW;
  const k = layout.scale;
  const active = pointed ?? next;
  const places = stages.map((_, i) => placeOf(layout, i, wide));
  const height = layout.top + layout.pitch * (stages.length - 1) + layout.half * 2;
  const plugged = (s: CableStage) => s.done || s.slug === active;
  const bundle = layout.lane * 8 + 8;
  const spread = (from: number) => {
    const xs = places.slice(from).map((p) => p.x);
    return [Math.min(...xs) - 5, Math.max(...xs) + 5] as const;
  };
  return (
    <div className="path-cable" onPointerLeave={() => setPointed(undefined)}>
      {stages.map((s, i) => (
        <a
          key={s.slug}
          className="stage-card"
          href={'#/courses/' + s.slug}
          style={{ '--row': i + 1, '--wire': WIRES[i % 8]![0] } as React.CSSProperties}
          data-side={places[i]!.side < 0 ? 'left' : 'right'}
          data-current={s.slug === next}
          data-plugged={plugged(s)}
          onPointerEnter={() => setPointed(s.slug)}
          onFocus={() => setPointed(s.slug)}
          onBlur={() => setPointed(undefined)}
        >
          {s.body}
        </a>
      ))}
      <svg className="path-wires" width={layout.width} height={height} viewBox={`0 0 ${layout.width} ${height}`} aria-hidden="true">
        {stages.map((s, i) => (
          <Port key={s.slug} place={places[i]!} k={k} lit={plugged(s)} />
        ))}
        {stages.map((s, i) => (
          <Strand key={s.slug + wide} place={places[i]!} k={k} wire={WIRES[i % 8]!} plugged={plugged(s)} live={s.slug === active} />
        ))}
        {/* Ties that keep the conductors together until they leave. */}
        {[2, 4].map((from) => {
          const [a, b] = spread(from);
          const y = places[from]!.y - (wide ? 72 : 76);
          return <rect key={from} x={a} y={y} width={b - a} height="7" rx="3" className="cable-tie" />;
        })}
        <g transform={`translate(${layout.trunk} 0)`}>
          <defs>
            <linearGradient id="path-jacket">
              <stop offset="0" stopColor="#123a86" />
              <stop offset="0.3" stopColor="#4a90ff" />
              <stop offset="0.55" stopColor="#2364ed" />
              <stop offset="1" stopColor="#0d2c69" />
            </linearGradient>
          </defs>
          <path
            d={`M${-bundle / 2}-20h${bundle}v${layout.jacket + 14}q${-bundle / 2} 11 ${-bundle} 0z`}
            fill="url(#path-jacket)"
          />
          <rect x={-bundle / 2 - 6} y="-24" width={bundle + 12} height="13" rx="3" className="gland" />
          <rect x={-bundle / 2 - 2} y="-11" width={bundle + 4} height="5" rx="2" className="gland" />
        </g>
        {stages.map((s, i) => (
          <Port key={s.slug} place={places[i]!} k={k} lit={false} front />
        ))}
      </svg>
    </div>
  );
}
