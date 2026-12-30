import { expect, test, type Page } from '@playwright/test';

const person = (role: string) => ({ id: role + '-1', email: role + '@example.com', displayName: role, role });
async function server(page: Page, role: string) {
  await page.route('**/api/v1/**', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/v1/auth/providers', (r) => r.fulfill({ json: { google: false, registration: true, password: true, passwordReset: false } }));
  await page.route('**/api/v1/auth/login', (r) => r.fulfill({ json: { token: 't', user: person(role) } }));
  await page.route('**/api/v1/auth/me', (r) => r.fulfill({ json: person(role) }));
}
async function signIn(page: Page) {
  await page.getByTestId('login-email-input').fill('someone@example.com');
  await page.getByTestId('login-password-input').fill('Password123!');
  await page.getByTestId('auth-submit').click();
}

/** Every text the loading screen had, in order. */
const record = (page: Page) => page.addInitScript(() => {
  const seen: string[] = [];
  Reflect.set(window, 'seen', seen);
  new MutationObserver(() => {
    const text = [...document.querySelectorAll('.page-loading')].map((e) => e.textContent).join('|');
    if (text && seen.at(-1) !== text) seen.push(text);
  }).observe(document, { childList: true, subtree: true, characterData: true });
});
const seen = (page: Page) => page.evaluate(() => Reflect.get(window, 'seen') as string[]);

test('the percentage follows the files of a lab as they arrive', async ({ page }) => {
  await record(page);
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/assets\/simulation-.*\.js/, async (r) => { await held; await r.continue(); });
  await page.goto('./#/labs/router-basics', { waitUntil: 'commit' });
  const screen = page.getByTestId('page-loading');
  await expect(screen).toContainText('Đang mở lab…');
  // Everything but the simulator is there, and the bar waits for it.
  await page.waitForLoadState('domcontentloaded');
  let waiting = 0;
  await expect.poll(async () => {
    const before = waiting;
    waiting = Number(await screen.locator('progress').getAttribute('value'));
    return waiting > 20 && waiting === before;
  }, { intervals: [700] }).toBe(true);
  expect(waiting).toBeLessThan(90);
  release();
  await expect(page.locator('.lab-panel')).toBeVisible();
  await expect(screen).toHaveCount(0);
  const numbers = (await seen(page)).flatMap((t) => /lab…(\d+)%/.exec(t)?.[1] ?? []).map(Number);
  expect(numbers.length).toBeGreaterThan(3);
  expect(Math.max(...numbers)).toBeLessThan(100);
  // Building the lab after its files does not send the number back.
  expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
});

test('opening a lab from the list shows its steps, then the lab', async ({ page }) => {
  await record(page);
  await page.goto('./#/labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await page.evaluate(() => { (Reflect.get(window, 'seen') as string[]).length = 0; location.hash = '#/labs/vlans-basic'; });
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  await expect(page.getByTestId('page-loading')).toHaveCount(0);
  expect(await seen(page)).toEqual(['Đang mở lab…33%', 'Đang mở lab…67%']);
});

test('a page of the app says that it is loading, in the language of the visitor', async ({ page }) => {
  await page.goto('./en/labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/assets\/PbqView-.*\.js/, async (r) => { await held; await r.continue(); });
  await page.evaluate(() => { location.hash = '#/pbq'; });
  await expect(page.getByTestId('page-loading')).toContainText(/Loading…\d+%/);
  release();
  await expect(page.getByTestId('page-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('the lab list does not bring the 3D library', async ({ page }) => {
  const files: string[] = [];
  page.on('request', (r) => files.push(r.url()));
  await page.goto('./labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const url of files.filter((f) => /assets\/.*\.js$/.test(f))) expect(await (await page.request.get(url)).text(), url).not.toContain('WebGLRenderer');
});

test('an administrator is sent to the admin page from the one sign-in page', async ({ page }) => {
  await server(page, 'admin');
  await page.goto('./#/login?next=%23%2Flabs');
  await signIn(page);
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByTestId('admin-view')).toBeVisible();
  // A section that was asked for is kept.
  await page.locator('.admin-sidebar').getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page).toHaveURL(/#\/login\?next=%23%2Fadmin$/);
  await page.goto('./#/admin/traffic');
  await expect(page).toHaveURL(/#\/login\?next=%23%2Fadmin%2Ftraffic$/);
  await signIn(page);
  await expect(page).toHaveURL(/#\/admin\/traffic$/);
});

test('a learner never sees the admin page', async ({ page }) => {
  await server(page, 'learner');
  for (const address of ['./#/admin/users', './#/authoring']) {
    await page.goto(address);
    await expect(page).toHaveURL(/#\/login\?next=/);
    await signIn(page);
    await expect(page).toHaveURL(/#\/dashboard$/);
    await page.goto(address);
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.getByTestId('admin-view')).toHaveCount(0);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
  }
});
