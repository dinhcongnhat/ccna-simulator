import { test, expect } from '@playwright/test';
import { openCatalog, openDetails } from './studio';

test('drops a switch into U39, moves it to U37 and rejects an occupied slot', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  await id('view-tab-rack2d').click();
  const source = id('catalog-add-generic-switch-24');
  const dest = id('rack2d-u-39');
  await openCatalog(page);
  await source.dragTo(dest);
  // Once something is placed the catalog is out of the way again.
  await expect(page.locator('.dc-catalog')).toHaveCount(0);
  await expect(dest.locator('.connector-sfp')).toHaveCount(2);
  await id('rack2d-u-37').scrollIntoViewIfNeeded();
  await dest.locator('.r2d-dev-select').dragTo(id('rack2d-u-37'));
  await expect(id('rack2d-u-37').locator('.connector-sfp')).toHaveCount(2);
  await openCatalog(page);
  await source.dragTo(id('rack2d-u-40'));
  await expect(id('studio-error-banner')).toContainText('RACK_OVERLAP');
});
test('mounts a catalog switch at a free U using the 3D camera', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  const viewport = id('rack-3d-viewport');
  await expect(viewport.or(id('webgl-fallback')).first()).toBeVisible({ timeout: 30000 });
  test.skip(await id('webgl-fallback').isVisible(), 'WebGL unavailable');
  const canvas = viewport.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await id('r3d-rack-rack1').click();
  await expect(id('r3d-rack-rack1')).toHaveAttribute('aria-pressed', 'true');
  await expect(viewport).toHaveAttribute('aria-busy', 'false');
  const rect = await canvas.boundingBox();
  await openCatalog(page);
  await id('catalog-add-generic-switch-24').dragTo(canvas, { targetPosition: { x: rect!.width / 2, y: rect!.height * 0.64 } });
  await openDetails(page);
  await expect(page.locator('.studio-inspector .insp-card').first()).toContainText(/U\d+ \(front\)/);
  await id('view-tab-rack2d').click();
  await expect(page.locator('.r2d-cabinet .connector-sfp')).toHaveCount(2);
});

test('connects two switch and router ports from the 3D picker without aiming at a socket', async ({ page }) => {
  test.slow(); // drawn by the processor when there is no graphics card
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  await id('cable-tool-start').click();
  await id('cable-list').click();
  await id('plug-device-r1').click();
  await expect(id('plug-port-r1-eth0')).toBeDisabled();
  await id('plug-port-r1-eth1').click();
  await expect(id('plug-device-pc1')).toBeDisabled();
  await id('plug-device-sw1').click();
  await expect(id('plug-port-sw1-eth0')).toBeDisabled();
  await page.locator('.plug-origin').click();
  await id('plug-device-r1').click();
  await id('plug-port-r1-eth1').click();
  await id('plug-device-sw1').click();
  await id('plug-port-sw1-eth3').click();
  await expect(id('cable-picker')).toHaveCount(0);
  await expect(id('studio-status-banner')).toContainText('R1 · Gi0/1 ↔ SW1 · Gi0/4');
  await id('cable-tool-start').click();
  await id('cable-list').click();
  await id('plug-device-sw1').click();
  await expect(id('plug-port-sw1-eth3')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(id('cable-picker')).toHaveCount(0);
});

test('mounts a Layer 3 core switch from the hardware catalog', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  await id('view-tab-rack2d').click();
  const source = id('catalog-add-generic-core-switch-24');
  await openCatalog(page);
  await expect(source.locator('.ico-l3switch')).toBeVisible();
  const slot = id('rack2d-u-39');
  await source.dragTo(slot);
  await expect(slot).toContainText('CORE1');
  await expect(slot.locator('.ico-l3switch')).toBeVisible();
  await expect(slot.locator('.connector-sfp')).toHaveCount(2);
});
