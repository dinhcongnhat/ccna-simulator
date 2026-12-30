import * as THREE from 'three';
import type { Id, PortRef, ProjectedDevice, Stand } from '@ccna-sim/contracts';
import { useStudio } from '../../../state/studio';
import { landing, lift, pileUnder } from '../hardwareDrop';
import { room3d } from '../plugHint';
import type { MenuTarget } from '../RackMenu';
import type { CameraHandle } from '../RoomCamera';
import type { Carry } from './gpu';
import { carried, rackAt, type Grab } from './hand';
import { AIM_M, DESK_AIM_M, nearestSocket, pick, rackSpotUnder, type Hit, type PickScene, type Ray } from './pick';
import { hand, useHand, type AnySlot } from './state';
import { deskFoot, deskUnder } from './desk';
import { floorUnder } from './floor';
import { poleFoot, poleUnder } from './pole';
import type { Desk, Footprint, Pole } from '@ccna-sim/lab-domain';
import type { V3 } from './wire';

/**
 * Mouse, pen and finger in the 3D room. Pressing a socket and pulling takes a cable, pulling the
 * picked device moves it, and pulling anywhere else moves the picture (which the camera does by
 * itself). A finger has to rest for a moment first, or nobody could move the picture on a phone.
 */

export interface Act {
  port(ref: PortRef, clicks: number): void;
  holdPort(ref: PortRef): void;
  /** The cable in this port, or a new one, is taken in the hand. */
  pull(ref: PortRef): void;
  device(id: Id): void;
  approach(id: Id): void;
  screen(id: Id): void;
  cable(id: Id): void;
  rack(id: Id): void;
  /** A desk or a pole was picked, or approached by a double click. */
  stand(id: Id, near?: boolean): void;
  /** A desk or a pole is held over this spot of the floor. */
  holdStand(id: Id, at: Stand['at']): void;
  /** It is let go where it is held, or put back. */
  dropStand(put: boolean): void;
  nothing(): void;
  menu(target: MenuTarget): void;
  /** A place was chosen for the device that waits for one. */
  place(slot: AnySlot): void;
  /** A device was let go over a place. False when it does not fit there. */
  drop(id: Id, slot: AnySlot): boolean;
}

/** Everything the pointer needs to know, as it is at this moment. */
export interface Now {
  scene: PickScene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  view: CameraHandle;
  carry: Carry;
  /** Ports the cable in the hand fits. */
  compatible: ReadonlySet<string>;
  /** Direction to the viewer, around the vertical axis. */
  yaw: number;
  /** A device that waits for a click on its new place. */
  moving?: Id;
  /** Desks and camera poles in the picture. */
  desks: readonly Desk[];
  posts: readonly Pole[];
  /** How far they may be moved. */
  limits: Footprint;
  act: Act;
}

/** Farther than this it was a drag, not a click. */
const CLICK_PX = 5;
const START_PX = 6;
const FINGER_MS = 280;
const EDGE_PX = 34;
const MAGNET_PX = 16;

export function rayAt({ camera, canvas }: Pick<Now, 'camera' | 'canvas'>, x: number, y: number): Ray {
  const r = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  const to = new THREE.Vector3(((x - r.left) * 2) / r.width - 1, 1 - ((y - r.top) * 2) / r.height, 0.5).unproject(camera).sub(camera.position).normalize();
  return { from: camera.position.toArray(), to: to.toArray() };
}
/** Metres of the room behind one pixel, one metre away. */
const pixelOf = ({ camera, canvas }: Now) => (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, canvas.clientHeight);

/** What a click here would mean. With a cable in the hand the sockets that fit pull the pointer a little. */
function aim(now: Now, x: number, y: number, pulling = false): Hit | undefined {
  const ray = rayAt(now, x, y);
  const pixel = pixelOf(now);
  const cabling = useStudio.getState().cableTool.active;
  const hit = pick(now.scene, ray, { pixel, cables: !cabling && !now.moving, anySize: pulling });
  if (!cabling || hit?.kind === 'port' || !now.compatible.size) return hit;
  const gear = !(hit && 'deviceId' in hit) || now.scene.places.find((p) => p.device.id === hit.deviceId)?.gear;
  // From far away a click means the device, whose sockets are too small to be told apart.
  if (!pulling && (hit?.distance ?? 0) > (gear ? AIM_M : DESK_AIM_M)) return hit;
  const near = nearestSocket(now.scene, ray, now.compatible, pixel, MAGNET_PX);
  return near ? { kind: 'port', ...near, distance: hit?.distance ?? 0 } : hit;
}

/** The place under the pointer, for a device that is not in the hand itself. */
export function slotAt(now: Pick<Now, 'scene' | 'camera' | 'canvas' | 'desks'>, x: number, y: number): AnySlot | undefined {
  const ray = rayAt(now, x, y);
  const spot = rackSpotUnder(now.scene.racks, ray);
  if (!spot) return pileUnder(now.desks, deskUnder(now.desks, ray.from, ray.to));
  const [rackId, startU, mountFace] = [spot.rack.id, Math.floor(spot.u), spot.mountFace];
  return { rackId, label: spot.rack.label, startU, mountFace, land: landing(rackId, startU, mountFace) };
}

/** The device under the pointer, for something that is dragged in from outside the picture. */
export function deviceAt(now: Now, x: number, y: number): Id | undefined {
  const hit = pick(now.scene, rayAt(now, x, y), { pixel: pixelOf(now), cables: false });
  return hit && 'deviceId' in hit ? hit.deviceId : undefined;
}

/** The way from the eye to a point of the room. */
const towards = ({ camera }: Pick<Now, 'camera'>, at: V3): V3 => new THREE.Vector3(...at).sub(camera.position).normalize().toArray();
/** Where on the screen the foot of a desk or a pole is. */
function footOnScreen({ camera, canvas, desks, posts }: Now, id: Id): { x: number; y: number } | undefined {
  const desk = desks.find((d) => d.id === id);
  const at = desk ? deskFoot(desk) : posts.filter((p) => p.id === id).map(poleFoot)[0];
  if (!at) return undefined;
  const r = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  const p = new THREE.Vector3(...at).project(camera);
  return { x: r.left + ((p.x + 1) * r.width) / 2, y: r.top + ((1 - p.y) * r.height) / 2 };
}

/** What stands on the desk can be put elsewhere on it, whether or not it fits a rack. */
const movable = (d?: ProjectedDevice) => Boolean(d && !d.placement?.locked);

export function listen(el: HTMLElement, read: () => Now | undefined): () => void {
  const studio = useStudio.getState;
  const onCanvas = (e: Event) => e.target instanceof HTMLCanvasElement;
  const deviceOf = (now: Now, id: Id) => now.scene.places.find((p) => p.device.id === id);

  /** The press that is going on. */
  let press: { id: number; x: number; y: number; far: boolean; take?: { kind: 'plug'; ref: PortRef } | { kind: 'device'; id: Id; point: V3 } | { kind: 'stand'; id: Id; dx: number; dy: number }; ready: boolean; timer: number } | undefined;
  /** What the press has turned into. */
  let pull: { kind: 'plug'; ref: PortRef } | { kind: 'device'; grab: Grab } | { kind: 'stand'; id: Id; dx: number; dy: number } | undefined;
  /** Where the last press began, and where the pointer is. */
  let from = { x: 0, y: 0 };
  let last = { x: 0, y: 0 };
  let frame = 0;
  /** The picture starts to follow only once the pointer has been away from the edges. */
  let armed = false;
  /** The click that ends a drag is not a click. */
  let swallow = false;

  const cursor = (what: string) => {
    if (el.dataset.over !== what) el.dataset.over = what;
  };

  function hover(e: PointerEvent) {
    const now = read();
    if (!now || press || e.pointerType === 'touch') return;
    if (!onCanvas(e)) return leave();
    if (now.moving) {
      hand.over(undefined);
      hand.slot(slotAt(now, e.clientX, e.clientY));
      return cursor('place');
    }
    const hit = aim(now, e.clientX, e.clientY);
    show(now, hit);
    const device = hit && 'deviceId' in hit ? deviceOf(now, hit.deviceId)?.device : undefined;
    const unfit = hit?.kind === 'port' && device?.ports.find((p) => p.id === hit.portId)?.supported === false;
    const mine = device && hit?.kind === 'device' && !studio().cableTool.active && studio().selectedIds.includes(device.id) && movable(device);
    const held = hit?.kind === 'stand' && !studio().cableTool.active && useHand.getState().stand === hit.standId;
    cursor(unfit ? 'unfit' : mine || held ? 'mine' : hit && hit.kind !== 'rack' ? hit.kind : '');
  }
  function show(now: Now, hit: Hit | undefined) {
    const over = hit && 'deviceId' in hit ? { deviceId: hit.deviceId, portId: hit.kind === 'port' ? hit.portId : undefined } : undefined;
    room3d.over = over?.portId ? { deviceId: over.deviceId, portId: over.portId } : undefined;
    hand.over(over);
  }
  function leave() {
    if (press) return;
    room3d.over = undefined;
    hand.over(undefined);
    if (read()?.moving) hand.slot(undefined);
    cursor('');
  }

  function down(e: PointerEvent) {
    swallow = false;
    from = { x: e.clientX, y: e.clientY };
    // A second finger zooms: whatever the first one was about to take stays where it is.
    if (press && e.pointerId !== press.id) return cancel();
    const now = read();
    if (!now || !onCanvas(e) || e.button !== 0 || !e.isPrimary) return;
    const hit = aim(now, e.clientX, e.clientY);
    const place = hit && 'deviceId' in hit ? deviceOf(now, hit.deviceId) : undefined;
    const { cableTool, selectedIds } = studio();
    const free = !cableTool.active && !now.moving && place;
    let take: NonNullable<typeof press>['take'];
    if (free && hit?.kind === 'port' && place.device.ports.find((p) => p.id === hit.portId)?.supported) take = { kind: 'plug', ref: { deviceId: hit.deviceId, portId: hit.portId } };
    else if (free && selectedIds.includes(place.device.id) && movable(place.device)) {
      const ray = rayAt(now, e.clientX, e.clientY);
      take = { kind: 'device', id: place.device.id, point: [0, 1, 2].map((i) => ray.from[i]! + ray.to[i]! * hit!.distance) as unknown as V3 };
    }
    if (hit?.kind === 'stand' && !cableTool.active && !now.moving && useHand.getState().stand === hit.standId) {
      // Its foot follows the pointer, as far beside it as it was when it was taken.
      const foot = footOnScreen(now, hit.standId);
      if (foot) take = { kind: 'stand', id: hit.standId, dx: foot.x - e.clientX, dy: foot.y - e.clientY };
    }
    const finger = e.pointerType === 'touch';
    press = { id: e.pointerId, ...from, far: false, take, ready: !finger, timer: 0 };
    last = from;
    if (take && !finger) now.view.hold(true);
    if (take && finger)
      press.timer = window.setTimeout(() => {
        if (!press || press.far) return;
        press.ready = true;
        now.view.hold(true);
        navigator.vibrate?.(12);
      }, FINGER_MS);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  }

  function begin(now: Now, e: PointerEvent) {
    const { take } = press!;
    armed = false;
    swallow = true;
    now.canvas.setPointerCapture?.(e.pointerId);
    if (take!.kind === 'plug') {
      useHand.setState({ pulling: true });
      now.act.pull(take!.ref);
      pull = { kind: 'plug', ref: take!.ref };
      return cursor('pull');
    }
    if (take!.kind === 'stand') {
      pull = take as Extract<typeof pull, { kind: 'stand' }>;
      return cursor('pull');
    }
    const place = deviceOf(now, take!.id)!;
    const { selectedIds } = studio();
    const home = place.device.placement?.rackId;
    // Devices picked together in one rack go together.
    // What lies on a device goes with it.
    const row = home ? undefined : now.desks.flatMap((d) => d.rows).find((r) => r.includes(place.device.id));
    const above = row?.slice(row.indexOf(place.device.id)) ?? [];
    const group = home && selectedIds.length > 1 ? now.scene.places.filter((p) => selectedIds.includes(p.device.id) && p.device.placement?.rackId === home) : above.length > 1 ? now.scene.places.filter((p) => above.includes(p.device.id)) : [place];
    const out: V3 = [Math.sin(now.yaw), 0, Math.cos(now.yaw)];
    lift(place.device.id);
    pull = { kind: 'device', grab: { id: place.device.id, from: new Map(group.map((p) => [p.device.id, p.at])), point: (take as { point: V3 }).point, out, lift: home ? 0.075 : 0.05 } };
    now.carry.move(pull.grab.from);
    hand.hold(new Set(pull.grab.from.keys()));
    cursor('pull');
  }

  function move(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    last = { x: e.clientX, y: e.clientY };
    const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (far > CLICK_PX) press.far = true;
    const now = read();
    if (!now || !press.take || !press.ready) return;
    if (!pull) {
      if (far < START_PX) return;
      begin(now, e);
    }
    follow(now);
    creep();
  }

  /** What is in the hand goes where the pointer is. */
  function follow(now: Now) {
    if (!pull || !press) return;
    if (pull.kind === 'plug') return show(now, aim(now, last.x, last.y, true));
    if (pull.kind === 'stand') {
      now.act.holdStand(pull.id, floorUnder(rayAt(now, last.x + pull.dx, last.y + pull.dy), now.limits));
      return now.view.draw();
    }
    const { grab } = pull;
    const at = carried(grab, rayAt(now, last.x, last.y), Math.min(1, Math.hypot(last.x - press.x, last.y - press.y) / 30));
    if (!at) return;
    now.carry.move(at);
    hand.slot(slotFor(now, grab, at.get(grab.id)!));
    now.view.draw();
  }

  function slotFor(now: Now, grab: Grab, at: V3): AnySlot | undefined {
    const { device } = deviceOf(now, grab.id) ?? {};
    if (!device) return undefined;
    if (device.aim) {
      return poleUnder(now.posts, now.camera.position.toArray(), towards(now, at));
    }
    const spot = device.rackMountable ? rackAt(now.scene.racks, at, device.heightU) : undefined;
    if (!spot) return pileUnder(now.desks, deskUnder(now.desks, now.camera.position.toArray(), towards(now, at)));
    const rackId = spot.rack.id;
    const startU = Math.max(1, Math.min(spot.rack.units - device.heightU + 1, Math.round(spot.startU)));
    const mountFace = device.placement?.mountFace ?? (grab.out[0] * Math.sin((spot.rack.rotationDeg * Math.PI) / 180) + grab.out[2] * Math.cos((spot.rack.rotationDeg * Math.PI) / 180) >= 0 ? 'front' : 'rear');
    const before = useHand.getState().slot;
    if (before && 'rackId' in before && before.rackId === rackId && before.startU === startU && before.mountFace === mountFace) return before;
    return { rackId, label: spot.rack.label, startU, mountFace, land: landing(rackId, startU, mountFace) };
  }

  /** At the edge of the picture the room moves on, so what is far can be reached in one pull. */
  function creep() {
    cancelAnimationFrame(frame);
    const now = read();
    if (!pull || !now) return;
    const r = now.canvas.getBoundingClientRect();
    const near = (a: number, b: number) => (a < EDGE_PX ? -1 : b < EDGE_PX ? 1 : 0);
    const [sx, sy] = [near(last.x - r.left, r.right - last.x), near(last.y - r.top, r.bottom - last.y)];
    if (!sx && !sy) armed = true;
    if ((!sx && !sy) || !armed) return;
    now.view.pan(sx * 0.012, -sy * 0.012);
    follow(now);
    frame = requestAnimationFrame(creep);
  }

  function finish() {
    cancelAnimationFrame(frame);
    window.clearTimeout(press?.timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    if (press?.take) read()?.view.hold(false);
    if (pull?.kind === 'plug') useHand.setState({ pulling: false });
    press = undefined;
    pull = undefined;
    cursor('');
  }

  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const now = read();
    const was = pull;
    if (!was || !now) return finish();
    if (was.kind === 'plug') {
      const hit = aim(now, last.x, last.y, true);
      finish();
      const tool = studio().cableTool;
      if (!tool.active) return;
      if (hit?.kind !== 'port') return studio().stopCableTool();
      studio().clickPortInCableMode({ deviceId: hit.deviceId, portId: hit.portId });
      // It does not fit: say why, and the cable is back where it was.
      const { lastError, cableTool } = studio();
      if (cableTool.active) {
        studio().stopCableTool();
        useStudio.setState({ lastError });
      }
      return;
    }
    if (was.kind === 'stand') {
      finish();
      return now.act.dropStand(true);
    }
    const { slot } = useHand.getState();
    finish();
    if (slot) now.act.drop(was.grab.id, slot);
    lift(undefined);
    hand.hold(undefined);
  }

  function cancel(e?: Event) {
    if (e instanceof PointerEvent && press && e.pointerId !== press.id) return;
    const was = pull;
    finish();
    if (was?.kind === 'plug') studio().stopCableTool();
    if (was?.kind === 'stand') read()?.act.dropStand(false);
    if (was?.kind === 'device') {
      lift(undefined);
      hand.hold(undefined);
    }
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !pull) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }

  function click(e: MouseEvent) {
    const now = read();
    if (!now || !onCanvas(e)) return;
    if (swallow || Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_PX) {
      swallow = false;
      return;
    }
    if (now.moving) {
      const slot = slotAt(now, e.clientX, e.clientY);
      if (slot) now.act.place(slot);
      return;
    }
    const { act } = now;
    const hit = aim(now, e.clientX, e.clientY);
    if (!hit) return act.nothing();
    if (hit.kind === 'port') return act.port({ deviceId: hit.deviceId, portId: hit.portId }, e.detail);
    if (hit.kind === 'cable') return act.cable(hit.cableId);
    if (hit.kind === 'rack') return act.rack(hit.rackId);
    if (hit.kind === 'stand') return studio().cableTool.active ? act.nothing() : act.stand(hit.standId);
    // With a cable in the hand a click on a screen picks the computer instead of opening it.
    if (hit.kind === 'screen' && !studio().cableTool.active && deviceOf(now, hit.deviceId)?.device.powered) return e.detail < 2 ? act.screen(hit.deviceId) : undefined;
    act.device(hit.deviceId);
  }
  function twice(e: MouseEvent) {
    const now = read();
    if (!now || !onCanvas(e) || now.moving) return;
    const hit = aim(now, e.clientX, e.clientY);
    if (hit?.kind === 'stand' && !studio().cableTool.active) now.act.stand(hit.standId, true);
    else if (hit?.kind === 'port') now.act.holdPort({ deviceId: hit.deviceId, portId: hit.portId });
    else if (hit?.kind === 'device' || (hit?.kind === 'screen' && (studio().cableTool.active || !deviceOf(now, hit.deviceId)?.device.powered))) now.act.approach(hit.deviceId);
  }
  function menu(e: MouseEvent) {
    const now = read();
    if (!now || !onCanvas(e)) return;
    e.preventDefault();
    // A finger that rests: the menu comes instead of what it was about to take.
    if (pull) return;
    if (press) cancel();
    const hit = aim(now, e.clientX, e.clientY);
    const at = { x: e.clientX, y: e.clientY };
    if (hit?.kind === 'port') now.act.menu({ ...at, port: { deviceId: hit.deviceId, portId: hit.portId } });
    else if (hit?.kind === 'cable') now.act.menu({ ...at, cableId: hit.cableId });
    else if (hit?.kind === 'rack') now.act.menu({ ...at, rackId: hit.rackId });
    else if (hit?.kind === 'stand') now.act.stand(hit.standId);
    else if (hit) now.act.menu({ ...at, deviceId: hit.deviceId });
  }

  // Before the camera sees the press: it must not start to move the picture.
  el.addEventListener('pointerdown', down, true);
  el.addEventListener('pointermove', hover);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('click', click);
  el.addEventListener('dblclick', twice);
  el.addEventListener('contextmenu', menu);
  return () => {
    cancel();
    el.removeEventListener('pointerdown', down, true);
    el.removeEventListener('pointermove', hover);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('click', click);
    el.removeEventListener('dblclick', twice);
    el.removeEventListener('contextmenu', menu);
    room3d.over = undefined;
  };
}
