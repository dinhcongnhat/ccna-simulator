import type { Pbq } from '@ccna-sim/engine';
import { useUiPrefs } from '../../i18n/locale';
import { fingerprint } from '../../features/academy/questionI18n';
import vietnamese from './pbqVi.json';

const VI = vietnamese as unknown as Record<string, { h: string; t: Record<string, string> }>;

/** Every string of a question a learner reads, in a fixed order. Exhibits, commands and addresses stay as they are. */
export function pbqStrings(q: Pbq): string[] {
  const out: (string | undefined)[] = [q.title, q.prompt];
  if (q.type === 'match') {
    out.push(q.poolLabel, ...q.tokens, ...q.slots.flatMap((s) => [s.label, s.why]));
  } else if (q.type === 'order') out.push(...q.steps.flatMap((s) => [s.label, s.why]));
  else if (q.type === 'categorize') out.push(...q.buckets, ...q.items.flatMap((i) => [i.label, i.why]));
  else if (q.type === 'fill') {
    out.push(q.rowHeading, ...q.columns);
    for (const r of q.rows) out.push(r.label, ...r.blanks.flatMap((b) => [...(b.options ?? []), b.why]));
  } else {
    out.push(...q.tasks.flatMap((t) => [t.text, t.hint]), ...q.questions.flatMap((x) => [x.label, ...x.options, x.why]));
    out.push(...(q.addressing ?? []).map((r) => r.note));
  }
  out.push(q.explain);
  return [...new Set(out.filter((s): s is string => Boolean(s) && /[a-z]{3}/i.test(s!)))];
}

const usable = new Map<string, boolean>();

/** Reads a string of this question in the chosen language. Answers and marking keep the original strings. */
export function usePbqText(q: Pbq): (text: string) => string {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const entry = VI[q.id];
  if (!vi || !entry) return (text) => text;
  if (!usable.has(q.id)) usable.set(q.id, entry.h === fingerprint(pbqStrings(q).join('\n')));
  return (text) => (usable.get(q.id) ? (entry.t[text] ?? text) : text);
}

export function usePbqTitle(): (q: Pbq) => string {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  return (q) => (vi && VI[q.id]?.t[q.title]) || q.title;
}

/** Reads a mark, whose label and answer are put together from the strings above: "Row: Column", "this or that", "Step 2". */
export function markText(t: (text: string) => string, text: string, vi: boolean): string {
  const whole = t(text);
  if (!vi || whole !== text) return whole;
  const step = /^Step (\d+)$/.exec(text);
  if (step) return `Bước ${step[1]}`;
  if (text === 'Not attempted') return 'Chưa làm';
  if (text.includes(' or ')) return text.split(' or ').map(t).join(' hoặc ');
  const cut = text.lastIndexOf(': ');
  return cut > 0 ? `${t(text.slice(0, cut))}: ${t(text.slice(cut + 2))}` : text;
}

export const PBQ_VI = {
  types: { match: 'Kéo thả', order: 'Sắp thứ tự', categorize: 'Phân loại', fill: 'Điền vào bảng', lab: 'Mô phỏng CLI' },
  status: { new: 'Mới', weak: 'Còn yếu', due: 'Đến hạn', learning: 'Đang học', mastered: 'Thành thạo' },
  domains: { '1.0': 'Nền tảng mạng', '2.0': 'Truy cập mạng', '3.0': 'Định tuyến IP', '4.0': 'Dịch vụ và bảo mật', '5.0': 'Vận hành và tự động hóa' },
} as const;
