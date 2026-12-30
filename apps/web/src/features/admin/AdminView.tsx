import { useEffect } from 'react';
import { PageLoad } from '../../components/PageLoad';
import { Glyph } from '../../components/Glyph';
import { useAuth } from '../../state/auth';
import { Attempts, Log } from './Records';
import { Books } from './Books';
import { Google } from './Google';
import { Labs } from './Labs';
import { LearnerLabs } from './LearnerLabs';
import { Nori } from './Nori';
import { Overview } from './Overview';
import { People } from './People';
import { Questions } from './Questions';
import { Traffic } from './Traffic';
import { Problem, useT } from './ui';
import './admin.css';

const icons = {
  overview: 'grid', traffic: 'trend', labs: 'ip', questions: 'help', books: 'book', users: 'people',
  'learner-labs': 'layers', attempts: 'target', nori: 'ai', google: 'globe', log: 'clock',
} as const;

const MODULES = [
  ['overview', 'Tổng quan', 'Overview', Overview],
  ['traffic', 'Lưu lượng', 'Traffic', Traffic],
  ['', 'Nội dung', 'Content'],
  ['labs', 'Bài lab', 'Labs', Labs],
  ['questions', 'Câu hỏi và đề thi', 'Questions and exams', Questions],
  ['books', 'Giáo trình', 'Textbooks', Books],
  ['', 'Người học', 'Learners'],
  ['users', 'Người dùng', 'Users', People],
  ['learner-labs', 'Lab học viên', 'Learner labs', LearnerLabs],
  ['attempts', 'Lượt thi', 'Exam attempts', Attempts],
  ['', 'Hệ thống', 'System'],
  ['nori', 'Nori AI', 'Nori AI', Nori],
  ['google', 'Kết nối Google', 'Google', Google],
  ['log', 'Nhật ký', 'Audit log', Log],
] as const;

export function AdminView({ tab = 'overview' }: { tab?: string }) {
  const { vi, t } = useT();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const checked = useAuth((s) => s.ready && s.serverReachable);
  useEffect(() => {
    document.querySelector('.admin-nav .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  // A role kept by the browser opens nothing: the server has to have confirmed it.
  if (!user || user.role !== 'admin' || !checked) return <Gate />;
  const Shown = MODULES.find((m) => m[0] === tab)?.[3] ?? Overview;
  return (
    <div className="admin-shell" data-testid="admin-view">
      <aside className="admin-sidebar" aria-label={t('Mục quản trị', 'Admin sections')}>
        <div className="admin-sidebar-head"><Glyph name="shield" size={21} /><strong>{t('Quản trị hệ thống', 'Administration')}</strong></div>
        <nav className="admin-nav">
          {MODULES.map(([id, a, b]) =>
            id ? (
              <a key={id} href={'#/admin/' + id} data-testid={'admin-nav-' + id} className={id === tab ? 'active' : ''} aria-current={id === tab ? 'page' : undefined}>
                <Glyph name={icons[id]} size={18} />{vi ? a : b}
              </a>
            ) : (
              <small key={a}>{vi ? a : b}</small>
            ),
          )}
        </nav>
        <div className="admin-sidebar-foot">
          <div className="small">
            <strong>{user.displayName}</strong>
            <div className="muted" style={{ overflowWrap: 'anywhere' }}>{user.email}</div>
          </div>
          <button type="button" className="btn-sm" onClick={logout}><Glyph name="leave" />{t('Đăng xuất', 'Sign out')}</button>
        </div>
      </aside>
      <section className="admin-main"><Shown key={tab} /></section>
    </div>
  );
}

/** There is one sign-in page for everybody. Whoever is no administrator never sees this one. */
function Gate() {
  const { t } = useT();
  const { user, ready, serverReachable, hydrate } = useAuth();
  const offline = Boolean(user) && ready && !serverReachable;
  useEffect(() => {
    if (!ready || offline) return;
    window.location.replace(user ? '#/dashboard' : '#/login?next=' + encodeURIComponent(window.location.hash));
  }, [ready, offline, user]);
  if (!offline) return <PageLoad />;
  return (
    <div className="academy-page">
      <Problem error={t('Không kết nối được máy chủ.', 'The server cannot be reached.')} reload={() => void hydrate()} />
    </div>
  );
}
