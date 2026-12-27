import { useMemo, useState } from 'react';
import { number, useT } from './ui';

export type Point = { day: string; value: number };

/** The next round number above a value: 1, 2 or 5 times a power of ten. */
export function ceiling(value: number): number {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 10].map((n) => n * power).find((n) => n >= value)!;
}

/** More than a hundred bars cannot be told apart: whole weeks then, counted back from the last day. */
export function weekly(points: Point[]): Point[] {
  if (points.length <= 100) return points;
  const weeks: Point[] = [];
  for (let end = points.length; end > 0; end -= 7) {
    const part = points.slice(Math.max(0, end - 7), end);
    weeks.unshift({ day: part[0]!.day, value: part.reduce((n, p) => n + p.value, 0) });
  }
  return weeks;
}

/** Days Google leaves out are days with nothing, between the first and the last one it names. */
export function filled(points: Point[]): Point[] {
  const known = new Map(points.map((p) => [p.day, p.value]));
  const days = [...known.keys()].sort();
  if (!days.length) return [];
  const out: Point[] = [];
  for (let at = Date.parse(days[0]!); at <= Date.parse(days.at(-1)!); at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    out.push({ day, value: known.get(day) ?? 0 });
  }
  return out;
}

/** One measure per day, as columns. Point at one or use the arrow keys to read it; the table has them all. */
export function DayChart({ points, label, digits = 0 }: { points: Point[]; label: string; digits?: number }) {
  const { vi, t } = useT();
  const [at, point] = useState<number>();
  const [table, show] = useState(false);
  const rows = useMemo(() => weekly(points), [points]);
  const weeks = rows.length !== points.length;
  const day = (d: string, year = false) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  if (!rows.length) return <p className="muted">{t('Chưa có số liệu.', 'No data yet.')}</p>;
  const top = ceiling(Math.max(...rows.map((r) => r.value)));
  const active = at === undefined ? undefined : rows[at];
  const move = (x: number, box: DOMRect) => point(Math.min(rows.length - 1, Math.max(0, Math.floor(((x - box.left) / box.width) * rows.length))));
  const name = (weeks ? t('Tuần từ ', 'Week of ') : '') + (active ? day(active.day, true) : '');
  return (
    <figure className="day-chart">
      <figcaption>
        <span>{label}{weeks && ' · ' + t('theo tuần', 'by week')}</span>
        <button type="button" className="btn-xs" aria-pressed={table} onClick={() => show(!table)}>{table ? t('Biểu đồ', 'Chart') : t('Bảng', 'Table')}</button>
      </figcaption>
      {table ? (
        <div className="admin-scroll day-table">
          <table className="academy-table">
            <thead><tr><th>{weeks ? t('Tuần từ', 'Week of') : t('Ngày', 'Day')}</th><th>{label}</th></tr></thead>
            <tbody>{[...rows].reverse().map((r) => <tr key={r.day}><td>{day(r.day, true)}</td><td className="num">{number(r.value, vi, digits)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="day-plot">
            {[1, 0.5, 0].map((n) => <span key={n} className="day-line" style={{ bottom: n * 100 + '%' }}><small>{number(top * n, vi, 1)}</small></span>)}
            <div
              className="day-bars" role="img" tabIndex={0}
              aria-label={active ? `${name}: ${number(active.value, vi, digits)}` : `${label}, ${day(rows[0]!.day)} – ${day(rows.at(-1)!.day)}`}
              onPointerMove={(e) => move(e.clientX, e.currentTarget.getBoundingClientRect())}
              onPointerDown={(e) => move(e.clientX, e.currentTarget.getBoundingClientRect())}
              onPointerLeave={() => point(undefined)}
              onBlur={() => point(undefined)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                point(Math.min(rows.length - 1, Math.max(0, (at ?? (step > 0 ? -1 : rows.length)) + step)));
              }}
            >
              {rows.map((r, i) => <span key={r.day} data-on={i === at || undefined}><i style={{ height: (r.value / top) * 100 + '%' }} /></span>)}
              {active && (
                <output className="day-tip" style={{ left: Math.min(88, Math.max(12, ((at! + 0.5) / rows.length) * 100)) + '%' }}>
                  <b>{number(active.value, vi, digits)}</b> {name}
                </output>
              )}
            </div>
          </div>
          <div className="day-axis"><span>{day(rows[0]!.day)}</span>{rows.length > 4 && <span>{day(rows[Math.floor(rows.length / 2)]!.day)}</span>}{rows.length > 1 && <span>{day(rows.at(-1)!.day)}</span>}</div>
        </>
      )}
    </figure>
  );
}

/** The most frequent names, longest first. The numbers stand beside them, so the bars need no axis. */
export function Ranking({ title, rows, empty, name = (key) => key }: { title: string; rows?: { key: string; count: number }[]; empty?: string; name?: (key: string) => string }) {
  const { vi, t } = useT();
  const most = Math.max(1, ...(rows ?? []).map((r) => r.count));
  return (
    <section className="panel-card ranking">
      <h2>{title}</h2>
      {rows?.length ? (
        <ol>
          {rows.map((r) => (
            <li key={r.key}>
              <span title={r.key}>{name(r.key)}</span>
              <b className="num">{number(r.count, vi)}</b>
              <i style={{ width: Math.max(1, (r.count / most) * 100) + '%' }} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">{empty ?? t('Chưa có số liệu.', 'No data yet.')}</p>
      )}
    </section>
  );
}

export const RANGES = [7, 28, 90, 365] as const;
export function Range({ days, pick }: { days: number; pick: (days: number) => void }) {
  const { t } = useT();
  return (
    <div className="segmented-control" role="group" aria-label={t('Khoảng thời gian', 'Time range')}>
      {RANGES.map((n) => (
        <button key={n} type="button" aria-pressed={days === n} className={days === n ? 'active' : ''} onClick={() => pick(n)}>
          {n === 365 ? t('1 năm', '1 year') : `${n} ${t('ngày', 'days')}`}
        </button>
      ))}
    </div>
  );
}
