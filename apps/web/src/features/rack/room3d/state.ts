import { create } from 'zustand';
import type { Id, MountFace, Stand } from '@ccna-sim/contracts';
import type { Landing } from '../hardwareDrop';

/** What the pointer is on, and what is in the hand. Kept apart from the lab: none of it changes anything there. */

export interface Slot {
  rackId: Id;
  label: string;
  mountFace: MountFace;
  startU: number;
  land?: Landing;
}
/** A place on a desk, counted from the left, a shelf at a time. */
export interface DeskSlot {
  desk: Id;
  place: number;
  /** On top of this device instead, and how high above the board that is, in metres. */
  onto?: { id: Id; high: number };
}
/** A place on a camera pole, from the top down. */
export interface PoleSlot {
  pole: Id;
  place: number;
}
/** A desk or a pole that is being put somewhere: a new one has no id yet. */
export interface OnFloor {
  id?: Id;
  kind: Stand['kind'];
  columns?: number;
  at: Stand['at'];
  /** Nothing else stands there. */
  free: boolean;
}
export const onPole = (slot?: AnySlot): slot is PoleSlot => slot !== undefined && 'pole' in slot;
export type AnySlot = Slot | DeskSlot | PoleSlot;
export const onDesk = (slot?: AnySlot): slot is DeskSlot => slot !== undefined && 'desk' in slot;
interface HandState {
  over?: { deviceId: Id; portId?: Id };
  /** A port out of the catalog is held over this device. */
  fit?: { deviceId: Id; kind: string };
  /** Where the thing in the hand would go. */
  slot?: AnySlot;
  /** The picked desk or pole. */
  stand?: Id;
  /** The desk or pole in the hand. */
  floor?: OnFloor;
  /** Devices in the hand. */
  held?: ReadonlySet<Id>;
  /** A cable is being pulled with the button down. */
  pulling: boolean;
  /** Pictures per second are shown. */
  pace: boolean;
  /** The quality was chosen by hand, so it is left alone. */
  chosen: boolean;
}
export const useHand = create<HandState>(() => ({ pulling: false, pace: false, chosen: false }));

const sameSlot = (a: HandState['slot'], b: HandState['slot']) =>
  a === b || (onPole(a) ? onPole(b) && a.pole === b.pole && a.place === b.place : onDesk(a) ? onDesk(b) && a.desk === b.desk && a.place === b.place && a.onto?.id === b.onto?.id : a !== undefined && b !== undefined && !onDesk(b) && !onPole(b) && a.rackId === b.rackId && a.startU === b.startU && a.mountFace === b.mountFace && a.land?.startU === b.land?.startU && a.land?.error?.code === b.land?.error?.code && a.land?.swapWith === b.land?.swapWith);

/** Only a real change is told on: the pointer moves far more often than what it is on. */
export const hand = {
  over: (over: HandState['over']) => {
    const now = useHand.getState().over;
    if (now?.deviceId !== over?.deviceId || now?.portId !== over?.portId) useHand.setState({ over });
  },
  slot: (slot: HandState['slot']) => {
    if (!sameSlot(useHand.getState().slot, slot)) useHand.setState({ slot });
  },
  floor: (floor: HandState['floor']) => {
    const now = useHand.getState().floor;
    if (now?.id !== floor?.id || now?.kind !== floor?.kind || now?.at[0] !== floor?.at[0] || now?.at[1] !== floor?.at[1] || now?.free !== floor?.free) useHand.setState({ floor });
  },
  /** Picks a desk or a pole, or none. */
  pick: (stand?: Id) => {
    if (useHand.getState().stand !== stand) useHand.setState({ stand });
  },
  hold: (held: HandState['held']) => useHand.setState(held ? { held, over: undefined } : { held, slot: undefined, floor: undefined }),
  reset: () => useHand.setState({ over: undefined, fit: undefined, slot: undefined, stand: undefined, floor: undefined, held: undefined, pulling: false }),
};
