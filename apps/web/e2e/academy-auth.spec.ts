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
    return route.fulfill({ status: 302, headers: { Location: url.origin + '/#/auth/callback?code=browser-test&next=%23%2Fcourses' } });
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
