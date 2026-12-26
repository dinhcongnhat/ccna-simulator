import { expect, test, type Page } from '@playwright/test';
import { room } from './room';
import { openCatalog } from './studio';

/** What stands on the desk, from the left, as the 2D view lists it. */
const order = async (page: Page) => (await page.locator('[data-bench] .r2d-dev-select strong').allTextContents()).map((s) => s.trim().split(/\s+/).at(-1)!);

test('the rack can go: its routers and switches stand on the desk, still cabled, and undo brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const { id, still } = await room(page);
  await page.locator('[data-testid^="r3d-rack-"]').first().click();
  await id('r3d-remove-rack').click();
  await expect(id('rack-menu')).toContainText('4 thiết bị sẽ được kê lên bàn');
  await id('rack-menu-confirm').click();
  await expect(id('studio-status-banner')).toContainText('Đã kê 4 thiết bị lên bàn');
  await expect(page.locator('[data-testid^="r3d-rack-"]')).toHaveCount(0);
  await still();

  // New gear stands on the desk at once: there is no rack to ask about.
  await openCatalog(page);
  await expect(id('catalog-add-blank-panel-1u')).toHaveCount(0);
  await id('catalog-add-generic-firewall-1u').click();
  await expect(id('r3d-moving')).toHaveCount(0);
  await expect(id('r3d-actions')).toContainText('FW1');

  await id('view-tab-rack2d').click();
  const names = (await order(page));
  expect(names.slice(0, 2)).toEqual(['PC1', 'PC2']);
  for (const name of ['R1', 'SW1', 'FW1']) expect(names).toContain(name);
  expect(names).not.toContain('CM1');
  await expect(page.locator('[data-testid^="rack2d-wire-"]').first()).toBeAttached();

  // One place to the left.
  await page.locator('[data-bench]', { hasText: 'FW1' }).getByRole('button', { name: /⋯|Thao tác/ }).last().click();
  await id('rack-menu-left').click();
  await expect.poll(async () => (await order(page)).indexOf('FW1')).toBe(names.indexOf('FW1') - 1);

  await page.keyboard.press('Escape');
  for (let i = 0; i < 3; i++) await id('studio-undo').click();
  await expect(page.locator('.r2d-cabinet')).toHaveCount(1);
  await expect(page.locator('.r2d-cabinet')).toContainText('R1');
});

test('with a rack in the room, the catalog can still put a router on the desk, and a drag moves it there', async ({ page }) => {
  const { id, still } = await room(page);
  await openCatalog(page);
  await id('catalog-to-desk').click();
  await id('catalog-add-generic-router-1u').click();
  await expect(id('r3d-moving')).toHaveCount(0);
  await expect(id('r3d-actions')).toContainText('R2');

  // It is asked about when the rack is chosen, and may stay on the desk all the same.
  await openCatalog(page);
  await id('catalog-to-rack').click();
  await id('catalog-add-generic-switch-24').click();
  await expect(id('r3d-moving')).toContainText('SW2');
  await id('r3d-to-desk').click();
  await expect(id('r3d-moving')).toHaveCount(0);

  await id('view-tab-rack2d').click();
  const before = (await order(page));
  expect(before.indexOf('SW2')).toBeGreaterThan(before.indexOf('R2'));
  await id('view-tab-3d').click();
  await page.locator('.r3d-container canvas').waitFor();
  await id('r3d-bench').click();
  await still();
  // PC1 is taken to the place of PC2.
  const where = (device: string) =>
    page.locator('.r3d-container canvas').evaluate((c, deviceId) => {
      const p = (c as unknown as { portOnScreen: (r: { deviceId: string; portId: string }) => { x: number; y: number } }).portOnScreen({ deviceId, portId: 'eth0' });
      return { x: p.x, y: p.y - 24 };
    }, device);
  await still();
  const [from, to] = [await where('pc1'), await where('pc2')];
  await page.mouse.click(from.x, from.y);
  await expect(id('r3d-actions')).toContainText('PC1');
  await page.waitForTimeout(500);
  await still();
  const start = await where('pc1');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y, { steps: 4 });
  await page.mouse.move(to.x + (start.x - from.x), to.y, { steps: 8 });
  await expect(page.locator('.rack-slot-hint')).toContainText('Đặt lên bàn');
  await page.mouse.up();
  await id('view-tab-rack2d').click();
  await expect.poll(async () => (await order(page)).slice(0, 2)).toEqual(['PC2', 'PC1']);
});
