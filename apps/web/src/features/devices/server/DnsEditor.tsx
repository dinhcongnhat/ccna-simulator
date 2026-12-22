import { useState } from 'react';
import { DNS_TYPES, loadZones, type Server } from '@ccna-sim/engine';
import type { HostProps } from '../shared';

export function DnsEditor({ srv, isVi, notify }: Omit<HostProps, 'pc'> & { srv: Server }) {
  const [zone, setZone] = useState(srv.dnsZones.zones[0]?.origin ?? 'ccna.lab');
  const [type, setType] = useState('A');
  const [name, setName] = useState('www');
  const [value, setValue] = useState(srv.nic.ip?.address ?? '');
  const [draft, setDraft] = useState<string>();
  const file = zone.trim().toLowerCase() + '.zone';
  const host = name.trim().toLowerCase().replace(/\.$/, '');
  const domain = zone.trim().toLowerCase();
  const record = host === domain ? '@' : host.endsWith('.' + domain) ? host.slice(0, -domain.length - 1) : host;
  const fqdn = record === '@' ? domain : record + '.' + domain;
  const existing = srv.files.get(file);
  const source = draft ?? existing ?? `$TTL 3600\n@ IN SOA ns1.lab.invalid. admin.${zone}. 1 3600 600 86400 60\n@ IN NS ns1.lab.invalid.\n`;
  const validate = (text: string) => {
    const parsed = loadZones(new Map([[file, text]]))[0];
    if (!/^[\w-]+(?:\.[\w-]+)*$/.test(zone) || !parsed?.loaded || text.length > 65536) {
      notify(parsed?.problems.map((p) => [p.line, p.message].join(' ')).join(', ') || 'Invalid zone');
      return false;
    }
    return true;
  };
  function save(add: boolean) {
    let text = source;
    if (add) {
      if (!/^[@*\w.-]+$/.test(name) || !value.trim()) return notify('Invalid record');
      const line = record + ' IN ' + type + ' ' + value.trim();
      text = type === 'SOA' && !existing ? source.replace(/^@ IN SOA .*$/m, () => line) : source.trimEnd() + '\n' + line + '\n';
    }
    if (!validate(text)) return;
    srv.files.set(file, text);
    srv.dnsEnabled = true;
    setDraft(undefined);
    notify((isVi ? 'Đã lưu ' : 'Saved ') + (add ? fqdn : file));
  }
  return (
    <section className="devcfg-section">
      <label>
        <input
          type="checkbox"
          checked={srv.dnsEnabled}
          onChange={(e) => {
            srv.dnsEnabled = e.target.checked;
            notify('DNS ' + (srv.dnsEnabled ? 'ON' : 'OFF'));
          }}
        />{' '}
        DNS Server · UDP 53
      </label>
      <div className="devcfg-grid-2">
        <label className="devcfg-field">
          Zone
          <input
            list="dns-zones"
            data-testid="srv-dns-zone"
            value={zone}
            onChange={(e) => {
              setZone(e.target.value);
              setDraft(undefined);
            }}
          />
        </label>
        <datalist id="dns-zones">
          {srv.dnsZones.zones.map((z) => (
            <option key={z.file}>{z.origin}</option>
          ))}
        </datalist>
        <label className="devcfg-field">
          Type
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setValue(e.target.value === 'A' ? (srv.nic.ip?.address ?? '') : '');
            }}
          >
            {DNS_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="devcfg-field">
          Host
          <input data-testid="srv-dns-host" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="devcfg-field">
          RDATA
          <input
            data-testid="srv-dns-value"
            value={value}
            placeholder={type === 'MX' ? '10 mail.example.' : type === 'A' ? '192.168.10.50' : 'RR data'}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
      </div>
      {type === 'A' && (
        <code className="dns-record">
          {fqdn} → {value || '…'}
        </code>
      )}
      <button data-testid="srv-dns-add-btn" onClick={() => save(true)}>
        {isVi ? 'Thêm bản ghi' : 'Add record'}
      </button>
      <label className="devcfg-field">
        {file}
        <textarea rows={7} maxLength={65536} value={source} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <div className="web-actions">
        <button
          onClick={() => {
            if (validate(source)) notify(isVi ? 'Zone hợp lệ' : 'Zone valid');
          }}
        >
          {isVi ? 'Kiểm tra' : 'Validate'}
        </button>
        <button className="btn-primary" onClick={() => save(false)}>
          {isVi ? 'Lưu zone' : 'Save zone'}
        </button>
        <button
          disabled={!existing}
          onClick={() => {
            if (confirm((isVi ? 'Xóa ' : 'Delete ') + file + '?')) {
              srv.files.delete(file);
              setDraft(undefined);
              notify(file + ' removed');
            }
          }}
        >
          {isVi ? 'Xóa' : 'Delete'}
        </button>
      </div>
    </section>
  );
}
