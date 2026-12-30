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
  await page.getByTestId('practice-start').click();
  await expect(page.getByText('Câu hỏi admin thêm?').first()).toBeVisible();
  await expect(page.getByTestId('qbank-session-counter')).toContainText('/ 1');
});

const googleQueue = (page: Page) => page.evaluate(() =>
  (window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer?.map(a => Array.from(a)) ?? []);

test('Google Analytics counts the first view without a prompt or cookie permission and omits private addresses', async ({ page }) => {
  const google: string[] = [];
  await page.route(/googletagmanager\.com|google-analytics\.com/, (r) => { google.push(r.request().url()); return r.fulfill({ contentType: 'text/javascript', body: '' }); });
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content({ analytics: 'G-TEST12345' }) }));
  await signedIn(page, null);
  await page.goto('./');
  await expect.poll(() => google.length).toBe(1);
  await expect(page.getByTestId('consent')).toHaveCount(0);
  await expect(page.getByText('Cho phép Google Analytics đếm lượt xem trang?')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('onl:analytics'))).toBeNull();
  const queue = await googleQueue(page);
  expect(queue[0]).toEqual(['consent', 'default', {
    analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  }]);
  expect(queue.filter(entry => entry[1] === 'page_view')).toHaveLength(1);
  await page.evaluate(() => { location.hash = '#/labs'; });
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/reset-password?token=secret-token'; });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'ga-disable-G-TEST12345'))).toBe(true);
  const sent = JSON.stringify(await googleQueue(page));
  expect(sent).toContain('https://onenetlab.com/labs');
  expect(sent).not.toContain('secret');
  expect(sent).not.toContain('#');

  // Taken back on the privacy page.
  await page.goto('./#/privacy');
  const options = page.getByTestId('consent-choice');
  await expect(options.getByRole('button', { name: /mặc định/ })).toHaveAttribute('aria-pressed', 'true');
  await options.getByRole('button', { name: 'Bật kèm cookie' }).click();
  expect(await googleQueue(page)).toContainEqual(['consent', 'update', { analytics_storage: 'granted' }]);
  await page.evaluate(() => { document.cookie = '_ga=test; path=/'; });
  await options.getByRole('button', { name: 'Tắt' }).click();
  expect(await page.evaluate(() => document.cookie)).not.toContain('_ga=');
  const before = await googleQueue(page);
  await page.goto('./#/courses');
  await expect(page.getByTestId('ccna-path')).toBeVisible();
  expect(await googleQueue(page)).toEqual(before);
  await page.goto('./#/privacy');
  await page.reload();
  await expect(options.getByRole('button', { name: 'Tắt' })).toHaveAttribute('aria-pressed', 'true');
  expect(await googleQueue(page)).toEqual([]);
  expect(google).toHaveLength(1);
});

test('saved Google Analytics preferences survive the new default, including a previous refusal', async ({ page }) => {
  await signedIn(page, null);
  await page.route('**/api/v1/content', r => r.fulfill({ json: content({ analytics: 'G-TEST12345' }) }));
  await page.route(/googletagmanager\.com|google-analytics\.com/, r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.addInitScript(() => {
    if (!localStorage.getItem('onl:analytics')) localStorage.setItem('onl:analytics', 'no');
  });
  await page.goto('./#/privacy');
  const options = page.getByTestId('consent-choice');
  await expect(options.getByRole('button', { name: 'Tắt' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);
  await options.getByRole('button', { name: 'Bật kèm cookie' }).click();
  await page.reload();
  await expect(options.getByRole('button', { name: 'Bật kèm cookie' })).toHaveAttribute('aria-pressed', 'true');
  expect((await googleQueue(page))[0]).toEqual(['consent', 'default', expect.objectContaining({ analytics_storage: 'granted' })]);
  await options.getByRole('button', { name: /mặc định/ }).click();
  expect(await googleQueue(page)).toContainEqual(['consent', 'update', { analytics_storage: 'denied' }]);
});

test('configured tag waits for a countable page, including when content loads after a private route', async ({ page }) => {
  await signedIn(page, null);
  await page.route('**/api/v1/content', r => r.fulfill({ json: content({ analytics: 'G-TEST12345' }) }));
  await page.route(/googletagmanager\.com|google-analytics\.com/, r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  const loaded = page.waitForResponse('**/api/v1/content');
  await page.goto('./#/reset-password?token=secret-token');
  await loaded;
  await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);
  await page.goto('./#/labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  const queue = await googleQueue(page);
  expect(queue.filter(entry => entry[1] === 'page_view')).toHaveLength(1);
  expect(JSON.stringify(queue)).not.toContain('secret-token');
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
      const day = (i: number) => ({ day: `2026-12-${20 + i}`, visitors: i, views: i * 10, requests: i * 100, refused: 0, limited: 0, failed: 0, provider: i, questions: i, ownKey: 0, inputTokens: i * 1000, outputTokens: i * 100 });
      return r.fulfill({ json: { activeNow: 2, totals: { visitors: 21, views: 210, requests: 2100, bytes: 5e9 }, days: [0, 1, 2, 3, 4, 5, 6].map(day), views: [{ key: 'labs', count: 90 }], from: [], devices: [{ key: 'phone', count: 3 }], languages: [], requests: [{ key: 'ok', count: 9 }], nori: [], providers: [{ key: 'gemini PROVIDER_BUSY', count: 8 }] } });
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
  // Faults of the providers of learners stand apart from those of the server.
  await expect(page.getByRole('button', { name: 'Lỗi máy chủ (5xx)' })).toHaveText('0');
  await expect(page.getByRole('button', { name: 'Lỗi nhà cung cấp AI' })).toHaveText('21');
  await expect(page.locator('.ranking').filter({ hasText: 'Lỗi nhà cung cấp AI' })).toContainText('Gemini: đang bận');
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

test('admin sees exact Google events, filters linked users and can distinguish a password login', async ({ page }) => {
  await signedIn(page);
  const actorEmail = 'linked@example.test';
  const createdAtUtc = '2026-12-25T10:30:00Z';
  const calls: string[] = [];
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content() }));
  await page.route('**/api/v1/admin/**', (r) => {
    const url = new URL(r.request().url());
    const name = url.pathname.split('/').at(-1);
    calls.push(url.pathname + url.search);
    if (name === 'analytics') return r.fulfill({ json: { googleSignIns: 3, passwordSignIns: 2, totalUsers: 1, newUsers: 1 } });
    if (name === 'traffic') return r.fulfill({ json: { days: [1, 4].map((visitors, i) => ({ day: '2026-12-2' + i, visitors })) } });
    if (name === 'audit') return r.fulfill({ json: { total: 1, items: [{ id: 'a', actorEmail, action: 'AUTH_LOGIN_GOOGLE', createdAtUtc }] } });
    if (name === 'users') return r.fulfill({ json: {
      total: 1, summary: { total: 1, recent: 1, linked: 1, locked: 0 },
      items: [{ ...ADMIN, email: actorEmail, google: true, isActive: true, lastSignIn: 'AUTH_LOGIN', lastLoginAtUtc: createdAtUtc }],
    } });
    return r.fulfill({ json: { items: [], total: 0 } });
  });
  await page.goto('./#/admin');
  await expect(page.locator('.admin-auth-chart .metric-ring strong')).toHaveText('5');
  await expect(page.locator('.admin-feed')).toContainText(actorEmail);
  expect(calls).toContain('/api/v1/admin/audit?action=AUTH_LOGIN_GOOGLE');
  await expect(page.locator('.day-bars svg')).toBeVisible();
  await page.getByRole('button', { name: 'Biểu đồ cột' }).click();
  await expect(page.locator('.day-bars > span')).toHaveCount(2);
  await page.getByRole('link', { name: 'Xem nhật ký' }).click();
  await expect(page.getByRole('combobox', { name: 'Thao tác' })).toHaveValue('AUTH_LOGIN_GOOGLE');
  await expect.poll(() => calls.some((c) => c.includes('/audit?page=1&q=&action=AUTH_LOGIN_GOOGLE'))).toBe(true);
  await page.getByTestId('admin-nav-users').click();
  await page.getByLabel('Liên kết Google').selectOption('true');
  await expect.poll(() => calls.some((c) => c.includes('&google=true'))).toBe(true);
  const row = page.locator('tbody tr').filter({ hasText: actorEmail });
  await expect(row).toContainText('Liên kết Google');
  await expect(row).toContainText('Mật khẩu');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByRole('button', { name: 'Sửa' })).toBeVisible();
  expect(await page.locator('.catalog-wrap').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByTestId('admin-nav-learner-labs').click();
  await expect(page.locator('.admin-empty')).toContainText('Chưa có lab học viên');
});

test('only the profile progress tab exposes synced charts through the avatar', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/v1/content', (r) => r.fulfill({ json: content() }));
  await page.route('**/api/v1/my-labs', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/v1/me/progress', (r) => r.fulfill({ json: [
    { kind: 'book', resource: 'ONL-1-01.pdf', completed: true, updatedAtUtc: '2026-12-21', position: 9, furthest: 9 },
    { kind: 'question', resource: 'q1', completed: false, updatedAtUtc: '2026-12-22' },
    { kind: 'question', resource: 'q2', completed: true, updatedAtUtc: '2026-12-23' },
  ] }));
  const requests: string[] = [];
  await page.route('**/api/v1/exams/history', (r) => {
    requests.push(page.url());
    return r.fulfill({ json: [
      { id: 'exam-1', status: 'submitted', startedAtUtc: '2026-12-24', scaledScore: 746 },
      { id: 'exam-2', status: 'in_progress', startedAtUtc: '2026-12-25', scaledScore: 0 },
    ] });
  });
  await page.goto('./#/dashboard');
  await expect(page.getByTestId('study-next')).toBeVisible();
  await expect(page.getByTestId('study-chart')).toHaveCount(0);
  await expect(page.getByTestId('study-facts')).toHaveCount(0);
  await page.getByTestId('header-login-btn').click();
  await page.getByRole('menuitem', { name: 'Tiến độ học tập' }).click();
  for (const width of [1366, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page).toHaveURL(/#\/account\/progress$/);
    const chart = page.getByTestId('study-chart');
    await expect(chart.locator('.progress-summary a[href="#/questions"]')).toContainText('50%');
    await expect(chart.locator('.progress-summary a[href="#/textbooks"]')).toContainText('1 / 56');
    await expect(chart.locator('.exam-trend li')).toHaveCount(1);
    await expect(chart.locator('.exam-trend li')).toContainText('746');
    expect(await chart.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.locator('.account-tabs a[href="#/account"]').click();
  await expect(page.getByTestId('study-chart')).toHaveCount(0);
  await expect(page.locator('.account-form').first()).toBeVisible();
  await page.locator('.account-tabs a[href="#/account/progress"]').click();
  await expect(page.getByTestId('study-chart')).toBeVisible();
  expect(requests).toHaveLength(2);
  await page.getByTestId('locale-toggle').click();
  await expect(page.getByTestId('study-chart')).toContainText('Learning progress');
});
