import { expect, test, type Page } from '@playwright/test';
import { room } from './room';

/** The room that opens by itself: three racks, the wall of screens, and ports that can be added. */

const id = (page: Page, x: string) => page.getByTestId(x);
async function flat(page: Page, address = './#/datacenter') {
  await page.goto(address);
  await expect(id(page, 'dc-opening')).toHaveCount(0, { timeout: 30000 });
  await id(page, 'view-tab-rack2d').click();
  await expect(page.locator('[data-chassis="acc1"]')).toBeVisible({ timeout: 30000 });
}
async function type(page: Page, ...lines: string[]) {
  const screen = page.locator('.dc-terminal-wrap .xterm-screen');
  await expect(screen).toBeVisible();
  await screen.click();
  for (const line of lines) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
  }
}
/** The browser only tells a drag on when the pointer moves over the target, not when it arrives. */
async function dragPort(page: Page, kind: string, target: string) {
  await id(page, 'rail-devices').click();
  const from = (await id(page, `port-add-${kind}`).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 3 });
  const name = page.locator(`[data-chassis="${target}"] .r2d-dev-select`);
  await expect(page.locator('.dc-catalog.dragging')).toBeVisible();
  const to = (await name.boundingBox())!;
  for (const dx of [0, 3, 6]) await page.mouse.move(to.x + 8 + dx, to.y + to.height / 2);
}

test('the data center opens with three racks, and the wall of screens tells what the network does', async ({ page }) => {
  test.setTimeout(90000);
  await room(page, './#/datacenter');
  for (const rack of ['a01', 'a02', 'a03']) await expect(id(page, `r3d-rack-rack-${rack}`)).toBeVisible();
  const line = id(page, 'noc-line');
  await expect(line).toContainText(/\d+\/\d+/, { timeout: 20000 });
  await id(page, 'r3d-wall').click();
  await expect(id(page, 'r3d-wall')).toHaveAttribute('aria-pressed', 'true');
});

test('ports are dragged from the catalog onto a server, and refused where they do not fit', async ({ page }) => {
  test.setTimeout(90000);
  await flat(page);
  await dragPort(page, 'ge', 'srv-dns');
  await expect(id(page, 'fit-hint')).toContainText('SRV-DNS');
  await expect(id(page, 'fit-hint')).not.toHaveClass(/blocked/);
  await page.mouse.up();
  await expect(page.getByText('Đã lắp 2 cổng RJ45 1G vào SRV-DNS.')).toBeVisible();

  await dragPort(page, 'ge', 'pp1');
  await expect(id(page, 'fit-hint')).toHaveClass(/blocked/);
  await expect(id(page, 'fit-hint')).toContainText('không có khe');
  await page.mouse.up();
  await expect(id(page, 'fit-hint')).toHaveCount(0);

  // The new port has an address of its own, from the window of the server.
  await page.locator('[data-chassis="srv-dns"]').getByText('GUI').click();
  await id(page, 'devcfg-tab-ip').click();
  const card = id(page, 'cfg-card-eth1');
  await card.locator('input').first().fill('10.77.0.5');
  await card.getByRole('button').click();
  await id(page, 'devcfg-tab-cli').click();
  const modal = page.locator('.devcfg-modal-inner .xterm-screen');
  await modal.click();
  await page.keyboard.type('ip addr show eth1');
  await page.keyboard.press('Enter');
  await expect(page.locator('.devcfg-modal-inner .xterm-rows')).toContainText('inet 10.77.0.5/24');
});

test('what was written with wr is there after the page is opened again', async ({ page }) => {
  test.setTimeout(90000);
  await flat(page);
  await page.locator('[data-chassis="acc1"]').getByText('CLI').click();
  await type(page, '', 'enable', 'configure terminal', 'vlan 77', 'name KEPT', 'interface gi0/20', 'description SAVED-PORT', 'end', 'wr');
  await expect(page.locator('.dc-terminal-wrap .xterm-rows')).toContainText('[OK]');
  // At once, as somebody does who closes the tab after wr.
  await page.reload();
  await flat(page);
  await page.locator('[data-chassis="acc1"]').getByText('CLI').click();
  await type(page, '', 'enable', 'show startup-config | include SAVED|KEPT', 'show running-config | include SAVED');
  await expect(page.locator('.dc-terminal-wrap .xterm-rows')).toContainText('description SAVED-PORT');
});
