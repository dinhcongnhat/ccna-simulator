// Built Vite preview on 4174. Route only to the local in-memory test service.
import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const api = 'http://127.0.0.1:5196/api/v1';
const register = await fetch(api + '/auth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    email: randomUUID() + '@example.test',
    password: randomUUID() + 'A2!',
    displayName: 'Practice learner',
    acceptTerms: true,
  }),
});
expect(register.status).toBe(201);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (e) => {
    if (e.type() === 'error' && e.text().includes('Content Security Policy')) errors.push(e.text());
  });
  await page.addInitScript(
    ({ token, user }) => {
      localStorage.setItem('academy:authToken', token);
      localStorage.setItem('cnetlab:user', JSON.stringify(user));
    },
    await register.json(),
  );
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: api + path.pathname.slice(7) + path.search }) });
  });
  await page.goto('http://127.0.0.1:4174/#/questions');
  const get = (id) => page.getByTestId(id);
  await get('exam-question-bank').click();
  const parts = JSON.parse(
    await readFile(new URL('../apps/web/src/features/academy/practice-parts.json', import.meta.url)),
  );
  for (const mode of ['auto', 'manual']) {
    for (const p of parts) {
      const auto = mode === 'auto';
      const number = p.numbers.find((n) => p.manual.includes(n) !== auto);
      const q = JSON.parse(
        await readFile(new URL('../output/practice-data/' + p.part + '-' + number + '.json', import.meta.url)),
      );
      await get('paper-part').selectOption(String(p.part));
      await get('paper-mode').selectOption(mode);
      await get('practice-start').click();
      await expect(get('paper-practice')).toContainText('Phần ' + p.part + ' · Câu ' + number);
      await expect(get('paper-check')).toBeVisible();
      if (auto) {
        await expect(get('paper-check')).toBeDisabled();
        for (const key of q.key)
          await get('paper-option')
            .filter({ hasText: new RegExp('^' + key) })
            .first()
            .click();
      }
      await get('paper-check').click();
      await expect(get('session-map').locator('nav button').first()).toHaveAttribute(
        'data-state',
        auto ? 'true' : 'review',
      );
      const pictures = page.locator('.doc-scan img');
      await expect(pictures).toHaveCount(q.images.length + q.solution.length);
      await pictures.evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())));
      await get('session-map').getByText('Tổng kết phiên').click();
      await expect(get('paper-summary')).toContainText(auto ? '100%' : 'Chưa có điểm');
      await expect(get('paper-summary')).toContainText(auto ? '1 câu đã chấm' : '0 câu đã chấm');
      await page.locator('.doc-practice>.doc-tools button').first().click();
    }
  }
  expect(errors).toEqual([]);
  console.log(
    'All 7 parts, 14 question and solution checks, real API authentication, automatic and self-review summaries passed.',
  );
} finally {
  await browser.close();
}
