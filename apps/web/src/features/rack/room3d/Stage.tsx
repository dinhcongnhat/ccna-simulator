import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CableSegment, Id, PortRef, ProjectedDevice, Rack } from '@ccna-sim/contracts';
import { SAFETY_LIMITS } from '@ccna-sim/contracts';
import { mmToMeters as m, type Desk, type Footprint, type Pole } from '@ccna-sim/lab-domain';
import { Boxes, KitContext, Lamps, makeKit, rgb, useKit, useOwned, useRedraw, type Box, type Group, type Kit, type LampGroup } from './gpu';
import { HEADER, SIGN, cabinetSolid, lightLines, railSheets, shapeOf, shines } from './cabinet';
import { cableways, deskBoards, deskFoot, deskFrame, deskSpan } from './desk';
import { gearCase } from './gear';
import { partsOf, type PlugLook } from './hardware';
import { coolerSolid } from './cooler';
import { ceilingLights, COOLER_HUNG, ceilingSheet, coolers, fittings, paintCeiling, paintLabFloor, paintWall, wallSheets, wallsOf } from './lab';
import { fitLines, makeReflections, makeSurfaces, neverThin, tune, type Surfaces } from './materials';
import { Models, modelName } from './models';
import { HEAD, headYaw, poleFoot, poleSolid, sightOf } from './pole';
import { paintHeaders, paintRails, paintSkin, paintWood, skinKey, usedUnits } from './skins';
import { gearHeight, rackFrame, yawOf, type Placed } from './scene';
import { VideoWall, type Watched } from './VideoWall';
import { cableLine, cableRadius, joinTubes, seedOf, tubeOf, type Tube, type V3 } from './wire';

/** Everything in the room that can be seen. What did not change is not drawn anew, and nothing here changes the lab. */

export interface RoomKit extends Kit {
  surfaces: Surfaces;
  models: Models;
  gear: THREE.BufferGeometry;
}
export const useRoomKit = () => useKit() as RoomKit;

/** Owns what the graphics card keeps for the room, and gives it back when the room is left. */
export function RoomKitProvider({ onKit, children }: { onKit: (kit: RoomKit | undefined) => void; children: React.ReactNode }) {
  const invalidate = useRedraw();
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
export const Surroundings = memo(function Surroundings({ dark, high, area, walls: reach, facing, watched }: { dark: boolean; high: boolean; /** What the screens on the wall show. */ watched: Watched; /** Left, right, back and front of what stands in the room. */ area: readonly [number, number, number, number]; /** The floor from wall to wall, in mm. */ walls: Footprint; /** The side the viewer is on: 1 in front, -1 behind. */ facing: 1 | -1 }) {
  const { surfaces, carry } = useRoomKit();
  const { gl, scene } = useThree();
  const invalidate = useRedraw();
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

  // Shadows are only drawn anew when something moved, not when the camera did.
  useLayoutEffect(() => {
    gl.shadowMap.autoUpdate = false;
    return carry.follow(() => void (gl.shadowMap.needsUpdate = true));
  }, [gl, carry]);

  const room = wallsOf(reach);
  const size = Object.values(room);
  const wide = room.right - room.left;
  const tiles = useOwned(() => paintLabFloor(dark, high), [dark, high]);
  const floor = useOwned(() => {
    // It goes on under the viewer, who may stand outside the room.
    const [w, d] = [wide + 16, room.front - room.back + 24];
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2).translate((room.left + room.right) / 2, 0, (room.back + room.front) / 2);
    const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
    // The joints lie on whole tiles of the room, however large the floor is.
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 2.4 + 0.125, -p.getZ(i) / 2.4 + 0.125);
    return g;
  }, size);
  const sheets = useOwned(() => {
    const { long, short } = wallSheets(room);
    return { long, short, dispose: () => [long, short].forEach((g) => g.dispose()) };
  }, size);
  const facingWall = useOwned(() => paintWall(wide, dark, false, high), [wide, dark, high]);
  const sideWall = useOwned(() => paintWall(room.front - room.back, dark, true, high), [room.front, room.back, dark, high]);
  const ceiling = useOwned(() => ceilingSheet(room), size);
  const boards = useOwned(() => paintCeiling(dark), [dark]);
  const fitted = useOwned(() => fittings(room, dark, high), [...size, dark, high]);
  const cooler = useOwned(() => coolerSolid(COOLER_HUNG, dark, high), [dark, high]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hung = useMemo(() => coolers(room).map(({ at, yaw }, i): Group => ({ id: `-cooler-${i}`, at: at as V3, yaw, scale: 1, boxes: [PIECE] })), size);
  const one = useMemo(() => [still('-fittings', [PIECE])], []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lamps = useMemo(() => [still('-lamps', ceilingLights(room, dark))], [...size, dark]);
  useLayoutEffect(invalidate, [facingWall, sideWall, fitted, invalidate]);
  const air = dark ? '#0f1c30' : '#e4eaf1';
  return (
    <>
      <color attach="background" args={[air]} />
      <fog attach="fog" args={[air, 9, 34]} />
      <hemisphereLight args={dark ? ['#cfe4ff', '#31425c', high ? 1.15 : 2] : ['#ffffff', '#a9b6c6', high ? 1.2 : 2]} />
      {/* The lamps stand on the viewer's side, so the face looked at is never in shadow. */}
      <Sun area={area} facing={facing} shadows={high} strength={dark ? 3.1 : 2.3} />
      <directionalLight position={[middle - 3.4, 1.6, 4 * facing]} intensity={dark ? 1.1 : 0.8} color="#cfe3ff" />
      {/* Drawn upside down as well: the floor lets a little of it through, like a polished one. */}
      {(high ? [1, -1] : [1]).map((up) => (
        <group key={up} scale={[1, up, 1]}>
          <mesh geometry={sheets.long} raycast={() => {}} frustumCulled={false}>
            <meshBasicMaterial map={facingWall} toneMapped={false} fog={false} />
          </mesh>
          <mesh geometry={sheets.short} raycast={() => {}} frustumCulled={false}>
            <meshBasicMaterial map={sideWall} toneMapped={false} fog={false} />
          </mesh>
        </group>
      ))}
      <mesh geometry={ceiling} raycast={() => {}} frustumCulled={false}>
        <meshBasicMaterial map={boards} toneMapped={false} fog={false} />
      </mesh>
      <Boxes groups={one} shape={fitted} material={surfaces.painted} />
      <Boxes groups={hung} shape={cooler} material={surfaces.painted} mirrored={high} solid />
      <VideoWall walls={room} watched={watched} high={high} mirrored={high} />
      <Boxes groups={lamps} material={surfaces.lit} />
      <mesh geometry={floor} raycast={() => {}} renderOrder={-2} receiveShadow>
        <meshStandardMaterial map={tiles} roughness={0.62} metalness={0.05} transparent={high} opacity={high ? (dark ? 0.86 : 0.9) : 1} />
      </mesh>
    </>
  );
});

/** The lamp that throws the shadows. It covers what stands in the room, so they are as sharp as they can be. */
function Sun({ area: [x0, x1, z0, z1], facing, shadows, strength }: { area: readonly [number, number, number, number]; facing: 1 | -1; shadows: boolean; strength: number }) {
  const redraw = useRedraw();
  const light = useMemo(() => {
    const l = new THREE.DirectionalLight('#f4f8ff');
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.004;
    l.shadow.radius = 2.2;
    return l;
  }, []);
  useEffect(() => () => light.dispose(), [light]);
  useLayoutEffect(() => {
    const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
    light.position.set(x + 2.2, 4.4, z + 6.4 * facing);
    light.target.position.set(x, 1.1, z);
    light.target.updateMatrixWorld();
    const { camera, mapSize } = light.shadow;
    const wide = (x1 - x0) / 2 + 0.9;
    Object.assign(camera, { left: -wide, right: wide, bottom: -2.1, top: 1.9, near: 1, far: 12 + (z1 - z0) });
    camera.updateProjectionMatrix();
    const size = wide > 3 ? 4096 : 2048;
    if (mapSize.x !== size) {
      mapSize.set(size, size / 2);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    redraw();
  }, [light, x0, x1, z0, z1, facing, redraw]);
  useLayoutEffect(() => {
    light.castShadow = shadows;
    light.intensity = strength;
    redraw();
  }, [light, shadows, strength, redraw]);
  return (
    <>
      <primitive object={light} />
      <primitive object={light.target} />
    </>
  );
}

/** The racks themselves: steel, rails, lines of light, sign and name. */
export const Cabinets = memo(function Cabinets({ racks, devices, activeId, yaw, high, ultra = false, dark }: { racks: readonly Rack[]; devices: readonly ProjectedDevice[]; activeId?: Id; /** Direction to the viewer. */ yaw: number; high: boolean; /** Every hole and screw. */ ultra?: boolean; dark: boolean }) {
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
        <CabinetShape key={shape} racks={racks.filter((r) => shapeOf(r) === shape)} rails={railMaterial} most={most} mirrored={high} ultra={ultra} />
      ))}
      <Headers racks={racks} devices={devices} />
      <Boxes groups={lines} material={surfaces.lit} mirrored={high} />
      <Boxes groups={signs} shape={plane} material={surfaces.sign} order={3} mirrored={high} />
      <Boxes groups={shade} shape={plane} material={surfaces.shade} order={0} />
      {dark && <Boxes groups={glow} shape={plane} material={surfaces.shine} order={4} />}
    </>
  );
});

function CabinetShape({ racks, rails, most, mirrored, ultra }: { racks: readonly Rack[]; rails: THREE.Material; most: number; mirrored: boolean; ultra: boolean }) {
  const { surfaces } = useRoomKit();
  const first = racks[0]!;
  const shape = shapeOf(first);
  const solid = useOwned(() => cabinetSolid(first, ultra), [shape, ultra]);
  const strips = useOwned(() => railSheets(first, most), [shape, most]);
  const groups = useMemo(() => racks.map((r) => still(r.id, [PIECE], footOf(r), yawOf(r))), [racks]);
  return (
    <>
      <Boxes groups={groups} shape={solid} material={surfaces.painted} mirrored={mirrored} solid />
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

/** Desks and poles are carried under a name of their own, so none is taken for a device. */
export const standKey = (id: Id) => `stand:${id}`;

/** The desks with their shelves, and the ladder that carries the cables over the racks. */
export const Desks = memo(function Desks({ desks, racks, cables, dark, high }: { desks: readonly Desk[]; racks: readonly Rack[]; cables: readonly CableSegment[]; dark: boolean; high: boolean }) {
  const { surfaces, plane } = useRoomKit();
  const ways = useMemo(() => [still('-ways', cableways(racks, cables))], [racks, cables]);
  const wood = useOwned(() => paintWood(dark), [dark]);
  const invalidate = useRedraw();
  useLayoutEffect(() => {
    const first = !surfaces.wood.map;
    surfaces.wood.map = wood;
    if (first) surfaces.wood.needsUpdate = true;
    invalidate();
  }, [surfaces, wood, invalidate]);
  const shade = useMemo(
    () =>
      desks.map((d) => {
        const { left, right, back, front } = deskSpan(d);
        return still(standKey(d.id), [[0, 0.0014, (back + front) / 2 - m(d.zMm), (right - left) * 1.7, (front - back) * 2.3, 1, dark ? '#030813' : '#8b99ab', -Math.PI / 2]], deskFoot(d));
      }),
    [desks, dark],
  );
  const sizes = [...new Set(desks.map((d) => `${d.columns}x${d.tiers}`))];
  return (
    <>
      <Boxes groups={ways} material={surfaces.metal} solid />
      {sizes.map((size) => (
        <DeskSize key={size} desks={desks.filter((d) => `${d.columns}x${d.tiers}` === size)} high={high} />
      ))}
      <Boxes groups={shade} shape={plane} material={surfaces.shade} order={0} />
    </>
  );
});

/** All desks of one size, in one drawing. */
function DeskSize({ desks, high }: { desks: readonly Desk[]; high: boolean }) {
  const { surfaces } = useRoomKit();
  const { columns, tiers } = desks[0]!;
  const frame = useOwned(() => deskFrame({ columns, tiers }), [columns, tiers]);
  const boards = useOwned(() => deskBoards({ columns, tiers }), [columns, tiers]);
  const groups = useMemo(() => desks.map((d) => still(standKey(d.id), [PIECE], deskFoot(d))), [desks]);
  return (
    <>
      <Boxes groups={groups} shape={frame} material={surfaces.painted} mirrored={high} solid />
      <Boxes groups={groups} shape={boards} material={surfaces.wood} mirrored={high} solid />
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
  const invalidate = useRedraw();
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
  return <mesh ref={mesh} geometry={gear} material={material} rotation={[0, yaw, 0]} scale={[1, gearHeight(device.heightU), m(device.depthMm)]} castShadow receiveShadow raycast={() => {}} />;
});

/** All devices: cases in the racks, shapes on the desk, their sockets, plugs and lamps. */
export const Devices = memo(function Devices({ places, plugs, pulled, high, ultra = false, near }: { places: readonly Placed[]; plugs: ReadonlyMap<Id, PlugLook>; /** The port whose plug is in the hand. */ pulled?: PortRef; high: boolean; ultra?: boolean; /** How far the camera is from what it looks at. */ near: React.RefObject<number> }) {
  const { surfaces, models, plane, bevel } = useRoomKit();
  const fonts = useFonts();
  const gear = places.filter((p) => p.gear);
  const px = !high ? 1.7 : ultra ? 4.2 : gear.length > 36 ? 2.4 : 3.4;
  const fine = useOwned(() => new RoundedBoxGeometry(1, 1, 1, ultra ? 2 : 1, 0.11), [ultra]);
  /** Parts are worked out again only for a device that changed, or whose cable did. */
  const known = useRef(new WeakMap<ProjectedDevice, { look: string; parts: ReturnType<typeof partsOf> }>());
  const { solid, glass, lamps, desk } = useMemo(() => {
    const out = { solid: [] as Group[], glass: [] as Group[], desk: [] as Group[], lamps: [] as LampGroup[] };
    for (const p of places) {
      const { device, at, yaw, gear } = p;
      const out1 = pulled?.deviceId === device.id ? pulled.portId : undefined;
      const look = device.ports.map((x) => (x.cableId && x.id !== out1 ? `${plugs.get(x.cableId)?.color}${plugs.get(x.cableId)?.media}` : '')).join() + ultra;
      let mine = known.current.get(device);
      if (mine?.look !== look) known.current.set(device, (mine = { look, parts: partsOf(device, gear, plugs, out1, ultra) }));
      const group = { id: device.id, at, yaw, scale: p.scale / 1000 };
      (gear ? out.solid : out.desk).push({ ...group, boxes: mine.parts.solid });
      out.glass.push({ ...group, boxes: mine.parts.glass });
      out.lamps.push({ ...group, lamps: mine.parts.lamps });
      if (!gear && device.powered) out.lamps.push({ ...group, scale: p.scale, lamps: models.of(p).lamps });
    }
    return out;
  }, [places, plugs, pulled, models, ultra]);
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
  const cameras = useMemo(() => places.filter((p) => p.device.aim && !p.gear), [places]);
  const kinds = [...new Set(places.filter((p) => !p.gear).map((p) => modelName(p.device)))];

  // Up close the small parts come up softly out of the painted front; from afar they are not drawn at all.
  const [close, clear] = [useRef<THREE.InstancedMesh>(null), useRef<THREE.InstancedMesh>(null)];
  useFrame(() => {
    const k = high ? 1 - THREE.MathUtils.smoothstep(near.current, 2.5, 3.7) : 0;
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
      <Heads places={cameras} mirrored={high} />
      <Boxes groups={screens} shape={plane} material={surfaces.screen} />
      <Boxes groups={desk} shape={bevel} material={surfaces.metal} />
      <Boxes groups={solid} shape={high ? fine : undefined} material={surfaces.detail} order={1} handle={close} />
      <Boxes groups={glass} shape={bevel} material={surfaces.glass} order={3} handle={clear} />
      <Lamps groups={lamps} />
    </>
  );
});

function DeskModels({ places, mirrored }: { places: readonly Placed[]; mirrored: boolean }) {
  const { surfaces, models } = useRoomKit();
  const groups = useMemo(() => places.map((p): Group => ({ id: p.device.id, at: p.at, yaw: p.yaw, scale: p.scale, boxes: [[0, 0, 0, 1, 1, 1, p.device.powered ? '#ffffff' : '#8d97a5']] })), [places]);
  return <Boxes groups={groups} shape={models.of(places[0]!).solid} material={surfaces.painted} mirrored={mirrored} solid />;
}

/** The heads of the cameras, each turned its own way. */
function Heads({ places, mirrored }: { places: readonly Placed[]; mirrored: boolean }) {
  const { surfaces, models } = useRoomKit();
  const groups = useMemo(() => {
    const [x, y, z] = HEAD;
    return places.flatMap((p): Group[] => {
      const aim = p.device.aim;
      if (!aim) return [];
      // The joint in the measures of the head, which is turned the other way than the arm it hangs from.
      const yaw = headYaw(p, aim);
      const by = p.yaw - yaw;
      const [sin, cos] = [Math.sin(by), Math.cos(by)];
      return [{ id: p.device.id, at: p.at, yaw, scale: p.scale, boxes: [[x * cos + z * sin, y, -x * sin + z * cos, 1, 1, 1, p.device.powered ? '#ffffff' : '#8d97a5', (aim.tilt * Math.PI) / 180]] }];
    });
  }, [places]);
  const head = places[0] && models.of(places[0]).head;
  return head ? <Boxes groups={groups} shape={head} material={surfaces.painted} mirrored={mirrored} solid /> : null;
}

/** The poles the cameras hang on. */
export const Poles = memo(function Poles({ posts, dark, high }: { posts: readonly Pole[]; dark: boolean; high: boolean }) {
  const { surfaces, plane } = useRoomKit();
  const solid = useOwned(() => poleSolid(), []);
  const groups = useMemo(() => posts.map((p) => still(standKey(p.id), [PIECE], poleFoot(p))), [posts]);
  const shade = useMemo(() => posts.map((p) => still(standKey(p.id), [[0, 0.0013, 0, 0.72, 0.72, 1, dark ? '#020610' : '#8b99ab', -Math.PI / 2]], poleFoot(p))), [posts, dark]);
  return (
    <>
      <Boxes groups={groups} shape={solid} material={surfaces.painted} mirrored={high} solid />
      <Boxes groups={shade} shape={plane} material={surfaces.shade} order={0} />
    </>
  );
});

/** How far the light of a picked camera reaches. */
const SIGHT_M = 1.5;
/** What a picked camera has in view, as a beam of light. */
export function Sight({ place, aspect = 16 / 9 }: { place: Placed; aspect?: number }) {
  const { carry } = useRoomKit();
  const invalidate = useThree((s) => s.invalidate);
  const mesh = useRef<THREE.Group>(null);
  const aim = place.device.aim!;
  const { beam, edge } = useMemo(() => {
    const { eye, to, fov } = sightOf(place, aim);
    const forward = new THREE.Vector3(...to);
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    if (right.lengthSq() < 0.5) right.set(1, 0, 0);
    const up = new THREE.Vector3().crossVectors(right, forward);
    const h = Math.tan((fov * Math.PI) / 360);
    const from = new THREE.Vector3(...eye);
    const corner = (x: number, y: number) => from.clone().addScaledVector(forward, SIGHT_M).addScaledVector(right, x * h * aspect * SIGHT_M).addScaledVector(up, y * h * SIGHT_M);
    const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const beam = new THREE.BufferGeometry();
    const edge = new THREE.BufferGeometry();
    const [points, tint, lines, ink]: number[][] = [[], [], [], []] as unknown as number[][];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % 4]!;
      points!.push(...from.toArray(), ...a.toArray(), ...b.toArray());
      // Bright at the glass, gone at the far end.
      tint!.push(1, 1, 1, 0.34, 1, 1, 1, 0, 1, 1, 1, 0);
      lines!.push(...from.toArray(), ...a.toArray());
      ink!.push(1, 1, 1, 0.95, 1, 1, 1, 0);
    });
    beam.setAttribute('position', new THREE.Float32BufferAttribute(points!, 3));
    beam.setAttribute('color', new THREE.Float32BufferAttribute(tint!, 4));
    edge.setAttribute('position', new THREE.Float32BufferAttribute(lines!, 3));
    edge.setAttribute('color', new THREE.Float32BufferAttribute(ink!, 4));
    return { beam, edge };
  }, [place, aim, aspect]);
  useEffect(
    () => () => {
      beam.dispose();
      edge.dispose();
    },
    [beam, edge],
  );
  useLayoutEffect(() => {
    // It goes along when its camera is in the hand.
    const go = () => {
      const held = carry.of(place.device.id);
      mesh.current?.position.set(...((held ? held.map((v, i) => v - place.at[i]!) : [0, 0, 0]) as [number, number, number]));
    };
    go();
    invalidate();
    return carry.follow(go);
  }, [carry, place, invalidate]);
  return (
    <group ref={mesh}>
      <mesh geometry={beam} raycast={() => {}} frustumCulled={false} renderOrder={4}>
        <meshBasicMaterial color="#35c8ff" vertexColors transparent depthWrite={false} side={THREE.DoubleSide} toneMapped={false} fog={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <lineSegments geometry={edge} raycast={() => {}} frustumCulled={false} renderOrder={5}>
        <lineBasicMaterial color="#35dcff" vertexColors transparent depthWrite={false} toneMapped={false} fog={false} />
      </lineSegments>
    </group>
  );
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
/** The line a cable takes, with its bends and its slack, in metres. The pointer goes by the same line. */
export const lineOf = perRoute((route, media, seed = 0) => cableLine(route, media, seed));
const tubeFor = perRoute((route, media, seed = 0, extra = 0, sides = 7): Tube => tubeOf(lineOf(route, media, seed), cableRadius(media) + extra, sides));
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
export const Cables = memo(function Cables({ cables, pickedId, loose, high, ultra = false }: { cables: readonly CableSegment[]; pickedId?: Id; /** Cables of what is in the hand: they are drawn where the hand is. */ loose?: ReadonlySet<Id>; high: boolean; ultra?: boolean }) {
  const { surfaces } = useRoomKit();
  const sides = ultra ? 20 : high ? 12 : 5;
  const geometry = useOwned(() => tubeGeometry(cables.filter((c) => c.routeWaypoints.length > 1 && !loose?.has(c.id)).map((c) => ({ tube: tubeFor(c.routeWaypoints, c.media, seedOf(c.id), 0, sides), color: rgb(c.color) }))), [cables, loose, sides]);
  const picked = loose?.has(pickedId ?? '') ? undefined : cables.find((c) => c.id === pickedId && c.routeWaypoints.length > 1);
  const over = useOwned(() => tubeGeometry(picked ? [{ tube: tubeFor(picked.routeWaypoints, picked.media, seedOf(picked.id), 0.0006, sides), color: rgb('#ffb11f') }] : []), [picked, sides]);
  const coat = useOwned(() => sheath(surfaces), [surfaces]);
  const redraw = useRedraw();
  useLayoutEffect(redraw, [geometry, redraw]);
  const light = useOwned(() => neverThin(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: '#d97706', emissiveIntensity: 0.65 }), surfaces.least, 'tube'), [surfaces]);
  return (
    <>
      <mesh geometry={geometry} material={coat} frustumCulled={false} castShadow receiveShadow raycast={() => {}} visible={geometry.index!.count > 0} />
      <mesh geometry={over} material={light} frustumCulled={false} raycast={() => {}} visible={Boolean(picked)} />
    </>
  );
});

/** The cables of what is in the hand, along the way they would take from there. */
export function LooseCables({ cables, route }: { cables: readonly CableSegment[]; route: (cable: CableSegment) => Route }) {
  const { carry, surfaces } = useRoomKit();
  const invalidate = useRedraw();
  const mesh = useRef<THREE.Mesh>(null);
  const coat = useOwned(() => sheath(surfaces), [surfaces]);
  useLayoutEffect(() => {
    const draw = () => {
      if (!mesh.current) return;
      const items = cables.flatMap((c) => {
        const path = route(c);
        return path.length > 1 ? [{ tube: tubeOf(cableLine(path, c.media, seedOf(c.id)), cableRadius(c.media), 8), color: rgb(c.color) }] : [];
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
  return <mesh ref={mesh} material={coat} frustumCulled={false} castShadow receiveShadow raycast={() => {}} visible={false} />;
}
