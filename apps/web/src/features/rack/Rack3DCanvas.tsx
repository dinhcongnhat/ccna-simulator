import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CableSegment,
  PortLedState,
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
  getCompatibleFreePorts,
  mmToMeters,
  placementCenterYMm,
  rackTotalHeightMm,
} from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';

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

const LED_HEX: Record<PortLedState, string> = {
  green: '#16a34a',
  amber: '#d97706',
  off: '#334155',
  gray: '#64748b',
};

function mmVecToThree([x, y, z]: Vec3Mm): THREE.Vector3 {
  return new THREE.Vector3(mmToMeters(x), mmToMeters(y), mmToMeters(z));
}

/** Handles camera preset transitions and explicit demand-mode invalidation when projection changes. */
function CameraController({
  preset,
  racks,
  selectedRackId,
  revision,
}: {
  preset: 'front' | 'rear' | 'iso';
  racks: Rack[];
  selectedRackId?: string;
  revision: number;
}) {
  const { camera, invalidate } = useThree();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const controlsRef = useRef<any>(null);

  useEffect(() => {
    invalidate();
  }, [revision, invalidate]);

  useEffect(() => {
    const rack = racks.find((r) => r.id === selectedRackId) ?? racks[0];
    const cx = rack ? mmToMeters(rack.positionMm[0]) + 0.22 : 0.2;
    const cy = rack ? mmToMeters(rackTotalHeightMm(rack.units) * 0.62) : 1.25;
    const cz = rack ? mmToMeters(rack.positionMm[2]) : 0;

    if (preset === 'front') {
      camera.position.set(cx + 0.15, cy + 0.12, cz + 2.85);
    } else if (preset === 'rear') {
      camera.position.set(cx - 0.15, cy + 0.12, cz - 2.85);
    } else {
      camera.position.set(cx + 2.1, cy + 0.55, cz + 2.45);
    }
    if (controlsRef.current) {
      controlsRef.current.target.set(cx, cy, cz);
      controlsRef.current.update();
    } else {
      camera.lookAt(cx, cy, cz);
    }
    invalidate();
  }, [preset, racks, selectedRackId, camera, invalidate]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={0.45}
      maxDistance={12}
      maxPolarAngle={Math.PI * 0.495}
      onChange={() => invalidate()}
    />
  );
}

/** Renders one 19-inch rack cabinet frame with bottom-up U numbering ticks and rails. */
function RackCabinetMesh({
  rack,
  selected,
  onSelect,
}: {
  rack: Rack;
  selected: boolean;
  onSelect: () => void;
}) {
  const w = mmToMeters(rack.widthMm);
  const d = mmToMeters(rack.depthMm);
  const h = mmToMeters(rackTotalHeightMm(rack.units));
  const post = 0.028;
  const baseH = mmToMeters(RACK_BASE_HEIGHT_MM);
  const topH = 0.05;
  const rx = mmToMeters(rack.positionMm[0]);
  const ry = mmToMeters(rack.positionMm[1]);
  const rz = mmToMeters(rack.positionMm[2]);
  const rotY = (rack.rotationDeg * Math.PI) / 180;

  const uTicks = useMemo(() => {
    const out: { u: number; y: number }[] = [];
    for (let u = 1; u <= rack.units; u++) {
      if (u === 1 || u === rack.units || u % 4 === 0) {
        out.push({ u, y: mmToMeters(placementCenterYMm(u, 1)) });
      }
    }
    return out;
  }, [rack.units]);

  const frameColor = selected ? '#2563eb' : '#1e293b';

  return (
    <group position={[rx, ry, rz]} rotation={[0, rotY, 0]}>
      {/* Base plinth */}
      <mesh
        position={[0, baseH / 2, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <boxGeometry args={[w, baseH, d]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} metalness={0.3} />
      </mesh>

      {/* Top cap */}
      <mesh position={[0, h - topH / 2, 0]}>
        <boxGeometry args={[w, topH, d]} />
        <meshStandardMaterial color={frameColor} roughness={0.65} metalness={0.35} />
      </mesh>

      {/* Four vertical corner posts */}
      {[
        [-w / 2 + post / 2, -d / 2 + post / 2],
        [w / 2 - post / 2, -d / 2 + post / 2],
        [-w / 2 + post / 2, d / 2 - post / 2],
        [w / 2 - post / 2, d / 2 - post / 2],
      ].map(([px, pz], idx) => (
        <mesh key={idx} position={[px!, h / 2, pz!]}>
          <boxGeometry args={[post, h, post]} />
          <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.45} />
        </mesh>
      ))}

      {/* Inner 19-inch mounting rails */}
      {[-0.2413, 0.2413].map((railX, i) => (
        <mesh key={i} position={[railX, baseH + mmToMeters(rack.units * UNIT_HEIGHT_MM) / 2, d / 2 - mmToMeters(RAIL_FRONT_INSET_MM)]}>
          <boxGeometry args={[0.014, mmToMeters(rack.units * UNIT_HEIGHT_MM), 0.016]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.4} metalness={0.6} />
        </mesh>
      ))}

      {/* Subtle translucent side panels for closed cabinets (never blocking front/rear port access!) */}
      {rack.frameType === 'closed-cabinet' && (
        <>
          <mesh position={[-w / 2 + 0.004, h / 2, 0]}>
            <boxGeometry args={[0.006, h - baseH - topH, d - 0.04]} />
            <meshStandardMaterial color="#1e293b" transparent opacity={0.22} roughness={0.8} />
          </mesh>
          <mesh position={[w / 2 - 0.004, h / 2, 0]}>
            <boxGeometry args={[0.006, h - baseH - topH, d - 0.04]} />
            <meshStandardMaterial color="#1e293b" transparent opacity={0.22} roughness={0.8} />
          </mesh>
        </>
      )}

      {/* Rack header label */}
      <Html position={[0, h + 0.06, d / 2]} center distanceFactor={4} zIndexRange={[1, 6]} style={{ pointerEvents: 'none' }}>
        <div className={`r3d-rack-tag${selected ? ' selected' : ''}`}>
          {rack.label} · {rack.units}U
        </div>
      </Html>

      {/* Bottom-up U rail labels */}
      {uTicks.map((tick) => (
        <Html
          key={tick.u}
          position={[-w / 2 - 0.03, tick.y, d / 2 - 0.03]}
          center
          distanceFactor={3.5}
          zIndexRange={[1, 6]}
          style={{ pointerEvents: 'none' }}
        >
          <span className="r3d-u-tick">U{tick.u}</span>
        </Html>
      ))}
    </group>
  );
}

/** Renders one physical device chassis (rack-mounted OR workbench external) with clickable ports & live LEDs. */
function DeviceChassisMesh({
  device,
  projection,
  selected,
  selectedPortRef,
  cableSource,
  compatiblePortKeys,
  onSelectDevice,
  onOpenCli,
  onClickPort,
  onHoverPort,
}: {
  device: ProjectedDevice;
  projection: SessionProjection;
  selected: boolean;
  selectedPortRef?: PortRef;
  cableSource?: PortRef;
  compatiblePortKeys: Set<string>;
  onSelectDevice: () => void;
  onOpenCli: () => void;
  onClickPort: (port: ProjectedPort) => void;
  onHoverPort: (info: { device: ProjectedDevice; port: ProjectedPort } | null) => void;
}) {
  const placement = device.placement;
  const rack = placement ? projection.racks.find((r) => r.id === placement.rackId) : undefined;

  const { position, rotationY } = useMemo(() => {
    if (placement && rack) {
      const centerY = placementCenterYMm(placement.startU, placement.heightU);
      const frontRailZ = rack.depthMm / 2 - RAIL_FRONT_INSET_MM;
      const rearRailZ = -rack.depthMm / 2 + RAIL_FRONT_INSET_MM;
      const localZ =
        placement.mountFace === 'front'
          ? frontRailZ - device.depthMm / 2
          : rearRailZ + device.depthMm / 2;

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

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Main metallic chassis */}
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelectDevice();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onOpenCli();
        }}
      >
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial
          color={device.powered ? device.chassisColor : '#1e293b'}
          roughness={0.55}
          metalness={0.4}
          emissive={selected ? '#1d4ed8' : '#000000'}
          emissiveIntensity={selected ? 0.25 : 0}
        />
      </mesh>

      {/* Accent front bezel bar */}
      <mesh position={[0, h / 2 - 0.003, d / 2 + 0.001]}>
        <boxGeometry args={[w - 0.02, 0.004, 0.002]} />
        <meshStandardMaterial color={device.powered ? device.accentColor : '#475569'} roughness={0.4} />
      </mesh>

      {/* Device power status LED on left bezel */}
      <mesh position={[-w / 2 + 0.018, 0, d / 2 + 0.003]}>
        <sphereGeometry args={[0.004, 8, 8]} />
        <meshStandardMaterial
          color={device.powered ? '#16a34a' : '#475569'}
          emissive={device.powered ? '#16a34a' : '#000000'}
          emissiveIntensity={device.powered ? 0.9 : 0}
        />
      </mesh>

      {/* Hostname badge on selected or external devices (keeps labels uncluttered) */}
      {(selected || !placement) && (
        <Html position={[-w / 2 + 0.075, h / 2 + 0.018, d / 2 + 0.01]} center distanceFactor={3.2} zIndexRange={[1, 6]} style={{ pointerEvents: 'none' }}>
          <div className={`r3d-dev-tag${selected ? ' selected' : ''}${!device.powered ? ' off' : ''}`}>
            {device.hostname}
            {placement ? ` · U${placement.startU}` : ' · Bench'}
          </div>
        </Html>
      )}

      {/* Interactive physical ports + real engine-derived LEDs */}
      {device.ports.map((port) => {
        const px = mmToMeters(port.anchorMm[0]);
        const py = mmToMeters(port.anchorMm[1]);
        const pz = mmToMeters(port.anchorMm[2]);
        const nz = port.outwardNormal[2] || 1;
        const isSource = cableSource?.deviceId === device.id && cableSource?.portId === port.id;
        const isSelectedPort = selectedPortRef?.deviceId === device.id && selectedPortRef?.portId === port.id;
        const isCandidate = compatiblePortKeys.has(`${device.id}::${port.id}`);

        const portW = port.role === 'power' ? 0.022 : 0.014;
        const portH = port.role === 'power' ? 0.015 : 0.012;
        const portColor = !port.supported
          ? '#64748b'
          : isSource
            ? '#f59e0b'
            : isCandidate
              ? '#22c55e'
              : isSelectedPort
                ? '#3b82f6'
                : port.role === 'console'
                  ? '#0284c7'
                  : port.role === 'power'
                    ? '#0f172a'
                    : '#111827';

        return (
          <group key={port.id} position={[px, py, pz + nz * 0.004]}>
            {/* Port socket body with slightly generous hitbox for accurate picking */}
            <mesh
              onClick={(e) => {
                e.stopPropagation();
                onClickPort(port);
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
              <boxGeometry args={[portW, portH, 0.01]} />
              <meshStandardMaterial
                color={portColor}
                roughness={0.4}
                emissive={isCandidate ? '#16a34a' : isSource ? '#d97706' : '#000000'}
                emissiveIntensity={isCandidate || isSource ? 0.8 : 0}
              />
            </mesh>

            {/* Real LED derived from engine/physical state */}
            <mesh position={[0, portH / 2 + 0.0045, nz * 0.002]}>
              <sphereGeometry args={[0.0028, 6, 6]} />
              <meshStandardMaterial
                color={LED_HEX[port.led]}
                emissive={port.led === 'green' || port.led === 'amber' ? LED_HEX[port.led] : '#000000'}
                emissiveIntensity={port.led === 'green' || port.led === 'amber' ? 1.1 : 0}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Renders a 3D Catmull-Rom cable tube with end connector plugs along planned rack/tray waypoints. */
function CableTubeMesh({
  cable,
  selected,
  onSelect,
}: {
  cable: CableSegment;
  selected: boolean;
  onSelect: () => void;
}) {
  const { geometry, startPos, endPos } = useMemo(() => {
    const pts = cable.routeWaypoints.map(mmVecToThree);
    if (pts.length < 2) return { geometry: null, startPos: null, endPos: null };
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
    const radius = cable.media === 'power' ? 0.0055 : selected ? 0.0048 : 0.0034;
    const geom = new THREE.TubeGeometry(curve, 24, radius, 6, false);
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
      {/* Connector boots at A and B */}
      <mesh position={startPos}>
        <boxGeometry args={[0.011, 0.01, 0.014]} />
        <meshStandardMaterial color={selected ? '#f59e0b' : '#cbd5e1'} />
      </mesh>
      <mesh position={endPos}>
        <boxGeometry args={[0.011, 0.01, 0.014]} />
        <meshStandardMaterial color={selected ? '#f59e0b' : '#cbd5e1'} />
      </mesh>
    </group>
  );
}

/** Lazy-loaded 3D Data Center Rack viewport with demand rendering, WebGL fallback, and real physical cabling. */
export default function Rack3DCanvas() {
  const locale = useUiPrefs((s) => s.locale);
  const {
    runtime,
    projection,
    selectedDeviceId,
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
  } = useStudio();

  const [hovered, setHovered] = useState<{ device: ProjectedDevice; port: ProjectedPort } | null>(null);
  const webglAvailable = useMemo(() => detectWebGL(), []);

  const compatiblePortKeys = useMemo(() => {
    if (!cableTool.active || !cableTool.source) return new Set<string>();
    const list = getCompatibleFreePorts(runtime.currentPhysical, cableTool.source, cableTool.media);
    return new Set(list.map((p) => `${p.deviceId}::${p.portId}`));
  }, [cableTool, runtime, projection.revision]);

  const visibleCables = useMemo(() => {
    if (hideCables) return [];
    if (selectedCablesOnly) {
      if (selectedCableId) return projection.cables.filter((c) => c.id === selectedCableId);
      if (selectedDeviceId) {
        return projection.cables.filter(
          (c) => c.a.deviceId === selectedDeviceId || c.b.deviceId === selectedDeviceId,
        );
      }
      return [];
    }
    return projection.cables;
  }, [hideCables, selectedCablesOnly, selectedCableId, selectedDeviceId, projection.cables]);

  if (!webglAvailable || webglLost) {
    return (
      <div className="r3d-fallback" role="alert" data-testid="webgl-fallback">
        <h3>{t(locale, 'webglFallbackTitle')}</h3>
        <p>{t(locale, 'webglFallbackDesc')}</p>
        <button type="button" className="btn-primary" onClick={() => setViewMode('rack-2d')}>
          {t(locale, 'switchToRack2d')}
        </button>
      </div>
    );
  }

  // External workbench table width based on unplaced devices
  const hasExternalDevices = projection.devices.some((d) => !d.placement);
  const maxRackX = projection.racks.reduce((acc, r) => Math.max(acc, r.positionMm[0] + r.widthMm / 2), 300);

  return (
    <div className="r3d-container" data-testid="rack-3d-viewport">
      {/* Compact camera & filter bar */}
      <div className="r3d-overlay-bar" role="toolbar" aria-label="3D Camera Controls">
        <button
          type="button"
          className={cameraPreset === 'front' ? 'active' : ''}
          onClick={() => setCameraPreset('front')}
        >
          {t(locale, 'frontView')}
        </button>
        <button
          type="button"
          className={cameraPreset === 'rear' ? 'active' : ''}
          onClick={() => setCameraPreset('rear')}
        >
          {t(locale, 'rearView')}
        </button>
        <button
          type="button"
          className={cameraPreset === 'iso' ? 'active' : ''}
          onClick={() => setCameraPreset('iso')}
        >
          {t(locale, 'isoView')}
        </button>
        <label className="r3d-toggle">
          <input type="checkbox" checked={hideCables} onChange={(e) => setHideCables(e.target.checked)} />
          {t(locale, 'hideCables')}
        </label>
        <label className="r3d-toggle">
          <input
            type="checkbox"
            checked={selectedCablesOnly}
            onChange={(e) => setSelectedCablesOnly(e.target.checked)}
          />
          {t(locale, 'selectedCablesOnly')}
        </label>
        <label className="r3d-toggle">
          <input type="checkbox" checked={lowQuality} onChange={(e) => setLowQuality(e.target.checked)} />
          {t(locale, 'lowQuality')}
        </label>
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
          {!hovered.port.supported && hovered.port.unsupportedReason && (
            <span className="warn-text">{hovered.port.unsupportedReason}</span>
          )}
        </div>
      )}

      <Canvas
        frameloop="demand"
        dpr={lowQuality ? 1 : [1, 1.75]}
        shadows={false}
        camera={{ fov: 46, near: 0.05, far: 40, position: [0.35, 1.35, 2.85] }}
        gl={{ antialias: !lowQuality, powerPreference: 'high-performance' }}
        onPointerMissed={() => {
          selectCable(undefined);
        }}
        onCreated={({ gl }) => {
          const dom = gl.domElement;
          const onLost = (e: Event) => {
            e.preventDefault();
            setWebglLost(true);
          };
          dom.addEventListener('webglcontextlost', onLost, false);
        }}
      >
        <color attach="background" args={['#eef2f6']} />
        <ambientLight intensity={0.85} />
        <directionalLight position={[4, 6, 5]} intensity={0.9} />
        <directionalLight position={[-4, 4, -5]} intensity={0.55} />

        {/* Data center raised floor grid */}
        <gridHelper args={[14, 28, '#cbd5e1', '#e2e8f0']} position={[0, 0, 0]} />

        {/* Workbench surface for external desktop PCs/Laptops/APs */}
        {hasExternalDevices && (
          <mesh position={[mmToMeters(maxRackX + 980), 0.72, 0]}>
            <boxGeometry args={[1.35, 0.04, 1.4]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.75} />
          </mesh>
        )}

        {/* 19-inch racks */}
        {projection.racks.map((rack) => (
          <RackCabinetMesh
            key={rack.id}
            rack={rack}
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
            selected={device.id === selectedDeviceId}
            selectedPortRef={selectedPortRef}
            cableSource={cableTool.active ? cableTool.source : undefined}
            compatiblePortKeys={compatiblePortKeys}
            onSelectDevice={() => selectDevice(device.id)}
            onOpenCli={() => {
              selectDevice(device.id);
              setTerminalOpen(true);
            }}
            onClickPort={(port) => clickPortInCableMode({ deviceId: device.id, portId: port.id })}
            onHoverPort={setHovered}
          />
        ))}

        {/* Physical cables (direct, patch segments, console, power) */}
        {visibleCables.map((cable) => (
          <CableTubeMesh
            key={cable.id}
            cable={cable}
            selected={cable.id === selectedCableId}
            onSelect={() => selectCable(cable.id)}
          />
        ))}

        <CameraController
          preset={cameraPreset}
          racks={projection.racks}
          selectedRackId={selectedRackId}
          revision={projection.revision}
        />
      </Canvas>
    </div>
  );
}
