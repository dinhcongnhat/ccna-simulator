import { describe, expect, it } from 'vitest';
import { createShell, type Firewall, type LightweightAp, type Pc, type Server } from '@ccna-sim/engine';
import { planDuplicate, planRackKit, type RackKit } from '@ccna-sim/lab-domain';
import { LabSessionRuntime, createWorkerMessageHandler } from '../src';

describe('@ccna-sim/lab-runtime', () => {
  it('supports deterministic save/export, reload/import, replay, and grading parity (A12, A15)', () => {
    const rt1 = LabSessionRuntime.createVerticalSliceDemo('s-replay-1');
    const cli = (deviceId: string, lines: string[]) => {
      for (const line of lines) {
        const res = rt1.execute({ type: 'cli.execute', deviceId, sessionId: 'console', line });
        expect(res.ok).toBe(true);
      }
    };

    cli('sw1', [
      'enable',
      'conf t',
      'vlan 10',
      'vlan 20',
      'int g0/1',
      'switchport mode trunk',
      'switchport trunk allowed vlan 10,20',
      'int g0/2',
      'switchport mode access',
      'switchport access vlan 10',
      'int g0/3',
      'switchport mode access',
      'switchport access vlan 20',
      'end',
    ]);
    cli('r1', [
      'enable',
      'conf t',
      'int g0/0',
      'no shut',
      'int g0/0.10',
      'encapsulation dot1q 10',
      'ip address 192.168.10.1 255.255.255.0',
      'int g0/0.20',
      'encapsulation dot1q 20',
      'ip address 192.168.20.1 255.255.255.0',
      'end',
    ]);

    const gradeBefore = rt1.grade({ runProbes: true });
    expect(gradeBefore.passed).toBe(true);
    expect(gradeBefore.earnedPoints).toBe(100);

    // Export JSON snapshot and load into a brand-new runtime instance
    const snapshotJson = JSON.stringify(rt1.exportSnapshot());
    const rt2 = new LabSessionRuntime({ sessionId: 's-replay-2' });
    const loaded = rt2.loadSnapshotJson(snapshotJson);
    expect(loaded.ok).toBe(true);

    // Grade on restored runtime matches deterministically (A12, A15)
    const gradeAfter = rt2.grade({ runProbes: true });
    expect(gradeAfter.passed).toBe(true);
    expect(gradeAfter.earnedPoints).toBe(100);
    expect(rt2.getProjection().cables).toHaveLength(rt1.getProjection().cables.length);
    expect(rt2.getProjection().racks).toHaveLength(1);
  });

  it('enforces optimistic revision concurrency, requestId deduplication, and scoped physical undo/redo', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('s-undo');
    const rev0 = rt.currentRevision;

    // Stale revision rejected with REVISION_CONFLICT
    const stale = rt.dispatch({
      sessionId: 's-undo',
      requestId: 'req-stale',
      expectedRevision: rev0 + 5,
      command: { type: 'cable.disconnect', cableId: 'c2' },
    });
    expect(stale.ok).toBe(false);
    expect(stale.error?.code).toBe('REVISION_CONFLICT');

    // Idempotent requestId deduplication returns cached result without double-applying
    const first = rt.dispatch({
      sessionId: 's-undo',
      requestId: 'req-unplug-1',
      expectedRevision: rev0,
      command: { type: 'cable.disconnect', cableId: 'c2' },
    });
    expect(first.ok).toBe(true);
    const revAfterUnplug = rt.currentRevision;
    expect(rt.getProjection().cables.some((c) => c.id === 'c2')).toBe(false);

    const dup = rt.dispatch({
      sessionId: 's-undo',
      requestId: 'req-unplug-1',
      expectedRevision: rev0,
      command: { type: 'cable.disconnect', cableId: 'c2' },
    });
    expect(dup.ok).toBe(true);
    expect(rt.currentRevision).toBe(revAfterUnplug);

    // Undo restores cable c2 AND engine link
    const undone = rt.execute({ type: 'history.undo' });
    expect(undone.ok).toBe(true);
    expect(rt.getProjection().cables.some((c) => c.id === 'c2')).toBe(true);
    expect(rt.engineAdapter.topology.links).toHaveLength(3);

    // Redo removes cable c2 again
    const redone = rt.execute({ type: 'history.redo' });
    expect(redone.ok).toBe(true);
    expect(rt.getProjection().cables.some((c) => c.id === 'c2')).toBe(false);
    expect(rt.engineAdapter.topology.links).toHaveLength(2);
  });

  it('handles serializable Web Worker RPC messages cleanly (structuredClone safe)', () => {
    const handle = createWorkerMessageHandler();
    const init = handle({ kind: 'init-demo', callId: 'c1', sessionId: 'worker-s1' });
    expect(init.kind).toBe('ready');
    // Verify message is strictly structuredClone-serializable (no engine class instances!)
    const cloned = structuredClone(init);
    expect(cloned.kind).toBe('ready');
    if (cloned.kind === 'ready') {
      expect(cloned.projection.racks).toHaveLength(1);
      expect(cloned.projection.logicalLinks).toHaveLength(3);
    }

    const cli = handle({
      kind: 'dispatch',
      callId: 'c2',
      request: {
        sessionId: 'worker-s1',
        requestId: 'w-req-1',
        expectedRevision: 0,
        command: { type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line: 'show version' },
      },
    });
    expect(cli.kind).toBe('result');
    if (cli.kind === 'result') {
      expect(cli.result.ok).toBe(true);
      expect(cli.result.cli?.output).toContain('Gigabit Ethernet');
    }
  });
});

describe('time and link conditions', () => {
  it('lets time pass without a new revision or an undo step', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('clock');
    const before = rt.getProjection();
    for (let k = 0; k < 60; k++) rt.tick(1000);
    const res = rt.execute({ type: 'sim.advance', ms: 5000 });
    expect(res.ok).toBe(true);
    const after = rt.getProjection();
    expect(after.virtualTimeMs).toBeGreaterThanOrEqual(before.virtualTimeMs + 65_000);
    expect(after.revision).toBe(before.revision);
    expect(after.undoDepth).toBe(before.undoDepth);
  });

  it('puts distance and loss on a cable, undoes it, and keeps it in a snapshot', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('wan');
    const cable = rt.currentPhysical.cables.find((c) => c.media !== 'console' && c.media !== 'power')!;
    const conditions = { distanceKm: 1200, lossPct: 1 };
    expect(rt.execute({ type: 'cable.setConditions', cableId: cable.id, conditions }).ok).toBe(true);
    const live = () => rt.engineAdapter.topology.links.some((l) => l.conditions?.distanceKm === 1200);
    expect(live()).toBe(true);
    const copy = new LabSessionRuntime();
    expect(copy.loadSnapshotJson(JSON.stringify(rt.exportSnapshot())).ok).toBe(true);
    expect(copy.currentPhysical.cables.find((c) => c.id === cable.id)?.conditions).toEqual(conditions);
    expect(copy.engineAdapter.topology.links.some((l) => l.conditions?.distanceKm === 1200)).toBe(true);
    rt.execute({ type: 'history.undo' });
    expect(live()).toBe(false);
    expect(rt.execute({ type: 'cable.setConditions', cableId: cable.id, conditions: { lossPct: 200 } }).ok).toBe(false);
  });
});

describe('rack edits', () => {
  it('brings a removed device back with its configuration when the removal is undone', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('undo');
    for (const line of ['enable', 'configure terminal', 'interface g0/0', 'description to the core', 'end'])
      rt.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line });
    const links = rt.engineAdapter.topology.links.length;
    rt.execute({ type: 'device.remove', deviceId: 'r1' });
    expect(rt.engineAdapter.topology.links.length).toBeLessThan(links);
    expect(rt.execute({ type: 'history.undo' }).ok).toBe(true);
    expect(rt.engineAdapter.exportDeviceRunningConfig('r1')).toContain('description to the core');
    expect(rt.engineAdapter.topology.links).toHaveLength(links);

    rt.execute({ type: 'device.remove', deviceId: 'r1' });
    rt.execute({ type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u' });
    expect(rt.engineAdapter.exportDeviceRunningConfig('r1')).not.toContain('description to the core');
  });

  it('runs a batch as one undo step, or not at all', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('batch');
    const depth = rt.getProjection().undoDepth;
    const cables = rt.currentPhysical.cables.length;
    const [first, second] = rt.currentPhysical.cables;
    const drop = (cableId: string) => ({ type: 'cable.disconnect' as const, cableId });
    expect(rt.execute({ type: 'batch', commands: [drop(first!.id), drop('nope')] }).ok).toBe(false);
    expect(rt.currentPhysical.cables).toHaveLength(cables);
    expect(rt.execute({ type: 'batch', commands: [drop(first!.id), drop(second!.id)] }).ok).toBe(true);
    expect(rt.getProjection().undoDepth).toBe(depth + 1);
    rt.execute({ type: 'history.undo' });
    expect(rt.currentPhysical.cables).toHaveLength(cables);
  });

  it('keeps the log of a router with the saved lab', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('s-log');
    for (const line of ['enable', 'conf t', 'int g0/0', 'no shut', 'shut', 'end']) rt.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line });
    const log = (r: LabSessionRuntime) => {
      const res = r.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line: 'show logging' });
      return JSON.stringify(res).match(/%[A-Z]+-\d-[A-Z_]+: [^\\"]+/g) ?? [];
    };
    const before = log(rt);
    expect(before.some((l) => l.includes('administratively down'))).toBe(true);
    const rt2 = new LabSessionRuntime({ sessionId: 's-log-2' });
    expect(rt2.loadSnapshotJson(JSON.stringify(rt.exportSnapshot())).ok).toBe(true);
    rt2.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line: 'enable' });
    expect(log(rt2)).toEqual(before);
  });

  it('opens a saved lab with its routes, powering everything on at once', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('s-ospf');
    const cli = (r: LabSessionRuntime, line: string) => JSON.stringify(r.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line }));
    expect(rt.execute({ type: 'device.create', deviceId: 'r2', profileId: 'generic-router-1u', hostname: 'R2' }).ok).toBe(true);
    const port = (d: string, k: number) => rt.getProjection().devices.find((x) => x.id === d)!.ports.filter((x) => x.role === 'network')[k]!.id;
    expect(rt.execute({ type: 'cable.connect', cableId: 'wan', a: { deviceId: 'r1', portId: port('r1', 1) }, b: { deviceId: 'r2', portId: port('r2', 1) }, media: 'copper-crossover' }).ok).toBe(true);
    for (const line of ['enable', 'conf t', 'int g0/1', 'ip address 10.0.0.1 255.255.255.252', 'no shut', 'router ospf 1', 'network 10.0.0.0 0.0.0.3 area 0', 'end']) cli(rt, line);
    for (const line of ['enable', 'conf t', 'int lo0', 'ip address 9.9.9.9 255.255.255.255', 'int g0/1', 'ip address 10.0.0.2 255.255.255.252', 'no shut', 'router ospf 1', 'network 0.0.0.0 255.255.255.255 area 0', 'end'])
      rt.execute({ type: 'cli.execute', deviceId: 'r2', sessionId: 'console', line });
    expect(cli(rt, 'show ip route')).toMatch(/O +9\.9\.9\.9 \[110\/2\] via 10\.0\.0\.2/);
    const again = new LabSessionRuntime({ sessionId: 's-ospf-2' });
    expect(again.loadSnapshotJson(JSON.stringify(rt.exportSnapshot())).ok).toBe(true);
    cli(again, 'enable');
    expect(cli(again, 'show ip route')).toMatch(/O +9\.9\.9\.9 \[110\/2\] via 10\.0\.0\.2/);
  });
});

describe('whole device configurations', () => {
  const add = (rt: LabSessionRuntime, deviceId: string, profileId: string) => expect(rt.execute({ type: 'device.create', deviceId, profileId, logicalPosition: { x: 0, y: 0 } }).ok).toBe(true);
  const type = (rt: LabSessionRuntime, deviceId: string, lines: string) => {
    for (const line of lines.split('\n')) rt.execute({ type: 'cli.execute', deviceId, sessionId: 'console', line });
  };

  it('duplicates a firewall with everything on it except its name, in one undo step', () => {
    const rt = new LabSessionRuntime({ sessionId: 's-dup' });
    add(rt, 'fw1', 'generic-firewall-1u');
    type(rt, 'fw1', 'enable\nconf t\ninterface g0/1\nnameif inside\nip address 10.0.0.1 255.255.255.0\nspeed 100\nduplex full\nno shutdown\naccess-list IN extended permit ip any any\naccess-group IN in interface inside\nend');
    const spec = rt.deviceSpec('fw1')!;
    expect(rt.execute({ type: 'batch', commands: planDuplicate(rt.currentPhysical, 'fw1', 'fw2', spec) }).ok).toBe(true);
    const copy = rt.engineAdapter.exportDeviceRunningConfig('fw2')!;
    expect(copy).toContain('access-group IN in interface inside');
    expect(copy).toMatch(/ ip address 10\.0\.0\.1 255\.255\.255\.0\n speed 100\n duplex full/);
    expect(copy).not.toContain('hostname FW1');
    rt.execute({ type: 'history.undo' });
    expect(rt.getProjection().devices.map((d) => d.id)).toEqual(['fw1']);
  });

  it('leaves the lab as it was when a configuration is refused', () => {
    const rt = new LabSessionRuntime({ sessionId: 's-bad' });
    const res = rt.execute({ type: 'batch', commands: [{ type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u', logicalPosition: { x: 0, y: 0 } }, { type: 'device.configure', deviceId: 'r1', spec: { config: 'conf t\nnot a command' } }] });
    expect(res.ok).toBe(false);
    expect(res.error?.message).toContain('not a command');
    expect(rt.getProjection().devices).toEqual([]);
  });

  it('a snapshot keeps what was set on servers, phones and access points in their windows', () => {
    const rt = new LabSessionRuntime({ sessionId: 's-host' });
    add(rt, 'srv', 'generic-server-2u');
    add(rt, 'ap', 'generic-ap');
    add(rt, 'pc', 'generic-pc');
    const srv = rt.engineAdapter.getEngineDevice('srv') as Server;
    srv.configure('10.0.0.5', 24, '10.0.0.1');
    createShell(srv).execute('dhcp pool LAN 10.0.0.0 255.255.255.0 10.0.0.1 10.0.0.5');
    srv.files.set('notes.txt', 'hello');
    srv.dnsEnabled = false;
    (rt.engineAdapter.getEngineDevice('ap') as LightweightAp).primaryBase = { name: 'WLC1', address: '10.0.0.9' };
    (rt.engineAdapter.getEngineDevice('pc') as Pc).dnsServer = '10.0.0.5';
    const again = new LabSessionRuntime({ sessionId: 's-host-2' });
    expect(again.loadSnapshotJson(JSON.stringify(rt.exportSnapshot())).ok).toBe(true);
    expect(again.restoreProblems).toEqual([]);
    const copy = again.engineAdapter.getEngineDevice('srv') as Server;
    expect(copy.nic.ip?.address).toBe('10.0.0.5');
    expect([...copy.dhcpServer.pools.keys()]).toEqual(['LAN']);
    expect([copy.files.get('notes.txt'), copy.dnsEnabled]).toEqual(['hello', false]);
    expect((again.engineAdapter.getEngineDevice('ap') as LightweightAp).primaryBase).toEqual({ name: 'WLC1', address: '10.0.0.9' });
    expect((again.engineAdapter.getEngineDevice('pc') as Pc).dnsServer).toBe('10.0.0.5');
  });
});

describe('configured rack kits', () => {
  /** Two kits of a kind in one room: what they are, and the device ids of each. */
  const build = (kit: RackKit) => {
    const rt = new LabSessionRuntime({ sessionId: `s-kit-${kit}` });
    for (const prefix of ['a', 'b']) {
      const site = rt.freeSite();
      const res = rt.execute({ type: 'batch', commands: planRackKit(rt.currentPhysical, kit, prefix, site).commands });
      expect(res.error?.message).toBeUndefined();
      expect(site).toBe(prefix === 'a' ? 1 : 2);
    }
    for (let k = 0; k < 60; k++) rt.engineAdapter.topology.advance(1000);
    const pc = (id: string) => rt.engineAdapter.getEngineDevice(id) as Pc;
    const reaches = (from: string, to: string) => {
      const shell = createShell(pc(from));
      shell.execute(`ping ${to}`);
      return shell.execute(`ping ${to}`).match(/Reply from [\d.]+: bytes|bytes from/g)?.length ?? 0;
    };
    return { rt, pc, reaches };
  };

  it('small office: PCs get an address and reach the switch', () => {
    const { pc, reaches } = build('small-office');
    expect(pc('b-pc1').nic.ip?.address).toMatch(/^10\.102\.10\.10[01]$/);
    expect(reaches('a-pc1', pc('a-pc2').nic.ip!.address)).toBe(4);
    expect(reaches('a-pc1', '10.101.99.2')).toBe(4);
  });

  it('floor: PCs on both access switches and the router reach each other', () => {
    const { pc, reaches } = build('floor');
    expect(pc('a-pc2').nic.ip?.address).toBe('10.101.20.100');
    expect(pc('a-phone').nic.ip?.address).toBe('10.101.30.100');
    expect(reaches('a-pc1', '10.101.20.100')).toBe(4);
    expect(reaches('a-pc2', '10.101.255.1')).toBe(4);
  });

  it('core: the servers keep their gateway when a core switch is switched off', () => {
    const { rt, reaches } = build('core');
    expect(reaches('a-srv1', '10.101.40.12')).toBe(4);
    expect(reaches('a-srv2', '10.101.255.1')).toBe(4);
    rt.engineAdapter.getEngineDevice('a-core1')!.powered = false;
    rt.engineAdapter.topology.converge();
    expect(reaches('a-srv2', '10.101.40.1')).toBe(4);
    expect(reaches('a-srv2', '10.101.255.1')).toBe(4);
  });

  it('security: a failover pair with NAT and a published server, which a snapshot keeps', () => {
    const { rt, reaches } = build('security');
    const fw = (id: string, from = rt) => from.engineAdapter.getEngineDevice(id) as Firewall;
    expect([fw('a-fw1').failover.role, fw('a-fw2').failover.role]).toEqual(['active', 'standby']);
    expect(reaches('a-pc', '198.51.1.1')).toBe(4);
    expect(reaches('a-pc', '10.101.200.10')).toBe(4);
    const again = new LabSessionRuntime({ sessionId: 's-kit-again' });
    expect(again.loadSnapshotJson(JSON.stringify(rt.exportSnapshot())).ok).toBe(true);
    expect(again.restoreProblems).toEqual([]);
    for (let k = 0; k < 60; k++) again.engineAdapter.topology.advance(1000);
    expect([fw('a-fw1', again).failover.role, fw('a-fw2', again).failover.role].sort()).toEqual(['active', 'standby']);
    expect(again.engineAdapter.exportDeviceRunningConfig('a-fw2')).toContain('access-group OUTSIDE-IN in interface outside');
  });

  it('hands out the same object for every device, port and cable that a command did not touch', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('s-same');
    const cli = (deviceId: string, line: string) => rt.execute({ type: 'cli.execute', deviceId, sessionId: 'console', line }).projection!;
    cli('r1', 'enable');
    const before = rt.getProjection();
    const read = cli('r1', 'show ip interface brief');
    expect(read.revision).toBeGreaterThan(before.revision);
    expect(read.devices).toBe(before.devices);
    expect(read.cables).toBe(before.cables);
    expect(read.racks).toBe(before.racks);

    cli('r1', 'conf t');
    const renamed = cli('r1', 'hostname EDGE');
    const changed = renamed.devices.filter((d) => d !== before.devices.find((x) => x.id === d.id)).map((d) => d.id);
    expect(changed).toContain('r1');
    // Only the router, and the devices whose ports name it as their neighbour.
    const neighbours = before.devices.filter((d) => d.ports.some((p) => p.peerSummary?.startsWith('R1:'))).map((d) => d.id);
    expect([...changed].sort()).toEqual(['r1', ...neighbours].sort());
    expect(renamed.cables).toBe(before.cables);
  });
});
