import { expect, test } from '@playwright/test';
import { openDevice, typeLines, webPage } from './helpers';

test('edits remote HTML, resolves DNS and navigates only inside the simulated browser', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('outside.invalid')) requests.push(r.url());
  });
  await page.goto('./#/labs/dns-records');
  await openDevice(page, 'SRV');
  await typeLines(page, 'cat >> ccna.lab.zone <<EOF', 'www IN A 192.168.1.100', 'EOF');
  await page.getByTestId('panel-mode-gui').click();
  await page.getByTestId('srv-svc-http').click();
  await page
    .getByTestId('web-body')
    .fill(
      '<link rel="stylesheet" href="/portal.css"><h1>Lab portal</h1><script>alert(1)</script><img src="https://outside.invalid/x"><a href="/login.html">Open login</a>',
    );
  await page.getByTestId('web-save').click();
  await page.getByRole('button', { name: '+ File', exact: true }).click();
  await page.getByTestId('web-path').fill('/portal.css');
  await page.getByLabel('Content-Type').selectOption('text/css');
  await page.getByTestId('web-body').fill('h1{color:#008877}body{background-image:url("https://outside.invalid/o")}');
  await page.getByTestId('web-save').click();
  await page.getByTestId('panel-mode-cli').click();
  await openDevice(page, 'PC1');
  await typeLines(page, 'ipconfig 192.168.1.15 255.255.255.0 192.168.1.1 192.168.1.100');
  await page.getByTestId('panel-mode-gui').click();
  await page.getByTestId('devcfg-tab-browser').click();
  const go = async (url: string) => {
    await page.getByTestId('web-url').fill(url);
    await page.getByTestId('web-url').press('Enter');
  };
  await go('http://www.ccna.lab');
  const view = webPage(page);
  await expect(view.getByText('Lab portal')).toBeVisible();
  // Its script runs, inside the frame of the page only.
  await view.getByRole('button', { name: 'OK' }).click();
  await expect(view.locator('h1')).toHaveCSS('color', 'rgb(0, 136, 119)');
  await expect(view.locator('img')).toHaveJSProperty('naturalWidth', 0);
  await view.getByText('Open login').click();
  await expect(view.getByText('Sign in')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(view.getByText('Lab portal')).toBeVisible();
  await go('https://www.ccna.lab');
  await expect(page.getByTestId('devcfg-feedback')).toContainText('mismatch');
  expect(requests).toEqual([]);
});
