import { useId, useRef } from 'react';
import { useNetwork, type PaletteKind } from '../state/network';
import { useUiPrefs } from '../i18n/locale';
import type { Cage, PortPlan } from '@ccna-sim/engine';
import { DeviceIcon, type IconKind } from './DeviceIcon';

export const deviceMime='application/x-cnet-device';
type Model = { ports?: PortPlan; nic?: Cage };
const modelKey = (m: Model) => String(m.ports ?? m.nic ?? 'rj45');
function drag(kind:PaletteKind,model?:Model){
  return {draggable:true,onDragStart:(e:React.DragEvent)=>{
    e.dataTransfer.effectAllowed='copy';
    e.dataTransfer.setData(deviceMime,kind+(model?'/'+modelKey(model):''));
  }};
}
export function readDeviceDrop(data:DataTransfer): ({kind:PaletteKind} & Model) | undefined {
  const value=data.getData(deviceMime);
  const choices=[...END_DEVICES.map(d=>d.kind),'server','ap','wlc','router','firewall','switch','l3switch'] as PaletteKind[];
  const kind=choices.find(k=>k===value);
  if(kind)return {kind};
  for(const k of Object.keys(MODELS) as (keyof typeof MODELS)[]){
    const m=MODELS[k].find(m=>value===k+'/'+modelKey(m));
    if(m)return {kind:k,ports:m.ports,nic:m.nic};
  }
}
// The browser top layer keeps menus outside the horizontally scrolling toolbar.
function positionMenu(e: React.MouseEvent<HTMLButtonElement>) {
  const trigger = e.currentTarget;
  const menu = trigger.popoverTargetElement as HTMLElement | null;
  if (!menu) return;
  const rect = trigger.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - 360))}px`;
  menu.style.maxHeight = `${Math.max(80, window.innerHeight - rect.bottom - 12)}px`;
}

interface ModelOption extends Model {
  label: string;
  detail: string;
  icon?: IconKind;
}

const MODELS: Record<'router' | 'firewall' | 'switch' | 'l3switch' | 'server', ModelOption[]> = {
  router: [
    { label: 'Router 3 GE', detail: '3 × RJ45 1G', ports: 3 },
    { label: 'Router 3 GE + SFP', detail: '3 × RJ45 1G + 2 × SFP 1G', ports: 5 },
    { label: 'Router 4 GE', detail: '4 × RJ45 1G', ports: 4 },
    { label: 'Router 8 GE', detail: '8 × RJ45 1G', ports: 8 },
    { label: 'WAN Router 10G', detail: '4 × RJ45 1G + 4 × SFP+ 10G', ports: '4ge+4sfp+' },
    { label: 'WAN Router 100G', detail: '4 × RJ45 1G + 4 × SFP+ 10G + 2 × QSFP28 100G', ports: '4ge+4sfp++2qsfp28' },
  ],
  firewall: [
    { label: 'Firewall 1U', detail: '8 × RJ45 1G', ports: 8 },
    { label: 'Firewall 1U SFP', detail: '8 × RJ45 1G + 2 × SFP 1G + 2 × SFP+ 10G', ports: '8ge+2sfp+2sfp+' },
    { label: 'Firewall 2U', detail: '12 × RJ45 1G + 4 × SFP 1G', ports: 16 },
    { label: 'Firewall Data Center', detail: '8 × RJ45 1G + 8 × SFP+ 10G + 4 × QSFP28 100G', ports: '8ge+8sfp++4qsfp28', icon: 'firewall-chassis' },
  ],
  switch: [
    { label: 'Catalyst 2960-8TC', detail: '8 × RJ45 1G', ports: 8 },
    { label: 'Catalyst 2960-16', detail: '16 × RJ45 1G', ports: 16 },
    { label: 'Catalyst 2960-24TT', detail: '24 × RJ45 1G', ports: 24 },
    { label: 'Access 24 GE + SFP', detail: '24 × RJ45 1G + 2 × SFP 1G', ports: 26 },
    { label: 'Access 24 GE + 10G', detail: '24 × RJ45 1G + 4 × SFP+ 10G', ports: '24ge+4sfp+' },
    { label: 'Catalyst 2960-48TT', detail: '48 × RJ45 1G', ports: 48 },
    { label: 'Access 48 GE + SFP', detail: '48 × RJ45 1G + 4 × SFP 1G', ports: 52 },
    { label: 'Access 48 GE + 10G', detail: '48 × RJ45 1G + 4 × SFP+ 10G', ports: '48ge+4sfp+' },
  ],
  l3switch: [
    { label: 'Core 24 GE + SFP', detail: '24 × RJ45 1G + 2 × SFP 1G', ports: 26 },
    { label: 'Core 48 GE + SFP', detail: '48 × RJ45 1G + 4 × SFP 1G', ports: 52 },
    { label: 'Core 10G/100G', detail: '24 × SFP+ 10G + 6 × QSFP28 100G', ports: '24sfp++6qsfp28', icon: 'core-chassis' },
    { label: 'StackWise × 2', detail: '2 × (24 × RJ45 1G + 4 × SFP+ 10G)', ports: '24ge+4sfp+|24ge+4sfp+', icon: 'core-stack' },
    { label: 'StackWise × 3', detail: '3 × (24 × RJ45 1G + 4 × SFP+ 10G)', ports: '24ge+4sfp+|24ge+4sfp+|24ge+4sfp+', icon: 'core-stack' },
    { label: 'StackWise × 4', detail: '4 × (24 × RJ45 1G + 4 × SFP+ 10G)', ports: '24ge+4sfp+|24ge+4sfp+|24ge+4sfp+|24ge+4sfp+', icon: 'core-stack' },
    { label: 'StackWise 48 × 2', detail: '2 × (48 × RJ45 1G + 4 × SFP+ 10G)', ports: '48ge+4sfp+|48ge+4sfp+', icon: 'core-stack' },
    { label: 'StackWise Core 10G × 2', detail: '2 × (24 × SFP+ 10G)', ports: '24sfp+|24sfp+', icon: 'core-stack' },
    { label: 'Leaf 25G/100G', detail: '48 × SFP28 25G + 6 × QSFP28 100G', ports: '48sfp28+6qsfp28', icon: 'core-chassis' },
    { label: 'Spine 100G', detail: '32 × QSFP28 100G', ports: '32qsfp28', icon: 'core-chassis' },
  ],
  server: [
    { label: 'Server 1G', detail: '1 × RJ45 1G' },
    { label: 'Server 10G', detail: '1 × SFP+ 10G', nic: 'sfp+' },
    { label: 'Server 25G', detail: '1 × SFP28 25G', nic: 'sfp28' },
    { label: 'Server 100G', detail: '1 × QSFP28 100G', nic: 'qsfp28' },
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
            key={modelKey(m)} {...drag(kind,m)}
            type="button"
            role="menuitem"
            data-testid={`add-${kind}-${modelKey(m)}`}
            onClick={() => {
              addDevice(kind, undefined, m);
              menu.current?.hidePopover();
            }}
          >
            <DeviceIcon kind={m.icon ?? kind} size={30} />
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
  { kind: 'printer', icon: 'printer', vi: 'Máy in', en: 'Printer', testId: 'add-printer-btn' },
  { kind:'scanner',icon:'scanner',vi:'Máy quét',en:'Scanner',testId:'add-scanner-btn' },
  { kind: 'camera', icon: 'camera', vi: 'Camera', en: 'Camera', testId: 'add-camera-btn' },
  { kind: 'voip', icon: 'voip', vi: 'IP Phone', en: 'IP Phone', testId: 'add-voip-btn' },
];

export function SandboxToolbar({
  onSave,
  onLoadDemo,
  onClear,
  onAskAi,
  saveLabel,
  extra,
}: {
  onSave: () => void;
  onLoadDemo?: () => void;
  onClear: () => void;
  onAskAi?: () => void;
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
        <ModelButton kind="server" label="Server" />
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
          <span>{isVi ? 'Cáp' : 'Cable'}</span>
          <select value={cable} onChange={(e) => setCable(e.target.value as typeof cable)}>
            <option value="auto">Auto</option>
            <option value="sfp-dac">SFP · DAC</option>
            <option value="fiber-mm">{isVi ? 'Quang MM' : 'Fiber MM'} · SX/SR</option>
            <option value="fiber-sm">{isVi ? 'Quang SM' : 'Fiber SM'} · LX/LR</option>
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
          {onAskAi && (
            <button type="button" data-testid="sandbox-ask-ai" onClick={onAskAi}>
              <img src="./nori.svg" width="24" height="24" alt="" /> {isVi ? 'Hỏi AI về sơ đồ này' : 'Ask AI about this diagram'}
            </button>
          )}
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
