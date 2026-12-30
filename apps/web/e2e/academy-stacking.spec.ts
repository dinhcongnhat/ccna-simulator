import { expect, test, type Page } from '@playwright/test';
import { room } from './room';
import { openCatalog, openDetails } from './studio';

test.use({ actionTimeout: 10_000 });

/** An empty room with a desk, and `count` stackable switches on it. */
async function switches(page: Page, count: number) {
  const id = (x: string) => page.getByTestId(x);
  await page.locator('[data-testid^="r3d-rack-"]').first().click();
  await id('r3d-remove-rack').click();
  await id('rack-menu-confirm').click();
  await expect(page.locator('[data-testid^="r3d-rack-"]')).toHaveCount(0);
  for (let i = 0; i < count; i++) {
    // It closes by itself once something was taken out of it.
    await openCatalog(page);
    await id('catalog-add-generic-switch-stackable').click();
    await expect(id('r3d-actions')).toContainText('SW');
  }
  await page.keyboard.press('Escape');
}
/** The name on the bench card of the n-th stackable switch, and its id. */
const cards = (page: Page) =>
  page.locator('[data-bench]').evaluateAll((all) =>
    all.flatMap((e) => (e.querySelector('[data-port-key$="::stack1"]') ? [{ id: e.getAttribute('data-bench')!, name: e.querySelector('.r2d-chassis-meta')!.textContent! }] : [])));

test('switches are piled up, joined with stack cables, and answer show without do', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  const { id } = await room(page);
  await switches(page, 3);
  await id('view-tab-rack2d').click();
  const [a, b, c] = (await cards(page)).map((x) => x.id) as [string, string, string];
  expect(c).toBeTruthy();

  // One goes on the other by the menu; the third by the same way on top of the pile.
  for (const [who, onto] of [[b, a], [c, b]] as const) {
    await id(`rack2d-more-${who}`).click();
    await id('rack-menu-pile').click();
    await id(`rack-menu-pile-${onto}`).click();
  }
  await id(`rack2d-more-${a}`).click();
  await expect(id('rack-menu-ring')).toContainText('(3)');
  await id('rack-menu-ring').click();
  await expect(id('studio-status-banner')).toContainText('giữ cấu hình và điều khiển cụm');
  await expect(id(`rack2d-port-${a}-stack2`)).toHaveClass(/cabled/);
  await expect(id(`rack2d-port-${c}-stack2`)).toHaveClass(/cabled/);
  // Joined already, so the menu does not offer it again.
  await id(`rack2d-more-${a}`).click();
  await expect(id('rack-menu-ring')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The three are one machine now, whichever console is opened.
  await id(`rack2d-more-${b}`).click();
  await id('rack-menu-cli').click();
  const screen = page.locator('.dc-terminal-wrap .xterm-rows');
  await page.locator('.dc-terminal-wrap .xterm-screen').click();
  await page.keyboard.type('enable\nconfigure terminal\nshow switch\n');
  await expect(screen).toContainText('Active');
  await expect(page.locator('.dc-terminal-wrap, .dc-dock').getByText('do show switch')).toBeVisible();
  await expect(screen).toContainText('(config)#');
  await openDetails(page);
  await expect(id('insp-stack')).toContainText('Stack #2');
});

test('a switch is pulled onto another one in the 3D room', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  const { id, still, port, settled } = await room(page);
  await switches(page, 2);
  await id('view-tab-rack2d').click();
  const [a, b] = (await cards(page)).map((x) => x.id) as [string, string];
  await id('view-tab-3d').click();
  await still();
  await id('r3d-room').click();
  await still();
  await settled();
  // Picked first: then it can be pulled.
  const from = await port(b, 'eth11');
  await page.mouse.click(from.x, from.y);
  const to = await port(a, 'eth11');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, to.y - 30, { steps: 5 });
  await page.mouse.move(to.x, to.y - 12, { steps: 6 });
  await expect(page.locator('.rack-slot-hint')).toContainText('Chồng lên');
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await port(a, 'eth11')).x - (await port(b, 'eth11')).x)).toBeLessThan(6);
  expect((await port(b, 'eth11')).y).toBeLessThan((await port(a, 'eth11')).y);
});

test('a cable is chosen by its picture, and its loss is worked out', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  const id = (x: string) => page.getByTestId(x);
  await id('view-tab-rack2d').click();
  await id('cable-tool-start').click();
  await id('cable-media').click();
  await expect(page.locator('[role="listbox"] [role="option"] svg')).toHaveCount(9);
  await id('cable-media-fiber-sm').click();
  await expect(id('cable-media')).toContainText('single-mode');
  await page.keyboard.press('Escape');

  await openDetails(page);
  await page.getByRole('tab', { name: /Đấu dây/ }).click();
  await page.locator('.wiring-select').first().click();
  await expect(id('signal-budget')).toHaveAttribute('data-state', 'ok');
  // Before anything is applied: 200 m of copper bring no link up.
  await page.locator('.lc-field input').first().fill('200');
  await expect(id('signal-budget')).toHaveAttribute('data-state', 'down');
  await expect(id('signal-budget')).toContainText('100 m');
});
