import type {
  CableMedia,
  CableSegment,
  DomainError,
  Id,
  PassivePair,
  PhysicalDevice,
  PhysicalTopology,
  PortRef,
  ProjectedConsoleLink,
  ProjectedPowerLink,
  ResolvedPath,
} from '@ccna-sim/contracts';
import { getDeviceProfile, portsOf } from '@ccna-sim/device-catalog';
import { resolveDevicePortSpec } from './geometry';

export function portKey(ref: PortRef): string {
  return `${ref.deviceId}::${ref.portId}`;
}

export function canonicalEndpointPairKey(a: PortRef, b: PortRef): string {
  const ka = portKey(a);
  const kb = portKey(b);
  return ka < kb ? `${ka}<->${kb}` : `${kb}<->${ka}`;
}

/** Returns all active passive internal pairs (combining profile defaults + explicit topology passivePairs). */
export function collectEffectivePassivePairs(state: PhysicalTopology): PassivePair[] {
  const map = new Map<string, PassivePair>();
  for (const device of state.devices) {
    const profile = getDeviceProfile(device.profileId);
    if (!profile) continue;
    for (const pair of profile.internalPairs) {
      const a: PortRef = { deviceId: device.id, portId: pair.a };
      const b: PortRef = { deviceId: device.id, portId: pair.b };
      map.set(canonicalEndpointPairKey(a, b), { a, b });
    }
  }
  for (const pair of state.passivePairs) {
    map.set(canonicalEndpointPairKey(pair.a, pair.b), pair);
  }
  return [...map.values()];
}

export interface PhysicalPathResolutionResult {
  paths: ResolvedPath[];
  complete: ResolvedPath[];
  incomplete: ResolvedPath[];
  invalid: ResolvedPath[];
  segmentToPathId: Map<Id, Id>;
}

/**
 * Pure passive graph resolver:
 * Walks `active network port -> cable -> (passive port -> internal pair -> passive port -> cable)* -> active network port`.
 * - Console and power cables are strictly excluded from the Ethernet data graph.
 * - Patch panels are purely passive pass-throughs (zero phantom switch hops).
 * - Dangling patch cords remain visible as `incomplete` paths with zero engine links.
 * - Cycles, branching passive ports, and mixed incompatible media are rejected with diagnostic errors.
 */
export function resolvePhysicalPaths(state: PhysicalTopology): PhysicalPathResolutionResult {
  const deviceMap = new Map<Id, PhysicalDevice>(state.devices.map((d) => [d.id, d]));

  // Only data-plane cables (network / passive copper or fiber) participate in the Ethernet path graph.
  const dataCables = state.cables.filter((c) => !['console', 'power', 'stack'].includes(c.media));

  // Map portKey -> list of attached external data cables (should be <= 1 in valid state).
  const cablesByPort = new Map<string, CableSegment[]>();
  for (const cable of dataCables) {
    const ka = portKey(cable.a);
    const kb = portKey(cable.b);
    cablesByPort.set(ka, [...(cablesByPort.get(ka) ?? []), cable]);
    cablesByPort.set(kb, [...(cablesByPort.get(kb) ?? []), cable]);
  }

  // Map passive portKey -> its internal paired passive port(s) (must be <= 1 in valid state).
  const effectivePairs = collectEffectivePassivePairs(state);
  const internalPeers = new Map<string, PortRef[]>();
  for (const pair of effectivePairs) {
    const ka = portKey(pair.a);
    const kb = portKey(pair.b);
    internalPeers.set(ka, [...(internalPeers.get(ka) ?? []), pair.b]);
    internalPeers.set(kb, [...(internalPeers.get(kb) ?? []), pair.a]);
  }

  const paths: ResolvedPath[] = [];
  const complete: ResolvedPath[] = [];
  const incomplete: ResolvedPath[] = [];
  const invalid: ResolvedPath[] = [];
  const segmentToPathId = new Map<Id, Id>();
  const seenCompletePairs = new Set<string>();
  const visitedSegmentsGlobal = new Set<Id>();

  const portRoleOf = (ref: PortRef) => {
    const dev = deviceMap.get(ref.deviceId);
    if (!dev) return undefined;
    const spec = resolveDevicePortSpec(dev, ref.portId);
    return spec ? { dev, spec } : undefined;
  };

  const hopLabel = (ref: PortRef) => {
    const info = portRoleOf(ref);
    return info ? `${info.dev.hostname}:${info.spec.label}` : `${ref.deviceId}:${ref.portId}`;
  };

  // Walk from every active network port that has a committed data cable attached.
  for (const device of state.devices) {
    for (const portSpec of portsOf(device)) {
      if (portSpec.role !== 'network' || !portSpec.supported) continue;

      // Support alias IDs if cables reference semantic alias or canonical portId
      const matchingCables = findCablesForDevicePort(device, portSpec.id, cablesByPort);
      if (matchingCables.length === 0) continue;

      const startRef: PortRef = matchingCables[0]!.a.deviceId === device.id &&
        (matchingCables[0]!.a.portId === portSpec.id || device.portAliases?.[matchingCables[0]!.a.portId] === portSpec.id)
        ? matchingCables[0]!.a
        : matchingCables[0]!.b;

      if (matchingCables.length > 1) {
        const pathId = `path-invalid-${portKey(startRef)}`;
        const err: DomainError = {
          code: 'PORT_OCCUPIED',
          message: `Port ${hopLabel(startRef)} has multiple cables attached.`,
        };
        const rp: ResolvedPath = {
          pathId,
          status: 'invalid',
          segmentIds: matchingCables.map((c) => c.id),
          viaPatchPanels: [],
          hops: [hopLabel(startRef)],
          a: startRef,
          media: matchingCables[0]!.media,
          diagnostic: err,
        };
        paths.push(rp);
        invalid.push(rp);
        for (const c of matchingCables) {
          visitedSegmentsGlobal.add(c.id);
          segmentToPathId.set(c.id, pathId);
        }
        continue;
      }

      const walked = walkFromPort(startRef, matchingCables[0]!, cablesByPort, internalPeers, portRoleOf, hopLabel);

      if (walked.status === 'complete' && walked.b) {
        const pairKey = canonicalEndpointPairKey(walked.a, walked.b);
        if (seenCompletePairs.has(pairKey)) {
          continue;
        }
        seenCompletePairs.add(pairKey);
        paths.push(walked);
        complete.push(walked);
      } else if (walked.status === 'invalid') {
        if (!walked.segmentIds.every((id) => visitedSegmentsGlobal.has(id))) {
          paths.push(walked);
          invalid.push(walked);
        }
      } else {
        if (!walked.segmentIds.every((id) => visitedSegmentsGlobal.has(id))) {
          paths.push(walked);
          incomplete.push(walked);
        }
      }
      for (const segId of walked.segmentIds) {
        visitedSegmentsGlobal.add(segId);
        segmentToPathId.set(segId, walked.pathId);
      }
    }
  }

  // Catch any passive-only cable chains or passive loops that never touch an active network port!
  for (const cable of dataCables) {
    if (visitedSegmentsGlobal.has(cable.id)) continue;
    const walked = walkPassiveChainOrLoop(cable, cablesByPort, internalPeers, portRoleOf, hopLabel);
    paths.push(walked);
    if (walked.status === 'invalid') invalid.push(walked);
    else incomplete.push(walked);
    for (const segId of walked.segmentIds) {
      visitedSegmentsGlobal.add(segId);
      segmentToPathId.set(segId, walked.pathId);
    }
  }

  return { paths, complete, incomplete, invalid, segmentToPathId };
}

function findCablesForDevicePort(
  device: PhysicalDevice,
  canonicalPortId: string,
  cablesByPort: Map<string, CableSegment[]>,
): CableSegment[] {
  const out: CableSegment[] = [];
  const seen = new Set<string>();
  const direct = cablesByPort.get(`${device.id}::${canonicalPortId}`) ?? [];
  for (const c of direct) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  if (device.portAliases) {
    for (const [alias, target] of Object.entries(device.portAliases)) {
      if (target === canonicalPortId) {
        for (const c of cablesByPort.get(`${device.id}::${alias}`) ?? []) {
          if (!seen.has(c.id)) {
            seen.add(c.id);
            out.push(c);
          }
        }
      }
    }
  }
  return out;
}

function isCopperMedia(m: CableMedia): boolean {
  return m === 'copper-straight' || m === 'copper-crossover';
}

function isFiberMedia(m: CableMedia): boolean {
  return m === 'fiber-sm' || m === 'fiber-mm';
}

function mediaFamilyCompatible(a: CableMedia, b: CableMedia): boolean {
  if (isCopperMedia(a) && isCopperMedia(b)) return true;
  if (isFiberMedia(a) && isFiberMedia(b)) return a === b;
  return false;
}

/**
 * Combines copper segment wiring across passive straight-through patch panel chains:
 * An odd number of crossover segments yields a net crossover path; an even number (0, 2, ...) yields straight-through.
 */
function resolveEffectiveEngineCableType(medias: CableMedia[]): 'straight' | 'crossover' | 'fiber-sm' | 'fiber-mm' | 'sfp-dac' | undefined {
  const first = medias[0];
  if(first==='sfp-dac' && medias.length===1)return first;
  if ((first==='fiber-sm' || first==='fiber-mm') && medias.every(m=>m===first)) return first;
  if (medias.some((m) => !isCopperMedia(m))) return undefined;
  const crossoverCount = medias.filter((m) => m === 'copper-crossover').length;
  return crossoverCount % 2 === 1 ? 'crossover' : 'straight';
}

function walkFromPort(
  startRef: PortRef,
  firstCable: CableSegment,
  cablesByPort: Map<string, CableSegment[]>,
  internalPeers: Map<string, PortRef[]>,
  portRoleOf: (ref: PortRef) => { dev: PhysicalDevice; spec: NonNullable<ReturnType<typeof resolveDevicePortSpec>> } | undefined,
  hopLabel: (ref: PortRef) => string,
): ResolvedPath {
  const segmentIds: Id[] = [];
  const medias: CableMedia[] = [];
  const viaPatchPanels: Id[] = [];
  const hops: string[] = [hopLabel(startRef)];
  const visitedPorts = new Set<string>([portKey(startRef)]);

  let currentPort = startRef;
  let currentCable: CableSegment | undefined = firstCable;

  while (currentCable) {
    if (segmentIds.includes(currentCable.id)) {
      return {
        pathId: `path-loop-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0] ?? firstCable.media,
        diagnostic: {
          code: 'PATH_LOOP',
          message: `Cable loop detected along path ${hops.join(' → ')}.`,
        },
      };
    }

    // Check mixed media along passive chain
    if (medias.length > 0 && !mediaFamilyCompatible(medias[0]!, currentCable.media)) {
      segmentIds.push(currentCable.id);
      return {
        pathId: `path-mixed-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'MIXED_MEDIA_PATH',
          message: `Incompatible media "${currentCable.media}" mixed with "${medias[0]}" without an active media converter.`,
        },
      };
    }

    segmentIds.push(currentCable.id);
    medias.push(currentCable.media);

    const nextPort =
      portKey(currentCable.a) === portKey(currentPort) ? currentCable.b : currentCable.a;
    const nextKey = portKey(nextPort);

    if (visitedPorts.has(nextKey)) {
      return {
        pathId: `path-loop-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops: [...hops, hopLabel(nextPort)],
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'PATH_LOOP',
          message: `Passive path cycles back to ${hopLabel(nextPort)}.`,
        },
      };
    }
    visitedPorts.add(nextKey);
    hops.push(hopLabel(nextPort));

    const nextInfo = portRoleOf(nextPort);
    if (!nextInfo) {
      return {
        pathId: `path-missing-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'ENDPOINT_NOT_FOUND',
          message: `Missing endpoint ${nextPort.deviceId}:${nextPort.portId}.`,
        },
      };
    }

    // Reached another active network port -> COMPLETE PATH (check self-device rule & fiber engine support)
    if (nextInfo.spec.role === 'network') {
      if (nextPort.deviceId === startRef.deviceId) {
        return {
          pathId: `path-self-${segmentIds.join('_')}`,
          status: 'invalid',
          segmentIds,
          viaPatchPanels,
          hops,
          a: startRef,
          b: nextPort,
          media: medias[0]!,
          diagnostic: {
            code: 'SAME_DEVICE',
            message: `Path loops back onto the same active device (${nextInfo.dev.hostname}).`,
          },
        };
      }
      const engineCableType = resolveEffectiveEngineCableType(medias);
      if (!engineCableType) {
        return {
          pathId: `path-unsupported-${segmentIds.join('_')}`,
          status: 'invalid',
          segmentIds,
          viaPatchPanels,
          hops,
          a: startRef,
          b: nextPort,
          media: medias[0]!,
          diagnostic: {
            code: 'WRONG_MEDIA',
            message: `Media "${medias[0]}" is not supported for active engine Ethernet links.`,
          },
        };
      }
      const pairKey = canonicalEndpointPairKey(startRef, nextPort);
      // Canonicalize endpoint ordering so pathId is deterministic regardless of walk start
      const orderedForward = portKey(startRef) < portKey(nextPort);
      return {
        pathId: `path:${pairKey}`,
        status: 'complete',
        segmentIds: orderedForward ? segmentIds : [...segmentIds].reverse(),
        viaPatchPanels: orderedForward ? viaPatchPanels : [...viaPatchPanels].reverse(),
        hops: orderedForward ? hops : [...hops].reverse(),
        a: orderedForward ? startRef : nextPort,
        b: orderedForward ? nextPort : startRef,
        media: engineCableType === 'sfp-dac' || engineCableType === 'fiber-sm' || engineCableType === 'fiber-mm' ? engineCableType : engineCableType === 'crossover' ? 'copper-crossover' : 'copper-straight',
        engineCableType,
      };
    }

    // Must be a passive port -> traverse internal 1-to-1 pair
    if (nextInfo.spec.role !== 'passive') {
      return {
        pathId: `path-role-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'ROLE_MISMATCH',
          message: `Data cable terminated on non-network/non-passive port ${hopLabel(nextPort)} (${nextInfo.spec.role}).`,
        },
      };
    }

    const peers = internalPeers.get(nextKey) ?? [];
    if (peers.length > 1) {
      return {
        pathId: `path-branch-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'PASSIVE_BRANCH',
          message: `Passive port ${hopLabel(nextPort)} has multiple internal pairs (branching forbidden).`,
        },
      };
    }
    if (peers.length === 0) {
      return {
        pathId: `path-incomplete-${segmentIds.join('_')}`,
        status: 'incomplete',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
      };
    }

    if (!viaPatchPanels.includes(nextPort.deviceId)) {
      viaPatchPanels.push(nextPort.deviceId);
    }

    const pairedPassivePort = peers[0]!;
    const pairedKey = portKey(pairedPassivePort);
    if (visitedPorts.has(pairedKey)) {
      return {
        pathId: `path-loop-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds,
        viaPatchPanels,
        hops: [...hops, hopLabel(pairedPassivePort)],
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'PATH_LOOP',
          message: `Passive internal pair loops back to ${hopLabel(pairedPassivePort)}.`,
        },
      };
    }
    visitedPorts.add(pairedKey);
    hops.push(hopLabel(pairedPassivePort));

    const outwardCables = cablesByPort.get(pairedKey) ?? [];
    if (outwardCables.length > 1) {
      return {
        pathId: `path-occupied-${segmentIds.join('_')}`,
        status: 'invalid',
        segmentIds: [...segmentIds, ...outwardCables.map((c) => c.id)],
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
        diagnostic: {
          code: 'PORT_OCCUPIED',
          message: `Passive port ${hopLabel(pairedPassivePort)} has multiple external cables attached.`,
        },
      };
    }
    if (outwardCables.length === 0) {
      // Dangling patch cord terminating on patch panel (valid physical state, NO engine link!)
      return {
        pathId: `path-incomplete-${segmentIds.join('_')}`,
        status: 'incomplete',
        segmentIds,
        viaPatchPanels,
        hops,
        a: startRef,
        media: medias[0]!,
      };
    }

    currentPort = pairedPassivePort;
    currentCable = outwardCables[0]!;
  }

  return {
    pathId: `path-incomplete-${segmentIds.join('_')}`,
    status: 'incomplete',
    segmentIds,
    viaPatchPanels,
    hops,
    a: startRef,
    media: medias[0] ?? firstCable.media,
  };
}

/** Detects passive-only dangling chains and passive-to-passive loops. */
function walkPassiveChainOrLoop(
  seedCable: CableSegment,
  cablesByPort: Map<string, CableSegment[]>,
  internalPeers: Map<string, PortRef[]>,
  _portRoleOf: (ref: PortRef) => { dev: PhysicalDevice; spec: NonNullable<ReturnType<typeof resolveDevicePortSpec>> } | undefined,
  hopLabel: (ref: PortRef) => string,
): ResolvedPath {
  const segmentIds: Id[] = [seedCable.id];
  const viaPatchPanels: Id[] = [];
  const visitedCables = new Set<Id>([seedCable.id]);
  const visitedPorts = new Set<string>([portKey(seedCable.a), portKey(seedCable.b)]);
  const hops: string[] = [hopLabel(seedCable.a), hopLabel(seedCable.b)];

  let isLoop = false;
  const frontier: PortRef[] = [seedCable.a, seedCable.b];

  while (frontier.length > 0) {
    const port = frontier.pop()!;
    if (!viaPatchPanels.includes(port.deviceId)) viaPatchPanels.push(port.deviceId);
    const peers = internalPeers.get(portKey(port)) ?? [];
    for (const peer of peers) {
      const pk = portKey(peer);
      if (visitedPorts.has(pk)) {
        isLoop = true;
        continue;
      }
      visitedPorts.add(pk);
      const nextCables = cablesByPort.get(pk) ?? [];
      for (const nc of nextCables) {
        if (visitedCables.has(nc.id)) {
          isLoop = true;
          continue;
        }
        visitedCables.add(nc.id);
        segmentIds.push(nc.id);
        const other = portKey(nc.a) === pk ? nc.b : nc.a;
        const ok = portKey(other);
        hops.push(hopLabel(other));
        if (visitedPorts.has(ok)) {
          isLoop = true;
        } else {
          visitedPorts.add(ok);
          frontier.push(other);
        }
      }
    }
  }

  if (isLoop) {
    return {
      pathId: `path-passive-loop-${segmentIds.join('_')}`,
      status: 'invalid',
      segmentIds,
      viaPatchPanels,
      hops,
      a: seedCable.a,
      b: seedCable.b,
      media: seedCable.media,
      diagnostic: {
        code: 'PATH_LOOP',
        message: `Closed passive patch loop detected (${hops.join(' → ')}).`,
      },
    };
  }

  return {
    pathId: `path-passive-dangling-${segmentIds.join('_')}`,
    status: 'incomplete',
    segmentIds,
    viaPatchPanels,
    hops,
    a: seedCable.a,
    b: seedCable.b,
    media: seedCable.media,
  };
}

export interface ResolvedPowerDeviceState {
  powered: boolean;
  sourceSummary: string;
  connectedPduFeeds: number;
  activePduFeeds: number;
}

export interface PowerGraphResolution {
  devicePower: Map<Id, ResolvedPowerDeviceState>;
  powerLinks: ProjectedPowerLink[];
}

/**
 * Pure power graph resolver:
 * - Power cables connect a PDU outlet (`iec-c13`) to a device PSU (`iec-c14`).
 * - A PDU supplies power on an outlet iff `pdu.powerSwitchOn` and `pdu.pduOutlets?.[portId] !== false`.
 * - Plugging a cord in puts a device in `physical-pdu` mode for good, so pulling the last cord turns it off.
 * - If a device uses `physical-pdu` mode OR has at least one power cable plugged in OR `state.requirePhysicalPower` is true:
 *     device is powered iff `device.powerSwitchOn && activePduFeeds >= 1` (dual-PSU redundancy supported!).
 * - Otherwise (`virtual-default` with no power cables): powered iff `device.powerSwitchOn`, explicitly labeled as virtual bench power.
 */
export function resolvePowerGraph(state: PhysicalTopology): PowerGraphResolution {
  const deviceMap = new Map(state.devices.map((d) => [d.id, d]));
  const powerCables = state.cables.filter((c) => c.media === 'power');
  const powerLinks: ProjectedPowerLink[] = [];
  const feedsByDevice = new Map<Id, { connected: number; active: number; sources: string[] }>();

  for (const cable of powerCables) {
    const da = deviceMap.get(cable.a.deviceId);
    const db = deviceMap.get(cable.b.deviceId);
    if (!da || !db) continue;
    const pa = resolveDevicePortSpec(da, cable.a.portId);
    const pb = resolveDevicePortSpec(db, cable.b.portId);
    if (!pa || !pb || pa.role !== 'power' || pb.role !== 'power') continue;

    const aIsPdu = pa.connector === 'iec-c13';
    const pduDev = aIsPdu ? da : db;
    const pduPort = aIsPdu ? cable.a.portId : cable.b.portId;
    const targetDev = aIsPdu ? db : da;
    const targetPort = aIsPdu ? cable.b.portId : cable.a.portId;

    const outletEnabled = pduDev.pduOutlets?.[pduPort] !== false;
    const deliveringPower = pduDev.powerSwitchOn && outletEnabled;

    powerLinks.push({
      cableId: cable.id,
      pduDeviceId: pduDev.id,
      pduPortId: pduPort,
      targetDeviceId: targetDev.id,
      targetPortId: targetPort,
      deliveringPower,
    });

    const cur = feedsByDevice.get(targetDev.id) ?? { connected: 0, active: 0, sources: [] };
    cur.connected += 1;
    if (deliveringPower) {
      cur.active += 1;
      cur.sources.push(`${pduDev.hostname}:${pduPort}`);
    }
    feedsByDevice.set(targetDev.id, cur);
  }

  const devicePower = new Map<Id, ResolvedPowerDeviceState>();
  for (const dev of state.devices) {
    const profile = getDeviceProfile(dev.profileId);
    if (!profile || profile.engineFactoryKey === null) {
      // Passive/infrastructure (patch panel, cable manager, blank, PDU itself)
      const isPdu = profile?.category === 'pdu';
      devicePower.set(dev.id, {
        powered: isPdu ? dev.powerSwitchOn : true,
        sourceSummary: isPdu ? (dev.powerSwitchOn ? 'Rack Mains ON' : 'Master Breaker OFF') : 'Passive (No Power)',
        connectedPduFeeds: 0,
        activePduFeeds: 0,
      });
      continue;
    }

    const feed = feedsByDevice.get(dev.id) ?? { connected: 0, active: 0, sources: [] };
    const enforcePhysical =
      state.requirePhysicalPower || dev.powerMode === 'physical-pdu' || feed.connected > 0;

    if (enforcePhysical) {
      const powered = dev.powerSwitchOn && feed.active > 0;
      const sourceSummary = !dev.powerSwitchOn
        ? 'Device Switch OFF'
        : feed.connected === 0
          ? 'No PSU Power Cable'
          : feed.active === 0
            ? 'PDU Feed OFF'
            : `PDU Active (${feed.sources.join(', ')})`;
      devicePower.set(dev.id, {
        powered,
        sourceSummary,
        connectedPduFeeds: feed.connected,
        activePduFeeds: feed.active,
      });
    } else {
      devicePower.set(dev.id, {
        powered: dev.powerSwitchOn,
        sourceSummary: dev.powerSwitchOn ? 'Virtual Bench Power (Default)' : 'Device Switch OFF',
        connectedPduFeeds: 0,
        activePduFeeds: 0,
      });
    }
  }

  return { devicePower, powerLinks };
}

/** Pure console cable graph resolver (never creates Ethernet links). */
export function resolveConsoleGraph(state: PhysicalTopology): ProjectedConsoleLink[] {
  const deviceMap = new Map(state.devices.map((d) => [d.id, d]));
  const out: ProjectedConsoleLink[] = [];

  for (const cable of state.cables) {
    if (cable.media !== 'console') continue;
    const da = deviceMap.get(cable.a.deviceId);
    const db = deviceMap.get(cable.b.deviceId);
    if (!da || !db) continue;
    const pa = getDeviceProfile(da.profileId);
    const pb = getDeviceProfile(db.profileId);
    const aIsHost =
      pa?.category === 'pc' ||
      pa?.category === 'laptop' ||
      pa?.category === 'camera' ||
      pa?.category === 'printer' ||
      pa?.category === 'voip' ||
      pa?.category === 'server';
    const host = aIsHost ? { dev: da, portId: cable.a.portId } : { dev: db, portId: cable.b.portId };
    const target = aIsHost ? { dev: db, portId: cable.b.portId } : { dev: da, portId: cable.a.portId };
    out.push({
      cableId: cable.id,
      hostDeviceId: host.dev.id,
      hostPortId: host.portId,
      targetDeviceId: target.dev.id,
      targetPortId: target.portId,
    });
  }
  return out;
}
