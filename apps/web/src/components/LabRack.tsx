import type { ReactNode } from 'react';

/**
 * The lab library as a rack: one device per blueprint domain, and the device picked slides out of it.
 * Faceplates are drawn here in 250 x 60 units, seen from the front.
 */

const Jack = ({ x, y, lit }: { x: number; y: number; lit?: boolean }) => (
  <g transform={`translate(${x} ${y})`}>
    <rect width="13" height="12" rx="1.5" fill="#0a111c" stroke="#5b738f" strokeWidth=".8" />
    <path d="M3 3h7v5h-2v2h-3v-2h-2z" fill="#02060c" />
    <path d="M4 3.500h5" stroke="#c99a35" strokeWidth="1" />
    {lit !== undefined && <circle cx="6.500" cy="-3" r="1.300" className={lit ? 'lamp' : 'lamp off'} />}
  </g>
);
const Cage = ({ x, y }: { x: number; y: number }) => <path transform={`translate(${x} ${y})`} d="M0 0h16v9h-16zM2.500 2.500h11v4h-11z" fill="#02060c" fillRule="evenodd" stroke="#8298b3" strokeWidth=".9" />;
const Vent = ({ x, w }: { x: number; w: number }) => (
  <g fill="#050b14">
    {Array.from({ length: Math.floor(w / 5) }, (_, c) => Array.from({ length: 8 }, (_, r) => <circle key={`${c}-${r}`} cx={x + c * 5 + (r % 2) * 2.5} cy={11 + r * 5.4} r="1.500" />))}
  </g>
);

const FRONT: Record<string, ReactNode> = {
  // A UPS: everything stands on it.
  '1.0': (
    <>
      <rect x="10" y="10" width="92" height="40" rx="4" fill="#04121f" stroke="#5b738f" />
      <path d="M20 21h30v18h-30zM50 27h4v6h-4z" fill="none" stroke="#5cd6ff" strokeWidth="1.600" />
      <path d="M23 24h5v12h-5zM30 24h5v12h-5zM37 24h5v12h-5z" fill="#5cd6ff" />
      <path d="M66 39v-6M73 39v-11M80 39v-8M87 39v-16" stroke="#5cd6ff" strokeWidth="4" />
      <circle cx="122" cy="30" r="9" fill="#101b2b" stroke="#8298b3" />
      <path d="M122 24v6M118.500 26a5 5 0 1 0 7 0" fill="none" stroke="#35e08f" strokeWidth="1.500" className="lamp" />
      <Vent x={146} w={94} />
    </>
  ),
  // An access switch.
  '2.0': (
    <>
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i}>
          <Jack x={6 + i * 15 + Math.floor(i / 6) * 6} y={14} lit={i % 4 !== 2} />
          <Jack x={6 + i * 15 + Math.floor(i / 6) * 6} y={38} lit={i % 3 !== 1} />
        </g>
      ))}
      {[0, 1].map((i) => [15, 36].map((y) => <Cage key={`${i}${y}`} x={203 + i * 21} y={y} />))}
    </>
  ),
  // A router: air, then module bays.
  '3.0': (
    <>
      <Vent x={8} w={92} />
      {[108, 180].map((x) => (
        <g key={x}>
          <rect x={x} y="9" width="64" height="42" rx="2" fill="#1b2a3f" stroke="#5b738f" strokeWidth=".9" />
          <circle cx={x + 5} cy="14" r="1.800" fill="#8298b3" />
          <circle cx={x + 59} cy="46" r="1.800" fill="#8298b3" />
          <Jack x={x + 10} y={26} lit />
          <Jack x={x + 26} y={26} lit={x < 150} />
          <Cage x={x + 43} y={28} />
        </g>
      ))}
    </>
  ),
  // A firewall: a red band and a small display.
  '4.0': (
    <>
      <path d="M0 26h64l10 8h176v5h-179l-10-8h-61z" fill="#e23d4f" />
      <rect x="8" y="8" width="50" height="14" rx="2" fill="#04121a" stroke="#5b738f" strokeWidth=".8" />
      <path d="M13 15h16M33 15h6M43 15h10" stroke="#35e08f" strokeWidth="1.600" className="lamp" />
      {Array.from({ length: 6 }, (_, i) => (
        <Jack key={i} x={92 + i * 17} y={14} lit={i < 4} />
      ))}
      <Cage x={204} y={16} />
      <Cage x={225} y={16} />
      <Vent x={92} w={0} />
      <path d="M12 47h40M92 47h148" stroke="#050b14" strokeWidth="4" strokeDasharray="2 4" />
    </>
  ),
  // A server: drive bays.
  '5.0': (
    <>
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i} transform={`translate(${6 + i * 34} 8)`}>
          <rect width="31" height="44" rx="2" fill="#16243a" stroke="#5b738f" strokeWidth=".9" />
          <path d="M5 7h21M5 11h21M5 15h21M5 19h21M5 23h21" stroke="#050b14" strokeWidth="2" />
          <rect x="4" y="31" width="23" height="8" rx="1.500" fill="#33475f" />
          <circle cx="23" cy="35" r="1.500" className={i === 4 ? 'lamp off' : 'lamp'} />
        </g>
      ))}
      <circle cx="227" cy="22" r="7" fill="#0a111c" stroke="#4a90ff" strokeWidth="1.500" />
      <path d="M227 18v4" stroke="#4a90ff" strokeWidth="1.600" />
      <rect x="219" y="37" width="16" height="6" rx="1" fill="#02060c" stroke="#5b738f" strokeWidth=".8" />
    </>
  ),
};

export interface RackUnit {
  domain: string;
  name: string;
  done: number;
  total: number;
}

export function LabRack({ units, picked, onPick, label, noun }: { units: RackUnit[]; picked?: string; onPick: (domain: string) => void; label: string; noun: string }) {
  return (
    <div className="lab-rack" role="group" aria-label={label}>
      {units.map((u) => (
        <button key={u.domain} type="button" className="rack-unit" data-testid={`domain-${u.domain}`} aria-pressed={picked === u.domain} disabled={!u.total} onClick={() => onPick(u.domain)}>
          <span className="rack-name">
            <strong>{u.name}</strong>
            <small>
              {u.done}/{u.total} {noun}
            </small>
          </span>
          <svg viewBox="0 0 250 60" aria-hidden="true">
            {FRONT[u.domain] ?? FRONT['5.0']}
          </svg>
        </button>
      ))}
    </div>
  );
}
