import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BookDesk } from '../src/features/academy/bookDesk';

const root = new URL('../../../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8');
const LANGUAGES = [
  ['Vietnamese', 'books/', '.json'],
  ['English', 'books/en/', '.en.json'],
] as const;

/** How many topics each domain of the two exams has. */
const EXAMS: [heading: string, topics: number[]][] = [
  ['## Bản 2.0', [7, 5, 4, 7, 6]],
  ['## Bản 1.1', [13, 9, 5, 9, 10, 7]],
];
const list = (cell: string) => cell.split(',').map((s) => s.trim()).filter(Boolean);
const rowsOf = (section: string) =>
  section
    .split('\n')
    .filter((l) => /^\| \d/.test(l))
    .map((l) => {
      const [id, topic, practical, chapters, labs, signs] = l.slice(1, -1).split('|').map((c) => c.trim());
      return { id: id!, topic: topic!, practical: practical === 'có', chapters: list(chapters!), labs: list(labs!), signs: [...signs!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!) };
    });
const doc = text('docs/CCNA_COVERAGE.md');

describe.each(EXAMS)('%s of the exam', (heading, topics) => {
  const rows = rowsOf(doc.split(heading)[1]!.split('\n## ')[0]!);
  it('has every topic, in order', () => {
    expect(rows.map((r) => r.id)).toEqual(topics.flatMap((n, d) => Array.from({ length: n }, (_, k) => `${d + 1}.${k + 1}`)));
  });
  it.each(rows.map((r) => [`${r.id} ${r.topic}`, r] as const))('%s', (_name, row) => {
    expect(row.chapters.length).toBeGreaterThan(0);
    expect(row.signs.length).toBeGreaterThan(1);
    if (row.practical) expect(row.labs.length, 'a topic to configure or troubleshoot needs a lab').toBeGreaterThan(0);
    for (const [language, folder, tail] of LANGUAGES) {
      const pages = row.chapters.map((c) => text(`${folder}${c}.md`)).join('\n').toLowerCase();
      expect(row.signs.filter((s) => !pages.includes(s.toLowerCase())), `missing from the ${language} chapters`).toEqual([]);
      for (const lab of row.labs) {
        const chapter = lab.slice(0, 4);
        expect(row.chapters, lab).toContain(chapter);
        const desk = JSON.parse(text(`apps/web/src/features/academy/books/${chapter}${tail}`)) as BookDesk;
        expect(desk.labs.find((l) => l.id === lab)?.objectives.length, `${lab} in ${language}`).toBeGreaterThan(0);
      }
    }
  });
});
