import { useEffect, useRef, useState } from 'react';
import type { PortRef } from '@ccna-sim/contracts';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { Glyph } from '../../components/Glyph';
import { dropHeld } from './actions';
import { explain } from './messages';
import { plugHint, portKeyOf, portUnder, room3d, type PlugHint } from './plugHint';
import { useHand } from './room3d/state';

/** Where a port is on the screen, if any view shows it. */
function socketAt(ref: PortRef) {
  const all = [...document.querySelectorAll<HTMLElement>(`[data-port-key="${CSS.escape(portKeyOf(ref))}"]`)];
  const boxes = all.map((el) => {
    const r = el.getBoundingClientRect();
    const view = el.closest('.r2d-scroll, .r2d-bench, .r2d-zoom')?.getBoundingClientRect();
    const seen = r.width > 0 && (!view || (r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right));
    return seen ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined;
  });
  return boxes.find(Boolean) ?? room3d.where?.(ref);
}

/** The cable in the hand: drawn from its plugged end to the pointer, with what the port under it would take. */
export function HeldCable() {
  const { cableTool, runtime, projection, viewMode } = useStudio();
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const source = cableTool.active ? cableTool.source : undefined;
  const pointer = useRef({ x: 0, y: 0, mouse: false });
  const [, redraw] = useState(0);
  const [over, setOver] = useState<PlugHint>();

  useEffect(() => {
    const track = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY, mouse: e.pointerType !== 'touch' };
    };
    window.addEventListener('pointermove', track, { passive: true });
    window.addEventListener('pointerdown', track, { passive: true, capture: true });
    return () => {
      window.removeEventListener('pointermove', track);
      window.removeEventListener('pointerdown', track, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (!source) return setOver(undefined);
    let frame = 0;
    const look = () => {
      frame = 0;
      const { runtime: now, cableTool: tool } = useStudio.getState();
      const ref = portUnder(pointer.current.x, pointer.current.y);
      const home = ref && [tool.source, tool.moving?.from].some((r) => r && portKeyOf(r) === portKeyOf(ref));
      setOver(ref && !home && tool.source ? plugHint(now.currentPhysical, tool.source, tool.moving, ref, vi) : undefined);
      redraw((n) => n + 1);
    };
    const soon = () => (frame ||= requestAnimationFrame(look));
    soon();
    window.addEventListener('pointermove', soon, { passive: true });
    window.addEventListener('scroll', soon, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', soon);
      window.removeEventListener('scroll', soon, { capture: true });
    };
  }, [source, cableTool.moving, runtime, projection.revision, vi]);

  // The diagram draws it from device to device.
  if (!source || !pointer.current.mouse || viewMode === 'logical-2d') return null;
  // Over a socket the end jumps in, as the plug would.
  const { x, y } = (over && room3d.over && room3d.where?.(over.ref)) ?? pointer.current;
  const from = socketAt(source);
  const tone = over ? (over.ok ? ' ok' : ' no') : '';
  return (
    <div className={`held-cable${tone}`} aria-hidden="true" data-testid="held-cable">
      <svg>
        {from && <path d={`M${from.x} ${from.y}Q${(from.x + x) / 2} ${Math.max(from.y, y) + 46} ${x} ${y}`} />}
        <circle cx={x} cy={y} r={5} />
      </svg>
      {over?.text && (
        <span style={x > innerWidth - 300 ? { right: innerWidth - x + 14, top: y + 14 } : { left: x + 14, top: y + 14 }}>{over.text}</span>
      )}
    </div>
  );
}

/** What is in the hand and the ways out, floating over the picture so nothing moves. */
export function HeldBar() {
  const { cableTool, projection, lastError, stopCableTool, viewMode } = useStudio();
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { source, moving } = cableTool;
  // While the button is down the cable itself says it all, and nothing may cover the ports.
  const pulling = useHand((s) => s.pulling);
  if (!cableTool.active || !cableTool.held || !source || pulling) return null;
  const next = viewMode === 'logical-2d' ? (vi ? 'Bấm thiết bị cần nối.' : 'Click the other device.') : vi ? 'Bấm vào cổng muốn cắm.' : 'Click the port to plug it into.';
  const name = (ref: PortRef) => {
    const d = projection.devices.find((x) => x.id === ref.deviceId);
    const p = d?.ports.find((x) => x.id === ref.portId);
    return `${d?.hostname ?? ref.deviceId} ${p?.nativeName ?? p?.label ?? ref.portId}`;
  };
  return (
    <div className={`held-bar${lastError ? ' no' : ''}`} role="status" data-testid="held-bar">
      <Glyph name="cable" size={18} />
      <span>
        {lastError ? (
          explain(lastError, vi)
        ) : moving ? (
          <>
            {vi ? 'Đang cầm đầu dây rút từ' : 'Holding the plug from'} <b>{name(moving.from)}</b>
            {vi ? ', đầu kia ở' : ', other end in'} <b>{name(source)}</b>. {next}
          </>
        ) : (
          <>
            {vi ? 'Đang kéo dây mới từ' : 'New cable from'} <b>{name(source)}</b>. {next}
          </>
        )}
      </span>
      <button type="button" data-testid="held-back" onClick={stopCableTool}>
        {moving ? (vi ? 'Cắm lại chỗ cũ' : 'Put it back') : vi ? 'Bỏ dây' : 'Let go'} <kbd>Esc</kbd>
      </button>
      {moving && (
        <button type="button" data-testid="held-unplug" onClick={dropHeld}>
          {vi ? 'Rút hẳn' : 'Unplug it'} <kbd>Del</kbd>
        </button>
      )}
    </div>
  );
}
