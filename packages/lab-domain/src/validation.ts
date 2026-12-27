import {
  SAFETY_LIMITS,
  type CableMedia,
  type CableSegment,
  type DevicePlacement,
  type DomainError,
  type PhysicalTopology,
  type PortRef,
} from '@ccna-sim/contracts';
import { getDeviceProfile, portsOf } from '@ccna-sim/device-catalog';
import { portWorldAnchorMm, resolveDevicePortSpec } from './geometry';
import { mediaNow } from './optics';
import { portKey, resolvePhysicalPaths } from './path-resolver';
import { MAX_STACKED, STACK_CABLE_MM, stackOf } from './stacks';

export type ValidationResult = { ok: true } | { ok: false; error: DomainError };

/** Returns all occupied U integers for a given placement. */
export function occupiedUnitsOf(placement: Pick<DevicePlacement, 'startU' | 'heightU'>): number[] {
  const out: number[] = [];
  for (let u = placement.startU; u < placement.startU + placement.heightU; u++) out.push(u);
  return out;
}

/** Validates placing or moving a device into a rack slot without overlap, bounds, or depth violation. */
export function validateRackPlacement(
  state: PhysicalTopology,
  placement: DevicePlacement,
  ignoreDeviceId?: string,
): ValidationResult {
  const device = state.devices.find((d) => d.id === placement.deviceId);
  if (!device) {
    return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${placement.deviceId}" not found.` } };
  }
  const profile = getDeviceProfile(device.profileId);
  if (!profile) {
    return {
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: `Profile "${device.profileId}" not found.` },
    };
  }
  if (!profile.rackMountable || profile.heightU <= 0) {
    return {
      ok: false,
      error: {
        code: 'DEVICE_NOT_RACK_MOUNTABLE',
        message: `${device.hostname} (${profile.displayName}) is an external/desktop device and cannot be rack-mounted.`,
      },
    };
  }
  const rack = state.racks.find((r) => r.id === placement.rackId);
  if (!rack) {
    return { ok: false, error: { code: 'RACK_NOT_FOUND', message: `Rack "${placement.rackId}" not found.` } };
  }
  const heightU = profile.heightU;
  const endU = placement.startU + heightU - 1;
  if (!Number.isInteger(placement.startU) || placement.startU < 1 || endU > rack.units) {
    return {
      ok: false,
      error: {
        code: 'RACK_OUT_OF_BOUNDS',
        message: `Placement U${placement.startU}–U${endU} exceeds ${rack.label} capacity (1–${rack.units}U).`,
      },
    };
  }
  if (profile.depthMm > rack.depthMm) {
    return {
      ok: false,
      error: {
        code: 'RACK_DEPTH_EXCEEDED',
        message: `${device.hostname} depth (${profile.depthMm}mm) exceeds ${rack.label} depth (${rack.depthMm}mm).`,
      },
    };
  }

  const wantedUnits = new Set(occupiedUnitsOf({ startU: placement.startU, heightU }));
  for (const rU of rack.reservedU) {
    if (wantedUnits.has(rU)) {
      return {
        ok: false,
        error: {
          code: 'RACK_RESERVED_U',
          message: `Slot U${rU} in ${rack.label} is reserved and unavailable.`,
        },
      };
    }
  }

  // Conservative MVP collision check: reject any overlapping U in the same rack across front/rear.
  for (const existing of state.placements) {
    if (existing.rackId !== placement.rackId) continue;
    if (existing.deviceId === placement.deviceId || existing.deviceId === ignoreDeviceId) continue;
    for (const u of occupiedUnitsOf(existing)) {
      if (wantedUnits.has(u)) {
        const blocker = state.devices.find((d) => d.id === existing.deviceId)?.hostname ?? existing.deviceId;
        return {
          ok: false,
          error: {
            code: 'RACK_OVERLAP',
            message: `Slot U${u} in ${rack.label} is already occupied by ${blocker}.`,
            details: { rackId: rack.id, unit: u, occupiedBy: existing.deviceId },
          },
        };
      }
    }
  }

  return { ok: true };
}

/** Validates connecting a cable between two physical ports with full media, role, occupancy, and loop checks. */
export function validateCableConnect(state: PhysicalTopology, cable: CableSegment): ValidationResult {
  if (state.cables.length >= SAFETY_LIMITS.MAX_CABLES) {
    return {
      ok: false,
      error: { code: 'LIMIT_EXCEEDED', message: `Maximum cable limit (${SAFETY_LIMITS.MAX_CABLES}) reached.` },
    };
  }
  if (state.cables.some((c) => c.id === cable.id)) {
    return { ok: false, error: { code: 'DUPLICATE_ID', message: `Cable ID "${cable.id}" already exists.` } };
  }

  const devA = state.devices.find((d) => d.id === cable.a.deviceId);
  const devB = state.devices.find((d) => d.id === cable.b.deviceId);
  if (!devA || !devB) {
    return {
      ok: false,
      error: { code: 'ENDPOINT_NOT_FOUND', message: 'One or both cable endpoints reference a missing device.' },
    };
  }
  const portA = resolveDevicePortSpec(devA, cable.a.portId);
  const portB = resolveDevicePortSpec(devB, cable.b.portId);
  if (!portA || !portB) {
    return {
      ok: false,
      error: {
        code: 'ENDPOINT_NOT_FOUND',
        message: `Port not found on ${!portA ? devA.hostname : devB.hostname}.`,
      },
    };
  }

  if (!portA.supported || !portB.supported) {
    const bad = !portA.supported ? `${devA.hostname}:${portA.label} (${portA.unsupportedReason ?? 'unsupported'})` : `${devB.hostname}:${portB.label} (${portB.unsupportedReason ?? 'unsupported'})`;
    return {
      ok: false,
      error: { code: 'PORT_UNSUPPORTED', message: `Cannot cable unsupported port: ${bad}.` },
    };
  }

  // Canonicalize port references for same-port / occupancy checks
  const normKeyA = `${devA.id}::${portA.id}`;
  const normKeyB = `${devB.id}::${portB.id}`;
  if (normKeyA === normKeyB) {
    return {
      ok: false,
      error: { code: 'SAME_PORT', message: `Cannot connect ${devA.hostname}:${portA.label} to itself.` },
    };
  }

  // Reject same-device direct cable for active network/console/power devices (and same patch panel direct self-loop)
  if (devA.id === devB.id) {
    return {
      ok: false,
      error: {
        code: 'SAME_DEVICE',
        message: `Cannot connect two ports on the same device (${devA.hostname}).`,
      },
    };
  }

  // Single-socket occupancy check
  for (const existing of state.cables) {
    const exDevA = state.devices.find((d) => d.id === existing.a.deviceId);
    const exDevB = state.devices.find((d) => d.id === existing.b.deviceId);
    const exPortA = exDevA ? resolveDevicePortSpec(exDevA, existing.a.portId) : undefined;
    const exPortB = exDevB ? resolveDevicePortSpec(exDevB, existing.b.portId) : undefined;
    const ekA = exPortA ? `${existing.a.deviceId}::${exPortA.id}` : portKey(existing.a);
    const ekB = exPortB ? `${existing.b.deviceId}::${exPortB.id}` : portKey(existing.b);

    if (ekA === normKeyA || ekB === normKeyA) {
      return {
        ok: false,
        error: {
          code: 'PORT_OCCUPIED',
          message: `Port ${devA.hostname}:${portA.label} is already occupied by cable "${existing.label || existing.id}". Disconnect it first.`,
        },
      };
    }
    if (ekA === normKeyB || ekB === normKeyB) {
      return {
        ok: false,
        error: {
          code: 'PORT_OCCUPIED',
          message: `Port ${devB.hostname}:${portB.label} is already occupied by cable "${existing.label || existing.id}". Disconnect it first.`,
        },
      };
    }
  }

  // A QSFP plug is twice as wide as an SFP one: a direct attach cable has the same plug at both ends.
  if (cable.media === 'sfp-dac' && (portA.cage === 'qsfp28') !== (portB.cage === 'qsfp28') && portA.connector === 'sfp' && portB.connector === 'sfp') {
    return {
      ok: false,
      error: { code: 'WRONG_MEDIA', message: `${devA.hostname}:${portA.label} (${portA.cage ?? 'sfp'}) and ${devB.hostname}:${portB.label} (${portB.cage ?? 'sfp'}) take modules of different sizes.` },
    };
  }
  if(cable.media==='sfp-dac' && (devA.optics?.[portA.id]||devB.optics?.[portB.id])){
    return {ok:false,error:{code:'WRONG_MEDIA',message:'Remove optical modules before installing the SFP DAC.'}};
  }
  // Media & role compatibility checks
  if (!mediaNow(devA, portA).includes(cable.media) || !mediaNow(devB, portB).includes(cable.media)) {
    return {
      ok: false,
      error: {
        code: 'WRONG_MEDIA',
        message: `Cable media "${cable.media}" is incompatible with ${devA.hostname}:${portA.label} (${portA.connector}) or ${devB.hostname}:${portB.label} (${portB.connector}).`,
      },
    };
  }

  if (cable.media === 'console') {
    if (portA.role !== 'console' || portB.role !== 'console') {
      return {
        ok: false,
        error: { code: 'ROLE_MISMATCH', message: 'Console cable must connect two console ports.' },
      };
    }
    return { ok: true };
  }

  if (cable.media === 'power') {
    if (portA.role !== 'power' || portB.role !== 'power') {
      return {
        ok: false,
        error: { code: 'ROLE_MISMATCH', message: 'Power cable must connect a PDU outlet to a device PSU input.' },
      };
    }
    const validPair =
      (portA.connector === 'iec-c13' && portB.connector === 'iec-c14') ||
      (portA.connector === 'iec-c14' && portB.connector === 'iec-c13');
    if (!validPair) {
      return {
        ok: false,
        error: {
          code: 'WRONG_MEDIA',
          message: 'Power cable requires one PDU outlet (IEC-C13) and one device PSU input (IEC-C14).',
        },
      };
    }
    return { ok: true };
  }

  if (cable.media === 'stack') {
    if (portA.role !== 'stack' || portB.role !== 'stack')
      return { ok: false, error: { code: 'ROLE_MISMATCH', message: 'A stack cable joins the stack ports of two switches.' } };
    // The ring runs from STACK 2 of one switch to STACK 1 of the next, as in the installation guides.
    if (portA.id === portB.id)
      return { ok: false, error: { code: 'STACK_PORTS', message: `Plug ${portA.label} of one switch into ${portA.id === 'stack1' ? 'STACK 2' : 'STACK 1'} of the other.` } };
    const [mine, theirs] = [stackOf(state, devA.id), stackOf(state, devB.id)];
    if (mine && theirs && mine !== theirs && mine.members.length + theirs.members.length > MAX_STACKED)
      return { ok: false, error: { code: 'STACK_TOO_MANY', message: `A stack has at most ${MAX_STACKED} switches.` } };
    const [from, to] = [portWorldAnchorMm(state, cable.a), portWorldAnchorMm(state, cable.b)];
    if (from && to && Math.hypot(...from.positionMm.map((v, i) => v - to.positionMm[i]!)) > STACK_CABLE_MM)
      return { ok: false, error: { code: 'STACK_TOO_FAR', message: 'The longest stack cable is 3 m. Move the switches closer together.' } };
    return { ok: true };
  }

  // Data cable (network / passive)
  const validDataRole = (role: string) => role === 'network' || role === 'passive';
  if (!validDataRole(portA.role) || !validDataRole(portB.role)) {
    return {
      ok: false,
      error: {
        code: 'ROLE_MISMATCH',
        message: 'Ethernet/fiber data cables can only connect network or passive patch panel ports.',
      },
    };
  }

  // Two active ports form a path of one cable: there is no patch panel to loop or branch through.
  if (portA.role === 'network' && portB.role === 'network') return { ok: true };

  // Simulate candidate physical graph to catch passive loops, self-device loops through patch panels, or mixed media!
  const candidateState: PhysicalTopology = {
    ...state,
    cables: [...state.cables, cable],
  };
  const resolved = resolvePhysicalPaths(candidateState);
  const offending = resolved.invalid.find((p) => p.segmentIds.includes(cable.id));
  if (offending?.diagnostic) {
    return { ok: false, error: offending.diagnostic };
  }

  return { ok: true };
}

/** Returns all compatible unoccupied target ports for a given source port and selected cable media. */
export function getCompatibleFreePorts(
  state: PhysicalTopology,
  source: PortRef,
  media: CableMedia,
): PortRef[] {
  const out: PortRef[] = [];
  for (const device of state.devices) {
    for (const port of portsOf(device)) {
      const candidate: CableSegment = {
        id: '__probe__',
        a: source,
        b: { deviceId: device.id, portId: port.id },
        media,
        label: '',
        color: '#2563eb',
        routeWaypoints: [],
        createdAt: 0,
        virtualSynthesized: false,
      };
      if (validateCableConnect(state, candidate).ok) {
        out.push({ deviceId: device.id, portId: port.id });
      }
    }
  }
  return out;
}
