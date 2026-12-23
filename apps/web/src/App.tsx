import { labPageTitle, labText } from './seo/labs';
import { setDocumentText } from './seo/pages';
import { Navigation, ResizeConsole } from './components/Navigation';
import { LearningPath } from './features/academy/LearningPath';
import { History, MixedExam, useMixedHistory } from './features/academy/MixedExam';
import {CallOverlay} from './features/devices/phone/CallOverlay';
import { DesktopPreview, type DesktopApp } from './features/devices/pc/Desktop';
import { Glyph } from './components/Glyph';
import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pc, Router, WirelessController } from '@ccna-sim/engine';
import { TopologyCanvas } from './components/TopologyCanvas';
import { startSimClock } from './state/clock';
import { DeviceTerminal } from './components/DeviceTerminal';
import { baseIcon } from './components/DeviceIcon';
import { DeviceConfigModal } from './components/DeviceConfigModal';
import { DeviceConfigView } from './components/DeviceConfigView';
import { SaveCustomLabModal } from './components/SaveCustomLabModal';
import { SandboxToolbar } from './components/SandboxToolbar';
import { ConnectPortsModal } from './components/ConnectPortsModal';
import { SiteHeader } from './components/SiteHeader';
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
import { findAnyLab } from './state/customContent';
import { DashboardView } from './features/academy/DashboardView';
import { AiTutorDrawer } from './features/academy/AiTutorDrawer';
import { LoginView, OAuthCallbackView, ResetPasswordView, type AuthMode } from './features/auth/LoginView';
import { AccountView } from './features/auth/AccountView';
import { LegalView } from './features/legal/LegalView';
import { MyLabsView } from './features/mylab/MyLabsView';
import { MyLabWorkspace } from './features/mylab/MyLabWorkspace';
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
  | { view: 'courses'; stage?: string }
  | { view: 'history' }
  | { view: 'mixed'; id: string }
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
  const course = /^#\/courses(?:\/([\w-]+))?/.exec(hash);
  if (course) return { view:'courses',stage:course[1] };
  if (/^#\/history\b/.test(hash)) return { view:'history' };
  const mixed = /^#\/exam\/([a-f0-9-]+)$/i.exec(hash);
  if (mixed) return {view:'mixed',id:mixed[1]!};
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

export function App({ hash }: { hash: string }) {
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
  const { user } = useAuth();
  const { locale } = useUiPrefs();
  const route = useMemo(() => parseHash(hash), [hash]);
  const [width,setWidth]=useState<number>();
  const [mobile,setMobile]=useState('canvas');
  const [contextBar,setContextBar]=useState<HTMLDivElement|null>(null);
  const [gui, setGui] = useState(false);
  const [modal, setModal] = useState<{id:string; desktop?:boolean; app?:DesktopApp}>();
  const openDesktop = useCallback((id:string, app?:DesktopApp) => setModal({id,desktop:true,app}),[]);
  useEffect(()=>setModal(undefined),[route]);
  const [consoleMode, setConsoleMode] = useState<'cli' | 'gui'>('cli');
  const [labCollapsed, setLabCollapsed] = useState(false);
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const [saveLabOpen, setSaveLabOpen] = useState(false);

  const automaticSelection=useRef<string|undefined>(undefined);
  useEffect(() => {
    if (selectedId) {
      setConsoleCollapsed(false);
      setMobile(automaticSelection.current===selectedId?'brief':'cli');
      automaticSelection.current=undefined;
    }
  }, [selectedId]);

  // My Lab copies the Sandbox, so it has to be there for it as well.
  const sandboxReady = useNetwork((s) => s.ready);
  useLayoutEffect(() => {
    if (!sandboxReady && !run && (route.view === 'sandbox' || route.view === 'mylabs')) loadDemo();
  }, [sandboxReady, run, route.view, loadDemo]);

  const openLab = route.view === 'lab' ? run?.lab : undefined;
  useEffect(() => {
    if (!openLab) return;
    const { title, summary } = labText(openLab, locale);
    setDocumentText({ title: labPageTitle(title, locale), description: summary });
  }, [openLab, locale]);

  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => startSimClock(() => routeRef.current.view === 'datacenter'), []);

  useEffect(() => {
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  }, [route]);

  // Restore the parked sandbox when leaving the workspace for the public homepage.
  useEffect(() => () => {
    if (!window.location.hash || window.location.hash === '#/home') exit();
  }, [exit]);

  useEffect(() => {
    if (route.view === 'lab') {
      if (!findAnyLab(route.id)) go('#/labs');
      else if (run?.lab.id !== route.id) {
        start(route.id);
        // Open a console on the first router/switch so the learner can type straight away.
        const net = useNetwork.getState();
        const first = [...net.topology.devices.values()].find((d) => d.kind === 'router' || d.kind === 'switch');
        if (first) {automaticSelection.current=first.id;net.select(first.id);}
      }
    } else if (run) {
      exit();
    }
  }, [route, run, start, exit]);

  useEffect(()=>{
    setMobile(route.view==='lab'?'brief':'canvas');
    setConsoleCollapsed(false);
    setLabCollapsed(false);
    setConsoleMode('cli');
  },[route]);
  const selected = selectedId ? topology.devices.get(selectedId) : undefined;
  const guiModalDevice = modal ? topology.devices.get(modal.id) : undefined;
  const pcs = selected ? [] : Array.from(topology.devices.values()).filter((d):d is Pc=>d instanceof Pc && d.hasDesktop);
  const inLab = route.view === 'lab' && run;
  const labHome=run?.lab.id.startsWith('sl-')?'#/courses/'+(run.lab.domain==='1.0'?'cli':run.lab.domain==='2.0'?'switching':'routing'):'#/labs';
  const isUpstreamCanvas = route.view === 'sandbox' || route.view === 'lab' || route.view === 'mylab';
  const vi=locale==='vi';
  const {active}=useMixedHistory(route.view);
  const isActiveTimedExam = !!active || route.view==='mixed' || (route.view === 'exam' && activeClientExam) || (route.view === 'pbq' && activePbqExam);

  useEffect(() => {
    setRouteAndExamLock(route.view, isActiveTimedExam);
  }, [route.view, isActiveTimedExam, setRouteAndExamLock]);

  const activeLlmProfile = llmProfiles.find((p) => p.id === activeProfileId) ?? llmProfiles[0];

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
        <OAuthCallbackView code={route.code} next={route.next} onFailed={(err) => window.location.replace(`#/login?error=${err}&next=${encodeURIComponent(route.next)}`)} />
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
      data-pane={mobile}
      style={{'--cli-width':width ? width+'px' : inLab ? '34vw' : '480px'} as React.CSSProperties}
      className={`layout ${route.view}${inLab && labCollapsed ? ' lab-collapsed' : ''}${isUpstreamCanvas && consoleCollapsed ? ' console-collapsed' : ''}`}
    >
      <a
        href="#main-content"
        className="skip-link"
        onClick={(e) => {
          // The hash is the route: following this link would leave the page.
          e.preventDefault();
          const main = document.getElementById('main-content');
          if (main) main.tabIndex = -1;
          main?.focus();
        }}
      >
        {t(locale, 'skipToContent')}
      </a>

      <div className="site-chrome">
        <div className="cnet-home">
          <SiteHeader key={route.view} view={route.view} tools={<>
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
          {!examLocked && !isActiveTimedExam && (
            <button
              type="button"
              className={tutorOpen ? 'active' : ''}
              aria-pressed={tutorOpen}
              data-testid="header-ai-tutor-btn"
              onClick={() => setTutorOpen(!tutorOpen)}
              aria-label="AI Tutor" title={activeLlmProfile ? `AI: ${activeLlmProfile.label}` : 'AI Tutor'}
            >
              <Glyph name="ai" size={17}/><span>AI</span>
            </button>
          )}
          </>} />
        </div>
        {route.view==='mylab' && <div ref={setContextBar} className="work-context"/>}
        {inLab && <progress className="work-progress" value={labPassed} max={labResults.length||1} aria-label={vi?'Tiến độ':'Progress'}/>}
      </div>
      {route.view === 'datacenter' ? (
        <main id="main-content" className="catalog-wrap" style={{ overflow: 'hidden' }}>
          <DataCenterStudio />
        </main>
      ) : route.view === 'dashboard' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <DashboardView onNavigate={go} />
        </main>
      ) : route.view === 'courses' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <LearningPath stage={route.stage}/>
        </main>
      ) : route.view === 'history' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <History/>
        </main>
      ) : route.view === 'mixed' ? (
        <main id="main-content" className="catalog-wrap"><MixedExam key={route.id} id={route.id}/></main>
      ) : route.view === 'questions' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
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
          <Navigation view={route.view}/>
          <PbqView />
        </main>
      ) : route.view === 'exam' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <ExamView />
        </main>
      ) : route.view === 'mylabs' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <MyLabsView onOpen={(id) => go(`#/my-labs/${id}`)} />
        </main>
      ) : route.view === 'account' ? (
        <main id="main-content" className="catalog-wrap">
          <AccountView onNavigate={go} />
        </main>
      ) : route.view === 'catalog' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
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
              <LabPanel onBack={() => go(labHome)} onOpen={(id) => go(`#/labs/${id}`)} onCollapse={() => {setLabCollapsed(true);setMobile('canvas')}} />
            </aside>
          )}
          <main id="main-content" className="canvas">
            <h1 className="sr-only">{inLab ? labText(run.lab, locale).title : route.view === 'mylab' ? 'My Lab' : 'Sandbox'}</h1>
            {route.view === 'sandbox' && (
              <SandboxToolbar
                onSave={() => setSaveLabOpen(true)}
                onLoadDemo={loadDemo}
                onClear={() => window.confirm(locale === 'vi' ? 'Xóa toàn bộ sơ đồ hiện tại?' : 'Start from an empty canvas?') && clear()}
              />
            )}
            {route.view === 'mylab' && <MyLabWorkspace contextBar={contextBar} key={route.id} labId={route.id} onBack={() => go('#/my-labs')} />}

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
              <TopologyCanvas visible={mobile==='canvas'} readOnly={!!inLab && run.lab.kind!=='challenge'}
                key={inLab ? run.lab.id : route.view === 'mylab' ? `mylab-${route.id}` : 'sandbox'}
                onOpenGui={openDesktop}
              />
            </div>
            {capture.open && <CapturePanel canEdit={!inLab} />}
          </main>

          {!consoleCollapsed && (
            <aside className="console">
              <ResizeConsole onResize={w=>setWidth(Math.max(330,Math.min(800,w)))}/>
              {inLab && <div className="console-targets" role="tablist" aria-label="Consoles">
                {[...topology.devices.values()].map(device=><button role="tab" key={device.id} aria-selected={selectedId===device.id}
                  onClick={()=>{useNetwork.getState().select(device.id);setConsoleMode('cli');setMobile('cli')}}>{device.hostname}</button>)}
              </div>}
              {selected ? (
                <>
                  <div className="console-bar">
                    <span>
                      {selected.hostname} <small>{baseIcon(selected)}</small>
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
                      onClick={() => {setConsoleCollapsed(true); setMobile('canvas')}}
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
                      onClick={() => {setConsoleCollapsed(true); setMobile('canvas')}}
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

      {isUpstreamCanvas && <nav className="mobile-panes">
        {inLab&&<button aria-pressed={mobile==='brief'} onClick={()=>{setLabCollapsed(false);setMobile('brief')}}>{vi?'Đề bài':'Tasks'}</button>}
        <button aria-pressed={mobile==='canvas'} onClick={()=>setMobile('canvas')}>{vi?'Sơ đồ':'Topology'}</button>
        <button aria-pressed={mobile==='cli'&&consoleMode==='cli'} onClick={()=>{setConsoleCollapsed(false);setConsoleMode('cli');setMobile('cli')}}>CLI</button>
        <button aria-pressed={mobile==='cli'&&consoleMode==='gui'} onClick={()=>{setConsoleCollapsed(false);setConsoleMode('gui');setMobile('cli')}}>{vi?'Cấu hình':'Config'}</button>
      </nav>}
      {guiModalDevice && <DeviceConfigModal key={guiModalDevice.id} device={guiModalDevice} startDesktop={modal?.desktop} initialApp={modal?.app} onChanged={touch} onClose={() => setModal(undefined)} />}

      <SaveCustomLabModal
        open={saveLabOpen}
        defaultScope={user?.role === 'admin' ? 'admin' : 'personal'}
        onClose={() => setSaveLabOpen(false)}
        onSaved={(labId) => go(`#/labs/${labId}`)}
      />

      <ConnectPortsModal />
      {!isActiveTimedExam && <AiTutorDrawer />}
    </div>
  );
}
