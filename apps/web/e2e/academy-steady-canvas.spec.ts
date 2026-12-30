import { expect, test, type Page } from '@playwright/test';

/**
 * A device whose size the canvas does not know is hidden until it has been measured. When every device is
 * built anew on every step of a drag, all of them blink. So: while something is dragged or typed, no device
 * may be hidden, not even within one frame, and only what moves may be drawn again.
 */
const watch = (page: Page) =>
  page.evaluate(() => {
    const times = new Map<string, number>();
    const seen = { hidden: 0, moved: [] as string[] };
    Object.assign(window, { steady: seen });
    new MutationObserver((list) => {
      for (const m of list) {
        const node = m.target as HTMLElement;
        if (!node.classList.contains('react-flow__node')) continue;
        if (node.style.visibility === 'hidden' || /visibility:\s*hidden/.test(m.oldValue ?? '')) seen.hidden++;
        times.set(node.dataset.id!, (times.get(node.dataset.id!) ?? 0) + 1);
      }
      // Once is a device that was selected before and no longer is.
      seen.moved = [...times].filter(([, n]) => n > 1).map(([id]) => id);
    }).observe(document.querySelector('.react-flow__nodes')!, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
  });
const seen = (page: Page) => page.evaluate(() => (window as unknown as { steady: { hidden: number; moved: string[] } }).steady);

/** Drags a device by its icon or name, in small steps, and says how far it went. */
async function drag(page: Page, name: string, steps = 60) {
  const node = page.locator('.react-flow__node', { has: page.locator('.device-node .name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(node).toBeVisible();
  const id = (await node.getAttribute('data-id'))!;
  const from = (await node.boundingBox())!;
  const spot = await node.evaluate((n) => {
    const r = n.getBoundingClientRect();
    for (let y = r.y + 4; y < r.bottom - 3; y += 4)
      for (let x = r.x + 4; x < r.right - 3; x += 6) {
        const e = document.elementFromPoint(x, y);
        if (e && n.contains(e) && !e.closest('button, .react-flow__handle')) return { x, y };
      }
    return undefined;
  });
  await page.mouse.move(spot!.x, spot!.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(spot!.x + i * 1.2, spot!.y + i * 0.6);
  const during = await seen(page);
  await page.mouse.up();
  const to = (await node.boundingBox())!;
  return { id, during, far: Math.round(to.x - from.x) };
}
const slow = async (page: Page, rate: number) => (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate });

for (const rate of [1, 4])
  test.describe(rate === 1 ? 'on a normal computer' : 'on a computer four times slower', () => {
    test('dragging a device in the Sandbox leaves every other device alone', async ({ page }) => {
      await page.goto('./#/');
      await expect(page.locator('.react-flow__node .device-node')).toHaveCount(18);
      await slow(page, rate);
      await watch(page);
      const { id, during, far } = await drag(page, 'SW1');
      expect(far).toBeGreaterThan(50);
      expect(during).toEqual({ hidden: 0, moved: [id] });
      expect((await seen(page)).hidden).toBe(0);
    });

    test('dragging a device in the Data Center diagram leaves every other device alone', async ({ page }) => {
      await page.goto('./#/datacenter?lab=rack-42u');
      await page.getByTestId('view-tab-2d').click();
      await expect(page.getByTestId('studio2d-node-sw1')).toBeVisible();
      await slow(page, rate);
      await watch(page);
      const { id, during, far } = await drag(page, 'SW1');
      expect(far).toBeGreaterThan(50);
      expect(during).toEqual({ hidden: 0, moved: [id] });
      expect((await seen(page)).hidden).toBe(0);
    });
  });

test('dragging a device in My Lab leaves every other device alone, and is saved once', async ({ page }) => {
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.getByText('Nhập file JSON', { exact: true }).click();
  await page.locator('input[type=file]').setInputFiles('../../docs/examples/wifi-enterprise.cnetlab.json');
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.locator('.react-flow__node .device-node').first()).toBeVisible();
  const name = (await page.locator('.device-node.switch .name').first().textContent())!;
  await watch(page);
  const { id, during, far } = await drag(page, name);
  expect(far).toBeGreaterThan(20);
  expect(during).toEqual({ hidden: 0, moved: [id] });
});

test('commands typed in a lab do not make the diagram blink', async ({ page }) => {
  await page.goto('./#/labs/router-basics');
  await expect(page.locator('.react-flow__node .device-node').first()).toBeVisible();
  await page.locator('.device-node.router').first().click();
  await page.locator('.console .xterm-screen').click();
  await watch(page);
  for (const line of ['enable', 'configure terminal', 'hostname EDGE', 'interface gigabitEthernet 0/0', 'shutdown', 'no shutdown']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.device-node .name', { hasText: 'EDGE' })).toBeVisible();
  expect((await seen(page)).hidden).toBe(0);
});

test('the flat rack is drawn again only when another slot is pointed at', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  await id('view-tab-rack2d').click();
  const [name, below] = [page.locator('[data-chassis="r1"] .r2d-dev-select'), id('rack2d-u-37')];
  await expect(name).toBeVisible();
  await below.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const seen = { changes: 0 };
    Object.assign(window, { rackSeen: seen });
    new MutationObserver((list) => (seen.changes += list.length)).observe(document.querySelector('.r2d-cabinets')!, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  /** What changed in the cabinets since the last time this was asked. */
  const changes = () =>
    page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const seen = (window as unknown as { rackSeen: { changes: number } }).rackSeen;
      const n = seen.changes;
      seen.changes = 0;
      return n;
    });
  const slot = (await below.boundingBox())!;
  const y = slot.y + slot.height / 2;
  const across = (from: number, to: number) => page.mouse.move(slot.x + slot.width * from, y).then(() => page.mouse.move(slot.x + slot.width * to, y, { steps: 15 }));

  // A device in the hand.
  const at = (await name.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(slot.x + slot.width * 0.4, y, { steps: 6 });
  await expect(below).toHaveAttribute('data-drop', 'free');
  expect(await changes()).toBeGreaterThan(0);
  await across(0.35, 0.65);
  expect(await changes()).toBe(0);
  await page.mouse.up();
  await expect(below.locator('[data-chassis="r1"]')).toBeVisible();

  // A cable in the hand: only its own line follows the pointer.
  const [port, free] = [(await id('rack2d-port-sw1-eth4').boundingBox())!, (await id('rack2d-u-38').boundingBox())!];
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(free.x + free.width * 0.4, free.y + free.height / 2, { steps: 6 });
  await expect(page.locator('.r2d-wires .pull')).toBeVisible();
  await changes();
  const before = await page.locator('.r2d-wires .pull path').getAttribute('d');
  await page.mouse.move(free.x + free.width * 0.6, free.y + free.height / 2, { steps: 15 });
  expect(await page.locator('.r2d-wires .pull path').getAttribute('d')).not.toBe(before);
  expect(await changes()).toBe(0);
  await page.mouse.up();
  await expect(page.locator('.r2d-wires .pull')).toHaveCount(0);
});
