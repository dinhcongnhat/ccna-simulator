import { useEffect, useMemo, useRef, useState } from 'react';
import { Pc, Router, Switch, shortName, type CableType, type Device } from '@ccna-sim/engine';
import { cablePorts, useNetwork } from '../state/network';
import { useUiPrefs } from '../i18n/locale';
import { DeviceIcon, iconKindOf } from './DeviceIcon';

/** How many ports one click on "Add ports" adds: a switch grows in 8-port steps, a router one NIM at a time. */
function portStep(device: Device): number {
  return device instanceof Switch ? 8 : 1;
}

function PortColumn({
  device,
  value,
  onChange,
  onAddPorts,
}: {
  device: Device;
  value: string | undefined;
  onChange: (name: string) => void;
  onAddPorts?: () => void;
}) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const ports = cablePorts(device);
  const free = ports.filter((p) => !p.iface.link).length;
  const wifiOnly = device instanceof Pc && Boolean(device.wifi);
  const expandable = device instanceof Switch || device instanceof Router;

  return (
    <fieldset className="port-pick-col">
      <legend>
        <DeviceIcon kind={iconKindOf(device)} size={18} />
        <strong>{device.hostname}</strong>
        <span className="muted small">{isVi ? `${free}/${ports.length} cổng trống` : `${free}/${ports.length} free`}</span>
      </legend>
      {wifiOnly ? (
        <p className="muted small">
          {isVi
            ? 'Laptop chỉ có Wi-Fi: mở console và dùng "netsh wlan connect" để kết nối AP.'
            : 'This laptop has Wi-Fi only: open its console and use "netsh wlan connect".'}
        </p>
      ) : (
        <div className="port-pick-grid" role="radiogroup" aria-label={`${device.hostname} ports`}>
          {ports.map(({ iface, peer }) => {
            const taken = Boolean(iface.link);
            const selected = value === iface.name;
            return (
              <button
                key={iface.name}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={taken}
                title={taken ? `${shortName(iface.name)} → ${peer}` : iface.name}
                className={`port-chip${selected ? ' selected' : ''}${taken ? ' taken' : ''}${iface.adminUp ? '' : ' shut'}`}
                onClick={() => onChange(iface.name)}
              >
                {shortName(iface.name)}
                {iface.media === 'fiber' ? ' SFP' : ''}
              </button>
            );
          })}
        </div>
      )}
      {ports
        .filter((p) => p.iface.media === 'fiber' && p.iface.name === value)
        .map(({ iface }) => (
          <label key={iface.name}>
            SFP {shortName(iface.name)}
            <select
              value={iface.transceiver?.fiber ?? ''}
              onChange={(e) => {
                useNetwork.getState().setOptic(iface, e.target.value === 'mm' ? 'mm' : e.target.value === 'sm' ? 'sm' : undefined);
              }}
            >
              <option value="">{isVi ? 'Tháo module' : 'Empty'}</option>
              <option value="mm">SX · MM</option>
              <option value="sm">LX · SM</option>
            </select>
          </label>
        ))}
      {expandable && onAddPorts && (
        <button type="button" className="btn-xs port-pick-add" onClick={onAddPorts}>
          + {isVi ? `Thêm ${portStep(device)} cổng` : `Add ${portStep(device)} port${portStep(device) > 1 ? 's' : ''}`}
        </button>
      )}
    </fieldset>
  );
}

/** Asks which ports a dragged cable plugs into, like choosing the connector in a real lab. */
export function ConnectPortsModal() {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const { pendingLink, topology, cable, cancelConnect, connectPorts, addPorts, error } = useNetwork();
  useNetwork((s) => s.version);
  const a = pendingLink ? topology.devices.get(pendingLink.aId) : undefined;
  const b = pendingLink ? topology.devices.get(pendingLink.bId) : undefined;

  const firstFree = (d?: Device, choice = cable) => {
    if(!d) return;
    const free=cablePorts(d).filter(p=>!p.iface.link);
    const sfp=choice==='sfp-dac'||choice.startsWith('fiber-');
    return (free.find(p=>(p.iface.media==='fiber')===sfp)??free[0])?.iface.name;
  };
  const [aPort, setAPort] = useState<string | undefined>();
  const [bPort, setBPort] = useState<string | undefined>();
  const [cableType, setCableType] = useState<'auto' | CableType>(cable);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setAPort(firstFree(a));
    setBPort(firstFree(b));
    setCableType(cable);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingLink?.aId, pendingLink?.bId]);

  useEffect(() => {
    if (!pendingLink) return;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelConnect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingLink, cancelConnect]);

  const canConnect = useMemo(() => Boolean(a && b && aPort && bPort), [a, b, aPort, bPort]);

  if (!pendingLink || !a || !b) return null;

  const grow = (d: Device, setter: (v: string | undefined) => void) => {
    addPorts(d.id, portStep(d));
    setter(firstFree(d));
  };

  return (
    <div
      className="devcfg-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancelConnect();
      }}
    >
      <div className="devcfg-window port-pick-window" role="dialog" aria-modal="true" aria-labelledby="port-pick-title" data-testid="connect-ports-modal">
        <div className="devcfg-titlebar">
          <div className="devcfg-title-text">
            <strong id="port-pick-title">
              {isVi ? 'Nối cáp' : 'Connect cable'}: {a.hostname} ↔ {b.hostname}
            </strong>
            <span>{isVi ? 'Chọn cổng ở mỗi đầu và loại cáp' : 'Pick a port at each end and the cable type'}</span>
          </div>
          <button type="button" className="devcfg-close" onClick={cancelConnect} aria-label={isVi ? 'Đóng' : 'Close'}>
            ×
          </button>
        </div>
        <div className="devcfg-body">
          {error && (
            <div className="dc-alert dc-alert-error" role="alert">
              {error}
            </div>
          )}
          <div className={'wire-preview '+cableType}>
            <i/><span>{cableType==='sfp-dac'?(isVi?'SFP trống ở cả hai đầu':'Empty SFP cages at both ends'):cableType==='fiber-sm'?'LC · SM · 1000BASE-LX':cableType==='fiber-mm'?'LC · MM · 1000BASE-SX':cableType==='auto'?'Auto':'RJ45 · '+cableType}</span><i/>
          </div>
          <div className="port-pick-cols">
            <PortColumn device={a} value={aPort} onChange={setAPort} onAddPorts={() => grow(a, setAPort)} />
            <div className="port-pick-arrow" aria-hidden="true">
              ⇄
            </div>
            <PortColumn device={b} value={bPort} onChange={setBPort} onAddPorts={() => grow(b, setBPort)} />
          </div>
          <div className="port-pick-footer">
            <label className="devcfg-field port-pick-cable">
              <span>{isVi ? 'Loại cáp' : 'Cable'}</span>
              <select value={cableType} onChange={(e) => {
                const next=e.target.value as typeof cableType;
                setCableType(next);
                setAPort(firstFree(a,next));
                setBPort(firstFree(b,next));
              }}>
                <option value="auto">{isVi ? 'Tự động (Auto-MDIX)' : 'Auto (Auto-MDIX)'}</option>
                <option value="sfp-dac">SFP · DAC</option>
            <option value="fiber-mm">{isVi ? 'Quang MM' : 'Fiber MM'} · SX</option>
                <option value="fiber-sm">{isVi ? 'Quang SM' : 'Fiber SM'} · LX</option>
                <option value="straight">RJ45 · {isVi ? 'Cáp thẳng (Straight-through)' : 'Straight-through'}</option>
                <option value="crossover">RJ45 · {isVi ? 'Cáp chéo (Crossover)' : 'Crossover'}</option>
              </select>
            </label>
            <div className="port-pick-actions">
              <button type="button" onClick={cancelConnect}>
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button
                ref={confirmRef}
                type="button"
                className="btn-primary"
                data-testid="connect-ports-confirm"
                disabled={!canConnect}
                onClick={() => {
                  if (aPort && bPort) connectPorts(a.id, aPort, b.id, bPort, cableType);
                }}
              >
                {isVi ? 'Nối cáp' : 'Connect'}
                {aPort && bPort ? ` ${shortName(aPort)} ↔ ${shortName(bPort)}` : ''}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
