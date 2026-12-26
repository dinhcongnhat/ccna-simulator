import { useMemo } from 'react';
import { openPorts, useStudio, type CableChoice } from '../../state/studio';
import { Glyph } from '../../components/Glyph';
import { ProjectedIcon } from '../../components/DeviceIcon';

/** Free ports the active cable tool can go into, keyed `device::port`. */
export function useRackCandidates() {
  const { runtime, projection, cableTool } = useStudio();
  return useMemo(() => openPorts({ runtime, projection, cableTool }), [cableTool, runtime, projection]);
}

const isData = (role: string) => role === 'network' || role === 'passive';

const MEDIA: [CableChoice, string, string][] = [
  ['auto', 'Tự chọn cáp', 'Automatic cable'],
  ['copper-straight', 'RJ45 · Thẳng', 'RJ45 · Straight'],
  ['copper-crossover', 'RJ45 · Chéo', 'RJ45 · Crossover'],
  ['console', 'Console', 'Console'],
  ['power', 'Dây nguồn', 'Power'],
  ['sfp-dac', 'SFP · DAC', 'SFP · DAC'],
  ['fiber-sm', 'Quang SM · LX', 'Fiber SM · LX'],
  ['fiber-mm', 'Quang MM · SX', 'Fiber MM · SX'],
];

/** Shown while a cable is being run: which end is next, which cable, and the way out. */
export function CableBar({ vi, diagram, list, repeat, onRepeat }: { vi: boolean; diagram: boolean; list?: { open: boolean; toggle: () => void }; repeat: boolean; onRepeat: (on: boolean) => void }) {
  const { projection, cableTool, startCableTool, stopCableTool } = useStudio();
  if (!cableTool.active || cableTool.held) return null;
  const { source, media } = cableTool;
  const device = projection.devices.find((d) => d.id === source?.deviceId);
  const port = device?.ports.find((p) => p.id === source?.portId);
  return (
    <div className="cable-bar" role="group" aria-label={vi ? 'Đấu cáp' : 'Cabling'} data-testid="cable-bar">
      <Glyph name="cable" size={17} />
      <span role="status" aria-live="polite">
        {source ? (
          <>
            <b>
              {device?.hostname} {port?.nativeName ?? port?.label}
            </b>{' '}
            → {diagram ? (vi ? 'bấm thiết bị cần nối' : 'click the other device') : vi ? 'bấm một cổng đang sáng' : 'click a lit port'}
          </>
        ) : diagram ? (
          vi ? 'Bấm thiết bị rồi chọn cổng' : 'Click a device, then its port'
        ) : vi ? (
          'Bấm cổng thứ nhất'
        ) : (
          'Click the first port'
        )}
      </span>
      <select id="cable-media-select" aria-label={vi ? 'Loại cáp' : 'Cable type'} value={media} onChange={(e) => startCableTool(e.target.value as CableChoice, repeat)}>
        {MEDIA.map(([value, nameVi, nameEn]) => (
          <option key={value} value={value}>
            {vi ? nameVi : nameEn}
          </option>
        ))}
      </select>
      <label className="toolbar-check" title={vi ? 'Cắm xong tự lấy sợi tiếp theo' : 'Take the next cable after each one'}>
        <input
          type="checkbox"
          checked={repeat}
          onChange={(e) => {
            onRepeat(e.target.checked);
            useStudio.setState({ cableTool: { ...cableTool, repeat: e.target.checked } });
          }}
        />
        {vi ? 'Liên tiếp' : 'Repeat'}
      </label>
      {list && (
        <button type="button" data-testid="cable-list" aria-pressed={list.open} aria-label={vi ? 'Danh sách cổng' : 'Port list'} title={vi ? 'Danh sách cổng' : 'Port list'} onClick={list.toggle}>
          <Glyph name="list" size={16} />
        </button>
      )}
      <button type="button" aria-label={vi ? 'Hủy đấu cáp' : 'Cancel cabling'} title="Esc" onClick={stopCableTool}>
        <Glyph name="close" size={16} />
      </button>
    </div>
  );
}

export function CablePicker({ vi, candidates, onClose }: { vi: boolean; candidates: Set<string>; onClose: () => void }) {
  const { projection, cableTool, selectedDeviceId, selectDevice, startCableTool, clickPortInCableMode } = useStudio();
  const { source, media } = cableTool;
  const a = projection.devices.find((d) => d.id === source?.deviceId);
  const port = a?.ports.find((p) => p.id === source?.portId);
  const devices = projection.devices.flatMap((d) => {
    const ports = d.ports.filter((p) =>
      media !== 'auto' ? p.media.includes(media) : !port || port.role === p.role || (isData(p.role) && isData(port.role)),
    );
    const free = ports.filter((p) => candidates.has(d.id + '::' + p.id));
    return ports.length && d.id !== source?.deviceId ? [{ d, ports, free }] : [];
  });
  const active = devices.find((row) => row.d.id === selectedDeviceId && row.free.length) ?? devices.find((row) => row.free.length);
  const title = source ? (vi ? 'Chọn cổng B' : 'Choose port B') : vi ? 'Chọn cổng A' : 'Choose port A';
  return (
    <aside className="plug-panel" data-testid="cable-picker" aria-label={title}>
      <header>
        <Glyph name="cable" size={21} />
        <strong aria-live="polite">{title}</strong>
        <button type="button" aria-label={vi ? 'Đóng danh sách cổng' : 'Close port list'} onClick={onClose}>
          <Glyph name="close" />
        </button>
      </header>
      {source && (
        <button className="plug-origin" onClick={() => startCableTool(media, cableTool.repeat)}>
          <b>A</b> {a?.hostname} · {port?.nativeName ?? port?.label} <span>{vi ? 'Đổi' : 'Change'}</span>
        </button>
      )}
      <div className="plug-devices">
        {devices.map(({ d, free }) => (
          <button
            key={d.id}
            data-testid={'plug-device-' + d.id}
            disabled={!free.length}
            aria-pressed={active?.d.id === d.id}
            onClick={() => selectDevice(d.id)}
          >
            <ProjectedIcon device={d} size={26} />
            <strong>{d.hostname}</strong>
            <small>{free.length}</small>
          </button>
        ))}
      </div>
      {!active ? (
        <p role="status">
          {vi ? 'Không có cổng trống phù hợp. Đổi cáp hoặc kiểm tra module.' : 'No matching free ports. Change cable or check modules.'}
        </p>
      ) : (
        <section key={active.d.id + (source ? 'B' : 'A')}>
          <div className="plug-count">
            <strong>{active.d.hostname}</strong>
            <span>
              {active.free.length} {vi ? 'cổng trống' : 'available'}
            </span>
          </div>
          {(['front', 'rear'] as const).map((face) => {
            const ports = active.ports.filter((p) => p.face === face);
            if (!ports.length) return null;
            return (
              <div key={face}>
                <h4>{face === 'front' ? (vi ? 'Mặt trước' : 'Front') : vi ? 'Mặt sau' : 'Rear'}</h4>
                <div className="plug-grid">
                  {ports.map((p) => {
                    const enabled = active.free.includes(p);
                    const label = p.nativeName ?? p.label;
                    return (
                      <button
                        key={p.id}
                        disabled={!enabled}
                        data-testid={'plug-port-' + active.d.id + '-' + p.id}
                        title={p.peerSummary ?? p.unsupportedReason ?? label}
                        aria-label={active.d.hostname + ' ' + label}
                        onClick={() => clickPortInCableMode({ deviceId: active.d.id, portId: p.id })}
                      >
                        <i aria-hidden="true" data-connector={p.connector} />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      )}
    </aside>
  );
}
