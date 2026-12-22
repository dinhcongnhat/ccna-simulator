import type { BasicCommand, DomainError, Id, PortRef } from '@ccna-sim/contracts';
import { planDuplicate, planNudge, planReplug, planShift, suggestCable } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';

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
  const { selectedCableId, selectedPortRef } = studio();
  const cableId = selectedCableId ?? (selectedPortRef && cableAt(selectedPortRef));
  return cableId ? unplug([cableId]) : false;
}

/** Plugs the cable that fits between two ports. */
export function connect(a: PortRef, b: PortRef): boolean {
  const { runtime, projection, selectCable } = studio();
  const fit = suggestCable(runtime.currentPhysical, a, b);
  if (!fit.ok) {
    refuse(fit.error);
    return false;
  }
  const cableId = newId('c');
  const name = (ref: PortRef) => projection.devices.find((d) => d.id === ref.deviceId)?.hostname ?? ref.deviceId;
  const done = send([{ type: 'cable.connect', cableId, a, b, media: fit.media, label: `${name(a)}-${name(b)}`.slice(0, 64) }]);
  if (done) selectCable(cableId);
  return done;
}
export function replug(cableId: Id, from: PortRef, to: PortRef): boolean {
  const done = follow(planReplug(studio().runtime.currentPhysical, cableId, from, to));
  if (done) studio().selectCable(cableId);
  return done;
}

/** Opens the console of a device and puts the cursor in it. */
export function openConsole(id: Id) {
  studio().selectDevice(id);
  studio().setTerminalOpen(true);
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.dc-terminal-wrap textarea')?.focus());
}
