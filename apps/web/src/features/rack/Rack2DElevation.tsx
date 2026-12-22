import {hardwareOver,hardwareDrag,dropHardware} from './hardwareDrop';
import { ProjectedIcon } from '../../components/DeviceIcon';
import { useMemo, useState } from 'react';
import type { MountFace, ProjectedDevice, ProjectedPort } from '@ccna-sim/contracts';
import { getCompatibleFreePorts } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';

/**
 * Full-featured, keyboard-accessible 2D Rack Elevation (Front & Rear).
 * Core interactive fallback when WebGL is disabled, on mobile/tablet, or for precision port selection.
 * Uses the exact same LabSessionRuntime commands and validations as the 3D scene.
 */
export function Rack2DElevation() {
  const locale = useUiPrefs((s) => s.locale);
  const {
    runtime,
    projection,
    selectedDeviceId,
    selectedPortRef,
    selectedRackId,
    cableTool,
    selectDevice,
    selectRack,
    openGuiConfig,
    setTerminalOpen,
    clickPortInCableMode,
    dispatch,
  } = useStudio();

  const [face, setFace] = useState<MountFace>('front');
  const [dropU,setDrop]=useState<number>();
  const [compactEmpty, setCompactEmpty] = useState(true);

  const activeRack =
    projection.racks.find((r) => r.id === selectedRackId) ?? projection.racks[0];

  const compatibleKeys = useMemo(() => {
    if (!cableTool.active || !cableTool.source) return new Set<string>();
    return new Set(
      getCompatibleFreePorts(runtime.currentPhysical, cableTool.source, cableTool.media).map(
        (p) => `${p.deviceId}::${p.portId}`,
      ),
    );
  }, [cableTool, runtime, projection.revision]);

  const unplacedDevices = projection.devices.filter((d) => !d.placement);
  const selectedDevice = projection.devices.find((d) => d.id === selectedDeviceId);

  // Build top-down U rows for activeRack
  const unitRows = useMemo(() => {
    if (!activeRack) return [];
    const byTopU = new Map<number, ProjectedDevice>();
    const coveredByMultiU = new Set<number>();

    for (const dev of projection.devices) {
      if (dev.placement?.rackId !== activeRack.id) continue;
      const topU = dev.placement.startU + dev.placement.heightU - 1;
      byTopU.set(topU, dev);
      for (let u = dev.placement.startU; u < topU; u++) coveredByMultiU.add(u);
    }

    const rows: { u: number; device?: ProjectedDevice; span: number; reserved: boolean }[] = [];
    for (let u = activeRack.units; u >= 1; u--) {
      if (coveredByMultiU.has(u)) continue;
      const dev = byTopU.get(u);
      const reserved = activeRack.reservedU.includes(u);
      // In compact empty mode, show all occupied rows + boundary rows + 1 adjacent free slot above/below devices
      if (compactEmpty && !dev && !reserved && u !== activeRack.units && u !== 1) {
        const nearDevice = byTopU.has(u + 1) || byTopU.has(u - 1) || coveredByMultiU.has(u + 1);
        const milestone = u % 5 === 0;
        if (!nearDevice && !milestone) continue;
      }
      rows.push({ u, device: dev, span: dev?.placement?.heightU ?? 1, reserved });
    }
    return rows;
  }, [activeRack, projection.devices, compactEmpty]);

  const renderPortButton = (device: ProjectedDevice, port: ProjectedPort) => {
    const key = `${device.id}::${port.id}`;
    const isSource = cableTool.active && cableTool.source?.deviceId === device.id && cableTool.source?.portId === port.id;
    const isCandidate = compatibleKeys.has(key);
    const isSelected = selectedPortRef?.deviceId === device.id && selectedPortRef?.portId === port.id;

    const wire=projection.cables.find(c=>c.id===port.cableId);
    return (
      <button
        data-media={wire?.media}
        key={port.id}
        type="button"
        data-testid={`rack2d-port-${device.id}-${port.id}`}
        disabled={!port.supported && cableTool.active}
        className={[
          'r2d-port-btn',
          `role-${port.role}`,
          `connector-${port.connector}`,
          `led-${port.led}`,
          port.cabled ? 'cabled' : '',
          !port.supported ? 'unsupported' : '',
          isSource ? 'cable-source' : '',
          isCandidate ? 'cable-candidate' : '',
          isSelected ? 'selected' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={`${device.hostname} ${port.nativeName ?? port.label} (${port.statusLabel})${port.peerSummary ? ` connected to ${port.peerSummary}` : ''}`}
        title={`${wire?wire.media+' · ':''}${port.nativeName ?? port.label} — ${port.statusLabel}${port.vlanSummary ? ` · ${port.vlanSummary}` : ''}${port.peerSummary ? ` → ${port.peerSummary}` : ''}${port.unsupportedReason ? ` (${port.unsupportedReason})` : ''}`}
        onClick={() => clickPortInCableMode({ deviceId: device.id, portId: port.id })}
      >
        <span className={`led-dot led-${port.led}`} aria-hidden="true" />
        <span className="r2d-port-name">{port.nativeName?.replace('GigabitEthernet','Gi').replace('Ethernet','Eth') ?? port.label.replace(/ (FRONT|REAR)$/,'')}{wire?.media==='sfp-dac'?' · DAC':port.connector==='sfp'?' · '+(port.optic?.toUpperCase()??'SFP'):''}</span>
        {!port.supported && <span className="r2d-lock-tag">LOCK</span>}
      </button>
    );
  };

  return (
    <div className="r2d-wrap" data-testid="rack-2d-elevation">
      <div className="r2d-controls">
        <div className="r2d-rack-tabs" role="tablist" aria-label="Racks">
          {projection.racks.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={activeRack?.id === r.id}
              className={activeRack?.id === r.id ? 'active' : ''}
              onClick={() => selectRack(r.id)}
            >
              {r.label} ({r.units}U)
            </button>
          ))}
        </div>

        <div className="r2d-face-switch" role="group" aria-label="Rack Face">
          <button
            type="button"
            className={face === 'front' ? 'active' : ''}
            aria-pressed={face === 'front'}
            onClick={() => setFace('front')}
          >
            {t(locale, 'frontView')}
          </button>
          <button
            type="button"
            className={face === 'rear' ? 'active' : ''}
            aria-pressed={face === 'rear'}
            onClick={() => setFace('rear')}
          >
            {t(locale, 'rearView')}
          </button>
        </div>

        <label className="r2d-compact-toggle">
          <input
            type="checkbox"
            checked={!compactEmpty}
            onChange={(e) => setCompactEmpty(!e.target.checked)}
          />
          {locale === 'vi' ? 'Hiện đủ mọi khe U trống' : 'Show all empty U slots'}
        </label>
      </div>

      <div className="r2d-layout">
        {/* 19-inch Rack Elevation Grid */}
        <section className="r2d-rack-col" aria-label={activeRack ? `${activeRack.label} elevation` : 'Rack elevation'}>
          {!activeRack ? (
            <div className="academy-empty">
              <p>{locale === 'vi' ? 'Chưa có tủ Rack nào. Dùng nút "Tạo tủ Rack" ở thanh công cụ.' : 'No racks yet. Use Rack Generator to create one.'}</p>
            </div>
          ) : (
            <div className="r2d-cabinet">
              <div className="r2d-cabinet-head">
                <strong>{activeRack.label}</strong>
                <span>{projection.devices.filter(d=>d.placement?.rackId===activeRack.id).reduce((n,d)=>n+d.heightU,0)} / {activeRack.units}U · {locale==='vi'?'Đã lắp':'Used'}</span>
                <span>
                  {activeRack.widthMm}×{activeRack.depthMm}mm ·{' '}
                  {face === 'front' ? t(locale, 'frontView') : t(locale, 'rearView')}
                </span>
              </div>

              <div className="r2d-slots">
                {unitRows.map((row) => {
                  const dev = row.device;
                  const visiblePorts = dev ? dev.ports.filter((p) => p.face === face) : [];
                  return (
                    <div
                      key={row.u}
                      data-drop={dropU===row.u?(dev||row.reserved?'blocked':'free'):undefined}
                      onDragOver={e=>{if(hardwareOver(e))setDrop(row.u)}}
                      onDragLeave={()=>setDrop(undefined)}
                      onDrop={e=>{setDrop(undefined);dropHardware(e,{rackId:activeRack.id,startU:row.u,mountFace:face})}}
                      className={`r2d-row${dev ? ' occupied' : ' empty'}${dev?.id === selectedDeviceId ? ' selected' : ''}${row.reserved ? ' reserved' : ''}`}
                      data-testid={`rack2d-u-${row.u}`}
                    >
                      <span className="r2d-u-num">U{row.u}</span>
                      {dev ? (
                        <div draggable={!dev.placement?.locked}
                          onDragStart={e=>hardwareDrag(e,dev.id,true)}
                          className={`r2d-chassis${!dev.powered ? ' power-off' : ''}`}>
                          <div className="r2d-chassis-meta">
                            <button
                              type="button"
                              className="r2d-dev-select" draggable={dev.rackMountable&&!dev.placement?.locked}
                              onClick={() => selectDevice(dev.id)}
                            >
                              <span className={`led-dot ${dev.powered ? 'led-green' : 'led-off'}`} aria-hidden="true" />
                              <strong><ProjectedIcon device={dev} size={22} /> {dev.hostname}</strong>
                              <span className="r2d-dev-cat">
                                {dev.category} · {dev.heightU}U
                                {dev.placement?.locked ? ' 🔒' : ''}
                              </span>
                            </button>
                            {dev.engineKind && (
                              <div className="insp-btn-row">
                                <button
                                  type="button"
                                  className="btn-xs btn-primary"
                                  onClick={() => openGuiConfig(dev.id)}
                                >
                                  GUI
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={() => {
                                    selectDevice(dev.id);
                                    setTerminalOpen(true);
                                  }}
                                >
                                  CLI
                                </button>
                              </div>
                            )}
                          </div>
                          <div data-category={dev.category} className={visiblePorts.some(p=>p.connector==='sfp')?'r2d-port-strip optical':'r2d-port-strip'}>
                            {visiblePorts.length > 0 ? (
                              visiblePorts.map((p) => renderPortButton(dev, p))
                            ) : (
                              <span className="muted small">
                                {locale === 'vi'
                                  ? `Không có cổng ở mặt ${face === 'front' ? 'trước' : 'sau'}`
                                  : `No ports on ${face} face`}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="r2d-empty-slot">
                          <span className="muted small">
                            {dropU===row.u&&!row.reserved?'↓ U'+row.u:row.reserved
                              ? locale === 'vi'
                                ? 'Khe U dự trữ'
                                : 'Reserved U'
                              : locale === 'vi'
                                ? ''
                                : ''}
                          </span>
                          {!row.reserved && selectedDevice?.rackMountable && (
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() =>
                                dispatch({
                                  type: 'device.place',
                                  deviceId: selectedDevice.id,
                                  rackId: activeRack.id,
                                  startU: row.u,
                                  mountFace: face,
                                })
                              }
                            >
                              {locale === 'vi'
                                ? `Lắp ${selectedDevice.hostname} vào U${row.u}`
                                : `Mount ${selectedDevice.hostname} at U${row.u}`}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Workbench External Devices (PCs, Laptops, APs, Unmounted rack devices) */}
        <section className="r2d-bench-col" onDragOver={e=>hardwareOver(e,false)} onDrop={e=>dropHardware(e)} aria-label="Workbench & Unmounted Devices">
          <h3 className="r2d-bench-title">
            {locale === 'vi' ? 'Thiết bị ngoài tủ' : 'Workbench & Unmounted Devices'} (
            {unplacedDevices.length})
          </h3>
          {unplacedDevices.length === 0 ? (
            <p className="muted small">
              {locale === 'vi' ? 'Tất cả thiết bị đã được lắp trong tủ Rack.' : 'All devices are mounted inside racks.'}
            </p>
          ) : (
            <div className="r2d-bench-list">
              {unplacedDevices.map((dev) => (
                <div
                  key={dev.id}
                  draggable={dev.rackMountable} onDragStart={e=>hardwareDrag(e,dev.id,true)}
                  className={`r2d-bench-card${dev.id === selectedDeviceId ? ' selected' : ''}`}
                >
                  <div className="r2d-chassis-meta">
                    <button
                      type="button"
                      className="r2d-dev-select" draggable={dev.rackMountable&&!dev.placement?.locked}
                      onClick={() => selectDevice(dev.id)}
                    >
                      <span className={`led-dot ${dev.powered ? 'led-green' : 'led-off'}`} aria-hidden="true" />
                      <strong><ProjectedIcon device={dev} size={22} /> {dev.hostname}</strong>
                      <span className="r2d-dev-cat">{dev.subtitle ?? dev.category}</span>
                    </button>
                    {dev.engineKind && (
                      <div className="insp-btn-row">
                        {dev.powered && (dev.category === 'pc' || dev.category === 'laptop') && (
                          <button type="button" className="btn-xs" onClick={() => openGuiConfig(dev.id, true)}>Desktop</button>
                        )}
                        <button
                          type="button"
                          className="btn-xs btn-primary"
                          onClick={() => openGuiConfig(dev.id)}
                        >
                          GUI
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => {
                            selectDevice(dev.id);
                            setTerminalOpen(true);
                          }}
                        >
                          CLI
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="r2d-port-strip">
                    {dev.ports.map((p) => renderPortButton(dev, p))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Accessible LED Legend (never color-only) */}
          <div className="r2d-legend" aria-label="Port LED Legend">
            <span>
              <i className="led-dot led-green" aria-hidden="true" /> {locale === 'vi' ? 'Xanh: Up / Forwarding' : 'Green: Up / Forwarding'}
            </span>
            <span>
              <i className="led-dot led-amber" aria-hidden="true" /> {locale === 'vi' ? 'Vàng: STP Blocking / Err-disabled / Patched' : 'Amber: STP Block / Err-disable'}
            </span>
            <span>
              <i className="led-dot led-off" aria-hidden="true" /> {locale === 'vi' ? 'Tắt: Down / Shutdown / Power Off' : 'Off: Down / Shutdown / Off'}
            </span>
            <span>
              <i className="led-dot led-gray" aria-hidden="true" /> {locale === 'vi' ? 'Xám: Cổng khóa / Chưa hỗ trợ' : 'Gray: Unsupported'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
