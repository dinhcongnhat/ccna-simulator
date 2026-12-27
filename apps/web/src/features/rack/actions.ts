import type { BasicCommand, DomainError, Id, PhysicalTopology, PortRef, Stand } from '@ccna-sim/contracts';
import { Pc } from '@ccna-sim/engine';
import { BENCH, planCable, planDuplicate, planNudge, planReplug, planShift, planStand, planWithoutRacks, benchLayout, freeFloor, hangs, isStackable, liftOf, pileable, planPile, planRing, reducePhysicalCommand, stackOf, standsOf, RACK_ONLY } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { fittedNote } from './messages';
import { panTo } from './room3d/pole';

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
/** Puts a device at a place on a desk, or a camera on a pole. True when it is there now. */
export function putOnStand(id: Id, standId: Id, place: number): boolean {
  const plan = planStand(studio().runtime.currentPhysical, id, standId, place);
  return plan.ok && !plan.commands.length ? true : follow(plan);
}
/** One place to the left or the right on the desks; for a camera, up or down its pole and on to the next. */
export function stepOnStand(id: Id, by: 1 | -1): boolean {
  const state = studio().runtime.currentPhysical;
  const { auto, desks, posts } = benchLayout(state);
  const row = desks.some((d) => d.rows.some((r) => r.includes(id))) ? desks : posts;
  // One of a pile moves with the whole pile.
  const mine = desks.flatMap((d) => d.rows).find((r) => r.includes(id))?.[0] ?? id;
  const at = row.findIndex((s) => s.items.includes(mine));
  if (at < 0) return false;
  const place = row[at]!.items.indexOf(mine) + by;
  if (place >= 0 && place < row[at]!.items.length) return putOnStand(mine, row[at]!.id, place);
  const next = row[at + by];
  // Among the poles that stand by themselves the last camera of one makes room for the first of the next.
  return next !== undefined && putOnStand(mine, next.id, by > 0 ? 0 : next.items.length - (auto ? 1 : 0));
}

/** Everybody who shares a pile with this device, from the bottom up; alone when it is in none. */
export const pileOf = (state: PhysicalTopology, id: Id): readonly Id[] => benchLayout(state).desks.flatMap((d) => d.rows).find((r) => r.includes(id)) ?? [id];
/** How a device can be piled right now: on whom, or out of the pile it is in. */
export function pileChoices(state: PhysicalTopology, id: Id): { onto: Id[]; out: boolean } {
  const profileOf = (x: Id) => state.devices.find((d) => d.id === x)?.profileId ?? '';
  if (!pileable(profileOf(id))) return { onto: [], out: false };
  const rows = benchLayout(state).desks.flatMap((d) => d.rows);
  const onto = rows.flatMap((r) => (r.includes(id) || !r.every((x) => pileable(profileOf(x))) ? [] : [r.at(-1)!]));
  return { onto, out: standsOf(state).some((s) => liftOf(s, id) !== undefined) };
}
/** Puts devices on top of another one, the first of them lowest. True when they lie there now. */
export function pileOn(ids: readonly Id[], onto: Id): boolean {
  let below = onto;
  const commands: BasicCommand[] = [];
  let state = studio().runtime.currentPhysical;
  for (const id of ids) {
    const plan = planPile(state, id, below);
    if (!plan.ok) {
      refuse(plan.error);
      return false;
    }
    for (const c of plan.commands) {
      const next = reducePhysicalCommand(state, c);
      if (!next.ok) {
        refuse(next.error);
        return false;
      }
      state = next.state;
    }
    commands.push(...plan.commands);
    below = id;
  }
  return !commands.length || send(commands);
}
export const unpile = (deviceId: Id) => send([{ type: 'stand.unpile', deviceId }]);

/** The stackable switches a ring of stack cables could join now: those picked together, or else those of one pile. */
export function ringOf(state: PhysicalTopology, id: Id, picked: readonly Id[]): Id[] {
  const row = picked.length > 1 && picked.includes(id) ? picked : pileOf(state, id);
  const ids = row.filter((x) => state.devices.some((d) => d.id === x && isStackable(d)));
  const group = stackOf(state, id);
  const joined = ids.length > 1 && ids.every((x) => group?.members.includes(x)) && group!.cables.every(Boolean);
  return ids.length > 1 && ids.includes(id) && !joined ? ids : [];
}
/** Joins switches into one with a closed ring of stack cables. */
export const stackUp = (ids: readonly Id[]) => follow(planRing(studio().runtime.currentPhysical, ids, () => newId('stk')));

/** What a desk or a pole is called: numbered from the first one that was put up. */
export function standName(state: PhysicalTopology, id: Id, vi: boolean): string {
  const { desks, posts } = benchLayout(state);
  const desk = desks.findIndex((d) => d.id === id);
  return desk >= 0 ? `${vi ? 'Bàn' : 'Desk'} ${desk + 1}` : `${vi ? 'Cột' : 'Pole'} ${posts.findIndex((p) => p.id === id) + 1}`;
}
/** Puts up one more desk or pole, at the end of the row unless a spot is given. */
export function addStand(kind: Stand['kind'], at?: Stand['at']): Id | undefined {
  const standId = newId(kind);
  return send([{ type: 'stand.create', standId, kind, at }]) ? standId : undefined;
}
export const moveStand = (standId: Id, at: Stand['at']) => send([{ type: 'stand.move', standId, at }]);
export const removeStand = (standId: Id) => send([{ type: 'stand.remove', standId }]);
export const resetStands = () => send([{ type: 'stand.reset' }]);
/** Makes a desk wider or narrower by one place. What stands to the right of a desk that grows is in its way. */
export function widenDesk(standId: Id, by: 1 | -1): boolean {
  const desk = benchLayout(studio().runtime.currentPhysical).desks.find((d) => d.id === standId);
  return desk !== undefined && send([{ type: 'stand.resize', standId, columns: desk.columns + by }]);
}
/** Takes a device to a new desk, or a camera to a pole of its own. */
export function toNewStand(id: Id): Id | undefined {
  const state = studio().runtime.currentPhysical;
  const kind = hangs(state.devices.find((d) => d.id === id)?.profileId ?? '') ? 'pole' : 'desk';
  const standId = newId(kind);
  const columns = kind === 'desk' ? 2 : undefined;
  return send([{ type: 'stand.create', standId, kind, columns, at: freeFloor(state, standsOf(state), kind, columns) }, { type: 'stand.put', deviceId: id, standId, place: 0 }]) ? standId : undefined;
}
/** The commands for a new device at a place on a desk or a pole. */
export function createOnStand(create: Extract<BasicCommand, { type: 'device.create' }>, to?: { standId: Id; place?: number }): BasicCommand[] {
  if (!to) return [create];
  const made = reducePhysicalCommand(studio().runtime.currentPhysical, create);
  if (!made.ok) return [create];
  const { desks, posts } = benchLayout(made.state);
  const stand = [...desks, ...posts].find((s) => s.id === to.standId);
  const plan = stand && planStand(made.state, create.deviceId, to.standId, to.place ?? stand.items.filter((id) => id !== create.deviceId).length);
  return plan?.ok ? [create, ...plan.commands] : [create];
}
/** A new camera on a pole that somebody put somewhere looks at the racks and desks, not at the nearest wall. */
export function lookIn(id: Id): void {
  const { racks } = studio().runtime.currentPhysical;
  const { auto, desks, posts } = benchLayout(studio().runtime.currentPhysical);
  const pole = posts.find((p) => p.items.includes(id));
  const camera = studio().runtime.engineAdapter.getEngineDevice(id);
  if (auto || !pole || !(camera instanceof Pc)) return;
  const things = [...racks.map((r) => [r.positionMm[0], r.positionMm[2]] as const), ...desks.map((d) => [d.leftMm + (d.columns * BENCH.pitchMm) / 2, d.zMm] as const)];
  if (!things.length) return;
  const [x, z] = [0, 1].map((i) => things.reduce((sum, t) => sum + t[i]!, 0) / things.length) as [number, number];
  if (camera.aimCamera({ pan: panTo([pole.xMm, pole.zMm], [x, z]) })) studio().touchFromExternalCli();
}
/** A new device of this kind on a desk or a pole. Tells its id. */
export function addTo(standId: Id, profileId: Id): Id | undefined {
  const deviceId = newId(profileId.includes('camera') ? 'cam' : 'dev');
  if (!send(createOnStand({ type: 'device.create', deviceId, profileId }, { standId }))) return undefined;
  lookIn(deviceId);
  studio().selectDevice(deviceId);
  return deviceId;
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
