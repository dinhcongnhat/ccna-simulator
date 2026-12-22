import { describe, expect, it } from 'vitest';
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
