import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { Pool, type PoolOptions } from '../src/pool';
import { bundle } from './bundle';

const bytes = (job: unknown) => new Uint8Array(Buffer.from(JSON.stringify(job)));
const options: PoolOptions = { limit: 300, reuse: 100, memoryMb: 64 };

describe('workers that stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pool-'));
  const script = pathToFileURL(join(dir, 'worker.mjs'));
  writeFileSync(
    script,
    `import { parentPort, threadId } from 'node:worker_threads';
     let jobs = 0;
     parentPort.on('message', (m) => {
       const what = JSON.parse(Buffer.from(m).toString()); jobs++;
       if (what === 'hang') for (;;);
       if (what === 'throw') throw new Error('broken');
       if (what === 'exit') process.exit(1);
       if (what === 'memory') { const all = []; for (;;) all.push(new Array(1e5).fill(all.length)); }
       parentPort.postMessage(what === 'no' ? { error: 'refused' } : { value: { threadId, jobs }, spent: what === 'spent' });
     });`,
  );
  const pools: Pool<{ threadId: number; jobs: number }>[] = [];
  const make = (size: number, more: Partial<PoolOptions> = {}) => {
    const pool = new Pool<{ threadId: number; jobs: number }>(script, size, { ...options, ...more });
    pools.push(pool);
    return pool;
  };
  afterAll(async () => {
    await Promise.all(pools.map((p) => p.close()));
    rmSync(dir, { recursive: true });
  });

  it('uses a worker again and runs several at once', async () => {
    const pool = make(2);
    const first = await Promise.all([pool.run(bytes(1)), pool.run(bytes(2))]);
    expect(first[0]!.threadId).not.toBe(first[1]!.threadId);
    expect((await pool.run(bytes(3))).jobs).toBe(2);
  });

  it.each([
    ['hang', 'exceeded time limit'],
    ['throw', 'broken'],
    ['exit', 'stopped'],
    ['memory', 'memory limit'],
  ])('goes on after a job that ends with: %s', async (job, message) => {
    const pool = make(1, { limit: job === 'memory' ? 20_000 : 300 });
    const before = await pool.run(bytes(1));
    await expect(pool.run(bytes(job))).rejects.toThrow(message);
    const after = await pool.run(bytes(1));
    expect(after.threadId).not.toBe(before.threadId);
    expect(after.jobs).toBe(1);
  }, 30_000);

  it('keeps the worker after a refusal, and replaces it when it is spent or has done enough', async () => {
    const pool = make(1, { reuse: 4 });
    await expect(pool.run(bytes('no'))).rejects.toThrow('refused');
    expect((await pool.run(bytes(1))).jobs).toBe(2);
    await pool.run(bytes('spent'));
    for (const jobs of [1, 2, 3, 4, 1]) expect((await pool.run(bytes(1))).jobs).toBe(jobs);
  });
});

describe('the grader, a job after others', () => {
  let grader: Awaited<ReturnType<typeof bundle>>;
  beforeAll(async () => void (grader = await bundle()), 30_000);
  afterAll(() => grader.remove());

  it('gives the same marks as a grader that has just started', async () => {
    const cli = (device: string, lines: string) => ['enable', 'conf t', ...lines.split('\n'), 'end', 'write memory'].map((line) => ({ device, line }));
    const typed: [string, { device: string; line: string }[]][] = [
      ['exam-office', cli('access', 'vlan 30\nname SALES\nint range g0/1 - 2\nswitchport mode access\nswitchport access vlan 30')],
      ['exam-branch', cli('edge', 'int g0/0\nip address 192.168.10.1 255.255.255.0\nno shut\nint g0/1\nip address 192.168.20.1 255.255.255.0\nno shut')],
      ['exam-trunk', [...cli('west', 'int g0/8\nswitchport trunk allowed vlan 10,20'), ...cli('east', 'int g0/1\nswitchport access vlan 10')]],
      ['exam-ipv6', [...cli('west', 'ipv6 unicast-routing\nipv6 route 2001:db8:32::/64 g0/1 fe80::2'), ...cli('east', 'ipv6 unicast-routing')]],
      ['exam-acl', cli('edge', 'access-list 101 permit icmp host 192.168.10.20 host 192.168.20.30\naccess-list 101 permit ip any any\ninterface g0/0\nip access-group 101 in')],
    ];
    const exam = (templateId: string, commands: unknown) => ({ submissionId: 's', templateId, templateVersion: 1, snapshotJson: JSON.stringify(commands), objectives: [], timeoutMs: 10_000 });
    const rack = LabSessionRuntime.createVerticalSliceDemo('lab');
    const jobs = [
      ...typed.flatMap(([id, commands]) => [exam(id, []), exam(id, commands), exam(id, commands.slice(0, -3))]),
      exam('exam-office', [{ device: '__proto__', line: 'enable' }]),
      { submissionId: 's', templateId: 'rack', templateVersion: 1, snapshotJson: JSON.stringify(rack.exportSnapshot()), objectives: structuredClone(rack.currentObjectives), timeoutMs: 10_000 },
    ];
    const settings = { limit: 10_000, reuse: 1, memoryMb: 256 };
    const [once, stay] = [new Pool<{ status: number; body: string }>(grader.file, 3, settings), new Pool<{ status: number; body: string }>(grader.file, 1, { ...settings, reuse: 1000 })];
    const mark = (pool: typeof once, job: unknown) =>
      pool.run(bytes(job)).then((a) => ({ ...a, body: a.body.replace(/"(durationMs|gradedAt)":\d+/g, '') }), (e: Error) => e.message);
    try {
      const fresh: unknown[] = [];
      for (let i = 0; i < jobs.length; i += 3) fresh.push(...(await Promise.all(jobs.slice(i, i + 3).map((job) => mark(once, job)))));
      for (let round = 0; round < 6; round++) {
        const order = jobs.map((_, i) => (i * 7 + round * 5) % jobs.length);
        expect(new Set(order).size).toBe(jobs.length);
        for (const i of order) expect(await mark(stay, jobs[i])).toEqual(fresh[i]);
      }
    } finally {
      await Promise.all([once.close(), stay.close()]);
    }
  }, 60_000);
});
