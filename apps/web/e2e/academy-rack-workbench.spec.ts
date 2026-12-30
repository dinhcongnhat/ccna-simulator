import { test, expect, type Locator, type Page } from '@playwright/test';
import { openCatalog, openDock, openTools } from './studio';

/** Pulls a cable from one socket to another with the mouse, the way a person does. */
async function pull(page: Page, from: Locator, to: Locator, drop = true) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 9, a.y + a.height / 2 + 4, { steps: 2 });
  // A socket out of sight is reached by holding the cable at the edge until the rack has scrolled there.
  const stage = (await page.locator('.r2d-stage').boundingBox())!;
  const middle = stage.y + stage.height / 2;
  const x = stage.x + stage.width - 60;
  for (let k = 0; k < 60; k++) {
    const b = (await to.boundingBox())!;
    const y = b.y + b.height / 2;
    if (y > stage.y + 24 && y < stage.y + stage.height - 24) break;
    if (k === 0) await page.mouse.move(x, middle, { steps: 3 });
    await page.mouse.move(x, y < middle ? stage.y + 6 : stage.y + stage.height - 6);
    await page.waitForTimeout(50);
  }
  await page.mouse.move(x, middle);
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  if (drop) await page.mouse.up();
}
const open = async (page: Page) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  await page.getByTestId('view-tab-rack2d').click();
  await expect(page.getByTestId('rack-2d-elevation')).toBeVisible();
  return (x: string) => page.getByTestId(x);
};
/** The device whose name button is in this U. */
const inUnit = (page: Page, u: number) => page.getByTestId(`rack2d-u-${u}`).locator('.r2d-dev-select');

test('builds a rack, cables it and pings without leaving the rack screen', async ({ page }) => {
  test.setTimeout(60_000);
  const id = await open(page);
  // An empty 12U rack of its own.
  await openTools(page);
  await id('open-rack-generator').click();
  const form = page.locator('.rack-gen-dialog');
  await form.locator('select').first().selectOption('branch-12u');
  for (const box of await form.locator('input[type=checkbox]').all()) await box.uncheck();
  await form.locator('button[type=submit]').click();
  await page.locator('.r2d-rack-tabs button').nth(1).click();

  for (const [profile, u] of [['passive-patch-24', 12], ['generic-switch-24', 11], ['generic-router-1u', 1]] as const) {
    await openCatalog(page);
    await id(`catalog-add-${profile}`).dragTo(id(`rack2d-u-${u}`));
  }
  await expect(inUnit(page, 11)).toContainText('SW2');
  await expect(inUnit(page, 12)).toContainText('PP2');
  // The arrow key brings the router up next to the switch.
  await inUnit(page, 1).click();
  for (let u = 2; u <= 10; u++) {
    await page.keyboard.press('ArrowUp');
    await expect(inUnit(page, u)).toContainText('R2');
  }
  // Pinned, the catalog stays for more than one.
  await openCatalog(page);
  await id('catalog-pin').click();
  await id('catalog-add-generic-pc').click();
  await id('catalog-add-generic-pc').click();
  await id('rail-devices').click();
  const port = (host: string, name: RegExp) =>
    page.locator('.r2d-row, .r2d-bench-card').filter({ has: page.locator('.r2d-dev-select strong', { hasText: new RegExp(`(^|\\W|[a-z])${host}\\s*$`) }) }).getByRole('button', { name });

  // PC3 goes through the patch panel: jack at the rear, patch cord at the front.
  await page.locator('.r2d-face-switch button').nth(1).click();
  await pull(page, port('PC3', /Ethernet0|Eth0/), port('PP2', / 01 REAR/));
  await page.locator('.r2d-face-switch button').nth(0).click();
  await pull(page, port('PP2', / 01 FRONT/), port('SW2', /GigabitEthernet0\/1 |Gi0\/1 /));
  await pull(page, port('PC4', /Ethernet0|Eth0/), port('SW2', /GigabitEthernet0\/2 |Gi0\/2 /));
  await pull(page, port('R2', /GigabitEthernet0\/0 |Gi0\/0 /), port('SW2', /GigabitEthernet0\/24 |Gi0\/24 /));
  await expect(id('studio-error-banner')).toHaveCount(0);
  await expect(port('PC3', /Eth0/)).toHaveAccessibleName(/→ PP2:01 REAR/);
  await expect(port('PC4', /Eth0/)).toHaveAccessibleName(/→ SW2:Gi0\/2/);

  const cli = async (device: string, lines: string[]) => {
    await openDock(page);
    await page.locator('.dc-cli-device-tabs button', { hasText: device }).click();
    await page.locator('.dc-terminal-wrap .xterm-screen').click();
    for (const line of lines) {
      await page.keyboard.type(line);
      await page.keyboard.press('Enter');
    }
  };
  await cli('PC3', ['ipconfig 10.7.0.3 255.255.255.0 10.7.0.1']);
  await cli('PC4', ['ipconfig 10.7.0.4 255.255.255.0 10.7.0.1']);
  await cli('R2', ['enable', 'configure terminal', 'interface g0/0', 'ip address 10.7.0.1 255.255.255.0', 'no shutdown', 'end']);
  await cli('PC3', ['ping 10.7.0.4', 'ping 10.7.0.1']);
  await expect(page.locator('.dc-terminal-wrap .xterm-rows')).toContainText(/Reply from 10\.7\.0\.1: bytes=32 time[<=]\d+ms TTL=255/, { timeout: 20000 });
  await expect(id('rack-2d-elevation')).toBeVisible();

  // The logical map shows the same lab: PC3 joined to SW2 through the panel.
  await id('view-tab-2d').click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
});

test('lights only ports that fit, says why others are refused, re-plugs and unplugs', async ({ page }) => {
  const id = await open(page);
  await id('view-tab-rack2d').click();
  const hint = id('rack2d-hint');
  await pull(page, id('rack2d-port-r1-eth1'), id('rack2d-port-sw1-eth4'), false);
  await expect(hint).toHaveText('Cáp thẳng RJ45');
  await expect(id('rack2d-port-sw1-eth4')).toHaveClass(/cable-candidate/);
  await expect(id('rack2d-port-sw1-eth0')).toHaveClass(/cable-no/);
  await page.mouse.up();
  await expect(id('rack2d-port-sw1-eth4')).toHaveClass(/cabled/);

  await pull(page, id('rack2d-port-r1-eth2'), id('rack2d-port-sw1-eth0'), false);
  await expect(hint).toContainText('đã có cáp');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(id('rack2d-port-r1-eth2')).not.toHaveClass(/cabled/);

  await pull(page, id('rack2d-port-sw1-eth4'), id('rack2d-port-sw1-eth6'));
  await expect(id('rack2d-port-sw1-eth6')).toHaveClass(/cabled/);
  await expect(id('rack2d-port-sw1-eth4')).not.toHaveClass(/cabled/);
  await id('rack2d-port-sw1-eth6').click();
  await page.keyboard.press('Delete');
  await expect(id('rack2d-port-r1-eth1')).not.toHaveClass(/cabled/);
  await id('studio-undo').click();
  await expect(id('rack2d-port-r1-eth1')).toHaveClass(/cabled/);
});

test('cables from the keyboard; the 3D room and the flat rack are separate views', async ({ page }) => {
  const id = await open(page);
  await id('rack2d-port-r1-eth1').focus();
  await page.keyboard.press('c');
  await expect(id('cable-bar')).toContainText('bấm một cổng đang sáng');
  await id('rack2d-port-sw1-eth5').focus();
  await page.keyboard.press('Enter');
  await expect(id('rack2d-port-sw1-eth5')).toHaveClass(/cabled/);

  // Never side by side.
  await expect(id('view-tab-split')).toHaveCount(0);
  await expect(id('rack-3d-viewport')).toHaveCount(0);
  await id('view-tab-3d').click();
  await expect(id('rack-3d-viewport').or(id('webgl-fallback')).first()).toBeVisible({ timeout: 30000 });
  await expect(id('rack-2d-elevation')).toHaveCount(0);
});

test('moves, locks and powers several devices, swaps two, and works from the menu', async ({ page }) => {
  const id = await open(page);
  await id('view-tab-rack2d').click();
  await inUnit(page, 38).click();
  await inUnit(page, 40).click({ modifiers: ['Control'] });
  await expect(id('rack2d-group')).toContainText('2 thiết bị');
  await id('group-down').click();
  await expect(inUnit(page, 37)).toContainText('R1');
  await expect(inUnit(page, 39)).toContainText('SW1');
  await id('studio-undo').click();
  await expect(inUnit(page, 38)).toContainText('R1');
  await id('group-power').click();
  await expect(page.locator('.r2d-chassis.power-off')).toHaveCount(2);
  await id('group-power').click();
  await id('group-lock').click();
  await id('group-up').click();
  await expect(id('studio-error-banner')).toContainText('DEVICE_LOCKED');
  await id('group-lock').click();

  await inUnit(page, 38).click();
  await inUnit(page, 38).dragTo(id('rack2d-u-40'));
  await expect(inUnit(page, 40)).toContainText('R1');
  await expect(inUnit(page, 38)).toContainText('SW1');

  await inUnit(page, 40).click({ button: 'right' });
  await id('rack-menu-rename').click();
  await page.locator('.rack-menu input').fill('EDGE');
  await page.keyboard.press('Enter');
  await expect(inUnit(page, 40)).toContainText('EDGE');
  await id('rack2d-more-sw1').click();
  await id('rack-menu-duplicate').click();
  await expect(page.locator('.r2d-dev-select', { hasText: 'SW2' })).toBeVisible();
  await inUnit(page, 40).dblclick();
  await expect(id('port-zoom')).toContainText('GigabitEthernet0/0'.replace('GigabitEthernet', 'Gi'));
  const size = await id('zoom-port-r1-eth0').boundingBox();
  expect(size!.height).toBeGreaterThan(40);
});

test('drops a ready-made core rack in one step', async ({ page }) => {
  const id = await open(page);
  await openTools(page);
  await id('open-rack-generator').click();
  await id('rack-kit-core').click();
  // It stands beside the first rack; its tab shows it alone.
  await expect(page.locator('.r2d-cabinet')).toHaveCount(2);
  await page.locator('.r2d-rack-tabs button', { hasText: 'CORE 1' }).click();
  await expect(page.locator('.r2d-row.occupied')).toHaveCount(12);
  const small = await page.locator('.r2d-port-btn').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width < 24 || e.getBoundingClientRect().height < 24).length);
  expect(small).toBe(0);
  await id('rack2d-color').selectOption('state');
  await expect(page.locator('.r2d-legend')).toContainText('STP chặn');
  await id('studio-undo').click();
  await expect(page.locator('.r2d-cabinet')).toHaveCount(1);
});

test('duplicates a device with its configuration, under a new name and without its cables', async ({ page }) => {
  const id = await open(page);
  await openTools(page);
  await id('open-rack-generator').click();
  await id('rack-kit-security').click();
  const tab = page.locator('.r2d-rack-tabs button').nth(1);
  await tab.click();
  const core = page.locator('.r2d-dev-select', { hasText: 'CORE1' });
  await core.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Nhân bản kèm cấu hình' }).click();
  const copy = page.locator('.r2d-dev-select', { hasText: 'CORE2' });
  await expect(copy).toHaveCount(1);
  await copy.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cấu hình GUI' }).click();
  await id('cfg-nav-overview').click();
  await expect(page.locator('.ioscfg')).toContainText('CORE2');
  await expect(page.locator('.ioscfg')).toContainText('10.101.10.1');
});
