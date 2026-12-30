import { labMetadata, labText, publicLabs } from './seo/labs';
import { describeView, setDocumentText } from './seo/pages';
import { Navigation, ResizeConsole } from './components/Navigation';
import { LearningPath } from './features/academy/LearningPath';
import { History, MixedExam, useMixedHistory } from './features/academy/MixedExam';
import {CallOverlay} from './features/devices/phone/CallOverlay';
import { DesktopPreview, type DesktopApp } from './features/devices/pc/DesktopPreview';
import { Glyph } from './components/Glyph';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pc, Router, WirelessController } from '@ccna-sim/engine';
import { TopologyCanvas } from './components/TopologyCanvas';
import { startSimClock } from './state/clock';
import { DeviceTerminal } from './components/DeviceTerminal';
import { baseIcon } from './components/DeviceIcon';
import { DeviceConfigModal, DeviceConfigView, warmDeviceWindows } from './components/DeviceWindow';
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
import { useNori, useNoriContext } from './features/nori/store';
import { canvasScene } from './features/nori/scenes';
import { NoriPanel } from './features/nori/NoriPanel';
import { useAuth } from './state/auth';
import { findAnyLab, useCustomContent } from './state/customContent';
import { useSite } from './state/site';
import { EditingStrip } from './features/admin/EditingStrip';
import { DashboardView } from './features/academy/DashboardView';
import { AccountView } from './features/auth/AccountView';
import { MyLabsView } from './features/mylab/MyLabsView';
import { MyLabWorkspace } from './features/mylab/MyLabWorkspace';
import { t, useUiPrefs } from './i18n/locale';
import { ErrorBoundary } from './components/ErrorBoundary';
import { exportCanvas, exportRoom } from './state/exportWork';
import { parseHash } from './routes';
import { PageLoad } from './components/PageLoad';
import { afterPaint, lazyPage } from './services/pageLoad';
import { views } from './views';

const Textbooks = lazyPage(views.textbooks);
const QuestionBankView = lazyPage(views.questions);
const ExamView = lazyPage(views.exam);
const PbqView = lazyPage(views.pbq);
const DataCenterStudio = lazyPage(views.datacenter);
const AuthoringView = lazyPage(views.authoring);
const AdminView = lazyPage(views.admin);

function go(hash: string) {
  window.location.hash = hash;
}

export function App({ hash }: { hash: string }) {
  const { topology, selectedId, error, capture, removeDevice, loadDemo, clear, openCapture, closeCapture, sendBreak, touch } = useNetwork();
  useNetwork((s) => s.version);
  const { run, results: labResults, start, exit } = useStudy();
  const activeClientExam = useExam((s) => Boolean(s.exam && !s.result));
  const activePbqExam = usePbq((s) => Boolean(s.session?.mode === 'exam' && !s.session.result));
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

  // Only published definitions can supply metadata, even while a different run is parked.
  const labId = route.view === 'lab' ? route.id : undefined;
  useEffect(() => {
    if (!labId) return;
    const lab = publicLabs(locale).find(entry => entry.id === labId);
    if (lab) setDocumentText(labMetadata(lab, locale), locale, 'labs/' + labId);
    else setDocumentText(describeView('#/labs/', locale), locale, undefined);
  }, [labId, locale]);

  const routeRef = useRef(route);
  routeRef.current = route;
  const drawing = route.view === 'sandbox' || route.view === 'lab' || route.view === 'mylab';
  useEffect(() => (drawing ? warmDeviceWindows() : undefined), [drawing]);
  useEffect(() => startSimClock(() => routeRef.current.view === 'datacenter'), []);

  useEffect(() => {
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  }, [route]);

  // Restore the parked sandbox when leaving the workspace for the public homepage.
  useEffect(() => () => {
    if (!window.location.hash || window.location.hash === '#/home') exit();
  }, [exit]);

  // Opening a lab takes three steps: its definition is there, its network is built, the diagram is drawn.
  const [shownLab, setShownLab] = useState<string>();
  // Opened by its address, the files of the app were counted up to 99% just before: the number does not go back.
  const [direct] = useState(route.view === 'lab');
  const siteReady = useSite((s) => s.ready);
  // An administrator may still open what learners do not see.
  const closed = useCustomContent((s) => route.view === 'lab' && s.hiddenBuiltinLabIds.includes(route.id)) && user?.role !== 'admin';
  useEffect(() => {
    if (route.view === 'lab') {
      // A lab administrators added is known once their content arrived.
      if (!findAnyLab(route.id) || closed) { if (siteReady) go('#/labs'); }
      // Building the network of a large lab keeps the browser busy: the loading screen has to be on the screen before.
      else if (run?.lab.id !== route.id) return afterPaint(() => {
        start(route.id);
        // Open a console on the first router/switch so the learner can type straight away.
        const net = useNetwork.getState();
        const first = [...net.topology.devices.values()].find((d) => d.kind === 'router' || d.kind === 'switch');
        if (first) {automaticSelection.current=first.id;net.select(first.id);}
      });
      else return afterPaint(() => setShownLab(route.id));
    } else if (run) {
      exit();
    }
  }, [route, run, start, exit, siteReady, closed]);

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
  const opening = route.view !== 'lab' || (run?.lab.id === route.id && shownLab === route.id) ? undefined : run?.lab.id === route.id ? 67 : findAnyLab(route.id) ? 33 : 0;
  const labHome=run?.lab.id.startsWith('sl-')?'#/courses/'+(run.lab.domain==='1.0'?'cli':run.lab.domain==='2.0'?'switching':'routing'):'#/labs';
  const isUpstreamCanvas = route.view === 'sandbox' || route.view === 'lab' || route.view === 'mylab';
  const vi=locale==='vi';
  const exams = useMixedHistory(route.view);
  const { active } = exams;
  const isActiveTimedExam = !!active || route.view==='mixed' || (route.view === 'exam' && activeClientExam) || (route.view === 'pbq' && activePbqExam);

  useLayoutEffect(() => {
    useNori.getState().lock('page', isActiveTimedExam);
  }, [isActiveTimedExam]);
  // My Lab knows its own goals and speaks for itself.
  useNoriContext(isActiveTimedExam ? undefined : inLab ? canvasScene(run) : route.view === 'sandbox' ? canvasScene(undefined) : undefined);

  // On a laptop the briefing folds while Nori is open, so that the diagram and the console keep their room.
  const noriOpen = useNori((s) => s.open);
  const folded = useRef<'brief' | 'console'>(undefined);
  useEffect(() => {
    if (noriOpen && inLab && window.innerWidth > 960 && window.innerWidth < 1500) {
      // A question of the briefing itself stays in view: the console makes room instead.
      const part = useNori.getState().pinned?.place === 'question' ? 'console' : 'brief';
      if (part === 'brief' ? labCollapsed : consoleCollapsed) return;
      folded.current = part;
      (part === 'brief' ? setLabCollapsed : setConsoleCollapsed)(true);
    } else if (!noriOpen && folded.current) {
      (folded.current === 'brief' ? setLabCollapsed : setConsoleCollapsed)(false);
      folded.current = undefined;
    }
    // Only opening and closing count: what the learner folds in between is theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noriOpen, Boolean(inLab)]);
  // On a phone Nori covers the page, so it goes when the page changes.
  useEffect(() => {
    if (window.innerWidth <= 640 && !hash.includes('tutor=nori')) useNori.getState().show(false);
  }, [hash]);

  useEffect(() => {
    if (hash !== '#/?tutor=nori' || isActiveTimedExam) return;
    useNori.getState().set({ view: 'chat' });
    useNori.getState().show(true);
  }, [hash, isActiveTimedExam]);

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
          <SiteHeader key={route.view} view={route.view} tools={isUpstreamCanvas && (
            <button
              type="button"
              className="site-tool"
              aria-pressed={capture.open} aria-label={t(locale,'capture')} title={t(locale,'capture')}
              onClick={() => (capture.open ? closeCapture() : openCapture(capture.link))}
            >
              <Glyph name="tools" size={18}/>
            </button>
          )} />
        </div>
        {route.view==='mylab' && <div ref={setContextBar} className="work-context"/>}
        {inLab && <progress className="work-progress" value={labPassed} max={labResults.length||1} aria-label={vi?'Tiến độ':'Progress'}/>}
      </div>
      {opening !== undefined && <div className="lab-opening"><PageLoad label={['Đang mở lab…', 'Opening the lab…']} percent={direct && !shownLab ? 99 : opening} /></div>}
      <ErrorBoundary area={['Trang này', 'This page']} resetKey={hash} onExport={route.view === 'datacenter' ? exportRoom : isUpstreamCanvas ? exportCanvas : undefined}>
      {route.view === 'datacenter' ? (
        <main id="main-content" className="catalog-wrap" style={{ overflow: 'hidden' }}>
          <DataCenterStudio />
        </main>
      ) : route.view === 'dashboard' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <DashboardView onNavigate={go} active={active} />
        </main>
      ) : route.view === 'textbooks' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <Textbooks bookId={route.bookId} />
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
          {user?.role === 'admin' ? <AuthoringView onNavigate={go} /> : <AdminView />}
        </main>
      ) : route.view === 'admin' ? (
        <main id="main-content" className="catalog-wrap">
          <AdminView tab={route.tab} />
        </main>
      ) : route.view === 'pbq' ? (
        <main id="main-content" className="catalog-wrap">
          {!isActiveTimedExam && <Navigation view={route.view}/>}
          <PbqView />
        </main>
      ) : route.view === 'exam' ? (
        <main id="main-content" className="catalog-wrap">
          {!isActiveTimedExam && <Navigation view={route.view}/>}
          <ExamView />
        </main>
      ) : route.view === 'mylabs' ? (
        <main id="main-content" className="catalog-wrap">
          <Navigation view={route.view}/>
          <MyLabsView onOpen={(id) => go(`#/my-labs/${id}`)} />
        </main>
      ) : route.view === 'account' ? (
        <main id="main-content" className="catalog-wrap">
          <AccountView onNavigate={go} history={exams.history} progress={route.progress} />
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
              <ErrorBoundary area={['Đề bài', 'The briefing']} resetKey={hash}>
                <LabPanel onBack={() => go(labHome)} onOpen={(id) => go(`#/labs/${id}`)} onCollapse={() => {setLabCollapsed(true);setMobile('canvas')}} />
              </ErrorBoundary>
            </aside>
          )}
          <main id="main-content" className="canvas">
            <h1 className="sr-only">{inLab ? labText(run.lab, locale).title : t(locale, route.view === 'mylab' ? 'navPersonal' : 'navStudio')}</h1>
            {route.view === 'sandbox' && (
              <SandboxToolbar
                onSave={() => setSaveLabOpen(true)}
                onLoadDemo={loadDemo}
                onClear={() => window.confirm(locale === 'vi' ? 'Xóa toàn bộ sơ đồ hiện tại?' : 'Start from an empty canvas?') && clear()}
              />
            )}
            {route.view === 'sandbox' && user?.role === 'admin' && <EditingStrip onSave={() => setSaveLabOpen(true)} />}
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
            {capture.open && <ErrorBoundary area={['Bảng bắt gói', 'The capture panel']}><CapturePanel canEdit={!inLab} /></ErrorBoundary>}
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
                    <ErrorBoundary area={['Bảng cấu hình', 'The configuration panel']} resetKey={selected.id} onExport={exportCanvas}><DeviceConfigView key={`inline-gui-${selected.id}`} device={selected} variant="panel" onChanged={() => touch()} /></ErrorBoundary>
                  ) : selected instanceof WirelessController && gui ? (
                    <ErrorBoundary area={['Web GUI', 'The web GUI']} resetKey={selected.id}><WlcPanel wlc={selected} /></ErrorBoundary>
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

      </ErrorBoundary>

      {isUpstreamCanvas && <nav className="mobile-panes">
        {inLab&&<button aria-pressed={mobile==='brief'} onClick={()=>{setLabCollapsed(false);setMobile('brief')}}>{vi?'Đề bài':'Tasks'}</button>}
        <button aria-pressed={mobile==='canvas'} onClick={()=>setMobile('canvas')}>{vi?'Sơ đồ':'Topology'}</button>
        <button aria-pressed={mobile==='cli'&&consoleMode==='cli'} onClick={()=>{setConsoleCollapsed(false);setConsoleMode('cli');setMobile('cli')}}>CLI</button>
        <button aria-pressed={mobile==='cli'&&consoleMode==='gui'} onClick={()=>{setConsoleCollapsed(false);setConsoleMode('gui');setMobile('cli')}}>{vi?'Cấu hình':'Config'}</button>
        {!isActiveTimedExam&&<button data-testid="pane-nori" onClick={()=>useNori.getState().show(true)}>Nori</button>}
      </nav>}
      {guiModalDevice && <ErrorBoundary floating area={['Cửa sổ thiết bị', 'The device window']} resetKey={guiModalDevice.id} onExport={exportCanvas}><DeviceConfigModal key={guiModalDevice.id} device={guiModalDevice} startDesktop={modal?.desktop} initialApp={modal?.app} onChanged={touch} onClose={() => setModal(undefined)} /></ErrorBoundary>}

      {saveLabOpen && <SaveCustomLabModal
        onClose={() => setSaveLabOpen(false)}
        onSaved={(labId) => go(`#/labs/${labId}`)}
      />}

      <ConnectPortsModal />
      {!isActiveTimedExam && <ErrorBoundary floating area={['Nori', 'Nori']} resetKey={hash}><NoriPanel /></ErrorBoundary>}
    </div>
  );
}
