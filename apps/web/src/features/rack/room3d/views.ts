import * as THREE from 'three';
import type { PhysicalTopology, ProjectedDevice, Rack, SessionProjection } from '@ccna-sim/contracts';
import { POLE, RACK_SIGN_MM, UNIT_HEIGHT_MM, benchLayout, externalDeviceWorldPositionMm, mmToMeters as m, placementCenterYMm, rackTotalHeightMm, type BenchLayout, type Desk, type Pole } from '@ccna-sim/lab-domain';
import type { RoomView } from '../RoomBar';
import type { Shot } from '../RoomCamera';
import { yawOf } from './scene';
import { deskSpan, deskTop } from './desk';
import { wallScreens, type Walls } from './lab';
import { polePlace, poleSpan } from './pole';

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
  /** Desks and poles in the picture: all but those that stand with a row that is left out. */
  desks: Desk[];
  posts: Pole[];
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
  const gone = projection.racks.filter((r) => inTheWay(r.positionMm[2]));
  const shown = (s: { zMm: number }) => !gone.some((r) => (s.zMm - r.positionMm[2]) * toEye.z > -ROW_MM);
  const layout = benchLayout(state);
  const room: Room = { active, yaw, toEye, racks, layout, desks: layout.desks.filter(shown), posts: layout.posts.filter(shown), box: new THREE.Box3() };

  for (const r of racks) {
    if (!active || Math.abs(r.positionMm[2] - active.positionMm[2]) >= ROW_MM) continue;
    const at = faceOf(room, r);
    room.box.expandByPoint(new THREE.Vector3(at.x - wide(r), 0, at.z));
    room.box.expandByPoint(new THREE.Vector3(at.x + wide(r), highOf(r), at.z));
  }
  // With several rows only what stands near the row looked at counts.
  const rows = projection.racks.some((r) => Math.abs(r.positionMm[2] - projection.racks[0]!.positionMm[2]) >= ROW_MM);
  const near = (z: number) => !rows || Math.abs(z - active!.positionMm[2]) < 1500;
  const stands = [
    ...room.desks.filter((d) => near(d.zMm)).map((d) => ({ ...deskSpan(d), low: 0, top: deskTop(d) })),
    ...room.posts.filter((p) => near(p.zMm)).map((p) => ({ ...poleSpan(p), low: 0, top: m(POLE.heightMm) + 0.1 })),
  ];
  if (!stands.length && room.box.isEmpty()) room.box.set(new THREE.Vector3(-1, 0, -0.5), new THREE.Vector3(1, 2, 0.5));
  const faceZ = (s: Span) => (toEye.z > 0 ? s.front : s.back);
  const first = stands.length ? (toEye.z > 0 ? Math.max : Math.min)(...room.desks.map((d) => faceZ(deskSpan(d))), ...(room.desks.length ? [] : stands.map(faceZ))) : 0;
  const z = room.box.isEmpty() ? first : toEye.z > 0 ? room.box.max.z : room.box.min.z;
  // What stands nearer to the viewer than the row takes more of the picture than its size, what stands behind it less.
  const [left, right] = [Math.min(...stands.map((s) => s.left), room.box.min.x), Math.max(...stands.map((s) => s.right), room.box.max.x)];
  const [middle, away] = [(left + right) / 2, Math.max(3.4, ((right - left) / 2 / 0.364 / 2) * 1.05)];
  for (const s of stands) {
    const grow = away / Math.max(away * 0.3, away - (faceZ(s) - z) * toEye.z);
    for (const [x, y] of [[s.left, s.low], [s.right, s.top]] as const) room.box.expandByPoint(new THREE.Vector3(middle + (x - middle) * grow, 1 + (y - 1) * grow, z));
  }
  if (room.box.isEmpty()) room.box.set(new THREE.Vector3(-1, 0, -0.5), new THREE.Vector3(1, 2, 0.5));
  return room;
}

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

/** Beside a desk or a pole, for its card: its middle, and how far it reaches to the side. */
export function standSpot(room: Room, id: string): { center: THREE.Vector3; half: number } | undefined {
  const [desk, pole] = [room.desks.find((d) => d.id === id), room.posts.find((p) => p.id === id)];
  const span = desk ? deskSpan(desk) : pole && poleSpan(pole);
  if (!span) return undefined;
  return { center: new THREE.Vector3((span.left + span.right) / 2, desk ? 0.62 : 1.1, room.toEye.z > 0 ? span.front : span.back), half: (span.right - span.left) / 2 };
}

export function shotOf(room: Room, projection: SessionProjection, state: PhysicalTopology, view: RoomView, face: 'front' | 'rear'): Spot {
  const { active, yaw, layout } = room;
  if (view.kind === 'device' || view.kind === 'screen') {
    const device = projection.devices.find((d) => d.id === view.id);
    const spot = device && spotOf(room, projection, state, device);
    if (spot) return view.kind === 'screen' && !device.rackMountable ? { ...spot, width: 0.34, height: 0.24 } : spot;
  }
  const desk = view.kind === 'bench' && (layout.desks.find((d) => d.id === view.id) ?? room.desks[0]);
  if (desk) {
    const { left, right, back, front } = deskSpan(desk);
    const [top, bottom] = [deskTop(desk), 0.6];
    return { center: new THREE.Vector3((left + right) / 2, (top + bottom) / 2, face === 'rear' ? back : front), width: right - left + 0.1, height: top - bottom, yaw };
  }
  const posts = view.kind === 'poles' ? (view.id ? layout.posts.filter((p) => p.id === view.id) : room.posts) : [];
  if (posts.length) {
    const spans = posts.map(poleSpan);
    const [left, right] = [Math.min(...spans.map((s) => s.left)), Math.max(...spans.map((s) => s.right))];
    const lowest = Math.min(...posts.map((p) => polePlace(p, Math.max(0, p.items.length - 1))[1]));
    const [top, bottom] = [m(POLE.heightMm) + 0.12, Math.min(1.1, lowest - 0.3)];
    const nearest = (face === 'rear' ? Math.min : Math.max)(...spans.map((s) => (s.back + s.front) / 2));
    return { center: new THREE.Vector3((left + right) / 2 - 0.05, (top + bottom) / 2, nearest), width: right - left + 0.7, height: top - bottom, yaw };
  }
  if ((view.kind === 'rack' || view.kind === 'cabinet') && active) {
    const here = projection.devices.filter((d) => d.placement?.rackId === active.id);
    const mounted = here.map((d) => d.placement!);
    // What is fitted from the side looked at, or has network ports there, as servers have at the back. A power strip at the back does not count from the front.
    const facing = here.filter((d) => d.placement!.mountFace === face || d.ports.some((p) => p.role === 'network' && p.face === 'rear')).map((d) => d.placement!);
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

/** Right before the screens on the wall, which are seen from the front only. */
export function wallShot(walls: Walls): Spot {
  const { x, y, z, w, h } = wallScreens(walls);
  return { center: new THREE.Vector3(x, y, z), width: w + 0.3, height: h + 0.25, yaw: 0 };
}

export interface Span {
  left: number;
  right: number;
  back: number;
  front: number;
}
/** Left, right, back and front of what stands in the room, rounded, so it seldom changes. */
export function areaOf(racks: SessionProjection['racks'], more: readonly Span[]): [number, number, number, number] {
  const spots = [...racks.map((r) => ({ left: m(r.positionMm[0] - r.widthMm / 2), right: m(r.positionMm[0] + r.widthMm / 2), back: m(r.positionMm[2] - r.depthMm / 2), front: m(r.positionMm[2] + r.depthMm / 2) })), ...more];
  if (!spots.length) return [-1, 1, -0.5, 0.5];
  const round = (v: number) => Math.round(v * 100) / 100;
  return [round(Math.min(...spots.map((s) => s.left))), round(Math.max(...spots.map((s) => s.right))), round(Math.min(...spots.map((s) => s.back))), round(Math.max(...spots.map((s) => s.front)))];
}
