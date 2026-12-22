import { IpDevice, L3Device, PROBE_CHECKS, Router, Switch, evaluate, type Check } from '@ccna-sim/engine';
import {
  ADAPTER_REVISION,
  PINNED_UPSTREAM_COMMIT,
  type AcademyObjective,
  type LabGradeReport,
  type NormalizedObjectiveResult,
  type PhysicalTopology,
} from '@ccna-sim/contracts';
import {
  occupiedUnitsOf,
  resolveConsoleGraph,
  resolveDevicePortSpec,
  resolvePhysicalPaths,
  resolvePowerGraph,
} from '@ccna-sim/lab-domain';
import type { EngineAdapter } from './adapter';

function canonicalRefKey(state: PhysicalTopology, deviceId: string, portId: string): string {
  const dev = state.devices.find((d) => d.id === deviceId);
  if (!dev) return `${deviceId}::${portId}`;
  const spec = resolveDevicePortSpec(dev, portId);
  return `${deviceId}::${spec?.id ?? portId}`;
}

/**
 * Evaluates strictly typed Academy grading objectives (physical + logical + protocol behavior).
 * Zero eval/JS execution; never mutates learner configuration on read-only checks.
 */
export function gradeAcademyObjectives(
  adapter: EngineAdapter,
  state: PhysicalTopology,
  objectives: AcademyObjective[],
  options: { mode?: 'practice' | 'authoritative-exam'; runProbes?: boolean } = {},
): LabGradeReport {
  const mode = options.mode ?? 'practice';
  const runProbes = options.runProbes ?? true;
  const pathRes = resolvePhysicalPaths(state);
  const powerRes = resolvePowerGraph(state);
  const consoleLinks = resolveConsoleGraph(state);
  const devMap = new Map(state.devices.map((d) => [d.id, d]));

  const results: NormalizedObjectiveResult[] = objectives.map((obj) => {
    const title = obj.titleVi ?? obj.title ?? obj.id;
    const max = obj.points;
    const pass = (observed: string): NormalizedObjectiveResult => ({
      objectiveId: obj.id,
      title,
      status: 'pass',
      earned: max,
      max,
      observed,
    });
    const fail = (observed: string): NormalizedObjectiveResult => ({
      objectiveId: obj.id,
      title,
      status: 'fail',
      earned: 0,
      max,
      observed,
      hint: mode === 'practice' ? obj.hint : undefined,
    });

    try {
      const check = obj.check;
      switch (check.type) {
        case 'physicalPath': {
          const ka = canonicalRefKey(state, check.from.deviceId, check.from.portId);
          const kb = canonicalRefKey(state, check.to.deviceId, check.to.portId);
          const match = pathRes.complete.find((p) => {
            if (!p.b) return false;
            const pa = canonicalRefKey(state, p.a.deviceId, p.a.portId);
            const pb = canonicalRefKey(state, p.b.deviceId, p.b.portId);
            const endsMatch = (pa === ka && pb === kb) || (pa === kb && pb === ka);
            if (!endsMatch) return false;
            return check.via.every((ppId) => p.viaPatchPanels.includes(ppId));
          });
          if (check.expectConnected) {
            return match
              ? pass(`Complete physical path verified: ${match.hops.join(' → ')}`)
              : fail(
                  `No complete physical path found between ${check.from.deviceId}:${check.from.portId} and ${check.to.deviceId}:${check.to.portId}${check.via.length ? ` via ${check.via.join(', ')}` : ''}.`,
                );
          }
          return !match
            ? pass('Verified no active physical path exists between endpoints.')
            : fail(`Unexpected active physical path found: ${match.hops.join(' → ')}.`);
        }

        case 'portConnection': {
          const ka = canonicalRefKey(state, check.a.deviceId, check.a.portId);
          const kb = canonicalRefKey(state, check.b.deviceId, check.b.portId);
          const found = state.cables.find((c) => {
            const ca = canonicalRefKey(state, c.a.deviceId, c.a.portId);
            const cb = canonicalRefKey(state, c.b.deviceId, c.b.portId);
            const ends = (ca === ka && cb === kb) || (ca === kb && cb === ka);
            return ends && (!check.media || c.media === check.media);
          });
          return found
            ? pass(`Direct cable ${found.label || found.id} (${found.media}) verified.`)
            : fail(`Expected direct cable between ${check.a.deviceId}:${check.a.portId} and ${check.b.deviceId}:${check.b.portId}.`);
        }

        case 'prohibitedConnection': {
          const ka = canonicalRefKey(state, check.a.deviceId, check.a.portId);
          const kb = check.b ? canonicalRefKey(state, check.b.deviceId, check.b.portId) : undefined;
          const found = state.cables.find((c) => {
            const ca = canonicalRefKey(state, c.a.deviceId, c.a.portId);
            const cb = canonicalRefKey(state, c.b.deviceId, c.b.portId);
            if (kb) return (ca === ka && cb === kb) || (ca === kb && cb === ka);
            return ca === ka || cb === ka;
          });
          return !found
            ? pass('No prohibited cable connection detected.')
            : fail(`Prohibited cable "${found.label || found.id}" is still connected.`);
        }

        case 'rackPlacement': {
          const p = state.placements.find((pl) => pl.deviceId === check.deviceId);
          if (!p) return fail(`Device ${check.deviceId} is not mounted in any rack.`);
          if (check.rackId && p.rackId !== check.rackId) {
            return fail(`Device ${check.deviceId} is in ${p.rackId}, expected ${check.rackId}.`);
          }
          if (check.minU !== undefined && p.startU < check.minU) {
            return fail(`Device ${check.deviceId} is at U${p.startU}, below minimum U${check.minU}.`);
          }
          if (check.maxU !== undefined && p.startU + p.heightU - 1 > check.maxU) {
            return fail(`Device ${check.deviceId} exceeds maximum U${check.maxU}.`);
          }
          return pass(`Mounted in ${p.rackId} at U${p.startU} (${p.mountFace}).`);
        }

        case 'noRackOverlap': {
          const occupied = new Map<string, string>();
          for (const p of state.placements) {
            for (const u of occupiedUnitsOf(p)) {
              const key = `${p.rackId}::${u}`;
              if (occupied.has(key)) {
                return fail(`Overlap at ${p.rackId} U${u} between ${occupied.get(key)} and ${p.deviceId}.`);
              }
              occupied.set(key, p.deviceId);
            }
          }
          return pass('All rack U placements are collision-free.');
        }

        case 'devicePower': {
          const pwr = powerRes.devicePower.get(check.deviceId);
          const actual = pwr?.powered ?? false;
          return actual === check.powered
            ? pass(`Device ${check.deviceId} power is ${actual ? 'ON' : 'OFF'} (${pwr?.sourceSummary ?? ''}).`)
            : fail(`Device ${check.deviceId} power is ${actual ? 'ON' : 'OFF'}, expected ${check.powered ? 'ON' : 'OFF'}.`);
        }

        case 'consoleConnected': {
          const match = consoleLinks.find(
            (c) =>
              (c.targetDeviceId === check.deviceId || c.hostDeviceId === check.deviceId) &&
              (!check.fromDeviceId || c.hostDeviceId === check.fromDeviceId || c.targetDeviceId === check.fromDeviceId),
          );
          return match
            ? pass(`Console cable ${match.cableId} connected to ${check.deviceId}.`)
            : fail(`No console cable connected to ${check.deviceId}.`);
        }

        case 'accessVlans': {
          const misses: string[] = [];
          for (const item of check.ports) {
            const pdev = devMap.get(item.port.deviceId);
            const eng = adapter.getEngineDevice(item.port.deviceId);
            const iface = pdev ? adapter.resolveInterface(pdev, item.port.portId) : undefined;
            if (!(eng instanceof Switch) || !iface) {
              misses.push(`${item.port.deviceId}:${item.port.portId} unresolved`);
              continue;
            }
            if (iface.mode !== 'access' || iface.accessVlan !== item.vlan || !eng.vlans.has(item.vlan)) {
              misses.push(`${eng.hostname} ${iface.name} is ${iface.mode}/VLAN ${iface.accessVlan} (expected access VLAN ${item.vlan})`);
            }
          }
          return misses.length === 0
            ? pass('All access VLAN port assignments verified.')
            : fail(misses.join('; '));
        }

        case 'trunk': {
          const pdev = devMap.get(check.port.deviceId);
          const eng = adapter.getEngineDevice(check.port.deviceId);
          const iface = pdev ? adapter.resolveInterface(pdev, check.port.portId) : undefined;
          if (!(eng instanceof Switch) || !iface) {
            return fail(`Switch port ${check.port.deviceId}:${check.port.portId} not found.`);
          }
          if (iface.mode !== 'trunk') return fail(`${eng.hostname} ${iface.name} is in ${iface.mode} mode (expected trunk).`);
          if (check.nativeVlan !== undefined && iface.nativeVlan !== check.nativeVlan) {
            return fail(`${eng.hostname} ${iface.name} native VLAN is ${iface.nativeVlan} (expected ${check.nativeVlan}).`);
          }
          if (check.allowedVlans) {
            const missing = check.allowedVlans.filter(
              (v) => iface.allowedVlans !== 'all' && !iface.allowedVlans.has(v),
            );
            if (missing.length > 0) {
              return fail(`${eng.hostname} ${iface.name} trunk does not allow VLAN(s) ${missing.join(', ')}.`);
            }
          }
          return pass(`${eng.hostname} ${iface.name} verified as 802.1Q trunk.`);
        }

        case 'routerOnAStick': {
          const pdev = devMap.get(check.deviceId);
          const eng = adapter.getEngineDevice(check.deviceId);
          const parent = pdev ? adapter.resolveInterface(pdev, check.portId) : undefined;
          if (!(eng instanceof Router) || !parent) {
            return fail(`Router parent port ${check.deviceId}:${check.portId} not found.`);
          }
          if (!parent.adminUp) return fail(`${eng.hostname} ${parent.name} is administratively shut down.`);
          const subs = eng.interfaces.filter(
            (i) => i.kind === 'subinterface' && i.parent === parent && i.encapVlan !== undefined && i.ip !== undefined,
          );
          if (check.vlans && check.vlans.length > 0) {
            const missing = check.vlans.filter((v) => !subs.some((s) => s.encapVlan === v && s.isUp));
            if (missing.length > 0) {
              return fail(`${eng.hostname} missing active 802.1Q subinterface(s) for VLAN ${missing.join(', ')}.`);
            }
          } else if (subs.length < 2) {
            return fail(`${eng.hostname} has ${subs.length} configured 802.1Q subinterface(s) on ${parent.name} (expected at least 2).`);
          }
          return pass(
            `${eng.hostname} router-on-a-stick verified (${subs.map((s) => `${s.name} VLAN ${s.encapVlan} ${s.ip?.address}`).join(', ')}).`,
          );
        }

        case 'interfaceStatus': {
          const pdev = devMap.get(check.deviceId);
          const iface = pdev ? adapter.resolveInterface(pdev, check.portId) : undefined;
          if (!iface) return fail(`Interface ${check.deviceId}:${check.portId} not found.`);
          if (check.adminUp !== undefined && iface.adminUp !== check.adminUp) {
            return fail(`${iface.fullName} adminUp is ${iface.adminUp}, expected ${check.adminUp}.`);
          }
          if (check.operUp !== undefined && iface.isUp !== check.operUp) {
            return fail(`${iface.fullName} line protocol is ${iface.isUp ? 'up' : 'down'}, expected ${check.operUp ? 'up' : 'down'}.`);
          }
          return pass(`${iface.fullName} status verified (admin=${iface.adminUp ? 'up' : 'down'}, oper=${iface.isUp ? 'up' : 'down'}).`);
        }

        case 'stpPortRole': {
          const pdev = devMap.get(check.deviceId);
          const eng = adapter.getEngineDevice(check.deviceId);
          const iface = pdev ? adapter.resolveInterface(pdev, check.portId) : undefined;
          if (!(eng instanceof Switch) || !iface) return fail('Switch port not found.');
          const info = eng.stp.vlans.get(check.vlan)?.ports.get(eng.logicalOf(iface));
          if (!info) return fail(`STP not active on ${iface.fullName} for VLAN ${check.vlan}.`);
          return info.role === check.role
            ? pass(`${iface.fullName} VLAN ${check.vlan} STP role is ${info.role}.`)
            : fail(`${iface.fullName} VLAN ${check.vlan} STP role is ${info.role}, expected ${check.role}.`);
        }

        case 'ospfNeighbor': {
          const eng = adapter.getEngineDevice(check.deviceId);
          if (!(eng instanceof L3Device)) return fail(`Device ${check.deviceId} does not route.`);
          const match = [...eng.ospf.values()]
            .flatMap((p) => p.neighbors())
            .find(({ n }) => n.routerId === check.neighborRouterId);
          if (!match) return fail(`${eng.hostname} has no OSPF neighbor ${check.neighborRouterId}.`);
          return match.n.state === check.state
            ? pass(`${eng.hostname} OSPF neighbor ${check.neighborRouterId} is ${match.n.state}.`)
            : fail(`${eng.hostname} neighbor ${check.neighborRouterId} is ${match.n.state}, expected ${check.state}.`);
        }

        case 'reachability': {
          if (!runProbes) {
            return {
              objectiveId: obj.id,
              title,
              status: 'partial',
              earned: 0,
              max,
              observed: 'Run "Check Objectives" to execute active ping probe.',
            };
          }
          const src = adapter.getEngineDevice(check.from);
          if (!(src instanceof IpDevice)) return fail(`Device ${check.from} has no IP stack.`);
          if (!src.powered) {
            return check.expectReachable
              ? fail(`${src.hostname} is powered off.`)
              : pass(`${src.hostname} is powered off and cannot reach ${check.toIpv4}.`);
          }
          adapter.topology.converge();
          const warm = src.pingAny(check.toIpv4, 3, 1_000);
          adapter.topology.run();
          const probe = src.pingAny(check.toIpv4, 3, 1_000);
          adapter.topology.run();
          const allOk = probe.every((r) => r.success);
          const anyOk = [...warm, ...probe].some((r) => r.success);

          if (check.expectReachable) {
            return allOk
              ? pass(`${src.hostname} reached ${check.toIpv4} (3/3 ICMP replies received).`)
              : fail(`${src.hostname} could not reliably reach ${check.toIpv4} (${probe.filter((r) => r.success).length}/3 replies).`);
          }
          return !anyOk
            ? pass(`Confirmed ${src.hostname} cannot reach ${check.toIpv4} as expected.`)
            : fail(`${src.hostname} unexpectedly reached ${check.toIpv4}.`);
        }

        case 'network': {
          const inner: Check = check.check;
          if (!runProbes && PROBE_CHECKS.includes(inner.type)) {
            return { objectiveId: obj.id, title, status: 'partial', earned: 0, max, observed: 'Run "Check Objectives" to execute this probe.' };
          }
          const result = evaluate(inner, (id) => {
            const eng = adapter.getEngineDevice(id);
            if (!eng) throw new Error(`Device ${id} is not in the lab`);
            if (!eng.powered) throw new Error(`${eng.hostname} is powered off`);
            return eng;
          });
          return result.pass ? pass('Verified on the running network.') : fail(result.detail ?? 'Not as expected.');
        }

        case 'runningConfigContains': {
          const cfg = adapter.exportDeviceRunningConfig(check.deviceId);
          if (!cfg) return fail(`Device ${check.deviceId} has no IOS running-config.`);
          return cfg.includes(check.contains)
            ? pass(`Found "${check.contains}" in running-config.`)
            : fail(`Expected "${check.contains}" in ${check.deviceId} running-config.`);
        }
      }
    } catch (err) {
      return {
        objectiveId: obj.id,
        title,
        status: 'error',
        earned: 0,
        max,
        observed: `Grading error: ${(err as Error).message}`,
      };
    }
  });

  const earnedPoints = results.reduce((sum, r) => sum + r.earned, 0);
  const maxPoints = results.reduce((sum, r) => sum + r.max, 0);
  const passed = results.length > 0 && results.every((r) => r.status === 'pass');

  return {
    gradedAt: Date.now(),
    mode,
    engineCommit: PINNED_UPSTREAM_COMMIT,
    adapterRevision: ADAPTER_REVISION,
    earnedPoints,
    maxPoints,
    passed,
    results,
  };
}
