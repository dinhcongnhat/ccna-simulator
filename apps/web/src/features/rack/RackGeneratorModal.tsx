import { useEffect, useMemo, useRef, useState } from 'react';
import type { RackFrameType, RackTemplatePreset } from '@ccna-sim/contracts';
import { planRackGeneration, planRackKit, presetDefaults, type RackKit } from '@ccna-sim/lab-domain';
import { newId } from './actions';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';

const KITS: { id: RackKit; vi: [string, string]; en: [string, string] }[] = [
  { id: 'small-office', vi: ['Văn phòng nhỏ', '12U: router, switch 24 cổng, patch panel, 2 PC, 1 AP'], en: ['Small office', '12U: router, 24-port switch, patch panel, 2 PCs, 1 AP'] },
  { id: 'floor', vi: ['Tủ tầng', '24U: 2 switch truy cập nối SFP lên switch L3, 2 patch panel, router'], en: ['Floor closet', '24U: 2 access switches with SFP uplinks to an L3 switch, 2 patch panels, router'] },
  { id: 'core', vi: ['Tủ core', '42U: 2 core L3, 2 phân phối, 2 router, 2 máy chủ, đấu dự phòng'], en: ['Core', '42U: 2 L3 cores, 2 distribution, 2 routers, 2 servers, redundant links'] },
  { id: 'security', vi: ['Tủ bảo mật', '24U: cặp firewall dự phòng, DMZ có web server, switch L3, router biên'], en: ['Security', '24U: firewall failover pair, DMZ with a web server, L3 switch, edge router'] },
];

export function RackGeneratorModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const { runtime, dispatch, selectRack, selectDevice } = useStudio();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [preset, setPreset] = useState<RackTemplatePreset>('datacenter-42u');
  const [rackCount, setRackCount] = useState(1);
  const [units, setUnits] = useState(42);
  const [widthMm, setWidthMm] = useState(600);
  const [depthMm, setDepthMm] = useState(1000);
  const [frameType, setFrameType] = useState<RackFrameType>('closed-cabinet');
  const [racksPerRow, setRacksPerRow] = useState(4);
  const [aisleGapMm, setAisleGapMm] = useState(1200);
  const [seed, setSeed] = useState(42);
  const [autoPlaceUnplaced, setAutoPlaceUnplaced] = useState(true);
  const [addInfrastructure, setAddInfrastructure] = useState(true);
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  const handlePresetChange = (next: RackTemplatePreset) => {
    setPreset(next);
    if (next !== 'custom') {
      const def = presetDefaults(next);
      setUnits(def.units);
      setWidthMm(def.widthMm);
      setDepthMm(def.depthMm);
      setFrameType(def.frameType);
    }
  };

  // Deterministic live preview before committing transaction!
  const preview = useMemo(() => {
    if (!open) return null;
    return planRackGeneration(runtime.currentPhysical, {
      preset,
      rackCount,
      units,
      widthMm,
      depthMm,
      frameType,
      racksPerRow,
      aisleGapMm,
      seed,
      autoPlaceUnplaced,
      respectLocked: true,
      addInfrastructure,
    });
  }, [
    open,
    runtime,
    preset,
    rackCount,
    units,
    widthMm,
    depthMm,
    frameType,
    racksPerRow,
    aisleGapMm,
    seed,
    autoPlaceUnplaced,
    addInfrastructure,
  ]);

  const build = (kit: RackKit) => {
    const { rackId, commands } = planRackKit(runtime.currentPhysical, kit, newId('kit'), configured ? runtime.freeSite() : undefined);
    if (!dispatch({ type: 'batch', commands }).ok) return;
    selectRack(rackId);
    const first = commands.find((c) => c.type === 'device.create' && c.placement);
    if (first?.type === 'device.create') selectDevice(first.deviceId);
    onClose();
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = dispatch({
      type: 'rack.generate',
      preset,
      rackCount,
      units,
      widthMm,
      depthMm,
      frameType,
      racksPerRow,
      aisleGapMm,
      seed,
      autoPlaceUnplaced,
      respectLocked: true,
      addInfrastructure,
    });
    if (res.ok) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="academy-dialog rack-gen-dialog"
      aria-labelledby="rack-gen-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form className="dialog-body" onSubmit={handleSubmit}>
        <div className="dialog-head">
          <h3 id="rack-gen-title">
            {locale === 'vi' ? 'Trình tạo tủ Rack & Phòng máy (Rack Generator)' : 'Rack & Room Generator Wizard'}
          </h3>
          <button type="button" className="btn-xs" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="rack-kits">
          {KITS.map((k) => {
            const [name, what] = locale === 'vi' ? k.vi : k.en;
            return (
              <button key={k.id} type="button" data-testid={`rack-kit-${k.id}`} onClick={() => build(k.id)}>
                <strong>{name}</strong>
                <span>{what}</span>
              </button>
            );
          })}
        </div>
        <label className="rack-kit-configured">
          <input type="checkbox" data-testid="rack-kit-configured" checked={configured} onChange={(e) => setConfigured(e.target.checked)} />
          {locale === 'vi' ? 'Cấu hình sẵn VLAN, địa chỉ IP, định tuyến và chính sách' : 'Configure VLANs, addresses, routing and policies'}
        </label>
        <h4>{locale === 'vi' ? 'Hoặc tạo tủ theo kích thước' : 'Or make racks to size'}</h4>

        <div className="rack-gen-grid">
          <label>
            {locale === 'vi' ? 'Mẫu cấu hình' : 'Template Preset'}
            <select
              value={preset}
              onChange={(e) => handlePresetChange(e.target.value as RackTemplatePreset)}
            >
              <option value="branch-12u">Branch Office 12U (600×600mm Open)</option>
              <option value="closet-24u">Network Closet 24U (600×800mm Closed)</option>
              <option value="datacenter-42u">Data Center 42U (600×1000mm Closed)</option>
              <option value="custom">Custom (4–52U)</option>
            </select>
          </label>

          <label>
            {locale === 'vi' ? 'Số lượng tủ Rack' : 'Number of Racks'}
            <input
              type="number"
              min={1}
              max={8}
              value={rackCount}
              onChange={(e) => setRackCount(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
            />
          </label>

          <label>
            {locale === 'vi' ? 'Chiều cao (U)' : 'Height (U)'}
            <input
              type="number"
              min={4}
              max={52}
              value={units}
              onChange={(e) => {
                setPreset('custom');
                setUnits(Math.max(4, Math.min(52, Number(e.target.value) || 42)));
              }}
            />
          </label>

          <label>
            {locale === 'vi' ? 'Kiểu khung' : 'Frame Type'}
            <select value={frameType} onChange={(e) => setFrameType(e.target.value as RackFrameType)}>
              <option value="closed-cabinet">{locale === 'vi' ? 'Tủ kín (Closed Cabinet)' : 'Closed Cabinet'}</option>
              <option value="open-frame">{locale === 'vi' ? 'Khung mở (Open Frame)' : 'Open Frame'}</option>
            </select>
          </label>

          <label>
            {locale === 'vi' ? 'Rộng tủ (mm)' : 'Cabinet Width (mm)'}
            <select value={widthMm} onChange={(e) => setWidthMm(Number(e.target.value))}>
              <option value={600}>600 mm (19-inch nominal)</option>
              <option value={800}>800 mm (Extra cable duct)</option>
            </select>
          </label>

          <label>
            {locale === 'vi' ? 'Sâu tủ (mm)' : 'Cabinet Depth (mm)'}
            <select value={depthMm} onChange={(e) => setDepthMm(Number(e.target.value))}>
              <option value={600}>600 mm</option>
              <option value={800}>800 mm</option>
              <option value={1000}>1000 mm</option>
              <option value={1200}>1200 mm</option>
            </select>
          </label>

          <label>
            {locale === 'vi' ? 'Số tủ mỗi hàng' : 'Racks per Row'}
            <input
              type="number"
              min={1}
              max={6}
              value={racksPerRow}
              onChange={(e) => setRacksPerRow(Math.max(1, Math.min(6, Number(e.target.value) || 4)))}
            />
          </label>

          <label>
            {locale === 'vi' ? 'Seed cố định' : 'Deterministic Seed'}
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value) || 0)}
            />
          </label>
        </div>

        <div className="rack-gen-checks">
          <label>
            <input
              type="checkbox"
              checked={autoPlaceUnplaced}
              onChange={(e) => setAutoPlaceUnplaced(e.target.checked)}
            />
            {locale === 'vi'
              ? 'Tự lắp các thiết bị chưa vào tủ (giữ nguyên thiết bị đã khóa, không tự tạo dây hay đổi CLI)'
              : 'Auto-place unmounted devices (respects locked slots, never invents cables or alters CLI)'}
          </label>
          <label>
            <input
              type="checkbox"
              checked={addInfrastructure}
              onChange={(e) => setAddInfrastructure(e.target.checked)}
            />
            {locale === 'vi'
              ? 'Kèm hạ tầng mỗi tủ (Patch Panel 24p + Cable Manager + PDU 8 ổ)'
              : 'Include rack infrastructure (24p Patch Panel + Cable Manager + 8-out PDU)'}
          </label>
        </div>

        {/* Live deterministic preview */}
        {preview && (
          <div className="rack-gen-preview" data-testid="rack-gen-preview">
            <h4>{locale === 'vi' ? 'Xem trước thay đổi (Preview)' : 'Deterministic Preview'}</h4>
            <p className="small">
              {locale === 'vi'
                ? `Sẽ tạo ${preview.newRacks.length} tủ (${preview.newRacks.map((r) => r.label).join(', ')}), ${preview.newInfrastructureDevices.length} thiết bị hạ tầng, lắp ${preview.placedDeviceIds.length} thiết bị.`
                : `Will create ${preview.newRacks.length} rack(s) (${preview.newRacks.map((r) => r.label).join(', ')}), ${preview.newInfrastructureDevices.length} infra item(s), and mount ${preview.placedDeviceIds.length} device(s).`}
            </p>
            {preview.unplaced.length > 0 && (
              <ul className="small muted">
                {preview.unplaced.slice(0, 5).map((u) => (
                  <li key={u.deviceId}>{u.reason}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="dialog-actions">
          <button type="submit" className="btn-primary">
            {locale === 'vi' ? 'Tạo tủ Rack' : 'Create Racks'}
          </button>
          <button type="button" onClick={onClose}>
            {locale === 'vi' ? 'Hủy' : 'Cancel'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
