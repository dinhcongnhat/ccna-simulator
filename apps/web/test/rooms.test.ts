import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabSnapshotV1 } from '@ccna-sim/contracts';
import { IosDevice } from '@ccna-sim/engine';

const { drafts } = vi.hoisted(() => ({ drafts: new Map<string, { sessionId: string; snapshotJson: string; updatedAt: number }>() }));
vi.mock('../src/storage/academyDb', () => ({
  loadLabDraft: async (id: string) => drafts.get(id),
  saveLabDraft: async (id: string, snapshot: LabSnapshotV1) => {
    drafts.set(id, { sessionId: id, snapshotJson: JSON.stringify(snapshot), updatedAt: 1 });
    return { ok: true, savedAt: 1 };
  },
}));
import { addressOfDraft, useStudio } from '../src/state/studio';

const s = () => useStudio.getState();
const type = (id: string, ...lines: string[]) => {
  const shell = s().runtime.engineAdapter.shellFor(id, 'console')!;
  for (const line of lines) shell.execute(line);
  s().touchFromExternalCli();
};
const ios = (id: string) => s().runtime.engineAdapter.ownDevice(id) as IosDevice;

beforeEach(() => drafts.clear());

describe('the rooms of the Data Center', () => {
  it('keeps what was done in each room, under its own name', async () => {
    expect(await s().openRoom('rack-42u')).toBe(true);
    type('r1', 'enable', 'configure terminal', 'hostname OFFICE', 'end', 'write memory');
    // Another room is opened before the timer of the autosave has run out.
    expect(await s().openRoom('hall')).toBe(true);
    expect(s().projection.racks.map((r) => r.id)).toEqual(['rack-a01', 'rack-a02', 'rack-a03']);
    type('acc1', 'enable', 'configure terminal', 'hostname FLOOR-1', 'end', 'write memory');
    await s().openRoom('rack-42u');
    expect([...drafts.keys()]).toEqual(['datacenter-default', 'datacenter-hall']);
    expect(ios('r1').hostname).toBe('OFFICE');
    await s().openRoom('hall');
    expect(ios('acc1').hostname).toBe('FLOOR-1');
    expect(ios('acc1').startupConfig).toContain('hostname FLOOR-1');
    // As new again, on request only.
    await s().openRoom('hall', { fresh: true });
    expect(ios('acc1').hostname).toBe('ACC1');
  });

  it('writes the lab down at once after write memory', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const opened = s().openRoom('rack-42u');
      await vi.runAllTimersAsync();
      await opened;
      drafts.clear();
      vi.stubGlobal('window', globalThis);
      type('r1', 'enable', 'configure terminal', 'hostname OFFICE', 'end');
      await vi.advanceTimersByTimeAsync(100);
      expect(drafts.size).toBe(0);
      type('r1', 'write memory');
      await vi.advanceTimersByTimeAsync(1);
      expect(drafts.get('datacenter-default')?.snapshotJson).toContain('hostname OFFICE');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('grades a lab that was put back from its draft', async () => {
    expect(await s().openRoom('no-such-lab')).toBe(false);
    await s().openRoom('router-basics');
    const before = await s().gradeNow();
    // The first task is to name the router R1.
    expect(before.results[0]!.status).toBe('fail');
    const router = s().projection.devices.find((d) => d.engineKind === 'router')!.id;
    type(router, 'enable', 'configure terminal', 'hostname GATEWAY', 'end');
    const edited = await s().gradeNow();
    await s().openRoom('hall');
    await s().openRoom('router-basics');
    expect(ios(router).hostname).toBe('GATEWAY');
    const again = await s().gradeNow();
    expect(again.results.map((r) => r.status)).toEqual(edited.results.map((r) => r.status));
    // The checks look at the devices on screen, not at those the lab was first built with.
    type(router, 'enable', 'configure terminal', 'hostname R1', 'end');
    expect(ios(router).hostname).toBe('R1');
    expect((await s().gradeNow()).results[0]!.status).toBe('pass');
  });

  it('knows which address opens a draft', () => {
    expect(addressOfDraft('datacenter-default')).toBe('#/datacenter?lab=rack-42u');
    expect(addressOfDraft('datacenter-hall')).toBe('#/datacenter?lab=hall');
    expect(addressOfDraft('dc-ccna-router-basics')).toBe('#/datacenter?lab=router-basics');
  });
});
