import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import type { PhysicalTopology, SessionProjection } from '@ccna-sim/contracts';
import type { Topology } from '@ccna-sim/engine';
import { roomOfTopology } from '@ccna-sim/engine-adapter';
import { benchLayout, floorLimits, standsOf } from '@ccna-sim/lab-domain';
import { useUiPrefs } from '../../../i18n/locale';
import { useNetwork } from '../../../state/network';
import { useStudio } from '../../../state/studio';
import { cableLooks } from '../cableLook';
import { detectWebGL, drawnByProcessor } from '../webgl';
import { deskSpan } from './desk';
import { poleSpan, sightOf, type Aim } from './pole';
import { placeOf } from './scene';
import { Cabinets, Cables, Desks, Devices, Poles, RoomKitProvider, Surroundings } from './Stage';
import type { Watched } from './VideoWall';
import { areaOf } from './views';

interface Source {
  projection: SessionProjection;
  state: PhysicalTopology;
  /** The device of the room that is this device of the network. */
  idOf: (engineId: string) => string | undefined;
  watched: Watched;
}

/** The room the network stands in: that of the Data Center, or one furnished for a network that was only drawn. */
function useSource(network: Topology): Source {
  const runtime = useStudio((s) => s.runtime);
  const projection = useStudio((s) => s.projection);
  const version = useNetwork((s) => s.version);
  const mine = runtime.engineAdapter.topology === network;
  const drawn = useMemo(() => {
    if (mine) return undefined;
    const { physical, adapter } = roomOfTopology(network);
    const projection = adapter.buildProjection(physical, { sessionId: 'camera', revision: version, undoDepth: 0, redoDepth: 0 });
    return { state: physical, projection, idOf: (id: string) => adapter.getAcademyDeviceId(id), watched: { projection, lab: network, deviceOf: (id: string) => adapter.ownDevice(id) } };
  }, [mine, network, version]);
  const watched = useMemo((): Watched => ({ projection, lab: runtime, deviceOf: (id) => runtime.engineAdapter.ownDevice(id) }), [projection, runtime]);
  return drawn ?? { projection, state: runtime.currentPhysical, idOf: (id) => runtime.engineAdapter.getAcademyDeviceId(id), watched };
}

const RENDERER = { antialias: true, powerPreference: 'high-performance' as const, toneMapping: THREE.NeutralToneMapping };
const RESIZE = { scroll: false, debounce: { scroll: 50, resize: 80 } };
const START = { near: 0.04, far: 60, position: [0, 2, 2] as [number, number, number] };
const LINES = { '720p': 720, '1080p': 1080, '4K': 2160 } as const;
const quiet = () => {};

/** What an IP camera sees of the room, from where it hangs and the way it is turned. */
export default function CameraView({ network, deviceId, aim, resolution, label }: { network: Topology; /** The camera, by its id in the network. */ deviceId: string; aim: Aim; resolution: keyof typeof LINES; label: string }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [works, setWorks] = useState(detectWebGL);
  const lowQuality = useStudio((s) => s.quality === 'low');
  const dark = useUiPrefs((s) => s.theme) === 'dark';
  const { projection, state, idOf, watched } = useSource(network);
  const id = idOf(deviceId);
  const high = !lowQuality && !drawnByProcessor();
  const box = useRef<HTMLDivElement>(null);
  const [sharp, setSharp] = useState(1);
  // The picture has as many lines as the camera sends, and never more than the screen can show.
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      const tall = entry!.contentRect.height;
      if (tall) setSharp(Math.min(high ? 2 : 1, window.devicePixelRatio, LINES[resolution] / tall));
    });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [resolution, high]);
  const onCreated = useCallback(({ gl }: RootState) => {
    gl.domElement.addEventListener('webglcontextlost', () => gl.domElement.isConnected && setWorks(false));
  }, []);

  const scene = useMemo(() => {
    const layout = benchLayout(state);
    const looks = cableLooks(projection, 'type', true);
    // It is mounted so that nothing of its own pole is in the picture, whichever way it is turned.
    const own = layout.posts.find((p) => id && p.items.includes(id));
    const close = new Set(own?.items);
    return {
      desks: layout.desks,
      posts: layout.posts.filter((p) => p !== own),
      walls: floorLimits(state, standsOf(state)),
      places: projection.devices.filter((d) => !close.has(d.id)).map((d) => placeOf(state, projection.racks, d)),
      cables: projection.cables.filter((c) => !close.has(c.a.deviceId) && !close.has(c.b.deviceId)).map((c) => ({ ...c, color: looks.get(c.id)?.color ?? c.color })),
      area: areaOf(projection.racks, [...layout.desks.map(deskSpan), ...layout.posts.map(poleSpan)]),
    };
    // `state` is changed in place; the projection is new each time it is.
  }, [projection, state, id]);
  const plugs = useMemo(() => new Map(scene.cables.map((c) => [c.id, { media: c.media, color: c.color }])), [scene]);
  const near = useRef(2.2);
  const place = useMemo(() => {
    const device = projection.devices.find((d) => d.id === id);
    return device && placeOf(state, projection.racks, device);
  }, [projection, state, id]);

  return (
    <div className="cam-canvas" ref={box} role="img" aria-label={label}>
      {works && place ? (
        <Canvas frameloop="demand" dpr={sharp} shadows="percentage" camera={START} gl={RENDERER} resize={RESIZE} onCreated={onCreated}>
          <RoomKitProvider onKit={quiet}>
            <Surroundings dark={dark} high={high} area={scene.area} walls={scene.walls} facing={1} watched={watched} />
            <Cabinets racks={projection.racks} devices={projection.devices} yaw={0} high={high} dark={dark} />
            <Desks desks={scene.desks} racks={projection.racks} cables={scene.cables} dark={dark} high={high} />
            <Poles posts={scene.posts} dark={dark} high={high} />
            <Devices places={scene.places} plugs={plugs} high={high} near={near} />
            <Cables cables={scene.cables} high={high} />
          </RoomKitProvider>
          <Lens place={place} aim={aim} jump={drawnByProcessor()} dark={dark} />
        </Canvas>
      ) : (
        <p className="cam-none">{works ? (vi ? 'Không có hình' : 'No picture') : vi ? 'Trình duyệt không hỗ trợ 3D' : 'This browser cannot draw 3D'}</p>
      )}
    </div>
  );
}

const TURN_S = 0.09;
/** Half of what fits from left to right, as a slope: a hundred degrees. */
const WIDEST = Math.tan((50 * Math.PI) / 180);
/** The eye of the picture. The motor of the camera takes a moment to turn. */
function Lens({ place, aim, jump, dark }: { place: Parameters<typeof sightOf>[0]; aim: Aim; jump: boolean; dark: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const now = useRef<Aim>(undefined);
  const lamp = useRef<THREE.DirectionalLight>(null);
  useEffect(() => invalidate(), [place, aim, invalidate]);
  useFrame(({ camera, gl }, delta) => {
    // Like any camera it opens up in a dim room.
    gl.toneMappingExposure = dark ? 1.9 : 1.05;
    const was = now.current ?? aim;
    // The short way round.
    const pan = ((((aim.pan - was.pan + 180) % 360) + 360) % 360) - 180;
    const k = jump ? 1 : 1 - Math.exp(-Math.min(delta, 0.05) / TURN_S);
    const there = Math.abs(pan) < 0.05 && Math.abs(aim.tilt - was.tilt) < 0.05 && Math.abs(aim.zoom - was.zoom) < 0.004;
    const next = there || k === 1 ? aim : { pan: was.pan + pan * k, tilt: was.tilt + (aim.tilt - was.tilt) * k, zoom: was.zoom + (aim.zoom - was.zoom) * k };
    now.current = next;
    const { eye, to, fov } = sightOf(place, next);
    const lens = camera as THREE.PerspectiveCamera;
    lens.position.set(...eye);
    lens.rotation.set((-next.tilt * Math.PI) / 180, Math.atan2(to[0], to[2]) + Math.PI, 0, 'YXZ');
    // A window much wider than the picture of a camera would stretch what is at its sides.
    lens.fov = Math.min(fov, (Math.atan(WIDEST / (lens.aspect * next.zoom)) * 360) / Math.PI);
    if (lamp.current) {
      lamp.current.position.set(...eye);
      lamp.current.target.position.set(eye[0] + to[0], eye[1] + to[1], eye[2] + to[2]);
      lamp.current.target.updateMatrixWorld();
    }
    lens.updateProjectionMatrix();
    if (next !== aim) invalidate();
  }, -1);
  // The lamps of the room are hung for whoever stands in front of it; a camera brings its own.
  return <directionalLight ref={lamp} intensity={dark ? 2.6 : 0.9} color="#eaf3ff" />;
}
