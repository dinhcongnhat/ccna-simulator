import { test, expect, type Page } from '@playwright/test';
import { openDevice, terminal, typeLines, webPage } from './helpers';
import type { LabTopology } from '@ccna-sim/engine';

async function loadLab(page: Page, topology: LabTopology) {
  const id = 'network-services';
  const definition = {
    id,
    title: 'Network services',
    domain: '1.0',
    blueprint: ['1.0'],
    difficulty: 1,
    kind: 'guided',
    summary: 'Network',
    briefing: 'Network',
    topology,
    objectives: [{ text: 'Keep SW1', check: { type: 'hostname', device: 'SW1', name: 'SW1' } }],
    solution: {},
  };
  await page.addInitScript((lab) => localStorage.setItem('cnetlab:custom-labs:v1', JSON.stringify([lab])), { id, scope: 'personal', definition });
  await page.goto('./#/labs/' + id);
}

test('two powered handsets register through CME and answer a call', async ({ page }) => {
  await loadLab(page, {
    devices: [
      {
        hostname: 'R1',
        kind: 'router',
        at: [220, 0],
        config: `conf t
int g0/0
ip address 10.0.0.1 255.255.255.0
no shut
ip dhcp pool PHONES
network 10.0.0.0 255.255.255.0
default-router 10.0.0.1
option 150 ip 10.0.0.1
telephony-service
max-ephones 2
max-dn 2
ip source-address 10.0.0.1 port 2000
auto assign 1 to 2
ephone-dn 1
number 1001
ephone-dn 2
number 1002
telephony-service
create cnf-files
end`,
      },
      {
        hostname: 'SW1',
        kind: 'switch',
        at: [220, 150],
        config: `conf t
vlan 100
int g0/1
switchport mode access
switchport access vlan 100
int range g0/2 - 3
switchport mode access
switchport voice vlan 100
power inline auto
end`,
      },
      { hostname: 'PHONE1', kind: 'pc', voip: true, at: [80, 310] },
      { hostname: 'PHONE2', kind: 'pc', voip: true, at: [360, 310] },
    ],
    links: [
      ['R1 g0/0', 'SW1 g0/1'],
      ['PHONE1 Eth0', 'SW1 g0/2'],
      ['PHONE2 Eth0', 'SW1 g0/3'],
    ],
  });
  await expect(page.locator('.device-node [data-badge="voip"]')).toHaveCount(2);
  await openDevice(page, 'PHONE1');
  await page.getByTestId('panel-mode-gui').click();
  const lcd = page.getByTestId('voip-status-card');
  await expect(lcd).toContainText('Ext 1001');
  await page.getByTestId('voip-ext-input').fill('1002');
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(lcd).toContainText('calling');
  await page.getByTestId('panel-mode-cli').click();
  await openDevice(page, 'PHONE2');
  await page.getByTestId('panel-mode-gui').click();
  await expect(lcd).toContainText('ringing');
  await page.getByRole('button', { name: 'Answer', exact: true }).click();
  await expect(lcd).toContainText('RTP · UDP 16384 · EF 46');
  await page.getByRole('button', { name: 'Hang up', exact: true }).click();
  await expect(lcd).toContainText('idle');
});

for (const fiber of ['fiber-sm', 'fiber-mm'] as const)
  test('LX optics over ' + fiber, async ({ page }) => {
    await loadLab(page, {
      devices: [1, 2].map((i) => ({ hostname: 'SW' + i, kind: 'switch', at: [i * 300, 100], ports: 26, optics: { 'Gi0/25': 'sm' } })),
      links: [['SW1 g0/25', 'SW2 g0/25', fiber]],
    });
    await openDevice(page, 'SW1');
    await typeLines(page, 'enable', 'show interfaces g0/25');
    await expect(terminal(page)).toContainText(fiber === 'fiber-sm' ? 'line protocol is up' : 'Fiber mismatch');
    await expect(page.locator('.device-node [data-badge="fault"]')).toHaveCount(fiber === 'fiber-sm' ? 0 : 2);
  });

test('enterprise WLAN uses RADIUS, DHCP and routed web service', async ({ page }) => {
  await page.goto('./#/labs/wlan-enterprise-guest');
  await openDevice(page, 'WLC1');
  await page.getByRole('button', { name: 'Web GUI' }).click();
  const panel = page.locator('.wlc-panel');
  await panel.getByLabel('Index').fill('1');
  await panel.getByLabel('Server IP').fill('192.168.10.100');
  await panel.getByLabel('Shared secret').fill('RadKey123');
  await panel.getByText('Add RADIUS', { exact: true }).click();
  await expect(panel.getByLabel('Equivalent CLI')).not.toContainText('RadKey123');
  await panel.getByLabel('WLAN ID').fill('2');
  await panel.getByLabel('SSID').fill('Corp');
  await panel.getByLabel('Security').selectOption('wpa2-enterprise');
  await panel.getByLabel('Interface').selectOption('staff');
  await panel.getByLabel('RADIUS server').selectOption('1');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(panel.locator('tbody tr', { hasText: 'Corp' })).toContainText('Enabled');
  await openDevice(page, 'LAPTOP1');
  await typeLines(page, 'netsh wlan connect ssid=Corp user=alice password=wrong');
  await expect(terminal(page)).toContainText('rejected by the authentication server');
  await typeLines(page, 'netsh wlan connect ssid=Corp user=alice password=Wonder1', 'ipconfig');
  await expect(terminal(page)).toContainText('192.168.20.');
  await page.getByTestId('panel-mode-gui').click();
  await page.getByTestId('devcfg-tab-wifi').click();
  await expect(page.getByText(/RSSI ≈/).first()).toBeVisible();
  await page.getByTestId('devcfg-tab-browser').click();
  await page.getByTestId('web-url').fill('http://192.168.10.100');
  await page.getByTestId('web-url').press('Enter');
  await expect(webPage(page).locator('body')).toContainText('Welcome to OneNetLab Server');
  await page.getByTestId('panel-mode-cli').click();
  await openDevice(page, 'R1');
  await typeLines(
    page,
    'enable',
    'conf t',
    'ip access-list extended BLOCK-WEB',
    'deny tcp any host 192.168.10.100 eq www',
    'permit ip any any',
    'exit',
    'int g0/0.20',
    'no ip unreachables',
    'ip access-group BLOCK-WEB in',
    'end',
  );
  await openDevice(page, 'LAPTOP1');
  await typeLines(page, 'curl http://192.168.10.100');
  await expect(terminal(page)).toContainText(/Timed out|Connection refused/);
});

test('model menu works inside the compact toolbar', async ({ page }) => {
  await page.goto('./#/');
  const bar = page.locator('.sandbox-bar');
  await expect(bar).toBeVisible();
  expect(await bar.evaluate((el) => el.clientHeight)).toBeLessThan(70);
  await page.getByTestId('model-menu-switch').click();
  await page.getByTestId('add-switch-52').click();
  await expect(page.locator('.device-node')).toHaveCount(19);
  await page.getByTestId('sandbox-cable').click();
  await page.getByTestId('sandbox-cable-fiber-sm').click();
  await expect(page.getByTestId('sandbox-cable')).toContainText('ingle-mode');
});
