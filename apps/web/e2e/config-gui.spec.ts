import { expect, test, type Page } from '@playwright/test';

/** The configuration window of routers and switches: forms and CLI are two views of one configuration. */
const node = (page: Page, name: string) => page.locator('.device-node', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
const openGui = async (page: Page, name: string) => {
  await node(page, name).click();
  await page.getByTestId('sandbox-open-gui-btn').click();
  await expect(page.getByTestId('ios-config')).toBeVisible();
};

test('a form shows the commands first, applies them, and saves them', async ({ page }) => {
  await page.goto('./#/');
  await openGui(page, 'R1');
  const id = (x: string) => page.getByTestId(x);
  await id('cfg-nav-ospf').click();
  await id('cfg-add-ospf').click();
  await id('cfg-new-ospf-pid').fill('7');
  await id('cfg-create-ospf').click();
  await id('cfg-ospf-rid').fill('9.9.9.9');
  await id('cfg-ospf-networks-add').click();
  await id('cfg-ospf-networks-0-net').fill('10.0.0.0');
  await id('cfg-ospf-networks-0-wild').fill('0.255.255.255');
  await expect(id('cfg-apply')).toBeDisabled(); // the area is still missing
  await id('cfg-ospf-networks-0-area').fill('0');
  await id('cfg-preview').click();
  await expect(id('cfg-preview-text')).toHaveText('configure terminal\n router ospf 7\n  router-id 9.9.9.9\n  network 10.0.0.0 0.255.255.255 area 0\n exit\nend');
  await id('cfg-apply').click();
  await expect(id('devcfg-feedback')).toContainText(/Đã áp dụng|Applied/);
  await id('cfg-save').click();
  await expect(id('cfg-save')).toBeDisabled();
  await id('cfg-nav-show').click();
  await expect(id('cfg-running-config')).toContainText('router ospf 7');
  await id('cfg-show-command').selectOption('show startup-config');
  await expect(id('cfg-running-config')).toContainText('router-id 9.9.9.9');
});

test('what the CLI changes shows in the open form, and a refused command is reported at its field', async ({ page }) => {
  await page.goto('./#/');
  await openGui(page, 'R1');
  const id = (x: string) => page.getByTestId(x);
  await id('devcfg-tab-cli').click();
  await page.locator('dialog .xterm-screen').click();
  await page.keyboard.type('enable\rconf t\rrouter eigrp 55\rnetwork 10.0.0.0\rvariance 3\rend\r');
  await expect(page.locator('dialog .xterm-rows')).toContainText('variance 3');
  await id('devcfg-tab-gui').click();
  await id('cfg-nav-eigrp').click();
  await expect(id('cfg-eigrp-variance')).toHaveValue('3');
  await expect(id('cfg-eigrp-networks-0-net')).toHaveValue('10.0.0.0');

  await id('cfg-eigrp-variance').fill('999');
  await id('cfg-apply').click();
  await expect(id('cfg-eigrp-variance-error')).toContainText('variance 999');
  await id('cfg-eigrp-variance').fill('4');
  await id('cfg-apply').click();
  await expect(id('cfg-eigrp-variance-error')).toHaveCount(0);
  await expect(id('devcfg-feedback')).toContainText(/Đã áp dụng|Applied/);
});

test('several switch ports are changed together and the live tables follow', async ({ page }) => {
  await page.goto('./#/');
  await openGui(page, 'SW1');
  const id = (x: string) => page.getByTestId(x);
  await id('cfg-nav-ports').click();
  await id('cfg-pick-Gi0/5').click();
  await id('cfg-pick-Gi0/6').click({ modifiers: ['Control'] });
  await id('cfg-port-description').fill('Printers');
  await id('cfg-port-portfast').check();
  await id('cfg-preview').click();
  await expect(id('cfg-preview-text')).toContainText('interface GigabitEthernet0/5\n  spanning-tree portfast'.split('\n')[0]!);
  await expect(id('cfg-preview-text')).toContainText('interface GigabitEthernet0/6');
  await id('cfg-apply').click();
  await id('cfg-pick-Gi0/6').click();
  await expect(id('cfg-port-description')).toHaveValue('Printers');
  await expect(id('cfg-port-portfast')).toBeChecked();
  await id('cfg-nav-view:log').click();
  await expect(id('cfg-table-log')).toContainText('%SYS-5-CONFIG_I');
  await id('cfg-nav-view:counters').click();
  await expect(id('cfg-table-counters')).toContainText('Gi0/6');
});
