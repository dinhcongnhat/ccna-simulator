import { useEffect, useState, type FormEvent } from 'react';
import { brandText } from '../../components/BrandLogo';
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
import { useT } from './ui';
import './admin.css';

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
        <div className="admin-sidebar-head"><strong>{brandText(t('Quản trị OneNetLab', 'OneNetLab Admin'))}</strong></div>
        <nav className="admin-nav">
          {MODULES.map(([id, a, b]) =>
            id ? (
              <button key={id} type="button" data-testid={'admin-nav-' + id} className={id === tab ? 'active' : ''} aria-current={id === tab ? 'page' : undefined} onClick={() => (location.hash = '#/admin/' + id)}>
                {vi ? a : b}
              </button>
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
          <button type="button" className="btn-sm" onClick={logout}>{t('Đăng xuất', 'Sign out')}</button>
        </div>
      </aside>
      <section className="admin-main"><Shown key={tab} /></section>
    </div>
  );
}

function Gate() {
  const { t } = useT();
  const { user, login, logout, error, loading, serverReachable } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await login(email, password, true)) setPassword('');
  };
  return (
    <div className="academy-page" data-testid="admin-view">
      <div className="admin-gate-wrap" data-testid="admin-auth-gate">
        <form className="panel-card auth-card" onSubmit={(e) => void submit(e)}>
          <h2>{t('Khu vực quản trị', 'Administration')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {!serverReachable
              ? t('Không kết nối được máy chủ.', 'The server cannot be reached.')
              : user
                ? t(`${user.email} không có quyền quản trị.`, `${user.email} is not an administrator.`)
                : t('Đăng nhập bằng tài khoản quản trị.', 'Sign in with an administrator account.')}
          </p>
          {user && (
            <div className="admin-actions">
              <button type="button" className="btn-sm" onClick={logout}>{t('Đăng xuất', 'Sign out')}</button>
              <a className="btn-sm" href="#/dashboard">{t('Về trang học', 'Back to learning')}</a>
            </div>
          )}
          <div className="form-stack">
            <label>
              Email
              <input type="email" name="email" data-testid="admin-login-email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              {t('Mật khẩu', 'Password')}
              <input type="password" name="password" data-testid="admin-login-password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && <div className="dc-alert dc-alert-error" role="alert">{error}</div>}
            <button type="submit" className="btn-primary" data-testid="admin-login-submit" disabled={loading}>{loading ? '…' : t('Đăng nhập', 'Sign in')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
