import { expect, test, type Page } from '@playwright/test';

const VIEWS = { home: './#/home', courses: './#/courses', sandbox: './#/', datacenter: './#/datacenter' };
const WIDTHS = [320, 360, 390, 430, 768, 900, 1021, 1191, 1280, 1920];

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
      await expect(page.locator('.home-header')).toHaveCount(1);
      await expect(page.getByTestId('header-login-btn')).toBeVisible();
      if (view === 'datacenter') await expect(page.getByTestId('grade-rack-lab-btn')).toBeVisible();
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
  await page.getByRole('button', { name: 'Thao tác khác' }).click();
  await page.getByTestId('sandbox-ask-ai').click();
  const drawer = page.getByTestId('ai-tutor-drawer');
  await expect(drawer).toBeVisible();
  // A question without a key is answered with what to do first; several of them fill the list.
  const input = drawer.getByLabel('Nhập câu hỏi cho trợ lý AI');
  for (let i = 1; i <= 3; i++) {
    await input.fill(`Câu hỏi ${i}`);
    await page.keyboard.press('Enter');
    await expect(drawer.getByTestId('ai-msg-assistant')).toHaveCount(i + 1);
  }
  await page.waitForTimeout(500);
  expect(await drawer.evaluate((e) => e.scrollTop)).toBe(0);
  const head = (await drawer.locator('.ai-gw-head').boundingBox())!;
  const bar = (await page.locator('.home-header').boundingBox())!;
  expect(head.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(drawer.getByRole('button', { name: 'Đóng bảng Trợ lý AI' })).toBeInViewport({ ratio: 1 });
  await expect(input).toBeInViewport({ ratio: 1 });
});
