import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectedDevice, ProjectedPort } from '@ccna-sim/contracts';
import { useStudio, type CableColorBy } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { ProjectedIcon } from '../../components/DeviceIcon';
import { Glyph } from '../../components/Glyph';
import { nudge, openConsole, setLock, setPower, unmount, unplugSelection } from './actions';
import { cableLooks, relatedCables } from './cableLook';
import { dropHardware, hardwareDrag, hardwareOver, landing, type Landing } from './hardwareDrop';
import { explain } from './messages';
import { PortButton, portBlocks, type PortMark } from './PortButton';
import { RackCables } from './RackCables';
import { RackMenu, type MenuTarget } from './RackMenu';
import { usePlugDrag } from './usePlugDrag';

type Row = { u: number; device?: ProjectedDevice; reserved: boolean } | { gap: true; from: number; to: number };

/** The rack from top to bottom. A long empty stretch folds into one row unless it is opened. */
function rackRows(rack: { units: number; reservedU: number[] }, devices: ProjectedDevice[], showAll: boolean, open: Set<number>): Row[] {
  const top = new Map(devices.map((d) => [d.placement!.startU + d.placement!.heightU - 1, d]));
  const rows: Row[] = [];
  let empty: number[] = [];
  const flush = () => {
    const fold = !showAll && empty.length > 4 && !open.has(empty[0]!);
    const shown = fold ? [empty[0]!] : empty;
    rows.push(...shown.map((u) => ({ u, reserved: false })));
    if (fold) rows.push({ gap: true, from: empty.at(-2)!, to: empty[1]! }, { u: empty.at(-1)!, reserved: false });
    empty = [];
  };
  for (let u = rack.units; u >= 1; u--) {
    const device = top.get(u);
    const reserved = rack.reservedU.includes(u);
    if (!device && !reserved) {
      empty.push(u);
      continue;
    }
    flush();
    rows.push({ u, device, reserved });
    if (device) u = device.placement!.startU;
  }
  flush();
  return rows;
}

/**
 * Front or rear of a rack, drawn flat: the place where devices are mounted and cables plugged.
 * Every drag here also has a keyboard way and a menu entry, and each action is one runtime command,
 * so the 3D scene, the logical map and the CLI see the same lab.
 */
export function Rack2DElevation({ openPorts }: { openPorts: Set<string> }) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const s = useStudio();
  const { projection, selectedDeviceId, selectedIds, selectedPortRef, selectedCableId, cableTool, rackFace: face } = s;
  const { selectDevice, toggleDevice, openGuiConfig, setPortZoom, clickPortInCableMode, startCableTool, selectCable } = s;

  const [showAll, setShowAll] = useState(false);
  const [openGaps, setOpenGaps] = useState<Set<number>>(new Set());
  const [ghost, setGhost] = useState<Landing>();
  const [benchDrop, setBenchDrop] = useState(false);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<MenuTarget>();
  const stage = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const bench = useRef<HTMLElement>(null);
  const refocus = useRef<string>(undefined);
  const { drag, start: startPlug, swallowClick } = usePlugDrag(scroller);

  const rack = projection.racks.find((r) => r.id === s.selectedRackId) ?? projection.racks[0];
  const mountedHere = useMemo(() => projection.devices.filter((d) => rack && d.placement?.rackId === rack.id), [projection.devices, rack]);
  const loose = projection.devices.filter((d) => !d.placement);
  const rows = useMemo(() => (rack ? rackRows(rack, mountedHere, showAll, openGaps) : []), [rack, mountedHere, showAll, openGaps]);
  const selected = projection.devices.find((d) => d.id === selectedDeviceId);
  const zoomed = projection.devices.find((d) => d.id === s.portZoomId);
  const picked = projection.devices.filter((d) => selectedIds.includes(d.id));

  const looks = useMemo(() => cableLooks(projection, s.cableColorBy, vi), [projection, s.cableColorBy, vi]);
  const related = useMemo(
    () => relatedCables(projection, { cableId: selectedCableId, port: selectedPortRef, deviceIds: selectedIds }),
    [projection, selectedCableId, selectedPortRef, selectedIds],
  );
  const legend = [...new Map(projection.cables.map((c) => looks.get(c.id)!).map((l) => [l.label, l])).values()];

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [rack?.id]);
  // The rack follows the selection, unless the device is already in view.
  useEffect(() => {
    const el = stage.current?.querySelector<HTMLElement>(`[data-chassis="${CSS.escape(selectedDeviceId ?? '')}"], [data-bench="${CSS.escape(selectedDeviceId ?? '')}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedDeviceId, rack?.id]);
  // A device moved with the keyboard keeps the focus, so the key can be pressed again.
  useEffect(() => {
    if (!refocus.current) return;
    stage.current?.querySelector<HTMLElement>(`[data-chassis="${CSS.escape(refocus.current)}"] .r2d-dev-select`)?.focus();
    refocus.current = undefined;
  }, [projection.revision]);
  useEffect(() => {
    const clear = () => setGhost(undefined);
    window.addEventListener('dragend', clear);
    return () => window.removeEventListener('dragend', clear);
  }, []);

  const onPort = useCallback(
    (ref: { deviceId: string; portId: string }) => {
      if (!swallowClick()) clickPortInCableMode(ref);
    },
    [clickPortInCableMode, swallowClick],
  );
  const pickDevice = (id: string, e: React.MouseEvent) => (picking || e.ctrlKey || e.metaKey || e.shiftKey ? toggleDevice(id) : selectDevice(id));
  const closeMenu = useCallback(() => setMenu(undefined), []);

  const markOf = (key: string): PortMark => {
    if (drag) return drag.targets.has(key) ? 'fits' : key === `${drag.fixed.deviceId}::${drag.fixed.portId}` ? 'source' : 'no';
    if (!cableTool.active || !cableTool.source) return undefined;
    if (key === `${cableTool.source.deviceId}::${cableTool.source.portId}`) return 'source';
    return openPorts.has(key) ? 'fits' : 'no';
  };
  const portButton = (device: ProjectedDevice, port: ProjectedPort, extra: { dense?: boolean; big?: boolean; exit?: 'up' | 'down' }) => (
    <PortButton
      key={port.id}
      device={device}
      port={port}
      mark={markOf(`${device.id}::${port.id}`)}
      selected={selectedPortRef?.deviceId === device.id && selectedPortRef.portId === port.id}
      onClick={onPort}
      onPlug={startPlug}
      {...extra}
    />
  );
  const portStrip = (device: ProjectedDevice, ports: ProjectedPort[], up = false) => (
    <div className="r2d-port-strip" data-category={device.category}>
      {portBlocks(ports).map((b, i) => (
        <div key={i} className={`r2d-block rows-${b.rows}${b.dense ? ' dense' : ''}`} style={{ '--cols': Math.ceil(b.ports.length / b.rows) } as React.CSSProperties}>
          {b.ports.map((p, n) => portButton(device, p, { dense: b.dense, exit: up || (b.rows === 2 && n % 2 === 0) ? 'up' : 'down' }))}
        </div>
      ))}
    </div>
  );
  const buttons = (d: ProjectedDevice) => (
    <span className={`r2d-dev-btns${d.placement ? '' : ' brief'}`}>
      {d.engineKind && (
        <>
          {d.powered && (d.category === 'pc' || d.category === 'laptop') && (
            <button type="button" className="btn-xs" onClick={() => openGuiConfig(d.id, true)}>
              Desktop
            </button>
          )}
          <button type="button" className="btn-xs btn-primary" onClick={() => openGuiConfig(d.id)}>
            GUI
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={() => openConsole(d.id)}
          >
            CLI
          </button>
        </>
      )}
      <button
        type="button"
        className="btn-xs r2d-more"
        data-testid={`rack2d-more-${d.id}`}
        aria-haspopup="menu"
        aria-label={vi ? `Thao tác với ${d.hostname}` : `Actions for ${d.hostname}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ deviceId: d.id, x: r.left, y: r.bottom + 4 });
        }}
      >
        ⋯
      </button>
    </span>
  );
  const nameButton = (d: ProjectedDevice, note: string) => (
    <button
      type="button"
      className="r2d-dev-select"
      draggable={d.rackMountable && !d.placement?.locked}
      onDragStart={(e) => hardwareDrag(e, d.id, true)}
      aria-pressed={selectedIds.includes(d.id)}
      title={vi ? 'Bấm để chọn, bấm đúp để phóng to cổng, kéo để di chuyển' : 'Click to select, double-click to enlarge the ports, drag to move'}
      onClick={(e) => pickDevice(d.id, e)}
      onDoubleClick={() => setPortZoom(d.id)}
    >
      <span className={`led-dot ${d.powered ? 'led-green' : 'led-off'}`} aria-hidden="true" />
      <strong>
        <ProjectedIcon device={d} size={20} /> {d.hostname}
      </strong>
      <span className="r2d-dev-cat">
        {note}
        {d.placement?.locked ? ' 🔒' : ''}
      </span>
    </button>
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, select, .rack-menu')) return;
    const key = el.closest<HTMLElement>('[data-port-key]')?.dataset.portKey;
    if (key && e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) {
      const [deviceId, portId] = key.split('::') as [string, string];
      startCableTool('auto', false, { deviceId, portId });
    } else if (el.closest('.r2d-dev-select, .r2d-group') && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && selected) {
      e.preventDefault();
      const focus = el.closest('[data-chassis]') ? selected.id : undefined;
      if (nudge(selectedIds, e.key === 'ArrowUp' ? 1 : -1)) refocus.current = focus;
    } else if (e.key === 'Delete' && unplugSelection()) e.preventDefault();
    else if (e.key === 'Escape' && s.portZoomId && !cableTool.active) setPortZoom(undefined);
  };
  const onContextMenu = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const at = { x: e.clientX, y: e.clientY };
    const [deviceId, portId] = el.closest<HTMLElement>('[data-port-key]')?.dataset.portKey?.split('::') ?? [];
    const box = el.closest<HTMLElement>('[data-chassis], [data-bench]');
    const wire = el.closest<SVGElement>('[data-wire]')?.dataset.wire;
    const id = box?.dataset.chassis ?? box?.dataset.bench;
    if (deviceId && portId) setMenu({ ...at, port: { deviceId, portId } });
    else if (wire) {
      selectCable(wire);
      setMenu({ ...at, cableId: wire });
    } else if (id) {
      if (!selectedIds.includes(id)) selectDevice(id);
      setMenu({ ...at, deviceId: id });
    } else return;
    e.preventDefault();
  };

  const over = (e: React.DragEvent, u: number) => {
    if (rack && hardwareOver(e)) setGhost(landing(rack.id, u, face));
  };
  const dropState = (row: { u: number; device?: ProjectedDevice }) => {
    if (!ghost) return undefined;
    const low = row.device?.placement?.startU ?? row.u;
    if (row.u < ghost.startU || low > ghost.startU + ghost.heightU - 1) return undefined;
    return ghost.error ? 'blocked' : ghost.swapWith ? 'swap' : 'free';
  };
  const ghostText =
    ghost &&
    (ghost.error
      ? `${ghost.units}: ${explain(ghost.error, vi)}`
      : ghost.swapWith
        ? vi
          ? `Đổi chỗ với ${ghost.swapWith}`
          : `Swap with ${ghost.swapWith}`
        : ghost.group
          ? vi
            ? `Dời ${ghost.group} thiết bị tới ${ghost.units}`
            : `Move ${ghost.group} devices to ${ghost.units}`
          : vi
            ? `Lắp vào ${ghost.units}`
            : `Mount at ${ghost.units}`);
  const used = mountedHere.reduce((n, d) => n + d.heightU, 0);

  return (
    <div className="r2d-wrap" data-testid="rack-2d-elevation" onKeyDown={onKeyDown} onContextMenu={onContextMenu}>
      <div className="r2d-controls">
        <div className="r2d-rack-tabs" role="tablist" aria-label="Racks">
          {projection.racks.map((r) => (
            <button key={r.id} type="button" role="tab" aria-selected={rack?.id === r.id} className={rack?.id === r.id ? 'active' : ''} onClick={() => s.selectRack(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="r2d-face-switch" role="group" aria-label={vi ? 'Mặt tủ' : 'Rack face'}>
          {(['front', 'rear'] as const).map((f) => (
            <button key={f} type="button" className={face === f ? 'active' : ''} aria-pressed={face === f} onClick={() => s.setRackFace(f)}>
              {t(locale, f === 'front' ? 'frontView' : 'rearView')}
            </button>
          ))}
        </div>
        <button type="button" className={picking ? 'btn-active-soft' : ''} aria-pressed={picking} data-testid="rack2d-multi" title={vi ? 'Hoặc giữ Ctrl khi bấm' : 'Or hold Ctrl while clicking'} onClick={() => setPicking(!picking)}>
          {vi ? 'Chọn nhiều' : 'Select many'}
        </button>
        <label className="r2d-color">
          <span>{vi ? 'Màu cáp' : 'Cable colour'}</span>
          <select data-testid="rack2d-color" value={s.cableColorBy} onChange={(e) => s.setCableColorBy(e.target.value as CableColorBy)}>
            <option value="type">{vi ? 'Theo loại' : 'By type'}</option>
            <option value="vlan">{vi ? 'Theo VLAN' : 'By VLAN'}</option>
            <option value="state">{vi ? 'Theo trạng thái' : 'By state'}</option>
          </select>
        </label>
        <details className="r2d-help">
          <summary>{vi ? 'Chú thích' : 'Key'}</summary>
          <div>
            <label className="r2d-compact-toggle">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              {vi ? 'Hiện đủ mọi khe U trống' : 'Show all empty U slots'}
            </label>
            <p>
              <i className="led-dot led-green" /> {vi ? 'Đang chạy' : 'Up'} <i className="led-dot led-amber" /> {vi ? 'STP chặn, err-disabled hoặc mới cắm một đầu' : 'STP blocked, err-disabled or half patched'}{' '}
              <i className="led-dot led-off" /> {vi ? 'Không có tín hiệu hoặc shutdown' : 'Down or shutdown'}
            </p>
            <dl>
              <dt>{vi ? 'Kéo cổng → cổng' : 'Drag port → port'}</dt>
              <dd>{vi ? 'Đấu cáp; kéo cổng đang có cáp để cắm sang chỗ khác' : 'Run a cable; drag a used port to re-plug it'}</dd>
              <dt>C, Enter</dt>
              <dd>{vi ? 'Đấu cáp từ cổng đang chọn bằng bàn phím' : 'Cable from the focused port with the keyboard'}</dd>
              <dt>↑ ↓</dt>
              <dd>{vi ? 'Dời thiết bị đang chọn' : 'Move the selected device'}</dd>
              <dt>Delete</dt>
              <dd>{vi ? 'Rút cáp đang chọn' : 'Unplug the selected cable'}</dd>
              <dt>{vi ? 'Chuột phải, ⋯' : 'Right click, ⋯'}</dt>
              <dd>{vi ? 'Mọi thao tác khác' : 'Everything else'}</dd>
            </dl>
          </div>
        </details>
      </div>

      {picked.length > 1 && (
        <div className="r2d-group" role="toolbar" aria-label={vi ? 'Thao tác nhiều thiết bị' : 'Group actions'} data-testid="rack2d-group">
          <strong>
            {picked.length} {vi ? 'thiết bị' : 'devices'}
          </strong>
          <button type="button" aria-label={vi ? 'Lên 1U' : 'Up 1U'} data-testid="group-up" onClick={() => nudge(selectedIds, 1)}>↑</button>
          <button type="button" aria-label={vi ? 'Xuống 1U' : 'Down 1U'} data-testid="group-down" onClick={() => nudge(selectedIds, -1)}>↓</button>
          <button type="button" data-testid="group-power" onClick={() => setPower(selectedIds, !picked.some((d) => d.powerSwitchOn))}>
            {picked.some((d) => d.powerSwitchOn) ? (vi ? 'Tắt nguồn' : 'Power off') : vi ? 'Bật nguồn' : 'Power on'}
          </button>
          <button type="button" data-testid="group-lock" onClick={() => setLock(selectedIds, !picked.some((d) => d.placement?.locked))}>
            {picked.some((d) => d.placement?.locked) ? (vi ? 'Mở khóa' : 'Unlock') : vi ? 'Khóa' : 'Lock'}
          </button>
          <button type="button" onClick={() => unmount(selectedIds)}>{vi ? 'Tháo' : 'Unmount'}</button>
          <button
            type="button"
            onClick={() => {
              setPicking(false);
              selectDevice(selectedDeviceId);
            }}
          >
            {vi ? 'Bỏ chọn' : 'Clear'}
          </button>
        </div>
      )}

      <div className={`r2d-stage${drag ? ' plugging' : ''}`} ref={stage}>
        <section className="r2d-scroll" ref={scroller} aria-label={rack ? `${rack.label} elevation` : 'Rack elevation'}>
          {!rack ? (
            <div className="academy-empty">
              <p>{vi ? 'Chưa có tủ nào. Bấm "Tạo Rack" để bắt đầu.' : 'No racks yet. Use Rack Generator to create one.'}</p>
            </div>
          ) : (
            <div className="r2d-cabinet">
              <div className="r2d-cabinet-head">
                <strong>{rack.label}</strong>
                <span>
                  {used} / {rack.units}U
                </span>
                <span className="r2d-legend">
                  {legend.map((l) => (
                    <span key={l.label}>
                      <i style={{ background: l.color }} /> {l.label}
                    </span>
                  ))}
                </span>
              </div>
              <div className="r2d-slots" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setGhost(undefined)}>
                {rows.map((row) => {
                  if ('gap' in row)
                    return (
                      <button
                        key={`gap-${row.to}`}
                        type="button"
                        className="r2d-gap"
                        data-testid={`rack2d-gap-${row.to}`}
                        onClick={() => setOpenGaps(new Set([...openGaps, row.to + 1]))}
                        onDragOver={(e) => hardwareOver(e) && setOpenGaps(new Set([...openGaps, row.to + 1]))}
                      >
                        U{row.to} – U{row.from} · {vi ? `${row.to - row.from + 1}U trống` : `${row.to - row.from + 1}U free`}
                      </button>
                    );
                  const d = row.device;
                  const state = dropState(row);
                  return (
                    <div
                      key={d?.id ?? row.u}
                      data-drop={state}
                      onDragOver={(e) => over(e, row.u)}
                      onDrop={(e) => {
                        setGhost(undefined);
                        dropHardware(e, { rackId: rack.id, startU: row.u, mountFace: face });
                      }}
                      className={`r2d-row${d ? ' occupied' : ' empty'}${d && selectedIds.includes(d.id) ? ' selected' : ''}${row.reserved ? ' reserved' : ''}`}
                      data-testid={`rack2d-u-${row.u}`}
                    >
                      <span className="r2d-u-num">
                        {d && d.heightU > 1 ? `${row.u}–${d.placement!.startU}` : row.u}
                      </span>
                      <span className="r2d-duct" />
                      {d ? (
                        <div data-chassis={d.id} className={`r2d-chassis${d.powered ? '' : ' power-off'}`}>
                          <div className="r2d-chassis-meta">
                            {nameButton(d, d.placement!.mountFace === face ? `${d.heightU}U` : vi ? 'nhìn từ phía sau thiết bị' : 'seen from behind')}
                            {buttons(d)}
                          </div>
                          {d.ports.some((p) => p.face === face) && portStrip(d, d.ports.filter((p) => p.face === face))}
                        </div>
                      ) : (
                        <div className="r2d-empty-slot">
                          {row.reserved ? (
                            <span>{vi ? 'Dành riêng' : 'Reserved'}</span>
                          ) : ghost && state && row.u === ghost.startU ? (
                            <span />
                          ) : (
                            selected?.rackMountable &&
                            !selected.placement?.locked && (
                              <button
                                type="button"
                                onClick={() => s.dispatch({ type: 'device.place', deviceId: selected.id, rackId: rack.id, startU: row.u, mountFace: face })}
                              >
                                {selected.placement ? (vi ? 'Dời' : 'Move') : vi ? 'Lắp' : 'Mount'} {selected.hostname} {vi ? 'vào' : 'to'} U{row.u}
                              </button>
                            )
                          )}
                        </div>
                      )}
                      <span className="r2d-duct" />
                      <span className="r2d-rail" />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section
          className={`r2d-bench${benchDrop ? ' over' : ''}`}
          ref={bench}
          aria-label={vi ? 'Thiết bị ngoài tủ' : 'Workbench'}
          onDragOver={(e) => hardwareOver(e) && setBenchDrop(true)}
          onDragLeave={() => setBenchDrop(false)}
          onDrop={(e) => {
            setBenchDrop(false);
            dropHardware(e);
          }}
        >
          <h3 className={loose.length ? undefined : 'flat'}>
            {vi ? 'Ngoài tủ' : 'Bench'} ({loose.length})
          </h3>
          {loose.map((d) => (
            <div key={d.id} data-bench={d.id} className={`r2d-bench-card${selectedIds.includes(d.id) ? ' selected' : ''}`}>
              {portStrip(d, d.ports, true)}
              <div className="r2d-chassis-meta">
                {nameButton(d, d.subtitle ?? d.category)}
                {buttons(d)}
              </div>
            </div>
          ))}
          {!loose.length && <p>{vi ? 'Kéo PC hoặc thiết bị để bàn vào đây.' : 'Drag PCs and desktop devices here.'}</p>}
        </section>

        <RackCables
          stage={stage}
          scroller={scroller}
          bench={bench}
          cables={projection.cables}
          looks={looks}
          related={related}
          selectedId={selectedCableId}
          drag={drag}
          layoutKey={`${rack?.id}|${face}|${showAll}|${openGaps.size}|${projection.revision}|${picked.length > 1}`}
          onSelect={selectCable}
        />

        {zoomed && (
          <section className="r2d-zoom" data-testid="port-zoom" aria-label={vi ? `Cổng của ${zoomed.hostname}` : `Ports of ${zoomed.hostname}`}>
            <header>
              <strong>
                <ProjectedIcon device={zoomed} size={22} /> {zoomed.hostname}
              </strong>
              <span>
                {zoomed.ports.filter((p) => p.cabled).length}/{zoomed.ports.length} {vi ? 'cổng đã cắm' : 'ports in use'}
              </span>
              <button type="button" aria-label={vi ? 'Đóng' : 'Close'} onClick={() => setPortZoom(undefined)}>
                <Glyph name="close" />
              </button>
            </header>
            <div>{zoomed.ports.map((p) => portButton(zoomed, p, { big: true }))}</div>
          </section>
        )}
        {(ghostText || drag?.over?.text) && (
          <div className={`r2d-hint${ghost?.error || drag?.over?.ok === false ? ' no' : ''}`} role="status" data-testid="rack2d-hint">
            {ghostText ?? drag!.over!.text}
          </div>
        )}
      </div>
      {menu && <RackMenu target={menu} onClose={closeMenu} />}
    </div>
  );
}
