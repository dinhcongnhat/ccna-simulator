import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import type { Id, PortRef, SessionProjection, Stand } from '@ccna-sim/contracts';
import { POLE, floorLimits, inTheWay, mmToMeters, portWorldAnchorMm, rowsOf, standsOf } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { useShared } from '../../components/canvas/useCanvas';
import { addStand, addTo, moveStand, nudge, openConsole, putOnStand, removeStand, resetStands, standName, widenDesk } from './actions';
import { cableLooks, relatedCables } from './cableLook';
import { draggingCamera, dropHardware, hardwareOver, lift, onStand, settle, standOver } from './hardwareDrop';
import { explain } from './messages';
import { room3d } from './plugHint';
import { RackMenu, type MenuTarget } from './RackMenu';
import { DeviceLine, FloorMap, RoomActions, RoomBar, type RoomView } from './RoomBar';
import { CAMERA_FOV, RoomCamera, type CameraHandle, type Shot } from './RoomCamera';
import { PLAN_PX, RoomPlan, StandCard } from './RoomStands';
import { deskBoxes, deskSpan } from './room3d/desk';
import { floorUnder } from './room3d/floor';
import type { PickScene } from './room3d/pick';
import { deviceAt, listen, rayAt, slotAt, type Act, type Now } from './room3d/pointer';
import { BesideDevice, Pace, Room } from './room3d/Room';
import { poleBoxes, poleSpan, poleUnder } from './room3d/pole';
import { hand, onDesk, onPole, useHand } from './room3d/state';
import { placeOf } from './room3d/scene';
import { lineOf, standKey, type RoomKit } from './room3d/Stage';
import { wallScreens, wallsOf } from './room3d/lab';
import { areaOf, planRoom, shotOf, spotOf, standSpot, wallShot } from './room3d/views';
import { cableRadius, seedOf } from './room3d/wire';
import { detectWebGL, drawnByProcessor } from './webgl';

// Handed to the canvas once: a new object would set the renderer up again.
const EYE = { fov: CAMERA_FOV, near: 0.05, far: 90, position: [0.35, 1.35, 4] as [number, number, number] };
const SHARP: [number, number] = [1, 2];
/** While a panel is being pulled larger the picture waits, or it would be drawn anew at every step. */
const RESIZE = { scroll: false, debounce: { scroll: 50, resize: 80 } };
/** Slower than this twice in a row, and the room is drawn in the simple way. */
const SLOW_FPS = 22;
/** This fast twice in a row on a strong machine, and it is drawn with everything there is; below the other it is not worth it. */
const FAST_FPS = 50;
const SMOOTH_FPS = 40;
const STRONG = (navigator.hardwareConcurrency ?? 1) >= 8 && ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) >= 8;

/** Lazy-loaded 3D data center: racks in a row and a desk, seen straight on. The picture moves and zooms, it never turns. */
export default function Rack3DCanvas({ compatiblePortKeys, onCatalog }: { compatiblePortKeys: Set<string>; /** Opens the catalog, to put something on the picked desk. */ onCatalog: () => void }) {
  const [webglAvailable] = useState(() => {
    const available = detectWebGL();
    if (drawnByProcessor() && !useHand.getState().chosen) queueMicrotask(() => useStudio.getState().setQuality('low'));
    return available;
  });
  const webglLost = useStudio((s) => s.webglLost);
  const setViewMode = useStudio((s) => s.setViewMode);
  const locale = useUiPrefs((s) => s.locale);
  if (webglAvailable && !webglLost) return <RoomCanvas compatible={compatiblePortKeys} onCatalog={onCatalog} />;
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

const RoomCanvas = memo(function RoomCanvas({ compatible: open, onCatalog }: { compatible: Set<string>; onCatalog: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const dark = useUiPrefs((s) => s.theme) === 'dark';
  const { runtime, projection, selectedDeviceId, selectedIds, cableColorBy, selectedCableId, selectedRackId, cableTool, rackFace, hideCables, selectedCablesOnly, quality, terminalOpen, movingId } = useStudio(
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
      quality: s.quality,
      terminalOpen: s.terminalOpen,
      movingId: s.movingId,
    })),
  );
  const { selectDevice, selectCable, selectRack, startMove, setQuality, setWebglLost, clickPortInCableMode, holdCable, openGuiConfig } = useStudio.getState();
  const lowQuality = quality === 'low';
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
  const software = drawnByProcessor();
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
  const { active, yaw, layout } = room;
  const same = (s: { id: string; items: readonly string[] }) => [s.id, s.items.length, ...Object.values(s).filter((v) => typeof v === 'number')].join();
  const desks = useStable(room.desks, (all) => all.map(same).join('|'));
  const posts = useStable(room.posts, (all) => all.map(same).join('|'));
  const racks = useShared(room.racks);
  const places = useShared(
    useMemo(() => {
      const shown = new Set(room.racks.map((r) => r.id));
      const standing = new Set([...room.desks.flatMap((d) => d.rows.flat()), ...room.posts.flatMap((p) => p.items)]);
      return projection.devices.filter((d) => (d.placement ? shown.has(d.placement.rackId) : standing.has(d.id))).map((d) => placeOf(runtime.currentPhysical, projection.racks, d));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projection, room]),
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stands = useMemo(() => standsOf(state), [projection]);
  const limits = useStable(floorLimits(state, stands), (f) => Object.values(f).join());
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
      stands: [...desks.map((d) => ({ id: d.id, boxes: deskBoxes(d) })), ...posts.map((p) => ({ id: p.id, boxes: poleBoxes(p) }))],
      cables: cables.filter((c) => c.id !== cableTool.moving?.cableId).map((c) => ({ id: c.id, a: c.a, b: c.b, path: lineOf(c.routeWaypoints, c.media, seedOf(c.id)), radius: cableRadius(c.media) })),
      model: (p) => kit.current?.models.of(p),
    }),
    [racks, places, desks, posts, cables, cableTool.moving],
  );
  const area = useShared(areaOf(room.racks, [...room.desks.map(deskSpan), ...room.posts.map(poleSpan)]));

  const [plan, setPlan] = useState(false);
  const covered = plan && view.kind === 'room' ? PLAN_PX + 24 : 0;
  // The camera follows when the row it looks at gets longer or shorter while all of it is in view.
  const outline = [...room.box.min.toArray(), ...room.box.max.toArray()].map((v) => v.toFixed(2)).join();
  const shot: Shot = {
    ...(view.kind === 'wall' ? wallShot(wallsOf(limits)) : shotOf(room, projection, state, view, rackFace)),
    covered,
    key: [covered, view.kind, view.id ?? '', view.n, rackFace, active?.id ?? '', view.kind === 'room' || view.kind === 'bench' || view.kind === 'poles' ? outline : ''].join('|'),
  };
  const size = room.box.getSize(new THREE.Vector3());
  const reach = Math.max(size.x / 2 / 0.36 / 1.1, size.y / 2 / 0.36) * (covered ? 2.6 : 1.5);
  const bounds = room.box.clone().expandByVector(new THREE.Vector3(covered ? size.x / 2 + 0.2 : 0.2, 0.1, 6));
  const screens = wallScreens(wallsOf(limits));
  bounds.expandByPoint(new THREE.Vector3(screens.x, screens.y + 0.3, screens.z));
  const nocLine = useRef<HTMLParagraphElement>(null);
  const watched = useMemo(() => ({ projection, lab: runtime, deviceOf: (id: string) => runtime.engineAdapter.ownDevice(id), line: nocLine }), [projection, runtime]);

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
    else if (others.length && others.every((d) => d.aim)) go({ kind: 'poles' });
    else if (others.length && layout.desks.some((k) => others.every((d) => k.rows.flat().includes(d.id)))) go({ kind: 'bench', id: layout.desks.find((k) => k.rows.flat().includes(others[0]!.id))!.id });
    else go({ kind: 'room' });
    // Only when another first end is picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstEnd]);
  useEffect(() => {
    room3d.deviceAt = (x, y) => {
      const at = now.current();
      return at && deviceAt(at, x, y);
    };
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
      room3d.deviceAt = undefined;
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
        else if (useHand.getState().stand) hand.pick(undefined);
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

  // ---- desks and poles
  const pickedId = useHand((s) => s.stand);
  const picked = stands.find((s) => s.id === pickedId);
  useEffect(() => {
    if (selectedDeviceId) hand.pick(undefined);
  }, [selectedDeviceId]);
  const pickStand = (id?: Id) => {
    selectCable(undefined);
    if (id) selectDevice(undefined);
    hand.pick(id);
  };
  /** On the floor plan also what is out of the picture can be picked: then the camera steps back. */
  const pickOnPlan = (id: Id) => {
    pickStand(id);
    const { camera } = root.current ?? {};
    const there = standSpot(room, id)?.center;
    if (!camera || !there) return;
    camera.updateMatrixWorld();
    const p = there.clone().project(camera);
    if (Math.abs(p.x) > 0.95 || Math.abs(p.y) > 0.95) go({ kind: 'room' });
  };
  const openPlan = (open: boolean) => {
    setPlan(open);
    if (open) go({ kind: 'room' });
  };
  /** It moves with everything on it, and the cables follow. Nothing is changed in the lab until it is let go. */
  const holdStand = (id: Id, at: Stand['at']) => {
    const now = useStudio.getState().runtime.currentPhysical;
    const all = standsOf(now);
    const stand = all.find((s) => s.id === id);
    if (!stand || !kit.current) return;
    const load = new Set(rowsOf(stand).flat());
    if (!useHand.getState().held) hand.hold(load);
    hand.floor({ id, kind: stand.kind, columns: stand.columns, at, free: !inTheWay(now, all, { ...stand, at }) });
    const [dx, dz] = [mmToMeters(at[0] - stand.at[0]), mmToMeters(at[1] - stand.at[1])];
    kit.current.carry.move(new Map([[standKey(id), [mmToMeters(at[0]), 0, mmToMeters(at[1])] as const], ...places.filter((p) => load.has(p.device.id)).map((p) => [p.device.id, [p.at[0] + dx, p.at[1], p.at[2] + dz] as const] as const)]));
  };
  const dropStand = (put: boolean) => {
    const { floor } = useHand.getState();
    // Where it does not fit it goes back, and the lab says why.
    if (put && floor?.id) moveStand(floor.id, floor.at);
    hand.hold(undefined);
  };
  /** One more desk or pole, picked and in the picture, so it can be pulled to its place. */
  const newStand = (kind: Stand['kind'], at?: Stand['at']) => {
    const id = addStand(kind, at);
    if (!id) return;
    pickStand(id);
    go({ kind: 'room' });
  };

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
    stand: (id, close) => {
      pickStand(id);
      if (close) go({ kind: layout.posts.some((p) => p.id === id) ? 'poles' : 'bench', id });
    },
    holdStand,
    dropStand,
    nothing: () => {
      pickStand(undefined);
      // The card goes too, unless the panel below is showing this device.
      if (!terminalOpen && !cableTool.active) selectDevice(undefined);
    },
    menu: setMenu,
    place: (slot) => {
      if (onPole(slot)) return;
      if (onDesk(slot)) {
        if (!moving || !settle(moving.id, onStand(slot))) return;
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
      const done = onPole(slot) ? putOnStand(id, slot.pole, slot.place) : onDesk(slot) ? settle(id, onStand(slot)) : settle(id, { rackId: slot.rackId, startU: slot.land && !slot.land.error ? slot.land.startU : slot.startU, mountFace: slot.mountFace }, slot.land);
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
    return { scene, camera: camera as THREE.PerspectiveCamera, canvas: gl.domElement, view: handle.current, carry: kit.current.carry, compatible: compatibleKeys, yaw, moving: moving?.id, desks: room.desks, posts: room.posts, limits, act };
  };
  useEffect(() => listen(box.current!, () => now.current()), []);

  // ---- how well it is drawn
  const onKit = useCallback((k: RoomKit | undefined) => void (kit.current = k), []);
  const slowRuns = useRef(0);
  const fastRuns = useRef(0);
  const onPace = useCallback(
    (fps: number) => {
      const { quality: now } = useStudio.getState();
      if (useHand.getState().chosen) return;
      slowRuns.current = fps < (now === 'ultra' ? SMOOTH_FPS : SLOW_FPS) ? slowRuns.current + 1 : 0;
      fastRuns.current = fps >= FAST_FPS ? fastRuns.current + 1 : 0;
      if (slowRuns.current > 1) {
        slowRuns.current = 0;
        // Tried and found too slow: it is not tried again.
        fastRuns.current = -Infinity;
        setQuality(now === 'ultra' ? 'high' : 'low');
      } else if (now === 'high' && fastRuns.current > 1 && STRONG) setQuality('ultra');
    },
    [setQuality],
  );
  const onCreated = useCallback(
    (three: RootState) => {
      root.current = three;
      const { gl } = three;
      // Asking every program for its log makes the browser wait for the graphics card, one program at a time.
      gl.debug.checkShaderErrors = import.meta.env.DEV;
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
  const showCard = Boolean(chosen && spot && (home ? racks.some((r) => r.id === home.id) : places.some((p) => p.device.id === chosen.id))) && !cableTool.active && !moving && view.kind !== 'screen';

  const beside = picked && !showCard && !cableTool.active && !moving ? standSpot(room, picked.id) : undefined;
  const reachOut = beside && new THREE.Vector3(Math.cos(yaw) * beside.half, 0, -Math.sin(yaw) * beside.half);

  /** The pole that a camera out of the catalog would go on: the one under the pointer, or one with room. */
  const poleFor = (now: Now, x: number, y: number) => {
    const ray = rayAt(now, x, y);
    const free = layout.posts.find((p) => p.items.length < POLE.perPole);
    return poleUnder(room.posts, ray.from, ray.to) ?? (free && { pole: free.id, place: free.items.length });
  };

  return (
    <div
      ref={box}
      className="r3d-container"
      data-testid="rack-3d-viewport"
      aria-busy={busy}
      onDragOver={(e) => {
        const at = now.current();
        const kind = at && standOver(e);
        if (kind) {
          const spot = floorUnder(rayAt(at, e.clientX, e.clientY), limits);
          return hand.floor({ kind, at: spot, free: !inTheWay(state, stands, { id: '', kind, at: spot }) });
        }
        if (at && hardwareOver(e)) hand.slot(draggingCamera() ? poleFor(at, e.clientX, e.clientY) : slotAt(at, e.clientX, e.clientY));
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        hand.slot(undefined);
        hand.floor(undefined);
      }}
      onDrop={(e) => {
        const at = now.current();
        const kind = at && standOver(e);
        if (kind) {
          hand.floor(undefined);
          return newStand(kind, floorUnder(rayAt(at, e.clientX, e.clientY), limits));
        }
        const slot = at && (draggingCamera() ? poleFor(at, e.clientX, e.clientY) : slotAt(at, e.clientX, e.clientY));
        hand.slot(undefined);
        fromHere.current = true;
        if (onDesk(slot)) dropHardware(e, undefined, undefined, onStand(slot));
        else if (onPole(slot)) dropHardware(e, undefined, undefined, { standId: slot.pole, place: slot.place });
        else dropHardware(e, slot && { rackId: slot.rackId, startU: slot.startU, mountFace: slot.mountFace });
      }}
    >
      <SlotHint vi={vi} />
      <RoomBar view={view} racks={projection.racks} activeRackId={active?.id} desks={layout.desks.map((d) => ({ id: d.id, name: standName(state, d.id, vi) }))} hasPoles={room.posts.length > 0} plan={plan} onPlan={() => openPlan(!plan)} go={go} onRemoveRack={(x, y) => active && setMenu({ x, y, rackId: active.id, ask: 'remove' })} onZoom={(f) => handle.current?.zoom(f)} />
      {plan ? (
        <RoomPlan
          racks={projection.racks}
          stands={stands}
          devices={projection.devices}
          limits={limits}
          arranged={!layout.auto}
          nameOf={(id) => standName(state, id, vi)}
          onPick={pickOnPlan}
          onHold={holdStand}
          onDrop={dropStand}
          onAdd={(kind) => newStand(kind)}
          onReset={() => {
            pickStand(undefined);
            resetStands();
          }}
          onClose={() => setPlan(false)}
        />
      ) : (
        <FloorMap
          racks={projection.racks}
          activeRackId={active?.id}
          view={view}
          benches={layout.desks.map((d) => ({ id: d.id, name: standName(state, d.id, vi), ...deskSpan(d) }))}
          onRack={(id) => {
            selectRack(id);
            go({ kind: 'rack' });
          }}
          onBench={(id) => go({ kind: 'bench', id })}
        />
      )}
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
            if (moving && (!moving.placement || settle(moving.id))) go({ kind: 'device', id: moving.id });
            startMove(undefined);
          }}
        />
      )}

      {picked && beside && (
        <StandCard
          stand={picked}
          name={standName(state, picked.id, vi)}
          card={card}
          onAdd={() => {
            if (picked.kind === 'desk') return onCatalog();
            fromHere.current = true;
            addTo(picked.id, 'generic-ip-camera');
          }}
          onWiden={(by) => widenDesk(picked.id, by)}
          onPlan={() => openPlan(true)}
          onRemove={() => removeStand(picked.id)}
        />
      )}

      <p className="sr-only" ref={nocLine} data-testid="noc-line" />
      <Canvas frameloop="demand" dpr={lowQuality ? 1 : SHARP} shadows="percentage" camera={EYE} gl={renderer} resize={RESIZE} onCreated={onCreated}>
        <Room
          racks={racks}
          devices={projection.devices}
          places={places}
          cables={cables}
          desks={desks}
          posts={posts}
          walls={limits}
          area={area}
          yaw={yaw}
          activeId={active?.id}
          compatible={compatibleKeys}
          dark={dark}
          high={!lowQuality}
          ultra={quality === 'ultra'}
          watched={watched}
          jump={jump}
          near={near}
          onKit={onKit}
        />
        {showCard && spot && side && <BesideDevice card={card} covered={plan ? PLAN_PX + 24 : 0} left={spot.center.clone().sub(side)} right={spot.center.clone().add(side)} />}
        {beside && reachOut && <BesideDevice card={card} covered={plan ? PLAN_PX + 24 : 0} left={beside.center.clone().sub(reachOut)} right={beside.center.clone().add(reachOut)} />}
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

/** Which rack and units the thing in the hand would take, and why not. */
function SlotHint({ vi }: { vi: boolean }) {
  const slot = useHand((s) => s.slot);
  if (!slot) return null;
  if (onPole(slot)) return <div className="rack-slot-hint" role="status">{vi ? 'Lắp lên cột' : 'Mount on the pole'}</div>;
  if (onDesk(slot)) {
    const below = slot.onto && useStudio.getState().projection.devices.find((d) => d.id === slot.onto!.id)?.hostname;
    return <div className="rack-slot-hint" role="status">{below ? (vi ? `Chồng lên ${below}` : `On top of ${below}`) : vi ? 'Đặt lên bàn' : 'Put on the desk'}</div>;
  }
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
  const fitting = useHand((s) => s.fit !== undefined);
  const device = over && projection.devices.find((d) => d.id === over.deviceId);
  if (!device || fitting) return null;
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
