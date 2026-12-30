import { CableBar, CablePicker, useRackCandidates } from './CablePicker';
import { HeldBar, HeldCable } from './HeldCable';
import { hardwareDrag, standDrag } from './hardwareDrop';
import { FitHint, PortShelf } from './PortShelf';
import { portTarget } from './portDrop';
import {CallOverlay} from '../devices/phone/CallOverlay';
import { DeviceIcon, type IconKind } from '../../components/DeviceIcon';
import { Glyph } from '../../components/Glyph';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LABS } from '@ccna-sim/engine';
import { DEVICE_PROFILES } from '@ccna-sim/device-catalog';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { exportRoom } from '../../state/exportWork';
import type { SerialLine } from '../devices/pc/Putty';
import { DeviceConfigModal, DeviceConfigView, warmDeviceWindows } from '../../components/DeviceWindow';
import { DEFAULT_ROOM, isRoom, roomName, useStudio, wantedRoom } from '../../state/studio';
import { GuideDialog } from '../guide/GuideDialog';
import { AskNori } from '../nori/AskNori';
import { roomScene } from '../nori/scenes';
import { useNori, useNoriContext } from '../nori/store';
import { t, useUiPrefs } from '../../i18n/locale';
import { CORE_50_SET, getLabVi } from '../academy/ccnaLabsVi';
import { Rack2DElevation } from './Rack2DElevation';
import { StudioLogical2DCanvas } from './StudioLogical2DCanvas';
import { StudioInspector } from './StudioInspector';
import { RackGeneratorModal } from './RackGeneratorModal';
import { addRack, addStand, connect, createOnStand, lookIn, removeRacks, standName, unplugSelection } from './actions';
import { useHand } from './room3d/state';
import { BENCH, POLE, RACK_ONLY, benchLayout } from '@ccna-sim/lab-domain';
import { DockHandle } from './DockHandle';
import { explain } from './messages';

import { CodeLoad } from '../../components/PageLoad';
import { lazyPage } from '../../services/pageLoad';
const room3d = () => import('./Rack3DCanvas');
const Rack3DCanvas = lazyPage(room3d);

export function DataCenterStudio() {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const {
    runtime,
    projection,
    viewMode,
    selectedDeviceId,
    cableTool,
    lastError,
    statusNotice,
    gradeReport,
    gradingBusy,
    saveStatus,
    inspectorOpen,
    terminalOpen,
    dockTab,
    guiConfigDeviceId, guiDesktop, guiApp,
    setViewMode,
    selectDevice,
    openGuiConfig,
    setInspectorOpen,
    setTerminalOpen,
    openDock,
    startCableTool,
    startMove,
    stopCableTool,
    clearError,
    dispatch,
    touchFromExternalCli,
    redraw,
    gradeNow,
    saveDraftNow,
    openRoom,
    roomId,
    opening,
    exportSnapshotJson,
    importSnapshotJson,
  } = useStudio();

  const candidates = useRackCandidates();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogPinned, setCatalogPinned] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const hasRacks = projection.racks.length > 0;
  /** Where new gear goes in 3D: in a rack, or on one of the desks. */
  const [into, setInto] = useState<string>();
  const { auto, desks, posts } = benchLayout(runtime.currentPhysical);
  const target = desks.find((d) => d.id === into) ?? (into || (!hasRacks && desks.length > 1) ? desks[0] : undefined);
  const toDesk = Boolean(into);
  // The desk or the pole that was picked last is where the next things go.
  const pickedStand = useHand((s) => s.stand);
  const [lastPole, setLastPole] = useState<string>();
  useEffect(() => {
    if (pickedStand && desks.some((d) => d.id === pickedStand)) setInto(pickedStand);
    if (pickedStand && posts.some((p) => p.id === pickedStand)) setLastPole(pickedStand);
    // Only when another one is picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedStand]);
  const openCatalog = useCallback(() => {
    setCatalogQuery('');
    setCatalogOpen(true);
  }, []);
  const [dragging, setDragging] = useState(false);
  const [rackGenOpen, setRackGenOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [portList, setPortList] = useState(false);
  const [repeatCable, setRepeatCable] = useState(false);
  const [dockHeight, setDockHeight] = useState<number>();
  const importInputRef = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLDivElement>(null);

  /** The list of ports is another way to cable in 3D, for the keyboard or a small screen. */
  const picking = viewMode === 'rack-3d' && cableTool.active && !cableTool.held;
  const listed = picking && portList;
  useEffect(() => {
    if (!cableTool.active) setPortList(false);
  }, [cableTool.active]);

  // The tools stand in the site header, next to the logo: one bar for everything.
  const [slot, setSlot] = useState<Element | null>(null);
  useLayoutEffect(() => setSlot(document.querySelector('[data-bar-slot]')), []);

  /** Something came out of the catalog: it has done its job, unless it is pinned. */
  const placed = () => !catalogPinned && setCatalogOpen(false);

  useEffect(() => {
    if (!moreOpen && !helpOpen) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!more.current?.contains(at)) setMoreOpen(false);
      if (!at.closest('.dc-help, .dc-rail')) setHelpOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [moreOpen, helpOpen]);

  // What was done is said for a moment; what went wrong stays until it is read.
  useEffect(() => {
    if (!statusNotice || cableTool.active) return;
    const timer = window.setTimeout(() => useStudio.setState((now) => (now.statusNotice === statusNotice ? { statusNotice: undefined } : {})), 7000);
    return () => window.clearTimeout(timer);
  }, [statusNotice, cableTool.active]);

  // What the address names, now and whenever it changes. A room that is still open is not built again.
  useEffect(() => {
    // Its code comes in while the network is being put together.
    if (useStudio.getState().viewMode === 'rack-3d') void room3d().catch(() => {});
    const follow = () => {
      if (!/^#\/datacenter\b/.test(window.location.hash)) return;
      const { roomId: open, opening: next } = useStudio.getState();
      const named = /[?&]lab=/.test(window.location.hash);
      const id = named || !open ? wantedRoom() : open;
      if (id !== (next ?? open)) void openRoom(id).then((found) => (found || useStudio.getState().roomId ? found : openRoom(DEFAULT_ROOM)));
    };
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [openRoom]);
  /** Another room, with its name in the address, so that it is there again after a reload. */
  const goTo = (id: string) => {
    window.history.replaceState(window.history.state, '', `#/datacenter?lab=${id}`);
    void openRoom(id);
  };
  const ready = roomId !== undefined && !opening;
  useEffect(() => (ready ? warmDeviceWindows() : undefined), [ready]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        !target ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        Boolean(target.closest('.xterm'));
      if (inInput) return;

      if (e.key === 'Escape') {
        if (moreOpen || helpOpen) {
          setMoreOpen(false);
          setHelpOpen(false);
        } else if (cableTool.active) stopCableTool();
        else if (catalogOpen) setCatalogOpen(false);
      } else if (e.key === 'Delete' && !e.defaultPrevented && !target.closest('.react-flow, dialog')) {
        if (unplugSelection()) e.preventDefault();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: 'history.undo' });
      } else if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        dispatch({ type: 'history.redo' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cableTool.active, moreOpen, helpOpen, catalogOpen, stopCableTool, dispatch]);

  const cliDevices = projection.devices.filter((d) => d.engineKind !== undefined);
  const activeCliDevice = cliDevices.find((d) => d.id === selectedDeviceId) ?? cliDevices[0];
  const activeEngineDevice = activeCliDevice ? runtime.engineAdapter.getEngineDevice(activeCliDevice.id) : undefined;
  const activeShell = activeCliDevice ? runtime.engineAdapter.shellFor(activeCliDevice.id, 'console') : undefined;

  useNoriContext(roomScene(() => activeCliDevice && { name: activeCliDevice.hostname, shell: activeShell }));

  const guiProjected = guiConfigDeviceId ? projection.devices.find((d) => d.id === guiConfigDeviceId) : undefined;
  const guiEngineDevice = guiConfigDeviceId ? runtime.engineAdapter.getEngineDevice(guiConfigDeviceId) : undefined;
  const guiShell = guiConfigDeviceId ? runtime.engineAdapter.shellFor(guiConfigDeviceId, 'console') : undefined;

  // The computer on screen reaches another device's console only over the cable in its serial port.
  const comPort = guiProjected && ['pc', 'laptop'].includes(guiProjected.category) ? guiProjected.ports.find((p) => p.role === 'console') : undefined;
  const wired = comPort && projection.devices.find((d) => d.id === guiProjected?.consolePeerId);
  const wiredDevice = wired && runtime.engineAdapter.getEngineDevice(wired.id);
  const wiredShell = wired && runtime.engineAdapter.shellFor(wired.id, 'console');
  const serial: SerialLine | undefined = guiProjected && comPort && {
    port: comPort.label,
    peer: wired && wiredDevice && wiredShell && { hostname: wired.hostname, powered: wired.powered, device: wiredDevice, shell: wiredShell },
    free: projection.devices.flatMap((d) =>
      !['pc', 'laptop'].includes(d.category) && d.ports.some((p) => p.role === 'console' && !p.cabled) ? [{ id: d.id, hostname: d.hostname }] : [],
    ),
    plug: (id) => {
      const con = projection.devices.find((d) => d.id === id)?.ports.find((p) => p.role === 'console' && !p.cabled);
      if (con) connect({ deviceId: guiProjected.id, portId: comPort.id }, { deviceId: id, portId: con.id });
    },
    onCommand: touchFromExternalCli,
    onProgress: redraw,
  };

  const filteredCatalog = DEVICE_PROFILES.filter((p) => {
    if (!hasRacks && RACK_ONLY.includes(p.category)) return false;
    const q = catalogQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.displayName.toLowerCase().includes(q) ||
      p.displayNameVi.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
  });

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    importSnapshotJson(text);
  };

  const consoleBlocked =
    projection.requireConsoleCable &&
    activeCliDevice &&
    activeCliDevice.category !== 'pc' &&
    activeCliDevice.category !== 'laptop' &&
    activeCliDevice.category !== 'camera' &&
    activeCliDevice.category !== 'printer' &&
    activeCliDevice.category !== 'voip' &&
    !activeCliDevice.consoleConnected;

  /** Runs a command of the ⋯ menu and closes it. */
  const run = (act: () => void) => () => {
    setMoreOpen(false);
    act();
  };
  const views = [
    ['logical-2d', 'view-tab-2d', 'viewLogical2d'],
    ['rack-3d', 'view-tab-3d', 'viewRack3d'],
    ['rack-2d', 'view-tab-rack2d', 'viewRack2d'],
  ] as const;

  const toolbar = (
    <div className="dc-toolbar" role="toolbar" aria-label={isVi ? 'Công cụ phòng máy' : 'Studio tools'}>
      <div className="segmented-control" role="tablist" aria-label={isVi ? 'Cách xem' : 'View'}>
        {views.map(([mode, testId, label]) => (
          <button key={mode} type="button" role="tab" data-testid={testId} aria-selected={viewMode === mode} className={viewMode === mode ? 'active' : ''} onClick={() => setViewMode(mode)}>
            {t(locale, label)}
          </button>
        ))}
      </div>
      {(['undo', 'redo'] as const).map((k) => {
        const depth = k === 'undo' ? projection.undoDepth : projection.redoDepth;
        const label = `${t(locale, k)} (${depth}) · Ctrl+${k === 'undo' ? 'Z' : 'Y'}`;
        return (
          <button key={k} type="button" className="btn-icon" data-testid={`studio-${k}`} title={label} aria-label={label} disabled={!depth} onClick={() => dispatch({ type: `history.${k}` })}>
            {k === 'undo' ? '↶' : '↷'}
          </button>
        );
      })}
      <button
        type="button"
        data-testid="grade-rack-lab-btn"
        className="btn-primary"
        disabled={gradingBusy}
        onClick={() => {
          openDock('objectives');
          void gradeNow(false);
        }}
      >
        <Glyph name="target" size={18} />
        <span>{gradingBusy ? '…' : t(locale, 'checkObjectives')}</span>
      </button>

      <AskNori testId="dc-ask-nori" />
      <div className="dc-more-wrap" ref={more}>
        <button
          type="button"
          className="btn-icon"
          data-testid="dc-more-btn"
          aria-haspopup="true"
          aria-expanded={moreOpen}
          aria-label={isVi ? 'Thêm công cụ' : 'More tools'}
          title={isVi ? 'Thêm công cụ' : 'More tools'}
          onClick={() => setMoreOpen(!moreOpen)}
        >
          <Glyph name="more" size={20} />
        </button>
        {moreOpen && (
          <div className="dc-more-popover" role="group" aria-label={isVi ? 'Thêm công cụ' : 'More tools'}>
            {/* A phone has no room for it in the bar. */}
            <button type="button" className="dc-nori-item" data-testid="dc-nori-item" onClick={run(() => useNori.getState().show(true))}>
              <img src="./nori.svg" width="20" height="20" alt="" /> {isVi ? 'Hỏi Nori' : 'Ask Nori'}
            </button>
            <label className="dc-more-lab">
              {isVi ? 'Mở bài mẫu' : 'Open a sample lab'}
              <select
                id="dc-lab-preset-select"
                data-testid="dc-lab-preset-select"
                value={roomId ?? DEFAULT_ROOM}
                onChange={(e) => {
                  const v = e.target.value;
                  setMoreOpen(false);
                  goTo(v);
                }}
              >
                {(['hall', 'rack-42u'] as const).map((id) => (
                  <option key={id} value={id}>
                    {roomName(id, isVi)}
                  </option>
                ))}
                <optgroup label={isVi ? '50 Bài Lab CCNA' : 'Core 50 CCNA Labs'}>
                  {LABS.filter((l) => CORE_50_SET.has(l.id)).map((l) => (
                    <option key={l.id} value={l.id}>
                      [{l.domain}] {isVi ? (getLabVi(l.id)?.titleVi ?? l.title) : l.title}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <button type="button" data-testid="dc-guide" onClick={run(() => setGuide(true))}>
              {isVi ? 'Hướng dẫn' : 'Guide'}
            </button>
            <button type="button" data-testid="open-rack-generator" onClick={run(() => setRackGenOpen(true))}>
              {t(locale, 'rackGenerator')}
            </button>
            {hasRacks && (
              <button type="button" data-testid="dc-no-racks" onClick={run(() => removeRacks())}>
                {isVi ? 'Dùng bàn, bỏ tủ rack' : 'Use a desk, no racks'}
              </button>
            )}
            <button type="button" onClick={run(() => dispatch({ type: 'layout.autoArrange', seed: 42, respectLocked: true }))}>
              {t(locale, 'autoArrange')}
            </button>
            <button type="button" onClick={run(() => dispatch({ type: 'sim.converge', maxRounds: 8 }))}>
              {t(locale, 'converge')}
            </button>
            <hr />
            <button type="button" onClick={() => void saveDraftNow()}>
              {saveStatus === 'saving' ? t(locale, 'saving') : t(locale, 'saveNow')}
              <span className={`pill-meta save-${saveStatus}`}>
                {saveStatus === 'saved' ? t(locale, 'saved') : saveStatus === 'saving' ? t(locale, 'saving') : t(locale, 'unsaved')}
              </span>
            </button>
            <button type="button" onClick={run(exportRoom)}>
              {t(locale, 'exportJson')}
            </button>
            <button type="button" onClick={run(() => importInputRef.current?.click())}>
              {t(locale, 'importJson')}
            </button>
            <button
              type="button"
              onClick={run(() => {
                if (!roomId) return;
                const name = isRoom(roomId) ? roomName(roomId, isVi) : `Lab ${roomId}`;
                if (window.confirm(isVi ? `Đặt lại "${name}" như mới? Cấu hình và dây trong phòng này sẽ mất.` : `Reset "${name}"? Its configuration and cables will be lost.`)) void openRoom(roomId, { fresh: true });
              })}
            >
              {isVi ? 'Đặt lại từ đầu' : 'Reset'}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const railButton = (icon: Parameters<typeof Glyph>[0]['name'], testId: string, label: string, on: boolean, act: () => void) => (
    <button type="button" data-testid={testId} aria-label={label} title={label} aria-pressed={on} className={on ? 'active' : ''} onClick={act}>
      <Glyph name={icon} size={20} />
    </button>
  );

  return (
    <div className="dc-studio" data-testid="datacenter-studio" data-view={viewMode}>
      <h1 className="sr-only">{isVi ? 'Data Center 3D: tủ rack, bàn máy tính và cáp console' : '3D data center: racks, a PC desk and console cables'}</h1>
      {slot ? createPortal(toolbar, slot) : toolbar}
      {guide && <GuideDialog id="datacenter" onClose={() => setGuide(false)} />}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        className="sr-only"
        tabIndex={-1}
        aria-label="Import Lab Snapshot JSON"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = '';
        }}
      />

      <div className="dc-workspace">
        {!guiEngineDevice&&<CallOverlay topology={runtime.engineAdapter.topology} change={touchFromExternalCli}/>}
        <div className="dc-rail" role="toolbar" aria-label={isVi ? 'Dụng cụ' : 'Tools'}>
          {railButton('plus', 'rail-devices', isVi ? 'Thêm thiết bị' : 'Add devices', catalogOpen, () => setCatalogOpen(!catalogOpen))}
          {cableTool.active
            ? railButton('cable', 'cable-tool-cancel', t(locale, 'cancelCable'), true, stopCableTool)
            : railButton('cable', 'cable-tool-start', isVi ? 'Đấu cáp' : 'Run a cable', false, () => {
                placed();
                startCableTool('auto', repeatCable);
              })}
          <span aria-hidden="true" />
          {railButton('cli', 'rail-cli', isVi ? 'Bảng CLI' : 'CLI panel', terminalOpen && dockTab !== 'objectives', () => (terminalOpen && dockTab !== 'objectives' ? setTerminalOpen(false) : openDock('terminal')))}
          {railButton('target', 'rail-objectives', t(locale, 'objectives'), terminalOpen && dockTab === 'objectives', () => (terminalOpen && dockTab === 'objectives' ? setTerminalOpen(false) : openDock('objectives')))}
          {railButton('sliders', 'rail-details', isVi ? 'Chi tiết' : 'Details', inspectorOpen, () => setInspectorOpen(!inspectorOpen))}
          {railButton('help', 'rail-help', isVi ? 'Cách dùng' : 'How to use', helpOpen, () => setHelpOpen(!helpOpen))}
        </div>
        {helpOpen && (
          <div className="dc-help" role="note" data-testid="dc-help">
            <dl>
              {(isVi
                ? [
                    ['Kéo', 'di chuyển góc nhìn'],
                    ['Lăn chuột', 'phóng to, thu nhỏ'],
                    ['Bấm bàn hoặc cột', 'chọn, rồi kéo đi'],
                    ['Bấm đúp thiết bị', 'lại sát các cổng'],
                    ['Esc', 'lùi ra một bước'],
                    ['Bấm đúp cổng', 'cầm đầu dây'],
                    ['Chuột phải', 'mọi thao tác'],
                    ['Del', 'rút cáp đang chọn'],
                  ]
                : [
                    ['Drag', 'move the view'],
                    ['Scroll', 'zoom in and out'],
                    ['Click a desk or pole', 'pick it, then drag it'],
                    ['Double-click a device', 'go close to its ports'],
                    ['Esc', 'step back'],
                    ['Double-click a port', 'take the plug in hand'],
                    ['Right-click', 'everything else'],
                    ['Del', 'unplug the picked cable'],
                  ]
              ).map(([key, what]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {catalogOpen && (
          <aside className={`dc-catalog${catalogPinned ? ' pinned' : ''}${dragging ? ' dragging' : ''}`} aria-label={isVi ? 'Danh mục thiết bị' : 'Hardware catalog'}>
            <div className="dc-catalog-head">
              <label htmlFor="catalog-search" className="sr-only">
                {isVi ? 'Tìm thiết bị' : 'Search hardware catalog'}
              </label>
              <input
                id="catalog-search"
                type="search"
                placeholder={isVi ? 'Tìm thiết bị…' : 'Search devices…'}
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
              />
              <button
                type="button"
                className={`btn-icon${catalogPinned ? ' active' : ''}`}
                data-testid="catalog-pin"
                aria-pressed={catalogPinned}
                aria-label={isVi ? 'Ghim danh mục' : 'Pin the catalog'}
                title={isVi ? 'Ghim để thêm nhiều thiết bị' : 'Pin to add several devices'}
                onClick={() => setCatalogPinned(!catalogPinned)}
              >
                <Glyph name="pin" size={16} />
              </button>
            </div>
            {viewMode === 'rack-3d' && (hasRacks || desks.length > 1) && (
              desks.length + Number(hasRacks) > 3 ? (
                <select className="dc-catalog-to" data-testid="catalog-to" aria-label={isVi ? 'Đặt thiết bị vào' : 'Put devices in'} value={toDesk || !hasRacks ? target?.id : ''} onChange={(e) => setInto(e.target.value || undefined)}>
                  {hasRacks && <option value="">{isVi ? 'Vào tủ' : 'In a rack'}</option>}
                  {desks.map((d) => (
                    <option key={d.id} value={d.id}>{standName(runtime.currentPhysical, d.id, isVi)}</option>
                  ))}
                </select>
              ) : (
              <div className="segmented-control dc-catalog-to" role="group" aria-label={isVi ? 'Đặt thiết bị vào' : 'Put devices in'}>
                {[
                  ...(hasRacks ? [{ id: undefined, testId: 'catalog-to-rack', name: isVi ? 'Vào tủ' : 'In a rack', on: !toDesk }] : []),
                  // The first desk is there as soon as something is put on it.
                  ...(desks.length > 1
                    ? desks.map((d) => ({ id: d.id, testId: `catalog-to-${d.id}`, name: standName(runtime.currentPhysical, d.id, isVi), on: (toDesk || !hasRacks) && target?.id === d.id }))
                    : [{ id: desks[0]?.id ?? 'desk-1', testId: 'catalog-to-desk', name: isVi ? 'Lên bàn' : 'On the desk', on: toDesk }]),
                ].map((o) => (
                  <button key={o.testId} type="button" data-testid={o.testId} aria-pressed={o.on} className={o.on ? 'active' : ''} onClick={() => setInto(o.id)}>
                    {o.name}
                  </button>
                ))}
              </div>
              )
            )}
            {!catalogQuery && (
              <PortShelf
                onDragging={(on) => {
                  if (!on) setDragging(false);
                  else if (!catalogPinned) window.setTimeout(() => setDragging(true));
                }}
                onDone={placed}
              />
            )}
            <div className="dc-catalog-list">
              {!catalogQuery && (
                <button
                  type="button"
                  className="dc-catalog-item"
                  data-testid="r3d-add-rack"
                  onClick={() => {
                    if (addRack()) placed();
                  }}
                >
                  <span className="device-icon dc-rack-icon">
                    <Glyph name="rack" size={26} />
                  </span>
                  <span className="dc-cat-text">
                    <strong>{isVi ? 'Tủ rack' : 'Rack'}</strong>
                    <small>42U</small>
                  </span>
                </button>
              )}
              {!catalogQuery && viewMode === 'rack-3d' &&
                ([['desk', isVi ? 'Bàn' : 'Desk', isVi ? 'Kê thiết bị' : 'For devices', 'desktop'], ['pole', isVi ? 'Cột camera' : 'Camera pole', isVi ? 'Tối đa 3 camera' : 'Up to 3 cameras', 'camera']] as const).map(([kind, name, note, icon]) => (
                  <button
                    key={kind}
                    type="button"
                    draggable
                    className="dc-catalog-item"
                    data-testid={`r3d-add-${kind}`}
                    onDragStart={(e) => {
                      standDrag(e, kind);
                      if (!catalogPinned) window.setTimeout(() => setDragging(true));
                    }}
                    onDragEnd={(e) => {
                      setDragging(false);
                      if (e.dataTransfer.dropEffect !== 'none') placed();
                    }}
                    onClick={() => {
                      const id = addStand(kind);
                      if (!id) return;
                      placed();
                      selectDevice(undefined);
                      useHand.setState({ stand: id });
                    }}
                  >
                    <span className="device-icon dc-rack-icon">
                      <Glyph name={icon} size={26} />
                    </span>
                    <span className="dc-cat-text">
                      <strong>{name}</strong>
                      <small>{note}</small>
                    </span>
                  </button>
                ))}
              {filteredCatalog.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    hardwareDrag(e, profile.id);
                    // The catalog stands aside once the drag is on its way, so the rack behind it can be reached.
                    if (!catalogPinned) window.setTimeout(() => setDragging(true));
                  }}
                  onDragEnd={(e) => {
                    setDragging(false);
                    if (e.dataTransfer.dropEffect !== 'none') placed();
                  }}
                  className="dc-catalog-item"
                  title={isVi ? profile.displayNameVi : profile.displayName}
                  data-testid={`catalog-add-${profile.id}`}
                  onClick={() => {
                    const id = `${profile.category.slice(0, 3)}-${Date.now().toString(36).slice(-4)}`;
                    const pole = profile.category === 'camera' ? posts.find((p) => p.id === lastPole && p.items.length < POLE.perPole) : undefined;
                    const desk = viewMode === 'rack-3d' && (toDesk || !hasRacks) && !auto && profile.category !== 'camera' && target && target.items.length < target.columns * BENCH.tiers ? target : undefined;
                    const to = pole ?? desk;
                    const commands = createOnStand({ type: 'device.create', deviceId: id, profileId: profile.id }, to && { standId: to.id });
                    if (!dispatch(commands.length > 1 ? { type: 'batch', commands } : commands[0]!).ok) return;
                    lookIn(id);
                    placed();
                    // In 3D the next click says which rack and unit it goes into.
                    if (viewMode === 'rack-3d' && hasRacks && !toDesk && profile.rackMountable) startMove(id);
                    selectDevice(id);
                  }}
                >
                  <DeviceIcon kind={profile.icon ? (profile.icon as IconKind) : profile.id === 'generic-core-switch-24' ? 'l3switch' : profile.id === 'generic-network-scanner' ? 'scanner' : profile.category} size={32} />
                  <span className="dc-cat-text">
                    <strong>{(isVi ? profile.displayNameVi : profile.displayName).replace(/\s*\(.*\)$/, '').replace(/\s+\d+U$/, '')}</strong>
                    <small>
                      {profile.rackMountable ? `${profile.heightU}U` : isVi ? 'Để bàn' : 'Desktop'} ·{' '}
                      {profile.ports.filter((p) => p.supported && p.role === 'network').length || profile.ports.filter((p) => p.supported).length} {isVi ? 'cổng' : 'ports'}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </aside>
        )}

        <section className="dc-canvas-area" aria-label={isVi ? 'Phòng máy' : 'Simulation canvas'} {...portTarget}>
          <FitHint />
          {!ready && (
            <div className="r3d-loading" aria-busy="true" data-testid="dc-opening">
              <CodeLoad label={['Đang dựng phòng máy…', 'Setting up the room…']} />
            </div>
          )}
          {ready && viewMode === 'logical-2d' && <StudioLogical2DCanvas media={cableTool.active ? cableTool.media : 'auto'} />}
          {ready && viewMode === 'rack-2d' && <Rack2DElevation openPorts={candidates} />}
          {ready && viewMode === 'rack-3d' && (
            <ErrorBoundary area={['Phòng máy 3D', 'The 3D room']} onExport={exportRoom} instead={{ label: ['Xem tủ 2D', 'Open the 2D rack'], run: () => setViewMode('rack-2d') }}>
            <Suspense
              fallback={
                <div className="r3d-loading" aria-busy="true">
                  <CodeLoad label={['Đang tải phòng máy 3D…', 'Loading the 3D room…']} />
                </div>
              }
            >
              <Rack3DCanvas compatiblePortKeys={candidates} onCatalog={openCatalog} />
            </Suspense>
            </ErrorBoundary>
          )}

          {ready && !hasRacks && !projection.devices.length && !catalogOpen && viewMode !== 'logical-2d' && (
            <div className="dc-empty-room">
              <button type="button" className="btn-primary" data-testid="empty-add-device" onClick={() => setCatalogOpen(true)}>
                {isVi ? 'Thêm thiết bị' : 'Add devices'}
              </button>
              <button type="button" onClick={() => addRack()}>
                {isVi ? 'Thêm tủ rack' : 'Add a rack'}
              </button>
            </div>
          )}

          {/* Everything the studio says floats over the picture, so nothing in it moves. */}
          <div className="dc-float">
            {lastError && !cableTool.held && (
              <div className="dc-alert dc-alert-error" role="alert" data-testid="studio-error-banner">
                <span>
                  <strong>[{lastError.code}]</strong> {explain(lastError, isVi)}
                </span>
                <button type="button" className="btn-xs" aria-label={isVi ? 'Đóng' : 'Dismiss error'} onClick={clearError}>
                  ✕
                </button>
              </div>
            )}
            {statusNotice && (!lastError || cableTool.held) && (!cableTool.active || cableTool.held || statusNotice.includes('↔')) && (
              <div className="dc-alert dc-alert-info" role="status" aria-live="polite" data-testid="studio-status-banner">
                <span>{statusNotice}</span>
                <button type="button" className="btn-xs" aria-label={isVi ? 'Đóng' : 'Dismiss notice'} onClick={clearError}>
                  ✕
                </button>
              </div>
            )}
            <CableBar
              vi={isVi}
              diagram={viewMode === 'logical-2d'}
              list={viewMode === 'rack-3d' ? { open: portList, toggle: () => setPortList(!portList) } : undefined}
              repeat={repeatCable}
              onRepeat={setRepeatCable}
            />
            <HeldBar />
          </div>
        </section>

        {listed ? <CablePicker vi={isVi} candidates={candidates} onClose={() => setPortList(false)} /> : inspectorOpen && <StudioInspector />}
      </div>

      {/* Closed until it is asked for, as high as it is dragged. */}
      {terminalOpen && <section
        className={`dc-dock open${dockTab === 'gui' ? ' gui-mode' : ''}`}
        aria-label={isVi ? 'Bảng CLI và mục tiêu' : 'Console and objectives'}
        style={dockHeight ? { height: dockHeight } : undefined}
      >
        <DockHandle vi={isVi} onResize={setDockHeight} />
        <div className="dc-dock-bar">
          <div className="dc-dock-tabs" role="tablist">
            {(
              [
                ['terminal', 'CLI'],
                ['gui', 'GUI'],
                ['capture', `${t(locale, 'capture')} (${projection.totalTraceCount})`],
                ['objectives', `${t(locale, 'objectives')}${gradeReport ? ` (${gradeReport.earnedPoints}/${gradeReport.maxPoints})` : ''}`],
              ] as const
            ).map(([tab, label]) => (
              <button key={tab} type="button" role="tab" data-testid={`dc-dock-tab-${tab}`} aria-selected={dockTab === tab} className={dockTab === tab ? 'active' : ''} onClick={() => openDock(tab)}>
                {label}
              </button>
            ))}
          </div>

          {(dockTab === 'terminal' || dockTab === 'gui') && (
            <div className="dc-cli-device-tabs" role="tablist" aria-label="Device Consoles">
              {cliDevices.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={activeCliDevice?.id === d.id}
                  className={activeCliDevice?.id === d.id ? 'active' : ''}
                  onClick={() => selectDevice(d.id)}
                >
                  <span className={`led-dot ${d.powered ? 'led-green' : 'led-off'}`} aria-hidden="true" />
                  {d.hostname}
                </button>
              ))}
            </div>
          )}

          <div className="dc-dock-right">
            {activeCliDevice && (
              <button
                type="button"
                className="btn-xs btn-primary"
                data-testid="dc-open-gui-btn"
                title={t(locale, 'guiConfig')}
                onClick={() => openGuiConfig(activeCliDevice.id)}
              >
                <Glyph name="expand" size={14}/> {activeCliDevice.hostname}
              </button>
            )}
            <button type="button" className="btn-xs" data-testid="dc-dock-close" aria-label={isVi ? 'Đóng bảng' : 'Close panel'} title={isVi ? 'Đóng bảng' : 'Close panel'} onClick={() => setTerminalOpen(false)}>
              <Glyph name="close" size={15} />
            </button>
          </div>
        </div>

          <div className="dc-dock-body">
            {dockTab === 'terminal' && !guiEngineDevice && (
              <div className="dc-terminal-wrap">
                {!activeCliDevice || !activeEngineDevice || !activeShell ? (
                  <p className="muted pad">{isVi ? 'Chọn thiết bị có CLI.' : 'Select a device with CLI.'}</p>
                ) : !activeCliDevice.powered ? (
                  <div className="dc-terminal-inner">
                    <div className="dc-terminal-blocked" role="alert">
                      <strong>{activeCliDevice.hostname} — POWER OFF</strong>
                      <p>{isVi ? 'Bật lại nguồn thiết bị hoặc ổ cắm PDU trong tab Nguồn.' : 'Restore device power switch or PDU outlet.'}</p>
                    </div>
                  </div>
                ) : consoleBlocked ? (
                  <div className="dc-terminal-inner">
                    <div className="dc-terminal-blocked" role="alert">
                      <strong>{activeCliDevice.hostname} — CONSOLE CABLE REQUIRED</strong>
                      <p>{isVi ? 'Cắm cáp console từ PC vào cổng CON của thiết bị, rồi mở PuTTY trên PC đó.' : 'Run a console cable from a PC to the CON port of this device, then open PuTTY on that PC.'}</p>
                    </div>
                  </div>
                ) : (
                  <div className="dc-terminal-inner">
                    <DeviceTerminal
                      key={`${runtime.sessionId}:${activeCliDevice.id}`}
                      device={activeEngineDevice}
                      shell={activeShell}
                      onCommand={touchFromExternalCli}
                      onProgress={redraw}
                    />
                  </div>
                )}
              </div>
            )}

            {dockTab === 'gui' && (
              !activeCliDevice || !activeEngineDevice ? (
                <p className="muted pad">{isVi ? 'Chọn thiết bị để cấu hình GUI.' : 'Select a device for GUI config.'}</p>
              ) : (
                <DeviceConfigView
                  key={`dc-gui-${runtime.sessionId}:${activeCliDevice.id}`}
                  device={activeEngineDevice}
                  shell={activeShell}
                  variant="panel"
                  onRename={(next) =>
                    dispatch({
                      type: 'device.rename',
                      deviceId: activeCliDevice.id,
                      hostname: next,
                    })
                  }
                  onChanged={touchFromExternalCli}
                />
              )
            )}

            {dockTab === 'capture' && (
              <div className="dc-capture-table-wrap">
                {projection.traces.length === 0 ? (
                  <p className="muted small">{isVi ? 'Chưa có gói tin nào.' : 'No frames captured yet.'}</p>
                ) : (
                  <table className="academy-table">
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col">Time</th>
                        <th scope="col">From</th>
                        <th scope="col">To</th>
                        <th scope="col">Proto</th>
                        <th scope="col">Info</th>
                      </tr>
                    </thead>
                    <tbody>
                      {projection.traces
                        .slice(-120)
                        .reverse()
                        .map((tr) => (
                          <tr key={tr.no}>
                            <td className="num">{tr.no}</td>
                            <td className="num">{tr.at}ms</td>
                            <td>{tr.from}</td>
                            <td>{tr.to}</td>
                            <td><span className="tag">{tr.protocol}</span></td>
                            <td>{tr.summary}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {dockTab === 'objectives' && (
              <div className="dc-objectives-wrap" data-testid="studio-objectives-panel">
                <div className="dc-obj-head">
                  <div>
                    <strong>{runtime.title}</strong>
                    {gradeReport && (
                      <span className={`score-badge ${gradeReport.passed ? 'pass' : 'fail'}`}>
                        {gradeReport.earnedPoints}/{gradeReport.maxPoints} pts ·{' '}
                        {gradeReport.passed ? 'PASS' : 'INCOMPLETE'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    disabled={gradingBusy}
                    onClick={() => void gradeNow(false)}
                  >
                    {t(locale, 'checkObjectives')}
                  </button>
                </div>

                {runtime.currentObjectives.length === 0 ? (
                  <p className="muted small">{isVi ? 'Phiên tự do.' : 'Freeform session.'}</p>
                ) : (
                  <ol className="dc-obj-list">
                    {runtime.currentObjectives.map((obj) => {
                      const res = gradeReport?.results.find((r) => r.objectiveId === obj.id);
                      const status = res?.status ?? 'pending';
                      return (
                        <li key={obj.id} className={`dc-obj-item status-${status}`}>
                          <span className="dc-obj-mark" aria-label={status}>
                            {status === 'pass' ? '✓' : status === 'fail' ? '✗' : '○'}
                          </span>
                          <div>
                            <strong>{isVi ? (obj.titleVi ?? obj.title ?? obj.id) : (obj.title ?? obj.id)}</strong>{' '}
                            <span className="muted small">({obj.points} pts)</span>
                            {res && <div className="small muted">{res.observed}</div>}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}
          </div>
      </section>}

      {guiProjected && guiEngineDevice && (
        <ErrorBoundary floating area={['Cửa sổ thiết bị', 'The device window']} resetKey={guiProjected.id} onExport={exportRoom}>
        <DeviceConfigModal
          key={guiProjected.id}
          startDesktop={guiDesktop}
          initialApp={guiApp}
          serial={serial}
          device={guiEngineDevice}
          shell={guiShell}
          powered={guiProjected.powered}
          onTogglePower={() =>
            dispatch({
              type: 'device.power',
              deviceId: guiProjected.id,
              on: !guiProjected.powerSwitchOn,
            })
          }
          onRename={(next) =>
            dispatch({
              type: 'device.rename',
              deviceId: guiProjected.id,
              hostname: next,
            })
          }
          onChanged={touchFromExternalCli}
          onClose={() => openGuiConfig(undefined)}
        />
        </ErrorBoundary>
      )}

      <HeldCable />
      <RackGeneratorModal open={rackGenOpen} onClose={() => setRackGenOpen(false)} />
    </div>
  );
}
