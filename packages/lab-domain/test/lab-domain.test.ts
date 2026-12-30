import { describe, expect, it } from 'vitest';
import type { PhysicalTopology } from '@ccna-sim/contracts';
import { modulesFor, portsOf } from '@ccna-sim/device-catalog';
import {
  cableTargets,
  checkSlot,
  createEmptyPhysicalTopology,
  getCompatibleFreePorts,
  nearestSlot,
  planAutoArrange,
  planDuplicate,
  planNudge,
  planRackGeneration,
  planRackKit,
  planCable,
  planReplug,
  planShift,
  planSwap,
  reducePhysicalCommand,
  resolveConsoleGraph,
  resolvePhysicalPaths,
  resolvePowerGraph,
  suggestCable,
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

    // SFP to RJ45 blocked
    const sfp = reducePhysicalCommand(s, {
      type: 'cable.connect',
      cableId: 'bad-sfp',
      a: { deviceId: 'sw1', portId: 'sfp1' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'fiber-sm',
    });
    expect(sfp.ok).toBe(false);
    if (!sfp.ok) expect(sfp.error.code).toBe('WRONG_MEDIA');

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

  it('turns a device off when its last power cord is pulled, and on when it is plugged in again', () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'device.create', deviceId: 'sw1', profileId: 'generic-switch-24', hostname: 'SW1' });
    s = run(s, { type: 'device.create', deviceId: 'pdu1', profileId: 'rack-pdu-8', hostname: 'PDU1' });
    const on = () => resolvePowerGraph(s).devicePower.get('sw1')!.powered;
    const cord = (n: number) =>
      run(s, { type: 'cable.connect', cableId: `pwr${n}`, a: { deviceId: 'sw1', portId: `psu${n}` }, b: { deviceId: 'pdu1', portId: `out0${n}` }, media: 'power' });
    // Bench power, until it has been on a cord.
    expect(on()).toBe(true);
    s = cord(1);
    s = cord(2);
    s = run(s, { type: 'cable.disconnect', cableId: 'pwr1' });
    expect(on()).toBe(true);
    s = run(s, { type: 'cable.disconnectMany', cableIds: ['pwr2'] });
    expect(on()).toBe(false);
    expect(resolvePowerGraph(s).devicePower.get('sw1')!.sourceSummary).toBe('No PSU Power Cable');
    s = cord(1);
    expect(on()).toBe(true);

    // Taking the PDU away takes the power away.
    s = run(s, { type: 'device.remove', deviceId: 'pdu1' });
    expect(on()).toBe(false);
    s = run(s, { type: 'device.setPowerMode', deviceId: 'sw1', powerMode: 'virtual-default' });
    expect(on()).toBe(true);
  });

  it('turns a device of an older lab off as well when its cord is pulled', () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u', hostname: 'R1' });
    s = run(s, { type: 'device.create', deviceId: 'pdu1', profileId: 'rack-pdu-8', hostname: 'PDU1' });
    s = run(s, { type: 'cable.connect', cableId: 'p1', a: { deviceId: 'pdu1', portId: 'out01' }, b: { deviceId: 'r1', portId: 'psu1' }, media: 'power' });
    // What such a lab was saved as: the cord is in, the device still marked as on bench power.
    s = { ...s, devices: s.devices.map((d) => ({ ...d, powerMode: 'virtual-default' as const })) };
    s = run(s, { type: 'batch', commands: [{ type: 'cable.disconnect', cableId: 'p1' }] });
    expect(resolvePowerGraph(s).devicePower.get('r1')!.powered).toBe(false);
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

describe('rack workbench plans', () => {
  const lab = () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'rack.create', rackId: 'k', label: 'K', units: 12, widthMm: 600, depthMm: 1000, rotationDeg: 0, frameType: 'closed-cabinet', row: 0, column: 0, reservedU: [] });
    for (const [deviceId, profileId, startU] of [
      ['sw1', 'generic-switch-24', 10],
      ['sw2', 'generic-switch-24', 9],
      ['r1', 'generic-router-1u', 7],
      ['srv', 'generic-server-2u', 3],
    ] as const)
      s = run(s, { type: 'device.create', deviceId, profileId, placement: { rackId: 'k', startU, mountFace: 'front' } });
    s = run(s, { type: 'device.create', deviceId: 'pp', profileId: 'passive-patch-24' });
    return run(s, { type: 'device.create', deviceId: 'pc', profileId: 'generic-pc' });
  };
  const at = (s: PhysicalTopology, id: string) => s.placements.find((p) => p.deviceId === id)?.startU;
  const ref = (text: string) => ({ deviceId: text.split(':')[0]!, portId: text.split(':')[1]! });

  it('names the cable that fits, or says why none does', () => {
    const s = lab();
    const media = (a: string, b: string) => {
      const res = suggestCable(s, ref(a), ref(b));
      return res.ok ? res.media : res.error.code;
    };
    expect(media('r1:eth0', 'sw1:eth0')).toBe('copper-straight');
    expect(media('sw1:eth0', 'sw2:eth0')).toBe('copper-crossover');
    expect(media('r1:eth0', 'pc:eth0')).toBe('copper-crossover');
    expect(media('sw1:eth0', 'pp:front01')).toBe('copper-straight');
    expect(media('sw1:sfp1', 'sw2:sfp1')).toBe('sfp-dac');
    expect(media('sw1:console', 'pc:console')).toBe('console');
    expect(media('sw1:console', 'sw2:eth0')).toBe('ROLE_MISMATCH');
    expect(media('sw1:eth0', 'sw1:eth1')).toBe('SAME_DEVICE');
    const fitted = run(s, { type: 'device.optic', deviceId: 'sw1', portId: 'sfp1', fiber: 'sm' });
    expect(suggestCable(fitted, ref('sw1:sfp1'), ref('sw2:sfp1'))).toEqual({
      ok: true, media: 'fiber-sm', optics: [{ type: 'device.optic', deviceId: 'sw2', portId: 'sfp1', fiber: 'sm' }],
    });
  });

  it('lists exactly the ports the connect command accepts', () => {
    let s = lab();
    s = run(s, { type: 'cable.connect', cableId: 'c1', a: ref('sw1:eth0'), b: ref('sw2:eth0'), media: 'copper-crossover' });
    const targets = cableTargets(s, ref('r1:eth0'));
    expect(targets.has('sw1::eth0')).toBe(false);
    expect(targets.get('sw1::eth1')).toBe('copper-straight');
    // A cage takes the same cable once an RJ45 module is in it.
    expect(targets.get('sw1::sfp1')).toBe('copper-straight');
    for (const [key, media] of targets) {
      const [deviceId, portId] = key.split('::') as [string, string];
      const plan = planCable(s, ref('r1:eth0'), { deviceId, portId }, 'probe');
      expect(plan.ok && plan.media).toBe(media);
      if (plan.ok) run(s, { type: 'batch', commands: plan.commands });
    }
    const straight = new Set(getCompatibleFreePorts(s, ref('r1:eth0'), 'copper-straight').map((p) => `${p.deviceId}::${p.portId}`));
    const bare = [...cableTargets(s, ref('r1:eth0'), 'copper-straight').keys()].filter((k) => !k.includes('::sfp'));
    expect(new Set(bare)).toEqual(straight);
  });

  it('moves a group in one step and lets a single device jump over its neighbour', () => {
    let s = lab();
    const down = planShift(s, ['sw1', 'sw2'], -1);
    expect(down.ok).toBe(true);
    if (down.ok) s = run(s, { type: 'batch', commands: down.commands });
    expect([at(s, 'sw1'), at(s, 'sw2')]).toEqual([9, 8]);
    const blocked = planShift(s, ['sw1', 'sw2'], -1);
    expect(blocked.ok ? '' : blocked.error.code).toBe('RACK_OVERLAP');
    const jump = planNudge(s, ['r1'], 1);
    if (jump.ok) s = run(s, { type: 'batch', commands: jump.commands });
    expect(at(s, 'r1')).toBe(10);
    s = run(s, { type: 'device.lockPlacement', deviceId: 'r1', locked: true });
    const locked = planNudge(s, ['r1'], 1);
    expect(locked.ok ? '' : locked.error.code).toBe('DEVICE_LOCKED');
  });

  it('swaps devices of one height only', () => {
    let s = lab();
    const swap = planSwap(s, 'r1', 'sw1');
    if (swap?.ok) s = run(s, { type: 'batch', commands: swap.commands });
    expect([at(s, 'r1'), at(s, 'sw1')]).toEqual([10, 7]);
    expect(planSwap(s, 'r1', 'srv')).toBeUndefined();
  });

  it('checks a slot before the drop and finds the nearest free one', () => {
    const s = lab();
    const slot = (startU: number) => ({ rackId: 'k', startU, mountFace: 'front' as const });
    expect(checkSlot(s, { profileId: 'generic-server-2u' }, slot(5)).ok).toBe(true);
    const over = checkSlot(s, { profileId: 'generic-server-2u' }, slot(6));
    expect(over.ok ? '' : over.error.code).toBe('RACK_OVERLAP');
    const desk = checkSlot(s, { deviceId: 'pc' }, slot(1));
    expect(desk.ok ? '' : desk.error.code).toBe('DEVICE_NOT_RACK_MOUNTABLE');
    expect(nearestSlot(s, { profileId: 'generic-router-1u' }, 'k', 'front', 9)).toBe(8);
  });

  it('re-plugs one end, keeps the label and changes the cable type when the new port needs it', () => {
    let s = lab();
    s = run(s, { type: 'cable.connect', cableId: 'c1', a: ref('r1:eth0'), b: ref('sw1:eth0'), media: 'copper-straight', label: 'uplink' });
    const move = planReplug(s, 'c1', ref('sw1:eth0'), ref('sw2:eth5'));
    if (move.ok) s = run(s, { type: 'batch', commands: move.commands });
    expect(s.cables).toHaveLength(1);
    expect(s.cables[0]).toMatchObject({ id: 'c1', label: 'uplink', media: 'copper-straight', a: ref('r1:eth0'), b: ref('sw2:eth5') });
    const wrong = planReplug(s, 'c1', ref('sw2:eth5'), ref('sw1:console'));
    expect(wrong.ok ? '' : wrong.error.code).toBe('ROLE_MISMATCH');
  });

  it('leaves everything as it was when one step of a batch fails', () => {
    const s = lab();
    const res = reducePhysicalCommand(s, {
      type: 'batch',
      commands: [
        { type: 'device.unplace', deviceId: 'r1' },
        { type: 'device.unplace', deviceId: 'sw1' },
        { type: 'device.place', deviceId: 'sw1', rackId: 'k', startU: 9, mountFace: 'front' },
      ],
    });
    expect(res.ok).toBe(false);
    expect(at(s, 'r1')).toBe(7);
  });

  it.each(['small-office', 'floor', 'core', 'security'] as const)('builds the %s rack with every cable complete, twice over', (kit) => {
    let s = createEmptyPhysicalTopology();
    for (const prefix of ['a', 'b']) s = run(s, { type: 'batch', commands: planRackKit(s, kit, prefix).commands });
    expect(new Set(s.racks.map((r) => r.label)).size).toBe(2);
    expect(Math.abs(s.racks[0]!.positionMm[0] - s.racks[1]!.positionMm[0])).toBeGreaterThanOrEqual(600);
    const paths = resolvePhysicalPaths(s);
    expect(paths.incomplete).toEqual([]);
    expect(paths.invalid).toEqual([]);
    expect(paths.complete.length).toBeGreaterThan(5);
  });

  it('duplicates hardware into the nearest free slot', () => {
    let s = run(lab(), { type: 'device.optic', deviceId: 'sw1', portId: 'sfp1', fiber: 'mm' });
    s = run(s, { type: 'batch', commands: planDuplicate(s, 'sw1', 'copy') });
    expect(s.devices.find((d) => d.id === 'copy')?.optics).toEqual({ sfp1: 'mm' });
    expect(at(s, 'copy')).toBeDefined();
  });
});

describe('expansion modules', () => {
  const start = () => {
    let s = createEmptyPhysicalTopology();
    s = run(s, { type: 'device.create', deviceId: 'sw', profileId: 'generic-switch-24' });
    return run(s, { type: 'device.create', deviceId: 'r', profileId: 'generic-router-1u' });
  };
  const sw = (s: PhysicalTopology) => s.devices.find((d) => d.id === 'sw')!;

  it('adds ports that take cables, each in its own place on the panel', () => {
    let s = run(start(), { type: 'device.addModule', deviceId: 'sw', module: '4sfp+' });
    s = run(s, { type: 'device.addModule', deviceId: 'sw', module: '2qsfp28' });
    const ports = portsOf(sw(s));
    expect(ports.filter((p) => p.id.startsWith('m')).map((p) => p.id)).toEqual(['m1p1', 'm1p2', 'm1p3', 'm1p4', 'm2p1', 'm2p2']);
    expect(new Set(ports.map((p) => p.id)).size).toBe(ports.length);
    expect(new Set(ports.map((p) => p.engineInterfaceSelector).filter(Boolean)).size).toBe(ports.filter((p) => p.engineInterfaceSelector).length);
    const spots = ports.filter((p) => p.face === 'front').map((p) => p.anchorMm.slice(0, 2).join());
    expect(new Set(spots).size).toBe(spots.length);
    const plan = planCable(s, { deviceId: 'r', portId: 'eth0' }, { deviceId: 'sw', portId: 'm2p1' }, 'c');
    if (plan.ok) s = run(s, { type: 'batch', commands: plan.commands });
    expect(s.cables).toHaveLength(1);
    const busy = reducePhysicalCommand(s, { type: 'device.removeModule', deviceId: 'sw' });
    expect(busy.ok ? '' : busy.error.code).toBe('PORT_OCCUPIED');
    s = run(run(s, { type: 'cable.disconnect', cableId: 'c' }), { type: 'device.removeModule', deviceId: 'sw' });
    expect(sw(s).modules).toEqual(['4sfp+']);
    expect(sw(s).optics).toEqual({});
  });

  it('stops when the chassis is full, and offers none for a PC', () => {
    let s = start();
    for (let i = 0; i < 16 && modulesFor(sw(s)).includes('4sfp'); i++) s = run(s, { type: 'device.addModule', deviceId: 'sw', module: '4sfp' });
    expect(portsOf(sw(s)).filter((p) => p.role === 'network').length).toBeLessThanOrEqual(60);
    expect(reducePhysicalCommand(s, { type: 'device.addModule', deviceId: 'sw', module: '4sfp' }).ok).toBe(false);
    expect(modulesFor({ profileId: 'generic-pc' })).toEqual([]);
  });
});
