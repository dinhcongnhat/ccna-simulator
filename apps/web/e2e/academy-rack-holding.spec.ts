import { expect, test, type Page } from '@playwright/test';
import { openCatalog, openDock } from './studio';

const open = async (page: Page) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  await page.getByTestId('view-tab-rack2d').click();
  await expect(page.getByTestId('rack-2d-elevation')).toBeVisible();
  return (x: string) => page.getByTestId(x);
};

test('a double click takes a plug in the hand, and the next click puts it in another port', async ({ page }) => {
  const id = await open(page);
  const port = (p: string) => id(`rack2d-port-sw1-${p}`);
  const before = (await port('eth0').boundingBox())!;
  await port('eth0').dblclick();
  await expect(id('held-bar')).toContainText('SW1 Gi0/1');
  // Nothing on the page moved, and only ports that take the cable are lit.
  expect((await port('eth0').boundingBox())!.y).toBe(before.y);
  await expect(port('eth4')).toHaveClass(/cable-candidate/);
  await expect(port('eth1')).toHaveClass(/cable-no/);

  // A port that does not take it says why, and the cable stays in the hand.
  await port('eth1').click();
  await expect(id('held-bar')).toContainText('đã có cáp');
  await port('console').click();
  await expect(id('held-bar')).toContainText('Mạng nối với mạng');
  // Even a hasty double click plugs it in once.
  await port('eth4').dblclick();
  await expect(id('held-bar')).toHaveCount(0);
  await expect(port('eth4')).toHaveClass(/cabled/);
  await expect(port('eth0')).not.toHaveClass(/cabled/);

  await port('eth4').dblclick();
  await page.keyboard.press('Escape');
  await expect(port('eth4')).toHaveClass(/cabled/);
  await port('eth4').dblclick();
  await id('held-unplug').click();
  await expect(port('eth4')).not.toHaveClass(/cabled/);
  await id('studio-undo').click();
  await expect(port('eth4')).toHaveClass(/cabled/);
  // One undo step takes the plug back to where it was first.
  await id('studio-undo').click();
  await expect(port('eth0')).toHaveClass(/cabled/);
});

test('adds SFP ports to a switch and plugs copper into one', async ({ page }) => {
  const id = await open(page);
  await id('rack2d-more-sw1').click();
  await id('rack-menu-module').click();
  await id('rack-menu-module-4sfp+').click();
  await expect(page.locator('[data-port-key^="sw1::m1p"]')).toHaveCount(4);
  await id('rack2d-port-r1-eth1').dblclick();
  await id('rack2d-port-sw1-m1p2').click();
  await expect(id('studio-status-banner')).toContainText('1000BASE-T');
  await expect(id('rack2d-port-sw1-m1p2')).toHaveClass(/cabled/);
  // The console knows the new port, and the menu can swap the module of a free one.
  await openDock(page);
  await page.locator('.dc-cli-device-tabs button', { hasText: 'SW1' }).click();
  await page.locator('.dc-terminal-wrap .xterm-screen').click();
  for (const line of ['enable', 'show interfaces status | include Te']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.dc-terminal-wrap .xterm-rows')).toContainText('Te0/10');
  await id('rack2d-port-sw1-m1p3').click({ button: 'right' });
  await id('rack-menu-optic').click();
  await id('rack-menu-optic-sm').click();
  await expect(id('rack2d-port-sw1-m1p3')).toHaveAttribute('title', /SM/);
});

test('works across three cabinets side by side, front to rear', async ({ page }) => {
  test.setTimeout(60_000);
  const id = await open(page);
  const wires = page.locator('.r2d-wires g[data-testid^="rack2d-wire-"]');
  await expect(wires.first()).toBeAttached();
  const before = await wires.count();
  await id('rack2d-add').click();
  await openCatalog(page);
  await id('catalog-add-generic-core-switch-fiber').dragTo(id('rack2d-u-42'));
  await id('rack2d-add').click();
  await openCatalog(page);
  await id('catalog-add-generic-server-25g').dragTo(id('rack2d-u-42'));
  await expect(page.locator('.r2d-cabinet')).toHaveCount(3);
  await expect(id('rack2d-all')).toHaveAttribute('aria-selected', 'true');
  const inRack = async (n: number) => (await page.locator('.r2d-cabinet').nth(n).locator('[data-chassis]').first().getAttribute('data-chassis'))!;
  const [core, server] = [await inRack(1), await inRack(2)];

  // Working in another cabinet does not scroll the racks: the second click lands on the same port.
  const spot = (await id('rack2d-port-sw1-eth4').boundingBox())!;
  await id('rack2d-port-sw1-eth4').dblclick();
  await expect(id('held-bar')).toContainText('SW1 Gi0/5');
  expect((await id('rack2d-port-sw1-eth4').boundingBox())!.x).toBe(spot.x);
  await id(`rack2d-port-${core}-sfp1`).click();
  await expect(id(`rack2d-port-${core}-sfp1`)).toHaveClass(/cabled/);
  // The network card of the server is at the back: the cable stays in the hand while the racks turn.
  await id(`rack2d-port-${core}-sfp2`).dblclick();
  await page.locator('.r2d-face-switch button').nth(1).click();
  await id(`rack2d-port-${server}-eth0`).click();
  await expect(id(`rack2d-port-${server}-eth0`)).toHaveClass(/cabled/);
  await page.locator('.r2d-face-switch button').nth(0).click();
  await expect(wires).toHaveCount(before + 2);
  await expect(id('studio-error-banner')).toHaveCount(0);

  // A cabinet can be renamed, and taken away without losing what is in it.
  await page.locator('.r2d-cabinet').nth(2).locator('[data-testid^="rack2d-rack-menu-"]').click();
  await id('rack-menu-rack-rename').click();
  await page.locator('.rack-menu-form input').fill('PHÒNG MÁY CHỦ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.r2d-cabinet').nth(2)).toContainText('PHÒNG MÁY CHỦ');
  await page.locator('.r2d-cabinet').nth(2).locator('[data-testid^="rack2d-rack-menu-"]').click();
  await id('rack-menu-rack-remove').click();
  await id('rack-menu-confirm').click();
  await expect(page.locator('.r2d-cabinet')).toHaveCount(2);
  await expect(page.locator(`[data-bench="${server}"]`)).toBeVisible();
});
