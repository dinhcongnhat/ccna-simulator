import { expect, test } from '@playwright/test';

test('wide navigation and academy tabs share the laptop margins in either theme', async ({ page }) => {
  for (const [route, selector] of Object.entries({
    home: '.home-stage', dashboard: '.study-dashboard', courses: '.path-banner',
    textbooks: '.learn-page.textbooks', labs: '.lab-catalog', 'my-labs': '.mylab-page',
    questions: '.bank-home', exam: '.exam-page', pbq: '.pbq-page',
  })) {
    await page.goto('./#/' + route);
    const content = page.locator(selector).first();
    await expect(content).toBeVisible();
    for (const [width, theme] of [[1366, 'light'], [1912, 'dark'], [2560, 'light'], [3840, 'dark']] as const) {
      await page.setViewportSize({ width, height: 980 });
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
      for (const element of [content, page.locator('.home-header .home-wrap')]) {
        const box = (await element.boundingBox())!;
        expect(Math.abs(box.width / width - .86), route + ' at ' + width).toBeLessThan(.012);
        expect(Math.abs(box.x / width - .07), route + ' at ' + width).toBeLessThan(.01);
      }
      expect(await page.evaluate(() => [...document.querySelectorAll('.catalog-wrap,.course-tabs,.home-header')]
        .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className))).toEqual([]);
    }
  }
});

test('each shortcut has its own art, lights autoplay and follow reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('./#/dashboard');
  const photos = page.locator('.study-links .network-art image');
  await expect(photos).toHaveCount(4);
  const sources = await photos.evaluateAll(all => all.map(e => e.getAttribute('href')!));
  expect(new Set(sources).size).toBe(4);
  for (const url of sources) {
    const response = await page.request.get(url);
    expect(response.headers()['content-type']).toContain('image/webp');
  }
  for (const route of ['dashboard', 'courses']) {
    await page.goto('./#/' + route);
    const motion = page.locator('.art-motion');
    const glow = page.locator('.network-art path').first();
    await expect(glow).toHaveCSS('animation-name', 'trace-light');
    await expect(motion).toHaveCount(0);
    await expect(glow).toHaveCSS('animation-play-state', 'running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(glow).toHaveCSS('animation-name', 'none');
    await expect(motion).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});
