import { describe, expect, it } from 'vitest';
import { PBQ_BANK, QUESTION_BANK } from '@ccna-sim/engine';
import { FULL_CCNA_QUESTION_BANK } from '../src/features/academy/curriculumData';
import { localizeExamQuestion, localizeQuestion, localizeServerQuestion } from '../src/features/academy/questionI18n';
import { fingerprint } from '../src/features/academy/fingerprint';
import translations from '../src/features/academy/questionTranslations.json';
import { pbqStrings } from '../src/components/pbq/pbqI18n';
import pbqVi from '../src/components/pbq/pbqVi.json';
import serverExam from '../../../server/Academy.Api/Content/mixed-ccna-free-v1.json';
import serverMixed from '../../../server/Academy.Api/Content/mixed-cnetlab-v1.json';

const VIETNAMESE = /[ăâđêôơưạ-ỹàáãìíòóõùúýĩũ]/i;
const everything = (q: (typeof FULL_CCNA_QUESTION_BANK)[number], locale: 'vi' | 'en') => {
  const local = localizeQuestion(q, locale);
  return {
    local,
    text: [
      local.stem,
      local.explanation,
      ...local.choices.map((c) => c.text),
      ...(q.matchingPairs ?? []).flatMap((p) => [local.text(p.left), local.text(p.right)]),
      ...(q.orderedItems ?? []).map(local.text),
      local.topology?.title ?? '',
      local.topology?.note ?? '',
      ...(local.topology?.nodes ?? []).map((n) => n.subtitle ?? ''),
    ],
  };
};

describe('question languages', () => {
  it('has every question of the bank in English, down to choices and diagrams', () => {
    expect(FULL_CCNA_QUESTION_BANK).toHaveLength(495);
    const left = FULL_CCNA_QUESTION_BANK.filter((q) => everything(q, 'en').text.some((t) => VIETNAMESE.test(t))).map((q) => q.externalId);
    expect(left).toEqual([]);
  });

  it('has the stem and explanation of every question in Vietnamese', () => {
    const left = FULL_CCNA_QUESTION_BANK.filter((q) => {
      const { local } = everything(q, 'vi');
      return !VIETNAMESE.test(local.stem.replace(/^\[Câu \d+\]/, '')) || !VIETNAMESE.test(local.explanation);
    }).map((q) => q.externalId);
    expect(left).toEqual([]);
  });

  it('has no translation of a question whose original has changed since', () => {
    const table = translations as unknown as Record<string, { h: string[] }>;
    for (const q of FULL_CCNA_QUESTION_BANK)
      expect(table[q.externalId]?.h, q.externalId).toEqual([fingerprint(q.stem), fingerprint(q.explanation)]);
  });

  it('keeps choice ids, so answers and marking do not depend on the language', () => {
    for (const q of FULL_CCNA_QUESTION_BANK) {
      expect(localizeQuestion(q, 'vi').choices.map((c) => c.id)).toEqual(q.choices.map((c) => c.id));
      expect(localizeQuestion(q, 'en').choices.map((c) => c.id)).toEqual(q.choices.map((c) => c.id));
      for (const locale of ['vi', 'en'] as const) {
        const texts = localizeQuestion(q, locale).choices.map((c) => c.text);
        expect(new Set(texts).size, `${q.externalId} ${locale}`).toBe(new Set(q.choices.map((c) => c.text)).size);
      }
    }
  });

  it('shows an edited question as it was edited', () => {
    const q = { ...FULL_CCNA_QUESTION_BANK[0]!, stem: 'A new stem', explanation: 'Giải thích mới' };
    expect(localizeQuestion(q, 'vi').stem).toBe('A new stem');
    expect(localizeQuestion(q, 'en').explanation).toBe('Giải thích mới');
  });

  it('covers the timed exam, the short server exam and the performance-based questions', () => {
    for (const q of QUESTION_BANK) {
      const vi = localizeExamQuestion(q, 'vi');
      expect(VIETNAMESE.test(vi.prompt) && VIETNAMESE.test(vi.explain), q.id).toBe(true);
      expect(localizeExamQuestion(q, 'en').prompt).toBe(q.prompt);
    }
    const seeded = localizeServerQuestion('Một subnet IPv4 /26 có bao nhiêu địa chỉ host khả dụng?', 'en');
    expect(seeded.stem).toContain('How many usable host addresses');
    const table = pbqVi as unknown as Record<string, { h: string }>;
    for (const q of PBQ_BANK) expect(table[q.id]?.h, q.id).toBe(fingerprint(pbqStrings(q).join('\n')));
  });

  it('has the full Vietnamese prompt and explanation of the server exams', () => {
    for (const q of serverExam) expect(VIETNAMESE.test(q.promptVi) && VIETNAMESE.test(q.explanationVi), q.id).toBe(true);
    for (const q of serverMixed) expect(q.promptVi.length, q.id).toBeGreaterThan(5);
  });
});
