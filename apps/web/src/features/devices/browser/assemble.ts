/**
 * Puts a page of the lab together for the sandboxed frame: everything it links to is read from the lab and written into
 * the document, because the frame itself can load nothing.
 */

export interface Resource {
  body: string;
  contentType: string;
  /** What the server answered, 200 when nothing is said. */
  status?: number;
}
/** Reads an address of the lab, or nothing when it is not there. */
export type Load = (url: string) => Resource | undefined;
export interface Assembled {
  doctype: string;
  html: string;
  title: string;
  /** <meta http-equiv="refresh"> */
  refresh?: { seconds: number; url?: string };
}

const MOST_FILES = 250;
const MOST_CHARS = 40_000_000;
const own = /^(?:data:|blob:|about:|javascript:|#|$)/i;
const plain = (type: string) => type.split(';')[0]!.trim().toLowerCase();
export const resolve = (link: string, base: string): string | undefined => {
  try {
    const url = new URL(link.trim(), base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
};
export const dataUrl = ({ body, contentType }: Resource) =>
  /^data:[\w.+-]+\/[\w.+-]+;base64,/i.test(body) ? body : `data:${plain(contentType) || 'text/plain'};charset=utf-8,${encodeURIComponent(body.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD'))}`;

export class Assembler {
  /** What the page asked for and did not get. */
  readonly missing = new Set<string>();
  private readonly known = new Map<string, Resource | undefined>();
  private readonly modules = new Map<string, string>();
  private readonly imports: Record<string, string> = {};
  private files = 0;
  private chars = 0;
  constructor(private readonly load: Load) {}

  read(url: string): Resource | undefined {
    const key = url.split('#')[0]!;
    if (!this.known.has(key)) this.known.set(key, ++this.files > MOST_FILES ? undefined : this.load(key));
    const found = this.known.get(key);
    this.chars += found?.body.length ?? 0;
    if (found && (found.status ?? 200) === 200 && this.chars <= MOST_CHARS) return found;
    if (this.missing.size < 50) this.missing.add(key);
    return undefined;
  }

  /** The address to use for a file: its content. Style sheets bring what they link to. */
  asset(link: string, base: string): string | undefined {
    const url = resolve(link, base);
    const file = url ? this.read(url) : undefined;
    if (!file) return undefined;
    return dataUrl(plain(file.contentType) === 'text/css' ? { ...file, body: this.css(file.body, url!) } : file) + (/svg/.test(file.contentType) && url!.includes('#') ? url!.slice(url!.indexOf('#')) : '');
  }

  css(text: string, base: string, depth = 0): string {
    const imported = text.replace(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s"');]+))\s*\)?([^;]*);/gi, (_, a, b, c, rest: string) => {
      const url = resolve(a ?? b ?? c, base);
      const file = url && depth < 6 ? this.read(url) : undefined;
      if (!file) return '';
      const inner = this.css(file.body, url!, depth + 1);
      const media = rest.trim();
      const layer = /^layer(?:\(([^)]*)\))?\s*/i.exec(media);
      const inLayer = layer ? `@layer ${layer[1] ?? ''}{${inner}}` : inner;
      const query = layer ? media.slice(layer[0].length) : media;
      return query && !/^supports/i.test(query) ? `@media ${query}{${inLayer}}` : inLayer;
    });
    return imported.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi, (all, a, b, c) => {
      const link: string = a ?? b ?? c ?? '';
      // Style sheets that were imported are written out already.
      if (own.test(link)) return all;
      const found = this.asset(link, base);
      return found ? `url("${found}")` : 'url("data:,")';
    });
  }

  /** The name under which a module can be imported; the map in the page leads from it to the code. */
  module(url: string): string | undefined {
    const known = this.modules.get(url);
    if (known) return known;
    const file = this.read(url);
    if (!file) return undefined;
    const name = `lab/${this.modules.size}`;
    this.modules.set(url, name);
    this.imports[name] = dataUrl({ contentType: plain(file.contentType) === 'application/json' ? 'application/json' : 'text/javascript', body: this.script(file.body, url) });
    return name;
  }
  private script(code: string, base: string): string {
    return code
      .replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])((?:\.{0,2}\/|https?:)[^"'\n]*)\2/g, (all, lead: string, quote: string, link: string) => {
        const url = resolve(link, base);
        const name = url && this.module(url);
        return name ? lead + quote + name + quote : all;
      })
      .replace(/\bimport\.meta\.url\b/g, JSON.stringify(base));
  }
  /** A module that a script adds later: the map is closed by then, so it carries what it imports. */
  late(link: string, base: string): string | undefined {
    const url = resolve(link, base);
    const file = url && this.read(url);
    if (!file) return undefined;
    const inline = (code: string, from: string, depth: number): string =>
      code.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])((?:\.{0,2}\/|https?:)[^"'\n]*)\2/g, (all, lead: string, quote: string, spec: string) => {
        const at = resolve(spec, from);
        const next = at && depth < 6 ? this.read(at) : undefined;
        return next ? lead + quote + dataUrl({ contentType: 'text/javascript', body: inline(next.body, at!, depth + 1) }) + quote : all;
      });
    return dataUrl({ contentType: 'text/javascript', body: inline(file.body, url, 0) });
  }

  page(html: string, address: string, depth = 0): Assembled {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const all = <T extends Element = Element>(q: string) => [...doc.querySelectorAll<T & Element>(q)];
    const base = resolve(doc.querySelector('base[href]')?.getAttribute('href') ?? '', address) ?? address;
    const fill = (el: Element, name: string, keep = true) => {
      const link = el.getAttribute(name);
      if (link === null || own.test(link.trim())) return;
      if (keep) el.setAttribute('data-lab-src', link);
      el.setAttribute(name, this.asset(link, base) ?? 'data:,');
    };

    let refresh: Assembled['refresh'];
    for (const meta of all('meta[http-equiv]')) {
      const kind = meta.getAttribute('http-equiv')!.toLowerCase();
      const [, seconds, url] = /^\s*(\d+)[\d.]*\s*(?:[;,]\s*(?:url\s*=\s*)?["']?([^"']*)["']?)?\s*$/i.exec(meta.getAttribute('content') ?? '') ?? [];
      if (kind === 'refresh' && seconds) refresh = { seconds: Number(seconds), url: url ? resolve(url, base) : undefined };
      if (kind === 'refresh' || kind.startsWith('content-security-policy')) meta.remove();
    }
    all('base').forEach((b) => b.remove());

    const styleOf = (css: string) => css.replace(/<\/(style)/gi, '<\\/$1');
    for (const el of all('style')) el.textContent = styleOf(this.css(el.textContent ?? '', base));
    for (const link of all('link')) {
      const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
      const href = link.getAttribute('href');
      const url = href ? resolve(href, base) : undefined;
      if (rel.includes('stylesheet') && !rel.includes('alternate') && url) {
        const file = this.read(url);
        if (file) {
          const style = doc.createElement('style');
          for (const name of ['media', 'id', 'title']) if (link.hasAttribute(name)) style.setAttribute(name, link.getAttribute(name)!);
          style.textContent = styleOf(this.css(file.body, url));
          link.replaceWith(style);
          continue;
        }
      }
      link.remove();
    }
    for (const el of all('[style]')) {
      const css = el.getAttribute('style')!;
      if (/url\(/i.test(css)) el.setAttribute('style', this.css(css, base));
    }

    for (const el of all('img[srcset],source[srcset]')) {
      const first = el.getAttribute('srcset')!.trim().split(/\s*,\s+|\s+/)[0]!;
      el.removeAttribute('sizes');
      el.removeAttribute('srcset');
      if (el.tagName === 'SOURCE') {
        const found = own.test(first) ? first : this.asset(first, base);
        if (found) el.setAttribute('srcset', found);
        else el.remove();
      } else if (!el.hasAttribute('src')) el.setAttribute('src', first);
    }
    for (const el of all('img[src],source[src],audio[src],video[src],input[type="image"][src]')) fill(el, 'src', el.tagName !== 'INPUT');
    for (const el of all('video[poster]')) fill(el, 'poster', false);
    for (const el of all('svg image,svg use')) for (const name of ['href', 'xlink:href']) if (el.hasAttribute(name)) fill(el, name, false);
    for (const el of all('object[data],embed[src]')) {
      const link = el.getAttribute('data') ?? el.getAttribute('src')!;
      const url = resolve(link, base);
      const file = url && this.read(url);
      if (file && file.contentType.startsWith('image/')) {
        const image = doc.createElement('img');
        image.src = dataUrl(file);
        el.replaceWith(image);
      }
    }
    for (const frame of all('iframe,frame')) {
      const link = frame.getAttribute('src');
      const url = link && !own.test(link) ? resolve(link, base) : undefined;
      frame.removeAttribute('src');
      const file = url && depth < 2 ? this.read(url) : undefined;
      if (!file || !url) continue;
      if (plain(file.contentType) !== 'text/html') {
        frame.setAttribute('src', dataUrl(file));
        continue;
      }
      const inner = this.page(file.body, url, depth + 1);
      frame.setAttribute('srcdoc', `${inner.doctype}<base target="_top">${inner.html}`);
    }

    for (const map of all('script[type="importmap"]')) {
      try {
        const { imports = {} } = JSON.parse(map.textContent ?? '') as { imports?: Record<string, string> };
        for (const [name, link] of Object.entries(imports)) {
          const url = resolve(link, base);
          const known = url && !link.endsWith('/') ? this.module(url) : undefined;
          if (known) this.imports[name] = this.imports[known]!;
        }
      } catch {
        /* a broken map maps nothing */
      }
      map.remove();
    }
    for (const el of all('script')) {
      const type = (el.getAttribute('type') ?? '').trim().toLowerCase();
      const src = el.getAttribute('src');
      for (const name of ['integrity', 'crossorigin', 'nonce']) el.removeAttribute(name);
      if (type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type)) continue;
      if (src === null) {
        const code = el.textContent ?? '';
        if (/\bimport\b/.test(code)) el.textContent = this.script(code, base);
        continue;
      }
      if (own.test(src)) continue;
      const url = resolve(src, base);
      if (type === 'module') {
        const name = url && this.module(url);
        if (name) {
          el.removeAttribute('src');
          el.textContent = `import ${JSON.stringify(name)};`;
        } else el.remove();
        continue;
      }
      const file = url && this.read(url);
      el.setAttribute('data-lab-src', src);
      el.setAttribute('src', file ? dataUrl({ contentType: 'text/javascript', body: /\bimport\s*\(/.test(file.body) ? this.script(file.body, url) : file.body }) : 'data:,');
    }
    if (depth === 0 && Object.keys(this.imports).length) {
      const map = doc.createElement('script');
      map.type = 'importmap';
      map.textContent = JSON.stringify({ imports: this.imports }).replace(/</g, '\\u003c');
      doc.head.prepend(map);
    }
    return { doctype: doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '', html: doc.documentElement.outerHTML, title: doc.title, refresh };
  }
}
