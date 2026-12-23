// Turns the translation sources in content/questions/*.txt into the JSON the question bank loads.
// Run it after editing a source file:  node scripts/build-question-i18n.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = join(root, 'content/questions');
const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹàáãéìíòóõùúýĩũ]/i;

const vite = await createServer({ root, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { FULL_CCNA_QUESTION_BANK } = await vite.ssrLoadModule('/src/features/academy/curriculumData.ts');
const { fingerprint } = await vite.ssrLoadModule('/src/features/academy/questionI18n.ts');
const { QUESTION_BANK } = await vite.ssrLoadModule('@ccna-sim/engine');
await vite.close();

const byId = new Map(FULL_CCNA_QUESTION_BANK.map((q) => [q.externalId, q]));
const engine = new Map(QUESTION_BANK.map((q) => [`ccna-${q.id}`, q]));
const problems = [];
const notes = [];
const out = {};

for (const file of readdirSync(sources).filter((f) => f.endsWith('.txt')).sort()) {
  let id = '';
  let entry = null;
  let inExplanation = false;
  const blocks = [];
  for (const line of readFileSync(join(sources, file), 'utf8').split('\n')) {
    if (/^@\S+$/.test(line)) {
      id = /^@\d{3}$/.test(line) ? `pdf-ccna-${line.slice(1)}` : line.slice(1);
      entry = { id, choices: {}, pairs: [], notes: [], x: [] };
      blocks.push(entry);
      inExplanation = false;
    } else if (inExplanation) entry.x.push(line);
    else if (line.startsWith('x:')) {
      entry.x.push(line.slice(2).trim());
      inExplanation = true;
    } else if (/^[a-z]: ?/.test(line)) {
      const key = line[0];
      const text = line.slice(2).trim();
      if (key === 'q') entry.q = text.replaceAll('\\n', '\n');
      else if (key === 'm') entry.pairs.push(text);
      else if (key === 't') entry.t = text;
      else if (key === 'n') entry.notes.push(text);
      else entry.choices[key] = text;
    } else if (line.trim()) problems.push(`${file} ${id}: stray line "${line.slice(0, 60)}"`);
  }

  for (const b of blocks) {
    const q = byId.get(b.id);
    if (!q) { problems.push(`${file}: unknown question ${b.id}`); continue; }
    if (out[b.id]) problems.push(`${file}: ${b.id} is translated twice`);
    const map = {};
    const put = (from, to, what) => {
      if (!to || to === from) return;
      if (map[from] && map[from] !== to) problems.push(`${b.id}: two translations for "${from}" (${what})`);
      map[from] = to;
    };
    const upstream = engine.get(b.id);
    const choices = upstream
      ? [...upstream.correct, ...upstream.wrong].map((text, i) => ({ id: 'abcdefgh'[i], text }))
      : q.choices;
    for (const [key, text] of Object.entries(b.choices)) {
      const choice = choices.find((c) => c.id === key);
      if (!choice) problems.push(`${b.id}: no choice "${key}"`);
      else put(choice.text, text, 'choice');
    }
    for (const c of choices) if (!b.choices[c.id]) notes.push(`${b.id} ${c.id}: ${c.text}`);
    const pairs = q.matchingPairs ?? [];
    if (b.pairs.length && b.pairs.length !== pairs.length) problems.push(`${b.id}: ${b.pairs.length} pairs, expected ${pairs.length}`);
    b.pairs.forEach((p, i) => {
      const [left, right] = p.split('||').map((s) => s.trim());
      if (pairs[i]) { put(pairs[i].left, left, 'left'); put(pairs[i].right, right, 'right'); }
    });
    if (!b.pairs.length) for (const p of pairs) notes.push(`${b.id} pair: ${p.left} || ${p.right}`);
    for (const o of q.orderedItems ?? []) notes.push(`${b.id} order: ${o}`);
    if (b.t) {
      const [title, note] = b.t.split('||').map((s) => s.trim());
      put(q.topology?.title, title, 'title');
      put(q.topology?.note, note, 'note');
    }
    for (const n of b.notes) { const [from, to] = n.split('=>').map((s) => s.trim()); put(from, to, 'node'); }
    const x = b.x.join('\n').trim();
    if (!b.q) problems.push(`${b.id}: no stem`);
    if (!x) problems.push(`${b.id}: no explanation`);
    // The language each original text is written in; the translation is the other one.
    const stem = q.stem.replace(/^\[Câu \d+\]\s*/, '');
    const stemLang = VIETNAMESE.test(stem) ? 'vi' : 'en';
    const explanationLang = upstream ? 'en' : 'vi';
    if (VIETNAMESE.test(b.q ?? '') === (stemLang === 'vi')) problems.push(`${b.id}: the stem translation is in the same language as the original`);
    if (VIETNAMESE.test(x) === (explanationLang === 'vi')) problems.push(`${b.id}: the explanation translation is in the same language as the original`);
    if (stemLang === 'vi') {
      const seen = [...q.choices.map((c) => c.text), ...pairs.flatMap((p) => [p.left, p.right]), ...(q.orderedItems ?? [])];
      for (const text of seen) if (VIETNAMESE.test(map[text] ?? text)) problems.push(`${b.id}: still Vietnamese in English: ${text}`);
    }
    for (const text of [q.topology?.title, q.topology?.note, ...(q.topology?.nodes ?? []).map((n) => n.subtitle), ...(q.topology?.links ?? []).flatMap((l) => [l.label, l.fromLabel, l.toLabel])])
      if (text && VIETNAMESE.test(text) && !map[text]) problems.push(`${b.id}: topology text without English: ${text}`);
    if (q.cliExhibit && VIETNAMESE.test(q.cliExhibit)) problems.push(`${b.id}: Vietnamese in the exhibit`);
    out[b.id] = { h: [fingerprint(q.stem), fingerprint(q.explanation)], l: stemLang, s: b.q, xl: explanationLang, x, ...(Object.keys(map).length ? { t: map } : {}) };
  }
}
for (const id of byId.keys()) if (!out[id]) problems.push(`${id}: not translated`);

if (process.argv.includes('--review')) console.log(notes.join('\n'));
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`${problems.length} problem(s)`);
  process.exit(1);
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(join(root, 'src/features/academy/questionTranslations.json'), JSON.stringify(sorted, null, 1) + '\n');
console.log(`${Object.keys(sorted).length} questions translated`);
