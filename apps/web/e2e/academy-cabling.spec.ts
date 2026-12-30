import { expect, test, type Page } from '@playwright/test';

const node = (page: Page, name: string) => page.locator('.device-node', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
const card = (page: Page) => page.getByTestId('port-card');
const hand = (page: Page) => page.getByTestId('cable-in-hand');
const cables = (page: Page) => page.locator('.react-flow__edge');

async function sandbox(page: Page) {
  await page.goto('./#/sandbox');
  await expect(node(page, 'SW2')).toBeVisible();
  await page.getByTestId('add-router-btn').click();
  await expect(node(page, 'R3')).toBeVisible();
  // The diagram makes room for the new device first.
  await page.waitForTimeout(400);
}

test('a click on a device shows its ports, a port gives a cable, the next device takes the other end', async ({ page }) => {
  await sandbox(page);
  await expect(cables(page)).toHaveCount(17);
  await node(page, 'R3').click();
  await expect(card(page)).toContainText('R3');
  await card(page).getByTestId('port-GigabitEthernet0/1').click();
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.cable-hint')).toContainText('R3 Gi0/1');
  await page.mouse.move(420, 300);
  await expect(hand(page).locator('path')).toHaveCount(1);

  await node(page, 'SW2').click();
  await expect(card(page)).toContainText('SW2');
  await expect(card(page).getByTestId('port-GigabitEthernet0/1')).toBeDisabled();
  await card(page).getByTestId('port-GigabitEthernet0/5').click();
  await expect(cables(page)).toHaveCount(18);
  await expect(card(page)).toHaveCount(0);
  await expect(hand(page)).toHaveCount(0);
  await expect(page.locator('.react-flow__edge title', { hasText: 'R3 Gi0/1' })).toHaveCount(1);
});

test('a cable is pulled from a port straight to another device, and Esc goes back one step at a time', async ({ page }) => {
  await sandbox(page);
  await node(page, 'R3').click();
  const from = (await card(page).getByTestId('port-GigabitEthernet0/0').boundingBox())!;
  const to = (await node(page, 'SW2').boundingBox())!;
  await page.mouse.move(from.x + 12, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 50, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(card(page)).toContainText('SW2');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(hand(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(hand(page)).toHaveCount(0);
  await expect(cables(page)).toHaveCount(17);
});

test('the ports go away when the console is used', async ({ page }) => {
  await sandbox(page);
  await node(page, 'R3').click();
  await expect(card(page)).toBeVisible();
  await page.locator('.console .xterm-screen').click();
  await expect(card(page)).toHaveCount(0);
});

test('a lab with fixed cables shows no ports', async ({ page }) => {
  await page.goto('./#/labs/router-basics');
  await page.locator('.device-node').first().click();
  await expect(page.locator('.console .xterm-rows')).toContainText('Connected to');
  await expect(card(page)).toHaveCount(0);
});

test('the diagram of the data centre is cabled the same way', async ({ page }) => {
  await page.goto('./#/datacenter?lab=rack-42u');
  await page.getByTestId('view-tab-2d').click();
  await expect(cables(page)).toHaveCount(3);
  await page.getByTestId('studio2d-node-sw1').click();
  await card(page).locator('.port-chip:enabled').first().click();
  await expect(page.getByTestId('held-bar')).toContainText('SW1');
  await page.getByTestId('studio2d-node-r1').click();
  await card(page).locator('.port-chip:enabled').first().click();
  await expect(cables(page)).toHaveCount(4);
  await expect(hand(page)).toHaveCount(0);

  // The cable tool goes the same way, and Esc puts it back.
  await page.getByTestId('cable-tool-start').click();
  await page.getByTestId('studio2d-node-sw1').click();
  await card(page).locator('.port-chip:enabled').first().click();
  await expect(page.getByTestId('cable-bar')).toContainText('SW1');
  await page.keyboard.press('Escape');
  await expect(hand(page)).toHaveCount(0);
});

test('the CCIE lab is among the starting points of My Lab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('./#/my-labs');
  await page.getByTestId('mylab-new').click();
  await page.locator('.mylab-source', { hasText: 'CCIE demo' }).click();
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(18);
  await expect(cables(page)).toHaveCount(28);
  // It has as many devices as the office that was on the canvas before it, and is framed all the same.
  await expect
    .poll(async () => {
      const canvas = (await page.locator('.react-flow').boundingBox())!;
      const boxes = await page.locator('.device-node').evaluateAll((all) => all.map((n) => n.getBoundingClientRect().bottom));
      return Math.max(...boxes) <= canvas.y + canvas.height;
    })
    .toBe(true);
});
