import { expect, test } from '@playwright/test';
import { webPage } from './helpers';

test.describe('My Lab (guest, browser storage)', () => {
  test('creates a private lab, autosaves edits, keeps versions and restores the sandbox afterwards', async ({ page }) => {
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'checkpoint' : undefined));
    await page.goto('./#/');
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    const sandboxNodes = await page.locator('.react-flow__node').count();

    await page.goto('./#/my-labs');
    await page.getByTestId('mylab-new').click();
    await page.getByLabel(/Tên lab|Lab name/).fill('E2E lab');
    await page.getByTestId('mylab-create-submit').click();
    await expect(page).toHaveURL(/#\/my-labs\/local-/);
    await expect(page.locator('.react-flow__node')).toHaveCount(0);

    // Add a PC: the change is autosaved.
    await page.getByTestId('add-pc-btn').click();
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.locator('.mylab-save-state')).toContainText(/Đã lưu|Saved/, { timeout: 8000 });

    // Save a version and see it in History.
    await page.getByTestId('sandbox-save-lab-btn').click();
    await page.getByTestId('mylab-history-btn').click();
    await expect(page.locator('.mylab-timeline li')).toHaveCount(2);

    // Back to the list: one card, and the sandbox is untouched.
    await page.locator('.mylab-ws-head button', { hasText: 'My Lab' }).click();
    await expect(page.locator('.mylab-card')).toHaveCount(1);
    await expect(page.locator('.mylab-card .card-top')).toContainText(/1 (thiết bị|device)/);
    await page.goto('./#/');
    await expect(page.locator('.react-flow__node')).toHaveCount(sandboxNodes);
  });
});

test('an imported Enterprise WLAN still carries web traffic after saving and reloading', async ({ page }) => {
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.getByText('Import JSON file', {exact:true}).click();
  await page.locator('input[type=file]').setInputFiles('../../docs/examples/wifi-enterprise.cnetlab.json');
  await page.getByTestId('mylab-create-submit').click();
  const badge = page.locator('.device-node [data-badge=wifi]');
  await expect(badge).toHaveCount(1);
  await page.locator('.device-node', {hasText:'LAPTOP1'}).click();
  await page.getByTestId('panel-mode-gui').click();
  await page.getByTestId('devcfg-tab-wifi').click();
  await expect(page.locator('select:has(option[value=enterprise])')).toHaveValue('enterprise');
  await page.getByTestId('wifi-scan-btn').click();
  page.on('dialog', d => d.accept('wireless'));
  await page.getByTestId('sandbox-save-lab-btn').click();
  await expect(page.locator('.mylab-save-state')).toContainText('Saved');
  await page.reload();
  await expect(badge).toHaveCount(1);
  await page.locator('.device-node', {hasText:'LAPTOP1'}).click();
  await page.getByTestId('panel-mode-gui').click();
  await page.getByTestId('devcfg-tab-browser').click();
  await page.getByTestId('web-url').fill('http://192.168.10.100');
  await page.getByTestId('web-url').press('Enter');
  await expect(webPage(page).locator('body')).toContainText('Welcome to OneNetLab Server');
});

test('a file that is no lab is refused with the reason, and nothing is created', async ({ page }) => {
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.getByText('Import JSON file', { exact: true }).click();
  const bad = { title: 'Bad', topology: { devices: [{ kind: 'router', hostname: 'R1', at: [0, 0] }, { kind: 'router', hostname: 'R2', at: [200, 0] }], links: [{ from: 'R1', to: 'R2' }] } };
  await page.locator('input[type=file]').setInputFiles({ name: 'bad.cnetlab.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.getByRole('dialog')).toContainText('cable 1 has to look like');
  await page.keyboard.press('Escape');
  await expect(page.locator('.mylab-card')).toHaveCount(0);
});

test('the lab library fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./#/labs');
  await expect(page.getByTestId('lab-track-personal')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const box = (await page.getByTestId('lab-track-personal').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
});
