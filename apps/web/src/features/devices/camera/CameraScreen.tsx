import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { CAMERA_AIM_LIMITS, CAMERA_LENS_DEG, cameraAim, type CameraAim, type CameraStream, type Topology } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';

const CameraView = lazy(() => import('../../rack/room3d/CameraView'));

const STEP = 8;
const ZOOM = 1.35;
/** Between two orders to the camera while a hand keeps turning it. */
const ORDER_MS = 160;
const two = (n: number) => String(n).padStart(2, '0');

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time>
      {now.getFullYear()}-{two(now.getMonth() + 1)}-{two(now.getDate())} {two(now.getHours())}:{two(now.getMinutes())}:{two(now.getSeconds())}
    </time>
  );
}

/** The picture of a camera, with what turns it: dragging, the buttons, or the arrow keys. */
export function CameraScreen({ network, stream, vi, onAim }: { network: Topology; stream: CameraStream; vi: boolean; /** Sends the camera there. */ onAim: (aim: CameraAim) => void }) {
  const t = (v: string, e: string) => (vi ? v : e);
  const root = useRef<HTMLDivElement>(null);
  // While a hand turns it the picture goes along at once; the camera hears of it a few times a second.
  const [wanted, setWanted] = useState<CameraAim>();
  const aim = wanted ?? stream;
  const order = useRef<{ aim?: CameraAim; timer: number; last: number }>({ timer: 0, last: 0 });
  const drag = useRef<{ x: number; y: number; from: CameraAim }>(undefined);
  const send = useRef(onAim);
  send.current = onAim;

  const flush = useCallback(() => {
    const o = order.current;
    window.clearTimeout(o.timer);
    o.timer = 0;
    const next = o.aim;
    if (!next) return;
    o.aim = undefined;
    o.last = performance.now();
    send.current(next);
    if (!drag.current) setWanted(undefined);
  }, []);
  useEffect(() => flush, [flush]);
  const turn = (change: Partial<CameraAim>, from: CameraAim = order.current.aim ?? aim) => {
    const next = cameraAim(change, { pan: from.pan, tilt: from.tilt, zoom: from.zoom });
    if (!next) return;
    const o = order.current;
    o.aim = next;
    setWanted(next);
    if (!o.timer) o.timer = window.setTimeout(flush, Math.max(0, ORDER_MS - (performance.now() - o.last)));
  };
  const by = (pan: number, tilt: number) => {
    const from = order.current.aim ?? aim;
    const step = STEP / from.zoom;
    turn({ pan: from.pan + pan * step, tilt: from.tilt + tilt * step }, from);
  };
  const zoom = (factor: number) => turn({ zoom: (order.current.aim ?? aim).zoom * factor });
  const keys: Record<string, () => void> = {
    ArrowLeft: () => by(-1, 0),
    ArrowRight: () => by(1, 0),
    ArrowUp: () => by(0, -1),
    ArrowDown: () => by(0, 1),
    '+': () => zoom(ZOOM),
    '=': () => zoom(ZOOM),
    '-': () => zoom(1 / ZOOM),
  };
  const ways = [
    ['up', t('Lên', 'Up'), 0, -1, aim.tilt <= CAMERA_AIM_LIMITS.tilt[0]],
    ['left', t('Trái', 'Left'), -1, 0, false],
    ['right', t('Phải', 'Right'), 1, 0, false],
    ['down', t('Xuống', 'Down'), 0, 1, aim.tilt >= CAMERA_AIM_LIMITS.tilt[1]],
  ] as const;

  return (
    <div
      className="cam-screen"
      ref={root}
      tabIndex={0}
      role="group"
      aria-label={t('Hình từ ', 'Picture from ') + stream.name}
      data-testid="camera-screen"
      data-aim={[stream.pan, stream.tilt, stream.zoom].join()}
      onKeyDown={(e) => {
        const act = keys[e.key];
        if (!act || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        act();
      }}
    >
      <div
        className="cam-picture"
        onPointerDown={(e) => {
          if (e.button) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, from: aim };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          // What was under the pointer stays under it.
          const degrees = CAMERA_LENS_DEG / d.from.zoom / e.currentTarget.clientHeight;
          turn({ pan: d.from.pan - (e.clientX - d.x) * degrees, tilt: d.from.tilt - (e.clientY - d.y) * degrees }, d.from);
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
          if (order.current.aim) flush();
          else setWanted(undefined);
        }}
      >
        <Suspense fallback={<p className="cam-none">{t('Đang tải…', 'Loading…')}</p>}>
          <CameraView network={network} deviceId={stream.deviceId} aim={aim} resolution={stream.resolution} label={`${stream.name} · ${stream.location}`} />
        </Suspense>
      </div>
      <div className="cam-top">
        <span className="cam-live">LIVE</span>
        <strong>{stream.name}</strong>
        {stream.location !== stream.name && <span>{stream.location}</span>}
        <span className="cam-gap" />
        <Clock />
      </div>
      <div className="cam-bottom">
        {stream.resolution} · {Math.round(aim.pan)}° / {Math.round(-aim.tilt) + 0}° · {aim.zoom.toFixed(1)}×
      </div>
      <div className="cam-ptz" role="toolbar" aria-label={t('Xoay camera', 'Turn the camera')}>
        {ways.map(([way, label, pan, tilt, end]) => (
          <button key={way} type="button" className={`cam-${way}`} data-testid={`cam-${way}`} aria-label={label} title={label} disabled={end} onClick={() => by(pan, tilt)}>
            <Glyph name="chevron" size={17} />
          </button>
        ))}
        <button type="button" className="cam-in" data-testid="cam-in" aria-label={t('Phóng to', 'Zoom in')} title={t('Phóng to', 'Zoom in')} disabled={aim.zoom >= CAMERA_AIM_LIMITS.zoom[1]} onClick={() => zoom(ZOOM)}>
          <Glyph name="plus" size={16} />
        </button>
        <button type="button" className="cam-out" data-testid="cam-out" aria-label={t('Thu nhỏ', 'Zoom out')} title={t('Thu nhỏ', 'Zoom out')} disabled={aim.zoom <= CAMERA_AIM_LIMITS.zoom[0]} onClick={() => zoom(1 / ZOOM)}>
          <Glyph name="minus" size={16} />
        </button>
        {document.fullscreenEnabled && (
          <button type="button" className="cam-full" aria-label={t('Toàn màn hình', 'Full screen')} title={t('Toàn màn hình', 'Full screen')} onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())}>
            <Glyph name="expand" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
