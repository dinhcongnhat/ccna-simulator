import { PageLoad } from '../../components/PageLoad';
import { useState } from 'react';
import { LLM_PROVIDERS } from '@ccna-sim/ai-gateway';
import { DayChart, filled, Range, Ranking } from './charts';
import type { GoogleReport, Row, TrafficDay, TrafficReport } from './types';
import { Figures, Module, number, Problem, useLoad, useT } from './ui';

const SOURCES = ['site', 'analytics', 'search'] as const;

export function Traffic() {
  const { t } = useT();
  const [source, pick] = useState<(typeof SOURCES)[number]>('site');
  const [days, range] = useState(28);
  return (
    <Module
      id="traffic"
      title={t('Lưu lượng', 'Traffic')}
      actions={
        <>
          <div className="segmented-control" role="group" aria-label={t('Nguồn số liệu', 'Source')}>
            {SOURCES.map((s) => (
              <button key={s} type="button" data-testid={'traffic-' + s} aria-pressed={s === source} className={s === source ? 'active' : ''} onClick={() => pick(s)}>
                {s === 'site' ? t('Máy chủ', 'Server') : s === 'analytics' ? 'GA4' : 'Search Console'}
              </button>
            ))}
          </div>
          <Range days={days} pick={range} />
        </>
      }
    >
      {source === 'site' ? <Site days={days} /> : <Reports key={source} source={source} days={days} />}
    </Module>
  );
}

type Measure = 'visitors' | 'views' | 'requests' | 'limited' | 'refused' | 'failed' | 'provider';
const PROVIDER_FAULTS: Record<string, [vi: string, en: string]> = {
  PROVIDER_BUSY: ['đang bận', 'busy'],
  UPSTREAM_TIMEOUT: ['quá chậm', 'too slow'],
  PROVIDER_UNREACHABLE: ['không kết nối được', 'unreachable'],
  EMPTY_ANSWER: ['trả lời rỗng', 'empty answer'],
  NOT_AN_API: ['sai địa chỉ API', 'wrong address'],
  UPSTREAM_ERROR: ['lỗi khác', 'other fault'],
};

function Site({ days }: { days: number }) {
  const { vi, t } = useT();
  const { data, error, reload } = useLoad<TrafficReport>('/admin/traffic?days=' + days);
  const [shown, show] = useState<Measure>('visitors');
  const measures: [Measure, string, string?][] = [
    ['visitors', t('Khách', 'Visitors'), t('cộng theo ngày', 'summed per day')],
    ['views', t('Lượt xem trang', 'Page views')],
    ['requests', t('Request', 'Requests')],
    ['limited', t('Bị giới hạn (429)', 'Rate limited (429)')],
    ['refused', t('WAF và quyền chặn (403)', 'Refused by WAF or role (403)')],
    ['failed', t('Lỗi máy chủ (5xx)', 'Server errors (5xx)')],
    ['provider', t('Lỗi nhà cung cấp AI', 'AI provider faults'), t('key riêng của học viên', 'own keys of learners')],
  ];
  const sum = (key: keyof TrafficDay) => (data?.days ?? []).reduce((n, d) => n + Number(d[key] ?? 0), 0);
  const device = (key: string) => (key === 'phone' ? t('Điện thoại', 'Phone') : key === 'computer' ? t('Máy tính', 'Computer') : key);
  const fault = (key: string) => {
    const [provider = '', code = ''] = key.split(' ');
    return `${LLM_PROVIDERS.find((p) => p.id === provider)?.shortName ?? provider}: ${PROVIDER_FAULTS[code] ? t(...PROVIDER_FAULTS[code]) : code}`;
  };
  const language = (key: string) => (key === 'vi' ? 'Tiếng Việt' : key === 'en' ? 'English' : key);
  return (
    <>
      <Problem error={error} reload={reload} />
      <Figures
        items={[
          [t('Đang truy cập', 'Active now'), data ? number(data.activeNow, vi) : '–', t('5 phút gần nhất', 'last 5 minutes')],
          ...measures.map(([key, label, note]): [string, React.ReactNode, string?] => [
            label,
            <button key={key} type="button" aria-pressed={key === shown} aria-label={label} onClick={() => show(key)}>{data ? number(sum(key), vi) : '–'}</button>,
            note,
          ]),
          [t('Dữ liệu gửi đi', 'Data sent'), data ? number(data.totals.bytes / 1e9, vi, 2) + ' GB' : '–'],
        ]}
      />
      <section className="panel-card">
        <DayChart label={measures.find((m) => m[0] === shown)![1]} points={(data?.days ?? []).map((d) => ({ day: d.day, value: d[shown] ?? 0 }))} />
      </section>
      <div className="admin-pair">
        <Ranking title={t('Trang được xem', 'Pages viewed')} rows={data?.views} name={(key) => '/' + (key === 'home' ? '' : key)} />
        <Ranking title={t('Đến từ', 'Coming from')} rows={data?.from} empty={t('Chưa có trang web nào dẫn tới.', 'No referring website yet.')} />
        <Ranking title={t('Thiết bị', 'Devices')} rows={data?.devices} name={device} />
        <Ranking title={t('Ngôn ngữ', 'Languages')} rows={data?.languages} name={language} />
        <Ranking title={t('Kết quả request', 'Request results')} rows={data?.requests} name={(key) => (key === 'ok' ? t('Thành công', 'Successful') : key)} />
        <Ranking title={t('Lỗi nhà cung cấp AI', 'AI provider faults')} rows={data?.providers} empty={t('Không có lỗi nào.', 'No faults.')} name={fault} />
      </div>
    </>
  );
}

const iso = (day: string) => (day.length === 8 ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}` : day);

function Reports({ source, days }: { source: 'analytics' | 'search'; days: number }) {
  const { vi, t } = useT();
  const [fresh, again] = useState(0);
  const { data, error, loading, reload } = useLoad<GoogleReport>(`/admin/google/${source}?days=${days}${fresh ? '&fresh=true&n=' + fresh : ''}`);
  const [shown, show] = useState(0);
  if (error) return <Problem error={error} reload={reload} />;
  if (!data) return <PageLoad />;
  if (data.error === 'NOT_CONFIGURED')
    return (
      <section className="panel-card" data-testid="google-missing">
        <h2>{t(`Chưa kết nối ${source === 'search' ? 'Search Console' : 'GA4'}`, `${source === 'search' ? 'Search Console' : 'GA4'} is not connected`)}</h2>
        <a className="btn-primary" style={{ alignSelf: 'start' }} href="#/admin/google">{t('Kết nối', 'Connect')}</a>
      </section>
    );
  const refresh = <button type="button" className="btn-sm" disabled={loading} onClick={() => again((n) => n + 1)}>{t('Lấy số mới', 'Refresh')}</button>;
  if (data.error)
    return (
      <p role="alert" className="admin-notice bad">
        <span>Google: {data.error}</span>
        {refresh}
      </p>
    );
  const table = (name: string): Row[] => data.tables[name] ?? [];
  const list = (name: string) => table(name).map((r) => ({ key: r.key, count: r.values[0] ?? 0 }));
  const totals = table('totals')[0]?.values ?? [];
  const labels = source === 'search' ? [t('Lượt nhấp', 'Clicks'), t('Lượt hiển thị', 'Impressions')] : [t('Người dùng', 'Users'), t('Phiên', 'Sessions'), t('Lượt xem', 'Views')];
  const value = (n: number | undefined) => (n === undefined ? '0' : number(n, vi));
  return (
    <>
      <Figures
        items={[
          ...(source === 'analytics' ? [[t('Đang truy cập', 'Active now'), value(table('now')[0]?.values[0]), t('30 phút gần nhất', 'last 30 minutes')] as [string, string, string]] : []),
          ...labels.map((label, i): [string, React.ReactNode] => [label, <button key={i} type="button" aria-pressed={i === shown} aria-label={label} onClick={() => show(i)}>{value(totals[i])}</button>]),
          ...(source === 'search'
            ? ([['CTR', number((totals[2] ?? 0) * 100, vi, 1) + '%'], [t('Vị trí trung bình', 'Average position'), number(totals[3] ?? 0, vi, 1)]] as [string, string][])
            : []),
        ]}
      />
      <section className="panel-card">
        <DayChart label={labels[shown]!} points={filled(table('days').map((r) => ({ day: iso(r.key), value: r.values[shown] ?? 0 })))} />
        <div className="admin-actions">
          {refresh}
          <small className="muted">{source === 'search' ? t('Search Console chậm khoảng 2 ngày.', 'Search Console is about 2 days behind.') : t('GA4 mặc định đo lượt xem không dùng cookie. Số liệu có thể khác bộ đếm máy chủ.', 'GA4 measures views without cookies by default. Reports may differ from server counts.')}</small>
        </div>
      </section>
      {source === 'search' ? (
        <>
          <Searches title={t('Từ khóa', 'Queries')} rows={table('queries')} />
          <Searches title={t('Trang', 'Pages')} rows={table('pages')} />
          <section className="panel-card">
            <h2>Sitemap</h2>
            {table('sitemaps').length ? (
              <ul className="admin-checks">
                {table('sitemaps').map((r) => (
                  <li key={r.key}><code>{r.key}</code><span>{t(`${r.values[0] ?? 0} lỗi · ${r.values[1] ?? 0} cảnh báo`, `${r.values[0] ?? 0} errors · ${r.values[1] ?? 0} warnings`)}</span></li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t('Chưa gửi sitemap. Gửi https://onenetlab.com/sitemap.xml trong Search Console.', 'No sitemap yet. Submit https://onenetlab.com/sitemap.xml in Search Console.')}</p>
            )}
          </section>
        </>
      ) : (
        <div className="admin-pair">
          <Ranking title={t('Trang', 'Pages')} rows={list('pages')} />
          <Ranking title={t('Kênh', 'Channels')} rows={list('channels')} />
          <Ranking title={t('Quốc gia', 'Countries')} rows={list('countries')} />
        </div>
      )}
    </>
  );
}

function Searches({ title, rows }: { title: string; rows: Row[] }) {
  const { vi, t } = useT();
  return (
    <section className="panel-card">
      <h2>{title}</h2>
      {rows.length ? (
        <div className="admin-scroll">
          <table className="academy-table">
            <thead><tr><th>{title}</th><th>{t('Nhấp', 'Clicks')}</th><th>{t('Hiển thị', 'Impressions')}</th><th>CTR</th><th>{t('Vị trí', 'Position')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td style={{ overflowWrap: 'anywhere' }}>{r.key}</td>
                  <td className="num">{number(r.values[0] ?? 0, vi)}</td>
                  <td className="num">{number(r.values[1] ?? 0, vi)}</td>
                  <td className="num">{number((r.values[2] ?? 0) * 100, vi, 1)}%</td>
                  <td className="num">{number(r.values[3] ?? 0, vi, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{t('Chưa có số liệu.', 'No data yet.')}</p>
      )}
    </section>
  );
}
