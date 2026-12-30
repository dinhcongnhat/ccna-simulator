import { useUiPrefs } from '../../i18n/locale';
import { Glyph } from '../../components/Glyph';

export type Outcome = boolean | 'review';
export function SessionMap({
  ids,
  current,
  results,
  bookmarks,
  go,
  summarize,
}: {
  ids: string[];
  current: number;
  results: Record<string, Outcome>;
  bookmarks: Set<string>;
  go: (i: number) => void;
  summarize: () => void;
}) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const first = Math.floor(current / 20) * 20;
  const end = Math.min(first + 20, ids.length);
  const scores = ids.map((id) => results[id]);
  const done = scores.filter((x) => x !== undefined).length;
  const right = scores.filter((x) => x === true).length;
  const wrong = scores.filter((x) => x === false).length;
  const label = (value?: Outcome) =>
    value === true
      ? vi
        ? 'Đúng'
        : 'Correct'
      : value === false
        ? vi
          ? 'Sai'
          : 'Incorrect'
        : value === 'review'
          ? vi
            ? 'Đã đối chiếu'
            : 'Reviewed'
          : vi
            ? 'Chưa chấm'
            : 'Unchecked';
  return (
    <aside className="session-map" data-testid="session-map">
      <div>
        <strong>{vi ? 'Phiên luyện' : 'Session'}</strong>
        <b>
          {done} / {ids.length}
        </b>
      </div>
      <progress value={done} max={ids.length} aria-label={vi ? 'Đã làm' : 'Completed'} />
      <div className="session-stats">
        <span>
          ✓ {right} {label(true)}
        </span>
        <span>
          ✕ {wrong} {label(false)}
        </span>
      </div>
      {done > right + wrong && (
        <small>
          {label('review')} · {done - right - wrong}
        </small>
      )}
      {ids.length > 20 && (
        <div>
          <button onClick={() => go(first - 1)} disabled={!first} aria-label={vi ? 'Trang trước' : 'Previous page'}>
            ‹
          </button>
          <span>
            {first + 1} – {end}
          </span>
          <button onClick={() => go(end)} disabled={end === ids.length} aria-label={vi ? 'Trang sau' : 'Next page'}>
            ›
          </button>
        </div>
      )}
      <nav aria-label={vi ? 'Danh sách câu hỏi' : 'Question list'}>
        {ids.slice(first, end).map((id, i) => {
          const n = first + i;
          const mark = bookmarks.has(id);
          return (
            <button
              key={id}
              data-state={String(results[id] ?? 'new')}
              aria-current={n === current ? 'step' : undefined}
              aria-label={[
                (vi ? 'Câu ' : 'Question ') + (n + 1),
                label(results[id]),
                mark ? (vi ? 'Đã lưu' : 'Bookmarked') : '',
              ]
                .filter(Boolean)
                .join(', ')}
              onClick={() => go(n)}
            >
              {n + 1}
              {mark && <Glyph name="star" size={11} />}
            </button>
          );
        })}
      </nav>
      <button disabled={!done} onClick={summarize}>
        {vi ? 'Tổng kết phiên' : 'Session summary'}
      </button>
    </aside>
  );
}
