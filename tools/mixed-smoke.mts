// Run only against the isolated in-memory test stack (see docs/implementation/CCNA_V3.md).
import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
const api = 'http://127.0.0.1:45005';
const web = 'http://127.0.0.1:44173/';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  const r = await page.request.post(api + '/api/v1/auth/register', {
    data: { email: 'smoke-' + randomUUID() + '@test.local', password: randomUUID() + '1Z!', displayName: 'Local smoke', acceptTerms: true },
  });
  assert.equal(r.ok(), true, 'Register: ' + r.status());
  const { token } = await r.json();
  await page.addInitScript((t) => localStorage.setItem('academy:authToken', t), token);
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const response = await route.fetch({ url: api + u.pathname + u.search });
    if (!response.ok()) console.warn(response.status(), u.pathname);
    await route.fulfill({ response });
  });
  await page.goto(web + '#/exam');
  const first = page.locator('.form-list section').first();
  await first.getByRole('button', { name: 'Bắt đầu' }).click();
  await page.locator('.mixed-term .xterm').waitFor();
  assert.equal(await page.getByTestId('header-ai-tutor-btn').count(), 0);
  const send = async (lines: string[]) => {
    const saved = page.waitForResponse(
      (res) => res.request().method() === 'PUT' && res.url().endsWith('/lab') && res.request().postData()?.includes(lines.at(-1)!) === true,
    );
    await page.locator('.mixed-term textarea').focus();
    for (const line of lines) {
      await page.keyboard.insertText(line);
      await page.keyboard.press('Enter');
    }
    const response = await saved;
    assert.equal(response.status(), 200);
    return await response.json();
  };
  const start = await send(['conf t', 'vlan 30', 'name SALES']);
  assert.equal(start.answer.commands.length, 3);
  await page.reload();
  await page.locator('.mixed-term .xterm').waitFor();
  const end = await send(['int range g0/1 - 2', 'switchport mode access', 'switchport access vlan 30', 'end', 'write memory']);
  assert.equal(start.attempt.expiresAtUtc, end.attempt.expiresAtUtc);
  assert.equal(end.answer.commands.length, 8);
  console.log('CLI saved and resumed, same deadline');
  await page.getByRole('button', { name: /Tiếp theo/ }).click();
  await page.locator('.answer-choice').nth(1).click();
  const result = page.waitForResponse((res) => res.url().endsWith('/submit'));
  await page.getByRole('button', { name: 'Nộp bài' }).click();
  const submitted = await result;
  assert.equal(submitted.status(), 200);
  const { marks } = await submitted.json();
  assert.equal(marks[0].score, 1, JSON.stringify(marks[0].checks));
  assert.equal(marks[1].score, 1);
  await page.locator('.mark-review').first().waitFor();
  assert.equal(await page.locator('.mark-review').count(), 20);
  await page.reload();
  await page.locator('.mark-review').first().waitFor();
  console.log('CLI and MCQ correct, 20-item review reopened');
  await page.goto(web + '#/exam');
  await page.locator('.form-list section').last().getByRole('button', { name: 'Bắt đầu' }).click();
  await page.locator('.mixed-term .xterm').waitFor();
  assert.match(await page.locator('.attempt-bar').innerText(), /1\/100/);
  assert.equal(await page.locator('.attempt-actions select').count(), 0);
  await page.getByRole('button', { name: /Tiếp theo/ }).click();
  await page
    .getByText(/2\/100/)
    .first()
    .waitFor();
  await page.reload();
  await page
    .getByText(/2\/100/)
    .first()
    .waitFor();
  assert.deepEqual(errors, []);
  // Complete the same isolated attempt over HTTP, including a matching response.
  const uri = api + '/api/v1/exams/attempts/' + page.url().split('/').at(-1);
  const call = async (method: string, path: string, data?: unknown) => {
    for (let i = 0; i < 16; i++) {
      const res = await page.request.fetch(uri + path, { method, headers: { Authorization: 'Bearer ' + token }, data });
      if (res.status() === 429) {
        await page.waitForTimeout(5000);
        continue;
      }
      assert.equal(res.status(), 200, path + ' ' + res.status());
      return await res.json();
    }
    throw Error('Test API busy');
  };
  let state = await call('GET', '');
  assert.equal(state.current, 1);
  let matching = '';
  while (state.current < 99) {
    assert.equal(state.item.answers, undefined);
    assert.equal(state.item.explanation, undefined);
    if (!matching && state.item.rows.length) {
      matching = state.item.id;
      assert.ok(state.item.choicesVi.length);
      state = await call('PUT', '/answers', { questionId: matching, revision: state.revision, selectedIds: ['a'] });
    }
    const prev = state.current;
    state = await call('POST', '/next', { questionId: state.item.id, revision: state.revision, target: prev + 1 });
    assert.equal(state.current, prev + 1);
  }
  const final = await call('POST', '/submit');
  assert.equal(final.marks.length, 100);
  const row = final.marks.find((m: { item: { id: string } }) => m.item.id === matching);
  assert.equal(row.score, row.answers[0] === 'a' ? 1 / row.answers.length : 0);
  assert.deepEqual(final, await call('POST', '/submit'));
  console.log('100 locked items advanced and submitted, matching partial score checked and retry idempotent');
  console.log('100-item guest form on signed-in account, forward-only navigation survives reload');
} finally {
  await browser.close();
}
