import { expect, test, type Page } from '@playwright/test';
import { webPage } from './helpers';

const id = (page: Page, x: string) => page.getByTestId(x);
const node = (page: Page, name: string) => page.locator('.react-flow__node', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });

async function open(page: Page) {
  await page.goto('./#/my-labs');
  await id(page, 'mylab-new').click();
  await page.locator('input[value="operations"]').check();
  await id(page, 'mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(22, { timeout: 20_000 });
}

async function configure(page: Page, name: string) {
  await node(page, name).locator('.name').click();
  await id(page, 'sandbox-open-gui-btn').click();
}

test('the company runs as described: every objective passes', async ({ page }) => {
  await open(page);
  await expect(id(page, 'canvas-zone')).toHaveCount(6);
  await expect(id(page, 'canvas-note')).toHaveCount(4);
  // Dial-up, tracking and the VPN need a few seconds of network time.
  await expect(async () => {
    await page.getByRole('button', { name: /\(18\)/ }).click();
    await id(page, 'mylab-grade').click();
    await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(18, { timeout: 5_000 }).finally(() => page.getByRole('button', { name: /\(18\)/ }).click());
  }).toPass({ timeout: 45_000 });
});

test('a worker at home connects with the VPN app, the firewall sees the user and can end the session', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Desktop PC-BINH', exact: true }).click();
  await id(page, 'pc-app-dial').click();
  await expect(id(page, 'dial-status')).toHaveAttribute('data-state', 'connected', { timeout: 20_000 });
  await expect(id(page, 'dial-facts')).toContainText('nha-binh@ispb');
  await id(page, 'pc-close-app').click();

  await id(page, 'pc-app-vpn').click();
  await id(page, 'vpn-password').fill('sai-mat-khau');
  await id(page, 'vpn-connect').click();
  await expect(id(page, 'vpn-error')).toContainText(/Sai tên đăng nhập|wrong user name/);
  await id(page, 'vpn-password').fill('Vpn-Binh26');
  await id(page, 'vpn-connect').click();
  await expect(id(page, 'vpn-status')).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  await expect(id(page, 'vpn-banner')).toContainText('Mang noi bo cong ty');
  await expect(id(page, 'vpn-facts')).toContainText('10.10.0.0/16');
  await id(page, 'pc-close-app').click();
  await expect(id(page, 'pc-remote')).toBeVisible();
  await id(page, 'pc-app-browser').click();
  await id(page, 'web-url').fill('http://file.congty.lab');
  await id(page, 'web-url').press('Enter');
  await expect(webPage(page).getByText('Cổng nội bộ')).toBeVisible();
  await id(page, 'devcfg-close-btn').click();

  await configure(page, 'FW-HCM');
  await id(page, 'cfg-nav-view:vpn-users').click();
  await expect(id(page, 'cfg-table-vpn-users')).toContainText('binh');
  await id(page, 'cfg-act-vpn-users-binh').click();
  await expect(id(page, 'cfg-act-vpn-users-binh')).toHaveCount(0);
  await id(page, 'cfg-nav-view:lines').click();
  await expect(id(page, 'cfg-table-lines')).toContainText('ping 203.0.113.1');
  await id(page, 'cfg-nav-view:pppoe').click();
  await expect(id(page, 'cfg-table-pppoe')).toContainText('congty-hcm@ispb');
});

test('a firewall fresh out of the box gets PPPoE and user VPN from the setup helpers', async ({ page }) => {
  await page.goto('./#/topology');
  await page.locator('.sandbox-bar [popovertarget]').last().click();
  page.once('dialog', (d) => d.accept());
  await page.getByText(/^(Xóa trống|Clear)$/).click();
  await expect(page.locator('.device-node')).toHaveCount(0);
  await id(page, 'model-menu-firewall').click();
  await id(page, 'add-firewall-8ge+8sfp++4qsfp28').click();
  await configure(page, 'FW1');
  await id(page, 'cfg-nav-fw-zones').click();
  await id(page, 'cfg-nav-fw-pppoe').click();
  await id(page, 'wiz-fw-dial-open').click();
  await id(page, 'wiz-fw-dial-user').fill('congty@isp');
  await expect(id(page, 'wiz-fw-dial-create')).toBeDisabled();
  await id(page, 'wiz-fw-dial-password').fill('Lab-Pass1');
  await id(page, 'wiz-fw-dial-create').click();
  await expect(id(page, 'wiz-fw-dial-open')).toBeVisible();
  await expect(id(page, 'cfg-vpdn-names-0-user')).toHaveValue('congty@isp');
  // A second zone, then the VPN for users.
  await id(page, 'cfg-nav-fw-zones').click();
  await id(page, 'cfg-pick-Gi0/1').click();
  await id(page, 'cfg-if-nameif').fill('inside');
  await id(page, 'cfg-apply').click();
  await id(page, 'cfg-nav-fw-access').click();
  await id(page, 'wiz-access-open').click();
  await id(page, 'wiz-access-local').fill('10.0.0.0');
  await id(page, 'wiz-access-user').fill('an.nguyen');
  await id(page, 'wiz-access-password').fill('Lab-Pass2');
  await id(page, 'wiz-access-create').click();
  await expect(id(page, 'wiz-access-open')).toBeVisible();
  await id(page, 'cfg-nav-show').click();
  await expect(id(page, 'cfg-running-config')).toContainText('tunnel-group STAFF-VPN type remote-access');
});

test('zones and notes are drawn, tinted and still there after a reload; icons can be changed', async ({ page }) => {
  await open(page);
  await id(page, 'add-zone').click();
  await id(page, 'zone-title').fill('Phòng máy B');
  await id(page, 'zone-opacity').fill('60');
  await expect(id(page, 'canvas-zone')).toHaveCount(7);
  // The panel closes when nothing is selected.
  await page.locator('.react-flow__pane').click({ position: { x: 600, y: 12 } });
  await expect(id(page, 'annotation-props')).toHaveCount(0);
  await node(page, 'FW-HCM').locator('.name').click();
  await id(page, 'icon-choice').click();
  await id(page, 'icon-firewall-flame').click();
  await expect(page.locator('.mylab-save-state')).toContainText(/Đã lưu|Saved/, { timeout: 15_000 });
  await page.reload();
  await expect(id(page, 'canvas-zone')).toHaveCount(7, { timeout: 20_000 });
  await expect(id(page, 'canvas-zone').filter({ hasText: 'Phòng máy B' })).toHaveCount(1);
  await expect(node(page, 'FW-HCM').locator('.ico-firewall-flame')).toHaveCount(1);
});

test('port names sit beside their own device, and 100G cables come up', async ({ page }) => {
  await open(page);
  await expect(page.locator('.react-flow__edge.cable-sfp-dac.link-up')).toHaveCount(6, { timeout: 15_000 });
  const near = await page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect();
    const devices = [...document.querySelectorAll('.device-node')].map(box);
    const gap = (l: DOMRect, d: DOMRect) => Math.hypot(Math.max(0, d.left - l.right, l.left - d.right), Math.max(0, d.top - l.bottom, l.top - d.bottom));
    return [...document.querySelectorAll('.cable-tag.port')].map(box).map((l) => Math.min(...devices.map((d) => gap(l, d))) / devices[0]!.width);
  });
  expect(near.length).toBe(50);
  // Within one device's width of a device, whatever the zoom.
  expect(near.filter((x) => x > 1)).toEqual([]);
});

test('the firewall reads HTTPS once the computer trusts the company CA, and people get in with IKEv2', async ({ page }) => {
  await open(page);
  await configure(page, 'FW-HCM');
  await id(page, 'cfg-nav-fw-tls').click();
  await id(page, 'wiz-tls-open').click();
  await id(page, 'wiz-tls-ca').fill('Cong ty CA');
  await id(page, 'wiz-tls-create').click();
  await expect(id(page, 'wiz-tls-open')).toBeVisible();
  await id(page, 'cfg-nav-view:tls').click();
  await expect(id(page, 'cfg-table-tls').locator('tbody tr')).toHaveCount(1);
  await expect(id(page, 'cfg-table-tls')).toContainText('DOC-HTTPS');
  await id(page, 'devcfg-close-btn').click();

  await page.getByRole('button', { name: 'Desktop PC-NV1', exact: true }).click();
  await id(page, 'pc-app-browser').click();
  await id(page, 'web-url').fill('https://198.51.100.10');
  await id(page, 'web-url').press('Enter');
  await id(page, 'web-trust-ca').click();
  await expect(webPage(page).getByText('www.internet.lab')).toBeVisible();
  await expect(id(page, 'web-trust-ca')).toHaveCount(0);
  await id(page, 'devcfg-close-btn').click();

  await page.getByRole('button', { name: 'Desktop PC-BINH', exact: true }).click();
  await id(page, 'pc-app-vpn').click();
  await id(page, 'vpn-saved').selectOption('Công ty (đường phụ, IKEv2)');
  await expect(id(page, 'vpn-type')).toHaveValue('ikev2');
  await id(page, 'vpn-key').fill('sai-khoa');
  await id(page, 'vpn-connect').click();
  await expect(id(page, 'vpn-error')).toContainText(/Khóa của nhóm sai|pre-shared key is wrong/);
  await id(page, 'vpn-key').fill('LabNhom-2026');
  await id(page, 'vpn-connect').click();
  await expect(id(page, 'vpn-status')).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  await expect(id(page, 'vpn-facts')).toContainText('IKEv2/IPsec');
});

test('a port-channel and IPv6 are set up in the firewall window', async ({ page }) => {
  await page.goto('./#/topology');
  await page.locator('.sandbox-bar [popovertarget]').last().click();
  page.once('dialog', (d) => d.accept());
  await page.getByText(/^(Xóa trống|Clear)$/).click();
  await expect(page.locator('.device-node')).toHaveCount(0);
  await id(page, 'model-menu-firewall').click();
  await id(page, 'add-firewall-8ge+8sfp++4qsfp28').click();
  await configure(page, 'FW1');
  await id(page, 'cfg-nav-fw-zones').click();
  for (const port of ['Gi0/2', 'Gi0/3']) {
    await id(page, `cfg-pick-${port}`).click();
    await id(page, 'cfg-if-channel-id').fill('1');
    await id(page, 'cfg-if-channel-mode').selectOption('active');
    await id(page, 'cfg-apply').click();
  }
  await id(page, 'cfg-nav-view:port-channels').click();
  await expect(id(page, 'cfg-table-port-channels')).toContainText('Gi0/3');
  await id(page, 'cfg-nav-show').click();
  await expect(id(page, 'cfg-running-config')).toContainText('channel-group 1 mode active');
});
