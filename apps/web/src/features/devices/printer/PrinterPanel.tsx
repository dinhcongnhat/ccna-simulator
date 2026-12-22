import { printPages, isRasterFile } from '@ccna-sim/engine';
import { readLocalFile } from '../pc/localFile';
import { useState } from 'react';
import type { HostProps } from '../shared';
import { Paper, officeError } from './OfficePanel';
import { Glyph } from '../../../components/Glyph';

export function PrinterPanel({ pc, isVi: vi, notify, ipForm }: HostProps & { ipForm: React.ReactNode }) {
  const p = pc.printerConfig!,
    service = pc.office,
    scanner = pc.scannerOnly;
  const [model, setModel] = useState(p.model),
    [location, setLocation] = useState(p.location),
    [duplex, setDuplex] = useState(p.duplex);
  const [paper, setPaper] = useState(service.document),
    [selected, select] = useState<number>();
  const job = service.output.find((j) => j.id === selected) ?? service.output[0];
  const paused = p.status === 'offline';
  const t = (v: string, e: string) => (vi ? v : e);
  const [tab, setTab] = useState(!pc.nic.ip ? 'network' : scanner ? 'scan' : 'print');
  const [page, setPage] = useState(0);
  const ip = pc.nic.ip?.address;
  const pages = job ? printPages(job.file, job.landscape).slice(job.first - 1, job.last) : [];
  const tabs = [
    ...(!scanner ? [['print', t('In', 'Print')]] : []),
    ['scan', t('Quét', 'Scan')],
    ['network', t('Mạng', 'Network')],
    ['config', t('Cài đặt', 'Settings')],
  ] as [string, string][];
  const issue = !pc.nic.isUp
    ? t('Chưa nối cáp', 'No link')
    : paused
      ? t('Tạm dừng', 'Paused')
      : !ip
        ? t('Chưa có IP', 'No IP')
        : !scanner && !p.paperTrayPercent
          ? t('Hết giấy', 'Out of paper')
          : '';
  return (
    <div className="printer-console">
      <section className="office-status" data-testid="printer-status-card">
        <div className="office-between">
          <strong>
            <Glyph name={scanner ? 'scan' : 'office'} /> {pc.hostname} · {p.model}
          </strong>
          <span className="device-badge" data-alert={!!issue}>
            {issue || t('Sẵn sàng', 'Ready')}
          </span>
        </div>
        <span>
          {ip ? (scanner ? 'http://' + ip + ':80/eSCL' : 'ipp://' + ip + ':631') : t('Mở Mạng để đặt IP', 'Set IP under Network')}{' '}
          {p.location && ' · ' + p.location}
        </span>
        {!scanner && (
          <div className="office-between">
            <progress value={p.paperTrayPercent} max={100} aria-label="Paper" />
            <small>
              {p.paperTrayPercent}/100 {t('tờ', 'sheets')} · {p.jobsCompleted} {t('lượt in', 'jobs')}
            </small>
          </div>
        )}
      </section>
      <div className="office-mode devcfg-mode-switch">
        {tabs.map(([key, name]) => (
          <button
            key={key}
            data-testid={'printer-' + key}
            type="button"
            className={key === tab ? 'active' : ''}
            aria-pressed={key === tab}
            onClick={() => setTab(key)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 'network' && (
        <>
          {ipForm}
          <small className="muted">{!scanner && 'IPP · 631   /   JetDirect · 9100   /   '}eSCL · 80</small>
        </>
      )}
      {tab === 'config' && (
        <form
          className="devcfg-section"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = service.configure({ model, location, duplex });
            notify(ok ? (vi ? 'Đã lưu' : 'Saved') : vi ? 'Kiểm tra tên máy' : 'Check model name');
          }}
        >
          <label className="devcfg-field">
            Model
            <input value={model} required maxLength={64} onChange={(e) => setModel(e.target.value)} />
          </label>
          <label className="devcfg-field">
            {vi ? 'Vị trí' : 'Location'}
            <input value={location} maxLength={80} onChange={(e) => setLocation(e.target.value)} />
          </label>
          {!scanner && (
            <label className="toolbar-check">
              <input type="checkbox" checked={duplex} onChange={(e) => setDuplex(e.target.checked)} />
              {vi ? 'Cho phép in hai mặt' : 'Allow duplex'}
            </label>
          )}
          <button className="btn-primary">{vi ? 'Lưu thông số' : 'Save settings'}</button>
        </form>
      )}
      {tab === 'scan' && (
        <section className="devcfg-section">
          <div className="office-between">
            <strong>{t('Mặt kính', 'Scanner bed')}</strong>
            <span>{service.document ? t('Có tài liệu', 'Loaded') : t('Trống', 'Empty')}</span>
          </div>
          <label className="devcfg-field">
            {vi ? 'Ảnh hoặc tệp TXT' : 'Choose image or text'} · 32 KB
            <input
              type="file"
              data-testid="scanner-file"
              accept="text/plain,image/png,image/jpeg,image/gif,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                e.target.value = '';
                try {
                  const data = await readLocalFile(file);
                  if (!isRasterFile(data) && data.length > 4096) throw Error();
                  setPaper(data);
                } catch {
                  notify(
                    vi ? 'Chọn ảnh tối đa 32 KB hoặc văn bản 4096 ký tự.' : 'Choose an image up to 32 KB or text up to 4096 characters.',
                  );
                }
              }}
            />
          </label>
          {isRasterFile(paper) ? (
            <Paper file={{ name: 'scan', content: paper }} />
          ) : (
            <label className="devcfg-field">
              {vi ? 'Nội dung cần quét' : 'Scanner glass'}
              <textarea
                rows={3}
                maxLength={4096}
                data-testid="scanner-input"
                value={paper}
                placeholder={vi ? 'Nhập nội dung trang cần quét…' : 'Enter the text to scan…'}
                onChange={(e) => setPaper(e.target.value)}
              />
            </label>
          )}
          <div className="web-actions">
            <button
              disabled={!paper.trim()}
              data-testid="scanner-load"
              className="btn-primary"
              onClick={() => {
                if (!service.setDocument(paper)) return notify(t('Tài liệu không hợp lệ', 'Invalid document'));
                notify(t('Đã đặt tài liệu. Mở In & quét trên PC để nhận tệp.', 'Document loaded. Use Print & Scan on the PC.'));
              }}
            >
              {vi ? 'Đặt tài liệu' : 'Load document'}
            </button>
            <button
              onClick={() => {
                service.setDocument('');
                setPaper('');
                notify(vi ? 'Đã lấy tài liệu' : 'Document removed');
              }}
            >
              {vi ? 'Lấy ra' : 'Remove'}
            </button>
          </div>
        </section>
      )}
      {(tab === 'print' || (scanner && tab === 'scan')) && (
        <section className="devcfg-section">
          <div className="web-actions">
            <button
              onClick={() => {
                service.pause(!paused);
                notify(paused ? t('Đã tiếp tục', 'Resumed') : t('Đã tạm dừng', 'Paused'));
              }}
            >
              {paused ? (vi ? 'Tiếp tục' : 'Resume') : vi ? 'Tạm dừng' : 'Pause'}
            </button>
            {!scanner && (
              <>
                <button
                  onClick={() => {
                    service.refill();
                    notify(vi ? 'Đã nạp giấy' : 'Tray refilled');
                  }}
                >
                  {vi ? 'Nạp giấy' : 'Refill paper'}
                </button>
                <button
                  disabled={paused}
                  onClick={() => {
                    const r = service.testPage();
                    if (r.ok) {
                      select(r.jobs);
                      setPage(0);
                    }
                    notify(r.ok ? 'Test #' + r.jobs : officeError(r, vi));
                  }}
                >
                  {vi ? 'In trang thử' : 'Print Test Page'}
                </button>
              </>
            )}
          </div>
          {!scanner && (
            <>
              <div className="office-between">
                <strong>{t('Khay đầu ra', 'Output tray')}</strong>
                <span>{service.output.length} / 8</span>
              </div>
              {job ? (
                <>
                  <select
                    aria-label={t('Lệnh in', 'Print jobs')}
                    value={job.id}
                    onChange={(e) => {
                      select(Number(e.target.value));
                      setPage(0);
                    }}
                  >
                    {service.output.map((j) => (
                      <option key={j.id} value={j.id}>
                        #{j.id} · {j.file.name} × {j.copies} · {j.source}
                      </option>
                    ))}
                  </select>
                  <div className="office-between">
                    <span>
                      {job.source === 'local' ? t('Tại máy', 'Local') : job.raw ? 'JetDirect' : 'IPP'} · {job.sheets} {t('tờ', 'sheets')} ·{' '}
                      {job.duplex ? t('Hai mặt', 'Duplex') : t('Một mặt', 'Single-sided')}
                    </span>
                    <div className="page-turn">
                      <button disabled={page === 0} aria-label={t('Trang trước', 'Previous page')} onClick={() => setPage(page - 1)}>
                        ←
                      </button>
                      {page + 1} / {pages.length}
                      <button
                        disabled={page >= pages.length - 1}
                        aria-label={t('Trang sau', 'Next page')}
                        onClick={() => setPage(page + 1)}
                      >
                        →
                      </button>
                    </div>
                  </div>
                  <Paper file={pages[page] ?? pages[0]!} landscape={job.landscape} mono={job.monochrome} />
                </>
              ) : (
                <div className="tray-empty">
                  <Glyph name="office" size={40} />
                  {t('Chưa có bản in', 'No prints yet')}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
