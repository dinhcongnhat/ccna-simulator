import { LABS, type LabDefinition } from '@ccna-sim/engine';
import briefingsVi from '../features/academy/briefingsVi.json';
import { getLabVi } from '../features/academy/ccnaLabsVi';
import { pathLabs } from '../features/academy/pathLabs';
import type { Locale } from '../i18n/locale';

export const publicLabs = (locale: Locale) => [...LABS, ...pathLabs[locale]];

/** The name, one-line summary and brief of a lab in the reader's language. */
export function labText(lab: LabDefinition, locale: Locale) {
  // An open lesson keeps the initial lab object when the learner changes language.
  const lesson = pathLabs[locale].find(entry => entry.id === lab.id);
  if (lesson) return { title: lesson.title, summary: lesson.summary, briefing: lesson.briefing };
  const vi = locale === 'vi' ? getLabVi(lab.id) : undefined;
  return {
    title: vi?.titleVi ?? lab.title,
    summary: vi?.summaryVi ?? lab.summary,
    briefing: (vi && briefingsVi[lab.id as keyof typeof briefingsVi]) ?? lab.briefing,
  };
}

/** Search results cut longer texts off, at about these lengths. */
export const LONGEST_TITLE = 65;
export const LONGEST_DESCRIPTION = 160;

/** Whole sentences if they say enough, or else whole words. */
function shorten(text: string): string {
  if (text.length <= LONGEST_DESCRIPTION) return text;
  const sentences = text.slice(0, LONGEST_DESCRIPTION).match(/^[\s\S]*[.!?](?=\s)/)?.[0];
  if (sentences && sentences.length >= 90) return sentences;
  return text.slice(0, LONGEST_DESCRIPTION - 1).replace(/[\s,;:–—-]*\s\S*$/, '') + '…';
}

export function labMetadata(lab: LabDefinition, locale: Locale) {
  const vi = locale === 'vi';
  const { title, summary } = labText(lab, locale);
  const kind = vi ? 'Lab CCNA' : 'CCNA lab';
  // What stands in brackets at the end of a name is detail: it goes before the name of the site does not fit any more.
  const names = [title, title.replace(/\s*\([^)]*\)$/, '')];
  const titles = [...names.flatMap((name) => [`${name} · ${kind} · OneNetLab`, `${name} · ${kind}`]), ...names];
  const intro = vi ? 'Lab CCNA chấm tự động trên trình duyệt.' : 'A graded CCNA lab in your browser.';
  const full = `${intro} ${summary}`;
  return {
    labName: title,
    title: titles.find((name) => name.length <= LONGEST_TITLE) ?? names[1]!,
    description:
      full.length > LONGEST_DESCRIPTION ? shorten(summary)
      : full.length < 80 ? `${full} ${vi ? 'Có đề bài, sơ đồ mạng và dòng lệnh để làm ngay.' : 'With a brief, a network diagram and a command line.'}`
      : full,
  };
}
