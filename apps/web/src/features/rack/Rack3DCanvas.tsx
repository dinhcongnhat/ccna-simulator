import {hardwareOver,dropHardware,landing,type Landing} from './hardwareDrop';
import { cableLooks, relatedCables } from './cableLook';
import { explain } from './messages';
import { Hardware, Tag } from './models/Hardware';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import wallpaper from '../../styles/ribbon.svg';
import { ContactShadows, Environment, Lightformer, OrbitControls, useTexture } from '@react-three/drei';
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
  RAIL_FRONT_INSET_MM,
  RACK_BASE_HEIGHT_MM,
  UNIT_HEIGHT_MM,
  externalDeviceWorldPositionMm,
  mmToMeters,
  placementCenterYMm,
  rackTotalHeightMm,
} from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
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

const CAMERA_FOV = 40;

/**
 * Frames the occupied part of the selected rack (not the whole 42U), so devices fill the view.
 * Re-frames only when the preset or the rack changes, never on simulation updates.
 */
function CameraController({
  full,
  onFramed,
  preset,
  racks,
  devices,
  selectedRackId,
  revision,
  focus,
  slow,
}: {
  full: boolean;
  /** Drawn by the processor: the camera jumps instead of flying. */
  slow: boolean;
  /** Device to fly to: it changes when something outside this view selects or moves a device. */
  focus?: { key: string; at: THREE.Vector3; angle: number; reach: number; mounted: boolean };
  onFramed: (full: boolean) => void;
  preset: 'front' | 'rear' | 'iso';
  racks: Rack[];
  devices: ProjectedDevice[];
  selectedRackId?: string;
  revision: number;
}) {
  const { camera, invalidate, size } = useThree();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const controlsRef = useRef<any>(null);
  const latest = useRef({ racks, devices });
  latest.current = { racks, devices };
  const rack = racks.find((r) => r.id === selectedRackId) ?? racks[0];
  // Re-frame when the rack or what is mounted in it changes (not on LED/state updates).
  const occupancy = rack && !focus?.mounted
    ? devices
        .filter((d) => d.placement?.rackId === rack.id)
        .map((d) => `${d.placement!.startU}+${d.placement!.heightU}`)
        .sort()
        .join(',')
    : '';
  const rackKey = rack ? `${rack.rotationDeg}:${rack.id}:${rack.units}:${rack.positionMm.join(',')}:${rack.depthMm}|${occupancy}` : 'none';

  useEffect(() => {
    invalidate();
  }, [revision, invalidate]);

  useEffect(() => {
    const { racks: rs, devices: ds } = latest.current;
    const r = rs.find((x) => x.id === selectedRackId) ?? rs[0];
    const tan = Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);
    const aspect = Math.max(0.5, size.width / Math.max(1, size.height));
    let target: THREE.Vector3;
    let span: number;
    let depth = 1;
    if (r) {
      const mounted=ds.filter(d=>d.placement?.rackId===r.id).map(d=>d.placement!);
      const equipment=mounted.filter(p=>p.mountFace==='front');
      const placed=full?[]:equipment.length?equipment:mounted;
      const lo = placed.length ? Math.min(...placed.map((p) => p.startU)) : 1;
      const hi = placed.length ? Math.max(...placed.map((p) => p.startU + p.heightU - 1)) : r.units;
      const yLo = mmToMeters(placementCenterYMm(lo, 1) - UNIT_HEIGHT_MM / 2);
      const yHi = mmToMeters(placementCenterYMm(hi, 1) + UNIT_HEIGHT_MM / 2);
      span = Math.min(mmToMeters(rackTotalHeightMm(r.units)), Math.max(0.6, yHi - yLo + 0.4));
      target = new THREE.Vector3(mmToMeters(r.positionMm[0]), mmToMeters(r.positionMm[1]) + (yLo + yHi) / 2, mmToMeters(r.positionMm[2]));
      depth = mmToMeters(r.depthMm);
    } else {
      span = 1.4;
      target = new THREE.Vector3(0.2, 1.1, 0);
    }
    const width = r ? mmToMeters(r.widthMm) * 1.35 : 1;
    // Leave room for the floating camera toolbar over the top of the canvas: frame a little more
    // than the content and aim slightly above its centre so it sits in the unobstructed area.
    const viewSpan = span * (full?1.23:1.12);
    const dist = Math.max(viewSpan / 2 / tan, width / 2 / (tan * aspect), 0.9);
    target.y += viewSpan * 0.05;

    if (preset === 'front') {
      camera.position.set(target.x, target.y + span * 0.06, target.z + depth / 2 + dist);
    } else if (preset === 'rear') {
      camera.position.set(target.x, target.y + span * 0.06, target.z - depth / 2 - dist);
    } else {
      const dir = new THREE.Vector3(0.62, 0.34, 0.71).normalize().multiplyScalar(dist * 1.3 + depth / 2);
      camera.position.copy(target).add(dir);
    }
    if(r) camera.position.sub(target).applyAxisAngle(new THREE.Vector3(0,1,0),THREE.MathUtils.degToRad(r.rotationDeg)).add(target);
    if (controlsRef.current) {
      controlsRef.current.target.copy(target);
      controlsRef.current.update();
    } else {
      camera.lookAt(target);
    }
    // Drops can arrive before the demand renderer has updated the camera matrix.
    camera.updateMatrixWorld();
    invalidate();
    onFramed(full);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, preset, rackKey, selectedRackId, camera, invalidate, size.width, size.height, onFramed]);

  const flight = useRef<{ from: THREE.Vector3; to: THREE.Vector3; aimFrom: THREE.Vector3; aimTo: THREE.Vector3; t: number }>(null);
  const lastFocus = useRef(focus?.key);
  useEffect(() => {
    if (!focus || focus.key === lastFocus.current || !controlsRef.current) return;
    lastFocus.current = focus.key;
    if (full) return;
    const dist = Math.max(0.62, focus.reach) / 2 / Math.tan((CAMERA_FOV * Math.PI) / 360) / Math.min(1, size.width / size.height);
    const dir = preset === 'iso' ? new THREE.Vector3(0.62, 0.34, 0.71) : new THREE.Vector3(0, 0.1, preset === 'rear' && focus.mounted ? -1 : 1);
    dir.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), focus.angle);
    const to = focus.at.clone().addScaledVector(dir, dist);
    // Already in clear view from this side: the picture stays still.
    const seen = focus.at.clone().project(camera);
    const eye = camera.position.clone().sub(focus.at);
    const facing = eye.clone().normalize().dot(dir) > 0.45;
    if (facing && eye.length() < dist * 2.4 && Math.abs(seen.x) < 0.75 && Math.abs(seen.y) < 0.7) return;
    if (slow || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      camera.position.copy(to);
      controlsRef.current.target.copy(focus.at);
      controlsRef.current.update();
    } else flight.current = { from: camera.position.clone(), to, aimFrom: controlsRef.current.target.clone(), aimTo: focus.at, t: 0 };
    invalidate();
  }, [focus, full, preset, slow, camera, invalidate, size.width, size.height]);
  useFrame((_, dt) => {
    const f = flight.current;
    if (!f || !controlsRef.current) return;
    f.t = Math.min(1, f.t + Math.min(dt, 0.05) / 0.45);
    const k = 1 - (1 - f.t) ** 3;
    camera.position.lerpVectors(f.from, f.to, k);
    controlsRef.current.target.lerpVectors(f.aimFrom, f.aimTo, k);
    controlsRef.current.update();
    if (f.t === 1) flight.current = null;
    invalidate();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      onStart={() => {
        flight.current = null;
      }}
      makeDefault
      zoomToCursor
      enableDamping={!slow}
      dampingFactor={0.08}
      minDistance={0.3}
      maxDistance={14}
      maxPolarAngle={Math.PI * 0.495}
      onChange={() => invalidate()}
    />
  );
}

/** Powder-coated cabinet steel shared by every rack. */
const CABINET_STEEL = { color: '#1b1e23', roughness: 0.62, metalness: 0.35 } as const;

/**
 * One 19-inch cabinet: plinth with casters, roof, side panels (closed cabinets), front frame,
 * numbered EIA rails, finger-duct cable managers and blanking panels over every free U.
 */
function RackCabinetMesh({
  rack,
  devices,
  selected,
  onSelect,
}: {
  rack: Rack;
  devices: ProjectedDevice[];
  selected: boolean;
  onSelect: () => void;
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

  const select = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    onSelect();
  };
  const accent = selected ? '#0ea5e9' : '#0284c7';

  return (
    <group
      position={[mmToMeters(rack.positionMm[0]), mmToMeters(rack.positionMm[1]), mmToMeters(rack.positionMm[2])]}
      rotation={[0, rotY, 0]}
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
  selectHandlers: { onClick: (e: { stopPropagation: () => void }) => void; onDoubleClick: (e: { stopPropagation: () => void }) => void };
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

/** Renders one physical device chassis (rack-mounted OR workbench external) with clickable ports & live LEDs. */
function MonitorMaterial() {
  const texture = useTexture(wallpaper);
  texture.colorSpace = THREE.SRGBColorSpace;
  return <meshBasicMaterial map={texture} toneMapped={false} />;
}

function DeviceChassisMesh({
  device,
  projection,
  selected,
  selectedPortRef,
  visibleCables,
  cableSource,
  compatiblePortKeys,
  onSelectDevice,
  onOpenCli,
  onClickPort,
  onHoldPort,
  onHoverPort,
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
  onOpenCli: () => void;
  onClickPort: (port: ProjectedPort) => void;
  onHoldPort: (port: ProjectedPort) => void;
  onHoverPort: (info: { device: ProjectedDevice; port: ProjectedPort } | null) => void;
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
  }, [placement, rack, device.depthMm, device.id]);

  const w = mmToMeters(device.widthMm);
  const h = placement ? mmToMeters(device.heightU * UNIT_HEIGHT_MM - 2.5) : 0.085;
  const d = mmToMeters(device.depthMm);

  const monitorHandlers = device.powered ? {
    onClick: (e: {stopPropagation:()=>void; delta:number}) => {
      e.stopPropagation();
      if (e.delta <= 4) useStudio.getState().openGuiConfig(device.id,true);
    },
    onDoubleClick: (e: {stopPropagation:()=>void})=>e.stopPropagation(),
  } : {};
  const selectHandlers = {
    onClick: (e: { stopPropagation: () => void }) => {
      e.stopPropagation();
      onSelectDevice();
    },
    onDoubleClick: (e: { stopPropagation: () => void }) => {
      e.stopPropagation();
      onOpenCli();
    },
  };

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Main metallic chassis or recognizable external hardware silhouette */}
      {placement ? (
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
              {device.powered ? <MonitorMaterial /> : <meshStandardMaterial color="#1e293b" />}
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
          <mesh position={[-0.03, -0.025, -0.02]}>
            <boxGeometry args={[0.1, 0.012, 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
          </mesh>
          <mesh position={[-0.03, 0.02, -0.04]}>
            <boxGeometry args={[0.024, 0.08, 0.02]} />
            <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.6} />
          </mesh>
          {/* Monitor panel */}
          <mesh position={[-0.03, 0.1, -0.02]}>
            <boxGeometry args={[0.24, 0.15, 0.016]} />
            <meshStandardMaterial color="#0f1e36" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh {...monitorHandlers} position={[-0.03, 0.1, -0.01]}>
            <boxGeometry args={[0.22, 0.13, 0.002]} />
            {device.powered ? <MonitorMaterial /> : <meshStandardMaterial color="#1e293b" />}
          </mesh>
        </group>
      )}

      {/* Hostname badge on selected or external devices (fixed crisp size, zero overlap) */}
      {(selected || !placement) && (
        <Tag position={placement ? [0, h / 2 + 0.04, d / 2 + 0.02] : [0, 0.23, 0]} text={device.hostname+(placement?' · U'+placement.startU:'')}/>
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

        const portW = port.role === 'power' ? 0.022 : port.cage === 'qsfp28' ? 0.019 : 0.0135;
        const portH = port.role === 'power' ? 0.015 : port.connector === 'sfp' ? 0.009 : 0.012;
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
                  : null;
        const overlayOpacity = overlay ? (port.role === 'console' && !isSource && !isCandidate && !isSelectedPort ? 0.35 : 0.85) : 0;
        const flush = placement ? 0.006 : 0.004;

        return (
          <group key={port.id} position={[px, py, pz + nz * flush]}>
            <mesh visible={!placement || overlayOpacity>0}
              onClick={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.detail < 2) onClickPort(port);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onHoldPort(port);
              }}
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
              <boxGeometry args={[portW, portH, placement ? 0.002 : 0.01]} />
              <meshStandardMaterial
                color={overlay ?? (placement ? '#000000' : '#111827')}
                transparent={Boolean(placement)}
                opacity={placement ? overlayOpacity : 1}
                depthWrite={!placement || overlayOpacity > 0}
                roughness={0.4}
                emissive={isCandidate ? '#16a34a' : isSource ? '#d97706' : '#000000'}
                emissiveIntensity={isCandidate || isSource ? 0.8 : 0}
              />
            </mesh>

          </group>
        );
      })}
    </group>
  );
}

/** Renders a 3D Catmull-Rom cable tube with end connector plugs along planned rack/tray waypoints. */
function CableTubeMesh({ cable, selected, onSelect }: { cable: CableSegment; selected: boolean; onSelect: () => void }) {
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
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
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

/** Lazy-loaded 3D Data Center Rack viewport with demand rendering, WebGL fallback, and real physical cabling. */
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
    cameraPreset,
    hideCables,
    selectedCablesOnly,
    lowQuality,
    webglLost,
    selectDevice,
    selectCable,
    selectRack,
    setCameraPreset,
    setHideCables,
    setSelectedCablesOnly,
    setLowQuality,
    setWebglLost,
    setViewMode,
    setTerminalOpen,
    clickPortInCableMode,
    holdCable,
  } = useStudio();
  /** The first click of a double click found no cable in the hand. */
  const emptyHanded = useRef(true);

  // A device picked in this view is already under the pointer: the camera stays put.
  const fromHere = useRef(false);
  const heldKey = useRef<string>(undefined);
  useEffect(() => {
    fromHere.current = false;
  });
  const [full, setFull] = useState(false);
  const [framed, setFramed] = useState<boolean>();
  const camera=useRef<THREE.Camera|null>(null);
  const [slot,setSlot]=useState<ReturnType<typeof hitRack>>();
  function hitRack(e:React.DragEvent){
    if (!camera.current || framed !== full) return;
    const box=e.currentTarget.getBoundingClientRect();
    const ray=new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX-box.left)*2/box.width-1,1-(e.clientY-box.top)*2/box.height),camera.current);
    let nearest: {rack:Rack;startU:number;mountFace:'front'|'rear';distance:number;land?:Landing}|undefined;
    for(const rack of projection.racks){
      const center=mmVecToThree(rack.positionMm);
      const angle=THREE.MathUtils.degToRad(rack.rotationDeg);
      const normal=new THREE.Vector3(Math.sin(angle),0,Math.cos(angle));
      const front=ray.ray.direction.dot(normal)<0;
      if(!front)normal.negate();
      const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,center.clone().addScaledVector(normal,mmToMeters(rack.depthMm/2-RAIL_FRONT_INSET_MM)));
      const point=ray.ray.intersectPlane(plane,new THREE.Vector3());
      if(!point)continue;
      const distance=point.distanceTo(ray.ray.origin);
      const local=point.sub(center).applyAxisAngle(new THREE.Vector3(0,1,0),-angle);
      const startU=1+Math.floor((local.y*1000-RACK_BASE_HEIGHT_MM)/UNIT_HEIGHT_MM);
      if(Math.abs(local.x)>.25||startU<1||startU>rack.units||(nearest&&distance>=nearest.distance))continue;
      nearest={rack,startU,mountFace:front?'front':'rear',distance};
    }
    return nearest&&{...nearest,land:landing(nearest.rack.id,nearest.startU,nearest.mountFace)};
  }
  const [hovered, setHovered] = useState<{ device: ProjectedDevice; port: ProjectedPort } | null>(null);
  const webglAvailable = useMemo(() => detectWebGL(), []);
  const [software, setSoftware] = useState(false);
  const floorTex = useDisposable(() => {
    const tex = makeFloorTileTexture(theme === 'dark');
    tex.repeat.set(40, 40);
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

  const chosen = projection.devices.find((d) => d.id === selectedDeviceId);
  const home = projection.racks.find((r) => r.id === chosen?.placement?.rackId);
  const focusKey = chosen && !fromHere.current ? `${chosen.id}@${home?.id ?? ''}:${chosen.placement?.startU ?? ''}` : heldKey.current;
  heldKey.current = focusKey;
  const focus = chosen &&
    focusKey && {
      key: focusKey,
      mounted: Boolean(home),
      angle: THREE.MathUtils.degToRad(home?.rotationDeg ?? 0),
      reach: home ? mmToMeters(chosen.heightU * UNIT_HEIGHT_MM) + 0.45 : 0.9,
      at: home
        ? mmVecToThree([home.positionMm[0], home.positionMm[1] + placementCenterYMm(chosen.placement!.startU, chosen.heightU), home.positionMm[2]]).add(
            new THREE.Vector3(0, 0, (cameraPreset === 'rear' ? -1 : 1) * mmToMeters(home.depthMm / 2)).applyAxisAngle(
              new THREE.Vector3(0, 1, 0),
              THREE.MathUtils.degToRad(home.rotationDeg),
            ),
          )
        : mmVecToThree(externalDeviceWorldPositionMm(runtime.currentPhysical, chosen.id)),
    };

  // Workbench under the unplaced devices; mirrors externalDeviceWorldPositionMm's 3-column grid.
  const externalCount = projection.devices.filter((d) => !d.placement).length;
  const maxRackX = projection.racks.reduce((acc, r) => Math.max(acc, r.positionMm[0] + r.widthMm / 2), 300);
  const bench = externalCount
    ? (() => {
        const cols = Math.min(3, externalCount);
        const rows = Math.ceil(externalCount / 3);
        return {
          x: mmToMeters(maxRackX + 680 + ((cols - 1) * 520) / 2),
          z: mmToMeters(-260 + ((rows - 1) * 520) / 2),
          w: mmToMeters((cols - 1) * 520 + 560),
          d: mmToMeters((rows - 1) * 520 + 480),
        };
      })()
    : null;

  return (
    <div className="r3d-container" data-testid="rack-3d-viewport"
        aria-busy={framed !== full}
        onDragOver={e => {
          if (framed === full && hardwareOver(e)) setSlot(hitRack(e));
        }}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSlot(undefined)}}
        onDrop={e=>{
          setSlot(undefined);
          if (framed !== full) {
            e.preventDefault();
            return;
          }
          const hit = hitRack(e);
          dropHardware(e,hit?{rackId:hit.rack.id,startU:hit.startU,mountFace:hit.mountFace}:undefined);
        }}>
      {slot&&<div className="rack-slot-hint" role="status">{slot.rack.label} · {slot.land?.units??'U'+slot.startU}{slot.land?.error?' · '+explain(slot.land.error,locale==='vi'):slot.land?.swapWith?' ⇄ '+slot.land.swapWith:''}</div>}
      {/* Compact camera & filter bar */}
      <div className="r3d-overlay-bar" role="toolbar" aria-label="3D Camera Controls">
        <button type="button" data-testid="rack-framing" disabled={framed !== full} aria-pressed={full} onClick={()=>setFull(!full)}>{full?(locale==='vi'?'Cận cảnh':'Equipment'):(locale==='vi'?'Toàn tủ':'Full rack')}</button>
        <button type="button" className={cameraPreset === 'front' ? 'active' : ''} onClick={() => setCameraPreset('front')}>
          {t(locale, 'frontView')}
        </button>
        <button type="button" className={cameraPreset === 'rear' ? 'active' : ''} onClick={() => setCameraPreset('rear')}>
          {t(locale, 'rearView')}
        </button>
        <button type="button" className={cameraPreset === 'iso' ? 'active' : ''} onClick={() => setCameraPreset('iso')}>
          {t(locale, 'isoView')}
        </button>
        <details className="rack-filters"><summary>{locale==='vi'?'Hiển thị':'Display'}</summary><div>
        <label className="r3d-toggle">
          <input type="checkbox" checked={hideCables} onChange={(e) => setHideCables(e.target.checked)} />
          {t(locale, 'hideCables')}
        </label>
        <label className="r3d-toggle">
          <input type="checkbox" checked={selectedCablesOnly} onChange={(e) => setSelectedCablesOnly(e.target.checked)} />
          {t(locale, 'selectedCablesOnly')}
        </label>
        <label className="r3d-toggle">
          <input type="checkbox" checked={lowQuality} onChange={(e) => setLowQuality(e.target.checked)} />
          {t(locale, 'lowQuality')}
        </label>
        </div></details>
      </div>

      {/* Hover port telemetry pill (accessible text + LED badge, never color-only) */}
      {hovered && (
        <div className="r3d-hover-tooltip" role="status">
          <strong>
            {hovered.device.hostname} · {hovered.port.nativeName ?? hovered.port.label}
          </strong>
          <span className={`led-pill led-${hovered.port.led}`}>{hovered.port.statusLabel}</span>
          {hovered.port.vlanSummary && <span className="muted">{hovered.port.vlanSummary}</span>}
          {hovered.port.ipSummary && <span className="muted">{hovered.port.ipSummary}</span>}
          {hovered.port.peerSummary && <span className="muted">→ {hovered.port.peerSummary}</span>}
          {!hovered.port.supported && hovered.port.unsupportedReason && <span className="warn-text">{hovered.port.unsupportedReason}</span>}
        </div>
      )}

      <Canvas
        frameloop="demand"
        dpr={lowQuality ? 1 : [1, 1.75]}
        shadows={false}
        camera={{ fov: CAMERA_FOV, near: 0.02, far: 60, position: [0.35, 1.35, 2.85] }}
        gl={{ antialias: !lowQuality, powerPreference: 'high-performance' }}
        onPointerMissed={() => {
          selectCable(undefined);
        }}
        onCreated={(state) => {
          camera.current=state.camera;
          const { gl } = state;
          if (import.meta.env.DEV) Object.assign(gl.domElement, { studioRenderer: state.get });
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
        <color attach="background" args={[theme === 'dark' ? '#06101f' : '#e6ecf3']} />
        <fog attach="fog" args={[theme === 'dark' ? '#06101f' : '#e6ecf3', 7, 22]} />
        <ambientLight intensity={theme === 'dark' ? 0.35 : 0.45} />
        <hemisphereLight
          args={[theme === 'dark' ? '#9fd8ff' : '#ffffff', theme === 'dark' ? '#0b1b34' : '#94a3b8', theme === 'dark' ? 0.55 : 0.7]}
        />
        <directionalLight position={[2.5, 6, 4.5]} intensity={theme === 'dark' ? 1.25 : 1.6} />
        <directionalLight position={[4, 1, 1.5]} intensity={0.95} color="#eaf3ff" />
        <directionalLight position={[-3.5, 3.5, -4]} intensity={0.55} color="#bfe3ff" />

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
          <planeGeometry args={[24, 24]} />
          <meshStandardMaterial map={floorTex} roughness={0.85} metalness={0.05} />
        </mesh>
        {projection.racks.map((rack) => (
          <mesh
            key={`perf-${rack.id}`}
            position={[mmToMeters(rack.positionMm[0]), 0.0006, mmToMeters(rack.positionMm[2] + rack.depthMm / 2) + 0.3]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[0.6, 0.6]} />
            <meshStandardMaterial map={perfFloorTex} roughness={0.8} metalness={0.1} />
          </mesh>
        ))}
        {!lowQuality && (
          <ContactShadows frames={1} key={projection.racks.map(r=>r.id).join()}
            position={[0, 0.0012, 0]}
            scale={16}
            resolution={512}
            far={2.6}
            blur={2.4}
            opacity={theme === 'dark' ? 0.75 : 0.5}
            color="#0b1b34"
          />
        )}

        {/* Lab workbench for PCs, laptops, phones, printers and cameras, sized to what sits on it */}
        {bench && (
          <group position={[bench.x, 0, bench.z]}>
            <mesh position={[0, 0.72, 0]}>
              <boxGeometry args={[bench.w, 0.032, bench.d]} />
              <meshStandardMaterial color={theme === 'dark' ? '#1d3458' : '#d7dde5'} roughness={0.6} metalness={0.1} />
            </mesh>
            {/* Anti-static mat */}
            <mesh position={[0, 0.7375, 0]}>
              <boxGeometry args={[bench.w - 0.1, 0.003, bench.d - 0.1]} />
              <meshStandardMaterial color={theme === 'dark' ? '#0f2442' : '#3b5372'} roughness={0.9} />
            </mesh>
            <mesh position={[0, 0.72, bench.d / 2 + 0.003]}>
              <boxGeometry args={[bench.w, 0.032, 0.006]} />
              <meshStandardMaterial color="#0ea5e9" roughness={0.4} />
            </mesh>
            {[
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ].map(([sx, sz], idx) => (
              <mesh key={`leg-${idx}`} position={[sx! * (bench.w / 2 - 0.05), 0.352, sz! * (bench.d / 2 - 0.05)]}>
                <boxGeometry args={[0.04, 0.704, 0.04]} />
                <meshStandardMaterial color="#5b6675" roughness={0.35} metalness={0.8} />
              </mesh>
            ))}
            {/* Rear modesty panel */}
            <mesh position={[0, 0.45, -bench.d / 2 + 0.05]}>
              <boxGeometry args={[bench.w - 0.12, 0.35, 0.012]} />
              <meshStandardMaterial color="#5b6675" roughness={0.5} metalness={0.5} />
            </mesh>
          </group>
        )}

        {slot&&<group position={mmVecToThree(slot.rack.positionMm)} rotation={[0,THREE.MathUtils.degToRad(slot.rack.rotationDeg),0]}>
          <mesh position={[0,mmToMeters(placementCenterYMm(slot.land?.startU??slot.startU,slot.land?.heightU??1)),(slot.mountFace==='front'?1:-1)*mmToMeters(slot.rack.depthMm/2)]}>
            <boxGeometry args={[.49,.0435*(slot.land?.heightU??1),.006]}/><meshBasicMaterial color={slot.land?.error?'#f43f5e':'#2dd4bf'} transparent opacity={.72}/>
          </mesh>
        </group>}
        {/* 19-inch racks */}
        {projection.racks.map((rack) => (
          <RackCabinetMesh
            key={rack.id}
            rack={rack}
            devices={projection.devices}
            selected={rack.id === selectedRackId}
            onSelect={() => selectRack(rack.id)}
          />
        ))}

        {/* Rack-mounted and workbench devices */}
        {projection.devices.map((device) => (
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
              fromHere.current = true;
              selectDevice(device.id);
            }}
            onOpenCli={() => {
              fromHere.current = true;
              selectDevice(device.id);
              setTerminalOpen(true);
            }}
            onClickPort={(port) => {
              fromHere.current = true;
              emptyHanded.current = !cableTool.active;
              if (cableTool.active && !cableTool.held && !compatiblePortKeys.has(device.id + '::' + port.id)) {
                selectDevice(device.id);
                return;
              }
              clickPortInCableMode({ deviceId: device.id, portId: port.id });
            }}
            onHoldPort={(port) => {
              fromHere.current = true;
              if (emptyHanded.current && !useStudio.getState().cableTool.active && port.supported) holdCable({ deviceId: device.id, portId: port.id });
            }}
            onHoverPort={setHovered}
          />
        ))}

        {/* Physical cables (direct, patch segments, console, power) */}
        {visibleCables.map((cable) => (
          <CableTubeMesh key={cable.id} cable={cable} selected={cable.id === selectedCableId} onSelect={() => selectCable(cable.id)} />
        ))}

        <CameraController
          full={full}
          onFramed={setFramed}
          preset={cameraPreset}
          racks={projection.racks}
          devices={projection.devices}
          selectedRackId={selectedRackId}
          revision={projection.revision}
          focus={focus || undefined}
          slow={software}
        />
      </Canvas>
    </div>
  );
}
