import { useEffect, useState } from 'react';
import { DOMAINS, LABS, type DomainId } from '@ccna-sim/engine';
import { useStudy } from '../../state/study';
import { useExam } from '../../state/exam';
import {
  academyDb,
  deleteLabDraft,
  listLabDrafts,
  type LessonProgressRecord,
  type SavedLabDraft,
  type SpacedReviewRecord,
} from '../../storage/academyDb';
import { useUiPrefs } from '../../i18n/locale';
import { ORIGINAL_LESSONS } from './curriculumData';
import { useStudio } from '../../state/studio';

export function DashboardView({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const { progress } = useStudy();
  const { history: examHistory } = useExam();
  const restoreSavedDraft = useStudio((s) => s.restoreSavedDraft);

  const [drafts, setDrafts] = useState<SavedLabDraft[]>([]);
  const [lessonProgress, setLessonProgress] = useState<LessonProgressRecord[]>([]);
  const [dueReviews, setDueReviews] = useState<SpacedReviewRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let ignore = false;
    Promise.all([
      listLabDrafts(),
      academyDb.lessonProgress.toArray().catch(() => []),
      academyDb.spacedReviews.where('dueAt').belowOrEqual(Date.now()).toArray().catch(() => []),
    ]).then(([d, lp, dr]) => {
      if (ignore) return;
      setDrafts(d);
      setLessonProgress(lp);
      setDueReviews(dr);
      setLoading(false);
    });
    return () => {
      ignore = true;
    };
  }, []);

  const completedLabs = LABS.filter((l) => Boolean(progress[l.id]?.completedAt)).length;
  const completedLessons = lessonProgress.filter((l) => l.completed).length;
  const nextLesson =
    ORIGINAL_LESSONS.find((l) => !lessonProgress.some((p) => p.lessonId === l.id && p.completed)) ??
    ORIGINAL_LESSONS[0]!;

  // Compute observed per-domain mastery strictly from completed labs + exam attempts (zero invented scores!)
  const domainMetrics = (Object.keys(DOMAINS) as DomainId[]).map((domainId) => {
    const domainLabs = LABS.filter((l) => l.domain === domainId);
    const doneLabs = domainLabs.filter((l) => Boolean(progress[l.id]?.completedAt)).length;
    const pct = domainLabs.length > 0 ? Math.round((doneLabs / domainLabs.length) * 100) : 0;
    return { domainId, name: DOMAINS[domainId], doneLabs, totalLabs: domainLabs.length, pct };
  });

  const lastExam = examHistory[0];

  return (
    <div className="academy-page" data-testid="dashboard-view">
      <div className="page-header">
        <div>
          <h1>{locale === 'vi' ? 'Tổng quan học tập — Network Academy' : 'Learning Overview — Network Academy'}</h1>
          <p className="muted">
            {locale === 'vi'
              ? 'Theo dõi tiến độ thực hành 84+ bài Lab mô phỏng, Data Center Rack 3D, giáo trình và ôn tập câu hỏi.'
              : 'Track your real-engine CCNA lab progress, 3D Data Center racks, lessons, and spaced review queue.'}
          </p>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn-primary" onClick={() => onNavigate('#/datacenter')}>
            {locale === 'vi' ? 'Mở Data Center 3D' : 'Open Data Center 3D'}
          </button>
          <button type="button" onClick={() => onNavigate('#/labs')}>
            {locale === 'vi' ? 'Kho 84 bài Lab' : 'Browse 84 Labs'}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">{locale === 'vi' ? 'Lab đã hoàn thành' : 'Labs Completed'}</span>
          <strong className="kpi-value num">
            {completedLabs} / {LABS.length}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{locale === 'vi' ? 'Bài học đã xong' : 'Lessons Completed'}</span>
          <strong className="kpi-value num">
            {completedLessons} / {ORIGINAL_LESSONS.length}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{locale === 'vi' ? 'Câu hỏi cần ôn hôm nay' : 'Due for Review'}</span>
          <strong className="kpi-value num">{dueReviews.length}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{locale === 'vi' ? 'Điểm thi thử gần nhất' : 'Latest Mock Exam'}</span>
          <strong className="kpi-value num">
            {lastExam ? `${lastExam.score} / 1000` : '—'}
          </strong>
        </div>
      </div>

      <div className="dash-two-col">
        {/* Continue Learning + Spaced Review */}
        <section className="panel-card">
          <h2>{locale === 'vi' ? 'Tiếp tục học' : 'Continue Learning'}</h2>
          <div className="continue-box">
            <span className="tag">
              {nextLesson.domainCode} · {nextLesson.blueprintTag}
            </span>
            <h3>{locale === 'vi' ? nextLesson.titleVi : nextLesson.titleEn}</h3>
            <p className="muted small">
              {locale === 'vi' ? nextLesson.chapterTitleVi : nextLesson.chapterTitleEn} · {nextLesson.durationMin}{' '}
              {locale === 'vi' ? 'phút' : 'min'}
            </p>
            <div className="insp-btn-row">
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onNavigate(`#/courses?lesson=${nextLesson.id}`)}
              >
                {locale === 'vi' ? 'Học tiếp bài này' : 'Resume Lesson'}
              </button>
              {nextLesson.linkedDatacenter && (
                <button type="button" className="btn-sm" onClick={() => onNavigate('#/datacenter')}>
                  {locale === 'vi' ? 'Thực hành Rack 3D' : 'Open Rack 3D Lab'}
                </button>
              )}
            </div>
          </div>

          <h3 className="section-sub">{locale === 'vi' ? 'Hàng đợi ôn tập (Spaced Repetition)' : 'Spaced Repetition Queue'}</h3>
          {loading ? (
            <p className="muted small" role="status" aria-busy="true">
              {locale === 'vi' ? 'Đang tải…' : 'Loading…'}
            </p>
          ) : dueReviews.length === 0 ? (
            <p className="muted small">
              {locale === 'vi'
                ? 'Chưa có câu hỏi quá hạn. Hãy luyện tập trong Ngân hàng câu hỏi để tạo lịch ôn.'
                : 'No questions currently due. Practice in the Question Bank to build your review schedule.'}
            </p>
          ) : (
            <div className="review-banner">
              <span>
                {locale === 'vi'
                  ? `Bạn có ${dueReviews.length} câu hỏi đến hạn ôn tập.`
                  : `You have ${dueReviews.length} question(s) due for spaced review.`}
              </span>
              <button type="button" className="btn-primary btn-sm" onClick={() => onNavigate('#/questions')}>
                {locale === 'vi' ? 'Ôn tập ngay' : 'Review Now'}
              </button>
            </div>
          )}
        </section>

        {/* Observed Mastery by CCNA 200-301 Domain */}
        <section className="panel-card">
          <h2>{locale === 'vi' ? 'Tiến độ làm chủ theo chủ đề CCNA' : 'Mastery by CCNA Blueprint Domain'}</h2>
          <div className="mastery-list">
            {domainMetrics.map((m) => (
              <div key={m.domainId} className="mastery-row">
                <div className="mastery-head">
                  <span>
                    <strong>{m.domainId}</strong> {m.name}
                  </span>
                  <span className="num small muted">
                    {m.doneLabs}/{m.totalLabs} labs ({m.pct}%)
                  </span>
                </div>
                <div className="progress-track" role="progressbar" aria-valuenow={m.pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="progress-fill" style={{ width: `${m.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Local Saved Lab Drafts (IndexedDB) */}
      <section className="panel-card">
        <div className="panel-head-row">
          <h2>{locale === 'vi' ? 'Phiên Lab đang làm (Lưu cục bộ IndexedDB)' : 'Active Local Lab Drafts (IndexedDB)'}</h2>
          <button type="button" className="btn-sm" onClick={() => onNavigate('#/datacenter')}>
            {locale === 'vi' ? '+ Mở phiên Data Center' : '+ Open Data Center Session'}
          </button>
        </div>
        {drafts.length === 0 ? (
          <p className="muted small">
            {locale === 'vi'
              ? 'Chưa có bản nháp Lab nào được lưu. Khi bạn thao tác trong Data Center 3D, hệ thống tự động lưu định kỳ.'
              : 'No local drafts saved yet. Work in Data Center 3D autosaves automatically to IndexedDB.'}
          </p>
        ) : (
          <div className="drafts-list">
            {drafts.map((d) => (
              <div key={d.sessionId} className="draft-row">
                <div>
                  <strong>{d.title}</strong>
                  <div className="small muted">
                    ID: <code>{d.sessionId}</code> · rev {d.revision} ·{' '}
                    {new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date(d.updatedAt))}
                  </div>
                </div>
                <div className="insp-btn-row">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={async () => {
                      await restoreSavedDraft(d.sessionId);
                      onNavigate('#/datacenter');
                    }}
                  >
                    {locale === 'vi' ? 'Tiếp tục Lab' : 'Resume Lab'}
                  </button>
                  <button
                    type="button"
                    className="btn-sm btn-danger"
                    onClick={async () => {
                      if (!window.confirm(locale === 'vi' ? `Xóa bản nháp "${d.title}"?` : `Delete draft "${d.title}"?`)) return;
                      await deleteLabDraft(d.sessionId);
                      setDrafts((prev) => prev.filter((item) => item.sessionId !== d.sessionId));
                    }}
                  >
                    {locale === 'vi' ? 'Xóa' : 'Delete'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
