import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { LABS } from '@ccna-sim/engine';
import type { CableMedia } from '@ccna-sim/contracts';
import { DEVICE_PROFILES } from '@ccna-sim/device-catalog';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { useStudio } from '../../state/studio';
import { useAiGateway } from '../../state/aiGateway';
import { t, useUiPrefs } from '../../i18n/locale';
import { CORE_50_SET, getLabVi } from '../academy/ccnaLabsVi';
import { Rack2DElevation } from './Rack2DElevation';
import { StudioLogical2DCanvas } from './StudioLogical2DCanvas';
import { StudioInspector } from './StudioInspector';
import { RackGeneratorModal } from './RackGeneratorModal';

// Lazy-load Three.js + React Three Fiber chunk strictly on demand!
const Rack3DCanvas = lazy(() => import('./Rack3DCanvas'));

type DockTab = 'terminal' | 'capture' | 'objectives';

const CABLE_MEDIA_OPTIONS: { value: CableMedia; labelVi: string; labelEn: string }[] = [
  { value: 'copper-straight', labelVi: 'Đồng thẳng (Straight)', labelEn: 'Copper Straight-Through' },
  { value: 'copper-crossover', labelVi: 'Đồng chéo (Crossover)', labelEn: 'Copper Crossover' },
  { value: 'console', labelVi: 'Cáp Console (RS-232)', labelEn: 'Console Cable' },
  { value: 'power', labelVi: 'Dây nguồn (PDU ↔ PSU)', labelEn: 'Power Cord (PDU ↔ PSU)' },
  { value: 'fiber-sm', labelVi: 'Quang Single-mode (SFP)', labelEn: 'Fiber SM (SFP)' },
  { value: 'fiber-mm', labelVi: 'Quang Multi-mode (SFP)', labelEn: 'Fiber MM (SFP)' },
];

export function DataCenterStudio() {
  const locale = useUiPrefs((s) => s.locale);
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
    setViewMode,
    selectDevice,
    setInspectorOpen,
    setTerminalOpen,
    startCableTool,
    stopCableTool,
    clearError,
    dispatch,
    touchFromExternalCli,
    gradeNow,
    saveDraftNow,
    restoreSavedDraft,
    exportSnapshotJson,
    importSnapshotJson,
    loadVerticalSliceDemo,
    loadCcnaLabIn3D,
    activeCcnaLabId,
  } = useStudio();

  const [catalogOpen, setCatalogOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 1024 : true));
  const [catalogQuery, setCatalogQuery] = useState('');
  const [rackGenOpen, setRackGenOpen] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>('terminal');
  const [selectedMedia, setSelectedMedia] = useState<CableMedia>('copper-straight');
  const [repeatCable, setRepeatCable] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Keep Inspector and bottom dock unobtrusive on narrow phone/tablet widths on initial load
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (window.innerWidth <= 1024) {
        setInspectorOpen(false);
      }
      if (window.innerWidth <= 640) {
        setTerminalOpen(false);
      }
    }
  }, [setInspectorOpen, setTerminalOpen]);
  const restoredOnce = useRef(false);
  useEffect(() => {
    if (restoredOnce.current) return;
    restoredOnce.current = true;
    const m = /[?&]lab=([\w-]+)/.exec(window.location.hash);
    if (m?.[1] && loadCcnaLabIn3D(m[1])) {
      return;
    }
    void restoreSavedDraft('datacenter-default');
  }, [restoreSavedDraft, loadCcnaLabIn3D]);

  // Global keyboard shortcuts (NEVER intercepts keys when xterm terminal or inputs are focused!)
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

      if (e.key === 'Escape' && cableTool.active) {
        stopCableTool();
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
  }, [cableTool.active, stopCableTool, dispatch]);

  const cliDevices = projection.devices.filter((d) => d.engineKind !== undefined);
  const activeCliDevice =
    cliDevices.find((d) => d.id === selectedDeviceId) ?? cliDevices[0];
  const activeEngineDevice = activeCliDevice
    ? runtime.engineAdapter.getEngineDevice(activeCliDevice.id)
    : undefined;
  const activeShell = activeCliDevice
    ? runtime.engineAdapter.shellFor(activeCliDevice.id, 'console')
    : undefined;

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
    !activeCliDevice.consoleConnected;

  return (
    <div className="dc-studio" data-testid="datacenter-studio">
      {/* Top Lab Studio Toolbar */}
      <div className="dc-toolbar" role="toolbar" aria-label="Lab Studio Controls">
        <div className="dc-toolbar-group">
          <button
            type="button"
            className={catalogOpen ? 'active' : ''}
            aria-pressed={catalogOpen}
            onClick={() => setCatalogOpen(!catalogOpen)}
          >
            {locale === 'vi' ? 'Thiết bị' : 'Catalog'}
          </button>

          {/* Unified View Switcher (Logical 2D | Rack 3D | Rack 2D) */}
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

        {/* Cable Tool Picker */}
        <div className="dc-toolbar-group">
          <label className="sr-only" htmlFor="cable-media-select">
            Cable media
          </label>
          <select
            id="cable-media-select"
            value={selectedMedia}
            onChange={(e) => {
              const next = e.target.value as CableMedia;
              setSelectedMedia(next);
              if (cableTool.active) startCableTool(next, repeatCable);
            }}
          >
            {CABLE_MEDIA_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {locale === 'vi' ? opt.labelVi : opt.labelEn}
              </option>
            ))}
          </select>

          {cableTool.active ? (
            <button
              type="button"
              data-testid="cable-tool-cancel"
              className="btn-warning"
              onClick={stopCableTool}
            >
              {t(locale, 'cancelCable')}
            </button>
          ) : (
            <button
              type="button"
              data-testid="cable-tool-start"
              className="btn-primary"
              onClick={() => startCableTool(selectedMedia, repeatCable)}
            >
              {t(locale, 'cableTool')}
            </button>
          )}
          <label className="toolbar-check small">
            <input
              type="checkbox"
              checked={repeatCable}
              onChange={(e) => setRepeatCable(e.target.checked)}
            />
            {locale === 'vi' ? 'Cắm liên tiếp' : 'Repeat'}
          </label>
        </div>

        {/* Rack Generator, Undo/Redo, Sim, Save/Export/Import, Grade */}
        <div className="dc-toolbar-group">
          <button
            type="button"
            data-testid="open-rack-generator"
            onClick={() => setRackGenOpen(true)}
          >
            {t(locale, 'rackGenerator')}
          </button>
          <label className="sr-only" htmlFor="dc-lab-preset-select">
            Select 3D Rack Lab
          </label>
          <select
            id="dc-lab-preset-select"
            data-testid="dc-lab-preset-select"
            value={activeCcnaLabId ?? '__rack42u__'}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__rack42u__') loadVerticalSliceDemo();
              else loadCcnaLabIn3D(v);
            }}
            title={locale === 'vi' ? 'Chọn nhanh từ 50+ Bài Lab CCNA nạp trực tiếp vào Tủ Rack 3D' : 'Load any of 50+ CCNA Labs directly into the 3D Rack'}
          >
            <option value="__rack42u__">
              {locale === 'vi' ? '🏢 Rack 42U: Patch Panel + Inter-VLAN (Mặc định)' : '🏢 Rack 42U: Patch Panel + Inter-VLAN (Default)'}
            </option>
            <optgroup label={locale === 'vi' ? '⭐ 50 Bài Lab CCNA Chuẩn Thi (Chạy trên Rack 3D)' : '⭐ Core 50 CCNA Labs (Live in 3D Rack)'}>
              {LABS.filter((l) => CORE_50_SET.has(l.id)).map((l) => (
                <option key={l.id} value={l.id}>
                  [{l.domain}] {locale === 'vi' ? (getLabVi(l.id)?.titleVi ?? l.title) : l.title}
                </option>
              ))}
            </optgroup>
          </select>
          <button
            type="button"
            onClick={() => dispatch({ type: 'layout.autoArrange', seed: 42, respectLocked: true })}
          >
            {t(locale, 'autoArrange')}
          </button>
          <button
            type="button"
            disabled={projection.undoDepth === 0}
            aria-label={t(locale, 'undo')}
            onClick={() => dispatch({ type: 'history.undo' })}
          >
            ↶ ({projection.undoDepth})
          </button>
          <button
            type="button"
            disabled={projection.redoDepth === 0}
            aria-label={t(locale, 'redo')}
            onClick={() => dispatch({ type: 'history.redo' })}
          >
            ↷ ({projection.redoDepth})
          </button>
          <button type="button" onClick={() => dispatch({ type: 'sim.converge', maxRounds: 8 })}>
            {t(locale, 'converge')}
          </button>
          <button type="button" onClick={() => void saveDraftNow()}>
            {saveStatus === 'saving' ? t(locale, 'saving') : t(locale, 'saveNow')}
          </button>
          <button type="button" onClick={handleExport}>
            {t(locale, 'exportJson')}
          </button>
          <button type="button" onClick={() => importInputRef.current?.click()}>
            {t(locale, 'importJson')}
          </button>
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
            <span aria-hidden="true">✨</span>
            {locale === 'vi' ? 'AI Phân tích Lab' : 'AI Diagnose'}
          </button>
          <button
            type="button"
            data-testid="dc-ai-context-btn"
            onClick={() => useAiGateway.getState().openContextInspector()}
            title={locale === 'vi' ? 'Xem tệp JSON/Markdown sơ đồ & cấu hình tự sinh cho AI' : 'Inspect live auto-generated Network Context File for AI'}
          >
            {locale === 'vi' ? '📄 Context AI' : '📄 Context File'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm(locale === 'vi' ? 'Đặt lại Lab Rack 42U mặc định?' : 'Reset to default 42U Rack Vertical Slice?')) {
                loadVerticalSliceDemo();
              }
            }}
          >
            Reset
          </button>
          <button
            type="button"
            className={inspectorOpen ? 'active' : ''}
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen(!inspectorOpen)}
          >
            {t(locale, 'inspector')}
          </button>
        </div>

        <div className="dc-status-pills">
          <span className="pill-meta" title="Session revision">
            rev {projection.revision}
          </span>
          <span className={`pill-meta save-${saveStatus}`}>
            {saveStatus === 'saved'
              ? t(locale, 'saved')
              : saveStatus === 'saving'
                ? t(locale, 'saving')
                : t(locale, 'unsaved')}
          </span>
        </div>
      </div>

      {/* Live status & error banners (WCAG ARIA live regions) */}
      {lastError && (
        <div className="dc-alert dc-alert-error" role="alert" data-testid="studio-error-banner">
          <span>
            <strong>[{lastError.code}]</strong> {lastError.message}
          </span>
          <button type="button" className="btn-xs" aria-label="Dismiss error" onClick={clearError}>
            ✕
          </button>
        </div>
      )}
      {statusNotice && !lastError && (
        <div className="dc-alert dc-alert-info" role="status" aria-live="polite" data-testid="studio-status-banner">
          <span>{statusNotice}</span>
          <button type="button" className="btn-xs" aria-label="Dismiss notice" onClick={clearError}>
            ✕
          </button>
        </div>
      )}

      {/* Main 3-column workbench */}
      <div className="dc-workspace">
        {/* Left collapsible hardware catalog */}
        {catalogOpen && (
          <aside className="dc-catalog" aria-label="Hardware Catalog">
            <div className="dc-catalog-head">
              <label htmlFor="catalog-search" className="sr-only">
                Search hardware catalog
              </label>
              <input
                id="catalog-search"
                type="search"
                placeholder={locale === 'vi' ? 'Tìm thiết bị…' : 'Search devices…'}
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
              />
            </div>
            <div className="dc-catalog-list">
              {filteredCatalog.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  className="dc-catalog-item"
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
                  <span className="dc-cat-swatch" style={{ background: profile.accentColor }} aria-hidden="true" />
                  <span className="dc-cat-text">
                    <strong>{locale === 'vi' ? profile.displayNameVi : profile.displayName}</strong>
                    <small>
                      {profile.rackMountable ? `${profile.heightU}U · ${profile.depthMm}mm` : 'Workbench'} ·{' '}
                      {profile.ports.filter((p) => p.supported).length} ports
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </aside>
        )}

        {/* Primary Canvas (Logical 2D | Lazy Rack 3D | Interactive Rack 2D) */}
        <section className="dc-canvas-area" aria-label="Simulation Canvas">
          {viewMode === 'logical-2d' && <StudioLogical2DCanvas />}
          {viewMode === 'rack-3d' && (
            <Suspense
              fallback={
                <div className="r3d-loading" role="status" aria-busy="true">
                  {locale === 'vi' ? 'Đang tải khung cảnh 3D tủ Rack…' : 'Loading 3D Rack Scene…'}
                </div>
              }
            >
              <Rack3DCanvas />
            </Suspense>
          )}
          {viewMode === 'rack-2d' && <Rack2DElevation />}
        </section>

        {/* Right Inspector Drawer */}
        {inspectorOpen && <StudioInspector />}
      </div>

      {/* Collapsible Bottom Dock: Shared CLI Terminal + Packet Capture + Lab Objectives */}
      <section className={`dc-dock${terminalOpen ? ' open' : ' collapsed'}`} aria-label="Console and Objectives Dock">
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
              CLI Console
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

          {dockTab === 'terminal' && (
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

          <button
            type="button"
            className="btn-xs dc-dock-toggle"
            aria-expanded={terminalOpen}
            onClick={() => setTerminalOpen(!terminalOpen)}
          >
            {terminalOpen ? '▼' : '▲'}
          </button>
        </div>

        {terminalOpen && (
          <div className="dc-dock-body">
            {dockTab === 'terminal' && (
              <div className="dc-terminal-wrap">
                {!activeCliDevice || !activeEngineDevice || !activeShell ? (
                  <p className="muted pad">
                    {locale === 'vi' ? 'Chưa có thiết bị nào có CLI.' : 'No CLI-capable device available.'}
                  </p>
                ) : !activeCliDevice.powered ? (
                  <div className="dc-terminal-blocked" role="alert">
                    <strong>{activeCliDevice.hostname} — POWER OFF</strong>
                    <p>
                      {locale === 'vi'
                        ? 'Thiết bị đang mất nguồn điện. Bật lại công tắc nguồn hoặc ổ cắm PDU trong tab Nguồn / PDU để mở CLI.'
                        : 'Device is powered off. Restore device power switch or PDU outlet in Power / PDU tab.'}
                    </p>
                  </div>
                ) : consoleBlocked ? (
                  <div className="dc-terminal-blocked" role="alert">
                    <strong>{activeCliDevice.hostname} — CONSOLE CABLE REQUIRED</strong>
                    <p>
                      {locale === 'vi'
                        ? 'Chính sách Lab đang bật yêu cầu cáp Console vật lý. Cắm cáp Console từ PC1:COM1 vào cổng CON của thiết bị.'
                        : 'Lab policy requires a physical Console cable. Connect a Console cable from PC1:COM1 to this device CON port.'}
                    </p>
                  </div>
                ) : (
                  <DeviceTerminal
                    key={`${runtime.sessionId}:${activeCliDevice.id}`}
                    device={activeEngineDevice}
                    shell={activeShell}
                    onCommand={touchFromExternalCli}
                  />
                )}
              </div>
            )}

            {dockTab === 'capture' && (
              <div className="dc-capture-table-wrap">
                {projection.traces.length === 0 ? (
                  <p className="muted pad">
                    {locale === 'vi'
                      ? 'Chưa có khung tin nào đi qua dây cáp. Thử ping từ PC1 hoặc bật giao thức.'
                      : 'No frames captured yet. Run ping from PC1 or converge protocols.'}
                  </p>
                ) : (
                  <table className="academy-table">
                    <thead>
                      <tr>
                        <th scope="col">#</th>
                        <th scope="col">Time (ms)</th>
                        <th scope="col">From</th>
                        <th scope="col">To</th>
                        <th scope="col">Protocol</th>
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
                            <td className="num">{tr.at}</td>
                            <td>{tr.from}</td>
                            <td>{tr.to}</td>
                            <td>
                              <span className="tag">{tr.protocol}</span>
                            </td>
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
                  <p className="muted small">
                    {locale === 'vi'
                      ? 'Phiên tự do chưa gắn bộ mục tiêu chấm điểm.'
                      : 'Freeform session with no attached grading objectives.'}
                  </p>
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
                            <strong>{locale === 'vi' ? (obj.titleVi ?? obj.title ?? obj.id) : (obj.title ?? obj.id)}</strong>{' '}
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

      <RackGeneratorModal open={rackGenOpen} onClose={() => setRackGenOpen(false)} />
    </div>
  );
}
