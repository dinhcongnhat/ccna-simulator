import { useState } from 'react';
import { DOMAINS, type Check, type DomainId, type LabDefinition, type Objective } from '@ccna-sim/engine';
import { useNetwork } from '../state/network';
import { useAuth } from '../state/auth';
import { snapshotTopologyToLabDefinition, useCustomContent } from '../state/customContent';
import { useUiPrefs } from '../i18n/locale';

export interface SaveCustomLabModalProps {
  open: boolean;
  defaultScope?: 'personal' | 'admin';
  onClose: () => void;
  onSaved?: (labId: string) => void;
}

export function SaveCustomLabModal({ open, defaultScope = 'personal', onClose, onSaved }: SaveCustomLabModalProps) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const { topology, positions } = useNetwork();
  const { user } = useAuth();
  const saveCustomLab = useCustomContent((s) => s.saveCustomLab);

  const deviceNames = [...topology.devices.values()].map((d) => d.hostname);

  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState<DomainId>('2.0');
  const [difficulty, setDifficulty] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<LabDefinition['kind']>('guided');
  const [summary, setSummary] = useState('');
  const [briefing, setBriefing] = useState('');
  const [scope, setScope] = useState<'personal' | 'admin'>(defaultScope);

  // Simple verifiable objective builder (Ping check or Hostname check)
  const [objectives, setObjectives] = useState<Objective[]>([]);
  const [objType, setObjType] = useState<'ping' | 'hostname'>('ping');
  const [objFrom, setObjFrom] = useState(deviceNames[0] ?? 'PC1');
  const [objTo, setObjTo] = useState('192.168.30.10');
  const [objText, setObjText] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isAdmin = user?.role === 'admin';

  const addObjective = () => {
    if (objType === 'ping') {
      if (!objFrom || !objTo.trim()) return;
      const check: Check = { type: 'ping', from: objFrom, to: objTo.trim(), expect: 'success' };
      const text = objText.trim() || `Ping thành công từ ${objFrom} đến ${objTo.trim()}`;
      setObjectives((prev) => [...prev, { text, check }]);
    } else {
      if (!objFrom || !objTo.trim()) return;
      const check: Check = { type: 'hostname', device: objFrom, name: objTo.trim() };
      const text = objText.trim() || `Đổi hostname thiết bị ${objFrom} thành ${objTo.trim()}`;
      setObjectives((prev) => [...prev, { text, check }]);
    }
    setObjText('');
  };

  const handleSubmit = (e: React.FormEvent) => {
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
    const id = `${scope === 'admin' ? 'adm' : 'my'}-${slug || 'lab'}-${Date.now().toString(36).slice(-4)}`;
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
      objectives,
    });
    const now = new Date().toISOString();
    saveCustomLab({
      id,
      scope: isAdmin ? scope : 'personal',
      ownerEmail: user?.email ?? 'guest@cnetlab.local',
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

        <form className="devcfg-body" onSubmit={handleSubmit}>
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
            {isAdmin && (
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
              <span className="muted small">{objectives.length} mục tiêu</span>
            </div>
            <div className="devcfg-grid-3">
              <label className="devcfg-field">
                {isVi ? 'Kiểm tra' : 'Check Type'}
                <select value={objType} onChange={(e) => setObjType(e.target.value as 'ping' | 'hostname')}>
                  <option value="ping">Ping thông mạch</option>
                  <option value="hostname">Đổi Hostname</option>
                </select>
              </label>
              <label className="devcfg-field">
                {isVi ? 'Thiết bị nguồn' : 'Device'}
                <select value={objFrom} onChange={(e) => setObjFrom(e.target.value)}>
                  {deviceNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="devcfg-field">
                {objType === 'ping' ? 'IP đích' : 'Hostname mới'}
                <input type="text" value={objTo} onChange={(e) => setObjTo(e.target.value)} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={objText}
                onChange={(e) => setObjText(e.target.value)}
                placeholder={isVi ? 'Mô tả mục tiêu (tùy chọn)' : 'Objective description (optional)'}
                style={{ flex: 1 }}
              />
              <button type="button" className="btn-sm" onClick={addObjective}>
                + {isVi ? 'Thêm mục tiêu' : 'Add Objective'}
              </button>
            </div>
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
            <button type="submit" className="btn-primary" data-testid="save-custom-lab-submit">
              {isVi ? '💾 Lưu bài Lab' : '💾 Save Lab'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
