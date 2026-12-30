import { expect, test } from '@playwright/test';

test('the public home opens a guest console without preloading simulator code and keeps Sandbox distinct', async ({ page }) => {
  const bundles: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'script') bundles.push(r.url());
  });
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('OneNetLab');
  await expect(page).toHaveTitle(/OneNetLab/);
  await expect(page.locator('header .onl-mark')).toHaveAttribute('src', './ONL_LOGO.png');
  await expect(page.locator('footer .onl-mark')).toHaveAttribute('src', './ONL_LOGO.png');
  await expect(page.locator('body')).not.toContainText(/CNETLAB/i);
  await expect(page.locator('.home-slides img')).toHaveCount(3);
  await expect(page.locator('.home-slides img').first()).toHaveJSProperty('complete', true);
  expect(
    await page
      .locator('.home-slides img')
      .first()
      .evaluate((img) => (img as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  expect(bundles.filter((url) => /\/(simulation|terminal|assessments|topology|App)-/.test(url))).toEqual([]);
  await page.getByRole('link', { name: 'Bắt đầu lab đầu tiên' }).click();
  await expect(page.locator('.lab-panel')).toContainText('Lần đầu vào CLI');
  await expect(page.locator('.xterm')).toBeVisible();
  await page.getByRole('link', { name: 'Trang chủ OneNetLab' }).click();
  await page.locator('.home-actions a[href="#/"]').click();
  await expect(page.locator('.layout.sandbox .device-node').first()).toBeVisible();
  await expect(page.locator('a[href*="reactflow.dev"], .react-flow__attribution')).toHaveCount(0);
  await expect(page.locator('.lab-panel')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('OneNetLab');
  await page.locator('footer a[href="#/dashboard"]').click();
  await expect(page.getByTestId('dashboard-view')).toBeVisible();
});

test('the tour switches screenshots, zooms with keyboard dismissal, and links to legal pages', async ({ page }) => {
  await page.goto('./#/home');
  for (const id of ['path', 'lab', 'exam', 'desktop', 'room', 'projects', 'sandbox']) {
    const toggle = page.locator('[aria-controls="info-' + id + '"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.home-preview img')).toHaveAttribute('src', './home/' + id + '.webp');
    await page.locator('.home-preview img').evaluate((img) => (img as HTMLImageElement).decode());
  }
  await page.locator('.home-preview').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.home-preview')).toBeFocused();
  await page.locator('.home-faq summary').first().click();
  await expect(page.locator('.home-faq p').first()).toBeVisible();
  await page.locator('footer a[href="./privacy"]').click();
  await expect(page.locator('#legal-title')).toBeInViewport();
  await page.locator('.auth-brand-link').click();
  await expect(page.locator('.home-header')).toBeInViewport();
});

test('mobile navigation, language and returning to the path', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./');
  await page.getByTestId('locale-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('h1')).toHaveText('OneNetLab');
  await expect(page.locator('.home-slogan p[aria-hidden=false]')).toContainText('Build your confidence.');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await expect(page.locator('#home-nav')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await page.locator('header').getByRole('link', { name: 'CCNA path' }).click();
  await expect(page.getByTestId('ccna-path')).toBeVisible();
  await page.goBack();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  for (const locale of ['en', 'vi']) {
    if (locale === 'vi') await page.getByTestId('locale-toggle').click();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 390, 561, 768, 981, 1024, 1161, 1191]) {
      await page.setViewportSize({ width, height: 812 });
      expect(await page.locator('.home-header .home-wrap').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test('a returning learner can open their dashboard through the avatar on the dark homepage', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('academy:authToken', 'local-test-session');
    localStorage.setItem('academy:appearance', 'dark');
  });
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 'learner', displayName: 'Learner', email: 'learner@example.test', role: 'learner' },
    }),
  );
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('header a[href="#/dashboard"]')).toHaveCount(0);
  await expect(page.locator('header a[href="#/login"]')).toHaveCount(0);
  await page.getByTestId('header-login-btn').click();
  await page.getByRole('menuitem', { name: 'Tổng quan' }).click();
  await expect(page.getByTestId('dashboard-view')).toBeVisible();
});

test('the hero changes every four seconds without controls, swiping, or moving the heading', async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  const slide = page.locator('.home-slides img[data-active=true]');
  const banner = page.locator('.home-banner');
  await expect(page.locator('.home-slides')).toHaveAttribute('data-running', 'true');
  await expect(banner.locator('button, .hero-motion, [data-current]')).toHaveCount(0);
  await expect(page.locator('h1 .onl-letter').first()).toHaveCSS('animation-name', 'letter-in');
  await page.locator('.home-slides img').evaluateAll((images) => Promise.all(images.map((img) => (img as HTMLImageElement).decode())));
  await banner.dispatchEvent('touchstart', { touches: [{ identifier: 1, clientX: 280, clientY: 320 }] });
  await banner.dispatchEvent('touchend', { changedTouches: [{ identifier: 1, clientX: 80, clientY: 315 }] });
  await expect(slide).toHaveAttribute('src', './home/fabric.webp');
  const position = await page.locator('h1').boundingBox();
  const slogan = page.locator('.home-slogan p[aria-hidden=false]');
  await expect(slogan).toContainText('Tự tay dựng mạng.');
  for (const [id, copy] of [
    ['configuration', 'Từ lệnh ping đầu tiên'],
    ['rack', 'Mỗi lần sửa lỗi,'],
    ['fabric', 'Tự tin làm chủ.'],
  ]) {
    await page.clock.fastForward(4100);
    await expect(slide).toHaveAttribute('src', './home/' + id + '.webp');
    await expect(slogan).toContainText(copy);
    expect(await page.locator('h1').boundingBox()).toEqual(position);
  }
  await page.locator('footer').scrollIntoViewIfNeeded();
  await expect(page.locator('.home-slides')).toHaveAttribute('data-running', 'false');
});

test('reduced motion keeps both the background and heading still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await expect(page.locator('.home-slides')).toHaveAttribute('data-running', 'false');
  await expect(page.locator('.home-slides img').first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('h1 .onl-letter').first()).toHaveCSS('animation-name', 'none');
});

test('a missing first slide falls back to an available image even with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/home/fabric*.webp', (route) => route.abort());
  await page.goto('./');
  const slide = page.locator('.home-slides img[data-active=true]');
  await expect(slide).toHaveAttribute('src', /\/(configuration|rack)\.webp/);
  await slide.evaluate((img) => (img as HTMLImageElement).decode());
});

test('OneNetLab keeps the same lettering on public pages, sign-in and the workspace', async ({ page }) => {
  await page.goto('./');
  const lettering = async (selector: string) => {
    const word = page.locator(selector + ' .onl-wordmark').first();
    await expect(word).toBeVisible();
    await expect(word).toHaveText('OneNetLab');
    return word.locator('path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')));
  };
  const original = await lettering('h1');
  expect(original).toHaveLength(10);
  for (const selector of ['header .home-brand', '.home-tour h2', 'footer .home-brand']) {
    expect(await lettering(selector)).toEqual(original);
  }
  await page.goto('./#/login');
  expect(await lettering('.login-title')).toEqual(original);
  expect(await lettering('.login-console-bar')).toEqual(original);
  await page.goto('./#/courses');
  expect(await lettering('.home-header .home-brand')).toEqual(original);
  await page.goto('./#/terms');
  expect(await lettering('.legal-topbar')).toEqual(original);
});

test('the OAuth policy links open standalone documents and keep the existing hash routes', async ({ page }) => {
  for (const [slug, title] of [
    ['privacy', 'Chính sách bảo mật'],
    ['terms', 'Điều khoản sử dụng'],
  ]) {
    const file = await page.request.get('./' + slug + '.html');
    expect(file.status()).toBe(200);
    expect(await file.text()).toContain('<h1 id="legal-title">' + title + '</h1>');
    for (const route of ['./' + slug, './#/' + slug]) {
      await page.goto(route);
      await expect(page.locator('#legal-title')).toHaveText(title);
      await expect(page).toHaveTitle(title + ' · OneNetLab');
    }
  }
});

test('the console continuously repeats without playback controls', async ({ page }) => {
  await page.clock.install();
  await page.goto('./');
  const demo = page.locator('.cli-demo');
  await expect(demo).toHaveAttribute('data-play', 'true');
  await expect(demo.getByRole('button')).toHaveCount(0);
  const lines = demo.locator('.cli-lines');
  await expect(lines).toContainText('ip address');
  await page.clock.runFor(4200);
  await expect(lines).toContainText('Success rate');
  await page.clock.runFor(3800);
  await expect(lines).not.toContainText('Success rate');
  await page.clock.runFor(5600);
  await expect(lines).toContainText('Success rate');
});

test('the exam guide compares both exam lengths', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.mock-facts')).toContainText('120');
  await page.locator('.mock-options button').first().click();
  await expect(page.locator('.mock-facts')).toContainText('24');
  await page.locator('.mock-preview a[href="#/exam"]').click();
  await expect(page.getByTestId('exam-cards')).toBeVisible();
});

test('Nori greets visitors and opens the tutor without sending a question', async ({ page }) => {
  await page.goto('./#/home');
  const link = page.locator('.mock-tutor');
  await link.scrollIntoViewIfNeeded();
  await expect(link.locator('picture')).toHaveAttribute('data-pose', 'home');
  const avatar = link.locator('img');
  const first = await avatar.screenshot();
  await expect.poll(async () => (await avatar.screenshot()).equals(first)).toBe(false);
  await link.focus();
  await expect(link.locator('picture')).toHaveAttribute('data-pose', 'happy');
  await link.press('Enter');
  await expect(page.getByTestId('nori-panel')).toBeVisible();
  await expect(page.getByTestId('nori-user')).toHaveCount(0);
});

test('topic links open the requested lab in the selected language', async ({ page }) => {
  await page.goto('./en');
  const links = page.locator('.practice-links a');
  await expect(links).toHaveCount(24);
  await links.getByText('OSPF', { exact: true }).click();
  await expect(page).toHaveURL(/\/en\/labs\/ospf-single-area$/);
  await expect(page.locator('.lab-panel')).toContainText('OSPF');
});

test('the foot of a page names the author and the address to write to, in both languages and on a phone', async ({ page }) => {
  await page.goto('./#/home');
  const views: [address: string, width: number, height: number, contact: string][] = [
    ['./#/home', 1280, 560, 'Liên hệ'],
    ['./privacy', 390, 844, 'Liên hệ'],
    ['./#/login', 1280, 560, 'Liên hệ'],
    // The language is remembered from here on.
    ['./en', 390, 844, 'Contact'],
  ];
  for (const [address, width, height, contact] of views) {
    await page.setViewportSize({ width, height });
    await page.goto(address);
    const credit = page.getByTestId('site-credit').last();
    await credit.scrollIntoViewIfNeeded();
    await expect(credit).toBeInViewport({ ratio: 1 });
    await expect(credit).toHaveText('OneNetLab developed by Công Nhất');
    await expect(credit).toHaveAttribute('href', 'https://www.facebook.com/congnhat.02');
    await expect(credit).toHaveAttribute('rel', /noopener/);
    const mail = page.getByTestId('site-contact').last();
    await expect(mail).toHaveText('congnhat@onenetlab.com');
    await expect(mail).toHaveAttribute('href', 'mailto:congnhat@onenetlab.com');
    await expect(mail.locator('xpath=ancestor::*[self::div][1]')).toContainText(contact);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), address).toBeLessThanOrEqual(0);
  }
});

test('the home illustration runs automatically without playback controls or slide indicators', async ({ page }) => {
  await page.clock.install();
  await page.goto('./#/home');
  const demo = page.locator('.cli-demo');
  const banner = page.locator('.home-banner');
  await expect(demo).toHaveAttribute('data-play', 'true');
  await expect(banner.locator('button, .hero-motion, [data-current]')).toHaveCount(0);
  const text = await demo.locator('.cli-lines').innerText();
  await page.clock.runFor(720);
  expect(await demo.locator('.cli-lines').innerText()).not.toBe(text);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(demo).toHaveAttribute('data-play', 'false');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(demo).toHaveAttribute('data-play', 'true');
});
