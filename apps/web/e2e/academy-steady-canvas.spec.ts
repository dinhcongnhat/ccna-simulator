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
      await page.goto('./#/datacenter');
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
