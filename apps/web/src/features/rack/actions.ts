import type { BasicCommand, DomainError, Id, PortRef } from '@ccna-sim/contracts';
import { Pc } from '@ccna-sim/engine';
import { planCable, planDesk, planDuplicate, planNudge, planReplug, planShift, planWithoutRacks, benchLayout, RACK_ONLY } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { fittedNote } from './messages';

/** What the rack screen can do, shared by drag, keyboard, menus and the group bar. */

const studio = () => useStudio.getState();
export const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 13)}`;
const refuse = (lastError: DomainError) => useStudio.setState({ lastError, statusNotice: undefined });

function send(commands: BasicCommand[]): boolean {
  if (!commands.length) return false;
  return studio().dispatch(commands.length === 1 ? commands[0]! : { type: 'batch', commands }).ok;
}
function follow(plan: { ok: true; commands: BasicCommand[] } | { ok: false; error: DomainError }): boolean {
  if (plan.ok) return send(plan.commands);
  refuse(plan.error);
  return false;
}

const device = (id: Id) => studio().projection.devices.find((d) => d.id === id);
export const mounted = (ids: Id[]) => ids.filter((id) => device(id)?.placement);

export const nudge = (ids: Id[], direction: 1 | -1) => {
  const group = mounted(ids);
  return group.length > 0 && follow(planNudge(studio().runtime.currentPhysical, group, direction));
};
export const shift = (ids: Id[], delta: number) =>
  delta !== 0 && follow(planShift(studio().runtime.currentPhysical, mounted(ids), delta));

export const setPower = (ids: Id[], on: boolean) =>
  send(ids.filter((id) => device(id)?.powerSwitchOn !== on).map((deviceId) => ({ type: 'device.power', deviceId, on })));
export const setLock = (ids: Id[], locked: boolean) =>
  send(
    mounted(ids)
      .filter((id) => device(id)?.placement?.locked !== locked)
      .map((deviceId) => ({ type: 'device.lockPlacement', deviceId, locked })),
  );
export const unmount = (ids: Id[]) => send(mounted(ids).map((deviceId) => ({ type: 'device.unplace', deviceId })));
/** Puts a device at a place on the desk. True when it stands there now. */
export function putOnDesk(id: Id, index: number): boolean {
  const plan = planDesk(studio().runtime.currentPhysical, id, index);
  return plan.ok && !plan.commands.length ? true : follow(plan);
}
/** One place to the left or the right on the desk; for a camera, up or down its pole. */
export function stepOnDesk(id: Id, by: 1 | -1): boolean {
  const { slots, poles } = benchLayout(studio().runtime.currentPhysical);
  const at = [...(poles.has(id) ? poles : slots).keys()].indexOf(id);
  return at + by >= 0 && putOnDesk(id, at + by);
}

export function duplicate(id: Id, configured = false) {
  const copy = newId(device(id)?.category.slice(0, 3) ?? 'dev');
  if (send(planDuplicate(studio().runtime.currentPhysical, id, copy, configured ? studio().runtime.deviceSpec(id) : undefined))) studio().selectDevice(copy);
}
export function remove(ids: Id[]) {
  if (send(ids.map((deviceId) => ({ type: 'device.remove', deviceId })))) studio().selectDevice(undefined);
}

export const cablesOf = (ids: Id[]) =>
  studio()
    .projection.cables.filter((c) => ids.includes(c.a.deviceId) || ids.includes(c.b.deviceId))
    .map((c) => c.id);
export const cableAt = (ref: PortRef) => device(ref.deviceId)?.ports.find((p) => p.id === ref.portId)?.cableId;
export function unplug(cableIds: Id[]): boolean {
  const done = send(cableIds.map((cableId) => ({ type: 'cable.disconnect', cableId })));
  if (done) studio().selectCable(undefined);
  return done;
}

/** The Delete key: unplugs the picked cable, or the cable in the picked port. Never deletes a device. */
export function unplugSelection(): boolean {
  const { selectedCableId, selectedPortRef, cableTool } = studio();
  if (cableTool.active && cableTool.held) {
    dropHeld();
    return true;
  }
  const cableId = selectedCableId ?? (selectedPortRef && cableAt(selectedPortRef));
  return cableId ? unplug([cableId]) : false;
}

/** Says which modules went in or came out for a cable. */
function tellFitted(commands: BasicCommand[]) {
  const text = fittedNote(commands, studio().projection, useUiPrefs.getState().locale === 'vi');
  if (text) useStudio.setState({ statusNotice: text });
}

/** The port at the other end of the cable in a port. */
export function farEnd(ref: PortRef): PortRef | undefined {
  const cable = studio().projection.cables.find((c) => c.id === cableAt(ref));
  return cable && (cable.a.deviceId === ref.deviceId && cable.a.portId === ref.portId ? cable.b : cable.a);
}
/** Turns the rack to a port and picks it. */
export function goToPort(ref: PortRef) {
  const at = device(ref.deviceId);
  const face = at?.ports.find((p) => p.id === ref.portId)?.face;
  if (at?.placement && (face === 'front' || face === 'rear')) studio().setRackFace(face);
  studio().selectDevice(ref.deviceId);
  studio().selectPort(ref);
}

/** Pulls the cable in hand out for good, or drops a new one. */
export function dropHeld() {
  const { cableTool, stopCableTool } = studio();
  stopCableTool();
  if (cableTool.moving) unplug([cableTool.moving.cableId]);
}

/** Puts an empty cabinet at the end of the row and shows it. */
export function addRack(units = 42) {
  const { racks } = studio().projection;
  const rackId = newId('rack');
  const names = new Set(racks.map((r) => r.label));
  let n = racks.length + 1;
  while (names.has(`RACK A${String(n).padStart(2, '0')}`)) n++;
  const right = Math.max(-380, ...racks.map((r) => r.positionMm[0] + r.widthMm / 2));
  const done = send([
    {
      type: 'rack.create',
      rackId,
      label: `RACK A${String(n).padStart(2, '0')}`,
      units,
      widthMm: 600,
      depthMm: 1000,
      positionMm: [right + 380, 0, racks[0]?.positionMm[2] ?? 0],
      rotationDeg: 0,
      frameType: 'closed-cabinet',
      row: 0,
      column: Math.min(20, racks.length),
      reservedU: [],
    },
  ]);
  if (done) studio().selectRack(rackId);
  return done;
}

/** Takes racks away, all of them unless some are named. What was in them stands on the desk afterwards. */
export function removeRacks(ids?: Id[]): boolean {
  const { runtime, projection } = studio();
  const gone = ids ?? projection.racks.map((r) => r.id);
  const count = projection.devices.filter((d) => d.placement && gone.includes(d.placement.rackId) && !RACK_ONLY.includes(d.category)).length;
  const done = send(planWithoutRacks(runtime.currentPhysical, gone));
  const vi = useUiPrefs.getState().locale === 'vi';
  if (done && count) useStudio.setState({ statusNotice: vi ? `Đã kê ${count} thiết bị lên bàn. Ctrl+Z để lấy lại tủ.` : `${count} devices are on the desk. Ctrl+Z brings the rack back.` });
  return done;
}

export const addModule = (deviceId: Id, module: string) => send([{ type: 'device.addModule', deviceId, module }]);
export const removeModule = (deviceId: Id) => send([{ type: 'device.removeModule', deviceId }]);

/** Plugs the cable that fits between two ports. */
export function connect(a: PortRef, b: PortRef): boolean {
  const { runtime, projection, selectCable } = studio();
  const cableId = newId('c');
  const name = (ref: PortRef) => projection.devices.find((d) => d.id === ref.deviceId)?.hostname ?? ref.deviceId;
  const plan = planCable(runtime.currentPhysical, a, b, cableId, undefined, `${name(a)}-${name(b)}`.slice(0, 64));
  const done = follow(plan);
  if (done) selectCable(cableId);
  if (done && plan.ok) tellFitted(plan.commands);
  return done;
}
export function replug(cableId: Id, from: PortRef, to: PortRef): boolean {
  const plan = planReplug(studio().runtime.currentPhysical, cableId, from, to);
  const done = follow(plan);
  if (done) studio().selectCable(cableId);
  if (done && plan.ok) tellFitted(plan.commands);
  return done;
}

/** Opens the console of a device and puts the cursor in it. */
export function openConsole(id: Id) {
  studio().selectDevice(id);
  studio().openDock('terminal');
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.dc-terminal-wrap textarea')?.focus());
}
/** Turns a camera by this many degrees, less when it is zoomed in. */
export function turnCamera(id: Id, pan: number, tilt: number) {
  const camera = studio().runtime.engineAdapter.getEngineDevice(id);
  if (!(camera instanceof Pc)) return;
  const { pan: p, tilt: t, zoom } = camera.cameraAim;
  if (camera.aimCamera({ pan: p + pan / zoom, tilt: t + tilt / zoom })) studio().touchFromExternalCli();
}
