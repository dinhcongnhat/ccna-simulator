import { expect, test, type Page } from '@playwright/test';

const VIEWS = { home: './#/home', courses: './#/courses', sandbox: './#/', datacenter: './#/datacenter' };
const WIDTHS = [320, 360, 390, 376, 430, 441, 768, 900, 1021, 1191, 1280, 1920];

/** Buttons and links of the header that can be seen, with their place. */
const controls = (page: Page) =>
  page.locator('.home-header .home-wrap').evaluate((wrap) => ({
    over: Math.max(wrap.scrollWidth - wrap.clientWidth, document.documentElement.scrollWidth - innerWidth),
    list: [...wrap.querySelectorAll<HTMLElement>('a, button')]
      .filter((e) => e.checkVisibility())
      .map((e) => {
        const { left, right, top, bottom } = e.getBoundingClientRect();
        return { name: (e.getAttribute('aria-label') ?? e.textContent ?? '').trim(), left, right, top, bottom };
      }),
  }));

for (const locale of ['vi', 'en'] as const) {
  test(`the navbar (${locale}) fits every width: sign in only, and appearance right next to language`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('academy:locale', l), locale);
    for (const [view, url] of Object.entries(VIEWS)) {
      await page.goto(url);
      // While a view loads, the header drawn before it can still be there.
      if (view === 'courses') await expect(page.getByTestId('ccna-path')).toBeVisible();
      if (view === 'sandbox') await expect(page.locator('.layout.sandbox')).toBeVisible();
      if (view === 'datacenter') await expect(page.getByTestId('grade-rack-lab-btn')).toBeVisible();
      await expect(page.locator('.home-header')).toHaveCount(1);
      await expect(page.getByTestId('header-login-btn')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 560 });
        const where = `${view} at ${width}px`;
        await expect.poll(async () => (await controls(page)).over, { message: where }).toBeLessThanOrEqual(1);
        const { list } = await controls(page);
        expect(list.filter((c) => /^(ai|đăng ký|sign up)$/i.test(c.name)), where).toEqual([]);
        for (const c of list) expect(c.left >= -1 && c.right <= width + 1, `${where}: ${c.name} is off the screen`).toBe(true);
        for (const [i, a] of list.entries())
          for (const b of list.slice(i + 1)) {
            const covered = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
            expect(covered, `${where}: ${a.name} and ${b.name} overlap`).toBe(false);
          }
        const language = (await page.getByTestId('locale-toggle').boundingBox())!;
        const theme = (await page.getByTestId('theme-toggle').boundingBox())!;
        expect(Math.abs(theme.x - language.x - language.width), where).toBeLessThanOrEqual(2);
        expect(Math.abs(theme.y - language.y), where).toBeLessThanOrEqual(1);
      }
    }
  });
}

test('the navbar stays at the top while Home scrolls, on a computer and on a phone', async ({ page }) => {
  for (const [width, height] of [[1440, 900], [390, 760]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('./#/home');
    const header = page.locator('.home-header');
    await expect(page.locator('.home-tour')).toBeVisible();
    for (const y of [600, 2000, 99_999]) {
      await page.evaluate((to) => window.scrollTo(0, to), y);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(500);
      expect(Math.round((await header.boundingBox())!.y), `${width}px, scrolled to ${y}`).toBe(0);
      // Nothing of the page lies over it.
      const covered = await header.evaluate((h) => [0.04, 0.5, 0.96].some((x) => !h.contains(document.elementFromPoint(innerWidth * x, h.clientHeight / 2))));
      expect(covered, `${width}px, scrolled to ${y}`).toBe(false);
    }
    if (width < 1021) await header.locator('.home-menu').click();
    await header.getByRole('link', { name: 'Kho Lab' }).click();
    await expect(page).toHaveURL(/#\/labs/);
  }
});

test('an account can still be made from the sign-in page', async ({ page }) => {
  await page.goto('./#/home');
  await page.getByTestId('header-login-btn').click();
  await expect(page).toHaveURL(/#\/login/);
  await page.getByTestId('switch-register').click();
  await expect(page).toHaveURL(/#\/register/);
});

test('the tutor opens whole on a low screen, and its title stays while messages scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('./#/');
  const long = `data: ${JSON.stringify({ t: 'Một dòng trả lời.\n\n'.repeat(12) })}\n\ndata: {"done":true,"remaining":5}\n\n`;
  await page.route('**/api/v1/ai/status', (r) => r.fulfill({ json: { available: true, signedIn: true, limit: 10, remaining: 9, resetsAt: new Date(Date.now() + 1e7).toISOString() } }));
  await page.route('**/api/v1/ai/chat', (r) => r.fulfill({ contentType: 'text/event-stream', body: long }));
  await page.getByTestId('sandbox-ask-ai').click();
  const panel = page.getByTestId('nori-panel');
  const input = panel.getByLabel('Câu hỏi cho Nori');
  for (let i = 1; i <= 3; i++) {
    await input.fill(`Câu hỏi ${i}`);
    await page.keyboard.press('Enter');
    await expect(panel.getByTestId('nori-assistant')).toHaveCount(i);
  }
  expect(await panel.evaluate((e) => e.scrollTop)).toBe(0);
  expect(await panel.locator('.nori-talk').evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  // A long answer is read from its first line, right under the question.
  await expect(panel.getByTestId('nori-user').last()).toBeInViewport({ ratio: 1 });
  const head = (await panel.locator('.nori-head').boundingBox())!;
  const bar = (await page.locator('.home-header').boundingBox())!;
  expect(head.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(panel.getByTestId('nori-close')).toBeInViewport({ ratio: 1 });
  await expect(input).toBeInViewport({ ratio: 1 });
});

test('navigation is centered in both languages and follows the selected theme', async ({ page }) => {
  await page.goto('./#/exam');
  const header = page.locator('.home-header');
  const tabs = page.locator('.course-tabs');
  await expect(tabs).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(header).toHaveCSS('background-color', 'rgb(4, 13, 28)');
  await page.getByTestId('theme-toggle').click();
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const links = page.locator('#home-nav a:not(.home-mobile-only)');
  for (const vi of [true, false]) {
    if (!vi) await page.getByTestId('locale-toggle').click();
    await expect(links).toHaveText(vi
      ? ['Lộ trình CCNA', 'Kho Lab', 'Luyện & Thi', 'Mô phỏng', 'Trung tâm dữ liệu']
      : ['CCNA path', 'Labs', 'Practice & exams', 'Sandbox', 'Data Center']);
    await expect(tabs.getByRole('button')).toHaveText(vi
      ? ['Kho câu hỏi', 'Thực hành PBQ', 'Thi thử', 'Lịch sử']
      : ['Questions', 'PBQ', 'Exam', 'History']);
    for (const width of [1440, 1191, 1021, 390, 320]) {
      await page.setViewportSize({ width, height: 760 });
      if (width < 1021) {
        await page.locator('.home-menu').click();
        await expect(page.locator('#home-nav')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        await page.keyboard.press('Escape');
      } else {
        const box = (await page.locator('#home-nav').boundingBox())!;
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1);
      }
      const first = (await tabs.locator('button').first().boundingBox())!;
      const last = (await tabs.locator('button').last().boundingBox())!;
      expect(Math.abs(first.x + last.x + last.width - width)).toBeLessThan(2);
    }
  }
  await page.reload();
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByTestId('locale-toggle')).toHaveText('EN');
  await page.getByTestId('theme-toggle').click();
  await expect(header).toHaveCSS('background-color', 'rgb(4, 13, 28)');
});

test('a language change from an English address survives reload', async ({ page }) => {
  await page.goto('./en/labs');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByTestId('locale-toggle').click();
  await expect(page).toHaveURL(/\/labs$/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.locator('#home-nav a[aria-current]')).toHaveText('Kho Lab');
});
