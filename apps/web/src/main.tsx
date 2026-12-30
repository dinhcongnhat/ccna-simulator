import { StrictMode, Suspense, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './styles/academy.css';
import './styles/workspace.css';
import './styles/account.css';
import './styles/studio.css';
import './styles/explorer.css';
import './styles/hardware.css';
import './styles/config.css';
import './styles/rack.css';
import './styles/canvas.css';
import './styles/learning.css';
import { SiteHeader } from './components/SiteHeader';
import { Home } from './features/home/Home';
import './styles/onenet.css';
import './styles/room.css';
import './styles/camera.css';
import './styles/header.css';
import './styles/library.css';
import './styles/pages.css';
import './styles/cables.css';
import './styles/scrollbars.css';
import { useAuth } from './state/auth';
import { useUiPrefs } from './i18n/locale';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isAccountPage, parseHash } from './routes';
import { CodeLoad } from './components/PageLoad';
import { lazyPage } from './services/pageLoad';
import { views } from './views';
import { countView, syncGoogle } from './services/analytics';
import { loadSite, useSite } from './state/site';
import { describeView, pageForHash, readPath, setDocumentText } from './seo/pages';

const GuidePage = lazyPage(() => import('./features/guide/GuidePage').then((m) => ({ default: m.GuidePage })));
const AccountPages = lazyPage(() => import('./features/auth/AccountPages').then((m) => ({ default: m.AccountPages })));
// The view is asked for beside the app, not after it: one wait and one percentage, also on a slow line.
const App = lazyPage(async () => {
  const view = views[parseHash(currentRoute()).view as keyof typeof views] as (() => Promise<unknown>) | undefined;
  const [app] = await Promise.all([import('./App'), view?.().catch(() => undefined)]);
  return { default: app.App };
});

/** A link that is pointed at or touched is about to be followed: its code starts on the way before the click. */
function fetchAhead(e: Event) {
  const link = e.target instanceof Element ? e.target.closest('a') : null;
  if (!link || link.origin !== window.location.origin) return;
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const hash = link.hash || readPath(link.pathname).hash;
  if (!hash || hash === '#/home' || isAccountPage(hash)) return;
  const view = views[parseHash(hash).view as keyof typeof views] as (() => Promise<unknown>) | undefined;
  // Asked again it costs nothing: the browser keeps the modules it has.
  void import('./App').catch(() => {});
  void view?.().catch(() => {});
}
for (const type of ['pointerover', 'focusin', 'touchstart']) document.addEventListener(type, fetchAhead, { passive: true });

function subscribeHash(update: () => void) {
  const change = () => {
    // Moving on from a page with its own address: `/labs#/exam` would name two views at once.
    const { root } = readPath(window.location.pathname);
    if (window.location.hash && root !== window.location.pathname) window.history.replaceState(window.history.state, '', root + window.location.hash);
    update();
  };
  window.addEventListener('hashchange', change);
  // Going back to `/labs` changes the path as well, which is not a hashchange.
  window.addEventListener('popstate', update);
  return () => {
    window.removeEventListener('hashchange', change);
    window.removeEventListener('popstate', update);
  };
}

// Public sections and labs also have an address of their own, served as static HTML (scripts/render-pages.mjs).
function currentRoute() {
  return window.location.hash || readPath(window.location.pathname).hash;
}

function Entry() {
  const hash = useSyncExternalStore(subscribeHash, currentRoute);
  const { locale, theme } = useUiPrefs();
  const hydrate = useAuth((s) => s.hydrate);

  useEffect(() => {
    // The callback is replacing the session. Do not race it with the previous token's profile request.
    if (!window.location.hash.startsWith('#/auth/callback')) void hydrate();
  }, [hydrate]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [locale, theme]);

  // A single lab is named by the app, which has the catalog.
  useEffect(() => {
    if (!/^#\/labs\/[\w-]/.test(hash)) setDocumentText(describeView(hash, locale), locale, pageForHash(hash));
  }, [hash, locale]);

  useEffect(() => void loadSite(), []);
  const analytics = useSite(s => s.analytics);
  useEffect(() => {
    countView(hash, describeView(hash, locale).title, locale);
    syncGoogle(analytics);
  }, [hash, locale, analytics]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === 'onl:analytics') syncGoogle(analytics);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [analytics]);

  // A hash route is a new page, including when it was opened from the footer.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [hash]);

  // Keep the simulator, terminal and assessment bundles off the public page.
  if (!hash || hash === '#/home') return <Home />;
  return (
    <>
      <link
        href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&display=swap"
        rel="stylesheet"
      />
      <Suspense
        fallback={
          <div className="cnet-home">
            <SiteHeader />
            <CodeLoad label={/^#\/labs\/[\w-]/.test(hash) ? ['Đang mở lab…', 'Opening the lab…'] : undefined} />
          </div>
        }
      >
        {isAccountPage(hash) ? <AccountPages hash={hash} />
          : hash.split('?')[0] === '#/packet-tracer-alternative' ? <GuidePage id="packet-tracer-alternative" />
          : <App hash={hash} />}
      </Suspense>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary page area={['Trang web', 'The page']}>
    <Suspense
      fallback={
        <CodeLoad />
      }
    >
      <Entry />
    </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
