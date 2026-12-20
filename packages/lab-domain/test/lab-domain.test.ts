import { describe, expect, it } from 'vitest';
import type { PhysicalTopology } from '@ccna-sim/contracts';
import {
  createEmptyPhysicalTopology,
  getCompatibleFreePorts,
  planAutoArrange,
  planRackGeneration,
  reducePhysicalCommand,
  resolveConsoleGraph,
  resolvePhysicalPaths,
  resolvePowerGraph,
} from '../src';

function run(state: PhysicalTopology, cmd: Parameters<typeof reducePhysicalCommand>[1]): PhysicalTopology {
  const res = reducePhysicalCommand(state, cmd);
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.state;
}

describe('@ccna-sim/lab-domain', () => {
  it('enforces valid rack placement and rejects overlap, out-of-bounds, reserved U, depth, and desktop devices (A01, A02)', () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, {
      type: 'rack.create',
      rackId: 'rack1',
      label: 'RACK A01',
      units: 42,
      widthMm: 600,
      depthMm: 500, // Too shallow for 620mm 2U server
      rotationDeg: 0,
      frameType: 'closed-cabinet',
      row: 0,
      column: 0,
      reservedU: [1, 2],
    });
    s = run(s, { type: 'device.create', deviceId: 'sw1', profileId: 'generic-switch-8', hostname: 'SW1' });
    s = run(s, { type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u', hostname: 'R1' });
    s = run(s, { type: 'device.create', deviceId: 'srv1', profileId: 'generic-server-2u', hostname: 'SRV1' });
    s = run(s, { type: 'device.create', deviceId: 'pc1', profileId: 'generic-pc', hostname: 'PC1' });

    // Valid placement (A01)
    s = run(s, { type: 'device.place', deviceId: 'sw1', rackId: 'rack1', startU: 40, mountFace: 'front' });
    s = run(s, { type: 'device.place', deviceId: 'r1', rackId: 'rack1', startU: 38, mountFace: 'front' });
    expect(s.placements).toHaveLength(2);

    // Overlap rejection (A02)
    const overlap = reducePhysicalCommand(s, { type: 'device.place', deviceId: 'r1', rackId: 'rack1', startU: 40, mountFace: 'rear' });
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.error.code).toBe('RACK_OVERLAP');

    // Out-of-bounds rejection
    const oob = reducePhysicalCommand(s, { type: 'device.place', deviceId: 'r1', rackId: 'rack1', startU: 43, mountFace: 'front' });
    expect(oob.ok).toBe(false);
    if (!oob.ok) expect(oob.error.code).toBe('RACK_OUT_OF_BOUNDS');

    // Reserved U rejection
    const reserved = reducePhysicalCommand(s, { type: 'device.place', deviceId: 'r1', rackId: 'rack1', startU: 1, mountFace: 'front' });
    expect(reserved.ok).toBe(false);
    if (!reserved.ok) expect(reserved.error.code).toBe('RACK_RESERVED_U');

    // Depth exceeded rejection
    const deep = reducePhysicalCommand(s, { type: 'device.place', deviceId: 'srv1', rackId: 'rack1', startU: 10, mountFace: 'front' });
    expect(deep.ok).toBe(false);
    if (!deep.ok) expect(deep.error.code).toBe('RACK_DEPTH_EXCEEDED');

    // Desktop PC cannot mount in rack
    const desktop = reducePhysicalCommand(s, { type: 'device.place', deviceId: 'pc1', rackId: 'rack1', startU: 10, mountFace: 'front' });
    expect(desktop.ok).toBe(false);
    if (!desktop.ok) expect(desktop.error.code).toBe('DEVICE_NOT_RACK_MOUNTABLE');
  });

  it('rejects occupied port, same port/device, wrong media/role, unsupported SFP, and passive loops (A04, A08, A09)', () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'device.create', deviceId: 'sw1', profileId: 'generic-switch-24', hostname: 'SW1' });
    s = run(s, { type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u', hostname: 'R1' });
    s = run(s, { type: 'device.create', deviceId: 'pp1', profileId: 'passive-patch-24', hostname: 'PP1' });
    s = run(s, { type: 'device.create', deviceId: 'pp2', profileId: 'passive-patch-24', hostname: 'PP2' });

    // Unsupported SFP port blocked
    const sfp = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'bad-sfp',
      a: { deviceId: 'sw1', portId: 'sfp1' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'fiber-sm',
    });
    expect(sfp.ok).toBe(false);
    if (!sfp.ok) expect(sfp.error.code).toBe('PORT_UNSUPPORTED');

    // Wrong media (fiber on copper RJ45)
    const fiberOnRj45 = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'bad-media',
      a: { deviceId: 'sw1', portId: 'eth0' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'fiber-mm',
    });
    expect(fiberOnRj45.ok).toBe(false);
    if (!fiberOnRj45.ok) expect(fiberOnRj45.error.code).toBe('WRONG_MEDIA');

    // Same device blocked
    const sameDev = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'bad-same',
      a: { deviceId: 'sw1', portId: 'eth0' },
      b: { deviceId: 'sw1', portId: 'eth1' },
      media: 'copper-straight',
    });
    expect(sameDev.ok).toBe(false);
    if (!sameDev.ok) expect(sameDev.error.code).toBe('SAME_DEVICE');

    // Patch panel incomplete dangling cable -> ZERO complete engine links (A08, A09)
    s = run(s, {
      type: 'cable.connect',
      cableId: 'c1',
      a: { deviceId: 'sw1', portId: 'eth0' },
      b: { deviceId: 'pp1', portId: 'front01' },
      media: 'copper-straight',
    });
    let resolved = resolvePhysicalPaths(s);
    expect(resolved.complete).toHaveLength(0);
    expect(resolved.incomplete).toHaveLength(1);

    // Occupied port blocked
    const occ = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'c-occ',
      a: { deviceId: 'sw1', portId: 'eth0' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'copper-straight',
    });
    expect(occ.ok).toBe(false);
    if (!occ.ok) expect(occ.error.code).toBe('PORT_OCCUPIED');

    // Complete path via patch panel rear01 -> R1 eth0 -> EXACTLY ONE complete path (A08)
    s = run(s, {
      type: 'cable.connect',
      cableId: 'c2',
      a: { deviceId: 'pp1', portId: 'rear01' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'copper-straight',
    });
    resolved = resolvePhysicalPaths(s);
    expect(resolved.complete).toHaveLength(1);
    expect(resolved.complete[0]!.viaPatchPanels).toEqual(['pp1']);
    expect(resolved.complete[0]!.segmentIds).toHaveLength(2);

    // Passive loop between PP1 and PP2 must be rejected (A09)
    s = run(s, {
      type: 'cable.connect',
      cableId: 'p-a',
      a: { deviceId: 'pp1', portId: 'front02' },
      b: { deviceId: 'pp2', portId: 'front02' },
      media: 'copper-straight',
    });
    const loopAttempt = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'p-loop',
      a: { deviceId: 'pp1', portId: 'rear02' },
      b: { deviceId: 'pp2', portId: 'rear02' },
      media: 'copper-straight',
    });
    expect(loopAttempt.ok).toBe(false);
    if (!loopAttempt.ok) expect(loopAttempt.error.code).toBe('PATH_LOOP');

    // Compatible free ports excludes occupied ports
    const candidates = getCompatibleFreePorts(s, { deviceId: 'r1', portId: 'eth1' }, 'copper-straight');
    expect(candidates.some((p) => p.deviceId === 'sw1' && p.portId === 'eth0')).toBe(false);
    expect(candidates.some((p) => p.deviceId === 'sw1' && p.portId === 'eth1')).toBe(true);
  });

  it('resolves power/PDU redundancy and isolates console/power cables from Ethernet paths (A10)', () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'device.create', deviceId: 'pdu1', profileId: 'rack-pdu-8', hostname: 'PDU1' });
    s = run(s, { type: 'device.create', deviceId: 'sw1', profileId: 'generic-switch-24', hostname: 'SW1' });
    s = run(s, { type: 'device.create', deviceId: 'pc1', profileId: 'generic-pc', hostname: 'PC1' });

    // Console cable never creates an Ethernet path
    s = run(s, {
      type: 'cable.connect',
      cableId: 'con1',
      a: { deviceId: 'pc1', portId: 'console' },
      b: { deviceId: 'sw1', portId: 'console' },
      media: 'console',
    });
    expect(resolvePhysicalPaths(s).complete).toHaveLength(0);
    expect(resolveConsoleGraph(s)).toHaveLength(1);

    // Connect dual redundant PSUs on SW1 to PDU1 out01 and out02
    s = run(s, {
      type: 'cable.connect',
      cableId: 'pwr1',
      a: { deviceId: 'pdu1', portId: 'out01' },
      b: { deviceId: 'sw1', portId: 'psu1' },
      media: 'power',
    });
    s = run(s, {
      type: 'cable.connect',
      cableId: 'pwr2',
      a: { deviceId: 'pdu1', portId: 'out02' },
      b: { deviceId: 'sw1', portId: 'psu2' },
      media: 'power',
    });
    expect(resolvePhysicalPaths(s).complete).toHaveLength(0);
    expect(resolvePowerGraph(s).devicePower.get('sw1')?.powered).toBe(true);

    // Disable outlet 1 -> redundant PSU 2 keeps SW1 powered
    s = run(s, { type: 'pdu.outletPower', deviceId: 'pdu1', portId: 'out01', on: false });
    expect(resolvePowerGraph(s).devicePower.get('sw1')?.powered).toBe(true);

    // Disable outlet 2 -> SW1 loses power!
    s = run(s, { type: 'pdu.outletPower', deviceId: 'pdu1', portId: 'out02', on: false });
    expect(resolvePowerGraph(s).devicePower.get('sw1')?.powered).toBe(false);
  });

  it('deterministically generates racks and auto-places existing devices without duplicates or collisions (A20)', () => {
    let s = createEmptyPhysicalTopology();
    for (let i = 1; i <= 6; i++) {
      s = run(s, { type: 'device.create', deviceId: `sw${i}`, profileId: 'generic-switch-8', hostname: `SW${i}` });
    }
    for (let i = 1; i <= 4; i++) {
      s = run(s, { type: 'device.create', deviceId: `srv${i}`, profileId: 'generic-server-2u', hostname: `SRV${i}` });
    }
    s = run(s, { type: 'device.create', deviceId: 'pc1', profileId: 'generic-pc', hostname: 'PC1' });

    const plan1 = planRackGeneration(s, {
      preset: 'datacenter-42u',
      rackCount: 2,
      units: 42,
      widthMm: 600,
      depthMm: 1000,
      frameType: 'closed-cabinet',
      racksPerRow: 2,
      aisleGapMm: 1200,
      seed: 123,
      autoPlaceUnplaced: true,
      respectLocked: true,
      addInfrastructure: true,
    });
    const plan2 = planRackGeneration(s, {
      preset: 'datacenter-42u',
      rackCount: 2,
      units: 42,
      widthMm: 600,
      depthMm: 1000,
      frameType: 'closed-cabinet',
      racksPerRow: 2,
      aisleGapMm: 1200,
      seed: 123,
      autoPlaceUnplaced: true,
      respectLocked: true,
      addInfrastructure: true,
    });
    // Deterministic!
    expect(plan1.placements).toEqual(plan2.placements);
    // No duplicate device placements & no overlapping U slots!
    const occupied = new Set<string>();
    const seenDevices = new Set<string>();
    for (const p of plan1.placements) {
      expect(seenDevices.has(p.deviceId)).toBe(false);
      seenDevices.add(p.deviceId);
      for (let u = p.startU; u < p.startU + p.heightU; u++) {
        const key = `${p.rackId}::${u}`;
        expect(occupied.has(key)).toBe(false);
        occupied.add(key);
      }
    }
    // PC1 remains unplaced (desktop) with clear reason, and zero cables were invented
    expect(plan1.unplaced.some((u) => u.deviceId === 'pc1')).toBe(true);
    expect(s.cables).toHaveLength(0);

    // Locked placements respected by planAutoArrange
    const afterGen = run(s, {
      type: 'rack.generate',
      preset: 'branch-12u',
      rackCount: 1,
      units: 12,
      widthMm: 600,
      depthMm: 1000,
      frameType: 'open-frame',
      racksPerRow: 1,
      aisleGapMm: 1200,
      seed: 7,
      autoPlaceUnplaced: true,
      respectLocked: true,
      addInfrastructure: false,
    });
    const firstPlaced = afterGen.placements[0]!;
    const lockedState = run(afterGen, { type: 'device.lockPlacement', deviceId: firstPlaced.deviceId, locked: true });
    const reArranged = planAutoArrange(lockedState, { respectLocked: true });
    const stillThere = reArranged.placements.find((p) => p.deviceId === firstPlaced.deviceId);
    expect(stillThere?.startU).toBe(firstPlaced.startU);
  });
});
