import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import type { SessionProjection } from '@ccna-sim/contracts';
import type { Device } from '@ccna-sim/engine';
import { useUiPrefs } from '../../../i18n/locale';
import { useOwned } from './gpu';
import { wallScreens, type Walls } from './lab';
import { WALL, Traffic, nocFacts, nocLine, paintNoc } from './noc';
import { texture } from './skins';

/** What the wall of screens watches: a lab, and how to get at its devices. */
export interface Watched {
  projection: SessionProjection;
  deviceOf: (id: string) => Device | undefined;
  /** The same as long as it is the same lab: its traffic is remembered by it. */
  lab: object;
  /** Told in words what is on the screens. */
  line?: React.RefObject<HTMLElement | null>;
}
const memory = new WeakMap<object, Traffic>();
const trafficOf = (lab: object) => {
  let t = memory.get(lab);
  if (!t) memory.set(lab, (t = new Traffic()));
  return t;
};

/** At least this long between two pictures; the simple one mostly when something happened. */
const PACE_MS = { high: 2000, low: 1200 };
const SELDOM_MS = 15_000;

/** The screens on the wall, with the state of the lab as it is now. */
export const VideoWall = memo(function VideoWall({ walls, watched, high, mirrored }: { walls: Walls; watched: Watched; high: boolean; mirrored: boolean }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const invalidate = useThree((s) => s.invalidate);
  const map = useOwned(() => {
    const canvas = document.createElement('canvas');
    // Sharp enough to be read when the camera goes there.
    [canvas.width, canvas.height] = high ? [WALL.w, WALL.h] : [WALL.w / 2, WALL.h / 2];
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#071326';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const t = texture(canvas, high ? 16 : 1);
    if (!high) {
      // Painted again and again: without the smaller copies that would have to be made each time.
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
    }
    return t;
  }, [high]);
  const { x, y, z, w, h } = wallScreens(walls);

  const now = useRef(watched);
  now.current = watched;
  const last = useRef({ at: 0, key: '', of: undefined as unknown });
  const timer = useRef(0);
  const draw = useRef(() => {});
  draw.current = () => {
    timer.current = 0;
    last.current.at = performance.now();
    const { projection, deviceOf, lab, line } = now.current;
    const facts = nocFacts(projection, deviceOf, trafficOf(lab));
    // The clock and the traffic never rest: without a graphics card they are drawn along once in a while.
    const key = JSON.stringify(high ? facts : { ...facts, traffic: 0, talkers: 0, at: Math.floor(facts.at / SELDOM_MS) }) + vi;
    if (last.current.key === key && last.current.of === map) return;
    Object.assign(last.current, { key, of: map });
    paintNoc(map.image as HTMLCanvasElement, facts, vi);
    map.needsUpdate = true;
    if (line?.current) line.current.textContent = nocLine(facts, vi);
    invalidate();
  };
  // At once when the screens are new, then no more often than they can be read.
  useLayoutEffect(() => draw.current(), [map, vi, watched.lab]);
  useEffect(() => {
    if (timer.current) return;
    const wait = Math.max(120, last.current.at + PACE_MS[high ? 'high' : 'low'] - performance.now());
    timer.current = window.setTimeout(() => draw.current(), wait);
  }, [watched.projection, high]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // The letters of the site may arrive after the first picture.
  useEffect(() => {
    let on = true;
    void Promise.allSettled([document.fonts?.load("700 20px 'JetBrains Mono'"), document.fonts?.load("700 20px 'Cnet Home'")]).then(() => {
      if (!on) return;
      last.current.key = '';
      draw.current();
    });
    return () => {
      on = false;
    };
  }, [map]);

  return (
    <>
      {(mirrored ? [1, -1] : [1]).map((up) => (
        <group key={up} scale={[1, up, 1]}>
          <mesh position={[x, y, z]} raycast={() => {}}>
            <planeGeometry args={[w, h]} />
            <meshBasicMaterial map={map} toneMapped={false} fog={false} />
          </mesh>
        </group>
      ))}
    </>
  );
});
