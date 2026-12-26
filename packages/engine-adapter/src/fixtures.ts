import {
  LabRun,
  layoutOf,
  opticOf,
  typeOfPort,
  Pc,
  type Device,
  type LabDefinition,
  type Topology,
} from '@ccna-sim/engine';
import {
  RackLabFixtureSchema,
  type AcademyObjective,
  type PhysicalDevice,
  type PhysicalTopology,
} from '@ccna-sim/contracts';
import {
  modelForPorts,
  portsOf,
  requireDeviceProfile,
  resolveProfileId,
  resolveSemanticPortSelector,
} from '@ccna-sim/device-catalog';
import { recomputeAllCableWaypoints } from '@ccna-sim/lab-domain';
import { EngineAdapter } from './adapter';

export interface LoadedRackLab {
  title: string;
  seed: number;
  physical: PhysicalTopology;
  objectives: AcademyObjective[];
  adapter: EngineAdapter;
}

/**
 * Loads a Rack Lab fixture (such as `examples/rack-lab.example.json`), resolving semantic port selectors
 * against real verified engine interfaces and failing loudly on unresolvable profiles or ports.
 */
export function loadRackLabFixture(rawFixture: unknown): LoadedRackLab {
  const fixture = RackLabFixtureSchema.parse(rawFixture);

  const devices: PhysicalDevice[] = fixture.devices.map((d, idx) => {
    const resolvedProfileId = resolveProfileId(d.profileId);
    const profile = requireDeviceProfile(resolvedProfileId);
    const portAliases: Record<string, string> = {};

    if (d.requiredPorts) {
      for (const req of d.requiredPorts) {
        const matched = resolveSemanticPortSelector(profile, req.selector);
        if (!matched) {
          throw new Error(
            `Fixture "${fixture.id}": device "${d.id}" selector "${req.selector}" could not bind to any supported port in profile "${profile.id}".`,
          );
        }
        portAliases[req.id] = matched.id;
      }
    }

    return {
      id: d.id,
      hostname: d.hostname,
      profileId: resolvedProfileId,
      logicalPosition: { x: 80 + (idx % 3) * 220, y: 80 + Math.floor(idx / 3) * 180 },
      powerSwitchOn: true,
      powerMode: 'virtual-default',
      ...(Object.keys(portAliases).length > 0 ? { portAliases } : {}),
    };
  });

  const devMap = new Map(devices.map((d) => [d.id, d]));
  const canonicalPort = (deviceId: string, portId: string) =>
    devMap.get(deviceId)?.portAliases?.[portId] ?? portId;

  const physical: PhysicalTopology = recomputeAllCableWaypoints({
    racks: fixture.racks.map((r, i) => ({
      id: r.id,
      roomId: 'room-main',
      label: r.label,
      units: r.units,
      widthMm: r.widthMm,
      depthMm: r.depthMm,
      positionMm: r.positionMm,
      rotationDeg: r.rotationDeg,
      frameType: 'closed-cabinet',
      row: 0,
      column: i,
      reservedU: [],
    })),
    devices,
    placements: fixture.placements.map((p) => ({
      ...p,
      locked: false,
    })),
    passivePairs: fixture.passivePairs.map((pair) => ({
      a: { deviceId: pair.a.deviceId, portId: canonicalPort(pair.a.deviceId, pair.a.portId) },
      b: { deviceId: pair.b.deviceId, portId: canonicalPort(pair.b.deviceId, pair.b.portId) },
    })),
    cables: fixture.cables.map((c) => ({
      id: c.id,
      a: { deviceId: c.a.deviceId, portId: canonicalPort(c.a.deviceId, c.a.portId) },
      b: { deviceId: c.b.deviceId, portId: canonicalPort(c.b.deviceId, c.b.portId) },
      media: c.media,
      label: c.label ?? c.id,
      color: c.color ?? '#2563eb',
      routeWaypoints: [],
      createdAt: 0,
      virtualSynthesized: false,
    })),
    requireConsoleCable: false,
    requirePhysicalPower: false,
  });

  const adapter = new EngineAdapter();
  const res = adapter.reconcile(physical);
  if (!res.ok) {
    throw new Error(`Failed to reconcile fixture "${fixture.id}": ${res.message}`);
  }

  // Convert fixture objectives into strictly typed AcademyObjective items
  const objectives: AcademyObjective[] = [];
  for (const raw of fixture.objectives) {
    const id = String(raw.id ?? `obj-${objectives.length + 1}`);
    const points = typeof raw.points === 'number' ? raw.points : 20;
    const type = String(raw.type ?? '');

    if (type === 'physicalPath') {
      const from = raw.from as { deviceId: string; portId: string };
      const to = raw.to as { deviceId: string; portId: string };
      objectives.push({
        id,
        title: `Physical path ${from.deviceId} → ${to.deviceId}`,
        titleVi: `Đường đấu nối vật lý ${from.deviceId} → ${to.deviceId} qua Patch Panel`,
        points,
        check: {
          type: 'physicalPath',
          from: { deviceId: from.deviceId, portId: canonicalPort(from.deviceId, from.portId) },
          to: { deviceId: to.deviceId, portId: canonicalPort(to.deviceId, to.portId) },
          via: Array.isArray(raw.via) ? (raw.via as string[]) : [],
          expectConnected: true,
        },
      });
    } else if (type === 'accessVlans') {
      const ports = (raw.ports as { port: { deviceId: string; portId: string }; vlan: number }[]).map((p) => ({
        port: { deviceId: p.port.deviceId, portId: canonicalPort(p.port.deviceId, p.port.portId) },
        vlan: p.vlan,
      }));
      objectives.push({
        id,
        title: 'Configure access VLANs 10 and 20',
        titleVi: 'Cấu hình cổng Access cho VLAN 10 và VLAN 20 trên SW1',
        points,
        check: { type: 'accessVlans', ports },
      });
    } else if (type === 'trunk') {
      const port = raw.port as { deviceId: string; portId: string };
      objectives.push({
        id,
        title: 'Configure 802.1Q trunk uplink',
        titleVi: 'Cấu hình cổng Trunk 802.1Q trên uplink SW1',
        points,
        check: {
          type: 'trunk',
          port: { deviceId: port.deviceId, portId: canonicalPort(port.deviceId, port.portId) },
          allowedVlans: Array.isArray(raw.allowedVlans) ? (raw.allowedVlans as number[]) : undefined,
        },
      });
    } else if (type === 'routerOnAStick') {
      const deviceId = String(raw.deviceId);
      const portId = canonicalPort(deviceId, String(raw.portId));
      objectives.push({
        id,
        title: 'Configure router-on-a-stick subinterfaces',
        titleVi: 'Cấu hình Router-on-a-Stick (subinterface VLAN 10/20) trên R1',
        points,
        check: { type: 'routerOnAStick', deviceId, portId, vlans: [10, 20] },
      });
    } else if (type === 'reachability') {
      objectives.push({
        id,
        title: `Ping from ${String(raw.from)} to ${String(raw.toIpv4)}`,
        titleVi: `Ping thông từ ${String(raw.from)} đến ${String(raw.toIpv4)}`,
        points,
        check: {
          type: 'reachability',
          from: String(raw.from),
          toIpv4: String(raw.toIpv4),
          expectReachable: true,
        },
      });
    }
  }

  return { title: fixture.title, seed: fixture.seed, physical, objectives, adapter };
}

/**
 * Wraps any of the 84 upstream `LabDefinition` labs into a unified Academy `PhysicalTopology` + `EngineAdapter`
 * so legacy labs work identically in Logical 2D AND immediately gain 3D Rack / 2D Rack Elevation support!
 */
export function wrapUpstreamLabRun(run: LabRun): { physical: PhysicalTopology; adapter: EngineAdapter } {
  return furnish(
    run.topology,
    run.lab.topology.devices.map((spec) => {
      const device = run.device(spec.hostname);
      return { device, id: spec.hostname.toLowerCase().replace(/[^a-z0-9_-]/g, '_'), at: run.positions.get(device.id) ?? { x: spec.at[0], y: spec.at[1] } };
    }),
  );
}

/**
 * A room for a network that has none, such as one drawn in the sandbox: what fits a rack is in one, the rest
 * stands on the desk. For looking at only. The ids of the room are the ids of the devices.
 */
export function roomOfTopology(topology: Topology): { physical: PhysicalTopology; adapter: EngineAdapter } {
  return furnish(
    topology,
    [...topology.devices.values()].map((device, i) => ({ device, id: device.id, at: { x: (i % 6) * 160, y: Math.floor(i / 6) * 140 } })),
  );
}

function furnish(topology: Topology, items: readonly { device: Device; id: string; at: { x: number; y: number } }[]): { physical: PhysicalTopology; adapter: EngineAdapter } {
  const adapter = new EngineAdapter(topology);
  const devices: PhysicalDevice[] = [];
  const placements: PhysicalTopology['placements'] = [];
  let nextU = 40;
  let rackCount = 1;
  const rackIdOf = (n: number) => (n === 1 ? 'rack-lab' : `rack-lab-${n}`);

  const engineIdToAcademyId = new Map<string, string>();
  const engineIfaceToPortId = new Map<string, string>();

  for (const { device: eng, id: academyId, at: pos } of items) {
    const kind =
      eng instanceof Pc && eng.isCamera
        ? 'camera'
        : eng instanceof Pc && eng.isPrinter
          ? 'printer'
          : eng instanceof Pc && eng.isVoip
            ? 'voip'
            : eng instanceof Pc && eng.isLaptop
              ? 'laptop'
              : eng.kind;
    const physIfaces = eng.interfaces.filter((i) => i.kind === 'physical');
    const { profile, modules } =
      eng instanceof Pc && eng.scannerOnly
        ? { profile: requireDeviceProfile('generic-network-scanner'), modules: [] }
        : modelForPorts(kind, physIfaces.map(typeOfPort), layoutOf(physIfaces));

    adapter.bindExistingDevice(academyId, eng, modules);
    engineIdToAcademyId.set(eng.id, academyId);

    const netPorts = portsOf({ profileId: profile.id, modules }).filter((p) => p.role === 'network' && p.supported);
    physIfaces.forEach((iface, i) => {
      if (netPorts[i]) {
        engineIfaceToPortId.set(`${eng.id}::${iface.name}`, netPorts[i]!.id);
      }
    });

    devices.push({
      id: academyId,
      hostname: eng.hostname,
      profileId: profile.id,
      logicalPosition: pos,
      ...(eng.icon ? { icon: eng.icon } : {}),
      ...(modules.length ? { modules } : {}),
      optics: Object.fromEntries(physIfaces.flatMap((i,n)=>i.transceiver && netPorts[n] ? [[netPorts[n].id,opticOf(i)!] as const] : [])),
      powerSwitchOn: true,
      powerMode: 'virtual-default',
    });

    if (profile.rackMountable) {
      // A lab too big for one cabinet goes on in the next.
      if (nextU < profile.heightU) {
        rackCount++;
        nextU = 40;
      }
      placements.push({
        deviceId: academyId,
        rackId: rackIdOf(rackCount),
        startU: nextU - profile.heightU + 1,
        heightU: profile.heightU,
        mountFace: 'front',
        locked: false,
      });
      nextU -= profile.heightU + 1;
    }
  }

  // Synthesize virtual direct physical cables matching every existing upstream link
  const cables: PhysicalTopology['cables'] = [];
  topology.links.forEach((link, idx) => {
    const aDevId = engineIdToAcademyId.get(link.a.device.id);
    const bDevId = engineIdToAcademyId.get(link.b.device.id);
    const aPortId = engineIfaceToPortId.get(`${link.a.device.id}::${link.a.name}`);
    const bPortId = engineIfaceToPortId.get(`${link.b.device.id}::${link.b.name}`);
    if (!aDevId || !bDevId || !aPortId || !bPortId) return;

    const ka = `${aDevId}::${aPortId}`;
    const kb = `${bDevId}::${bPortId}`;
    const pathId = ka < kb ? `path:${ka}<->${kb}` : `path:${kb}<->${ka}`;
    adapter.bindExistingLink(pathId, link);

    cables.push({
      id: `vlink-${idx + 1}`,
      a: { deviceId: aDevId, portId: aPortId },
      b: { deviceId: bDevId, portId: bPortId },
      media: link.cable==='sfp-dac'||link.cable==='fiber-mm'||link.cable==='fiber-sm'?link.cable:link.cable === 'crossover' ? 'copper-crossover' : 'copper-straight',
      label: `L${idx + 1}`,
      color: link.cable === 'crossover' ? '#d97706' : '#2563eb',
      routeWaypoints: [],
      createdAt: 0,
      ...(link.conditions && { conditions: { ...link.conditions } }),
      virtualSynthesized: true,
    });
  });

  const physical: PhysicalTopology = recomputeAllCableWaypoints({
    racks: Array.from({ length: rackCount }, (_, i) => ({
      id: rackIdOf(i + 1),
      roomId: 'room-main',
      label: `RACK A${String(i + 1).padStart(2, '0')}`,
      units: 42,
      widthMm: 600,
      depthMm: 1000,
      positionMm: [i * 680, 0, 0] as [number, number, number],
      rotationDeg: 0,
      frameType: 'closed-cabinet' as const,
      row: 0,
      column: i,
      reservedU: [],
    })),
    devices,
    placements,
    cables,
    passivePairs: [],
    requireConsoleCable: false,
    requirePhysicalPower: false,
  });

  return { physical, adapter };
}

/** Builds the canonical vertical slice Rack 42U Inter-VLAN lab (matching MASTER_PROMPT Section 8!). */
export function buildVerticalSliceRackLab(): LoadedRackLab {
  return loadRackLabFixture({
    schemaVersion: 1,
    id: 'rack-vlan-vertical-slice',
    title: 'Rack 42U: Đấu nối Patch Panel & Inter-VLAN Routing',
    seed: 42,
    racks: [
      {
        id: 'rack1',
        label: 'RACK A01',
        units: 42,
        widthMm: 600,
        depthMm: 1000,
        positionMm: [0, 0, 0],
        rotationDeg: 0,
      },
    ],
    devices: [
      { id: 'pp1', hostname: 'PP1', profileId: 'passive-patch-24' },
      { id: 'cm1', hostname: 'CM1', profileId: 'cable-manager-1u' },
      {
        id: 'sw1',
        hostname: 'SW1',
        profileId: 'generic-switch-8',
        requiredPorts: [
          { id: 'uplink', selector: 'first-supported-physical-ethernet' },
          { id: 'access1', selector: 'second-supported-physical-ethernet' },
          { id: 'access2', selector: 'third-supported-physical-ethernet' },
        ],
      },
      {
        id: 'r1',
        hostname: 'R1',
        profileId: 'generic-router-1u',
        requiredPorts: [{ id: 'lan', selector: 'first-supported-physical-ethernet' }],
      },
      { id: 'pdu1', hostname: 'PDU1', profileId: 'rack-pdu-8' },
      {
        id: 'pc1',
        hostname: 'PC1',
        profileId: 'generic-pc',
        requiredPorts: [{ id: 'eth', selector: 'first-supported-physical-ethernet' }],
      },
      {
        id: 'pc2',
        hostname: 'PC2',
        profileId: 'generic-pc',
        requiredPorts: [{ id: 'eth', selector: 'first-supported-physical-ethernet' }],
      },
    ],
    placements: [
      { deviceId: 'pp1', rackId: 'rack1', startU: 42, heightU: 1, mountFace: 'front' },
      { deviceId: 'cm1', rackId: 'rack1', startU: 41, heightU: 1, mountFace: 'front' },
      { deviceId: 'sw1', rackId: 'rack1', startU: 40, heightU: 1, mountFace: 'front' },
      { deviceId: 'r1', rackId: 'rack1', startU: 38, heightU: 1, mountFace: 'front' },
      { deviceId: 'pdu1', rackId: 'rack1', startU: 2, heightU: 1, mountFace: 'rear' },
    ],
    passivePairs: [{ a: { deviceId: 'pp1', portId: 'front01' }, b: { deviceId: 'pp1', portId: 'rear01' } }],
    cables: [
      { id: 'c1', a: { deviceId: 'sw1', portId: 'uplink' }, b: { deviceId: 'pp1', portId: 'front01' }, media: 'copper-straight', color: '#2563eb', label: 'SW1-PP1' },
      { id: 'c2', a: { deviceId: 'pp1', portId: 'rear01' }, b: { deviceId: 'r1', portId: 'lan' }, media: 'copper-straight', color: '#2563eb', label: 'PP1-R1' },
      { id: 'c3', a: { deviceId: 'pc1', portId: 'eth' }, b: { deviceId: 'sw1', portId: 'access1' }, media: 'copper-straight', color: '#0284c7', label: 'PC1-SW1' },
      { id: 'c4', a: { deviceId: 'pc2', portId: 'eth' }, b: { deviceId: 'sw1', portId: 'access2' }, media: 'copper-straight', color: '#0284c7', label: 'PC2-SW1' },
    ],
    objectives: [
      { id: 'o1', type: 'physicalPath', from: { deviceId: 'sw1', portId: 'uplink' }, to: { deviceId: 'r1', portId: 'lan' }, via: ['pp1'], points: 20 },
      {
        id: 'o2',
        type: 'accessVlans',
        ports: [
          { port: { deviceId: 'sw1', portId: 'access1' }, vlan: 10 },
          { port: { deviceId: 'sw1', portId: 'access2' }, vlan: 20 },
        ],
        points: 20,
      },
      { id: 'o3', type: 'trunk', port: { deviceId: 'sw1', portId: 'uplink' }, allowedVlans: [10, 20], points: 20 },
      { id: 'o4', type: 'routerOnAStick', deviceId: 'r1', portId: 'lan', points: 20 },
      { id: 'o5', type: 'reachability', from: 'pc1', toIpv4: '192.168.20.20', points: 20 },
    ],
  });
}

export function applyDefaultDemoConfigs(adapter: EngineAdapter): void {
  const pc1 = adapter.getEngineDevice('pc1');
  const pc2 = adapter.getEngineDevice('pc2');
  if (pc1 instanceof Pc) pc1.configure('192.168.10.10', 24, '192.168.10.1');
  if (pc2 instanceof Pc) pc2.configure('192.168.20.20', 24, '192.168.20.1');
}
