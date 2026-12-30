import { useState, type FormEvent } from 'react';
import { loadSite } from '../../state/site';
import type { GoogleReport, Integrations, Settings } from './types';
import { apiClient } from '../../services/apiClient';
import { Module, Problem, send, State, useLoad, useT, useWork } from './ui';

export function Google() {
  const { t } = useT();
  const { data, error, reload } = useLoad<Settings>('/admin/settings');
  const services = useLoad<Integrations>('/admin/integrations');
  return (
    <Module id="google" title={t('Kết nối Google', 'Google')}>
      <Problem error={error} reload={reload} />
      {data?.values && <Form key={JSON.stringify(data)} settings={data} reload={reload} />}
      {services.data && (
        <section className="panel-card">
          <h2>{t('Đăng nhập bằng Google', 'Google sign-in')} <State on={services.data.google} yes={t('Đã bật', 'On')} no={t('Chưa bật', 'Off')} /></h2>
          {services.data.error && <p className="muted">{services.data.error}</p>}
          <p>Callback: <code>{services.data.callback}</code></p>
          <small className="muted">{t('Client ID và secret nằm trong file .env của máy chủ.', 'The client ID and secret are in the .env file of the server.')}</small>
        </section>
      )}
    </Module>
  );
}

function Form({ settings, reload }: { settings: Settings; reload: () => void }) {
  const { t } = useT();
  const { run, busy, line, say } = useWork();
  const v = settings.values;
  const [key, setKey] = useState('');
  const [results, tell] = useState<[string, string | null][]>();
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const next: Record<string, string> = Object.fromEntries(['GA4_MEASUREMENT_ID', 'GA4_PROPERTY_ID', 'GSC_SITE', 'GSC_VERIFICATION_FILE'].map((n) => [n, String(form.get(n)).trim()]));
    if (key.trim()) next.GOOGLE_SERVICE_KEY = key.trim();
    void run(() => send('PUT', '/admin/settings', next), t('Đã lưu.', 'Saved.'), () => {
      setKey('');
      void loadSite(true);
      if (key.trim()) reload();
    });
  };
  const check = () =>
    run(async () => {
      const ask = (source: string) => apiClient.request<GoogleReport>(`/admin/google/${source}?days=7&fresh=true`);
      const [ga, gsc] = await Promise.all([ask('analytics'), ask('search')]);
      const word = (r: typeof ga) => (!r.ok ? r.message : r.data.error === 'NOT_CONFIGURED' ? t('chưa điền đủ', 'not filled in') : r.data.error);
      tell([['GA4', word(ga)], ['Search Console', word(gsc)]]);
      say(undefined);
      return { ok: true, data: undefined };
    }, t('Đã kiểm tra.', 'Checked.'));
  return (
    <form className="panel-card" onSubmit={save} data-testid="google-settings">
      <h2>{t('GA4 và Search Console', 'GA4 and Search Console')}</h2>
      {line}
      <div className="admin-form">
        <label>
          GA4 Measurement ID
          <input name="GA4_MEASUREMENT_ID" pattern="G-[A-Z0-9]{4,20}" placeholder="G-XXXXXXXXXX" spellCheck={false} defaultValue={v.GA4_MEASUREMENT_ID} />
          <small>{t('Mặc định đo lượt xem không dùng cookie. Khách có thể tắt trong Chính sách quyền riêng tư.', 'Measures views without cookies by default. Visitors can turn it off in the privacy policy.')}</small>
        </label>
        <label>
          GA4 Property ID
          <input name="GA4_PROPERTY_ID" pattern="[0-9]{4,15}" placeholder="123456789" inputMode="numeric" defaultValue={v.GA4_PROPERTY_ID} />
          <small>{t('Đọc báo cáo về trang quản trị.', 'Reads reports into this page.')}</small>
        </label>
        <label>
          {t('Trang trong Search Console', 'Search Console property')}
          <input name="GSC_SITE" placeholder="sc-domain:onenetlab.com" spellCheck={false} defaultValue={v.GSC_SITE} />
          <small>{t('Hoặc https://onenetlab.com/', 'Or https://onenetlab.com/')}</small>
        </label>
        <label>
          {t('Tên tệp xác minh', 'Verification file name')}
          <input name="GSC_VERIFICATION_FILE" pattern="google[0-9a-f]{8,40}\.html" placeholder="google0123456789abcdef.html" spellCheck={false} defaultValue={v.GSC_VERIFICATION_FILE} />
          <small>{t('Chỉ cần nếu chưa xác minh tên miền.', 'Only if the domain is not verified yet.')}</small>
        </label>
        <label className="wide">
          {t('Khóa service account (JSON)', 'Service account key (JSON)')}
          <textarea rows={4} spellCheck={false} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} data-testid="google-key"
            placeholder={settings.serviceAccount ? t('Đã lưu. Dán khóa khác để thay.', 'Saved. Paste another key to replace it.') : '{ "type": "service_account", … }'} />
          <small>{settings.serviceAccount ? <>{t('Đang dùng', 'In use')}: <code data-testid="google-account">{settings.serviceAccount}</code></> : t('Được mã hóa khi lưu và không hiện lại.', 'Encrypted when saved and never shown again.')}</small>
        </label>
      </div>
      <div className="admin-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{t('Lưu', 'Save')}</button>
        <button type="button" disabled={busy} onClick={() => void check()}>{t('Kiểm tra kết nối', 'Check connection')}</button>
        {settings.serviceAccount && (
          <button type="button" className="btn-sm" disabled={busy} onClick={() => window.confirm(t('Gỡ khóa? Báo cáo GA4 và Search Console sẽ dừng.', 'Remove the key? GA4 and Search Console reports will stop.')) && void run(() => send('PUT', '/admin/settings', { GOOGLE_SERVICE_KEY: null }), '', reload)}>{t('Gỡ khóa', 'Remove key')}</button>
        )}
      </div>
      {results && (
        <ul className="admin-checks" data-testid="google-results">
          {results.map(([name, problem]) => <li key={name}><strong>{name}</strong><span style={{ overflowWrap: 'anywhere' }}>{problem ?? t('Kết nối được', 'Connected')}</span></li>)}
        </ul>
      )}
      <details>
        <summary>{t('Cách lấy các giá trị này', 'Where to find these values')}</summary>
        <ol className="admin-steps">
          <li>{t('Trong Google Analytics, tạo luồng dữ liệu Web cho onenetlab.com và chép Measurement ID. Property ID nằm ở Quản trị → Chi tiết tài sản.', 'In Google Analytics create a Web data stream for onenetlab.com and copy the Measurement ID. The Property ID is under Admin → Property details.')}</li>
          <li>{t('Trong luồng đó, mở Đo lường nâng cao và tắt “Thay đổi trang dựa trên sự kiện lịch sử trình duyệt”, vì website đã tự gửi lượt xem.', 'In that stream open Enhanced measurement and turn off “Page changes based on browser history events”: the site sends views itself.')}</li>
          <li>{t('Trong Google Cloud, bật Google Analytics Data API và Google Search Console API, tạo service account rồi tải khóa JSON.', 'In Google Cloud enable the Google Analytics Data API and the Google Search Console API, create a service account and download a JSON key.')}</li>
          <li>{t('Thêm email của service account vào GA4 với quyền Người xem, và vào Search Console với quyền Bị hạn chế.', 'Add the email of the service account to GA4 as Viewer and to Search Console with Restricted access.')}</li>
          <li>{t('Trong Search Console, gửi sitemap https://onenetlab.com/sitemap.xml.', 'In Search Console submit the sitemap https://onenetlab.com/sitemap.xml.')}</li>
        </ol>
      </details>
    </form>
  );
}
