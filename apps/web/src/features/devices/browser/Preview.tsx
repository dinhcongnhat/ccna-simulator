import { applyInline, pageStyles } from './pageStyles';
import DOMPurify from 'dompurify';
import { useEffect, useRef, useState } from 'react';
import type { Load } from './assemble';
import { openPage } from './pageFrame';
import type { Pc } from '@ccna-sim/engine';

export function localUrl(link: string, base: string) {
  try {
    const url = new URL(link, base);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    /* malformed link */
  }
}

const raster = /^data:image\/(png|jpeg|gif|webp);base64,[a-z\d+/]+=*$/i;
type Navigation = { pc: Pc; url: string; go: (link: string) => void };
/** Static renderer for paper: no scripts, nothing to click, laid out where it can be measured. Windows use pageFrame.ts. */
export function renderPage(body: string, contentType: string, nav?: Navigation) {
  const host = document.createElement('div');
  host.className = 'lab-document';
  const shadow = host.attachShadow({ mode: 'open' });
  const page = document.createElement('body');
  const root = document.createElement('html');
  host.style.cssText =
    'container-type:inline-size;contain:layout paint;isolation:isolate;color:#192844;font:16px/1.5 system-ui,sans-serif;text-align:left';
  root.append(page);
  shadow.append(root);
  if (contentType.split(';')[0]?.trim().toLowerCase() !== 'text/html') {
    page.style.cssText = 'margin:0;font:14px/1.6 system-ui,sans-serif;overflow-wrap:anywhere';
    if (contentType.startsWith('image/') && raster.test(body)) {
      const image = document.createElement('img');
      image.src = body;
      image.style.maxWidth = '100%';
      page.append(image);
    } else {
      page.style.whiteSpace = 'pre-wrap';
      page.textContent = body;
    }
    return host;
  }
  // Source URLs stay in an inert template. Only lab navigation and inline raster data may supply images.
  const template = document.createElement('template');
  template.innerHTML = body;
  const styles: string[] = [];
  let sheets = 0;
  for (const el of template.content.querySelectorAll('style,link[rel~="stylesheet"]')) {
    const href = el.getAttribute('href');
    if (el.tagName === 'STYLE') styles.push(el.textContent ?? '');
    else if (nav && href && ++sheets <= 4) {
      const url = localUrl(href, nav.url);
      const resource = url && nav.pc.web.fetch(url).response;
      if (resource && resource.status === 200 && resource.contentType.split(';')[0] === 'text/css') styles.push(resource.body);
    }
    el.remove();
  }
  shadow.adoptedStyleSheets = [pageStyles(styles.join('\n'))];
  // Templates drop document wrappers. Preserve presentation attributes on the virtual body.
  const opening = body.match(/<body\b[^>]*>/i)?.[0];
  if (opening) {
    const tag = document.createElement('template');
    tag.innerHTML = opening.replace(/^<body/i, '<div');
    const wrapper = tag.content.firstElementChild;
    if (wrapper) {
      page.className = wrapper.className;
      page.id = wrapper.id;
      applyInline(page, wrapper.getAttribute('style') ?? '');
    }
  }
  template.content.querySelectorAll('title,base,meta,link,script,iframe,object,svg,math').forEach((n) => n.remove());
  for (const img of template.content.querySelectorAll('img')) {
    img.setAttribute('data-lab-src', img.getAttribute('src') ?? '');
    img.removeAttribute('src');
    img.removeAttribute('srcset');
  }
  const content = DOMPurify.sanitize(template.content, {
    ALLOWED_TAGS:
      'p h1 h2 h3 h4 h5 h6 strong b em i u a br hr div span li ul ol pre code table tr td thead tbody th img section article header footer nav main aside blockquote small mark sub sup figure figcaption details summary caption colgroup col tfoot address dl dt dd time kbd samp del ins abbr s q cite wbr'.split(
        ' ',
      ),
    ALLOWED_ATTR: [
      'alt',
      'href',
      'data-lab-src',
      'class',
      'id',
      'style',
      'title',
      'rowspan',
      'colspan',
      'width',
      'height',
      'open',
      'dir',
      'lang',
      'start',
    ],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  if (!content) return host;
  const nodes = Array.from(content.querySelectorAll<HTMLElement>('*'));
  for (const node of nodes) {
    const style = node.getAttribute('style');
    node.removeAttribute('style');
    if (style) applyInline(node, style);
  }
  let count = 0;
  for (const node of nodes) {
    const src = node.getAttribute('data-lab-src'),
      href = node.getAttribute('href');
    node.removeAttribute('data-lab-src');
    node.removeAttribute('href');
    if (node.tagName === 'IMG' && src && ++count <= 12) {
      const url = nav && localUrl(src, nav.url);
      const image = url ? nav?.pc.web.fetch(url).response : undefined;
      const data = image?.status === 200 && image.contentType.startsWith('image/') ? image.body : src;
      if (raster.test(data)) {
        node.setAttribute('src', data);
        node.style.maxWidth = '100%';
      }
    }
    if (node.tagName === 'A' && href) {
      if (href.startsWith('#')) {
        node.tabIndex = 0;
        node.setAttribute('role', 'link');
        node.style.cursor = 'pointer';
        const scroll = () => shadow.getElementById(href.slice(1))?.scrollIntoView({ block: 'nearest' });
        node.onclick = scroll;
        node.onkeydown = (e) => {
          if (e.key === 'Enter') scroll();
        };
        continue;
      }
      const url = nav && localUrl(href, nav.url);
      if (!url || !nav) continue;
      const button = document.createElement('button');
      button.style.cssText =
        'cursor:pointer;background:transparent;border:none;font:inherit;color:inherit;text-decoration:inherit;padding:0';
      button.type = 'button';
      button.append(...node.childNodes);
      button.onclick = () => nav.go(url);
      node.append(button);
    }
  }
  page.append(content);
  return host;
}
/** A document on paper. */
export function PaperPreview({ body, contentType = 'text/html' }: { body: string; contentType?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const timer = setTimeout(() => el.replaceChildren(renderPage(body, contentType)), 100);
    return () => clearTimeout(timer);
  }, [body, contentType]);
  return <div className="web-viewport file-preview" ref={ref} data-testid="file-preview" />;
}

/** A page that is being written, as the browser of the lab will show it. `load` finds the files next to it. */
export function Preview({ body, contentType = 'text/html', url, load, vi }: { body: string; contentType?: string; url: string; load: Load; vi: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const files = useRef(load);
  files.current = load;
  /** A link of the page was followed: another file is shown until the way back is taken. */
  const [at, setAt] = useState<{ url: string }>();
  useEffect(() => setAt(undefined), [url]);
  const away = at && at.url.split(/[?#]/)[0] !== url ? at.url : undefined;
  useEffect(() => {
    const el = ref.current!;
    const show = () => {
      const page = away === undefined ? { body, contentType } : (files.current(away) ?? { body: '404', contentType: 'text/plain' });
      el.replaceChildren(openPage(page, { url: at?.url ?? url, load: (u) => files.current(u), go: (to) => setAt({ url: to }), vi }));
    };
    const timer = setTimeout(show, 250);
    return () => clearTimeout(timer);
  }, [body, contentType, url, at, away, vi]);
  return (
    <div className="page-preview">
      {away !== undefined && (
        <button type="button" onClick={() => setAt(undefined)}>
          ← {new URL(away).pathname}
        </button>
      )}
      <div className="web-viewport file-preview" ref={ref} data-testid="file-preview" />
    </div>
  );
}
