import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import type { PortRef, SessionProjection } from '@ccna-sim/contracts';
import { BENCH, mmToMeters, portWorldAnchorMm } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { useShared } from '../../components/canvas/useCanvas';
import { nudge, openConsole } from './actions';
import { cableLooks, relatedCables } from './cableLook';
import { dropHardware, hardwareOver, lift, settle } from './hardwareDrop';
import { explain } from './messages';
import { room3d } from './plugHint';
import { RackMenu, type MenuTarget } from './RackMenu';
import { DeviceLine, FloorMap, RoomActions, RoomBar, type RoomView } from './RoomBar';
import { CAMERA_FOV, RoomCamera, type CameraHandle, type Shot } from './RoomCamera';
import { deskSpan } from './room3d/desk';
import type { PickScene } from './room3d/pick';
import { listen, slotAt, type Act, type Now } from './room3d/pointer';
import { BesideDevice, Pace, Room } from './room3d/Room';
import { hand, onDesk, useHand } from './room3d/state';
import { placeOf } from './room3d/scene';
import { lineOf, rendererName, type RoomKit } from './room3d/Stage';
import { planRoom, shotOf, spotOf } from './room3d/views';
import { cableRadius } from './room3d/wire';

/** Safe WebGL capability probe so GPU-less environments gracefully fall back to Rack 2D (A13). */
export function detectWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if ((window as unknown as { __DISABLE_WEBGL_TEST__?: boolean }).__DISABLE_WEBGL_TEST__) return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (gl) bySoftware ??= SOFTWARE.test(rendererName(gl));
    // Browsers allow only a few at a time.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
/** There is no graphics card: the processor draws, so it gets the simple picture from the start. */
let bySoftware: boolean | undefined;

// Handed to the canvas once: a new object would set the renderer up again.
const EYE = { fov: CAMERA_FOV, near: 0.05, far: 90, position: [0.35, 1.35, 4] as [number, number, number] };
const SHARP: [number, number] = [1, 1.75];
/** While a panel is being pulled larger the picture waits, or it would be drawn anew at every step. */
const RESIZE = { scroll: false, debounce: { scroll: 50, resize: 80 } };
/** Slower than this twice in a row, and the room is drawn in the simple way. */
const SLOW_FPS = 22;

/** Lazy-loaded 3D data center: racks in a row and a desk, seen straight on. The picture moves and zooms, it never turns. */
export default function Rack3DCanvas({ compatiblePortKeys }: { compatiblePortKeys: Set<string> }) {
  const [webglAvailable] = useState(() => {
    const available = detectWebGL();
    if (bySoftware && !useHand.getState().chosen) queueMicrotask(() => useStudio.getState().setLowQuality(true));
    return available;
  });
  const webglLost = useStudio((s) => s.webglLost);
  const setViewMode = useStudio((s) => s.setViewMode);
  const locale = useUiPrefs((s) => s.locale);
  if (webglAvailable && !webglLost) return <RoomCanvas compatible={compatiblePortKeys} />;
  return (
    <div className="r3d-fallback" role="alert" data-testid="webgl-fallback">
      <div className="r3d-fallback-card">
        <h3>{t(locale, 'webglFallbackTitle')}</h3>
        <p>{t(locale, 'webglFallbackDesc')}</p>
        <button type="button" className="btn-primary" onClick={() => setViewMode('rack-2d')}>
          {t(locale, 'switchToRack2d')}
        </button>
      </div>
    </div>
  );
}

const RoomCanvas = memo(function RoomCanvas({ compatible: open }: { compatible: Set<string> }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const dark = useUiPrefs((s) => s.theme) === 'dark';
  const { runtime, projection, selectedDeviceId, selectedIds, cableColorBy, selectedCableId, selectedRackId, cableTool, rackFace, hideCables, selectedCablesOnly, lowQuality, terminalOpen, movingId } = useStudio(
    useShallow((s) => ({
      runtime: s.runtime,
      projection: s.projection,
      selectedDeviceId: s.selectedDeviceId,
      selectedIds: s.selectedIds,
      cableColorBy: s.cableColorBy,
      selectedCableId: s.selectedCableId,
      selectedRackId: s.selectedRackId,
      cableTool: s.cableTool,
      rackFace: s.rackFace,
      hideCables: s.hideCables,
      selectedCablesOnly: s.selectedCablesOnly,
      lowQuality: s.lowQuality,
      terminalOpen: s.terminalOpen,
      movingId: s.movingId,
    })),
  );
  const { selectDevice, selectCable, selectRack, startMove, setLowQuality, setWebglLost, clickPortInCableMode, holdCable, openGuiConfig } = useStudio.getState();
  /** The first click of a double click found no cable in the hand. */
  const emptyHanded = useRef(true);
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<RootState>(null);
  const kit = useRef<RoomKit>(undefined);
  const handle = useRef<CameraHandle>(null);
  const near = useRef(4);
  const pace = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuTarget>();
  const [busy, setBusy] = useState(false);
  /** Drawn by the processor: the camera and the devices jump instead of gliding. */
  const software = Boolean(bySoftware);
  const compatible = useShared([...open].sort());
  const compatibleKeys = useMemo(() => new Set(compatible), [compatible]);

  // ---- where the camera is
  const [view, setView] = useState<RoomView & { n: number }>({ kind: 'room', n: 0 });
  /** Where to step back to from a device. */
  const wider = useRef<RoomView>({ kind: 'room' });
  const go = useCallback(
    (next: RoomView) =>
      setView((v) => {
        if (v.kind !== 'device' && v.kind !== 'screen') wider.current = { kind: v.kind === 'cabinet' ? 'rack' : v.kind };
        return { ...next, n: v.n + 1 };
      }),
    [],
  );
  const viewNow = useRef(view);
  viewNow.current = view;
  const stepBack = useCallback(() => {
    const { kind } = viewNow.current;
    go(kind === 'device' || kind === 'screen' ? wider.current : { kind: 'room' });
  }, [go]);
  const later = useRef(0);
  useEffect(() => () => window.clearTimeout(later.current), []);

  /** The camera goes to the screen of a computer, which then opens as the real one. */
  const openScreen = (id: string) => {
    window.clearTimeout(later.current);
    fromHere.current = selectedDeviceId !== id;
    selectDevice(id);
    go({ kind: 'screen', id });
    later.current = window.setTimeout(() => openGuiConfig(id, true), software ? 0 : 380);
  };
  const openId = useStudio((s) => s.guiConfigDeviceId);
  const wasOpen = useRef(openId);
  useEffect(() => {
    if (wasOpen.current && !openId && viewNow.current.kind === 'screen') stepBack();
    wasOpen.current = openId;
  }, [openId, stepBack]);

  // ---- what is in the picture
  const state = runtime.currentPhysical;
  // The lab hands out the same objects as long as nothing on them changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const room = useMemo(() => planRoom(projection, state, selectedRackId, rackFace), [projection, selectedRackId, rackFace]);
  const { active, yaw, layout, hasDesk, deskShown } = room;
  const racks = useShared(room.racks);
  const places = useShared(
    useMemo(() => {
      const shown = new Set(room.racks.map((r) => r.id));
      return projection.devices.filter((d) => (d.placement ? shown.has(d.placement.rackId) : deskShown)).map((d) => placeOf(runtime.currentPhysical, projection.racks, d));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projection, room, deskShown]),
  );
  const desk = useStable(layout, (l) => [l.leftMm, l.zMm, l.columns, l.tiers, l.slots.size].join());
  const cables = useShared(
    useMemo(() => {
      if (hideCables) return [];
      const visible = new Set(places.map((p) => p.device.id));
      const looks = cableLooks(projection, cableColorBy, true);
      const wanted = selectedCablesOnly ? relatedCables(projection, { cableId: selectedCableId, deviceIds: selectedIds }) : undefined;
      return projection.cables.filter((c) => visible.has(c.a.deviceId) && visible.has(c.b.deviceId) && (!selectedCablesOnly || wanted?.has(c.id))).map((c) => ({ ...c, color: looks.get(c.id)?.color ?? c.color }));
    }, [hideCables, selectedCablesOnly, selectedCableId, selectedIds, cableColorBy, projection, places]),
  );
  const scene = useMemo(
    (): PickScene => ({
      racks,
      places,
      cables: cables.filter((c) => c.id !== cableTool.moving?.cableId).map((c) => ({ id: c.id, a: c.a, b: c.b, path: lineOf(c.routeWaypoints, c.media), radius: cableRadius(c.media) })),
      model: (p) => kit.current?.models.of(p),
    }),
    [racks, places, cables, cableTool.moving],
  );
  const area = useShared(areaOf(room.racks, deskShown ? deskSpan(layout) : undefined));

  // The camera follows when the row it looks at gets longer or shorter while all of it is in view.
  const outline = [...room.box.min.toArray(), ...room.box.max.toArray()].map((v) => v.toFixed(2)).join();
  const shot: Shot = {
    ...shotOf(room, projection, state, view, rackFace),
    key: [view.kind, view.id ?? '', view.n, rackFace, active?.id ?? '', view.kind === 'room' || view.kind === 'bench' ? outline : ''].join('|'),
  };
  const size = room.box.getSize(new THREE.Vector3());
  const reach = Math.max(size.x / 2 / 0.36 / 1.1, size.y / 2 / 0.36) * 1.5;
  const bounds = room.box.clone().expandByVector(new THREE.Vector3(0.2, 0.1, 6));

  // A device picked somewhere else (terminal tabs, inspector, catalog): the camera goes to it.
  const fromHere = useRef(false);
  const lastPicked = useRef(selectedDeviceId);
  const place = projection.devices.find((d) => d.id === selectedDeviceId)?.placement;
  const spotKey = `${selectedDeviceId}@${place?.rackId ?? ''}:${place?.startU ?? ''}`;
  const lastSpot = useRef(spotKey);
  useEffect(() => {
    const here = fromHere.current;
    const changed = lastPicked.current !== selectedDeviceId || lastSpot.current !== spotKey;
    fromHere.current = false;
    lastPicked.current = selectedDeviceId;
    lastSpot.current = spotKey;
    if (changed && !here && selectedDeviceId && !useStudio.getState().movingId) go({ kind: 'device', id: selectedDeviceId });
  }, [selectedDeviceId, spotKey, go]);

  // Another rack: step back and show where it stands.
  const rackCount = useRef(projection.racks.length);
  useEffect(() => {
    // One less, or none: the same, so the desk is seen with what came out of it.
    if (projection.racks.length !== rackCount.current) {
      if (!terminalOpen) selectDevice(undefined);
      go({ kind: 'room' });
    }
    rackCount.current = projection.racks.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projection.racks.length, go]);

  // ---- running a cable
  const holding = cableTool.held;
  const firstEnd = cableTool.active && !holding && cableTool.source ? `${cableTool.source.deviceId}::${cableTool.source.portId}` : undefined;
  // The first end is in: the camera steps back to where the sockets for the other end are.
  useEffect(() => {
    if (!firstEnd) return;
    const owner = firstEnd.split('::')[0];
    const others = projection.devices.filter((d) => d.id !== owner && d.ports.some((p) => open.has(`${d.id}::${p.id}`)));
    const here = others.filter((d) => d.placement?.rackId === active?.id && d.placement);
    if (here.length) go({ kind: 'rack' });
    else if (others.length && others.every((d) => !d.placement)) go({ kind: 'bench' });
    else go({ kind: 'room' });
    // Only when another first end is picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstEnd]);
  useEffect(() => {
    room3d.where = (ref) => {
      const { camera, gl } = root.current ?? {};
      const at = portWorldAnchorMm(useStudio.getState().runtime.currentPhysical, ref);
      if (!camera || !gl || !at) return undefined;
      const r = gl.domElement.getBoundingClientRect();
      camera.updateMatrixWorld();
      const p = new THREE.Vector3(...at.positionMm.map(mmToMeters)).project(camera);
      return p.z > 1 ? undefined : { x: r.left + ((p.x + 1) * r.width) / 2, y: r.top + ((1 - p.y) * r.height) / 2 };
    };
    return () => {
      room3d.where = undefined;
      hand.reset();
    };
  }, []);

  // ---- putting a device somewhere else
  const moving = projection.devices.find((d) => d.id === movingId && d.rackMountable);
  useEffect(() => {
    lift(moving?.id);
    hand.slot(undefined);
    if (moving) go({ kind: 'cabinet' });
    return () => lift(undefined);
  }, [moving?.id, go]);
  useEffect(() => () => useStudio.getState().startMove(undefined), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.closest('.xterm, dialog, .rack-menu, .dc-dock, .studio-inspector, .plug-panel, [role=tablist]')) return;
      const s = useStudio.getState();
      if (e.key === 'Escape') {
        if (s.cableTool.active) return;
        if (s.movingId) s.startMove(undefined);
        else stepBack();
        return;
      }
      // What waits for a new place also goes up and down unit by unit.
      const lifted = s.movingId && s.projection.devices.find((d) => d.id === s.movingId)?.placement ? s.movingId : undefined;
      const step = (up: 1 | -1) => (lifted ? void nudge([lifted], up) : handle.current?.pan(0, up * 0.15));
      const act: Record<string, () => void> = {
        ArrowLeft: () => handle.current?.pan(-0.15, 0),
        ArrowRight: () => handle.current?.pan(0.15, 0),
        ArrowUp: () => step(1),
        ArrowDown: () => step(-1),
        '+': () => handle.current?.zoom(0.75),
        '=': () => handle.current?.zoom(0.75),
        '-': () => handle.current?.zoom(1.33),
        '0': () => go({ kind: 'room' }),
      };
      const run = act[e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, stepBack]);

  // ---- the pointer
  const pick = (id: string) => {
    fromHere.current = selectedDeviceId !== id;
    selectDevice(id);
  };
  const act: Act = {
    port: (ref, clicks) => {
      // The second click of a double click has its own meaning.
      if (clicks > 1) return;
      fromHere.current = selectedDeviceId !== ref.deviceId;
      emptyHanded.current = !cableTool.active;
      if (cableTool.active && !cableTool.held && !open.has(`${ref.deviceId}::${ref.portId}`)) selectDevice(ref.deviceId);
      else clickPortInCableMode(ref);
    },
    holdPort: (ref) => {
      fromHere.current = selectedDeviceId !== ref.deviceId;
      const port = projection.devices.find((d) => d.id === ref.deviceId)?.ports.find((p) => p.id === ref.portId);
      if (emptyHanded.current && !useStudio.getState().cableTool.active && port?.supported) holdCable(ref);
    },
    pull: (ref) => {
      fromHere.current = selectedDeviceId !== ref.deviceId;
      holdCable(ref);
    },
    device: (id) => {
      pick(id);
      // With a cable in hand it is the ports that are wanted.
      if (cableTool.active) go({ kind: 'device', id });
    },
    approach: (id) => {
      const device = projection.devices.find((d) => d.id === id)!;
      const there = view.kind === 'device' && view.id === id;
      pick(id);
      if (!there) go({ kind: 'device', id });
      else if (cableTool.active) return;
      else if (!device.placement && !device.rackMountable) openGuiConfig(id, true);
      else if (device.engineKind) openConsole(id);
    },
    screen: openScreen,
    cable: (id) => selectCable(id),
    rack: (id) => {
      const again = id === active?.id;
      selectRack(id);
      if (!again || view.kind === 'room') go({ kind: 'rack' });
    },
    nothing: () => {
      selectCable(undefined);
      // The card goes too, unless the panel below is showing this device.
      if (!terminalOpen && !cableTool.active) selectDevice(undefined);
    },
    menu: setMenu,
    place: (slot) => {
      if (onDesk(slot)) {
        if (!moving || !settle(moving.id, slot)) return;
        fromHere.current = true;
        startMove(undefined);
        return go({ kind: 'device', id: moving.id });
      }
      const { rackId, startU, mountFace, land } = slot;
      if (!moving || !settle(moving.id, { rackId, startU: land && !land.error ? land.startU : startU, mountFace }, land)) return;
      fromHere.current = true;
      startMove(undefined);
      selectRack(rackId);
      go({ kind: 'device', id: moving.id });
    },
    drop: (id, slot) => {
      fromHere.current = true;
      const done = onDesk(slot) ? settle(id, slot) : settle(id, { rackId: slot.rackId, startU: slot.land && !slot.land.error ? slot.land.startU : slot.startU, mountFace: slot.mountFace }, slot.land);
      fromHere.current = done;
      // Close up, the camera goes along; from farther away everything stays in view.
      if (done && viewNow.current.kind === 'device') go({ kind: 'device', id });
      return done;
    },
  };
  const now = useRef<() => Now | undefined>(() => undefined);
  now.current = () => {
    const { camera, gl } = root.current ?? {};
    if (!camera || !gl || !handle.current || !kit.current) return undefined;
    return { scene, camera: camera as THREE.PerspectiveCamera, canvas: gl.domElement, view: handle.current, carry: kit.current.carry, compatible: compatibleKeys, yaw, moving: moving?.id, desk: deskShown ? layout : undefined, act };
  };
  useEffect(() => listen(box.current!, () => now.current()), []);

  // ---- how well it is drawn
  const onKit = useCallback((k: RoomKit | undefined) => void (kit.current = k), []);
  const slowRuns = useRef(0);
  const onPace = useCallback(
    (fps: number) => {
      slowRuns.current = fps < SLOW_FPS ? slowRuns.current + 1 : 0;
      if (slowRuns.current > 1 && !useHand.getState().chosen) setLowQuality(true);
    },
    [setLowQuality],
  );
  const onCreated = useCallback(
    (three: RootState) => {
      root.current = three;
      const { gl } = three;
      const dom = gl.domElement;
      Object.assign(dom, { studioRenderer: three.get, portOnScreen: (ref: PortRef) => room3d.where?.(ref) });
      dom.addEventListener('webglcontextlost', (e: Event) => {
        // Leaving the 3D view frees its context on purpose, half a second later: nothing is broken then.
        if (!dom.isConnected) return;
        e.preventDefault();
        setWebglLost(true);
      });
    },
    [setWebglLost],
  );
  // Only read when the canvas is made.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const renderer = useMemo(() => ({ antialias: !lowQuality, powerPreference: 'high-performance' as const, toneMapping: THREE.NeutralToneMapping }), []);
  const jump = useMemo(() => software || window.matchMedia('(prefers-reduced-motion: reduce)').matches, [software]);

  // ---- the card next to the picked device
  const chosen = projection.devices.find((d) => d.id === selectedDeviceId);
  const spot = chosen && spotOf(room, projection, state, chosen);
  const home = chosen?.placement && projection.racks.find((r) => r.id === chosen.placement!.rackId);
  const side = spot && new THREE.Vector3(Math.cos(spot.yaw), 0, -Math.sin(spot.yaw)).multiplyScalar(home ? mmToMeters(home.widthMm / 2) : 0.25);
  const showCard = Boolean(chosen && spot && (home ? racks.some((r) => r.id === home.id) : deskShown)) && !cableTool.active && !moving && view.kind !== 'screen';

  return (
    <div
      ref={box}
      className="r3d-container"
      data-testid="rack-3d-viewport"
      aria-busy={busy}
      onDragOver={(e) => {
        const at = now.current();
        if (at && hardwareOver(e)) hand.slot(slotAt(at, e.clientX, e.clientY));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hand.slot(undefined);
      }}
      onDrop={(e) => {
        const at = now.current();
        const slot = at && slotAt(at, e.clientX, e.clientY);
        hand.slot(undefined);
        fromHere.current = true;
        if (onDesk(slot)) dropHardware(e, undefined, undefined, slot.desk);
        else dropHardware(e, slot && { rackId: slot.rackId, startU: slot.startU, mountFace: slot.mountFace });
      }}
    >
      <SlotHint vi={vi} />
      <RoomBar view={view} racks={projection.racks} activeRackId={active?.id} hasBench={hasDesk} go={go} onRemoveRack={(x, y) => active && setMenu({ x, y, rackId: active.id, ask: 'remove' })} onZoom={(f) => handle.current?.zoom(f)} />
      <FloorMap
        racks={projection.racks}
        activeRackId={active?.id}
        view={view}
        bench={hasDesk ? { left: layout.leftMm, right: layout.leftMm + layout.columns * BENCH.pitchMm, back: layout.zMm - BENCH.backMm, front: layout.zMm + BENCH.frontMm } : undefined}
        onRack={(id) => {
          selectRack(id);
          go({ kind: 'rack' });
        }}
        onBench={() => go({ kind: 'bench' })}
      />
      <PointedAt projection={projection} vi={vi} />
      <PaceLine line={pace} />

      {(moving || showCard) && (
        <RoomActions
          device={moving ?? chosen}
          moving={Boolean(moving)}
          card={card}
          near={view.kind === 'device' && view.id === chosen?.id}
          onNear={() => chosen && go({ kind: 'device', id: chosen.id })}
          onScreen={() => chosen && openScreen(chosen.id)}
          onMenu={(x, y) => chosen && setMenu({ x, y, deviceId: chosen.id })}
          onUnplace={() => {
            // New from the catalog, it stands there already.
            if (moving && (!moving.placement || settle(moving.id))) go({ kind: 'bench' });
            startMove(undefined);
          }}
        />
      )}

      <Canvas frameloop="demand" dpr={lowQuality ? 1 : SHARP} shadows={false} camera={EYE} gl={renderer} resize={RESIZE} onCreated={onCreated}>
        <Room
          racks={racks}
          devices={projection.devices}
          places={places}
          cables={cables}
          layout={desk}
          deskShown={deskShown}
          area={area}
          yaw={yaw}
          activeId={active?.id}
          compatible={compatibleKeys}
          dark={dark}
          high={!lowQuality}
          jump={jump}
          near={near}
          onKit={onKit}
        />
        {showCard && spot && side && <BesideDevice card={card} left={spot.center.clone().sub(side)} right={spot.center.clone().add(side)} />}
        <Pace line={pace} />
        <RoomCamera shot={shot} room={{ box: bounds, reach }} slow={software} handle={handle} near={near} onBusy={setBusy} onPace={onPace} />
      </Canvas>
      {menu && <RackMenu key={`${menu.x},${menu.y}`} target={menu} onClose={() => setMenu(undefined)} onZoom={(id) => go({ kind: 'device', id })} />}
    </div>
  );
});

/** The first of the objects that look the same by `key`. */
function useStable<T>(value: T, key: (value: T) => string): T {
  const last = useRef(value);
  if (last.current !== value && key(last.current) !== key(value)) last.current = value;
  return last.current;
}

function areaOf(racks: SessionProjection['racks'], desk?: { left: number; right: number; back: number; front: number }): [number, number, number, number] {
  const m = mmToMeters;
  const spots = [...racks.map((r) => ({ left: m(r.positionMm[0] - r.widthMm / 2), right: m(r.positionMm[0] + r.widthMm / 2), back: m(r.positionMm[2] - r.depthMm / 2), front: m(r.positionMm[2] + r.depthMm / 2) })), ...(desk ? [desk] : [])];
  if (!spots.length) return [-1, 1, -0.5, 0.5];
  const round = (v: number) => Math.round(v * 100) / 100;
  return [round(Math.min(...spots.map((s) => s.left))), round(Math.max(...spots.map((s) => s.right))), round(Math.min(...spots.map((s) => s.back))), round(Math.max(...spots.map((s) => s.front)))];
}

/** Which rack and units the thing in the hand would take, and why not. */
function SlotHint({ vi }: { vi: boolean }) {
  const slot = useHand((s) => s.slot);
  if (!slot) return null;
  if (onDesk(slot)) return <div className="rack-slot-hint" role="status">{vi ? 'Đặt lên bàn' : 'Put on the desk'}</div>;
  const { label, startU, land } = slot;
  return (
    <div className="rack-slot-hint" role="status">
      {label} · {land?.units ?? `U${startU}`}
      {land?.error ? ` · ${explain(land.error, vi)}` : land?.swapWith ? ` ⇄ ${land.swapWith}` : ''}
    </div>
  );
}

/** What is under the pointer, in words (never colour only). */
function PointedAt({ projection, vi }: { projection: SessionProjection; vi: boolean }) {
  const over = useHand((s) => s.over);
  const device = over && projection.devices.find((d) => d.id === over.deviceId);
  if (!device) return null;
  const port = device.ports.find((p) => p.id === over.portId);
  return (
    <div className="r3d-hover-tooltip" role="status">
      <strong>
        {device.hostname}
        {port ? ` · ${port.nativeName ?? port.label}` : ''}
      </strong>
      {!port && <DeviceLine device={device} vi={vi} />}
      {port && (
        <>
          <span className={`led-pill led-${port.led}`}>{port.statusLabel}</span>
          {port.vlanSummary && <span className="muted">{port.vlanSummary}</span>}
          {port.ipSummary && <span className="muted">{port.ipSummary}</span>}
          {port.peerSummary && <span className="muted">→ {port.peerSummary}</span>}
          {!port.supported && port.unsupportedReason && <span className="warn-text">{port.unsupportedReason}</span>}
        </>
      )}
    </div>
  );
}

function PaceLine({ line }: { line: React.RefObject<HTMLDivElement | null> }) {
  const on = useHand((s) => s.pace);
  return on ? <div className="r3d-pace" ref={line} data-testid="r3d-pace" /> : null;
}
