import { useRef } from 'react';
import type { Id, ProjectedDevice, Rack, Stand } from '@ccna-sim/contracts';
import { BENCH, POLE, rackFootprint, roomOn, rowsOf, standFootprint, type Footprint } from '@ccna-sim/lab-domain';
import { useUiPrefs } from '../../i18n/locale';
import { Glyph } from '../../components/Glyph';
import { onFloor } from './room3d/floor';
import { useHand } from './room3d/state';

/** The desks and camera poles of the room: a card for the picked one, and the floor plan on which they are arranged. */

/** What can be done with the picked desk or pole. It stands next to it in the picture. */
export function StandCard({ stand, name, card, onAdd, onWiden, onPlan, onRemove }: { stand: Stand; name: string; card: React.RefObject<HTMLDivElement | null>; onAdd: () => void; onWiden: (by: 1 | -1) => void; onPlan: () => void; onRemove: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const desk = stand.kind === 'desk';
  const n = rowsOf(stand).flat().length;
  const columns = stand.columns ?? 4;
  const full = stand.items.length >= roomOn(stand);
  const what = desk ? (vi ? 'thiết bị' : n === 1 ? 'device' : 'devices') : n === 1 || vi ? 'camera' : 'cameras';
  return (
    <div className="r3d-actions" role="toolbar" aria-label={name} data-testid="r3d-stand" ref={card}>
      <strong>{name}</strong>
      <small className="r3d-device-line">
        {n ? `${n} ${what}` : vi ? 'Còn trống' : 'Empty'} · {vi ? 'kéo để dời chỗ' : 'drag to move it'}
      </small>
      <div>
        <button type="button" className="btn-primary" data-testid="stand-add" disabled={full} title={full ? (vi ? 'Đã hết chỗ' : 'It is full') : undefined} onClick={onAdd}>
          <Glyph name="plus" size={14} /> {desk ? (vi ? 'Thiết bị' : 'Device') : 'Camera'}
        </button>
        <span className="r3d-tools">
          {desk && (
            <>
              <button type="button" className="btn-icon" data-testid="stand-narrower" disabled={columns <= BENCH.minColumns} aria-label={vi ? 'Thu ngắn bàn' : 'Make the desk narrower'} title={vi ? 'Thu ngắn bàn' : 'Make the desk narrower'} onClick={() => onWiden(-1)}>
                <Glyph name="minus" size={15} />
              </button>
              <button type="button" className="btn-icon" data-testid="stand-wider" disabled={columns >= BENCH.maxColumns} aria-label={vi ? 'Nối dài bàn' : 'Make the desk wider'} title={vi ? 'Nối dài bàn' : 'Make the desk wider'} onClick={() => onWiden(1)}>
                <Glyph name="plus" size={15} />
              </button>
            </>
          )}
          <button type="button" className="btn-icon" data-testid="stand-plan" aria-label={vi ? 'Mở mặt bằng' : 'Open the floor plan'} title={vi ? 'Mở mặt bằng' : 'Open the floor plan'} onClick={onPlan}>
            <Glyph name="move" size={15} />
          </button>
          <button type="button" className="btn-icon" data-testid="stand-remove" aria-label={vi ? `Bỏ ${name}` : `Remove ${name}`} title={vi ? `Bỏ ${name}` : `Remove ${name}`} onClick={onRemove}>
            <Glyph name="trash" size={15} />
          </button>
        </span>
      </div>
    </div>
  );
}

/** How wide it is on the screen. */
export const PLAN_PX = 400;
/** How far around everything the plan reaches, and one step of the arrow keys. */
const AROUND_MM = 2200;
const STEP_MM = 100;

/** The room from above. Desks and poles are pulled to their place, or moved with the arrow keys. */
export function RoomPlan({
  racks,
  stands,
  devices,
  limits,
  arranged,
  nameOf,
  onPick,
  onHold,
  onDrop,
  onAdd,
  onReset,
  onClose,
}: {
  racks: readonly Rack[];
  stands: readonly Stand[];
  devices: readonly ProjectedDevice[];
  limits: Footprint;
  /** Somebody put things where they are, so there is a way back. */
  arranged: boolean;
  nameOf: (id: Id) => string;
  onPick: (id: Id) => void;
  onHold: (id: Id, at: Stand['at']) => void;
  onDrop: (put: boolean) => void;
  onAdd: (kind: Stand['kind']) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const picked = useHand((s) => s.stand);
  const floor = useHand((s) => s.floor);
  const plan = useRef<SVGSVGElement>(null);
  const pull = useRef<{ id: Id; pointer: number; dx: number; dy: number; from: { x: number; y: number }; moved: boolean }>(undefined);

  const spots = [...racks.map(rackFootprint), ...stands.map(standFootprint)];
  const left = Math.max(limits.left, Math.min(...spots.map((f) => f.left), 0) - AROUND_MM);
  const right = Math.min(limits.right, Math.max(...spots.map((f) => f.right), 0) + AROUND_MM);
  const [back, front] = [limits.back - 400, limits.front + 200];
  const [wide, deep] = [right - left, front - back];
  /** Millimetres of the room in one pixel, for letters and lines that stay as large. */
  const px = wide / PLAN_PX;

  const spotAt = (e: React.PointerEvent) => {
    const to = plan.current?.getScreenCTM()?.inverse();
    const p = to && new DOMPoint(e.clientX, e.clientY).matrixTransform(to);
    return p && { x: p.x, y: p.y };
  };
  const inside: Footprint = { ...limits, left: Math.max(limits.left, left), right: Math.min(limits.right, right) };
  const piece = (stand: Stand) => ({
    role: 'button',
    tabIndex: 0,
    'data-testid': `plan-${stand.id}`,
    'aria-label': nameOf(stand.id),
    'aria-pressed': picked === stand.id,
    onPointerDown: (e: React.PointerEvent<SVGGElement>) => {
      const p = spotAt(e);
      if (!p || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      onPick(stand.id);
      pull.current = { id: stand.id, pointer: e.pointerId, dx: stand.at[0] - p.x, dy: stand.at[1] - p.y, from: { x: e.clientX, y: e.clientY }, moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const now = pull.current;
      const p = now && spotAt(e);
      if (!now || !p || e.pointerId !== now.pointer) return;
      now.moved ||= Math.hypot(e.clientX - now.from.x, e.clientY - now.from.y) > 4;
      if (now.moved) onHold(now.id, onFloor([p.x + now.dx, p.y + now.dy], inside));
    },
    onPointerUp: () => {
      if (pull.current?.moved) onDrop(true);
      pull.current = undefined;
    },
    onPointerCancel: () => {
      if (pull.current?.moved) onDrop(false);
      pull.current = undefined;
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        return onPick(stand.id);
      }
      if (!by) return;
      // The arrows move the picture otherwise.
      e.preventDefault();
      e.stopPropagation();
      onPick(stand.id);
      onHold(stand.id, onFloor([stand.at[0] + by[0] * STEP_MM, stand.at[1] + by[1] * STEP_MM], limits));
      onDrop(true);
    },
  });

  return (
    <section className="r3d-plan" aria-label={vi ? 'Mặt bằng phòng' : 'Floor plan'} data-testid="r3d-plan" style={{ maxWidth: PLAN_PX }}>
      <header>
        <strong>{vi ? 'Mặt bằng' : 'Floor plan'}</strong>
        <button type="button" data-testid="plan-add-desk" onClick={() => onAdd('desk')}>
          <Glyph name="plus" size={13} /> {vi ? 'Bàn' : 'Desk'}
        </button>
        <button type="button" data-testid="plan-add-pole" onClick={() => onAdd('pole')}>
          <Glyph name="plus" size={13} /> {vi ? 'Cột camera' : 'Camera pole'}
        </button>
        {arranged && (
          <button type="button" data-testid="plan-reset" title={vi ? 'Gom về một bàn, cột đứng cạnh bàn' : 'Back to one desk with the poles beside it'} onClick={onReset}>
            {vi ? 'Xếp lại' : 'Reset'}
          </button>
        )}
        <button type="button" className="btn-icon" aria-label={vi ? 'Đóng' : 'Close'} onClick={onClose}>
          <Glyph name="close" size={14} />
        </button>
      </header>
      <svg ref={plan} viewBox={`${left} ${back} ${wide} ${deep}`} style={{ aspectRatio: `${wide} / ${deep}` }}>
        <defs>
          <pattern id="plan-tiles" width="600" height="600" patternUnits="userSpaceOnUse">
            <path d="M600 0H0V600" fill="none" className="plan-tile" strokeWidth={px} />
          </pattern>
        </defs>
        <rect x={left} y={back} width={wide} height={deep} fill="url(#plan-tiles)" />
        <rect x={left} y={back} width={wide} height={px * 4} className="plan-wall" />
        {racks.map((r) => {
          const f = rackFootprint(r);
          return (
            <g key={r.id} className="plan-rack">
              <rect x={f.left} y={f.back} width={f.right - f.left} height={f.front - f.back} rx={px * 2} />
              <text x={(f.left + f.right) / 2} y={(f.back + f.front) / 2} fontSize={px * 10}>
                {r.label.replace(/^RACK /, '')}
              </text>
            </g>
          );
        })}
        {stands.map((s) => {
          const held = floor?.id === s.id ? floor : undefined;
          const at = held?.at ?? s.at;
          const f = standFootprint({ ...s, at });
          const look = `plan-stand${picked === s.id ? ' on' : ''}${held && !held.free ? ' no' : ''}`;
          if (s.kind === 'desk') {
            const columns = s.columns ?? 4;
            return (
              <g key={s.id} className={look} {...piece(s)}>
                <rect x={f.left} y={f.back} width={f.right - f.left} height={f.front - f.back} rx={px * 3} />
                {/* What stands on the shelves is drawn in rows of its own. */}
                {rowsOf(s).map((row, i) => {
                  const [x, y] = [f.left + 30 + BENCH.pitchMm * ((i % columns) + 0.5), f.back + 85 + Math.floor(i / columns) * 105];
                  // A pile is as many flat machines as lie on each other.
                  if (row.length > 1) return row.slice(0, 5).map((id, k) => <rect key={id} x={x - px * 6} y={y + px * (1.5 - k * 2.4)} width={px * 12} height={px * 1.6} rx={px * 0.5} className="plan-thing" />);
                  return <circle key={row[0]} cx={x} cy={y} r={px * 2} className="plan-thing" />;
                })}
                <text x={at[0]} y={f.front - 170} fontSize={px * 12}>
                  {nameOf(s.id)}
                </text>
              </g>
            );
          }
          return (
            <g key={s.id} className={look} {...piece(s)}>
              {s.items.map((id) => {
                const aim = devices.find((d) => d.id === id)?.aim;
                if (!aim) return null;
                // At 0 it looks away from the viewer, which is up on the plan.
                const turn = (aim.pan * Math.PI) / 180;
                const half = 0.42 / aim.zoom;
                const [a, b] = [turn - half, turn + half].map((t) => `${at[0] + Math.sin(t) * 1500} ${at[1] - Math.cos(t) * 1500}`);
                return <path key={id} className="plan-sight" d={`M${at[0]} ${at[1]}L${a}A1500 1500 0 0 1 ${b}Z`} />;
              })}
              {/* Larger than life, to be taken with a finger. */}
              <circle cx={at[0]} cy={at[1]} r={Math.max(px * 16, POLE.baseMm / 2)} className="plan-grip" />
              <circle cx={at[0]} cy={at[1]} r={Math.max(px * 7, POLE.baseMm / 2)} />
              <text x={at[0]} y={at[1] + Math.max(px * 7, POLE.baseMm / 2) + px * 12} fontSize={px * 11}>
                {nameOf(s.id)}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
