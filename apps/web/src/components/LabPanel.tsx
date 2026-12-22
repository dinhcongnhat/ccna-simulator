import { DOMAINS, LABS, PROBE_CHECKS, type ObjectiveResult } from '@ccna-sim/engine';
import { useStudy } from '../state/study';
import { useAiGateway } from '../state/aiGateway';
import { useUiPrefs } from '../i18n/locale';
import { Difficulty } from './LabCatalog';
import { Inline, RichText } from './RichText';

const ICON: Record<ObjectiveResult['status'], string> = { pass: '✓', fail: '✗', untested: '○' };

function Objective({ result, index }: { result: ObjectiveResult; index: number }) {
  const { hints, revealHint, answer, run } = useStudy();
  const { objective, status, detail } = result;
  const { check } = objective;
  const isProbe = PROBE_CHECKS.includes(check.type);

  if (check.type === 'quiz') {
    const chosen = run?.answers.get(index);
    return (
      <li className={`objective quiz ${status}`}>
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
                        status === 'pass' ? `${(letters[check.answer] ?? String(check.answer)).toUpperCase()}. ${check.options[check.answer]}` : undefined,
                      officialExplanation: status === 'pass' ? check.explain : undefined,
                    },
                  },
                  'explain-question',
                );
              }}
            >
              ✨ AI Explain
            </button>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className={`objective ${status}`}>
      <span className="mark" aria-label={status}>
        {ICON[status]}
      </span>
      <div>
        <Inline text={objective.text} />
        {status === 'fail' && detail && <div className="detail">{detail}</div>}
        {status === 'untested' && isProbe && <div className="detail muted">Tested when you press Check my work.</div>}
        {objective.hint && status !== 'pass' && (
          hints.has(index) ? (
            <div className="hint">
              <Inline text={objective.hint} />
            </div>
          ) : (
            <button className="link" onClick={() => revealHint(index)}>
              Show hint
            </button>
          )
        )}
      </div>
    </li>
  );
}

/** The lab sheet beside the canvas: briefing, live objectives, hints, check, reset and solution. */
export function LabPanel({
  onBack,
  onOpen,
  onCollapse,
}: {
  onBack: () => void;
  onOpen: (labId: string) => void;
  onCollapse?: () => void;
}) {
  const { run, results, completed, progress, showSolution, check, reset, revealSolution } = useStudy();
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  if (!run) return null;
  const { lab } = run;
  const p = progress[lab.id];
  const passed = results.filter((r) => r.status === 'pass').length;
  const next = LABS[LABS.findIndex((l) => l.id === lab.id) + 1];

  return (
    <div className="lab-sheet">
      <div className="lab-panel-head">
        <button type="button" className="link back" onClick={onBack}>
          ← {isVi ? 'Kho Lab' : 'All labs'}
        </button>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="pill-meta num">
            {passed}/{results.length}
          </span>
          {onCollapse && (
            <button
              type="button"
              className="btn-xs"
              data-testid="lab-panel-collapse-btn"
              title={isVi ? 'Thu gọn bảng đề bài' : 'Collapse briefing panel'}
              onClick={onCollapse}
            >
              ◀ {isVi ? 'Thu gọn' : 'Hide'}
            </button>
          )}
        </div>
      </div>

      <h2>{lab.title}</h2>
      <div className="lab-meta">
        <span className="tag" title={DOMAINS[lab.domain]}>
          {lab.domain}
        </span>
        {lab.blueprint.slice(0, 2).map((b) => (
          <span key={b} className="tag">
            {b}
          </span>
        ))}
        <Difficulty level={lab.difficulty} />
      </div>

      <details className="lab-collapsible" open>
        <summary>{isVi ? 'Đề bài & Yêu cầu' : 'Briefing'}</summary>
        <div className="briefing">
          <RichText text={lab.briefing} />
        </div>
      </details>

      {lab.addressing && (
        <details className="lab-collapsible">
          <summary>{isVi ? 'Bảng địa chỉ IP (Addressing)' : 'Addressing Table'}</summary>
          <table className="addressing">
            <thead>
              <tr>
                <th>Device</th>
                <th>Interface</th>
                <th>Address</th>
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

      <h3>
        Objectives <span className="muted">
          {passed}/{results.length}
        </span>
      </h3>
      <ol className="objectives">
        {results.map((r, i) => (
          <Objective key={i} result={r} index={i} />
        ))}
      </ol>

      {completed && (
        <div className="complete" role="status">
          <strong>Lab complete.</strong>
          {lab.debrief && (
            <p>
              <Inline text={lab.debrief} />
            </p>
          )}
          {next && <button onClick={() => onOpen(next.id)}>Next lab: {next.title} →</button>}
        </div>
      )}

      <div className="lab-actions">
        <button className="primary" onClick={check}>
          Check my work
        </button>
        <button
          type="button"
          className="btn-ai-context"
          data-testid="lab-panel-ai-diagnose"
          onClick={() => {
            const file = useAiGateway.getState().refreshTopologyContextFile();
            useAiGateway.getState().triggerContextAsk({ kind: 'lab', file }, 'diagnose-lab');
          }}
        >
          <span aria-hidden="true">✨</span>
          {locale === 'vi' ? 'AI Phân tích lỗi' : 'AI Diagnose'}
        </button>
        <button
          type="button"
          className="btn-sm"
          onClick={() => useAiGateway.getState().openContextInspector()}
        >
          {locale === 'vi' ? '📄 Context AI' : '📄 Context File'}
        </button>
        <button onClick={() => window.confirm('Reset this lab to its starting configuration?') && reset()}>Reset lab</button>
        {!showSolution && (
          <button className="link" onClick={() => window.confirm('Show the model answer?') && revealSolution()}>
            Show solution
          </button>
        )}
      </div>
      {p && (
        <p className="muted small">
          {p.completedAt ? `Completed ${new Date(p.completedAt).toLocaleDateString()}. ` : ''}
          Checked {p.checks} {p.checks === 1 ? 'time' : 'times'}, {p.hintsUsed} {p.hintsUsed === 1 ? 'hint' : 'hints'} used.
        </p>
      )}

      {showSolution && (
        <div className="solution">
          <h3>Solution</h3>
          {Object.entries(lab.solution).map(([device, commands]) => (
            <div key={device}>
              <div className="solution-device">{device}</div>
              <pre>{commands.trim().split('\n').map((l) => l.trim()).join('\n')}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
