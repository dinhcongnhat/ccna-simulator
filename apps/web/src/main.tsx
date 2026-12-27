import { lazy, StrictMode, Suspense, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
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
import { isAccountPage } from './routes';
import { Consent } from './components/Consent';
import { countView } from './services/analytics';
import { loadSite } from './state/site';
import { describeView, pageForHash, readPath, setDocumentText } from './seo/pages';

const AccountPages = lazy(() => import('./features/auth/AccountPages').then((m) => ({ default: m.AccountPages })));
const App = lazy(() => import('./App').then((m) => ({ default: m.App })));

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

  // A single lab is named by the app, which has the catalog; the legal pages name themselves.
  useEffect(() => {
    if (!/^#\/(labs\/|terms|privacy)/.test(hash)) setDocumentText(describeView(hash, locale), locale, pageForHash(hash));
  }, [hash, locale]);

  useEffect(() => void loadSite(), []);
  useEffect(() => countView(hash, describeView(hash, locale).title, locale), [hash, locale]);

  // A hash route is a new page, including when it was opened from the footer.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [hash]);

  // Keep the simulator, terminal and assessment bundles off the public page.
  if (!hash || hash === '#/home') return <><Home /><Consent hash={hash} /></>;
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
            <progress className="page-load" aria-label={locale === 'vi' ? 'Đang tải' : 'Loading'} />
          </div>
        }
      >
        {isAccountPage(hash) ? <AccountPages hash={hash} /> : <App hash={hash} />}
      </Suspense>
      <Consent hash={hash} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary page area={['Trang web', 'The page']}>
    <Suspense
      fallback={
        <div role="status" className="route-progress">
          <progress />
        </div>
      }
    >
      <Entry />
    </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
