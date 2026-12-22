/** `time-range <name>`: when an access list entry applies ("weekdays 8:00 to 17:00"), by the device's own clock. */

export const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const SETS: Record<string, number[]> = { daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekend: [0, 6] };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface Periodic {
  /** Days of the week it starts on, 0 for Sunday. */
  days: number[];
  /** Minutes after midnight. */
  from: number;
  /** Runs past midnight when it is not after `from`. */
  to: number;
}

export interface TimeRange {
  name: string;
  periodic: Periodic[];
  /** Device time in milliseconds. */
  start?: number;
  end?: number;
}

const minutes = (text: string | undefined): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text ?? '');
  if (!m || Number(m[1]) > 24 || Number(m[2]) > 59 || (m[1] === '24' && m[2] !== '00')) throw new Error(`Invalid time "${text ?? ''}": use hh:mm`);
  return Number(m[1]) * 60 + Number(m[2]);
};
const clock = (n: number): string => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

/** `weekdays 8:00 to 17:00`, `Monday Friday 7:30 to 11:30`. */
export function parsePeriodic(text: string): Periodic {
  const w = text.trim().split(/\s+/);
  const at = w.findIndex((x) => x.toLowerCase() === 'to');
  if (at < 2 || w.length !== at + 2) throw new Error('Write it as: periodic weekdays 8:00 to 17:00');
  const days = new Set<number>();
  for (const d of w.slice(0, at - 1)) {
    const set = SETS[d.toLowerCase()] ?? [WEEK.findIndex((x) => d.length > 2 && x.toLowerCase().startsWith(d.toLowerCase()))];
    if (set[0]! < 0) throw new Error(`Unknown day "${d}"`);
    for (const x of set) days.add(x);
  }
  return { days: [...days].sort(), from: minutes(w[at - 1]), to: minutes(w[at + 1]) };
}

/** `8:00 1 January 2027`. */
export function parseMoment(text: string): number {
  const [hm, day, month, year] = text.trim().split(/\s+/);
  const at = minutes(hm);
  const m = MONTHS.findIndex((x) => (month ?? '').length > 2 && x.toLowerCase().startsWith((month ?? '').toLowerCase()));
  if (m < 0 || !/^\d{1,2}$/.test(day ?? '') || !/^\d{4}$/.test(year ?? '')) throw new Error('Write it as: 8:00 1 January 2027');
  return Date.UTC(Number(year), m, Number(day), 0, at);
}

export function formatPeriodic(p: Periodic): string {
  const word = Object.entries(SETS).find(([, d]) => d.join() === p.days.join())?.[0] ?? p.days.map((d) => WEEK[d]).join(' ');
  return `periodic ${word} ${clock(p.from)} to ${clock(p.to)}`;
}

const formatMoment = (t: number): string => {
  const d = new Date(t);
  return `${clock(d.getUTCHours() * 60 + d.getUTCMinutes())} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** Whether the range applies at `now`, the device's local time in milliseconds. */
export function inTimeRange(r: TimeRange, now: number): boolean {
  if (r.start !== undefined && now < r.start) return false;
  if (r.end !== undefined && now >= r.end) return false;
  if (!r.periodic.length) return r.start !== undefined || r.end !== undefined;
  const d = new Date(now);
  const [day, at] = [d.getUTCDay(), d.getUTCHours() * 60 + d.getUTCMinutes()];
  return r.periodic.some((p) => (p.to > p.from ? p.days.includes(day) && at >= p.from && at < p.to : (p.days.includes(day) && at >= p.from) || (p.days.includes((day + 6) % 7) && at < p.to)));
}

export function timeRangeConfig(ranges: Iterable<TimeRange>): string[] {
  return [...ranges].flatMap((r) => [
    `time-range ${r.name}`,
    ...(r.start !== undefined || r.end !== undefined ? [` absolute${r.start !== undefined ? ` start ${formatMoment(r.start)}` : ''}${r.end !== undefined ? ` end ${formatMoment(r.end)}` : ''}`] : []),
    ...r.periodic.map((p) => ` ${formatPeriodic(p)}`),
    '!',
  ]);
}

export function showTimeRange(ranges: Iterable<TimeRange>, now: number, users: (name: string) => string[]): string {
  return [...ranges]
    .flatMap((r) => [
      `time-range entry: ${r.name} (${inTimeRange(r, now) ? 'active' : 'inactive'})`,
      ...timeRangeConfig([r]).slice(1, -1).map((l) => `  ${l}`),
      ...users(r.name).map((u) => `   used in: ${u}`),
    ])
    .join('\n');
}
