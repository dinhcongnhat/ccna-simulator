import { kitConfigs } from './kit-configs';
import type {
  BasicCommand,
  CableMedia,
  CableSegment,
  CageType,
  DomainError,
  Id,
  MountFace,
  OpticSpec,
  PhysicalDevice,
  PhysicalTopology,
  PortRef,
  PortSpec,
} from '@ccna-sim/contracts';
import { getDeviceProfile, portsOf } from '@ccna-sim/device-catalog';
import { resolveDevicePortSpec } from './geometry';
import { CAGE_RATES, cageOfPort, gradeOf, jointOf, moduleFor, opticIn, rateOf, sameCageSize, type Joint } from './optics';
import { portKey } from './path-resolver';
import { POLE, benchLayout, rowsOf, standsOf } from './stands';
import { occupiedUnitsOf, validateCableConnect, validateRackPlacement, type ValidationResult } from './validation';

/** Everything the rack screen works out before it sends a command: cable choice, free slots, group moves, ready-made racks. */

const probe = (a: PortRef, b: PortRef, media: CableMedia): CableSegment => ({
  id: '__probe__',
  a,
  b,
  media,
  label: '',
  color: '#2563eb',
  routeWaypoints: [],
  createdAt: 0,
  virtualSynthesized: false,
});

const isData = (p: PortSpec) => p.role === 'network' || p.role === 'passive';

/** Switch ports are wired MDI-X, everything else MDI: like to like takes a crossover. */
const isMdix = (d: PhysicalDevice) => getDeviceProfile(d.profileId)?.category === 'switch';

type OpticCommand = Extract<BasicCommand, { type: 'device.optic' }>;
interface Fit {
  media: CableMedia;
  /** Modules that have to go in or come out first. */
  optics: OpticCommand[];
}

const copperBetween = (a: PhysicalDevice, pa: PortSpec, b: PhysicalDevice, pb: PortSpec): CableMedia =>
  pa.role === 'network' && pb.role === 'network' && isMdix(a) === isMdix(b) ? 'copper-crossover' : 'copper-straight';

/**
 * The cable between two ports, of the kind asked for or the one a technician would reach for, with the
 * modules it needs: an RJ45 module where a cage meets a socket, a pair of modules for a fiber, none for
 * a direct attach cable. Modules that already fit stay in.
 */
export function fitPorts(a: PhysicalDevice, pa: PortSpec, b: PhysicalDevice, pb: PortSpec, want?: CableMedia): Fit | undefined {
  for (const role of ['console', 'power', 'stack'] as const)
    if (pa.role === role && pb.role === role) return !want || want === role ? { media: role, optics: [] } : undefined;
  if (!isData(pa) || !isData(pb) || want === 'console' || want === 'power' || want === 'stack') return undefined;
  const [ca, cb] = [cageOfPort(pa), cageOfPort(pb)];
  const [oa, ob] = [opticIn(a, pa), opticIn(b, pb)];
  const put = (d: PhysicalDevice, p: PortSpec, fiber: OpticSpec | null): OpticCommand[] =>
    (opticIn(d, p) ?? null) === fiber ? [] : [{ type: 'device.optic', deviceId: d.id, portId: p.id, fiber }];
  const copperWanted = want === 'copper-straight' || want === 'copper-crossover';
  if (!ca || !cb || copperWanted || (!want && oa && ob && jointOf(oa) === 't' && jointOf(ob) === 't')) {
    if (want && !copperWanted) return undefined;
    const socket = (d: PhysicalDevice, p: PortSpec, cage: CageType | undefined, now: OpticSpec | undefined) =>
      cage && !(now && jointOf(now) === 't') ? put(d, p, moduleFor(cage, 't', 1_000)!) : [];
    return { media: want ?? copperBetween(a, pa, b, pb), optics: [...socket(a, pa, ca, oa), ...socket(b, pb, cb, ob)] };
  }
  const lead = [oa, ob].find((o) => o && jointOf(o) !== 't');
  if (want === 'sfp-dac' || (!want && !lead && sameCageSize(ca, cb)))
    return sameCageSize(ca, cb) ? { media: 'sfp-dac', optics: [...put(a, pa, null), ...put(b, pb, null)] } : undefined;
  const joint: Joint = want ? (want === 'fiber-sm' ? 'sm' : 'mm') : lead ? jointOf(lead) : 'mm';
  // A module for long distances asks for its like across.
  const grade = lead && jointOf(lead) === joint ? gradeOf(lead) : joint;
  // Rates to try: of the modules that are in already, then the fastest both cages have.
  const rates = [
    ...(oa && jointOf(oa) === joint ? [rateOf(oa, ca)] : []),
    ...(ob && jointOf(ob) === joint ? [rateOf(ob, cb)] : []),
    ...CAGE_RATES[ca],
  ];
  const mbps = rates.find((r) => moduleFor(ca, grade, r) && moduleFor(cb, grade, r));
  if (!mbps) return undefined;
  return { media: joint === 'sm' ? 'fiber-sm' : 'fiber-mm', optics: [...put(a, pa, moduleFor(ca, grade, mbps)!), ...put(b, pb, moduleFor(cb, grade, mbps)!)] };
}

/** The lab as it is with those modules in. */
const withOptics = (state: PhysicalTopology, optics: OpticCommand[]): PhysicalTopology =>
  optics.length === 0
    ? state
    : {
        ...state,
        devices: state.devices.map((d) => {
          const mine = optics.filter((o) => o.deviceId === d.id);
          if (!mine.length) return d;
          const next = { ...d.optics };
          for (const o of mine) {
            if (o.fiber) next[o.portId] = o.fiber;
            else delete next[o.portId];
          }
          return { ...d, optics: next };
        }),
      };

export type CableSuggestion = { ok: true; media: CableMedia; optics: OpticCommand[] } | { ok: false; error: DomainError };

/** The cable that fits two ports with the modules it needs, or the reason why none does. */
export function suggestCable(state: PhysicalTopology, a: PortRef, b: PortRef, want?: CableMedia): CableSuggestion {
  const da = state.devices.find((d) => d.id === a.deviceId);
  const db = state.devices.find((d) => d.id === b.deviceId);
  const pa = da && resolveDevicePortSpec(da, a.portId);
  const pb = db && resolveDevicePortSpec(db, b.portId);
  if (!da || !db || !pa || !pb)
    return { ok: false, error: { code: 'ENDPOINT_NOT_FOUND', message: 'One of the two ports no longer exists.' } };
  const fit = fitPorts(da, pa, db, pb, want);
  // With no fitting cable, the ordinary check still finds the more telling reason first (occupied, same device).
  const check = validateCableConnect(withOptics(state, fit?.optics ?? []), probe(a, b, fit?.media ?? want ?? pa.media[0] ?? 'copper-straight'));
  if (!check.ok && (fit || want || !['WRONG_MEDIA', 'ROLE_MISMATCH'].includes(check.error.code))) return check;
  return fit
    ? { ok: true, ...fit }
    : {
        ok: false,
        error: { code: want ? 'WRONG_MEDIA' : 'ROLE_MISMATCH', message: `${da.hostname}:${pa.label} and ${db.hostname}:${pb.label} take different cables.` },
      };
}

/** Plugs a cable between two ports, fitting the modules it needs first. */
export function planCable(state: PhysicalTopology, a: PortRef, b: PortRef, cableId: Id, want?: CableMedia, label?: string): Plan & { media?: CableMedia; optics?: OpticCommand[] } {
  const fit = suggestCable(state, a, b, want);
  if (!fit.ok) return fit;
  return { ok: true, media: fit.media, optics: fit.optics, commands: [...fit.optics, { type: 'cable.connect', cableId, a, b, media: fit.media, label }] };
}

export const withoutCable = (state: PhysicalTopology, cableId?: Id): PhysicalTopology =>
  cableId ? { ...state, cables: state.cables.filter((c) => c.id !== cableId) } : state;

/** Every free port that can take the other end of a cable from `source`, with the cable for it. */
export function cableTargets(state: PhysicalTopology, source: PortRef, media?: CableMedia): Map<string, CableMedia> {
  const out = new Map<string, CableMedia>();
  const from = state.devices.find((d) => d.id === source.deviceId);
  const pa = from && resolveDevicePortSpec(from, source.portId);
  if (!from || !pa) return out;
  const taken = new Set(state.cables.flatMap((c) => [portKey(c.a), portKey(c.b)]));
  for (const device of state.devices) {
    if (device.id === from.id) continue;
    for (const port of portsOf(device)) {
      const ref = { deviceId: device.id, portId: port.id };
      if (!port.supported || taken.has(portKey(ref))) continue;
      const fit = fitPorts(from, pa, device, port, media);
      if (fit && validateCableConnect(withOptics(state, fit.optics), probe(source, ref, fit.media)).ok) out.set(portKey(ref), fit.media);
    }
  }
  return out;
}

/** Can this hardware go here? `what` is a device already in the lab, or a catalog profile. */
export function checkSlot(
  state: PhysicalTopology,
  what: { deviceId: Id } | { profileId: Id },
  slot: { rackId: Id; startU: number; mountFace: MountFace },
): ValidationResult {
  if ('deviceId' in what) {
    if (state.placements.find((p) => p.deviceId === what.deviceId)?.locked)
      return { ok: false, error: { code: 'DEVICE_LOCKED', message: 'Placement is locked. Unlock it before moving.' } };
    return validateRackPlacement(state, { ...slot, deviceId: what.deviceId, heightU: 1, locked: false });
  }
  const profile = getDeviceProfile(what.profileId);
  const ghost: PhysicalDevice = {
    id: '__ghost__',
    hostname: profile?.displayName ?? what.profileId,
    profileId: what.profileId,
    logicalPosition: { x: 0, y: 0 },
    powerSwitchOn: true,
    powerMode: 'virtual-default',
  };
  return validateRackPlacement({ ...state, devices: [...state.devices, ghost] }, { ...slot, deviceId: ghost.id, heightU: 1, locked: false });
}

type Plan = { ok: true; commands: BasicCommand[] } | { ok: false; error: DomainError };

/** Moves mounted devices together by `delta` U (up is positive), as one undoable step. */
export function planShift(state: PhysicalTopology, ids: Id[], delta: number): Plan {
  const group = state.placements.filter((p) => ids.includes(p.deviceId));
  const locked = group.find((p) => p.locked);
  if (locked) {
    const name = state.devices.find((d) => d.id === locked.deviceId)?.hostname ?? locked.deviceId;
    return { ok: false, error: { code: 'DEVICE_LOCKED', message: `${name} placement is locked. Unlock it before moving.` } };
  }
  const rest = { ...state, placements: state.placements.filter((p) => !group.includes(p)) };
  for (const p of group) {
    const check = validateRackPlacement(rest, { ...p, startU: p.startU + delta });
    if (!check.ok) return check;
  }
  // The leading device moves first, so the group never runs into itself.
  const ordered = [...group].sort((a, b) => (b.startU - a.startU) * Math.sign(delta));
  return {
    ok: true,
    commands: ordered.map((p) => ({
      type: 'device.place',
      deviceId: p.deviceId,
      rackId: p.rackId,
      startU: p.startU + delta,
      mountFace: p.mountFace,
    })),
  };
}

/** One step up or down. A single device jumps over whatever is in the way to the next slot it fits. */
export function planNudge(state: PhysicalTopology, ids: Id[], direction: 1 | -1): Plan {
  const first = planShift(state, ids, direction);
  if (first.ok || first.error.code !== 'RACK_OVERLAP' || ids.length > 1) return first;
  for (let step = 2; step <= 52; step++) {
    const next = planShift(state, ids, direction * step);
    if (next.ok) return next;
    if (next.error.code === 'RACK_OUT_OF_BOUNDS') break;
  }
  return first;
}

/** Trades the places of two mounted devices of the same height. */
export function planSwap(state: PhysicalTopology, a: Id, b: Id): Plan | undefined {
  const pa = state.placements.find((p) => p.deviceId === a);
  const pb = state.placements.find((p) => p.deviceId === b);
  if (!pa || !pb || a === b || pa.locked || pb.locked || pa.heightU !== pb.heightU) return undefined;
  const place = (deviceId: Id, at: typeof pa): BasicCommand => ({
    type: 'device.place',
    deviceId,
    rackId: at.rackId,
    startU: at.startU,
    mountFace: at.mountFace,
  });
  const lifted = { ...state, placements: state.placements.filter((p) => p !== pa && p !== pb) };
  for (const [deviceId, at] of [[a, pb], [b, pa]] as const) {
    if (!validateRackPlacement(lifted, { ...at, deviceId }).ok) return undefined;
  }
  return { ok: true, commands: [{ type: 'device.unplace', deviceId: a }, place(b, pa), place(a, pb)] };
}

/** What only makes sense inside a cabinet. */
export const RACK_ONLY: readonly string[] = ['cable-manager', 'blank-panel'];

/**
 * Takes cabinets away. What was in them goes to the desk with its cables and configuration; what
 * only belongs in a cabinet, and has no ports, goes with it.
 */
export function planWithoutRacks(state: PhysicalTopology, rackIds: readonly Id[] = state.racks.map((r) => r.id)): BasicCommand[] {
  const extras = state.placements.filter((p) => {
    const device = state.devices.find((d) => d.id === p.deviceId);
    return rackIds.includes(p.rackId) && RACK_ONLY.includes(getDeviceProfile(device?.profileId ?? '')?.category ?? '');
  });
  return [
    ...extras.map((p): BasicCommand => ({ type: 'device.remove', deviceId: p.deviceId })),
    ...rackIds.map((rackId): BasicCommand => ({ type: 'rack.delete', rackId })),
  ];
}

/** Puts a device at a place on the desk (counted from the left, a shelf at a time), taking it out of its rack first. */
export function planDesk(state: PhysicalTopology, deviceId: Id, index: number): Plan {
  const placement = state.placements.find((p) => p.deviceId === deviceId);
  if (placement?.locked) return { ok: false, error: { code: 'DEVICE_LOCKED', message: 'Placement is locked. Unlock it before moving.' } };
  const after = placement ? { ...state, placements: state.placements.filter((p) => p !== placement) } : state;
  const { slots, poles } = benchLayout(after);
  const [desk, hung] = [[...slots.keys()], [...poles.keys()]];
  // Cameras have an order of their own, on their poles.
  const now = poles.has(deviceId) ? hung : desk;
  const mine = now.filter((id) => id !== deviceId);
  mine.splice(Math.max(0, Math.min(mine.length, index)), 0, deviceId);
  const same = !placement && mine.every((id, i) => id === now[i]);
  const order = poles.has(deviceId) ? [...desk, ...mine] : [...mine, ...hung];
  return {
    ok: true,
    commands: [
      ...(placement ? [{ type: 'device.unplace', deviceId } as const] : []),
      ...(same ? [] : [{ type: 'desk.arrange', order } as const]),
    ],
  };
}

/** Puts a device at a place on this desk or pole, taking it out of its rack first. */
export function planStand(state: PhysicalTopology, deviceId: Id, standId: Id, place: number): Plan {
  const layout = benchLayout(state);
  // While nobody arranged the room only the order changes, and the desk still grows with what is on it.
  const pole = layout.posts.findIndex((p) => p.id === standId);
  if (layout.auto && (pole >= 0 || layout.desks.some((d) => d.id === standId))) return planDesk(state, deviceId, Math.max(0, pole) * POLE.perPole + place);
  const placement = state.placements.find((p) => p.deviceId === deviceId);
  if (placement?.locked) return { ok: false, error: { code: 'DEVICE_LOCKED', message: 'Placement is locked. Unlock it before moving.' } };
  const items = placement ? undefined : standsOf(state).find((s) => s.id === standId)?.items;
  const last = (items?.length ?? 0) - 1;
  if (items?.includes(deviceId) && items.indexOf(deviceId) === Math.min(place, last)) return { ok: true, commands: [] };
  return { ok: true, commands: [...(placement ? [{ type: 'device.unplace', deviceId } as const] : []), { type: 'stand.put', deviceId, standId, place }] };
}

/** Puts a device (with what lies on it) on top of another one, taking it out of its rack first. */
export function planPile(state: PhysicalTopology, deviceId: Id, onto: Id): Plan {
  const placement = state.placements.find((p) => p.deviceId === deviceId);
  if (placement?.locked) return { ok: false, error: { code: 'DEVICE_LOCKED', message: 'Placement is locked. Unlock it before moving.' } };
  const row = placement ? undefined : standsOf(state).flatMap(rowsOf).find((r) => r.includes(deviceId));
  if (row && row[row.indexOf(deviceId) - 1] === onto) return { ok: true, commands: [] };
  return { ok: true, commands: [...(placement ? [{ type: 'device.unplace', deviceId } as const] : []), { type: 'stand.pile', deviceId, onto }] };
}

/** The stack cables still missing to close a ring through these switches, in this order. */
export function planRing(state: PhysicalTopology, ids: readonly Id[], newId: () => Id): Plan {
  const used = new Set(state.cables.flatMap((c) => [c.a, c.b]).map((e) => `${e.deviceId}::${e.portId}`));
  const commands: BasicCommand[] = [];
  ids.forEach((id, i) => {
    const [a, b] = [{ deviceId: id, portId: 'stack2' }, { deviceId: ids[(i + 1) % ids.length]!, portId: 'stack1' }];
    if (![a, b].some((e) => used.has(`${e.deviceId}::${e.portId}`))) commands.push({ type: 'cable.connect', cableId: newId(), a, b, media: 'stack' });
  });
  return { ok: true, commands };
}

/** The free slot nearest to `near` that this device fits in. */
export function nearestSlot(
  state: PhysicalTopology,
  what: { deviceId: Id } | { profileId: Id },
  rackId: Id,
  mountFace: MountFace,
  near: number,
): number | undefined {
  const units = state.racks.find((r) => r.id === rackId)?.units ?? 0;
  return Array.from({ length: units }, (_, i) => i + 1)
    .sort((x, y) => Math.abs(x - near) - Math.abs(y - near))
    .find((startU) => checkSlot(state, what, { rackId, startU, mountFace }).ok);
}

/** The same hardware again, optics included, in the nearest free slot. With `spec`, its configuration comes along. */
export function planDuplicate(state: PhysicalTopology, deviceId: Id, newId: Id, spec?: Record<string, unknown>): BasicCommand[] {
  const source = state.devices.find((d) => d.id === deviceId);
  if (!source) return [];
  const at = state.placements.find((p) => p.deviceId === deviceId);
  const what = { profileId: source.profileId };
  const startU = at && nearestSlot(state, what, at.rackId, at.mountFace, at.startU - at.heightU);
  return [
    {
      type: 'device.create',
      deviceId: newId,
      profileId: source.profileId,
      powerMode: source.powerMode,
      placement: at && startU ? { rackId: at.rackId, startU, mountFace: at.mountFace } : undefined,
    },
    ...(source.modules ?? []).map((module): BasicCommand => ({ type: 'device.addModule', deviceId: newId, module })),
    ...(source.icon ? [{ type: 'device.icon', deviceId: newId, icon: source.icon } as const] : []),
    ...Object.entries(source.optics ?? {}).map(
      ([portId, fiber]): BasicCommand => ({ type: 'device.optic', deviceId: newId, portId, fiber }),
    ),
    ...(spec ? [{ type: 'device.configure', deviceId: newId, spec } as const] : []),
  ];
}

/** Moves one end of a cable to another port, keeping its label, or gives the reason why it cannot. */
export function planReplug(state: PhysicalTopology, cableId: Id, from: PortRef, to: PortRef): Plan {
  const cable = state.cables.find((c) => c.id === cableId);
  if (!cable) return { ok: false, error: { code: 'CABLE_NOT_FOUND', message: `Cable "${cableId}" not found.` } };
  const other = portKey(cable.a) === portKey(from) ? cable.b : cable.a;
  const free = withoutCable(state, cableId);
  // The same cable goes over if it fits; otherwise the right one for the new port takes its place.
  const own = suggestCable(free, other, to, cable.media);
  const same = own.ok;
  const fit = own.ok ? own : suggestCable(free, other, to);
  if (!fit.ok) return fit;
  const commands: BasicCommand[] = [
    { type: 'cable.disconnect', cableId },
    ...fit.optics,
    { type: 'cable.connect', cableId, a: other, b: to, media: fit.media, label: cable.label, ...(same ? { color: cable.color } : {}) },
  ];
  if (cable.conditions && !['console', 'power', 'stack'].includes(fit.media))
    commands.push({ type: 'cable.setConditions', cableId, conditions: cable.conditions });
  return { ok: true, commands };
}

export type RackKit = 'small-office' | 'floor' | 'core' | 'security';

interface Kit {
  label: string;
  units: number;
  depthMm: number;
  frameType: 'open-frame' | 'closed-cabinet';
  /** key, profile, bottom U (none: on the bench), rear mounted. */
  devices: [key: string, profileId: string, startU?: number, rear?: boolean][];
  cables: [a: string, b: string][];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const patch = (panel: string, face: 'front' | 'rear', n: number) => `${panel}:${face}${String(n).padStart(2, '0')}`;

const KITS: Record<RackKit, Kit> = {
  'small-office': {
    label: 'OFFICE',
    units: 12,
    depthMm: 600,
    frameType: 'open-frame',
    devices: [
      ['pp', 'passive-patch-24', 12],
      ['cm', 'cable-manager-1u', 11],
      ['sw', 'generic-switch-24', 10],
      ['r', 'generic-router-1u', 8],
      ['pdu', 'rack-pdu-8', 1, true],
      ['pc1', 'generic-pc'],
      ['pc2', 'generic-pc'],
      ['ap', 'generic-ap'],
    ],
    cables: [
      ['r:eth0', 'sw:eth23'],
      ...['pc1', 'pc2', 'ap'].flatMap((end, i): [string, string][] => [
        [`${end}:eth0`, patch('pp', 'rear', i + 1)],
        [patch('pp', 'front', i + 1), `sw:eth${i}`],
      ]),
    ],
  },
  floor: {
    label: 'FLOOR',
    units: 24,
    depthMm: 800,
    frameType: 'closed-cabinet',
    devices: [
      ['pp1', 'passive-patch-24', 24],
      ['cm1', 'cable-manager-1u', 23],
      ['acc1', 'generic-switch-24', 22],
      ['pp2', 'passive-patch-24', 20],
      ['cm2', 'cable-manager-1u', 19],
      ['acc2', 'generic-switch-24', 18],
      ['dist', 'generic-core-switch-24', 15],
      ['r', 'generic-router-1u', 13],
      ['pdu', 'rack-pdu-8', 1, true],
      ['pc1', 'generic-pc'],
      ['pc2', 'generic-pc'],
      ['phone', 'generic-ip-phone'],
    ],
    cables: [
      ['acc1:sfp1', 'dist:sfp1'],
      ['acc2:sfp1', 'dist:sfp2'],
      ['r:eth0', 'dist:eth0'],
      ['pc1:eth0', patch('pp1', 'rear', 1)],
      [patch('pp1', 'front', 1), 'acc1:eth0'],
      ['phone:eth0', patch('pp1', 'rear', 2)],
      [patch('pp1', 'front', 2), 'acc1:eth1'],
      ['pc2:eth0', patch('pp2', 'rear', 1)],
      [patch('pp2', 'front', 1), 'acc2:eth0'],
    ],
  },
  core: {
    label: 'CORE',
    units: 42,
    depthMm: 1000,
    frameType: 'closed-cabinet',
    devices: [
      ['r1', 'generic-router-1u', 41],
      ['r2', 'generic-router-1u', 39],
      ['cm1', 'cable-manager-1u', 38],
      ['core1', 'generic-core-switch-24', 37],
      ['core2', 'generic-core-switch-24', 35],
      ['cm2', 'cable-manager-1u', 34],
      ['dist1', 'generic-switch-24', 33],
      ['dist2', 'generic-switch-24', 31],
      ['srv1', 'generic-server-2u', 20],
      ['srv2', 'generic-server-2u', 17],
      ['pdu1', 'rack-pdu-8', 2, true],
      ['pdu2', 'rack-pdu-8', 1, true],
    ],
    cables: [
      ['core1:sfp1', 'core2:sfp1'],
      ['r1:eth0', 'core1:eth0'],
      ['r2:eth0', 'core2:eth0'],
      ['r1:eth1', 'r2:eth1'],
      ...range(2).flatMap((i): [string, string][] => [
        [`dist${i + 1}:eth22`, `core1:eth${22 + i}`],
        [`dist${i + 1}:eth23`, `core2:eth${22 + i}`],
        [`srv${i + 1}:eth0`, `core${i + 1}:eth4`],
      ]),
    ],
  },
  security: {
    label: 'SECURITY',
    units: 24,
    depthMm: 1000,
    frameType: 'closed-cabinet',
    devices: [
      ['edge', 'generic-router-1u', 23],
      ['osw', 'generic-switch-8', 21],
      ['cm1', 'cable-manager-1u', 20],
      ['fw1', 'generic-firewall-1u', 19],
      ['fw2', 'generic-firewall-1u', 17],
      ['cm2', 'cable-manager-1u', 16],
      ['dsw', 'generic-switch-8', 15],
      ['core', 'generic-core-switch-24', 13],
      ['web', 'generic-server-2u', 8],
      ['pdu1', 'rack-pdu-8', 2, true],
      ['pdu2', 'rack-pdu-8', 1, true],
      ['pc', 'generic-pc'],
    ],
    cables: [
      ['edge:eth0', 'osw:eth0'],
      ...range(2).flatMap((i): [string, string][] => [
        [`fw${i + 1}:eth0`, `osw:eth${i + 1}`],
        [`fw${i + 1}:eth1`, `core:eth${i}`],
        [`fw${i + 1}:eth2`, `dsw:eth${i}`],
      ]),
      ['fw1:eth7', 'fw2:eth7'],
      ['web:eth0', 'dsw:eth2'],
      ['pc:eth0', 'core:eth4'],
    ],
  },
};

/**
 * A rack that is mounted and cabled. `prefix` keeps the new ids unique. With a `site` number the
 * devices also come configured, with addresses of that site; without one they are as new.
 */
export function planRackKit(state: PhysicalTopology, kit: RackKit, prefix: string, site?: number): { rackId: Id; commands: BasicCommand[] } {
  const spec = KITS[kit];
  const rackId = `${prefix}-rack`;
  const id = (key: string) => `${prefix}-${key}`;
  const right = Math.max(-300 - 80, ...state.racks.map((r) => r.positionMm[0] + r.widthMm / 2));
  let n = 1;
  while (state.racks.some((r) => r.label === `${spec.label} ${n}`)) n++;
  const row = state.devices.length;
  const commands: BasicCommand[] = [
    {
      type: 'rack.create',
      rackId,
      label: `${spec.label} ${n}`,
      units: spec.units,
      widthMm: 600,
      depthMm: spec.depthMm,
      positionMm: [right + 80 + 300, 0, state.racks[0]?.positionMm[2] ?? 0],
      rotationDeg: 0,
      frameType: spec.frameType,
      row: 0,
      column: Math.min(20, state.racks.length),
      reservedU: [],
    },
    ...spec.devices.map(([key, profileId, startU, rear], i): BasicCommand => ({
      type: 'device.create',
      deviceId: id(key),
      profileId,
      logicalPosition: { x: 80 + (i % 5) * 170, y: 100 + Math.floor(row / 5) * 140 + Math.floor(i / 5) * 140 },
      placement: startU ? { rackId, startU, mountFace: rear ? 'rear' : 'front' } : undefined,
    })),
  ];
  const profileOf = new Map(spec.devices.map(([key, profileId]) => [key, profileId]));
  const end = (text: string) => {
    const [key, portId] = text.split(':') as [string, string];
    const device = { id: id(key), hostname: key, profileId: profileOf.get(key)! } as PhysicalDevice;
    return { device, port: resolveDevicePortSpec(device, portId)!, ref: { deviceId: device.id, portId } };
  };
  spec.cables.forEach(([from, to], i) => {
    const a = end(from);
    const b = end(to);
    const fit = fitPorts(a.device, a.port, b.device, b.port);
    commands.push(...(fit?.optics ?? []), {
      type: 'cable.connect',
      cableId: `${prefix}-c${i + 1}`,
      a: a.ref,
      b: b.ref,
      media: fit?.media ?? 'copper-straight',
      label: `${from.split(':')[0]}-${to.split(':')[0]}`.toUpperCase(),
    });
  });
  if (site !== undefined) {
    for (const [key, spec] of Object.entries(kitConfigs(kit, site))) commands.push({ type: 'device.configure', deviceId: id(key), spec });
  }
  return { rackId, commands };
}

/** U range as printed on the rails, for messages: "U5" or "U5-U6". */
export function unitRange(placement: { startU: number; heightU: number }): string {
  const units = occupiedUnitsOf(placement);
  return units.length > 1 ? `U${units[0]}-U${units.at(-1)}` : `U${units[0]}`;
}
