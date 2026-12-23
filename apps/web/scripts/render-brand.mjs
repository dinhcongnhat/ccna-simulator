// Draws the brand images of the simulated hardware from the logo artwork and the site's own lettering:
//   lockup.webp     logo and name side by side, transparent: rack nameplates and the computers' desktop
//   wallpaper.webp  the desktop background
//   screen.webp     the wallpaper with the logo on it, for screens too small to show a real desktop
// Run `node scripts/render-brand.mjs` after changing the logo or the wordmark, and commit the result.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const out = 'src/assets/brand/';
const vite = await createServer({ logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { BrandName } = await vite.ssrLoadModule('/src/components/BrandLogo.tsx');
const markup = renderToStaticMarkup(createElement(BrandName));
await vite.close();
const wordmark = markup
  .slice(markup.indexOf('<svg'), markup.indexOf('</svg>') + 6)
  .replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1108" height="140" color="#fff"');
const logo = await readFile(out + 'ONL_LOGO.png');

const browser = await chromium.launch();
const page = await browser.newPage();
const images = await page.evaluate(
  async ([logoUrl, wordUrl]) => {
    const load = async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    };
    const [logo, word] = await Promise.all([load(logoUrl), load(wordUrl)]);
    const sheet = (width, height) => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');

    /** The logo without the empty border of its file. */
    const mark = (ctx, x, y, height) => {
      const [sx, sy, sw, sh] = [228, 67, 1720, 596];
      ctx.drawImage(logo, sx, sy, sw, sh, x, y, (height * sw) / sh, height);
      return (height * sw) / sh;
    };
    /** Its dark strokes disappear on a dark surface without some light behind them. */
    const glow = (ctx, blur, color, draw) => {
      ctx.save();
      ctx.shadowBlur = blur;
      ctx.shadowColor = color;
      draw();
      ctx.restore();
      draw();
    };

    const lockup = sheet(1600, 220);
    glow(lockup, 26, 'rgba(40,150,255,.75)', () => mark(lockup, 30, 26, 168));
    glow(lockup, 18, 'rgba(40,150,255,.5)', () => lockup.drawImage(word, 560, 47, 1000, (1000 * 140) / 1108));

    const wallpaper = sheet(1920, 1080);
    {
      const c = wallpaper;
      const sky = c.createRadialGradient(1500, 300, 40, 1300, 420, 1500);
      for (const [at, color] of [[0, '#0f4fb8'], [0.28, '#0a3180'], [0.6, '#071b48'], [1, '#040d1c']]) sky.addColorStop(at, color);
      c.fillStyle = sky;
      c.fillRect(0, 0, 1920, 1080);
      // Each ribbon is many fine threads between two curves, added up like light through silk.
      const ribbon = (a, b, threads, colors, width, strength) => {
        c.globalCompositeOperation = 'lighter';
        for (let i = 0; i < threads; i++) {
          const t = i / (threads - 1);
          const p = a.map(([x, y], k) => [x + (b[k][0] - x) * t, y + (b[k][1] - y) * t * t * (3 - 2 * t)]);
          const line = c.createLinearGradient(...p[0], ...p[3]);
          colors.forEach((color, k) => line.addColorStop(k / (colors.length - 1), color));
          c.strokeStyle = line;
          c.lineWidth = width;
          c.globalAlpha = strength * (0.18 + 0.82 * (1 - t) ** 2.2);
          c.beginPath();
          c.moveTo(...p[0]);
          c.bezierCurveTo(...p[1], ...p[2], ...p[3]);
          c.stroke();
        }
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
      };
      ribbon([[-80, 1010], [620, 1130], [980, 560], [2010, 640]], [[-80, 1330], [760, 1290], [1180, 1000], [2010, 1180]], 210, ['#0a2a9000', '#0b46d8', '#0a7bff', '#12c8ff', '#0a5de0'], 5, 0.1);
      ribbon([[-80, 860], [560, 1010], [900, 210], [2010, 250]], [[-80, 1150], [740, 1190], [1160, 660], [2010, 700]], 230, ['#06184a00', '#0a3bc8', '#0b8cff', '#22e2ff', '#0c62ea'], 5, 0.085);
      ribbon([[420, 1130], [900, 900], [1250, -60], [2010, -40]], [[700, 1130], [1180, 930], [1420, 260], [2010, 190]], 170, ['#04123c00', '#0a35b4', '#0d6cf4', '#0b58d8', '#0a2a90'], 5, 0.06);
      const shade = c.createLinearGradient(0, 0, 1150, 0);
      shade.addColorStop(0, 'rgba(4,13,28,.72)');
      shade.addColorStop(1, 'rgba(4,13,28,0)');
      c.fillStyle = shade;
      c.fillRect(0, 0, 1920, 1080);
    }

    const screen = sheet(800, 500);
    screen.drawImage(wallpaper.canvas, 96, 0, 1728, 1080, 0, 0, 800, 500);
    screen.fillStyle = 'rgba(4,13,28,.42)';
    screen.fillRect(0, 0, 800, 500);
    glow(screen, 34, 'rgba(60,170,255,.95)', () => mark(screen, 161, 126, 166));
    glow(screen, 16, 'rgba(40,150,255,.6)', () => screen.drawImage(word, 165, 330, 470, (470 * 140) / 1108));

    return { lockup: lockup.canvas.toDataURL('image/webp', 0.9), wallpaper: wallpaper.canvas.toDataURL('image/webp', 0.86), screen: screen.canvas.toDataURL('image/webp', 0.88) };
  },
  ['data:image/png;base64,' + logo.toString('base64'), 'data:image/svg+xml;base64,' + Buffer.from(wordmark).toString('base64')],
);
await browser.close();
for (const [name, url] of Object.entries(images)) {
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  await writeFile(`${out}${name}.webp`, bytes);
  console.log(name, Math.round(bytes.length / 1024) + ' KB');
}
