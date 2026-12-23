import {hardwareOver,dropHardware,landing,lift,settle,type Landing} from './hardwareDrop';
import { Bench3D } from './Bench3D';
import { RackMenu, type MenuTarget } from './RackMenu';
import { CAMERA_FOV, RoomCamera, type CameraHandle, type Shot } from './RoomCamera';
import { DeviceLine, FloorMap, RoomActions, RoomBar, type RoomView } from './RoomBar';
import { room3d } from './plugHint';
import { cableLooks, relatedCables } from './cableLook';
import { explain } from './messages';
import { Hardware, Tag } from './models/Hardware';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import wallpaper from '../../assets/brand/screen.webp';
import { ContactShadows, Environment, Lightformer, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CableSegment,
  PortRef,
  ProjectedDevice,
  ProjectedPort,
  Rack,
  SessionProjection,
  Vec3Mm,
} from '@ccna-sim/contracts';
import {
  BENCH,
  RAIL_FRONT_INSET_MM,
  RACK_BASE_HEIGHT_MM,
  UNIT_HEIGHT_MM,
  benchLayout,
  benchPose,
  externalDeviceWorldPositionMm,
  mmToMeters,
  placementCenterYMm,
  portWorldAnchorMm,
  rackTotalHeightMm,
} from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { openConsole } from './actions';
import {
  faceplateKey,
  makeBlankingTexture,
  makeDuctTexture,
  makeFaceplateTexture,
  makeFloorTileTexture,
  makePerforatedTexture,
  makeRailTexture,
} from './rackTextures';

/** Safe WebGL capability probe so GPU-less environments gracefully fall back to Rack 2D (A13). */
export function detectWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if ((window as unknown as { __DISABLE_WEBGL_TEST__?: boolean }).__DISABLE_WEBGL_TEST__) return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}


function mmVecToThree([x, y, z]: Vec3Mm): THREE.Vector3 {
  return new THREE.Vector3(mmToMeters(x), mmToMeters(y), mmToMeters(z));
}

/** Creates a disposable three.js resource once per dependency change and frees it afterwards. */
function useDisposable<T extends { dispose(): void }>(factory: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(factory, deps);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

/** A click, not the end of dragging the picture. */
const tapped = (e: { delta: number }) => e.delta <= 5;
/** Closer than this a socket is big enough on the screen to be aimed at; farther away a click on it means the device. */
const AIM_M = 1.7;

/** Powder-coated cabinet steel shared by every rack. */
const CABINET_STEEL = { color: '#2b323c', roughness: 0.62, metalness: 0.35 } as const;

/**
 * One 19-inch cabinet: plinth with casters, roof, side panels (closed cabinets), front frame,
 * numbered EIA rails, finger-duct cable managers and blanking panels over every free U.
 */
function RackCabinetMesh({
  rack,
  devices,
  selected,
  onSelect,
  onMenu,
}: {
  rack: Rack;
  devices: ProjectedDevice[];
  selected: boolean;
  onSelect: () => void;
  onMenu: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const w = mmToMeters(rack.widthMm);
  const d = mmToMeters(rack.depthMm);
  const h = mmToMeters(rackTotalHeightMm(rack.units));
  const baseH = mmToMeters(RACK_BASE_HEIGHT_MM);
  const topH = h - baseH - mmToMeters(rack.units * UNIT_HEIGHT_MM);
  const mountH = mmToMeters(rack.units * UNIT_HEIGHT_MM);
  const mountMidY = baseH + mountH / 2;
  const frontRailZ = d / 2 - mmToMeters(RAIL_FRONT_INSET_MM);
  const rearRailZ = -d / 2 + mmToMeters(RAIL_FRONT_INSET_MM);
  const railX = 0.2413 + 0.008; // rail centre: 19" opening (450 mm) + half the rail flange
  const side = 0.014;
  const ductX = (railX + 0.008 + (w / 2 - side)) / 2;
  const ductW = Math.max(0.012, w / 2 - side - (railX + 0.008) - 0.004);
  const closed = rack.frameType === 'closed-cabinet';
  const rotY = (rack.rotationDeg * Math.PI) / 180;

  const railTex = useDisposable(() => makeRailTexture(rack.units), [rack.units]);
  const ductTex = useDisposable(() => makeDuctTexture(rack.units), [rack.units]);
  const perfTex = useDisposable(() => {
    const t = makePerforatedTexture();
    t.repeat.set(w / 0.05, (h - baseH - topH) / 0.05);
    return t;
  }, [w, h]);

  // Free U ranges get blanking panels so the cabinet reads as a real, airflow-managed rack.
  const blankRanges = useMemo(() => {
    const used = new Set<number>();
    for (const dev of devices) {
      const p = dev.placement;
      if (!p || p.rackId !== rack.id) continue;
      for (let u = p.startU; u < p.startU + p.heightU; u++) used.add(u);
    }
    const out: { start: number; count: number }[] = [];
    for (let u = 1; u <= rack.units; u++) {
      if (used.has(u)) continue;
      const last = out[out.length - 1];
      if (last && last.start + last.count === u) last.count++;
      else out.push({ start: u, count: 1 });
    }
    return out;
  }, [devices, rack.id, rack.units]);
  const blankBase = useDisposable(() => makeBlankingTexture(), []);
  const blankTextures = useMemo(
    () =>
      blankRanges.map((r) => {
        const t = blankBase.clone();
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(1, r.count);
        t.needsUpdate = true;
        return t;
      }),
    [blankRanges, blankBase],
  );
  useEffect(() => () => blankTextures.forEach((t) => t.dispose()), [blankTextures]);

  const uTicks = useMemo(() => {
    const out: { u: number; y: number }[] = [];
    for (let u = 1; u <= rack.units; u++) {
      if (u === 1 || u === rack.units || (u % 6 === 0 && rack.units - u >= 3)) out.push({ u, y: mmToMeters(placementCenterYMm(u, 1)) });
    }
    return out;
  }, [rack.units]);

  const select = (e: ThreeEvent<MouseEvent>) => {
    if (!tapped(e)) return;
    e.stopPropagation();
    onSelect();
  };
  const accent = selected ? '#0ea5e9' : '#0284c7';

  return (
    <group
      position={[mmToMeters(rack.positionMm[0]), mmToMeters(rack.positionMm[1]), mmToMeters(rack.positionMm[2])]}
      rotation={[0, rotY, 0]}
      onContextMenu={onMenu}
    >
      {/* Casters and levelling feet */}
      {[
        [-w / 2 + 0.06, -d / 2 + 0.07],
        [w / 2 - 0.06, -d / 2 + 0.07],
        [-w / 2 + 0.06, d / 2 - 0.07],
        [w / 2 - 0.06, d / 2 - 0.07],
      ].map(([cx, cz], idx) => (
        <group key={`foot-${idx}`} position={[cx!, 0, cz!]}>
          <mesh position={[0, 0.022, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.022, 0.022, 0.018, 16]} />
            <meshStandardMaterial color="#0d0f12" roughness={0.8} />
          </mesh>
          <mesh position={[0.03, 0.012, 0.02]}>
            <cylinderGeometry args={[0.018, 0.02, 0.024, 12]} />
            <meshStandardMaterial color="#8c96a3" roughness={0.35} metalness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Plinth */}
      <mesh position={[0, (baseH + 0.04) / 2, 0]} onClick={select}>
        <boxGeometry args={[w, baseH - 0.04, d]} />
        <meshStandardMaterial {...CABINET_STEEL} />
      </mesh>

      {/* Roof with front header */}
      <mesh position={[0, h - topH / 2, 0]} onClick={select}>
        <boxGeometry args={[w, topH, d]} />
        <meshStandardMaterial {...CABINET_STEEL} />
      </mesh>
      <mesh position={[0, h - topH / 2, d / 2 + 0.004]}>
        <boxGeometry args={[w, topH, 0.008]} />
        <meshStandardMaterial color="#364255" roughness={0.5} metalness={0.4} />
      </mesh>
      <mesh position={[0, h - topH * 0.78, d / 2 + 0.0085]}>
        <boxGeometry args={[w * 0.9, 0.004, 0.001]} />
        <meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={selected ? 0.9 : 0.35} roughness={0.3} />
      </mesh>
      {/* Recessed roof ventilation and lockable side-panel latches. */}
      <mesh position={[0,h+.0006,d*.12]} rotation={[-Math.PI/2,0,0]}>
        <planeGeometry args={[w*.72,d*.35]}/><meshStandardMaterial map={perfTex} color="#6c7787" metalness={.35} roughness={.6}/>
      </mesh>
      {closed&&[-1,1].map(sign=><group key={sign} position={[sign*w/2,mountMidY,0]}>
        <mesh><boxGeometry args={[.004,.007,d-.04]}/><meshStandardMaterial color="#080c11"/></mesh>
        {[-1,1].map(n=><mesh key={n} position={[0,n*mountH*.29,0]}>
          <boxGeometry args={[.012,.042,.081]}/><meshStandardMaterial color="#222a34" metalness={.6} roughness={.36}/>
        </mesh>)}
      </group>)}
      {/* Roof cable-entry brush slots */}
      {[-1, 1].map((sx) => (
        <mesh key={`slot-${sx}`} position={[sx * w * 0.25, h + 0.0008, -d * 0.2]}>
          <boxGeometry args={[w * 0.28, 0.0016, 0.06]} />
          <meshStandardMaterial color="#050607" roughness={0.9} />
        </mesh>
      ))}

      {/* Corner posts */}
      {[
        [-w / 2 + 0.015, -d / 2 + 0.015],
        [w / 2 - 0.015, -d / 2 + 0.015],
        [-w / 2 + 0.015, d / 2 - 0.015],
        [w / 2 - 0.015, d / 2 - 0.015],
      ].map(([px, pz], idx) => (
        <mesh key={`post-${idx}`} position={[px!, h / 2, pz!]}>
          <boxGeometry args={[0.03, h, 0.03]} />
          <meshStandardMaterial {...CABINET_STEEL} />
        </mesh>
      ))}

      {/* Side panels: perforated steel on closed cabinets */}
      {closed &&
        [-1, 1].map((sx) => (
          <mesh key={`side-${sx}`} position={[sx * (w / 2 - side / 2), baseH + (h - baseH - topH) / 2, 0]} onClick={select}>
            <boxGeometry args={[side, h - baseH - topH, d - 0.03]} />
            <meshStandardMaterial map={perfTex} color="#ffffff" roughness={0.52} metalness={0.25} />
          </mesh>
        ))}

      {/* Front and rear door frames */}
      {[d / 2 - 0.006, -d / 2 + 0.006].map((z, i) =>
        [-1, 1].map((sx) => (
          <mesh key={`frame-${i}-${sx}`} position={[sx * (w / 2 - 0.02), baseH + (h - baseH - topH) / 2, z]}>
            <boxGeometry args={[0.04, h - baseH - topH, 0.012]} />
            <meshStandardMaterial color="#435066" roughness={0.55} metalness={0.4} />
          </mesh>
        )),
      )}

      {/* Finger-duct cable managers between rails and side panels */}
      {[-1, 1].map((sx) => (
        <mesh key={`duct-${sx}`} position={[sx * ductX, mountMidY, frontRailZ + 0.012]}>
          <boxGeometry args={[ductW, mountH, 0.05]} />
          <meshStandardMaterial attach="material-0" color="#0c0e11" roughness={0.8} />
          <meshStandardMaterial attach="material-1" color="#0c0e11" roughness={0.8} />
          <meshStandardMaterial attach="material-2" color="#0c0e11" roughness={0.8} />
          <meshStandardMaterial attach="material-3" color="#0c0e11" roughness={0.8} />
          <meshStandardMaterial attach="material-4" map={ductTex} roughness={0.75} />
          <meshStandardMaterial attach="material-5" color="#0c0e11" roughness={0.8} />
        </mesh>
      ))}

      {/* EIA-310 mounting rails: front ones carry the U numbering */}
      {[-1, 1].map((sx) => (
        <group key={`rails-${sx}`}>
          <mesh position={[sx * railX, mountMidY, frontRailZ - 0.009]}>
            <boxGeometry args={[0.016, mountH, 0.018]} />
            <meshStandardMaterial attach="material-0" color="#9aa3ae" roughness={0.35} metalness={0.8} />
            <meshStandardMaterial attach="material-1" color="#9aa3ae" roughness={0.35} metalness={0.8} />
            <meshStandardMaterial attach="material-2" color="#9aa3ae" roughness={0.35} metalness={0.8} />
            <meshStandardMaterial attach="material-3" color="#9aa3ae" roughness={0.35} metalness={0.8} />
            <meshStandardMaterial attach="material-4" map={railTex} roughness={0.4} metalness={0.55} />
            <meshStandardMaterial attach="material-5" color="#9aa3ae" roughness={0.35} metalness={0.8} />
          </mesh>
          <mesh position={[sx * railX, mountMidY, rearRailZ + 0.009]}>
            <boxGeometry args={[0.016, mountH, 0.018]} />
            <meshStandardMaterial color="#8a939e" roughness={0.4} metalness={0.75} />
          </mesh>
        </group>
      ))}

      {/* Blanking panels on every free U (front) */}
      {blankRanges.map((r, i) => (
        <mesh
          key={`blank-${r.start}`}
          position={[0, mmToMeters(placementCenterYMm(r.start, r.count)), frontRailZ + 0.0015]}
          onClick={select}
        >
          <boxGeometry args={[0.4826, mmToMeters(r.count * UNIT_HEIGHT_MM) - 0.0004, 0.002]} />
          <meshStandardMaterial map={blankTextures[i]} roughness={0.55} metalness={0.35} />
        </mesh>
      ))}

      {/* Asset label and hardware occupancy come from the physical projection. */}
      <Tag fixed text={rack.label+'   /   '+(rack.units-blankRanges.reduce((sum,r)=>sum+r.count,0))+'U / '+rack.units+'U'} height={.026} position={[0,h-topH*.44,d/2+.011]}/>
      {/* Rack name plate */}
      <group rotation={[0,Math.PI,0]}><Tag fixed text={rack.label+' · '+rack.units+'U'} position={[0,h-topH*.5,d/2+.002]}/></group>
      {uTicks.map(tick=><Tag key={tick.u} position={[-w/2-.05,tick.y,d/2-.02]} height={.022} text={'U'+tick.u}/>)}
    </group>
  );
}

/** Rack-mounted chassis: metal body, textured front/rear panels, rack ears and the two real status LEDs. */
function RackMountedChassis({
  device,
  w,
  h,
  d,
  selected,
  quality,
  selectHandlers,
}: {
  device: ProjectedDevice;
  w: number;
  h: number;
  d: number;
  selected: boolean;
  quality: 'low' | 'high';
  selectHandlers: { onClick: (e: ThreeEvent<MouseEvent>) => void; onDoubleClick: (e: ThreeEvent<MouseEvent>) => void };
}) {
  const chassis = useDisposable(()=>new RoundedBoxGeometry(w,h,d,1,.002),[w,h,d]);
  const heightMm = h * 1000;
  const frontSpec = { device, face: 'front' as const, heightMm, quality };
  const rearSpec = { device, face: 'rear' as const, heightMm, quality };
  const frontKey = faceplateKey(frontSpec);
  const rearKey = faceplateKey(rearSpec);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const front = useDisposable(() => makeFaceplateTexture(frontSpec), [frontKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rear = useDisposable(() => makeFaceplateTexture(rearSpec), [rearKey]);

  const passive = device.category === 'patch-panel' || device.category === 'cable-manager' || device.category === 'blank-panel';
  const body = device.powered || passive ? device.chassisColor : '#2a3240';
  const glow = selected ? '#0284c7' : '#000000';
  const glowI = selected ? 0.22 : 0;
  const panelTint = device.powered || passive ? '#ffffff' : '#8a94a3';
  const metal = { color: body, roughness: 0.42, metalness: 0.55, emissive: glow, emissiveIntensity: glowI };

  return (
    <>
      <mesh {...selectHandlers} geometry={chassis}>
        <meshStandardMaterial attach="material-0" {...metal} />
        <meshStandardMaterial attach="material-1" {...metal} />
        <meshStandardMaterial attach="material-2" {...metal} />
        <meshStandardMaterial attach="material-3" {...metal} />
        <meshStandardMaterial
          attach="material-4"
          map={front}
          color={panelTint}
          roughness={0.5}
          metalness={0.3}
          emissive={glow}
          emissiveIntensity={glowI}
        />
        <meshStandardMaterial
          attach="material-5"
          map={rear}
          color={panelTint}
          roughness={0.55}
          metalness={0.3}
          emissive={glow}
          emissiveIntensity={glowI}
        />
      </mesh>

      {/* A frame around the picked device, easy to see from across the room */}
      {selected &&
        [1, -1].map((face) =>
          [
            [0, h / 2, w + 0.03, 0.004],
            [0, -h / 2, w + 0.03, 0.004],
            [w / 2 + 0.017, 0, 0.004, h],
            [-w / 2 - 0.017, 0, 0.004, h],
          ].map(([x, y, bw, bh], i) => (
            <mesh key={`${face}-${i}`} position={[x!, y!, face * (d / 2 + 0.004)]} raycast={() => {}}>
              <boxGeometry args={[bw!, bh!, 0.004]} />
              <meshBasicMaterial color="#22d3ee" toneMapped={false} />
            </mesh>
          )),
        )}

      {/* Rack ears with captive screws */}
      {[-1, 1].map((sx) => (
        <group key={`ear-${sx}`} position={[sx * (w / 2 + 0.0085), 0, d / 2 - 0.0015]}>
          <mesh>
            <boxGeometry args={[0.017, h - 0.001, 0.003]} />
            <meshStandardMaterial color={body} roughness={0.4} metalness={0.6} emissive={glow} emissiveIntensity={glowI} />
          </mesh>
          {(h > 0.06 ? [h * 0.3, -h * 0.3] : [0]).map((y) => (
            <mesh key={y} position={[0, y, 0.0025]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.0034, 0.0034, 0.002, 12]} />
              <meshStandardMaterial color="#cfd6de" roughness={0.25} metalness={0.9} />
            </mesh>
          ))}
        </group>
      ))}

      {/* Status LEDs driven by the device's real power state (labelled PWR / SYS on the faceplate) */}
      {!passive && device.category !== 'pdu' && (
        <>
          <mesh position={[-w / 2 + 0.018, 0.005, d / 2 + 0.0015]}>
            <sphereGeometry args={[0.0026, 10, 10]} />
            <meshStandardMaterial
              color={device.powered ? '#22c55e' : '#3b4452'}
              emissive={device.powered ? '#22c55e' : '#000000'}
              emissiveIntensity={device.powered ? 2.2 : 0}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[-w / 2 + 0.018, -0.006, d / 2 + 0.0015]}>
            <sphereGeometry args={[0.0024, 10, 10]} />
            <meshStandardMaterial
              color={device.powered ? '#38bdf8' : '#3b4452'}
              emissive={device.powered ? '#0ea5e9' : '#000000'}
              emissiveIntensity={device.powered ? 1.8 : 0}
              toneMapped={false}
            />
          </mesh>
        </>
      )}
    </>
  );
}

function ScreenOff() {
  return <meshStandardMaterial color="#1e293b" />;
}

function MonitorMaterial() {
  const texture = useTexture(wallpaper);
  texture.colorSpace = THREE.SRGBColorSpace;
  return <meshBasicMaterial map={texture} toneMapped={false} />;
}

/** Renders one physical device chassis (rack-mounted OR workbench external) with clickable ports & live LEDs. */
function DeviceChassisMesh({
  device,
  projection,
  selected,
  selectedPortRef,
  visibleCables,
  cableSource,
  compatiblePortKeys,
  onSelectDevice,
  onApproach,
  onClickPort,
  onHoldPort,
  onOpenScreen,
  onHoverPort,
  onMenu,
  onHover,
  quality,
}: {
  device: ProjectedDevice;
  projection: SessionProjection;
  quality: 'low' | 'high';
  selected: boolean;
  selectedPortRef?: PortRef;
  visibleCables: CableSegment[];
  cableSource?: PortRef;
  compatiblePortKeys: Set<string>;
  onSelectDevice: () => void;
  onApproach: () => void;
  onClickPort: (port: ProjectedPort) => void;
  onHoldPort: (port: ProjectedPort) => void;
  /** The screen of a computer was clicked. */
  onOpenScreen: () => void;
  onHoverPort: (info: { device: ProjectedDevice; port: ProjectedPort } | null) => void;
  onMenu: (e: ThreeEvent<MouseEvent>, port?: ProjectedPort) => void;
  onHover: (over: boolean) => void;
}) {
  const placement = device.placement;
  const rack = placement ? projection.racks.find((r) => r.id === placement.rackId) : undefined;

  const { position, rotationY } = useMemo(() => {
    if (placement && rack) {
      const centerY = placementCenterYMm(placement.startU, placement.heightU);
      const frontRailZ = rack.depthMm / 2 - RAIL_FRONT_INSET_MM;
      const rearRailZ = -rack.depthMm / 2 + RAIL_FRONT_INSET_MM;
      const localZ = placement.mountFace === 'front' ? frontRailZ - device.depthMm / 2 : rearRailZ + device.depthMm / 2;

      const rotRad = (rack.rotationDeg * Math.PI) / 180;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const wx = rack.positionMm[0] + localZ * sinR;
      const wy = rack.positionMm[1] + centerY;
      const wz = rack.positionMm[2] + localZ * cosR;
      return {
        position: [mmToMeters(wx), mmToMeters(wy), mmToMeters(wz)] as [number, number, number],
        rotationY: rotRad,
      };
    }

    // External workbench device (PC / Laptop / AP)
    const extPos = externalDeviceWorldPositionMm(useStudio.getState().runtime.currentPhysical, device.id);
    return {
      position: [mmToMeters(extPos[0]), mmToMeters(extPos[1]), mmToMeters(extPos[2])] as [number, number, number],
      rotationY: 0,
    };
    // The place on the desk depends on what else stands there.
  }, [placement, rack, device.depthMm, device.id, projection.revision]);
  const pose = placement ? undefined : benchPose(device);

  const w = mmToMeters(device.widthMm);
  const chassis = Boolean(placement) || device.rackMountable;
  const h = chassis ? mmToMeters(device.heightU * UNIT_HEIGHT_MM - 2.5) : 0.085;
  const d = mmToMeters(device.depthMm);

  const cabling = compatiblePortKeys.size > 0;
  const fits = cabling && device.ports.some((p) => compatiblePortKeys.has(`${device.id}::${p.id}`));
  // While a cable is being run a click on a screen picks the computer instead of opening it.
  const monitorHandlers = device.powered && !cabling ? {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (!tapped(e)) return;
      e.stopPropagation();
      onOpenScreen();
    },
    onDoubleClick: (e: {stopPropagation:()=>void})=>e.stopPropagation(),
  } : {};
  const selectHandlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (!tapped(e)) return;
      e.stopPropagation();
      onSelectDevice();
    },
    onDoubleClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onApproach();
    },
    onContextMenu: (e: ThreeEvent<MouseEvent>) => onMenu(e),
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      document.body.style.cursor = 'pointer';
      onHover(true);
    },
    onPointerOut: () => {
      document.body.style.cursor = 'auto';
      onHover(false);
    },
  };

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Name over everything on the desk, the same size at any distance */}
      {!placement && <Tag screen position={[0, chassis ? pose!.offsetMm[1] / 1000 + h / 2 + 0.05 : 0.36, 0.1]} height={0.034} text={device.hostname} />}
      <group position={pose ? (pose.offsetMm.map(mmToMeters) as [number, number, number]) : undefined} scale={pose?.scale ?? 1}>
      {/* On the desk the whole place of a device answers to the pointer, not just its thin parts */}
      {!chassis && (
        <mesh {...selectHandlers} visible={false} position={[-0.01, 0.07, -0.115]}>
          <planeGeometry args={[0.36, 0.25]} />
          <meshBasicMaterial />
        </mesh>
      )}
      {/* While a cable is being run, every device with a socket for it is marked, readable from across the room */}
      {fits && chassis && [-1, 1].map((side) => (
        <mesh key={side} position={[side * (w / 2 + 0.006), 0, d / 2 + 0.004]} raycast={() => {}}>
          <boxGeometry args={[0.012, h, 0.006]} />
          <meshBasicMaterial color="#22c55e" toneMapped={false} />
        </mesh>
      ))}
      {!chassis && fits && (
        <mesh position={[-0.01, -0.0425, 0.005]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => {}}>
          <planeGeometry args={[0.36, 0.28]} />
          <meshBasicMaterial color="#22c55e" transparent opacity={0.55} toneMapped={false} />
        </mesh>
      )}
      {!chassis && selected && !fits && (
        <mesh position={[-0.01, -0.0425, 0.005]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => {}}>
          <planeGeometry args={[0.36, 0.28]} />
          <meshBasicMaterial color="#22d3ee" transparent opacity={0.45} toneMapped={false} />
        </mesh>
      )}
      {/* Main metallic chassis or recognizable external hardware silhouette */}
      {chassis ? (
        <RackMountedChassis device={device} w={w} h={h} d={d} selected={selected} quality={quality} selectHandlers={selectHandlers} />
      ) : device.category === 'laptop' ? (
        <group {...selectHandlers}>
          {/* Slim laptop deck */}
          <mesh position={[0, -0.025, 0]}>
            <boxGeometry args={[0.28, 0.016, 0.2]} />
            <meshStandardMaterial
              color="#cbd5e1"
              roughness={0.35}
              metalness={0.65}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.25 : 0}
            />
          </mesh>
          {/* Tilted display lid */}
          <group position={[0, 0.06, -0.095]} rotation={[-0.22, 0, 0]}>
            <mesh>
              <boxGeometry args={[0.28, 0.175, 0.01]} />
              <meshStandardMaterial color="#0f1e36" roughness={0.4} metalness={0.5} />
            </mesh>
            <mesh {...monitorHandlers} position={[0, 0, 0.006]}>
              <boxGeometry args={[0.255, 0.15, 0.002]} />
              {/* Waits for its picture here: any higher and the whole room would vanish while it loads. */}
              <Suspense fallback={<ScreenOff />}>{device.powered ? <MonitorMaterial /> : <ScreenOff />}</Suspense>
            </mesh>
          </group>
        </group>
      ) : device.category === 'camera' ? (
        <group {...selectHandlers}>
          {/* Stand base + stem */}
          <mesh position={[0, -0.032, -0.03]}>
            <cylinderGeometry args={[0.04, 0.05, 0.012, 16]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.6} />
          </mesh>
          <mesh position={[0, 0.01, -0.03]}>
            <cylinderGeometry args={[0.012, 0.012, 0.08, 12]} />
            <meshStandardMaterial color="#64748b" roughness={0.4} metalness={0.6} />
          </mesh>
          {/* Bullet camera barrel */}
          <mesh position={[0, 0.055, 0.01]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.036, 0.04, 0.13, 20]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.35}
              metalness={0.3}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.25 : 0}
            />
          </mesh>
          {/* Optical dark lens + IR sky-blue ring */}
          <mesh position={[0, 0.055, 0.077]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.008, 20]} />
            <meshStandardMaterial color="#0b1b34" roughness={0.15} metalness={0.85} />
          </mesh>
          <mesh position={[0, 0.055, 0.079]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.028, 0.003, 8, 24]} />
            <meshStandardMaterial color="#0ea5e9" emissive="#0ea5e9" emissiveIntensity={device.powered ? 0.9 : 0} />
          </mesh>
        </group>
      ) : device.profileId==='generic-network-scanner'?(
        <group {...selectHandlers}>
          <mesh><boxGeometry args={[.26,.075,.24]}/><meshStandardMaterial color={selected?'#526990':'#293245'} /></mesh>
          <mesh position={[0,.038,0]}><boxGeometry args={[.226,.004,.196]}/><meshStandardMaterial color="#98c7d0" metalness={.4} roughness={.2}/></mesh>
          <mesh position={[0,.099,-.027]} rotation={[-.58,0,0]}><boxGeometry args={[.25,.015,.206]}/><meshStandardMaterial color="#dce4f2"/></mesh>
          <mesh position={[.08,.018,.121]}><boxGeometry args={[.035,.008,.002]}/><meshStandardMaterial color={device.powered?'#13b8a9':'#455369'}/></mesh>
        </group>
      ) : device.category === 'printer' ? (
        <group {...selectHandlers}>
          {/* Laser printer main body */}
          <mesh position={[0, 0.02, 0]}>
            <boxGeometry args={[0.26, 0.12, 0.22]} />
            <meshStandardMaterial
              color="#e2e8f0"
              roughness={0.4}
              metalness={0.2}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.2 : 0}
            />
          </mesh>
          {/* Dark top output slot & front accent */}
          <mesh position={[0, 0.082, 0.01]}>
            <boxGeometry args={[0.22, 0.012, 0.15]} />
            <meshStandardMaterial color="#0f1e36" roughness={0.5} />
          </mesh>
          {/* Tilted white paper stack */}
          <mesh position={[0, 0.125, -0.05]} rotation={[-0.25, 0, 0]}>
            <boxGeometry args={[0.16, 0.09, 0.008]} />
            <meshStandardMaterial color="#ffffff" roughness={0.7} />
          </mesh>
          {/* Status LED */}
          <mesh position={[0.1, 0.055, 0.112]}>
            <sphereGeometry args={[0.006, 8, 8]} />
            <meshStandardMaterial
              color={device.powered ? '#0ea5e9' : '#64748b'}
              emissive={device.powered ? '#0ea5e9' : '#000000'}
              emissiveIntensity={0.9}
            />
          </mesh>
        </group>
      ) : device.category === 'voip' ? (
        <group {...selectHandlers}>
          {/* Angled VoIP desk phone console */}
          <mesh position={[0, 0.015, 0]} rotation={[-0.45, 0, 0]}>
            <boxGeometry args={[0.18, 0.14, 0.05]} />
            <meshStandardMaterial
              color="#1e293b"
              roughness={0.45}
              metalness={0.35}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.25 : 0}
            />
          </mesh>
          {/* Left handset */}
          <mesh position={[-0.06, 0.035, 0.015]} rotation={[-0.45, 0, 0]}>
            <boxGeometry args={[0.042, 0.15, 0.032]} />
            <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.4} />
          </mesh>
          {/* Backlit LCD screen */}
          <mesh position={[0.025, 0.048, 0.01]} rotation={[-0.45, 0, 0]}>
            <boxGeometry args={[0.085, 0.048, 0.004]} />
            <meshStandardMaterial
              color={device.powered ? '#38bdf8' : '#334155'}
              emissive={device.powered ? '#0ea5e9' : '#000000'}
              emissiveIntensity={0.75}
            />
          </mesh>
        </group>
      ) : device.category === 'ap' ? (
        <group {...selectHandlers}>
          {/* Enterprise Wireless Access Point saucer */}
          <mesh position={[0, 0.0, 0]}>
            <cylinderGeometry args={[0.095, 0.105, 0.028, 28]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.35}
              metalness={0.25}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.22 : 0}
            />
          </mesh>
          <mesh position={[0, 0.016, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.032, 0.004, 8, 24]} />
            <meshStandardMaterial color="#0ea5e9" emissive="#0ea5e9" emissiveIntensity={device.powered ? 1.0 : 0} />
          </mesh>
        </group>
      ) : (
        <group {...selectHandlers}>
          {/* Desktop Workstation PC: mini-tower + flat monitor with glowing display */}
          <mesh position={[0.095, 0.04, -0.02]}>
            <boxGeometry args={[0.08, 0.16, 0.18]} />
            <meshStandardMaterial
              color="#1e293b"
              roughness={0.45}
              metalness={0.5}
              emissive={selected ? '#0284c7' : '#000000'}
              emissiveIntensity={selected ? 0.25 : 0}
            />
          </mesh>
          {/* Monitor stand */}
          <mesh position={[-0.06, -0.037, -0.02]}>
            <boxGeometry args={[0.1, 0.012, 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
          </mesh>
          <mesh position={[-0.06, 0.01, -0.04]}>
            <boxGeometry args={[0.024, 0.09, 0.02]} />
            <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.6} />
          </mesh>
          {/* Monitor panel */}
          <mesh position={[-0.06, 0.1, -0.02]}>
            <boxGeometry args={[0.24, 0.15, 0.016]} />
            <meshStandardMaterial color="#0f1e36" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[-0.065, -0.038, 0.095]}>
            <boxGeometry args={[0.16, 0.007, 0.055]} />
            <meshStandardMaterial color="#334155" roughness={0.6} />
          </mesh>
          <mesh position={[0.045, -0.038, 0.1]}>
            <boxGeometry args={[0.024, 0.009, 0.038]} />
            <meshStandardMaterial color="#334155" roughness={0.6} />
          </mesh>
          <mesh {...monitorHandlers} position={[-0.06, 0.1, -0.01]}>
            <boxGeometry args={[0.22, 0.13, 0.002]} />
            {/* Waits for its picture here: any higher and the whole room would vanish while it loads. */}
              <Suspense fallback={<ScreenOff />}>{device.powered ? <MonitorMaterial /> : <ScreenOff />}</Suspense>
          </mesh>
        </group>
      )}

      <Hardware device={device} cables={visibleCables} low={quality==='low'}/>
      {/* Interactive physical ports + real engine-derived LEDs */}
      {device.ports.map((port) => {
        const px = mmToMeters(port.anchorMm[0]);
        const py = mmToMeters(port.anchorMm[1]);
        const pz = mmToMeters(port.anchorMm[2]);
        const nz = port.outwardNormal[2] || 1;
        const isSource = cableSource?.deviceId === device.id && cableSource?.portId === port.id;
        const isSelectedPort = selectedPortRef?.deviceId === device.id && selectedPortRef?.portId === port.id;
        const isCandidate = compatiblePortKeys.has(`${device.id}::${port.id}`);

        // On the desk the sockets are few: they can be larger than life.
        const desk = !chassis;
        const portW = desk ? (port.role === 'power' ? 0.022 : 0.021) : port.role === 'power' ? 0.022 : port.cage === 'qsfp28' ? 0.019 : 0.0135;
        const portH = desk ? 0.018 : port.role === 'power' ? 0.015 : port.connector === 'sfp' ? 0.009 : 0.012;
        // The socket itself is painted on the faceplate; this flush overlay is the hit target and
        // shows tool state (cable source, compatible target, selected, unsupported) on top of it.
        const overlay = !port.supported
          ? '#64748b'
          : isSource
            ? '#f59e0b'
            : isCandidate
              ? '#22c55e'
              : isSelectedPort
                ? '#3b82f6'
                : port.role === 'console'
                  ? '#0284c7'
                  : desk
                    ? '#7c8ea6'
                    : null;
        const overlayOpacity = overlay ? (!isSource && !isCandidate && !isSelectedPort && port.supported ? (desk ? 0.7 : 0.35) : 0.85) : 0;
        const flush = chassis ? 0.006 : 0.004;

        return (
          <group key={port.id} position={[px, py, pz + nz * flush]}>
            <mesh visible={overlayOpacity>0}
              onClick={(e) => {
                if (!tapped(e)) return;
                e.stopPropagation();
                if (e.distance > (desk ? 2.4 : 1) * AIM_M) onSelectDevice();
                else if (e.nativeEvent.detail < 2) onClickPort(port);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (e.distance > (desk ? 2.4 : 1) * AIM_M) onApproach();
                else onHoldPort(port);
              }}
              onContextMenu={(e) => onMenu(e, port)}
              onPointerOver={(e) => {
                e.stopPropagation();
                document.body.style.cursor = port.supported ? 'pointer' : 'not-allowed';
                onHoverPort({ device, port });
              }}
              onPointerOut={(e) => {
                e.stopPropagation();
                document.body.style.cursor = 'auto';
                onHoverPort(null);
              }}
            >
              <boxGeometry args={[portW, portH, 0.002]} />
              <meshStandardMaterial
                color={overlay ?? '#000000'}
                transparent
                opacity={overlayOpacity}
                depthWrite={overlayOpacity > 0}
                roughness={0.4}
                emissive={isCandidate ? '#16a34a' : isSource ? '#d97706' : '#000000'}
                emissiveIntensity={isCandidate || isSource ? 0.8 : 0}
              />
            </mesh>

          </group>
        );
      })}
      </group>
    </group>
  );
}

/** Renders a 3D Catmull-Rom cable tube with end connector plugs along planned rack/tray waypoints. */
function CableTubeMesh({ cable, selected, inert, onSelect, onMenu }: { cable: CableSegment; selected: boolean; /** The pointer goes through to the port behind. */ inert: boolean; onSelect: () => void; onMenu: (e: ThreeEvent<MouseEvent>) => void }) {
  const { geometry, startPos, endPos } = useMemo(() => {
    const pts = cable.routeWaypoints.map(mmVecToThree);
    if (pts.length < 2) return { geometry: null, startPos: null, endPos: null };
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const radius = cable.media === 'power' ? 0.0055 : selected ? 0.0045 : cable.media.startsWith("fiber") ? 0.0021 : cable.media==='sfp-dac'?0.0038:0.0031;
    const geom = new THREE.TubeGeometry(curve, Math.min(160,pts.length*10), radius, 8, false);
    return { geometry: geom, startPos: pts[0]!, endPos: pts[pts.length - 1]! };
  }, [cable.routeWaypoints, cable.media, selected]);

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (!geometry || !startPos || !endPos) return null;

  return (
    <group>
      {selected&&[startPos,endPos].map((pos,i)=><Tag key={i} position={[pos.x,pos.y+.028,pos.z+.02]} height={.018} text={(i?'B':'A')+' · '+cable.media}/>)}
      <mesh
        geometry={geometry}
        raycast={inert ? () => {} : THREE.Mesh.prototype.raycast}
        onClick={(e) => {
          if (!tapped(e)) return;
          e.stopPropagation();
          onSelect();
        }}
        onContextMenu={onMenu}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <meshStandardMaterial
          color={selected ? '#f59e0b' : cable.color}
          roughness={0.5}
          metalness={0.15}
          emissive={selected ? '#d97706' : '#000000'}
          emissiveIntensity={selected ? 0.55 : 0}
        />
      </mesh>
    </group>
  );
}

/** Keeps the card of the picked device next to it on the screen while the picture moves. */
function BesideDevice({ card, left, right, stamp }: { card: React.RefObject<HTMLDivElement | null>; left: THREE.Vector3; right: THREE.Vector3; stamp: string }) {
  const { invalidate } = useThree();
  useEffect(() => invalidate(), [invalidate, stamp]);
  useFrame(({ camera, size }) => {
    const el = card.current;
    if (!el) return;
    const at = (v: THREE.Vector3) => {
      const p = v.clone().project(camera);
      return { x: ((p.x + 1) * size.width) / 2, y: ((1 - p.y) * size.height) / 2 };
    };
    const a = at(left);
    const b = at(right);
    // Out of the picture, the card would point at nothing.
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    el.style.visibility = middle.x < 0 || middle.x > size.width || middle.y < 0 || middle.y > size.height ? 'hidden' : 'visible';
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const gap = 14;
    // Right of the rack; left of it when there is no room; else in the corner, clear of the device.
    const x = b.x + gap + w < size.width - 8 ? b.x + gap : a.x - gap - w > 8 ? a.x - gap - w : size.width - w - 8;
    const y = b.y - h / 2;
    el.style.transform = `translate(${Math.round(Math.max(8, x))}px, ${Math.round(Math.max(8, Math.min(size.height - h - 62, y)))}px)`;
  });
  return null;
}

const UP = new THREE.Vector3(0, 1, 0);
const flat = (angle: number) => new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
const turned = (r: Rack) => THREE.MathUtils.degToRad(r.rotationDeg);

/** Lazy-loaded 3D data center: racks in a row and a desk, seen straight on. The picture moves and zooms, it never turns. */
export default function Rack3DCanvas({compatiblePortKeys}: {compatiblePortKeys: Set<string>}) {
  const locale = useUiPrefs((s) => s.locale);
  const theme = useUiPrefs((s) => s.theme);
  const {
    runtime,
    projection,
    selectedDeviceId,
    selectedIds,
    cableColorBy,
    selectedPortRef,
    selectedCableId,
    selectedRackId,
    cableTool,
    rackFace,
    hideCables,
    selectedCablesOnly,
    lowQuality,
    webglLost,
    terminalOpen,
    movingId,
    selectDevice,
    selectCable,
    selectRack,
    startMove,
    setLowQuality,
    setWebglLost,
    setViewMode,
    clickPortInCableMode,
    holdCable,
    openGuiConfig,
  } = useStudio();
  const vi = locale === 'vi';
  /** The first click of a double click found no cable in the hand. */
  const emptyHanded = useRef(true);
  const camera = useRef<THREE.Camera | null>(null);
  const handle = useRef<CameraHandle>(null);
  const [slot, setSlot] = useState<ReturnType<typeof hitRack>>();
  const [hovered, setHovered] = useState<{ device: ProjectedDevice; port?: ProjectedPort } | null>(null);
  const [menu, setMenu] = useState<MenuTarget>();
  const [busy, setBusy] = useState(false);
  const webglAvailable = useMemo(() => detectWebGL(), []);
  const [software, setSoftware] = useState(false);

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
  const card = useRef<HTMLDivElement>(null);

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

  const layout = benchLayout(runtime.currentPhysical);
  const hasBench = layout.slots.size > 0;
  const active = projection.racks.find((r) => r.id === selectedRackId) ?? projection.racks[0];
  const yaw = (active ? turned(active) : 0) + (rackFace === 'rear' ? Math.PI : 0);
  const toEye = flat(yaw);
  /** A rack standing between the viewer and the row looked at is left out of the picture. */
  const inTheWay = (zMm: number) => Boolean(active) && (zMm - active!.positionMm[2]) * toEye.z > 300;
  const racks = projection.racks.filter((r) => !inTheWay(r.positionMm[2]));
  const rowRacks = racks.filter((r) => active && Math.abs(r.positionMm[2] - active.positionMm[2]) < 300);
  const shown = new Set(racks.map((r) => r.id));
  const benchRow = projection.racks[0]?.positionMm[2] ?? 0;
  const benchShown = hasBench && !inTheWay(benchRow);
  const devices = projection.devices.filter((d) => (d.placement ? shown.has(d.placement.rackId) : benchShown));
  const visibleIds = new Set(devices.map((d) => d.id));

  const benchBox = {
    left: mmToMeters(layout.leftMm),
    right: mmToMeters(layout.leftMm + layout.columns * BENCH.pitchMm),
    top: mmToMeters(BENCH.surfaceMm + layout.tiers * BENCH.tierMm),
    bottom: 0.6,
    front: mmToMeters(layout.zMm + BENCH.frontMm),
  };
  const rackLeft = (r: Rack) => mmToMeters(r.positionMm[0] - r.widthMm / 2);
  const rackRight = (r: Rack) => mmToMeters(r.positionMm[0] + r.widthMm / 2);
  const faceOf = (r: Rack) => mmVecToThree(r.positionMm).addScaledVector(toEye, mmToMeters(r.depthMm / 2));

  /** The front of a device: where it is and how much of the view it wants. */
  function spotOf(device: ProjectedDevice): Omit<Shot, 'key'> | undefined {
    const home = projection.racks.find((r) => r.id === device.placement?.rackId);
    if (home) {
      const center = faceOf(home);
      center.y += mmToMeters(placementCenterYMm(device.placement!.startU, device.heightU));
      return { center, width: 0.72, height: Math.max(0.22, mmToMeters(device.heightU * UNIT_HEIGHT_MM) * 1.6), yaw };
    }
    if (!device.engineKind && !device.rackMountable) return undefined;
    const at = mmVecToThree(externalDeviceWorldPositionMm(runtime.currentPhysical, device.id));
    at.y += device.rackMountable ? 0.03 : 0.16;
    return { center: at.addScaledVector(toEye, 0.15), width: 0.72, height: device.rackMountable ? 0.3 : 0.52, yaw };
  }

  /** The edge of the desk that is nearest from behind. */
  const benchBack = benchBox.front - mmToMeters(BENCH.backMm + BENCH.frontMm);

  const room = (() => {
    const box = new THREE.Box3();
    for (const r of rowRacks) {
      const at = faceOf(r);
      box.expandByPoint(new THREE.Vector3(rackLeft(r), 0, at.z));
      box.expandByPoint(new THREE.Vector3(rackRight(r), mmToMeters(rackTotalHeightMm(r.units)), at.z));
    }
    if (benchShown && (rowRacks.length === 0 || Math.abs((active?.positionMm[2] ?? benchRow) - benchRow) < 300)) {
      box.expandByPoint(new THREE.Vector3(benchBox.left, 0, benchBox.front));
      box.expandByPoint(new THREE.Vector3(benchBox.right, benchBox.top, benchBox.front));
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -0.5), new THREE.Vector3(1, 2, 0.5));
    return box;
  })();

  function shotOf(v: RoomView): Omit<Shot, 'key'> {
    if (v.kind === 'device') {
      const device = projection.devices.find((d) => d.id === v.id);
      const spot = device && spotOf(device);
      if (spot) return spot;
    }
    if (v.kind === 'screen') {
      const device = projection.devices.find((d) => d.id === v.id);
      const spot = device && spotOf(device);
      if (spot) return device.rackMountable ? spot : { ...spot, width: 0.34, height: 0.24 };
    }
    if (v.kind === 'bench' && hasBench)
      return {
        center: new THREE.Vector3((benchBox.left + benchBox.right) / 2, (benchBox.top + benchBox.bottom) / 2, rackFace === 'rear' ? benchBack : benchBox.front),
        width: benchBox.right - benchBox.left + 0.1,
        height: benchBox.top - benchBox.bottom,
        yaw,
      };
    if ((v.kind === 'rack' || v.kind === 'cabinet') && active) {
      const mounted = projection.devices.filter((d) => d.placement?.rackId === active.id).map((d) => d.placement!);
      // What is fitted from the side looked at; a power strip at the back does not count from the front.
      const facing = mounted.filter((p) => p.mountFace === rackFace);
      const inside = facing.length ? facing : mounted;
      const whole = v.kind === 'cabinet' || !inside.length;
      // Around the equipment, with a few free units above and below to put more in.
      const lo = whole ? 1 : Math.max(1, Math.min(...inside.map((p) => p.startU)) - 2);
      const hi = whole ? active.units : Math.min(active.units, Math.max(...inside.map((p) => p.startU + p.heightU - 1)) + 2);
      const center = faceOf(active);
      const height = whole ? mmToMeters(rackTotalHeightMm(active.units)) : mmToMeters((hi - lo + 1) * UNIT_HEIGHT_MM);
      center.y = whole ? height / 2 : mmToMeters(placementCenterYMm(lo, hi - lo + 1));
      return { center, width: mmToMeters(active.widthMm) + 0.2, height, yaw };
    }
    const size = room.getSize(new THREE.Vector3());
    return { center: room.getCenter(new THREE.Vector3()), width: size.x + 0.3, height: size.y, yaw };
  }

  // The room as it is drawn: the camera follows when it changes while everything is in view.
  const outline = [...room.min.toArray(), ...room.max.toArray()].map((v) => v.toFixed(2)).join();
  const shot: Shot = {
    ...shotOf(view),
    key: [view.kind, view.id ?? '', view.n, rackFace, active?.id ?? '', view.kind === 'room' || view.kind === 'bench' ? outline : ''].join('|'),
  };
  const roomSize = room.getSize(new THREE.Vector3());
  const reach = Math.max(roomSize.x / 2 / 0.36 / 1.1, roomSize.y / 2 / 0.36) * 1.5;
  const bounds = room.clone().expandByVector(new THREE.Vector3(0.2, 0.1, 6));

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

  // A new rack: step back and show where it stands.
  const rackCount = useRef(projection.racks.length);
  useEffect(() => {
    if (projection.racks.length > rackCount.current) {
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
    const others = projection.devices.filter((d) => d.id !== owner && d.ports.some((p) => compatiblePortKeys.has(`${d.id}::${p.id}`)));
    const here = others.filter((d) => d.placement?.rackId === active?.id && d.placement);
    if (here.length) go({ kind: 'rack' });
    else if (others.length && others.every((d) => !d.placement)) go({ kind: 'bench' });
    else go({ kind: 'room' });
    // Only when another first end is picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstEnd]);
  useEffect(() => {
    room3d.where = (ref) => {
      const eye = camera.current;
      const box = document.querySelector('.r3d-container canvas')?.getBoundingClientRect();
      const at = portWorldAnchorMm(useStudio.getState().runtime.currentPhysical, ref);
      if (!eye || !box || !at) return undefined;
      const p = mmVecToThree(at.positionMm).project(eye);
      return p.z > 1 ? undefined : { x: box.left + ((p.x + 1) * box.width) / 2, y: box.top + ((1 - p.y) * box.height) / 2 };
    };
    return () => {
      room3d.where = undefined;
      room3d.over = undefined;
    };
  }, []);
  room3d.over = hovered?.port && { deviceId: hovered.device.id, portId: hovered.port.id };

  // ---- putting a device somewhere else
  const moving = projection.devices.find((d) => d.id === movingId && d.rackMountable);
  useEffect(() => {
    lift(moving?.id);
    setSlot(undefined);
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
      const act: Record<string, () => void> = {
        ArrowLeft: () => handle.current?.pan(-0.15, 0),
        ArrowRight: () => handle.current?.pan(0.15, 0),
        ArrowUp: () => handle.current?.pan(0, 0.15),
        ArrowDown: () => handle.current?.pan(0, -0.15),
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

  /** The unit under the pointer, in whichever rack is nearest. */
  function hitRack(e: { clientX: number; clientY: number; currentTarget: Element }) {
    if (!camera.current) return;
    const box=e.currentTarget.getBoundingClientRect();
    const ray=new THREE.Raycaster();
    camera.current.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2((e.clientX-box.left)*2/box.width-1,1-(e.clientY-box.top)*2/box.height),camera.current);
    let nearest: {rack:Rack;startU:number;mountFace:'front'|'rear';distance:number;land?:Landing}|undefined;
    for(const rack of racks){
      const center=mmVecToThree(rack.positionMm);
      const angle=turned(rack);
      const normal=flat(angle);
      const front=ray.ray.direction.dot(normal)<0;
      if(!front)normal.negate();
      const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,center.clone().addScaledVector(normal,mmToMeters(rack.depthMm/2-RAIL_FRONT_INSET_MM)));
      const point=ray.ray.intersectPlane(plane,new THREE.Vector3());
      if(!point)continue;
      const distance=point.distanceTo(ray.ray.origin);
      const local=point.sub(center).applyAxisAngle(UP,-angle);
      const startU=1+Math.floor((local.y*1000-RACK_BASE_HEIGHT_MM)/UNIT_HEIGHT_MM);
      if(Math.abs(local.x)>.3||startU<1||startU>rack.units||(nearest&&distance>=nearest.distance))continue;
      nearest={rack,startU,mountFace:front?'front':'rear',distance};
    }
    return nearest&&{...nearest,land:landing(nearest.rack.id,nearest.startU,nearest.mountFace)};
  }

  const floorTex = useDisposable(() => {
    const tex = makeFloorTileTexture(theme === 'dark');
    tex.repeat.set(120, 120);
    return tex;
  }, [theme]);
  const perfFloorTex = useDisposable(() => makeFloorTileTexture(theme === 'dark', true), [theme]);

  const visibleCables = useMemo(() => {
    if (hideCables) return [];
    const looks = cableLooks(projection, cableColorBy, true);
    const painted = projection.cables.map((c) => ({ ...c, color: looks.get(c.id)?.color ?? c.color }));
    // The one in somebody's hand is not in its old place.
    if (cableTool.moving) painted.splice(0, painted.length, ...painted.filter((c) => c.id !== cableTool.moving!.cableId));
    if (!selectedCablesOnly) return painted;
    const wanted = relatedCables(projection, { cableId: selectedCableId, deviceIds: selectedIds });
    return painted.filter((c) => wanted?.has(c.id));
  }, [hideCables, selectedCablesOnly, selectedCableId, selectedIds, cableColorBy, projection, cableTool.moving]);

  const down = useRef({ x: 0, y: 0 });

  if (!webglAvailable || webglLost) {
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

  const openMenu = (e: ThreeEvent<MouseEvent>, target: { deviceId: string } | { port: PortRef } | { cableId: string } | { rackId: string }) => {
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    setMenu({ x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, ...target });
  };
  const chosen = projection.devices.find((d) => d.id === selectedDeviceId);
  const roomX = (room.min.x + room.max.x) / 2;
  const spot = chosen && spotOf(chosen);
  const home = chosen?.placement && projection.racks.find((r) => r.id === chosen.placement!.rackId);
  const half = home ? mmToMeters(home.widthMm / 2) : 0.25;
  const side = spot && new THREE.Vector3(Math.cos(spot.yaw), 0, -Math.sin(spot.yaw)).multiplyScalar(half);
  const showCard = Boolean(chosen && spot && (home ? shown.has(home.id) : benchShown)) && !cableTool.active && !moving && view.kind !== 'screen';

  return (
    <div className={`r3d-container${moving ? ' moving' : ''}`} data-testid="rack-3d-viewport"
        aria-busy={busy}
        onPointerDownCapture={(e) => {
          down.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (moving && e.target instanceof HTMLCanvasElement) setSlot(hitRack(e));
        }}
        onClickCapture={(e) => {
          if (!moving || !(e.target instanceof HTMLCanvasElement)) return;
          e.stopPropagation();
          if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 5) return;
          const hit = hitRack(e);
          if (!hit) return;
          const startU = hit.land && !hit.land.error ? hit.land.startU : hit.startU;
          if (!settle(moving.id, { rackId: hit.rack.id, startU, mountFace: hit.mountFace }, hit.land)) return;
          fromHere.current = true;
          startMove(undefined);
          selectRack(hit.rack.id);
          go({ kind: 'device', id: moving.id });
        }}
        onDragOver={e => {
          if (hardwareOver(e)) setSlot(hitRack(e));
        }}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSlot(undefined)}}
        onDrop={e=>{
          setSlot(undefined);
          const hit = hitRack(e);
          fromHere.current = true;
          dropHardware(e,hit?{rackId:hit.rack.id,startU:hit.startU,mountFace:hit.mountFace}:undefined);
        }}>
      {slot&&<div className="rack-slot-hint" role="status">{slot.rack.label} · {slot.land?.units??'U'+slot.startU}{slot.land?.error?' · '+explain(slot.land.error,vi):slot.land?.swapWith?' ⇄ '+slot.land.swapWith:''}</div>}
      <RoomBar view={view} racks={projection.racks} activeRackId={active?.id} hasBench={hasBench} go={go} onZoom={(f) => handle.current?.zoom(f)} />
      <FloorMap
        racks={projection.racks}
        activeRackId={active?.id}
        view={view}
        bench={hasBench ? { left: layout.leftMm, right: layout.leftMm + layout.columns * BENCH.pitchMm, back: layout.zMm - BENCH.backMm, front: layout.zMm + BENCH.frontMm } : undefined}
        onRack={(id) => {
          selectRack(id);
          go({ kind: 'rack' });
        }}
        onBench={() => go({ kind: 'bench' })}
      />

      {/* What is under the pointer, in words (never colour only) */}
      {hovered && !moving && (
        <div className="r3d-hover-tooltip" role="status">
          <strong>
            {hovered.device.hostname}
            {hovered.port ? ` · ${hovered.port.nativeName ?? hovered.port.label}` : ''}
          </strong>
          {!hovered.port && <DeviceLine device={hovered.device} vi={vi} />}
          {hovered.port && <span className={`led-pill led-${hovered.port.led}`}>{hovered.port.statusLabel}</span>}
          {hovered.port?.vlanSummary && <span className="muted">{hovered.port.vlanSummary}</span>}
          {hovered.port?.ipSummary && <span className="muted">{hovered.port.ipSummary}</span>}
          {hovered.port?.peerSummary && <span className="muted">→ {hovered.port.peerSummary}</span>}
          {hovered.port && !hovered.port.supported && hovered.port.unsupportedReason && <span className="warn-text">{hovered.port.unsupportedReason}</span>}
        </div>
      )}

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
            if (moving && settle(moving.id)) go({ kind: 'bench' });
            startMove(undefined);
          }}
        />
      )}

      <Canvas
        frameloop="demand"
        dpr={lowQuality ? 1 : [1, 1.75]}
        shadows={false}
        camera={{ fov: CAMERA_FOV, near: 0.02, far: 120, position: [0.35, 1.35, 4] }}
        gl={{ antialias: !lowQuality, powerPreference: 'high-performance' }}
        onPointerMissed={(e) => {
          if (e.type === 'click' && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) <= 5) {
            selectCable(undefined);
            // The card goes too, unless the panel below is showing this device.
            if (!terminalOpen && !cableTool.active) selectDevice(undefined);
          }
        }}
        onCreated={(state) => {
          camera.current=state.camera;
          const { gl } = state;
          Object.assign(gl.domElement, { studioRenderer: state.get, portOnScreen: (ref: PortRef) => room3d.where?.(ref) });
          const dom = gl.domElement;
          const ctx = gl.getContext();
          const info = ctx.getExtension('WEBGL_debug_renderer_info');
          if (info && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)))) {
            setSoftware(true);
            setLowQuality(true);
          }
          // Demand-rendered frames only. Benchmarks read completed frame statistics.
          gl.info.autoReset = true;
          const onLost = (e: Event) => {
            // Leaving the 3D view frees its context on purpose, half a second later: nothing is broken then.
            if (!dom.isConnected) return;
            e.preventDefault();
            setWebglLost(true);
          };
          dom.addEventListener('webglcontextlost', onLost, false);
        }}
      >
        <color attach="background" args={[theme === 'dark' ? '#13233c' : '#e6ecf3']} />
        <fog attach="fog" args={[theme === 'dark' ? '#13233c' : '#e6ecf3', reach + 4, reach * 2 + 24]} />
        <ambientLight intensity={theme === 'dark' ? 1.1 : 0.45} />
        <hemisphereLight
          args={[theme === 'dark' ? '#c5e6ff' : '#ffffff', theme === 'dark' ? '#4a6080' : '#94a3b8', theme === 'dark' ? 1.5 : 0.7]}
        />
        {/* The lamps stand on the viewer's side, so the face looked at is never in shadow */}
        <directionalLight position={[roomX + 2.5, 6, 4.5 * toEye.z]} intensity={theme === 'dark' ? 2.4 : 1.6} />
        <directionalLight position={[roomX - 3, 1.5, 5 * toEye.z]} intensity={theme === 'dark' ? 1.6 : 0.95} color="#eaf3ff" />
        <directionalLight position={[roomX - 3.5, 3.5, -4 * toEye.z]} intensity={0.55} color="#bfe3ff" />

        {/* Studio reflections for the metalwork, generated locally (no HDR download) */}
        {!lowQuality && (
          <Environment resolution={128} frames={1} background={false} environmentIntensity={theme === 'dark' ? 0.55 : 0.75}>
            {[-2.4, 0, 2.4].map((x) => (
              <Lightformer key={x} form="rect" intensity={2.4} position={[x, 4.2, 0]} rotation-x={Math.PI / 2} scale={[0.6, 7, 1]} />
            ))}
            <Lightformer form="rect" intensity={1.2} position={[5, 1.8, 2]} rotation-y={-Math.PI / 2} scale={[6, 2.5, 1]} />
            <Lightformer form="rect" intensity={0.8} color="#bae6fd" position={[-5, 1.5, -1]} rotation-y={Math.PI / 2} scale={[6, 2, 1]} />
            <Lightformer form="rect" intensity={0.6} position={[0, 1.5, 6]} scale={[8, 3, 1]} />
          </Environment>
        )}

        {/* Raised floor: 600 mm tiles, perforated cold-aisle tiles in front of each rack */}
        <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[72, 72]} />
          <meshStandardMaterial map={floorTex} roughness={0.85} metalness={0.05} />
        </mesh>
        {racks.map((rack) => {
          const front = mmVecToThree(rack.positionMm).addScaledVector(flat(turned(rack)), mmToMeters(rack.depthMm / 2) + 0.3);
          return (
            <mesh key={`perf-${rack.id}`} position={[front.x, 0.0006, front.z]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.6, 0.6]} />
              <meshStandardMaterial map={perfFloorTex} roughness={0.8} metalness={0.1} />
            </mesh>
          );
        })}
        {!lowQuality && (
          <ContactShadows frames={1} key={racks.map((r) => r.id).join() + outline}
            position={[roomX, 0.0012, 0]}
            scale={Math.max(8, roomSize.x + 4)}
            resolution={512}
            far={2.6}
            blur={2.4}
            opacity={theme === 'dark' ? 0.75 : 0.5}
            color="#0b1b34"
          />
        )}

        {benchShown && <Bench3D layout={layout} dark={theme === 'dark'} />}

        {slot&&<group position={mmVecToThree(slot.rack.positionMm)} rotation={[0,turned(slot.rack),0]}>
          <mesh position={[0,mmToMeters(placementCenterYMm(slot.land?.startU??slot.startU,slot.land?.heightU??1)),(slot.mountFace==='front'?1:-1)*mmToMeters(slot.rack.depthMm/2)]} raycast={() => {}}>
            <boxGeometry args={[.5,.0435*(slot.land?.heightU??1),.006]}/><meshBasicMaterial color={slot.land?.error?'#f43f5e':'#2dd4bf'} transparent opacity={.72} toneMapped={false}/>
          </mesh>
        </group>}
        {/* 19-inch racks */}
        {racks.map((rack) => (
          <RackCabinetMesh
            key={rack.id}
            rack={rack}
            devices={projection.devices}
            selected={rack.id === active?.id}
            onSelect={() => {
              const again = rack.id === active?.id;
              selectRack(rack.id);
              if (!again || view.kind === 'room') go({ kind: 'rack' });
            }}
            onMenu={(e) => openMenu(e, { rackId: rack.id })}
          />
        ))}

        {/* Rack-mounted devices and those on the desk */}
        {devices.map((device) => (
          <DeviceChassisMesh
            key={device.id}
            device={device}
            projection={projection}
            selected={selectedIds.includes(device.id)}
            selectedPortRef={selectedPortRef}
            visibleCables={visibleCables}
            cableSource={cableTool.active ? cableTool.source : undefined}
            compatiblePortKeys={compatiblePortKeys}
            quality={lowQuality ? 'low' : 'high'}
            onSelectDevice={() => {
              fromHere.current = selectedDeviceId !== device.id;
              selectDevice(device.id);
              // With a cable in hand it is the ports that are wanted.
              if (cableTool.active) go({ kind: 'device', id: device.id });
            }}
            onOpenScreen={() => openScreen(device.id)}
            onApproach={() => {
              const there = view.kind === 'device' && view.id === device.id;
              fromHere.current = selectedDeviceId !== device.id;
              selectDevice(device.id);
              if (!there) go({ kind: 'device', id: device.id });
              else if (cableTool.active) return;
              else if (!device.placement && !device.rackMountable) openGuiConfig(device.id, true);
              else if (device.engineKind) openConsole(device.id);
            }}
            onClickPort={(port) => {
              fromHere.current = selectedDeviceId !== device.id;
              emptyHanded.current = !cableTool.active;
              if (cableTool.active && !cableTool.held && !compatiblePortKeys.has(device.id + '::' + port.id)) {
                selectDevice(device.id);
                return;
              }
              clickPortInCableMode({ deviceId: device.id, portId: port.id });
            }}
            onHoldPort={(port) => {
              fromHere.current = selectedDeviceId !== device.id;
              if (emptyHanded.current && !useStudio.getState().cableTool.active && port.supported) holdCable({ deviceId: device.id, portId: port.id });
            }}
            onHoverPort={setHovered}
            onHover={(over) => setHovered(over ? { device } : null)}
            onMenu={(e, port) => openMenu(e, port ? { port: { deviceId: device.id, portId: port.id } } : { deviceId: device.id })}
          />
        ))}

        {/* Physical cables (direct, patch segments, console, power) */}
        {visibleCables
          .filter((c) => visibleIds.has(c.a.deviceId) && visibleIds.has(c.b.deviceId))
          .map((cable) => (
            <CableTubeMesh
              key={cable.id}
              cable={cable}
              selected={cable.id === selectedCableId}
              inert={cableTool.active || Boolean(moving)}
              onSelect={() => selectCable(cable.id)}
              onMenu={(e) => openMenu(e, { cableId: cable.id })}
            />
          ))}

        {showCard && spot && side && <BesideDevice card={card} left={spot.center.clone().sub(side)} right={spot.center.clone().add(side)} stamp={`${spotKey}|${projection.revision}`} />}
        <RoomCamera shot={shot} room={{ box: bounds, reach }} revision={projection.revision} slow={software} handle={handle} onBusy={setBusy} />
      </Canvas>
      {menu && (
        <RackMenu
          key={`${menu.x},${menu.y}`}
          target={menu}
          onClose={() => setMenu(undefined)}
          onZoom={(id) => go({ kind: 'device', id })}
        />
      )}
    </div>
  );
}
