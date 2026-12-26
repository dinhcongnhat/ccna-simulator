import * as THREE from 'three';
import type { PhysicalTopology, ProjectedDevice, Rack, SessionProjection } from '@ccna-sim/contracts';
import { BENCH, POLE, RACK_SIGN_MM, UNIT_HEIGHT_MM, benchLayout, externalDeviceWorldPositionMm, mmToMeters as m, placementCenterYMm, rackTotalHeightMm, type BenchLayout } from '@ccna-sim/lab-domain';
import type { RoomView } from '../RoomBar';
import type { Shot } from '../RoomCamera';
import { yawOf } from './scene';
import { deskSpan } from './desk';
import { poleSpan, polePlace } from './pole';

/** What of the room is on screen, and where the camera goes to see a rack, a device or the desk. */

export interface Room {
  /** The rack looked at. */
  active?: Rack;
  /** Direction from there to the viewer, as an angle around the vertical axis. */
  yaw: number;
  toEye: THREE.Vector3;
  /** Racks in the picture. One that stands between the viewer and the row looked at is left out. */
  racks: Rack[];
  layout: BenchLayout;
  hasDesk: boolean;
  deskShown: boolean;
  /** There are cameras, and nothing stands between them and the viewer. */
  polesShown: boolean;
  /** The front of what stands in the row looked at. */
  box: THREE.Box3;
}
type Spot = Omit<Shot, 'key'>;

/** Rows farther apart than this are not looked at together. */
const ROW_MM = 300;
const wide = (r: Rack) => m(r.widthMm / 2);
/** With the sign on the roof. */
const highOf = (r: Rack) => m(rackTotalHeightMm(r.units) + RACK_SIGN_MM);
const point = (mm: readonly [number, number, number]) => new THREE.Vector3(m(mm[0]), m(mm[1]), m(mm[2]));

export function planRoom(projection: SessionProjection, state: PhysicalTopology, selectedRackId: string | undefined, face: 'front' | 'rear'): Room {
  const active = projection.racks.find((r) => r.id === selectedRackId) ?? projection.racks[0];
  const yaw = (active ? yawOf(active) : 0) + (face === 'rear' ? Math.PI : 0);
  const toEye = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const inTheWay = (z: number) => Boolean(active) && (z - active!.positionMm[2]) * toEye.z > ROW_MM;
  const racks = projection.racks.filter((r) => !inTheWay(r.positionMm[2]));
  const layout = benchLayout(state);
  const deskZ = projection.racks[0]?.positionMm[2] ?? 0;
  // Without a rack the desk is where everything goes, so it stands there from the start.
  const hasDesk = layout.slots.size > 0 || !projection.racks.length;
  const room: Room = { active, yaw, toEye, racks, layout, hasDesk, deskShown: hasDesk && !inTheWay(deskZ), polesShown: layout.poles.size > 0 && !inTheWay(deskZ), box: new THREE.Box3() };

  for (const r of racks) {
    if (!active || Math.abs(r.positionMm[2] - active.positionMm[2]) >= ROW_MM) continue;
    const at = faceOf(room, r);
    room.box.expandByPoint(new THREE.Vector3(at.x - wide(r), 0, at.z));
    room.box.expandByPoint(new THREE.Vector3(at.x + wide(r), highOf(r), at.z));
  }
  if (room.deskShown && (room.box.isEmpty() || Math.abs((active?.positionMm[2] ?? deskZ) - deskZ) < ROW_MM)) {
    const desk = deskSpan(layout);
    room.box.expandByPoint(new THREE.Vector3(desk.left, 0, desk.front));
    room.box.expandByPoint(new THREE.Vector3(desk.right, deskTop(layout), desk.front));
  }
  const poles = room.polesShown && Math.abs((active?.positionMm[2] ?? deskZ) - deskZ) < ROW_MM ? poleSpan(layout) : undefined;
  if (poles) {
    // It stands nearer to the viewer than the row, so it takes more of the picture than its size.
    const z = room.box.isEmpty() ? poles.front : toEye.z > 0 ? room.box.max.z : room.box.min.z;
    const grow = 1 + Math.max(0, ((poles.front + poles.back) / 2 - z) * toEye.z) / 3.4;
    const [middle, high] = [m(POLE.heightMm) / 2, m(POLE.heightMm) + 0.1];
    room.box.expandByPoint(new THREE.Vector3(poles.left, middle * (1 - grow), z));
    room.box.expandByPoint(new THREE.Vector3(poles.right + 0.12, middle + (high - middle) * grow, z));
  }
  if (room.box.isEmpty()) room.box.set(new THREE.Vector3(-1, 0, -0.5), new THREE.Vector3(1, 2, 0.5));
  return room;
}

const deskTop = (layout: BenchLayout) => m(BENCH.surfaceMm + layout.tiers * BENCH.tierMm);
/** The middle of the floor in front of a rack. */
const faceOf = (room: Room, r: Rack) => point(r.positionMm).addScaledVector(room.toEye, m(r.depthMm / 2));

/** The front of a device: where it is and how much of the view it wants. */
export function spotOf(room: Room, projection: SessionProjection, state: PhysicalTopology, device: ProjectedDevice): Spot | undefined {
  const home = projection.racks.find((r) => r.id === device.placement?.rackId);
  if (home) {
    const center = faceOf(room, home);
    center.y += m(placementCenterYMm(device.placement!.startU, device.heightU));
    return { center, width: 0.72, height: Math.max(0.22, m(device.heightU * UNIT_HEIGHT_MM) * 1.6), yaw: room.yaw };
  }
  if (!device.engineKind && !device.rackMountable) return undefined;
  const at = point(externalDeviceWorldPositionMm(state, device.id));
  if (device.aim) return { center: at.add(new THREE.Vector3(-0.055, 0, 0)).addScaledVector(room.toEye, 0.1), width: 0.62, height: 0.46, yaw: room.yaw };
  at.y += device.rackMountable ? 0.03 : 0.16;
  return { center: at.addScaledVector(room.toEye, 0.15), width: 0.72, height: device.rackMountable ? 0.3 : 0.52, yaw: room.yaw };
}

export function shotOf(room: Room, projection: SessionProjection, state: PhysicalTopology, view: RoomView, face: 'front' | 'rear'): Spot {
  const { active, yaw, layout } = room;
  if (view.kind === 'device' || view.kind === 'screen') {
    const device = projection.devices.find((d) => d.id === view.id);
    const spot = device && spotOf(room, projection, state, device);
    if (spot) return view.kind === 'screen' && !device.rackMountable ? { ...spot, width: 0.34, height: 0.24 } : spot;
  }
  if (view.kind === 'bench' && room.hasDesk) {
    const { left, right, back, front } = deskSpan(layout);
    const [top, bottom] = [deskTop(layout), 0.6];
    return { center: new THREE.Vector3((left + right) / 2, (top + bottom) / 2, face === 'rear' ? back : front), width: right - left + 0.1, height: top - bottom, yaw };
  }
  const poles = view.kind === 'poles' && room.polesShown ? poleSpan(layout) : undefined;
  if (poles) {
    const lowest = polePlace(layout, Math.min(layout.poles.size, POLE.perPole) - 1)[1];
    const [top, bottom] = [m(POLE.heightMm) + 0.12, Math.min(1.1, lowest - 0.3)];
    return { center: new THREE.Vector3((poles.left + poles.right) / 2 - 0.05, (top + bottom) / 2, (poles.back + poles.front) / 2), width: poles.right - poles.left + 0.7, height: top - bottom, yaw };
  }
  if ((view.kind === 'rack' || view.kind === 'cabinet') && active) {
    const mounted = projection.devices.filter((d) => d.placement?.rackId === active.id).map((d) => d.placement!);
    // What is fitted from the side looked at; a power strip at the back does not count from the front.
    const facing = mounted.filter((p) => p.mountFace === face);
    const inside = facing.length ? facing : mounted;
    const whole = view.kind === 'cabinet' || !inside.length;
    const center = faceOf(room, active);
    const width = m(active.widthMm) + 0.2;
    if (whole) return { center: center.setY(highOf(active) / 2), width, height: highOf(active), yaw };
    // Around the equipment, with a few free units above and below to put more in.
    const lo = Math.max(1, Math.min(...inside.map((p) => p.startU)) - 2);
    const hi = Math.min(active.units, Math.max(...inside.map((p) => p.startU + p.heightU - 1)) + 2);
    return { center: center.setY(center.y + m(placementCenterYMm(lo, hi - lo + 1))), width, height: m((hi - lo + 1) * UNIT_HEIGHT_MM), yaw };
  }
  const size = room.box.getSize(new THREE.Vector3());
  return { center: room.box.getCenter(new THREE.Vector3()), width: size.x + 0.3, height: size.y, yaw };
}

export interface Span {
  left: number;
  right: number;
  back: number;
  front: number;
}
/** Left, right, back and front of what stands in the room, rounded, so it seldom changes. */
export function areaOf(racks: SessionProjection['racks'], ...more: (Span | undefined)[]): [number, number, number, number] {
  const spots = [...racks.map((r) => ({ left: m(r.positionMm[0] - r.widthMm / 2), right: m(r.positionMm[0] + r.widthMm / 2), back: m(r.positionMm[2] - r.depthMm / 2), front: m(r.positionMm[2] + r.depthMm / 2) })), ...more.filter((s) => s !== undefined)];
  if (!spots.length) return [-1, 1, -0.5, 0.5];
  const round = (v: number) => Math.round(v * 100) / 100;
  return [round(Math.min(...spots.map((s) => s.left))), round(Math.max(...spots.map((s) => s.right))), round(Math.min(...spots.map((s) => s.back))), round(Math.max(...spots.map((s) => s.front)))];
}
