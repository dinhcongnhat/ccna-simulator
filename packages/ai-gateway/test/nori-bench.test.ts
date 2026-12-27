import { appendFileSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LABS, LabRun, Pc, type Check, type LabDefinition } from '@ccna-sim/engine';
import { Workbench, askNori, compileTopologyContextFile, networkScreen } from '../src/index';
import { breakNetwork, follow, judge, solvedLab, type Case } from './bench/faults';

// Measures the real Nori on whole networks; it costs money, so it runs only when asked to:
//   NORI_BENCH=http://127.0.0.1:18081/api/v1 NORI_TOKEN=<token>,<token>,... npx vitest run test/nori-bench.test.ts
// Working networks are broken in one to three places. Nori gets no task, no objectives and no model answer, as in the
// sandbox. Its commands are typed into the simulator, and every ping that worked before must work again.
const api = process.env.NORI_BENCH;
const tokens = (process.env.NORI_TOKEN ?? '').split(',');
/** NORI_BLIND=1 leaves the workbench away: the model sees the screen only, as before. */
const blind = Boolean(process.env.NORI_BLIND);
const only = process.env.NORI_CASES?.split(',');
/** NORI_PART=0/3 does the first third, so that several runs share the work. */
const [part = 0, parts = 1] = (process.env.NORI_PART ?? '0/1').split('/').map(Number);
/** NORI_SHIFT=100 breaks the networks in other places and takes other labs, to see that nothing was fitted to the first ones. */
const shift = Number(process.env.NORI_SHIFT ?? 0);
const log = (text: string) => process.env.NORI_LOG && appendFileSync(process.env.NORI_LOG, text + '\n');

const example = (name: string) => () => {
  const file = JSON.parse(readFileSync(new URL(`../../../docs/examples/${name}.cnetlab.json`, import.meta.url), 'utf8'));
  return new LabRun((file.definition ?? file.lab ?? file) as LabDefinition);
};
const PLAN: [network: string, seed: number, faults: number][] = [
  ['enterprise-hq', 11, 2], ['enterprise-hq', 23, 1], ['enterprise-hq', 37, 3],
  ['three-branches', 11, 2], ['three-branches', 24, 3], ['three-branches', 38, 1],
  ['enterprise-operations', 11, 2], ['enterprise-operations', 25, 1],
  ['enterprise-security', 11, 2], ['enterprise-security', 29, 1],
  ['kiem-thu-tong-hop-dap-an', 11, 2],
];
const LAB_PLAN = 13;

/** What a learner would type: who cannot reach whom, or only that something is wrong. */
function question(c: Case, i: number): { action: 'ask' | 'diagnose'; question: string } {
  const pings = c.lost.filter((x): x is Extract<Check, { type: 'ping' }> => x.type === 'ping');
  const p = pings[(i * 7) % pings.length]!;
  const to = [...c.run.topology.devices.values()].find((d) => d instanceof Pc && d.nic.ip?.address === p.to)?.hostname ?? p.to;
  if (i % 3 === 2) return { action: 'diagnose', question: '' };
  return i % 3 ? { action: 'diagnose', question: 'Mạng này đang bị lỗi, tìm hết chỗ sai và sửa giúp mình' } : { action: 'ask', question: `${p.from} không ping được ${to}, sửa giúp mình` };
}

/** The question of a case is the same however the cases are shared out. */
const numberOf = (id: string) => [...id].reduce((n, ch) => n + ch.charCodeAt(0), 0);

describe.skipIf(!api)('Nori on whole networks', () => {
  it('finds the faults and gives commands that repair them', async () => {
    const cases: Case[] = [];
    const want = (id: string) => !only || only.includes(id);
    for (const [k, [name, seed, n]] of PLAN.entries()) {
      const id = `${name}-${seed}`;
      const c = want(id) && k % parts === part && breakNetwork(id, name, example(name), seed + shift, n);
      if (c) cases.push(c);
    }
    const labs = LABS.filter((l) => Object.keys(l.solution).length && l.topology.devices.length >= 4 && l.topology.devices.filter((d) => d.kind === 'pc' || d.kind === 'server').length >= 2);
    for (let k = 0, got = 0; k < labs.length && got < LAB_PLAN; k++) {
      const lab = labs[(k * 7 + shift) % labs.length]!;
      const c = breakNetwork(lab.id, lab.title, solvedLab(lab), 40 + k + shift, 1 + (k % 2));
      if (!c) continue;
      if (want(c.id) && got % parts === part) cases.push(c);
      got++;
    }
    let next = 0;
    const rows: { id: string; works: boolean; whole: boolean; line: string }[] = [];
    await Promise.all(tokens.map(async (token) => {
      while (next < cases.length) {
        const i = next++;
        const c = cases[i]!;
        const ask = question(c, numberOf(c.id));
        const start = performance.now();
        const file = compileTopologyContextFile(c.run.topology, { revision: 1 });
        const bench = blind ? undefined : new Workbench({ topology: c.run.topology });
        const context = networkScreen(file, { question: ask.question, measured: bench?.survey(ask.question) });
        let answer = '';
        const steps: string[] = [];
        let last = performance.now();
        /** Seconds since the last step: how long the model took. */
        const took = () => ((performance.now() - last) / 1000).toFixed(0);
        const work = bench && {
          run: (script: string) => {
            const s = took();
            const out = bench.run(script, ask.question);
            last = performance.now();
            steps.push(`>>> (${s}s) ${script}\n<<< ${out}`);
            return out;
          },
          verify: (text: string) => {
            const s = took();
            const v = bench.verify(text, ask.question);
            last = performance.now();
            steps.push(`--- (${s}s) verify ${v.tried || !v.ok ? `${v.ok ? 'OK' : 'NOT OK'} ${v.before}->${v.after}/${v.pairs}${v.ok ? '' : `\n${v.text}\n--- of the answer\n${text}`}` : 'nothing to try'}`);
            return v;
          },
        };
        const res = await askNori({ place: 'sandbox', language: 'vi', context, history: [], ...ask }, { apiBase: api!, token, bench: work, onText: (t) => (answer += t), onRestart: () => (answer = '') });
        if (!res.ok) answer += `\nERROR ${res.code} ${res.message}`;
        const seconds = (performance.now() - start) / 1000;
        const refused = follow(c.run.topology, answer);
        const s = judge(c);
        const line = `${s.works ? (s.whole ? 'ok   ' : 'pings') : 'NO   '} ${c.id} (${c.faults.length} faults, ${s.back}/${s.lost} back, ${seconds.toFixed(0)}s)${refused.length ? ` refused: ${refused[0]}` : ''}`;
        rows.push({ id: c.id, works: s.works, whole: s.whole, line });
        log(`\n######## ${line}\nFAULTS:\n  ${c.faults.join('\n  ')}\nQUESTION: ${ask.question || '(button)'} | screen ${context.length}\n${steps.join('\n')}\n=== ANSWER ${JSON.stringify(res)}\n${answer}\nREFUSED: ${refused.join(' || ')}\nSTILL: ${s.still.join(' ')}`);
      }
    }));
    const works = rows.filter((r) => r.works).length;
    log(`\nWORKS ${works}/${rows.length}, WHOLE ${rows.filter((r) => r.whole).length}/${rows.length}\n${rows.map((r) => r.line).sort().join('\n')}`);
    expect(works).toBeGreaterThanOrEqual(Math.floor(rows.length * 0.8));
  }, 1_800_000);
});
