import { expect, test, type Page } from '@playwright/test';
import { room } from './room';
import { openCatalog, openTools } from './studio';

const id = (page: Page) => (x: string) => page.getByTestId(x);
/** The picture alone, without what is written over it. */
const picture = (page: Page) =>
  page.getByTestId('camera-screen').screenshot({ animations: 'disabled', mask: ['.cam-top', '.cam-bottom', '.cam-ptz'].map((x) => page.locator(x)) });
/** How much two pictures differ, on average, from 0 to 255. Not to the last pixel: a busy processor does not draw every edge the same. */
const apart = (page: Page, a: Buffer, b: Buffer) =>
  page.evaluate(
    async (files) => {
      const [p, q] = await Promise.all(
        files.map(async (file) => {
          const image = new Image();
          image.src = `data:image/png;base64,${file}`;
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(image, 0, 0, 160, 90);
          return ctx.getImageData(0, 0, 160, 90).data;
        }),
      );
      return p!.reduce((sum, v, i) => sum + Math.abs(v - q![i]!), 0) / p!.length;
    },
    [a.toString('base64'), b.toString('base64')],
  );
const steady = async (page: Page) => {
  let last = await picture(page);
  await expect
    .poll(async () => {
      const before = last;
      last = await picture(page);
      return apart(page, before, last);
    }, { timeout: 25000 })
    .toBeLessThan(0.5);
  return last;
};

test('a computer watches a camera behind a router, turns it, and loses it when the network does', async ({ page }) => {
  test.setTimeout(90_000);
  const at = id(page);
  await page.goto('./#/');
  const desktop = page.locator('.pc-screen[aria-label="Desktop PC1"]');
  await desktop.click();
  await at('pc-app-camera').click();

  // Nothing but numbers and dots has to be a whole address; and at the other one there is nobody.
  await at('cam-address').fill('192.168.30');
  await at('cam-connect').click();
  await expect(at('cam-error')).toHaveAttribute('data-error', 'address');
  await at('cam-address').fill('192.168.10.1');
  await at('cam-connect').click();
  await expect(at('cam-error')).toHaveAttribute('data-error', 'refused');

  // The camera is in another VLAN: the router between them lets it through.
  await at('cam-pick').filter({ hasText: 'CAM1' }).click();
  const screen = at('camera-screen');
  await expect(screen).toHaveAttribute('data-aim', '-62,24,1');
  test.skip(!(await page.locator('.cam-canvas canvas').waitFor({ timeout: 20000 }).then(() => true, () => false)), 'WebGL unavailable');
  const before = await steady(page);
  await at('cam-right').click();
  await screen.press('ArrowRight');
  await expect(screen).toHaveAttribute('data-aim', '-46,24,1');
  await at('cam-in').click();
  await expect(screen).toHaveAttribute('data-aim', '-46,24,1.35');
  expect(await apart(page, await steady(page), before)).toBeGreaterThan(3);

  // Dragging the picture to the right turns the camera to the left.
  const box = (await screen.boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 150, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number((await screen.getAttribute('data-aim'))!.split(',')[0])).toBeLessThan(-50);

  // Its address is remembered. With another one, nobody answers at the old.
  await at('devcfg-close-btn').click();
  await page.locator('.device-node').filter({ hasText: 'CAM1' }).dblclick();
  await expect(at('camera-status-card')).toContainText('rtsp://192.168.30.20:554/stream1');
  await at('gui-ipv4-input').fill('192.168.30.99');
  await at('gui-apply-ip-btn').click();
  await expect(at('camera-status-card')).toContainText('192.168.30.99');
  await at('devcfg-close-btn').click();
  await desktop.click();
  await at('pc-app-camera').click();
  await expect(at('cam-address')).toHaveValue('192.168.30.20');
  await at('cam-connect').click();
  await expect(at('cam-error')).toHaveAttribute('data-error', 'offline');
  await expect(screen).toHaveCount(0);
});

test('a camera hangs on a pole in the room, and stays turned the way it was left', async ({ page }) => {
  test.setTimeout(90_000);
  const { id: at } = await room(page);
  await openCatalog(page);
  await expect(at('r3d-poles')).toHaveCount(0);
  await at('catalog-add-generic-ip-camera').click();
  await expect(at('r3d-poles')).toBeVisible();
  await at('r3d-poles').click();
  await expect(at('r3d-actions')).toBeVisible();
  // From afar the card has one button more; all of them stand in one row.
  await at('r3d-room').click();
  const tops = await at('r3d-actions').locator('button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(tops.length).toBe(8);
  expect(new Set(tops).size).toBe(1);
  await at('r3d-aim-left').click();
  await at('r3d-aim-down').click();
  await at('r3d-open').click();
  await expect(at('camera-screen')).toHaveAttribute('data-aim', '-72,30,1');
  await at('cam-up').click();
  await expect(at('camera-screen')).toHaveAttribute('data-aim', '-72,22,1');
  await at('devcfg-close-btn').click();
  await openTools(page);
  await page.getByRole('button', { name: 'Lưu ngay' }).click();
  await expect(page.locator('.pill-meta.save-saved')).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Sơ đồ' }).click();
  await page.locator('.device-node').filter({ hasText: /CAM/ }).dblclick();
  await expect(at('camera-screen')).toHaveAttribute('data-aim', '-72,22,1');
});
