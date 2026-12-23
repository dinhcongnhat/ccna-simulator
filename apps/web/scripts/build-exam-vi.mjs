// Merges the Vietnamese text in server/Academy.Api/Content/*.vi.txt into the exam JSON beside it.
// Run it after editing a source file:  node apps/web/scripts/build-exam-vi.mjs
//   @<id>   item, without the "CCNA-" prefix     v: heading (only to replace the current one)
//   p:      the prompt, until x:                 x: the explanation, until the next @
//   <<a     copies the original line that starts with "a"
//   <<a>>b  copies the original lines from the one starting with "a" to the one starting with "b" (b#2: its second match)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const content = join(dirname(fileURLToPath(import.meta.url)), '../../../server/Academy.Api/Content');
const file = join(content, 'mixed-ccna-free-v1.json');
const GRADE =
  'Chấm theo cấu hình đang chạy cuối cùng và cấu hình đã lưu của bạn. Lệnh show, ping và các bước kiểm tra khác là tùy chọn và không có điểm.';
const raw = readFileSync(file, 'utf8');
const items = JSON.parse(raw);
const problems = [];
const done = new Set();

function copy(item, spec) {
  const lines = item.prompt.split('\n');
  const [from, to] = spec.split('>>');
  const start = lines.findIndex((l) => l.startsWith(from));
  if (start < 0) return void problems.push(`${item.id}: no line starts with "${from}"`);
  if (to === undefined) return lines[start];
  const [prefix, nth = '1'] = to.split('#');
  let left = Number(nth);
  const end = lines.findIndex((l, i) => i >= start && l.startsWith(prefix) && --left === 0);
  if (end < 0) return void problems.push(`${item.id}: no line starts with "${prefix}"`);
  return lines.slice(start, end + 1).join('\n');
}

for (const block of readFileSync(file.replace('.json', '.vi.txt'), 'utf8').split(/^@/m).slice(1)) {
  const m = /^(\S+)\n(?:v: (.*)\n)?p: ([\s\S]*?)\nx: ([\s\S]*)$/.exec(block.trimEnd());
  if (!m) { problems.push(`cannot read: ${block.slice(0, 40)}`); continue; }
  const item = items.find((i) => i.id === `CCNA-${m[1]}`);
  if (!item) { problems.push(`unknown item ${m[1]}`); continue; }
  done.add(item.id);
  if (m[2]) item.vi = m[2];
  item.promptVi = m[3].replace('{{grade}}', GRADE).split('\n').map((l) => (l.startsWith('<<') ? copy(item, l.slice(2)) : l)).join('\n');
  item.explanationVi = m[4].trim();
  // Every address and number of the original has to survive the translation.
  for (const [en, vi, what] of [[item.prompt, item.promptVi, 'prompt'], [item.explanation, item.explanationVi, 'explanation']])
    for (const token of new Set(en.match(/[0-9a-f]*[:.][0-9a-f:./]*\d|\d{2,}/gi) ?? []))
      if (!vi.includes(token)) problems.push(`${item.id}: ${what} lost "${token}"`);
}
for (const i of items) if (!done.has(i.id)) problems.push(`${i.id}: not translated`);
const strict = problems.filter((p) => !/ lost /.test(p));
console.error(problems.join('\n'));
if (strict.length) process.exit(1);
const indent = /^\[\n( *)\S/.exec(raw)?.[1].length ?? 0;
writeFileSync(file, JSON.stringify(items, null, indent || undefined) + (raw.endsWith('\n') ? '\n' : ''));
console.log(`${done.size} exam items translated`);
