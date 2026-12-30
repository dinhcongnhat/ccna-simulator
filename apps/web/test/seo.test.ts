import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOMAIN_WEIGHTS, EXAM_LENGTHS, PASS_SCORE, SECONDS_PER_QUESTION } from '@ccna-sim/engine';
import { CORE_50_SET } from '../src/features/academy/ccnaLabsVi';
import { FULL_CCNA_QUESTION_BANK } from '../src/features/academy/curriculumData';
import { matches } from '../src/features/academy/practice';
import parts from '../src/features/academy/practice-parts.json';
import { GUIDES } from '../src/features/guide/guides';
import { labMetadata, publicLabs } from '../src/seo/labs';
import { PAGES } from '../src/seo/pages';
import { relatedLabs } from '../src/seo/StaticPage';

const locales = ['vi', 'en'] as const;

describe('pages for search engines', () => {
  it('names and describes every lab within the length search results show', () => {
    for (const locale of locales) {
      const all = publicLabs(locale).map((lab) => labMetadata(lab, locale));
      for (const { title, description, labName } of all) {
        expect(title.length, title).toBeLessThanOrEqual(65);
        expect(labName.startsWith(title.split(' · ')[0]!), title).toBe(true);
        expect(description.length, description).toBeGreaterThanOrEqual(70);
        expect(description.length, description).toBeLessThanOrEqual(160);
        expect(description, description).toMatch(/[.!?…:)]$/);
      }
      expect(new Set(all.map((text) => text.title)).size).toBe(all.length);
      expect(new Set(all.map((text) => text.description)).size).toBe(all.length);
    }
  });

  it('links every lab from six others of its topic', () => {
    for (const locale of locales) {
      const labs = publicLabs(locale);
      const linked = new Map<string, number>();
      for (const lab of labs) for (const other of relatedLabs(lab, locale)) {
        expect(other.domain).toBe(lab.domain);
        expect(other.id).not.toBe(lab.id);
        linked.set(other.id, (linked.get(other.id) ?? 0) + 1);
      }
      expect(labs.filter((lab) => linked.get(lab.id) !== 6).map((lab) => lab.id)).toEqual([]);
    }
  });

  it('keeps the guides alike in both languages, with links that lead somewhere', () => {
    const views = new Set<string>([...Object.values(PAGES).map((page) => page.hash), '#/my-labs', ...publicLabs('en').map((lab) => '#/labs/' + lab.id)]);
    for (const [id, guide] of Object.entries(GUIDES)) {
      const links = locales.map((locale) => [...JSON.stringify(guide[locale]).matchAll(/\]\((#[^)]*)\)/g)].map((link) => link[1]!).sort());
      expect(links[0], id).toEqual(links[1]);
      for (const link of links[0]!) expect(views.has(link), `${id} ${link}`).toBe(true);
      expect(guide.vi.map((section) => Object.keys(section)), id).toEqual(guide.en.map((section) => Object.keys(section)));
    }
  });

  it('states the numbers the app really has', () => {
    for (const locale of locales) {
      const [exam, questions, room, compare] = (['exam', 'questions', 'datacenter', 'packet-tracer-alternative'] as const).map((id) => JSON.stringify(GUIDES[id][locale]));
      for (const { questions: n } of EXAM_LENGTHS) expect(exam).toContain(String(n));
      for (const n of [20, 100]) expect(exam).toMatch(new RegExp(`${n} (câu trong|questions in) ${(n * SECONDS_PER_QUESTION) / 60} `));
      expect([...exam!.matchAll(/: (\d+)%/g)].map((m) => Number(m[1]))).toEqual(Object.values(DOMAIN_WEIGHTS).map((w) => Math.round(w * 100)));
      expect(exam).toContain(String(PASS_SCORE));
      expect(questions).toContain(`${FULL_CCNA_QUESTION_BANK.filter((q) => matches(q, 'pdf-246', [])).length} `);
      expect(questions).toContain(`${parts.flatMap((part) => part.numbers).length} `);
      expect(room).toContain(`${CORE_50_SET.size} `);
      expect(compare).toContain(`${publicLabs(locale).length} lab`);
    }
  });

  it('records a day for every page, for the sitemap', () => {
    const days = JSON.parse(readFileSync(new URL('../src/seo/lastmod.json', import.meta.url), 'utf8')) as Record<string, { date: string }>;
    const paths = [...Object.keys(PAGES), ...publicLabs('en').map((lab) => 'labs/' + lab.id)];
    for (const path of paths) for (const root of ['', '/en']) expect(days[(root + (path && '/' + path)) || '/']?.date, root + '/' + path).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(Object.keys(days)).toHaveLength(paths.length * 2);
  });
});
