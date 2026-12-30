import { useEffect, useState } from 'react';
import { z } from 'zod';
import { apiClient } from '../../services/apiClient';
import { track } from '../../state/learning';
import { useUiPrefs } from '../../i18n/locale';
import { Glyph } from '../../components/Glyph';
import { useLabSteps } from './LabDesk';
import { SessionMap, type Outcome } from './SessionMap';
import './documents.css';

export type Book = { file: string; title: string; term: number; pages: number };
export type PaperItem = { id: string; part: number; number: number; manual: boolean };
const images = z
  .array(
    z
      .string()
      .max(800000)
      .regex(/^iVBORw0KGgo[A-Za-z0-9+/]+=*$/),
  )
  .min(1)
  .max(2);
const letters = z
  .array(z.string().regex(/^[A-H]$/))
  .max(8)
  .refine((xs) => new Set(xs).size === xs.length);
const question = z
  .object({
    number: z.int(),
    illustrated: z.boolean(),
    text: z.string().min(1).max(10000),
    images,
    solution: images,
    choices: letters,
    key: letters,
  })
  .refine((q) => q.key.every((c) => q.choices.includes(c)));

export function Practice({
  items,
  labsEnabled,
  close,
}: {
  items: PaperItem[];
  labsEnabled: boolean;
  close: () => void;
}) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const [pool, setPool] = useState(items);
  const [index, jump] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [results, record] = useState<Record<string, Outcome>>({});
  const [bookmarks, mark] = useState(new Set<string>());
  const [summary, show] = useState(false);
  const item = pool[index]!;
  const id = item.id;
  const grades = Object.values(results).filter((x) => x !== 'review');
  const missed = pool.filter((p) => results[p.id] === false);
  function go(n: number) {
    jump(n);
    show(false);
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  }
  const labs = useLabSteps(labsEnabled ? pool.length : 0, index, go);
  function summarize() {
    show(!summary);
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  }
  return (
    <div className="academy-page doc-practice" data-testid="paper-practice">
      <div className="doc-tools">
        <button onClick={close}>← {vi ? 'Chọn bộ câu hỏi' : 'Question sets'}</button>
        <strong>
          CCNA Exam Question · {vi ? 'Phần' : 'Part'} {item.part} · {vi ? 'Câu' : 'Q'} {item.number}
        </strong>
        <span>
          {vi ? 'Đúng' : 'Correct'} {grades.length - missed.length}/{grades.length} {vi ? 'câu đã chấm' : 'graded'}
        </span>
      </div>
      {summary && (
        <section className="panel-card" role="status" data-testid="paper-summary">
          <h2>
            {vi ? 'Tổng kết phiên' : 'Session summary'} ·{' '}
            {grades.length
              ? Math.round(100 * (1 - missed.length / grades.length)) + '%'
              : vi
                ? 'Chưa có điểm'
                : 'No score'}
          </h2>
          <p>
            {grades.length} {vi ? 'câu đã chấm' : 'graded'} · {Object.keys(results).length - grades.length}{' '}
            {vi ? 'câu tự đối chiếu' : 'self-reviewed'} · {pool.length - Object.keys(results).length}{' '}
            {vi ? 'câu chưa làm' : 'remaining'}
          </p>
          {!!missed.length && (
            <button
              className="btn-primary"
              onClick={() => {
                setPool(missed);
                record({});
                setAnswers({});
                labs.reset();
                go(0);
              }}
            >
              {vi ? 'Luyện lại câu sai' : 'Retry mistakes'} ({missed.length})
            </button>
          )}
        </section>
      )}
      {labs.toolbar}
      {labs.desk ?? (
        <div className="practice-desk">
          <article>
            <div className="doc-tools">
              <button disabled={!index} onClick={() => go(index - 1)}>
                ← {vi ? 'Trước' : 'Previous'}
              </button>
              <select aria-label={vi ? 'Chọn câu' : 'Question'} value={index} onChange={(e) => go(+e.target.value)}>
                {pool.map((p, n) => (
                  <option key={p.id} value={n}>
                    {n + 1} / {pool.length} · {p.part}.{p.number}
                  </option>
                ))}
              </select>
              <button disabled={index + 1 === pool.length} onClick={labs.advance}>
                {vi ? 'Sau' : 'Next'} →
              </button>
              <button
                aria-label={vi ? 'Lưu câu hỏi' : 'Bookmark'}
                aria-pressed={bookmarks.has(id)}
                onClick={() => {
                  const next = new Set(bookmarks);
                  if (!next.delete(id)) next.add(id);
                  mark(next);
                }}
              >
                <Glyph name="star" />
              </button>
            </div>
            <PaperQuestion
              key={id}
              item={item}
              picked={answers[id] ?? []}
              outcome={results[id]}
              pick={(value) => setAnswers({ ...answers, [id]: value })}
              check={(value) => {
                record({ ...results, [id]: value });
                if (typeof value === 'boolean') track('question', 'ccna-exam-' + id, value);
              }}
            />
            {results[id] !== undefined && (
              <div className="doc-tools">
                {index + 1 < pool.length ? (
                  <button className="btn-primary" onClick={labs.advance}>
                    {vi ? 'Câu tiếp theo' : 'Next question'} →
                  </button>
                ) : (
                  <button className="btn-primary" onClick={summarize}>
                    {vi ? 'Xem tổng kết' : 'View summary'}
                  </button>
                )}
              </div>
            )}
          </article>
          <SessionMap
            ids={pool.map((p) => p.id)}
            current={index}
            results={results}
            bookmarks={bookmarks}
            go={go}
            summarize={summarize}
          />
        </div>
      )}
    </div>
  );
}

function PaperQuestion({
  item,
  picked,
  outcome,
  pick,
  check,
}: {
  item: PaperItem;
  picked: string[];
  outcome?: Outcome;
  pick: (value: string[]) => void;
  check: (value: Outcome) => void;
}) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const [q, setQuestion] = useState<z.infer<typeof question>>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    void apiClient
      .request<unknown>('/practice/ccna/' + item.part + '/' + item.number, { signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        const parsed = response.ok && question.safeParse(response.data);
        if (!parsed || !parsed.success || parsed.data.number !== item.number || !parsed.data.key.length !== item.manual)
          fail(true);
        else setQuestion(parsed.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [attempt, item]);
  if (error)
    return (
      <div role="alert">
        {vi ? 'Không tải được câu hỏi. Hãy kiểm tra phiên đăng nhập.' : 'Question unavailable. Check your sign-in.'}{' '}
        <button
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          {vi ? 'Thử lại' : 'Retry'}
        </button>
      </div>
    );
  if (!q) return <p role="status">{vi ? 'Đang tải câu hỏi…' : 'Loading question…'}</p>;
  const parts = q.text.split(/^[A-H]\.\s*/m);
  const native =
    !q.illustrated && q.choices.length > 0 && parts.length === q.choices.length + 1 && parts.every((x) => x.trim());
  const shown = outcome !== undefined;
  const options = q.choices.map((c, i) => (
    <button
      key={c}
      disabled={shown}
      aria-pressed={picked.includes(c)}
      data-testid="paper-option"
      onClick={() =>
        pick(q.key.length === 1 ? [c] : picked.includes(c) ? picked.filter((x) => x !== c) : [...picked, c].sort())
      }
    >
      <b>{c}</b>
      {native && <span>{parts[i + 1]?.trim()}</span>}
    </button>
  ));
  const scan = <Scan images={q.images} text={q.text} />;
  return (
    <>
      {native ? (
        <section className="doc-text" lang="en">
          <h2>{parts[0]?.trim()}</h2>
          {options}
          <details>
            <summary lang={vi ? 'vi' : 'en'}>{vi ? 'Xem bản gốc' : 'Original'}</summary>
            {scan}
          </details>
        </section>
      ) : (
        scan
      )}
      <div className="doc-tools">
        {!native && options}
        {item.manual ? (
          <span>{vi ? 'Tự đối chiếu · Không tính điểm' : 'Self-review · Unscored'}</span>
        ) : (
          q.key.length > 1 && (
            <span>
              {vi ? 'Số đáp án cần chọn' : 'Select'} · {q.key.length}
            </span>
          )
        )}
        {!shown ? (
          <button
            className="btn-primary"
            data-testid="paper-check"
            disabled={!item.manual && picked.length !== q.key.length}
            onClick={() => check(item.manual ? 'review' : picked.join() === q.key.slice().sort().join())}
          >
            {item.manual ? (vi ? 'Xem lời giải' : 'Show solution') : vi ? 'Kiểm tra' : 'Check'}
          </button>
        ) : (
          !item.manual && (
            <strong role="status">
              {outcome ? '✓ ' : '✗ '}
              {vi ? 'Đáp án gốc' : 'Source answer'} · {q.key.join(', ')}
            </strong>
          )
        )}
      </div>
      {shown && <Scan images={q.solution} text={vi ? 'Lời giải gốc' : 'Original solution'} />}
    </>
  );
}

function Scan({ images, text }: { images: string[]; text: string }) {
  return (
    <div className="doc-scan">
      {images.map((png, i) => (
        <img key={png.slice(-80)} src={'data:image/png;base64,' + png} alt={i ? text + ' (' + (i + 1) + ')' : text} />
      ))}
    </div>
  );
}
