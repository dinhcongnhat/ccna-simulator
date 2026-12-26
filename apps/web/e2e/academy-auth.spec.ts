import { expect, test, type Page } from '@playwright/test';

const providers = (page: Page, google: boolean) =>
  page.route('**/api/v1/auth/providers', (route) =>
    route.fulfill({ json: { google, registration: true, password: true, passwordReset: true } }),
  );

test('one Google handoff returns the learner to their original page', async ({ page }) => {
  await providers(page, true);
  const exchanges: unknown[] = [];
  await page.route('**/api/v1/auth/google/start**', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('returnTo')).toBe('#/courses');
    return route.fulfill({
      status: 302,
      headers: { Location: url.origin + '/#/auth/callback?code=browser-test&next=%23%2Fcourses' },
    });
  });
  await page.route('**/api/v1/auth/exchange', (route) => {
    exchanges.push(route.request().postDataJSON());
    return route.fulfill({
      json: { token: 'testing', user: { id: 'learner', displayName: 'Learner', email: 'learner@example.test', role: 'learner' } },
    });
  });
  await page.goto('./#/login?next=%23%2Fcourses');
  await page.getByTestId('switch-register').click();
  await page.getByTestId('google-signin-btn').click();
  await expect(page).toHaveURL(/#\/courses$/);
  await expect(page.getByTestId('ccna-path')).toBeVisible();
  expect(exchanges).toEqual([{ code: 'browser-test' }]);
});

test('expired handoff codes are removed and a retry keeps the intended destination', async ({ page }) => {
  await providers(page, true);
  await page.route('**/api/v1/auth/exchange', (route) => route.fulfill({ status: 401, json: { message: 'expired' } }));
  await page.goto('./#/auth/callback?code=bad&next=%23%2Fexam');
  await expect(page).toHaveURL(/#\/login\?error=google_state&next=%23%2Fexam$/);
  await expect(page.getByRole('alert')).toContainText('Phiên đăng nhập Google');
  await expect(page.getByTestId('google-signin-btn')).toBeVisible();
});

test('mobile login, reset and registration work without a Google provider', async ({ page }) => {
  await providers(page, false);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('./#/login');
  await expect(page.getByTestId('auth-submit')).toBeVisible();
  await page.getByRole('button', { name: /Quên mật khẩu/ }).click();
  await expect(page).toHaveURL(/#\/forgot-password$/);
  await expect(page.getByTestId('google-signin-btn')).toHaveCount(0);
  await page.locator('.auth-switch button').click();
  await expect(page.getByTestId('google-signin-btn')).toHaveCount(0);
  await page.getByTestId('switch-register').click();
  await expect(page).toHaveURL(/#\/register$/);
  await expect(page.getByTestId('google-signin-btn')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('login keeps the form first on phones and offers working console shortcuts on larger screens', async ({ page }) => {
  await providers(page, true);
  await page.goto('./#/login');
  const consoleLinks = page.locator('.login-console');
  await expect(consoleLinks.getByRole('link')).toHaveCount(3);
  await expect(page.locator('.auth-card-brand img')).toHaveAttribute('src', './ONL_LOGO.png');
  await page.locator('.login-network').evaluate((img) => (img as HTMLImageElement).decode());
  await expect(page.getByTestId('google-signin-btn')).toBeVisible();
  for (const width of [1440, 1024, 901, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(consoleLinks).toBeVisible({ visible: width > 900 });
    await expect(page.getByTestId('login-email-input')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await expect(consoleLinks).toContainText('CCNA path');
  await consoleLinks.getByRole('link', { name: /CCNA path/ }).click();
  await expect(page.getByTestId('ccna-path')).toBeVisible();
});

test('login fits compact desktops at actual size with both authentication methods', async ({ page }) => {
  await providers(page, true);
  await page.goto('./#/login');
  await expect(page.getByTestId('google-signin-btn')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [1280, 558],
    [1366, 600],
    [1024, 640],
    [1440, 725],
    [1920, 838],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.auth-footer')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
  }
});
test('each policy has linked sections in both languages and supports direct navigation', async ({ page }) => {
  for (const [doc, total] of [
    ['terms', 11],
    ['privacy', 12],
  ] as const) {
    await page.goto('./#/' + doc);
    const links = page.locator('.legal-index a');
    await expect(links).toHaveCount(total);
    await links.nth(4).click();
    await expect(page.locator('.legal-page section h2').nth(4)).toBeInViewport();
    await page.reload();
    await expect(page.locator('.legal-page section h2').nth(4)).toBeInViewport();
    await page.locator('.legal-topbar button').click();
    await expect(page.locator('.legal-index')).toContainText('Contact and requests');
    await links.last().click();
    await expect(page.locator('.legal-page section h2').last()).toBeInViewport();
    await page.locator('.legal-topbar button').click();
  }
});

test('mobile policy index opens, navigates to the contact section and folds away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto('./privacy');
  const toggle = page.locator('.legal-index button');
  await expect(page.locator('.legal-page h1')).toBeInViewport();
  await toggle.click();
  await page.locator('.legal-index a').last().click();
  await expect(page.locator('.legal-page section h2').last()).toBeInViewport();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

for (const theme of ['light', 'dark'] as const) {
  test(`legal header, wordmark and controls follow the saved ${theme} theme`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('academy:appearance', value), theme);
    const light = theme === 'light';
    const bar = page.locator('.legal-topbar');
    for (const path of ['./privacy', './terms']) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const { ink, background, controlFill, hoverFill } = await page.evaluate((light) => {
        const style = getComputedStyle(document.documentElement);
        const swatch = document.createElement('span');
        function color(token: string) {
          swatch.style.color = style.getPropertyValue(token);
          return swatch.style.color;
        }
        return {
          ink: color('--text'),
          background: color(light ? '--panel' : '--bg'),
          controlFill: color('--surface-subtle'),
          hoverFill: color('--accent-soft'),
        };
      }, light);
      await expect(bar).toHaveCSS('background-color', background);
      await expect(bar.locator('.onl-letter').first()).toHaveCSS('fill', ink);
      await expect(bar.locator('.btn-sm')).toHaveCount(2);
      for (const control of await bar.locator('.btn-sm').all()) {
        await expect(control).toHaveCSS('background-color', controlFill);
        await expect(control).toHaveCSS('color', ink);
        await control.hover();
        await expect(control).toHaveCSS('background-color', hoverFill);
        await expect(control).toHaveCSS('color', ink);
        await page.mouse.move(2, 250);
      }
      await bar.locator('button').click();
      await expect(bar.locator('a.btn-sm')).toHaveCSS('color', ink);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.reload();
      await expect(bar.locator('a.btn-sm')).toBeVisible();
      expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.setViewportSize({ width: 1280, height: 540 });
    }
  });
}
