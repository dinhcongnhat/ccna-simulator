import { useState } from 'react';
import { DOMAINS, type DomainId, type LabDefinition, type Objective } from '@ccna-sim/engine';
import { useNetwork } from '../state/network';
import { useAuth } from '../state/auth';
import { saveSiteLab, siteLabId, snapshotTopologyToLabDefinition, useCustomContent } from '../state/customContent';
import { useUiPrefs } from '../i18n/locale';
import { ObjectiveBuilder } from '../features/objectives/ObjectiveBuilder';

export interface SaveCustomLabModalProps {
  onClose: () => void;
  onSaved?: (labId: string) => void;
}

export function SaveCustomLabModal({ onClose, onSaved }: SaveCustomLabModalProps) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { topology, positions, annotations } = useNetwork();
  const { user } = useAuth();
  const saveCustomLab = useCustomContent((s) => s.saveCustomLab);

  const isAdmin = user?.role === 'admin';
  // A lab of the site that is being changed keeps its address, its brief and its solution.
  const editing = useCustomContent((s) => (isAdmin ? s.editing : undefined));
  const old = editing?.definition;
  const [title, setTitle] = useState(old?.title ?? '');
  const [domain, setDomain] = useState<DomainId>(old?.domain ?? '2.0');
  const [difficulty, setDifficulty] = useState<1 | 2 | 3>(old?.difficulty ?? 1);
  const [kind, setKind] = useState<LabDefinition['kind']>(old?.kind ?? 'guided');
  const [summary, setSummary] = useState(old?.summary ?? '');
  const [briefing, setBriefing] = useState(old?.briefing ?? '');
  const [scope, setScope] = useState<'personal' | 'admin'>(isAdmin ? 'admin' : 'personal');
  const [busy, setBusy] = useState(false);

  const [objectives, setObjectives] = useState<Objective[]>(old?.objectives ?? []);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError(isVi ? 'Vui lòng nhập tên bài Lab.' : 'Please enter a lab title.');
      return;
    }
    if (topology.devices.size === 0) {
      setError(isVi ? 'Sơ đồ đang trống. Hãy thêm ít nhất 1 thiết bị trước khi lưu.' : 'Add at least 1 device first.');
      return;
    }
    const slug = title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36);
    const shared = isAdmin && scope === 'admin';
    const id = shared ? (editing?.id ?? siteLabId(title)) : `my-${slug || 'lab'}-${Date.now().toString(36).slice(-4)}`;
    const definition = snapshotTopologyToLabDefinition({
      id,
      title,
      summary,
      briefing,
      domain,
      difficulty,
      kind,
      topology,
      positions,
      annotations,
      objectives,
    });
    if (shared) {
      if (old) Object.assign(definition, { blueprint: old.domain === domain ? old.blueprint : [domain], solution: old.solution, objectives });
      setBusy(true);
      const res = await saveSiteLab(definition, editing?.published ?? true, editing?.revision ?? 0);
      setBusy(false);
      if (!res.ok) return setError(res.message);
      useCustomContent.setState({ editing: undefined });
      onSaved?.(id);
      return onClose();
    }
    const now = new Date().toISOString();
    saveCustomLab({
      id,
      scope: 'personal',
      ownerEmail: user?.email ?? 'guest@onenetlab.local',
      createdAt: now,
      updatedAt: now,
      published: true,
      definition,
    });
    onSaved?.(id);
    onClose();
  };

  return (
    <div
      className="devcfg-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isVi ? 'Lưu thành bài Lab' : 'Save as Custom Lab'}
      data-testid="save-custom-lab-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="devcfg-window" style={{ height: 'auto', maxHeight: 'calc(100vh - 36px)' }}>
        <div className="devcfg-titlebar">
          <div className="devcfg-title-text">
            <strong>{isVi ? 'Lưu sơ đồ hiện tại thành bài Lab' : 'Save Topology as Playable Lab'}</strong>
            <span>
              {topology.devices.size} {isVi ? 'thiết bị' : 'devices'} · {topology.links.length} {isVi ? 'kết nối' : 'links'}
            </span>
          </div>
          <button type="button" className="devcfg-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <form className="devcfg-body" onSubmit={(e) => void handleSubmit(e)}>
          {error && (
            <div className="dc-alert dc-alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="devcfg-grid-2">
            <label className="devcfg-field">
              {isVi ? 'Tên bài Lab *' : 'Lab Title *'}
              <input
                type="text"
                data-testid="custom-lab-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isVi ? 'VD: Cấu hình DHCP Server & VoIP cho văn phòng' : 'e.g. Office DHCP Server & VoIP Lab'}
              />
            </label>
            <label className="devcfg-field">
              {isVi ? 'Chủ đề CCNA (Domain)' : 'CCNA Domain'}
              <select value={domain} onChange={(e) => setDomain(e.target.value as DomainId)}>
                {(Object.keys(DOMAINS) as DomainId[]).map((d) => (
                  <option key={d} value={d}>
                    {d} {DOMAINS[d]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="devcfg-grid-3">
            <label className="devcfg-field">
              {isVi ? 'Độ khó' : 'Difficulty'}
              <select value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value) as 1 | 2 | 3)}>
                <option value={1}>1 · Cơ bản</option>
                <option value={2}>2 · Trung bình</option>
                <option value={3}>3 · Nâng cao</option>
              </select>
            </label>
            <label className="devcfg-field">
              {isVi ? 'Loại bài' : 'Lab Kind'}
              <select value={kind} onChange={(e) => setKind(e.target.value as LabDefinition['kind'])}>
                <option value="guided">{isVi ? 'Hướng dẫn' : 'Guided'}</option>
                <option value="troubleshoot">{isVi ? 'Gỡ lỗi' : 'Troubleshoot'}</option>
                <option value="challenge">{isVi ? 'Thử thách' : 'Challenge'}</option>
              </select>
            </label>
            {isAdmin && !editing && (
              <label className="devcfg-field">
                {isVi ? 'Phạm vi lưu' : 'Scope'}
                <select value={scope} onChange={(e) => setScope(e.target.value as 'personal' | 'admin')}>
                  <option value="personal">{isVi ? 'Lab cá nhân' : 'Personal Lab'}</option>
                  <option value="admin">{isVi ? 'Xuất bản toàn hệ thống (Admin)' : 'Publish System Lab (Admin)'}</option>
                </select>
              </label>
            )}
          </div>

          <label className="devcfg-field">
            {isVi ? 'Tóm tắt ngắn' : 'Short Summary'}
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={isVi ? 'Mô tả mục tiêu bài thực hành trong 1 câu' : 'One-sentence summary'}
            />
          </label>

          <label className="devcfg-field">
            {isVi ? 'Đề bài & Hướng dẫn chi tiết' : 'Briefing & Requirements'}
            <textarea
              rows={3}
              data-testid="custom-lab-briefing"
              value={briefing}
              onChange={(e) => setBriefing(e.target.value)}
              placeholder={isVi ? '- Cấu hình IP cho máy chủ DHCP\n- Xin IP động cho PC và VoIP Phone\n- Kiểm tra ping thông mạch' : 'Detailed requirements…'}
            />
          </label>

          <div className="devcfg-section">
            <div className="devcfg-section-head">
              <h3>{isVi ? 'Tiêu chí chấm điểm tự động (Objectives)' : 'Auto-Grading Objectives'}</h3>
              <span className="muted small">{objectives.length} {isVi ? 'mục tiêu' : 'objectives'}</span>
            </div>
            <ObjectiveBuilder topology={topology} objectives={objectives} onAdd={(added) => setObjectives((prev) => [...prev, ...added])} />
            {objectives.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {objectives.map((o, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--fs-sm)' }}>
                    <span>✓ {o.text}</span>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => setObjectives((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={onClose}>
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button type="submit" className="btn-primary" disabled={busy} data-testid="save-custom-lab-submit">
              {isVi ? 'Lưu bài Lab' : 'Save Lab'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
