import { Glyph } from '../../components/Glyph';
import { useId, useMemo, useState } from 'react';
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

/** One measure per day, shown as an area or columns. Point at one or use the arrow keys to read it; the table has them all. */
export function DayChart({ points, label, digits = 0 }: { points: Point[]; label: string; digits?: number }) {
  const { vi, t } = useT();
  const [at, point] = useState<number>();
  const gradient = useId();
  const [area, curve] = useState(true);
  const [table, show] = useState(false);
  const rows = useMemo(() => weekly(points), [points]);
  const weeks = rows.length !== points.length;
  const day = (d: string, year = false) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const top = ceiling(Math.max(...rows.map((r) => r.value)));
  const divisions = top % 4 === 0 ? 4 : 5;
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => i / divisions);
  const x = (i: number) => (i + 0.5) / rows.length * 100;
  const y = (r: Point) => (1 - r.value / top) * 100;
  const path = useMemo(() => rows.map((r, i) => {
    const prev = rows[i - 1];
    if (!prev) return `M${x(i)} ${y(r)}`;
    const mid = (x(i - 1) + x(i)) / 2;
    return `C${mid} ${y(prev)} ${mid} ${y(r)} ${x(i)} ${y(r)}`;
  }).join(' '), [rows, top]);
  if (!rows.length) return <p className="muted">{t('Chưa có số liệu.', 'No data yet.')}</p>;
  const active = at === undefined ? undefined : rows[at];
  const move = (x: number, box: DOMRect) => point(Math.min(rows.length - 1, Math.max(0, Math.floor(((x - box.left) / box.width) * rows.length))));
  const name = (weeks ? t('Tuần từ ', 'Week of ') : '') + (active ? day(active.day, true) : '');
  return (
    <figure className="day-chart">
      <figcaption>
        <span>{label}{weeks && ' · ' + t('theo tuần', 'by week')}</span>
        <div className="admin-actions">
          {!table && <>
            <button type="button" className="btn-xs" aria-label={t('Biểu đồ đường', 'Line chart')} aria-pressed={area} onClick={() => curve(true)}><Glyph name="trend" /></button>
            <button type="button" className="btn-xs" aria-label={t('Biểu đồ cột', 'Bar chart')} aria-pressed={!area} onClick={() => curve(false)}><Glyph name="bars" /></button>
          </>}
          <button type="button" className="btn-xs" aria-pressed={table} onClick={() => show(!table)}>{table ? t('Biểu đồ', 'Chart') : t('Bảng', 'Table')}</button>
        </div>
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
            {ticks.map((n) => <span key={n} className="day-line" style={{ bottom: n * 100 + '%' }}><small>{number(top * n, vi, 1)}</small></span>)}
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
              {area && rows.length > 1 ? <>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                      <stop stopColor="currentColor" stopOpacity=".33" />
                      <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
                    </linearGradient>
                  </defs>
                  <path d={path + ` V100 H${x(0)} Z`} fill={`url(#${gradient})`} />
                  <path d={path} stroke="currentColor" strokeWidth="2.6" vectorEffect="non-scaling-stroke" fill="none" />
                </svg>
                {rows.map((r, i) => (i === at || rows.length <= 7 || i === rows.length - 1) &&
                  <i key={r.day} className="day-point" data-on={i === at || undefined} style={{ left: x(i) + '%', top: y(r) + '%' }} />)}
              </> : rows.map((r, i) => <span key={r.day} data-on={i === at || undefined}><i style={{ height: (r.value / top) * 100 + '%' }} /></span>)}
              {active && (
                <output className="day-tip" style={{ left: `clamp(56px, ${x(at!)}%, 100% - 60px)` }}>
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
