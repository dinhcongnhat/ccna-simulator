import { Assembler, dataUrl, resolve, type Load, type Resource } from './assemble';

/** What the page sees of the lab, and what it may ask of the window around it. */
export interface PageOptions {
  /** Its address in the lab. */
  url: string;
  load: Load;
  /** Opens another address in this window. */
  go: (url: string) => void;
  vi: boolean;
  /** Whose storage it uses: a computer of the lab. Nothing is kept without one. */
  owner?: object;
  onTitle?: (title: string) => void;
}
type Kept = Record<'localStorage' | 'sessionStorage' | 'cookies', Record<string, string>>;

const kept = new WeakMap<object, Map<string, Kept>>();
const none = (): Kept => ({ localStorage: {}, sessionStorage: {}, cookies: {} });
function storeOf(owner: object | undefined, origin: string): Kept {
  if (!owner) return none();
  let sites = kept.get(owner);
  if (!sites) kept.set(owner, (sites = new Map()));
  let site = sites.get(origin);
  if (!site) sites.set(origin, (site = none()));
  return site;
}
const MOST_STORED = 1_000_000;
/** Pages that send each other on without end are stopped. */
const recent: number[] = [];
function tooFast(): boolean {
  const now = Date.now();
  while (recent.length && now - recent[0]! > 6000) recent.shift();
  return recent.push(now) > 12;
}

/** A page of the lab with its styles, scripts and pictures, in a frame that reaches neither this site nor the Internet. */
export function openPage({ body, contentType }: Resource, { url, load, go, vi, owner, onTitle }: PageOptions): HTMLElement {
  const host = document.createElement('div');
  host.className = 'lab-page';
  const kind = contentType.split(';')[0]!.trim().toLowerCase();
  if (kind !== 'text/html' && kind !== 'application/xhtml+xml') {
    host.append(fileView(body, kind));
    return host;
  }

  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = vi ? 'Nội dung trang' : 'Page';
  frame.dataset.testid = 'page-frame';
  host.append(frame);

  const kit = new Assembler(load);
  const origin = new URL(url).origin;
  const store = storeOf(owner, origin);
  /** The frame knows its page by the path on this site; the lab knows it by its host. */
  const inLab = (u: string) => (u.startsWith(location.origin + '/') ? origin + u.slice(location.origin.length) : u);
  const { pathname, search, hash } = new URL(url);
  let sent = false;
  let alive = 0;
  let asks = 0;
  let refresh = 0;

  const problems = document.createElement('details');
  problems.className = 'lab-page-notes';
  problems.dataset.testid = 'page-notes';
  const lines = new Map<string, HTMLLIElement>();
  const note = (text: string) => {
    if (lines.has(text) || lines.size >= 40) return;
    if (!lines.size) {
      problems.append(document.createElement('summary'), document.createElement('ul'));
      host.append(problems);
    }
    const li = document.createElement('li');
    li.textContent = text;
    lines.set(text, li);
    problems.lastElementChild!.append(li);
    problems.firstElementChild!.textContent = vi ? `${lines.size} lưu ý khi mở trang` : `${lines.size} notes about this page`;
  };
  const missing = () => {
    for (const u of kit.missing) note((vi ? 'Không có trong mạng lab: ' : 'Not in the lab network: ') + u);
  };
  const leave = (link: string) => {
    const to = resolve(inLab(link), url);
    if (!to) return;
    if (tooFast()) return note(vi ? 'Trang tự chuyển hướng liên tục nên đã dừng lại.' : 'The page keeps sending itself on, so it was stopped.');
    go(to);
  };

  const answer = (id: unknown, link: string, as: unknown) => {
    const to = ++asks <= 500 ? resolve(inLab(link), url) : undefined;
    const reply = (m: object) => frame.contentWindow?.postMessage({ lab: 'got', id, ...m }, '*');
    if (!to) return reply({});
    if (as === 'raw') {
      const file = load(to);
      reply(file ? { status: file.status ?? 200, type: file.contentType, body: file.body } : {});
      if (!file) kit.missing.add(to);
    } else if (as === 'module') reply({ url: kit.late(to, url) });
    else if (as === 'script') {
      const file = kit.read(to);
      reply({ url: file && dataUrl({ ...file, contentType: 'text/javascript' }) });
    } else reply({ url: kit.asset(to, url) });
    missing();
  };

  function listen(e: MessageEvent) {
    // Taken out of the window: nothing to talk to any more.
    if (!frame.isConnected && sent) return stop();
    const m = e.data as { lab?: unknown; url?: unknown; id?: unknown; as?: unknown; kind?: unknown; data?: unknown; text?: unknown; method?: unknown } | null;
    if (e.source !== frame.contentWindow || !m || typeof m.lab !== 'string') return;
    alive = Date.now();
    if (m.lab === 'ready' && !sent) {
      sent = true;
      const page = kit.page(body, url);
      onTitle?.(page.title);
      frame.contentWindow!.postMessage({ lab: 'page', doctype: page.doctype, html: page.html, init: { path: pathname + search + hash, ...store } }, '*');
      missing();
      if (page.refresh) {
        const to = page.refresh.url ?? url;
        refresh = window.setTimeout(() => frame.isConnected && leave(to), Math.max(1, Math.min(3600, page.refresh.seconds)) * 1000);
      }
    } else if ((m.lab === 'go' || m.lab === 'ready') && typeof m.url === 'string') leave(m.url);
    else if (m.lab === 'ask' && typeof m.url === 'string') answer(m.id, m.url, m.as);
    else if (m.lab === 'store' && typeof m.kind === 'string' && m.kind in store && m.data && typeof m.data === 'object') {
      const data = Object.fromEntries(Object.entries(m.data).filter((x): x is [string, string] => typeof x[1] === 'string'));
      if (JSON.stringify(data).length <= MOST_STORED) store[m.kind as keyof Kept] = data;
    } else if (m.lab === 'error' && typeof m.text === 'string') note('JavaScript: ' + m.text.slice(0, 300));
    else if (m.lab === 'blocked' && typeof m.url === 'string') note((vi ? 'Không có trong mạng lab: ' : 'Not in the lab network: ') + m.url.slice(0, 300));
    else if (m.lab === 'method') note(vi ? 'Máy chủ web mô phỏng chỉ trả lời GET, dữ liệu gửi bằng POST bị bỏ qua.' : 'The simulated web server only answers GET, data sent with POST is dropped.');
  }
  function stop() {
    window.removeEventListener('message', listen);
    window.clearTimeout(refresh);
  }
  window.addEventListener('message', listen);
  // Whatever is in the frame answers, unless a script took it to an address outside of the lab.
  frame.addEventListener('load', () => {
    const asked = Date.now();
    frame.contentWindow?.postMessage({ lab: 'ping' }, '*');
    window.setTimeout(() => {
      if (frame.isConnected && alive < asked) note(vi ? 'Trang không phản hồi, hoặc đã chuyển ra ngoài mạng lab. Bấm ↻ để mở lại.' : 'The page does not answer, or has left the lab network. Press ↻ to open it again.');
    }, 4000);
  });
  frame.src = new URL('page-frame.html', document.baseURI).href;
  return host;
}

const viewable = /^data:image\/[\w.+-]+;base64,[a-z\d+/\s]+=*$/i;
function fileView(body: string, kind: string): HTMLElement {
  if (kind.startsWith('image/') && (viewable.test(body) || kind === 'image/svg+xml')) {
    const image = document.createElement('img');
    image.src = dataUrl({ body, contentType: kind });
    image.alt = '';
    return image;
  }
  const text = document.createElement('pre');
  text.textContent = /^data:[^,]{0,80};base64,/.test(body) ? `${kind} · ${Math.round((body.length * 3) / 4 / 1024)} KB` : body;
  return text;
}
