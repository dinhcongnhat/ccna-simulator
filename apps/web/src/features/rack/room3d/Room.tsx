import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CableSegment, Id, PhysicalTopology, PortRef, ProjectedDevice, Rack } from '@ccna-sim/contracts';
import { cableLanes, computeCableWaypointsMm, withStandAt, type Desk, type Footprint, type Pole } from '@ccna-sim/lab-domain';
import { useStudio } from '../../../state/studio';
import type { PlugLook } from './hardware';
import { looseRoute } from './hand';
import { FloorMarks, Landing, Marks, Names } from './Marks';
import { Cabinets, Cables, Desks, Devices, LooseCables, Poles, RoomKitProvider, Sight, Surroundings, faced, useRoomKit, type RoomKit } from './Stage';
import { rendererName } from './renderer';
import { placeOf, type Placed } from './scene';
import { useHand } from './state';
import type { Watched } from './VideoWall';
import type { V3 } from './wire';

export interface RoomProps {
  racks: readonly Rack[];
  /** All of them, also those that are not in the picture: the roof strip of a rack counts its units. */
  devices: readonly ProjectedDevice[];
  places: readonly Placed[];
  cables: readonly CableSegment[];
  /** Those that are in the picture. */
  desks: readonly Desk[];
  posts: readonly Pole[];
  /** The floor from wall to wall, in mm. */
  walls: Footprint;
  /** Left, right, back and front of what stands in the room. */
  area: readonly [number, number, number, number];
  /** Direction to the viewer, around the vertical axis. */
  yaw: number;
  activeId?: Id;
  /** Ports the cable in the hand fits. */
  compatible: ReadonlySet<string>;
  dark: boolean;
  high: boolean;
  /** Even more to see up close, for fast graphics cards. */
  ultra: boolean;
  watched: Watched;
  /** Things jump to their place instead of gliding there. */
  jump: boolean;
  near: React.RefObject<number>;
  onKit: (kit: RoomKit | undefined) => void;
}

/** Everything in the picture. */
export const Room = memo(function Room({ onKit, ...props }: RoomProps) {
  return (
    <RoomKitProvider onKit={onKit}>
      <Stage {...props} />
    </RoomKitProvider>
  );
});

const NONE: ReadonlySet<string> = new Set();

function Stage({ racks, devices, places, cables, desks, posts, walls, area, yaw, activeId, compatible, dark, high, ultra, watched, jump, near }: Omit<RoomProps, 'onKit'>) {
  const { carry } = useRoomKit();
  const picked = useStudio((s) => s.selectedCableId);
  const pulled = useStudio((s) => s.cableTool.moving);
  const chosen = useStudio((s) => s.selectedDeviceId);
  const watcher = places.find((p) => p.device.id === chosen && p.device.aim && p.device.powered);
  const held = useHand((s) => s.held);
  const gliding = useGlide(places, held, jump);

  // The cable whose plug is in the hand is drawn by the hand; its other end stays plugged in.
  const drawn = useMemo(() => (pulled ? cables.filter((c) => c.id !== pulled.cableId) : cables), [cables, pulled]);
  const plugs = useMemo(() => new Map(cables.map((c): [Id, PlugLook] => [c.id, { media: c.media, color: c.color }])), [cables]);
  const out = useMemo((): PortRef | undefined => pulled?.from, [pulled]);

  const moving = held || gliding ? new Set([...(held ?? []), ...(gliding ?? [])]) : NONE;
  const key = [...moving].join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loose = useMemo(() => drawn.filter((c) => moving.has(c.a.deviceId) || moving.has(c.b.deviceId)), [drawn, key]);
  const looseIds = useMemo(() => new Set(loose.map((c) => c.id)), [loose]);
  const lanes = useRef<{ of: readonly CableSegment[]; lane: Map<Id, number> }>(undefined);
  const ahead = useRef<{ key: string; from: PhysicalTopology; then: PhysicalTopology }>(undefined);
  const route = useCallback(
    (cable: CableSegment) => {
      const { runtime, projection } = useStudio.getState();
      const state = runtime.currentPhysical;
      if (lanes.current?.of !== state.cables) lanes.current = { of: state.cables, lane: cableLanes(state.cables) };
      // With a desk or a pole in the hand the cables run as they will when it is put down there.
      const { floor } = useHand.getState();
      if (floor?.id) {
        const key = `${floor.id}@${floor.at.join()}`;
        if (ahead.current?.key !== key || ahead.current.from !== state) ahead.current = { key, from: state, then: withStandAt(state, floor.id, floor.at) };
        return computeCableWaypointsMm(ahead.current.then, cable, lanes.current.lane.get(cable.id) ?? 0);
      }
      const standing = (id: Id) => {
        const device = projection.devices.find((d) => d.id === id);
        return device && placeOf(state, projection.racks, device).at;
      };
      return looseRoute(state, cable, lanes.current.lane.get(cable.id) ?? 0, (id) => carry.of(id), standing);
    },
    [carry],
  );

  return (
    <>
      <Surroundings dark={dark} high={high} area={area} walls={walls} facing={faced(0, yaw)} watched={watched} />
      <Cabinets racks={racks} devices={devices} activeId={activeId} yaw={yaw} high={high} ultra={ultra} dark={dark} />
      <Desks desks={desks} racks={racks} cables={drawn} dark={dark} high={high} />
      <Poles posts={posts} dark={dark} high={high} />
      <Devices places={places} plugs={plugs} pulled={out} high={high} ultra={ultra} near={near} />
      <Cables cables={drawn} pickedId={picked} loose={looseIds} high={high} ultra={ultra} />
      {loose.length > 0 && <LooseCables cables={loose} route={route} />}
      {watcher && <Sight place={watcher} />}
      <Marks places={places} compatible={compatible} yaw={yaw} />
      <Landing racks={racks} desks={desks} posts={posts} />
      <FloorMarks desks={desks} posts={posts} />
      <Names places={places} cables={drawn} dark={dark} />
    </>
  );
}

const GLIDE_MS = 190;
/** When more than this move at once the desk has closed up: they just stand there. */
const GLIDE_MOST = 8;
const apart = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** What the lab puts somewhere else, or the hand lets go of, glides to its place. Tells which devices are on their way. */
function useGlide(places: readonly Placed[], held: ReadonlySet<Id> | undefined, jump: boolean): ReadonlySet<Id> | undefined {
  const { carry } = useRoomKit();
  const invalidate = useThree((s) => s.invalidate);
  const [seen, setSeen] = useState({ places, held });
  const [from, setFrom] = useState<ReadonlyMap<Id, V3>>();
  if (seen.places !== places || seen.held !== held) {
    const before = new Map(seen.places.map((p) => [p.device.id, p.at]));
    const moved = new Map<Id, V3>();
    for (const { device, at } of places) {
      const was = before.get(device.id);
      if (held?.has(device.id)) continue;
      // What was put down with its desk is where it belongs already.
      const now = carry.of(device.id);
      if (seen.held?.has(device.id) && now && apart(now, at) < 0.001) continue;
      if (seen.held?.has(device.id) || (was && was !== at && apart(was, at) > 0.001)) moved.set(device.id, was ?? at);
    }
    setSeen({ places, held });
    if (moved.size && (moved.size <= GLIDE_MOST || seen.held)) setFrom(new Map([...(from ?? []), ...moved]));
  }

  // Whatever else was in the hand stands in its own place again.
  useLayoutEffect(() => {
    if (!held) carry.drop(carry.ids().filter((id) => !from?.has(id)));
  }, [held, places, from, carry]);

  const latest = useRef(places);
  latest.current = places;
  useLayoutEffect(() => {
    if (!from) return;
    const start = new Map([...from].map(([id, was]) => [id, carry.of(id) ?? was]));
    const arrive = () => {
      carry.drop(from.keys());
      invalidate();
      setFrom(undefined);
    };
    if (jump) return arrive();
    carry.move(start);
    let begun: number | undefined;
    let frame = requestAnimationFrame(function step(now) {
      begun ??= now;
      const t = Math.min(1, (now - begun) / GLIDE_MS);
      if (t === 1) return arrive();
      const k = 1 - (1 - t) ** 3;
      const at = new Map<Id, V3>();
      for (const { device, at: to } of latest.current) {
        const a = start.get(device.id);
        if (a) at.set(device.id, [a[0] + (to[0] - a[0]) * k, a[1] + (to[1] - a[1]) * k, a[2] + (to[2] - a[2]) * k]);
      }
      carry.move(at);
      invalidate();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [from, jump, carry, invalidate]);
  return useMemo(() => from && new Set(from.keys()), [from]);
}

/** Pictures per second, while they are asked for. Written straight to the page, twice a second. */
export function Pace({ line }: { line: React.RefObject<HTMLElement | null> }) {
  const on = useHand((s) => s.pace);
  const { gl, invalidate } = useThree();
  const card = useMemo(() => {
    const name = rendererName(gl.getContext());
    return /ANGLE \([^,]*, ([^,(]*)/.exec(name)?.[1]?.trim() || name;
  }, [gl]);
  const count = useRef({ pictures: 0, since: 0 });
  useEffect(() => {
    count.current = { pictures: 0, since: performance.now() };
    invalidate();
  }, [on, invalidate]);
  useFrame(() => {
    if (!on) return;
    const c = count.current;
    const now = performance.now();
    c.pictures++;
    if (now - c.since >= 500 && line.current) {
      const { calls, triangles } = gl.info.render;
      line.current.textContent = `${Math.round((c.pictures * 1000) / (now - c.since))} FPS · ${calls} draw · ${Math.round(triangles / 1000)}k △ · ${card}`;
      count.current = { pictures: 0, since: now };
    }
    invalidate();
  });
  return null;
}

const corner = new THREE.Vector3();
/** Keeps the card of the picked device next to it on the screen while the picture moves. */
export function BesideDevice({ card, left, right, covered }: { card: React.RefObject<HTMLDivElement | null>; left: THREE.Vector3; right: THREE.Vector3; /** Pixels on the right that something lies over. */ covered: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const place = [...left.toArray(), ...right.toArray()].join();
  useEffect(() => invalidate(), [place, covered, invalidate]);
  useFrame(({ camera, size }) => {
    const el = card.current;
    if (!el) return;
    camera.updateMatrixWorld();
    const at = (v: THREE.Vector3) => {
      corner.copy(v).project(camera);
      return { x: ((corner.x + 1) * size.width) / 2, y: ((1 - corner.y) * size.height) / 2 };
    };
    const [a, b] = [at(left), at(right)];
    // Out of the picture the card would point at nothing; over what is in the hand it would be in the way.
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    el.style.visibility = useHand.getState().held || middle.x < 0 || middle.x > size.width || middle.y < 0 || middle.y > size.height ? 'hidden' : 'visible';
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const gap = 14;
    const wide = size.width - (size.width > 900 ? covered : 0);
    // Right of the rack; left of it when there is no room; else in the corner, clear of the device.
    const x = b.x + gap + w < wide - 8 ? b.x + gap : a.x - gap - w > 8 ? Math.min(a.x - gap, wide - 8) - w : wide - w - 8;
    const y = b.y - h / 2;
    el.style.transform = `translate(${Math.round(Math.max(8, x))}px, ${Math.round(Math.max(8, Math.min(size.height - h - 62, y)))}px)`;
  });
  return null;
}
