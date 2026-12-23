import { expect, test, type Page } from '@playwright/test';
import { openCatalog, openDetails, openDock } from './studio';

type Vec = { clone(): Vec; set(x: number, y: number, z: number): Vec; project(c: unknown): Vec; x: number; y: number; z: number };
type Stage = HTMLCanvasElement & { studioRenderer: () => { camera: { position: Vec; quaternion: { toArray(): number[] } } } };

/** Opens the 3D room, or skips where there is no WebGL. */
async function room(page: Page) {
  await page.goto('./#/datacenter');
  const id = (x: string) => page.getByTestId(x);
  await expect(page.locator('.r3d-container canvas').or(id('webgl-fallback')).first()).toBeVisible({ timeout: 30000 });
  test.skip(await id('webgl-fallback').isVisible(), 'WebGL unavailable');
  await expect.poll(() => page.evaluate(() => Boolean((document.querySelector('.r3d-container canvas') as Stage | null)?.studioRenderer)), { timeout: 30000 }).toBe(true);
  // The view may load once more after it first shows.
  await expect.poll(async () => (await page.locator('.r3d-container canvas').boundingBox())?.width ?? 0).toBeGreaterThan(200);
  const still = () => expect(id('rack-3d-viewport')).toHaveAttribute('aria-busy', 'false');
  /** Where a point of the room (metres) is on the screen. */
  const at = (x: number, y: number, z: number) =>
    page.evaluate(
      ([px, py, pz]) => {
        const c = document.querySelector('.r3d-container canvas') as Stage;
        const { camera } = c.studioRenderer();
        const r = c.getBoundingClientRect();
        const v = camera.position.clone().set(px!, py!, pz!).project(camera);
        return { x: r.left + ((v.x + 1) * r.width) / 2, y: r.top + ((1 - v.y) * r.height) / 2 };
      },
      [x, y, z],
    );
  const camera = () =>
    page.evaluate(() => {
      const { camera: c } = (document.querySelector('.r3d-container canvas') as Stage).studioRenderer();
      return { angle: c.quaternion.toArray().map((n) => n.toFixed(4)).join(), x: c.position.x, y: c.position.y, z: c.position.z };
    });
  return { id, at, camera, still };
}
/** Height of the middle of a rack unit, in metres. */
const unit = (u: number) => 0.09 + (u - 0.5) * 0.04445;

test('the 3D view moves and zooms but never turns', async ({ page }) => {
  const { id, camera, still } = await room(page);
  const start = await camera();
  const box = (await page.locator('.r3d-container canvas').boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + 120, mid.y + 40, { steps: 5 });
  await page.mouse.up();
  const dragged = await camera();
  expect(dragged.angle).toBe(start.angle);
  expect(dragged.x).toBeLessThan(start.x);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await camera()).z).toBeLessThan(dragged.z - 0.1);
  expect((await camera()).angle).toBe(start.angle);
  // Dragging must not have picked or moved anything.
  await expect(id('r3d-actions')).toContainText('R1');
  await id('r3d-bench').click();
  await still();
  expect((await camera()).angle).toBe(start.angle);
  await id('r3d-face').click();
  await expect.poll(async () => (await camera()).z).toBeLessThan(0);
});

test('puts a switch into the unit that is clicked, in a second rack', async ({ page }) => {
  const { id, at, still } = await room(page);
  await openCatalog(page);
  await id('r3d-add-rack').click();
  await expect(page.locator('[data-testid^="r3d-rack-"]')).toHaveCount(2);
  await openCatalog(page);
  await id('catalog-add-generic-switch-24').click();
  await expect(id('r3d-moving')).toContainText('SW2');
  await still();
  await page.waitForTimeout(600);
  const spot = await at(0.68, unit(20), 0.445);
  await page.mouse.move(spot.x, spot.y);
  await expect(page.locator('.rack-slot-hint')).toContainText('RACK A02 · U20');
  await page.mouse.click(spot.x, spot.y);
  await expect(id('r3d-moving')).toHaveCount(0);
  await expect(id('r3d-actions')).toContainText('SW2');
  await expect(id('r3d-actions')).toContainText('U20');
  await openDetails(page);
  await expect(page.locator('.studio-inspector')).toContainText('RACK A02');
});

test('a console cable from a PC, then PuTTY on that PC, configures the router', async ({ page }) => {
  test.slow(); // drawn by the processor when there is no graphics card
  const { id } = await room(page);
  await openDock(page);
  await page.locator('.dc-cli-device-tabs button', { hasText: 'PC1' }).click();
  // Nothing is plugged in: PuTTY opens the port, but no device answers.
  await id('r3d-open').click();
  await id('pc-app-putty').click();
  await expect(id('putty-cable')).toContainText('chưa cắm');
  await id('putty-open').click();
  await expect(id('putty-session')).toContainText('Chưa có cáp console');
  await id('devcfg-close-btn').click();

  await id('r3d-console').click();
  await id('cable-list').click();
  await id('plug-device-r1').click();
  await id('plug-port-r1-console').click();
  await expect(id('studio-status-banner')).toContainText('PC1 · COM1 ↔ R1 · CON');
  await page.locator('.dc-cli-device-tabs button', { hasText: 'PC1' }).click();
  await id('r3d-putty').click();
  await expect(id('putty-cable')).toContainText('R1');

  await id('putty-speed').fill('115200');
  await id('putty-open').click();
  await expect(id('putty-session')).toContainText('không khớp');
  await id('putty-restart').click();
  await id('putty-speed').fill('9600');
  await id('putty-open').click();
  await page.locator('.putty-session .xterm-screen').click();
  for (const line of ['enable', 'configure terminal', 'hostname EDGE']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.putty-session .xterm-rows')).toContainText('EDGE(config)#');
  await id('devcfg-close-btn').click();
  await expect(page.locator('.dc-cli-device-tabs')).toContainText('EDGE');
});

test('the room has most of the screen, and every panel waits to be asked for', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const { id, still } = await room(page);
  const share = () =>
    page.locator('.r3d-container canvas').evaluate((c) => {
      const r = c.getBoundingClientRect();
      return (r.width * r.height) / (innerWidth * innerHeight);
    });
  expect(await share()).toBeGreaterThan(0.8);
  for (const panel of ['.dc-catalog', '.dc-dock', '.studio-inspector', '.dc-more-popover']) await expect(page.locator(panel)).toHaveCount(0);

  // The catalog floats over the room and leaves once it has given something.
  await openCatalog(page);
  expect(await share()).toBeGreaterThan(0.8);
  await id('r3d-add-rack').click();
  await expect(page.locator('.dc-catalog')).toHaveCount(0);
  // Two racks: the floor plan appears and jumps between them.
  await id('r3d-map-rack1').click();
  await still();
  await expect(id('r3d-map-rack1')).toHaveAttribute('aria-pressed', 'true');
  await expect(id('r3d-rack-rack1')).toHaveAttribute('aria-pressed', 'true');

  await openDock(page);
  const height = () => page.locator('.dc-dock').evaluate((e) => e.clientHeight);
  const before = await height();
  await id('dc-dock-handle').focus();
  await page.keyboard.press('ArrowUp');
  expect(await height()).toBeGreaterThan(before + 15);
  await id('dc-dock-close').click();
  await expect(page.locator('.dc-dock')).toHaveCount(0);
});

test('a double click goes close to the ports, Esc steps back, and a cable is run in the room itself', async ({ page }) => {
  test.slow(); // drawn by the processor when there is no graphics card
  const { id, at, camera, still } = await room(page);
  // R1 stands in U38 of the first rack; its Gi0/1 and the free Gi0/4 of SW1 in U40.
  const x = (await page.getByTestId('r3d-actions').boundingBox())!;
  expect(x.width).toBeGreaterThan(80);
  const wide = await camera();
  const far = await at(0.15, unit(38), 0.445);
  await page.mouse.dblclick(far.x, far.y);
  await still();
  await expect.poll(async () => (await camera()).z).toBeLessThan(wide.z - 1);
  await expect(id('r3d-actions')).toContainText('U38');
  await page.keyboard.press('Escape');
  await still();
  await expect.poll(async () => (await camera()).z).toBeCloseTo(wide.z, 1);
  await id('r3d-rack-rack1').click();
  await still();

  const port = (device: string, name: string) =>
    page.locator('.r3d-container canvas').evaluate((c, ref) => (c as unknown as { portOnScreen: (r: typeof ref) => { x: number; y: number } }).portOnScreen(ref), { deviceId: device, portId: name });
  await id('cable-tool-start').click();
  const a = await port('r1', 'eth1');
  await page.mouse.click(a.x, a.y);
  await expect(id('cable-bar')).toContainText('R1 Gi0/1');
  await still();
  // The camera steps back after the first end: aim once the port has stopped moving.
  let b = await port('sw1', 'eth3');
  await expect
    .poll(async () => {
      const before = b;
      await page.waitForTimeout(250);
      b = await port('sw1', 'eth3');
      return Math.hypot(b.x - before.x, b.y - before.y);
    })
    .toBeLessThan(0.5);
  await page.mouse.move(b.x, b.y);
  await expect(page.locator('.r3d-hover-tooltip')).toContainText('SW1 · Gi0/4');
  await page.mouse.click(b.x, b.y);
  await expect(id('studio-status-banner')).toContainText('R1 · Gi0/1 ↔ SW1 · Gi0/4');
  await expect(id('cable-bar')).toHaveCount(0);
});
