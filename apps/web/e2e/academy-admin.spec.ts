import { expect, test, type Page } from '@playwright/test';

const ADMIN = { id: 'admin-1', email: 'admin@network-academy.local', displayName: 'Admin', role: 'admin' };
const LAB = {
  id: 'adm-new-1', title: 'Lab do admin tạo', domain: '2.0', blueprint: ['2.0'], difficulty: 1, kind: 'guided', summary: 'Tóm tắt', briefing: 'Đề bài',
  topology: { devices: [{ hostname: 'SW1', kind: 'switch', at: [0, 0] }, { hostname: 'PC1', kind: 'pc', at: [0, 150], ip: '10.0.0.2/24' }], links: [['PC1 Eth0', 'SW1 Gi0/1']] },
  objectives: [{ text: 'Tên SW1', check: { type: 'hostname', device: 'SW1', name: 'SW1' } }], solution: {},
};
const content = (more: object = {}) => ({ labs: [LAB], hidden: {}, titles: {}, documents: [], questions: [], analytics: '', ...more });

async function signedIn(page: Page, user: object | null = ADMIN) {
  if (user) await page.addInitScript((u) => {
    localStorage.setItem('academy:authToken', 't');
    localStorage.setItem('cnetlab:user', JSON.stringify(u));
  }, user);
  await page.route('**/api/v1/auth/me', (r) => r.fulfill({ json: user }));
  await page.route(/api\/v1\/(exams\/history|me\/progress|exams\/papers|exams\/templates)/, (r) => r.fulfill({ json: [] }));
}

test('content of the admin page reaches a visitor', async ({ page }) => {
  const question = { externalId: 'adm-q-1', type: 'single-choice', language: 'vi', domainTag: '1.0', difficulty: 'beginner', stem: 'Câu hỏi admin thêm?', cliExhibit: null, choices: [{ id: 'a', text: 'Một' }, { id: 'b', text: 'Hai' }], correctChoiceIds: ['b'], explanation: 'Vì hai.', rightsStatus: 'x' };
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content({
    hidden: { lab: ['router-basics'], book: ['ONL-1-01.pdf'] }, titles: { 'ONL-1-02.pdf': { vi: 'Chương đổi tên', en: '' } },
    documents: [{ file: 'doc-1.pdf', vi: 'Tài liệu thêm', en: '', term: 1, pages: 7 }], questions: [question],
  }) }));
  await signedIn(page, null);
  // Opened by its address, before the content has arrived.
  await page.goto('./#/labs/adm-new-1');
  await expect(page.locator('.lab-panel')).toContainText('Lab do admin tạo');
  await page.goto('./#/labs/router-basics');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await page.getByTestId('lab-search-input').fill('admin tạo');
  await expect(page.locator('.lab-tile')).toHaveCount(1);
  await page.goto('./#/textbooks/term-1');
  await expect(page.locator('.book-node').first()).toContainText('Chương đổi tên');
  await expect(page.locator('.book-node').last()).toContainText('Tài liệu thêm');
  await expect(page.locator('.book-node', { hasText: 'Mạng máy tính quanh ta' })).toHaveCount(0);
  await page.goto('./#/questions');
  await page.getByTestId('site-questions').getByRole('button').click();
  await expect(page.getByText('Câu hỏi admin thêm?').first()).toBeVisible();
  await expect(page.getByTestId('qbank-session-counter')).toContainText('/ 1');
});

test('Google Analytics runs only after consent and never sees a private address', async ({ page }) => {
  const google: string[] = [];
  await page.route(/googletagmanager\.com|google-analytics\.com/, (r) => { google.push(r.request().url()); return r.fulfill({ contentType: 'text/javascript', body: '' }); });
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content({ analytics: 'G-TEST12345' }) }));
  await signedIn(page, null);
  await page.goto('./');
  await expect(page.getByTestId('consent')).toBeVisible();
  expect(google).toEqual([]);
  await page.getByTestId('consent').getByRole('button', { name: 'Đồng ý' }).click();
  await expect(page.getByTestId('consent')).toHaveCount(0);
  await expect.poll(() => google.length).toBe(1);
  await page.evaluate(() => { location.hash = '#/labs'; });
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/reset-password?token=secret-token'; });
  const sent = await page.evaluate(() => JSON.stringify((window as unknown as { dataLayer: ArrayLike<unknown>[] }).dataLayer.map((a) => Array.from(a))));
  expect(sent).toContain('https://onenetlab.com/labs');
  expect(sent).not.toContain('secret');
  expect(sent).not.toContain('#');

  // Taken back on the privacy page.
  await page.goto('./#/privacy');
  await page.getByTestId('consent-choice').getByRole('button', { name: 'Không' }).click();
  await page.waitForLoadState();
  await expect(page.getByTestId('consent-choice').getByRole('button', { name: 'Không' })).toHaveAttribute('aria-pressed', 'true');
  expect(google).toHaveLength(1);
});

test('visits are counted by name, once per view', async ({ page }) => {
  const visits: { view: string; visitor: string; phone: boolean }[] = [];
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  await page.route('**/api/v1/visits', (r) => { visits.push(r.request().postDataJSON()); return r.fulfill({ status: 204 }); });
  await signedIn(page, null);
  await page.goto('./#/labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  for (const hash of ['#/reset-password?token=secret', '#/admin', '#/textbooks']) await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.getByTestId('textbooks')).toBeVisible();
  await expect.poll(() => visits.map((v) => v.view)).toEqual(['labs', 'textbooks']);
  expect(new Set(visits.map((v) => v.visitor)).size).toBe(1);
});

test('the admin sets the limits of Nori and reads the traffic', async ({ page }) => {
  const values: Record<string, string> = { ACADEMY_AI_ENABLED: 'true', ACADEMY_AI_MODEL: 'a/b', ACADEMY_AI_REASONING: 'low', ACADEMY_AI_MAX_TOKENS: '3000', ACADEMY_AI_TEMPERATURE: '0.2', ACADEMY_AI_DAILY_LIMIT: '10', ACADEMY_AI_DAILY_PER_IP: '400', ACADEMY_AI_DAILY_TOTAL: '1000', ACADEMY_AI_PER_MINUTE: '6', ACADEMY_AI_ROUNDS: '3', ACADEMY_ALLOW_REGISTRATION: 'true', GA4_MEASUREMENT_ID: '', GA4_PROPERTY_ID: '', GSC_SITE: '', GSC_VERIFICATION_FILE: '' };
  const env = { ...values };
  await signedIn(page);
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content() }));
  await page.route('**/api/v1/admin/**', (r) => {
    const url = r.request().url();
    if (url.includes('/settings')) {
      if (r.request().method() === 'PUT') for (const [k, v] of Object.entries(r.request().postDataJSON() as Record<string, string | null>)) values[k] = v ?? env[k]!;
      return r.fulfill({ json: { values, aiKey: true, serviceAccount: null } });
    }
    if (url.includes('/traffic')) {
      const day = (i: number) => ({ day: `2026-12-${20 + i}`, visitors: i, views: i * 10, requests: i * 100, refused: 0, limited: 0, failed: 0, questions: i, ownKey: 0, inputTokens: i * 1000, outputTokens: i * 100 });
      return r.fulfill({ json: { activeNow: 2, totals: { visitors: 21, views: 210, requests: 2100, bytes: 5e9 }, days: [0, 1, 2, 3, 4, 5, 6].map(day), views: [{ key: 'labs', count: 90 }], from: [], devices: [{ key: 'phone', count: 3 }], languages: [], requests: [{ key: 'ok', count: 9 }], nori: [] } });
    }
    if (url.includes('/google/')) return r.fulfill({ json: { error: 'NOT_CONFIGURED', tables: {} } });
    return r.fulfill({ json: { total: 0, items: [] } });
  });
  await page.goto('./#/admin/nori');
  const form = page.getByTestId('nori-settings');
  await form.getByLabel('Token đầu ra tối đa').fill('1200');
  await form.getByLabel('Lượt mỗi người mỗi ngày').fill('25');
  await form.getByRole('button', { name: 'Lưu' }).click();
  await expect(form.getByRole('status')).toContainText('Đã lưu');
  expect(values).toMatchObject({ ACADEMY_AI_MAX_TOKENS: '1200', ACADEMY_AI_DAILY_LIMIT: '25', ACADEMY_AI_ENABLED: 'true' });
  await form.getByLabel('Lượt mỗi người mỗi ngày').fill('30');
  page.once('dialog', (d) => d.accept());
  await form.getByRole('button', { name: 'Về giá trị .env' }).click();
  await expect(form.getByLabel('Lượt mỗi người mỗi ngày')).toHaveValue('10');

  await page.getByTestId('admin-nav-traffic').click();
  const chart = page.locator('.day-bars');
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.day-tip')).toContainText('6 26/12/2026');
  await page.getByRole('button', { name: 'Lượt xem trang' }).click();
  await page.locator('.day-chart').getByRole('button', { name: 'Bảng' }).click();
  await expect(page.locator('.day-table tbody tr').first()).toContainText('60');
  await page.getByTestId('traffic-analytics').click();
  await expect(page.getByTestId('google-missing')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('admin-module-traffic')).toBeVisible();
});

test('labs an older release kept in the browser move to the server', async ({ page }) => {
  const old = (id: string) => ({ id, scope: 'admin', ownerEmail: ADMIN.email, createdAt: '2026-12-01', updatedAt: '2026-12-01', published: true, definition: { ...LAB, id, title: 'Lab cũ ' + id } });
  await signedIn(page);
  await page.addInitScript((labs) => {
    if (localStorage.getItem('test:seeded')) return;
    localStorage.setItem('test:seeded', '1');
    localStorage.setItem('cnetlab:custom-labs:v1', JSON.stringify(labs));
    localStorage.setItem('cnetlab:hidden-labs:v1', '["router-basics"]');
  }, [old('adm-lab-1'), old('adm-lab-2')]);
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content() }));
  const put: string[] = [];
  let refuse = true;
  await page.route('**/api/v1/admin/**', (r) => {
    if (r.request().method() !== 'PUT') return r.fulfill({ json: [] });
    const path = new URL(r.request().url()).pathname.split('/admin/')[1]!;
    if (refuse && path.endsWith('lab-2')) return r.fulfill({ status: 400, json: { message: 'Không hợp lệ' } });
    put.push(path);
    return r.fulfill({ json: { id: path.split('/').pop(), revision: 1 } });
  });
  await page.goto('./#/admin/labs');
  const line = page.getByTestId('lab-leftovers');
  await expect(line).toContainText('2 lab và 1 bài đang ẩn');
  await line.getByRole('button').click();
  // Nothing is lost when the server refuses one.
  await expect(line).toContainText('1 lab và 0 bài');
  await expect(page.getByRole('alert')).toContainText('Không hợp lệ');
  refuse = false;
  await line.getByRole('button').click();
  await expect(line).toHaveCount(0);
  expect(put).toEqual(['labs/adm-lab-1', 'content/lab/router-basics', 'labs/adm-lab-2']);
});
