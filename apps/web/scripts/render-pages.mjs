import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// The app is one page behind hash links, which search engines cannot index. Give the home page, every section and every
// lab an HTML file of its own in both languages (nginx serves /labs from labs.html), plus the sitemap that lists them.
const out = process.argv[2] ?? 'dist';
const template = await readFile(out + '/index.html', 'utf8');
const ROOT = '<div id="root"></div>';
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const replace = (html, from, to) => {
  if (!(from instanceof RegExp ? from.test(html) : html.includes(from))) throw new Error('index.html no longer contains ' + from);
  return html.replace(from, () => to);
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
    const { PAGES, SITE, pagePath } = await load('seo/pages.ts');
    const { StaticPage } = await load('seo/StaticPage.tsx');
    const { Home } = await load('features/home/Home.tsx');
    const { LegalView } = await load('features/legal/LegalView.tsx');
    const { publicLabs, labText, labPageTitle } = await load('seo/labs.ts');
    const labs = publicLabs(locale);
    const labPaths = new Set(labs.map(lab => 'labs/' + lab.id));
    const vi = locale === 'vi';
    const previewAlt = vi ? 'OneNetLab, mô phỏng mạng và thực hành CCNA' : 'OneNetLab network simulator and CCNA labs';

    const add = (path, { title, description }, element, data) => {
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
        `<link rel="alternate" hreflang="x-default" href="${alternate('vi')}" />`,
        '<meta name="robots" content="index,follow,max-image-preview:large" />',
        `<meta property="og:type" content="website" />`,
        `<meta property="og:site_name" content="OneNetLab" />`,
        `<meta property="og:locale" content="${locale === 'vi' ? 'vi_VN' : 'en_US'}" />`,
        `<meta property="og:locale:alternate" content="${vi ? 'en_US' : 'vi_VN'}" />`,
        `<meta property="og:title" content="${escape(title)}" />`,
        `<meta property="og:description" content="${escape(description)}" />`,
        `<meta property="og:url" content="${url}" />`,
        `<meta property="og:image" content="${SITE}/og.png" />`,
        `<meta property="og:image:alt" content="${previewAlt}" />`,
        `<meta property="og:image:width" content="1200" />`,
        `<meta property="og:image:height" content="630" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:title" content="${escape(title)}" />`,
        `<meta name="twitter:description" content="${escape(description)}" />`,
        `<meta name="twitter:image" content="${SITE}/og.png" />`,
        `<meta name="twitter:image:alt" content="${previewAlt}" />`,
        `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': data(url) }).replace(/</g, '\\u003c')}</script>`,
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
      urls.push({ url, vi: alternate('vi'), en: alternate('en') });
    };

    const site = { '@type': 'WebSite', '@id': SITE + '/#site', name: 'OneNetLab', url: SITE + '/', inLanguage: ['vi', 'en'] };
    const publisher = { '@type': 'Organization', '@id': SITE + '/#org', name: 'OneNetLab', url: SITE + '/', logo: SITE + '/onenetlab-icon.png' };
    const crumbs = (...list) => ({
      '@type': 'BreadcrumbList',
      itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + pagePath(locale, path) })),
    });

    for (const [id, page] of Object.entries(PAGES)) {
      const text = page[locale];
      const name = text.title.replace(' · OneNetLab', '');
      if (!id)
        add(id, text, createElement(Home), (url) => [
          site,
          publisher,
          {
            '@type': 'WebPage', '@id': url + '#page', url, name: text.title, description: text.description,
            inLanguage: locale, isPartOf: { '@id': site['@id'] }, mainEntity: { '@id': SITE + '/#app' },
          },
          {
            '@type': 'WebApplication',
            '@id': SITE + '/#app',
            name: 'OneNetLab',
            url: SITE + '/',
            inLanguage: ['vi', 'en'],
            featureList: vi
              ? ['Mô phỏng mạng và CLI', 'Phòng máy 3D', 'Bắt gói tin', 'Giáo trình CCNA', 'Lab chấm tự động', 'Thi thử CCNA 200-301', 'Trợ lý Nori AI']
              : ['Network simulation and CLI', '3D data center', 'Packet capture', 'CCNA textbooks', 'Graded labs', 'CCNA 200-301 practice exams', 'Nori AI tutor'],
            description: text.description,
            applicationCategory: 'EducationalApplication',
            operatingSystem: 'Web browser',
            publisher: { '@id': publisher['@id'] },
          },
        ]);
      else if (id === 'terms' || id === 'privacy') add(id, text, createElement(LegalView, { doc: id }), () => [crumbs(['OneNetLab', ''], [name, id])]);
      else
        add(id, text, createElement(StaticPage, { id, locale }), (url) => [
          crumbs(['OneNetLab', ''], [name, id]),
          id === 'courses'
            ? { '@type': 'Course', name, description: text.description, url, inLanguage: locale, provider: publisher }
            : { '@type': 'WebPage', name, description: text.description, url, inLanguage: locale, isPartOf: site },
        ]);
    }
    for (const lab of labs) {
      const { title, summary } = labText(lab, locale);
      const description = locale === 'vi' ? `Lab CCNA chấm tự động trên trình duyệt. ${summary}` : `A graded CCNA lab in your browser. ${summary}`;
      add('labs/' + lab.id, { title: labPageTitle(title, locale), description }, createElement(StaticPage, { id: 'labs', lab, locale }), (url) => [
        crumbs(['OneNetLab', ''], [locale === 'vi' ? 'Kho lab CCNA' : 'CCNA labs', 'labs'], [title, 'labs/' + lab.id]),
        { '@type': 'LearningResource', name: title, description: summary, url, inLanguage: locale, learningResourceType: 'Lab', teaches: 'CCNA 200-301', provider: publisher },
      ]);
    }
  } finally {
    await vite.close();
  }
}

await mkdir(out + '/en/labs', { recursive: true });
await mkdir(out + '/labs', { recursive: true });
await Promise.all(files.map(([name, page]) => writeFile(out + '/' + name, page)));
const entry = ({ url, vi, en }) =>
  `  <url><loc>${url}</loc><xhtml:link rel="alternate" hreflang="vi" href="${vi}"/><xhtml:link rel="alternate" hreflang="en" href="${en}"/></url>`;
await writeFile(
  out + '/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.map(entry).join('\n')}\n</urlset>\n`,
);
console.log(`${files.length} pages prerendered`);
