import type { ImportQuestionItem } from '@ccna-sim/contracts';
import type { SpacedReviewRecord } from '../../storage/academyDb';
import { localizeQuestion } from './questionI18n';

export function shuffleWithSeed<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = seed >>> 0 || 1;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

export type SourceFilter = 'all' | 'site' | 'pdf-246' | 'topology-only' | 'academy' | 'blueprint';

export const LEVELS = {
  vi: { beginner: 'Cơ bản', intermediate: 'Trung bình', advanced: 'Nâng cao' },
  en: { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' },
};
export const DOMAINS = {
  vi: [
    '1.0 Hạ tầng',
    '2.0 Chuyển mạch và VLAN',
    '3.0 Định tuyến IP',
    '4.0 Dịch vụ và bảo mật',
    '5.0 Vận hành và tự động hóa',
  ],
  en: [
    '1.0 Infrastructure',
    '2.0 Switching and VLANs',
    '3.0 IP Routing',
    '4.0 Security and Services',
    '5.0 Operations and Automation',
  ],
};

export type Filters = {
  sourceFilter: SourceFilter;
  domainFilter: string;
  difficultyFilter: string;
  onlyDue: boolean;
  onlyMistakes: boolean;
  searchQuery: string;
};
export const defaults: Filters = {
  sourceFilter: 'pdf-246',
  domainFilter: 'all',
  difficultyFilter: 'all',
  onlyDue: false,
  onlyMistakes: false,
  searchQuery: '',
};
export type Plan = Filters & {
  count: number;
  shuffle: boolean;
  labs: boolean;
  seed: number;
  reviews: Record<string, SpacedReviewRecord>;
};
export function matches(q: ImportQuestionItem, source: SourceFilter, added: ImportQuestionItem[]) {
  switch (source) {
    case 'pdf-246':
      return q.externalId.startsWith('pdf-ccna-');
    case 'site':
      return added.includes(q);
    case 'topology-only':
      return !!q.topology;
    case 'academy':
      return /^(original|vi-ccna)-/.test(q.externalId);
    case 'blueprint':
      return q.externalId.startsWith('ccna-');
    case 'all':
      return true;
  }
}
export function filterQuestions(
  questions: ImportQuestionItem[],
  added: ImportQuestionItem[],
  filters: Filters,
  reviews: Plan['reviews'],
) {
  const { sourceFilter, domainFilter, difficultyFilter, onlyDue, onlyMistakes, searchQuery } = filters;
  const now = Date.now();
  const needle = searchQuery.trim().toLowerCase();
  return questions.filter((q) => {
    if (!matches(q, sourceFilter, added)) return false;
    if (domainFilter !== 'all' && q.domainTag !== domainFilter) return false;
    if (difficultyFilter !== 'all' && q.difficulty !== difficultyFilter) return false;
    const rev = reviews[q.externalId];
    if (onlyMistakes && (!rev || rev.lastCorrect)) return false;
    if (onlyDue && (!rev || rev.dueAt > now)) return false;
    if (needle) {
      const hay =
        `${q.externalId} ${localizeQuestion(q, 'vi').stem} ${localizeQuestion(q, 'en').stem} ${q.cliExhibit ?? ''} ${q.tags.join(' ')} ${q.objectiveTag ?? ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}
