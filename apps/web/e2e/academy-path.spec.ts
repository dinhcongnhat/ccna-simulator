import { test, expect } from '@playwright/test';

test('public learning path, device tabs, state retained on navigation and sandbox isolation', async ({ page }) => {
  await page.goto('./#/courses');
  await expect(page.locator('.stage-card')).toHaveCount(8);
  await page.locator('.stage-card').first().click();
  await page.locator('.learn-row').nth(1).click();
  await expect(page.locator('.console-targets button')).toHaveCount(3);
  await page.locator('.terminal textarea').focus();
  for (const line of ['enable', 'conf t', 'hostname Branch-SW1']) {
    await page.keyboard.insertText(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.objective.pass')).toHaveCount(1);
  await page.getByRole('button', { name: 'Kiểm tra bài làm' }).click();
  await expect(page.locator('.complete')).toBeVisible();
  await page.locator('.work-back').click();
  await expect(page.locator('.learn-row').nth(1)).toContainText('✓');
  await page.locator('.learn-row').nth(1).click();
  await expect(page.locator('.objective.pass')).toHaveCount(1);
  await page.goto('./#/');
  await expect(page.locator('.device-node')).toHaveCount(18);
});
test('mobile navigation, path quiz and catalog fit a 375px screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./#/dashboard');
  const menu = page.getByRole('button', { name: 'Danh mục' });
  await menu.click();
  await expect(page.locator('#home-nav > a:not(.home-mobile-only)')).toHaveCount(5);
  const nav = await page.locator('#home-nav').boundingBox();
  const tools = await page.locator('.home-account').boundingBox();
  expect(nav!.y).toBeGreaterThanOrEqual(tools!.y + tools!.height - 1);
  await page.getByRole('link', { name: 'Lộ trình CCNA', exact: true }).first().click();
  await expect(page.locator('.learning-banner')).toContainText('83 bài lab');
  await page.locator('.stage-card').nth(1).click();
  await page.locator('.mark-review summary').first().click();
  await page.locator('.path-check .answer-choice').nth(1).click();
  await expect(page.locator('.path-check [role=status]')).toContainText('✓');
  await menu.click();
  await page.getByRole('link', { name: 'Kho Lab', exact: true }).click();
  await page.getByRole('tab', { name: /Theo lộ trình/ }).click();
  await expect(page.getByRole('tab', { name: /Theo lộ trình/ })).toContainText('83');
  await page.getByTestId('lab-search-input').fill('DHCP Server');
  await expect(page.locator('.lab-tile').filter({ hasText: 'DHCP Server' }).first()).toBeAttached();
  expect(await page.locator('.catalog-wrap').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.getByRole('button', { name: 'Xem sơ đồ' }).first().click();
  await expect(page.locator('dialog .pbq-diagram')).toBeVisible();
  await page.getByRole('button', { name: 'Mở bài →', exact: true }).click();
  await expect(page.locator('.lab-panel')).toBeVisible();
  await page.locator('.mobile-panes').getByText('CLI', { exact: true }).click();
  await expect(page.locator('.xterm')).toBeVisible();
});

test('the same header links reach the path and all labs without referrals, and language preserves CLI state', async ({ page }) => {
  await page.goto('./#/home');
  const menu = page.locator('#home-nav > a:not(.home-mobile-only)');
  const links = await menu.allTextContents();
  expect(links).toHaveLength(5);
  await menu.nth(0).click();
  await expect(page.getByTestId('ccna-path')).toBeVisible();
  await expect(page.locator('a[href*="switchlab.dev"]')).toHaveCount(0);
  await menu.nth(1).click();
  await expect(page.getByTestId('lab-track-all')).toContainText('157');
  await page.getByTestId('lab-search-input').fill('dev-cli-004');
  await expect(page.locator('.lab-tile')).toHaveCount(1);
  await page.locator('.lab-open').click();
  await expect(page.locator('.briefing li')).toHaveCount(3);
  await expect(page.locator('.briefing')).toContainText('EXEC đặc quyền');
  await expect(page.locator('body')).not.toContainText('SwitchLab');
  await page.locator('.terminal textarea').focus();
  for (const line of ['enable', 'conf t', 'vlan 10']) {
    await page.keyboard.insertText(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.objective.pass')).toHaveCount(1);
  await page.getByTestId('locale-toggle').click();
  await expect(page.locator('.briefing')).toContainText('privileged EXEC');
  await expect(page.locator('.briefing li')).toHaveCount(3);
  await expect(page.locator('.objective.pass')).toHaveCount(1);
  await page.getByTestId('locale-toggle').click();
  expect(await menu.allTextContents()).toEqual(links);
  await page.getByRole('button', { name: 'Thay đổi chiều rộng CLI' }).press('ArrowLeft');
  await page.waitForTimeout(300);
  const canvas = await page.locator('.canvas').boundingBox();
  expect((await page.locator('aside.console').boundingBox())!.x).toBeGreaterThan(canvas!.x);
  for (const node of await page.locator('.react-flow__node').all()) {
    const box = await node.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(canvas!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(canvas!.x + canvas!.width);
  }
});

test('the path is one cable: the plug of the stage pointed at goes into its port', async ({ page }) => {
  await page.goto('./#/courses');
  const card = page.locator('.stage-card');
  const plug = page.locator('.path-wires .plug');
  /** How far a plug is turned away from its port. */
  const angle = (i: number) => plug.nth(i).evaluate((e) => Number(/rotate\(([\d.]+)\)/.exec(e.getAttribute('transform')!)![1]));
  await expect(plug).toHaveCount(8);
  // Nothing pointed at: the stage to do next is connected.
  await expect(card.nth(0)).toHaveAttribute('data-plugged', 'true');
  await expect(page.locator('.stage-card[data-plugged=true]')).toHaveCount(1);
  await card.nth(3).hover();
  await expect(page.locator('.stage-card[data-plugged=true]')).toContainText('Định tuyến');
  await expect.poll(() => angle(3)).toBe(0);
  await expect.poll(() => angle(0)).toBe(15);
  await card.nth(5).focus();
  await expect.poll(() => angle(5)).toBe(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Bảo mật mạng');
  await page.goto('./#/courses');
  for (const [width, language] of [[320, 'VI'], [979, 'VI'], [980, 'VI'], [1920, 'VI'], [320, 'EN'], [980, 'EN']] as const) {
    await page.setViewportSize({ width, height: 900 });
    const toggle = page.getByTestId('locale-toggle');
    if (!(await toggle.innerText()).includes(language)) await toggle.click();
    await expect(toggle).toContainText(language);
    await expect(plug).toHaveCount(8);
    expect(await page.locator('.catalog-wrap').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    expect(await card.evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent)), `${width} ${language}`).toEqual([]);
  }
});

test('all eight conductors start at the jacket and reach their own plug from first paint', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    // Inspect the first DOM commit, before an ordinary effect can repair a blank SVG.
    const observer = new MutationObserver(() => {
      const diagram = document.querySelector('.path-wires');
      if (!diagram) return;
      observer.disconnect();
      diagram.setAttribute('data-initial-branches', String(diagram.querySelectorAll('.wire-edge[d] ~ .plug[transform]').length));
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto('./#/courses');
  const svg = page.locator('.path-wires');
  await expect(svg).toHaveAttribute('data-initial-branches', '8');
  for (const width of [1440, 1912, 2560, 3840, 390, 320, 980]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(svg).toHaveAttribute('width', width >= 980 ? '460' : '124');
    await page.locator('.stage-card').last().focus();
    const connected = await svg.locator('.wire-edge').evaluateAll(edges => edges.map(edge => {
      const path = edge as SVGPathElement;
      const length = path.getTotalLength();
      const end = path.getPointAtLength(length);
      const plug = edge.parentElement!.querySelector<SVGGElement>('.plug')!;
      const tail = new DOMPoint(-62, 0).matrixTransform(plug.transform.baseVal.consolidate()!.matrix);
      return path.getPointAtLength(0).y === 0 && length > 100 && Math.hypot(tail.x - end.x, tail.y - end.y) < 1;
    }));
    expect(connected).toEqual(Array(8).fill(true));
  }
});
