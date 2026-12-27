import { useMemo } from 'react';
import { useSite, type SiteContent } from '../../state/site';
import type { Chapter } from './chapters';
import books from './textbooks.json';

/** The shelf as administrators left it: chapters of the course, then documents they added. */
export function shelf({ hidden, titles, documents }: Pick<SiteContent, 'hidden' | 'titles' | 'documents'>): Chapter[] {
  const gone = new Set(hidden.book);
  return [
    ...books.filter((b) => !gone.has(b.file)).map((b) => ({ ...b, title: titles[b.file]?.vi || b.title, en: titles[b.file]?.en || b.en })),
    ...documents.map((d) => ({ term: d.term, no: 0, title: d.vi, en: d.en || d.vi, icon: 'files', pages: d.pages, enPages: d.pages, file: d.file })),
  ];
}

export function useShelf(): Chapter[] {
  const hidden = useSite((s) => s.hidden);
  const titles = useSite((s) => s.titles);
  const documents = useSite((s) => s.documents);
  return useMemo(() => shelf({ hidden, titles, documents }), [hidden, titles, documents]);
}
