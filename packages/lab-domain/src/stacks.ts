import type { CableSegment, Id, PhysicalDevice, PhysicalTopology } from '@ccna-sim/contracts';
import { portsOf } from '@ccna-sim/device-catalog';

/** Switches joined by stack cables into one. Every switch stays a machine of its own in the room. */

/** As many as a StackWise ring takes. */
export const MAX_STACKED = 8;
/** The longest stack cable on sale. */
export const STACK_CABLE_MM = 3_000;

export interface StackGroup {
  /** The switch whose configuration counts. */
  lead: Id;
  /** In the order of the ring, the lead first. */
  members: Id[];
  /** `cables[k]` goes from STACK 2 of the k-th member to STACK 1 of the next; the last one closes the ring. */
  cables: (Id | undefined)[];
}

export const isStackable = (d: Pick<PhysicalDevice, 'profileId' | 'modules'>): boolean => portsOf(d).some((p) => p.role === 'stack');

/** A stack cable as it runs around the ring: from STACK 2 of one switch to STACK 1 of the next. */
function direction(c: CableSegment): { from: Id; to: Id } {
  return c.a.portId === 'stack2' ? { from: c.a.deviceId, to: c.b.deviceId } : { from: c.b.deviceId, to: c.a.deviceId };
}

const known = new WeakMap<PhysicalTopology, StackGroup[]>();
/** Every stackable switch in exactly one group, those that stand alone included. */
export function stackGroups(state: PhysicalTopology): StackGroup[] {
  const before = known.get(state);
  if (before) return before;
  const cables = state.cables.filter((c) => c.media === 'stack');
  const next = new Map(cables.map((c) => [direction(c).from, { to: direction(c).to, id: c.id }]));
  const previous = new Map(cables.map((c) => [direction(c).to, direction(c).from]));
  const marked = new Set(state.devices.filter((d) => d.stackLead).map((d) => d.id));
  const done = new Set<Id>();
  const groups: StackGroup[] = [];
  for (const d of state.devices) {
    if (done.has(d.id) || !isStackable(d)) continue;
    // Back to where the chain begins; around a closed ring that is where we are.
    let first = d.id;
    for (let at = previous.get(first); at !== undefined && at !== d.id; at = previous.get(at)) first = at;
    const chain = [first];
    for (let at = next.get(first)?.to; at !== undefined && at !== first; at = next.get(at)?.to) chain.push(at);
    for (const id of chain) done.add(id);
    // The stack that was there first goes on; else the switch the first cable was plugged into first.
    const mine = cables.filter((c) => chain.includes(c.a.deviceId));
    const lead = mine.flatMap((c) => [c.a.deviceId, c.b.deviceId]).find((id) => marked.has(id)) ?? mine[0]?.a.deviceId ?? first;
    const turn = chain.indexOf(lead);
    const members = [...chain.slice(turn), ...chain.slice(0, turn)];
    groups.push({ lead, members, cables: members.map((id) => next.get(id)?.id) });
  }
  known.set(state, groups);
  return groups;
}

export const stackOf = (state: PhysicalTopology, id: Id): StackGroup | undefined => stackGroups(state).find((g) => g.members.includes(id));

/** Marks the lead of every stack, so that it stays the lead whatever is plugged in later. */
export function withLeads(state: PhysicalTopology): PhysicalTopology {
  if (!state.cables.some((c) => c.media === 'stack') && !state.devices.some((d) => d.stackLead)) return state;
  const leads = new Set(stackGroups(state).flatMap((g) => (g.members.length > 1 ? [g.lead] : [])));
  if (state.devices.every((d) => Boolean(d.stackLead) === leads.has(d.id))) return state;
  return {
    ...state,
    devices: state.devices.map((d) => {
      if (Boolean(d.stackLead) === leads.has(d.id)) return d;
      const { stackLead: _was, ...rest } = d;
      void _was;
      return leads.has(d.id) ? { ...rest, stackLead: true } : rest;
    }),
  };
}
