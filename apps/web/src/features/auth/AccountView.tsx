import { PageLoad } from '../../components/PageLoad';
import type { MixedHistory } from '../academy/MixedExam';
import { StudyChart } from '../academy/StudyChart';
import { useEffect, useId, useState } from 'react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../state/auth';
import { useUiPrefs } from '../../i18n/locale';

const ROLE_LABEL: Record<string, { vi: string; en: string }> = {
  admin: { vi: 'Quản trị viên', en: 'Administrator' },
  instructor: { vi: 'Giảng viên', en: 'Instructor' },
  learner: { vi: 'Học viên', en: 'Learner' },
};

function passwordProblem(pw: string, isVi: boolean): string | null {
  if (pw.length < 8) return isVi ? 'Mật khẩu cần ít nhất 8 ký tự.' : 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return isVi ? 'Mật khẩu cần có cả chữ và số.' : 'Use both letters and digits.';
  return null;
}

/** Profile, password and sign-in method settings for the signed-in user. */
export function AccountView({ onNavigate, history, progress }: { progress: boolean; onNavigate: (hash: string) => void; history: MixedHistory['history'] }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const { user, ready, updateProfile, logout, providers, loadProviders } = useAuth();
  const ids = useId();
  const [name, setName] = useState(user?.displayName ?? '');
  const [profileMsg, setProfileMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!providers) void loadProviders();
  }, [providers, loadProviders]);
  useEffect(() => setName(user?.displayName ?? ''), [user?.displayName]);

  if (!ready) return <PageLoad label={['Đang tải tài khoản…', 'Loading your account…']} />;
  if (!user) {
    return (
      <div className="account-page">
        <div className="mylab-empty">
          <h2>{isVi ? 'Bạn chưa đăng nhập' : 'You are not signed in'}</h2>
          <a className="btn-primary" href={progress ? "#/login?next=%23%2Faccount%2Fprogress" : "#/login?next=%23%2Faccount"}>
            {isVi ? 'Đăng nhập' : 'Sign in'}
          </a>
        </div>
      </div>
    );
  }

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim())
      return setProfileMsg({
        ok: false,
        text: isVi ? 'Tên hiển thị không được để trống.' : 'Display name is required.',
      });
    setBusy(true);
    const ok = await updateProfile(name.trim());
    setBusy(false);
    setProfileMsg(ok ? { ok, text: isVi ? 'Đã cập nhật hồ sơ.' : 'Profile updated.' } : { ok, text: useAuth.getState().error ?? 'Error' });
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(next, isVi);
    if (problem) return setPwMsg({ ok: false, text: problem });
    if (next !== confirm)
      return setPwMsg({
        ok: false,
        text: isVi ? 'Mật khẩu xác nhận không khớp.' : 'Passwords do not match.',
      });
    setBusy(true);
    const res = await apiClient.changePassword(user.hasPassword ? current : null, next);
    setBusy(false);
    if (!res.ok) return setPwMsg({ ok: false, text: res.message });
    logout();
    onNavigate('#/login?next=%23%2Faccount');
  };

  const role = ROLE_LABEL[user.role] ?? { vi: user.role, en: user.role };
  const initials = user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

  return (
    <div className="account-page">
      <header className="account-head">
        <span className="user-avatar lg" aria-hidden="true">
          {user.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : initials}
        </span>
        <div>
          <h1>{user.displayName}</h1>
          <p className="muted">
            {user.email} · {isVi ? role.vi : role.en}
            {user.createdAtUtc &&
              ` · ${isVi ? 'tham gia' : 'joined'} ${new Date(user.createdAtUtc).toLocaleDateString(isVi ? 'vi-VN' : 'en-GB')}`}
          </p>
        </div>
      </header>
      <nav className="account-tabs" aria-label={isVi ? 'Tài khoản' : 'Account'}>
        <a href="#/account" aria-current={!progress ? 'page' : undefined}>{isVi ? 'Hồ sơ cá nhân' : 'My profile'}</a>
        <a href="#/account/progress" aria-current={progress ? 'page' : undefined}>{isVi ? 'Tiến độ học tập' : 'Learning progress'}</a>
      </nav>
      {progress ? <StudyChart history={history} /> : <>

      <section className="account-card" aria-labelledby={`${ids}-profile`}>
        <h2 id={`${ids}-profile`}>{isVi ? 'Hồ sơ' : 'Profile'}</h2>
        <form onSubmit={saveProfile} className="account-form">
          <label className="devcfg-field">
            <span>{isVi ? 'Tên hiển thị' : 'Display name'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" />
          </label>
          <label className="devcfg-field">
            <span>Email</span>
            <input value={user.email} readOnly disabled />
          </label>
          {profileMsg && (
            <p className={profileMsg.ok ? 'good-text small' : 'bad-text small'} role="status">
              {profileMsg.text}
            </p>
          )}
          <div>
            <button type="submit" className="btn-primary" disabled={busy}>
              {isVi ? 'Lưu hồ sơ' : 'Save profile'}
            </button>
          </div>
        </form>
      </section>

      <section className="account-card" aria-labelledby={`${ids}-signin`}>
        <h2 id={`${ids}-signin`}>{isVi ? 'Phương thức đăng nhập' : 'Sign-in methods'}</h2>
        <ul className="account-methods">
          <li>
            <strong>Email & {isVi ? 'mật khẩu' : 'password'}</strong>
            <span className={user.hasPassword ? 'good-text' : 'muted'}>
              {user.hasPassword ? (isVi ? 'Đã bật' : 'Enabled') : isVi ? 'Chưa đặt mật khẩu' : 'No password set'}
            </span>
          </li>
          <li>
            <strong>Google</strong>
            <span className={user.googleLinked ? 'good-text' : 'muted'}>
              {user.googleLinked
                ? isVi
                  ? 'Đã liên kết'
                  : 'Linked'
                : providers?.google
                  ? isVi
                    ? 'Chưa liên kết — đăng nhập bằng Google với cùng email để liên kết'
                    : 'Not linked — sign in with Google using the same email to link'
                  : isVi
                    ? 'Máy chủ chưa bật Google'
                    : 'Not enabled on this server'}
            </span>
          </li>
        </ul>
        <form onSubmit={changePassword} className="account-form">
          <p className="small">{isVi ? 'Sau khi đổi mật khẩu, bạn cần đăng nhập lại trên mọi thiết bị.' : 'After changing your password, sign in again on every device.'}</p>
          <h3>{user.hasPassword ? (isVi ? 'Đổi mật khẩu' : 'Change password') : isVi ? 'Đặt mật khẩu' : 'Set a password'}</h3>
          {user.hasPassword && (
            <label className="devcfg-field">
              <span>{isVi ? 'Mật khẩu hiện tại' : 'Current password'}</span>
              <input
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
          )}
          <label className="devcfg-field">
            <span>{isVi ? 'Mật khẩu mới' : 'New password'}</span>
            <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
          </label>
          <label className="devcfg-field">
            <span>{isVi ? 'Nhập lại mật khẩu mới' : 'Confirm new password'}</span>
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          </label>
          <p className="muted small">{isVi ? 'Ít nhất 8 ký tự, gồm cả chữ và số.' : 'At least 8 characters with letters and digits.'}</p>
          {pwMsg && (
            <p className={pwMsg.ok ? 'good-text small' : 'bad-text small'} role="status">
              {pwMsg.text}
            </p>
          )}
          <div>
            <button type="submit" className="btn-primary" disabled={busy}>
              {user.hasPassword ? (isVi ? 'Đổi mật khẩu' : 'Change password') : isVi ? 'Đặt mật khẩu' : 'Set password'}
            </button>
          </div>
        </form>
      </section>

      <section className="account-card">
        <h2>{isVi ? 'Khác' : 'More'}</h2>
        <div className="account-links">
          <button type="button" className="btn-sm" onClick={() => onNavigate('#/my-labs')}>
            {isVi ? 'Lab của tôi' : 'My Lab'}
          </button>
          <a className="btn-sm" href="#/terms">
            {isVi ? 'Điều khoản sử dụng' : 'Terms of Use'}
          </a>
          <a className="btn-sm" href="#/privacy">
            {isVi ? 'Chính sách quyền riêng tư' : 'Privacy Policy'}
          </a>
          <button
            type="button"
            className="btn-sm btn-danger"
            onClick={() => {
              logout();
              onNavigate('#/dashboard');
            }}
          >
            {isVi ? 'Đăng xuất' : 'Sign out'}
          </button>
        </div>
      </section>
      </>}
    </div>
  );
}
