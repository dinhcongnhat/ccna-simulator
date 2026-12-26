import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { pagePreview, webPage } from './helpers';

const site = fileURLToPath(new URL('./fixtures/site', import.meta.url));

/** A web site of the visitor goes onto PC1 as a folder, is published there and opened on PC3. */
async function published(page: Page) {
  const id = (s: string) => page.getByTestId(s);
  const outside: string[] = [];
  page.on('request', (r) => r.url().includes('outside.invalid') && outside.push(r.url()));
  await page.goto('./#/');
  await page.locator('.pc-screen[aria-label="Desktop PC1"]').click();
  await id('pc-app-files').click();
  await id('folder-import').setInputFiles(site);
  await expect(page.locator('.explorer-status')).toContainText('13 files imported');
  await page.locator('.share-list button', { hasText: 'site' }).first().click();
  await page.locator('.share-list button', { hasText: 'index.html' }).click();
  return { id, outside };
}
const browse = async (page: Page, url: string) => {
  await page.locator('.pc-screen[aria-label="Desktop PC3"]').click();
  await page.getByTestId('pc-app-browser').click();
  await page.getByTestId('web-url').fill(url);
  await page.getByTestId('web-url').press('Enter');
};

test('a site with grid, scripts, modules, fetch and storage works in the preview and over the lab network', async ({ page }) => {
  const { id, outside } = await published(page);
  // The preview finds the files next to the page.
  const preview = pagePreview(page);
  await expect(preview.locator('#module')).toHaveText('Hello from a module');
  await expect(preview.locator('.item')).toHaveText(['Router', 'Switch', 'Firewall']);
  page.once('dialog', (d) => {
    expect(d.message()).toContain('with 12 files');
    void d.accept();
  });
  await id('file-publish').click();
  await expect(page.locator('.explorer-status')).toContainText('http://192.168.10.10/');
  await id('devcfg-close-btn').click();

  await browse(page, '192.168.10.10');
  const view = webPage(page);
  await expect(page.locator('.web-browser summary strong')).toHaveText('Shop OneNet');
  await expect(view.locator('html')).toHaveClass('js');
  await expect(view.locator('h1')).toHaveCSS('color', 'rgb(0, 136, 119)');
  await expect(view.locator('body')).toHaveCSS('background-color', 'rgb(250, 250, 240)');
  await expect(view.locator('main')).toHaveCSS('display', 'grid');
  expect(await view.locator('.hero').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('data:image/svg+xml');
  await expect(view.locator('#module')).toHaveText('Hello from a module');
  await expect(view.locator('.item')).toHaveText(['Router', 'Switch', 'Firewall']);
  await expect(view.locator('#xhr')).toHaveText('3 products');
  // Pictures: from the page, changed by a script, and written by a script.
  const lamp = view.locator('#bulb');
  await expect(lamp).toHaveJSProperty('naturalWidth', 20);
  await lamp.click();
  await expect(lamp).toHaveJSProperty('naturalWidth', 30);
  await lamp.click();
  await expect(lamp).toHaveJSProperty('naturalWidth', 20);
  await expect(view.locator('#late')).toHaveJSProperty('naturalWidth', 30);
  await view.locator('#add').click();
  await expect(view.locator('#cart')).toHaveText('1');

  // Places in the page, forms, links with a query, cookies and storage that stay with the site.
  await view.getByRole('link', { name: 'Products' }).click();
  await expect(view.locator('#products')).toBeVisible();
  await view.getByRole('button', { name: 'Search' }).click();
  await expect(view.locator('#query')).toHaveText('q=router+1&kind=new');
  await expect(view.locator('#cookie')).toHaveText('visited=yes cart=1');
  await expect(id('web-url')).toHaveValue('http://192.168.10.10/about.html?q=router+1&kind=new');
  await view.getByRole('button', { name: 'Greet' }).click();
  await expect(view.getByText('Welcome!')).toBeVisible();
  await view.getByRole('button', { name: 'OK' }).click();
  await view.locator('#home').click();
  await expect(view.locator('h1')).toHaveText('Shop OneNet');
  await expect(view.locator('#cart')).toHaveText('1');

  // The index of a folder, and a frame in the page.
  await view.getByRole('link', { name: 'Docs' }).click();
  await expect(view.locator('h1')).toHaveText('Docs index');
  await expect(view.frameLocator('iframe').locator('h1')).toHaveText('About');
  await view.getByRole('link', { name: 'Back' }).click();
  await expect(view.locator('h1')).toHaveText('Shop OneNet');

  // What is not in the lab is named, and nothing was asked of the Internet.
  await expect(page.getByTestId('page-notes')).toContainText('https://cdn.outside.invalid/bootstrap.css');
  expect(outside).toEqual([]);
});

test('a page of the lab reaches neither the account of the visitor nor the site around it', async ({ page }) => {
  await page.goto('./#/');
  await page.evaluate(() => localStorage.setItem('secret', 'mine'));
  await page.locator('.pc-screen[aria-label="Desktop PC1"]').click();
  await page.getByTestId('pc-app-files').click();
  await page.getByTestId('html-new').click();
  const asked: string[] = [];
  page.on('request', (r) => /api\/v1|outside\.invalid/.test(r.url()) && asked.push(r.url()));
  await page.getByTestId('share-content').fill(`<p id=o></p><script>
    const out = []; const test = (n, f) => { try { out.push(n + ':' + f()); } catch (e) { out.push(n + ':' + e.name); } };
    test('parent', () => parent.document.title); test('top', () => top.localStorage.secret); test('store', () => localStorage.secret);
    test('origin', () => self.origin);
    const img = document.createElement('img'); img.setAttribute('src', 'https://outside.invalid/a.png'); document.body.append(img);
    const f = document.createElement('iframe'); f.src = '/api/v1/me'; document.body.append(f);
    navigator.sendBeacon && navigator.sendBeacon('/api/v1/beacon', 'x');
    fetch('/api/v1/me').then((r) => out.push('api:' + r.status), (e) => out.push('api:' + e.name)).finally(() => (o.textContent = out.join(' ')));
  </script>`);
  await expect(pagePreview(page).locator('#o')).toHaveText('parent:SecurityError top:SecurityError store:undefined origin:null api:TypeError');
  expect(asked).toEqual([]);
});

test('a page that keeps sending itself on is stopped, and one that leaves the lab says so', async ({ page }) => {
  await page.goto('./#/');
  await page.locator('.pc-screen[aria-label="Desktop PC1"]').click();
  await page.getByTestId('pc-app-files').click();
  await page.getByTestId('html-new').click();
  await page.getByTestId('share-content').fill('<h1>Loop</h1><script>location.reload()</script>');
  await page.getByTestId('share-save').click();
  await page.locator('.share-list button', { hasText: 'index.html' }).click();
  await expect(page.getByTestId('page-notes')).toContainText('keeps sending itself on', { timeout: 15000 });

  const asked: string[] = [];
  page.on('requestfinished', (r) => r.url().includes('outside.invalid') && asked.push(r.url()));
  await page.getByTestId('share-content').fill('<h1>Bye</h1><script>setTimeout(() => (location.href = "https://outside.invalid/x"), 100)</script>');
  await expect(page.getByTestId('page-notes')).toContainText('left the lab network', { timeout: 15000 });
  expect(asked).toEqual([]);
});
