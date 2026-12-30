import { expect, test } from '@playwright/test';

/** One part that fails must leave the rest of the page, and the work in it, usable. */
test.describe('when a part of the page fails', () => {
  test('a terminal that stops leaves the diagram, and opens again', async ({ page }) => {
    await page.goto('/#/sandbox');
    const device = page.locator('.react-flow__node', { has: page.locator('.device-node') }).first();
    await expect(device).toBeVisible();
    // The terminal asks for this one element when it opens; nothing else does.
    await page.evaluate(() => {
      const closest = Element.prototype.closest;
      Element.prototype.closest = function (this: Element, selector: string) {
        if (selector === '.r2d-wrap') throw new Error('broken on purpose');
        return closest.call(this, selector);
      } as typeof closest;
      Object.assign(window, { mend: () => (Element.prototype.closest = closest) });
    });
    // A focused element is needed for the terminal to ask.
    await page.locator('.react-flow__node', { hasText: 'R1' }).first().click();
    const stopped = page.getByTestId('error-boundary');
    await expect(stopped).toContainText('Terminal gặp lỗi');
    await expect(device).toBeVisible();
    await page.evaluate(() => (window as unknown as { mend: () => void }).mend());
    await stopped.getByRole('button', { name: 'Mở lại' }).click();
    await expect(page.locator('.xterm')).toBeVisible();
    await expect(stopped).toHaveCount(0);
  });

  test('a 3D room that cannot be fetched offers a reload, the work as a file and the 2D rack', async ({ page }) => {
    await page.route(/assets\/Rack3DCanvas-.*\.js/, (r) => r.abort());
    await page.goto('./#/datacenter?lab=rack-42u');
    const stopped = page.getByTestId('error-boundary');
    await expect(stopped).toContainText('Đã có phiên bản mới');
    const [file] = await Promise.all([page.waitForEvent('download'), stopped.getByRole('button', { name: 'Xuất bài đang làm' }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.json$/);
    await stopped.getByRole('button', { name: 'Xem tủ 2D' }).click();
    await expect(page.locator('.r2d-wrap')).toBeVisible();
    await expect(stopped).toHaveCount(0);
  });
});

test('signing in and the legal pages do not fetch the simulator or the questions', async ({ page }) => {
  const files: string[] = [];
  page.on('request', (r) => files.push(r.url()));
  await page.goto('/#/login');
  await expect(page.locator('input[type=email]')).toBeVisible();
  await page.goto('/#/terms');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(files.filter((f) => /assets\/(simulation|question-text|App|terminal)-.*\.js/.test(f))).toEqual([]);
});
