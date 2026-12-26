import { track, useLearning } from '../../state/learning';
import { useAuth } from '../../state/auth';
import { useEffect, useState } from 'react';
import { academyDb, type LessonProgressRecord } from '../../storage/academyDb';
import { useUiPrefs } from '../../i18n/locale';
import { useAiGateway } from '../../state/aiGateway';
import { BLUEPRINT_VERSIONS, ORIGINAL_LESSONS, type AcademyLesson } from './curriculumData';

export function CoursesView({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const [blueprint, setBlueprint] = useState<string>(BLUEPRINT_VERSIONS[0].id);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(ORIGINAL_LESSONS[0]!.id);
  const uid = useAuth(s => s.user?.id);
  const marks = useLearning(s => s.marks);
  const [localProgress, setProgressMap] = useState<Record<string, LessonProgressRecord>>({});
  const progressMap = { ...localProgress };
  for (const mark of Object.values(marks)) {
    if (mark.kind === 'lesson') progressMap[mark.resource] = { bookmarked: !!mark.bookmarked, quizScore: mark.quizScore ?? undefined, lessonId: mark.resource, completed: mark.completed, updatedAt: Date.parse(mark.updatedAtUtc) };
  }
  const [chosenQuizOption, setChosenQuizOption] = useState<string>('');
  const [quizChecked, setQuizChecked] = useState(false);

  useEffect(() => {
    let ignore = false;
    setProgressMap({});
    if (uid) return;
    academyDb.lessonProgress
      .toArray()
      .then((rows) => {
        if (ignore) return;
        setProgressMap(Object.fromEntries(rows.map((r) => [r.lessonId, r])));
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [uid]);

  const filtered = ORIGINAL_LESSONS.filter((l) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      l.titleVi.toLowerCase().includes(q) ||
      l.titleEn.toLowerCase().includes(q) ||
      l.chapterTitleVi.toLowerCase().includes(q) ||
      l.blueprintTag.toLowerCase().includes(q)
    );
  });

  const lesson: AcademyLesson =
    filtered.find((l) => l.id === selectedId) ?? filtered[0] ?? ORIGINAL_LESSONS[0]!;
  const rec = progressMap[lesson.id];

  useEffect(() => {
    useAiGateway.getState().setActiveLesson({
      lessonId: lesson.id,
      title: locale === 'vi' ? lesson.titleVi : lesson.titleEn,
      domainTag: lesson.domainCode,
      summary: lesson.sections.map((s) => (locale === 'vi' ? s.bodyVi : s.bodyEn)).join(' ').slice(0, 600),
      objectives: lesson.sections.map((s) => (locale === 'vi' ? s.headingVi : s.headingEn)),
      cliExamples: lesson.sections.map((s) => s.cliSnippet).filter((x): x is string => Boolean(x)),
    });
  }, [lesson, locale]);

  const updateProgress = async (patch: Partial<LessonProgressRecord>) => {
    const next: LessonProgressRecord = {
      lessonId: lesson.id,
      completed: rec?.completed ?? false,
      bookmarked: rec?.bookmarked ?? false,
      quizScore: rec?.quizScore,
      updatedAt: Date.now(),
      ...patch,
    };
    if (uid) track('lesson', lesson.id, next.completed, 1, { bookmarked: next.bookmarked, quizScore: next.quizScore });
    if (!uid) await academyDb.lessonProgress.put(next).catch(() => {});
    setProgressMap((prev) => ({ ...prev, [lesson.id]: next }));
  };

  return (
    <div className="academy-page" data-testid="courses-view">
      <div className="page-header">
        <div>
          <h2>{locale === 'vi' ? 'Giáo trình CCNA' : 'Learning Center'}</h2>
          <p className="muted">
            {locale === 'vi' ? 'Bài giảng gắn trực tiếp phòng Lab thực hành.' : 'Structured modules linked to live network labs.'}
          </p>
        </div>
        <label className="inline-select">
          Blueprint
          <select value={blueprint} onChange={(e) => setBlueprint(e.target.value)}>
            {BLUEPRINT_VERSIONS.map((bv) => (
              <option key={bv.id} value={bv.id}>
                {bv.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="courses-layout">
        {/* Left Chapter / Lesson Outline */}
        <aside className="panel-card courses-outline" aria-label="Course Outline">
          <div className="insp-search">
            <label htmlFor="lesson-search" className="sr-only">
              Search lessons
            </label>
            <input
              id="lesson-search"
              type="search"
              placeholder={locale === 'vi' ? 'Tìm bài học, chủ đề…' : 'Search lessons, blueprint…'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {filtered.length === 0 ? (
            <p className="muted small">
              {locale === 'vi' ? `Không tìm thấy bài học khớp "${query}".` : `No lessons match "${query}".`}
            </p>
          ) : (
            <ul className="outline-list">
              {filtered.map((item) => {
                const p = progressMap[item.id];
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`outline-btn${item.id === lesson.id ? ' active' : ''}`}
                      onClick={() => {
                        setSelectedId(item.id);
                        setChosenQuizOption('');
                        setQuizChecked(false);
                      }}
                    >
                      <span className="outline-top">
                        <span className="tag">{item.domainCode}</span>
                        {p?.completed && <span className="ok-text">✓</span>}
                        {p?.bookmarked && <span aria-label="Bookmarked">★</span>}
                      </span>
                      <strong>{locale === 'vi' ? item.titleVi : item.titleEn}</strong>
                      <small className="muted">{item.durationMin} min</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Main Lesson Reader */}
        <article className="panel-card lesson-reader">
          <div className="lesson-meta-bar">
            <span className="tag">
              {blueprint} · {lesson.blueprintTag}
            </span>
            <span className="tag">{lesson.rightsStatus}</span>
            <div className="insp-btn-row">
              <button
                type="button"
                className="btn-ai-context"
                data-testid="lesson-ai-ask-btn"
                onClick={() =>
                  useAiGateway.getState().triggerContextAsk(
                    {
                      kind: 'lesson',
                      lesson: {
                        lessonId: lesson.id,
                        title: locale === 'vi' ? lesson.titleVi : lesson.titleEn,
                        domainTag: lesson.domainCode,
                        summary: lesson.sections.map((s) => (locale === 'vi' ? s.bodyVi : s.bodyEn)).join(' ').slice(0, 600),
                        objectives: lesson.sections.map((s) => (locale === 'vi' ? s.headingVi : s.headingEn)),
                        cliExamples: lesson.sections.map((s) => s.cliSnippet).filter((x): x is string => Boolean(x)),
                      },
                    },
                    'explain-lesson',
                  )
                }
              >
                <img src="./nori.svg" width="24" height="24" alt="" />
                {locale === 'vi' ? 'Hỏi AI về bài học' : 'Ask AI'}
              </button>
              <button
                type="button"
                className="btn-sm"
                aria-pressed={Boolean(rec?.bookmarked)}
                onClick={() => void updateProgress({ bookmarked: !rec?.bookmarked })}
              >
                {rec?.bookmarked
                  ? locale === 'vi'
                    ? '★ Đã đánh dấu'
                    : '★ Bookmarked'
                  : locale === 'vi'
                    ? '☆ Đánh dấu'
                    : '☆ Bookmark'}
              </button>
              <button
                type="button"
                className={rec?.completed ? 'btn-success btn-sm' : 'btn-primary btn-sm'}
                onClick={() => void updateProgress({ completed: !rec?.completed })}
              >
                {rec?.completed
                  ? locale === 'vi'
                    ? '✓ Đã hoàn thành'
                    : '✓ Completed'
                  : locale === 'vi'
                    ? 'Đánh dấu đã học xong'
                    : 'Mark Complete'}
              </button>
            </div>
          </div>

          <h2>{locale === 'vi' ? lesson.titleVi : lesson.titleEn}</h2>
          <p className="muted small">{locale === 'vi' ? lesson.chapterTitleVi : lesson.chapterTitleEn}</p>

          {lesson.sections.map((sec, idx) => (
            <section key={idx} className="lesson-section">
              <h3>{locale === 'vi' ? sec.headingVi : sec.headingEn}</h3>
              <p>{locale === 'vi' ? sec.bodyVi : sec.bodyEn}</p>
              {sec.cliSnippet && (
                <pre className="cli-code-block" translate="no">
                  <code>{sec.cliSnippet}</code>
                </pre>
              )}
            </section>
          ))}

          {/* Linked Hands-on Lab CTA */}
          <div className="lesson-lab-cta">
            <strong>{locale === 'vi' ? 'Thực hành trực tiếp trên Engine thật' : 'Practice on Live Simulation Engine'}</strong>
            <div className="insp-btn-row">
              {lesson.linkedLabId && (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => onNavigate(`#/labs/${lesson.linkedLabId}`)}
                >
                  {locale === 'vi' ? `Mở Lab: ${lesson.linkedLabId}` : `Launch Lab: ${lesson.linkedLabId}`}
                </button>
              )}
              {lesson.linkedDatacenter && (
                <button type="button" className="btn-sm" onClick={() => onNavigate('#/datacenter')}>
                  {locale === 'vi' ? 'Mở tủ rack 3D trong trung tâm dữ liệu' : 'Open Data Center 3D'}
                </button>
              )}
            </div>
          </div>

          {/* Embedded End-of-Lesson Quick Quiz */}
          <div className="lesson-quiz">
            <h3>{locale === 'vi' ? 'Kiểm tra nhanh cuối bài' : 'End-of-Lesson Check'}</h3>
            <p>{locale === 'vi' ? lesson.checkQuiz.questionVi : lesson.checkQuiz.questionEn}</p>
            <div className="quiz-options" role="radiogroup">
              {lesson.checkQuiz.options.map((opt) => (
                <label key={opt.id} className="quiz-opt-row">
                  <input
                    type="radio"
                    name={`lesson-q-${lesson.id}`}
                    checked={chosenQuizOption === opt.id}
                    onChange={() => {
                      setChosenQuizOption(opt.id);
                      setQuizChecked(false);
                    }}
                  />
                  <span>{locale === 'vi' ? opt.textVi : opt.textEn}</span>
                </label>
              ))}
            </div>
            <div className="insp-btn-row">
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={!chosenQuizOption}
                onClick={() => {
                  setQuizChecked(true);
                  const correct = chosenQuizOption === lesson.checkQuiz.correctId;
                  void updateProgress({ quizScore: correct ? 100 : 0, completed: correct ? true : rec?.completed });
                }}
              >
                {locale === 'vi' ? 'Kiểm tra đáp án' : 'Check Answer'}
              </button>
              <button
                type="button"
                className="btn-ai-context"
                onClick={() =>
                  useAiGateway.getState().triggerContextAsk(
                    {
                      kind: 'question',
                      question: {
                        source: 'question-bank',
                        questionId: `lesson-quiz-${lesson.id}`,
                        type: 'single-choice',
                        domainTag: lesson.domainCode,
                        stem: locale === 'vi' ? lesson.checkQuiz.questionVi : lesson.checkQuiz.questionEn,
                        choices: lesson.checkQuiz.options.map((o) => ({
                          id: o.id,
                          text: locale === 'vi' ? o.textVi : o.textEn,
                        })),
                        userSelectionSummary: chosenQuizOption || undefined,
                        isChecked: quizChecked,
                        isCorrect: quizChecked ? chosenQuizOption === lesson.checkQuiz.correctId : undefined,
                        correctAnswerSummary: quizChecked ? lesson.checkQuiz.correctId.toUpperCase() : undefined,
                        officialExplanation: quizChecked
                          ? locale === 'vi'
                            ? lesson.checkQuiz.explainVi
                            : lesson.checkQuiz.explainEn
                          : undefined,
                      },
                    },
                    'explain-question',
                  )
                }
              >
                <img src="./nori.svg" width="24" height="24" alt="" />
                {locale === 'vi' ? 'Giải thích bằng AI' : 'AI Explain'}
              </button>
            </div>

            {quizChecked && (
              <div
                className={`quiz-feedback ${chosenQuizOption === lesson.checkQuiz.correctId ? 'pass' : 'fail'}`}
                role="status"
              >
                <strong>
                  {chosenQuizOption === lesson.checkQuiz.correctId
                    ? locale === 'vi'
                      ? 'Chính xác!'
                      : 'Correct!'
                    : locale === 'vi'
                      ? 'Chưa chính xác.'
                      : 'Not quite.'}
                </strong>{' '}
                {locale === 'vi' ? lesson.checkQuiz.explainVi : lesson.checkQuiz.explainEn}
              </div>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}
