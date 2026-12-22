import { kitConfigs } from './kit-configs';
import type {
  BasicCommand,
  CableMedia,
  CableSegment,
  DomainError,
  Id,
  MountFace,
  PhysicalDevice,
  PhysicalTopology,
  PortRef,
  PortSpec,
} from '@ccna-sim/contracts';
import { getDeviceProfile } from '@ccna-sim/device-catalog';
import { resolveDevicePortSpec } from './geometry';
import { portKey } from './path-resolver';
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

function pickMedia(a: PhysicalDevice, pa: PortSpec, b: PhysicalDevice, pb: PortSpec): CableMedia | undefined {
  if (pa.role === 'console' && pb.role === 'console') return 'console';
  if (pa.role === 'power' && pb.role === 'power') return 'power';
  if (!isData(pa) || !isData(pb)) return undefined;
  if (pa.connector === 'sfp' && pb.connector === 'sfp') {
    const fiber = a.optics?.[pa.id] ?? b.optics?.[pb.id];
    return fiber ? (fiber.startsWith('sm') ? 'fiber-sm' : 'fiber-mm') : 'sfp-dac';
  }
  const wanted: CableMedia =
    pa.role === 'network' && pb.role === 'network' && isMdix(a) === isMdix(b) ? 'copper-crossover' : 'copper-straight';
  return pa.media.includes(wanted) && pb.media.includes(wanted) ? wanted : undefined;
}

export type CableSuggestion = { ok: true; media: CableMedia } | { ok: false; error: DomainError };

/** The cable that fits two ports, or the reason why none does. */
export function suggestCable(state: PhysicalTopology, a: PortRef, b: PortRef): CableSuggestion {
  const da = state.devices.find((d) => d.id === a.deviceId);
  const db = state.devices.find((d) => d.id === b.deviceId);
  const pa = da && resolveDevicePortSpec(da, a.portId);
  const pb = db && resolveDevicePortSpec(db, b.portId);
  if (!da || !db || !pa || !pb)
    return { ok: false, error: { code: 'ENDPOINT_NOT_FOUND', message: 'One of the two ports no longer exists.' } };
  const media = pickMedia(da, pa, db, pb);
  // With no fitting cable, the ordinary check still finds the more telling reason first (occupied, same device).
  const check = validateCableConnect(state, probe(a, b, media ?? pa.media[0] ?? 'copper-straight'));
  if (!check.ok && (media || !['WRONG_MEDIA', 'ROLE_MISMATCH'].includes(check.error.code))) return check;
  return media
    ? { ok: true, media }
    : {
        ok: false,
        error: { code: 'ROLE_MISMATCH', message: `${da.hostname}:${pa.label} and ${db.hostname}:${pb.label} take different cables.` },
      };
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
    for (const port of getDeviceProfile(device.profileId)?.ports ?? []) {
      const ref = { deviceId: device.id, portId: port.id };
      if (!port.supported || taken.has(portKey(ref))) continue;
      const fit = media ?? pickMedia(from, pa, device, port);
      if (fit && port.media.includes(fit) && validateCableConnect(state, probe(source, ref, fit)).ok) out.set(portKey(ref), fit);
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
  const same = validateCableConnect(free, probe(other, to, cable.media)).ok;
  const fit = same ? ({ ok: true, media: cable.media } as const) : suggestCable(free, other, to);
  if (!fit.ok) return fit;
  const commands: BasicCommand[] = [
    { type: 'cable.disconnect', cableId },
    { type: 'cable.connect', cableId, a: other, b: to, media: fit.media, label: cable.label, ...(same ? { color: cable.color } : {}) },
  ];
  if (cable.conditions && fit.media !== 'console' && fit.media !== 'power')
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
    commands.push({
      type: 'cable.connect',
      cableId: `${prefix}-c${i + 1}`,
      a: a.ref,
      b: b.ref,
      media: pickMedia(a.device, a.port, b.device, b.port) ?? 'copper-straight',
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
