import { Glyph } from './Glyph';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../state/auth';
import { t, useUiPrefs } from '../i18n/locale';

/** Header account control: a sign-in button for guests, an avatar menu once signed in. */
export function UserMenu({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector<HTMLButtonElement>('.user-menu-trigger')?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!user) {
    const here = window.location.hash || '#/dashboard';
    const next = /^#\/(login|register|auth|reset-password)/.test(here) ? '' : `?next=${encodeURIComponent(here)}`;
    return (
      <button type="button" className="header-login-btn" data-testid="header-login-btn" onClick={() => onNavigate(`#/login${next}`)}>
        {t(locale, 'signIn')}
      </button>
    );
  }

  const initials = user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  const pick = (hash: string) => {
    setOpen(false);
    onNavigate(hash);
  };

  return (
    <div className="user-menu" ref={root}>
      <button
        type="button"
        className="user-menu-trigger"
        data-testid="header-login-btn"
        aria-label={isVi ? `Tài khoản của ${user.displayName}` : `Account for ${user.displayName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="user-avatar" aria-hidden="true">
          {user.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : initials}
        </span>
        <span className="user-menu-name">{user.displayName}</span>
        <span aria-hidden="true" style={{ display: "flex", transform: "rotate(90deg)" }}><Glyph name="chevron" size={13} /></span>
      </button>
      {open && (
        <div className="user-menu-pop" role="menu">
          <div className="user-menu-id">
            <strong>{user.displayName}</strong>
            <span>{user.email}</span>
          </div>
          <button type="button" role="menuitem" onClick={() => pick('#/dashboard')}>{isVi?'Tổng quan':'Overview'}</button>
          <button type="button" role="menuitem" onClick={() => pick('#/my-labs')}>
            {t(locale, 'navPersonal')}
          </button>
          <button type="button" role="menuitem" onClick={() => pick('#/account')}>
            {isVi ? 'Hồ sơ cá nhân' : 'My profile'}
          </button>
          <button type="button" role="menuitem" onClick={() => pick('#/account/progress')}>
            {isVi ? 'Tiến độ học tập' : 'Learning progress'}
          </button>
          {user.role === 'admin' && (
            <button type="button" role="menuitem" onClick={() => pick('#/admin')}>
              {isVi ? 'Quản trị hệ thống' : 'Admin portal'}
            </button>
          )}
          {user.role === 'admin' && <button type="button" role="menuitem" onClick={()=>pick('#/authoring')}>{isVi?'Soạn Lab':'Authoring'}</button>}
          <hr />
          <button
            type="button"
            role="menuitem"
            className="danger"
            data-testid="logout-btn"
            onClick={() => {
              logout();
              pick('#/dashboard');
            }}
          >
            {isVi ? 'Đăng xuất' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
}
