import { localUrl } from './Preview';
import { openPage } from './pageFrame';
import { labLoader } from './sources';
import { USER_DIR, fingerprint } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { useRef, useState } from 'react';
import type { WebResult } from '@ccna-sim/engine';
import type { HostProps } from '../shared';

const sameHost = (a: string, b: string) => new URL(a).host === new URL(b).host;

export function WebBrowser({ pc, isVi, notify }: HostProps) {
  const [download, setDownload] = useState('');
  const [address, setAddress] = useState('');
  const [result, setResult] = useState<WebResult>();
  const [title, setTitle] = useState('');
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
    setTitle('');
    viewport.current?.replaceChildren(
      ...(page ? [openPage(page, { url: r.url, load: labLoader(pc, r.url, insecure), go: (link) => open(link, undefined, insecure && sameHost(link, r.url)), vi: isVi, owner: pc, onTitle: setTitle })] : []),
    );
    notify(r.error ?? r.response?.headers.split('\r\n')[0] ?? url);
  }
  const move = (i: number) => open(history.current[i]!, i);
  const redirect = result?.response?.location && localUrl(result.response.location, result.url);
  const top = result?.certificate?.chain?.at(-1);
  const signer = top && fingerprint(top);
  const unknownCa = signer && !pc.web.trusted.has(signer) && pc.web.met.has(signer) ? signer : undefined;
  const trusted = [...pc.web.trusted];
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
          placeholder="http://www.onenetlab.local"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <button className="btn-primary" type="submit">
          {isVi ? 'Mở' : 'Go'}
        </button>
        {pc.hasDesktop && result?.response?.status === 200 && (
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
      </form>
      {download && <small role="status">{download}</small>}
      {result && (
        <details>
          <summary>
            {result.response && <strong>{title || result.response.title}</strong>} {isVi ? 'Chi tiết kết nối' : 'Connection details'} · {result.response?.status} · {Math.round(result.elapsedMs * 10) / 10} ms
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
          {result.certificate?.chain && (
            <p data-testid="web-signed-by">
              {isVi ? `Chứng chỉ do ${result.certificate.issuer} ký. Nếu đó là CA của tường lửa trên đường đi thì tường lửa đọc được nội dung trang.` : `Signed by ${result.certificate.issuer}. If that is the CA of a firewall on the way, the firewall can read the page.`}
            </p>
          )}
          {trusted.length > 0 && (
            <ul>
              {trusted.map(([id, name]) => (
                <li key={id}>
                  {isVi ? 'CA máy này tin cậy' : 'Trusted CA'}: {name}{' '}
                  <button type="button" data-testid="web-distrust" onClick={() => { pc.web.distrust(id); notify(isVi ? `Không còn tin cậy ${name}` : `${name} is no longer trusted`, `certutil -delstore Root "${name}"`); open(result.url, index.current); }}>{isVi ? 'Bỏ tin cậy' : 'Remove'}</button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {result?.error && !result.warning && <div role="alert">{result.error}</div>}
      {result?.warning && (
        <div role="alert">
          {isVi ? result.warning.replace(/^Certificate signed by an authority this computer does not trust: /, 'Máy này không tin cậy nơi ký chứng chỉ: ').replace(/^Certificate expired$/, 'Chứng chỉ đã hết hạn').replace(/^Certificate name mismatch$/, 'Tên trên chứng chỉ không khớp địa chỉ') : result.warning}{' '}
          {result.error && <button onClick={() => open(result.url, index.current, true)}>{isVi ? 'Tiếp tục một lần' : 'Proceed once'}</button>}
          {unknownCa && (
            <button
              type="button"
              data-testid="web-trust-ca"
              title={isVi ? 'Chỉ làm khi đây là CA của chính công ty bạn' : 'Only do this for the CA of your own company'}
              onClick={() => {
                const name = pc.web.trust(unknownCa);
                notify(name ? (isVi ? `Đã tin cậy ${name}` : `${name} is trusted now`) : isVi ? 'Không thêm được CA' : 'The CA could not be added', name && `certutil -addstore Root "${name}"`);
                open(result.url, index.current);
              }}
            >
              {isVi ? 'Tin cậy CA này' : 'Trust this CA'}
            </button>
          )}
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
