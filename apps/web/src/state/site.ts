import { create } from 'zustand';
import type { LabDefinition } from '@ccna-sim/engine';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import { apiClient } from '../services/apiClient';

// The home page uses this file: it must not import the engine (2 MB).

export interface SiteDocument {
  file: string;
  vi: string;
  en: string;
  term: number;
  pages: number;
}

/** What administrators changed about the content that ships with the app. */
export interface SiteContent {
  labs: LabDefinition[];
  hidden: Partial<Record<'lab' | 'book' | 'question' | 'exam', string[]>>;
  titles: Record<string, { vi: string; en: string }>;
  documents: SiteDocument[];
  questions: ImportQuestionItem[];
  /** GA4 measurement ID, or empty. */
  analytics: string;
}

const NOTHING: SiteContent = { labs: [], hidden: {}, titles: {}, documents: [], questions: [], analytics: '' };

/** `ready` once the server answered or could not be reached: the app then goes on with what it has. */
export const useSite = create<SiteContent & { ready: boolean }>(() => ({ ...NOTHING, ready: false }));

let asked: Promise<void> | undefined;

/** Loads the content once; `fresh` asks again, after a change on the admin page. */
export function loadSite(fresh = false): Promise<void> {
  if (!asked || fresh)
    asked = apiClient.request<Partial<SiteContent>>('/content', { signal: AbortSignal.timeout(10_000) }).then((res) => {
      if (!res.ok || !Array.isArray(res.data?.labs)) {
        useSite.setState({ ready: true });
        return;
      }
      const { questions = [], ...rest } = res.data;
      useSite.setState({
        ...NOTHING,
        ...rest,
        questions: questions.map((q) => ({ ...q, cliExhibit: q.cliExhibit ?? undefined, tags: q.tags ?? [], references: q.references ?? [] })),
        ready: true,
      });
    });
  return asked;
}
