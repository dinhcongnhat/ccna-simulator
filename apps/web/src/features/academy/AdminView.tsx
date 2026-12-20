import { useEffect, useState } from 'react';
import {
  apiClient,
  type AdminAnalyticsDto,
  type AuditEventDto,
  type AuthUser,
} from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';

export function AdminView() {
  const locale = useUiPrefs((s) => s.locale);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [apiHealth, setApiHealth] = useState<{ online: boolean; text: string }>({
    online: false,
    text: 'Checking backend API…',
  });
  const [email, setEmail] = useState('admin@network-academy.local');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalyticsDto | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEventDto[]>([]);

  const loadProtectedData = async () => {
    const me = await apiClient.me();
    if (!me.ok) {
      setUser(null);
      return;
    }
    setUser(me.data);
    if (me.data.role === 'admin' || me.data.role === 'instructor' || me.data.role === 'editor') {
      const [an, au] = await Promise.all([apiClient.getAdminAnalytics(), apiClient.getAuditEvents()]);
      if (an.ok) setAnalytics(an.data);
      if (au.ok) setAuditLogs(au.data);
    }
  };

  useEffect(() => {
    let ignore = false;
    apiClient.health().then((res) => {
      if (ignore) return;
      if (res.ok) {
        setApiHealth({ online: true, text: `Online · ${res.data.database} · Grader: ${res.data.grader}` });
        void loadProtectedData();
      } else {
        setApiHealth({ online: false, text: res.message });
      }
    });
    return () => {
      ignore = true;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const res = await apiClient.login(email, password);
    if (!res.ok) {
      setAuthError(res.message);
      return;
    }
    apiClient.setToken(res.data.token);
    setUser(res.data.user);
    setPassword('');
    await loadProtectedData();
  };

  const handleExportCsv = () => {
    if (!analytics) return;
    const rows = [
      ['metric', 'value'],
      ['totalUsers', String(analytics.totalUsers)],
      ['totalLessons', String(analytics.totalLessons)],
      ['totalQuestions', String(analytics.totalQuestions)],
      ['publishedLabTemplates', String(analytics.publishedLabTemplates)],
      ['examAttemptsCount', String(analytics.examAttemptsCount)],
      ['labSubmissionsCount', String(analytics.labSubmissionsCount)],
      ['avgExamScaledScore', String(analytics.avgExamScaledScore)],
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'academy-analytics.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="academy-page" data-testid="admin-view">
      <div className="page-header">
        <div>
          <h1>{locale === 'vi' ? 'Quản trị hệ thống, RBAC & Kiểm duyệt nội dung' : 'Admin, RBAC & Content Moderation'}</h1>
          <p className="muted">
            {locale === 'vi'
              ? 'Xác thực ASP.NET Core API, phân quyền learner/instructor/editor/admin, nhật ký kiểm toán và báo cáo tổng hợp.'
              : 'ASP.NET Core API authentication, RBAC role enforcement, content provenance audit, and aggregate analytics.'}
          </p>
        </div>
        <span className={`pill-meta ${apiHealth.online ? 'save-saved' : 'save-unsaved'}`}>
          API: {apiHealth.text}
        </span>
      </div>

      {!user ? (
        <form className="panel-card auth-card" onSubmit={(e) => void handleLogin(e)}>
          <h2>{locale === 'vi' ? 'Đăng nhập quản trị / giảng viên' : 'Sign In (Academy API)'}</h2>
          <p className="small muted">
            {locale === 'vi'
              ? 'Mọi quyền quản trị và xuất bản được kiểm tra nghiêm ngặt ở backend ASP.NET Core, không dựa vào route guard frontend.'
              : 'All admin/editor permissions and entity ownership checks are enforced server-side in ASP.NET Core.'}
          </p>
          <div className="form-stack">
            <label>
              Email
              <input
                type="email"
                name="email"
                autoComplete="username"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              {locale === 'vi' ? 'Mật khẩu' : 'Password'}
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {authError && (
              <div className="dc-alert dc-alert-error" role="alert">
                {authError}
              </div>
            )}
            <button type="submit" className="btn-primary">
              {locale === 'vi' ? 'Đăng nhập' : 'Sign In'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="panel-card panel-head-row">
            <div>
              <strong>{user.displayName}</strong> ({user.email}) · Role: <span className="tag">{user.role}</span>
            </div>
            <div className="insp-btn-row">
              {analytics && (
                <button type="button" className="btn-sm" onClick={handleExportCsv}>
                  {locale === 'vi' ? 'Xuất CSV báo cáo' : 'Export Analytics CSV'}
                </button>
              )}
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  apiClient.setToken(null);
                  setUser(null);
                  setAnalytics(null);
                  setAuditLogs([]);
                }}
              >
                {locale === 'vi' ? 'Đăng xuất' : 'Sign Out'}
              </button>
            </div>
          </div>

          {analytics && (
            <div className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">Users</span>
                <strong className="kpi-value num">{analytics.totalUsers}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Questions</span>
                <strong className="kpi-value num">{analytics.totalQuestions}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Exam Attempts</span>
                <strong className="kpi-value num">{analytics.examAttemptsCount}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Lab Submissions</span>
                <strong className="kpi-value num">{analytics.labSubmissionsCount}</strong>
              </div>
            </div>
          )}

          <section className="panel-card">
            <h2>{locale === 'vi' ? 'Nhật ký kiểm toán (Audit Log)' : 'Audit Events'}</h2>
            {auditLogs.length === 0 ? (
              <p className="muted small">No audit events recorded yet.</p>
            ) : (
              <table className="academy-table">
                <thead>
                  <tr>
                    <th scope="col">Time (UTC)</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((ev) => (
                    <tr key={ev.id}>
                      <td className="num">{ev.createdAtUtc}</td>
                      <td>{ev.actorEmail}</td>
                      <td>
                        <span className="tag">{ev.action}</span>
                      </td>
                      <td>
                        {ev.entityType}:{ev.entityId}
                      </td>
                      <td>{ev.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
