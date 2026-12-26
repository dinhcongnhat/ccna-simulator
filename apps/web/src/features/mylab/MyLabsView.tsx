import ccieLab from '../../../../../docs/examples/ccie-ospf-mpls.cnetlab.json';
import fullLab from '../../../../../docs/examples/kiem-thu-tong-hop.cnetlab.json';
import fullAnswerLab from '../../../../../docs/examples/kiem-thu-tong-hop-dap-an.cnetlab.json';
import branchesLab from '../../../../../docs/examples/three-branches.cnetlab.json';
import operationsLab from '../../../../../docs/examples/enterprise-operations.cnetlab.json';
import securityLab from '../../../../../docs/examples/enterprise-security.cnetlab.json';
import enterpriseLab from '../../../../../docs/examples/enterprise-hq.cnetlab.json';
import hardwareLab from '../../../../../docs/examples/office-hardware.cnetlab.json';
import officeLab from '../../../../../docs/examples/office-network.cnetlab.json';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LABS, type LabDefinition } from '@ccna-sim/engine';
import { useAuth } from '../../state/auth';
import { SAFETY_LIMITS } from '@ccna-sim/contracts';
import { labFileName, myLabsRepo, readLabFile, useMyLabs } from '../../state/myLabs';
import { useNetwork } from '../../state/network';
import { snapshotTopologyToLabDefinition } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';
import { Glyph } from '../../components/Glyph';
import { PageBanner } from '../../components/PageBanner';
import type { UserLabSummary } from '../../services/apiClient';

const starters = { full: fullLab, 'full-answer': fullAnswerLab, ccie: ccieLab, operations: operationsLab, security: securityLab, enterprise: enterpriseLab, branches: branchesLab, hardware: hardwareLab, office: officeLab };
type Source = keyof typeof starters | 'blank' | 'sandbox' | 'template' | 'file';

export function relativeTime(iso: string | null | undefined, isVi: boolean): string {
  if (!iso) return isVi ? 'chưa mở' : 'never';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return isVi ? 'vừa xong' : 'just now';
  if (m < 60) return isVi ? `${m} phút trước` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return isVi ? `${h} giờ trước` : `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return isVi ? `${d} ngày trước` : `${d} d ago`;
  return new Date(iso).toLocaleDateString(isVi ? 'vi-VN' : 'en-GB');
}

function blankDefinition(title: string): LabDefinition {
  return {
    id: `my-${Date.now().toString(36)}`,
    title,
    domain: '2.0',
    blueprint: ['2.0'],
    kind: 'guided',
    difficulty: 1,
    summary: title,
    briefing: title,
    topology: { devices: [], links: [] },
    objectives: [],
    solution: {},
  };
}

export function downloadJson(filename: string, json: string) {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function CreateLabDialog({ from, onClose, onCreated }: { from: Source; onClose: () => void; onCreated: (id: string) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [source, setSource] = useState<Source>(from);
  const starter = source in starters ? starters[source as keyof typeof starters] : undefined;
  const [templateId, setTemplateId] = useState(LABS[0]?.id ?? '');
  const [fileJson, setFileJson] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const sandboxDevices = useNetwork((s) => s.topology.devices.size);

  useEffect(() => {
    titleRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const name = title.trim() || starter?.title || (isVi ? 'Lab của tôi' : 'My lab');
    let def: LabDefinition | null = null;
    if (source === 'blank') def = blankDefinition(name);
    else if (starter) {
      def = { ...structuredClone(starter as LabDefinition), id: 'my-' + Date.now().toString(36), title: name };
    } else if (source === 'sandbox') {
      const { topology, positions, annotations } = useNetwork.getState();
      def = snapshotTopologyToLabDefinition({
        id: `my-${Date.now().toString(36)}`,
        title: name,
        summary: description,
        briefing: description,
        domain: '2.0',
        difficulty: 1,
        kind: 'guided',
        topology,
        positions,
        annotations,
        objectives: [],
      });
      def.objectives = [];
    } else if (source === 'template') {
      const tpl = LABS.find((l) => l.id === templateId);
      if (tpl)
        def = {
          ...structuredClone(tpl),
          id: `my-${Date.now().toString(36)}`,
          title: name,
        };
    } else if (fileJson) {
      const read = readLabFile(fileJson, isVi);
      if ('error' in read) return setError(read.error);
      def = read.lab;
      def = { ...def, title: name };
    }
    if (!def) {
      setError(isVi ? 'Chọn nguồn tạo lab.' : 'Choose where the lab comes from.');
      return;
    }
    setBusy(true);
    const res = await myLabsRepo.create({
      title: name,
      description: description || (source === 'ccie' || source === 'security' || source === 'enterprise' || source === 'branches' ? starters[source].summary : ''),
      tags,
      definitionJson: JSON.stringify(def),
    });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    if (source === 'file') await myLabsRepo.log(res.data.id, 'imported', `Nhập từ file ${fileName}.`);
    onCreated(res.data.id);
  };

  return (
    <div className="devcfg-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="devcfg-window mylab-dialog" role="dialog" aria-modal="true" aria-labelledby="mylab-create-title">
        <div className="devcfg-titlebar">
          <div className="devcfg-title-text">
            <strong id="mylab-create-title">{isVi ? 'Tạo lab mới' : 'New lab'}</strong>
            <span>{isVi ? 'Lab riêng của bạn — chỉ bạn xem và chỉnh sửa được' : 'Your private lab — only you can see and edit it'}</span>
          </div>
          <button type="button" className="devcfg-close" onClick={onClose} aria-label={isVi ? 'Đóng' : 'Close'}>
            ×
          </button>
        </div>
        <form className="devcfg-body" onSubmit={submit}>
          {error && (
            <div className="dc-alert dc-alert-error" role="alert">
              {error}
            </div>
          )}
          <label className="devcfg-field">
            <span>{isVi ? 'Tên lab' : 'Lab name'}</span>
            <input
              ref={titleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              placeholder={starter?.title ?? (isVi ? 'VD: Inter-VLAN Routing chi nhánh' : 'e.g. Branch inter-VLAN routing')}
            />
          </label>
          <label className="devcfg-field">
            <span>{isVi ? 'Mô tả (không bắt buộc)' : 'Description (optional)'}</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
          </label>
          <label className="devcfg-field">
            <span>{isVi ? 'Thẻ, cách nhau bởi dấu phẩy' : 'Tags, comma separated'}</span>
            <input value={tags} onChange={(e) => setTags(e.target.value)} maxLength={400} placeholder="vlan, ospf, nat" />
          </label>
          <fieldset className="mylab-sources">
            <legend>{isVi ? 'Bắt đầu từ' : 'Start from'}</legend>
            {(
              [
                [
                  'blank',
                  isVi ? 'Sơ đồ trống' : 'Empty canvas',
                  isVi ? 'Tự thêm thiết bị và nối cáp từ đầu' : 'Add devices and cables yourself',
                ],
                [
                  'sandbox',
                  isVi ? 'Mô phỏng hiện tại' : 'Current sandbox',
                  isVi
                    ? `Sao chép ${sandboxDevices} thiết bị cùng cấu hình đang có`
                    : `Copy the ${sandboxDevices} devices and their configuration`,
                ],
                [
                  'full', fullLab.title, isVi ? '34 thiết bị · 43 mục tiêu · Bạn tự cấu hình từ đầu: định tuyến, MPLS, DMVPN, IPsec, firewall, Wi-Fi' : '34 devices · 43 objectives · Configure it all yourself: routing, MPLS, DMVPN, IPsec, firewalls, Wi-Fi',
                ],
                [
                  'full-answer', fullAnswerLab.title, isVi ? 'Cùng mạng đó, đã cấu hình xong · Dùng để so sánh và thử sự cố' : 'The same network, already configured · To compare with, and to break',
                ],
                [
                  'ccie', ccieLab.title, isVi ? '18 thiết bị · 25 mục tiêu · Virtual link · LDP · RIPng · EtherChannel · IPv4 + IPv6' : '18 devices · 25 objectives · Virtual link · LDP · RIPng · EtherChannel · IPv4 + IPv6',
                ],
                [
                  'operations', operationsLab.title, isVi ? '22 thiết bị · Hai đường Internet · PPPoE · VPN từ nhà · Lõi 100G · IPS' : '22 devices · Two Internet lines · PPPoE · VPN from home · 100G core · IPS',
                ],
                [
                  'security', securityLab.title, isVi ? '34 thiết bị · Cặp firewall · 2 ISP · DMZ · VPN chi nhánh' : '34 devices · Firewall pair · 2 ISPs · DMZ · Branch VPN',
                ],
                [
                  'enterprise', enterpriseLab.title, 'Core L3 · 6 VLAN · DHCP · DNS · Wi-Fi',
                ],
                [
                  'branches', branchesLab.title, 'OSPF · EIGRP · BGP · NAT · Wi-Fi · Syslog · NTP',
                ],
                [
                  'hardware',hardwareLab.title,isVi?'Máy in · Máy quét · SFP DAC':'Print · Scan · SFP DAC',
                ],
                [
                  'office',
                  officeLab.title,
                  'DHCP · www.office.lab · Share Folder',
                ],
                [
                  'template',
                  isVi ? 'Bài lab mẫu' : 'Lab template',
                  isVi ? 'Dùng topology của một bài trong Kho Lab' : 'Use the topology of a catalog lab',
                ],
                [
                  'file',
                  isVi ? 'Nhập file JSON' : 'Import JSON file',
                  isVi ? 'Tệp lab JSON đã xuất trước đó' : 'A previously exported JSON lab file',
                ],
              ] as [Source, string, string][]
            ).map(([value, label, hint]) => (
              <label key={value} className={`mylab-source${source === value ? ' active' : ''}`}>
                <input type="radio" name="source" value={value} checked={source === value} onChange={() => setSource(value)} />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {source === 'template' && (
            <label className="devcfg-field">
              <span>{isVi ? 'Bài lab mẫu' : 'Template'}</span>
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {LABS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.domain} · {l.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {source === 'file' && (
            <label className="devcfg-field">
              <span>{isVi ? 'File lab (.json)' : 'Lab file (.json)'}</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > SAFETY_LIMITS.MAX_IMPORT_BYTES) return setError(isVi ? 'File vượt quá 16 MB.' : 'File is larger than 16 MB.');
                  setFileName(f.name);
                  setFileJson(await f.text());
                  if (!title) setTitle(f.name.replace(/\.(?:(?:onenetlab|cnetlab)\.)?json$/i, ''));
                }}
              />
            </label>
          )}
          <div className="mylab-dialog-actions">
            <button type="button" onClick={onClose}>
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={busy || (source === 'file' && !fileJson)}
              data-testid="mylab-create-submit"
            >
              {busy ? (isVi ? 'Đang tạo…' : 'Creating…') : isVi ? 'Tạo và mở lab' : 'Create and open'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LabCard({ lab, onOpen, onChanged }: { lab: UserLabSummary; onOpen: () => void; onChanged: () => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const tags = lab.tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
    onChanged();
  };

  return (
    <article className="mylab-card" aria-labelledby={`mylab-${lab.id}`}>
      <button type="button" className="mylab-card-main" onClick={onOpen} data-testid="mylab-open">
        <span className="card-top">
          <Glyph name="site" size={19} />
          {lab.deviceCount} {isVi ? 'thiết bị' : lab.deviceCount === 1 ? 'device' : 'devices'} · {lab.linkCount} {isVi ? 'kết nối' : lab.linkCount === 1 ? 'link' : 'links'}
        </span>
        <h3 id={`mylab-${lab.id}`}>{lab.title}</h3>
        {lab.description && <p>{lab.description}</p>}
        {tags.length > 0 && (
          <div className="mylab-tags">
            {tags.slice(0, 6).map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        )}
        <span className="mylab-updated">
          {isVi ? 'Cập nhật' : 'Updated'} {relativeTime(lab.updatedAtUtc, isVi)} · v{lab.revision}
        </span>
      </button>
      <div className="mylab-card-actions">
        <button type="button" className="btn-xs btn-primary" onClick={onOpen}>
          {isVi ? 'Mở' : 'Open'}
        </button>
        <button type="button" className="btn-xs" disabled={busy} onClick={() => act(() => myLabsRepo.duplicate(lab.id))}>
          {isVi ? 'Nhân bản' : 'Duplicate'}
        </button>
        <button
          type="button"
          className="btn-xs"
          disabled={busy}
          onClick={async () => {
            const res = await myLabsRepo.get(lab.id);
            if (res.ok) downloadJson(labFileName(lab.title), res.data.definitionJson);
          }}
        >
          {isVi ? 'Xuất JSON' : 'Export'}
        </button>
        <button
          type="button"
          className="btn-xs btn-danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(isVi ? `Xóa vĩnh viễn "${lab.title}" cùng toàn bộ lịch sử?` : `Delete "${lab.title}" and all its history?`))
              void act(() => myLabsRepo.remove(lab.id));
          }}
        >
          {isVi ? 'Xóa' : 'Delete'}
        </button>
      </div>
    </article>
  );
}

export function MyLabsView({ onOpen }: { onOpen: (id: string) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const user = useAuth((s) => s.user);
  const { labs, loading, error, refresh } = useMyLabs();
  const [creating, setCreating] = useState<Source>();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'updated' | 'title' | 'opened'>('updated');
  const [localCount, setLocalCount] = useState(0);
  const [migrating, setMigrating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
    let here = true;
    void (user ? myLabsRepo.localCount() : Promise.resolve(0)).then((n) => here && setLocalCount(n));
    return () => void (here = false);
  }, [refresh, user]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = labs.filter((l) => !q || `${l.title} ${l.description} ${l.tags}`.toLowerCase().includes(q));
    return [...list].sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title, 'vi')
        : sort === 'opened'
          ? (b.lastOpenedAtUtc ?? '').localeCompare(a.lastOpenedAtUtc ?? '')
          : b.updatedAtUtc.localeCompare(a.updatedAtUtc),
    );
  }, [labs, query, sort]);

  return (
    <div className="mylab-page">
      <PageBanner art="topology" title={isVi ? 'Lab của tôi' : 'My Lab'} about={isVi ? 'Lab của riêng bạn, tự lưu và khôi phục được bản cũ' : 'Your own labs, saved as you work, with every version kept'}>
        <button type="button" className="btn-primary" onClick={() => setCreating('blank')} data-testid="mylab-new">
          <Glyph name="plus" /> {isVi ? 'Lab mới' : 'New lab'}
        </button>
      </PageBanner>

      {!user && (
        <div className="mylab-banner" role="status">
          <span>
            {isVi
              ? 'Lab đang lưu trong trình duyệt này. Đăng nhập để mở trên mọi thiết bị.'
              : 'Labs are kept in this browser. Sign in to open them on any device.'}
          </span>
          <a className="btn-sm" href="#/login?next=%23%2Fmy-labs">
            {isVi ? 'Đăng nhập' : 'Sign in'}
          </a>
        </div>
      )}
      {user && localCount > 0 && (
        <div className="mylab-banner" role="status">
          <span>
            {isVi
              ? `Có ${localCount} lab đã lưu trên trình duyệt này trước khi đăng nhập.`
              : `${localCount} labs were saved in this browser before you signed in.`}
          </span>
          <button
            type="button"
            className="btn-sm"
            disabled={migrating}
            onClick={async () => {
              setMigrating(true);
              const r = await myLabsRepo.migrateLocalToAccount();
              setMigrating(false);
              setLocalCount(await myLabsRepo.localCount());
              setNotice(
                isVi
                  ? `Đã chuyển ${r.moved} lab lên tài khoản${r.failed ? `, ${r.failed} lỗi` : ''}.`
                  : `Moved ${r.moved} labs${r.failed ? `, ${r.failed} failed` : ''}.`,
              );
              void refresh();
            }}
          >
            {migrating ? (isVi ? 'Đang chuyển…' : 'Moving…') : isVi ? 'Chuyển lên tài khoản' : 'Move to my account'}
          </button>
        </div>
      )}
      {notice && (
        <div className="dc-alert" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="dc-alert dc-alert-error" role="alert">
          {error}
        </div>
      )}

      {labs.length > 0 && <div className="mylab-filters">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isVi ? 'Tìm theo tên, mô tả, thẻ…' : 'Search title, description, tags…'}
          aria-label={isVi ? 'Tìm lab' : 'Search labs'}
        />
        <label>
          <span className="muted small">{isVi ? 'Sắp xếp' : 'Sort'}</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="updated">{isVi ? 'Mới cập nhật' : 'Recently updated'}</option>
            <option value="opened">{isVi ? 'Mới mở' : 'Recently opened'}</option>
            <option value="title">{isVi ? 'Tên A–Z' : 'Title A–Z'}</option>
          </select>
        </label>
        <span className="muted small">{labs.length} {isVi || labs.length === 1 ? 'lab' : 'labs'}</span>
      </div>}

      {loading && labs.length === 0 ? (
        <div className="mylab-grid" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mylab-card skeleton" />
          ))}
        </div>
      ) : labs.length === 0 ? (
        <section className="mylab-start">
          <h2>{isVi ? 'Tạo lab đầu tiên' : 'Create your first lab'}</h2>
          <div>
            {(
              [
                ['blank', 'plus', isVi ? 'Sơ đồ trống' : 'Empty canvas', isVi ? 'Tự thêm thiết bị và nối cáp' : 'Add devices and cables yourself'],
                ['sandbox', 'copy', isVi ? 'Từ mô phỏng' : 'From the Sandbox', isVi ? 'Lấy sơ đồ và cấu hình đang có' : 'Take its diagram and configuration'],
                ['template', 'site', isVi ? 'Từ bài lab mẫu' : 'From a lab', isVi ? 'Dùng sơ đồ của một bài trong Kho Lab' : 'Use the diagram of a catalogue lab'],
              ] as const
            ).map(([source, icon, title, about]) => (
              <button key={source} type="button" className="domain-card" onClick={() => setCreating(source)}>
                <span className="card-top">
                  <Glyph name={icon} size={20} />
                </span>
                <strong>{title}</strong>
                <small>{about}</small>
              </button>
            ))}
          </div>
        </section>
      ) : shown.length === 0 ? (
        <p className="attempts-none">{isVi ? 'Không có lab phù hợp. Thử từ khóa khác.' : 'No matching labs. Try another search.'}</p>
      ) : (
        <div className="mylab-grid">
          {shown.map((lab) => (
            <LabCard key={lab.id} lab={lab} onOpen={() => onOpen(lab.id)} onChanged={() => void refresh()} />
          ))}
        </div>
      )}

      {creating && (
        <CreateLabDialog
          from={creating}
          onClose={() => setCreating(undefined)}
          onCreated={(id) => {
            setCreating(undefined);
            onOpen(id);
          }}
        />
      )}
    </div>
  );
}
