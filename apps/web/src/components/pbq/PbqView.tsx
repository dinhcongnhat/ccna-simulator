import { AskNori } from '../../features/nori/AskNori';
import { pbqScene } from '../../features/nori/scenes';
import { useNoriContext } from '../../features/nori/store';
import { useUiPrefs } from '../../i18n/locale';
import { LanguageSwitch } from '../LanguageSwitch';
import { getLabVi } from '../../features/academy/ccnaLabsVi';
import { PBQ_VI, markText, usePbqText, usePbqTitle } from './pbqI18n';
import { useEffect, useMemo, useState } from 'react';
import {
  DOMAINS,
  PASS_SCORE,
  PBQ_BANK,
  PBQ_EXAM_SIZES,
  PBQ_MINUTES,
  PBQ_TYPES,
  dueList,
  findLab,
  pbqStatus,
  type DomainId,
  type Pbq,
  type PbqMark,
  type PbqScore,
  type PbqStatus,
  type PbqType,
} from '@ccna-sim/engine';
import { Inline, RichText } from '../RichText';
import { FilterMenu } from '../FilterMenu';
import { Glyph } from '../Glyph';
import { PageBanner } from '../PageBanner';
import { DOMAIN_ICON, shortDomain } from '../domainNames';
import { questionsFor, usePbq, type PbqSession } from '../../state/pbq';
import { Body } from './bodies';
import './pbq.css';

const DOMAIN_IDS = Object.keys(DOMAINS) as DomainId[];
const pct = (s: PbqScore) => (s.total ? s.earned / s.total : 0);
const fmt = (p: number) => `${Math.round(p * 100)}%`;
const grade = (p: number) => (p >= 0.85 ? 'good' : p >= 0.6 ? 'mid' : 'poor');

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const useVi = () => useUiPrefs((s) => s.locale === 'vi');
const domainName = (d: DomainId, vi: boolean) => (vi ? PBQ_VI.domains[d] : DOMAINS[d]);
const typeName = (t: PbqType, vi: boolean) => (vi ? PBQ_VI.types[t] : PBQ_TYPES[t]);
const statusName = (s: PbqStatus, vi: boolean) => (vi ? PBQ_VI.status[s] : STATUS_LABEL[s]);
const labName = (id: string, vi: boolean) => (vi && getLabVi(id)?.titleVi) || findLab(id)?.title || id;

const STATUS_LABEL: Record<PbqStatus, string> = { new: 'New', weak: 'Weak', due: 'Due', learning: 'Learning', mastered: 'Mastered' };

function Pills({ q }: { q: Pbq }) {
  const vi = useVi();
  return (
    <span className="pbq-pills">
      <span className="pill">
        {q.domain} {domainName(q.domain, vi)}
      </span>
      <span className="pill">{vi ? 'Mục tiêu' : 'Obj'} {q.objective}</span>
      <span className={`pill type-${q.type}`}>{typeName(q.type, vi)}</span>
    </span>
  );
}

function ExamSetup({ onCancel }: { onCancel: () => void }) {
  const vi = useVi();
  const { settings, startExam } = usePbq();
  const [count, setCount] = useState(settings.count);
  const [minutes, setMinutes] = useState(settings.minutes);
  return (
    <section className="pbq-card pbq-setup" aria-label={vi ? 'Thiết lập bài thi thử' : 'Practice exam setup'}>
      <h3>{vi ? 'Thi thử' : 'Practice exam'}</h3>
      <details>
        <summary>{vi ? 'Quy định' : 'Rules'}</summary>
      {vi ? (
        <ul className="rules">
          <li>Màn hình thi đơn giản: không có tiêu đề, mục tiêu, gợi ý hay phản hồi cho đến khi bạn kết thúc bài thi.</li>
          <li>Bỏ qua rồi quay lại, <b>Đánh dấu xem lại</b>, và màn hình <b>Xem lại các câu</b> cho biết câu nào chưa xem, chưa xong hay đã xong.</li>
          <li>Mọi câu PBQ có trọng số như nhau; mỗi ô, chỗ trống, nhiệm vụ hay câu hỏi con đều được tính điểm riêng.</li>
          <li>Mô phỏng CLI là mạng chạy thật trong trình mô phỏng. Cấu hình của bạn được chấm khi kết thúc bài thi.</li>
          <li>Chấm trên thang 1000, điểm đạt khi luyện tập là {PASS_SCORE}.</li>
        </ul>
      ) : (
        <ul className="rules">
          <li>A plain exam screen: no titles, objectives, hints or feedback until you end the exam.</li>
          <li>Skip and come back, <b>Mark for review</b>, and an <b>Item review</b> screen showing what is unseen, incomplete or complete.</li>
          <li>Every PBQ carries the same weight; each slot, blank, task or question inside it earns partial credit.</li>
          <li>CLI simulations are live networks. Your configuration is graded when the exam ends.</li>
          <li>Scored out of 1000 against a practice pass mark of {PASS_SCORE}.</li>
        </ul>
      )}
      </details>
      <div className="pbq-setup-row">
        <label>
          {vi ? 'Số câu' : 'Questions'}{' '}
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {PBQ_EXAM_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          {vi ? 'Số phút mỗi câu' : 'Minutes per question'}{' '}
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {PBQ_MINUTES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">{vi ? `Tổng cộng ${count * minutes} phút` : `${count * minutes} minutes in all`}</span>
      </div>
      <div className="pbq-actions">
        <button className="primary" onClick={() => startExam({ count, minutes })}>
          {vi ? 'Bắt đầu thi' : 'Begin exam'}
        </button>
        <button onClick={onCancel}>{vi ? 'Hủy' : 'Cancel'}</button>
      </div>
    </section>
  );
}

function Home() {
  const vi = useVi();
  const titleOf = usePbqTitle();
  const { stats, history, startSmart, startDue, startPractice, forget } = usePbq();
  const [setup, setSetup] = useState(false);
  const [filters, setFilters] = useState<{ domain: DomainId | ''; type: PbqType | ''; status: PbqStatus | ''; text: string }>({ domain: '', type: '', status: '', text: '' });
  const now = Date.now();
  const attempted = PBQ_BANK.filter((q) => stats[q.id]).length;
  const mastered = PBQ_BANK.filter((q) => pbqStatus(stats[q.id], now) === 'mastered').length;
  const due = dueList(PBQ_BANK, stats, now).length;
  const tried = Object.values(stats);
  const avg = tried.length ? tried.reduce((n, s) => n + s.last, 0) / tried.length : 0;
  const labs = PBQ_BANK.filter((q) => q.type === 'lab').length;

  const shown = useMemo(
    () =>
      PBQ_BANK.filter(
        (q) =>
          (!filters.domain || q.domain === filters.domain) &&
          (!filters.type || q.type === filters.type) &&
          (!filters.status || pbqStatus(stats[q.id], now) === filters.status) &&
          (!filters.text || `${q.title} ${titleOf(q)} ${q.objective} ${q.prompt}`.toLowerCase().includes(filters.text.toLowerCase())),
      ),
    [filters, stats, now, vi],
  );

  return (
    <div className="pbq-home">
      <PageBanner
        art="data-center"
        title={vi ? 'Thực hành theo tình huống' : 'Hands-on questions'}
        about={vi ? `${PBQ_BANK.length} bài · ${labs} bài gõ CLI thật` : `${PBQ_BANK.length} questions · ${labs} on a live CLI`}
        corner={<LanguageSwitch compact />}
      >
        <button className="btn-primary" onClick={() => setSetup(true)}>
          {vi ? 'Thi thử PBQ' : 'Start a practice exam'} <Glyph name="chevron" />
        </button>
        <button onClick={startSmart}>{vi ? 'Luyện 10 câu' : 'Practise 10'}</button>
      </PageBanner>

      {setup && <ExamSetup onCancel={() => setSetup(false)} />}

      <div className="domain-cards">
        {DOMAIN_IDS.map((d) => {
          const own = PBQ_BANK.filter((q) => q.domain === d);
          const done = own.filter((q) => stats[q.id]).length;
          const again = own.filter((q) => ['weak', 'due'].includes(pbqStatus(stats[q.id], now))).length;
          return (
            <button key={d} type="button" className="domain-card" data-domain={d} aria-label={`${vi ? 'Luyện' : 'Practise'} ${d} ${domainName(d, vi)}`} onClick={() => startPractice(questionsFor({ domain: d }), `${d} ${domainName(d, vi)}`)}>
              <span className="card-top">
                <Glyph name={DOMAIN_ICON[d]} size={20} />
                <span className="stage-count">
                  {done}/{own.length}
                </span>
              </span>
              <strong>{shortDomain(d, vi)}</strong>
              <small>{again > 0 ? (vi ? `${again} bài cần ôn` : `${again} to review`) : vi ? 'Luyện chủ đề này' : 'Practise this domain'}</small>
              <progress aria-hidden="true" value={done} max={own.length} />
            </button>
          );
        })}
      </div>

      <div className="pbq-line">
        <p className="pbq-stats">
          <b>
            {attempted}/{PBQ_BANK.length}
          </b>{' '}
          {vi ? 'đã làm' : 'tried'}
          {tried.length > 0 && (
            <>
              {' · '}
              <b>{mastered}</b> {vi ? 'thành thạo' : 'mastered'} · <b>{fmt(avg)}</b> {vi ? 'điểm trung bình' : 'on average'}
            </>
          )}
        </p>
        {due > 0 && (
          <button onClick={startDue}>
            {vi ? 'Ôn bài đến hạn' : 'Review due'} ({due})
          </button>
        )}
        <button onClick={() => startPractice(PBQ_BANK.filter((q) => q.type === 'lab').map((q) => q.id), vi ? 'Mô phỏng CLI' : 'CLI simulations')}>
          {vi ? 'Mô phỏng CLI' : 'CLI simulations'} ({labs})
        </button>
      </div>
      {history.length > 0 && (
        <div className="pbq-chips" aria-label={vi ? 'Lần thi gần đây' : 'Recent exams'} role="group">
          {history.map((h) => (
            <span key={h.at} className={`chip ${h.score >= PASS_SCORE ? 'good' : 'poor'}`}>
              <b>{h.score}</b> · {h.questions} PBQ · {new Date(h.at).toLocaleDateString(vi ? 'vi' : 'en', { day: 'numeric', month: 'short' })}
            </span>
          ))}
        </div>
      )}

      <section>
        <div className="pbq-bank-head">
          <h2>{vi ? 'Kho câu hỏi' : 'Question bank'}</h2>
          <input aria-label={vi ? 'Tìm câu hỏi' : 'Search'} placeholder={vi ? 'Tìm câu hỏi…' : 'Search…'} value={filters.text} onChange={(e) => setFilters({ ...filters, text: e.target.value })} />
          <FilterMenu count={[filters.domain, filters.type, filters.status].filter(Boolean).length} onClear={() => setFilters({ ...filters, domain: '', type: '', status: '' })}>
          <select aria-label={vi ? 'Chủ đề' : 'Domain'} value={filters.domain} onChange={(e) => setFilters({ ...filters, domain: e.target.value as DomainId | '' })}>
            <option value="">{vi?'Mọi chủ đề':'All domains'}</option>
            {DOMAIN_IDS.map((d) => (
              <option key={d} value={d}>
                {d} {domainName(d, vi)}
              </option>
            ))}
          </select>
          <select aria-label={vi ? 'Dạng bài' : 'Type'} value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value as PbqType | '' })}>
            <option value="">{vi?'Mọi dạng bài':'All types'}</option>
            {(Object.keys(PBQ_TYPES) as PbqType[]).map((t) => (
              <option key={t} value={t}>
                {typeName(t, vi)}
              </option>
            ))}
          </select>
          <select aria-label={vi ? 'Trạng thái' : 'Status'} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as PbqStatus | '' })}>
            <option value="">{vi?'Mọi trạng thái':'Any status'}</option>
            {(Object.keys(STATUS_LABEL) as PbqStatus[]).map((s) => (
              <option key={s} value={s}>
                {statusName(s, vi)}
              </option>
            ))}
          </select>
          </FilterMenu>
          <button disabled={!shown.length} onClick={() => startPractice(shown.map((q) => q.id), vi ? 'Luyện tập' : 'Practice')}>
            {vi?'Luyện bộ câu này':'Practise these'} ({shown.length})
          </button>
        </div>
        <table className="pbq-bank">
          <thead>
            <tr>
              <th>{vi?'Câu hỏi':'Question'}</th>
              <th>{vi?'Mục tiêu':'Objective'}</th>
              <th>{vi?'Dạng bài':'Type'}</th>
              <th>{vi?'Trạng thái':'Status'}</th>
              <th>{vi?'Cao nhất':'Best'}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((q) => {
              const s = stats[q.id];
              const st = pbqStatus(s, now);
              return (
                <tr key={q.id}>
                  <td>
                    <button className="link" onClick={() => startPractice([q.id], titleOf(q))}>
                      {titleOf(q)}
                    </button>
                  </td>
                  <td>{q.objective}</td>
                  <td>
                    <span className={`pill type-${q.type}`}>{typeName(q.type, vi)}</span>
                  </td>
                  <td>
                    <span className={`status ${st}`}>{statusName(st, vi)}</span>
                  </td>
                  <td>{s ? fmt(s.best) : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <details className="pbq-tactics">
          <summary>{vi?'Cách làm bài PBQ':'PBQ tactics'}</summary>
          <ul>
            <li>{vi ? 'Đọc hết các yêu cầu trước khi gõ CLI, và đánh dấu từng yêu cầu khi làm xong.' : 'Read every requirement before touching the CLI, and tick them off as you go.'}</li>
            <li>
              <Inline text={`${vi ? 'Kiểm tra bằng lệnh show' : 'Verify with show commands'}: \`show ip interface brief\`, \`show vlan brief\`, \`show ip route\`, \`show running-config\`.`} />
            </li>
            <li>{vi ? 'Làm đúng phần nào được điểm phần đó. Làm phần chắc chắn trước rồi quay lại.' : 'Partial credit counts. Do what you are sure of first, then come back.'}</li>
            <li>{vi ? 'Để ý thời gian: nếu bị kẹt ở một mô phỏng, hãy đánh dấu và làm câu khác.' : 'Watch the clock: if a simulation stalls, mark it and move on.'}</li>
          </ul>
        </details>
        {tried.length > 0 && (
          <button className="link small" onClick={() => window.confirm(vi ? 'Xóa mọi tiến độ PBQ đã lưu trên trình duyệt này?' : 'Forget all PBQ progress saved in this browser?') && forget()}>
            {vi ? 'Xóa tiến độ' : 'Reset progress'}
          </button>
        )}
      </section>
    </div>
  );
}

function itemState(s: PbqSession, i: number): 'Unseen' | 'Incomplete' | 'Complete' {
  if (!s.seen.has(i)) return 'Unseen';
  return s.attempts[i]!.complete() ? 'Complete' : 'Incomplete';
}

const ITEM_STATE_VI = { Unseen: 'Chưa xem', Incomplete: 'Chưa xong', Complete: 'Đã xong' } as const;

function ItemReview({ s }: { s: PbqSession }) {
  const vi = useVi();
  const { goTo, showReview, finish } = usePbq();
  const states = s.questions.map((_, i) => itemState(s, i));
  const incomplete = states.filter((x) => x !== 'Complete').length;
  const end = () => {
    if (vi) {
      const warnVi = [incomplete && `${incomplete} câu chưa xong`, s.flagged.size && `${s.flagged.size} câu đánh dấu xem lại`].filter(Boolean).join(' và ');
      if (window.confirm(`${warnVi ? `Còn ${warnVi}. ` : ''}Kết thúc bài thi? Bạn không quay lại được.`)) finish();
      return;
    }
    const warn = [incomplete && `${incomplete} question${incomplete === 1 ? ' is' : 's are'} incomplete`, s.flagged.size && `${s.flagged.size} marked for review`].filter(Boolean).join(' and ');
    if (window.confirm(`${warn ? `${warn}. ` : ''}End the exam? You cannot return to it.`)) finish();
  };
  const first = (pred: (i: number) => boolean) => s.questions.findIndex((_, i) => pred(i));
  return (
    <div className="tc-review">
      <h2>{vi ? 'Xem lại các câu' : 'Item review'}</h2>
      <table>
        <thead>
          <tr>
            <th>{vi ? 'Câu' : 'Question'}</th>
            <th>{vi ? 'Trạng thái' : 'Status'}</th>
            <th>{vi ? 'Đánh dấu' : 'Marked'}</th>
          </tr>
        </thead>
        <tbody>
          {s.questions.map((_, i) => (
            <tr key={i}>
              <td>
                <button className="link" onClick={() => goTo(i)}>
                  {vi ? 'Câu' : 'Question'} {i + 1}
                </button>
              </td>
              <td className={`st ${states[i]!.toLowerCase()}`}>{vi ? ITEM_STATE_VI[states[i]!] : states[i]}</td>
              <td>{s.flagged.has(i) ? vi ? '⚑ Đã đánh dấu' : '⚑ Marked' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tc-foot">
        <button disabled={!s.flagged.size} onClick={() => goTo(first((i) => s.flagged.has(i)))}>
          {vi ? 'Xem câu đánh dấu' : 'Review marked'}
        </button>
        <button disabled={!incomplete} onClick={() => goTo(first((i) => states[i] !== 'Complete'))}>
          {vi ? 'Xem câu chưa xong' : 'Review incomplete'}
        </button>
        <span className="sp" />
        <button onClick={() => showReview(false)}>{vi ? 'Quay lại câu hỏi' : 'Return to question'}</button>
        <button className="tc-primary" onClick={end}>
          {vi ? 'Kết thúc bài thi' : 'End exam'}
        </button>
      </div>
    </div>
  );
}

function Runner({ s }: { s: PbqSession }) {
  const vi = useVi();
  const { goTo, check, retry, reset, toggleFlag, showReview, finish, leave } = usePbq();
  usePbq((x) => x.version);
  const exam = s.mode === 'exam';
  const [now, setNow] = useState(() => Date.now());
  const left = s.seconds - (now - s.startedAt) / 1000;

  useEffect(() => {
    if (!exam) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [exam]);
  useEffect(() => {
    if (exam && left <= 0) finish();
  }, [exam, left, finish]);
  // A live exam cannot survive a reload (the simulated networks live in memory), so warn first.
  useEffect(() => {
    if (!exam) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [exam]);

  const i = s.current;
  const q = s.questions[i]!;
  const t = usePbqText(q);
  const a = s.attempts[i]!;
  const checked = s.checked[i];
  const last = i === s.questions.length - 1;
  useNoriContext(exam ? undefined : pbqScene(q, a, checked));

  if (exam) {
    return (
      <div className="tc">
        <div className="tc-bar">
          <strong>{vi ? 'Thi thử CCNA PBQ' : 'CCNA PBQ practice exam'}</strong>
          <LanguageSwitch compact />
          <span className="sp" />
          {!s.review && (
            <label className="tc-mark">
              <input type="checkbox" checked={s.flagged.has(i)} onChange={toggleFlag} /> {vi ? 'Đánh dấu xem lại' : 'Mark for review'}
            </label>
          )}
          <span className="tc-box">
            {vi ? `Câu ${i + 1} / ${s.questions.length}` : `Question ${i + 1} of ${s.questions.length}`}
          </span>
          <span className={`tc-box ${left < 120 ? 'low' : ''}`} role="timer" aria-label={vi ? 'Thời gian còn lại' : 'Time remaining'}>
            {vi ? 'Còn lại' : 'Time remaining'} {clock(left)}
          </span>
        </div>
        {s.review ? (
          <ItemReview s={s} />
        ) : (
          <div className="tc-main">
            <div className="tc-prompt">
              <RichText text={t(q.prompt)} />
              {q.exhibit && <pre className="pbq-exhibit">{q.exhibit}</pre>}
            </div>
            <Body key={i} a={a} exam />
            <div className="tc-foot">
              <button onClick={() => window.confirm(vi ? 'Làm lại câu này? Câu trả lời của bạn sẽ bị xóa.' : 'Reset this question? Your answers to it will be cleared.') && reset()}>{vi ? 'Làm lại' : 'Reset'}</button>
              <span className="sp" />
              <button disabled={i === 0} onClick={() => goTo(i - 1)}>
                {vi ? 'Câu trước' : 'Previous'}
              </button>
              <button onClick={() => (last ? showReview(true) : goTo(i + 1))}>{vi ? 'Câu sau' : 'Next'}</button>
              <button className="tc-primary" onClick={() => showReview(true)}>
                {vi ? 'Xem lại các câu' : 'Item review'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const p = checked ? pct(checked) : 0;
  return (
    <div className="pbq-run">
      <div className="pbq-run-bar">
        <button className="link" onClick={leave}>
          ← {vi ? 'Luyện PBQ' : 'Trainer'}
        </button>
        <span className="muted">
          {s.label} · {i + 1} / {s.questions.length}
        </span>
        <LanguageSwitch compact />
        <span className="pbq-dots" aria-label={vi ? 'Danh sách câu hỏi' : 'Questions'}>
          {s.questions.map((_, j) => {
            const c = s.checked[j];
            return (
              <button key={j} aria-label={`${vi ? 'Câu' : 'Question'} ${j + 1}`} aria-current={j === i} className={`dot ${j === i ? 'cur' : ''} ${c ? grade(pct(c)) : ''}`} onClick={() => goTo(j)} />
            );
          })}
        </span>
      </div>
      <div className="pbq-q-head">
        <h2>{t(q.title)}</h2>
        <Pills q={q} />
      </div>
      <div className="pbq-prompt">
        <RichText text={t(q.prompt)} />
        {q.exhibit && <pre className="pbq-exhibit">{q.exhibit}</pre>}
      </div>
      {checked && (
        <div className={`pbq-banner ${grade(p)}`} role="status">
          {vi ? (p === 1 ? 'Hoàn hảo' : p >= 0.6 ? 'Đúng một phần' : 'Chưa đạt') : p === 1 ? 'Perfect' : p >= 0.6 ? 'Partial credit' : 'Not yet'}: {checked.earned} / {checked.total} {vi ? 'đúng' : 'correct'} ({fmt(p)})
          {q.labs?.length ? (
            <span className="pbq-labs">
              {' '}
              · {vi ? 'Thực hành:' : 'Practise in'}{' '}
              {q.labs.slice(0, 2).map((id, k) => (
                <span key={id}>
                  {k > 0 && ', '}
                  <a href={`#/labs/${id}`}>{labName(id, vi)}</a>
                </span>
              ))}
            </span>
          ) : null}
        </div>
      )}
      <Body key={i} a={a} marks={checked?.marks} exam={false} />
      {checked && (
        <div className="pbq-explain">
          <Inline text={t(q.explain)} />
        </div>
      )}
      <div className="pbq-foot">
        <button disabled={i === 0} onClick={() => goTo(i - 1)}>
          ← {vi ? 'Trước' : 'Prev'}
        </button>
        {checked ? (
          <button className="primary" onClick={retry}>
            {vi ? 'Làm lại' : 'Try again'}
          </button>
        ) : (
          <>
            <button className="primary" onClick={check}>
              {vi ? 'Kiểm tra đáp án' : 'Check answer'}
            </button>
            <button onClick={reset}>{vi ? 'Xóa trả lời' : 'Reset'}</button>
          </>
        )}
        <AskNori testId="pbq-ask-nori" />
        <span className="sp" />
        {!last && <button onClick={() => goTo(i + 1)}>{vi ? 'Sau' : 'Next'} →</button>}
        <button onClick={finish}>{vi ? 'Kết thúc' : 'End session'}</button>
      </div>
    </div>
  );
}

function Marks({ q, marks }: { q: Pbq; marks: PbqMark[] }) {
  const vi = useVi();
  const t = usePbqText(q);
  const m2 = (text: string) => markText(t, text, vi);
  return (
    <ul>
      {marks.map((m, k) => (
        <li key={k} className={m.ok ? 'ok' : 'bad'}>
          <span aria-hidden>{m.ok ? '✓' : '✗'}</span> <Inline text={m2(m.label)} />
          {!m.ok && (
            <div className="small">
              {m.given !== undefined && q.type !== 'lab' && <span className="muted">{vi ? 'Bạn chọn' : 'You'}: {m2(m.given)} · </span>}
              <span className="fix">{vi ? 'Đáp án' : 'Correct'}: {m2(m.expected)}</span>
              {m.why && (
                <div className="why">
                  <Inline text={t(m.why)} />
                </div>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Explain({ q }: { q: Pbq }) {
  const t = usePbqText(q);
  return (
    <p className="pbq-explain">
      <Inline text={t(q.explain)} />
    </p>
  );
}

function Results({ s }: { s: PbqSession }) {
  const vi = useVi();
  const titleOf = usePbqTitle();
  const { leave, startPractice, startExam, settings } = usePbq();
  const [open, setOpen] = useState<number>();
  const r = s.result!;
  const exam = r.exam;
  const took = Math.round((r.finishedAt - s.startedAt) / 1000);
  const overall = r.scores.reduce((n, x) => n + pct(x), 0) / Math.max(1, r.scores.length);
  return (
    <div className="pbq-results">
      {exam ? (
        <div className={`score-card ${exam.passed ? 'pass' : 'fail'}`} role="status">
          <div className="score">
            <strong>{exam.score}</strong> / 1000
          </div>
          <div>
            <div className="verdict">{exam.passed ? (vi ? 'Đạt' : 'Pass') : vi ? 'Chưa đạt' : 'Not yet'}</div>
            <div className="muted small">
              {vi
                ? `Đạt ${fmt(exam.raw)} tổng số điểm trong ${clock(Math.min(took, s.seconds))}. Điểm đạt khi luyện tập là ${PASS_SCORE}; Cisco không công bố trọng số của phần mô phỏng, nên hãy coi đây là mức tham khảo.`
                : `${fmt(exam.raw)} of the available points in ${clock(Math.min(took, s.seconds))}. Practice pass mark ${PASS_SCORE}; Cisco does not publish how simulations are weighted, so treat this as a guide.`}
            </div>
          </div>
          <div className="pbq-actions">
            <button onClick={() => startExam(settings)}>{vi ? 'Đề mới' : 'New exam'}</button>
            <button className="primary" onClick={leave}>
              {vi ? 'Về trang luyện PBQ' : 'Back to trainer'}
            </button>
          </div>
        </div>
      ) : (
        <div className={`score-card ${overall >= 0.85 ? 'pass' : 'fail'}`} role="status">
          <div className="score">
            <strong>{fmt(overall)}</strong>
          </div>
          <div>
            <div className="verdict">{vi ? `Đã xong: ${s.label}` : `${s.label} complete`}</div>
            <div className="muted small">{vi ? 'Những câu bạn chưa bấm kiểm tra được chấm theo trạng thái hiện có.' : 'Questions you did not check were scored as they stood.'}</div>
          </div>
          <div className="pbq-actions">
            <button className="primary" onClick={leave}>
              {vi ? 'Về trang luyện PBQ' : 'Back to trainer'}
            </button>
          </div>
        </div>
      )}

      {exam && (
        <section>
          <h3>{vi ? 'Theo chủ đề' : 'By domain'}</h3>
          <table className="pbq-mastery">
            <tbody>
              {exam.domains.map((d) => (
                <tr key={d.domain}>
                  <th>
                    {d.domain} {domainName(d.domain, vi)}
                  </th>
                  <td className="bar-cell">
                    <div className={`pbq-bar ${grade(d.pct)}`}>
                      <div style={{ width: fmt(d.pct) }} />
                    </div>
                  </td>
                  <td className="pct">{fmt(d.pct)}</td>
                  <td className="muted small">
                    {vi ? `${d.questions} câu` : `${d.questions} PBQ${d.questions === 1 ? '' : 's'}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {exam.weak.length > 0 && (
            <div className="pbq-weak">
              <h3>{vi ? 'Mục tiêu nên luyện thêm' : 'Objectives to practise'}</h3>
              {exam.weak.map((w) => (
                <button key={w.objective} onClick={() => startPractice(questionsFor({ objective: w.objective }), `${vi ? 'Mục tiêu' : 'Objective'} ${w.objective}`)}>
                  {vi ? 'Luyện' : 'Practise'} {w.objective}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <h3>{vi ? 'Từng câu' : 'Question by question'}</h3>
        <ol className="pbq-review">
          {s.questions.map((q, i) => {
            const sc = r.scores[i]!;
            return (
              <li key={i} className={grade(pct(sc))}>
                <button className="pbq-review-head" aria-expanded={open === i} onClick={() => setOpen(open === i ? undefined : i)}>
                  <span>{titleOf(q)}</span>
                  <Pills q={q} />
                  <b>
                    {sc.earned}/{sc.total}
                  </b>
                </button>
                {open === i && (
                  <div className="pbq-review-body">
                    <Marks q={q} marks={sc.marks} />
                    <Explain q={q} />
                    <AskNori testId={`pbq-review-ai-${i}`} action="explain" label={['Nhờ Nori giải thích', 'Explain with Nori']} scene={() => pbqScene(q, s.attempts[i], sc)} />{' '}
                    <button onClick={() => startPractice([q.id], titleOf(q))}>{vi ? 'Luyện câu này' : 'Practise this question'}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}

/** The PBQ trainer: a home page with progress and study modes, practice with instant feedback, and a timed exam. */
export function PbqView() {
  const session = usePbq((s) => s.session);
  usePbq((s) => s.version);
  return <div className="pbq-page">{!session ? <Home /> : session.result ? <Results s={session} /> : <Runner s={session} />}</div>;
}
