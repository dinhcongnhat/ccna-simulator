import { expect, test, type Page } from '@playwright/test';
import { room } from './room';
import { openCatalog } from './studio';

/** Desks and poles on the floor plan, as [test id, name], and the place of one of them in millimetres. */
const pieces = (page: Page) => page.locator('.plan-stand').evaluateAll((all) => all.map((e) => [e.getAttribute('data-testid')!, e.getAttribute('aria-label')!] as const));
const placeOn = (page: Page, id: string) =>
  page.getByTestId(id).locator('text').evaluate((t) => [Number(t.getAttribute('x')), Number(t.getAttribute('y'))] as const);
async function pull(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 3, from.y + dy / 3, { steps: 3 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}
const middle = async (page: Page, id: string) => {
  const b = (await page.getByTestId(id).locator('circle, rect').last().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

const firstDesk = async (page: Page) => (await pieces(page))[0]![0].replace(/^plan-/, '');
/** Where a pole stands, read from the plan, which is opened for it and closed again. */
async function poleSpot(page: Page, id: string): Promise<[number, number]> {
  const button = page.getByTestId('r3d-plan-btn');
  await button.click();
  const c = page.getByTestId(id).locator('circle').last();
  const spot = await c.evaluate((e) => [Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))] as [number, number]);
  await button.click();
  return spot;
}

test('a second desk and a second pole are added, moved on the floor plan and in the room, and stay there', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  const { id, still, at, canvas } = await room(page);
  await id('r3d-plan-btn').click();
  expect((await pieces(page)).map(([, name]) => name)).toEqual(['Bàn 1']);
  await id('plan-add-desk').click();
  await id('plan-add-pole').click();
  await id('plan-add-pole').click();
  await expect.poll(async () => (await pieces(page)).map(([, name]) => name)).toEqual(['Bàn 1', 'Bàn 2', 'Cột 1', 'Cột 2']);
  const [, desk, pole] = (await pieces(page)).map(([piece]) => piece) as [string, string, string];

  // Pulled on the plan: the first pole to the back of the room.
  const before = await placeOn(page, pole);
  await pull(page, await middle(page, pole), 20, -80);
  const after = await placeOn(page, pole);
  expect(after[1]).toBeLessThan(before[1] - 800);
  // With the arrow keys, a tenth of a metre at a time.
  await id(pole).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await placeOn(page, pole))[0]).toBe(after[0] + 100);

  // Not onto another one: it goes back to where it was.
  const second = await placeOn(page, desk);
  const [a, b] = [await middle(page, 'plan-' + (await firstDesk(page))), await middle(page, desk)];
  await pull(page, b, a.x - b.x, a.y - b.y);
  await expect(page.locator('.toast, [role="alert"], [data-testid="studio-status-banner"]').first()).toBeVisible();
  expect(await placeOn(page, desk)).toEqual(second);

  // In the room itself: the picked pole follows the pointer over the floor.
  await id(pole).click();
  await id('r3d-plan-btn').click();
  await still();
  const [x, z] = (await poleSpot(page, pole)).map((mm) => mm / 1000) as [number, number];
  const foot = await at(x, 1.1, z);
  const goal = await at(x - 0.6, 1.1, z);
  await pull(page, foot, goal.x - foot.x, goal.y - foot.y);
  await expect.poll(async () => (await poleSpot(page, pole))[0] / 1000).toBeLessThan(x - 0.35);
  await expect(canvas).toBeVisible();

  const kept = await poleSpot(page, pole);
  await id('studio-undo').click();
  await expect.poll(async () => (await poleSpot(page, pole))[0] / 1000).toBeCloseTo(x, 2);
  await id('studio-redo').click();
  await expect.poll(() => poleSpot(page, pole)).toEqual(kept);
  // The room is saved 900 ms after the last change.
  await page.waitForTimeout(2000);
  await page.reload();
  await expect(id('r3d-plan-btn')).toBeVisible({ timeout: 30000 });
  await expect.poll(() => poleSpot(page, pole)).toEqual(kept);
});

test('cameras go on the pole and devices on the desk one chooses, and an emptied one can go', async ({ page }) => {
  test.setTimeout(90_000);
  const { id } = await room(page);
  // From the catalog: a pole, then a camera straight onto it.
  await openCatalog(page);
  await id('r3d-add-pole').click();
  await expect(id('r3d-stand')).toContainText('Cột 1');
  await id('stand-add').click();
  await expect(id('r3d-actions')).toContainText('CAM1');
  await openCatalog(page);
  await id('r3d-add-pole').click();
  await expect(id('r3d-stand')).toContainText('Cột 2');
  await id('stand-add').click();
  await expect(id('r3d-actions')).toContainText('CAM2');

  // A computer moves to a desk of its own, by its menu.
  const more = id('r3d-actions').getByRole('button', { name: 'Thao tác khác' });
  await openCatalog(page);
  await id('catalog-to-desk').click();
  await id('catalog-add-generic-router-1u').click();
  await expect(id('r3d-actions')).toContainText('R2');
  await more.click();
  await id('rack-menu-stand').click();
  await id('rack-menu-stand-new').click();

  await id('r3d-plan-btn').click();
  const names = Object.fromEntries((await pieces(page)).map(([piece, name]) => [name, piece]));
  expect(Object.keys(names).sort()).toEqual(['Bàn 1', 'Bàn 2', 'Cột 1', 'Cột 2']);
  await expect(id(names['Bàn 2']!).locator('.plan-thing')).toHaveCount(1);
  await expect(id(names['Bàn 1']!).locator('.plan-thing')).toHaveCount(2);
  await expect(id(names['Cột 1']!).locator('.plan-sight')).toHaveCount(1);
  await expect(id(names['Cột 2']!).locator('.plan-sight')).toHaveCount(1);

  // Without its desk the router stands on the other one. The last desk stays as long as something is on it.
  await id(names['Bàn 2']!).click();
  await id('stand-remove').click();
  await expect(id(names['Bàn 2']!)).toHaveCount(0);
  await expect(id(names['Bàn 1']!).locator('.plan-thing')).toHaveCount(3);
  await id(names['Bàn 1']!).click();
  await id('stand-remove').click();
  await expect(page.getByText('Bàn còn thiết bị').first()).toBeVisible();
  await expect(id(names['Bàn 1']!)).toHaveCount(1);
  await id('plan-reset').click();
  await expect.poll(async () => (await pieces(page)).map(([, name]) => name)).toEqual(['Bàn 1', 'Cột 1']);
  await expect(id('plan-reset')).toHaveCount(0);
});
