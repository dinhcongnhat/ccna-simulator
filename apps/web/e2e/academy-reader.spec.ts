import { expect, test, type Page } from '@playwright/test';

// Exercise the real PDF worker using local test pages, without shipping course material.
function sampleBook(pages = 4) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${2 * i + 4} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let n = 1; n <= pages; n++) {
    const stream = 'BT /F 24 Tf 60 90 Td (Page ' + n + ') Tj ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 180] /Resources << /Font << /F 3 0 R >> >> /Contents ' +
        (2 * n + 3) +
        ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    );
  }
  let pdf = '%PDF-1.4\n';
  const count = objects.length + 1;
  let table = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
  objects.forEach((obj, i) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  });
  return pdf + table + 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF';
}

async function openReader(page: Page, pages?: number) {
  const writes: number[] = [];
  await page.addInitScript(() => localStorage.setItem('academy:authToken', 'local-reader-test'));
  await page.route('**/api/v1/exams/history', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 'reader', displayName: 'Reader', email: 'reader@example.test', role: 'learner' } }),
  );
  await page.route('**/api/v1/me/progress', (route) => {
    const item = route.request().method() === 'PUT' ? route.request().postDataJSON() : undefined;
    if (item) writes.push(item.position);
    return route.fulfill({ json: item ?? [] });
  });
  await page.route('**/api/v1/textbooks/ONL-1-01.pdf', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: sampleBook(pages) }),
  );
  await page.goto('./#/textbooks/ONL-1-01.pdf');
  const reader = page.locator('dialog.doc-reader');
  const selector = reader.locator('select');
  await expect(reader.locator('.flip-surface')).toBeVisible({ timeout: 15000 });
  await expect.poll(() => writes.at(-1)).toBe(1);
  return { reader, selector, writes };
}

test('page previews do not advance the reading position and both layouts use the same progress', async ({ page }) => {
  const { reader, selector, writes } = await openReader(page);
  const box = (await reader.locator('.flip-surface').boundingBox())!;
  const x = box.x + box.width - 8,
    y = box.y + box.height - 8;
  await page.mouse.move(x, y);
  await expect(reader.locator('.flip-back')).toBeVisible();
  await expect(selector).toHaveValue('1');
  expect(writes).toEqual([1]);
  await page.mouse.down();
  await page.mouse.move(x - 240, y - 80, { steps: 4 });
  await page.mouse.up();
  await expect(selector).toHaveValue('2');
  await expect.poll(() => writes.at(-1)).toBe(2);
  await reader.getByRole('button', { name: 'Dấu trang', exact: true }).click();
  await reader.locator('.pin-action').click();
  await expect(reader.locator('.reader-hits button')).toHaveCount(1);
  await reader.getByRole('button', { name: 'Tìm', exact: true }).click();
  await reader.locator('input[type=search]').fill('Page 3');
  await reader.locator('mark').click();
  await expect(selector).toHaveValue('3');
  await reader.locator('.panel-heading button').click();
  await reader.locator('.read-layout button').last().click();
  await expect(reader.locator('.scroll-pages canvas[data-ready=true]')).toHaveCount(4);
  await expect.poll(() => writes.at(-1)).toBe(4);
  await reader.locator('.read-layout button').first().click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('ArrowLeft');
  await expect(selector).toHaveValue('2');
  await page.setViewportSize({ width: 320, height: 640 });
  for (const bar of ['.read-foot', '.read-bar']) {
    expect(await reader.locator(bar).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);
});

test('fit uses the available width and enlarges either page without losing the spread', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { reader, selector } = await openReader(page);
  const visible = reader.locator('.flip-leaf[aria-hidden=false] canvas');
  const width = () => visible.first().evaluate((el) => el.clientWidth);
  const fits = () =>
    reader.locator('.flip-viewport').evaluate((el) => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight);
  await expect.poll(width).toBeGreaterThan(1060);
  await reader.locator('.read-actions button').last().click();
  await reader.getByRole('button', { name: 'Hai trang', exact: true }).click();
  await reader.locator('.panel-heading button').click();
  await expect(visible).toHaveCount(2);
  await expect.poll(width).toBeGreaterThan(630);
  await expect.poll(fits).toBe(true);
  await visible.last().dblclick();
  await expect(selector).toHaveValue('2');
  await expect(visible).toHaveCount(1);
  await expect.poll(width).toBeGreaterThan(1160);
  await expect.poll(fits).toBe(true);
  await page.keyboard.press('Escape');
  await expect(visible).toHaveCount(2);
  await expect(selector).toHaveValue('2');
  await page.setViewportSize({ width: 390, height: 844 });
  await reader.locator('.read-enlarge').click();
  await expect.poll(width).toBeGreaterThan(380);
  await expect.poll(fits).toBe(true);
  await reader.locator('.read-restore').click();
  await expect(visible).toHaveCount(2);
  await expect.poll(fits).toBe(true);
});

test('the console beside the page runs the lab of that page and checks the work', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const { reader, selector } = await openReader(page, 42);
  const done: string[] = [];
  page.on('request', (r) => {
    const item = r.method() === 'PUT' && r.url().endsWith('/me/progress') ? r.postDataJSON() : undefined;
    if (item?.kind === 'lab' && item.completed) done.push(item.resource);
  });
  await selector.selectOption('36');
  await reader.locator('.read-lab').click();
  const lab = reader.getByTestId('book-lab');
  await expect(lab).toHaveAttribute('data-lab', '1-01-a');
  await lab.locator('.lab-check').click();
  await expect(lab.locator('.lab-info li[data-status=fail]').first()).toBeVisible();
  await lab.locator('.lab-devices').getByRole('button', { name: 'PC2', exact: true }).click();
  await lab.locator('.xterm-screen').click();
  await page.keyboard.type('ipconfig 192.168.10.12 255.255.255.0');
  await page.keyboard.press('Enter');
  await lab.locator('.lab-check').click();
  await expect(lab.locator('.lab-done')).toBeVisible();
  await expect.poll(() => done).toEqual(['1-01-a']);
  expect(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await reader.locator('.read-lab').click();
  await expect(lab).toHaveCount(0);
});

test('the reader opens the English book, its English lab and the place kept in Vietnamese', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const writes: { kind: string; resource: string; position: number }[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('academy:authToken', 'local-reader-test');
    localStorage.setItem('academy:locale', 'en');
  });
  await page.route('**/api/v1/exams/history', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 'reader', displayName: 'Reader', email: 'reader@example.test', role: 'learner' } }),
  );
  await page.route('**/api/v1/me/progress', (route) => {
    const item = route.request().method() === 'PUT' ? route.request().postDataJSON() : undefined;
    if (item) writes.push(item);
    const kept = { kind: 'book', resource: 'ONL-1-01.pdf', position: 36, furthest: 36, completed: false, updatedAtUtc: '2026-12-27T00:00:00Z' };
    return route.fulfill({ json: item ?? [kept] });
  });
  const files: string[] = [];
  await page.route('**/api/v1/textbooks/*', (route) => {
    files.push(route.request().url().split('/').at(-1)!);
    return route.fulfill({ contentType: 'application/pdf', body: sampleBook(50) });
  });
  await page.goto('./#/textbooks/ONL-1-01.pdf');
  const reader = page.locator('dialog.doc-reader');
  await expect(reader.locator('.flip-surface')).toBeVisible({ timeout: 15000 });
  await expect(reader.locator('.read-title strong')).toHaveText('Chapter 1. Networks around us');
  expect(new Set(files)).toEqual(new Set(['ONL-1-01-en.pdf']));
  // Page 36 of 49 in Vietnamese is page 37 of 50 in English.
  await expect(reader.locator('select')).toHaveValue('37');
  await expect.poll(() => writes.at(-1)).toMatchObject({ kind: 'book', resource: 'ONL-1-01-en.pdf', position: 37 });
  await reader.locator('.read-lab').click();
  const lab = reader.getByTestId('book-lab');
  await expect(lab).toHaveAttribute('data-lab', '1-01-a');
  await expect(lab).not.toContainText(/[ạảấầẩậắằặẹẻẽếềểệỉịọỏốồổộớờởợụủứừửựỳỵỷỹđ]/i);
});
