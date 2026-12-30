import { useState, type FormEvent } from 'react';
import { Glyph } from '../../components/Glyph';
import { useAuth } from '../../state/auth';
import type { Settings } from './types';
import { Listing, Module, send, State, useLoad, useT, useWork, when } from './ui';

export interface Person {
  id: string;
  email: string;
  displayName: string;
  role: string;
  isActive: boolean;
  aiDailyLimit: number | null;
  aiUsed: number;
  createdAtUtc: string;
  lastLoginAtUtc: string | null;
  google: boolean;
  lastSignIn: 'AUTH_LOGIN_GOOGLE' | 'AUTH_LOGIN' | null;
  labs: number;
  attempts: number;
}
const ROLES: [string, string, string][] = [
  ['learner', 'Học viên', 'Learner'],
  ['instructor', 'Giảng viên', 'Instructor'],
  ['editor', 'Biên tập', 'Editor'],
  ['admin', 'Quản trị', 'Administrator'],
];

export function People() {
  const { vi, t } = useT();
  const self = useAuth((s) => s.user?.id);
  const { run, busy, line, say } = useWork();
  const settings = useLoad<Settings>('/admin/settings');
  const [adding, add] = useState(false);
  const [open, edit] = useState<Person>();
  const [google, link] = useState('');
  const [role, filter] = useState('');
  const [turn, refresh] = useState(0);
  const again = () => refresh((n) => n + 1);
  const normal = settings.data?.values?.ACADEMY_AI_DAILY_LIMIT ?? '10';
  const registration = settings.data?.values?.ACADEMY_ALLOW_REGISTRATION === 'true';
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(() => send('POST', '/admin/users', Object.fromEntries(form)), t('Đã tạo tài khoản.', 'Account created.'), () => {
      add(false);
      again();
    });
  };
  const roles = ROLES.map(([id, a, b]) => <option key={id} value={id}>{vi ? a : b}</option>);
  return (
    <Module
      id="users"
      title={t('Người dùng', 'Users')}
      actions={
        <>
          {settings.data?.values && (
            <label className="check">
              <input
                type="checkbox" checked={registration} disabled={busy}
                onChange={(e) => void run(() => send('PUT', '/admin/settings', { ACADEMY_ALLOW_REGISTRATION: String(e.target.checked) }), t('Đã lưu.', 'Saved.'), settings.reload)}
              />
              {t('Cho phép tự đăng ký', 'Allow registration')}
            </label>
          )}
          <button type="button" className="btn-primary btn-sm" data-testid="admin-add-user-btn" aria-expanded={adding} onClick={() => add(!adding)}><Glyph name="plus" />{t('Tạo tài khoản', 'New account')}</button>
        </>
      }
    >
      {line}
      {adding && (
        <form className="panel-card" onSubmit={create} data-testid="admin-add-user-form">
          <div className="admin-form">
            <label>Email<input name="email" type="email" required maxLength={160} data-testid="admin-u-email" autoComplete="off" /></label>
            <label>{t('Họ tên', 'Name')}<input name="displayName" required minLength={2} maxLength={120} data-testid="admin-u-name" autoComplete="off" /></label>
            <label>{t('Mật khẩu', 'Password')}<input name="password" type="password" required minLength={8} data-testid="admin-u-pass" autoComplete="new-password" /></label>
            <label>{t('Vai trò', 'Role')}<select name="role" data-testid="admin-u-role">{roles}</select></label>
          </div>
          <div className="admin-actions">
            <button type="submit" className="btn-primary" disabled={busy} data-testid="admin-u-save-btn">{t('Tạo', 'Create')}</button>
            <button type="button" onClick={() => add(false)}>{t('Hủy', 'Cancel')}</button>
          </div>
        </form>
      )}
      {open && <Editor key={open.id} person={open} self={open.id === self} normal={normal} roles={roles} close={() => edit(undefined)} changed={again} say={(text) => say({ text })} />}
      <Listing<Person>
        path="/admin/users" query={'&role=' + role + (google ? '&google=' + google : '')}
        metrics={[
          ['total', t('Tài khoản', 'Accounts'), 'people'], ['linked', t('Liên kết Google', 'Google linked'), 'globe'],
          ['recent', t('Đăng nhập trong 7 ngày', 'Signed in within 7 days'), 'clock'], ['locked', t('Đã khóa', 'Locked'), 'lock'],
        ]} refresh={turn}
        find={t('Tìm theo tên hoặc email', 'Search by name or email')}
        filters={
          <>
            <select value={google} aria-label={t('Liên kết Google', 'Google link')} onChange={(e) => link(e.target.value)}>
              <option value="">{t('Mọi tài khoản', 'All accounts')}</option>
              <option value="true">{t('Đã liên kết Google', 'Google linked')}</option>
              <option value="false">{t('Chưa liên kết Google', 'No Google link')}</option>
            </select>
            <select value={role} aria-label={t('Vai trò và trạng thái', 'Role and status')} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('Mọi vai trò', 'All roles')}</option>
              {roles}
              <option value="locked">{t('Đang khóa', 'Locked')}</option>
            </select>
          </>
        }
        head={[t('Người dùng', 'User'), t('Vai trò', 'Role'), t('Trạng thái', 'Status'), t('Nori hôm nay', 'Nori today'), t('Lab / thi', 'Labs / exams'), t('Đăng nhập gần nhất', 'Last sign-in'), '']}
        row={(u) => (
          <tr key={u.id}>
            <td>
              <div className="admin-identity">
                <span className="admin-initials" aria-hidden="true">{u.displayName.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('').toUpperCase()}</span>
                <div>
                  <strong>{u.displayName}</strong>
                  {u.google && <span className="admin-google"><Glyph name="check" size={13} />{t('Liên kết Google', 'Google linked')}</span>}
                  <small>{u.email}</small>
                </div>
              </div>
            </td>
            <td>{ROLES.find((r) => r[0] === u.role)?.[vi ? 1 : 2] ?? u.role}</td>
            <td><State on={u.isActive !== false} yes={t('Hoạt động', 'Active')} no={t('Đã khóa', 'Locked')} /></td>
            <td className="num" data-h="Nori">{u.aiUsed ?? 0}/{u.aiDailyLimit ?? normal}</td>
            <td className="num" data-h={t('Lab / thi', 'Labs / exams')}>{u.labs ?? 0} / {u.attempts ?? 0}</td>
            <td data-h={t('Đăng nhập gần nhất', 'Last sign-in')}>{u.lastSignIn === 'AUTH_LOGIN_GOOGLE' ? <strong className="via-google">Google</strong> :
                u.lastSignIn === 'AUTH_LOGIN' ? t('Mật khẩu', 'Password') : u.lastLoginAtUtc ? t('Chưa rõ phương thức', 'Method unknown') : t('Chưa đăng nhập', 'Never signed in')}
              <small>{u.lastLoginAtUtc ? when(u.lastLoginAtUtc) : t('Tạo ', 'Created ') + when(u.createdAtUtc)}</small></td>
            <td>
              <button type="button" className="btn-xs" onClick={() => { edit(u); document.querySelector('.catalog-wrap')?.scrollTo({ top: 0 }); }}><Glyph name="edit" size={14} />{t('Sửa', 'Edit')}</button>
            </td>
          </tr>
        )}
      />
    </Module>
  );
}

function Editor({ person, self, normal, roles, close, changed, say }: { person: Person; self: boolean; normal: string; roles: React.ReactNode; close: () => void; changed: () => void; say: (text: string) => void }) {
  const { t } = useT();
  const { run, busy, line } = useWork();
  const path = '/admin/users/' + person.id;
  const [password, type] = useState('');
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const limit = String(form.get('limit')).trim();
    void run(
      () => send('PUT', path, {
        email: form.get('email'), displayName: form.get('displayName'), setAiLimit: true, aiDailyLimit: limit === '' ? null : Number(limit),
        ...(self ? {} : { role: form.get('role'), isActive: form.get('active') === 'on' }),
      }),
      '',
      () => { say(t('Đã lưu.', 'Saved.')); changed(); close(); },
    );
  };
  const remove = () => {
    if (!window.confirm(t(`Xóa ${person.email} cùng toàn bộ lab, tiến độ và kết quả thi? Không khôi phục được.`, `Delete ${person.email} with all labs, progress and results? This cannot be undone.`))) return;
    void run(() => send('DELETE', path), '', () => { say(t('Đã xóa tài khoản.', 'Account deleted.')); changed(); close(); });
  };
  return (
    <form className="panel-card" onSubmit={save} data-testid="admin-user-editor">
      <h2>{person.email}</h2>
      <small className="muted">{t('Ngày tạo', 'Created')} {when(person.createdAtUtc)}</small>
      {line}
      <div className="admin-form">
        <label>{t('Họ tên', 'Name')}<input name="displayName" required minLength={2} maxLength={120} defaultValue={person.displayName} /></label>
        <label>Email<input name="email" type="email" required maxLength={160} defaultValue={person.email} /></label>
        <label>{t('Vai trò', 'Role')}<select name="role" defaultValue={person.role} disabled={self}>{roles}</select></label>
        <label>
          {t('Lượt Nori mỗi ngày', 'Nori questions per day')}
          <input name="limit" type="number" min={0} max={1000} placeholder={t(`Mặc định ${normal}`, `Default ${normal}`)} defaultValue={person.aiDailyLimit ?? ''} />
        </label>
        <label className="check"><input name="active" type="checkbox" defaultChecked={person.isActive !== false} disabled={self} />{t('Được đăng nhập', 'May sign in')}</label>
      </div>
      <div className="admin-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{t('Lưu', 'Save')}</button>
        <button type="button" onClick={close}>{t('Đóng', 'Close')}</button>
        <button type="button" className="btn-sm" disabled={busy} onClick={() => void run(() => send('POST', path + '/ai-reset'), t('Đã trả lại lượt Nori hôm nay.', 'Nori questions of today given back.'), changed)}>{t('Trả lại lượt Nori', 'Reset Nori questions')}</button>
        {!self && <button type="button" className="btn-sm" disabled={busy} onClick={() => void run(() => send('POST', path + '/sign-out'), t('Đã đăng xuất khỏi mọi thiết bị.', 'Signed out everywhere.'))}>{t('Đăng xuất mọi thiết bị', 'Sign out everywhere')}</button>}
        {!self && <button type="button" className="btn-sm" disabled={busy} onClick={remove}>{t('Xóa tài khoản', 'Delete account')}</button>}
      </div>
      {!self && (
        <div className="admin-actions">
          <input type="password" autoComplete="new-password" minLength={8} value={password} aria-label={t('Mật khẩu mới', 'New password')} placeholder={t('Mật khẩu mới', 'New password')} onChange={(e) => type(e.target.value)} />
          <button type="button" className="btn-sm" disabled={busy || password.length < 8} onClick={() => void run(() => send('POST', path + '/password', { password }), t('Đã đặt mật khẩu mới.', 'New password set.'), () => type(''))}>{t('Đặt mật khẩu', 'Set password')}</button>
        </div>
      )}
    </form>
  );
}
