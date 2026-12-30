import { ProjectedIcon } from '../../components/DeviceIcon';
import { OpticSelect } from '../../components/OpticSelect';
import { CAGE } from './PortButton';
import { useState,useEffect } from 'react';
import type { MountFace, PortRef } from '@ccna-sim/contracts';
import { modulesFor } from '@ccna-sim/device-catalog';
import { estimateCableLengthMeters } from '@ccna-sim/lab-domain';
import { useStudio } from '../../state/studio';
import { CableIcon } from '../../components/CableIcon';
import { LinkConditionsForm } from '../../components/LinkConditionsForm';
import { t, useUiPrefs } from '../../i18n/locale';
import { addModule, openConsole, removeModule } from './actions';
import { cableName, moduleName, powerLine, stackLine } from './messages';
import { metres } from '../../components/SignalBudget';

type InspectorTab = 'overview' | 'ports' | 'wiring' | 'power';

export function StudioInspector() {
  const locale = useUiPrefs((s) => s.locale);
  const {
    projection,
    selectedDeviceId,
    selectedCableId,
    cableTool,
    selectDevice,
    selectCable,
    openGuiConfig,
    startCableTool,
    clickPortInCableMode,
    dispatch,
  } = useStudio();

  const [tab, setTab] = useState<InspectorTab>('overview');
  const [portQuery, setPortQuery] = useState('');
  // A cable that gets picked shows its wiring: that is where its losses are worked out.
  useEffect(() => { if (selectedCableId) setTab('wiring'); }, [selectedCableId]);
  /** The device and the port as they are printed on it: `SW3 Te3/1/1`. */
  const endName = (ref: PortRef) => {
    const d = projection.devices.find((x) => x.id === ref.deviceId);
    const p = d?.ports.find((x) => x.id === ref.portId);
    return `${d?.hostname ?? ref.deviceId} ${p?.nativeName ?? p?.label ?? ref.portId}`;
  };
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  const [placeRackId, setPlaceRackId] = useState<string>('');
  const [placeU, setPlaceU] = useState<number>(10);
  const [placeFace, setPlaceFace] = useState<MountFace>('front');

  const device = projection.devices.find((d) => d.id === selectedDeviceId);
  useEffect(()=>{setPlaceRackId(device?.placement?.rackId??"");setPlaceU(device?.placement?.startU??10);setPlaceFace(device?.placement?.mountFace??"front");setRenameDraft(null)},[device?.id,device?.placement?.rackId,device?.placement?.startU,device?.placement?.mountFace]);
  const moduleRoom = device ? modulesFor(device) : [];
  const fittedModules = device?.modules ?? [];
  const selectedCable = projection.cables.find((c) => c.id === selectedCableId);
  const tracedPath = selectedCableId
    ? projection.resolvedPaths.find((p) => p.segmentIds.includes(selectedCableId))
    : undefined;

  const filteredPorts = device
    ? device.ports.filter((p) => {
        const q = portQuery.trim().toLowerCase();
        if (!q) return true;
        return (
          p.id.toLowerCase().includes(q) ||
          p.label.toLowerCase().includes(q) ||
          (p.nativeName?.toLowerCase().includes(q) ?? false) ||
          p.statusLabel.toLowerCase().includes(q) ||
          p.role.toLowerCase().includes(q)
        );
      })
    : [];

  return (
    <aside className="studio-inspector" aria-label={t(locale, 'inspector')}>
      <div className="inspector-tabs" role="tablist" aria-label="Inspector Tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={tab === 'overview' ? 'active' : ''}
          onClick={() => setTab('overview')}
        >
          {t(locale, 'tabOverview')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ports'}
          className={tab === 'ports' ? 'active' : ''}
          onClick={() => setTab('ports')}
        >
          {t(locale, 'tabPorts')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'wiring'}
          className={tab === 'wiring' ? 'active' : ''}
          onClick={() => setTab('wiring')}
        >
          {t(locale, 'tabWiring')} ({projection.cables.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'power'}
          className={tab === 'power' ? 'active' : ''}
          onClick={() => setTab('power')}
        >
          {t(locale, 'tabPower')}
        </button>
      </div>

      <div className="inspector-body">
        {tab === 'overview' && (
          <div className="inspector-section">
            {device ? (
              <>
                <div className="insp-header-row">
                  <div>
                    <h3 className="insp-title"><ProjectedIcon device={device} size={22} /> {device.hostname}</h3>
                    <span className="muted small">
                      ID: <code>{device.id}</code> · {device.profileId}
                    </span>
                  </div>
                  {device.engineKind && (
                    <div className="insp-btn-row">
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        data-testid="inspector-open-gui-btn"
                        onClick={() => openGuiConfig(device.id)}
                      >
                        ⚙ GUI
                      </button>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => openConsole(device.id)}
                      >
                        CLI
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Rename without changing stable ID or breaking cables (A11) */}
                <form
                  className="insp-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renameDraft && renameDraft.trim() && renameDraft.trim() !== device.hostname) {
                      dispatch({ type: 'device.rename', deviceId: device.id, hostname: renameDraft.trim() });
                    }
                    setRenameDraft(null);
                  }}
                >
                  <label htmlFor="insp-hostname">{locale === 'vi' ? 'Hostname (ID không đổi)' : 'Hostname (stable ID)'}</label>
                  <div className="insp-input-row">
                    <input
                      id="insp-hostname"
                      type="text"
                      spellCheck={false}
                      value={renameDraft ?? device.hostname}
                      onFocus={() => setRenameDraft(device.hostname)}
                      onChange={(e) => setRenameDraft(e.target.value)}
                    />
                    <button type="submit" className="btn-sm">
                      {locale === 'vi' ? 'Đổi tên' : 'Rename'}
                    </button>
                  </div>
                </form>

                <dl className="insp-dl">
                  <dt>{locale === 'vi' ? 'Kích thước' : 'Chassis'}</dt>
                  <dd>
                    {device.rackMountable ? `${device.heightU}U` : locale === 'vi' ? 'Để bàn' : 'Desktop'} ·{' '}
                    {device.widthMm}×{device.depthMm}mm
                  </dd>
                  <dt>{locale === 'vi' ? 'Nguồn điện' : 'Power'}</dt>
                  <dd>
                    <span className={`led-pill ${device.powered ? 'led-green' : 'led-off'}`}>
                      {device.powered ? 'ON' : 'OFF'}
                    </span>{' '}
                    <span className="small">{powerLine(device.powerSourceSummary, locale === 'vi')}</span>
                  </dd>
                  {device.stack && (
                    <>
                      <dt>Stack</dt>
                      <dd data-testid="insp-stack">
                        {stackLine(device.stack, locale === 'vi')}{' '}
                        <span className="small">{device.stack.ring ? (locale === 'vi' ? 'vòng kín 480G' : 'full ring, 480G') : locale === 'vi' ? 'vòng hở 240G' : 'half ring, 240G'}</span>
                      </dd>
                    </>
                  )}
                  <dt>{locale === 'vi' ? 'Cáp Console' : 'Console'}</dt>
                  <dd>{device.consoleConnected ? (locale === 'vi' ? 'Đã cắm cáp Console' : 'Console cabled') : (locale === 'vi' ? 'Chưa cắm' : 'Not cabled')}</dd>
                </dl>

                {/* Rack placement controls */}
                {device.rackMountable && projection.racks.length > 0 && (
                  <div className="insp-card">
                    <h4>{locale === 'vi' ? 'Vị trí trong tủ Rack' : 'Rack Placement'}</h4>
                    {device.placement ? (
                      <p className="small">
                        {projection.racks.find((r) => r.id === device.placement?.rackId)?.label ?? device.placement.rackId}{' '}
                        · <strong>U{device.placement.startU}</strong> ({device.placement.mountFace})
                      </p>
                    ) : (
                      <p className="muted small">{locale === 'vi' ? 'Đang ở trên bàn.' : 'It stands on the desk.'}</p>
                    )}

                    <form
                      className="insp-place-grid"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const targetRack = placeRackId || device.placement?.rackId || projection.racks[0]?.id;
                        if (!targetRack) return;
                        dispatch({
                          type: 'device.place',
                          deviceId: device.id,
                          rackId: targetRack,
                          startU: Number(placeU),
                          mountFace: placeFace,
                        });
                      }}
                    >
                      <label>
                        Rack
                        <select
                          value={placeRackId || device.placement?.rackId || projection.racks[0]?.id || ''}
                          onChange={(e) => setPlaceRackId(e.target.value)}
                        >
                          {projection.racks.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label} ({r.units}U)
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Start U
                        <input
                          type="number"
                          min={1}
                          max={52}
                          value={placeU}
                          onChange={(e) => setPlaceU(Number(e.target.value))}
                        />
                      </label>
                      <label>
                        {locale === 'vi' ? 'Mặt lắp' : 'Face'}
                        <select value={placeFace} onChange={(e) => setPlaceFace(e.target.value as MountFace)}>
                          <option value="front">{t(locale, 'frontView')}</option>
                          <option value="rear">{t(locale, 'rearView')}</option>
                        </select>
                      </label>
                      <button type="submit" className="btn-primary btn-sm">
                        {locale === 'vi' ? 'Lắp / Di chuyển' : 'Place / Move'}
                      </button>
                    </form>

                    {device.placement && (
                      <div className="insp-btn-row">
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() =>
                            dispatch({
                              type: 'device.lockPlacement',
                              deviceId: device.id,
                              locked: !device.placement!.locked,
                            })
                          }
                        >
                          {device.placement.locked
                            ? locale === 'vi'
                              ? 'Mở khóa vị trí'
                              : 'Unlock Slot'
                            : locale === 'vi'
                              ? 'Khóa vị trí'
                              : 'Lock Slot'}
                        </button>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => dispatch({ type: 'device.unplace', deviceId: device.id })}
                        >
                          {locale === 'vi' ? 'Tháo khỏi tủ' : 'Unmount'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="insp-danger-zone">
                  <button
                    type="button"
                    className="btn-danger btn-sm"
                    onClick={() => {
                      if (window.confirm(locale === 'vi' ? `Xóa thiết bị ${device.hostname} và các dây nối liên quan?` : `Delete ${device.hostname} and its connected cables?`)) {
                        dispatch({ type: 'device.remove', deviceId: device.id });
                        selectDevice(undefined);
                      }
                    }}
                  >
                    {t(locale, 'deleteDevice')}
                  </button>
                </div>
              </>
            ) : (
              <div className="insp-empty">
                <p className="muted">
                  {locale === 'vi'
                    ? 'Chọn một thiết bị trên sơ đồ 2D, tủ Rack 3D hoặc Mặt tủ 2D để xem thông số, cổng và đấu dây.'
                    : 'Select a device in 2D, Rack 3D, or Rack 2D to inspect ports, rack slot, and power.'}
                </p>
                {/* Rack Inventory Summary */}
                <div className="insp-card">
                  <h4>{locale === 'vi' ? 'Tồn kho tủ Rack' : 'Rack Inventory'}</h4>
                  {projection.racks.map((r) => {
                    const usedU = projection.devices
                      .filter((d) => d.placement?.rackId === r.id)
                      .reduce((sum, d) => sum + (d.placement?.heightU ?? 0), 0);
                    return (
                      <div key={r.id} className="inv-row">
                        <strong>{r.label}</strong>
                        <span>
                          {usedU}/{r.units}U ({r.units - usedU}U free)
                        </span>
                      </div>
                    );
                  })}
                  <div className="inv-row">
                    <span>{locale === 'vi' ? 'Tổng thiết bị' : 'Devices'}</span>
                    <strong>{projection.devices.length}</strong>
                  </div>
                  <div className="inv-row">
                    <span>{locale === 'vi' ? 'Tổng cáp vật lý' : 'Physical Cables'}</span>
                    <strong>{projection.cables.length}</strong>
                  </div>
                  <div className="inv-row">
                    <span>{locale === 'vi' ? 'Đường link active' : 'Active Engine Links'}</span>
                    <strong>{projection.logicalLinks.length}</strong>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'ports' && (
          <div className="inspector-section">
            {!device ? (
              <p className="muted">{locale === 'vi' ? 'Chọn một thiết bị để xem danh sách cổng.' : 'Select a device to inspect ports.'}</p>
            ) : (
              <>
                <div className="insp-search">
                  <label htmlFor="port-search" className="sr-only">
                    Search ports
                  </label>
                  <input
                    id="port-search"
                    type="search"
                    placeholder={locale === 'vi' ? 'Tìm cổng (Gi0/1, console, psu…)' : 'Filter ports (Gi0/1, console, psu…)'}
                    value={portQuery}
                    onChange={(e) => setPortQuery(e.target.value)}
                  />
                </div>
                {(moduleRoom.length > 0 || fittedModules.length > 0) && (
                  <div className="insp-modules" data-testid="insp-modules">
                    <strong>{locale === 'vi' ? 'Lắp thêm cổng' : 'Add ports'}</strong>
                    {moduleRoom.map((m) => (
                      <button key={m} type="button" className="btn-xs" data-testid={`insp-module-${m}`} onClick={() => addModule(device.id, m)}>
                        + {moduleName(m, locale === 'vi')}
                      </button>
                    ))}
                    {fittedModules.length > 0 && (
                      <button type="button" className="btn-xs" data-testid="insp-module-out" onClick={() => removeModule(device.id)}>
                        {locale === 'vi' ? 'Tháo' : 'Take out'} {moduleName(fittedModules.at(-1)!, locale === 'vi')}
                      </button>
                    )}
                  </div>
                )}
                <div className="insp-port-list">
                  {filteredPorts.map((port) => (
                    <div key={port.id} className={`insp-port-item${!port.supported ? ' unsupported' : ''}`}>
                      <div className="insp-port-head">
                        <span className={`led-dot led-${port.led}`} aria-hidden="true" />
                        <strong>{port.nativeName ?? port.label}</strong>
                        <span className="tag">{port.role}</span>
                        <span className="small muted">{port.face}</span>
                      </div>
                      <div className="insp-port-meta small">
                        <span>{port.statusLabel}</span>
                        {port.connector==='sfp' && (projection.cables.some(c=>c.id===port.cableId&&c.media==='sfp-dac')?<strong>SFP · DAC</strong>:<label>{CAGE[port.cage ?? 'sfp']}{' '}
                          <OpticSelect cage={port.cage ?? 'sfp'} value={port.optic} name={port.label} onChange={(optic) => dispatch({ type: 'device.optic', deviceId: device.id, portId: port.id, fiber: optic ?? null })} />
                        </label>)}
                        {port.vlanSummary && <span> · {port.vlanSummary}</span>}
                        {port.ipSummary && <span> · {port.ipSummary}</span>}
                        {port.peerSummary && <span> → {port.peerSummary}</span>}
                        {port.unsupportedReason && <div className="warn-text">{port.unsupportedReason}</div>}
                      </div>
                      <div className="insp-port-actions">
                        {port.cabled && port.cableId ? (
                          <>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => {
                                selectCable(port.cableId);
                                setTab('wiring');
                              }}
                            >
                              {locale === 'vi' ? 'Dò đường cáp' : 'Trace'}
                            </button>
                            <button
                              type="button"
                              className="btn-xs btn-danger"
                              onClick={() => dispatch({ type: 'cable.disconnect', cableId: port.cableId! })}
                            >
                              {locale === 'vi' ? 'Rút cáp' : 'Unplug'}
                            </button>
                          </>
                        ) : port.supported ? (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => {
                              if (!cableTool.active) {
                                startCableTool('auto', false, { deviceId: device.id, portId: port.id });
                              } else clickPortInCableMode({ deviceId: device.id, portId: port.id });
                            }}
                          >
                            {cableTool.active && cableTool.source
                              ? locale === 'vi'
                                ? 'Cắm đầu B vào đây'
                                : 'Plug End B Here'
                              : locale === 'vi'
                                ? 'Cắm cáp từ cổng này'
                                : 'Start Cable Here'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'wiring' && (
          <div className="inspector-section">
            {/* Active Cable Path Tracer */}
            {selectedCable && (
              <div className="insp-card trace-card" data-testid="cable-trace-panel">
                <h4>
                  {locale === 'vi' ? 'Dò đường cáp (Cable Trace)' : 'Cable Path Trace'}:{' '}
                  <code>{selectedCable.label || selectedCable.id}</code>
                </h4>
                <p className="small">
                  {endName(selectedCable.a)} ↔ {endName(selectedCable.b)} · {cableName(selectedCable.media, locale === 'vi')} ·{' '}
                  {selectedCable.conditions?.cableM ? metres(selectedCable.conditions.cableM, locale === 'vi') : `≈ ${metres(estimateCableLengthMeters(selectedCable.routeWaypoints), locale === 'vi')}`}
                </p>
                {tracedPath ? (
                  <>
                    <div className={`path-status status-${tracedPath.status}`}>
                      {tracedPath.status === 'complete'
                        ? locale === 'vi'
                          ? 'Đường dẫn hoàn chỉnh (Engine Link Active)'
                          : 'Complete End-to-End Path (Engine Link Active)'
                        : tracedPath.status === 'incomplete'
                          ? locale === 'vi'
                            ? 'Chưa nối đầu còn lại (Dangling — không có Engine Link)'
                            : 'Incomplete / Dangling (No Engine Link)'
                          : tracedPath.diagnostic?.message ?? 'Invalid Path'}
                    </div>
                    {tracedPath.hops.length > 2 && (
                      <ol className="trace-hops">
                        {tracedPath.hops.map((hop, i) => (
                          <li key={i}>{hop}</li>
                        ))}
                      </ol>
                    )}
                  </>
                ) : (
                  <p className="small muted">
                    {selectedCable.media === 'console'
                      ? 'Console management link (isolated from IP/Ethernet data plane).'
                      : selectedCable.media === 'power'
                        ? 'Physical power feed (PDU ↔ PSU).'
                        : selectedCable.media === 'stack'
                          ? locale === 'vi' ? 'Cáp Stack: ghép các switch thành một.' : 'Stack cable: makes the switches act as one.'
                        : 'Direct physical cable.'}
                  </p>
                )}
                {!['console', 'power', 'stack'].includes(selectedCable.media) && (
                  <LinkConditionsForm key={selectedCable.id} link={tracedPath && useStudio.getState().runtime.engineAdapter.getEngineLink(tracedPath.pathId)} value={selectedCable.conditions} onApply={(conditions) => dispatch({ type: 'cable.setConditions', cableId: selectedCable.id, conditions })} />
                )}
                <button
                  type="button"
                  className="btn-danger btn-sm"
                  onClick={() => {
                    dispatch({ type: 'cable.disconnect', cableId: selectedCable.id });
                    selectCable(undefined);
                  }}
                >
                  {locale === 'vi' ? 'Rút đoạn cáp này' : 'Disconnect Selected Segment'}
                </button>
              </div>
            )}

            <h4 className="insp-subhead">
              {locale === 'vi' ? 'Bảng đấu dây vật lý' : 'Physical Wiring Table'} ({projection.cables.length})
            </h4>
            {projection.cables.length === 0 ? (
              <p className="muted small">
                {locale === 'vi' ? 'Chưa có dây cáp nào được cắm.' : 'No cables connected yet.'}
              </p>
            ) : (
              <div className="wiring-list">
                {projection.cables.map((c) => {
                  const rp = projection.resolvedPaths.find((p) => p.segmentIds.includes(c.id));
                  return (
                    <div
                      key={c.id}
                      className={`wiring-row${c.id === selectedCableId ? ' selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="wiring-select"
                        onClick={() => selectCable(c.id)}
                      >
                        <span className="cable-swatch" style={{ background: c.color }} aria-hidden="true" />
                        <CableIcon kind={c.media} size={40} />
                        <span className="wiring-main">
                          <strong>{c.label || cableName(c.media, locale === 'vi')}</strong>
                          <small>
                            {endName(c.a)} ↔ {endName(c.b)}
                            {rp && rp.status !== 'complete' ? ` · ${rp.status}` : ''}
                          </small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn-xs btn-danger"
                        aria-label={`Disconnect ${c.label || c.id}`}
                        onClick={() => dispatch({ type: 'cable.disconnect', cableId: c.id })}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'power' && (
          <div className="inspector-section">
            <div className="insp-card">
              <h4>{locale === 'vi' ? 'Chính sách Lab vật lý' : 'Physical Lab Policies'}</h4>
              <label className="policy-toggle">
                <input
                  type="checkbox"
                  checked={projection.requireConsoleCable}
                  onChange={(e) =>
                    dispatch({ type: 'session.setPolicy', requireConsoleCable: e.target.checked })
                  }
                />
                <span>
                  {locale === 'vi'
                    ? 'Bắt buộc cắm cáp Console mới mở được CLI thiết bị'
                    : 'Require physical Console cable to access CLI'}
                </span>
              </label>
              <label className="policy-toggle">
                <input
                  type="checkbox"
                  checked={projection.requirePhysicalPower}
                  onChange={(e) =>
                    dispatch({ type: 'session.setPolicy', requirePhysicalPower: e.target.checked })
                  }
                />
                <span>
                  {locale === 'vi'
                    ? 'Bắt buộc cấp nguồn thật qua PDU + dây nguồn PSU'
                    : 'Require physical PDU + PSU power cabling'}
                </span>
              </label>
            </div>

            {device && (
              <div className="insp-card">
                <h4>
                  {device.hostname} — {locale === 'vi' ? 'Điều khiển nguồn' : 'Power Control'}
                </h4>
                <p className="small">
                  {locale === 'vi' ? 'Trạng thái' : 'Status'}:{' '}
                  <strong className={device.powered ? 'ok-text' : 'bad-text'}>
                    {device.powered ? 'POWER ON' : 'POWER OFF'}
                  </strong>{' '}
                  ({powerLine(device.powerSourceSummary, locale === 'vi')})
                </p>

                <button
                  type="button"
                  data-testid="device-power-toggle"
                  className={device.powerSwitchOn ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}
                  onClick={() =>
                    dispatch({
                      type: 'device.power',
                      deviceId: device.id,
                      on: !device.powerSwitchOn,
                    })
                  }
                >
                  {device.powerSwitchOn
                    ? locale === 'vi'
                      ? 'Tắt công tắc nguồn'
                      : 'Switch Power OFF'
                    : locale === 'vi'
                      ? 'Bật công tắc nguồn'
                      : 'Switch Power ON'}
                </button>

                {device.engineKind && device.powerMode === 'physical-pdu' && !device.ports.some((p) => p.role === 'power' && p.cabled) && (
                  <button type="button" className="btn-sm" data-testid="device-bench-power" onClick={() => dispatch({ type: 'device.setPowerMode', deviceId: device.id, powerMode: 'virtual-default' })}>
                    {locale === 'vi' ? 'Dùng nguồn ảo, không cần dây' : 'Run it on virtual power, without a cord'}
                  </button>
                )}

                {/* PDU 8-Outlet Individual Controls */}
                {device.category === 'pdu' && (
                  <div className="pdu-outlets">
                    <h5>{locale === 'vi' ? 'Công tắc từng ổ cắm PDU' : 'PDU Outlet Breakers'}</h5>
                    {device.ports
                      .filter((p) => p.role === 'power')
                      .map((out) => (
                        <label key={out.id} className="pdu-outlet-row">
                          <input
                            type="checkbox"
                            checked={out.outletOn !== false}
                            onChange={(e) =>
                              dispatch({
                                type: 'pdu.outletPower',
                                deviceId: device.id,
                                portId: out.id,
                                on: e.target.checked,
                              })
                            }
                          />
                          <span>
                            <strong>{out.label}</strong> {out.peerSummary ? `→ ${out.peerSummary}` : '(free)'}
                          </span>
                        </label>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
