import { API_BASE } from './apiClient';
import { SITE } from '../seo/pages';

const VISITOR = 'onl:visitor';
const CONSENT = 'onl:analytics';

/**
 * The name under which a view is counted, or undefined for views that are not. Names never carry what is
 * private in an address: sign-in codes, reset tokens, ids of attempts and of labs people made themselves.
 */
export function viewName(hash: string): string | undefined {
  const path = hash.split('?')[0]!.replace(/^#\/?/, '').replace(/\/$/, '');
  if (!hash || path === 'home') return 'home';
  if (!path) return 'sandbox';
  const [view, id] = path.split('/') as [string, string?];
  if (['admin', 'authoring', 'auth', 'reset-password'].includes(view)) return undefined;
  const known = /^(labs|my-labs|textbooks|courses|exam|questions|pbq|datacenter|dashboard|overview|history|account|login|register|forgot-password|terms|privacy)$/;
  if (!known.test(view)) return undefined;
  if (!id) return view;
  if (view === 'exam') return 'exam/attempt';
  if (view === 'my-labs' || /^(my|adm-view)-/.test(id)) return 'my-labs/open';
  if (view === 'textbooks' && id.startsWith('term-')) return view;
  const name = `${view}/${id.toLowerCase().replace(/\.pdf$/, '')}`.replace(/[^a-z0-9/-]/g, '-');
  return ['labs', 'textbooks', 'courses'].includes(view) ? name.slice(0, 80) : view;
}

/** A random number that lives for one day: it tells two visitors apart, not who they are. */
function visitor(): string {
  const day = new Date().toDateString();
  try {
    const kept = JSON.parse(localStorage.getItem(VISITOR) ?? 'null') as { id: string; day: string } | null;
    if (kept?.day === day) return kept.id;
    const id = crypto.randomUUID();
    localStorage.setItem(VISITOR, JSON.stringify({ id, day }));
    return id;
  } catch {
    return (memory ??= crypto.randomUUID());
  }
}
let memory: string | undefined;

type Choice = 'yes' | 'no' | undefined;
export function choice(): Choice {
  try {
    const kept = localStorage.getItem(CONSENT);
    return kept === 'yes' || kept === 'no' ? kept : undefined;
  } catch {
    return 'no';
  }
}

type Tagged = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
let running = '';
let shown: { name: string; title: string } | undefined;

function page(name: string, title: string) {
  const w = window as Tagged;
  // The address is made from the name of the view, never read from the browser.
  const at = { page_location: `${SITE}/${name === 'home' ? '' : name}`, page_title: title };
  w.gtag?.('set', at);
  w.gtag?.('event', 'page_view', at);
}

/** Starts Google Analytics, once, and only for visitors who agreed. */
export function startGoogle(id: string) {
  if (running || !id || choice() !== 'yes' || !shown) return;
  running = id;
  const w = window as Tagged;
  w.dataLayer = w.dataLayer ?? [];
  // Google reads the arguments object itself; an array is ignored.
  w.gtag = function () {
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  w.gtag('js', new Date());
  w.gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
  page(shown.name, shown.title);
  const tag = document.createElement('script');
  tag.async = true;
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
  document.head.append(tag);
}

export function choose(value: 'yes' | 'no', id: string) {
  try {
    localStorage.setItem(CONSENT, value);
  } catch {
    // Without storage nothing is agreed to.
  }
  if (value === 'yes') return startGoogle(id);
  if (!running) return;
  // The script cannot be taken back out of the page: its cookies go and the page starts without it.
  for (const name of document.cookie.split(';').map((c) => c.split('=')[0]!.trim()).filter((n) => /^_ga/.test(n)))
    for (const domain of ['', '; domain=' + location.hostname, '; domain=.' + location.hostname]) document.cookie = `${name}=; max-age=0; path=/${domain}`;
  location.reload();
}

let first = true;
/** Counts a view on our own server, without cookies, and tells Google Analytics when it runs. */
export function countView(hash: string, title: string, locale: string) {
  const name = viewName(hash);
  if (!name || name === shown?.name) return;
  shown = { name, title };
  if (running) page(name, title);
  if (navigator.webdriver) return;
  let from: string | undefined;
  try {
    const host = first && document.referrer ? new URL(document.referrer).hostname : '';
    if (host && host !== location.hostname) from = host;
  } catch {
    // An odd referrer is no referrer.
  }
  first = false;
  void fetch(API_BASE + '/visits', {
    method: 'POST',
    keepalive: true,
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ view: name, from, visitor: visitor(), phone: matchMedia('(max-width: 640px)').matches, language: locale }),
  }).catch(() => {});
}
