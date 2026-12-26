import { expect, test } from '@playwright/test';

test('the policy index fits a short desktop and still scrolls independently on smaller windows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 540 });
  await page.goto('./privacy');
  const nav = page.locator('.legal-index');
  await expect(nav.locator('a')).toHaveCount(12);
  await page.evaluate(() => document.fonts.ready);
  await expect(nav).toHaveCSS('scrollbar-width', 'none');
  await expect(nav.locator('a').last()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1160, height: 395 });
  await nav.hover();
  await page.mouse.wheel(0, 150);
  await expect.poll(() => nav.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await nav.locator('a').last().click();
  await expect(page.locator('.legal-page section h2').last()).toBeInViewport();
  await page.keyboard.press('Home');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(nav).toHaveCSS('scrollbar-width', 'auto');
});

test('main and nested scrollbars use the theme and long content stays reachable', async ({ page }) => {
  const colors = new Set<string>();
  await page.goto('./#/textbooks');
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByTestId('theme-toggle').click();
    const catalog = page.locator('.catalog-wrap');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(catalog).toBeVisible();
    const thumbs = await catalog.evaluate((el) =>
      [document.documentElement, el].map((target) => {
        const thumb = getComputedStyle(target, '::-webkit-scrollbar-thumb');
        // Chromium may return the hovered thumb style for the document.
        const style = getComputedStyle(target);
        const palette = ['--scroll-thumb', '--scroll-hover', '--scroll-active'].map((key) => {
          const swatch = document.createElement('span');
          swatch.style.color = style.getPropertyValue(key);
          return swatch.style.color;
        });
        return { color: thumb.backgroundColor, radius: thumb.borderRadius, palette };
      }),
    );
    for (const thumb of thumbs) {
      expect(thumb.radius).toBe('999px');
      expect(thumb.palette).toContain(thumb.color);
    }
    expect(thumbs[1]!.palette).toEqual(thumbs[0]!.palette);
    colors.add(thumbs[0]!.palette[0]!);
    await page.locator('.book-node').last().scrollIntoViewIfNeeded();
    await expect(page.locator('.book-node').last()).toBeInViewport();
  }
  expect(colors.size).toBe(2);
});
