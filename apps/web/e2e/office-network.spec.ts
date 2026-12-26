import { test, expect } from '@playwright/test';
import { pagePreview, webPage } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.getByText('PC · DNS · Web', { exact: true }).click();
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.locator('.pc-screen')).toHaveCount(2);
});
test('uses DHCP, DNS and the browser to download a lab page into This PC', async ({ page }) => {
  const id = (name: string) => page.getByTestId(name);
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await id('pc-app-cli').click();
  const cmd = async (line: string, expected: string) => {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await expect(page.locator('dialog .xterm-rows')).toContainText(expected);
  };
  await cmd('ipconfig release', 'Connection-specific DNS Suffix');
  await expect(page.locator('dialog .xterm-rows')).not.toContainText('IPv4 Address');
  await cmd('ipconfig /renew', '192.168.10.21');
  await cmd('nslookup www.office.lab', 'ns.office.lab');
  await expect(page.locator('dialog .xterm-rows')).toContainText('192.168.10.100');
  await id('pc-close-app').click();
  await id('pc-app-browser').click();
  await id('web-url').fill('www.office.lab');
  await id('web-url').press('Enter');
  await expect(webPage(page).getByText('Office Portal')).toBeVisible();
  await id('web-download').click();
  await id('pc-close-app').click();
  await id('pc-app-computer').click();
  await page.locator('.explorer-places').getByRole('button', { name: 'Downloads' }).click();
  await page.getByRole('button', { name: 'index.html' }).click();
  await expect(pagePreview(page).getByText('Office Portal')).toBeVisible();
  await id('devcfg-close-btn').click();
  await expect(page.locator('.mylab-save-state')).toContainText('Saved', { timeout: 10000 });
  await page.reload();
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await expect(id('pc-desktop')).toContainText('192.168.10.21');
  await id('pc-app-cli').click();
  await cmd('nslookup www.office.lab', 'ns.office.lab');
  await id('pc-close-app').click();
  await id('pc-app-computer').click();
  await page.locator('.explorer-places').getByRole('button', { name: 'Downloads' }).click();
  await expect(page.getByRole('button', { name: 'index.html' })).toBeVisible();
});
test('publishes local HTML and previews it on another computer through DNS and mapped storage', async ({ page }) => {
  const id = (name: string) => page.getByTestId(name);
  const outside: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('outside.invalid')) outside.push(r.url());
  });
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Desktop PC2', exact: true }).click();
  await id('pc-app-files').click();
  await page.getByRole('button', { name: 'index.html' }).click();
  await id('share-content').fill(
    '<style>h1{color:#ff00ff}body{background:url(https://outside.invalid/x)}</style><h1>Preview v2</h1><script>window.bad=1</script><img src="https://outside.invalid/img"><p style="background:url(https://outside.invalid/y)">Hello</p>',
  );
  await expect(pagePreview(page).locator('h1')).toHaveCSS('color', 'rgb(255, 0, 255)');
  await expect(pagePreview(page).locator('img')).toHaveJSProperty('naturalWidth', 0);
  expect(await page.evaluate(() => 'bad' in window)).toBe(false);
  await id('file-publish').click();
  await id('share-save').click();
  await id('devcfg-close-btn').click();
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await id('pc-app-browser').click();
  await id('web-url').fill('http://pc2.office.lab');
  await id('web-url').press('Enter');
  await expect(webPage(page).getByText('Preview v2')).toBeVisible();
  await id('pc-close-app').click();
  await id('pc-app-computer').click();
  await id('share-path').fill('\\\\pc2.office.lab\\Public');
  await id('share-connect').click();
  await page.getByRole('button', { name: 'Map drive', exact: true }).click();
  await page.locator('.explorer-side').getByRole('button', { name: 'This PC' }).click();
  await page.locator('.mapped-drive button').first().click();
  await page.getByRole('button', { name: 'index.html' }).click();
  await expect(pagePreview(page).getByText('Preview v2')).toBeVisible();
  expect(outside).toEqual([]);
});
test('previews a selected image and opens an HTML file by path on a phone', async ({ page }) => {
  const id = (name: string) => page.getByTestId(name);
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await id('pc-app-computer').click();
  await page.locator('.explorer-places').getByRole('button', { name: 'Pictures' }).click();
  await id('file-import').setInputFiles({
    name: 'picture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(id('file-preview').locator('img')).toHaveJSProperty('naturalWidth', 1);
  await id('share-save').click();
  await expect(page.getByRole('button', { name: 'picture.png' })).toBeVisible();
  await id('share-path').fill('\\\\pc2.office.lab\\Public\\index.html');
  await id('share-path').press('Enter');
  await expect(pagePreview(page).getByText('Xin chào từ PC2')).toBeVisible();
  expect(await page.locator('.explorer').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('renders a responsive document with CSS layout and blocks external resources', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('outside.invalid')) requests.push(r.url());
  });
  const id = (s: string) => page.getByTestId(s);
  await page.getByRole('button', { name: 'Desktop PC2', exact: true }).click();
  await id('pc-app-files').click();
  await page.getByRole('button', { name: 'index.html' }).click();
  await id('share-content').fill(
    '<!doctype html><html><head><title>Hidden title</title><style>:root{--ink:#127044} body{margin:0}.cards{display:grid;grid-template-columns:1fr 1fr;background:linear-gradient(90deg,#fff,#abc)} .cards > h2,td {color:var(--ink)} @media (max-width:1100px){td{padding:9px}}</style></head><body style="padding:18px"><main class="cards"><h2>Report</h2><table><tr><td colspan="2">Row</td></tr></table></main><img srcset="https://outside.invalid/test"><div style="background-image:url(https://outside.invalid/y)"></div><script>alert(1)</script></body></html>',
  );
  const preview = pagePreview(page);
  await expect(preview.locator('main')).toHaveCSS('display', 'grid');
  await expect(preview.locator('main')).toHaveCSS('background-image', /linear-gradient/);
  await expect(preview.locator('h2')).toHaveCSS('color', 'rgb(18, 112, 68)');
  await expect(preview.locator('td')).toHaveCSS('padding-top', '9px');
  await expect(preview.locator('body')).toHaveCSS('padding-top', '18px');
  await expect(preview.locator('img[srcset]')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'OK' })).toBeVisible();
  expect(requests).toEqual([]);
});
