import { Glyph } from '../../components/Glyph';
import { useEffect, useState } from 'react';
import { DOMAINS, LABS, type DomainId } from '@ccna-sim/engine';
import {
  academyDb,
  deleteLabDraft,
  listLabDrafts,
  type SavedLabDraft,
  type SpacedReviewRecord,
} from '../../storage/academyDb';
import { useStudy } from '../../state/study';
import { useExam } from '../../state/exam';
import { useStudio } from '../../state/studio';
import { useCustomContent } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';

export function DashboardView({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { progress } = useStudy();
  const examHistory = useExam((s) => s.history);
  const restoreSavedDraft = useStudio((s) => s.restoreSavedDraft);
  const { customLabs, hiddenBuiltinLabIds } = useCustomContent();

  const [drafts, setDrafts] = useState<SavedLabDraft[]>([]);
  const [dueReviews, setDueReviews] = useState<SpacedReviewRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let ignore = false;
    Promise.all([
      listLabDrafts(),
      academyDb.spacedReviews.where('dueAt').belowOrEqual(Date.now()).toArray().catch(() => [] as SpacedReviewRecord[]),
    ]).then(([d, dr]) => {
      if (ignore) return;
      setDrafts(d);
      setDueReviews(dr);
      setLoading(false);
    });
    return () => {
      ignore = true;
    };
  }, []);

  const hidden = new Set(hiddenBuiltinLabIds);
  const visibleSystemLabs = [
    ...customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition),
    ...LABS.filter((l) => !hidden.has(l.id)),
  ];
  const personalLabs = customLabs.filter((l) => l.scope === 'personal');
  const completedLabs = visibleSystemLabs.filter((l) => Boolean(progress[l.id]?.completedAt)).length;

  const domainMetrics = (Object.keys(DOMAINS) as DomainId[]).map((domainId) => {
    const domainLabs = visibleSystemLabs.filter((l) => l.domain === domainId);
    const doneLabs = domainLabs.filter((l) => Boolean(progress[l.id]?.completedAt)).length;
    const pct = domainLabs.length > 0 ? Math.round((doneLabs / domainLabs.length) * 100) : 0;
    return { domainId, name: DOMAINS[domainId], doneLabs, totalLabs: domainLabs.length, pct };
  });

  const lastExam = examHistory[0];

  return (
    <div className="academy-page" data-testid="dashboard-view">
      <div className="page-header">
        <div>
          <h1>{isVi ? 'Tổng quan học tập' : 'Learning Overview'}</h1>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn-primary" onClick={() => onNavigate('#/')}>
            {isVi ? 'Mở Sandbox' : 'Open Sandbox'}
          </button>
          <button type="button" className="btn-active-soft" onClick={() => onNavigate('#/datacenter')}>
            {isVi ? 'Data Center 3D' : 'Data Center 3D'}
          </button>
          <button type="button" onClick={() => onNavigate('#/labs')}>
            {isVi ? `${visibleSystemLabs.length} bài Lab` : `${visibleSystemLabs.length} Labs`}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-icon"><Glyph name="ip" size={19}/></span>
          <span className="kpi-label">{isVi ? 'Lab đã hoàn thành' : 'Labs Completed'}</span>
          <strong className="kpi-value num">
            {completedLabs} / {visibleSystemLabs.length}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-icon"><Glyph name="files" size={19}/></span>
          <span className="kpi-label">{isVi ? 'Lab cá nhân' : 'Personal Custom Labs'}</span>
          <strong className="kpi-value num">{personalLabs.length}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-icon"><Glyph name="grid" size={19}/></span>
          <span className="kpi-label">{isVi ? 'Cần ôn hôm nay' : 'Due for Review'}</span>
          <strong className="kpi-value num">{dueReviews.length}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-icon"><Glyph name="tools" size={19}/></span>
          <span className="kpi-label">{isVi ? 'Điểm gần nhất' : 'Latest Mock Exam'}</span>
          <strong className="kpi-value num">{lastExam ? `${lastExam.score} / 1000` : '—'}</strong>
        </div>
      </div>

      <div className="dash-two-col">
        {/* Personal Custom Labs + Spaced Review */}
        <section className="panel-card">
          <div className="panel-head-row">
            <h2>{isVi ? 'Lab cá nhân' : 'Your Personal Labs'}</h2>
            <button type="button" className="btn-primary btn-sm" onClick={() => onNavigate('#/')}>
              {isVi ? '+ Tạo Lab mới' : '+ New Lab'}
            </button>
          </div>
          {personalLabs.length === 0 ? (
            <div className="continue-box">
              <h3>{isVi ? 'Tạo lab đầu tiên' : 'Build your first lab'}</h3>
              <div className="insp-btn-row">
                <button type="button" className="btn-primary btn-sm" onClick={() => onNavigate('#/')}>
                  {isVi ? 'Sandbox' : 'Open Sandbox'}
                </button>
                <button type="button" className="btn-sm" onClick={() => onNavigate('#/datacenter')}>
                  {isVi ? 'Rack 3D' : 'Open Rack 3D'}
                </button>
              </div>
            </div>
          ) : (
            <div className="drafts-list">
              {personalLabs.slice(0, 4).map((item) => (
                <div key={item.id} className="draft-row">
                  <div>
                    <strong>{item.definition.title}</strong>
                    <div className="small muted">
                      Domain {item.definition.domain} · {item.definition.topology.devices.length} thiết bị
                    </div>
                  </div>
                  <div className="insp-btn-row">
                    <button type="button" className="btn-primary btn-xs" onClick={() => onNavigate(`#/labs/${item.id}`)}>
                      {isVi ? 'Thực hành' : 'Launch'}
                    </button>
                    <button type="button" className="btn-xs" onClick={() => onNavigate(`#/datacenter?lab=${item.id}`)}>
                      Rack 3D
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <h3 className="section-sub">{isVi ? 'Lịch ôn tập' : 'Spaced Repetition Queue'}</h3>
          {loading ? (
            <p className="muted small" role="status" aria-busy="true">
              {isVi ? 'Đang tải…' : 'Loading…'}
            </p>
          ) : dueReviews.length === 0 ? (
            <p className="muted small">
              {isVi
                ? 'Không có câu hỏi đến hạn.'
                : 'No reviews due.'}
            </p>
          ) : (
            <div className="review-banner">
              <span>
                {isVi
                  ? `Bạn có ${dueReviews.length} câu hỏi đến hạn ôn tập.`
                  : `You have ${dueReviews.length} question(s) due for spaced review.`}
              </span>
              <button type="button" className="btn-primary btn-sm" onClick={() => onNavigate('#/questions')}>
                {isVi ? 'Ôn tập ngay' : 'Review Now'}
              </button>
            </div>
          )}
        </section>

        {/* Observed Mastery by CCNA 200-301 Domain */}
        <section className="panel-card">
          <h2>{isVi ? 'Tiến độ theo chủ đề' : 'Mastery by CCNA Blueprint Domain'}</h2>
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
          <h2>{isVi ? 'Rack gần đây' : 'Recent 3D Studio Drafts'}</h2>
          <button type="button" className="btn-sm" onClick={() => onNavigate('#/datacenter')}>
            {isVi ? '+ Mở Data Center' : '+ Open Data Center'}
          </button>
        </div>
        {drafts.length === 0 ? (
          <p className="muted small">{isVi ? 'Chưa có phiên Lab nào được lưu.' : 'No saved lab drafts yet.'}</p>
        ) : (
          <div className="drafts-list">
            {drafts.map((d) => (
              <div key={d.sessionId} className="draft-row">
                <div>
                  <strong>{d.title}</strong>
                  <div className="small muted">
                    ID: <code>{d.sessionId}</code> · rev {d.revision} ·{' '}
                    {new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-US', {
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
                    {isVi ? 'Tiếp tục Lab' : 'Resume Lab'}
                  </button>
                  <button
                    type="button"
                    className="btn-sm btn-danger"
                    onClick={async () => {
                      if (!window.confirm(isVi ? `Xóa bản nháp "${d.title}"?` : `Delete draft "${d.title}"?`)) return;
                      await deleteLabDraft(d.sessionId);
                      setDrafts((prev) => prev.filter((item) => item.sessionId !== d.sessionId));
                    }}
                  >
                    {isVi ? 'Xóa' : 'Delete'}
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
