import { useEffect, useMemo, useRef, useState } from 'react';
import { cageOf, commonRate, opticOf, Pc, PORT_TYPES, Router, sameFormFactor, shortName, Switch, typeOfPort, type CableType, type Device, type Interface, type PortType } from '@ccna-sim/engine';
import { OpticSelect } from './OpticSelect';
import { cablePorts, useNetwork } from '../state/network';
import { useUiPrefs } from '../i18n/locale';
import { DeviceIcon, iconKindOf } from './DeviceIcon';

/** What can be plugged into the chassis: a switch grows in blocks, a router one card at a time. */
function modulesFor(device: Device): [count: number, type: PortType][] {
  if (device instanceof Switch && device.stack) return [];
  return device instanceof Switch
    ? [[8, 'ge'], [4, 'sfp'], [4, 'sfp+'], [4, 'sfp28'], [2, 'qsfp28']]
    : [[1, 'ge'], [2, 'sfp'], [2, 'sfp+'], [2, 'sfp28'], [2, 'qsfp28']];
}
const moduleLabel = ([count, type]: [number, PortType]) => `${count} × ${PORT_TYPES[type].label}`;

type Cable = 'auto' | CableType;
const needsCage = (cable: Cable) => cable === 'sfp-dac' || cable.startsWith('fiber-');

/** The free ports to join: plain copper when it will do, otherwise the fastest pair that a cable and modules can make. */
function pickPair(a: Device, b: Device, cable: Cable): [string | undefined, string | undefined] {
  const [fa, fb] = [a, b].map((d) => cablePorts(d).map((p) => p.iface).filter((i) => !i.link)) as [Interface[], Interface[]];
  const copper = [fa, fb].map((list) => list.find((i) => !cageOf(i)));
  if (!needsCage(cable) && copper[0] && copper[1]) return [copper[0].name, copper[1].name];
  let best: [Interface, Interface, number] | undefined;
  if (cable === 'auto' || needsCage(cable))
    for (const x of fa)
      for (const y of fb) {
        const [cx, cy] = [cageOf(x), cageOf(y)];
        if (!cx || !cy || (cable === 'sfp-dac' && !sameFormFactor(cx, cy))) continue;
        // At one rate a pair of the same size is simpler: it needs no modules.
        const rate = (commonRate(cx, cy) ?? 0) + (sameFormFactor(cx, cy) ? 1 : 0);
        if (rate > (best?.[2] ?? 0)) best = [x, y, rate];
      }
  return best ? [best[0].name, best[1].name] : [(copper[0] ?? fa[0])?.name, (copper[1] ?? fb[0])?.name];
}

/** Plugs an expansion module into a switch or router. */
export function AddModule({ device, onAdd }: { device: Device; onAdd: (count: number, type: PortType) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const modules = modulesFor(device);
  const [module, setModule] = useState(0);
  if (!modules.length) return null;
  return (
    <div className="port-pick-add">
      <select aria-label={isVi ? 'Module mở rộng' : 'Expansion module'} value={module} onChange={(e) => setModule(Number(e.target.value))}>
        {modules.map((m, k) => (
          <option key={m[1]} value={k}>
            {moduleLabel(m)}
          </option>
        ))}
      </select>
      <button type="button" className="btn-xs" onClick={() => onAdd(...modules[module]!)}>
        + {isVi ? 'Lắp thêm' : 'Add'}
      </button>
    </div>
  );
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
  onAddPorts?: (count: number, type: PortType) => void;
}) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const ports = cablePorts(device);
  const free = ports.filter((p) => !p.iface.link).length;
  const laptop = device instanceof Pc && device.isLaptop;
  const expandable = device instanceof Switch || device instanceof Router;
  const chosen = ports.find((p) => p.iface.name === value)?.iface;
  const cage = chosen && cageOf(chosen);
  const groups = Object.keys(PORT_TYPES).flatMap((t) => {
    const list = ports.filter((p) => typeOfPort(p.iface) === t);
    return list.length ? [{ type: t as PortType, list }] : [];
  });

  return (
    <fieldset className="port-pick-col">
      <legend>
        <DeviceIcon kind={iconKindOf(device)} size={18} />
        <strong>{device.hostname}</strong>
        <span className="muted small">{isVi ? `${free}/${ports.length} cổng trống` : `${free}/${ports.length} free`}</span>
      </legend>
        <div className="port-pick-groups" role="radiogroup" aria-label={`${device.hostname} ports`}>
          {groups.map(({ type, list }) => (
            <div key={type}>
              {groups.length > 1 && <span className={`port-type ${type.replace('+', 'p')}`}>{PORT_TYPES[type].label}</span>}
              <div className="port-pick-grid">
                {list.map(({ iface, peer }) => {
                  const taken = Boolean(iface.link);
                  const selected = value === iface.name;
                  return (
                    <button
                      key={iface.name}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={taken}
                      title={taken ? `${shortName(iface.name)} → ${peer}` : `${iface.name} · ${PORT_TYPES[type].label}${iface.transceiver ? ` · ${iface.transceiver.type}` : ''}`}
                      className={`port-chip${selected ? ' selected' : ''}${taken ? ' taken' : ''}${iface.adminUp ? '' : ' shut'}`}
                      onClick={() => onChange(iface.name)}
                    >
                      {laptop ? 'Eth0' : shortName(iface.name)}
                      {type === 'sfp' ? ' SFP' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      {laptop && (
        <p className="muted small">
          {isVi ? 'Cắm dây thì laptop dùng dây và ngắt Wi-Fi. Rút dây ra Wi-Fi tự kết nối lại.' : 'With a cable in, the laptop uses it and leaves the Wi-Fi. Unplugged, it goes back to Wi-Fi.'}
        </p>
      )}
      {chosen && cage && (
        <label className="port-pick-optic">
          {PORT_TYPES[cage].label} · {shortName(chosen.name)}
          <OpticSelect cage={cage} value={opticOf(chosen)} name={shortName(chosen.name)} onChange={(optic) => useNetwork.getState().setOptic(chosen, optic)} />
        </label>
      )}
      {expandable && onAddPorts && <AddModule device={device} onAdd={onAddPorts} />}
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

  const [aPort, setAPort] = useState<string | undefined>();
  const [bPort, setBPort] = useState<string | undefined>();
  const [cableType, setCableType] = useState<'auto' | CableType>(cable);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const choosePair = (choice: Cable) => {
    if (!a || !b) return;
    const [x, y] = pickPair(a, b, choice);
    setAPort(x);
    setBPort(y);
  };

  useEffect(() => {
    choosePair(cable);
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

  const grow = (d: Device, setter: (v: string | undefined) => void) => (count: number, type: PortType) => {
    const before = new Set(cablePorts(d).map((p) => p.iface.name));
    addPorts(d.id, count, type);
    const added = cablePorts(d).find((p) => !before.has(p.iface.name));
    if (added) setter(added.iface.name);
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
            <i/><span>{cableType==='sfp-dac'?(isVi?'SFP trống ở cả hai đầu':'Empty SFP cages at both ends'):cableType==='fiber-sm'?'LC · SM · LX/LR':cableType==='fiber-mm'?'LC · MM · SX/SR':cableType==='auto'?'Auto':'RJ45 · '+cableType}</span><i/>
          </div>
          <div className="port-pick-cols">
            <PortColumn device={a} value={aPort} onChange={setAPort} onAddPorts={grow(a, setAPort)} />
            <div className="port-pick-arrow" aria-hidden="true">
              ⇄
            </div>
            <PortColumn device={b} value={bPort} onChange={setBPort} onAddPorts={grow(b, setBPort)} />
          </div>
          <div className="port-pick-footer">
            <label className="devcfg-field port-pick-cable">
              <span>{isVi ? 'Loại cáp' : 'Cable'}</span>
              <select value={cableType} onChange={(e) => {
                const next=e.target.value as typeof cableType;
                setCableType(next);
                choosePair(next);
              }}>
                <option value="auto">{isVi ? 'Tự động (Auto-MDIX)' : 'Auto (Auto-MDIX)'}</option>
                <option value="sfp-dac">SFP · DAC</option>
            <option value="fiber-mm">{isVi ? 'Quang MM' : 'Fiber MM'} · SX/SR</option>
                <option value="fiber-sm">{isVi ? 'Quang SM' : 'Fiber SM'} · LX/LR</option>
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
