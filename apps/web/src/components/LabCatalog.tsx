import { useMemo, useState } from 'react';
import { DOMAINS, LABS, summarise, type DomainId, type LabDefinition, type LabProgress } from '@ccna-sim/engine';
import { useStudy } from '../state/study';
import { useUiPrefs } from '../i18n/locale';
import { CORE_50_SET, getLabVi } from '../features/academy/ccnaLabsVi';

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
 * The lab picker: all 84 live-engine CCNA labs (including a curated 50-Lab CCNA Exam Track),
 * searchable, filterable, localized VI/EN, with 1-click launch in both 2D Studio and 3D Rack Mode.
 */
export function LabCatalog({
  onOpen,
  onOpen3D,
}: {
  onOpen: (labId: string) => void;
  onOpen3D?: (labId: string) => void;
}) {
  const locale = useUiPrefs((s) => s.locale);
  const { progress, forgetProgress } = useStudy();
  const [track, setTrack] = useState<'all' | 'core50'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | LabDefinition['kind']>('all');
  const [query, setQuery] = useState('');

  const filteredLabs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LABS.filter((lab) => {
      if (track === 'core50' && !CORE_50_SET.has(lab.id)) return false;
      if (kindFilter !== 'all' && lab.kind !== kindFilter) return false;
      if (!q) return true;
      const vi = getLabVi(lab.id);
      const hay = `${lab.id} ${lab.title} ${lab.summary} ${vi?.titleVi ?? ''} ${vi?.summaryVi ?? ''} ${lab.blueprint.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [track, kindFilter, query]);

  const summary = summarise(progress, filteredLabs);
  const done = summary.reduce((n, s) => n + s.done, 0);
  const totalShown = filteredLabs.length;
  const kindLabels = locale === 'vi' ? KIND_LABEL_VI : KIND_LABEL_EN;

  return (
    <div className="lab-catalog" data-testid="lab-catalog">
      <div className="catalog-head">
        <div>
          <h2>{locale === 'vi' ? 'Kho Bài Lab Thực Hành CCNA (84 Bài · Lộ trình 50 Bài Chuẩn Thi)' : 'Study labs'}</h2>
          <p className="muted">
            {locale === 'vi'
              ? 'Toàn bộ 84 bài lab chạy trực tiếp trên Cisco IOS Engine thật (CLI, bắt gói tin, chấm điểm tự động thời gian thực). Hỗ trợ mở ở cả 2D Studio lẫn tủ Rack 3D Data Center.'
              : 'Hands-on labs mapped to the CCNA 200-301 v2.0 blueprint. Each one is graded against the live network, and your progress is saved in this browser.'}
          </p>
        </div>
        <div className="overall">
          <strong>
            {done} / {totalShown}
          </strong>{' '}
          {locale === 'vi' ? 'bài lab hoàn thành' : 'labs complete'}
          <Bar done={done} total={totalShown} />
        </div>
      </div>

      {/* Curated 50-Lab Track Switcher & Filters */}
      <div className="lab-catalog-controls">
        <div className="dc-segmented" role="tablist" aria-label={locale === 'vi' ? 'Chọn bộ bài Lab' : 'Select lab track'}>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'all'}
            className={track === 'all' ? 'active' : ''}
            data-testid="lab-track-all"
            onClick={() => setTrack('all')}
          >
            {locale === 'vi' ? `Toàn bộ (${LABS.length})` : `All Labs (${LABS.length})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={track === 'core50'}
            className={track === 'core50' ? 'active' : ''}
            data-testid="lab-track-core50"
            onClick={() => setTrack('core50')}
          >
            {locale === 'vi' ? '⭐ 50 Bài Lab Trọng Tâm CCNA' : '⭐ Core 50 CCNA Track'}
          </button>
        </div>

        <label className="qbank-search-field">
          <span className="sr-only">{locale === 'vi' ? 'Tìm bài Lab' : 'Search labs'}</span>
          <input
            type="search"
            data-testid="lab-search-input"
            placeholder={locale === 'vi' ? 'Tìm VLAN, OSPF, NAT, ACL, STP, HSRP, DHCP, SSH…' : 'Search VLAN, OSPF, NAT, ACL, STP, HSRP…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        <label className="inline-select">
          {locale === 'vi' ? 'Loại bài' : 'Type'}
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | LabDefinition['kind'])}>
            <option value="all">{locale === 'vi' ? 'Tất cả' : 'All'}</option>
            <option value="guided">{kindLabels.guided}</option>
            <option value="troubleshoot">{kindLabels.troubleshoot}</option>
            <option value="challenge">{kindLabels.challenge}</option>
          </select>
        </label>
      </div>

      {filteredLabs.length === 0 ? (
        <div className="panel-card">
          <p className="muted">
            {locale === 'vi'
              ? `Không tìm thấy bài Lab nào khớp "${query}". Hãy xóa từ khóa tìm kiếm.`
              : `No labs match "${query}". Clear your search filter.`}
          </p>
        </div>
      ) : (
        summary.map((s) => (
          <section key={s.domain} className="domain">
            <div className="domain-head">
              <h3>
                {s.domain} {locale === 'vi' ? DOMAIN_VI[s.domain] : s.name}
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
                  return (
                    <div key={lab.id} className="lab-card-wrap">
                      <button type="button" className={`card ${st.className}`} onClick={() => onOpen(lab.id)}>
                        <span className="card-top">
                          <span className={`kind ${lab.kind}`}>{kindLabels[lab.kind]}</span>
                          {isCore && <span className="tag lab-core-badge">50 Core</span>}
                          <Difficulty level={lab.difficulty} />
                          <span className={`status ${st.className}`}>{st.label}</span>
                        </span>
                        <span className="card-title">{locale === 'vi' && vi ? vi.titleVi : lab.title}</span>
                        <span className="card-summary">{locale === 'vi' && vi ? vi.summaryVi : lab.summary}</span>
                        <span className="tags">
                          {lab.blueprint.map((b) => (
                            <span key={b} className="tag">
                              {b}
                            </span>
                          ))}
                        </span>
                      </button>
                      {onOpen3D && (
                        <button
                          type="button"
                          className="btn-xs lab-3d-launch"
                          title={locale === 'vi' ? 'Nạp sơ đồ bài Lab này vào tủ Rack 3D Data Center' : 'Open this lab mounted in 3D Data Center Rack'}
                          onClick={() => onOpen3D(lab.id)}
                        >
                          🧊 Rack 3D
                        </button>
                      )}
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
            {locale === 'vi' ? 'Đặt lại tiến độ toàn bộ Lab' : 'Reset all progress'}
          </button>
        </p>
      ) : null}
    </div>
  );
}
