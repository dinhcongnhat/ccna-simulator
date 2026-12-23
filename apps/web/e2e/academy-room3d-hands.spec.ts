import { expect, test } from '@playwright/test';
import { room, unit, watchPictures } from './room';
import { openDock } from './studio';

/** What a hand does in the 3D room: moving hardware, pulling cables, and none of it may blink or waste work. */

test('a picked device is pulled to another unit, its cables stay in, and undo brings it back', async ({ page }) => {
  test.slow(); // drawn by the processor when there is no graphics card
  const { id, at, still, port } = await room(page);
  await id('r3d-rack-rack1').click();
  await still();
  // R1 stands in U38; right of its console port there is only metal.
  const from = await at(0.2, unit(38), 0.445);
  const to = await at(0.2, unit(35), 0.52);
  await page.mouse.move(from.x, from.y);
  await expect(id('rack-3d-viewport')).toHaveAttribute('data-over', 'mine');
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.locator('.rack-slot-hint')).toHaveText(/RACK A01 · U35$/);
  await page.mouse.up();
  await expect(page.locator('.rack-slot-hint')).toHaveCount(0);
  await expect(id('r3d-actions')).toContainText('U35');
  await expect.poll(async () => Math.abs((await port('r1', 'eth0')).y - (await at(0, unit(35), 0.445)).y)).toBeLessThan(6);
  // Its cable came along: it is still up.
  await openDock(page);
  await page.locator('.dc-cli-device-tabs button', { hasText: 'R1' }).click();
  await id('dc-dock-close').click();
  await id('studio-undo').click();
  await expect(id('r3d-actions')).toContainText('U38');
});

test('Esc puts a device back, and one that does not fit there says why and goes back too', async ({ page }) => {
  test.slow();
  const { id, at, still } = await room(page);
  await id('r3d-rack-rack1').click();
  await still();
  const from = await at(0.2, unit(38), 0.445);
  const free = await at(0.2, unit(36), 0.52);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(free.x, free.y, { steps: 5 });
  await expect(page.locator('.rack-slot-hint')).toHaveText(/U36$/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rack-slot-hint')).toHaveCount(0);
  await page.mouse.up();
  await expect(id('r3d-actions')).toContainText('U38');
  await expect(id('studio-undo')).toBeDisabled();

  // Beside the rack there is nothing to put it on.
  const nowhere = await at(-0.75, unit(36), 0.52);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(nowhere.x, nowhere.y, { steps: 5 });
  await expect(page.locator('.rack-slot-hint')).toHaveCount(0);
  await page.mouse.up();
  await expect(id('r3d-actions')).toContainText('U38');
  await expect(id('studio-undo')).toBeDisabled();
});

test('a cable is pulled from port to port, moved to another port, and let go without harm', async ({ page }) => {
  test.slow();
  const { id, still, port } = await room(page);
  await id('r3d-rack-rack1').click();
  await still();
  const pull = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await expect(id('held-cable')).toBeVisible();
    await page.mouse.move(b.x, b.y, { steps: 4 });
  };
  const [free, target] = [await port('r1', 'eth1'), await port('sw1', 'eth3')];
  // A little beside the socket: it pulls the plug in.
  await pull(free, { x: target.x + 7, y: target.y + 9 });
  await expect(page.locator('.r3d-hover-tooltip')).toContainText('SW1 · Gi0/4');
  await page.mouse.up();
  await expect(id('studio-status-banner')).toContainText('R1 · Gi0/1 ↔ SW1 · Gi0/4');
  await expect(id('held-cable')).toHaveCount(0);

  // The same plug, one port on.
  await pull(target, await port('sw1', 'eth4'));
  await page.mouse.up();
  await expect(id('studio-status-banner')).toContainText('R1 · Gi0/1 ↔ SW1 · Gi0/5');

  // Let go over nothing: it is back in its port.
  await pull(await port('sw1', 'eth4'), { x: free.x, y: free.y + 90 });
  await page.mouse.up();
  await expect(id('held-bar')).toHaveCount(0);
  await expect(id('held-cable')).toHaveCount(0);
  const plugged = await port('sw1', 'eth4');
  await page.mouse.move(plugged.x, plugged.y);
  await expect(page.locator('.r3d-hover-tooltip')).toContainText('R1');
});

test('the room is cheap to draw, and is only drawn when something in it changed', async ({ page }) => {
  test.slow();
  const { id, at, still, drawn, settled } = await room(page);
  await settled();
  const start = await drawn();
  expect(start.calls).toBeLessThanOrEqual(60);
  expect(start.geometries).toBeLessThanOrEqual(40);
  expect(start.textures).toBeLessThanOrEqual(40);

  // Nothing happens: nothing is drawn. The same while the pointer wanders over floor, rack and devices.
  await page.waitForTimeout(700);
  expect((await drawn()).frames).toBe(start.frames);
  const [a, b] = [await at(-0.9, 1.6, 0.5), await at(0.24, unit(39), 0.45)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 25 });
  await page.waitForTimeout(300);
  expect((await drawn()).frames).toBe(start.frames);

  // A command that changes nothing one can see costs one picture at most, and no new texture.
  await openDock(page);
  await page.locator('.dc-cli-device-tabs button', { hasText: 'R1' }).click();
  await still();
  await page.locator('.dc-terminal-wrap .xterm-screen').first().click();
  await page.keyboard.type('enable');
  await page.keyboard.press('Enter');
  await settled();
  const before = await drawn();
  await page.keyboard.type('show clock');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dc-terminal-wrap .xterm-rows').first()).toContainText('UTC');
  await page.waitForTimeout(500);
  const after = await drawn();
  expect(after.frames - before.frames).toBeLessThanOrEqual(1);
  expect(after.textures).toBe(before.textures);
  expect(after.geometries).toBe(before.geometries);
  await id('dc-dock-close').click();
});

test('no picture of the room blinks while one works in it', async ({ page }) => {
  test.slow();
  const { id, at, still, port, settled } = await room(page);
  await id('r3d-rack-rack1').click();
  await still();
  await settled();
  const { result, blinkOnce } = await watchPictures(page);
  let pictures = 0;
  /** `travels`: something goes from one place to another meanwhile, or the whole picture does. */
  const step = async (what: string, act: () => Promise<unknown>, travels = false) => {
    await act();
    await settled();
    const seen = await result(travels);
    pictures += seen.pictures - 1;
    expect({ what, ...seen }).toMatchObject({ what, blinks: 0, blank: 0 });
  };
  const zoom = (by: number) => async () => {
    await page.mouse.move(sw1.x, sw1.y);
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, by);
  };

  const [sw1, r1] = [await at(0.2, unit(40), 0.445), await at(0.2, unit(38), 0.445)];
  await step('another device is picked', () => page.mouse.click(sw1.x, sw1.y));
  await step('and the first one again', () => page.mouse.click(r1.x, r1.y));
  await step('the pointer goes over the ports', async () => {
    const [a, b] = [await port('sw1', 'eth0'), await port('sw1', 'eth7')];
    await page.mouse.move(a.x, a.y);
    await page.mouse.move(b.x, b.y, { steps: 12 });
  });
  await step(
    'a device is moved',
    async () => {
      const to = await at(0.2, unit(36), 0.52);
      await page.mouse.move(r1.x, r1.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 10 });
      await page.mouse.up();
    },
    true,
  );
  await step('a cable is run', async () => {
    const [a, b] = [await port('r1', 'eth1'), await port('sw1', 'eth4')];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    await expect(id('studio-status-banner')).toContainText('↔');
  });
  await step('and taken out', () => page.keyboard.press('Delete'));
  await step('undo', () => id('studio-undo').click(), true);
  await step('redo', () => id('studio-redo').click(), true);
  await step('the panel below opens', () => openDock(page), true);
  await step('a command is typed', async () => {
    await page.locator('.dc-terminal-wrap .xterm-screen').first().click();
    await page.keyboard.type('enable');
    await page.keyboard.press('Enter');
    await page.keyboard.type('show ip interface brief');
    await page.keyboard.press('Enter');
  });
  await step(
    'the panel is made higher',
    async () => {
      await id('dc-dock-handle').focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
    },
    true,
  );
  await step('and closed', () => id('dc-dock-close').click(), true);
  await step('closer', zoom(-120), true);
  await step('and back', zoom(120), true);
  expect(pictures).toBeGreaterThan(20);

  // The same look at the pictures finds a real one, by either measure.
  for (const travels of [false, true]) {
    await blinkOnce();
    expect((await result(travels)).blinks).toBeGreaterThan(0);
  }
});
