import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Id, PortRef } from '@ccna-sim/contracts';
import { cableTargets, planReplug, suggestCable, withoutCable } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { cableAt, connect, replug } from './actions';
import { cableName, explain } from './messages';

export type StartPlug = (e: ReactPointerEvent, ref: PortRef) => void;

export interface PlugDrag {
  /** The end that stays where it is. */
  fixed: PortRef;
  /** Set when an end of an existing cable is being moved. */
  moving?: { cableId: Id; from: PortRef };
  /** Free ports it fits, keyed `device::port`. */
  targets: Set<string>;
  /** Screen position the cable is drawn from, and the pointer. */
  start: { x: number; y: number };
  at: { x: number; y: number };
  over?: { ref: PortRef; ok: boolean; text: string };
}

const keyOf = (ref: PortRef) => `${ref.deviceId}::${ref.portId}`;
const portUnder = (x: number, y: number): PortRef | undefined => {
  const key = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-port-key]')?.dataset.portKey;
  const [deviceId, portId] = key?.split('::') ?? [];
  return deviceId && portId ? { deviceId, portId } : undefined;
};

/** Pulling a cable from port to port with mouse, pen or finger. A port that is in use gives up its plug. */
export function usePlugDrag(scroller: React.RefObject<HTMLElement | null>) {
  const [drag, setDrag] = useState<PlugDrag>();
  const live = useRef<PlugDrag>(undefined);
  const stop = useRef<() => void>(undefined);
  const dragged = useRef(false);
  useEffect(() => () => stop.current?.(), []);

  const start: StartPlug = useCallback(
    (e, ref) => {
      if (e.button !== 0 || !e.isPrimary || useStudio.getState().cableTool.active) return;
      const from = { x: e.clientX, y: e.clientY };
      const box = e.currentTarget.getBoundingClientRect();
      const id = e.pointerId;
      let frame = 0;
      // Scrolling waits until the pointer has been away from the edges, or a pull that starts near one would run off.
      let armed = false;
      let scrolled = scroller.current?.scrollTop ?? 0;
      dragged.current = false;

      let inRack = true;
      const begin = () => {
        const { runtime, projection } = useStudio.getState();
        const cableId = cableAt(ref);
        const cable = projection.cables.find((c) => c.id === cableId);
        const fixed = cable ? (keyOf(cable.a) === keyOf(ref) ? cable.b : cable.a) : ref;
        const sockets = [...document.querySelectorAll<HTMLElement>('.r2d-stage [data-port-key]')];
        const socket = sockets.find((el) => el.dataset.portKey === keyOf(fixed) && !el.closest('.r2d-zoom'));
        inRack = !socket || Boolean(scroller.current?.contains(socket));
        const p = (cable && socket ? socket.getBoundingClientRect() : undefined) ?? box;
        dragged.current = true;
        live.current = {
          fixed,
          moving: cable && { cableId: cable.id, from: ref },
          targets: new Set(cableTargets(withoutCable(runtime.currentPhysical, cableId), fixed).keys()),
          start: { x: p.left + p.width / 2, y: p.top + p.height / 2 },
          at: from,
        };
      };
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        if (!live.current) {
          if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
          begin();
        }
        const d = live.current!;
        const vi = useUiPrefs.getState().locale === 'vi';
        const state = useStudio.getState().runtime.currentPhysical;
        const ref2 = portUnder(ev.clientX, ev.clientY);
        let over: PlugDrag['over'];
        if (ref2 && keyOf(ref2) !== keyOf(d.moving?.from ?? d.fixed)) {
          const plan = d.moving && planReplug(state, d.moving.cableId, d.moving.from, ref2);
          const fit = plan ? undefined : suggestCable(state, d.fixed, ref2);
          const wire = plan?.ok ? plan.commands.find((c) => c.type === 'cable.connect') : undefined;
          if (fit?.ok) over = { ref: ref2, ok: true, text: cableName(fit.media, vi) };
          else if (wire?.type === 'cable.connect') over = { ref: ref2, ok: true, text: cableName(wire.media, vi) };
          else {
            const error = plan && !plan.ok ? plan.error : fit && !fit.ok ? fit.error : undefined;
            over = { ref: ref2, ok: false, text: error ? explain(error, vi) : '' };
          }
        }
        live.current = { ...d, at: { x: ev.clientX, y: ev.clientY }, over };
        setDrag(live.current);
        autoScroll();
      };
      // Near the top or bottom edge the rack scrolls, so far ports can be reached in one pull.
      const autoScroll = () => {
        cancelAnimationFrame(frame);
        const el = scroller.current;
        const d = live.current;
        if (!el || !d) return;
        const r = el.getBoundingClientRect();
        const step = d.at.y < r.top + 22 && d.at.y > r.top - 60 ? -7 : d.at.y > r.bottom - 22 && d.at.y < r.bottom ? 7 : 0;
        if (!step) armed = true;
        if (!step || !armed) return;
        el.scrollTop += step;
        // The end that is plugged in moves with the rack.
        const by = scrolled - el.scrollTop;
        scrolled = el.scrollTop;
        // What was under the pointer has moved away too.
        if (by) setDrag((live.current = { ...d, over: undefined, start: { x: d.start.x, y: d.start.y + (inRack ? by : 0) } }));
        frame = requestAnimationFrame(autoScroll);
      };
      const end = (commit: boolean) => {
        stop.current?.();
        const d = live.current;
        live.current = undefined;
        setDrag(undefined);
        if (!commit || !d?.over) return;
        if (d.moving) replug(d.moving.cableId, d.moving.from, d.over.ref);
        else connect(d.fixed, d.over.ref);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        // The rack may have scrolled under a pointer that did not move: look again at what is there.
        if (live.current) move(ev);
        end(true);
      };
      const cancel = (ev: PointerEvent) => ev.pointerId === id && end(false);
      const key = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape' || !live.current) return;
        ev.stopPropagation();
        end(false);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key, true);
      stop.current = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key, true);
        stop.current = undefined;
      };
    },
    [scroller],
  );

  /** The click that ends a drag on its own port is not a click. */
  const swallowClick = useCallback(() => {
    const was = dragged.current;
    dragged.current = false;
    return was;
  }, []);
  return { drag, start, swallowClick };
}
