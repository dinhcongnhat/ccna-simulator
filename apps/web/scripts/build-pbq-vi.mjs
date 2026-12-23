// Turns content/questions/pbq.txt into the Vietnamese strings of the performance-based questions.
//   node scripts/build-pbq-vi.mjs          writes src/components/pbq/pbqVi.json
//   node scripts/build-pbq-vi.mjs --list   prints every English string with its number, to translate from
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vite = await createServer({ root, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { PBQ_BANK } = await vite.ssrLoadModule('@ccna-sim/engine');
const { pbqStrings } = await vite.ssrLoadModule('/src/components/pbq/pbqI18n.ts');
const { fingerprint } = await vite.ssrLoadModule('/src/features/academy/questionI18n.ts');
await vite.close();

if (process.argv.includes('--list')) {
  for (const q of PBQ_BANK) console.log(`@${q.id}\n${pbqStrings(q).map((s, i) => `${i + 1}: ${s.replaceAll('\n', '\\n')}`).join('\n')}`);
  process.exit(0);
}
const out = {};
const problems = [];
for (const block of readFileSync(join(root, 'content/questions/pbq.txt'), 'utf8').split(/^@/m).slice(1)) {
  const [id, ...lines] = block.trimEnd().split('\n');
  const q = PBQ_BANK.find((x) => x.id === id);
  if (!q) { problems.push(`unknown question ${id}`); continue; }
  const strings = pbqStrings(q);
  const map = {};
  for (const line of lines.filter(Boolean)) {
    const m = /^(\d+): (.*)$/.exec(line);
    const original = m && strings[Number(m[1]) - 1];
    if (!original) { problems.push(`${id}: cannot place "${line.slice(0, 60)}"`); continue; }
    map[original] = m[2].replaceAll('\\n', '\n');
    for (const token of new Set(original.match(/`[^`]+`|\d+(?:[.:/]\d+)+/g) ?? []))
      if (!m[2].includes(token)) problems.push(`${id} ${m[1]}: lost ${token}`);
  }
  strings.forEach((s, i) => { if (!map[s] && process.argv.includes('--review')) console.log(`${id} ${i + 1}: ${s}`); });
  out[id] = { h: fingerprint(strings.join('\n')), t: map };
}
for (const q of PBQ_BANK) if (!out[q.id]) problems.push(`${q.id}: not translated`);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
writeFileSync(join(root, 'src/components/pbq/pbqVi.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(out).length} performance-based questions translated`);
