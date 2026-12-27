import type { CableMedia } from '@ccna-sim/contracts';

export type CableKind = CableMedia | 'auto';

/** The jackets, as the drawings, the 3D room and the wiring lists show them. */
export const JACKET: Record<CableKind, string> = {
  auto: '#64748b',
  'copper-straight': '#2f7df6',
  'copper-crossover': '#f08a24',
  console: '#38bdf8',
  power: '#1f2630',
  'sfp-dac': '#2b313c',
  'fiber-sm': '#f5c518',
  'fiber-mm': '#17c3ce',
  stack: '#4a5468',
};

const GOLD = '#e3b341';
const METAL = '#c3ccd8';
const EDGE = '#5b6778';

/** A jacket with a light side, and an outline that keeps the dark ones visible on a dark page. */
function Wire({ d, color, width }: { d: string; color: string; width: number }) {
  return (
    <g fill="none" strokeLinecap="round">
      <path d={d} stroke="var(--cable-edge)" strokeWidth={width + 1.4} />
      <path d={d} stroke={color} strokeWidth={width} />
      <path d={d} stroke="#fff" strokeOpacity={0.38} strokeWidth={width * 0.26} transform={`translate(0 ${-width * 0.2})`} />
    </g>
  );
}

/** Clear plug, gold contacts, latch on top. `flip` draws the right-hand end. */
function Rj45({ boot, flip }: { boot: string; flip?: boolean }) {
  return (
    <g transform={flip ? 'translate(64 0) scale(-1 1)' : undefined}>
      <rect x="2" y="10" width="13" height="11" rx="1.6" fill="#e8eef6" stroke={EDGE} />
      {[12.2, 14.2, 16.2, 18.2].map((y) => (
        <path key={y} d={`M3.2 ${y}h5`} stroke={GOLD} strokeWidth="1.1" />
      ))}
      <path d="M5 10V7.6h7V10" fill="#d4dde9" stroke={EDGE} />
      <path d="M15 11.4h4.6l3 2v4.2l-3 2H15z" fill={boot} stroke={EDGE} strokeWidth=".7" />
    </g>
  );
}

function Lc({ boot, y, flip }: { boot: string; y: number; flip?: boolean }) {
  return (
    <g transform={`${flip ? 'translate(64 0) scale(-1 1) ' : ''}translate(0 ${y})`}>
      <rect x="1.5" y="1.6" width="4" height="2.8" rx=".5" fill="#f5f0e6" stroke={EDGE} strokeWidth=".6" />
      <rect x="5" y="0" width="9.5" height="6" rx="1" fill={boot} stroke={EDGE} strokeWidth=".7" />
      <path d="M7 0l5-2.2" stroke={boot} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M14.5 1.4l6 .8v1.6l-6 .8z" fill={boot} stroke={EDGE} strokeWidth=".5" />
    </g>
  );
}

function Sfp({ flip }: { flip?: boolean }) {
  return (
    <g transform={flip ? 'translate(64 0) scale(-1 1)' : undefined}>
      <rect x="1.5" y="10" width="17" height="11" rx="1.2" fill={METAL} stroke={EDGE} />
      <path d="M1.5 13.4h7M1.5 17.6h7" stroke={GOLD} strokeWidth="1.2" />
      <path d="M11 10v11" stroke={EDGE} strokeWidth=".6" />
      <path d="M18.5 12h3.4a2 2 0 0 1 0 7h-3.4" fill="none" stroke="#3b82f6" strokeWidth="1.5" />
    </g>
  );
}

function StackPlug({ flip }: { flip?: boolean }) {
  return (
    <g transform={flip ? 'translate(64 0) scale(-1 1)' : undefined}>
      <rect x="1" y="11.4" width="5" height="8.2" rx=".8" fill={GOLD} stroke={EDGE} strokeWidth=".6" />
      <rect x="5" y="7.6" width="13" height="15.8" rx="2" fill={METAL} stroke={EDGE} />
      <circle cx="8.6" cy="10.4" r="1.5" fill="#8995a5" stroke={EDGE} strokeWidth=".5" />
      <circle cx="8.6" cy="20.6" r="1.5" fill="#8995a5" stroke={EDGE} strokeWidth=".5" />
      <rect x="11.6" y="12" width="4.4" height="7" rx="1" fill="#0f766e" />
    </g>
  );
}

function drawing(kind: CableKind) {
  const c = JACKET[kind];
  switch (kind) {
    case 'copper-straight':
      return (<><Wire d="M21 15.5C28 15.5 27 25 32 25s4-9.5 11-9.5" color={c} width={4} /><Rj45 boot={c} /><Rj45 boot={c} flip /></>);
    case 'copper-crossover':
      return (
        <>
          <Wire d="M21 13.2C28 13.2 36 21.6 43 21.6" color={c} width={2.6} />
          <Wire d="M21 18.6C28 18.6 36 10 43 10" color="#2ea36b" width={2.6} />
          <Rj45 boot={c} />
          <g transform="translate(0 .4)"><Rj45 boot={c} flip /></g>
        </>
      );
    case 'console':
      return (
        <>
          <Wire d="M21 15.5C28 15.5 27 24 33 24s5-8.5 10-8.5" color={c} width={4.6} />
          <Rj45 boot={c} />
          <path d="M43 12.4h4.4v6.2H43z" fill={c} stroke={EDGE} strokeWidth=".7" />
          <path d="M47.4 8.4h9.2l5.4 2.2v9.8l-5.4 2.2h-9.2z" fill={METAL} stroke={EDGE} />
          {[11.6, 14.1, 16.6, 19.1].map((y) => <circle key={y} cx="56" cy={y} r=".9" fill="#334155" />)}
          {[12.9, 15.4, 17.9].map((y) => <circle key={y} cx="59" cy={y} r=".9" fill="#334155" />)}
        </>
      );
    case 'power':
      return (
        <>
          <Wire d="M19 15.5C28 15.5 26 25 33 25s5-9.5 13-9.5" color={c} width={5.4} />
          <path d="M3.6 8.6h9.2l5.2 3.4v7l-5.2 3.4H3.6A1.6 1.6 0 0 1 2 20.8V10.2a1.6 1.6 0 0 1 1.6-1.6z" fill="#2b3440" stroke="var(--cable-edge)" />
          {[12, 15.5, 19].map((y) => <path key={y} d={`M4.4 ${y}h4`} stroke="#c9d3df" strokeWidth="1.3" />)}
          <path d="M46 11l4-1.6h5.6v12.2H50L46 20z" fill="#2b3440" stroke="var(--cable-edge)" />
          {[11.6, 15.5, 19.4].map((y) => <path key={y} d={`M55.6 ${y}h6`} stroke={GOLD} strokeWidth="1.6" />)}
        </>
      );
    case 'sfp-dac':
      return (<><Wire d="M20 15.5C28 15.5 27 24.5 32 24.5s4-9 12-9" color={c} width={4.4} /><Sfp /><Sfp flip /></>);
    case 'fiber-sm':
    case 'fiber-mm': {
      const plug = kind === 'fiber-sm' ? '#2f6fd6' : '#d9cdb4';
      return (
        <>
          <Wire d="M20 10.6C28 10.6 27 20.4 32 20.4s4-9.8 12-9.8" color={c} width={1.9} />
          <Wire d="M20 19.6C28 19.6 27 27 32 27s4-7.4 12-7.4" color={c} width={1.9} />
          {[7.6, 16.6].map((y) => <Lc key={y} boot={plug} y={y} />)}
          {[7.6, 16.6].map((y) => <Lc key={y} boot={plug} y={y} flip />)}
        </>
      );
    }
    case 'stack':
      return (<><Wire d="M18 15.5C27 15.5 26 24.5 32 24.5s5-9 14-9" color={c} width={7} /><StackPlug /><StackPlug flip /></>);
    case 'auto':
      return (
        <>
          <Wire d="M8 21C16 21 14 9 22 9" color={JACKET['copper-straight']} width={3} />
          <Wire d="M8 26C20 26 18 15 28 15" color={JACKET['fiber-sm']} width={2.2} />
          <Wire d="M36 24C44 24 46 21 56 21" color={JACKET['fiber-mm']} width={2.2} />
          <path d="M40 3.4l2.3 5.5 5.5 2.3-5.5 2.3L40 19l-2.3-5.5-5.5-2.3 5.5-2.3z" fill="#f5c518" stroke={EDGE} strokeWidth=".7" />
          <path d="M52 6l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z" fill="#8b7cf6" />
        </>
      );
  }
}

/** A cable with the plugs at its ends, so it is known at a glance. Decoration: the name stands beside it. */
export function CableIcon({ kind, size = 48 }: { kind: CableKind; size?: number }) {
  return (
    <svg className="cable-icon" width={size} height={size / 2} viewBox="0 0 64 32" aria-hidden="true" data-cable={kind}>
      {drawing(kind)}
    </svg>
  );
}
