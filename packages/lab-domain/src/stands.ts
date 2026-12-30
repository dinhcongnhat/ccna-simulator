import { SAFETY_LIMITS, type Id, type PhysicalDevice, type PhysicalTopology, type Rack, type Stand } from '@ccna-sim/contracts';
import { getDeviceProfile } from '@ccna-sim/device-catalog';

/** The desks and the camera poles: where they stand on the floor, and who is on them. */

/** A desk: everything on it stands in one row facing the viewer, with shelves above it, so nothing hides anything. */
export const BENCH = { surfaceMm: 737, pitchMm: 640, tierMm: 560, gapMm: 460, minColumns: 2, maxColumns: 10, tiers: 3, backMm: 330, frontMm: 270, boardMm: 32 } as const;
/** Cameras hang on poles, a little in front of the desk unless somebody moves them, so they look at the fronts of everything. */
export const POLE = { perPole: 3, topMm: 1880, stepMm: 430, radiusMm: 36, heightMm: 2060, gapMm: 430, pitchMm: 640, frontMm: 560, baseMm: 300 } as const;
/** How far from the row of racks (or the first desk) something may be put: to the wall behind it, and towards the viewer. */
export const FLOOR = { backMm: 2500, frontMm: 4200, sideMm: 6000 } as const;
/** Between two things on the floor. */
const APART_MM = 40;

export interface Desk {
  id: Id;
  leftMm: number;
  /** The middle line the devices stand on. */
  zMm: number;
  columns: number;
  tiers: number;
  items: readonly Id[];
  /** At every place who lies on whom, from the board up. */
  rows: readonly (readonly Id[])[];
}
export interface Pole {
  id: Id;
  xMm: number;
  zMm: number;
  items: readonly Id[];
}
export interface DeskSlot {
  desk: number;
  column: number;
  tier: number;
  /** In a pile: how many lie under it, and how high above the board that is. */
  level?: number;
  liftMm?: number;
}
export interface BenchLayout {
  /** Nobody arranged the room yet: there is one desk beside the racks, with poles next to it as needed. */
  auto: boolean;
  desks: readonly Desk[];
  posts: readonly Pole[];
  /** Who stands where: `desk` counts in `desks`. */
  slots: ReadonlyMap<Id, DeskSlot>;
  /** Which camera hangs where: `pole` counts in `posts`, level 0 is the highest. */
  poles: ReadonlyMap<Id, { pole: number; level: number }>;
}

/** Cameras are mounted on a pole, everything else that is not in a rack stands on a desk. */
export const hangs = (profileId: string) => getDeviceProfile(profileId)?.category === 'camera';
const isComputer = (d: PhysicalDevice) => ['pc', 'laptop'].includes(getDeviceProfile(d.profileId)?.category ?? '');
const columnsOf = (s: Stand) => s.columns ?? 4;

/** Highest a pile may be: it stays under the shelf above. */
export const MAX_PILE_MM = 8 * 47;
/** One on top of the other, with its feet in between. */
const FEET_MM = 2.2;
/** Flat machines with a chassis for the rack can lie on each other. */
export const pileable = (profileId: string): boolean => {
  const profile = getDeviceProfile(profileId);
  return Boolean(profile?.rackMountable) && ['switch', 'router', 'firewall', 'server', 'wlc'].includes(profile!.category);
};
const heightMm = (profileId: string) => (getDeviceProfile(profileId)?.heightU ?? 1) * SAFETY_LIMITS.UNIT_HEIGHT_MM + FEET_MM;
export function pileHeightMm(state: Pick<PhysicalTopology, 'devices'>, row: readonly Id[]): number {
  return row.reduce((sum, id) => sum + heightMm(state.devices.find((d) => d.id === id)?.profileId ?? ''), 0);
}
/** Who is on it, place by place: the one at the bottom, then what lies on top. */
export const rowsOf = (s: Stand): Id[][] => s.items.map((id) => [id, ...(s.piles?.[id] ?? [])]);
export function withRows(s: Stand, rows: readonly (readonly Id[])[]): Stand {
  const full = rows.filter((r) => r.length);
  const { piles: _was, ...rest } = s;
  void _was;
  const piles = Object.fromEntries(full.flatMap(([id, ...top]) => (top.length ? [[id!, top] as const] : [])));
  return { ...rest, items: full.map((r) => r[0]!), ...(Object.keys(piles).length ? { piles } : {}) };
}
/** How many lie under a device that is part of a pile; undefined when it is not in one. */
export function liftOf(s: Stand, id: Id): number | undefined {
  const row = rowsOf(s).find((r) => r.length > 1 && r.includes(id));
  return row?.indexOf(id);
}
/** How many go on it before another one is needed. */
export const roomOn = (s: Stand) => (s.kind === 'pole' ? POLE.perPole : columnsOf(s) * BENCH.tiers);

function looseOf(state: PhysicalTopology): Record<Stand['kind'], PhysicalDevice[]> {
  const mounted = new Set(state.placements.map((p) => p.deviceId));
  const all = state.devices.filter((d) => !mounted.has(d.id));
  const rest = all.filter((d) => !hangs(d.profileId));
  // Computers get the desk itself, the others the shelves.
  return { desk: [...rest.filter(isComputer), ...rest.filter((d) => !isComputer(d))], pole: all.filter((d) => hangs(d.profileId)) };
}

/** A piece of the floor. */
export interface Footprint {
  left: number;
  right: number;
  back: number;
  front: number;
}
const DESK_SIDE = 30;
export function standFootprint(stand: Pick<Stand, 'kind' | 'at' | 'columns'>): Footprint {
  const [x, z] = stand.at;
  if (stand.kind === 'pole') return { left: x - POLE.baseMm / 2, right: x + POLE.baseMm / 2, back: z - POLE.baseMm / 2, front: z + POLE.baseMm / 2 };
  const half = ((stand.columns ?? 4) * BENCH.pitchMm) / 2 + DESK_SIDE;
  return { left: x - half, right: x + half, back: z - BENCH.backMm, front: z + BENCH.frontMm };
}
export function rackFootprint(rack: Rack): Footprint {
  const angle = (rack.rotationDeg * Math.PI) / 180;
  const [sin, cos] = [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
  const [w, d] = [(rack.widthMm * cos + rack.depthMm * sin) / 2, (rack.widthMm * sin + rack.depthMm * cos) / 2];
  const [x, , z] = rack.positionMm;
  return { left: x - w, right: x + w, back: z - d, front: z + d };
}
const meet = (a: Footprint, b: Footprint, apart = APART_MM) => a.left < b.right + apart && a.right > b.left - apart && a.back < b.front + apart && a.front > b.back - apart;

/** The line everything stands on until it is moved: the fronts of the racks and of the desk are in one plane. */
function rowOf(state: Pick<PhysicalTopology, 'racks'>, stands: readonly Stand[] = []): number {
  const first = state.racks[0];
  return first ? first.positionMm[2] + first.depthMm / 2 - BENCH.frontMm : stands.find((s) => s.kind === 'desk')?.at[1] ?? 0;
}

/** Everything in the room as nobody arranged it. */
function autoStands(state: PhysicalTopology): Stand[] {
  const loose = looseOf(state);
  const put = new Map(state.deskOrder?.map((id, i) => [id, i]));
  if (put.size) {
    const rank = (d: PhysicalDevice) => put.get(d.id) ?? Infinity;
    for (const row of [loose.desk, loose.pole]) row.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
  }
  const columns = Math.min(BENCH.maxColumns, Math.max(BENCH.minColumns, loose.desk.filter(isComputer).length, Math.ceil(loose.desk.length / 2)));
  const right = state.racks.length ? Math.max(...state.racks.map((r) => r.positionMm[0] + r.widthMm / 2)) : -BENCH.gapMm;
  const z = rowOf(state);
  const out: Stand[] = [];
  let edge = right;
  // Without a rack the desk is where everything goes, so it is there from the start.
  if (loose.desk.length || !state.racks.length) {
    out.push({ id: 'desk-1', kind: 'desk', at: [right + BENCH.gapMm + (columns * BENCH.pitchMm) / 2, z], columns, items: loose.desk.map((d) => d.id) });
    edge = right + BENCH.gapMm + columns * BENCH.pitchMm;
  }
  for (let i = 0; i * POLE.perPole < loose.pole.length; i++)
    out.push({ id: `pole-${i + 1}`, kind: 'pole', at: [edge + POLE.gapMm + i * POLE.pitchMm, z + BENCH.frontMm + POLE.frontMm], items: loose.pole.slice(i * POLE.perPole, (i + 1) * POLE.perPole).map((d) => d.id) });
  return out;
}

/** A free spot for one more, at the end of the row. */
export function freeFloor(state: Pick<PhysicalTopology, 'racks'>, stands: readonly Stand[], kind: Stand['kind'], columns = 4): Stand['at'] {
  const all = [...state.racks.map(rackFootprint), ...stands.map(standFootprint)];
  const row = rowOf(state, stands);
  if (!all.length) return kind === 'desk' ? [(columns * BENCH.pitchMm) / 2, row] : [0, row + BENCH.frontMm + POLE.frontMm];
  const right = Math.max(...all.map((f) => f.right));
  const last = stands.reduce<Stand | undefined>((best, s) => (!best || s.at[0] > best.at[0] ? s : best), undefined);
  if (kind === 'desk') return [Math.round(right + BENCH.gapMm - DESK_SIDE + (columns * BENCH.pitchMm) / 2), row];
  return [Math.round(right + (last?.kind === 'pole' ? POLE.pitchMm : POLE.gapMm + POLE.baseMm / 2) - POLE.baseMm / 2), stands.filter((s) => s.kind === 'pole').at(-1)?.at[1] ?? row + BENCH.frontMm + POLE.frontMm];
}

/** What stands in the way of a desk or a pole at this spot: the id of a rack or of another stand. */
export function inTheWay(state: Pick<PhysicalTopology, 'racks'>, stands: readonly Stand[], stand: Pick<Stand, 'id' | 'kind' | 'at' | 'columns'>): Id | undefined {
  const mine = standFootprint(stand);
  return state.racks.find((r) => meet(rackFootprint(r), mine))?.id ?? stands.find((s) => s.id !== stand.id && meet(standFootprint(s), mine))?.id;
}

/** How far a desk or a pole may be moved, in mm: across the room and into it. */
export function floorLimits(state: Pick<PhysicalTopology, 'racks'>, stands: readonly Stand[]): Footprint {
  const all = [...state.racks.map(rackFootprint), ...stands.map(standFootprint)];
  const row = rowOf(state);
  const [left, right] = all.length ? [Math.min(...all.map((f) => f.left)), Math.max(...all.map((f) => f.right))] : [-1000, 1000];
  // The floor reaches as far as the racks do, whatever row they are in.
  const deep = state.racks.map(rackFootprint);
  return { left: left - FLOOR.sideMm, right: right + FLOOR.sideMm, back: Math.min(row, ...deep.map((f) => f.back)) - FLOOR.backMm, front: Math.max(row, ...deep.map((f) => f.front)) + FLOOR.frontMm };
}

/** The room as it was arranged, with everybody in it: who left is taken off, who has no place yet gets one. */
function settled(state: PhysicalTopology, given: readonly Stand[]): readonly Stand[] {
  const loose = looseOf(state);
  const waiting = { desk: new Set(loose.desk.map((d) => d.id)), pole: new Set(loose.pole.map((d) => d.id)) };
  let stands = given.map((s): Stand => {
    const before = rowsOf(s);
    const rows = before.map((r) => r.filter((id) => waiting[s.kind].delete(id)));
    return rows.every((r, i) => r.length === before[i]!.length) ? s : withRows(s, rows);
  });
  for (const kind of ['desk', 'pole'] as const) {
    const left = [...waiting[kind]];
    left.forEach((id, n) => {
      const mine = stands.filter((s) => s.kind === kind);
      // Where there is most room: on the desk itself before a shelf, on an empty pole before a full one.
      const level = (s: Stand) => (kind === 'desk' ? Math.floor(s.items.length / columnsOf(s)) : s.items.length);
      const free = mine.filter((s) => s.items.length < roomOn(s)).sort((a, b) => level(a) - level(b))[0];
      let to = free;
      if (!to && stands.length < SAFETY_LIMITS.MAX_STANDS) {
        const columns = kind === 'desk' ? Math.min(BENCH.maxColumns, Math.max(3, Math.ceil((left.length - n) / 2))) : undefined;
        let i = 1;
        while (stands.some((s) => s.id === `${kind}-${i}`)) i++;
        to = { id: `${kind}-${i}`, kind, at: freeFloor(state, stands, kind, columns), ...(columns ? { columns } : {}), items: [] };
        stands = [...stands, to];
      }
      to ??= mine.at(-1);
      if (to) stands = stands.map((s) => (s.id === to.id ? { ...s, items: [...s.items, id] } : s));
    });
  }
  return stands.length === given.length && stands.every((s, i) => s === given[i]) ? given : stands;
}

/** Every desk and pole in the room, whoever arranged them. */
export const standsOf = (state: PhysicalTopology): readonly Stand[] => (state.stands ? settled(state, state.stands) : autoStands(state));

/** Writes down who got which place since the last change, so nobody moves later on by themselves. */
export function withSettled(state: PhysicalTopology): PhysicalTopology {
  if (!state.stands) return state;
  const stands = settled(state, state.stands);
  return stands === state.stands ? state : { ...state, stands: [...stands] };
}

/** New racks need room: the desks and poles move on together until nothing is in the way. */
export function madeRoom(state: PhysicalTopology): PhysicalTopology {
  if (!state.stands?.length) return state;
  const racks = state.racks.map(rackFootprint);
  let by = 0;
  for (let again = true; again; ) {
    again = false;
    for (const s of state.stands) {
      const f = standFootprint({ ...s, at: [s.at[0] + by, s.at[1]] });
      const hit = racks.find((r) => meet(r, f));
      if (!hit) continue;
      by += hit.right - f.left + (s.kind === 'desk' ? BENCH.gapMm - DESK_SIDE : POLE.gapMm);
      again = true;
    }
  }
  return by ? { ...state, stands: state.stands.map((s) => ({ ...s, at: [s.at[0] + by, s.at[1]] })) } : state;
}

const layouts = new WeakMap<PhysicalTopology, BenchLayout>();
/** Who stands where: as they were put; else computers on the desk, the rest beside them while there is room, then on the shelves. */
export function benchLayout(state: PhysicalTopology): BenchLayout {
  const known = layouts.get(state);
  if (known) return known;
  const [desks, posts]: [Desk[], Pole[]] = [[], []];
  const slots = new Map<Id, DeskSlot>();
  const poles = new Map<Id, { pole: number; level: number }>();
  for (const s of standsOf(state)) {
    if (s.kind === 'pole') {
      s.items.forEach((id, level) => poles.set(id, { pole: posts.length, level }));
      posts.push({ id: s.id, xMm: s.at[0], zMm: s.at[1], items: s.items });
      continue;
    }
    const columns = columnsOf(s);
    const rows = rowsOf(s);
    rows.forEach((row, i) => {
      const at = { desk: desks.length, column: i % columns, tier: Math.floor(i / columns) };
      row.forEach((id, level) => slots.set(id, level ? { ...at, level, liftMm: pileHeightMm(state, row.slice(0, level)) } : at));
    });
    desks.push({ id: s.id, leftMm: s.at[0] - (columns * BENCH.pitchMm) / 2, zMm: s.at[1], columns, tiers: Math.max(1, Math.ceil(s.items.length / columns)), items: s.items, rows });
  }
  const layout: BenchLayout = { auto: !state.stands, desks, posts, slots, poles };
  layouts.set(state, layout);
  return layout;
}

/** The lab with one desk or pole somewhere else, without asking whether it may stand there. */
export const withStandAt = (state: PhysicalTopology, id: Id, at: Stand['at']): PhysicalTopology => ({ ...state, stands: standsOf(state).map((s) => (s.id === id ? { ...s, at } : s)) });
