import { describe, expect, it } from 'vitest';
import { LabRun, findLab } from '@ccna-sim/engine';
import rackLabFixture from '../../../examples/rack-lab.example.json';
import { reducePhysicalCommand } from '@ccna-sim/lab-domain';
import {
  EngineAdapter,
  applyDefaultDemoConfigs,
  buildVerticalSliceRackLab,
  gradeAcademyObjectives,
  loadRackLabFixture,
  verifyCatalogAgainstEngine,
  wrapUpstreamLabRun,
} from '../src';

describe('@ccna-sim/engine-adapter', () => {
  it('verifies every supported device catalog port maps cleanly to a real engine physical interface', () => {
    const report = verifyCatalogAgainstEngine();
    for (const item of report) {
      expect(item.ok, `Profile ${item.profileId} failed: ${item.errors.join(', ')}`).toBe(true);
    }
    const sw24 = report.find((r) => r.profileId === 'generic-switch-24');
    expect(sw24?.verifiedPorts).toHaveLength(26);
    expect(sw24?.verifiedPorts[25]?.nativeName).toBe('GigabitEthernet0/26');
    expect(report.find(r=>r.profileId==='generic-switch-48')?.verifiedPorts).toHaveLength(52);
    expect(sw24?.verifiedPorts[0]?.nativeName).toBe('GigabitEthernet0/1');
    expect(sw24?.verifiedPorts[23]?.nativeName).toBe('GigabitEthernet0/24');
  });

  it('executes the complete vertical slice from examples/rack-lab.example.json including patch unplug negative test (A03, A05, A06, A07, A08)', () => {
    const loaded = loadRackLabFixture(rackLabFixture);
    let { physical } = loaded;
    const { adapter, objectives } = loaded;

    // Physical path via PP1 produced EXACTLY ONE active engine link between SW1 and R1
    // plus PC1-SW1 and PC2-SW1 = 3 total engine links (zero phantom switch hops for PP1!)
    expect(adapter.topology.links).toHaveLength(3);

    // Configure PCs, SW1 (VLAN 10/20 + trunk), and R1 (Router-on-a-Stick) via real CLI
    applyDefaultDemoConfigs(adapter);

    const runCli = (devId: string, lines: string[]) => {
      for (const line of lines) {
        const res = adapter.executeCli(physical, devId, line);
        expect(res.ok).toBe(true);
      }
    };

    runCli('sw1', [
      'enable',
      'configure terminal',
      'vlan 10',
      'name SALES',
      'vlan 20',
      'name ENG',
      'interface g0/1',
      'switchport mode trunk',
      'switchport trunk allowed vlan 10,20',
      'interface g0/2',
      'switchport mode access',
      'switchport access vlan 10',
      'interface g0/3',
      'switchport mode access',
      'switchport access vlan 20',
      'end',
    ]);

    runCli('r1', [
      'enable',
      'configure terminal',
      'interface g0/0',
      'no shutdown',
      'interface g0/0.10',
      'encapsulation dot1q 10',
      'ip address 192.168.10.1 255.255.255.0',
      'interface g0/0.20',
      'encapsulation dot1q 20',
      'ip address 192.168.20.1 255.255.255.0',
      'end',
    ]);

    // Grade all 5 objectives: 100/100 PASS (A05)
    const grade1 = gradeAcademyObjectives(adapter, physical, objectives, { runProbes: true });
    expect(grade1.passed).toBe(true);
    expect(grade1.earnedPoints).toBe(100);
    expect(grade1.maxPoints).toBe(100);

    // Verify LED projection: SW1 Gi0/1 and R1 Gi0/0 both green / operUp
    const projUp = adapter.buildProjection(physical, { sessionId: 's1', revision: 1, undoDepth: 0, redoDepth: 0 });
    const r1Port = projUp.devices.find((d) => d.id === 'r1')?.ports.find((p) => p.id === 'eth0');
    expect(r1Port?.led).toBe('green');
    expect(r1Port?.operUp).toBe(true);

    // A07: CLI `shutdown` keeps physical cable intact, turns LED off, and breaks ping
    runCli('r1', ['configure terminal', 'interface g0/0', 'shutdown', 'end']);
    expect(physical.cables).toHaveLength(4); // cables still plugged!
    const projShut = adapter.buildProjection(physical, { sessionId: 's1', revision: 2, undoDepth: 0, redoDepth: 0 });
    const r1Shut = projShut.devices.find((d) => d.id === 'r1')?.ports.find((p) => p.id === 'eth0');
    expect(r1Shut?.adminUp).toBe(false);
    expect(r1Shut?.operUp).toBe(false);
    expect(r1Shut?.led).toBe('off');
    expect(gradeAcademyObjectives(adapter, physical, [objectives[4]!]).passed).toBe(false);

    // `no shutdown` restores ping
    runCli('r1', ['configure terminal', 'interface g0/0', 'no shutdown', 'end']);
    expect(gradeAcademyObjectives(adapter, physical, [objectives[4]!]).passed).toBe(true);

    // A06 / A08 Negative Test: Unplug rear patch segment c2 -> engine link disappears, ping FAILS!
    const unplugged = reducePhysicalCommand(physical, { type: 'cable.disconnect', cableId: 'c2' });
    expect(unplugged.ok).toBe(true);
    if (!unplugged.ok) return;
    physical = unplugged.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.topology.links).toHaveLength(2); // SW1-R1 link removed; PC1-SW1 & PC2-SW1 untouched!

    const gradeAfterUnplug = gradeAcademyObjectives(adapter, physical, objectives, { runProbes: true });
    expect(gradeAfterUnplug.results.find((r) => r.objectiveId === 'o1')?.status).toBe('fail');
    expect(gradeAfterUnplug.results.find((r) => r.objectiveId === 'o5')?.status).toBe('fail');

    // Replug c2 -> link & reachability recover after convergence!
    const replugged = reducePhysicalCommand(physical, {
      type: 'cable.connect',
      cableId: 'c2',
      a: { deviceId: 'pp1', portId: 'rear01' },
      b: { deviceId: 'r1', portId: 'eth0' },
      media: 'copper-straight',
    });
    expect(replugged.ok).toBe(true);
    if (!replugged.ok) return;
    physical = replugged.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.topology.links).toHaveLength(3);
    expect(gradeAcademyObjectives(adapter, physical, objectives, { runProbes: true }).passed).toBe(true);
  });

  it('enforces real PDU power off/on, console cable gating, and atomic rollback on engine failure (A10, A11)', () => {
    const loaded = buildVerticalSliceRackLab();
    let { physical } = loaded;
    const { adapter } = loaded;
    applyDefaultDemoConfigs(adapter);

    // Plug R1 PSU1 into PDU1 out01 -> R1 now requires physical PDU feed
    let step = reducePhysicalCommand(physical, {
      type: 'cable.connect',
      cableId: 'pwr-r1',
      a: { deviceId: 'pdu1', portId: 'out01' },
      b: { deviceId: 'r1', portId: 'psu1' },
      media: 'power',
    });
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    physical = step.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.getEngineDevice('r1')?.powered).toBe(true);

    // Turn off PDU outlet -> R1 powers off & CLI refuses access (A10)
    step = reducePhysicalCommand(physical, { type: 'pdu.outletPower', deviceId: 'pdu1', portId: 'out01', on: false });
    if (!step.ok) throw new Error();
    physical = step.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.getEngineDevice('r1')?.powered).toBe(false);
    const cliOff = adapter.executeCli(physical, 'r1', 'show version');
    expect(cliOff.ok).toBe(false);
    if (!cliOff.ok) expect(cliOff.code).toBe('DEVICE_POWERED_OFF');

    // Restore PDU outlet -> R1 powers back on
    step = reducePhysicalCommand(physical, { type: 'pdu.outletPower', deviceId: 'pdu1', portId: 'out01', on: true });
    if (!step.ok) throw new Error();
    physical = step.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.getEngineDevice('r1')?.powered).toBe(true);

    // Console cable policy enforcement
    step = reducePhysicalCommand(physical, { type: 'session.setPolicy', requireConsoleCable: true });
    if (!step.ok) throw new Error();
    physical = step.state;
    const blockedCli = adapter.executeCli(physical, 'r1', 'enable');
    expect(blockedCli.ok).toBe(false);
    if (!blockedCli.ok) expect(blockedCli.code).toBe('CONSOLE_REQUIRED');

    // Attach console cable PC1:console -> R1:console -> CLI works, zero extra Ethernet links!
    const linksBefore = adapter.topology.links.length;
    step = reducePhysicalCommand(physical, {
      type: 'cable.connect',
      cableId: 'con-r1',
      a: { deviceId: 'pc1', portId: 'console' },
      b: { deviceId: 'r1', portId: 'console' },
      media: 'console',
    });
    if (!step.ok) throw new Error();
    physical = step.state;
    expect(adapter.reconcile(physical).ok).toBe(true);
    expect(adapter.topology.links.length).toBe(linksBefore);
    expect(adapter.executeCli(physical, 'r1', 'enable').ok).toBe(true);

    // Atomic rollback test on injected engine failure
    const prevLinkCount = adapter.topology.links.length;
    adapter.options.failNextConnect = true;
    const addLink = reducePhysicalCommand(physical, {
      type: 'cable.connect',
      cableId: 'extra-sw-r',
      a: { deviceId: 'sw1', portId: 'eth7' },
      b: { deviceId: 'r1', portId: 'eth2' },
      media: 'copper-straight',
    });
    expect(addLink.ok).toBe(true);
    if (!addLink.ok) return;
    const failRes = adapter.reconcile(addLink.state);
    expect(failRes.ok).toBe(false);
    // Topology links remain intact after rollback!
    expect(adapter.topology.links.length).toBe(prevLinkCount);
  });

  it('wraps any upstream LabRun cleanly into a unified 2D+3D PhysicalTopology without losing existing state', () => {
    const lab = findLab('router-on-a-stick')!;
    const run = new LabRun(lab);
    const { physical, adapter } = wrapUpstreamLabRun(run);
    expect(physical.racks).toHaveLength(1);
    expect(physical.devices.length).toBe(lab.topology.devices.length);
    expect(physical.cables.length).toBe(lab.topology.links.length);
    const proj = adapter.buildProjection(physical, { sessionId: 'lab', revision: 1, undoDepth: 0, redoDepth: 0 });
    expect(proj.logicalLinks.length).toBe(lab.topology.links.length);
  });
});
