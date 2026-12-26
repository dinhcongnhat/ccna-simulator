import { benchLayout } from '@ccna-sim/lab-domain';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ProjectedDevice, ProjectedPort } from '@ccna-sim/contracts';
import { modulesFor } from '@ccna-sim/device-catalog';
import { useStudio, type CableColorBy } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { BrandMark, BrandName } from '../../components/BrandLogo';
import { ProjectedIcon } from '../../components/DeviceIcon';
import { Glyph } from '../../components/Glyph';
import { addRack, cableAt, nudge, openConsole, setLock, setPower, unmount, unplugSelection } from './actions';
import { cableLooks, relatedCables } from './cableLook';
import { dropHardware, hardwareDrag, hardwareOver, landing, type Landing } from './hardwareDrop';
import { explain } from './messages';
import { PortButton, portBlocks, stackMembers, type PortMark } from './PortButton';
import { RackCables } from './RackCables';
import { RackMenu, type MenuTarget } from './RackMenu';
import { usePlugDrag, usePlugTip } from './usePlugDrag';

/** Least width of a cabinet that shows 24 ports in two rows. */
const CABINET_PX = 470;

type Row = { u: number; device?: ProjectedDevice; reserved: boolean } | { gap: true; from: number; to: number };

/** The rack from top to bottom. A long empty stretch folds into one row unless it is opened. */
function rackRows(rack: { id: string; units: number; reservedU: number[] }, devices: ProjectedDevice[], showAll: boolean, open: Set<string>): Row[] {
  const top = new Map(devices.map((d) => [d.placement!.startU + d.placement!.heightU - 1, d]));
  const rows: Row[] = [];
  let empty: number[] = [];
  const flush = () => {
    const fold = !showAll && empty.length > 4 && !open.has(`${rack.id}:${empty[0]}`);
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
 * Front or rear of the racks, drawn flat side by side: the place where devices are mounted and cables plugged.
 * Every drag here also has a keyboard way and a menu entry, and each action is one runtime command,
 * so the 3D scene, the logical map and the CLI see the same lab.
 */
export const Rack2DElevation = memo(function Rack2DElevation({ openPorts }: { openPorts: Set<string> }) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const s = useStudio(
    useShallow((s) => ({
      projection: s.projection,
      selectedDeviceId: s.selectedDeviceId,
      selectedIds: s.selectedIds,
      selectedPortRef: s.selectedPortRef,
      selectedCableId: s.selectedCableId,
      selectedRackId: s.selectedRackId,
      cableTool: s.cableTool,
      cableColorBy: s.cableColorBy,
      portZoomId: s.portZoomId,
      rackFace: s.rackFace,
    })),
  );
  const { projection, selectedDeviceId, selectedIds, selectedPortRef, selectedCableId, cableTool, rackFace: face } = s;
  // What the store does never changes, so it is not listened to.
  const { selectDevice, selectRack, toggleDevice, openGuiConfig, setPortZoom, setRackFace, setCableColorBy, clickPortInCableMode, holdCable, startCableTool, selectCable, dispatch } = useStudio.getState();

  const [showAll, setShowAll] = useState(false);
  const [openGaps, setOpenGaps] = useState<Set<string>>(new Set());
  /** Every cabinet at once, or only the selected one. */
  const [together, setTogether] = useState(true);
  const [ghost, setGhost] = useState<Landing & { rackId: string }>();
  const [benchDrop, setBenchDrop] = useState(false);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<MenuTarget>();
  const stage = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const bench = useRef<HTMLElement>(null);
  const refocus = useRef<string>(undefined);
  const { drag, start: startPlug, swallowClick } = usePlugDrag(scroller);

  const rack = projection.racks.find((r) => r.id === s.selectedRackId) ?? projection.racks[0];
  const many = projection.racks.length > 1;
  const all = many && together;
  const cabinets = useMemo(
    () =>
      (all ? projection.racks : rack ? [rack] : []).map((r) => {
        const devices = projection.devices.filter((d) => d.placement?.rackId === r.id);
        return { rack: r, used: devices.reduce((n, d) => n + d.heightU, 0), rows: rackRows(r, devices, showAll, openGaps) };
      }),
    [all, rack, projection.racks, projection.devices, showAll, openGaps],
  );
  // Several cabinets shrink a little to be seen together, as long as the port numbers can still be read.
  const [fit, setFit] = useState(true);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth - 16));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const natural = projection.racks.length * CABINET_PX + (projection.racks.length - 1) * 22;
  const scale = all && fit && width ? Math.floor(Math.min(1, Math.max(0.7, width / natural)) * 100) / 100 : 1;
  // In the order they stand on the desk.
  const { slots, poles } = benchLayout(useStudio.getState().runtime.currentPhysical);
  const spots = [...slots.keys(), ...poles.keys()];
  const loose = projection.devices.filter((d) => !d.placement).sort((a, b) => spots.indexOf(a.id) - spots.indexOf(b.id));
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
    if (scroller.current && !all) scroller.current.scrollTop = 0;
  }, [rack?.id, all]);
  // The rack follows the selection. A port that is in sight already was clicked here: nothing may move
  // under the pointer, or the second click of a double click would land on its neighbour.
  useEffect(() => {
    const root = stage.current;
    const port =
      selectedPortRef && root?.querySelector<HTMLElement>(`:not(.r2d-zoom) [data-port-key="${CSS.escape(`${selectedPortRef.deviceId}::${selectedPortRef.portId}`)}"]`);
    const view = port?.closest('.r2d-scroll, .r2d-bench, .r2d-zoom')?.getBoundingClientRect();
    const at = port?.getBoundingClientRect();
    if (view && at && at.top < view.bottom - 4 && at.bottom > view.top + 4 && at.left < view.right - 4 && at.right > view.left + 4) return;
    const box = root?.querySelector<HTMLElement>(`[data-chassis="${CSS.escape(selectedDeviceId ?? '')}"], [data-bench="${CSS.escape(selectedDeviceId ?? '')}"]`);
    (port ?? box)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedDeviceId, selectedPortRef, rack?.id]);
  // A cabinet picked by its tab, or just added, comes into view. One picked by a click on something in it stays
  // where it is: scrolling then would put another port under the pointer before the second click of a double click.
  const pressedIn = useRef<string | undefined>(undefined);
  useEffect(() => {
    const note = (e: PointerEvent) => (pressedIn.current = (e.target as Element).closest<HTMLElement>('[data-rack]')?.dataset.rack);
    window.addEventListener('pointerdown', note, true);
    return () => window.removeEventListener('pointerdown', note, true);
  }, []);
  useEffect(() => {
    if (pressedIn.current === rack?.id) return;
    stage.current?.querySelector<HTMLElement>(`[data-rack="${CSS.escape(rack?.id ?? '')}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [rack?.id]);
  // A device moved with the keyboard keeps the focus, so the key can be pressed again.
  useEffect(() => {
    if (!refocus.current) return;
    stage.current?.querySelector<HTMLElement>(`[data-chassis="${CSS.escape(refocus.current)}"] .r2d-dev-select`)?.focus();
    refocus.current = undefined;
  }, [projection.revision]);
  /** The slot that is pointed at. The browser reports it many times a second; only another one is worth a new picture. */
  const aimed = useRef<string>(undefined);
  const aim = useCallback((at?: { rackId: string; u: number; face: 'front' | 'rear' }) => {
    const spot = at && `${at.rackId}:${at.u}`;
    if (aimed.current === spot) return;
    aimed.current = spot;
    const land = at && landing(at.rackId, at.u, at.face);
    setGhost(land && { ...land, rackId: at!.rackId });
  }, []);
  useEffect(() => {
    const clear = () => aim();
    window.addEventListener('dragend', clear);
    return () => window.removeEventListener('dragend', clear);
  }, [aim]);

  // A double click that began with a cable in the hand has just plugged it in: that is not a wish to pull it out again.
  const emptyHanded = useRef(true);
  const firstClick = useRef<{ deviceId: string; portId: string }>(undefined);
  const onPort = useCallback(
    (ref: { deviceId: string; portId: string }, count: number) => {
      if (swallowClick() || count > 1) return;
      emptyHanded.current = !useStudio.getState().cableTool.active;
      firstClick.current = ref;
      clickPortInCableMode(ref);
    },
    [clickPortInCableMode, swallowClick],
  );
  const onHold = useCallback(
    (last: { deviceId: string; portId: string }) => {
      const now = useStudio.getState();
      // The port that was aimed at is the one under the first click.
      const ref = firstClick.current ?? last;
      if (!emptyHanded.current || now.cableTool.active) return;
      const port = now.projection.devices.find((d) => d.id === ref.deviceId)?.ports.find((p) => p.id === ref.portId);
      if (port?.supported) holdCable(ref);
      else useStudio.setState({ lastError: { code: 'PORT_UNSUPPORTED', message: port?.unsupportedReason ?? 'This port is not simulated.' } });
    },
    [holdCable],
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
      onHold={onHold}
      onPlug={startPlug}
      {...extra}
    />
  );
  const blocks = (device: ProjectedDevice, ports: ProjectedPort[], up: boolean) =>
    portBlocks(ports).map((b, i) => (
      <div key={i} className={`r2d-block rows-${b.rows}${b.dense ? ' dense' : ''}`} style={{ '--cols': Math.ceil(b.ports.length / b.rows) } as React.CSSProperties}>
        {b.ports.map((p, n) => portButton(device, p, { dense: b.dense, exit: up || (b.rows === 2 && n % 2 === 0) ? 'up' : 'down' }))}
      </div>
    ));
  const portStrip = (device: ProjectedDevice, ports: ProjectedPort[], up = false) => (
    <div className="r2d-port-strip" data-category={device.category}>
      {stackMembers(ports).map(({ member, ports: own }) =>
        member === undefined ? blocks(device, own, up) : (
          <div key={member} className="r2d-member">
            <b title={vi ? `Switch ${member} của cụm` : `Switch ${member} of the stack`}>{member}</b>
            {blocks(device, own, up)}
          </div>
        ),
      )}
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
          <button type="button" className="btn-xs" onClick={() => openConsole(d.id)}>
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
      if (cableAt({ deviceId, portId })) holdCable({ deviceId, portId });
      else startCableTool('auto', false, { deviceId, portId });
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
    const rackId = el.closest<HTMLElement>('.r2d-cabinet-head')?.parentElement?.dataset.rack;
    if (deviceId && portId) setMenu({ ...at, port: { deviceId, portId } });
    else if (wire) {
      selectCable(wire);
      setMenu({ ...at, cableId: wire });
    } else if (id) {
      if (!selectedIds.includes(id)) selectDevice(id);
      setMenu({ ...at, deviceId: id });
    } else if (rackId) setMenu({ ...at, rackId });
    else return;
    e.preventDefault();
  };

  const dropState = (rackId: string, row: { u: number; device?: ProjectedDevice }) => {
    if (ghost?.rackId !== rackId) return undefined;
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

  /** The selected cabinet has the plain name, so there is always one `rack2d-u-40`. */
  const mine = (rackId: string, what: string) => (rackId === rack?.id ? `rack2d-${what}` : `rack2d-${rackId}-${what}`);
  const legendRow = (
    <span className="r2d-legend">
      {legend.map((l) => (
        <span key={l.label}>
          <i style={{ background: l.color }} /> {l.label}
        </span>
      ))}
    </span>
  );

  return (
    <div className="r2d-wrap" data-testid="rack-2d-elevation" onKeyDown={onKeyDown} onContextMenu={onContextMenu}>
      <div className="r2d-controls">
        <div className="r2d-rack-tabs" role="tablist" aria-label="Racks">
          {projection.racks.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={!all && rack?.id === r.id}
              className={!all && rack?.id === r.id ? 'active' : ''}
              onClick={() => {
                selectRack(r.id);
                setTogether(false);
              }}
              // A device held over a tab is taken to that cabinet.
              onDragOver={(e) => hardwareOver(e) && rack?.id !== r.id && selectRack(r.id)}
            >
              {r.label}
            </button>
          ))}
          {many && (
            <button type="button" role="tab" data-testid="rack2d-all" aria-selected={all} className={all ? 'active' : ''} onClick={() => setTogether(true)}>
              {vi ? `Tất cả (${projection.racks.length})` : `All (${projection.racks.length})`}
            </button>
          )}
        </div>
        {all && natural > width && (
          <button type="button" data-testid="rack2d-fit" aria-pressed={fit} className={fit ? 'active' : ''} title={vi ? 'Thu nhỏ để thấy nhiều tủ cùng lúc' : 'Shrink to see more racks at once'} onClick={() => setFit(!fit)}>
            {fit ? `${Math.round(scale * 100)}%` : '100%'}
          </button>
        )}
        <button
          type="button"
          data-testid="rack2d-add"
          title={vi ? 'Thêm một tủ 42U trống cạnh các tủ đang có' : 'Add an empty 42U cabinet beside the others'}
          onClick={() => addRack() && setTogether(true)}
        >
          + {vi ? 'Tủ' : 'Rack'}
        </button>
        <div className="r2d-face-switch" role="group" aria-label={vi ? 'Mặt tủ' : 'Rack face'}>
          {(['front', 'rear'] as const).map((f) => (
            <button key={f} type="button" className={face === f ? 'active' : ''} aria-pressed={face === f} onClick={() => setRackFace(f)}>
              {t(locale, f === 'front' ? 'frontView' : 'rearView')}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={picking ? 'btn-active-soft' : ''}
          aria-pressed={picking}
          data-testid="rack2d-multi"
          title={vi ? 'Hoặc giữ Ctrl khi bấm' : 'Or hold Ctrl while clicking'}
          onClick={() => setPicking(!picking)}
        >
          {vi ? 'Chọn nhiều' : 'Select many'}
        </button>
        <label className="r2d-color">
          <span>{vi ? 'Màu cáp' : 'Cable colour'}</span>
          <select data-testid="rack2d-color" value={s.cableColorBy} onChange={(e) => setCableColorBy(e.target.value as CableColorBy)}>
            <option value="type">{vi ? 'Theo loại' : 'By type'}</option>
            <option value="vlan">{vi ? 'Theo VLAN' : 'By VLAN'}</option>
            <option value="state">{vi ? 'Theo trạng thái' : 'By state'}</option>
          </select>
        </label>
        {all && legendRow}
        <details className="r2d-help">
          <summary>{vi ? 'Chú thích' : 'Key'}</summary>
          <div>
            <label className="r2d-compact-toggle">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              {vi ? 'Hiện đủ mọi khe U trống' : 'Show all empty U slots'}
            </label>
            <p>
              <i className="led-dot led-green" /> {vi ? 'Đang chạy' : 'Up'} <i className="led-dot led-amber" />{' '}
              {vi ? 'STP chặn, err-disabled hoặc mới cắm một đầu' : 'STP blocked, err-disabled or half patched'} <i className="led-dot led-off" />{' '}
              {vi ? 'Không có tín hiệu hoặc shutdown' : 'Down or shutdown'}
            </p>
            <dl>
              <dt>{vi ? 'Bấm đúp cổng' : 'Double-click a port'}</dt>
              <dd>
                {vi
                  ? 'Rút dây và cầm trên tay, rồi bấm cổng khác để cắm. Cổng trống thì kéo dây mới. Esc: cắm lại chỗ cũ'
                  : 'Pull the plug and hold it, then click another port. A free port starts a new cable. Esc puts it back'}
              </dd>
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
          {rack && (
            <>
              <button type="button" aria-label={vi ? 'Lên 1U' : 'Up 1U'} data-testid="group-up" onClick={() => nudge(selectedIds, 1)}>
                ↑
              </button>
              <button type="button" aria-label={vi ? 'Xuống 1U' : 'Down 1U'} data-testid="group-down" onClick={() => nudge(selectedIds, -1)}>
                ↓
              </button>
            </>
          )}
          <button type="button" data-testid="group-power" onClick={() => setPower(selectedIds, !picked.some((d) => d.powerSwitchOn))}>
            {picked.some((d) => d.powerSwitchOn) ? (vi ? 'Tắt nguồn' : 'Power off') : vi ? 'Bật nguồn' : 'Power on'}
          </button>
          <button type="button" data-testid="group-lock" onClick={() => setLock(selectedIds, !picked.some((d) => d.placement?.locked))}>
            {picked.some((d) => d.placement?.locked) ? (vi ? 'Mở khóa' : 'Unlock') : vi ? 'Khóa' : 'Lock'}
          </button>
          {rack && (
            <button type="button" onClick={() => unmount(selectedIds)}>
              {vi ? 'Tháo' : 'Unmount'}
            </button>
          )}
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

      <div className={`r2d-stage${drag || cableTool.held ? ' plugging' : ''}${rack ? '' : ' no-rack'}`} ref={stage}>
        <section className="r2d-scroll" ref={scroller} aria-label={rack && !all ? `${rack.label} elevation` : 'Rack elevation'}>
          {rack && (
            <div className={`r2d-cabinets${all ? ' many' : ''}`} style={scale < 1 ? { zoom: scale } : undefined}>
              {all && <div className="r2d-tray" aria-hidden="true" />}
              {cabinets.map(({ rack: r, used, rows }) => (
                <div key={r.id} data-rack={r.id} className={`r2d-cabinet${all && r.id === rack.id ? ' current' : ''}`}>
                  <div className="r2d-cabinet-head">
                    <span className="r2d-cabinet-id">
                      <strong>
                        {all ? (
                          <button type="button" className="r2d-cabinet-name" onClick={() => selectRack(r.id)}>
                            {r.label}
                          </button>
                        ) : (
                          r.label
                        )}
                      </strong>
                      <span>
                        {used} / {r.units}U
                      </span>
                    </span>
                    <span className="r2d-plate" aria-hidden="true">
                      <BrandMark size={62} />
                      <BrandName />
                    </span>
                    {!all && legendRow}
                    <button
                      type="button"
                      className="r2d-more"
                      data-testid={`rack2d-rack-menu-${r.id}`}
                      aria-haspopup="menu"
                      aria-label={vi ? `Thao tác với tủ ${r.label}` : `Actions for rack ${r.label}`}
                      onClick={(e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        setMenu({ rackId: r.id, x: box.left, y: box.bottom + 4 });
                      }}
                    >
                      ⋯
                    </button>
                  </div>
                  <div className="r2d-slots" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && aim()}>
                    {rows.map((row) => {
                      if ('gap' in row)
                        return (
                          <button
                            key={`gap-${row.to}`}
                            type="button"
                            className="r2d-gap"
                            data-testid={mine(r.id, `gap-${row.to}`)}
                            onClick={() => setOpenGaps(new Set([...openGaps, `${r.id}:${row.to + 1}`]))}
                            onDragOver={(e) => hardwareOver(e) && setOpenGaps(new Set([...openGaps, `${r.id}:${row.to + 1}`]))}
                          >
                            U{row.to} – U{row.from} · {vi ? `${row.to - row.from + 1}U trống` : `${row.to - row.from + 1}U free`}
                          </button>
                        );
                      const d = row.device;
                      const state = dropState(r.id, row);
                      return (
                        <div
                          key={d?.id ?? row.u}
                          data-drop={state}
                          onDragOver={(e) => hardwareOver(e) && aim({ rackId: r.id, u: row.u, face })}
                          onDrop={(e) => {
                            aim();
                            dropHardware(e, { rackId: r.id, startU: row.u, mountFace: face });
                          }}
                          className={`r2d-row${d ? ' occupied' : ' empty'}${d && selectedIds.includes(d.id) ? ' selected' : ''}${row.reserved ? ' reserved' : ''}`}
                          data-testid={mine(r.id, `u-${row.u}`)}
                        >
                          <span className="r2d-u-num">{d && d.heightU > 1 ? `${row.u}–${d.placement!.startU}` : row.u}</span>
                          <span className="r2d-duct" />
                          {d ? (
                            <div data-chassis={d.id} className={`r2d-chassis${d.powered ? '' : ' power-off'}`}>
                              <div className="r2d-chassis-meta">
                                {nameButton(d, d.placement!.mountFace === face ? `${d.heightU}U` : vi ? 'nhìn từ phía sau thiết bị' : 'seen from behind')}
                                {buttons(d)}
                              </div>
                              {d.ports.some((p) => p.face === face) &&
                                portStrip(
                                  d,
                                  d.ports.filter((p) => p.face === face),
                                )}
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
                                    onClick={() => dispatch({ type: 'device.place', deviceId: selected.id, rackId: r.id, startU: row.u, mountFace: face })}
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
              ))}
            </div>
          )}
        </section>

        <section
          className={`r2d-bench${benchDrop ? ' over' : ''}`}
          ref={bench}
          aria-label={vi ? 'Bàn máy' : 'Desk'}
          onDragOver={(e) => hardwareOver(e) && setBenchDrop(true)}
          onDragLeave={() => setBenchDrop(false)}
          onDrop={(e) => {
            setBenchDrop(false);
            dropHardware(e);
          }}
        >
          <h3 className={loose.length ? undefined : 'flat'}>
            {vi ? 'Bàn máy' : 'Desk'} ({loose.length})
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
          {!loose.length && <p>{vi ? 'Kéo thiết bị vào đây.' : 'Drag devices here.'}</p>}
        </section>

        <RackCables
          stage={stage}
          scroller={scroller}
          bench={bench}
          cables={projection.cables}
          looks={looks}
          related={related}
          selectedId={selectedCableId}
          lifted={drag?.moving?.cableId ?? cableTool.moving?.cableId}
          scale={scale}
          layoutKey={`${all ? projection.racks.length : rack?.id}|${face}|${showAll}|${openGaps.size}|${projection.revision}|${picked.length > 1}`}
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
              {(modulesFor(zoomed).length > 0 || Boolean(zoomed.modules?.length)) && (
                <button
                  type="button"
                  className="r2d-add-ports"
                  data-testid="zoom-add-ports"
                  onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    setMenu({ deviceId: zoomed.id, ask: 'module', x: box.left, y: box.bottom + 4 });
                  }}
                >
                  + {vi ? 'Lắp thêm cổng' : 'Add ports'}
                </button>
              )}
              <button type="button" aria-label={vi ? 'Đóng' : 'Close'} onClick={() => setPortZoom(undefined)}>
                <Glyph name="close" />
              </button>
            </header>
            <div>{zoomed.ports.map((p) => portButton(zoomed, p, { big: true }))}</div>
          </section>
        )}
        <Hint land={ghostText} blocked={Boolean(ghost?.error)} />
      </div>
      {menu && <RackMenu key={`${menu.x},${menu.y}`} target={menu} onClose={closeMenu} />}
    </div>
  );
});

/** What letting go would do: of the device in the hand, or of the cable. */
function Hint({ land, blocked }: { land?: string; blocked: boolean }) {
  const over = usePlugTip((s) => s.tip?.over);
  const text = land ?? over?.text;
  if (!text) return null;
  return (
    <div className={`r2d-hint${blocked || over?.ok === false ? ' no' : ''}`} role="status" data-testid="rack2d-hint">
      {text}
    </div>
  );
}
