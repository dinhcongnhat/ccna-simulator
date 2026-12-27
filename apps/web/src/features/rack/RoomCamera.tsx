import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

export const CAMERA_FOV = 40;
const TAN = Math.tan((CAMERA_FOV * Math.PI) / 360);
/** The camera looks down a little, always by the same angle: it never turns, it only moves and zooms. */
const TILT = 0.1;
/** Screen height taken by the bar under the picture, and a margin above it. */
const BAR_PX = 62;
const MARGIN_PX = 16;

/** An upright rectangle in the room, in metres, and which way it faces. */
export interface Shot {
  /** Changes when the camera should go there, also when it is the same place again. */
  key: string;
  center: THREE.Vector3;
  width: number;
  height: number;
  /** Direction towards the camera, as an angle around the vertical axis. */
  yaw: number;
  /** Pixels on the right that something lies over: the shot stays clear of them where the screen is wide enough. */
  covered?: number;
}

export interface CameraHandle {
  zoom: (factor: number) => void;
  pan: (right: number, up: number) => void;
  /** While something is in the hand, pulling does not move the picture. */
  hold: (on: boolean) => void;
  /** Asks for one new picture. */
  draw: () => void;
}

/** Where the camera stands and what it aims at: the shot fills the space above the bar. */
function eyeOf(shot: Shot, size: { width: number; height: number }) {
  const h = Math.max(1, size.height);
  const covered = size.width > 900 ? (shot.covered ?? 0) : 0;
  const aspect = (size.width - covered) / h;
  const free = Math.max(0.55, 1 - (BAR_PX + MARGIN_PX) / h);
  const distance = Math.max(shot.height / 2 / TAN / free, shot.width / 2 / TAN / aspect) * 1.05;
  const dir = new THREE.Vector3(0, Math.sin(TILT), Math.cos(TILT)).applyAxisAngle(new THREE.Vector3(0, 1, 0), shot.yaw);
  const aim = shot.center.clone().add(new THREE.Vector3(Math.cos(shot.yaw), 0, -Math.sin(shot.yaw)).multiplyScalar((covered / h) * distance * TAN));
  aim.y -= ((BAR_PX - MARGIN_PX) / 2 / h) * distance * TAN * 2;
  return { eye: aim.clone().addScaledVector(dir, distance), aim };
}

export function RoomCamera({
  shot,
  room,
  slow,
  handle,
  near,
  onBusy,
  onPace,
}: {
  shot: Shot;
  /** What there is to see: the camera cannot be dragged away from it. */
  room: { box: THREE.Box3; reach: number };
  /** Drawn by the processor: the camera jumps instead of flying. */
  slow: boolean;
  handle: React.RefObject<CameraHandle | null>;
  /** Told at every picture: how far the camera is from what it looks at. */
  near: React.RefObject<number>;
  onBusy: (busy: boolean) => void;
  /** Pictures per second on the flight that just ended. */
  onPace: (fps: number) => void;
}) {
  const { camera, invalidate, size } = useThree();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const controls = useRef<any>(null);
  const flight = useRef<{ from: THREE.Vector3; to: THREE.Vector3; aimFrom: THREE.Vector3; aimTo: THREE.Vector3; t: number; pictures: number; spent: number }>(null);
  const shown = useRef<string>(undefined);
  /** Moved by hand since the last flight: resizing the window must not take that away. */
  const byHand = useRef(false);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const first = shown.current === undefined;
    const same = shown.current === shot.key;
    if (same && byHand.current) return;
    shown.current = shot.key;
    byHand.current = false;
    const { eye: to, aim } = eyeOf(shot, size);
    if (first || same || slow || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      flight.current = null;
      camera.position.copy(to);
      c.target.copy(aim);
      c.update();
      camera.updateMatrixWorld();
      onBusy(false);
    } else {
      flight.current = { from: camera.position.clone(), to, aimFrom: c.target.clone(), aimTo: aim, t: 0, pictures: 0, spent: 0 };
      onBusy(true);
    }
    invalidate();
    // The shot is a new object on every render; its key says when it is another place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shot.key, size.width, size.height, slow, camera, invalidate, onBusy]);

  useFrame((_, dt) => {
    const f = flight.current;
    if (!controls.current) return;
    near.current = camera.position.distanceTo(controls.current.target);
    if (!f) return;
    // Before the first picture there was a rest, which says nothing about how fast they come.
    if (f.t > 0) {
      f.pictures++;
      f.spent += dt;
    }
    f.t = Math.min(1, f.t + Math.min(dt, 0.05) / 0.4);
    const k = 1 - (1 - f.t) ** 3;
    camera.position.lerpVectors(f.from, f.to, k);
    controls.current.target.lerpVectors(f.aimFrom, f.aimTo, k);
    controls.current.update();
    if (f.t === 1) {
      flight.current = null;
      onBusy(false);
      if (f.pictures > 2) onPace(f.pictures / f.spent);
    }
    near.current = camera.position.distanceTo(controls.current.target);
    invalidate();
  }, -2);

  /** Keeps the point looked at inside the room; the eye moves along, so the angle stays. */
  const keepInside = () => {
    const c = controls.current;
    if (!c || flight.current) return;
    const at = room.box.clampPoint(c.target, new THREE.Vector3());
    const back = at.sub(c.target);
    if (back.lengthSq() < 1e-8) return;
    c.target.add(back);
    camera.position.add(back);
  };

  useEffect(() => {
    const moved = () => {
      flight.current = null;
      byHand.current = true;
      onBusy(false);
      keepInside();
      controls.current?.update();
      invalidate();
    };
    handle.current = {
      zoom: (factor) => {
        const c = controls.current;
        if (!c) return;
        const away = camera.position.clone().sub(c.target);
        away.setLength(THREE.MathUtils.clamp(away.length() * factor, c.minDistance, c.maxDistance));
        camera.position.copy(c.target).add(away);
        moved();
      },
      pan: (right, up) => {
        const c = controls.current;
        if (!c) return;
        const span = camera.position.distanceTo(c.target) * TAN * 2;
        const by = new THREE.Vector3(right * span, 0, 0).applyQuaternion(camera.quaternion).add(new THREE.Vector3(0, up * span, 0));
        c.target.add(by);
        camera.position.add(by);
        moved();
      },
      hold: (on) => {
        if (controls.current) controls.current.enabled = !on;
      },
      draw: invalidate,
    };
    return () => {
      handle.current = null;
    };
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableRotate={false}
      screenSpacePanning
      zoomToCursor
      zoomSpeed={1.3}
      enableDamping={false}
      minDistance={0.28}
      // On a narrow screen the whole room only fits from further away.
      maxDistance={room.reach * Math.max(1, (1.1 * size.height) / Math.max(1, size.width))}
      mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: undefined }}
      touches={{ ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN }}
      onStart={() => {
        if (flight.current) onBusy(false);
        flight.current = null;
        byHand.current = true;
      }}
      onChange={() => {
        keepInside();
        invalidate();
      }}
    />
  );
}
