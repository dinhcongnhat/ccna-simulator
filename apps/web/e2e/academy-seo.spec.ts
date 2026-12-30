import { expect, test } from '@playwright/test';

const HOST = 'https://onenetlab.com';

test('every address in the sitemap is a page with its own title, description and heading', async ({ request }) => {
  const sitemap = await (await request.get('./sitemap.xml')).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(urls.length).toBeGreaterThan(180);
  expect(await (await request.get('./robots.txt')).text()).toContain('Sitemap: ' + HOST + '/sitemap.xml');
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  const published = new Set(urls);
  const linksIn = new Map<string, number>();
  const entries = new Map([...sitemap.matchAll(/<url><loc>([^<]+)<\/loc>(.*?)<\/url>/g)].map(m => [m[1], m[2]]));
  for (const url of urls) {
    const html = await (await request.get(url.replace(HOST, '.') || './')).text();
    const pick = (re: RegExp) => re.exec(html)?.[1] ?? '';
    expect(pick(/<link rel="canonical" href="([^"]+)"/), url).toBe(url);
    expect(pick(/<html lang="(\w+)"/), url).toBe(/\/en(\/|$)/.test(url) ? 'en' : 'vi');
    const description = pick(/<meta name="description" content="([^"]+)"/);
    // Shorter says too little, longer is cut off in search results.
    expect(description.length, url).toBeGreaterThanOrEqual(70);
    expect(description.length, url).toBeLessThanOrEqual(165);
    descriptions.add(description);
    expect(pick(/<meta property="og:description" content="([^"]+)"/), url).toBe(description);
    expect(pick(/<meta name="twitter:description" content="([^"]+)"/), url).toBe(description);
    const paths = [...html.matchAll(/<a [^>]*href="(\/[^"#?]*)(?:\?[^"]*)?"/g)].map(m => m[1]!);
    for (const path of new Set(paths)) if (HOST + path !== url) linksIn.set(HOST + path, (linksIn.get(HOST + path) ?? 0) + 1);
    const words = html.slice(html.indexOf('class="prerendered"')).replace(/<script[\s\S]*/, '').replace(/<(header|footer)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(word => /\p{L}/u.test(word));
    expect(words.length, url).toBeGreaterThanOrEqual(/\/(sandbox|exam|questions|datacenter|packet-tracer-alternative)$/.test(url) ? 250 : 50);
    expect(paths.filter(path => !published.has(HOST + path)), url).toEqual([]);
    expect(html.match(/<h1[ >]/g), url).toHaveLength(1);
    const base = url.slice(HOST.length).replace(/^\/en(?=\/|$)/, '') || '/';
    const english = HOST + '/en' + (base === '/' ? '' : base);
    // Readers of any other language are sent to the English page.
    for (const [lang, href] of [['vi', HOST + base], ['en', english], ['x-default', english]]) {
      expect(html, url).toContain(`rel="alternate" hreflang="${lang}" href="${href}"`);
      expect(entries.get(url), url).toContain(`hreflang="${lang}" href="${href}"`);
    }
    expect(html, url).toContain(`property="og:url" content="${url}"`);
    const image = HOST + (url === english ? '/og-en.png' : '/og.png');
    expect(html, url).toContain(`property="og:image" content="${image}"`);
    expect(html, url).toContain(`name="twitter:image" content="${image}"`);
    expect(html, url).toContain('name="robots" content="index,follow,max-image-preview:large"');
    expect(() => JSON.parse(pick(/<script type="application\/ld\+json">(.+?)<\/script>/)), url).not.toThrow();
    const schema = JSON.parse(pick(/<script type="application\/ld\+json">(.+?)<\/script>/));
    expect(schema['@graph'], url).toContainEqual(expect.objectContaining({ url, inLanguage: url.startsWith(HOST + '/en') ? 'en' : 'vi' }));
    const title = pick(/<title>([^<]+)</);
    expect(title.replace(/&\w+;/g, '&').length, url).toBeGreaterThanOrEqual(25);
    expect(title.replace(/&\w+;/g, '&').length, url).toBeLessThanOrEqual(65);
    titles.add(title);
    // The day the text changed, never a day to come.
    const day = /<lastmod>(\d{4}-\d\d-\d\d)<\/lastmod>/.exec(entries.get(url)!)?.[1];
    expect(day, url).toBeTruthy();
    expect(Date.parse(day!), url).toBeLessThanOrEqual(Date.now());
  }
  expect(titles.size).toBe(urls.length);
  expect(descriptions.size).toBe(urls.length);
  expect(urls.filter(url => (linksIn.get(url === HOST + '/' ? url : url.replace(/\/$/, '')) ?? 0) < 3)).toEqual([]);
});

test('the Packet Tracer page opens in the app, in both languages, and says what it cannot do', async ({ page }) => {
  await page.goto('./en/packet-tracer-alternative');
  await expect(page.locator('#root > .prerendered')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A Packet Tracer alternative that runs in your browser');
  await expect(page.getByRole('table')).toContainText('cannot open .pkt or .pka files');
  await expect(page.getByRole('main')).toContainText('neither affiliated with nor endorsed by Cisco');
  await page.getByTestId('locale-toggle').click();
  await expect(page).toHaveURL('/packet-tracer-alternative');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thực hành CCNA trên trình duyệt thay cho Packet Tracer');
  await expect(page).toHaveTitle(/^Thay Packet Tracer/);
  await page.getByRole('main').getByRole('link', { name: 'OSPF một vùng' }).click();
  await expect(page).toHaveURL('/#/labs/ospf-single-area');
  await expect(page.locator('.lab-panel')).toBeVisible();
  await page.goto('./');
  await page.locator('footer a[href="#/packet-tracer-alternative"]').click();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', HOST + '/packet-tracer-alternative');
});

test('learners find the text of the search pages in the app as well', async ({ page }) => {
  await page.goto('./en/exam');
  await expect(page.locator('.page-guide').getByRole('heading', { name: 'How questions are weighted' })).toBeVisible();
  await page.goto('./en/questions');
  await expect(page.locator('.page-guide').getByRole('heading', { name: 'Question types' })).toBeVisible();
  await page.goto('./en/sandbox');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByTestId('sandbox-guide').click();
  const guide = page.getByTestId('guide-dialog');
  await expect(guide).toContainText('It does not run Cisco software');
  expect(await guide.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await guide.getByRole('button', { name: 'Close' }).click();
  await expect(guide).toHaveCount(0);
  await page.goto('./en/datacenter');
  await page.getByTestId('dc-more-btn').click();
  await page.getByTestId('dc-guide').click();
  await expect(guide).toContainText('console cable');
  await page.keyboard.press('Escape');
  await expect(guide).toHaveCount(0);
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
  await expect(page.locator('link[hreflang=x-default]')).toHaveAttribute('href', HOST + '/en/courses');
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
    expect(library).toContain(prefix ? 'Networks around us · 50 pages' : 'Mạng máy tính quanh ta · 49 trang');
    expect(library).toContain(prefix ? 'Browse 56 CCNA' : 'Tra cứu 56 chương');
    expect(library.match(/<li>/g)).toHaveLength(56);
  }
});

test('client navigation keeps public metadata aligned and removes it for private views', async ({ page }) => {
  await page.goto('./labs');
  const schema = page.locator('script[type="application/ld+json"]');
  const robots = page.locator('meta[name=robots]');
  await page.locator('header a[href="#/courses"]').click();
  await expect.poll(() => schema.textContent()).toContain('"@type":"Course"');
  await page.goto('./#/login');
  await expect(robots).toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel=canonical], link[hreflang], meta[property="og:url"], script[type="application/ld+json"]')).toHaveCount(0);
  await page.goto('./#/privacy');
  await expect(robots).toHaveAttribute('content', /^index,/);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', HOST + '/privacy');
  await expect(page.locator('link[hreflang]')).toHaveCount(3);
  await page.getByRole('button', { name: 'English' }).click();
  await expect.poll(() => schema.textContent()).toContain(HOST + '/en/privacy');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Privacy Policy · OneNetLab');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', HOST + '/og-en.png');
  await expect(page.locator('link[hreflang=x-default]')).toHaveAttribute('href', HOST + '/en/privacy');
  await page.goto('./#/labs/router-basics');
  await expect.poll(() => schema.textContent()).toContain('"@type":"LearningResource"');
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', HOST + '/en/labs/router-basics');
});
