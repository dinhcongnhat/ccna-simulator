import {CallOverlay} from './features/devices/phone/CallOverlay';
import { DesktopPreview, type DesktopApp } from './features/devices/pc/Desktop';
import { Glyph } from './components/Glyph';
import { lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Pc, Router, WirelessController } from '@ccna-sim/engine';
import { TopologyCanvas } from './components/TopologyCanvas';
import { startSimClock } from './state/clock';
import { DeviceTerminal } from './components/DeviceTerminal';
import { iconKindOf } from './components/DeviceIcon';
import { DeviceConfigModal } from './components/DeviceConfigModal';
import { DeviceConfigView } from './components/DeviceConfigView';
import { SaveCustomLabModal } from './components/SaveCustomLabModal';
import { SandboxToolbar } from './components/SandboxToolbar';
import { ConnectPortsModal } from './components/ConnectPortsModal';
import { CnetLogoMark, CnetWordmark } from './components/CnetBrandLogo';
import { LabCatalog } from './components/LabCatalog';
import { LabPanel } from './components/LabPanel';
import { CapturePanel } from './components/CapturePanel';
import { WlcPanel } from './components/WlcPanel';
import { useNetwork } from './state/network';
import { useStudy } from './state/study';
import { useExam } from './state/exam';
import { usePbq } from './state/pbq';
import { useAiGateway } from './state/aiGateway';
import { useAuth } from './state/auth';
import { findAnyLab, getAllPublicLabs } from './state/customContent';
import { DashboardView } from './features/academy/DashboardView';
import { AiTutorDrawer } from './features/academy/AiTutorDrawer';
import { LoginView, OAuthCallbackView, ResetPasswordView, type AuthMode } from './features/auth/LoginView';
import { AccountView } from './features/auth/AccountView';
import { LegalView } from './features/legal/LegalView';
import { MyLabsView } from './features/mylab/MyLabsView';
import { MyLabWorkspace } from './features/mylab/MyLabWorkspace';
import { UserMenu } from './components/UserMenu';
import { t, useUiPrefs } from './i18n/locale';

const QuestionBankView = lazy(() => import('./features/academy/QuestionBankView').then(m => ({ default: m.QuestionBankView })));
const ExamView = lazy(() => import('./components/ExamView').then(m => ({ default: m.ExamView })));
const PbqView = lazy(() => import('./components/pbq/PbqView').then(m => ({ default: m.PbqView })));
const DataCenterStudio = lazy(() => import('./features/rack/DataCenterStudio').then(m => ({ default: m.DataCenterStudio })));
const AuthoringView = lazy(() => import('./features/academy/AuthoringView').then(m => ({ default: m.AuthoringView })));
const AdminView = lazy(() => import('./features/academy/AdminView').then(m => ({ default: m.AdminView })));

type Route =
  | { view: 'login'; mode: AuthMode; error?: string; next: string }
  | { view: 'oauth'; code: string; next: string }
  | { view: 'reset'; token: string }
  | { view: 'legal'; doc: 'terms' | 'privacy' }
  | { view: 'mylabs' }
  | { view: 'mylab'; id: string }
  | { view: 'account' }
  | { view: 'sandbox' }
  | { view: 'catalog' }
  | { view: 'lab'; id: string }
  | { view: 'exam' }
  | { view: 'pbq' }
  | { view: 'datacenter' }
  | { view: 'dashboard' }
  | { view: 'questions' }
  | { view: 'authoring' }
  | { view: 'admin' };

/** Only in-app hash routes may be used as a post-login destination (no open redirects). */
function safeNext(value: string | null): string {
  return value && /^#\/[\w\-/?=&%.]*$/.test(value) && !/^#\/(login|register|forgot-password|auth|reset-password)\b/.test(value)
    ? value
    : '#/dashboard';
}

function parseHash(hash: string): Route {
  const q = new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '');
  const auth = /^#\/(login|register|forgot-password)\b/.exec(hash);
  if (auth)
    return {
      view: 'login',
      mode: auth[1] === 'register' ? 'register' : auth[1] === 'forgot-password' ? 'forgot' : 'login',
      error: q.get('error') ?? undefined,
      next: safeNext(q.get('next')),
    };
  if (/^#\/auth\/callback\b/.test(hash))
    return {
      view: 'oauth',
      code: q.get('code') ?? '',
      next: safeNext(q.get('next')),
    };
  if (/^#\/reset-password\b/.test(hash)) return { view: 'reset', token: q.get('token') ?? '' };
  if (/^#\/terms\b/.test(hash)) return { view: 'legal', doc: 'terms' };
  if (/^#\/privacy\b/.test(hash)) return { view: 'legal', doc: 'privacy' };
  if (/^#\/account\b/.test(hash)) return { view: 'account' };
  const my = /^#\/my-labs(?:\/([\w-]+))?/.exec(hash);
  if (my) return my[1] ? { view: 'mylab', id: my[1] } : { view: 'mylabs' };
  if (/^#\/datacenter\b/.test(hash)) return { view: 'datacenter' };
  if (/^#\/dashboard\b/.test(hash) || /^#\/overview\b/.test(hash)) return { view: 'dashboard' };
  if (/^#\/courses\b/.test(hash)) return { view: 'catalog' };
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
  const { topology, selectedId, error, capture, removeDevice, loadDemo, clear, openCapture, closeCapture, sendBreak, touch } = useNetwork();
  useNetwork((s) => s.version);
  const { run, results: labResults, start, exit } = useStudy();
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
  const { user, hydrate } = useAuth();
  const { locale, theme, sidebarOpen, setLocale, setTheme, toggleSidebar } = useUiPrefs();
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  const [gui, setGui] = useState(false);
  const [modal, setModal] = useState<{id:string; desktop?:boolean; app?:DesktopApp}>();
  const openDesktop = useCallback((id:string, app?:DesktopApp) => setModal({id,desktop:true,app}),[]);
  useEffect(()=>setModal(undefined),[route]);
  const [consoleMode, setConsoleMode] = useState<'cli' | 'gui'>('cli');
  const [labCollapsed, setLabCollapsed] = useState(false);
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const [saveLabOpen, setSaveLabOpen] = useState(false);

  useEffect(() => {
    if (selectedId) setConsoleCollapsed(false);
  }, [selectedId]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [locale, theme]);

  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => startSimClock(() => routeRef.current.view === 'datacenter'), []);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (route.view === 'lab') {
      if (!findAnyLab(route.id)) go('#/labs');
      else if (run?.lab.id !== route.id) {
        start(route.id);
        // Open a console on the first router/switch so the learner can type straight away.
        const net = useNetwork.getState();
        const first = [...net.topology.devices.values()].find((d) => d.kind === 'router' || d.kind === 'switch');
        if (first) net.select(first.id);
      }
    } else if (run) {
      exit();
    }
  }, [route, run, start, exit]);

  const selected = selectedId ? topology.devices.get(selectedId) : undefined;
  const guiModalDevice = modal ? topology.devices.get(modal.id) : undefined;
  const pcs = selected ? [] : Array.from(topology.devices.values()).filter((d):d is Pc=>d instanceof Pc && d.hasDesktop);
  const inLab = route.view === 'lab' && run;
  const isUpstreamCanvas = route.view === 'sandbox' || route.view === 'lab' || route.view === 'mylab';
  const isActiveTimedExam = (route.view === 'exam' && activeClientExam) || (route.view === 'pbq' && activePbqExam);

  useEffect(() => {
    setRouteAndExamLock(route.view, isActiveTimedExam);
  }, [route.view, isActiveTimedExam, setRouteAndExamLock]);

  const activeLlmProfile = llmProfiles.find((p) => p.id === activeProfileId) ?? llmProfiles[0];

  const navClick = (hash: string) => {
    go(hash);
    if (sidebarOpen) toggleSidebar();
  };

  // Full-screen account pages: sign-in/registration, OAuth hand-off, password reset, legal.
  if (route.view === 'login') {
    return (
      <div className="layout login">
        <LoginView
          key={route.mode}
          initialMode={route.mode}
          oauthError={route.error}
          returnTo={route.next}
          onSuccess={() => go(route.next)}
        />
      </div>
    );
  }
  if (route.view === 'oauth') {
    return (
      <div className="layout login">
        <OAuthCallbackView code={route.code} next={route.next} onFailed={(err) => go(`#/login?error=${err}`)} />
      </div>
    );
  }
  if (route.view === 'reset') {
    return (
      <div className="layout login">
        <ResetPasswordView token={route.token} onDone={() => go('#/login')} />
      </div>
    );
  }
  if (route.view === 'legal') {
    return (
      <div className="layout login">
        <LegalView doc={route.doc} />
      </div>
    );
  }

  const labPassed = labResults.filter((r) => r.status === 'pass').length;

  return (
    <div
      className={`layout ${route.view}${inLab && labCollapsed ? ' lab-collapsed' : ''}${isUpstreamCanvas && consoleCollapsed ? ' console-collapsed' : ''}`}
    >
      <a href="#main-content" className="skip-link">
        {t(locale, 'skipToContent')}
      </a>

      {/* Sleek Single-Row Deep Navy Header */}
      <header className="academy-header">
        <div className="academy-brand">
          <button
            type="button"
            className="nav-menu-btn"
            aria-label={locale === 'vi' ? 'Mở menu điều hướng' : 'Toggle navigation menu'}
            aria-expanded={sidebarOpen}
            data-testid="sidebar-toggle"
            onClick={toggleSidebar}
          >
            <Glyph name="menu" />
          </button>
          <button type="button" className="cnet-brand-link" onClick={() => go('#/dashboard')}>
            <CnetLogoMark size={26} />
            <CnetWordmark />
          </button>
        </div>

        <nav className="tabs" aria-label="Main navigation">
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
            className={route.view === 'questions' ? 'active' : ''}
            aria-current={route.view === 'questions' ? 'page' : undefined}
            onClick={() => go('#/questions')}
          >
            {t(locale, 'navQuestions')}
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

        <div className="header-right-tools">
          {isUpstreamCanvas && (
            <button
              type="button"
              className={capture.open ? 'active' : ''}
              aria-pressed={capture.open} aria-label={t(locale,'capture')} title={t(locale,'capture')}
              onClick={() => (capture.open ? closeCapture() : openCapture(capture.link))}
            >
              <Glyph name="tools"/><span className="capture-label">{t(locale, 'capture')}</span>
            </button>
          )}
          {!examLocked && (
            <button
              type="button"
              className={tutorOpen ? 'active' : ''}
              aria-pressed={tutorOpen}
              data-testid="header-ai-tutor-btn"
              onClick={() => setTutorOpen(!tutorOpen)}
              title={activeLlmProfile ? `AI: ${activeLlmProfile.label}` : 'AI Tutor'}
            >
              <Glyph name="ai" size={15}/> AI
            </button>
          )}
          <button
            type="button"
            data-testid="locale-toggle"
            aria-label={locale === 'vi' ? 'Switch language to English' : 'Chuyển sang Tiếng Việt'}
            onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
          >
            {locale === 'vi' ? 'VI' : 'EN'}
          </button>
          <button
            type="button"
            aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          >
            <Glyph name={theme === 'light' ? 'moon' : 'sun'} />
          </button>
          <UserMenu onNavigate={go} />
        </div>
      </header>

      {/* Collapsible Full Platform Sidebar */}
      {sidebarOpen && (
        <>
          <div className="academy-nav-backdrop" onClick={toggleSidebar} aria-hidden="true" />
          <nav className="academy-nav-drawer" aria-label="Platform Modules">
            <div className="nav-section-label">{locale === 'vi' ? 'Học tập' : 'Learning'}</div>
            <button type="button" className={route.view === 'dashboard' ? 'active' : ''} onClick={() => navClick('#/dashboard')}>
              <span>{t(locale, 'navOverview')}</span>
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

            <div className="nav-section-label">{locale === 'vi' ? 'Thực hành Lab' : 'Network Labs'}</div>
            <button type="button" className={route.view === 'datacenter' ? 'active' : ''} onClick={() => navClick('#/datacenter')}>
              <span>{t(locale, 'navDatacenter')}</span>
              <span className="tag">3D</span>
            </button>
            <button type="button" className={route.view === 'sandbox' ? 'active' : ''} onClick={() => navClick('#/')}>
              <span>{t(locale, 'navStudio')}</span>
            </button>
            <button
              type="button"
              className={route.view === 'catalog' || route.view === 'lab' ? 'active' : ''}
              onClick={() => navClick('#/labs')}
            >
              <span>{t(locale, 'navLabs')}</span>
              <span className="tag">{getAllPublicLabs().length}</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-mylab-btn"
              className={route.view === 'mylabs' || route.view === 'mylab' ? 'active' : ''}
              onClick={() => navClick('#/my-labs')}
            >
              <span>My Lab</span>
              <span className="tag">{user ? (locale === 'vi' ? 'Riêng' : 'Private') : locale === 'vi' ? 'Khách' : 'Guest'}</span>
            </button>

            {user && <div className="nav-section-label">{locale === 'vi' ? 'Tài khoản & Quản trị' : 'Account & Admin'}</div>}
            {user && (
              <button type="button" className={route.view === 'account' ? 'active' : ''} onClick={() => navClick('#/account')}>
                <span>{locale === 'vi' ? 'Tài khoản' : 'Account'}</span>
              </button>
            )}
            {user?.role === 'admin' && (
              <button
                type="button"
                data-testid="sidebar-admin-btn"
                className={route.view === 'admin' || route.view === 'authoring' ? 'active' : ''}
                onClick={() => navClick('#/admin')}
              >
                <span>{locale === 'vi' ? 'Quản trị hệ thống' : 'Admin Portal'}</span>
                <span className="tag">ADMIN</span>
              </button>
            )}
          </nav>
        </>
      )}

      {route.view === 'datacenter' ? (
        <main id="main-content" className="catalog-wrap" style={{ overflow: 'hidden' }}>
          <DataCenterStudio />
        </main>
      ) : route.view === 'dashboard' ? (
        <main id="main-content" className="catalog-wrap">
          <DashboardView onNavigate={go} />
        </main>
      ) : route.view === 'questions' ? (
        <main id="main-content" className="catalog-wrap">
          <QuestionBankView />
        </main>
      ) : route.view === 'authoring' ? (
        <main id="main-content" className="catalog-wrap">
          {user?.role === 'admin' ? <AuthoringView onNavigate={go} /> : <AdminView onNavigate={go} />}
        </main>
      ) : route.view === 'admin' ? (
        <main id="main-content" className="catalog-wrap">
          <AdminView onNavigate={go} />
        </main>
      ) : route.view === 'pbq' ? (
        <main id="main-content" className="catalog-wrap">
          <PbqView />
        </main>
      ) : route.view === 'exam' ? (
        <main id="main-content" className="catalog-wrap">
          <ExamView />
        </main>
      ) : route.view === 'mylabs' ? (
        <main id="main-content" className="catalog-wrap">
          <MyLabsView onOpen={(id) => go(`#/my-labs/${id}`)} />
        </main>
      ) : route.view === 'account' ? (
        <main id="main-content" className="catalog-wrap">
          <AccountView onNavigate={go} />
        </main>
      ) : route.view === 'catalog' ? (
        <main id="main-content" className="catalog-wrap">
          <LabCatalog
            onOpen={(id) => go(`#/labs/${id}`)}
            onOpen3D={(id) => go(`#/datacenter?lab=${id}`)}
            onCreateInSandbox={() => go('#/')}
          />
        </main>
      ) : (
        <>
          {inLab && !labCollapsed && (
            <aside className="lab-panel">
              <LabPanel onBack={() => go('#/labs')} onOpen={(id) => go(`#/labs/${id}`)} onCollapse={() => setLabCollapsed(true)} />
            </aside>
          )}
          <main id="main-content" className="canvas">
            <h1 className="sr-only">{inLab ? run.lab.title : route.view === 'mylab' ? 'My Lab' : 'Sandbox'}</h1>
            {route.view === 'sandbox' && (
              <SandboxToolbar
                onSave={() => setSaveLabOpen(true)}
                onLoadDemo={loadDemo}
                onClear={() => window.confirm(locale === 'vi' ? 'Xóa toàn bộ sơ đồ hiện tại?' : 'Start from an empty canvas?') && clear()}
              />
            )}
            {route.view === 'mylab' && <MyLabWorkspace key={route.id} labId={route.id} onBack={() => go('#/my-labs')} />}

            {error && (
              <div className="sandbox-error-strip" role="alert">
                {error}
              </div>
            )}

            <div className="flow">
              {(labCollapsed && inLab) || consoleCollapsed ? (
                <div className="canvas-float-pills">
                  <div>
                    {inLab && labCollapsed && (
                      <button type="button" className="btn-sm" data-testid="lab-panel-expand-btn" onClick={() => setLabCollapsed(false)}>
                        <Glyph name="collapse" size={16}/> {locale === 'vi' ? 'Đề bài' : 'Briefing'} ({labPassed}/{labResults.length})
                      </button>
                    )}
                  </div>
                  <div>
                    {consoleCollapsed && (
                      <button type="button" className="btn-sm" data-testid="console-expand-btn" onClick={() => setConsoleCollapsed(false)}>
                        ◀ {selected ? selected.hostname : locale === 'vi' ? 'Cấu hình' : 'Config'}
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
              {!guiModalDevice&&<CallOverlay topology={topology} change={touch}/>}
              <TopologyCanvas
                key={inLab ? run.lab.id : route.view === 'mylab' ? `mylab-${route.id}` : 'sandbox'}
                onOpenGui={openDesktop}
              />
            </div>
            {capture.open && <CapturePanel canEdit={!inLab} />}
          </main>

          {!consoleCollapsed && (
            <aside className="console">
              {selected ? (
                <>
                  <div className="console-bar">
                    <span>
                      {selected.hostname} <small>{iconKindOf(selected)}</small>
                    </span>
                    <div className="segmented-control" role="tablist" aria-label="Config Mode">
                      <button
                        type="button"
                        role="tab"
                        data-testid="panel-mode-cli"
                        aria-selected={consoleMode === 'cli'}
                        className={consoleMode === 'cli' ? 'active' : ''}
                        onClick={() => setConsoleMode('cli')}
                      >
                        CLI
                      </button>
                      <button
                        type="button"
                        role="tab"
                        data-testid="panel-mode-gui"
                        aria-selected={consoleMode === 'gui'}
                        className={consoleMode === 'gui' ? 'active' : ''}
                        onClick={() => setConsoleMode('gui')}
                      >
                        GUI
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn-xs"
                      data-testid="sandbox-open-gui-btn"
                      title={locale === 'vi' ? 'Mở cửa sổ cấu hình lớn' : 'Open full GUI modal'}
                      onClick={() => setModal({id:selected.id})}
                    >
                      <Glyph name="expand" size={15}/>
                    </button>
                    {selected instanceof Pc && selected.hasDesktop && selected.powered && (
                      <button type="button" className="btn-xs" title="Desktop" onClick={()=>openDesktop(selected.id)}>
                        <Glyph name="desktop"/>
                      </button>
                    )}
                    {selected instanceof WirelessController && consoleMode === 'cli' && (
                      <button type="button" className="btn-xs" aria-pressed={gui} onClick={() => setGui(!gui)}>
                        {gui ? 'CLI' : 'Web GUI'}
                      </button>
                    )}
                    {selected instanceof Router && consoleMode === 'cli' && (
                      <button
                        type="button"
                        className="btn-xs"
                        aria-label="Send Break"
                        title="Send Break (Ctrl+Break / ROMMON)"
                        onClick={sendBreak}
                      >
                        Break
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
                        <Glyph name="ai" size={15}/> AI
                      </button>
                    )}
                    {!inLab && (
                      <button type="button" className="btn-xs" title={t(locale, 'deleteDevice')} aria-label={t(locale, 'deleteDevice')} onClick={() => removeDevice(selected.id)}>
                        <Glyph name="trash" size={15}/>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-xs"
                      data-testid="console-collapse-btn"
                      title={locale === 'vi' ? 'Thu gọn bảng cấu hình' : 'Collapse config panel'}
                      onClick={() => setConsoleCollapsed(true)}
                    >
                      <Glyph name="collapse" size={16}/>
                    </button>
                  </div>
                  {guiModalDevice===selected ? null : consoleMode === 'gui' ? (
                    <DeviceConfigView key={`inline-gui-${selected.id}`} device={selected} variant="panel" onChanged={() => touch()} />
                  ) : selected instanceof WirelessController && gui ? (
                    <WlcPanel wlc={selected} />
                  ) : (
                    <div className="terminal-shell">
                      <div className="terminal-frame">
                        <DeviceTerminal key={selected.id} device={selected} />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="console-bar">
                    <span><Glyph name="grid" size={16}/>{pcs.length ? (locale==='vi'?'Máy tính':'Computers') : (locale === 'vi' ? 'Thiết bị' : 'Devices')}</span>
                    <button
                      type="button"
                      className="btn-xs"
                      data-testid="console-collapse-btn"
                      title={locale === 'vi' ? 'Thu gọn bảng cấu hình' : 'Collapse config panel'}
                      onClick={() => setConsoleCollapsed(true)}
                    >
                      <Glyph name="collapse" size={16}/>
                    </button>
                  </div>
                  {pcs.length ? <DesktopPreview pcs={pcs} open={openDesktop}/> :
                    <div className="empty"><Glyph name="ip" size={32}/>
                      <strong>{locale === 'vi' ? 'Chọn thiết bị trên sơ đồ' : 'Select a device on the canvas'}</strong>
                    </div>}
                </>
              )}
            </aside>
          )}
        </>
      )}

      {guiModalDevice && <DeviceConfigModal key={guiModalDevice.id} device={guiModalDevice} startDesktop={modal?.desktop} initialApp={modal?.app} onChanged={touch} onClose={() => setModal(undefined)} />}

      <SaveCustomLabModal
        open={saveLabOpen}
        defaultScope={user?.role === 'admin' ? 'admin' : 'personal'}
        onClose={() => setSaveLabOpen(false)}
        onSaved={(labId) => go(`#/labs/${labId}`)}
      />

      <ConnectPortsModal />
      <AiTutorDrawer />
    </div>
  );
}
