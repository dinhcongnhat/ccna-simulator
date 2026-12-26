import { Preview } from '../browser/Preview';
import { useState } from 'react';
import { createSite, HTML, LAB_CAPACITY, SITE_FILES, TEXT_LIMIT, WEB_TYPES, isDataFile, labUsage, type WebFile } from '@ccna-sim/engine';
import { siteLoader } from '../browser/sources';
import type { HostProps } from '../shared';

export function SiteManager({ pc, isVi, notify }: HostProps) {
  const { sites, defaultSite } = pc.web;
  const [name, setName] = useState('*');
  const [newHost, setNewHost] = useState('');
  const site = sites.get(name) ?? defaultSite;
  const [path, setPath] = useState('/index.html');
  const [file, setFile] = useState<WebFile>(() => site.files.get(path) ?? { body: '', contentType: HTML });
  const [cert, setCert] = useState(site.certificate);
  const [title, setTitle] = useState(site.title);
  const base = `http://${name === '*' ? 'site.lab' : name}/`;
  function select(host: string, page = '/index.html') {
    const next = sites.get(host)!;
    setName(host);
    setPath(page);
    setCert(next.certificate);
    setTitle(next.title);
    setFile(next.files.get(page) ?? { body: '', contentType: HTML });
  }
  function add() {
    const key = newHost.trim().toLowerCase();
    if (!/^[\w-]+(\.[\w-]+)*$/.test(key) || sites.has(key) || sites.size >= 32)
      return notify(isVi ? 'Host không hợp lệ hoặc đã tồn tại' : 'Invalid or duplicate host');
    sites.set(key, createSite(key));
    select(key);
    setNewHost('');
    notify('Virtual host + ' + key);
  }
  function save() {
    if (
      path === '/' ||
      !/^\/[^\s?#]*$/.test(path) ||
      !cert.cn.trim() ||
      !Number.isFinite(cert.expires) ||
      (!site.files.has(path) && site.files.size >= SITE_FILES)
    )
      return notify(isVi ? 'Kiểm tra đường dẫn và chứng chỉ' : 'Check path and certificate');
    if (labUsage(pc) + file.body.length - (site.files.get(path)?.body.length ?? 0) > LAB_CAPACITY)
      return notify(isVi ? 'Bài lab đã chứa tối đa 10 MB tệp.' : 'The lab holds 10 MB of files at most.');
    site.files.set(path, file);
    site.title = title;
    site.certificate = { ...cert, issuer: cert.cn };
    notify((isVi ? 'Đã lưu ' : 'Saved ') + name + path);
  }
  return (
    <section className="devcfg-section">
      <div className="web-actions">
        {(['httpEnabled', 'httpsEnabled'] as const).map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={pc[key]}
              onChange={(e) => {
                pc[key] = e.target.checked;
                notify(key + ' ' + pc[key]);
              }}
            />
            {key === 'httpEnabled' ? 'HTTP 80' : 'HTTPS 443'}
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={site.maintenance}
            onChange={(e) => {
              site.maintenance = e.target.checked;
              notify(name + ' · ' + (site.maintenance ? '503' : 'Online'));
            }}
          />
          {isVi ? 'Bảo trì' : 'Maintenance'}
        </label>
      </div>
      <div className="web-actions">
        <select aria-label="Virtual host" value={name} onChange={(e) => select(e.target.value)}>
          {[...sites.keys()].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          aria-label="New host"
          placeholder="www.onenetlab.local"
          value={newHost}
          maxLength={253}
          onChange={(e) => setNewHost(e.target.value)}
        />
        <button onClick={add}>+ Host</button>
        <button
          disabled={name === '*'}
          onClick={() => {
            if (confirm((isVi ? 'Xóa ' : 'Delete ') + name + '?')) {
              sites.delete(name);
              select('*');
              notify('− ' + name);
            }
          }}
        >
          − Host
        </button>
      </div>
      <label className="devcfg-field">
        {isVi ? 'Tiêu đề' : 'Title'}
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <details>
        <summary>
          {isVi ? 'Chứng chỉ tự ký' : 'Self-signed certificate'} · {site.certificate.cn}
        </summary>
        <div className="devcfg-grid-2">
          <label className="devcfg-field">
            CN / Issuer
            <input value={cert.cn} onChange={(e) => setCert({ ...cert, cn: e.target.value })} />
          </label>
          <label className="devcfg-field">
            SAN
            <input value={cert.san.join(',')} onChange={(e) => setCert({ ...cert, san: e.target.value.split(',').map((n) => n.trim()) })} />
          </label>
          <label className="devcfg-field">
            {isVi ? 'Hết hạn' : 'Expires'}
            <input
              type="date"
              value={Number.isFinite(cert.expires) ? new Date(cert.expires).toISOString().slice(0, 10) : ''}
              onChange={(e) => setCert({ ...cert, expires: e.target.valueAsNumber })}
            />
          </label>
        </div>
      </details>
      <div className="web-actions">
        {[...site.files.keys()].map((k) => (
          <button key={k} aria-pressed={k === path} onClick={() => select(name, k)}>
            {k}
          </button>
        ))}
        <button onClick={() => select(name, '/')}>+ File</button>
      </div>
      <div className="devcfg-grid-2">
        <label className="devcfg-field">
          {isVi ? 'Đường dẫn' : 'Path'}
          <input data-testid="web-path" maxLength={512} value={path} onChange={(e) => setPath(e.target.value)} />
        </label>
        <label className="devcfg-field">
          Content-Type
          <select value={file.contentType} onChange={(e) => setFile({ ...file, contentType: e.target.value })}>
            {WEB_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="devcfg-field">
          301 Location
          <input value={file.redirect ?? ''} onChange={(e) => setFile({ ...file, redirect: e.target.value })} />
        </label>
        <label>
          <input type="checkbox" checked={!!file.forbidden} onChange={(e) => setFile({ ...file, forbidden: e.target.checked })} />
          403 Forbidden
        </label>
      </div>
      <div className="site-source">
        <label className="devcfg-field">
          {file.contentType.startsWith('image/') ? 'Data URL' : 'Body'}
          <textarea
            data-testid="web-body"
            rows={7}
            maxLength={isDataFile(file.body) ? undefined : TEXT_LIMIT}
            value={file.body}
            onChange={(e) => setFile({ ...file, body: e.target.value })}
          />
        </label>
        <div className="devcfg-field">
          {isVi ? 'Xem trước' : 'Live preview'}
          <Preview body={file.body} contentType={file.contentType} url={base + (/^\/[^\s]*$/.test(path) ? path : '/').slice(1)} load={siteLoader(site, base)} vi={isVi} />
        </div>
      </div>
      <div className="web-actions">
        <button className="btn-primary" data-testid="web-save" onClick={save}>
          {isVi ? 'Lưu' : 'Save'}
        </button>
        <button
          disabled={!site.files.has(path)}
          onClick={() => {
            if (confirm((isVi ? 'Xóa ' : 'Delete ') + path + '?')) {
              site.files.delete(path);
              select(name);
              notify('− ' + path);
            }
          }}
        >
          {isVi ? 'Xóa trang' : 'Delete page'}
        </button>
      </div>
    </section>
  );
}
