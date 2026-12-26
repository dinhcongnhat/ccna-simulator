import { expect, test } from '@playwright/test';

// Exercise the real PDF worker using local test pages, without shipping course material.
function sampleBook() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 4 /Kids [4 0 R 6 0 R 8 0 R 10 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let n = 1; n <= 4; n++) {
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

test('page previews do not advance the reading position and both layouts use the same progress', async ({ page }) => {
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
  await page.route('**/api/v1/textbooks/ITN_Module_1.pdf', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: sampleBook() }),
  );
  await page.goto('./#/textbooks/ITN_Module_1.pdf');
  const reader = page.locator('dialog.doc-reader');
  const selector = reader.locator('select');
  await expect(reader.locator('.flip-surface')).toBeVisible({ timeout: 15000 });
  await expect.poll(() => writes.at(-1)).toBe(1);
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
