import type { DragEvent } from 'react';
import { getDeviceProfile } from '@ccna-sim/device-catalog';
import { checkSlot, hangs, mmToMeters, pileable, pileHeightMm, planShift, planSwap, unitRange, type Desk } from '@ccna-sim/lab-domain';
import type { BasicCommand, DomainError, Id, MountFace, Stand } from '@ccna-sim/contracts';
import { useStudio } from '../../state/studio';
import { createOnStand, lookIn, pileOn, putOnStand, shift, unmount } from './actions';
import type { DeskSlot } from './room3d/state';

const profileType = 'application/x-cnet-profile';
const deviceType = 'application/x-cnet-chassis';

/** What is being dragged. The browser hides the data until the drop, but the ghost needs it earlier. */
let dragged: { deviceId: Id } | { profileId: Id } | undefined;

export function hardwareDrag(e: DragEvent, id: string, existing = false) {
  e.dataTransfer.effectAllowed = existing ? 'move' : 'copy';
  e.dataTransfer.setData(existing ? deviceType : profileType, id);
  dragged = existing ? { deviceId: id } : { profileId: id };
}
const standType = 'application/x-cnet-stand';
let draggedStand: Stand['kind'] | undefined;
/** A desk or a pole is dragged out of the catalog. */
export function standDrag(e: DragEvent, kind: Stand['kind']) {
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData(standType, kind);
  dragged = undefined;
  draggedStand = kind;
}
export function standOver(e: DragEvent): Stand['kind'] | undefined {
  if (!draggedStand || !e.dataTransfer.types.includes(standType)) return undefined;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  return draggedStand;
}
export function hardwareOver(e: DragEvent, existing = true) {
  const move = existing && e.dataTransfer.types.includes(deviceType);
  if (!move && !e.dataTransfer.types.includes(profileType)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = move ? 'move' : 'copy';
  return true;
}

export interface Landing {
  /** Bottom U it would take, and how many. */
  startU: number;
  heightU: number;
  units: string;
  error?: DomainError;
  /** Device it would trade places with. */
  swapWith?: string;
  /** Number of devices moving together. */
  group?: number;
  commands?: BasicCommand[];
}

/** Takes a device in the hand (or lets go of it), for moving it by clicking instead of dragging. */
export function lift(deviceId?: Id) {
  dragged = deviceId ? { deviceId } : undefined;
}

/** What is being dragged goes on a pole, wherever it is dropped. */
export const draggingCamera = () => dragged !== undefined && 'profileId' in dragged && hangs(dragged.profileId);

/** Held over the middle of a flat machine, another flat machine goes on top of it instead of beside it. */
export function pileUnder(desks: readonly Desk[], spot: { desk: Id; place: number; middle: boolean } | undefined): DeskSlot | undefined {
  if (!spot) return undefined;
  const slot: DeskSlot = { desk: spot.desk, place: spot.place };
  if (!spot.middle || !dragged) return slot;
  const state = useStudio.getState().runtime.currentPhysical;
  const profileOf = (id: Id) => state.devices.find((d) => d.id === id)?.profileId ?? '';
  const mine = 'deviceId' in dragged ? dragged.deviceId : undefined;
  if (!pileable(mine ? profileOf(mine) : (dragged as { profileId: Id }).profileId)) return slot;
  // The one in the hand is gone from there, with all that lies on it.
  const row = desks.find((d) => d.id === spot.desk)?.rows[spot.place] ?? [];
  const left = mine && row.includes(mine) ? row.slice(0, row.indexOf(mine)) : row;
  const top = left.at(-1);
  return top && pileable(profileOf(top)) ? { ...slot, onto: { id: top, high: mmToMeters(pileHeightMm(state, left)) } } : slot;
}

/** Where the dragged hardware would land if dropped on this U, and whether it may. */
export function landing(rackId: Id, u: number, mountFace: MountFace): Landing | undefined {
  if (!dragged) return undefined;
  const { runtime, selectedIds } = useStudio.getState();
  const state = runtime.currentPhysical;
  const id = 'deviceId' in dragged ? dragged.deviceId : undefined;
  const profileId = 'profileId' in dragged ? dragged.profileId : state.devices.find((d) => d.id === id)?.profileId;
  const heightU = Math.max(1, getDeviceProfile(profileId ?? '')?.heightU ?? 1);
  const as = (startU: number, extra: Partial<Landing> = {}): Landing => ({ startU, heightU, units: unitRange({ startU, heightU }), ...extra });
  const from = state.placements.find((p) => p.deviceId === id);

  if (id && from?.rackId === rackId && from.mountFace === mountFace && selectedIds.length > 1 && selectedIds.includes(id)) {
    const ids = selectedIds.filter((x) => state.placements.some((p) => p.deviceId === x && p.rackId === rackId));
    const plan = planShift(state, ids, u - from.startU);
    return as(u, { group: ids.length, ...(plan.ok ? { commands: plan.commands } : { error: plan.error }) });
  }
  // Pointing at the top or the bottom U of the space it needs both work.
  const tries = Array.from({ length: heightU }, (_, i) => u - i);
  const checks = tries.map((startU) => checkSlot(state, dragged!, { rackId, startU, mountFace }));
  const fit = checks.findIndex((c) => c.ok);
  if (fit >= 0) return as(tries[fit]!);
  const there = state.placements.find((p) => p.rackId === rackId && u >= p.startU && u < p.startU + p.heightU);
  const swap = id && there ? planSwap(state, id, there.deviceId) : undefined;
  if (swap?.ok)
    return as(there!.startU, {
      commands: swap.commands,
      swapWith: state.devices.find((d) => d.id === there!.deviceId)?.hostname,
    });
  const first = checks[0]!;
  return as(u, { error: first.ok ? undefined : first.error });
}

type Spot = { rackId: Id; startU: number; mountFace: MountFace };
/** A place on a desk or a pole. */
interface OnStand {
  standId: Id;
  place: number;
  /** On top of this device. */
  onto?: Id;
}
export const onStand = ({ desk, place, onto }: DeskSlot): OnStand => ({ standId: desk, place, onto: onto?.id });

/** Puts a device that exists where it was dropped, or on a desk (at a place there, when one is given). False when it does not fit there. */
export function settle(id: Id, at?: Spot | OnStand, land?: Landing): boolean {
  const { dispatch, selectDevice, projection, selectedIds } = useStudio.getState();
  const device = projection.devices.find((d) => d.id === id);
  if (!device) return false;
  const together = selectedIds.includes(id) && selectedIds.filter((x) => projection.devices.find((d) => d.id === x)?.placement).length > 1;
  if (at && 'standId' in at && !together) return at.onto ? pileOn([id], at.onto) : putOnStand(id, at.standId, at.place);
  if (!at || 'standId' in at) return unmount(together ? selectedIds : [id]);
  if (!device.rackMountable) return false;
  if (land?.group) return shift(selectedIds, land.startU - device.placement!.startU);
  if (!land?.commands && at.startU === device.placement?.startU && at.rackId === device.placement.rackId && at.mountFace === device.placement.mountFace) return true;
  const done = dispatch(land?.commands ? { type: 'batch', commands: land.commands } : { type: 'device.place', deviceId: id, ...at }).ok;
  if (done) selectDevice(id);
  return done;
}

export function dropHardware(
  e: DragEvent,
  placement?: Spot,
  logicalPosition?: { x: number; y: number },
  /** The place on a desk or a pole it was dropped at, when it was not a rack. */
  stand?: OnStand,
) {
  e.preventDefault();
  const { dispatch, selectDevice } = useStudio.getState();
  const id = e.dataTransfer.getData(deviceType);
  const profileId = e.dataTransfer.getData(profileType);
  const land = placement && landing(placement.rackId, placement.startU, placement.mountFace);
  dragged = undefined;
  const at = placement && { ...placement, startU: land && !land.error ? land.startU : placement.startU };
  if (id) {
    settle(id, at ?? stand, land);
    return;
  }
  const profile = getDeviceProfile(profileId);
  if (!profile) return;
  const deviceId = profile.category.slice(0, 3) + '-' + crypto.randomUUID();
  const create = { type: 'device.create', profileId, deviceId, placement: profile.rackMountable ? at : undefined, logicalPosition } as const;
  // It takes the place it was dropped at; who stood there moves on by one.
  if (!dispatch({ type: 'batch', commands: stand?.onto ? [create, { type: 'stand.pile', deviceId, onto: stand.onto }] : createOnStand(create, stand) }).ok) return;
  lookIn(deviceId);
  selectDevice(deviceId);
}
