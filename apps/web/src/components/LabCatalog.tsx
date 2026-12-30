import { Diagram } from './pbq/bodies';
import { pathLabs } from '../features/academy/pathLabs';
import { pathStages } from '../features/academy/pathStages';
import { FilterMenu, Popover } from './FilterMenu';
import { Glyph } from './Glyph';
import { LabRack } from './LabRack';
import { useMemo, useRef, useState } from 'react';
import { DOMAINS, LABS, summarise, type DomainId, type LabDefinition, type LabProgress } from '@ccna-sim/engine';
import { shortDomain } from './domainNames';
import { useStudy } from '../state/study';
import { useCustomContent, type StoredCustomLab } from '../state/customContent';
import { useAuth } from '../state/auth';
import { labFileName, readLabFile } from '../state/myLabs';
import { useUiPrefs } from '../i18n/locale';
import { CORE_50_SET, getLabVi } from '../features/academy/ccnaLabsVi';

const pathSearch = new Map(
  pathLabs.vi.map((v, i) => [v.id, [v.title, v.summary, pathLabs.en[i]!.title, pathLabs.en[i]!.summary].join(' ')]),
);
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

/** How many labs are listed before “show more”. */
const FIRST = 12;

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

  const [preview, setPreview] = useState<LabDefinition>();
  const [focus, setFocus] = useState('');
  const [track, setTrack] = useState<'all' | 'path' | 'core50' | 'my-labs'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | LabDefinition['kind']>('all');
  const [level, setLevel] = useState('');
  const [state, setState] = useState('');
  const [query, setQuery] = useState('');
  /** The domain picked in the rack; until then the one with work to go on with. */
  const [picked, setPicked] = useState<string>();
  const [more, setMore] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const personalLabs = useMemo(() => customLabs.filter((l) => l.scope === 'personal'), [customLabs]);

  const path = useMemo(
    () => pathStages(locale, hiddenBuiltinLabIds).flatMap((stage) => stage.labs),
    [locale, hiddenBuiltinLabIds],
  );
  const systemLabs = useMemo(() => {
    const hidden = new Set(hiddenBuiltinLabIds);
    const adminPublished = customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition);
    const builtin = LABS.filter((l) => !hidden.has(l.id));
    return [...adminPublished, ...builtin, ...pathLabs[locale].filter((l) => !hidden.has(l.id))];
  }, [customLabs, hiddenBuiltinLabIds, locale]);

  const filteredLabs = useMemo(() => {
    const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
    const q = normalize(query.trim());
    const base = track === 'path' ? path : track === 'my-labs' ? personalLabs.map((l) => l.definition) : systemLabs;
    return base.filter((lab) => {
      if (track === 'core50' && !CORE_50_SET.has(lab.id)) return false;
      if (kindFilter !== 'all' && lab.kind !== kindFilter) return false;
      if ((level && String(lab.difficulty) !== level) || (state && status(progress[lab.id], locale).className !== state)) return false;
      if (!q) return true;
      const vi = getLabVi(lab.id);
      const hay =
        `${lab.id} ${pathSearch.get(lab.id) ?? ''} ${lab.title} ${lab.summary} ${vi?.titleVi ?? ''} ${vi?.summaryVi ?? ''} ${lab.blueprint.join(' ')}`.toLowerCase();
      return normalize(hay).includes(q);
    });
  }, [track, kindFilter, query, personalLabs, systemLabs, path, locale, level, state, progress]);

  const summary = summarise(progress, filteredLabs);
  const done = summary.reduce((n, s) => n + s.done, 0);
  const kindLabels = isVi ? KIND_LABEL_VI : KIND_LABEL_EN;
  const filterCount = Number(Boolean(level)) + Number(Boolean(state)) + Number(kindFilter !== 'all');
  // One domain is open to start with: the one with work begun, else the first that is not finished.
  const begun = filteredLabs.find((l) => progress[l.id] && !progress[l.id]!.completedAt)?.domain;
  const current = begun ?? summary.find((s) => s.done < s.total)?.domain ?? summary[0]?.domain;
  const searching = Boolean(query.trim()) || filterCount > 0 || track === 'my-labs';
  const domain = summary.some((x) => x.domain === picked && x.total) ? picked : searching ? undefined : current;
  const listed = domain ? filteredLabs.filter((l) => l.domain === domain) : filteredLabs;
  const shown = more ? listed : listed.slice(0, FIRST);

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
      const parsed = { ...read.lab, title: read.lab.title || file.name.replace(/\.(?:(?:onenetlab|cnetlab)\.)?json$/i, '') };
      const id = `my-imp-${Date.now().toString(36).slice(-5)}`;
      const entry: StoredCustomLab = {
        id,
        scope: 'personal',
        ownerEmail: user?.email ?? 'guest@onenetlab.local',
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
      {preview && (
        <dialog
          className="preview-lab"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => setPreview(undefined)}
        >
          <div className="path-title">
            <h2>{isVi ? (getLabVi(preview.id)?.titleVi ?? preview.title) : preview.title}</h2>
            <button onClick={() => setPreview(undefined)}>{isVi ? 'Đóng' : 'Close'}</button>
          </div>
          <p>{isVi ? (getLabVi(preview.id)?.summaryVi ?? preview.summary) : preview.summary}</p>
          <Diagram preview q={{ topology: preview.topology }} active={focus} onPick={setFocus} />
          <div className="path-title">
            <span>
              {focus} · {preview.objectives.length} {isVi ? 'mục tiêu' : 'objectives'}
            </span>
            <button className="btn-primary" onClick={() => onOpen(preview.id)}>
              {isVi ? 'Mở bài' : 'Open lab'} →
            </button>
          </div>
        </dialog>
      )}
      <div className="page-top labs-top">
        <div>
          <h1>{isVi ? 'Kho Lab CCNA' : 'CCNA Lab Library'}</h1>
          <p><strong>{filteredLabs.length}</strong> {isVi ? 'bài lab' : filteredLabs.length === 1 ? 'lab' : 'labs'}</p>
        </div>
        <label className="lab-search">
          <Glyph name="search" size={19} />
          <span className="sr-only">{isVi ? 'Tìm bài Lab' : 'Search labs'}</span>
          <input
            type="search"
            data-testid="lab-search-input"
            placeholder={isVi ? 'Tìm bài lab, ví dụ OSPF' : 'Search labs, for example OSPF'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMore(false);
              setPicked(undefined);
            }}
          />
        </label>
      </div>

      <div className="library-bar">
        <div className="dc-segmented" role="tablist" aria-label={isVi ? 'Chọn bộ bài Lab' : 'Select lab track'}>
          {(
            [
              ['all', 'lab-track-all', isVi ? 'Tất cả' : 'All', systemLabs.length],
              ['path', 'lab-track-path', isVi ? 'Theo lộ trình' : 'Path labs', path.length],
              ['core50', 'lab-track-core50', isVi ? 'Trọng tâm' : 'Core', CORE_50_SET.size],
              ['my-labs', 'lab-track-personal', isVi ? 'Cá nhân' : 'Mine', personalLabs.length],
            ] as const
          ).map(([id, testId, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={track === id}
              className={track === id ? 'active' : ''}
              data-testid={testId}
              onClick={() => {
                setTrack(id);
                setPicked(undefined);
                setMore(false);
              }}
            >
              {label} <small>{count}</small>
            </button>
          ))}
        </div>
        <FilterMenu
          count={filterCount}
          onClear={() => {
            setLevel('');
            setState('');
            setKindFilter('all');
          }}
        >
          <label>
            {isVi ? 'Độ khó' : 'Level'}
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">{isVi ? 'Tất cả' : 'All'}</option>
              {[1, 2, 3].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </label>
          <label>
            {isVi ? 'Tiến độ' : 'Progress'}
            <select value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">{isVi ? 'Tất cả' : 'All'}</option>
              <option value="new">{isVi ? 'Chưa làm' : 'New'}</option>
              <option value="started">{isVi ? 'Đang làm' : 'Started'}</option>
              <option value="done">{isVi ? 'Hoàn thành' : 'Done'}</option>
            </select>
          </label>
          <label>
            {isVi ? 'Loại bài' : 'Type'}
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | LabDefinition['kind'])}>
              <option value="all">{isVi ? 'Tất cả' : 'All'}</option>
              <option value="guided">{kindLabels.guided}</option>
              <option value="troubleshoot">{kindLabels.troubleshoot}</option>
              <option value="challenge">{kindLabels.challenge}</option>
            </select>
          </label>
        </FilterMenu>
        <Popover label={isVi ? 'Lab của tôi' : 'My labs'} icon="plus" testId="lab-add-btn" iconOnly>
          {onCreateInSandbox && (
            <button type="button" data-testid="create-personal-lab-btn" onClick={onCreateInSandbox}>
              {isVi ? 'Tạo lab trong mô phỏng' : 'Create a lab in Sandbox'}
            </button>
          )}
          <button type="button" onClick={() => importRef.current?.click()}>
            {isVi ? 'Nhập lab từ tệp JSON' : 'Import a lab from JSON'}
          </button>
        </Popover>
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
                ? 'Chọn “Lưu Lab” trong mô phỏng để tạo lab cá nhân.'
                : 'No personal labs yet. Build any topology in Sandbox and click "Save as Lab"!'
              : isVi
                ? `Không tìm thấy bài Lab nào khớp "${query}".`
                : `No labs match "${query}".`}
          </p>
          {(query || filterCount > 0) && (
            <button type="button" onClick={() => {
              setQuery('');
              setLevel('');
              setState('');
              setKindFilter('all');
              setPicked(undefined);
              setMore(false);
            }}>{isVi ? 'Xóa tìm kiếm và bộ lọc' : 'Clear search and filters'}</button>
          )}
          {track === 'my-labs' && onCreateInSandbox && (
            <button type="button" className="btn-primary btn-sm" onClick={onCreateInSandbox}>
              {isVi ? 'Mở mô phỏng để thiết kế Lab ngay →' : 'Design Lab in Sandbox →'}
            </button>
          )}
        </div>
      ) : (
        <div className="lab-room">
          <LabRack
            label={isVi ? 'Chủ đề' : 'Domains'}
            noun={isVi ? 'lab' : 'labs'}
            picked={domain}
            onPick={(d) => {
              setPicked(searching && d === picked ? undefined : d);
              setMore(false);
            }}
            units={(Object.keys(DOMAINS) as DomainId[]).map((d) => {
              const x = summary.find((y) => y.domain === d);
              return { domain: d, name: shortDomain(d, isVi), total: x?.total ?? 0 };
            })}
          />
          <section className="lab-list" aria-label={isVi ? 'Các bài lab' : 'Labs'}>
            <p className="library-found" role="status" data-testid="lab-total">
              <strong>{domain ? (isVi ? DOMAIN_VI[domain as DomainId] : DOMAINS[domain as DomainId]) : isVi ? 'Kết quả' : 'Results'}</strong>
              <span>
                {listed.length} {isVi ? 'bài' : listed.length === 1 ? 'lab' : 'labs'}
              </span>
            </p>
              {shown.map((lab) => {
                  const st = status(progress[lab.id], locale);
                  const vi = getLabVi(lab.id);
                  const title = isVi && vi ? vi.titleVi : lab.title;
                  const isPersonal = personalLabs.some((p) => p.id === lab.id);
                  return (
                    <div key={lab.id} className={`lab-tile ${st.className}`}>
                      <button type="button" className="lab-open" title={isVi && vi ? vi.summaryVi : lab.summary} onClick={() => onOpen(lab.id)}>
                        <span className="lab-name">{title}</span>
                        <span className="lab-facts">
                          <Difficulty level={lab.difficulty} />
                          {lab.kind !== 'guided' && <span>{kindLabels[lab.kind]}</span>}
                          {st.className !== 'new' && <span className={`status ${st.className}`}>{st.label}</span>}
                        </span>
                      </button>
                      <div className="lab-extras">
                        {lab.topology.devices.length > 0 && (
                          <button
                            type="button"
                            aria-label={isVi ? 'Xem sơ đồ' : 'Preview'}
                            title={isVi ? 'Xem sơ đồ' : 'Preview'}
                            onClick={() => {
                              setFocus(lab.topology.devices[0]!.hostname);
                              setPreview(lab);
                            }}
                          >
                            <Glyph name="ip" size={15} />
                          </button>
                        )}
                        {onOpen3D && (
                          <button type="button" aria-label={isVi ? 'Mở trong trung tâm dữ liệu 3D' : 'Open in the 3D data center'} title={isVi ? 'Mở trong trung tâm dữ liệu 3D' : 'Open in the 3D data center'} onClick={() => onOpen3D(lab.id)}>
                            <Glyph name="cube" size={15} />
                          </button>
                        )}
                        {isPersonal && (
                          <>
                            <button type="button" aria-label={isVi ? 'Xuất JSON' : 'Export JSON'} title={isVi ? 'Xuất JSON' : 'Export JSON'} onClick={() => exportLabJson(lab)}>
                              <Glyph name="download" size={15} />
                            </button>
                            <button
                              type="button"
                              aria-label={isVi ? 'Xóa bài Lab cá nhân' : 'Delete personal lab'}
                              title={isVi ? 'Xóa bài Lab cá nhân' : 'Delete personal lab'}
                              onClick={() => {
                                if (window.confirm(isVi ? `Xóa bài Lab "${lab.title}"?` : `Delete "${lab.title}"?`)) deleteCustomLab(lab.id);
                              }}
                            >
                              <Glyph name="trash" size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
              })}
            {listed.length > shown.length && (
              <button type="button" className="lab-more" data-testid="lab-show-more" onClick={() => setMore(true)}>
                {isVi ? `Xem thêm ${listed.length - shown.length} bài` : `Show ${listed.length - shown.length} more`}
              </button>
            )}
          </section>
        </div>
      )}

      {done > 0 || Object.keys(progress).length > 0 ? (
        <p>
          <button
            type="button"
            className="link"
            onClick={() => window.confirm(isVi ? 'Xóa toàn bộ tiến độ lab của bạn, kể cả trên tài khoản đang đăng nhập?' : 'Forget all lab progress, including the signed-in account?') && forgetProgress()}
          >
            {isVi ? 'Đặt lại tiến độ toàn bộ Lab' : 'Reset all progress'}
          </button>
        </p>
      ) : null}
    </div>
  );
}
