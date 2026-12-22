import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CnetLogoMark, CnetWordmark } from '../../components/CnetBrandLogo';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../state/auth';
import { useUiPrefs } from '../../i18n/locale';
import { LoginIsometricTopology, LoginLiveTerminal, LoginTopologyCanvas } from './LoginTechBackdrop';

export type AuthMode = 'login' | 'register' | 'forgot';

const OAUTH_ERRORS: Record<string, { vi: string; en: string }> = {
  google_disabled: { vi: 'Đăng nhập Google chưa được cấu hình trên máy chủ.', en: 'Google sign-in is not configured on the server.' },
  google_cancelled: { vi: 'Bạn đã hủy đăng nhập bằng Google.', en: 'Google sign-in was cancelled.' },
  google_state: { vi: 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.', en: 'The Google sign-in session expired. Please try again.' },
  google_failed: { vi: 'Không xác thực được với Google. Vui lòng thử lại.', en: 'Could not verify your Google account. Please try again.' },
  google_unverified: { vi: 'Email Google của bạn chưa được xác minh.', en: 'Your Google email address is not verified.' },
  google_mismatch: { vi: 'Email này đã liên kết với một tài khoản Google khác.', en: 'This email is linked to a different Google account.' },
  account_disabled: { vi: 'Tài khoản đã bị vô hiệu hóa. Liên hệ quản trị viên.', en: 'This account is disabled. Contact an administrator.' },
  registration_closed: { vi: 'Đăng ký tài khoản mới đang tạm đóng.', en: 'New registrations are currently closed.' },
};

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function AuthIcon({ kind }: { kind: 'mail' | 'lock' | 'user' | 'eye' | 'eye-off' | 'arrow' | 'alert' | 'check' }) {
  const paths: Record<typeof kind, string> = {
    mail: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm0 1 8 6 8-6',
    lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
    eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'eye-off': 'M17.9 17.9A10.9 10.9 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.2 3.2M3 3l18 18',
    arrow: 'M5 12h14m-6-6 6 6-6 6',
    alert: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
    check: 'M5 13l4 4L19 7',
  };
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[kind]} />
    </svg>
  );
}

interface PasswordRule {
  ok: boolean;
  label: string;
}

/** Password rules mirrored from the server (8+ characters, letters and digits). */
function passwordRules(pw: string, isVi: boolean): PasswordRule[] {
  return [
    { ok: pw.length >= 8, label: isVi ? '8+ ký tự' : '8+ chars' },
    { ok: /[A-Za-zÀ-ỹ]/.test(pw), label: isVi ? 'Chữ cái' : 'Letter' },
    { ok: /\d/.test(pw), label: isVi ? 'Chữ số' : 'Digit' },
  ];
}

function passwordIssues(pw: string, isVi: boolean): string[] {
  const out: string[] = [];
  if (pw.length < 8) out.push(isVi ? 'tối thiểu 8 ký tự' : 'at least 8 characters');
  if (!/[A-Za-zÀ-ỹ]/.test(pw)) out.push(isVi ? 'có chữ cái' : 'a letter');
  if (!/\d/.test(pw)) out.push(isVi ? 'có chữ số' : 'a digit');
  return out;
}

function PasswordField({
  id,
  name,
  value,
  onChange,
  autoComplete,
  label,
  placeholder,
  testId,
  inputRef,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  label: string;
  placeholder: string;
  testId?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const [show, setShow] = useState(false);
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-input-wrap has-icon">
        <span className="auth-input-icon" aria-hidden="true">
          <AuthIcon kind="lock" />
        </span>
        <input
          ref={inputRef}
          id={id}
          name={name}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          required
          maxLength={128}
          data-testid={testId}
        />
        <button
          type="button"
          className="auth-input-action"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? (isVi ? 'Ẩn mật khẩu' : 'Hide password') : isVi ? 'Hiện mật khẩu' : 'Show password'}
          aria-pressed={show}
        >
          <AuthIcon kind={show ? 'eye-off' : 'eye'} />
        </button>
      </div>
    </div>
  );
}

function useReducedMotion() {
  const [reduced, setReduced] = useState<boolean>(prefersReducedMotion);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function LoginView({
  initialMode = 'login',
  oauthError,
  returnTo = '#/dashboard',
  onSuccess,
}: {
  initialMode?: AuthMode;
  oauthError?: string;
  returnTo?: string;
  onSuccess: () => void;
}) {
  const locale = useUiPrefs((s) => s.locale);
  const setLocale = useUiPrefs((s) => s.setLocale);
  const isVi = locale === 'vi';
  const { login, register, loading, error, clearError, setError, providers, loadProviders, serverReachable } = useAuth();
  const ids = useId();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(true);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const reducedMotion = useReducedMotion();

  const cardRef = useRef<HTMLElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    if (oauthError) {
      const msg = OAUTH_ERRORS[oauthError];
      setError(msg ? (isVi ? msg.vi : msg.en) : isVi ? 'Đăng nhập không thành công.' : 'Sign-in failed.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oauthError]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const handleCardPointer = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (reducedMotion || !cardRef.current) return;
      const rect = cardRef.current.getBoundingClientRect();
      cardRef.current.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
      cardRef.current.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
    },
    [reducedMotion],
  );

  const switchMode = (next: AuthMode) => {
    clearError();
    setNotice(null);
    setPassword('');
    setConfirm('');
    setMode(next);
    const hash = next === 'register' ? '#/register' : next === 'forgot' ? '#/forgot-password' : '#/login';
    window.history.replaceState(null, '', hash);
  };

  const rules = useMemo(() => passwordRules(password, isVi), [password, isVi]);
  const issues = useMemo(() => passwordIssues(password, isVi), [password, isVi]);
  const registrationOpen = providers?.registration !== false;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError(isVi ? 'Vui lòng nhập địa chỉ email.' : 'Please enter your email address.');
      emailRef.current?.focus();
      return;
    }
    if (mode === 'login') {
      if (!password) {
        setError(isVi ? 'Vui lòng nhập mật khẩu.' : 'Please enter your password.');
        passwordRef.current?.focus();
        return;
      }
      if (await login(cleanEmail, password, remember)) onSuccess();
      return;
    }
    if (mode === 'register') {
      if (displayName.trim().length < 2) {
        setError(isVi ? 'Họ và tên cần tối thiểu 2 ký tự.' : 'Full name must be at least 2 characters.');
        nameRef.current?.focus();
        return;
      }
      if (issues.length) {
        setError((isVi ? 'Mật khẩu cần ' : 'Password needs ') + issues.join(', ') + '.');
        passwordRef.current?.focus();
        return;
      }
      if (password !== confirm) {
        setError(isVi ? 'Mật khẩu nhập lại không khớp.' : 'Passwords do not match.');
        confirmRef.current?.focus();
        return;
      }
      if (await register(cleanEmail, password, displayName, acceptTerms, remember)) onSuccess();
      return;
    }
    // forgot
    setSending(true);
    clearError();
    const res = await apiClient.forgotPassword(cleanEmail.toLowerCase());
    setSending(false);
    if (res.ok || res.status === 202) {
      setNotice(
        isVi
          ? 'Nếu email có trong hệ thống, chúng tôi đã gửi liên kết đặt lại mật khẩu (hiệu lực 30 phút). Hãy kiểm tra hộp thư và mục Spam.'
          : 'If that email is registered, a reset link is on its way (valid for 30 minutes). Check your inbox and spam folder.',
      );
    } else {
      setError(res.message);
    }
  };

  const google = () => {
    window.location.href = apiClient.googleStartUrl(returnTo);
  };

  const title =
    mode === 'login'
      ? isVi ? 'Đăng nhập CNETLAB' : 'Sign in to CNETLAB'
      : mode === 'register'
        ? isVi ? 'Tạo tài khoản' : 'Create account'
        : isVi ? 'Khôi phục mật khẩu' : 'Reset password';
  const busy = loading || sending;

  return (
    <div className="auth-screen" data-testid="cnetlab-login-view">
      {/* Interactive Light-Mode Cyber-Topology Atmosphere Layers */}
      <LoginTopologyCanvas paused={reducedMotion} />
      <div className="auth-grid-floor" aria-hidden="true" />
      <div className="auth-scan-beam" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-a" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-b" aria-hidden="true" />

      {/* Clean Minimal Top Bar */}
      <header className="auth-topbar">
        <a href="#/dashboard" className="auth-brand-link" aria-label="CNETLAB" translate="no">
          <CnetLogoMark size={46} />
          <CnetWordmark />
        </a>
        <button
          type="button"
          className="auth-chip-btn"
          onClick={() => setLocale(isVi ? 'en' : 'vi')}
          aria-label={isVi ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
        >
          {isVi ? 'English' : 'Tiếng Việt'}
        </button>
      </header>

      {/* Main Two-Column NOC Portal */}
      <div className="auth-shell">
        <section className="auth-stage" aria-label={isVi ? 'Mô phỏng hệ thống mạng CNETLAB' : 'CNETLAB network simulation visual'}>
          <LoginIsometricTopology paused={reducedMotion} />
          <LoginLiveTerminal />
        </section>

        <main className="auth-main">
          <section
            ref={cardRef}
            className="auth-card"
            onPointerMove={handleCardPointer}
            aria-labelledby={`${ids}-title`}
          >
            <span className="auth-card-beam" aria-hidden="true" />

            <div className="auth-card-head">
              <div className="auth-card-logo">
                <CnetLogoMark size={68} />
              </div>
              <h1 id={`${ids}-title`}>{title}</h1>
              {mode === 'forgot' && <p className="auth-subtitle">{isVi ? 'Nhập email đã đăng ký để nhận liên kết.' : 'Enter your email to receive a reset link.'}</p>}
            </div>

            {!serverReachable && (
              <div className="auth-alert warn" role="status">
                <AuthIcon kind="alert" />
                <span>
                  {isVi
                    ? 'Máy chủ đang ngoại tuyến. Lab khách được lưu trên trình duyệt.'
                    : 'Account server offline. Guest labs are saved in this browser.'}
                </span>
              </div>
            )}
            {error && (
              <div className="auth-alert error" role="alert">
                <AuthIcon kind="alert" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="auth-alert ok" role="status">
                <AuthIcon kind="check" />
                <span>{notice}</span>
              </div>
            )}

            {mode !== 'forgot' && providers?.google && (
              <>
                <button type="button" className="auth-google-btn" onClick={google} data-testid="google-signin-btn">
                  <GoogleMark />
                  <span>{isVi ? 'Tiếp tục với Google' : 'Continue with Google'}</span>
                </button>
                <div className="auth-divider">
                  <span>{isVi ? 'hoặc dùng email' : 'or use email'}</span>
                </div>
              </>
            )}

            <form className="auth-form" onSubmit={submit} noValidate={false}>
              {mode === 'register' && (
                <div className="auth-field">
                  <label htmlFor={`${ids}-name`}>{isVi ? 'Họ và tên' : 'Full name'}</label>
                  <div className="auth-input-wrap has-icon">
                    <span className="auth-input-icon" aria-hidden="true">
                      <AuthIcon kind="user" />
                    </span>
                    <input
                      ref={nameRef}
                      id={`${ids}-name`}
                      name="name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      autoComplete="name"
                      placeholder={isVi ? 'Nguyễn Văn A' : 'Ada Lovelace'}
                      required
                      minLength={2}
                      maxLength={120}
                    />
                  </div>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor={`${ids}-email`}>Email</label>
                <div className="auth-input-wrap has-icon">
                  <span className="auth-input-icon" aria-hidden="true">
                    <AuthIcon kind="mail" />
                  </span>
                  <input
                    ref={emailRef}
                    id={`${ids}-email`}
                    name="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    spellCheck={false}
                    placeholder="engineer@cnetlab.io"
                    data-testid="login-email-input"
                    inputMode="email"
                    required
                    maxLength={160}
                  />
                </div>
              </div>

              {mode !== 'forgot' && (
                <PasswordField
                  id={`${ids}-pw`}
                  name="password"
                  label={isVi ? 'Mật khẩu' : 'Password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={setPassword}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  testId="login-password-input"
                  inputRef={passwordRef}
                />
              )}

              {mode === 'register' && (
                <>
                  {password.length > 0 && (
                    <ul className="auth-pw-rules" aria-live="polite">
                      {rules.map((r) => (
                        <li key={r.label} className={r.ok ? 'ok' : ''}>
                          <span className="auth-pw-dot" aria-hidden="true" />
                          {r.label}
                        </li>
                      ))}
                    </ul>
                  )}
                  <PasswordField
                    id={`${ids}-pw2`}
                    name="confirm-password"
                    label={isVi ? 'Nhập lại mật khẩu' : 'Confirm password'}
                    placeholder="••••••••"
                    value={confirm}
                    onChange={setConfirm}
                    autoComplete="new-password"
                    inputRef={confirmRef}
                  />
                  <label className="auth-check">
                    <input
                      type="checkbox"
                      checked={acceptTerms}
                      onChange={(e) => setAcceptTerms(e.target.checked)}
                      data-testid="accept-terms"
                      required
                    />
                    <span>
                      {isVi ? 'Tôi đã đọc và đồng ý với ' : 'I have read and agree to the '}
                      <a href="#/terms" target="_blank" rel="noopener">
                        {isVi ? 'Điều khoản sử dụng' : 'Terms of Use'}
                      </a>
                      {isVi ? ' và ' : ' and '}
                      <a href="#/privacy" target="_blank" rel="noopener">
                        {isVi ? 'Chính sách bảo mật' : 'Privacy Policy'}
                      </a>
                      .
                    </span>
                  </label>
                </>
              )}

              {mode === 'login' && (
                <div className="auth-row">
                  <label className="auth-check">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                    <span>{isVi ? 'Ghi nhớ đăng nhập' : 'Remember me'}</span>
                  </label>
                  {providers?.passwordReset && (
                    <button type="button" className="link" onClick={() => switchMode('forgot')}>
                      {isVi ? 'Quên mật khẩu?' : 'Forgot password?'}
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="auth-submit"
                disabled={busy || (mode === 'register' && !acceptTerms)}
                aria-busy={busy}
                data-testid="auth-submit"
              >
                {busy ? (
                  <>
                    <span className="auth-btn-spinner" aria-hidden="true" />
                    <span>{isVi ? 'Đang xử lý…' : 'Working…'}</span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === 'login'
                        ? isVi ? 'Đăng nhập' : 'Sign in'
                        : mode === 'register'
                          ? isVi ? 'Tạo tài khoản' : 'Create account'
                          : isVi ? 'Gửi liên kết đặt lại' : 'Send reset link'}
                    </span>
                    <AuthIcon kind="arrow" />
                  </>
                )}
              </button>
            </form>

            <div className="auth-switch">
              {mode === 'login' && registrationOpen && (
                <>
                  {isVi ? 'Chưa có tài khoản?' : 'New to CNETLAB?'}{' '}
                  <button type="button" className="link" onClick={() => switchMode('register')} data-testid="switch-register">
                    {isVi ? 'Đăng ký miễn phí' : 'Create a free account'}
                  </button>
                </>
              )}
              {mode !== 'login' && (
                <>
                  {mode === 'register' ? (isVi ? 'Đã có tài khoản?' : 'Already have an account?') : ''}{' '}
                  <button type="button" className="link" onClick={() => switchMode('login')}>
                    {mode === 'register' ? (isVi ? 'Đăng nhập' : 'Sign in') : isVi ? '← Quay lại đăng nhập' : '← Back to sign in'}
                  </button>
                </>
              )}
            </div>

            {mode !== 'forgot' && providers?.google && (
              <p className="auth-legal">
                {isVi ? 'Khi tiếp tục với Google, bạn đồng ý với ' : 'By continuing with Google you agree to the '}
                <a href="#/terms" target="_blank" rel="noopener">
                  {isVi ? 'Điều khoản sử dụng' : 'Terms of Use'}
                </a>
                {isVi ? ' và ' : ' and '}
                <a href="#/privacy" target="_blank" rel="noopener">
                  {isVi ? 'Chính sách bảo mật' : 'Privacy Policy'}
                </a>
                .
              </p>
            )}
          </section>
        </main>
      </div>

      <footer className="auth-footer">
        <div className="auth-footer-links">
          <a href="#/terms">{isVi ? 'Điều khoản' : 'Terms'}</a>
          <span aria-hidden="true">·</span>
          <a href="#/privacy">{isVi ? 'Bảo mật' : 'Privacy'}</a>
          <span aria-hidden="true">·</span>
          <span>© {new Date().getFullYear()} CNETLAB</span>
        </div>
        <p className="auth-footer-note">
          {isVi
            ? 'Nền tảng mô phỏng độc lập, không liên kết với Cisco Systems, Inc.'
            : 'Independent simulator, not affiliated with Cisco Systems, Inc.'}
        </p>
      </footer>
    </div>
  );
}

/** Landing page for the emailed reset link (#/reset-password?token=…). */
export function ResetPasswordView({ token, onDone }: { token: string; onDone: () => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const ids = useId();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const reducedMotion = useReducedMotion();
  const pwRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLInputElement | null>(null);

  const rules = passwordRules(password, isVi);
  const issues = passwordIssues(password, isVi);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issues.length) {
      setError((isVi ? 'Mật khẩu cần ' : 'Password needs ') + issues.join(', ') + '.');
      pwRef.current?.focus();
      return;
    }
    if (password !== confirm) {
      setError(isVi ? 'Mật khẩu nhập lại không khớp.' : 'Passwords do not match.');
      confirmRef.current?.focus();
      return;
    }
    setBusy(true);
    const res = await apiClient.resetPassword(token, password);
    setBusy(false);
    if (res.ok) setDone(true);
    else setError(res.message);
  };

  return (
    <div className="auth-screen single">
      <LoginTopologyCanvas paused={reducedMotion} />
      <div className="auth-grid-floor" aria-hidden="true" />
      <div className="auth-aurora auth-aurora-a" aria-hidden="true" />
      <header className="auth-topbar">
        <a href="#/dashboard" className="auth-brand-link" aria-label="CNETLAB" translate="no">
          <CnetLogoMark size={46} />
          <CnetWordmark />
        </a>
        <a href="#/login" className="auth-chip-btn">
          ← {isVi ? 'Đăng nhập' : 'Sign in'}
        </a>
      </header>
      <main className="auth-main">
        <section className="auth-card" aria-labelledby={`${ids}-t`}>
          <span className="auth-card-beam" aria-hidden="true" />
          <div className="auth-card-head">
            <div className="auth-card-logo">
              <CnetLogoMark size={60} />
            </div>
            <h1 id={`${ids}-t`}>{isVi ? 'Đặt mật khẩu mới' : 'Choose a new password'}</h1>
          </div>
          {done ? (
            <>
              <div className="auth-alert ok" role="status">
                <AuthIcon kind="check" />
                <span>{isVi ? 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.' : 'Password changed. Sign in with your new password.'}</span>
              </div>
              <button type="button" className="auth-submit" onClick={onDone}>
                <span>{isVi ? 'Đến trang đăng nhập' : 'Go to sign in'}</span>
                <AuthIcon kind="arrow" />
              </button>
            </>
          ) : (
            <form className="auth-form" onSubmit={submit}>
              {error && (
                <div className="auth-alert error" role="alert">
                  <AuthIcon kind="alert" />
                  <span>{error}</span>
                </div>
              )}
              <PasswordField
                id={`${ids}-p1`}
                name="new-password"
                label={isVi ? 'Mật khẩu mới' : 'New password'}
                placeholder="••••••••"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                inputRef={pwRef}
              />
              {password.length > 0 && (
                <ul className="auth-pw-rules" aria-live="polite">
                  {rules.map((r) => (
                    <li key={r.label} className={r.ok ? 'ok' : ''}>
                      <span className="auth-pw-dot" aria-hidden="true" />
                      {r.label}
                    </li>
                  ))}
                </ul>
              )}
              <PasswordField
                id={`${ids}-p2`}
                name="confirm-password"
                label={isVi ? 'Nhập lại mật khẩu' : 'Confirm password'}
                placeholder="••••••••"
                value={confirm}
                onChange={setConfirm}
                autoComplete="new-password"
                inputRef={confirmRef}
              />
              <button type="submit" className="auth-submit" disabled={busy || !token} aria-busy={busy}>
                {busy ? (
                  <>
                    <span className="auth-btn-spinner" aria-hidden="true" />
                    <span>{isVi ? 'Đang lưu…' : 'Saving…'}</span>
                  </>
                ) : (
                  <span>{isVi ? 'Lưu mật khẩu' : 'Save password'}</span>
                )}
              </button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}

/** Finishes Google sign-in: trades the one-time code for a session, then continues to `next`. */
export function OAuthCallbackView({ code, next, onFailed }: { code: string; next: string; onFailed: (error: string) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const completeOAuth = useAuth((s) => s.completeOAuth);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ok = code ? await completeOAuth(code) : false;
      if (cancelled) return;
      if (ok) window.location.replace(/^#\/[\w\-/?=&%.]*$/.test(next) ? next : '#/dashboard');
      else onFailed('google_state');
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  return (
    <div className="auth-screen single">
      <LoginTopologyCanvas paused={reducedMotion} />
      <div className="auth-grid-floor" aria-hidden="true" />
      <main className="auth-main">
        <section className="auth-card auth-card-center" role="status" aria-live="polite">
          <span className="auth-card-beam" aria-hidden="true" />
          <div className="auth-card-logo">
            <CnetLogoMark size={44} />
          </div>
          <div className="auth-spinner" aria-hidden="true" />
          <p className="auth-subtitle">{isVi ? 'Đang hoàn tất đăng nhập Google…' : 'Finishing Google sign-in…'}</p>
        </section>
      </main>
    </div>
  );
}
