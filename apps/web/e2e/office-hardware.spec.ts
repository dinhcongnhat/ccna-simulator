import { test, expect, type Page } from '@playwright/test';

async function office(page: Page) {
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.getByText('Office · Wi-Fi · VoIP', { exact: true }).click();
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.locator('.device-node [data-badge=wifi]')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge.cable-sfp-dac.link-up')).toHaveCount(1);
}
async function gui(page: Page, name: string) {
  await page
    .locator('.device-node .name')
    .filter({ hasText: new RegExp('^' + name + '$') })
    .click();
  await page.getByTestId('sandbox-open-gui-btn').click();
  await expect(page.getByTestId('device-config-modal')).toBeVisible();
}
test('prints a document, scans from the WLAN and persists the output and printer state', async ({ page }) => {
  await office(page);
  const id = (x: string) => page.getByTestId(x);
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await id('pc-app-office').click();
  await id('office-connect').click();
  await id('office-print').click();
  await expect(page.locator('.office-left [role=status]')).toContainText('#1 · Report.txt');
  await id('devcfg-close-btn').click();
  await gui(page, 'SCAN1');
  await id('scanner-input').fill('Signed document');
  await id('scanner-load').click();
  await id('devcfg-close-btn').click();
  await page.getByRole('button', { name: 'Desktop LAPTOP1', exact: true }).click();
  await id('pc-app-office').click();
  await id('office-address').fill('192.168.10.61');
  await id('office-address').press('Enter');
  await id('office-scan').click();
  await expect(id('file-preview')).toContainText('Signed document');
  await id('devcfg-close-btn').click();
  await expect(page.locator('.mylab-save-state')).toContainText('Saved', { timeout: 15000 });
  await page.reload();
  await expect(page.locator('.device-node [data-badge=wifi]')).toHaveCount(1);
  await gui(page, 'MFP1');
  await expect(id('printer-status-card')).toContainText('1 jobs');
  await id('devcfg-close-btn').click();
  await page.getByRole('button', { name: 'Desktop LAPTOP1', exact: true }).click();
  await id('pc-app-computer').click();
  await page.locator('.explorer-places').getByRole('button', { name: 'Documents' }).click();
  await page.getByRole('button', { name: 'Scan-001.txt' }).click();
  await id('file-preview-btn').click();
  await expect(id('file-preview')).toContainText('Signed document');
});
test('accepts, ends and declines an incoming call without opening the receiving handset', async ({ page }) => {
  await office(page);
  const id = (x: string) => page.getByTestId(x);
  await gui(page, 'PHONE1');
  await id('voip-ext-input').fill('1002');
  const call = page.getByRole('button', { name: 'Call', exact: true });
  await call.click();
  await expect(id('incoming-call')).toContainText('1001');
  await id('call-accept').click();
  await expect(id('voip-status-card')).toContainText('RTP');
  await page.locator('dialog .phone-keys').getByRole('button', { name: '5', exact: true }).click();
  await expect(id('incoming-call')).toContainText('DTMF 5');
  await id('call-end').click();
  await expect(id('voip-status-card')).toContainText('idle');
  await call.click();
  await id('call-end').click();
  await expect(id('incoming-call')).toHaveCount(0);
  await expect(id('voip-status-card')).toContainText('idle');
});
test('drops a scanner from the palette at the requested flow coordinates', async ({ page }) => {
  await page.goto('./#/');
  const target = page.locator('.react-flow__pane');
  await page.getByTestId('add-scanner-btn').dragTo(target, { targetPosition: { x: 152, y: 142 } });
  const scanner = page.locator('.device-node').filter({ hasText: 'SCAN1' });
  await expect(scanner).toBeVisible();
  const box = await scanner.boundingBox(),
    pane = await target.boundingBox();
  expect(Math.abs(box!.x + box!.width / 2 - pane!.x - 152)).toBeLessThan(40);
});

test('a standalone scanner rejects an empty bed and sends a selected PNG on a phone-sized screen', async ({ page }) => {
  await office(page);
  const id = (x: string) => page.getByTestId(x);
  const connect = async () => {
    await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
    await id('pc-app-office').click();
    await id('office-address').fill('192.168.10.61');
    await id('office-connect').click();
    await id('office-scan').click();
  };
  await connect();
  await expect(page.locator('.office-error')).toContainText('Load a document');
  await id('devcfg-close-btn').click();
  await gui(page, 'SCAN1');
  await id('scanner-file').setInputFiles({
    name: 'note.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(id('file-preview').locator('img')).toHaveJSProperty('naturalWidth', 1);
  await id('scanner-load').click();
  await id('devcfg-close-btn').click();
  await connect();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator('.office-left [role=status]')).toContainText('Scan-001.png');
  await expect(id('file-preview').locator('img')).toHaveJSProperty('naturalWidth', 1);
  expect(await page.locator('.office-window').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('prints a page range from an unsaved Ctrl+P draft and shows just the selected pages in the tray', async ({ page }) => {
  await office(page);
  const id = (x: string) => page.getByTestId(x);
  await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
  await id('pc-app-files').click();
  await page.getByRole('button', { name: 'Report.txt' }).click();
  await id('share-content').fill(Array.from({ length: 70 }, (_, i) => 'Line ' + (i + 1)).join('\n'));
  await id('share-content').press('Control+p');
  await id('office-connect').click();
  await id('print-copies').fill('2');
  await id('print-sides').selectOption('both');
  await id('print-first').fill('2');
  await expect(id('office-print')).toContainText('2 sheets');
  await id('office-print').click();
  await expect(page.locator('.office-left [role=status]')).toContainText('#1 · Report.txt');
  await id('devcfg-close-btn').click();
  await gui(page, 'MFP1');
  await expect(id('printer-status-card')).toContainText('83/100');
  await expect(id('file-preview')).toContainText('Line 31');
  await expect(id('file-preview')).not.toContainText('Line 30');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(id('file-preview')).toContainText('Line 61');
  await id('printer-network').click();
  await expect(id('gui-ipv4-input')).toHaveValue('192.168.10.60');
  await id('printer-scan').click();
  await expect(id('scanner-input')).toBeVisible();
});
