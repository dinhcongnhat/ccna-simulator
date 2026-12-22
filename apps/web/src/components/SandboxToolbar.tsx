import { useId, useRef } from 'react';
import { useNetwork, type PaletteKind } from '../state/network';
import { useUiPrefs } from '../i18n/locale';
import { DeviceIcon, type IconKind } from './DeviceIcon';

export const deviceMime='application/x-cnet-device';
function drag(kind:PaletteKind,ports?:number){
  return {draggable:true,onDragStart:(e:React.DragEvent)=>{
    e.dataTransfer.effectAllowed='copy';
    e.dataTransfer.setData(deviceMime,kind+(ports?'/'+ports:''));
  }};
}
export function readDeviceDrop(data:DataTransfer){
  const value=data.getData(deviceMime);
  const choices=[...END_DEVICES.map(d=>d.kind),'ap','wlc','router','firewall','switch','l3switch'] as PaletteKind[];
  const kind=choices.find(k=>k===value);
  if(kind)return {kind};
  for(const k of ['router','firewall','switch','l3switch'] as const){
    const m=MODELS[k].find(m=>value===k+'/'+m.ports);
    if(m)return {kind:k,ports:m.ports};
  }
}
// The browser top layer keeps menus outside the horizontally scrolling toolbar.
function positionMenu(e: React.MouseEvent<HTMLButtonElement>) {
  const trigger = e.currentTarget;
  const menu = trigger.popoverTargetElement as HTMLElement | null;
  if (!menu) return;
  const rect = trigger.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - 250))}px`;
  menu.style.maxHeight = `${Math.max(80, window.innerHeight - rect.bottom - 12)}px`;
}

interface ModelOption {
  label: string;
  detail: string;
  ports: number;
}

const ROUTER_MODELS: ModelOption[] = [
  { label: 'ISR 4331', detail: '3 × GigabitEthernet', ports: 3 },
  { label: 'Generic 3 GE + SFP', detail: '2 × SFP', ports: 5 },
  { label: 'ISR 4351', detail: '4 × GigabitEthernet', ports: 4 },
  { label: 'ISR 4451 + NIM', detail: '8 × GigabitEthernet', ports: 8 },
];

const SWITCH_MODELS: ModelOption[] = [
  { label: 'Catalyst 2960-8TC', detail: '8 × GigabitEthernet', ports: 8 },
  { label: 'Catalyst 2960-16', detail: '16 × GigabitEthernet', ports: 16 },
  { label: 'Catalyst 2960-24TT', detail: '24 × GigabitEthernet', ports: 24 },
  { label: 'Generic 24 GE + SFP', detail: '2 × SFP', ports: 26 },
  { label: 'Catalyst 2960-48TT', detail: '48 × GigabitEthernet', ports: 48 },
  { label: 'Generic 48 GE + SFP', detail: '4 × SFP', ports: 52 },
];

const MODELS = {
  router: ROUTER_MODELS,
  firewall: [
    { label: 'Firewall 1U', detail: '8 × GigabitEthernet', ports: 8 },
    { label: 'Firewall 2U', detail: '12 × GE + 4 × SFP', ports: 16 },
  ],
  switch: SWITCH_MODELS,
  l3switch: [
    { label: 'Core Switch L3', detail: '24 × GE + 2 × SFP', ports: 26 },
    { label: 'Core Switch L3', detail: '48 × GE + 4 × SFP', ports: 52 },
  ],
};

/** A device button with a model menu: the main part adds the default model, the arrow picks another. */
function ModelButton({ kind, label }: { kind: keyof typeof MODELS; label: string }) {
  const models = MODELS[kind];
  const addDevice = useNetwork((s) => s.addDevice);
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);

  return (
    <div className={kind === 'l3switch' ? 'tb-split tb-core' : 'tb-split'}>
      <button type="button" className="add-device" data-testid={`add-${kind}-btn`} {...drag(kind)} aria-label={`+ ${label}`} onClick={() => addDevice(kind)} title={kind === 'l3switch' ? 'Core Switch L3 · 24 GE + 2 SFP' : `${label} (${models[0]!.label})`}>
        <DeviceIcon kind={kind} size={18} /> <span className={kind === 'l3switch' ? 'tb-core-name' : 'tb-model-name'}>{label}</span>
      </button>
      <button
        type="button"
        className="tb-split-arrow"
        aria-haspopup="menu"
        popoverTarget={menuId}
        aria-label={isVi ? `Chọn model ${label}` : `Choose ${label} model`}
        data-testid={`model-menu-${kind}`}
        onClick={positionMenu}
      >
        ▾
      </button>
      <div popover="auto" ref={menu} id={menuId} className="tb-menu" role="menu">
        {models.map((m) => (
          <button
            key={m.ports} {...drag(kind,m.ports)}
            type="button"
            role="menuitem"
            data-testid={`add-${kind}-${m.ports}`}
            onClick={() => {
              addDevice(kind, undefined, { ports: m.ports });
              menu.current?.hidePopover();
            }}
          >
            <strong>{m.label}</strong>
            <span>{m.detail}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const END_DEVICES: { kind: PaletteKind; icon: IconKind; vi: string; en: string; testId?: string }[] = [
  { kind: 'pc', icon: 'pc', vi: 'PC', en: 'PC', testId: 'add-pc-btn' },
  { kind: 'laptop', icon: 'laptop', vi: 'Laptop', en: 'Laptop' },
  { kind: 'server', icon: 'server', vi: 'Server', en: 'Server' },
  { kind: 'printer', icon: 'printer', vi: 'Máy in', en: 'Printer', testId: 'add-printer-btn' },
  { kind:'scanner',icon:'scanner',vi:'Máy quét',en:'Scanner',testId:'add-scanner-btn' },
  { kind: 'camera', icon: 'camera', vi: 'Camera', en: 'Camera', testId: 'add-camera-btn' },
  { kind: 'voip', icon: 'voip', vi: 'IP Phone', en: 'IP Phone', testId: 'add-voip-btn' },
];

export function SandboxToolbar({
  onSave,
  onLoadDemo,
  onClear,
  saveLabel,
  extra,
}: {
  onSave: () => void;
  onLoadDemo?: () => void;
  onClear: () => void;
  saveLabel?: string;
  extra?: React.ReactNode;
}) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const actionId = useId();
  const { addDevice, cable, setCable } = useNetwork();

  return (
    <div className="sandbox-bar" role="toolbar" aria-label={isVi ? 'Thêm thiết bị' : 'Topology devices'}>
      <div className="tb-group" aria-label={isVi ? 'Thiết bị mạng' : 'Network devices'}>
        <span className="tb-group-label">{isVi ? 'Mạng' : 'Network'}</span>
        <ModelButton kind="router" label="Router" />
        <ModelButton kind="firewall" label="Firewall" />
        <ModelButton kind="switch" label="Switch" />
        <ModelButton kind="l3switch" label="Core Switch" />
        <button type="button" className="add-device" {...drag('wlc')} title="WLC" aria-label="+ WLC" onClick={() => addDevice('wlc')}>
          <DeviceIcon kind="wlc" size={18} /> <span className="tb-model-name">WLC</span>
        </button>
        <button type="button" className="add-device" {...drag('ap')} title="AP" aria-label="+ AP" onClick={() => addDevice('ap')}>
          <DeviceIcon kind="ap" size={18} /> <span className="tb-model-name">AP</span>
        </button>
      </div>
      <div className="tb-group" aria-label={isVi ? 'Thiết bị đầu cuối' : 'End devices'}>
        <span className="tb-group-label">{isVi ? 'Đầu cuối' : 'Hosts'}</span>
        {END_DEVICES.map((d) => (
          <button
            key={d.kind} {...drag(d.kind)}
            type="button"
            className="add-device"
            aria-label={`+ ${isVi ? d.vi : d.en}`}
            title={isVi ? d.vi : d.en}
            data-testid={d.testId}
            onClick={() => addDevice(d.kind)}
          >
            <DeviceIcon kind={d.icon} size={22} /> <span className="tb-caption">{isVi ? d.vi : d.en}</span>
          </button>
        ))}
      </div>
      <div className="tb-group">
        <label className="cable-pick">
          {isVi ? 'Cáp' : 'Cable'}
          <select value={cable} onChange={(e) => setCable(e.target.value as typeof cable)}>
            <option value="auto">Auto</option>
            <option value="sfp-dac">SFP · DAC</option>
            <option value="fiber-mm">{isVi ? 'Quang MM' : 'Fiber MM'} · SX</option>
            <option value="fiber-sm">{isVi ? 'Quang SM' : 'Fiber SM'} · LX</option>
            <option value="straight">RJ45 · Straight</option>
            <option value="crossover">RJ45 · Crossover</option>
          </select>
        </label>
      </div>
      <div className="tb-spacer" />
      <div className="tb-group tb-actions">
        {extra}
        <button type="button" className="btn-primary" data-testid="sandbox-save-lab-btn" onClick={onSave}>
          {saveLabel ?? (isVi ? 'Lưu Lab' : 'Save Lab')}
        </button>
        <button type="button" popoverTarget={actionId} onClick={positionMenu} aria-label={isVi ? 'Thao tác khác' : 'More actions'}>
          •••
        </button>
        <div id={actionId} popover="auto" className="tb-menu" onClick={(e) => e.currentTarget.hidePopover()}>
          {onLoadDemo && (
            <button type="button" onClick={onLoadDemo}>
              {isVi ? 'Nạp Demo' : 'Load demo'}
            </button>
          )}
          <button type="button" onClick={onClear}>
            {isVi ? 'Xóa trống' : 'Clear'}
          </button>
        </div>
      </div>
    </div>
  );
}
