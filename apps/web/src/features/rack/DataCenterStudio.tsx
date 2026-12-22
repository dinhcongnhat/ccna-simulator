import {CablePicker, useRackCandidates} from './CablePicker';
import { HeldBar, HeldCable } from './HeldCable';
import {hardwareDrag} from './hardwareDrop';
import {CallOverlay} from '../devices/phone/CallOverlay';
import { DeviceIcon, type IconKind } from '../../components/DeviceIcon';
import { Glyph } from '../../components/Glyph';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { LABS } from '@ccna-sim/engine';
import type { CableMedia } from '@ccna-sim/contracts';
import { DEVICE_PROFILES } from '@ccna-sim/device-catalog';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { DeviceConfigModal } from '../../components/DeviceConfigModal';
import { DeviceConfigView } from '../../components/DeviceConfigView';
import { useStudio, type CableChoice } from '../../state/studio';
import { useAiGateway } from '../../state/aiGateway';
import { t, useUiPrefs } from '../../i18n/locale';
import { CORE_50_SET, getLabVi } from '../academy/ccnaLabsVi';
import { Rack2DElevation } from './Rack2DElevation';
import { StudioLogical2DCanvas } from './StudioLogical2DCanvas';
import { StudioInspector } from './StudioInspector';
import { RackGeneratorModal } from './RackGeneratorModal';
import { RackSplit } from './RackSplit';
import { unplugSelection } from './actions';
import { explain } from './messages';

const Rack3DCanvas = lazy(() => import('./Rack3DCanvas'));

type DockTab = 'terminal' | 'gui' | 'capture' | 'objectives';

const CABLE_MEDIA_OPTIONS: { value: CableMedia; labelVi: string; labelEn: string }[] = [
  { value: 'copper-straight', labelVi: 'RJ45 · Thẳng', labelEn: 'RJ45 · Straight' },
  { value: 'copper-crossover', labelVi: 'RJ45 · Chéo', labelEn: 'RJ45 · Crossover' },
  { value: 'console', labelVi: 'Console', labelEn: 'Console' },
  { value: 'power', labelVi: 'Dây nguồn', labelEn: 'Power' },
  { value: 'sfp-dac', labelVi: 'SFP · DAC', labelEn: 'SFP · DAC' },
  { value: 'fiber-sm', labelVi: 'Quang SM · LX', labelEn: 'Fiber SM · LX' },
  { value: 'fiber-mm', labelVi: 'Quang MM · SX', labelEn: 'Fiber MM · SX' },
];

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
    guiConfigDeviceId, guiDesktop,
    setViewMode,
    selectDevice,
    openGuiConfig,
    setInspectorOpen,
    setTerminalOpen,
    startCableTool,
    stopCableTool,
    clearError,
    dispatch,
    touchFromExternalCli,
    redraw,
    gradeNow,
    saveDraftNow,
    restoreSavedDraft,
    exportSnapshotJson,
    importSnapshotJson,
    loadVerticalSliceDemo,
    loadCcnaLabIn3D,
    activeCcnaLabId,
  } = useStudio();

  const guided = (viewMode === 'rack-3d' || viewMode === 'rack-split') && cableTool.active && !cableTool.held;
  const candidates = useRackCandidates();
  const [catalogOpen, setCatalogOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 1100 : true));
  const [catalogQuery, setCatalogQuery] = useState('');
  const [rackGenOpen, setRackGenOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>('terminal');
  const [selectedMedia, setSelectedMedia] = useState<CableChoice>('auto');
  const [repeatCable, setRepeatCable] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const syncResponsiveDrawers = () => {
      if (window.innerWidth <= 1024) {
        setInspectorOpen(false);
        setCatalogOpen(false);
      }
      if (window.innerWidth <= 640) {
        setTerminalOpen(false);
      }
    };
    syncResponsiveDrawers();
    window.addEventListener('resize', syncResponsiveDrawers);
    return () => window.removeEventListener('resize', syncResponsiveDrawers);
  }, [setInspectorOpen, setTerminalOpen]);

  const restoredOnce = useRef(false);
  useEffect(() => {
    if (restoredOnce.current) return;
    restoredOnce.current = true;
    const m = /[?&]lab=([\w-]+)/.exec(window.location.hash);
    if (m?.[1] && loadCcnaLabIn3D(m[1])) return;
    void restoreSavedDraft('datacenter-default');
  }, [restoreSavedDraft, loadCcnaLabIn3D]);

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
        if (moreOpen) setMoreOpen(false);
        else if (cableTool.active) stopCableTool();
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
  }, [cableTool.active, moreOpen, stopCableTool, dispatch]);

  const cliDevices = projection.devices.filter((d) => d.engineKind !== undefined);
  const activeCliDevice = cliDevices.find((d) => d.id === selectedDeviceId) ?? cliDevices[0];
  const activeEngineDevice = activeCliDevice ? runtime.engineAdapter.getEngineDevice(activeCliDevice.id) : undefined;
  const activeShell = activeCliDevice ? runtime.engineAdapter.shellFor(activeCliDevice.id, 'console') : undefined;

  const guiProjected = guiConfigDeviceId ? projection.devices.find((d) => d.id === guiConfigDeviceId) : undefined;
  const guiEngineDevice = guiConfigDeviceId ? runtime.engineAdapter.getEngineDevice(guiConfigDeviceId) : undefined;
  const guiShell = guiConfigDeviceId ? runtime.engineAdapter.shellFor(guiConfigDeviceId, 'console') : undefined;

  const filteredCatalog = DEVICE_PROFILES.filter((p) => {
    const q = catalogQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.displayName.toLowerCase().includes(q) ||
      p.displayNameVi.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
  });

  const handleExport = () => {
    const json = exportSnapshotJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${runtime.sessionId}-rev${projection.revision}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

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

  return (
    <div className="dc-studio" data-testid="datacenter-studio">
      {/* Clean Single-Row Studio Toolbar */}
      <div className="dc-toolbar" role="toolbar" aria-label="Lab Studio Controls">
        <div className="dc-toolbar-group">
          <button
            type="button"
            className={catalogOpen ? 'btn-active-soft' : ''}
            aria-pressed={catalogOpen}
            onClick={() => setCatalogOpen(!catalogOpen)}
          >
            {isVi ? 'Thiết bị' : 'Catalog'}
          </button>

          <div className="segmented-control" role="tablist" aria-label="Canvas View">
            <button
              type="button"
              role="tab"
              data-testid="view-tab-2d"
              aria-selected={viewMode === 'logical-2d'}
              className={viewMode === 'logical-2d' ? 'active' : ''}
              onClick={() => setViewMode('logical-2d')}
            >
              {t(locale, 'viewLogical2d')}
            </button>
            <button
              type="button"
              role="tab"
              data-testid="view-tab-split"
              aria-selected={viewMode === 'rack-split'}
              className={viewMode === 'rack-split' ? 'active' : ''}
              onClick={() => setViewMode('rack-split')}
            >
              {t(locale, 'viewRackSplit')}
            </button>
            <button
              type="button"
              role="tab"
              data-testid="view-tab-3d"
              aria-selected={viewMode === 'rack-3d'}
              className={viewMode === 'rack-3d' ? 'active' : ''}
              onClick={() => setViewMode('rack-3d')}
            >
              {t(locale, 'viewRack3d')}
            </button>
            <button
              type="button"
              role="tab"
              data-testid="view-tab-rack2d"
              aria-selected={viewMode === 'rack-2d'}
              className={viewMode === 'rack-2d' ? 'active' : ''}
              onClick={() => setViewMode('rack-2d')}
            >
              {t(locale, 'viewRack2d')}
            </button>
          </div>
        </div>

        <span className="dc-toolbar-sep" aria-hidden="true" />

        <div className="dc-toolbar-group">
          {(['undo', 'redo'] as const).map((k) => {
            const depth = k === 'undo' ? projection.undoDepth : projection.redoDepth;
            const label = `${t(locale, k)} (${depth}) · Ctrl+${k === 'undo' ? 'Z' : 'Y'}`;
            return (
              <button key={k} type="button" className="btn-icon" data-testid={`studio-${k}`} title={label} aria-label={label} disabled={!depth} onClick={() => dispatch({ type: `history.${k}` })}>
                {k === 'undo' ? '↶' : '↷'}
              </button>
            );
          })}
        </div>

        <div className="dc-toolbar-group">
          <label className="sr-only" htmlFor="cable-media-select">
            Cable media
          </label>
          <select
            id="cable-media-select"
            style={{ maxWidth: 150 }}
            value={cableTool.active ? cableTool.media : selectedMedia}
            onChange={(e) => {
              const next = e.target.value as CableChoice;
              setSelectedMedia(next);
              if (cableTool.active) startCableTool(next, repeatCable);
            }}
          >
            <option value="auto">{isVi ? 'Tự chọn cáp' : 'Automatic cable'}</option>
            {CABLE_MEDIA_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isVi ? opt.labelVi : opt.labelEn}
              </option>
            ))}
          </select>

          {cableTool.active ? (
            <button type="button" data-testid="cable-tool-cancel" className="btn-warning" onClick={stopCableTool}>
              {t(locale, 'cancelCable')}
            </button>
          ) : (
            <button
              type="button"
              data-testid="cable-tool-start"
              className="btn-primary"
              onClick={() => startCableTool(selectedMedia, repeatCable)}
            >
              <Glyph name="cable" size={16}/> {t(locale, 'cableTool')}
            </button>
          )}
        </div>

        <span className="dc-toolbar-sep" aria-hidden="true" />

        <div className="dc-toolbar-group">
          <label className="sr-only" htmlFor="dc-lab-preset-select">
            Select Lab
          </label>
          <select
            id="dc-lab-preset-select"
            data-testid="dc-lab-preset-select"
            className="dc-lab-select"
            value={activeCcnaLabId ?? '__rack42u__'}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__rack42u__') loadVerticalSliceDemo();
              else loadCcnaLabIn3D(v);
            }}
          >
            <option value="__rack42u__">
              {isVi ? 'Rack 42U: Inter-VLAN' : 'Rack 42U: Inter-VLAN'}
            </option>
            <optgroup label={isVi ? '50 Bài Lab CCNA' : 'Core 50 CCNA Labs'}>
              {LABS.filter((l) => CORE_50_SET.has(l.id)).map((l) => (
                <option key={l.id} value={l.id}>
                  [{l.domain}] {isVi ? (getLabVi(l.id)?.titleVi ?? l.title) : l.title}
                </option>
              ))}
            </optgroup>
          </select>

          <button type="button" data-testid="open-rack-generator" onClick={() => setRackGenOpen(true)}>
            {t(locale, 'rackGenerator')}
          </button>

          <button type="button" onClick={() => void saveDraftNow()}>
            {saveStatus === 'saving' ? t(locale, 'saving') : t(locale, 'saveNow')}
          </button>

          <button
            type="button"
            data-testid="grade-rack-lab-btn"
            className="btn-success"
            disabled={gradingBusy}
            onClick={() => {
              setDockTab('objectives');
              setTerminalOpen(true);
              void gradeNow(false);
            }}
          >
            {gradingBusy ? '…' : t(locale, 'checkObjectives')}
          </button>

          <button
            type="button"
            className="btn-ai-context"
            data-testid="dc-ai-diagnose-btn"
            onClick={() => {
              const file = useAiGateway.getState().refreshDataCenterContextFile();
              useAiGateway.getState().triggerContextAsk({ kind: 'lab', file }, 'diagnose-lab');
            }}
          >
            <Glyph name="ai" size={15}/> AI
          </button>

          <button
            type="button"
            data-testid="dc-ai-context-btn"
            aria-label={isVi ? 'Xem ngữ cảnh AI' : 'AI context'}
            onClick={() => useAiGateway.getState().openContextInspector()}
            title={isVi ? 'Xem tệp Context AI' : 'Inspect AI Context File'}
          >
            <Glyph name="file" size={15}/>
          </button>

          <button
            type="button"
            disabled={guided}
            className={inspectorOpen ? 'btn-active-soft' : ''}
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen(!inspectorOpen)}
          >
            {t(locale, 'inspector')}
          </button>

          {/* Compact Overflow Menu keeps Toolbar strictly 1 clean row */}
          <div className="dc-more-wrap">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-label={isVi ? 'Thêm công cụ' : 'More tools'}
              onClick={() => setMoreOpen(!moreOpen)}
            >
              ⋯
            </button>
            {moreOpen && (
              <div className="dc-more-popover" role="menu">
                <label className="toolbar-check" style={{ padding: '6px 10px' }}>
                  <input
                    type="checkbox"
                    checked={repeatCable}
                    onChange={(e) => setRepeatCable(e.target.checked)}
                  />
                  {isVi ? 'Cắm cáp liên tiếp' : 'Repeat cabling'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'layout.autoArrange', seed: 42, respectLocked: true });
                    setMoreOpen(false);
                  }}
                >
                  {t(locale, 'autoArrange')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'sim.converge', maxRounds: 8 });
                    setMoreOpen(false);
                  }}
                >
                  {t(locale, 'converge')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExport();
                    setMoreOpen(false);
                  }}
                >
                  {t(locale, 'exportJson')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    importInputRef.current?.click();
                    setMoreOpen(false);
                  }}
                >
                  {t(locale, 'importJson')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    if (window.confirm(isVi ? 'Đặt lại Lab Rack 42U mặc định?' : 'Reset to default 42U Rack?')) {
                      loadVerticalSliceDemo();
                    }
                  }}
                >
                  Reset
                </button>
              </div>
            )}
          </div>
        </div>

        <form style={{ display: 'contents' }}>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            className="sr-only"
            aria-label="Import Lab Snapshot JSON"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
        </form>

        <div className="dc-status-pills">
          <span className={`pill-meta save-${saveStatus}`}>
            r{projection.revision} ·{' '}
            {saveStatus === 'saved'
              ? t(locale, 'saved')
              : saveStatus === 'saving'
                ? t(locale, 'saving')
                : t(locale, 'unsaved')}
          </span>
        </div>
      </div>

      {/* Live status & error banners */}
      {lastError && !cableTool.held && (
        <div className="dc-alert dc-alert-error" role="alert" data-testid="studio-error-banner">
          <span>
            <strong>[{lastError.code}]</strong> {explain(lastError, isVi)}
          </span>
          <button type="button" className="btn-xs" aria-label="Dismiss error" onClick={clearError}>
            ✕
          </button>
        </div>
      )}
      {statusNotice && !guided && (!lastError || cableTool.held) && (
        <div className="dc-alert dc-alert-info" role="status" aria-live="polite" data-testid="studio-status-banner">
          <span>{statusNotice}</span>
          <button type="button" className="btn-xs" aria-label="Dismiss notice" onClick={clearError}>
            ✕
          </button>
        </div>
      )}

      {/* Main 3-column workbench */}
      <div className="dc-workspace">
        {!guiEngineDevice&&<CallOverlay topology={runtime.engineAdapter.topology} change={touchFromExternalCli}/>}
        {catalogOpen && (
          <aside className="dc-catalog" aria-label="Hardware Catalog">
            <div className="dc-catalog-head">
              <label htmlFor="catalog-search" className="sr-only">
                Search hardware catalog
              </label>
              <input
                id="catalog-search"
                type="search"
                placeholder={isVi ? 'Tìm thiết bị…' : 'Search devices…'}
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
              />
            </div>
            <div className="dc-catalog-list">
              {filteredCatalog.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  draggable onDragStart={e=>hardwareDrag(e,profile.id)}
                  className="dc-catalog-item"
                  title={isVi ? profile.displayNameVi : profile.displayName}
                  data-testid={`catalog-add-${profile.id}`}
                  onClick={() => {
                    const id = `${profile.category.slice(0, 3)}-${Date.now().toString(36).slice(-4)}`;
                    const res = dispatch({
                      type: 'device.create',
                      deviceId: id,
                      profileId: profile.id,
                    });
                    if (res.ok) selectDevice(id);
                  }}
                >
                  <DeviceIcon kind={profile.icon ? (profile.icon as IconKind) : profile.id === 'generic-core-switch-24' ? 'l3switch' : profile.id === 'generic-network-scanner' ? 'scanner' : profile.category} size={32} />
                  <span className="dc-cat-text">
                    <strong>{(isVi ? profile.displayNameVi : profile.displayName).replace(/\s*\(.*\)$/, '').replace(/\s+\d+U$/, '')}</strong>
                    <small>
                      {profile.rackMountable ? `${profile.heightU}U` : isVi ? 'Ngoài tủ' : 'External'} ·{' '}
                      {profile.ports.filter((p) => p.supported && p.role === 'network').length || profile.ports.filter((p) => p.supported).length} {isVi ? 'cổng' : 'ports'}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </aside>
        )}

        <section className="dc-canvas-area" aria-label="Simulation Canvas">
          {viewMode === 'logical-2d' && <StudioLogical2DCanvas media={selectedMedia} />}
          {viewMode !== 'logical-2d' && (
            <RackSplit
              flat={<Rack2DElevation openPorts={candidates} />}
              solid={
                <Suspense
                  fallback={
                    <div className="r3d-loading" role="status" aria-busy="true">
                      {isVi ? 'Đang tải Rack 3D…' : 'Loading 3D Rack…'}
                    </div>
                  }
                >
                  <Rack3DCanvas compatiblePortKeys={candidates} />
                </Suspense>
              }
            />
          )}
        </section>

        {guided ? <CablePicker vi={isVi} candidates={candidates}/> : inspectorOpen && <StudioInspector />}
      </div>

      {/* Slim Collapsible Bottom Dock */}
      <section
        className={`dc-dock${terminalOpen ? ' open' : ' collapsed'}${dockTab === 'gui' ? ' gui-mode' : ''}`}
        aria-label="Console and Objectives Dock"
      >
        <HeldBar />
        <div className="dc-dock-bar">
          <div className="dc-dock-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === 'terminal'}
              className={dockTab === 'terminal' ? 'active' : ''}
              onClick={() => {
                setDockTab('terminal');
                setTerminalOpen(true);
              }}
            >
              CLI
            </button>
            <button
              type="button"
              role="tab"
              data-testid="dc-dock-tab-gui"
              aria-selected={dockTab === 'gui'}
              className={dockTab === 'gui' ? 'active' : ''}
              onClick={() => {
                setDockTab('gui');
                setTerminalOpen(true);
              }}
            >
              GUI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === 'capture'}
              className={dockTab === 'capture' ? 'active' : ''}
              onClick={() => {
                setDockTab('capture');
                setTerminalOpen(true);
              }}
            >
              {t(locale, 'capture')} ({projection.totalTraceCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === 'objectives'}
              className={dockTab === 'objectives' ? 'active' : ''}
              onClick={() => {
                setDockTab('objectives');
                setTerminalOpen(true);
              }}
            >
              {t(locale, 'objectives')}
              {gradeReport ? ` (${gradeReport.earnedPoints}/${gradeReport.maxPoints})` : ''}
            </button>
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
                  onClick={() => {
                    selectDevice(d.id);
                    setTerminalOpen(true);
                  }}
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
            <button
              type="button"
              className="btn-xs"
              aria-expanded={terminalOpen}
              aria-label={terminalOpen ? 'Collapse dock' : 'Expand dock'}
              onClick={() => setTerminalOpen(!terminalOpen)}
            >
              {terminalOpen ? '▼' : '▲'}
            </button>
          </div>
        </div>

        {terminalOpen && (
          <div className="dc-dock-body">
            {dockTab === 'terminal' && (!guiEngineDevice || guiEngineDevice !== activeEngineDevice) && (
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
                      <p>{isVi ? 'Cắm cáp Console vào cổng CON của thiết bị.' : 'Connect a physical Console cable to this device.'}</p>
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
        )}
      </section>

      {guiProjected && guiEngineDevice && (
        <DeviceConfigModal
          startDesktop={guiDesktop}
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
      )}

      <HeldCable />
      <RackGeneratorModal open={rackGenOpen} onClose={() => setRackGenOpen(false)} />
    </div>
  );
}
