import { create } from 'zustand';
import type { Id, MountFace } from '@ccna-sim/contracts';
import type { Landing } from '../hardwareDrop';

/** What the pointer is on, and what is in the hand. Kept apart from the lab: none of it changes anything there. */

export interface Slot {
  rackId: Id;
  label: string;
  mountFace: MountFace;
  startU: number;
  land?: Landing;
}
/** A place on the desk, counted from the left, a shelf at a time. */
export interface DeskSlot {
  desk: number;
}
/** A place on a camera pole: from the left, each pole from the top down. */
export interface PoleSlot {
  pole: number;
}
export const onPole = (slot?: AnySlot): slot is PoleSlot => slot !== undefined && 'pole' in slot;
export type AnySlot = Slot | DeskSlot | PoleSlot;
export const onDesk = (slot?: AnySlot): slot is DeskSlot => slot !== undefined && 'desk' in slot;
interface HandState {
  over?: { deviceId: Id; portId?: Id };
  /** Where the thing in the hand would go. */
  slot?: AnySlot;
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
  a === b || (onPole(a) ? onPole(b) && a.pole === b.pole : onDesk(a) ? onDesk(b) && a.desk === b.desk : a !== undefined && b !== undefined && !onDesk(b) && !onPole(b) && a.rackId === b.rackId && a.startU === b.startU && a.mountFace === b.mountFace && a.land?.startU === b.land?.startU && a.land?.error?.code === b.land?.error?.code && a.land?.swapWith === b.land?.swapWith);

/** Only a real change is told on: the pointer moves far more often than what it is on. */
export const hand = {
  over: (over: HandState['over']) => {
    const now = useHand.getState().over;
    if (now?.deviceId !== over?.deviceId || now?.portId !== over?.portId) useHand.setState({ over });
  },
  slot: (slot: HandState['slot']) => {
    if (!sameSlot(useHand.getState().slot, slot)) useHand.setState({ slot });
  },
  hold: (held: HandState['held']) => useHand.setState(held ? { held, over: undefined } : { held, slot: undefined }),
  reset: () => useHand.setState({ over: undefined, slot: undefined, held: undefined, pulling: false }),
};
