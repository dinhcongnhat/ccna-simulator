import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CableSegment, Id, PortRef, ProjectedDevice, Rack } from '@ccna-sim/contracts';
import { SAFETY_LIMITS } from '@ccna-sim/contracts';
import { mmToMeters as m, type BenchLayout } from '@ccna-sim/lab-domain';
import { useStudio } from '../../../state/studio';
import { Boxes, KitContext, Lamps, makeKit, rgb, useKit, useOwned, type Box, type Group, type Kit, type LampGroup } from './gpu';
import { HEADER, SIGN, cabinetSolid, lightLines, railSheets, shapeOf, shines } from './cabinet';
import { cableways, deskBoards, deskFrame, deskSpan } from './desk';
import { gearCase } from './gear';
import { partsOf, type PlugLook } from './hardware';
import { fitLines, makeReflections, makeSurfaces, neverThin, tune, type Surfaces } from './materials';
import { Models, modelName } from './models';
import { paintFloor, paintHeaders, paintRails, paintSkin, paintWood, skinKey, usedUnits } from './skins';
import { gearHeight, rackFrame, yawOf, type Placed } from './scene';
import { bendRadius, cableRadius, joinTubes, roundPath, toMetres, tubeOf, type Tube, type V3 } from './wire';

/** Everything in the room that can be seen. What did not change is not drawn anew, and nothing here changes the lab. */

export interface RoomKit extends Kit {
  surfaces: Surfaces;
  models: Models;
  gear: THREE.BufferGeometry;
}
export const useRoomKit = () => useKit() as RoomKit;

/** The graphics card, as the browser calls it. */
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/** Owns what the graphics card keeps for the room, and gives it back when the room is left. */
export function RoomKitProvider({ onKit, children }: { onKit: (kit: RoomKit | undefined) => void; children: React.ReactNode }) {
  const invalidate = useThree((s) => s.invalidate);
  const kit = useMemo((): RoomKit => {
    const base = makeKit();
    const [surfaces, models, gear] = [makeSurfaces(base.glow, () => invalidate()), new Models(), gearCase()];
    return {
      ...base,
      surfaces,
      models,
      gear,
      dispose: () => {
        [surfaces, models, gear].forEach((x) => x.dispose());
        base.dispose();
      },
    };
  }, [invalidate]);
  useLayoutEffect(() => {
    onKit(kit);
    return () => onKit(undefined);
  }, [kit, onKit]);
  useEffect(() => () => kit.dispose(), [kit]);
  return <KitContext.Provider value={kit}>{children}</KitContext.Provider>;
}

const still = (id: string, boxes: readonly Box[], at: V3 = [0, 0, 0], yaw = 0): Group => ({ id, at, yaw, scale: 1, boxes });
/** Which side of something that is turned by `own` the viewer sees: 1 for its front. */
export const faced = (own: number, viewer: number): 1 | -1 => (Math.cos(own - viewer) >= -1e-6 ? 1 : -1);
const footOf = (r: Rack): V3 => r.positionMm.map(m) as unknown as V3;
const PIECE: Box = [0, 0, 0, 1, 1, 1, '#ffffff'];

/** Light, air, floor and walls. */
export const Surroundings = memo(function Surroundings({ dark, high, area, facing }: { dark: boolean; high: boolean; /** Left, right, back and front of what stands in the room. */ area: readonly [number, number, number, number]; /** The side the viewer is on: 1 in front, -1 behind. */ facing: 1 | -1 }) {
  const { surfaces } = useRoomKit();
  const { gl, scene, invalidate } = useThree();
  const [x0, x1, z0, z1] = area;
  const middle = (x0 + x1) / 2;

  useLayoutEffect(() => {
    tune(surfaces, high);
    invalidate();
  }, [surfaces, high, invalidate]);
  useFrame(({ camera, gl }) => fitLines(surfaces, camera as THREE.PerspectiveCamera, gl.domElement.height));
  useLayoutEffect(() => {
    if (!high) return;
    const light = makeReflections(gl, dark);
    scene.environment = light.texture;
    scene.environmentIntensity = dark ? 0.95 : 1;
    invalidate();
    return () => {
      scene.environment = null;
      light.dispose();
    };
  }, [gl, scene, high, dark, invalidate]);

  const tiles = useOwned(() => paintFloor(dark), [dark]);
  const floor = useOwned(() => {
    const [w, d] = [x1 - x0 + 24, z1 - z0 + 24];
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2).translate(middle, 0, (z0 + z1) / 2);
    const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
    // The joints lie on whole tiles of the room, however large the floor is.
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 0.6 + 0.5, -p.getZ(i) / 0.6 + 0.5);
    return g;
  }, [x0, x1, z0, z1]);
  const walls = useOwned(() => {
    const [low, mid, top] = (dark ? ['#101e33', '#12233c', '#0a1423'] : ['#dfe6ee', '#eef2f7', '#f7f9fc']).map(rgb) as [V3, V3, V3];
    const g = new THREE.BufferGeometry();
    const [position, color]: [number[], number[]] = [[], []];
    const levels = [[0, low], [1.5, mid], [3.4, mid], [9, top]] as const;
    const [l, r] = [x0 - 11.5, x1 + 11.5];
    // Each wall is seen from inside only: standing behind it, one looks through it.
    for (const [ax, az, bx, bz] of [[l, z0 - 2.6, r, z0 - 2.6], [r, z1 + 2.6, l, z1 + 2.6]] as const) {
      for (let i = 1; i < levels.length; i++) {
        const [[y0, c0], [y1, c1]] = [levels[i - 1]!, levels[i]!];
        for (const [x, y, z, c] of [[ax, y0, az, c0], [bx, y0, bz, c0], [bx, y1, bz, c1], [ax, y0, az, c0], [bx, y1, bz, c1], [ax, y1, az, c1]] as const) {
          position.push(x, y, z);
          color.push(...c);
        }
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    return g;
  }, [x0, x1, z0, z1, dark]);
  const air = dark ? '#0f1c30' : '#e4eaf1';
  return (
    <>
      <color attach="background" args={[air]} />
      <fog attach="fog" args={[air, 9, 34]} />
      <hemisphereLight args={dark ? ['#cfe4ff', '#31425c', high ? 1.15 : 2] : ['#ffffff', '#a9b6c6', high ? 1.2 : 2]} />
      {/* The lamps stand on the viewer's side, so the face looked at is never in shadow. */}
      <directionalLight position={[middle + 2.4, 5, 4.6 * facing]} intensity={dark ? 2.5 : 1.9} color="#f4f8ff" />
      <directionalLight position={[middle - 3.4, 1.6, 4 * facing]} intensity={dark ? 1 : 0.8} color="#cfe3ff" />
      <mesh geometry={walls} raycast={() => {}} frustumCulled={false}>
        <meshBasicMaterial vertexColors toneMapped={false} fog={false} />
      </mesh>
      <mesh geometry={floor} raycast={() => {}} renderOrder={-2}>
        <meshStandardMaterial map={tiles} roughness={0.62} metalness={0.05} transparent={high} opacity={high ? (dark ? 0.86 : 0.9) : 1} />
      </mesh>
    </>
  );
});

/** The racks themselves: steel, rails, lines of light, sign and name. */
export const Cabinets = memo(function Cabinets({ racks, devices, activeId, yaw, high, dark }: { racks: readonly Rack[]; devices: readonly ProjectedDevice[]; activeId?: Id; /** Direction to the viewer. */ yaw: number; high: boolean; dark: boolean }) {
  const { surfaces, plane } = useRoomKit();
  const shapes = [...new Set(racks.map(shapeOf))];
  const most = SAFETY_LIMITS.MAX_RACK_U;
  const rails = useOwned(() => paintRails(most, high), [high]);
  const railMaterial = useOwned(() => new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.25 }), []);
  railMaterial.map = rails;

  const lines = useMemo(() => racks.map((r) => still(r.id, lightLines(r, r.id === activeId || racks.length === 1), footOf(r), yawOf(r))), [racks, activeId]);
  const glow = useMemo(() => racks.map((r) => still(r.id, shines(r, r.id === activeId || racks.length === 1, faced(yawOf(r), yaw)), footOf(r), yawOf(r))), [racks, activeId, yaw]);
  const signs = useMemo(
    () =>
      racks.map((r) => {
        const { depth, height } = rackFrame(r);
        const [y, w] = [height + 0.012 + SIGN.height / 2, SIGN.width - 0.05];
        const h = (w * 220) / 1600;
        const color = r.id === activeId || racks.length === 1 ? '#ffffff' : '#9fb3c8';
        const z = depth / 2 - 0.004 + 0.0012;
        return still(r.id, [[0, y, z, w, h, 1, color], [0, y, -z, w, h, 1, color, Math.PI, Math.PI]], footOf(r), yawOf(r));
      }),
    [racks, activeId],
  );
  const shade = useMemo(() => racks.map((r) => still(r.id, [[0, 0.0012, 0, m(r.widthMm) * 2.1, m(r.depthMm) * 1.7, 1, dark ? '#01030a' : '#5a6b80', -Math.PI / 2]], footOf(r), yawOf(r))), [racks, dark]);
  return (
    <>
      {shapes.map((shape) => (
        <CabinetShape key={shape} racks={racks.filter((r) => shapeOf(r) === shape)} rails={railMaterial} most={most} mirrored={high} />
      ))}
      <Headers racks={racks} devices={devices} />
      <Boxes groups={lines} material={surfaces.lit} mirrored={high} />
      <Boxes groups={signs} shape={plane} material={surfaces.sign} order={3} mirrored={high} />
      <Boxes groups={shade} shape={plane} material={surfaces.shade} order={0} />
      {dark && <Boxes groups={glow} shape={plane} material={surfaces.shine} order={4} />}
    </>
  );
});

function CabinetShape({ racks, rails, most, mirrored }: { racks: readonly Rack[]; rails: THREE.Material; most: number; mirrored: boolean }) {
  const { surfaces } = useRoomKit();
  const first = racks[0]!;
  const shape = shapeOf(first);
  const solid = useOwned(() => cabinetSolid(first), [shape]);
  const strips = useOwned(() => railSheets(first, most), [shape, most]);
  const groups = useMemo(() => racks.map((r) => still(r.id, [PIECE], footOf(r), yawOf(r))), [racks]);
  return (
    <>
      <Boxes groups={groups} shape={solid} material={surfaces.painted} mirrored={mirrored} />
      <Boxes groups={groups} shape={strips} material={rails} />
    </>
  );
}

/** The name of each rack and how full it is, on the edge of its roof, front and rear. */
function Headers({ racks, devices }: { racks: readonly Rack[]; devices: readonly ProjectedDevice[] }) {
  const words = JSON.stringify(racks.map((r) => ({ label: r.label, used: `${usedUnits(r, devices)}U / ${r.units}U` })));
  const wide = 600 - HEADER.inset * 1000;
  const map = useOwned(() => paintHeaders(JSON.parse(words) as { label: string; used: string }[], wide, HEADER.height * 1000), [words]);
  const geometry = useOwned(() => {
    const [position, uv]: [number[], number[]] = [[], []];
    racks.forEach((r, i) => {
      const { width, depth, height, ceiling } = rackFrame(r);
      const [w, h, y, z] = [(width - HEADER.inset) / 2, HEADER.height / 2, (height + ceiling) / 2, depth / 2 + 0.0008];
      const [sin, cos] = [Math.sin(yawOf(r)), Math.cos(yawOf(r))];
      const foot = footOf(r);
      const [top, bottom] = [1 - i / racks.length, 1 - (i + 1) / racks.length];
      for (const back of [1, -1]) {
        const at = (sx: number, sy: number) => {
          const [x, zz] = [sx * w * back, z * back];
          return [foot[0] + x * cos + zz * sin, foot[1] + y + sy * h, foot[2] - x * sin + zz * cos];
        };
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
          position.push(...at(sx, sy));
          uv.push((sx + 1) / 2, sy < 0 ? bottom : top);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  }, [racks]);
  const material = useOwned(() => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false }), []);
  material.map = map;
  return <mesh geometry={geometry} material={material} frustumCulled={false} raycast={() => {}} renderOrder={2} />;
}

/** The desk, its shelves, and the trays and ladder that carry the cables. */
export const Desk = memo(function Desk({ layout, racks, cables, dark, high }: { layout?: BenchLayout; racks: readonly Rack[]; cables: readonly CableSegment[]; dark: boolean; high: boolean }) {
  const { surfaces, plane } = useRoomKit();
  const ways = useMemo(() => (layout ? [still('-ways', cableways(useStudio.getState().runtime.currentPhysical, racks, cables, layout))] : []), [layout, racks, cables]);
  return (
    <>
      <Boxes groups={ways} material={surfaces.metal} />
      {layout && layout.slots.size > 0 && <DeskBody layout={layout} dark={dark} high={high} surfaces={surfaces} plane={plane} />}
    </>
  );
});

function DeskBody({ layout, dark, high, surfaces, plane }: { layout: BenchLayout; dark: boolean; high: boolean; surfaces: Surfaces; plane: THREE.BufferGeometry }) {
  const size = [layout.leftMm, layout.zMm, layout.columns, layout.tiers];
  const frame = useOwned(() => deskFrame(layout), size);
  const boards = useOwned(() => deskBoards(layout), size);
  const wood = useOwned(() => paintWood(dark), [dark]);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const first = !surfaces.wood.map;
    surfaces.wood.map = wood;
    if (first) surfaces.wood.needsUpdate = true;
    invalidate();
  }, [surfaces, wood, invalidate]);
  const one = useMemo(() => [still('-desk', [PIECE])], []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shade = useMemo(() => {
    const { left, right, back, front } = deskSpan(layout);
    return [still('-desk', [[(left + right) / 2, 0.0014, (back + front) / 2, (right - left) * 1.7, (front - back) * 2.3, 1, dark ? '#030813' : '#8b99ab', -Math.PI / 2]])];
  }, [...size, dark]);
  return (
    <>
      <Boxes groups={one} shape={frame} material={surfaces.painted} mirrored={high} />
      <Boxes groups={one} shape={boards} material={surfaces.wood} mirrored={high} />
      <Boxes groups={shade} shape={plane} material={surfaces.shade} order={0} />
    </>
  );
}

/** Letters are painted once the site's fonts are there; until then the browser's own stand in. */
function useFonts(): boolean {
  const [ready, setReady] = useState(() => document.fonts?.check("700 20px 'JetBrains Mono'") ?? true);
  useEffect(() => {
    if (ready) return;
    let on = true;
    void Promise.allSettled([document.fonts.load("700 20px 'JetBrains Mono'"), document.fonts.load("650 20px 'Cnet Home'")]).then(() => on && setReady(true));
    return () => {
      on = false;
    };
  }, [ready]);
  return ready;
}

const GearBody = memo(function GearBody({ place, px, fonts }: { place: Placed; px: number; fonts: boolean }) {
  const { gear, carry } = useRoomKit();
  const { device, at, yaw } = place;
  const mesh = useRef<THREE.Mesh>(null);
  const map = useOwned(() => paintSkin(device, px), [skinKey(device, px), fonts]);
  const material = useOwned(() => new THREE.MeshStandardMaterial(), []);
  const invalidate = useThree((s) => s.invalidate);
  const on = device.powered || !device.ports.some((p) => p.role === 'power');
  useLayoutEffect(() => {
    if (!material.map) material.needsUpdate = true;
    material.map = map;
    material.color.set(on ? '#ffffff' : '#6d7785');
    material.roughness = 0.5;
    material.metalness = 0.14;
    invalidate();
  }, [material, map, on, invalidate]);
  useLayoutEffect(() => {
    const go = () => {
      mesh.current?.position.set(...((carry.of(device.id) ?? at) as [number, number, number]));
    };
    go();
    invalidate();
    return carry.follow(go);
  }, [carry, device.id, at, invalidate]);
  return <mesh ref={mesh} geometry={gear} material={material} rotation={[0, yaw, 0]} scale={[1, gearHeight(device.heightU), m(device.depthMm)]} raycast={() => {}} />;
});

/** All devices: cases in the racks, shapes on the desk, their sockets, plugs and lamps. */
export const Devices = memo(function Devices({ places, plugs, pulled, high, near }: { places: readonly Placed[]; plugs: ReadonlyMap<Id, PlugLook>; /** The port whose plug is in the hand. */ pulled?: PortRef; high: boolean; /** How far the camera is from what it looks at. */ near: React.RefObject<number> }) {
  const { surfaces, models, plane } = useRoomKit();
  const fonts = useFonts();
  const gear = places.filter((p) => p.gear);
  const px = !high ? 1.7 : gear.length > 24 ? 2.4 : 3.7;
  /** Parts are worked out again only for a device that changed, or whose cable did. */
  const known = useRef(new WeakMap<ProjectedDevice, { look: string; parts: ReturnType<typeof partsOf> }>());
  const { solid, glass, lamps, desk } = useMemo(() => {
    const out = { solid: [] as Group[], glass: [] as Group[], desk: [] as Group[], lamps: [] as LampGroup[] };
    for (const p of places) {
      const { device, at, yaw, gear } = p;
      const out1 = pulled?.deviceId === device.id ? pulled.portId : undefined;
      const look = device.ports.map((x) => (x.cableId && x.id !== out1 ? `${plugs.get(x.cableId)?.color}${plugs.get(x.cableId)?.media}` : '')).join();
      let mine = known.current.get(device);
      if (mine?.look !== look) known.current.set(device, (mine = { look, parts: partsOf(device, gear, plugs, out1) }));
      const group = { id: device.id, at, yaw, scale: p.scale / 1000 };
      (gear ? out.solid : out.desk).push({ ...group, boxes: mine.parts.solid });
      out.glass.push({ ...group, boxes: mine.parts.glass });
      out.lamps.push({ ...group, lamps: mine.parts.lamps });
      if (!gear && device.powered) out.lamps.push({ ...group, scale: p.scale, lamps: models.of(p).lamps });
    }
    return out;
  }, [places, plugs, pulled, models]);
  const screens = useMemo(
    () =>
      places.flatMap((p) => {
        const screen = p.gear ? undefined : models.of(p).screen;
        if (!screen) return [];
        const [w, h] = screen.size;
        return [{ id: p.device.id, at: p.at, yaw: p.yaw, scale: p.scale, boxes: [[...screen.middle, w, h, 1, p.device.powered ? '#ffffff' : '#0a0f17', screen.tilt] as unknown as Box] }];
      }),
    [places, models],
  );
  const kinds = [...new Set(places.filter((p) => !p.gear).map((p) => modelName(p.device)))];

  // Up close the small parts come up softly out of the painted front; from afar they are not drawn at all.
  const [close, clear] = [useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null)];
  useFrame(() => {
    const k = high ? 1 - THREE.MathUtils.smoothstep(near.current, 1.35, 2.1) : 0;
    surfaces.detail.opacity = k;
    surfaces.glass.opacity = 0.45 * k;
    for (const mesh of [close.current, clear.current]) if (mesh) mesh.visible = k > 0 && mesh.count > 0;
  });
  return (
    <>
      {gear.map((p) => (
        <GearBody key={p.device.id} place={p} px={px} fonts={fonts} />
      ))}
      {kinds.map((kind) => (
        <DeskModels key={kind} places={places.filter((p) => !p.gear && modelName(p.device) === kind)} mirrored={high} />
      ))}
      <Boxes groups={screens} shape={plane} material={surfaces.screen} />
      <Boxes groups={desk} material={surfaces.metal} />
      <Boxes groups={solid} material={surfaces.detail} order={1} handle={close} />
      <Boxes groups={glass} material={surfaces.glass} order={3} handle={clear} />
      <Lamps groups={lamps} />
    </>
  );
});

function DeskModels({ places, mirrored }: { places: readonly Placed[]; mirrored: boolean }) {
  const { surfaces, models } = useRoomKit();
  const groups = useMemo(() => places.map((p): Group => ({ id: p.device.id, at: p.at, yaw: p.yaw, scale: p.scale, boxes: [[0, 0, 0, 1, 1, 1, p.device.powered ? '#ffffff' : '#8d97a5']] })), [places]);
  return <Boxes groups={groups} shape={models.of(places[0]!).solid} material={surfaces.painted} mirrored={mirrored} />;
}

type Route = CableSegment['routeWaypoints'];

/** The same work is done once for each route, as long as the route is the same object. */
function perRoute<T>(make: (route: Route, media: string, ...more: number[]) => T) {
  const known = new WeakMap<Route, Map<string, T>>();
  return (route: Route, media: string, ...more: number[]): T => {
    let mine = known.get(route);
    if (!mine) known.set(route, (mine = new Map()));
    const key = [media, ...more].join('/');
    let value = mine.get(key);
    if (value === undefined) mine.set(key, (value = make(route, media, ...more)));
    return value;
  };
}
/** The line a cable takes, with its bends, in metres. */
export const lineOf = perRoute((route, media) => roundPath(toMetres(route), bendRadius(media)));
const tubeFor = perRoute((route, media, extra = 0, sides = 7): Tube => tubeOf(lineOf(route, media), cableRadius(media) + extra, sides));
function tubeGeometry(items: Parameters<typeof joinTubes>[0]): THREE.BufferGeometry {
  const { position, normal, color, index } = joinTubes(items);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

const sheath = (surfaces: Surfaces) => neverThin(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.02 }), surfaces.least, 'tube');

/** All cables in one drawing, and the picked one over it, a little thicker and lit. */
export const Cables = memo(function Cables({ cables, pickedId, loose, high }: { cables: readonly CableSegment[]; pickedId?: Id; /** Cables of what is in the hand: they are drawn where the hand is. */ loose?: ReadonlySet<Id>; high: boolean }) {
  const { surfaces } = useRoomKit();
  const sides = high ? 8 : 5;
  const geometry = useOwned(() => tubeGeometry(cables.filter((c) => c.routeWaypoints.length > 1 && !loose?.has(c.id)).map((c) => ({ tube: tubeFor(c.routeWaypoints, c.media, 0, sides), color: rgb(c.color) }))), [cables, loose, sides]);
  const picked = loose?.has(pickedId ?? '') ? undefined : cables.find((c) => c.id === pickedId && c.routeWaypoints.length > 1);
  const over = useOwned(() => tubeGeometry(picked ? [{ tube: tubeFor(picked.routeWaypoints, picked.media, 0.0006, sides), color: rgb('#ffb11f') }] : []), [picked, sides]);
  const coat = useOwned(() => sheath(surfaces), [surfaces]);
  const light = useOwned(() => neverThin(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: '#d97706', emissiveIntensity: 0.65 }), surfaces.least, 'tube'), [surfaces]);
  return (
    <>
      <mesh geometry={geometry} material={coat} frustumCulled={false} raycast={() => {}} visible={geometry.index!.count > 0} />
      <mesh geometry={over} material={light} frustumCulled={false} raycast={() => {}} visible={Boolean(picked)} />
    </>
  );
});

/** The cables of what is in the hand, along the way they would take from there. */
export function LooseCables({ cables, route }: { cables: readonly CableSegment[]; route: (cable: CableSegment) => Route }) {
  const { carry, surfaces } = useRoomKit();
  const invalidate = useThree((s) => s.invalidate);
  const mesh = useRef<THREE.Mesh>(null);
  const coat = useOwned(() => sheath(surfaces), [surfaces]);
  useLayoutEffect(() => {
    const draw = () => {
      if (!mesh.current) return;
      const items = cables.flatMap((c) => {
        const path = route(c);
        return path.length > 1 ? [{ tube: tubeOf(roundPath(toMetres(path), bendRadius(c.media)), cableRadius(c.media), 6), color: rgb(c.color) }] : [];
      });
      mesh.current.geometry.dispose();
      mesh.current.geometry = tubeGeometry(items);
      mesh.current.visible = items.length > 0;
      invalidate();
    };
    draw();
    const stop = carry.follow(draw);
    const drawn = mesh.current;
    return () => {
      stop();
      drawn?.geometry.dispose();
    };
  }, [cables, route, carry, invalidate]);
  return <mesh ref={mesh} material={coat} frustumCulled={false} raycast={() => {}} visible={false} />;
}
