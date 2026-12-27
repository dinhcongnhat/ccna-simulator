// The network symbols of the app (router: a cylinder with four arrows, switch: a flat box with crossing arrows …),
// drawn into the books, so that a page and the console beside it show the same picture.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';
const root = resolve(import.meta.dirname, '../..'), dir = mkdtempSync(join(tmpdir(), 'onl-symbols-'));
const entry = join(dir, 'entry.jsx'), file = join(dir, 'symbols.mjs');
writeFileSync(entry, `import { createElement } from ${JSON.stringify(join(root, 'node_modules/react/index.js'))};
import { renderToStaticMarkup } from ${JSON.stringify(join(root, 'node_modules/react-dom/server.node.js'))};
import { DeviceIcon } from ${JSON.stringify(join(root, 'apps/web/src/components/DeviceIcon.tsx'))};
export const draw = (kind, size) => renderToStaticMarkup(createElement(DeviceIcon, { kind, size, x: -size / 2, y: -size * 0.375 }));`);
await build({ input: entry, platform: 'node', logLevel: 'silent', resolve: { alias: { '@ccna-sim/engine': join(root, 'packages/engine/src/index.ts') } }, transform: { define: { 'process.env.NODE_ENV': '"production"' } }, output: { file, format: 'esm', codeSplitting: false } });
const { draw } = await import(pathToFileURL(file).href);

/** The colours of the symbols, from the style sheets of the app: light theme only. */
export const symbolCss = ['apps/web/src/styles.css', 'apps/web/src/styles/canvas.css']
  .flatMap((f) => readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) ?? [])
  .filter((r) => /\.ico-/.test(r.split('{')[0]) && !/data-theme|tb-menu|pc-monitor/.test(r)).join('');

const KINDS = { router: 'router', switch: 'switch', l3switch: 'l3switch', pc: 'pc', laptop: 'laptop', server: 'server', firewall: 'firewall', ap: 'ap', wlc: 'wlc', phone: 'voip', printer: 'printer', cloud: 'cloud', internet: 'cloud', camera: 'camera' };
const slab = (w) => `<path class="ico-top" d="M${12 - w} -10H${w}L${w - 12} 1H${-w}Z"/><path class="ico-side" d="M${w - 12} 1L${w} -10V3L${w - 12} 15Z"/><path class="ico-front" d="M${-w} 1H${w - 12}V15H${-w}Z"/>`;
const person = (bad) => `<g class="${bad ? 'ico-bad' : ''}"><path class="ico-front" d="M-15 17A15 14 0 0 1 15 17Z"/><circle class="ico-top" cx="0" cy="-8" r="8"/>${bad ? '<path class="ico-side" d="M-9 -10H9V-6H-9Z"/>' : ''}</g>`;
// Drawn here: the app has no such devices.
const OWN = {
  // A hub repeats to every port: one arrow both ways.
  hub: `${slab(27)}<g class="ico-arrows"><path d="M-13 -4.500L-6 -8V-6H10V-8L15 -4.500L8 -1V-3H-8V-1Z"/></g>`,
  modem: `${slab(25)}<path d="M-19 10Q-15 3 -11 8T-3 8T5 6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`,
  mobile: '<rect class="ico-front" x="-10" y="-19" width="20" height="36" rx="3.500"/><rect class="ico-screen" x="-7.500" y="-15" width="15" height="25" rx="1"/><circle class="ico-led" cy="13.500" r="1.700"/>',
  user: person(false),
  attacker: person(true),
};
export const isSymbol = (kind) => kind in KINDS || kind in OWN;
export function symbol(kind) {
  if (OWN[kind]) return `<g class="device-icon">${OWN[kind]}</g>`;
  if (!KINDS[kind]) throw Error('No symbol for ' + kind);
  // A group, not a nested picture: the style of a figure would size that as well.
  return draw(KINDS[kind], 64).replace(/<title>.*?<\/title>/, '')
    .replace(/^<svg class="([^"]*)"[^>]*>/, '<g class="$1" transform="translate(-33.6 -27) scale(1.05)">').replace(/<\/svg>$/, '</g>');
}
