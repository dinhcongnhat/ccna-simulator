import { useEffect, useRef, useState } from 'react';
import { printPages, printSheets, Pc, USER_DIR, PUBLIC_DIR, isRasterFile, type OfficeReply, type SharedFile } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { PaperPreview } from '../browser/Preview';

const errors = {
  address: ['Không tìm thấy địa chỉ IP hoặc tên DNS.', 'Check the address or DNS name.'],
  offline: ['Không có phản hồi. Kiểm tra IP, cáp, Wi-Fi và trạng thái máy.', 'No reply. Check IP, cabling, Wi-Fi and device status.'],
  unsupported: ['Thiết bị không hỗ trợ thao tác này.', 'Device does not support this operation.'],
  paper: ['Không đủ giấy. Nạp thêm giấy trên máy in.', 'Insufficient paper. Refill the tray at the printer.'],
  invalid: ['Kiểm tra tên tệp, trang và số bản.', 'Check filename, pages and copy count.'],
  empty: ['Chưa có tài liệu trên mặt kính máy quét.', 'Load a document on the scanner first.'],
  storage: ['Thư mục đã đầy.', 'Folder is full.'],
};
export function officeError(r: OfficeReply, vi: boolean) {
  return r.ok ? '' : errors[r.error][vi ? 0 : 1]!;
}
export function Paper({ file, landscape = false, mono = false }: { file: SharedFile; landscape?: boolean; mono?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Use the same print viewport in the PC and the receiving tray. Adapt after
  // the asynchronous preview or a raster image has finished laying out.
  useEffect(() => {
    const frame = ref.current!;
    const content = frame.firstElementChild as HTMLElement;
    const observer = new ResizeObserver(() => {
      if (!frame.clientWidth || !content.offsetHeight) return;
      const ratio = Math.min(1, frame.clientWidth / content.offsetWidth, frame.clientHeight / content.offsetHeight);
      content.style.transform = 'scale(' + ratio + ')';
    });
    observer.observe(frame);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={'office-paper' + (landscape ? ' wide' : '') + (mono ? ' mono' : '')}>
      <div className="paper-frame" ref={ref}>
        <PaperPreview
          body={file.content}
          contentType={isRasterFile(file.content) ? 'image/png' : /\.html?$/i.test(file.name) ? 'text/html' : 'text/plain'}
        />
      </div>
    </div>
  );
}
export function OfficePanel({ pc, vi, onChanged, draft }: { pc: Pc; vi: boolean; onChanged: () => void; draft?: SharedFile }) {
  const t = (v: string, e: string) => (vi ? v : e);
  const [address, setAddress] = useState(pc.office.address);
  const [ready, setReady] = useState<Extract<OfficeReply, { ok: true }>>();
  const [copies, setCopies] = useState(1);
  const [duplex, setDuplex] = useState(false);
  const [raw, setRaw] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [mono, setMono] = useState(false);
  const [mode, setMode] = useState<'print' | 'scan'>('print');
  const [prefix, setPrefix] = useState('Scan');
  const [folder, setFolder] = useState<'Pictures' | 'Documents'>('Documents');
  const [path, setPath] = useState('');
  const [first, setFirst] = useState(1);
  const [last, setLast] = useState<number>();
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const documents = pc.shares.snapshot().directories ?? [];
  const files = [PUBLIC_DIR, ...documents.map(([p]) => p).filter((p) => p !== PUBLIC_DIR)].flatMap(
    (p) => pc.shares.directory(p)?.files.map((file) => ({ file, path: p + '\\' + file.name })) ?? [],
  );
  if (draft) files.unshift({ file: draft, path: '✎ ' + draft.name });
  if (!files.length)
    files.push({
      file: {
        name: 'Test.txt',
        content: 'OneNetLab    /    ' + pc.hostname + '\n\n' + t('Trang in thử', 'Test page') + '\n' + (pc.nic.ip?.address ?? '—'),
      },
      path: 'Test.txt',
    });
  const selected = files.find((f) => f.path === path) ?? files[0]!;
  const file = selected.file;
  const pages = printPages(file, landscape);
  const end = last ?? pages.length;
  const valid =
    Number.isInteger(first) &&
    Number.isInteger(end) &&
    first >= 1 &&
    first <= end &&
    end <= pages.length &&
    Number.isInteger(copies) &&
    copies >= 1 &&
    copies <= 20;
  const sheets = valid ? printSheets(end - first + 1, copies, duplex) : 0;
  const targets = Array.from(pc.network?.devices.values() ?? []).flatMap((d) =>
    d instanceof Pc && d.isPrinter && d.nic.ip ? [{ id: d.id, ip: d.nic.ip.address, name: d.hostname, scanner: d.scannerOnly }] : [],
  );
  function clear() {
    setError('');
    setMessage('');
  }
  function resetPages() {
    setFirst(1);
    setLast(undefined);
    setPage(1);
  }
  function change(value: string) {
    setAddress(value);
    setReady(undefined);
    clear();
    setDuplex(false);
    setMode('print');
  }
  function send(op: 'status' | 'print' | 'scan', destination = address) {
    clear();
    const r = pc.office.request(
      destination.trim(),
      op === 'print'
        ? { op, file, copies, duplex, raw, landscape, monochrome: mono, first, last: end }
        : op === 'scan'
          ? { op, folder, prefix: prefix.trim() || 'Scan' }
          : { op },
    );
    if (!r.ok) {
      setError(officeError(r, vi));
      if (op === 'status' || r.error === 'offline' || r.error === 'address') setReady(undefined);
      return;
    }
    setReady(r);
    if (op === 'status') setMode(r.scannerOnly ? 'scan' : 'print');
    if (op === 'print') setMessage(t('Đã in #', 'Printed #') + r.jobs + ' · ' + file.name + ' · ' + r.sheets + t(' tờ', ' sheets'));
    if (op === 'scan') setMessage(folder + ' → ' + r.saved);
    onChanged();
  }
  const scan = mode === 'scan' && !!ready;
  const index = Math.max(1, Math.min(page, pages.length));
  return (
    <div className="office-window">
      <div className="office-left" onChange={clear}>
        {!ready ? (
          <>
            <form
              className="office-address"
              onSubmit={(e) => {
                e.preventDefault();
                send('status');
              }}
            >
              <label className="devcfg-field">
                {t('Địa chỉ máy in / quét', 'Printer / scanner address')}
                <input
                  required
                  maxLength={253}
                  data-testid="office-address"
                  value={address}
                  placeholder="IP / DNS"
                  onChange={(e) => change(e.target.value)}
                />
              </label>
              <button className="btn-primary" data-testid="office-connect">
                {t('Kết nối', 'Connect')}
              </button>
            </form>
            {!!targets.length && (
              <div className="office-list">
                <strong>{t('Thiết bị trong lab', 'Lab devices')}</strong>
                {targets.map((tg) => (
                  <button
                    key={tg.id}
                    onClick={() => {
                      change(tg.ip);
                      send('status', tg.ip);
                    }}
                  >
                    <Glyph name={tg.scanner ? 'scan' : 'office'} size={23} />
                    <span>
                      <b>{tg.name}</b>
                      <small>
                        {tg.scanner ? t('Máy quét', 'Scanner') : t('In & quét', 'Print & scan')} · {tg.ip}
                      </small>
                    </span>
                    <Glyph name="chevron" />
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <section className="office-status">
              <div className="office-between">
                <strong>{ready.model}</strong>
                <button onClick={() => change(address)}>{t('Đổi', 'Change')}</button>
              </div>
              <span>
                {address} {ready.location && ' · ' + ready.location}
              </span>
              {!ready.scannerOnly && (
                <div className="office-between">
                  <progress max={100} value={ready.paper} aria-label="Paper" />
                  <small>
                    {ready.paper}/100 {t('tờ', 'sheets')}
                  </small>
                </div>
              )}
            </section>
            {!ready.scannerOnly && (
              <div className="devcfg-mode-switch office-mode">
                {(['print', 'scan'] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={mode === m}
                    className={mode === m ? 'active' : ''}
                    onClick={() => {
                      setMode(m);
                      clear();
                    }}
                  >
                    <Glyph name={m === 'print' ? 'office' : 'scan'} />
                    {m === 'print' ? t('In', 'Print') : t('Quét', 'Scan')}
                  </button>
                ))}
              </div>
            )}
            {!scan ? (
              <form
                className="print-options"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (valid) send('print');
                }}
              >
                <label className="devcfg-field">
                  {t('Tài liệu', 'Document')}
                  <select
                    data-testid="print-file"
                    value={selected.path}
                    onChange={(e) => {
                      setPath(e.target.value);
                      resetPages();
                    }}
                  >
                    {files.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.path.replace(USER_DIR + '\\', '')}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="office-options">
                  <label className="devcfg-field">
                    {t('Số bản', 'Copies')}
                    <input
                      required
                      data-testid="print-copies"
                      type="number"
                      min={1}
                      max={20}
                      value={copies || ''}
                      onChange={(e) => setCopies(Number(e.target.value))}
                    />
                  </label>
                  <label className="devcfg-field">
                    {t('Mặt in', 'Sides')}
                    <select
                      value={duplex ? 'both' : 'one'}
                      data-testid="print-sides"
                      onChange={(e) => setDuplex(e.target.value === 'both')}
                    >
                      <option value="one">{t('Một mặt', 'Single-sided')}</option>
                      <option disabled={!ready.duplex} value="both">
                        {t('Hai mặt', 'Double-sided')}
                      </option>
                    </select>
                  </label>
                </div>
                {pages.length > 1 && (
                  <div className="office-options">
                    <label className="devcfg-field">
                      {t('Từ trang', 'From')}
                      <input
                        data-testid="print-first"
                        type="number"
                        required
                        min={1}
                        max={pages.length}
                        value={first || ''}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          setFirst(n);
                          setPage(n);
                        }}
                      />
                    </label>
                    <label className="devcfg-field">
                      {t('Đến trang', 'To')}
                      <input
                        data-testid="print-last"
                        type="number"
                        required
                        min={first}
                        max={pages.length}
                        value={end || ''}
                        onChange={(e) => setLast(Number(e.target.value))}
                      />
                    </label>
                  </div>
                )}
                <details className="print-more">
                  <summary>
                    {t('Tùy chọn', 'Options')} · {landscape ? t('Ngang', 'Landscape') : t('Dọc', 'Portrait')} · {raw ? 'JetDirect' : 'IPP'}
                  </summary>
                  <label className="devcfg-field">
                    {t('Hướng giấy', 'Orientation')}
                    <select
                      data-testid="print-orientation"
                      value={landscape ? 'wide' : 'tall'}
                      onChange={(e) => {
                        setLandscape(e.target.value === 'wide');
                        resetPages();
                      }}
                    >
                      <option value="tall">{t('Dọc', 'Portrait')}</option>
                      <option value="wide">{t('Ngang', 'Landscape')}</option>
                    </select>
                  </label>
                  <label className="devcfg-field">
                    {t('Giao thức', 'Protocol')}
                    <select value={raw ? 'raw' : 'ipp'} onChange={(e) => setRaw(e.target.value === 'raw')}>
                      <option value="ipp">IPP · 631</option>
                      <option value="raw">JetDirect · 9100</option>
                    </select>
                  </label>
                  <label className="toolbar-check">
                    <input type="checkbox" checked={mono} onChange={(e) => setMono(e.target.checked)} />
                    {t('Đen trắng', 'Grayscale')}
                  </label>
                </details>
                <button className="btn-primary" type="submit" data-testid="office-print" disabled={!valid}>
                  <Glyph name="office" /> {t('In', 'Print')} · {sheets} {t('tờ', 'sheets')} A4
                </button>
                {!valid && <span className="office-error">{t('Kiểm tra số bản và trang in', 'Check copies and page range')}</span>}
              </form>
            ) : (
              <form
                className="print-options"
                onSubmit={(e) => {
                  e.preventDefault();
                  send('scan');
                }}
              >
                <label className="devcfg-field">
                  {t('Tên bản quét', 'Scan name')}
                  <input
                    data-testid="scan-prefix"
                    placeholder="Scan"
                    value={prefix}
                    maxLength={32}
                    onChange={(e) => setPrefix(e.target.value)}
                  />
                </label>
                <label className="devcfg-field">
                  {t('Lưu vào', 'Save to')}
                  <select
                    data-testid="scan-folder"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value === 'Pictures' ? 'Pictures' : 'Documents')}
                  >
                    <option>Documents</option>
                    <option>Pictures</option>
                  </select>
                </label>
                <button className="btn-primary" data-testid="office-scan">
                  <Glyph name="scan" /> {t('Quét vào ', 'Scan to ')}
                  {folder}
                </button>
              </form>
            )}
          </>
        )}
        <strong role="status" className={error ? 'office-error' : ''}>
          {error || message}
        </strong>
      </div>
      <section className="office-sheet">
        {scan ? (
          ready?.scan ? (
            <>
              <span>{ready.saved}</span>
              <Paper file={{ name: ready.saved!, content: ready.scan }} />
            </>
          ) : (
            <div className="scan-empty">
              <Glyph name="scan" size={48} />
              {ready?.loaded
                ? t('Đã đặt tài liệu', 'Document loaded')
                : t('Đặt tài liệu lên mặt kính máy quét', 'Load a document on the scanner')}
            </div>
          )
        ) : (
          <>
            <div className="office-between">
              <strong>{file.name}</strong>
              <span>
                A4 · {index} / {pages.length}
              </span>
            </div>
            <Paper file={pages[index - 1]!} landscape={landscape} mono={mono} />
            {pages.length > 1 && (
              <div className="page-turn">
                <button disabled={index === 1} aria-label={t('Trang trước', 'Previous page')} onClick={() => setPage(index - 1)}>
                  ←
                </button>
                {index} / {pages.length}
                <button disabled={index === pages.length} aria-label={t('Trang sau', 'Next page')} onClick={() => setPage(index + 1)}>
                  →
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
