import { useMemo } from 'react';
import { getCompatibleFreePorts } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { Glyph } from '../../components/Glyph';
import { ProjectedIcon } from '../../components/DeviceIcon';

export function useRackCandidates() {
  const { runtime, projection, cableTool, viewMode } = useStudio();
  return useMemo(() => {
    const keys = new Set<string>();
    if (viewMode !== 'rack-3d' || !cableTool.active) return keys;
    if (cableTool.source) {
      for (const p of getCompatibleFreePorts(runtime.currentPhysical, cableTool.source, cableTool.media))
        keys.add(p.deviceId + '::' + p.portId);
    } else {
      for (const d of projection.devices)
        for (const p of d.ports)
          if (p.supported && !p.cabled && p.media.includes(cableTool.media) && !(p.optic && cableTool.media === 'sfp-dac'))
            keys.add(d.id + '::' + p.id);
    }
    return keys;
  }, [cableTool, runtime, projection.devices, viewMode]);
}

export function CablePicker({ vi, candidates }: { vi: boolean; candidates: Set<string> }) {
  const { projection, cableTool, selectedDeviceId, selectDevice, startCableTool, stopCableTool, clickPortInCableMode } = useStudio();
  const { source, media } = cableTool;
  const a = projection.devices.find((d) => d.id === source?.deviceId);
  const port = a?.ports.find((p) => p.id === source?.portId);
  const devices = projection.devices.flatMap((d) => {
    const ports = d.ports.filter((p) => p.media.includes(media));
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
        <button type="button" aria-label={vi ? 'Hủy đấu cáp' : 'Cancel cabling'} onClick={stopCableTool}>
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
