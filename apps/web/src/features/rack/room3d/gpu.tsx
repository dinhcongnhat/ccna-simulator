import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { V3 } from './wire';

/**
 * How the room is drawn: things that look alike go to the graphics card together, in one call.
 * Each of these keeps its buffers and only fills in new numbers, so a change never makes
 * anything disappear for a frame.
 */

/** Middle, size, colour, and a turn around its own x and z axes. */
export type Box = readonly [x: number, y: number, z: number, w: number, h: number, d: number, color: string, rx?: number, rz?: number];

/** Boxes that belong to one thing and move with it. */
export interface Group {
  id: string;
  at: V3;
  yaw: number;
  scale: number;
  boxes: readonly Box[];
}

const colors = new Map<string, V3>();
/** A colour as the graphics card wants it. */
export function rgb(color: string): V3 {
  let known = colors.get(color);
  if (!known) colors.set(color, (known = new THREE.Color(color).toArray() as unknown as V3));
  return known;
}

/**
 * What is in the hand, and where in the room it is held. Everything drawn for it follows. It is
 * a place, not a distance: the lab may move the thing meanwhile without it jumping in the hand.
 */
export class Carry {
  private readonly held = new Map<string, V3>();
  private readonly followers = new Set<() => void>();

  /** `undefined` for what stands in its own place. */
  of(id: string): V3 | undefined {
    return this.held.get(id);
  }
  /** Everything that is held or on its way. */
  ids(): string[] {
    return [...this.held.keys()];
  }
  get active(): boolean {
    return this.held.size > 0;
  }
  move(held: ReadonlyMap<string, V3>): void {
    for (const [id, at] of held) this.held.set(id, at);
    for (const f of this.followers) f();
  }
  drop(ids: Iterable<string> = [...this.held.keys()]): void {
    let any = false;
    for (const id of ids) any = this.held.delete(id) || any;
    if (any) for (const f of this.followers) f();
  }
  follow(f: () => void): () => void {
    this.followers.add(f);
    return () => this.followers.delete(f);
  }
}

export interface Kit {
  carry: Carry;
  box: THREE.BufferGeometry;
  /** A box with its edges taken off, for small parts seen from close by. */
  bevel: THREE.BufferGeometry;
  plane: THREE.BufferGeometry;
  /** A soft round light. */
  glow: THREE.Texture;
  dispose(): void;
}

export function makeKit(): Kit {
  const box = new THREE.BoxGeometry();
  const bevel = new RoundedBoxGeometry(1, 1, 1, 1, 0.11);
  const plane = new THREE.PlaneGeometry();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const light = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 8; i++) light.addColorStop(i / 8, `rgba(255,255,255,${((1 - i / 8) ** 2.2).toFixed(3)})`);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 128, 128);
  const glow = new THREE.CanvasTexture(canvas);
  return {
    carry: new Carry(),
    box,
    bevel,
    plane,
    glow,
    dispose: () => [box, bevel, plane, glow].forEach((x) => x.dispose()),
  };
}

export const KitContext = createContext<Kit>(null as unknown as Kit);
export const useKit = () => useContext(KitContext);

/** Asks for a new picture because something in the room changed: its shadows are drawn anew as well. A camera that only moves keeps them. */
export function useRedraw(): () => void {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  return useCallback(() => {
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [gl, invalidate]);
}

/** Something for the graphics card that lives as long as what it was made from. */
export function useOwned<T extends { dispose(): void }>(make: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(make, deps);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

/** Room for this many: grows in steps and never shrinks, so buffers are seldom made anew. */
function useCapacity(count: number): number {
  const size = useRef(16);
  while (size.current < count) size.current *= 2;
  return size.current;
}

/** Writes the place, turn and size of a box into the list the graphics card reads. */
function writeBox(out: Float32Array, at: number, g: Group, spot: V3, [x, y, z, w, h, d, , rx = 0, rz = 0]: Box) {
  const [sin, cos, k] = [Math.sin(g.yaw), Math.cos(g.yaw), g.scale];
  const [sx, cx, sz, cz] = [Math.sin(rx), Math.cos(rx), Math.sin(rz), Math.cos(rz)];
  const axis = (ax: number, ay: number, az: number, size: number, i: number) => {
    out[at + i] = (ax * cos + az * sin) * size * k;
    out[at + i + 1] = ay * size * k;
    out[at + i + 2] = (-ax * sin + az * cos) * size * k;
    out[at + i + 3] = 0;
  };
  axis(cz, sz * cx, sz * sx, w, 0);
  axis(-sz, cz * cx, cz * sx, h, 4);
  axis(0, -sx, cx, d, 8);
  out[at + 12] = spot[0] + (x * cos + z * sin) * k;
  out[at + 13] = spot[1] + y * k;
  out[at + 14] = spot[2] + (-x * sin + z * cos) * k;
  out[at + 15] = 1;
}

export interface BoxesProps {
  groups: readonly Group[];
  material: THREE.Material;
  /** Any shape one metre big; a box when left out. */
  shape?: THREE.BufferGeometry;
  order?: number;
  /** Also drawn upside down under the floor, which lets a little of it through. */
  mirrored?: boolean;
  /** Stands in the light: throws a shadow, and others fall on it. */
  solid?: boolean;
  /** Gives access to the drawn object, for switching it on and off by distance. */
  handle?: React.RefObject<THREE.InstancedMesh | null>;
}

/** Any number of boxes, or of another shape, in one call. */
export function Boxes({ groups, material, shape, order = 0, mirrored = false, solid = false, handle }: BoxesProps) {
  const kit = useKit();
  const invalidate = useRedraw();
  const geometry = shape ?? kit.box;
  const count = groups.reduce((sum, g) => sum + g.boxes.length, 0);
  const capacity = useCapacity(count);
  const { mesh, twin } = useMemo(() => {
    const make = () => {
      const m = new THREE.InstancedMesh(geometry, material, 0);
      m.frustumCulled = false;
      m.raycast = () => {};
      return m;
    };
    const mesh = make();
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16).setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const twin = make();
    twin.instanceMatrix = mesh.instanceMatrix;
    twin.instanceColor = mesh.instanceColor;
    return { mesh, twin };
  }, [geometry, material, capacity]);
  useEffect(
    () => () => {
      mesh.dispose();
      twin.dispose();
    },
    [mesh, twin],
  );

  mesh.castShadow = mesh.receiveShadow = solid;
  useLayoutEffect(() => {
    const place = mesh.instanceMatrix.array as Float32Array;
    const paint = mesh.instanceColor!.array as Float32Array;
    let i = 0;
    for (const g of groups) {
      const spot = kit.carry.of(g.id) ?? g.at;
      for (const b of g.boxes) {
        writeBox(place, i * 16, g, spot, b);
        paint.set(rgb(b[6]), i * 3);
        i++;
      }
    }
    mesh.count = twin.count = i;
    mesh.visible = twin.visible = i > 0;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    if (handle) handle.current = mesh;
    invalidate();

    // What is in the hand moves many times before anything else changes: only its own boxes are written again.
    let held: { g: Group; first: number }[] = [];
    return kit.carry.follow(() => {
      const now: typeof held = [];
      let first = 0;
      for (const g of groups) {
        if (kit.carry.of(g.id)) now.push({ g, first });
        first += g.boxes.length;
      }
      const touched = new Map([...held, ...now].map((h) => [h.first, h]));
      held = now;
      for (const { g, first: from } of touched.values()) {
        const spot = kit.carry.of(g.id) ?? g.at;
        g.boxes.forEach((b, n) => writeBox(place, (from + n) * 16, g, spot, b));
        mesh.instanceMatrix.addUpdateRange(from * 16, g.boxes.length * 16);
      }
      if (touched.size) mesh.instanceMatrix.needsUpdate = true;
    });
  }, [mesh, twin, groups, kit, invalidate, handle]);

  return (
    <>
      <primitive object={mesh} renderOrder={order} />
      {mirrored && (
        <group scale={[1, -1, 1]}>
          <primitive object={twin} renderOrder={order} />
        </group>
      )}
    </>
  );
}

/** A lamp: middle, colour, and how wide its light is, in the measures of its group. */
export type Lamp = readonly [x: number, y: number, z: number, color: string, size: number];
export interface LampGroup extends Omit<Group, 'boxes'> {
  lamps: readonly Lamp[];
}

const LAMP_VERTEX = `
attribute vec3 tint;
attribute float size;
uniform float scale;
uniform float least;
varying vec3 shine;
void main() {
  shine = tint;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_PointSize = max(least, size * scale / -p.z);
}`;
const LAMP_FRAGMENT = `
varying vec3 shine;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.46, 0.3, d);
  gl_FragColor = vec4(mix(shine, vec3(1.0), core * 0.35), core + pow(1.0 - d, 2.6) * 0.75);
  #include <colorspace_fragment>
}`;

/** Every lamp of the room in one call: round, with a soft shine, and never too small to see. */
export function Lamps({ groups }: { groups: readonly LampGroup[] }) {
  const kit = useKit();
  const invalidate = useThree((s) => s.invalidate);
  const count = groups.reduce((sum, g) => sum + g.lamps.length, 0);
  const capacity = useCapacity(count);
  const material = useOwned(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: LAMP_VERTEX,
        fragmentShader: LAMP_FRAGMENT,
        uniforms: { scale: { value: 1 }, least: { value: 5 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  const geometry = useOwned(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [capacity]);

  useLayoutEffect(() => {
    const [position, tint, size] = ['position', 'tint', 'size'].map((n) => geometry.getAttribute(n) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
    const place = () => {
      let i = 0;
      for (const g of groups) {
        const [sin, cos] = [Math.sin(g.yaw), Math.cos(g.yaw)];
        const [px, py, pz] = kit.carry.of(g.id) ?? g.at;
        for (const [x, y, z] of g.lamps) position.setXYZ(i++, px + (x * cos + z * sin) * g.scale, py + y * g.scale, pz + (-x * sin + z * cos) * g.scale);
      }
      position.needsUpdate = true;
    };
    place();
    let i = 0;
    for (const g of groups) {
      for (const [, , , color, wide] of g.lamps) {
        tint.setXYZ(i, ...(rgb(color) as [number, number, number]));
        size.setX(i++, wide * g.scale);
      }
    }
    tint.needsUpdate = true;
    size.needsUpdate = true;
    geometry.setDrawRange(0, i);
    invalidate();
    return kit.carry.follow(place);
  }, [geometry, groups, kit, invalidate]);

  useFrame(({ gl, camera }) => {
    const { uniforms } = material;
    uniforms.scale!.value = gl.domElement.height / 2 / Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360);
    uniforms.least!.value = 3.4 * gl.getPixelRatio();
  });
  return <points geometry={geometry} material={material} frustumCulled={false} raycast={() => {}} renderOrder={6} visible={count > 0} />;
}

/** A thin frame: middle and size in the measures of what it belongs to. */
export interface Outline {
  id: string;
  at: V3;
  yaw: number;
  scale: number;
  middle: V3;
  size: readonly [number, number];
  color: string;
  /** Lies flat instead of standing up. */
  flat?: boolean;
}

/** Frames whose lines are as wide on the screen from any distance. */
export function Outlines({ items, width = 2 }: { items: readonly Outline[]; width?: number }) {
  const kit = useKit();
  const invalidate = useThree((s) => s.invalidate);
  const capacity = useCapacity(items.length * 4);
  const material = useOwned(() => new LineMaterial({ vertexColors: true, linewidth: width, toneMapped: false }), [width]);
  const geometry = useOwned(() => {
    const g = new LineSegmentsGeometry();
    for (const [name, a, b] of [['place', 'instanceStart', 'instanceEnd'], ['paint', 'instanceColorStart', 'instanceColorEnd']] as const) {
      const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 6), 6, 1).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(a, new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      g.setAttribute(b, new THREE.InterleavedBufferAttribute(buffer, 3, 3));
      g.userData[name] = buffer;
    }
    g.instanceCount = 0;
    return g;
  }, [capacity]);
  const line = useMemo(() => {
    const l = new LineSegments2(geometry, material);
    l.frustumCulled = false;
    l.raycast = () => {};
    return l;
  }, [geometry, material]);

  useLayoutEffect(() => {
    const { place, paint } = geometry.userData as Record<'place' | 'paint', THREE.InstancedInterleavedBuffer>;
    const write = () => {
      items.forEach((o, n) => {
        const [w, h] = [o.size[0] / 2, o.size[1] / 2];
        const [sin, cos] = [Math.sin(o.yaw), Math.cos(o.yaw)];
        const spot = kit.carry.of(o.id) ?? o.at;
        const corner = (sx: number, sy: number) => {
          const [x, y, z] = [o.middle[0] + sx * w, o.middle[1] + (o.flat ? 0 : sy * h), o.middle[2] + (o.flat ? sy * h : 0)];
          return [spot[0] + (x * cos + z * sin) * o.scale, spot[1] + y * o.scale, spot[2] + (-x * sin + z * cos) * o.scale];
        };
        const [a, b, c, d] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
        (place.array as Float32Array).set([...a, ...b, ...b, ...c, ...c, ...d, ...d, ...a] as number[], n * 24);
      });
      place.needsUpdate = true;
    };
    write();
    items.forEach((o, n) => {
      const c = rgb(o.color);
      for (let k = 0; k < 8; k++) (paint.array as Float32Array).set(c, n * 24 + k * 3);
    });
    paint.needsUpdate = true;
    geometry.instanceCount = items.length * 4;
    invalidate();
    return kit.carry.follow(write);
  }, [geometry, items, kit, invalidate]);
  return <primitive object={line} renderOrder={5} visible={items.length > 0} />;
}

/** Words that keep their size on the screen and stay readable from anywhere. */
export interface Label {
  id: string;
  at: V3;
  /** The place of the thing it belongs to: when that is in the hand, the words go along. */
  home?: V3;
  text: string;
  /** Pixels between the point and the middle of the words, upwards. */
  up?: number;
  small?: boolean;
  tone?: 'plain' | 'cable';
}

const LABEL_VERTEX = `
attribute vec3 spot;
attribute vec3 size;
attribute vec4 part;
uniform vec2 view;
varying vec2 place;
void main() {
  place = part.xy + (position.xy + 0.5) * part.zw;
  vec4 eye = modelViewMatrix * vec4(spot, 1.0);
  vec4 p = projectionMatrix * eye;
  p.xy += (position.xy * size.xy + vec2(0.0, size.z)) / view * 2.0 * p.w;
  // A hand's breadth nearer than it is, so the cable it belongs to does not run through it.
  vec4 nearer = projectionMatrix * (eye + vec4(0.0, 0.0, 0.1, 0.0));
  p.z = nearer.z / nearer.w * p.w;
  gl_Position = p;
}`;
const LABEL_FRAGMENT = `
uniform sampler2D map;
varying vec2 place;
void main() {
  gl_FragColor = texture2D(map, place);
  if (gl_FragColor.a < 0.02) discard;
  #include <colorspace_fragment>
}`;
const LABEL_FONT = "'Cnet Home', system-ui, sans-serif";

export function Labels({ items, dark }: { items: readonly Label[]; dark: boolean }) {
  const kit = useKit();
  const invalidate = useThree((s) => s.invalidate);
  const dpr = useThree((s) => s.viewport.dpr);
  const capacity = useCapacity(items.length);
  const words = JSON.stringify(items.map(({ text, small, tone }) => [text, small, tone]));
  /** All words in one picture, a row each, drawn as sharp as the screen is. */
  const { map, rows } = useMemo(() => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const list = JSON.parse(words) as [string, boolean | undefined, Label['tone'] | undefined][];
    const rows = list.map(([text, small, tone]) => {
      const [font, height] = small ? [12, 20] : [15, 26];
      ctx.font = `650 ${font * dpr}px ${LABEL_FONT}`;
      return { text, font, tone, w: Math.ceil(ctx.measureText(text).width / dpr) + (small ? 14 : 20), h: height, y: 0 };
    });
    let high = 0;
    for (const r of rows) {
      r.y = high;
      high += r.h + 2;
    }
    canvas.width = Math.max(2, Math.ceil(Math.max(0, ...rows.map((r) => r.w)) * dpr));
    canvas.height = Math.max(2, Math.ceil(high * dpr));
    ctx.scale(dpr, dpr);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const r of rows) {
      ctx.beginPath();
      ctx.roundRect(0.5, r.y + 0.5, r.w - 1, r.h - 1, r.h / 2);
      ctx.fillStyle = r.tone === 'cable' ? '#f59e0b' : dark ? 'rgba(9,20,38,0.86)' : 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.strokeStyle = r.tone === 'cable' ? '#fcd34d' : dark ? 'rgba(120,170,225,0.4)' : 'rgba(30,64,110,0.28)';
      ctx.stroke();
      ctx.font = `650 ${r.font}px ${LABEL_FONT}`;
      ctx.fillStyle = r.tone === 'cable' ? '#1c1300' : dark ? '#eaf4ff' : '#0b1b34';
      ctx.fillText(r.text, r.w / 2, r.y + r.h / 2 + 0.5);
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    return { map, rows };
  }, [words, dpr, dark]);
  useEffect(() => () => map.dispose(), [map]);

  const material = useOwned(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: LABEL_VERTEX,
        fragmentShader: LABEL_FRAGMENT,
        uniforms: { map: { value: null }, view: { value: new THREE.Vector2(1, 1) } },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  const geometry = useOwned(() => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = kit.plane.index!.clone();
    g.setAttribute('position', kit.plane.getAttribute('position').clone());
    for (const [name, n] of [['spot', 3], ['size', 3], ['part', 4]] as const) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [capacity, kit]);

  useLayoutEffect(() => {
    const [spot, size, part] = ['spot', 'size', 'part'].map((n) => geometry.getAttribute(n) as THREE.InstancedBufferAttribute) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
    const image = map.image as HTMLCanvasElement;
    const [wide, high] = [image.width / dpr, image.height / dpr];
    const place = () => {
      items.forEach((l, i) => {
        const held = l.home && kit.carry.of(l.id);
        const go = (k: 0 | 1 | 2) => l.at[k] + (held ? held[k] - l.home![k] : 0);
        spot.setXYZ(i, go(0), go(1), go(2));
      });
      spot.needsUpdate = true;
    };
    place();
    items.forEach((l, i) => {
      const r = rows[i]!;
      size.setXYZ(i, r.w, r.h, l.up ?? 0);
      part.setXYZW(i, 0, 1 - (r.y + r.h) / high, r.w / wide, r.h / high);
    });
    size.needsUpdate = true;
    part.needsUpdate = true;
    geometry.instanceCount = items.length;
    material.uniforms.map!.value = map;
    invalidate();
    return kit.carry.follow(place);
  }, [geometry, material, items, map, rows, dpr, kit, invalidate]);

  useFrame(({ size }) => {
    (material.uniforms.view!.value as THREE.Vector2).set(size.width, size.height);
  });
  return <mesh geometry={geometry} material={material} frustumCulled={false} raycast={() => {}} renderOrder={8} visible={items.length > 0} />;
}
