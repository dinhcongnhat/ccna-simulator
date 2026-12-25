import { useEffect, useState } from 'react';
import {
  apiClient,
  type ServerExamAttemptResponse,
  type ServerExamResultResponse,
} from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';
import { useAiGateway } from '../../state/aiGateway';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { localizeServerQuestion } from './questionI18n';

/**
 * Server-Authoritative Graded Exam mode backed by ASP.NET Core 8 `/api/v1/exams/attempts`.
 * - Answer keys and explanations never leave the server before submission (A14).
 * - Server-controlled expiration timestamp (`expiresAtUtc`) survives page reloads.
 * - Submission is idempotent and scored exclusively server-side.
 */
export function ServerExamPanel() {
  const locale = useUiPrefs((s) => s.locale);
  const [attempt, setAttempt] = useState<ServerExamAttemptResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<ServerExamResultResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remainingSec, setRemainingSec] = useState(0);

  useEffect(() => {
    const running = Boolean(attempt && !result);
    useAiGateway.getState().setRouteAndExamLock('exam', running);
    return () => {
      if (running) useAiGateway.getState().setRouteAndExamLock('exam', false);
    };
  }, [attempt, result]);

  useEffect(() => {
    if (!attempt || result) return;
    const tick = () => {
      const ms = new Date(attempt.expiresAtUtc).getTime() - Date.now();
      setRemainingSec(Math.max(0, Math.ceil(ms / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [attempt, result]);

  const handleStart = async () => {
    setError(null);
    setBusy(true);
    const res = await apiClient.startServerExam({ questionCount: 5, durationMinutes: 15 });
    setBusy(false);
    if (!res.ok) {
      setError(
        res.status === 401
          ? locale === 'vi'
            ? 'Hãy đăng nhập để làm bài kiểm tra này.'
            : 'Sign in to start this exam.'
          : res.message,
      );
      return;
    }
    setAttempt(res.data);
    setAnswers(res.data.savedAnswers ?? {});
    setResult(null);
  };

  const handleChoose = async (questionId: string, choiceId: string) => {
    if (!attempt) return;
    const next = [choiceId];
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    await apiClient.saveExamAnswer(attempt.attemptId, questionId, next);
  };

  const handleSubmit = async () => {
    if (!attempt) return;
    setBusy(true);
    const res = await apiClient.submitServerExam(attempt.attemptId);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setResult(res.data);
  };

  return (
    <section className="panel-card" style={{ marginTop: 24 }} data-testid="server-exam-panel">
      <div className="panel-head-row">
        <div>
          <h3>
            {locale === 'vi'
              ? 'Bài kiểm tra ngắn'
              : 'Short graded exam'}
          </h3>
          <p className="muted small">
            {locale === 'vi'
              ? '5 câu trong 15 phút. Máy chủ tính giờ và chấm điểm sau khi bạn nộp bài.'
              : '5 questions in 15 minutes. The server tracks time and grades your answers on submission.'}
          </p>
        </div>
        {!attempt && (
          <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void handleStart()}>
            {busy ? '…' : locale === 'vi' ? 'Làm bài kiểm tra' : 'Start short exam'}
          </button>
        )}
      </div>

      {error && (
        <div className="dc-alert dc-alert-error" role="alert">
          {error}
        </div>
      )}

      {attempt && !result && (
        <div className="form-stack">
          <div className="panel-head-row">
            <span className="tag">
              {locale === 'vi' ? 'Bài thi' : 'Attempt'} {attempt.attemptId.slice(0, 8)}
            </span>
            <LanguageSwitch compact />
            <strong className="num">
              {Math.floor(remainingSec / 60)}:{String(remainingSec % 60).padStart(2, '0')}
            </strong>
          </div>
          {attempt.questions.map((q, idx) => {
            const local = localizeServerQuestion(q.stem, locale);
            return (
            <div key={q.questionId} className="insp-card">
              <strong>
                {idx + 1}. [{q.domainTag}] {local.stem}
              </strong>
              <div className="quiz-options">
                {q.choices.map((c) => (
                  <label key={c.id} className="quiz-opt-row">
                    <input
                      type="radio"
                      name={`srv-q-${q.questionId}`}
                      checked={(answers[q.questionId] ?? []).includes(c.id)}
                      onChange={() => void handleChoose(q.questionId, c.id)}
                    />
                    <span>
                      <strong>{c.id.toUpperCase()}.</strong> {local.text(c.text)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            );
          })}
          <div className="insp-btn-row">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void handleSubmit()}>
              {locale === 'vi' ? 'Nộp bài' : 'Submit'}
            </button>
            <button type="button" onClick={() => setAttempt(null)}>
              {locale === 'vi' ? 'Đóng' : 'Close'}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className={`quiz-feedback ${result.passed ? 'pass' : 'fail'}`} role="status">
          <strong>
            {locale === 'vi' ? 'Kết quả' : 'Result'}: {result.scaledScore} / 1000 ({result.earnedScore}/{result.maxScore}) ·{' '}
            {result.passed ? (locale === 'vi' ? 'ĐẠT' : 'PASS') : locale === 'vi' ? 'CẦN LUYỆN THÊM' : 'NEEDS PRACTICE'}
          </strong>
          {result.items.length > 0 && attempt && (
            <div className="form-stack" style={{ marginTop: 10 }}>
              {result.items.map((item, idx) => {
                const q = attempt.questions.find((x) => x.questionId === item.questionId);
                const local = localizeServerQuestion(q?.stem ?? '', locale);
                return (
                  <div key={item.questionId} className="insp-card">
                    <div className="panel-head-row">
                      <strong>
                        {idx + 1}. {item.correct ? '✓' : '✗'} {q ? local.stem : item.questionId}
                      </strong>
                      {q && (
                        <button
                          type="button"
                          className="btn-ai-context"
                          onClick={() =>
                            useAiGateway.getState().triggerContextAsk(
                              {
                                kind: 'question',
                                question: {
                                  source: 'exam-review',
                                  questionId: q.questionId,
                                  type: q.type,
                                  domainTag: q.domainTag,
                                  stem: local.stem,
                                  cliExhibit: q.cliExhibit,
                                  choices: q.choices.map((c) => ({ ...c, text: local.text(c.text) })),
                                  userSelectionSummary: item.chosenIds.join(', ') || 'Unanswered',
                                  isChecked: true,
                                  isCorrect: item.correct,
                                  correctAnswerSummary: item.correctChoiceIds.join(', '),
                                  officialExplanation: local.explanation(item.explanation),
                                },
                              },
                              'explain-question',
                            )
                          }
                        >
                          <img src="./nori.svg" width="24" height="24" alt="" /> {locale === 'vi' ? 'Giải thích AI' : 'AI Explain'}
                        </button>
                      )}
                    </div>
                    <p className="small muted">{local.explanation(item.explanation)}</p>
                  </div>
                );
              })}
            </div>
          )}
          <div className="insp-btn-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn-sm"
              onClick={() => {
                setAttempt(null);
                setResult(null);
              }}
            >
              {locale === 'vi' ? 'Làm đề mới' : 'New exam'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
