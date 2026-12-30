import { Glyph } from '../../components/Glyph';
import { PageBanner } from '../../components/PageBanner';
import { brandText } from '../../components/BrandLogo';
import { useState, useEffect, useRef } from 'react';
import { PASS_SCORE, type ConsoleAction } from '@ccna-sim/engine';
import { apiClient } from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { useAuth } from '../../state/auth';
import { useExam } from '../../state/exam';
import { usePbq } from '../../state/pbq';
import { LabDesk } from './LabDesk';
import { AskNori } from '../nori/AskNori';
import { questionScene } from '../nori/scenes';

import '../../components/pbq/pbq.css';

type Attempt = {
  id: string;
  templateId: string;
  paperTitle?: string;
  startedAtUtc: string;
  expiresAtUtc: string;
  status: string;
  scaledScore: number;
  maxScore: number;
};
type Item = {
  id: string;
  domain: string;
  prompt: string;
  vi: string;
  /** The whole prompt in Vietnamese. Attempts begun before it was added have only the heading above. */
  promptVi?: string;
  choices: string[];
  choicesVi?: string[];
  rowsVi?: string[];
  rows: string[];
  lab: string;
  choose: number;
  reuse: boolean;
};
type Answer = { selectedIds: string[]; flagged: boolean; commands: ConsoleAction[] };
type Session = {
  attempt: Attempt;
  current: number;
  revision: number;
  item: Item;
  answer?: Answer;
  forwardOnly: boolean;
  flags: boolean[];
  answered: boolean[];
  serverTime: string;
};
type Result = {
  attempt: Attempt;
  earned: number;
  marks: {
    item: Item;
    score: number;
    explanation: string;
    explanationVi?: string;
    answers: string[];
    selectedIds: string[];
    practice: string;
    checks?: { label: string; ok: boolean }[];
  }[];
};
type Template = { id: string; name: string; minutes: number; count: number; labs: number; forwardOnly: boolean };
const empty = (): Answer => ({ selectedIds: [], flagged: false, commands: [] });
const base = '/exams/attempts';
const post = (data: unknown) => ({ method: 'POST', body: JSON.stringify(data) });
const name = (a: Attempt) => a.paperTitle ?? (a.templateId === 'mixed-cnetlab-v1' ? brandText('OneNetLab Mixed') : 'CCNA 100');
const useVi = () => useUiPrefs((s) => s.locale === 'vi');
const changed = () => window.dispatchEvent(new Event('mixed-history'));

export type MixedHistory = ReturnType<typeof useMixedHistory>;

export function useMixedHistory(key = '') {
  const uid = useAuth((s) => s.user?.id);
  const [history, setHistory] = useState<Attempt[]>([]);
  useEffect(() => setHistory([]), [uid]);
  useEffect(() => {
    let live = true;
    if (!uid) {
      setHistory([]);
      return;
    }
    const load = () =>
      void apiClient.request<Attempt[]>('/exams/history').then((r) => {
        if (live && r.ok && Array.isArray(r.data)) setHistory(r.data);
      });
    load();
    window.addEventListener('mixed-history', load);
    return () => {
      live = false;
      window.removeEventListener('mixed-history', load);
    };
  }, [uid, key]);
  return { history, active: history.find((a) => a.status === 'in_progress') };
}

export function MixedTemplates({ papers = false }: { papers?: boolean } = {}) {
  const vi = useVi();
  const user = useAuth((s) => s.user);
  const { active } = useMixedHistory();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void apiClient.request<Template[]>(papers ? '/exams/papers' : '/exams/templates').then((r) => {
      if (r.ok && Array.isArray(r.data)) { setTemplates(r.data); setError(''); }
      else
        setError(
          vi ? 'Máy chủ đề thi đang bận. Hai đề bên cạnh vẫn làm được.' : 'Server exams are unavailable. The other two still work.',
        );
    });
  }, [vi, papers]);
  async function start(t: Template) {
    if (!user) {
      window.location.hash = '#/login?next=' + encodeURIComponent(window.location.hash);
      return;
    }
    if (!window.confirm(vi ? 'Đồng hồ vẫn chạy khi bạn rời trang. Bắt đầu thi?' : 'Time runs even if you leave. Start now?')) return;
    setBusy(true);
    const res = await apiClient.request<Session>(base, post({ templateId: t.id }));
    setBusy(false);
    if (res.ok) {
      changed();
      window.location.hash = '#/exam/' + res.data.attempt.id;
    } else setError(res.message);
  }
  if (papers) {
    if (!templates.length) return null;
    return <section className="published-papers">
      <h2>{vi ? 'Đề thi của học viện' : 'Academy exams'}</h2>
      {error && <p role="alert">{error}</p>}
      <div className="exam-cards">
        {templates.map(t => <section key={t.id}>
          <span className="card-top"><Glyph name="files" size={20} /> {t.minutes} {vi?'phút':'min'}</span>
          <h2>{t.name}</h2>
          <p>{t.count-t.labs} {vi?'câu hỏi':'questions'} · {t.labs} lab CLI</p>
          {active ? <a className="btn-primary" href={'#/exam/'+active.id}>{vi?'Tiếp tục':'Resume'} · {name(active)}</a>
            : <button disabled={busy} onClick={()=>void start(t)}>{!user ? (vi?'Đăng nhập để thi':'Sign in to take exam') : (vi?'Vào thi':'Start')}</button>}
        </section>)}
      </div>
    </section>;
  }
  return (
    <section className="exam-templates">
      <span className="card-top">
        <Glyph name="cli" size={20} /> {vi ? 'Trắc nghiệm và lab CLI' : 'Questions and CLI labs'}
      </span>
      <h2>{vi ? 'Đề có console' : 'With a console'}</h2>
      {active ? (
        <>
          <p>{name(active)}</p>
          <a className="btn-primary" href={'#/exam/' + active.id}>
            {vi ? 'Tiếp tục' : 'Resume'}
          </a>
        </>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <p>{!user ? (vi ? 'Cần đăng nhập' : 'Sign in required') : vi ? 'Làm trắc nghiệm và gõ lệnh trên thiết bị' : 'Answer questions and use simulated consoles'}</p>
          {templates.map((t) => (
            <button
              key={t.id}
              disabled={busy}
              title={t.forwardOnly ? (vi ? 'Chỉ đi tiếp, không quay lại' : 'Forward only') : vi ? 'Đánh dấu và quay lại' : 'Flag and revisit'}
              onClick={() => void start(t)}
            >
              <b>{t.forwardOnly ? 'CCNA 100' : brandText(t.name)}</b>
              <small>
                {t.count} {vi ? 'câu' : 'items'} · {t.minutes} {vi ? 'phút' : 'min'} · {t.labs} lab
              </small>
            </button>
          ))}
        </>
      )}
    </section>
  );
}

export function History() {
  const vi = useVi();
  const { history } = useMixedHistory();
  const exams = useExam((s) => s.history),
    pbq = usePbq((s) => s.history);
  const day = (at: number) => new Date(at).toLocaleString(vi ? 'vi' : 'en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const rows = [
    ...history.map((a) => ({ key: a.id, at: Date.parse(a.startedAtUtc), label: name(a), href: '#/exam/' + a.id, score: a.status === 'submitted' ? a.scaledScore : undefined })),
    ...exams.map((a) => ({ key: 'e' + a.at, at: a.at, label: `CCNA · ${a.total} ${vi ? 'câu' : 'questions'}`, href: undefined, score: a.score })),
    ...pbq.map((a) => ({ key: 'p' + a.at, at: a.at, label: `PBQ · ${a.questions} ${vi ? 'bài' : 'questions'}`, href: undefined, score: a.score })),
  ].sort((a, b) => b.at - a.at);
  const scores = rows.flatMap((r) => (typeof r.score === 'number' ? [r.score] : []));
  return (
    <div className="learn-page">
      <PageBanner
        art="fabric"
        title={vi ? 'Lịch sử thi' : 'Exam history'}
        about={
          rows.length === 0
            ? vi ? 'Điểm của mọi lượt thi nằm ở đây' : 'The score of every attempt is kept here'
            : `${rows.length} ${vi ? 'lượt thi' : rows.length === 1 ? 'attempt' : 'attempts'}${scores.length ? ` · ${vi ? 'cao nhất' : 'best'} ${Math.max(...scores)}` : ''}`
        }
      >
        <a className="btn-primary" href="#/exam">
          {vi ? 'Thi thử' : 'Take an exam'} <Glyph name="chevron" />
        </a>
      </PageBanner>
      {rows.length === 0 ? (
        <p className="attempts-none">{vi ? 'Chưa có lượt thi nào' : 'No attempts yet'}</p>
      ) : (
        <ol className="attempts" data-testid="attempts" style={{ '--pass': PASS_SCORE / 1000 } as React.CSSProperties}>
          {rows.map((r) => {
            const passed = r.score !== undefined && r.score >= PASS_SCORE;
            const row = (
              <>
                <strong>{r.label}</strong>
                <time dateTime={new Date(r.at).toISOString()}>{day(r.at)}</time>
                <i className="attempt-line" aria-hidden="true" style={{ '--score': (r.score ?? 0) / 1000 } as React.CSSProperties} />
                <b>{r.score ?? '–'}</b>
                <span>{r.score === undefined ? (vi ? 'Tiếp tục' : 'Resume') : passed ? (vi ? 'Đạt' : 'Passed') : vi ? 'Chưa đạt' : 'Not passed'}</span>
              </>
            );
            return (
              <li key={r.key} data-passed={r.score === undefined ? undefined : passed}>
                {r.href ? <a href={r.href}>{row}</a> : <div>{row}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function Review({ result }: { result: Result }) {
  const vi = useVi();
  const { attempt, earned, marks } = result;
  return (
    <div className="learn-page">
      <a href="#/history">← {vi ? 'Lịch sử' : 'History'}</a>
      <div className="exam-lang">
        <h1>
          {name(attempt)} · {attempt.scaledScore}/1000
        </h1>
        <LanguageSwitch />
      </div>
      <p>
        {earned.toFixed(2)} / {marks.length} · {marks.filter((m) => m.score === 1).length} {vi ? 'câu đúng trọn vẹn' : 'fully correct'}
      </p>
      {[...new Set(marks.map((m) => m.item.domain))].sort().map((d) => {
        const rows = marks.filter((m) => m.item.domain === d);
        const pct = Math.round((100 * rows.reduce((s, m) => s + m.score, 0)) / rows.length);
        return (
          <div className="learn-row" key={d}>
            {vi ? 'Chủ đề' : 'Domain'} {d}
            <progress max={100} value={pct} />
            {pct}%
          </div>
        );
      })}
      {marks.map(({ item, score, explanation, explanationVi, answers, selectedIds, checks, practice }, i) => (
        <details key={item.id} className="mark-review">
          <summary>
            {score === 1 ? '✓' : '○'} {i + 1}. {vi ? item.vi : item.prompt.split('\n')[0]} · {Math.round(score * 100)}%
          </summary>
          <p className="exam-prompt">{(vi && item.promptVi) || item.prompt}</p>
          {item.choices.map((c, j) => (
            <p key={j}>
              {String.fromCharCode(97 + j)}. {vi ? (item.choicesVi?.[j] ?? c) : c}
            </p>
          ))}
          {item.rows.map((r, j) => (
            <div key={r}>
              {vi ? (item.rowsVi?.[j] ?? r) : r} · {selectedIds[j] || '—'} → {answers[j]}
            </div>
          ))}
          {answers.length > 0 && !item.rows.length && (
            <p>
              {vi ? 'Bạn chọn' : 'Selected'} {selectedIds.join(', ') || '—'} · {vi ? 'Đáp án' : 'Answer'} {answers.join(', ')}
            </p>
          )}
          {checks?.map((r) => (
            <p key={r.label}>
              {r.ok ? '✓' : '✗'} {r.label}
            </p>
          ))}
          <p>{(vi && explanationVi) || explanation}</p>
          <p>
            <AskNori
              testId={`mixed-review-ai-${i}`}
              action="explain"
              label={['Nhờ Nori giải thích', 'Explain with Nori']}
              scene={() =>
                questionScene({
                  source: 'exam-review',
                  questionId: item.id,
                  type: item.lab ? 'CLI lab' : item.rows.length ? 'matching' : item.choose > 1 ? 'multi-choice' : 'single-choice',
                  domainTag: item.domain,
                  stem: (vi && item.promptVi) || item.prompt,
                  choices: item.choices.map((c, j) => ({ id: String.fromCharCode(97 + j), text: vi ? (item.choicesVi?.[j] ?? c) : c })),
                  userSelectionSummary: item.lab
                    ? checks?.map((c) => `${c.ok ? '[PASS]' : '[FAILED]'} ${c.label}`).join('\n')
                    : item.rows.length
                      ? item.rows.map((r, j) => `${r} -> ${selectedIds[j] || '?'}`).join('; ')
                      : selectedIds.join(', '),
                  isChecked: true,
                  isCorrect: score === 1,
                  correctAnswerSummary: item.rows.length ? item.rows.map((r, j) => `${r} -> ${answers[j]}`).join('; ') : answers.join(', '),
                  officialExplanation: (vi && explanationVi) || explanation,
                })
              }
            />
          </p>
          {score < 1 && practice && <a href={'#/labs/' + practice}>{vi ? 'Thực hành lại' : 'Practise in lab'} →</a>}
        </details>
      ))}
    </div>
  );
}

function Live({ initial, onUpdate }: { initial: Session; onUpdate: (data: Session | Result) => void }) {
  const vi = useVi();
  const { item, attempt, current, forwardOnly } = initial;
  const uri = base + '/' + attempt.id;
  const [answer, setAnswer] = useState(initial.answer ?? empty);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [error, setError] = useState('');
  const [grading, setGrading] = useState(false);
  const latest = useRef<Answer | null>(null);
  const end = useRef(performance.now() + Date.parse(attempt.expiresAtUtc) - Date.parse(initial.serverTime));
  const remaining = () => Math.max(0, Math.ceil((end.current - performance.now()) / 1000));
  const [left, setLeft] = useState(remaining);
  const expired = useRef(false);
  const rev = useRef(initial.revision);
  const queue = useRef(Promise.resolve(true));
  const changedAnswer = useRef<Answer | null>(null);
  const timeout = useRef<number>(undefined);
  const saving = useRef(false);

  function flush() {
    window.clearTimeout(timeout.current);
    const next = changedAnswer.current;
    if (!next) return queue.current;
    changedAnswer.current = null;
    queue.current = queue.current.then(async () => {
      saving.current = true;
      const url = item.lab ? uri + '/items/' + item.id + '/lab' : uri + '/answers';
      const res = await apiClient.request<Session>(url, {
        method: 'PUT',
        body: JSON.stringify({ ...next, revision: rev.current, questionId: item.id }),
      });
      saving.current = false;
      if (!res.ok) {
        if (latest.current === next) changedAnswer.current = next;
        setStatus('failed');
        setError(res.message);
        return false;
      }
      rev.current = res.data.revision;
      if (changedAnswer.current === next) changedAnswer.current = null;
      if (latest.current === next && !changedAnswer.current) {
        setStatus('saved');
        setError('');
      }
      return true;
    });
    return queue.current;
  }
  function edit(patch: Partial<Answer>) {
    if (busy || !remaining()) return;
    const next = { ...answer, ...patch };
    latest.current = next;
    changedAnswer.current = next;
    setAnswer(next);
    setStatus('saving');
    window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => void flush(), item.lab ? 350 : 100);
  }
  async function go(target?: number, auto = false) {
    if (busy) return;
    if (
      !auto &&
      (target === undefined || forwardOnly) &&
      !confirm(
        target === undefined ? (vi ? 'Nộp bài ngay?' : 'Submit now?') : vi ? 'Khóa câu này và đi tiếp?' : 'Lock this item and continue?',
      )
    )
      return;
    if (!auto && !remaining()) return;
    setBusy(true);
    if (!auto && !(await flush())) {
      setBusy(false);
      return;
    }
    setGrading(target === undefined);
    const res = await apiClient.request<Session | Result>(
      uri + (target === undefined ? '/submit' : '/next'),
      post({ questionId: item.id, target, revision: rev.current }),
    );
    if (res.ok) {
      document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
      onUpdate(res.data);
      if ('marks' in res.data) changed();
    } else {
      setError(res.message);
      setBusy(false);
      setGrading(false);
    }
  }
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(remaining()), 500);
    const online = () => void flush();
    const hidden = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', hidden);
    const leave = (e: BeforeUnloadEvent) => {
      if (changedAnswer.current || saving.current) {
        e.preventDefault();
        void flush();
      }
    };
    window.addEventListener('online', online);
    window.addEventListener('beforeunload', leave);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', leave);
      void flush();
    };
  }, []);
  useEffect(() => {
    if (!left && !busy && !expired.current) {
      expired.current = true;
      void go(undefined, true);
    }
  }, [left, busy]);
  const locked = busy || !left;
  const last = current + 1 === attempt.maxScore;
  const ids = answer.selectedIds;
  return (
    <div className="learn-page live-exam">
      <div className="attempt-bar">
        <b>
          {name(attempt)} · {current + 1}/{attempt.maxScore}
        </b>
        <span role="status">
          {grading
            ? vi
              ? 'Đang chấm…'
              : 'Grading…'
            : status === 'saved'
              ? vi
                ? 'Đã lưu'
                : 'Saved'
              : status === 'saving'
                ? vi
                  ? 'Đang lưu…'
                  : 'Saving…'
                : vi
                  ? 'Chưa lưu'
                  : 'Unsaved'}
        </span>
        <LanguageSwitch compact />
        <strong role="timer">
          {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </strong>
      </div>
      {error && (
        <div role="alert">
          {error} {left > 0 && <button onClick={() => void flush()}>{vi ? 'Thử lưu lại' : 'Retry save'}</button>}
        </div>
      )}
      <progress className="assessment-progress" value={current+1} max={attempt.maxScore}/>
      {item.lab ? <LabDesk id={item.lab} locked={locked} initial={answer.commands} onEdit={commands=>edit({commands})}>
        <section className="exam-task">
          {vi && !item.promptVi && <h2>{item.vi}</h2>}
          <div className="exam-prompt">{(vi && item.promptVi) || item.prompt}</div>
        </section>
      </LabDesk> : (
        <section className="exam-task">
          {vi && !item.promptVi && <h2>{item.vi}</h2>}
          <div className="exam-prompt" lang={vi && item.promptVi ? 'vi' : 'en'}>
            {(vi && item.promptVi) || item.prompt}
          </div>
          {item.rows.length > 0
            ? item.rows.map((row, i) => (
                <label className="match-row" key={row}>
                  {vi ? (item.rowsVi?.[i] ?? row) : row}
                  <select
                    disabled={locked}
                    value={ids[i] ?? ''}
                    onChange={(e) => {
                      const values = item.rows.map((_, j) => (j === i ? e.target.value : (ids[j] ?? '')));
                      edit({ selectedIds: values });
                    }}
                  >
                    <option value="">—</option>
                    {item.choices.map((c, j) => {
                      const letter = String.fromCharCode(97 + j);
                      return (
                        <option value={letter} key={letter} disabled={!item.reuse && ids.includes(letter) && ids[i] !== letter}>
                          {vi ? (item.choicesVi?.[j] ?? c) : c}
                        </option>
                      );
                    })}
                  </select>
                </label>
              ))
            : item.choices.map((c, j) => {
                const id = String.fromCharCode(97 + j);
                return (
                  <label key={id} className="answer-choice">
                    <input
                      type={item.choose > 1 ? 'checkbox' : 'radio'}
                      name="choice"
                      checked={ids.includes(id)}
                      disabled={locked || (item.choose > 1 && ids.length >= item.choose && !ids.includes(id))}
                      onChange={() =>
                        edit({ selectedIds: item.choose === 1 ? [id] : ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id] })
                      }
                    />
                    {vi ? (item.choicesVi?.[j] ?? c) : c}
                  </label>
                );
              })}
          {item.choose > 1 && !item.rows.length && (
            <p>
              {vi ? 'Chọn' : 'Choose'} {item.choose}
            </p>
          )}
        </section>
      )}
      <div className="attempt-actions">
        {forwardOnly ? (
          <span>{vi ? 'Chỉ đi tiếp' : 'Forward only'}</span>
        ) : (
          <>
            <button disabled={locked || !current} onClick={() => void go(current - 1)}>
              ← {vi ? 'Trước' : 'Back'}
            </button>
            <select
              aria-label={vi ? 'Chuyển câu' : 'Jump to'}
              disabled={locked}
              value={current}
              onChange={(e) => void go(Number(e.target.value))}
            >
              {initial.answered.map((done, i) => (
                <option value={i} key={i}>
                  {i + 1} {done ? '✓' : ''} {initial.flags[i] ? '⚑' : ''}
                </option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={answer.flagged} disabled={locked} onChange={() => edit({ flagged: !answer.flagged })} />
              {vi ? 'Đánh dấu' : 'Flag'}
            </label>
          </>
        )}
        {(!forwardOnly || last || !left) && (
          <button disabled={busy} onClick={() => void go(undefined, !left)}>
            {vi ? 'Nộp bài' : 'Submit'}
          </button>
        )}
        {!last && (
          <button className="btn-primary" disabled={locked} onClick={() => void go(current + 1)}>
            {vi ? 'Tiếp theo' : 'Next'} →
          </button>
        )}
      </div>
    </div>
  );
}

export function MixedExam({ id }: { id: string }) {
  const [data, setData] = useState<Session | Result>();
  const [error, setError] = useState('');
  const uid = useAuth((s) => s.user?.id);
  useEffect(() => {
    let live = true;
    setData(undefined);
    setError('');
    void apiClient.request<Session | Result>(base + '/' + id).then((r) => {
      if (live) {
        if (r.ok) setData(r.data);
        else setError(r.message);
      }
    });
    return () => {
      live = false;
    };
  }, [id, uid]);
  if (!data)
    return (
      <div className="learn-page">
        <a href="#/exam">← CCNA</a> {error || '…'}
      </div>
    );
  return 'marks' in data ? <Review result={data} /> : <Live key={data.item.id} initial={data} onUpdate={setData} />;
}
