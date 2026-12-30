import { useLabSteps } from '../features/academy/LabDesk';
import { PageGuide } from '../features/guide/PageGuide';
import { schedule, assess } from '../features/academy/labTasks';
import { useUiPrefs } from '../i18n/locale';
import { MixedTemplates } from '../features/academy/MixedExam';
import { useEffect, useState } from 'react';
import { DOMAINS, DOMAIN_WEIGHTS, EXAM_LENGTHS, PASS_SCORE, SECONDS_PER_QUESTION, findLab, labsToPractise, type DomainId } from '@ccna-sim/engine';
import { useExam } from '../state/exam';
import { AskNori } from '../features/nori/AskNori';
import { lettered, pickedOptions, questionScene } from '../features/nori/scenes';
import { ServerExamPanel } from '../features/academy/ServerExamPanel';
import { localizeExamQuestion } from '../features/academy/questionI18n';
import { getLabVi } from '../features/academy/ccnaLabsVi';
import { LanguageSwitch } from './LanguageSwitch';
import { Glyph } from './Glyph';
import { PageBanner } from './PageBanner';
import { shortDomain } from './domainNames';

const DOMAIN_IDS = Object.keys(DOMAINS) as DomainId[];

const DOMAINS_VI: Record<DomainId, string> = {
  '1.0': 'Nền tảng mạng',
  '2.0': 'Truy cập mạng',
  '3.0': 'Định tuyến IP',
  '4.0': 'Dịch vụ và bảo mật',
  '5.0': 'Vận hành và tự động hóa',
};
const useVi = () => useUiPrefs((s) => s.locale === 'vi');
const labName = (id: string, vi: boolean) => (vi && getLabVi(id)?.titleVi) || findLab(id)?.title || id;

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function Bar({ value, total, pass }: { value: number; total: number; pass?: boolean }) {
  return (
    <div className={`bar ${pass === false ? 'low' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}>
      <div style={{ width: `${total ? (value / total) * 100 : 0}%` }} />
    </div>
  );
}

function LabLinks({ labs }: { labs: string[] }) {
  const vi = useVi();
  if (!labs.length) return null;
  return (
    <span className="lab-links">
      {vi ? 'Thực hành:' : 'Practise in'}{' '}
      {labs.map((id, i) => (
        <span key={id}>
          {i > 0 && ', '}
          <a href={`#/labs/${id}`}>{labName(id, vi)}</a>
        </span>
      ))}
    </span>
  );
}

const domainColors: Record<DomainId, string> = {
  '1.0': '#3998ff', '2.0': '#2bd5c1', '3.0': '#ac8bff', '4.0': '#ffae54', '5.0': '#f2749a',
};

function ExamWeights({ vi, quick, full, count, setCount }: {
  vi: boolean; quick: number; full: number; count: number; setCount: (n: number) => void;
}) {
  const unit = vi ? 'câu' : 'questions';
  return (
    <section className="exam-weights" aria-labelledby="exam-distribution">
      <div className="exam-donut" aria-hidden="true">
        <svg viewBox="0 0 100 100" fill="none" strokeWidth="10">
          {DOMAIN_IDS.map((id, i) => {
            const offset = DOMAIN_IDS.slice(0, i).reduce((sum, d) => sum + DOMAIN_WEIGHTS[d], 0);
            return <circle key={id} cx="50" cy="50" r="43" pathLength="100" transform={`rotate(${offset * 360 - 90} 50 50)`}
              stroke={domainColors[id]} strokeDasharray={`${DOMAIN_WEIGHTS[id] * 100 - 0.7} 100`} />;
          })}
        </svg>
        <strong>{count}</strong><span>{unit}</span>
      </div>
      <div className="exam-breakdown">
        <div>
          <h2 id="exam-distribution">{vi ? 'Phân bổ câu hỏi theo chủ đề' : 'Question distribution by topic'}</h2>
          <div className="dc-segmented">
            {[quick, full].map(n => <button key={n} type="button" className={n === count ? 'active' : ''}
              aria-pressed={n === count} onClick={() => setCount(n)}>{n} {unit}</button>)}
          </div>
        </div>
        <ul aria-live="polite">
          {DOMAIN_IDS.map(id => (
            <li key={id} style={{ '--domain': domainColors[id] } as React.CSSProperties}>
              <span>{shortDomain(id, vi)}</span>
              <i aria-hidden="true"><i style={{width: DOMAIN_WEIGHTS[id] * 100 + '%'}} /></i>
              <b>{Math.round(DOMAIN_WEIGHTS[id] * 100)}%</b>
              <span>{Math.round(count * DOMAIN_WEIGHTS[id])} {unit}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Setup() {
  const vi = useVi();
  const { start, history, clearHistory } = useExam();
  const [length, setLength] = useState<number>(EXAM_LENGTHS[1].questions);
  const [domain, setDomain] = useState<DomainId | ''>('');
  const quick = EXAM_LENGTHS.find((l) => l.id === 'quick')!;
  const full = EXAM_LENGTHS.find((l) => l.id === 'full')!;
  const [preview, previewSize] = useState<number>(quick.questions);
  const minutes = (questions: number) => Math.round((questions * SECONDS_PER_QUESTION) / 60);
  const facts = (questions: number) => `${questions} ${vi ? 'câu' : 'questions'} · ${minutes(questions)} ${vi ? 'phút' : 'min'}`;

  return (
    <div className="exam-setup">
      <PageBanner
        art="rack"
        title={vi ? 'Thi thử CCNA' : 'CCNA practice exams'}
        about={vi ? `Tính giờ, thang điểm 1000, đạt từ ${PASS_SCORE}` : `Timed, scored out of 1000, ${PASS_SCORE} to pass`}
        corner={<LanguageSwitch compact />}
      />
      <div className="exam-cards" data-testid="exam-cards">
        <section data-preview={preview === quick.questions}>
          <span className="card-top">
            <Glyph name="play" size={20} /> {facts(quick.questions)}
          </span>
          <h2>{vi ? 'Đề nhanh' : 'Quick exam'}</h2>
          <p>{vi ? '20 câu lý thuyết xen kẽ 2 lab CLI' : '20 questions with 2 CLI labs'}</p>
          <button className="btn-primary" onClick={() => start({ questions: quick.questions })}>
            {vi ? 'Bắt đầu thi' : 'Start exam'}
          </button>
        </section>
        <section data-preview={preview === full.questions}>
          <span className="card-top">
            <Glyph name="list" size={20} /> {facts(full.questions)}
          </span>
          <h2>{vi ? 'Đề đầy đủ' : 'Full exam'}</h2>
          <p>{vi ? '100 câu lý thuyết xen kẽ 3 lab CLI' : '100 questions with 3 CLI labs'}</p>
          <button onClick={() => start({ questions: full.questions })}>{vi ? 'Thi đề đầy đủ' : 'Start full exam'}</button>
        </section>
        <MixedTemplates />
      </div>
      <MixedTemplates papers />
      <ExamWeights vi={vi} quick={quick.questions} full={full.questions} count={preview} setCount={previewSize} />
      <details className="exam-custom">
        <summary>{vi ? 'Tùy chọn khác' : 'More options'}</summary>
      <fieldset className="choice">
        <legend>{vi?'Số câu':'Length'}</legend>
        {EXAM_LENGTHS.map((l) => (
          <label key={l.id} className={length === l.questions ? 'on' : ''}>
            <input type="radio" name="length" checked={length === l.questions} onChange={() => setLength(l.questions)} />
            <strong>{vi?({quick:'Thi nhanh',half:'Nửa đề',full:'Đề đầy đủ'})[l.id]:l.label}</strong>
            <span className="muted">
              {l.questions} {vi?'câu':'questions'}, {Math.round((l.questions * SECONDS_PER_QUESTION) / 60)} {vi?'phút':'minutes'}
            </span>
          </label>
        ))}
      </fieldset>

      <label className="domain-pick">
        {vi?'Chủ đề':'Domains'}{' '}
        <select value={domain} onChange={(e) => setDomain(e.target.value as DomainId | '')}>
          <option value="">{vi?'Cả 5 chủ đề theo tỷ lệ đề thi':'All five, weighted like the exam'}</option>
          {DOMAIN_IDS.map((d) => (
            <option key={d} value={d}>
              {d} {vi ? DOMAINS_VI[d] : `${DOMAINS[d]} only`}
            </option>
          ))}
        </select>
      </label>

      <p>
        <button onClick={() => start({ questions: length, domain: domain || undefined })}>
          {vi ? 'Thi theo tùy chọn' : 'Start custom exam'}
        </button>
      </p>
      <ServerExamPanel />
      </details>

      {history.length > 0 && (
        <section className="exam-history">
          <h3>{vi?'Lần thi gần đây':'Recent attempts'}</h3>
          <table>
            <thead>
              <tr>
                <th>{vi ? 'Ngày' : 'Date'}</th>
                <th>{vi ? 'Số câu' : 'Questions'}</th>
                <th>{vi ? 'Điểm' : 'Score'}</th>
                {DOMAIN_IDS.map((d) => (
                  <th key={d} title={vi ? DOMAINS_VI[d] : DOMAINS[d]}>
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.map((a) => (
                <tr key={a.at}>
                  <td>{new Date(a.at).toLocaleDateString(vi ? 'vi' : 'en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>
                    {a.total}
                    {a.domain ? ` (${a.domain})` : ''}
                  </td>
                  <td className={a.score >= PASS_SCORE ? 'pass' : 'fail'}>{a.score}</td>
                  {DOMAIN_IDS.map((d) => {
                    const s = a.domains.find((x) => x.domain === d);
                    return <td key={d}>{s ? `${Math.round((s.correct / s.total) * 100)}%` : '–'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <button className="link" onClick={() => window.confirm(vi ? 'Xóa mọi lần thi đã lưu trên trình duyệt này?' : 'Forget all exam attempts saved in this browser?') && clearHistory()}>
            {vi ? 'Xóa lịch sử' : 'Clear history'}
          </button>
        </section>
      )}
      <PageGuide id="exam" locale={vi ? 'vi' : 'en'} />
    </div>
  );
}

function Running() {
  const vi = useVi();
  const { exam, answers, flagged, current, startedAt, choose, toggleFlag, goTo, finish, leave, labs, saveLab } = useExam();
  const steps = useLabSteps(exam?.items.length??0,current,goTo,{logs:labs,save:saveLab});
  const [now, setNow] = useState(() => Date.now());
  const left = exam ? exam.seconds - (now - startedAt) / 1000 : 0;

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) finish();
  }, [left, finish]);

  if (!exam) return null;
  const item = exam.items[current]!;
  const q = localizeExamQuestion(item.question, vi ? 'vi' : 'en');
  const chosen = answers[current] ?? [];
  const multi = item.answer.length > 1;
  const answered = exam.items.filter((_, i) => (answers[i]?.length ?? 0) > 0).length;
  const last = current === exam.items.length - 1;

  const blank = exam.items.length - answered;
  function jumpTo(test: (i: number) => boolean) {
    if (!exam) return;
    for (let step = 1; step <= exam.items.length; step++) {
      const i = (current + step) % exam.items.length;
      if (test(i)) { goTo(i); return; }
    }
  }
  const submit = () => {
    const msg = vi
      ? blank ? `Còn ${blank} câu chưa trả lời và sẽ bị tính sai. Nộp bài?` : 'Nộp bài và xem điểm?'
      : blank ? `${blank} question${blank === 1 ? ' is' : 's are'} unanswered and will be marked wrong. Finish the exam?` : 'Finish the exam and see your score?';
    if (window.confirm(msg)) finish();
  };

  return (
    <div className="exam-run">
      <div className="exam-bar">
        <b>CCNA</b>
        <span>
          {vi ? 'Câu' : 'Question'} <strong>{current + 1}</strong> {vi ? '/' : 'of'} {exam.items.length}
        </span>
        <span className="muted">{vi ? `Đã trả lời ${answered}` : `${answered} answered`}</span>
        <span className={`timer ${left < 300 ? 'low' : ''}`} role="timer" aria-label={vi ? 'Thời gian còn lại' : 'Time left'}>
          {clock(left)}
        </span>
        <LanguageSwitch compact />
        <button onClick={submit}>{vi ? 'Nộp bài' : 'Finish exam'}</button>
        <button className="link" onClick={() => window.confirm(vi ? 'Bỏ bài thi này? Bài sẽ không được chấm điểm.' : 'Abandon this exam? It will not be scored.') && leave()}>
          {vi ? 'Bỏ bài' : 'Abandon'}
        </button>
      </div>

      <progress className="assessment-progress" max={exam.items.length} value={answered}/>
      {steps.toolbar}
      {steps.desk ?? <div className="exam-body">
        <article className="question-card">
          <div className="item-domain"><Glyph name="list" size={17}/> {vi ? DOMAINS_VI[item.question.domain] : DOMAINS[item.question.domain]} · {multi ? vi?'Nhiều đáp án':'Multiple answers' : vi?'Một đáp án':'Single answer'}</div>
          <p className="prompt">{q.prompt}</p>
          {item.question.exhibit && <pre className="exhibit">{item.question.exhibit}</pre>}
          {multi && <p className="muted small">{vi ? 'Chọn' : 'Choose'} {item.answer.length}.</p>}
          <div className="options" role={multi ? 'group' : 'radiogroup'} aria-label={vi ? 'Đáp án' : 'Answers'}>
            {item.options.map((opt, o) => (
              <label key={o} className={chosen.includes(o) ? 'on' : ''}>
                <input type={multi ? 'checkbox' : 'radio'} name={`exam-q${current}`} checked={chosen.includes(o)} onChange={() => choose(current, o)} />
                <span>{q.option(opt)}</span>
              </label>
            ))}
          </div>
          <div className="question-nav">
            <button onClick={() => goTo(current - 1)} disabled={current === 0}>
              {vi ? 'Câu trước' : 'Previous'}
            </button>
            <button aria-pressed={flagged.has(current)} className={flagged.has(current) ? 'flag on' : 'flag'} onClick={() => toggleFlag(current)}>
              {flagged.has(current) ? (vi ? 'Đã đánh dấu' : 'Flagged') : vi ? 'Đánh dấu xem lại' : 'Flag for review'}
            </button>
            {last ? (
              <button className="primary" onClick={submit}>
                {vi ? 'Nộp bài' : 'Finish exam'}
              </button>
            ) : (
              <button className="primary" onClick={steps.advance}>
                {vi ? 'Câu sau' : 'Next'}
              </button>
            )}
          </div>
        </article>

        <aside className="exam-navigator">
          <div className="exam-remaining">
            <strong>{vi?'Phiếu trả lời':'Answer sheet'}</strong>
            <b>{answered} / {exam.items.length}</b>
            <button disabled={!blank} onClick={()=>jumpTo(i=>!answers[i]?.length)}>
              {vi?'Chưa trả lời':'Unanswered'} <b>{blank}</b>
            </button>
            <button disabled={!flagged.size} onClick={()=>jumpTo(i=>flagged.has(i))}>
              <Glyph name="bookmark" size={14}/>{vi?'Đã đánh dấu':'Flagged'} <b>{flagged.size}</b>
            </button>
          </div>
        <nav className="question-grid" aria-label={vi ? 'Danh sách câu hỏi' : 'Questions'}>
          {exam.items.map((_, i) => (
            <button
              key={exam.items[i]!.question.id}
              className={[i === current ? 'current' : '', (answers[i]?.length ?? 0) > 0 ? 'answered' : '', flagged.has(i) ? 'flagged' : ''].join(' ')}
              aria-current={i === current}
              onClick={() => goTo(i)}
            >
              {i + 1}
            </button>
          ))}
        </nav>
        </aside>
      </div>}
    </div>
  );
}

function Results() {
  const vi = useVi();
  const { exam, answers, result, startedAt, finishedAt, start, leave, labs } = useExam();
  const [all, setAll] = useState(false);
  if (!exam || !result) return null;
  const practise = labsToPractise(exam, result.missed);
  const shown = all ? exam.items.map((_, i) => i) : result.missed;
  const took = Math.min(exam.seconds, ((finishedAt ?? startedAt) - startedAt) / 1000);

  return (
    <div className="exam-results">
      <div className={`score-card ${result.passed ? 'pass' : 'fail'}`} role="status">
        <div className="score">
          <strong>{result.score}</strong> / 1000
        </div>
        <div>
          <div className="verdict">{result.passed ? (vi ? 'Đạt' : 'Pass') : vi ? 'Chưa đạt' : 'Not yet'}</div>
          <div className="muted small">
            {vi
              ? `Đúng ${result.correct}/${result.total} câu trong ${clock(took)}. Điểm đạt khi luyện tập là ${PASS_SCORE}; Cisco không công bố điểm đạt thật.`
              : `${result.correct} of ${result.total} correct in ${clock(took)}. The practice pass mark is ${PASS_SCORE}; Cisco does not publish the real one.`}
          </div>
        </div>
        <div className="actions">
          <LanguageSwitch compact />
          <button onClick={() => start({ questions: exam.items.length, domain: exam.domain, seed: exam.seed })}>{vi ? 'Làm lại đề này' : 'Retake these questions'}</button>
          <button className="primary" onClick={leave}>
            {vi ? 'Đề mới' : 'New exam'}
          </button>
        </div>
      </div>

      <section>
        <h3>{vi?'Lab CLI · tính riêng ngoài điểm lý thuyết':'CLI labs · separate from theory score'}</h3>
        {schedule(exam.items.length).map(({task})=>{
          const marks=labs[task.id]?.length ? assess(task,labs[task.id]!) : undefined;
          return <p key={task.id}>{task.title} · {marks ? marks.filter(Boolean).length+'/'+marks.length : vi?'Chưa làm':'Not attempted'}</p>;
        })}
      </section>
      <section>
        <h3>{vi ? 'Theo chủ đề' : 'By domain'}</h3>
        <table className="domain-scores">
          <tbody>
            {result.domains.map((d) => {
              const pct = Math.round((d.correct / d.total) * 100);
              return (
                <tr key={d.domain}>
                  <th>
                    {d.domain} {vi ? DOMAINS_VI[d.domain] : d.name}
                  </th>
                  <td>
                    {d.correct}/{d.total}
                  </td>
                  <td className="pct">{pct}%</td>
                  <td className="bar-cell">
                    <Bar value={d.correct} total={d.total} pass={pct * 10 >= PASS_SCORE} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {practise.length > 0 && (
        <section className="practise">
          <h3>{vi ? 'Lab nên thực hành' : 'Labs to practise'}</h3>
          <ul>
            {practise.slice(0, 6).map((p) => (
              <li key={p.lab}>
                <a href={`#/labs/${p.lab}`}>{labName(p.lab, vi)}</a>{' '}
                <span className="muted small">
                  {vi ? `${p.missed} câu sai` : `${p.missed} missed question${p.missed === 1 ? '' : 's'}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="review">
        <div className="review-head">
          <h3>{vi
              ? all ? 'Tất cả câu hỏi' : result.missed.length ? 'Các câu làm sai' : 'Không sai câu nào'
              : all ? 'All questions' : result.missed.length ? 'Questions you missed' : 'No questions missed'}</h3>
          <label className="small">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {vi ? 'Hiện tất cả câu hỏi' : 'Show all questions'}
          </label>
        </div>
        <ol>
          {shown.map((i) => {
            const item = exam.items[i]!;
            const q = localizeExamQuestion(item.question, vi ? 'vi' : 'en');
            const options = item.options.map(q.option);
            const mine = answers[i] ?? [];
            const right = !result.missed.includes(i);
            return (
              <li key={i} value={i + 1} className={`review-item ${right ? 'right' : 'wrong'}`}>
                <p className="prompt">{q.prompt}</p>
                {item.question.exhibit && <pre className="exhibit">{item.question.exhibit}</pre>}
                <ul className="review-options">
                  {options.map((opt, o) => (
                    <li key={o} className={[item.answer.includes(o) ? 'correct' : '', mine.includes(o) ? 'chosen' : ''].join(' ')}>
                      {opt}
                      {mine.includes(o) && <span className="muted small"> {vi ? '(bạn chọn)' : '(your answer)'}</span>}
                    </li>
                  ))}
                </ul>
                {mine.length === 0 && <p className="muted small">{vi ? 'Chưa trả lời.' : 'Not answered.'}</p>}
                <p className="explain">{q.explain}</p>
                <p className="small">
                  <span className="tag">{item.question.objective}</span> <LabLinks labs={item.question.labs ?? []} />{' '}
                  <AskNori
                    testId={`exam-review-ai-${i}`}
                    action="explain"
                    label={['Nhờ Nori giải thích', 'Explain with Nori']}
                    scene={() =>
                      questionScene({
                        source: 'exam-review',
                        questionId: item.question.id ?? `exam-q-${i + 1}`,
                        type: item.answer.length > 1 ? 'multi-choice' : 'single-choice',
                        domainTag: item.question.domain,
                        stem: q.prompt,
                        cliExhibit: item.question.exhibit,
                        choices: lettered(options),
                        userSelectionSummary: pickedOptions(options, mine),
                        isChecked: true,
                        isCorrect: right,
                        correctAnswerSummary: pickedOptions(options, item.answer),
                        officialExplanation: q.explain,
                      })
                    }
                  />
                </p>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}

/** The practice exam: pick a length, answer against the clock, then review the score by domain. */
export function ExamView() {
  const { exam, result } = useExam();
  return <div className="exam-page">{!exam ? <Setup /> : result ? <Results /> : <Running />}</div>;
}
