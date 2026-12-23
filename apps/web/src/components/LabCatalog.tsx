import { Glyph } from './Glyph';
import { useMemo, useRef, useState } from 'react';
import { DOMAINS, LABS, summarise, type DomainId, type LabDefinition, type LabProgress } from '@ccna-sim/engine';
import { useStudy } from '../state/study';
import { useCustomContent, type StoredCustomLab } from '../state/customContent';
import { useAuth } from '../state/auth';
import { labFileName, readLabFile } from '../state/myLabs';
import { useUiPrefs } from '../i18n/locale';
import { CORE_50_SET, getLabVi } from '../features/academy/ccnaLabsVi';

import { DeviceIcon, type IconKind } from './DeviceIcon';

function labIcon(d: LabDefinition['topology']['devices'][number]): IconKind {
  if (d.voip) return 'voip';
  if (d.camera) return 'camera';
  if (d.printer) return 'printer';
  if (d.wireless) return 'laptop';
  return d.kind;
}

const KIND_LABEL_EN: Record<LabDefinition['kind'], string> = { guided: 'Guided', troubleshoot: 'Troubleshoot', challenge: 'Challenge' };
const KIND_LABEL_VI: Record<LabDefinition['kind'], string> = { guided: 'Hướng dẫn', troubleshoot: 'Gỡ lỗi', challenge: 'Thử thách' };

const DOMAIN_VI: Record<DomainId, string> = {
  '1.0': 'Nền tảng mạng & Cơ bản',
  '2.0': 'Truy cập mạng (VLAN, STP, Trunk, Wi-Fi)',
  '3.0': 'Định tuyến IP & Dự phòng Gateway',
  '4.0': 'Dịch vụ IP, NAT, ACL & Bảo mật',
  '5.0': 'Vận hành & Tự động hóa mạng',
};

export function Difficulty({ level }: { level: 1 | 2 | 3 }) {
  return (
    <span className="difficulty" aria-label={`Difficulty ${level} of 3`} title={`Difficulty ${level} of 3`}>
      {[1, 2, 3].map((n) => (
        <i key={n} className={n <= level ? 'on' : ''} />
      ))}
    </span>
  );
}

function status(p: LabProgress | undefined, locale: 'vi' | 'en'): { label: string; className: string } {
  if (p?.completedAt) return { label: locale === 'vi' ? 'Hoàn thành' : 'Done', className: 'done' };
  if (p) return { label: locale === 'vi' ? 'Đang làm' : 'Started', className: 'started' };
  return { label: locale === 'vi' ? 'Mới' : 'New', className: 'new' };
}

function Bar({ done, total }: { done: number; total: number }) {
  return (
    <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <div style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  );
}

/**
 * The lab picker: system CCNA labs (84 built-in + Admin-published labs), Core 50 track,
 * AND Personal Custom Labs ("Lab cá nhân") created & managed by users!
 */
export function LabCatalog({
  onOpen,
  onOpen3D,
  onCreateInSandbox,
}: {
  onOpen: (labId: string) => void;
  onOpen3D?: (labId: string) => void;
  onCreateInSandbox?: () => void;
}) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { progress, forgetProgress } = useStudy();
  const { user } = useAuth();
  const { customLabs, hiddenBuiltinLabIds, saveCustomLab, deleteCustomLab } = useCustomContent();

  const [track, setTrack] = useState<'all' | 'core50' | 'my-labs'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | LabDefinition['kind']>('all');
  const [query, setQuery] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  const personalLabs = useMemo(
    () => customLabs.filter((l) => l.scope === 'personal'),
    [customLabs],
  );

  const systemLabs = useMemo(() => {
    const hidden = new Set(hiddenBuiltinLabIds);
    const adminPublished = customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition);
    const builtin = LABS.filter((l) => !hidden.has(l.id));
    return [...adminPublished, ...builtin];
  }, [customLabs, hiddenBuiltinLabIds]);

  const filteredLabs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = track === 'my-labs' ? personalLabs.map((l) => l.definition) : systemLabs;
    return base.filter((lab) => {
      if (track === 'core50' && !CORE_50_SET.has(lab.id)) return false;
      if (kindFilter !== 'all' && lab.kind !== kindFilter) return false;
      if (!q) return true;
      const vi = getLabVi(lab.id);
      const hay = `${lab.id} ${lab.title} ${lab.summary} ${vi?.titleVi ?? ''} ${vi?.summaryVi ?? ''} ${lab.blueprint.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [track, kindFilter, query, personalLabs, systemLabs]);

  const summary = summarise(progress, filteredLabs);
  const done = summary.reduce((n, s) => n + s.done, 0);
  const totalShown = filteredLabs.length;
  const kindLabels = isVi ? KIND_LABEL_VI : KIND_LABEL_EN;

  const exportLabJson = (lab: LabDefinition) => {
    const blob = new Blob([JSON.stringify(lab, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = labFileName(lab.title);
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportLabFile = async (file: File) => {
    try {
      const read = readLabFile(await file.text(), isVi);
      if ('error' in read) return window.alert(read.error);
      const parsed = { ...read.lab, title: read.lab.title || file.name.replace(/\.(cnetlab\.)?json$/i, '') };
      const id = `my-imp-${Date.now().toString(36).slice(-5)}`;
      const entry: StoredCustomLab = {
        id,
        scope: 'personal',
        ownerEmail: user?.email ?? 'guest@cnetlab.local',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        published: true,
        definition: { ...parsed, id },
      };
      saveCustomLab(entry);
      setTrack('my-labs');
    } catch {
      window.alert(isVi ? 'Tệp JSON bài Lab không hợp lệ.' : 'Invalid Lab JSON file.');
    }
  };

  return (
    <div className="lab-catalog" data-testid="lab-catalog">
      <div className="catalog-head">
        <div>
          <h2>{isVi ? 'Kho bài Lab CCNA' : 'Study Labs'}</h2>
          <p className="muted">
            {isVi
              ? `${systemLabs.length} lab hệ thống · ${personalLabs.length} lab cá nhân`
              : `${systemLabs.length} system labs · ${personalLabs.length} personal labs`}
          </p>
        </div>
        <div className="overall">
          <strong>
            {done} / {totalShown}
          </strong>{' '}
          {isVi ? 'bài lab hoàn thành' : 'labs complete'}
          <Bar done={done} total={totalShown} />
        </div>
      </div>

      {/* Track Switcher + Personal Labs + Search + Filters */}
      <div className="lab-catalog-controls">
        <div className="dc-segmented" role="tablist" aria-label={isVi ? 'Chọn bộ bài Lab' : 'Select lab track'}>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'all'}
            className={track === 'all' ? 'active' : ''}
            data-testid="lab-track-all"
            onClick={() => setTrack('all')}
          >
            {isVi ? `Hệ thống (${systemLabs.length})` : `All Labs (${systemLabs.length})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'core50'}
            className={track === 'core50' ? 'active' : ''}
            data-testid="lab-track-core50"
            onClick={() => setTrack('core50')}
          >
            <Glyph name="star" size={14}/> {isVi ? '50 lab trọng tâm' : 'Core 50'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'my-labs'}
            className={track === 'my-labs' ? 'active' : ''}
            data-testid="lab-track-personal"
            onClick={() => setTrack('my-labs')}
          >
            {isVi ? `Lab cá nhân (${personalLabs.length})` : `My Labs (${personalLabs.length})`}
          </button>
        </div>

        <label className="qbank-search-field">
          <span className="sr-only">{isVi ? 'Tìm bài Lab' : 'Search labs'}</span>
          <input
            type="search"
            data-testid="lab-search-input"
            placeholder={isVi ? 'Tìm bài lab…' : 'Search labs…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        <label className="inline-select">
          {isVi ? 'Loại bài' : 'Type'}
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | LabDefinition['kind'])}>
            <option value="all">{isVi ? 'Tất cả' : 'All'}</option>
            <option value="guided">{kindLabels.guided}</option>
            <option value="troubleshoot">{kindLabels.troubleshoot}</option>
            <option value="challenge">{kindLabels.challenge}</option>
          </select>
        </label>

        {onCreateInSandbox && (
          <button
            type="button"
            className="btn-primary btn-sm"
            data-testid="create-personal-lab-btn"
            onClick={onCreateInSandbox}
          >
            {isVi ? '+ Tạo Lab cá nhân' : '+ Create My Lab'}
          </button>
        )}

        <button type="button" className="btn-sm" onClick={() => importRef.current?.click()}>
          {isVi ? 'Nhập JSON' : 'Import JSON'}
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportLabFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {filteredLabs.length === 0 ? (
        <div className="panel-card" style={{ alignItems: 'flex-start' }}>
          <p className="muted" style={{ margin: 0 }}>
            {track === 'my-labs'
              ? isVi
                ? 'Chọn “Lưu Lab” trong Sandbox để tạo lab cá nhân.'
                : 'No personal labs yet. Build any topology in Sandbox and click "Save as Lab"!'
              : isVi
                ? `Không tìm thấy bài Lab nào khớp "${query}".`
                : `No labs match "${query}".`}
          </p>
          {track === 'my-labs' && onCreateInSandbox && (
            <button type="button" className="btn-primary btn-sm" onClick={onCreateInSandbox}>
              {isVi ? 'Mở Sandbox để thiết kế Lab ngay →' : 'Design Lab in Sandbox →'}
            </button>
          )}
        </div>
      ) : (
        summary.map((s) => (
          <section key={s.domain} className="domain">
            <div className="domain-head">
              <h3>
                {s.domain} {isVi ? DOMAIN_VI[s.domain] : s.name}
              </h3>
              <span className="muted">
                {s.done}/{s.total}
              </span>
              <Bar done={s.done} total={s.total} />
            </div>
            <div className="cards">
              {filteredLabs
                .filter((l) => l.domain === s.domain)
                .map((lab) => {
                  const st = status(progress[lab.id], locale);
                  const vi = getLabVi(lab.id);
                  const isCore = CORE_50_SET.has(lab.id);
                  const isPersonal = personalLabs.some((p) => p.id === lab.id);
                  const isAdminCreated = customLabs.some((p) => p.id === lab.id && p.scope === 'admin');
                  return (
                    <div key={lab.id} className="lab-card-wrap">
                      <button type="button" className={`card ${st.className}`} onClick={() => onOpen(lab.id)}>
                        <span className="card-top">
                          <span className={`kind ${lab.kind}`}>{kindLabels[lab.kind]}</span>
                          {isCore && track !== 'core50' && <span title={isVi ? 'Lab trọng tâm' : 'Core 50'} className="lab-star"><Glyph name="star" size={14}/></span>}
                          {isPersonal && <span className="tag lab-core-badge">{isVi ? 'Cá nhân' : 'Personal'}</span>}
                          {isAdminCreated && <span className="tag lab-core-badge">Admin</span>}
                          <Difficulty level={lab.difficulty} />
                          {st.className!=='new' && <span className={`status ${st.className}`}>{st.label}</span>}
                        </span>
                        <span className="card-title">{isVi && vi ? vi.titleVi : lab.title}</span>
                        <span className="card-summary">{isVi && vi ? vi.summaryVi : lab.summary}</span>
                        <span className="tags">
                          {lab.blueprint.map((b) => (
                            <span key={b} className="tag">
                              {b}
                            </span>
                          ))}
                          <span className="tag lab-icons">
                            {[...new Set(lab.topology.devices.map(labIcon))].slice(0, 4).map(kind => <DeviceIcon key={kind} kind={kind} size={18} />)}
                            {lab.topology.devices.length}
                          </span>
                        </span>
                      </button>
                      <div style={{ display: 'flex', gap: 4, position: 'absolute', right: 8, bottom: 8 }}>
                        {isPersonal && (
                          <>
                            <button
                              type="button"
                              className="btn-xs"
                              title={isVi ? 'Xuất JSON' : 'Export JSON'}
                              onClick={() => exportLabJson(lab)}
                            >
                              <Glyph name="download" size={14}/>
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              title={isVi ? 'Xóa bài Lab cá nhân' : 'Delete personal lab'}
                              onClick={() => {
                                if (window.confirm(isVi ? `Xóa bài Lab "${lab.title}"?` : `Delete "${lab.title}"?`)) {
                                  deleteCustomLab(lab.id);
                                }
                              }}
                            >
                              <Glyph name="trash" size={14}/>
                            </button>
                          </>
                        )}
                        {onOpen3D && (
                          <button
                            type="button"
                            className="btn-xs"
                            title={isVi ? 'Nạp sơ đồ bài Lab này vào tủ Rack 3D Data Center' : 'Open this lab mounted in 3D Data Center Rack'}
                            onClick={() => onOpen3D(lab.id)}
                          >
                            <Glyph name="cube" size={14}/> Rack 3D
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </section>
        ))
      )}

      {done > 0 || Object.keys(progress).length > 0 ? (
        <p>
          <button
            type="button"
            className="link"
            onClick={() => window.confirm('Forget all lab progress saved in this browser?') && forgetProgress()}
          >
            {isVi ? 'Đặt lại tiến độ toàn bộ Lab' : 'Reset all progress'}
          </button>
        </p>
      ) : null}
    </div>
  );
}
