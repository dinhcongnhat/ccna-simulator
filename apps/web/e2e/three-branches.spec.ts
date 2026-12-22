import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * The acceptance scenario in the browser: the head office starts without routing, NAT, log server
 * and clock. Half of that is filled in with forms, half typed; then a WAN cable is pulled.
 */
const node = (page: Page, name: string) => page.locator('.device-node', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
const unfinished = () => {
  const lab = JSON.parse(readFileSync('../../docs/examples/three-branches.cnetlab.json', 'utf8'));
  const hq = lab.topology.devices.find((d: { hostname: string }) => d.hostname === 'HQ');
  hq.config = hq.config.slice(0, hq.config.indexOf('\nrouter ospf 1')) + '\nend';
  return Buffer.from(JSON.stringify(lab));
};
/** Pictures for the acceptance report: EVIDENCE=<folder>. */
const shot = async (page: Page, name: string) => {
  if (process.env.EVIDENCE) await page.screenshot({ path: `${process.env.EVIDENCE}/${name}.png` });
};

test('finishes three branches half by form, half by CLI, then survives a pulled cable', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = (x: string) => page.getByTestId(x);
  await page.goto('./#/my-labs');
  await id('mylab-new').click();
  await page.locator('input[value="file"]').check();
  await page.locator('.mylab-dialog input[type=file]').setInputFiles({ name: 'three.cnetlab.json', mimeType: 'application/json', buffer: unfinished() });
  await id('mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(16);

  await node(page, 'HQ').click();
  await id('sandbox-open-gui-btn').click();
  // By form: OSPF, the clock source and the log server.
  await id('cfg-nav-ospf').click();
  await id('cfg-add-ospf').click();
  await id('cfg-new-ospf-pid').fill('1');
  await id('cfg-create-ospf').click();
  await id('cfg-ospf-rid').fill('1.1.1.1');
  for (const [k, net, wild] of [[0, '10.1.0.0', '0.0.255.255'], [1, '10.255.1.0', '0.0.0.3'], [2, '10.255.2.0', '0.0.0.3']] as const) {
    await id('cfg-ospf-networks-add').click();
    await id(`cfg-ospf-networks-${k}-net`).fill(net);
    await id(`cfg-ospf-networks-${k}-wild`).fill(wild);
    await id(`cfg-ospf-networks-${k}-area`).fill('0');
  }
  await id('cfg-ospf-default-on').check();
  await id('cfg-ospf-redist-add').click();
  await id('cfg-ospf-redist-0-proto').fill('bgp 65001');
  await id('cfg-preview').click();
  await shot(page, '05-gui-ospf');
  await id('cfg-apply').click();
  await expect(id('devcfg-feedback')).toContainText(/Đã áp dụng|Applied/);
  await id('cfg-nav-ntp').click();
  await id('cfg-ntp-master-on').check();
  await id('cfg-ntp-master').fill('3');
  await id('cfg-apply').click();
  await id('cfg-nav-logging').click();
  await id('cfg-logging-hosts-add').click();
  await id('cfg-logging-hosts-0-ip').fill('10.1.30.10');
  await id('cfg-apply').click();
  await expect(id('devcfg-feedback')).toContainText(/Đã áp dụng|Applied/);

  // By CLI: BGP and NAT.
  await id('devcfg-tab-cli').click();
  const screen = page.locator('dialog .xterm-rows');
  await page.locator('dialog .xterm-screen').click();
  const type = async (...lines: string[]) => {
    for (const l of lines) await page.keyboard.type(l + '\r');
  };
  await type(
    'enable', 'configure terminal', 'router bgp 65001', 'neighbor 203.0.113.1 remote-as 65000',
    ...['10.1.10.0', '10.1.30.0', '10.2.10.0', '10.3.10.0'].map((n) => `network ${n} mask 255.255.255.0`),
    'exit',
    'access-list 100 deny ip 10.0.0.0 0.255.255.255 10.4.0.0 0.0.255.255',
    'access-list 100 permit ip 10.0.0.0 0.255.255.255 any',
    'ip nat inside source list 100 interface g0/3 overload', 'end',
  );
  await expect(async () => {
    await type('show ip route bgp');
    await expect(screen).toContainText('10.4.10.0', { timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  await shot(page, '06-cli-bgp');
  await id('devcfg-tab-gui').click();
  await id('cfg-nav-bgp').click();
  await expect(id('cfg-bgp-networks-3-net')).toHaveValue('10.3.10.0');
  await id('devcfg-close-btn').click();

  // The clocks of the branches need a few polls.
  await page.getByRole('button', { name: 'Objectives (11)' }).click();
  await expect(async () => {
    await id('mylab-grade').click();
    await expect(page.locator('.mylab-objective-list .res-pass')).toHaveCount(11, { timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await shot(page, '07-objectives');
  await page.getByRole('button', { name: 'Objectives (11)' }).click();
  await expect(page.locator('.mylab-side')).toHaveCount(0);

  const trace = async () => {
    await page.getByRole('button', { name: 'Desktop PC1', exact: true }).click();
    await id('pc-app-cli').click();
    await page.locator('dialog .xterm-screen, [data-testid=pc-desktop] .xterm-screen').first().click();
    await type('tracert 10.2.10.10');
    const out = page.locator('dialog .xterm-rows, [data-testid=pc-desktop] .xterm-rows').first();
    await expect(out).toContainText('Trace complete', { timeout: 20_000 });
    return out;
  };
  await expect(await trace()).toContainText('10.255.1.2');
  await shot(page, '08-tracert-before');
  await id('devcfg-close-btn').click();

  page.once('dialog', (d) => d.accept());
  const ends = await Promise.all(['HQ', 'BR1'].map((n) => page.locator('.react-flow__node', { has: node(page, n) }).getAttribute('data-id')));
  const wan = page.getByRole('group', { name: `Edge from ${ends[0]} to ${ends[1]}`, exact: true });
  await wan.focus();
  await wan.locator('path').first().dispatchEvent('click');
  await page.getByRole('button', { name: 'Remove cable' }).click();
  await expect(wan).toHaveCount(0);
  await page.getByRole('button', { name: 'Close capture' }).click();

  await node(page, 'HQ').click();
  await id('sandbox-open-gui-btn').click();
  await id('cfg-nav-view:log').click();
  await expect(id('cfg-table-log')).toContainText('Interface GigabitEthernet0/1, changed state to down');
  await expect(id('cfg-table-log')).toContainText('from FULL to DOWN');
  await shot(page, '09-log-after-pull');
  await id('devcfg-close-btn').click();
  const after = await trace();
  await expect(after).toContainText('10.255.2.2');
  await expect(after).toContainText('10.255.3.1');
  await shot(page, '10-tracert-after');
});
