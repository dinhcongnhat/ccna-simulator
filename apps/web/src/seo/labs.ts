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

export const labPageTitle = (title: string, locale: Locale) => `${title} · ${locale === 'vi' ? 'Lab CCNA' : 'CCNA lab'} · OneNetLab`;
