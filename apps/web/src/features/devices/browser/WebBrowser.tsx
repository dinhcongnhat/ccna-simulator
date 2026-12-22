import { renderPage, localUrl } from './Preview';
import { USER_DIR } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { useRef, useState } from 'react';
import type { WebResult } from '@ccna-sim/engine';
import type { HostProps } from '../shared';

export function WebBrowser({ pc, isVi, notify }: HostProps) {
  const [download, setDownload] = useState('');
  const [address, setAddress] = useState('');
  const [result, setResult] = useState<WebResult>();
  const viewport = useRef<HTMLDivElement>(null);
  const history = useRef<string[]>([]);
  const index = useRef(-1);
  function open(raw: string, at?: number, insecure = false) {
    const url = /^https?:\/\//i.test(raw) ? raw : 'http://' + raw;
    const r = pc.web.fetch(url, { insecure });
    if (at === undefined) {
      history.current.splice(index.current + 1, Infinity, url);
      if (history.current.length > 64) history.current.shift();
      index.current = history.current.length - 1;
    } else index.current = at;
    setAddress(url);
    setResult(r);
    setDownload('');
    const page = r.response;
    viewport.current?.replaceChildren(...(page ? [renderPage(page.body, page.contentType, { pc, url: r.url, go: (link) => open(link) })] : []));
    notify(r.error ?? r.response?.headers.split('\r\n')[0] ?? url);
  }
  const move = (i: number) => open(history.current[i]!, i);
  const redirect = result?.response?.location && localUrl(result.response.location, result.url);
  return (
    <section className="devcfg-section web-browser">
      <form
        className="web-actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (address.trim()) open(address.trim());
        }}
      >
        <button type="button" aria-label="Back" disabled={index.current <= 0} onClick={() => move(index.current - 1)}>
          ←
        </button>
        <button
          type="button"
          aria-label="Forward"
          disabled={index.current + 1 >= history.current.length}
          onClick={() => move(index.current + 1)}
        >
          →
        </button>
        <button type="button" aria-label="Reload" disabled={!result} onClick={() => move(index.current)}>
          ↻
        </button>
        {result?.certificate && <span>{result.warning ? '⚠' : '🔒'}</span>}
        <input
          aria-label="URL"
          data-testid="web-url"
          maxLength={2048}
          placeholder="http://www.cnetlab.local"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <button className="btn-primary" type="submit">
          {isVi ? 'Mở' : 'Go'}
        </button>
      </form>
      {result?.response && (
        <div className="web-actions">
          <strong>{result.response.title}</strong>
          {pc.hasDesktop && result.response.status === 200 && (
            <button
              type="button"
              data-testid="web-download"
              onClick={() => {
                const page = result.response!;
                const raw = result.url
                  .split(/[?#]/)[0]!
                  .replace(/^https?:\/\/[^/]+/i, '')
                  .split('/')
                  .pop();
                const name = raw || (page.contentType === 'text/html' ? 'index.html' : 'page.txt');
                const reply = pc.shares.save({ name, content: page.body }, false, USER_DIR + '\\Downloads');
                const msg = reply.ok
                  ? 'Downloads · ' + name
                  : reply.error === 'exists'
                    ? isVi
                      ? 'Tệp đã tồn tại'
                      : 'File already exists'
                    : isVi
                      ? 'Kiểm tra tên hoặc kích thước tệp'
                      : 'Check filename or file size';
                setDownload(msg);
                notify(msg);
              }}
            >
              <Glyph name="download" size={15} /> {isVi ? 'Tải về' : 'Download'}
            </button>
          )}
          {download && <small>{download}</small>}
        </div>
      )}
      {result && (
        <details>
          <summary>
            {isVi ? 'Chi tiết kết nối' : 'Connection details'} · {result.response?.status} · {result.elapsedMs} ms
          </summary>
          <p>
            {result.ip} · {result.url}
          </p>
          {result.certificate && (
            <p>
              CN {result.certificate.cn} · SAN {result.certificate.san.join(', ')} · Issuer {result.certificate.issuer} ·{' '}
              {new Date(result.certificate.expires).toISOString()}
            </p>
          )}
        </details>
      )}
      {result?.error && !result.warning && <div role="alert">{result.error}</div>}
      {result?.warning && (
        <div role="alert">
          {result.warning}{' '}
          {result.error && <button onClick={() => open(result.url, index.current, true)}>{isVi ? 'Tiếp tục một lần' : 'Proceed once'}</button>}
        </div>
      )}
      {redirect && <button onClick={() => open(redirect)}>{redirect}</button>}
      {!result && (
        <div className="browser-start">
          <Glyph name="browser" size={36} />
          <strong>{pc.hostname}</strong>
          <span>DNS · {pc.dnsServer ?? (isVi ? 'Chưa thiết lập' : 'Not configured')}</span>
          {pc
            .dnsCache()
            .slice(-6)
            .map((row) => (
              <button key={row.name} onClick={() => open(row.name)}>
                {row.name}
              </button>
            ))}
        </div>
      )}
      <div className="web-viewport" data-testid="web-page" ref={viewport} hidden={!result?.response}>
        {isVi ? 'Nhập địa chỉ trong mạng mô phỏng.' : 'Enter a simulated network address.'}
      </div>
    </section>
  );
}
