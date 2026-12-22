import { test, expect } from '@playwright/test';

test('creates Enterprise HQ, uses the Wi-Fi portal and VLAN printer, then grades the restored configuration', async ({ page }) => {
  const id = (x: string) => page.getByTestId(x);
  const pc = (x: string) => page.getByRole('button', { name: 'Desktop ' + x, exact: true });
  await page.goto('./#/my-labs');
  await id('mylab-new').click();
  await page.getByText('Enterprise · HQ', { exact: true }).click();
  await id('mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(15);
  await expect(page.locator('.react-flow__edge.cable-sfp-dac.link-up')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge.cable-fiber-mm.link-up')).toHaveCount(1);
  await pc('LAPTOP1').click();
  await expect(id('pc-desktop')).toContainText('10.60.50.100');
  await id('pc-app-browser').click();
  await id('web-url').fill('https://portal.corp.lab');
  await id('web-url').press('Enter');
  await expect(id('web-page').getByText('Cổng nội bộ')).toBeVisible();
  await id('devcfg-close-btn').click();
  await pc('PC2').click();
  await id('pc-app-office').click();
  await expect(id('office-address')).toHaveValue('print.corp.lab');
  await id('office-connect').click();
  await id('office-print').click();
  await expect(page.locator('.office-left [role=status]')).toContainText('#1 · Report.txt');
  await id('devcfg-close-btn').click();
  await expect(page.locator('.mylab-save-state')).toContainText('Saved', { timeout: 15000 });
  await page.reload();
  await expect(page.locator('.device-node [data-badge=wifi]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Objectives (27)' }).click();
  await id('mylab-grade').click();
  await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(27, { timeout: 12000 });
  await expect(page.locator('.mylab-objective-list .res-fail')).toHaveCount(0);
});

test('imports HQ and edits DHCP relay through the CORE1 VLAN table', async ({ page }) => {
  const id = (x: string) => page.getByTestId(x);
  await page.goto('./#/my-labs');
  await id('mylab-new').click();
  await page.locator('input[value="file"]').check();
  await page.locator('.mylab-dialog input[type=file]').setInputFiles('../../docs/examples/enterprise-hq.cnetlab.json');
  await id('mylab-create-submit').click();
  await page
    .locator('.device-node .name')
    .filter({ hasText: /^CORE1$/ })
    .click();
  await id('sandbox-open-gui-btn').click();
  await id('cfg-nav-svi').click();
  const helper = id('cfg-svi-helpers-0-ip');
  await id('cfg-pick-Vlan10').click();
  await expect(id('cfg-svi-ip-ip')).toHaveValue('10.60.10.1');
  await expect(helper).toHaveValue('10.60.40.20');
  await helper.fill('10.60.40.500');
  await expect(id('cfg-apply')).toBeDisabled();
  await helper.fill('10.60.40.20');
  await id('cfg-svi-helpers-0-remove').click();
  await id('cfg-apply').click();
  await expect(helper).toHaveCount(0);
  await id('cfg-pick-Vlan20').click();
  await expect(helper).toHaveValue('10.60.40.20');
  await id('cfg-pick-Vlan10').click();
  await expect(helper).toHaveCount(0);
  await id('cfg-svi-helpers-add').click();
  await helper.fill('10.60.40.20');
  await id('cfg-apply').click();
  await expect(id('devcfg-feedback')).toContainText('Applied');
  await id('devcfg-close-btn').click();
  await page.getByRole('button', { name: 'Objectives (27)' }).click();
  await page.locator('.mylab-brief summary').click();
  await expect(page.locator('.mylab-brief p')).toContainText('print.corp.lab');
  await id('mylab-grade').click();
  await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(27, { timeout: 12000 });
});

test('Core Switch is directly available by click, model menu and drag in Sandbox', async ({ page }) => {
  const id = (x: string) => page.getByTestId(x);
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('./#/');
  const core = id('add-l3switch-btn');
  await expect(core.locator('.tb-core-name')).toHaveText('Core Switch');
  await expect(core.locator('.tb-core-name')).toBeVisible();
  await expect(core.locator('.ico-l3switch')).toBeVisible();
  await core.dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 380, y: 90 } });
  await expect(page.locator('.device-node:has(.ico-l3switch) .name')).toHaveText('CORE1');
  await id('sandbox-open-gui-btn').click();
  await id('cfg-nav-ports').click();
  await expect(page.locator('[data-testid^="cfg-pick-Gi0/"]')).toHaveCount(26);
  await id('cfg-nav-svi').click();
  await expect(id('cfg-l3-routing')).toBeChecked();
  await id('devcfg-close-btn').click();
  await core.click();
  await expect(page.locator('.device-node:has(.ico-l3switch) .name')).toHaveText(['CORE1', 'CORE2']);
  await expect(page.locator('.device-node').filter({ hasText: 'CORE2' })).toBeInViewport({ ratio: 0.95 });
  await id('model-menu-l3switch').click();
  await id('add-l3switch-52').click();
  await id('sandbox-open-gui-btn').click();
  await id('cfg-nav-ports').click();
  await expect(page.locator('[data-testid^="cfg-pick-Gi0/"]')).toHaveCount(52);
});
