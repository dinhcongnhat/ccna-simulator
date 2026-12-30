import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Glyph } from '../../components/Glyph';
import { apiClient, type ApiResult } from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';

export const useT = () => {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const t = useCallback((a: string, b: string) => (vi ? a : b), [vi]);
  return { vi, t };
};

export const number = (n: number, vi: boolean, digits = 0) => n.toLocaleString(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits });
/** dd/mm/yyyy hh:mm in both languages. */
export const when = (utc: string | null | undefined) =>
  utc ? new Date(/Z|[+-]\d\d:\d\d$/.test(utc) ? utc : utc + 'Z').toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '–';

/** Reads from the admin API. The last answer stays on screen while the next one is on its way. */
export function useLoad<T>(path: string) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [turn, again] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true, error: undefined }));
    void apiClient.request<T>(path).then((r) => live && set(r.ok ? { data: r.data, loading: false } : { error: r.message, loading: false }));
    return () => {
      live = false;
    };
  }, [path, turn]);
  return { ...state, reload: useCallback(() => again((n) => n + 1), []) };
}

export const send = <T = unknown,>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<ApiResult<T>> =>
  apiClient.request<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** One change at a time, and one line that says how it went. */
export function useWork() {
  const [busy, wait] = useState(false);
  const [notice, say] = useState<{ text: string; bad?: boolean }>();
  const run = async (work: () => Promise<ApiResult<unknown>>, done: string, after?: () => void) => {
    if (busy) return false;
    wait(true);
    say(undefined);
    const res = await work().finally(() => wait(false));
    say(!res.ok ? { text: res.message, bad: true } : done ? { text: done } : undefined);
    if (res.ok) after?.();
    return res.ok;
  };
  const line = notice && (
    <p role={notice.bad ? 'alert' : 'status'} className={'admin-notice' + (notice.bad ? ' bad' : '')}>
      {notice.text}
      <button type="button" className="btn-xs" aria-label="OK" onClick={() => say(undefined)}>×</button>
    </p>
  );
  return { busy, run, say, line };
}

export function Module({ id, title, actions, children }: { id: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="admin-module" data-testid={'admin-module-' + id}>
      <header className="admin-top">
        <h1>{title}</h1>
        {actions && <div className="admin-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Problem({ error, reload }: { error?: string; reload: () => void }) {
  const { t } = useT();
  if (!error) return null;
  return (
    <p role="alert" className="admin-notice bad">
      {error}
      <button type="button" className="btn-sm" onClick={reload}>{t('Thử lại', 'Try again')}</button>
    </p>
  );
}

type Icon = React.ComponentProps<typeof Glyph>['name'];
export function Figures({ items }: { items: [label: string, value: ReactNode, note?: string, icon?: Icon][] }) {
  return (
    <dl className="admin-figures">
      {items.map(([label, value, note, icon]) => (
        <div key={label}>
          <dt>{icon && <Glyph name={icon} size={19} />}{label}</dt>
          <dd>{value}</dd>
          {note && <small>{note}</small>}
        </div>
      ))}
    </dl>
  );
}

type Page<T> = { total: number; items: T[]; summary?: Record<string, number> };
const PAGE = 25;

/** A list the server searches and cuts into pages. */
export function Listing<T extends { id: string }>({
  path, query = '', head, row, filters, refresh, find, metrics, empty,
}: {
  path: string;
  query?: string;
  head: string[];
  row: (item: T, reload: () => void) => ReactNode;
  filters?: ReactNode;
  metrics?: [key: string, label: string, icon: Icon][];
  empty?: ReactNode;
  /** Another number loads the list again. */
  refresh?: number;
  find: string;
}) {
  const { vi, t } = useT();
  const [text, type] = useState('');
  const [q, search] = useState('');
  const [page, turn] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => {
      search(text.trim());
      turn(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => turn(1), [query]);
  const { data, error, loading, reload } = useLoad<Page<T>>(`${path}?page=${page}&q=${encodeURIComponent(q)}${query}`);
  useEffect(() => {
    if (refresh) reload();
  }, [refresh, reload]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  const summary = data?.summary;
  return (
    <>
      {metrics && summary && <Figures items={metrics.map(([key, label, icon]) =>
        [label, summary[key] === undefined ? '–' : number(summary[key], vi), undefined, icon])} />}
      <section className="panel-card admin-listing">
        <div className="admin-filters">
          <label className="admin-search">
            <Glyph name="search" />
            <input type="search" autoComplete="off" name="search" value={text} onChange={(e) => type(e.target.value)} placeholder={find + '…'} aria-label={find} />
          </label>
          {filters}
          <span className="muted" role="status">{loading ? t('Đang tải…', 'Loading…') : data ? number(data.total, vi) + t(' kết quả', ' results') : ''}</span>
        </div>
        <Problem error={error} reload={reload} />
        <div className="admin-scroll" aria-busy={loading}>
          <table className="academy-table">
            <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
            <tbody>{data?.items?.map((item) => row(item, reload))}</tbody>
          </table>
        </div>
        {data && !loading && !data.items?.length && (
          <div className="admin-empty">
            {q || !empty ? <><Glyph name="search" size={28} />{t('Không có kết quả phù hợp.', 'No matching results.')}</> : empty}
            {q && <button type="button" className="btn-sm" onClick={() => type('')}>{t('Xóa tìm kiếm', 'Clear search')}</button>}
          </div>
        )}
        {pages > 1 && (
          <div className="admin-actions">
            <button type="button" className="btn-sm" disabled={page <= 1} onClick={() => turn(page - 1)}>{t('Trước', 'Previous')}</button>
            <span className="num">{page}/{pages}</span>
            <button type="button" className="btn-sm" disabled={page >= pages} onClick={() => turn(page + 1)}>{t('Sau', 'Next')}</button>
          </div>
        )}
      </section>
    </>
  );
}

export function State({ on, yes, no }: { on: boolean; yes: string; no: string }) {
  return <span className={'admin-state' + (on ? ' on' : '')}>{on ? yes : no}</span>;
}
