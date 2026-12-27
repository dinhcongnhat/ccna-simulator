// Builds the OneNetLab textbooks. Usage: node tools/books/build.mjs <output folder> [chapter ids…]
// Every console shown is the simulator's own answer, and every lab is solved and graded, or the build fails.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { chapter } from './parse.mjs';
import { esc, inline } from './figures.mjs';
import { symbolCss } from './symbols.mjs';
import { en, w } from './words.mjs';

const root = resolve(import.meta.dirname, '../..'), out = resolve(process.argv[2]), only = process.argv.slice(3);
mkdirSync(out, { recursive: true });
const b64 = (f) => readFileSync(join(root, f)).toString('base64');
const font = (family, weight, file) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${b64(file)})}`;
const range = (family, weight, file, r) => font(family, weight, file).replace(/}$/, `;unicode-range:${r}}`);
const dir = 'apps/web/src/features/home/fonts/be-vietnam-pro-';
const VN = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB';
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215';
const mono = process.env.ONL_MONO_DIR ?? join(root, 'tools/books/fonts');
const fonts = [400, 600, 700].map((w) => range('Be Vietnam Pro', w, `${dir}latin-${w}-normal.woff2`, LATIN) + range('Be Vietnam Pro', w, `${dir}vietnamese-${w}-normal.woff2`, VN)).join('')
  + (existsSync(mono) ? readdirSync(mono).filter((f) => f.endsWith('.woff2')).map((f) => { const m = /-(\d+)-normal/.exec(f); return `@font-face{font-family:'JetBrains Mono';font-weight:${m[1]};src:url(data:font/woff2;base64,${readFileSync(join(mono, f)).toString('base64')})${/vietnamese/.test(f) ? `;unicode-range:${VN}` : ''}}`; }).join('') : '');
const css = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8') + symbolCss;
const logo = 'data:image/png;base64,' + b64('apps/web/public/ONL_LOGO.png');
export const volumes = JSON.parse(readFileSync(join(root, 'books/volumes.json'), 'utf8'));

/** Runs in the page: puts the blocks of each section on sheets of a fixed size, splitting lists, tables and consoles. */
function paginate({ footer, logo, more }) {
  const main = document.querySelector('main'), sheets = [];
  const layout = (sec, zoom) => {
    const pages = [];
    let content;
    const sheet = () => {
      const p = document.createElement('div');
      p.className = 'page ' + sec.className;
      const h = document.createElement('h2');
      h.innerHTML = sec.dataset.title + (pages.length ? ` (${more})` : '');
      content = document.createElement('div');
      content.className = 'content';
      const inner = document.createElement('div');
      inner.style.zoom = zoom;
      content.append(inner);
      const img = new Image();
      img.className = 'logo';
      img.src = logo;
      const f = document.createElement('div');
      f.className = 'foot';
      f.innerHTML = `<span>${footer}</span><span class="no"></span>`;
      p.append(h, img, content, f);
      main.append(p);
      if (h.scrollWidth > h.clientWidth) h.className = 'long';
      if (h.scrollWidth > h.clientWidth) h.className = 'longer';
      pages.push({ p, sec: +sec.dataset.n, title: h.textContent, wide: h.scrollWidth > h.clientWidth });
      content = inner;
    };
    const room = 421;
    const used = () => content.getBoundingClientRect().height;
    const full = () => used() > room;
    const drop = () => { for (const x of pages) x.p.remove(); };
    sheet();
    for (const source of [...sec.children]) {
      const b = source.cloneNode(true);
      if (b.matches('hr.brk')) { if (content.childElementCount) sheet(); continue; }
      content.append(b);
      if (!full()) continue;
      const slot = (c) => (c.matches('table') ? c.tBodies[0] : c.matches('.cli') ? c.querySelector('.rows') : c);
      const parts = b.matches('.split') ? [...slot(b).children] : [];
      const shell = () => { const c = b.cloneNode(true); slot(c).replaceChildren(); return c; };
      const min = b.matches('.cli') ? 6 : 2;
      const whole = b.matches('.cli') && b.getBoundingClientRect().height < room * 0.62;
      b.remove();
      if (parts.length > min && !whole) {
        let part = shell(), k = 0, placed = 0, before;
        content.append(part);
        while (k < parts.length) {
          slot(part).append(parts[k]);
          if (!full()) { k++; placed++; continue; }
          parts[k].remove();
          if (placed < min && content.childElementCount > 1) { k -= placed; part.remove(); const last = content.lastElementChild; if (content.childElementCount > 1 && last.matches('h3')) { sheet(); content.append(last); } else sheet(); }
          else if (!placed) { drop(); return { error: 'Row taller than a page: ' + parts[k].textContent.slice(0, 80) }; }
          else sheet();
          if (placed) before = part;
          part = shell();
          content.append(part);
          placed = 0;
        }
        // One or two console lines alone on the next page read badly: bring some of the lines before them along.
        if (before && b.matches('.cli')) {
          const from = slot(before), to = slot(part);
          while (to.childElementCount < 6 && from.childElementCount > 9 && !full()) to.prepend(from.lastElementChild);
        }
      } else {
        const last = content.lastElementChild;
        const lead = last && content.childElementCount > 1 && last.matches('h3') ? last : undefined;
        if (content.childElementCount) { sheet(); if (lead) content.append(lead); }
        content.append(b);
        if (full()) { const h = used(); drop(); return { error: `Block taller than a page in “${sec.dataset.title}” (${Math.round(h)}px): ` + b.textContent.slice(0, 90) }; }
      }
    }
    const fits = pages.every(({ p }) => { const c = p.querySelector('.content').getBoundingClientRect(); return [...p.querySelectorAll('svg, pre, .frow, .chain, .bits, table, .cli p')].every((e) => e.getBoundingClientRect().right <= c.right + 2); });
    return { pages, fits, tail: used() / room, drop };
  };
  for (const sec of [...document.querySelectorAll('section')]) {
    let pick = layout(sec, 1);
    const attempt = (z, good) => { const t = layout(sec, z); if (!t.error && t.fits && good(t)) { pick.drop?.(); pick = t; return true; } t.drop?.(); return false; };
    if (pick.error) attempt(0.92, () => true) || attempt(0.84, () => true);
    if (pick.error) throw Error(pick.error);
    if (!pick.fits) throw Error('Wider than the page: ' + sec.dataset.title);
    const n = pick.pages.length;
    // A few lines alone on a page: squeeze a little. A short page: use the space for larger type.
    if (n > 1 && pick.tail < 0.3) for (const z of [0.95, 0.9, 0.86]) if (attempt(z, (t) => t.pages.length < n)) break;
    if (n === 1 && pick.tail < 0.86) for (const z of [1.16, 1.1, 1.05]) if (attempt(z, (t) => t.pages.length === 1)) break;
    let at = 1;
    sheets.push(...pick.pages.map(({ p, ...x }) => {
      const first = p.querySelector('[data-step]'), all = p.querySelectorAll('[data-step]');
      const step = first && (first === p.querySelector('.content > div').firstElementChild || !all.length) ? +first.dataset.step : first && at === 1 && first.dataset.step === '1' ? 1 : at;
      if (all.length) at = +all[all.length - 1].dataset.step;
      return { ...x, step };
    }));
    sec.remove();
  }
  const wide = sheets.filter((s) => s.wide);
  if (wide.length) throw Error('Title too long: ' + wide[0].title);
  return sheets;
}

const source = join(root, en ? 'books/en' : 'books'), tail = en ? '-en' : '';
const inner = new RegExp(` · (${w.steps}|${w.results}|${w.after})`);
const browser = await chromium.launch();
const files = readdirSync(source).filter((f) => /^\d-\d\d\.md$/.test(f)).map((f) => f.slice(0, -3)).filter((id) => !only.length || only.includes(id));
const catalogFile = join(out, 'index.json');
const catalog = new Map((existsSync(catalogFile) ? JSON.parse(readFileSync(catalogFile, 'utf8')) : []).map((b) => [b.file, b]));
const desk = join(root, 'apps/web/src/features/academy/books');
mkdirSync(desk, { recursive: true });
let failed = 0;
for (const id of files) {
  try {
    const { meta, sections, nets, labs, questions } = chapter(readFileSync(join(source, id + '.md'), 'utf8'), id);
    const [term, no] = id.split('-').map(Number), vol = volumes[term - 1];
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const name = en ? vol.en : vol.vi, footer = `${esc(name)} · ${w.chapter} ${no}. ${esc(meta.title)}`;
    const toc = [...new Map(sections.map((s, n) => [s.title, n])).keys()];
    const body = sections.map((s, n) => `<section class="${s.kind}" data-n="${n}" data-title="${esc(inline(s.title))}">${s.blocks.join('')}</section>`).join('');
    await page.setContent(`<!doctype html><html lang="${en ? 'en' : 'vi'}"><head><meta charset="utf-8"><title>${esc(meta.title)} · OneNetLab</title><style>${fonts}${css}</style></head><body class="k${term}"><main></main>${body}</body></html>`);
    await page.evaluate(() => document.fonts.ready.then(() => Promise.all(['400 16px "Be Vietnam Pro"', '700 16px "Be Vietnam Pro"', '400 13px "JetBrains Mono"', '700 13px "JetBrains Mono"'].map((f) => document.fonts.load(f, 'aệ')))));
    const sheets = await page.evaluate(paginate, { footer, logo, more: w.more });
    // The first pages: cover, goals, contents.
    const front = await page.evaluate(({ meta, goals, vol, no, logo, footer, heads, w }) => {
      const main = document.querySelector('main'), first = main.firstChild;
      const add = (html, cls) => { const d = document.createElement('div'); d.className = 'page ' + cls; d.innerHTML = html; main.insertBefore(d, first); return d; };
      const frame = (title, html) => add(`<h2>${title}</h2><img class="logo" src="${logo}"><div class="content">${html}</div><div class="foot"><span>${footer}</span><span class="no"></span></div>`, '');
      add(`<img src="${logo}"><div class="brand">ONENETLAB</div><div class="vol">${w.term} ${vol.n} · ${vol.name} · ${w.chapter} ${no}</div><h1>${meta.title}</h1><div class="num">${String(no).padStart(2, '0')}</div><div class="leg">${w.legal}</div>`, 'cover');
      frame(w.goals, `<p>${meta.intro}</p><ul>${goals.map((g) => `<li>${g}</li>`).join('')}</ul>`);
      const make = (list) => frame(w.contents, `<ol class="toc">${list.map((h) => `<li><span>${h.title}</span><b>${h.page}</b></li>`).join('')}</ol>`);
      const per = 42, chunks = Math.ceil(heads.length / per);
      for (let k = 0; k < chunks; k++) make(heads.slice(k * per, (k + 1) * per).map((h) => ({ ...h, page: h.page + 2 + chunks })));
      const pages = [...document.querySelectorAll('.page')];
      pages.forEach((p, k) => { const n = p.querySelector('.foot .no'); if (n) n.textContent = k + 1; });
      for (const c of document.querySelectorAll('.content')) if (c.scrollHeight > c.clientHeight + 1) throw Error('Overflow: ' + c.textContent.slice(0, 80));
      return 2 + chunks;
    }, { meta: { title: inline(meta.title), intro: inline(meta.intro ?? '') }, goals: meta.goals.map(inline), vol: { name, n: term }, no, logo, footer, w: { term: w.term, chapter: w.chapter, legal: w.legal, goals: w.goals, contents: w.contents },
      heads: sections.map((s, n) => ({ title: inline(s.title), page: sheets.findIndex((p) => p.sec === n) + 1 })).filter((h, n) => !inner.test(sections[n].title)) });
    const file = `ONL-${term}-${String(no).padStart(2, '0')}${tail}.pdf`;
    const pdf = await page.pdf({ path: join(out, file), width: '960px', height: '540px', printBackground: true, preferCSSPageSize: true, outline: true, tagged: false });
    const pages = sheets.length + front;
    const words = await page.evaluate(() => document.body.innerText.split(/\s+/).length);
    if (process.env.SHOTS) for (const n of process.env.SHOTS.split(',')) await page.locator('.page').nth(+n - 1).screenshot({ path: join(out, `${id}-p${n}.png`) });
    await page.close();
    catalog.set(file, { term, no, title: meta.title, en: meta.en, icon: meta.icon ?? 'book', pages, file });
    // What the reader needs to open a console beside the page.
    const spots = [];
    sheets.forEach((s, k) => { const sec = sections[s.sec]; if (!sec.use) return; const p = k + front + 1, last = spots.at(-1); if (last && last.use === sec.use && last.to === p - 1 && last.sec === s.sec && last.step === s.step) last.to = p; else spots.push({ from: p, to: p, use: sec.use, sec: s.sec, step: s.step, cmds: sec.cmds }); });
    const used = new Set(spots.map((s) => s.use));
    const strip = ({ id, title, topology, objectives, difficulty, minutes, steps }) => ({ id, title, topology, objectives, difficulty, minutes, steps });
    writeFileSync(join(desk, `${id}${en ? '.en' : ''}.json`), JSON.stringify({ labs: labs.map(strip), nets: nets.filter((n) => used.has(n.id)).map((n) => strip(n.lab)), spots: spots.map(({ sec, step, ...s }) => (labs.some((l) => l.id === s.use) ? { from: s.from, to: s.to, use: s.use, step: sections[sec].title.endsWith(` · ${w.steps}`) ? step : 0 } : s)) }) + '\n');
    console.log(`${id} ${meta.title}: ${pages} trang, ${words} từ, ${labs.length} lab, ${nets.length} mạng mẫu, ${questions} câu hỏi, ${Math.round(pdf.length / 1024)} KB`);
  } catch (e) {
    failed++;
    console.error(`✗ ${id}: ${e.message.split('\n').slice(0, 40).join('\n')}`);
  }
}
await browser.close();
const list = [...catalog.values()].sort((a, b) => a.term - b.term || a.no - b.no);
writeFileSync(catalogFile, JSON.stringify(list, null, 1) + '\n');
console.log(`Tổng: ${list.length} chương, ${list.reduce((n, b) => n + b.pages, 0)} trang`);
process.exit(failed ? 1 : 0);
