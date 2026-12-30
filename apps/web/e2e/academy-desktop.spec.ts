import { expect, test } from '@playwright/test';

test('opens the same PC desktop from the logical diagram and the fallback workbench', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { __DISABLE_WEBGL_TEST__: true }));
  await page.goto('./#/datacenter?lab=rack-42u');
  await page.getByTestId('view-tab-2d').click();
  await page.locator('.pc-screen[aria-label="Desktop PC1"]').click();
  await page.getByTestId('pc-app-ip').click();
  await page.getByTestId('gui-ipv4-input').fill('192.168.10.17');
  await page.getByTestId('gui-apply-ip-btn').click();
  await page.getByTestId('devcfg-close-btn').click();
  await page.getByTestId('view-tab-rack2d').click();
  await page.locator('.r2d-bench-card', { hasText: 'PC1' }).getByRole('button', { name: 'Desktop' }).click();
  await expect(page.getByTestId('pc-desktop')).toContainText('192.168.10.17');
});
