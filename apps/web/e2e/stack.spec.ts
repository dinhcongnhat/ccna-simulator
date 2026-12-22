import { expect, test } from '@playwright/test';

/** A switch stack in the browser: the window shows the members, power and cables act on the running stack. */
test('a stack loses its active switch and keeps running', async ({ page }) => {
  await page.goto('./');
  const id = (x: string) => page.getByTestId(x);
  const before = await page.locator('.device-node').count();
  await id('model-menu-l3switch').click();
  await page.getByRole('menuitem', { name: /StackWise × 3/ }).click();
  await expect(page.locator('.device-node')).toHaveCount(before + 1);
  await page.locator('.device-node').last().click();
  await id('sandbox-open-gui-btn').click();
  await id('cfg-nav-stack').click();
  await expect(id('stack-member-1')).toHaveAttribute('data-role', 'Active');
  await expect(id('stack-member-3')).toBeVisible();
  await expect(id('stack-ring')).toHaveAttribute('data-full', 'true');
  await id('stack-power-1').click();
  await expect(id('stack-member-2')).toHaveAttribute('data-role', 'Active');
  await expect(id('stack-member-1')).toHaveAttribute('data-role', 'gone');
});
