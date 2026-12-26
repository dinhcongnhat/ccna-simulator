import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { PDFDocumentProxy } from 'pdfjs-dist';

type PaperProps = {
  pdf: PDFDocumentProxy;
  number: number;
  onReady: (page: number) => void;
  onError: (page: number) => void;
  preview?: boolean;
};
export function Paper({ pdf, number, onReady, onError, preview }: PaperProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current!;
    let stopped = false;
    let cancel: (() => void) | undefined;
    async function render() {
      const page = await pdf.getPage(number);
      if (stopped) return;
      const natural = page.getViewport({ scale: 1 });
      const width =
        preview || node.clientWidth > 900
          ? 2160
          : Math.min(2160, Math.max(1200, Math.ceil((node.clientWidth * devicePixelRatio) / 400) * 400));
      const viewport = page.getViewport({ scale: width / natural.width });
      node.width = Math.round(viewport.width);
      node.height = Math.round(viewport.height);
      const task = page.render({ canvas: node, viewport });
      cancel = () => task.cancel();
      await task.promise;
      if (!stopped) {
        node.dataset.ready = 'true';
        onReady(number);
      }
    }
    void render().catch(() => {
      if (!stopped) onError(number);
    });
    return () => {
      stopped = true;
      cancel?.();
      delete node.dataset.ready;
    };
  }, [pdf, number, onError, onReady, preview]);
  return <canvas data-sheet={number} aria-label={String(number)} ref={canvas} />;
}

type Direction = 1 | -1;
type Point = { x: number; y: number };
type Props = Omit<PaperProps, 'number'> & {
  first: number;
  spread: boolean;
  width: number;
  height: number;
  change: (n: number) => void;
  vi: boolean;
};
export type TurnHandle = { turn: (dir: Direction) => void };

// Fold along the perpendicular bisector of the corner and the dragged point.
// Clip both sides of the sheet in local coordinates before reflecting the back.
function polygon(width: number, height: number, nx: number, ny: number, edge: number, front: boolean) {
  const points = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ] as const;
  const out: string[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = points[i]!;
    const [u, v] = points[(i + 1) % 4]!;
    const a = nx * x + ny * y - edge,
      b = nx * u + ny * v - edge;
    if (front ? a <= 0 : a >= 0) out.push(x + 'px ' + y + 'px');
    if (a * b < 0) out.push(x + ((u - x) * a) / (a - b) + 'px ' + (y + ((v - y) * a) / (a - b)) + 'px');
  }
  return out.length < 3 ? 'inset(50%)' : 'polygon(' + out.join(',') + ')';
}
export const PageTurn = forwardRef<TurnHandle, Props>(function PageTurn(
  { first, pdf, spread, width, height, change, vi, ...renderer },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const shadow = useRef<HTMLDivElement>(null);
  const motion = useRef<
    | {
        dir: Direction;
        top: boolean;
        front: HTMLElement;
        under: HTMLElement;
        corner: Point;
        point: Point;
        frame: number;
        drag?: Point;
        finishing?: boolean;
      }
    | undefined
  >(undefined);
  const step = spread ? 2 : 1;
  const touch = useRef<(Point & { top: boolean }) | undefined>(undefined);
  const allowed = (dir: Direction) => first + dir * step >= 1 && first + dir * step <= pdf.numPages;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function reset() {
    const m = motion.current;
    if (!m) return;
    cancelAnimationFrame(m.frame);
    m.front.style.clipPath = '';
    m.under.style.visibility = '';
    if (back.current) back.current.hidden = true;
    if (shadow.current) shadow.current.hidden = true;
    motion.current = undefined;
  }
  useLayoutEffect(() => reset, [first, width, height, spread]);
  function start(dir: Direction, top = false) {
    if (motion.current?.finishing || !allowed(dir)) return;
    if (motion.current?.dir === dir && motion.current.top === top) return motion.current;
    reset();
    const group = (n: number) => root.current!.querySelector<HTMLElement>('[data-leaf="' + n + '"]')!;
    const face = group(first).children[spread && dir === 1 ? 1 : 0] as HTMLElement;
    const under = group(first + dir * step);
    const corner = { x: dir === 1 ? width : 0, y: top ? 0 : height };
    const reverse = back.current!;
    reverse.style.clipPath = 'inset(50%)';
    shadow.current!.style.background = '';
    reverse.hidden = false;
    reverse.style.left = spread && dir === 1 ? width + 'px' : '0';
    shadow.current!.style.left = reverse.style.left;
    shadow.current!.hidden = false;
    under.style.visibility = 'visible';
    const other = spread ? under.children[dir === 1 ? 0 : 1]?.querySelector('canvas[data-ready]') : null;
    const mirror = reverse.querySelector('canvas')!;
    mirror.hidden = !(other instanceof HTMLCanvasElement);
    if (other instanceof HTMLCanvasElement) {
      mirror.width = other.width;
      mirror.height = other.height;
      mirror.getContext('2d')?.drawImage(other, 0, 0);
    }
    const m = { dir, top, front: face, under, corner, point: corner, frame: 0 };
    motion.current = m;
    return motion.current;
  }
  function paint(p: Point) {
    const m = motion.current!;
    m.point = p;
    const x = m.corner.x - p.x,
      y = m.corner.y - p.y;
    const d = Math.max(0.01, Math.hypot(x, y));
    if (d < 0.1) return;
    const a = x / d,
      b = y / d,
      k = a * m.corner.x + b * m.corner.y - d / 2;
    const reverse = back.current!,
      shade = shadow.current!;
    m.front.style.clipPath = polygon(width, height, a, b, k, true);
    reverse.style.clipPath = polygon(width, height, a, b, k, false);
    reverse.style.transform =
      'matrix(' + [1 - 2 * a * a, -2 * a * b, -2 * a * b, 1 - 2 * b * b, 2 * a * k, 2 * b * k].join(',') + ')';
    const angle = (Math.atan2(b, a) * 180) / Math.PI + 90;
    const stop = k - Math.min(0, a * width) - Math.min(0, b * height);
    const size = Math.min(58, d * 0.31);
    const ramp = (colors: string) => 'linear-gradient(' + angle + 'deg,' + colors + ')';
    shade.style.background = ramp(
      'transparent ' + (stop - 1) + 'px, #171e304d ' + stop + 'px, transparent ' + (stop + size * 1.4) + 'px',
    );
    reverse.style.setProperty(
      '--bend',
      ramp(
        '#1b203d66 ' +
          stop +
          'px, #fff6 ' +
          (stop + size * 0.39) +
          'px, #23304a1f ' +
          (stop + size) +
          'px,transparent ' +
          (stop + size * 2) +
          'px',
      ),
    );
  }
  function animate(to: Point, ms: number, finish?: boolean) {
    const m = motion.current!;
    cancelAnimationFrame(m.frame);
    m.finishing = finish !== undefined;
    const begin = performance.now(),
      from = m.point;
    function tick(now: number) {
      const t = Math.min(1, Math.max(0, (now - begin) / ms));
      const ease = 1 - (1 - t) ** 3;
      const arc = finish ? (m.top ? 1 : -1) * Math.sin(Math.PI * t) * height * 0.16 : 0;
      paint({ x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease + arc });
      if (t < 1) m.frame = requestAnimationFrame(tick);
      else if (finish !== undefined) {
        reset();
        if (finish) flushSync(() => change(first + m.dir * step));
      }
    }
    m.frame = requestAnimationFrame(tick);
  }
  function turn(dir: Direction) {
    if (!allowed(dir) || motion.current?.finishing) return;
    if (reduce()) {
      reset();
      change(first + dir * step);
      return;
    }
    const m = start(dir, motion.current?.top);
    if (m)
      animate(
        { x: m.corner.x - 2 * dir * width, y: m.corner.y },
        Math.max(210, 480 - (Math.abs(m.point.x - m.corner.x) / width) * 135),
        true,
      );
  }
  useImperativeHandle(ref, () => ({ turn }));
  function retract() {
    const m = motion.current;
    if (m && !m.drag && !m.finishing) animate(m.corner, 165, false);
  }
  function pointer(e: PointerEvent<HTMLDivElement>) {
    const m = motion.current;
    if (m?.finishing) return;
    if (e.type === 'pointermove' && touch.current && !m?.drag) {
      const origin = touch.current;
      const dx = origin.x - e.clientX;
      if (Math.abs(dx) < 6) return;
      const state = start(dx > 0 ? 1 : -1, origin.top);
      if (state) {
        touch.current = undefined;
        state.drag = origin;
      }
      return;
    }
    if (m?.drag) {
      if (reduce()) return;
      cancelAnimationFrame(m.frame);
      const distance = Math.min(width * 1.98, Math.max(1, (m.drag.x - e.clientX) * m.dir * step));
      const tilt = Math.min(
        height * 0.43,
        Math.max(0, (e.clientY - m.drag.y) * (m.top ? 1 : -1)) + Math.min(45, distance * 0.42),
      );
      paint({
        x: m.corner.x - m.dir * distance,
        y: m.corner.y + (m.top ? 1 : -1) * Math.min(distance, tilt) * (1 - distance / (2 * width)),
      });
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    const dir = x > rect.width / 2 ? 1 : -1;
    const hot = Math.min(105, width * 0.21, height * 0.32);
    const corner = Math.min(y, height - y) < hot && Math.min(x, rect.width - x) < hot;
    if (e.type === 'pointerdown') {
      if (e.button !== 0 || !e.isPrimary || (!corner && e.pointerType === 'mouse' && Math.min(x, rect.width - x) > hot)) return;
      if (e.pointerType === 'touch' && !corner) {
        touch.current = { x: e.clientX, y: e.clientY, top: y < height / 2 };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      const state = start(dir, y < height / 2);
      if (!state) return;
      cancelAnimationFrame(state.frame);
      state.drag = { x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.pointerType !== 'mouse' || reduce()) return;
    if (!corner || !allowed(dir)) {
      retract();
      return;
    }
    if (m?.dir === dir && m.top === y < height / 2) return;
    const s = start(dir, y < height / 2);
    if (s) animate({ x: s.corner.x - dir * hot * 0.88, y: s.corner.y + (s.top ? 1 : -1) * hot * 0.66 }, 240);
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    const m = motion.current;
    touch.current = undefined;
    if (!m?.drag) return;
    const dx = (m.drag.x - e.clientX) * m.dir;
    const tap = Math.abs(dx) < 6 && Math.abs(m.drag.y - e.clientY) < 6;
    m.drag = undefined;
    if (e.type === 'pointerup' && (tap || dx > Math.min(width * 0.19, 90))) turn(m.dir);
    else retract();
  }
  return (
    <div
      ref={root}
      className="flip-surface"
      style={{ width: width * step, height }}
      onPointerDown={pointer}
      onPointerMove={pointer}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={retract}
    >
      {[first, first - step, first + step]
        .filter((n) => n > 0 && n <= pdf.numPages)
        .map((n) => (
          <div key={n} data-leaf={n} className="flip-leaf" aria-hidden={n !== first}>
            {(spread ? [n, n + 1] : [n]).map((number) => (
              <div key={number} className="reader-paper" style={{ width, height }}>
                {number <= pdf.numPages ? (
                  <Paper pdf={pdf} number={number} {...renderer} />
                ) : (
                  <span>{vi ? 'Hết học phần' : 'End of module'}</span>
                )}
              </div>
            ))}
          </div>
        ))}
      <div className="flip-shade" ref={shadow} hidden style={{ width, height }} />
      <div className="flip-back" ref={back} hidden style={{ width, height }}>
        <canvas aria-hidden="true" />
      </div>
    </div>
  );
});
