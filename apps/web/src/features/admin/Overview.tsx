import type { ReactNode } from 'react';
import { DayChart } from './charts';
import type { AuditEvent, Integrations, Numbers, Settings, TrafficReport } from './types';
import { Figures, Module, number, Problem, State, useLoad, useT, when } from './ui';

export function Overview() {
  const { vi, t } = useT();
  const numbers = useLoad<Numbers>('/admin/analytics');
  const traffic = useLoad<TrafficReport>('/admin/traffic?days=28');
  const settings = useLoad<Settings>('/admin/settings');
  const services = useLoad<Integrations>('/admin/integrations');
  const log = useLoad<{ items: AuditEvent[] }>('/admin/audit');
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
          [t('Đang truy cập', 'Active now'), n(traffic.data?.activeNow)],
          [t('Khách hôm nay', 'Visitors today'), n(today?.visitors)],
          [t('Người dùng', 'Users'), n(numbers.data?.totalUsers), numbers.data && t(`+${n(numbers.data?.newUsers)} trong 7 ngày`, `+${n(numbers.data?.newUsers)} in 7 days`)],
          [t('Câu hỏi Nori hôm nay', 'Nori questions today'), n(today?.questions)],
          [t('Lab học viên', 'Learner labs'), n(numbers.data?.learnerLabs)],
          [t('Lượt thi', 'Exam attempts'), n(numbers.data?.examAttemptsCount), numbers.data && t(`Điểm trung bình ${n(numbers.data?.avgExamScaledScore)}`, `Average score ${n(numbers.data?.avgExamScaledScore)}`)],
        ]}
      />
      <section className="panel-card">
        <Problem error={traffic.error} reload={traffic.reload} />
        <DayChart label={t('Khách mỗi ngày', 'Visitors per day')} points={(traffic.data?.days ?? []).map((d) => ({ day: d.day, value: d.visitors }))} />
        <a href="#/admin/traffic">{t('Xem lưu lượng', 'See traffic')} →</a>
      </section>
      <div className="admin-pair">
        <section className="panel-card" data-testid="integration-status">
          <h2>{t('Kết nối', 'Connections')}</h2>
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
        <section className="panel-card">
          <h2>{t('Thay đổi gần đây', 'Recent changes')}</h2>
          <Problem error={log.error} reload={log.reload} />
          <ul className="admin-checks">
            {log.data?.items?.slice(0, 6).map((e) => (
              <li key={e.id}>
                <span style={{ overflowWrap: 'anywhere' }}>{e.summary || e.action}</span>
                <small className="muted">{when(e.createdAtUtc)}</small>
              </li>
            ))}
          </ul>
          <a href="#/admin/log">{t('Xem nhật ký', 'See the log')} →</a>
        </section>
      </div>
    </Module>
  );
}
