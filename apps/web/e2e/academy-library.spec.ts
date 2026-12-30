import { expect, test } from '@playwright/test';

test('the lab library is a rack: a unit is a domain, and its labs are listed beside it', async ({ page }) => {
  await page.goto('./#/labs');
  const pressed = page.locator('.rack-unit[aria-pressed="true"]');
  await expect(page.locator('.rack-unit')).toHaveCount(5);
  await expect(pressed).toHaveCount(1);
  await expect(page.getByTestId('domain-1.0')).toContainText('33 lab');
  // The whole library is a couple of screens, not twenty-five.
  expect(await page.locator('.catalog-wrap').evaluate((e) => e.scrollHeight / e.clientHeight)).toBeLessThan(3);
  await page.getByTestId('domain-2.0').click();
  await expect(pressed).toHaveAttribute('data-testid', 'domain-2.0');
  await expect(page.getByTestId('lab-total')).toContainText('55 bài');
  await expect(page.locator('.lab-tile')).toHaveCount(12);
  await page.getByTestId('lab-show-more').click();
  await expect(page.locator('.lab-tile')).toHaveCount(55);

  await page.getByTestId('filter-btn').click();
  await page.getByLabel('Loại bài').selectOption('challenge');
  await expect(page.getByTestId('filter-btn')).toContainText('1');
  await page.getByRole('button', { name: 'Xóa bộ lọc' }).click();
  await page.keyboard.press('Escape');
  // A search looks in every domain, whichever unit was pulled out.
  await page.getByTestId('lab-search-input').fill('OSPF');
  await expect(pressed).toHaveCount(0);
  await expect(page.getByTestId('lab-total')).toContainText('Kết quả');
  await expect(page.locator('.lab-tile').first()).toContainText('OSPF');
});

test('the question is the page: filters and the session wait behind two buttons', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('./#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  await expect(page.locator('.qbank-stem')).toBeInViewport();
  await expect(page.locator('.quiz-opt-row').first()).toBeInViewport();
  await expect(page.getByTestId('qbank-source-select')).toBeHidden();
  await page.getByTestId('qbank-jump-btn').click();
  await page.locator('.qbank-jump-btn', { hasText: '5' }).first().click();
  await expect(page.getByTestId('qbank-jump-btn')).toContainText('5 / 246');
  await expect(page.locator('.quiz-opt-row.selected')).toHaveCount(0);
  await page.locator('.quiz-opt-row').first().click();
  await expect(page.locator('.quiz-opt-row.selected .opt-key')).toHaveText('A');
  await page.getByTestId('qbank-check-btn').click();
  await expect(page.locator('.qbank-bar progress')).toHaveAttribute('value', '1');
});

test('the exam lobby is three cards, the overview one next step', async ({ page }) => {
  await page.route('**/api/v1/exams/templates', (route) =>
    route.fulfill({ json: [{ id: 'ccna-100', name: 'CCNA 100', count: 100, minutes: 120, labs: 4, forwardOnly: true }] }),
  );
  await page.goto('./#/exam');
  const cards = page.getByTestId('exam-cards').locator('section');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(2)).toContainText('CCNA 100');
  await expect(page.getByRole('button', { name: 'Thi theo tùy chọn' })).toBeHidden();
  const tops = await cards.evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);

  await page.goto('./#/dashboard');
  await expect(page.getByTestId('study-next').getByRole('button')).toHaveCount(1);
  // Nothing done yet: no row of zeros.
  await expect(page.getByTestId('study-facts')).toHaveCount(0);
  await page.getByRole('button', { name: 'Học tiếp' }).click();
  await expect(page.locator('.lab-sheet')).toBeVisible();
  // Something begun is offered again.
  await page.goto('./#/dashboard');
  await expect(page.getByTestId('study-next')).toContainText('Lần đầu vào CLI');
});

test('a lab shows its brief, then one step at a time, and moves on when a step passes', async ({ page }) => {
  await page.goto('./#/labs/router-basics');
  await expect(page.locator('.home-header')).toHaveCSS('height', '47px');
  await expect(page.locator('.briefing')).toBeVisible();
  await expect(page.locator('.objective:visible')).toHaveCount(0);
  await page.getByTestId('lab-step-next').click();
  await expect(page.locator('.briefing')).toBeHidden();
  await expect(page.locator('.objective:visible')).toHaveCount(1);
  const first = await page.locator('.objective:visible').innerText();
  await page.locator('.terminal textarea').focus();
  for (const line of ['enable', 'conf t', 'hostname R1']) {
    await page.keyboard.insertText(line);
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('.lab-steps .pass')).toHaveCount(1);
  await expect.poll(() => page.locator('.objective:visible').innerText()).not.toBe(first);
  await page.getByTestId('lab-step-brief').click();
  await expect(page.locator('.briefing')).toBeVisible();
});

test('show runs at the configuration prompt, and the page says that real IOS wants do', async ({ page }) => {
  await page.goto('./#/labs/sl-dev-cli-006');
  await expect(page.getByTestId('prompt-note')).toContainText('do show');
  await page.locator('.device-node').first().click();
  const screen = page.locator('.terminal .xterm-rows');
  await page.locator('.terminal textarea').focus();
  const type = async (line: string) => {
    await page.keyboard.insertText(line);
    await page.keyboard.press('Enter');
  };
  for (const line of ['enable', 'configure terminal', 'show vlan brief']) await type(line);
  await expect(screen).toContainText('SALES');
  await expect(screen).not.toContainText('Invalid input');
  const tip = page.getByTestId('terminal-tip');
  await expect(tip).toContainText('do show vlan brief');
  // Said once; and still in configuration mode, where do works as well.
  await type('do show vlan brief');
  await expect(screen).toContainText('Switch(config)#do show vlan brief');
  await expect(tip).toHaveCount(0);
  // What is wrong at this prompt for another reason still gets its own tip.
  await type('switchport mode access');
  await expect(screen).toContainText('Invalid input');
  await expect(tip).toContainText('(config-if)#');
});

test('saved progress is only summarized in the signed-in profile', async ({ page }) => {
  const user = { id: 'profile-test', email: 'test@example.test', displayName: 'Test', role: 'learner' };
  await page.route('**/api/v1/auth/me', r => r.fulfill({ json: user }));
  await page.route('**/api/v1/me/progress', r => r.fulfill({ json: [] }));
  await page.addInitScript(u => {
    localStorage.setItem('academy:authToken', 't');
    localStorage.setItem('cnetlab:user', JSON.stringify(u));
  }, user);
  await page.addInitScript(() => {
    const at = 1766000000000;
    localStorage.setItem('ccna-sim:progress:v1:profile-test', JSON.stringify({ 'router-basics': { startedAt: at, completedAt: at, checks: 1, hintsUsed: 0, bestScore: 7 }, 'sl-dev-cli-001': { startedAt: at, completedAt: at, checks: 1, hintsUsed: 0, bestScore: 1 } }));
  });
  await page.goto('./#/dashboard');
  await expect(page.getByTestId('dashboard-view')).toBeVisible();
  await expect(page.locator('.study-path, .study-chart, .study-facts')).toHaveCount(0);
  await page.goto('./#/account/progress');
  await expect(page.locator('.study-path')).toContainText('1/70');
  await expect(page.getByTestId('study-facts')).toContainText('2');
  await page.goto('./#/labs');
  await expect(page.locator('.rack-unit small')).toHaveCount(5);
  await expect(page.locator('.lab-catalog')).not.toContainText('2 / 157');
  await expect(page.locator('.rack-unit small').first()).not.toContainText('/');
});

test('the study and the practice pages each share one row of tabs', async ({ page }) => {
  await page.goto('./#/dashboard');
  for (const [name, hash] of [['Lộ trình', 'courses'], ['Giáo trình', 'textbooks'], ['Kho Lab', 'labs'], ['Lab của tôi', 'my-labs'], ['Tổng quan', 'dashboard']]) {
    await page.locator('.course-tabs').getByRole('button', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/${hash}$`));
    await expect(page.locator('.course-tabs [aria-current="page"]')).toHaveText(name!);
  }
  await page.goto('./#/history');
  await expect(page.locator('.attempts-none')).toHaveText('Chưa có lượt thi nào');
});

test('path, exam, PBQ, history and My Lab open with the same banner in the same place', async ({ page }) => {
  const tops: string[] = [];
  for (const hash of ['courses', 'exam', 'pbq', 'history', 'my-labs']) {
    await page.goto('./#/' + hash);
    const banner = page.locator('.learning-banner');
    await expect(banner.locator('h1')).toBeVisible();
    await expect(page.locator('.course-tabs')).toBeVisible();
    const box = (await banner.boundingBox())!;
    tops.push([box.x, box.y, box.width].map(Math.round).join());
  }
  expect(new Set(tops).size, tops.join(' | ')).toBe(1);
});

test('history sets each attempt against the pass mark', async ({ page }) => {
  await page.addInitScript(() => {
    const at = Date.UTC(2026, 11, 20, 3);
    localStorage.setItem('ccna-sim:exam-history:v1', JSON.stringify([871, 540].map((score, i) => ({ at: at - i * 1000, score, correct: 10, total: 20, domains: [] }))));
    localStorage.setItem('ccna-sim:pbq-exams:v1', JSON.stringify([{ at: at - 5000, score: 825, questions: 10 }]));
  });
  await page.goto('./#/history');
  const rows = page.getByTestId('attempts').locator('li');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.learning-banner')).toContainText('3 lượt thi · cao nhất 871');
  await expect(rows.nth(0)).toContainText('Đạt');
  await expect(rows.nth(1)).toContainText('Chưa đạt');
  await expect(rows.nth(2)).toContainText('PBQ · 10 bài');
  await expect(rows.nth(2)).toHaveAttribute('data-passed', 'true');
});

test('an empty My Lab offers three ways to begin', async ({ page }) => {
  await page.goto('./#/my-labs');
  await page.locator('.mylab-start').getByRole('button', { name: /Từ mô phỏng/ }).click();
  await expect(page.locator('.mylab-source.active input')).toHaveValue('sandbox');
  await page.getByTestId('mylab-create-submit').click();
  await expect(page.locator('.device-node')).toHaveCount(18);
});

test('all three textbook terms are discoverable on mobile and a guest returns to the chosen module after login', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#/dashboard');
  await page.locator('.course-tabs').getByRole('button', { name: 'Giáo trình' }).click();
  const books = page.locator('.book-node');
  for (const [i, count] of [18,18,20].entries()) {
    await page.locator('.book-terms button').nth(i).click();
    await expect(books).toHaveCount(count);
    await expect(books.last().locator('strong')).not.toBeEmpty();
  }
  await expect(page.locator('.doc-reader')).toHaveCount(0);
  await books.last().click();
  await expect(page).toHaveURL(/#\/login\?next=%23%2Ftextbooks%2FONL-3-20.pdf$/);
});

test('home covers open their matching term, search spans the library and layout survives reload', async ({page})=>{
  await page.goto('./');
  for(const index of [0,1,2]){
    const code='Kỳ '+(index+1);
    await page.locator('.home-library .book-terms a').nth(index).click();
    await expect(page.locator('.book-terms button[aria-pressed=true]')).toHaveAccessibleName(new RegExp(code));
    await expect(page.locator('.book-node').first()).toContainText(code);
    if(index<2) await page.goBack();
  }
  const search=page.getByRole('searchbox');
  await search.fill('mang may tinh quanh ta');
  await expect(page.locator('.book-node')).toHaveCount(1);
  await expect(page.locator('.book-node')).toHaveAttribute('href',/ONL-1-01.pdf$/);
  await search.fill('zzzzz');
  await page.getByRole('button',{name:'Xóa tìm kiếm'}).click();
  await expect(page.locator('.book-node')).toHaveCount(20);
  await page.getByRole('button',{name:'Danh sách',exact:true}).click();
  await page.reload();
  await expect(page.locator('.book-network')).toHaveAttribute('data-view','list');
  await page.getByTestId('locale-toggle').click();
  await expect(page.locator('.book-section h2')).toHaveText('Enterprise networks and automation');
  await page.getByRole('button',{name:'Grid',exact:true}).click();
  await expect(page.locator('.book-network')).toHaveAttribute('data-view','grid');
});

test('mobile lab filters fit, search can be cleared and stage cards open without progress meters', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('./#/labs');
  const tracks = page.locator('.lab-catalog [role=tablist]');
  await expect(tracks.getByRole('tab')).toHaveCount(4);
  expect(await tracks.evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.getByTestId('lab-search-input').fill('no-matching-lab-0000');
  await page.getByRole('button', { name: 'Xóa tìm kiếm và bộ lọc' }).click();
  await expect(page.getByTestId('lab-search-input')).toHaveValue('');
  await expect(page.locator('.lab-tile').first()).toBeVisible();
  await page.goto('./#/courses');
  await expect(page.locator('.path-cable .stage-card')).toHaveCount(8);
  await expect(page.locator('.path-meter, .stage-card progress')).toHaveCount(0);
  await page.locator('.stage-card[href="#/courses/routing"]').click();
  await expect(page.locator('.path-banner h1')).toContainText('Định tuyến');
  await expect(page.locator('.path-meter')).toHaveCount(0);
});

test('practice exam chart switches question counts without starting the timer', async ({ page }) => {
  await page.goto('./#/exam');
  const chart = page.locator('.exam-weights');
  await expect(chart.locator('circle')).toHaveCount(5);
  await expect(chart.locator('li').first()).toContainText('5 câu');
  await chart.getByRole('button', { name: '100 câu' }).click();
  await expect(chart.locator('li').first()).toContainText('25 câu');
  await expect(chart.locator('li').last()).toContainText('10 câu');
  await expect(page.getByTestId('exam-cards')).toBeVisible();
});

test('guest access to the progress tab requires sign-in and keeps the return address', async ({ page }) => {
  await page.goto('./#/account/progress');
  await expect(page.locator('.account-page a')).toHaveAttribute('href', '#/login?next=%23%2Faccount%2Fprogress');
  await expect(page.getByTestId('study-chart')).toHaveCount(0);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
});
