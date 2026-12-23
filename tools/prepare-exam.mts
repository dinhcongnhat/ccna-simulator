// Local-only staging. The reviewed JSON is server content and must never enter the Vite bundle.
import { readFileSync, writeFileSync } from 'node:fs';
const review: string[] = JSON.parse(readFileSync(process.argv[2]!, 'utf8'));
const labels = readFileSync(new URL('./exam-vi.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n');
function translations(name: string) {
  const rows = readFileSync(new URL('./' + name + '-vi.txt', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  return new Map(
    rows.map((line) => {
      const [number, ...items] = line.split('|');
      return [Number(number), items];
    }),
  );
}
const choicesMap = translations('choices'),
  rowsMap = translations('rows');
// Never apply translations or CLI scenarios by position to a different random form.
const reviewedIds = readFileSync(new URL('./exam-ids.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const practice = ['', 'subnetting-hosts', 'vlans-basic', 'static-routing', 'dhcp-server', 'acl-extended', 'restconf-api'];
const tests = ['exam-acl', 'exam-trunk', 'exam-ipv6'];
const questions = review.map((s, i) => {
  const match = s.match(/Explanation · (CCNA-[DL](\d)-\d+)\n([\s\S]+)/);
  if (!match || !labels[i]) throw Error('Missing item ' + (i + 1));
  const [, id, domain, raw] = match;
  if (id !== reviewedIds[i]) throw Error('New or reordered item at ' + (i + 1) + '. Review the new form first.');
  const lab = tests[i] ?? '';
  const [body, result] = raw!.trim().split('\nYour response\n');
  const [prompt, ...fields] = body!.split(/\n(?=[a-h]: )/);
  const data = fields.join('\n').split(/\n(?=[a-h]: |[rsmp]\d+: )/);
  const choices = data.filter((x) => /^[a-h]: /.test(x)).map((x) => x.slice(3));
  const rows = data.filter((x) => /^[rsmp]\d+: /.test(x)).map((x) => x.replace(/^[rsmp]\d+: /, ''));
  const choicesVi = choicesMap.get(i + 1),
    rowsVi = rowsMap.get(i + 1);
  if ((choicesVi && choicesVi.length !== choices.length) || (rowsVi && rowsVi.length !== rows.length))
    throw Error('Translation mismatch ' + id);
  const [key, explanation] = result?.split('Correct response\n')[1]?.split('\n\n') ?? [];
  const answers = key?.split(/, |\n/).map((x) => x.split(' → ').at(-1)!) ?? [];
  if (
    !lab &&
    (!explanation ||
      !answers.length ||
      answers.some((x) => x.length !== 1 || !choices[x.charCodeAt(0) - 97]) ||
      (rows.length && rows.length !== answers.length))
  )
    throw Error('Review ' + id);
  return {
    id,
    domain: domain + '.0',
    prompt: lab ? prompt!.split('Optional checks')[0]!.trim() : prompt,
    vi: labels[i],
    choices,
    choicesVi,
    rows,
    rowsVi,
    answers,
    explanation:
      lab === 'exam-trunk'
        ? 'Check the access VLAN on SW2 and the allowed VLAN list on SW1. Save both switches after restoring bidirectional connectivity.'
        : (explanation ??
          body!
            .split(/requirements met\.[^\n]*\n/)
            .at(-1)!
            .trim()
            .split('\n\n')[0]),
    lab,
    practice: ['acl-extended', 'trunk-two-switches', 'ipv6-static-routing'][i] ?? practice[Number(domain)],
  };
});
if (questions.length !== 100 || new Set(questions.map((q) => q.id)).size !== 100) throw Error('Not a complete unique form');
writeFileSync(process.argv[3]!, JSON.stringify(questions, null, 2) + '\n', { flag: 'wx' });
