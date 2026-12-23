import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import type { Id, PortRef } from '@ccna-sim/contracts';
import { cableTargets, withoutCable } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { cableAt, connect, replug } from './actions';
import { plugHint, portKeyOf as keyOf, portUnder, type PlugHint } from './plugHint';

export type StartPlug = (e: ReactPointerEvent, ref: PortRef) => void;

export interface PlugDrag {
  /** The end that stays where it is. */
  fixed: PortRef;
  /** Set when an end of an existing cable is being moved. */
  moving?: { cableId: Id; from: PortRef };
  /** Free ports it fits, keyed `device::port`. */
  targets: Set<string>;
}
/** The cable in the hand: where on the screen it is drawn from, the pointer, and what would come of letting go there. */
export interface PlugTip {
  start: { x: number; y: number };
  at: { x: number; y: number };
  over?: PlugHint;
}
/** Kept apart from the rest: it changes with every movement, and then only the cable is drawn again, not the racks. */
export const usePlugTip = create<{ tip?: PlugTip }>(() => ({}));

/** Pulling a cable from port to port with mouse, pen or finger. A port that is in use gives up its plug. */
export function usePlugDrag(scroller: React.RefObject<HTMLElement | null>) {
  const [drag, setDrag] = useState<PlugDrag>();
  const live = useRef<PlugDrag & PlugTip>(undefined);
  const stop = useRef<() => void>(undefined);
  const dragged = useRef(false);
  useEffect(
    () => () => {
      stop.current?.();
      usePlugTip.setState({ tip: undefined });
    },
    [],
  );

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
      let across = scroller.current?.scrollLeft ?? 0;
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
        setDrag(live.current);
      };
      const show = (tip: PlugDrag & PlugTip) => {
        live.current = tip;
        usePlugTip.setState({ tip });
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
        const over = ref2 && keyOf(ref2) !== keyOf(d.moving?.from ?? d.fixed) ? plugHint(state, d.fixed, d.moving, ref2, vi) : undefined;
        show({ ...d, at: { x: ev.clientX, y: ev.clientY }, over });
        autoScroll();
      };
      // Near an edge the racks scroll, so far ports can be reached in one pull.
      const autoScroll = () => {
        cancelAnimationFrame(frame);
        const el = scroller.current;
        const d = live.current;
        if (!el || !d) return;
        const r = el.getBoundingClientRect();
        const step = d.at.y < r.top + 22 && d.at.y > r.top - 60 ? -7 : d.at.y > r.bottom - 22 && d.at.y < r.bottom ? 7 : 0;
        const inside = d.at.y > r.top && d.at.y < r.bottom;
        const aside = inside && d.at.x < r.left + 26 && d.at.x > r.left - 40 ? -9 : inside && d.at.x > r.right - 26 && d.at.x < r.right + 40 ? 9 : 0;
        if (!step && !aside) armed = true;
        if ((!step && !aside) || !armed) return;
        el.scrollTop += step;
        el.scrollLeft += aside;
        // The end that is plugged in moves with the rack.
        const by = scrolled - el.scrollTop;
        const byX = across - el.scrollLeft;
        scrolled = el.scrollTop;
        across = el.scrollLeft;
        // What was under the pointer has moved away too.
        if (by || byX) show({ ...d, over: undefined, start: { x: d.start.x + (inRack ? byX : 0), y: d.start.y + (inRack ? by : 0) } });
        frame = requestAnimationFrame(autoScroll);
      };
      const end = (commit: boolean) => {
        stop.current?.();
        const d = live.current;
        live.current = undefined;
        setDrag(undefined);
        usePlugTip.setState({ tip: undefined });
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
