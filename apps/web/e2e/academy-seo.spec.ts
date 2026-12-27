import { expect, test } from '@playwright/test';

const HOST = 'https://onenetlab.com';

test('every address in the sitemap is a page with its own title, description and heading', async ({ request }) => {
  const sitemap = await (await request.get('./sitemap.xml')).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(urls.length).toBeGreaterThan(180);
  expect(await (await request.get('./robots.txt')).text()).toContain('Sitemap: ' + HOST + '/sitemap.xml');
  const titles = new Set<string>();
  for (const url of urls) {
    const html = await (await request.get(url.replace(HOST, '.') || './')).text();
    const pick = (re: RegExp) => re.exec(html)?.[1] ?? '';
    expect(pick(/<link rel="canonical" href="([^"]+)"/), url).toBe(url);
    expect(pick(/<html lang="(\w+)"/), url).toBe(/\/en(\/|$)/.test(url) ? 'en' : 'vi');
    expect(pick(/<meta name="description" content="([^"]+)"/).length, url).toBeGreaterThan(40);
    expect(html.match(/<h1[ >]/g), url).toHaveLength(1);
    expect(() => JSON.parse(pick(/<script type="application\/ld\+json">(.+?)<\/script>/)), url).not.toThrow();
    titles.add(pick(/<title>([^<]+)</));
  }
  expect(titles.size).toBe(urls.length);
});

test('a section address opens that section and gives way to the next view', async ({ page }) => {
  await page.goto('./labs');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kho Lab CCNA');
  await expect(page).toHaveTitle(/^Kho lab CCNA/);
  await page.locator('header a[href="#/courses"]').click();
  await expect(page).toHaveURL('/#/courses');
  await expect(page).toHaveTitle(/^Lộ trình học CCNA/);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', HOST + '/courses');
  await expect(page.locator('link[hreflang=en]')).toHaveAttribute('href', HOST + '/en/courses');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kho Lab CCNA');
});

test('an English lab address opens the lab in English', async ({ page }) => {
  await page.goto('./en/labs/router-basics');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Bring a router online · CCNA lab · OneNetLab');
  await expect(page.locator('.lab-panel')).toContainText('administratively down');
  await expect(page.locator('header img').first()).toHaveJSProperty('complete', true);
  expect(await page.locator('header img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the public pages can still be read', async ({ page }) => {
    await page.goto('./labs/router-basics');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Khởi động & cấu hình cơ bản Router');
    await page.getByRole('link', { name: 'Kho lab CCNA' }).click();
    await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});

test('dark is the default, also for a visitor who still has the old light default stored', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('academy:theme', 'light'));
  for (const view of ['./', './#/questions', './#/datacenter']) {
    await page.goto(view);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  }
  await page.goto('./#/questions');
  await page.getByRole('button', { name: 'Giao diện sáng' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('both languages link to all public labs and the three textbook terms before JavaScript', async ({ request }) => {
  const xml = await (await request.get('./sitemap.xml')).text();
  for (const prefix of ['', '/en']) {
    const labs = await (await request.get('.' + prefix + '/labs')).text();
    const paths = new Set([...labs.matchAll(/href="([^"]*\/labs\/[\w-]+)"/g)].map(match => match[1]));
    expect(paths.size).toBe(157);
    for (const path of paths) expect(xml).toContain(`<loc>${HOST}${path}</loc>`);
    const home = await (await request.get('.' + (prefix || '/'))).text();
    expect(home).toContain(`href="${prefix}/labs/sl-dev-cli-001"`);
    expect(home).toContain(`href="${prefix}/textbooks"`);
    expect(home).toContain('Nori AI');
    expect(home).toContain('name="twitter:image"');
    const library = await (await request.get('.' + prefix + '/textbooks')).text();
    expect(library.match(/<li>/g)).toHaveLength(56);
  }
});
