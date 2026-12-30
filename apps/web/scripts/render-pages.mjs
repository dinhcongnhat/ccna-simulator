import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// The app is one page behind hash links, which search engines cannot index. Give the home page, every section and every
// lab an HTML file of its own in both languages (nginx serves /labs from labs.html), plus the sitemap that lists them.
const out = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'dist';
const template = await readFile(out + '/index.html', 'utf8');
const ROOT = '<div id="root"></div>';
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const replace = (html, from, to) => {
  if (!(from instanceof RegExp ? from.test(html) : html.includes(from))) throw new Error('index.html no longer contains ' + from);
  return html.replace(from, () => to);
};

// The day the text of each page last changed, for the sitemap: search engines ignore a date that is new on every build.
// `node scripts/render-pages.mjs --record` writes the day down for the pages whose text is not the recorded one.
const DATES = new URL('../src/seo/lastmod.json', import.meta.url);
const record = process.argv.includes('--record');
const known = JSON.parse(await readFile(DATES, 'utf8').catch(() => '{}'));
const today = new Date().toISOString().slice(0, 10);
const dates = {};
const changed = [];
/** The menu and the footer are the same everywhere, and the contact address is a setting: neither makes a page new. */
const textOf = (html) => html.replace(/<(header|footer)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ').replace(/\S+@\S+/g, '').replace(/\s+/g, ' ').trim();
const dateOf = (path, content) => {
  const text = createHash('sha256').update(textOf(content)).digest('hex').slice(0, 12);
  const same = known[path]?.text === text;
  if (!same) changed.push(path);
  dates[path] = { text, date: same ? known[path].date : today };
  return dates[path].date;
};

const files = [];
const urls = [];
for (const locale of ['vi', 'en']) {
  // The stores read the language from the address, as they do in the browser.
  globalThis.location = { pathname: locale === 'en' ? '/en' : '/', hash: '' };
  const vite = await createServer({
    mode: 'production',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const load = (file) => vite.ssrLoadModule('/src/' + file);
    const { PAGES, SITE, pagePath, pageGraph, previewAlt, previewImage, DEFAULT_LOCALE, PUBLIC_ROBOTS } = await load('seo/pages.ts');
    const { StaticPage } = await load('seo/StaticPage.tsx');
    const { Home } = await load('features/home/Home.tsx');
    const { GuidePage } = await load('features/guide/GuidePage.tsx');
    const { LegalView } = await load('features/legal/LegalView.tsx');
    const { publicLabs, labMetadata } = await load('seo/labs.ts');
    const labs = publicLabs(locale);
    const labPaths = new Set(labs.map(lab => 'labs/' + lab.id));
    const vi = locale === 'vi';
    const add = (path, text, element) => {
      const { title, description } = text;
      const url = SITE + pagePath(locale, path);
      const alternate = (l) => SITE + pagePath(l, path);
      const content = renderToStaticMarkup(element)
        // Real addresses for the sections that have one, so that crawlers can follow them.
        .replace(/href="(?:\.\/)?#\/([\w/-]*)"/g, (all, view) => {
          const id = view === 'home' ? '' : view || 'sandbox';
          return id in PAGES || labPaths.has(id) ? `href="${pagePath(locale, id)}"` : `href="/#/${view}"`;
        })
        .replace(/href="\.\/(terms|privacy)"/g, (all, id) => `href="${pagePath(locale, id)}"`);
      const head = [
        `<link rel="canonical" href="${url}" />`,
        `<link rel="alternate" hreflang="vi" href="${alternate('vi')}" />`,
        `<link rel="alternate" hreflang="en" href="${alternate('en')}" />`,
        `<link rel="alternate" hreflang="x-default" href="${alternate(DEFAULT_LOCALE)}" />`,
        `<meta name="robots" content="${PUBLIC_ROBOTS}" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:site_name" content="OneNetLab" />`,
        `<meta property="og:locale" content="${locale === 'vi' ? 'vi_VN' : 'en_US'}" />`,
        `<meta property="og:locale:alternate" content="${vi ? 'en_US' : 'vi_VN'}" />`,
        `<meta property="og:title" content="${escape(title)}" />`,
        `<meta property="og:description" content="${escape(description)}" />`,
        `<meta property="og:url" content="${url}" />`,
        `<meta property="og:image" content="${previewImage(locale)}" />`,
        `<meta property="og:image:alt" content="${previewAlt(locale)}" />`,
        `<meta property="og:image:width" content="1200" />`,
        `<meta property="og:image:height" content="630" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:title" content="${escape(title)}" />`,
        `<meta name="twitter:description" content="${escape(description)}" />`,
        `<meta name="twitter:image" content="${previewImage(locale)}" />`,
        `<meta name="twitter:image:alt" content="${previewAlt(locale)}" />`,
        `<script type="application/ld+json">${JSON.stringify(pageGraph(text, locale, path)).replace(/</g, '\\u003c')}</script>`,
      ];
      let page = replace(template, /<html lang="vi"/, `<html lang="${locale}"`);
      page = replace(page, /<title>.*?<\/title>/, `<title>${escape(title)}</title>`);
      page = replace(page, /<meta\s+name="description"[^>]*>/, `<meta name="description" content="${escape(description)}" />`);
      page = replace(page, '</head>', '  ' + head.join('\n    ') + '\n  </head>');
      page = replace(page, ROOT, `<div id="root"><div class="prerendered">${content}</div></div>`);
      const nested = pagePath(locale, path).split('/').length > 2;
      // Assets are addressed relative to the site root.
      if (nested) page = replace(page, /<meta charset="UTF-8" \/>/, '<meta charset="UTF-8" />\n    <base href="/" />');
      files.push([(pagePath(locale, path).slice(1) || 'index') + '.html', page]);
      urls.push({ url, vi: alternate('vi'), en: alternate('en'), other: alternate(DEFAULT_LOCALE), date: dateOf(pagePath(locale, path), content) });
    };

    for (const [id, page] of Object.entries(PAGES)) {
      const element = !id ? createElement(Home)
        : id === 'terms' || id === 'privacy' ? createElement(LegalView, { doc: id })
        : id === 'packet-tracer-alternative' ? createElement(GuidePage, { id })
        : createElement(StaticPage, { id, locale });
      add(id, page[locale], element);
    }
    for (const lab of labs) {
      add('labs/' + lab.id, labMetadata(lab, locale), createElement(StaticPage, { id: 'labs', lab, locale }));
    }
  } finally {
    await vite.close();
  }
}

await mkdir(out + '/en/labs', { recursive: true });
await mkdir(out + '/labs', { recursive: true });
await Promise.all(files.map(([name, page]) => writeFile(out + '/' + name, page)));
const entry = ({ url, vi, en, other, date }) =>
  `  <url><loc>${url}</loc><lastmod>${date}</lastmod><xhtml:link rel="alternate" hreflang="vi" href="${vi}"/><xhtml:link rel="alternate" hreflang="en" href="${en}"/><xhtml:link rel="alternate" hreflang="x-default" href="${other}"/></url>`;
await writeFile(
  out + '/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.map(entry).join('\n')}\n</urlset>\n`,
);
if (record) await writeFile(DATES, JSON.stringify(dates, null, 1).replace(/\{\s+("text": "\w+"),\s+("date": "[\d-]+")\s+\}/g, '{ $1, $2 }') + '\n');
console.log(`${files.length} pages prerendered`);
if (changed.length) console.log(`${changed.length} pages with new text, dated ${today}${record ? '' : ' (not recorded: run with --record)'}: ${changed.slice(0, 5).join(', ')}`);
