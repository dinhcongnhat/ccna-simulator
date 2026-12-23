import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FitViewOptions, Node, NodeChange } from '@xyflow/react';
import { share } from '@ccna-sim/contracts';
import type { Annotation } from '@ccna-sim/engine';
import type { Rect } from './cableLayout';

export interface XY {
  x: number;
  y: number;
}

interface Input {
  /** Where each device is, as last saved. */
  devices: { id: string; at: XY }[];
  annotations: Annotation[];
  /** The device open in the side panel. */
  selectedId?: string;
  /** Called once per drag, when it ends. */
  onMove: (moves: ReadonlyMap<string, XY>) => void;
  onAnnotations: (next: Annotation[]) => void;
}

interface Size {
  width: number;
  height: number;
}

/** Until a node has been drawn once, it is taken to be this big. */
const TYPICAL: Size = { width: 110, height: 104 };
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** Room around a diagram that fills its canvas. The buttons for zones and notes stand over its top edge. */
export const canvasFit = (tools: boolean): Pick<FitViewOptions, 'padding' | 'minZoom'> => ({ padding: { top: tools ? '60px' : '8%', bottom: '8%', x: '8%' }, minZoom: 0.08 });

export const isInside = (r: Rect, zone: Rect): boolean => r.x + r.w / 2 > zone.x && r.x + r.w / 2 < zone.x + zone.w && r.y + r.h / 2 > zone.y && r.y + r.h / 2 < zone.y + zone.h;
export const rectOf = (a: Annotation): Rect => ({ x: a.at[0], y: a.at[1], w: a.size[0], h: a.size[1] });

/**
 * Nodes or edges for the canvas, with last time's object wherever nothing changed. The canvas draws
 * again only what is a new object, so a drag touches the device in the hand and nothing else.
 */
export function useShared<T>(items: T): T {
  const last = useRef(items);
  return (last.current = share(last.current, items));
}

/**
 * What a canvas of devices, zones and notes needs besides drawing them: how big things are, what
 * is picked, and where things are while they are being dragged. Saved positions change once, when
 * a drag ends, so a drag is one step to save (and to undo).
 */
export function useCanvas({ devices, annotations, selectedId, onMove, onAnnotations }: Input) {
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(new Map());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Changes not saved yet: positions of devices, and whole annotations. */
  const [live, setLive] = useState<{ at: ReadonlyMap<string, XY>; notes: ReadonlyMap<string, Annotation> }>({ at: new Map(), notes: new Map() });
  /** What a zone being dragged takes along, decided when the drag starts. */
  const carried = useRef(new Map<string, { devices: string[]; notes: string[] }>());

  useEffect(() => {
    if (selectedId) setPicked((p) => (p.has(selectedId) ? p : new Set([selectedId])));
  }, [selectedId]);

  const rects = useMemo(
    () =>
      new Map(
        devices.map((d): [string, Rect] => {
          const { x, y } = live.at.get(d.id) ?? d.at;
          const { width, height } = sizes.get(d.id) ?? TYPICAL;
          return [d.id, { x, y, w: Math.round(width), h: Math.round(height) }];
        }),
      ),
    [devices, live.at, sizes],
  );
  const drawn = useMemo(() => annotations.map((a) => live.notes.get(a.id) ?? a), [annotations, live.notes]);

  const now = useRef({ rects, drawn, live, onMove, onAnnotations, annotations });
  now.current = { rects, drawn, live, onMove, onAnnotations, annotations };

  const onNodesChange = useCallback(<N extends Node>(changes: NodeChange<N>[]) => {
    const { rects, drawn, live, onMove, onAnnotations, annotations } = now.current;
    const note = new Map(drawn.map((a) => [a.id, a]));
    const at = new Map(live.at);
    const notes = new Map(live.notes);
    const measured = new Map<string, Size>();
    let moved = false;
    let done = true;
    const direct = new Set(changes.flatMap((c) => (c.type === 'position' ? [c.id] : [])));
    for (const c of changes) {
      if (c.type === 'dimensions' && c.dimensions) {
        const a = note.get(c.id);
        if (!a) measured.set(c.id, { width: c.dimensions.width, height: c.dimensions.height });
        else if (c.resizing !== undefined) {
          notes.set(a.id, { ...(notes.get(a.id) ?? a), size: [Math.round(c.dimensions.width), Math.round(c.dimensions.height)] });
          moved = true;
          done &&= !c.resizing;
        }
      }
      if (c.type !== 'position' || !c.position) continue;
      const to = { x: Math.round(c.position.x), y: Math.round(c.position.y) };
      const a = note.get(c.id);
      moved = true;
      done &&= !c.dragging;
      if (!a) {
        at.set(c.id, to);
        continue;
      }
      const from = notes.get(a.id) ?? a;
      const [dx, dy] = [to.x - from.at[0], to.y - from.at[1]];
      notes.set(a.id, { ...from, at: [to.x, to.y] });
      // Resizing from the left or the top also moves the corner: nothing goes along with that.
      const resized = changes.some((x) => x.type === 'dimensions' && x.id === c.id);
      if (a.type !== 'zone' || a.alone || resized) continue;
      let load = carried.current.get(a.id);
      if (!load) {
        const zone = rectOf(a);
        load = {
          devices: [...rects].filter(([, r]) => isInside(r, zone)).map(([id]) => id),
          notes: drawn.filter((n) => n.id !== a.id && !n.locked && isInside(rectOf(n), zone) && n.size[0] * n.size[1] < a.size[0] * a.size[1]).map((n) => n.id),
        };
        carried.current.set(a.id, load);
      }
      for (const id of load.devices) {
        const r = at.get(id) ?? rects.get(id);
        if (r && !direct.has(id)) at.set(id, { x: r.x + dx, y: r.y + dy });
      }
      for (const id of load.notes) {
        const n = notes.get(id) ?? note.get(id);
        if (n && !direct.has(id)) notes.set(id, { ...n, at: [n.at[0] + dx, n.at[1] + dy] });
      }
    }
    if (measured.size) setSizes((s) => ([...measured].every(([id, m]) => s.get(id)?.width === m.width && s.get(id)?.height === m.height) ? s : new Map([...s, ...measured])));
    if (moved) {
      // Several of these can arrive before the next drawing, so the next one has to see this one.
      if (done) {
        carried.current.clear();
        now.current.live = { at: new Map(), notes: new Map() };
        if (at.size) onMove(at);
        if (notes.size) onAnnotations(annotations.map((a) => notes.get(a.id) ?? a));
      } else now.current.live = { at, notes };
      setLive(now.current.live);
    }
    const picks = changes.flatMap((c) => (c.type === 'select' ? [c] : []));
    if (picks.length)
      setPicked((p) => {
        const next = new Set(p);
        for (const c of picks) {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
        return sameSet(p, next) ? p : next;
      });
  }, []);

  return {
    rects,
    /**
     * Sizes as the canvas measured them. Every node has to carry its own: the canvas hides a node
     * without one until it has measured it again, and then a drag makes all devices blink.
     */
    measured: sizes,
    /** Whether something is being dragged or resized right now. */
    moving: live.at.size > 0 || live.notes.size > 0,
    annotations: drawn,
    picked,
    pick: (ids: string[]) => setPicked(new Set(ids)),
    onNodesChange,
  };
}
