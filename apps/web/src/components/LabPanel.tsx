import { getLabVi } from '../features/academy/ccnaLabsVi';
import briefingsVi from '../features/academy/briefingsVi.json';
import { pathLabs } from '../features/academy/pathLabs';
import { LABS, PROBE_CHECKS, type ObjectiveResult } from '@ccna-sim/engine';
import { useStudy } from '../state/study';
import { useAiGateway } from '../state/aiGateway';
import { useUiPrefs } from '../i18n/locale';
import { Difficulty } from './LabCatalog';
import { Inline, RichText } from './RichText';
import { Popover } from './FilterMenu';
import { Glyph } from './Glyph';
import { useEffect, useRef, useState } from 'react';

const ICON: Record<ObjectiveResult['status'], string> = { pass: '✓', fail: '✗', untested: '○' };

// Translate simulator feedback for the sheet only. Keep terminal output verbatim.
function localDetail(text: string) {
  return text
    .replace(/^(.+) does not exist on (.+)$/, '$2 chưa có $1')
    .replace(/^(.+) still exists on (.+)$/, '$2 vẫn còn $1')
    .replace(/^(.+) does not exist( yet)?$/, 'Chưa có $1')
    .replace(/^The hostname is (.+)$/, 'Tên thiết bị hiện tại là $1')
    .replace(/^(.+) must be administratively down$/, 'Cần tắt $1')
    .replace(/^(.+) is administratively down$/, '$1 đang bị tắt')
    .replace(/^(.+) is enabled but its line protocol is down$/, '$1 đã bật nhưng liên kết chưa hoạt động')
    .replace(/^(.+) has no IP address$/, '$1 chưa có địa chỉ IP')
    .replace(/^(.+) has no default gateway$/, '$1 chưa có gateway mặc định')
    .replace(/^(.+) has mask (.+)$/, '$1 có mặt nạ mạng $2')
    .replace(/^(.+) is named (.+)$/, '$1 hiện có tên $2')
    .replace(/^(.+) is in VLAN (.+)$/, '$1 đang thuộc VLAN $2')
    .replace(/^(.+) is an? (.+) port$/, '$1 đang là cổng $2')
    .replace(/^The native VLAN on (.+) is (.+)$/, 'Native VLAN của $1 là $2')
    .replace(/^(.+) allows VLANs (.+)$/, '$1 cho phép VLAN $2')
    .replace(/^IP routing is off on (.+)$/, '$1 chưa bật định tuyến IP')
    .replace(/^No static route for (.+) is configured$/, 'Chưa có tuyến tĩnh đến $1')
    .replace(/^The route for (.+) points somewhere else$/, 'Tuyến đến $1 đang trỏ sai hướng');
}

const SHOWS = /`(?:do )?sh(?:ow)? /i;

/** Said once beside a step that asks for `show`: the prompt it runs at, and what to do while configuring. */
function PromptNote() {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <p className="prompt-note" data-testid="prompt-note">
      <code>show</code> {vi ? 'chạy ở dấu nhắc' : 'runs at the'} <code>#</code>
      {vi ? '. Đang ở ' : ' prompt. In '}
      <code>(config)#</code>
      {vi ? ' thì gõ ' : ', type '}
      <code>end</code>
      {vi ? ' trước, hoặc dùng ' : ' first, or use '}
      <code>do show</code>.
    </p>
  );
}

function Objective({ result, index, shown }: { result: ObjectiveResult; index: number; /** Only one step is on the sheet at a time. */ shown: boolean }) {
  const { hints, revealHint, answer, run } = useStudy();
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const { objective, status } = result;
  const detail = vi && result.detail ? localDetail(result.detail) : result.detail;
  const { check } = objective;
  const isProbe = PROBE_CHECKS.includes(check.type);

  if (check.type === 'quiz') {
    const chosen = run?.answers.get(index);
    return (
      <li className={`objective quiz ${status}`} hidden={!shown}>
        <span className="mark" aria-label={status}>
          {ICON[status]}
        </span>
        <div>
          <div className="quiz-label">{objective.text}</div>
          <div className="question">
            <Inline text={check.question} />
          </div>
          <div className="options" role="radiogroup">
            {check.options.map((opt, o) => (
              <label key={o} className={chosen === o ? (o === check.answer ? 'right' : 'wrong') : ''}>
                <input type="radio" name={`q${index}`} checked={chosen === o} onChange={() => answer(index, o)} /> <Inline text={opt} />
              </label>
            ))}
          </div>
          {status === 'fail' && <div className="detail">{detail}</div>}
          {status === 'pass' && check.explain && (
            <div className="explain">
              <Inline text={check.explain} />
            </div>
          )}
          <div style={{ marginTop: 4 }}>
            <button
              type="button"
              className="btn-xs"
              aria-label={`Explain quiz question ${index + 1} with AI`}
              onClick={() => {
                const letters = ['a', 'b', 'c', 'd', 'e'];
                useAiGateway.getState().triggerContextAsk(
                  {
                    kind: 'question',
                    question: {
                      source: 'lab-quiz',
                      questionId: `${run?.lab.id ?? 'lab'}-quiz-${index + 1}`,
                      type: 'single-choice',
                      domainTag: run?.lab.domain ?? '1.0',
                      stem: check.question,
                      choices: check.options.map((text, idx) => ({ id: letters[idx] ?? String(idx), text })),
                      userSelectionSummary:
                        chosen !== undefined ? `${(letters[chosen] ?? String(chosen)).toUpperCase()}. ${check.options[chosen]}` : undefined,
                      isChecked: chosen !== undefined,
                      isCorrect: status === 'pass',
                      correctAnswerSummary:
                        status === 'pass'
                          ? `${(letters[check.answer] ?? String(check.answer)).toUpperCase()}. ${check.options[check.answer]}`
                          : undefined,
                      officialExplanation: status === 'pass' ? check.explain : undefined,
                    },
                  },
                  'explain-question',
                );
              }}
            >
              {vi ? 'Giải thích bằng AI' : 'AI Explain'}
            </button>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className={`objective ${status}`} hidden={!shown}>
      <span className="mark" aria-label={status}>
        {ICON[status]}
      </span>
      <div>
        <Inline text={objective.text} />
        {status === 'fail' && detail && <div className="detail">{detail}</div>}
        {status === 'untested' && isProbe && (
          <div className="detail muted">{vi ? 'Chọn “Kiểm tra bài làm” để chạy phép thử.' : 'Tested when you press Check my work.'}</div>
        )}
        {objective.hint &&
          status !== 'pass' &&
          (hints.has(index) ? (
            <div className="hint">
              <Inline text={objective.hint} />
            </div>
          ) : (
            <button className="link" onClick={() => revealHint(index)}>
              {vi ? 'Xem gợi ý' : 'Show hint'}
            </button>
          ))}
      </div>
    </li>
  );
}

/** The lab sheet beside the canvas: briefing, live objectives, hints, check, reset and solution. */
export function LabPanel({ onBack, onOpen, onCollapse }: { onBack: () => void; onOpen: (labId: string) => void; onCollapse?: () => void }) {
  const { run, results, completed, progress, showSolution, check, reset, revealSolution, hints } = useStudy();
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const labId = run?.lab.id;
  /** What the sheet shows: the brief (-1) or one objective. */
  const [step, setStep] = useState(-1);
  const now = useRef({ step, results });
  now.current = { step, results };
  const nextOpen = (from: number, all = now.current.results) => {
    const open = (i: number) => all[i]!.status !== 'pass';
    const after = all.findIndex((_, i) => i > from && open(i));
    return after >= 0 ? after : all.findIndex((_, i) => open(i));
  };
  useEffect(() => {
    // Work begun earlier goes on where it stopped; a new lab opens with its brief.
    const { results: all } = now.current;
    setStep(all.some((r) => r.status === 'pass') ? nextOpen(-1) : -1);
  }, [labId]);
  // A step that has just passed shows its tick for a moment, then makes room for the next one.
  const passedNow = step >= 0 && results[step]?.status === 'pass';
  const seen = useRef({ step, passedNow });
  useEffect(() => {
    const before = seen.current;
    seen.current = { step, passedNow };
    if (!passedNow || before.step !== step || before.passedNow) return;
    const timer = window.setTimeout(() => {
      const next = nextOpen(step);
      if (next >= 0 && now.current.step === step) setStep(next);
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [step, passedNow]);
  if (!run) return null;
  const source = pathLabs[locale].find((l) => l.id === run.lab.id);
  const meta = isVi ? getLabVi(run.lab.id) : undefined;
  const lab = source ?? run.lab;
  const briefing = meta ? (briefingsVi[lab.id as keyof typeof briefingsVi] ?? lab.briefing) : lab.briefing;
  const p = progress[lab.id];
  const passed = results.filter((r) => r.status === 'pass').length;
  const catalog = source ? pathLabs[locale] : LABS;
  const index = catalog.indexOf(lab);
  const next = index < 0 ? undefined : catalog[index + 1];
  // A firewall takes `show` anywhere, so only a lab with a router or a switch needs the note.
  const ios = lab.topology.devices.some((d) => d.kind === 'router' || d.kind === 'switch');
  const shownStep = lab.objectives[step] ?? { text: '', hint: undefined };

  return (
    <div className="lab-sheet">
      <div className="lab-panel-head">
        <button type="button" className="link back work-back" onClick={onBack}>
          ← {source ? (isVi ? 'Lộ trình CCNA' : 'CCNA path') : isVi ? 'Kho Lab' : 'All labs'}
        </button>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Difficulty level={lab.difficulty} />
          <span className="pill-meta num">
            {passed}/{results.length}
          </span>
          {onCollapse && (
            <button
              type="button"
              className="btn-xs"
              data-testid="lab-panel-collapse-btn"
              title={isVi ? 'Thu gọn bảng đề bài' : 'Collapse briefing panel'}
              aria-label={isVi ? 'Thu gọn bảng đề bài' : 'Collapse briefing panel'}
              onClick={onCollapse}
            >
              <Glyph name="collapse" size={15} />
            </button>
          )}
        </div>
      </div>

      <h2>{meta?.titleVi ?? lab.title}</h2>
      <p className="lab-step-now">{step === -1 ? (isVi ? 'Đề bài' : 'Brief') : `${isVi ? 'Bước' : 'Step'} ${step + 1}/${results.length}`}</p>
      <div className="lab-steps" role="tablist" aria-label={isVi ? 'Các bước' : 'Steps'}>
        <button type="button" role="tab" aria-selected={step === -1} data-testid="lab-step-brief" title={isVi ? 'Đề bài' : 'Brief'} onClick={() => setStep(-1)}>
          <span className="sr-only">{isVi ? 'Đề bài' : 'Brief'}</span>
        </button>
        {results.map((r, i) => {
          const text = (source ? lab.objectives[i]! : r.objective).text;
          return (
            <button key={i} type="button" role="tab" aria-selected={step === i} className={r.status === 'pass' ? 'pass' : r.status === 'fail' && p?.checks ? 'fail' : ''} aria-label={`${i + 1}. ${text}`} title={text} onClick={() => setStep(i)}>
            </button>
          );
        })}
      </div>

      <div className="briefing" hidden={step !== -1}>
        <RichText text={briefing} />
        {ios && SHOWS.test(briefing) && <PromptNote />}
      </div>
      <ol className="objectives" hidden={step === -1}>
        {results.map((r, i) => (
          <Objective key={i} result={source ? { ...r, objective: lab.objectives[i]! } : r} index={i} shown={i === step} />
        ))}
      </ol>
      {ios && step >= 0 && (SHOWS.test(shownStep.text) || (hints.has(step) && SHOWS.test(shownStep.hint ?? ''))) && <PromptNote />}
      {(step === -1 || results.length > 1) && (
        <div className="lab-step-nav">
          <button type="button" disabled={step === -1} onClick={() => setStep(step - 1)}>
            ← {isVi ? 'Trước' : 'Back'}
          </button>
          <button type="button" data-testid="lab-step-next" disabled={step >= results.length - 1} onClick={() => setStep(step === -1 ? Math.max(0, nextOpen(-1)) : step + 1)}>
            {step === -1 ? (isVi ? 'Bắt đầu' : 'Begin') : isVi ? 'Tiếp' : 'Next'} →
          </button>
        </div>
      )}

      {lab.addressing && (
        <details className="lab-collapsible">
          <summary>{isVi ? 'Bảng địa chỉ IP' : 'Addressing Table'}</summary>
          <table className="addressing">
            <thead>
              <tr>
                <th>{isVi ? 'Thiết bị' : 'Device'}</th>
                <th>{isVi ? 'Cổng' : 'Interface'}</th>
                <th>{isVi ? 'Địa chỉ' : 'Address'}</th>
                <th>Gateway</th>
              </tr>
            </thead>
            <tbody>
              {lab.addressing.map((row, i) => (
                <tr key={i}>
                  <td>{row.device}</td>
                  <td>{row.interface}</td>
                  <td>
                    {row.address}
                    {row.note && <small> {row.note}</small>}
                  </td>
                  <td>{row.gateway ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {completed && (
        <div className="complete" role="status">
          <strong>{isVi ? 'Hoàn thành bài lab.' : 'Lab complete.'}</strong>
          {lab.debrief && (
            <p>
              <Inline text={lab.debrief} />
            </p>
          )}
          {next && (
            <button onClick={() => onOpen(next.id)}>
              {isVi ? 'Bài tiếp theo' : 'Next lab'} · {isVi ? (getLabVi(next.id)?.titleVi ?? next.title) : next.title} →
            </button>
          )}
        </div>
      )}

      <div className="lab-actions">
        <button
          className="primary"
          onClick={() => {
            check();
            // Shows what is still missing.
            const all = useStudy.getState().results;
            const failed = all.findIndex((r) => r.status === 'fail');
            if (failed >= 0 && all[step]?.status !== 'fail') setStep(failed);
          }}
        >
          {isVi ? 'Kiểm tra bài làm' : 'Check my work'}
        </button>
        <Popover label={isVi ? 'Thao tác khác' : 'More actions'} icon="more" testId="lab-more-btn" iconOnly>
          <button
            type="button"
            data-testid="lab-panel-ai-diagnose"
            onClick={() => {
              const file = useAiGateway.getState().refreshTopologyContextFile();
              useAiGateway.getState().triggerContextAsk({ kind: 'lab', file }, 'diagnose-lab');
            }}
          >
            <img src="./nori.svg" width="24" height="24" alt="" /> {isVi ? 'Nhờ AI phân tích' : 'AI Diagnose'}
          </button>
          <button type="button" onClick={() => useAiGateway.getState().openContextInspector()}>
            {isVi ? 'Dữ liệu gửi AI' : 'Context file'}
          </button>
          {!showSolution && (
            <button type="button" onClick={() => window.confirm(isVi ? 'Xem lời giải mẫu?' : 'Show the model answer?') && revealSolution()}>
              {isVi ? 'Xem lời giải' : 'Show solution'}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.confirm(isVi ? 'Đưa lab về cấu hình ban đầu?' : 'Reset this lab to its starting configuration?') && reset()}
          >
            {isVi ? 'Làm lại từ đầu' : 'Reset lab'}
          </button>
          {p && (
            <p className="muted small">
              {p.completedAt ? `${isVi ? 'Hoàn thành' : 'Completed'} ${new Date(p.completedAt).toLocaleDateString(isVi ? 'vi-VN' : 'en-US')}. ` : ''}
              {isVi ? `Đã kiểm tra ${p.checks} lần · ${p.hintsUsed} gợi ý` : `Checked ${p.checks} time(s), ${p.hintsUsed} hint(s) used.`}
            </p>
          )}
        </Popover>
      </div>
      {showSolution && (
        <div className="solution">
          <h3>{isVi ? 'Lời giải' : 'Solution'}</h3>
          {lab.objectives.map(({ check }, i) =>
            check.type === 'quiz' ? (
              <p key={i}>
                {check.question} · {check.options[check.answer]}
              </p>
            ) : null,
          )}
          {Object.entries(lab.solution).map(([device, commands]) => (
            <div key={device}>
              <div className="solution-device">{device}</div>
              <pre>
                {commands
                  .trim()
                  .split('\n')
                  .map((l) => l.trim())
                  .join('\n')}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
