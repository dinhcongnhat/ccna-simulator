import { expect, test, type Page } from '@playwright/test';
import { openTools } from './studio';

const id = (page: Page, x: string) => page.getByTestId(x);
/** The locale of the project decides the words, so buttons are found by either. */
const either = (vi: string, en: string) => new RegExp(`^(${vi}|${en})$`);

async function openEnterprise(page: Page) {
  await page.goto('./#/my-labs');
  await id(page, 'mylab-new').click();
  await page.getByText('Enterprise · Firewall, DMZ, VPN', { exact: true }).click();
  await id(page, 'mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(34, { timeout: 20_000 });
}

async function configure(page: Page, name: string) {
  await page.locator('.device-node .name').filter({ hasText: new RegExp(`^${name}$`) }).click();
  await id(page, 'sandbox-open-gui-btn').click();
}

test('the enterprise with a firewall pair passes its objectives, and a rule that is too wide fails one', async ({ page }) => {
  await openEnterprise(page);
  await page.getByRole('button', { name: /\(19\)/ }).click();
  await id(page, 'mylab-grade').click();
  await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(19, { timeout: 20_000 });
  await page.getByRole('button', { name: /\(19\)/ }).click();

  await configure(page, 'FW1');
  await id(page, 'cfg-nav-packet-tracer').click();
  await id(page, 'fw-trace-zone').selectOption('outside');
  await id(page, 'fw-trace-src').fill('198.51.100.10');
  await id(page, 'fw-trace-dst').fill('203.0.113.10');
  await id(page, 'fw-trace-dport').fill('22');
  await id(page, 'fw-trace-run').click();
  await expect(page.locator('.fw-verdict')).toHaveClass(/drop/);

  await id(page, 'cfg-nav-fw-policy').click();
  await page.locator('[data-testid^="cfg-acl-rules"][data-testid$="-add"]').click();
  // The new rule goes above the closing "deny ip any any".
  await expect(page.locator('.fw-table tr[data-action]').last()).toHaveAttribute('data-action', 'deny');
  await id(page, 'cfg-apply').click();
  await expect(id(page, 'cfg-apply')).toBeDisabled();
  await id(page, 'cfg-nav-packet-tracer').click();
  await id(page, 'fw-trace-zone').selectOption('outside');
  await id(page, 'fw-trace-src').fill('198.51.100.10');
  await id(page, 'fw-trace-dst').fill('203.0.113.10');
  await id(page, 'fw-trace-dport').fill('22');
  await id(page, 'fw-trace-run').click();
  await expect(page.locator('.fw-verdict')).toHaveClass(/allow/);
  await id(page, 'devcfg-close-btn').click();
  await page.getByRole('button', { name: /\(19\)/ }).click();
  await id(page, 'mylab-grade').click();
  await expect(page.locator('.mylab-objective-list .res-fail')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('.mylab-objective-list .res-fail')).toContainText('203.0.113.10:22');
});

test('objectives are picked from the running network', async ({ page }) => {
  await openEnterprise(page);
  await page.getByRole('button', { name: /\(19\)/ }).click();
  await id(page, 'objb-suggest').click();
  await id(page, 'objb-found').getByText('BFW1 · Gi0/0 = outside (0)').click();
  await id(page, 'objb-found').getByText(/^CORE1 · STP root VLAN 10$/).click();
  await id(page, 'objb-add-picked').click();
  await expect(page.locator('.mylab-objective-list li')).toHaveCount(21);
  await id(page, 'mylab-grade').click();
  await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(21, { timeout: 20_000 });
});

test('a controller window edits a WLAN and moves an AP to another channel', async ({ page }) => {
  await openEnterprise(page);
  await configure(page, 'WLC1');
  const panel = page.locator('dialog .wlc-panel');
  await panel.getByRole('button', { name: either('Sửa', 'Edit') }).nth(1).click();
  await panel.getByLabel('Security', { exact: true }).selectOption('wpa3-sae');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(panel.locator('tr', { hasText: 'Guest' })).toContainText('WPA3-Personal (SAE)');
  await expect(panel.locator('tr', { hasText: 'Guest' })).toContainText('Enabled');
  await panel.getByLabel('AP1 2.4 GHz').selectOption('11');
  await expect(panel.getByLabel('AP1 2.4 GHz')).toHaveValue('11');
  await expect(panel.getByLabel('Equivalent CLI')).toContainText('config 802.11b channel ap AP1 11');
});

test('a security rack comes cabled and configured, and its PC gets out through the firewalls', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  await openTools(page);
  await id(page, 'open-rack-generator').click();
  await expect(id(page, 'rack-kit-configured')).toBeChecked();
  await id(page, 'rack-kit-security').click();
  await id(page, 'view-tab-rack2d').click();
  for (const name of ['FW1', 'FW2']) await expect(page.locator('.r2d-dev-select', { hasText: name })).toHaveCount(1);
  await expect(page.getByText('10.101.10.100/24').first()).toBeVisible({ timeout: 15_000 });
  await page.locator('.r2d-dev-select', { hasText: 'FW1' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /GUI/ }).click();
  await id(page, 'cfg-nav-fw-failover').click();
  await id(page, 'cfg-nav-packet-tracer').click();
  await id(page, 'fw-trace-zone').selectOption('inside');
  await id(page, 'fw-trace-src').fill('10.101.10.100');
  await id(page, 'fw-trace-dst').fill('198.51.1.1');
  await id(page, 'fw-trace-run').click();
  await expect(page.locator('.fw-verdict')).toHaveClass(/allow/);
});
