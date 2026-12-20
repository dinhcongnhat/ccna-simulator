import { useEffect, useState } from 'react';
import { Router, WirelessController, findLab } from '@ccna-sim/engine';
import { TopologyCanvas } from './components/TopologyCanvas';
import { DeviceTerminal } from './components/DeviceTerminal';
import { LabCatalog } from './components/LabCatalog';
import { LabPanel } from './components/LabPanel';
import { CapturePanel } from './components/CapturePanel';
import { WlcPanel } from './components/WlcPanel';
import { ExamView } from './components/ExamView';
import { PbqView } from './components/pbq/PbqView';
import { useNetwork } from './state/network';
import { DeviceIcon } from './components/DeviceIcon';
import { useStudy } from './state/study';
import { useExam } from './state/exam';
import { usePbq } from './state/pbq';
import { useAiGateway } from './state/aiGateway';
import { DataCenterStudio } from './features/rack/DataCenterStudio';
import { DashboardView } from './features/academy/DashboardView';
import { CoursesView } from './features/academy/CoursesView';
import { QuestionBankView } from './features/academy/QuestionBankView';
import { AuthoringView } from './features/academy/AuthoringView';
import { AdminView } from './features/academy/AdminView';
import { AiTutorDrawer } from './features/academy/AiTutorDrawer';
import { t, useUiPrefs } from './i18n/locale';

/**
 * Preserves all upstream routes ("", "#/labs", "#/labs/<id>", "#/exam", "#/pbq")
 * and adds full Network Academy modules ("#/dashboard", "#/courses", "#/questions", "#/datacenter", "#/authoring", "#/admin").
 */
type Route =
  | { view: 'sandbox' }
  | { view: 'catalog' }
  | { view: 'lab'; id: string }
  | { view: 'exam' }
  | { view: 'pbq' }
  | { view: 'datacenter' }
  | { view: 'dashboard' }
  | { view: 'courses' }
  | { view: 'questions' }
  | { view: 'authoring' }
  | { view: 'admin' };

function parseHash(hash: string): Route {
  if (/^#\/datacenter\b/.test(hash)) return { view: 'datacenter' };
  if (/^#\/dashboard\b/.test(hash) || /^#\/overview\b/.test(hash)) return { view: 'dashboard' };
  if (/^#\/courses\b/.test(hash)) return { view: 'courses' };
  if (/^#\/questions\b/.test(hash)) return { view: 'questions' };
  if (/^#\/authoring\b/.test(hash)) return { view: 'authoring' };
  if (/^#\/admin\b/.test(hash)) return { view: 'admin' };
  if (/^#\/exam\b/.test(hash)) return { view: 'exam' };
  if (/^#\/pbq\b/.test(hash)) return { view: 'pbq' };
  const m = /^#\/labs(?:\/([\w-]+))?/.exec(hash);
  if (!m) return { view: 'sandbox' };
  return m[1] ? { view: 'lab', id: m[1] } : { view: 'catalog' };
}

function go(hash: string) {
  window.location.hash = hash;
}

export function App() {
  const {
    topology,
    selectedId,
    error,
    capture,
    cable,
    setCable,
    addDevice,
    removeDevice,
    loadDemo,
    clear,
    openCapture,
    closeCapture,
    sendBreak,
  } = useNetwork();
  useNetwork((s) => s.version);
  const { run, start, exit } = useStudy();
  const activeClientExam = useExam((s) => Boolean(s.exam && !s.result));
  const activePbqExam = usePbq((s) => Boolean(s.session?.mode === 'exam' && !s.session.result));
  const {
    drawerOpen: tutorOpen,
    examLocked,
    profiles: llmProfiles,
    activeProfileId,
    setDrawerOpen: setTutorOpen,
    setRouteAndExamLock,
    refreshTopologyContextFile,
    triggerContextAsk,
  } = useAiGateway();
  const { locale, theme, sidebarOpen, setLocale, setTheme, toggleSidebar } = useUiPrefs();
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  const [gui, setGui] = useState(false);

  // Sync HTML lang & theme on mount
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [locale, theme]);

  // Simulated clock follows wall clock for scheduled reloads & errdisable recovery
  useEffect(() => {
    const timer = window.setInterval(() => useNetwork.getState().tick(1000), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (route.view === 'lab') {
      if (!findLab(route.id)) go('#/labs');
      else if (run?.lab.id !== route.id) start(route.id);
    } else if (run) {
      exit();
    }
  }, [route, run, start, exit]);

  const selected = selectedId ? topology.devices.get(selectedId) : undefined;
  const inLab = route.view === 'lab' && run;
  const isUpstreamCanvas = route.view === 'sandbox' || route.view === 'lab';
  const isActiveTimedExam = (route.view === 'exam' && activeClientExam) || (route.view === 'pbq' && activePbqExam);

  useEffect(() => {
    setRouteAndExamLock(route.view, isActiveTimedExam);
  }, [route.view, isActiveTimedExam, setRouteAndExamLock]);

  const activeLlmProfile = llmProfiles.find((p) => p.id === activeProfileId) ?? llmProfiles[0];
  const pageHasOwnH1 =
    route.view === 'dashboard' ||
    route.view === 'courses' ||
    route.view === 'questions' ||
    route.view === 'authoring' ||
    route.view === 'admin';

  const navClick = (hash: string) => {
    go(hash);
    if (sidebarOpen) toggleSidebar();
  };

  return (
    <div className={`layout ${route.view}`}>
      <a href="#main-content" className="skip-link">
        {t(locale, 'skipToContent')}
      </a>

      <header className="academy-header">
        <div className="academy-brand">
          <button
            type="button"
            className="btn-sm"
            aria-label={locale === 'vi' ? 'Mở menu điều hướng' : 'Toggle navigation menu'}
            aria-expanded={sidebarOpen}
            data-testid="sidebar-toggle"
            onClick={toggleSidebar}
          >
            ☰
          </button>
          {pageHasOwnH1 ? (
            <span className="academy-brand-title">{t(locale, 'brand')}</span>
          ) : (
            <h1>{t(locale, 'brand')}</h1>
          )}
        </div>

        <nav className="tabs" aria-label="Mode">
          <button
            type="button"
            className={route.view === 'dashboard' ? 'active' : ''}
            aria-current={route.view === 'dashboard' ? 'page' : undefined}
            onClick={() => go('#/dashboard')}
          >
            {t(locale, 'navOverview')}
          </button>
          <button
            type="button"
            className={route.view === 'sandbox' ? 'active' : ''}
            aria-current={route.view === 'sandbox' ? 'page' : undefined}
            onClick={() => go('#/')}
          >
            {t(locale, 'navStudio')}
          </button>
          <button
            type="button"
            className={route.view === 'datacenter' ? 'active' : ''}
            aria-current={route.view === 'datacenter' ? 'page' : undefined}
            onClick={() => go('#/datacenter')}
          >
            {t(locale, 'navDatacenter')}
          </button>
          <button
            type="button"
            className={route.view === 'catalog' || route.view === 'lab' ? 'active' : ''}
            aria-current={route.view === 'catalog' || route.view === 'lab' ? 'page' : undefined}
            onClick={() => go('#/labs')}
          >
            {t(locale, 'navLabs')}
          </button>
          <button
            type="button"
            className={route.view === 'exam' ? 'active' : ''}
            aria-current={route.view === 'exam' ? 'page' : undefined}
            onClick={() => go('#/exam')}
          >
            {t(locale, 'navExam')}
          </button>
          <button
            type="button"
            className={route.view === 'pbq' ? 'active' : ''}
            aria-current={route.view === 'pbq' ? 'page' : undefined}
            onClick={() => go('#/pbq')}
          >
            {t(locale, 'navPbq')}
          </button>
        </nav>

        {route.view === 'sandbox' && (
          <div className="toolbar" role="toolbar" aria-label="Topology">
            <button type="button" className="add-device" onClick={() => addDevice('router')}>
              <DeviceIcon kind="router" size={20} /> + Router
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('switch')}>
              <DeviceIcon kind="switch" size={20} /> + Switch
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('pc')}>
              <DeviceIcon kind="pc" size={20} /> + PC
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('laptop')}>
              <DeviceIcon kind="laptop" size={20} /> + Laptop
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('server')}>
              <DeviceIcon kind="server" size={20} /> + Server
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('wlc')}>
              <DeviceIcon kind="wlc" size={20} /> + WLC
            </button>
            <button type="button" className="add-device" onClick={() => addDevice('ap')}>
              <DeviceIcon kind="ap" size={20} /> + AP
            </button>
            <label className="cable-pick" title="The cable a drag between two devices fits">
              Cable
              <select value={cable} onChange={(e) => setCable(e.target.value as typeof cable)}>
                <option value="auto">Automatic</option>
                <option value="straight">Straight-through</option>
                <option value="crossover">Crossover</option>
              </select>
            </label>
            <span className="sep" />
            <button type="button" onClick={loadDemo}>
              {t(locale, 'loadDemo')}
            </button>
            <button
              type="button"
              onClick={() => window.confirm('Start from an empty canvas?') && clear()}
            >
              {t(locale, 'clearCanvas')}
            </button>
          </div>
        )}

        <div className="header-right-tools">
          {isUpstreamCanvas && (
            <button
              type="button"
              className={capture.open ? 'active' : ''}
              aria-pressed={capture.open}
              onClick={() => (capture.open ? closeCapture() : openCapture(capture.link))}
            >
              {t(locale, 'capture')}
            </button>
          )}
          {!examLocked && (
            <button
              type="button"
              className={`btn-sm ${tutorOpen ? 'active' : ''}`}
              aria-pressed={tutorOpen}
              data-testid="header-ai-tutor-btn"
              onClick={() => setTutorOpen(!tutorOpen)}
              title={
                activeLlmProfile
                  ? `BYOK Active: ${activeLlmProfile.label}`
                  : locale === 'vi'
                    ? 'Mở Trợ lý AI & Cấu hình API Gateway (BYOK)'
                    : 'Open AI Tutor & BYOK API Gateway'
              }
            >
              {locale === 'vi' ? '✨ Trợ lý AI' : '✨ AI Tutor'}
            </button>
          )}
          <button
            type="button"
            className="btn-sm"
            data-testid="locale-toggle"
            aria-label={locale === 'vi' ? 'Switch language to English' : 'Chuyển sang Tiếng Việt'}
            onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
          >
            {locale === 'vi' ? 'VI → EN' : 'EN → VI'}
          </button>
          <button
            type="button"
            className="btn-sm"
            aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          >
            {theme === 'light' ? '☾' : '☀'}
          </button>
        </div>

        {isUpstreamCanvas && error && (
          <span className="hint bad-text" role="alert">
            {error}
          </span>
        )}
      </header>

      {/* Collapsible Full Platform Sidebar */}
      {sidebarOpen && (
        <nav className="academy-nav-drawer" aria-label="Academy Platform Modules">
          <div className="nav-section-label">{locale === 'vi' ? 'Học tập' : 'Learning'}</div>
          <button type="button" className={route.view === 'dashboard' ? 'active' : ''} onClick={() => navClick('#/dashboard')}>
            <span>{t(locale, 'navOverview')}</span>
          </button>
          <button type="button" className={route.view === 'courses' ? 'active' : ''} onClick={() => navClick('#/courses')}>
            <span>{t(locale, 'navCourses')}</span>
          </button>
          <button type="button" className={route.view === 'questions' ? 'active' : ''} onClick={() => navClick('#/questions')}>
            <span>{t(locale, 'navQuestions')}</span>
          </button>
          <button type="button" className={route.view === 'exam' ? 'active' : ''} onClick={() => navClick('#/exam')}>
            <span>{t(locale, 'navExam')}</span>
          </button>
          <button type="button" className={route.view === 'pbq' ? 'active' : ''} onClick={() => navClick('#/pbq')}>
            <span>{t(locale, 'navPbq')}</span>
          </button>

          <div className="nav-section-label">{locale === 'vi' ? 'Thực hành Lab' : 'Hands-on Labs'}</div>
          <button type="button" className={route.view === 'datacenter' ? 'active' : ''} onClick={() => navClick('#/datacenter')}>
            <span>{t(locale, 'navDatacenter')}</span>
            <span className="tag">3D</span>
          </button>
          <button type="button" className={route.view === 'sandbox' ? 'active' : ''} onClick={() => navClick('#/')}>
            <span>{t(locale, 'navStudio')}</span>
          </button>
          <button type="button" className={route.view === 'catalog' || route.view === 'lab' ? 'active' : ''} onClick={() => navClick('#/labs')}>
            <span>{t(locale, 'navLabs')}</span>
            <span className="tag">84</span>
          </button>

          <div className="nav-section-label">{locale === 'vi' ? 'Giảng viên & Quản trị' : 'Authoring & Admin'}</div>
          <button type="button" className={route.view === 'authoring' ? 'active' : ''} onClick={() => navClick('#/authoring')}>
            <span>{t(locale, 'navAuthoring')}</span>
          </button>
          <button type="button" className={route.view === 'admin' ? 'active' : ''} onClick={() => navClick('#/admin')}>
            <span>{t(locale, 'navAdmin')}</span>
          </button>
        </nav>
      )}

      {route.view === 'datacenter' ? (
        <main id="main-content" className="catalog-wrap" style={{ overflow: 'hidden' }}>
          <DataCenterStudio />
        </main>
      ) : route.view === 'dashboard' ? (
        <main id="main-content" className="catalog-wrap">
          <DashboardView onNavigate={go} />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'courses' ? (
        <main id="main-content" className="catalog-wrap">
          <CoursesView onNavigate={go} />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'questions' ? (
        <main id="main-content" className="catalog-wrap">
          <QuestionBankView />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'authoring' ? (
        <main id="main-content" className="catalog-wrap">
          <AuthoringView onNavigate={go} />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'admin' ? (
        <main id="main-content" className="catalog-wrap">
          <AdminView />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'pbq' ? (
        <main id="main-content" className="catalog-wrap">
          <PbqView />
        </main>
      ) : route.view === 'exam' ? (
        <main id="main-content" className="catalog-wrap">
          <ExamView />
          <footer className="academy-footer-note">{t(locale, 'disclaimer')}</footer>
        </main>
      ) : route.view === 'catalog' ? (
        <main id="main-content" className="catalog-wrap">
          <LabCatalog
            onOpen={(id) => go(`#/labs/${id}`)}
            onOpen3D={(id) => go(`#/datacenter?lab=${id}`)}
          />
        </main>
      ) : (
        <>
          {inLab && (
            <aside className="lab-panel">
              <LabPanel onBack={() => go('#/labs')} onOpen={(id) => go(`#/labs/${id}`)} />
            </aside>
          )}
          <main id="main-content" className="canvas">
            <div className="flow">
              <TopologyCanvas key={inLab ? run.lab.id : 'sandbox'} />
            </div>
            {capture.open && <CapturePanel canEdit={!inLab} />}
          </main>
          <aside className="console">
            {selected ? (
              <>
                <div className="console-bar">
                  <span>
                    {selected.hostname} <small>{selected.kind}</small>
                  </span>
                  {selected instanceof WirelessController && (
                    <button type="button" aria-pressed={gui} onClick={() => setGui(!gui)}>
                      {gui ? 'CLI' : 'Web GUI'}
                    </button>
                  )}
                  {selected instanceof Router && (
                    <button
                      type="button"
                      title="Ctrl+Break: within a minute of a reload, stops the boot in ROMMON"
                      onClick={sendBreak}
                    >
                      Send Break
                    </button>
                  )}
                  {!inLab && (
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        const file = refreshTopologyContextFile();
                        triggerContextAsk({ kind: 'lab', file }, 'diagnose-lab');
                      }}
                    >
                      ✨ AI
                    </button>
                  )}
                  {!inLab && (
                    <button type="button" onClick={() => removeDevice(selected.id)}>
                      {t(locale, 'deleteDevice')}
                    </button>
                  )}
                </div>
                {selected instanceof WirelessController && gui ? (
                  <WlcPanel wlc={selected} />
                ) : (
                  <DeviceTerminal key={selected.id} device={selected} />
                )}
              </>
            ) : inLab ? (
              <div className="empty">
                <p>No device selected.</p>
                <p>Click a device on the canvas to open its console, then work through the objectives in the lab sheet.</p>
              </div>
            ) : (
              <div className="empty">
                <p>{locale === 'vi' ? 'Chưa chọn thiết bị.' : 'No device selected.'}</p>
                <p>
                  {locale === 'vi' ? (
                    <>
                      Thử ngay: chọn <b>PC1</b> và gõ <code>ping 192.168.30.10</code>, hoặc mở{' '}
                      <a href="#/datacenter">Data Center 3D</a> để thực hành đấu nối tủ Rack 42U + Patch Panel.
                    </>
                  ) : (
                    <>
                      Try the demo: open <b>PC1</b> and run <code>ping 192.168.30.10</code> or <code>tracert 192.168.30.10</code>, then open <b>R1</b> and run{' '}
                      <code>enable</code> and <code>show ip route</code>.
                    </>
                  )}
                </p>
                <p>
                  {locale === 'vi' ? (
                    <>
                      Khám phá <a href="#/labs">84 bài Lab</a> hoặc <a href="#/dashboard">Tổng quan học tập</a>.
                    </>
                  ) : (
                    <>
                      Ready for guided practice? Open the <a href="#/labs">Labs</a> tab or <a href="#/datacenter">Data Center 3D</a>.
                    </>
                  )}
                </p>
              </div>
            )}
          </aside>
        </>
      )}

      <AiTutorDrawer />
    </div>
  );
}
