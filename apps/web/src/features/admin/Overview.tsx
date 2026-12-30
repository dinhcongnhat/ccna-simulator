import { useState, type ReactNode } from 'react';
import { MetricRing } from '../../components/MetricRing';
import { DayChart, Range } from './charts';
import type { AuditEvent, Integrations, Numbers, Settings, TrafficReport } from './types';
import { Figures, Module, number, Problem, State, useLoad, useT, when } from './ui';

export function Overview() {
  const { vi, t } = useT();
  const [days, range] = useState(28);
  const [googleOnly, choose] = useState(true);
  const numbers = useLoad<Numbers>('/admin/analytics');
  const traffic = useLoad<TrafficReport>('/admin/traffic?days=' + days);
  const settings = useLoad<Settings>('/admin/settings');
  const services = useLoad<Integrations>('/admin/integrations');
  const query = googleOnly ? '?action=AUTH_LOGIN_GOOGLE' : '';
  const log = useLoad<{ items: AuditEvent[] }>('/admin/audit' + query);
  const google = numbers.data?.googleSignIns;
  const password = numbers.data?.passwordSignIns;
  const total = google === undefined || password === undefined ? undefined : google + password;
  const n = (value?: number) => (value === undefined ? '–' : number(value, vi));
  const today = traffic.data?.days?.at(-1);
  const set = settings.data?.values;
  const checks: [string, boolean, string, ReactNode?][] = set
    ? [
        [t('Nori AI', 'Nori AI'), Boolean(settings.data?.aiKey) && set.ACADEMY_AI_ENABLED === 'true', '#/admin/nori'],
        [t('Đăng nhập bằng Google', 'Google sign-in'), Boolean(services.data?.google), '', services.data?.error],
        [t('Mở đăng ký tài khoản', 'Registration open'), set.ACADEMY_ALLOW_REGISTRATION === 'true', '#/admin/users'],
        [t('Thẻ Google Analytics 4', 'Google Analytics 4 tag'), Boolean(set.GA4_MEASUREMENT_ID), '#/admin/google'],
        [t('Báo cáo GA4', 'GA4 reports'), Boolean(set.GA4_PROPERTY_ID && settings.data?.serviceAccount), '#/admin/google'],
        [t('Báo cáo Search Console', 'Search Console reports'), Boolean(set.GSC_SITE && settings.data?.serviceAccount), '#/admin/google'],
      ]
    : [];
  return (
    <Module id="overview" title={t('Tổng quan', 'Overview')}>
      <Problem error={numbers.error} reload={numbers.reload} />
      <Figures
        items={[
          [t('Đang truy cập', 'Active now'), n(traffic.data?.activeNow), t('Trong 5 phút qua', 'In the last 5 minutes'), 'tools'],
          [t('Người dùng', 'Users'), n(numbers.data?.totalUsers), numbers.data && t(`+${n(numbers.data.newUsers)} trong 7 ngày`, `+${n(numbers.data.newUsers)} in 7 days`), 'people'],
          [t('Lab học viên', 'Learner labs'), n(numbers.data?.learnerLabs), t('Đã lưu trên hệ thống', 'Saved on the server'), 'ip'],
          [t('Lượt thi', 'Exam attempts'), n(numbers.data?.examAttemptsCount), numbers.data && t(`Điểm trung bình ${n(numbers.data.avgExamScaledScore)}`, `Average score ${n(numbers.data.avgExamScaledScore)}`), 'target'],
        ]}
      />
      <div className="admin-insights">
        <section className="panel-card">
          <div className="panel-head-row">
            <h2>{t('Lưu lượng truy cập', 'Site traffic')}</h2>
            <Range days={days} pick={range} />
          </div>
          <Problem error={traffic.error} reload={traffic.reload} />
          <DayChart label={t('Khách mỗi ngày', 'Visitors per day')} points={(traffic.data?.days ?? []).map((d) => ({ day: d.day, value: d.visitors }))} />
          <div className="panel-head-row admin-traffic-foot">
            <span>{t('Hôm nay', 'Today')} · {n(today?.visitors)} {t('khách', 'visitors')} · {n(today?.questions)} {t('câu hỏi Nori', 'Nori questions')}</span>
            <a href="#/admin/traffic">{t('Chi tiết', 'Details')}</a>
          </div>
        </section>
        <section className="panel-card admin-auth-chart">
          <h2>{t('Phương thức đăng nhập', 'Sign-in methods')}</h2>
          <small className="muted">{t('7 ngày gần nhất', 'Last 7 days')}</small>
          <MetricRing value={google ?? 0} total={total ?? 0}>
            <strong>{n(total)}</strong>
            <small>{t('lượt', 'sign-ins')}</small>
          </MetricRing>
          <div className="admin-legend"><span>Google</span><b>{n(google)}</b></div>
          <div className="admin-legend"><span>{t('Mật khẩu', 'Password')}</span><b>{n(password)}</b></div>
        </section>
      </div>
      <div className="admin-pair">
        <section className="panel-card">
          <div className="panel-head-row">
            <h2>{t('Hoạt động gần đây', 'Recent activity')}</h2>
            <select aria-label={t('Hoạt động', 'Activity')} value={googleOnly ? 'google' : 'all'} onChange={(e) => choose(e.target.value === 'google')}>
              <option value="google">{t('Đăng nhập Google', 'Google sign-ins')}</option>
              <option value="all">{t('Tất cả', 'All activity')}</option>
            </select>
          </div>
          <Problem error={log.error} reload={log.reload} />
          <ul className="admin-checks admin-feed" aria-busy={log.loading}>
            {!log.loading && log.data?.items?.slice(0, 6).map((e) => (
              <li key={e.id}>
                <span><strong>{e.actorEmail}</strong>
                  <small>{e.action === 'AUTH_LOGIN_GOOGLE' ? t('Đăng nhập bằng Google', 'Signed in with Google') : e.summary || e.action}</small>
                </span>
                <small className="muted">{when(e.createdAtUtc)}</small>
              </li>
            ))}
          </ul>
          {log.data && !log.loading && !log.data.items?.length && <p className="muted">{t('Chưa ghi nhận hoạt động.', 'No activity recorded.')}</p>}
          <a href={'#/admin/log' + query}>{t('Xem nhật ký', 'See the log')}</a>
        </section>
        <section className="panel-card" data-testid="integration-status">
          <h2>{t('Kết nối', 'Connections')}</h2>
          <Problem error={services.error} reload={services.reload} />
          <Problem error={settings.error} reload={settings.reload} />
          <ul className="admin-checks">
            {!!numbers.data?.pendingImportsCount && (
              <li>
                <span>{t(`${numbers.data.pendingImportsCount} câu hỏi chờ duyệt`, `${numbers.data.pendingImportsCount} questions to review`)}</span>
                <a href="#/admin/questions">{t('Duyệt', 'Review')}</a>
              </li>
            )}
            {checks.map(([label, on, to, note]) => (
              <li key={label}>
                <span>{label}{note && <small className="muted"> · {note}</small>}</span>
                <span className="admin-actions">
                  <State on={on} yes={t('Đã bật', 'On')} no={t('Chưa bật', 'Off')} />
                  {to && <a href={to}>{t('Cài đặt', 'Settings')}</a>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Module>
  );
}
