import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as T from 'three';
import type { CableSegment, ProjectedDevice } from '@ccna-sim/contracts';

const steel = '#a6b8c6',
  shadow = '#111922',
  trim = '#455664',
  gold = '#f7c974';
const light = { green: '#55ff86', amber: '#ffb533', gray: '#536879', off: '#263945' };
type Part = [number, number, number, number, number, number, string, number?];

function Batch({ parts, glass = false, lit = false }: { parts: Part[]; glass?: boolean; lit?: boolean }) {
  const ref = useRef<T.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const object = new T.Object3D(),
      color = new T.Color();
    parts.forEach(([x, y, z, w, h, d, c, angle], i) => {
      object.position.set(x, y, z);
      object.scale.set(w, h, d);
      object.rotation.z = angle ?? 0;
      object.updateMatrix();
      mesh.setMatrixAt(i, object.matrix);
      mesh.setColorAt(i, color.set(c));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [parts]);
  if (!parts.length) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, parts.length]} raycast={() => {}}>
      <boxGeometry />
      {lit ? (
        <meshBasicMaterial toneMapped={false} />
      ) : (
        <meshStandardMaterial
          metalness={glass ? 0.12 : 0.46}
          roughness={glass ? 0.18 : 0.42}
          transparent={glass}
          opacity={glass ? 0.42 : 1}
          depthWrite={!glass}
        />
      )}
    </instancedMesh>
  );
}

function hardware(device: ProjectedDevice, cables: CableSegment[]) {
  const shell: Part[] = [],
    glass: Part[] = [],
    lamps: Part[] = [];
  for (const p of device.ports) {
    const [x, y, z] = p.anchorMm;
    const s = p.outwardNormal[2] || 1;
    const box = (dx: number, dy: number, dz: number, w: number, h: number, d: number, c: string, target = shell) =>
      target.push([x + dx, y + dy, z + s * dz, w, h, d, c]);
    const fiber = p.connector === 'sfp',
      power = p.role === 'power',
      con = p.role === 'console';
    const quad = p.cage === 'qsfp28';
    const width = power ? 22 : quad ? 19 : fiber && p.cage ? 13 : 13.8,
      height = power ? 15 : fiber ? 10 : 12;
    const rim = con ? '#77d1f2' : power ? trim : steel;
    const cable = cables.find((c) => c.id === p.cableId);
    const boot = con ? '#77d1f2' : power ? shadow : cable?.media === 'sfp-dac' ? cable.color : fiber ? (cable?.media === 'fiber-sm' ? '#ffd43a' : '#3cdbcf') : (cable?.color ?? trim);
    box(0, 0, 0.6, width, height, 1, shadow);
    for (const side of [-1, 1]) {
      box(side * (width / 2 - 0.4), 0, 2.3, 0.8, height, 4.5, rim);
      box(0, side * (height / 2 - 0.4), 2.3, width, 0.8, 4.5, rim);
    }
    if (power) {
      for (const pin of [-1, 0, 1]) box(pin * 5, pin ? -2 : 2, 2.6, 1.5, 3.5, 3, steel);
      if (cable) {
        box(0, 0, 10, 19, 13, 16, boot);
        box(0, 0, 21, 10, 10, 8, shadow);
      }
    } else if (fiber) {
      for (let i = -2; i <= 2; i++) box(i * 2.3, 4.9, 2.6, 1.2, 0.5, 4, steel);
      if(cable?.media==='sfp-dac'){
        box(0,0,7,13,9,13,steel);
        box(0,0,15,11,8,6,boot);
        for(let i=0;i<4;i++)box(0,0,19+i*2,9-i,8-i,1.7,trim);
      } else if (!p.optic) {
        box(0, 0, 3, 11, 7, 5, shadow);
        box(0, 0, 6, 6, 3, 2, trim);
      } else {
        box(0, 0, 5, 12, 8, 7, steel);
        const bail = p.optic.startsWith('sm') ? '#1585f3' : '#111111';
        for (const side of [-1, 1]) {
          box(side * 2.9, 0, 8.7, 5, 5, 0.9, shadow);
          box(side * 5.8, 0, 10, 0.8, 7, 1, bail);
          if (cable) {
            box(side * 2.85, 0, 13, 4.7, 5, 8, '#d9e3ed');
            box(side * 2.85, 0, 20, 4.4, 4.4, 8, boot);
          }
        }
        box(0, -3.6, 10, 12, 0.9, 1, bail);
      }
    } else {
      box(0, -4.6, 3, 4, 2.8, 4, shadow);
      for (let i = 0; i < 8; i++) box((i - 3.5) * 1.23, 2.8, 2.5, 0.58, 2.5, 2.9, gold);
      if (cable) {
        box(0, 0, 7, 11.6, 8, 11, '#d0efff', glass);
        box(0, -4.5, 10, 4, 1.4, 9, '#d0efff');
        box(0, 0, 16, 10, 8, 8, boot);
        for (let i = 0; i < 3; i++) box(0, 0, 20 + i * 1.6, 9 - i, 7, 1, boot);
      }
    }
    if (p.role === 'network' || p.role === 'passive') {
      box(-4.7, height / 2 + 0.55, 4.5, 2, 0.95, 0.8, light[p.led], lamps);
      box(4.7, height / 2 + 0.55, 4.5, 2, 0.95, 0.8, p.operUp ? light.green : light.off, lamps);
    }
  }
  const z = device.depthMm / 2;
  if (device.placement && ['switch', 'router', 'firewall', 'server'].includes(device.category)) {
    for (const side of [-1, 1]) shell.push([0, side * 19, z + 1, 464, 1.3, 2, trim]);
    for (let i = 0; i < 3; i++) {
      const x = -76 + i * 52;
      shell.push([x, 0, -z - 1, 40, 37, 2, shadow]);
      for (let j = 0; j < 10; j++) shell.push([x, 0, -z - 2.2, 32, 1, 0.7, trim, (j * Math.PI) / 10]);
      shell.push([x, 0, -z - 3, 9, 9, 2, steel]);
    }
    for (const p of device.ports.filter((p) => p.connector === 'iec-c14')) {
      const x = p.anchorMm[0] - 21;
      shell.push([x, 0, -z - 7, 2, 27, 3, steel]);
      for (const s of [-1, 1]) shell.push([x, s * 13, -z - 4, 2, 2, 8, steel]);
    }
    if (device.category === 'server') {
      for (let i = 0; i < 8; i++) {
        const x = -170 + (i % 4) * 90,
          y = i < 4 ? 12 : -12;
        shell.push([x, y, z + 2, 86, 21, 4, shadow], [x, y, z + 5, 76, 12, 3, trim], [x + 25, y, z + 7, 14, 8, 2, steel]);
        for (let j = 0; j < 8; j++) shell.push([x - 32 + j * 5, y, z + 7, 2, 8, 2, shadow]);
      }
    } else if (device.category === 'firewall') {
      // A brick pattern on the left, a fan grille and a lock-shaped status window.
      for (let row = 0; row < 3; row++)
        for (let k = 0; k < 3; k++) shell.push([-205 + k * 17 + (row % 2) * 8, 10 - row * 10, z + 1.5, 15, 8, 2, row === 1 ? trim : '#b4413b']);
      shell.push([198, 0, z + 1.5, 16, 22, 2, shadow], [198, 0, z + 2.6, 10, 10, 1, trim]);
    } else if (device.category === 'router') {
      shell.push([24, 0, z + 1, 88, 26, 2, trim], [24, 0, z + 2, 80, 21, 1, shadow], [165, 0, z + 2, 11, 11, 3, trim]);
    } else {
      for (let i = 0; i < 8; i++) shell.push([202 + i * 3, 0, z + 1, 1.6, 20, 1, shadow]);
      shell.push([-209, -4, z + 1, 12, 5, 2, shadow], [-209, -4, z + 2, 8, 1, 1, steel]);
    }
  }
  return { shell, glass, lamps };
}

export function Hardware({ device, cables, low }: { device: ProjectedDevice; cables: CableSegment[]; low: boolean }) {
  const parts = useMemo(() => hardware(device, cables), [device, cables]);
  const group = useRef<T.Group>(null);
  const point = useMemo(() => new T.Vector3(), []);
  useFrame(({ camera }) => {
    if (!group.current) return;
    group.current.visible = !low && group.current.getWorldPosition(point).distanceTo(camera.position) < 1.5;
  });
  return (
    <group scale={0.001}>
      <Batch parts={parts.lamps} lit />
      {!low && (
        <group ref={group}>
          <Batch parts={parts.shell} />
          <Batch parts={parts.glass} glass />
        </group>
      )}
    </group>
  );
}

export function Tag({ text, position, height = 0.032, fixed=false, screen=false }: { fixed?:boolean; /** Keeps its size on the screen; `height` is then a share of the view at 1 m. */ screen?:boolean; text: string; position: [number, number, number]; height?: number }) {
  const map = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(1024, 32 + text.length * 29);
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#122238';
    ctx.fillRect(0, 0, canvas.width, 64);
    ctx.font = 'bold 42px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e6f4ff';
    ctx.textAlign='center';
    ctx.fillText(text, canvas.width/2, 34, canvas.width - 26);
    const t = new T.CanvasTexture(canvas);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }, [text]);
  useLayoutEffect(() => () => map.dispose(), [map]);
  if(fixed)return <mesh position={position} raycast={()=>{}}>
    <planeGeometry args={[(height*map.image.width)/64,height]}/>
    <meshBasicMaterial map={map} toneMapped={false}/>
  </mesh>;
  return (
    <sprite position={position} scale={[(height * map.image.width) / 64, height, 1]} raycast={() => {}}>
      <spriteMaterial map={map} toneMapped={false} sizeAttenuation={!screen} />
    </sprite>
  );
}
