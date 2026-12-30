import { expect, test } from '@playwright/test';
import { chip, fits, serve } from './nori';
import { openTools } from './studio';

test('the question bank keeps its session sizes, diagrams and formatted explanations', async ({ page }) => {
  // 1. Open Question Bank (246 processed PDF questions + 495 total) and test custom session count (30/50/100/custom) & recreated SVG topology
  await page.goto('/#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  await expect(page.getByTestId('question-bank-view')).toBeVisible();
  await expect(page.getByTestId('qbank-session-counter')).toContainText('246');

  // Test custom session presets (30, 50, 100) and custom typed number (e.g. 15)
  await page.getByTestId('session-btn').click();
  await page.getByTestId('session-size-30').click();
  await expect(page.getByTestId('qbank-session-counter')).toContainText('30');
  await page.getByTestId('session-custom-input').fill('15');
  await page.getByTestId('session-custom-start').click();
  await expect(page.getByTestId('qbank-session-counter')).toContainText('15');

  // Switch to Topology-Only filter and verify recreated vector SVG diagram renders cleanly!
  await page.getByTestId('session-size-all').click();
  await page.getByTestId('filter-btn').click();
  await page.getByTestId('qbank-source-select').selectOption('topology-only');
  await expect(page.getByTestId('question-topology-diagram')).toBeVisible();

  // Verify answer check + detailed Vietnamese explanation works cleanly (rendered via markdown, no raw ** markers)
  await page.getByTestId('qbank-reveal-btn').click();
  await expect(page.getByTestId('qbank-explanation-box')).toBeVisible();
  await expect(page.getByTestId('qbank-explanation-box').locator('.ai-md-body')).toBeVisible();
  const explText = await page.getByTestId('qbank-explanation-box').textContent();
  expect(explText).not.toContain('**');
});

test('Nori sees the lab as it is now, and names the device of each command block', async ({ page }) => {
  const { asked } = await serve(page);
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('/#/labs/router-basics');
  await page.getByTestId('lab-ask-nori').click();
  await fits(page);
  const panel = page.getByTestId('nori-panel');
  await expect(panel.getByTestId('nori-left')).toHaveText('Còn 10/10 lượt hôm nay');
  await chip(page, 'diagnose').click();
  await expect(panel.getByTestId('nori-assistant')).toContainText('đang tắt');
  await expect(panel.locator('.ai-code-lang')).toHaveText('R1');
  await expect(panel.getByTestId('nori-left')).toHaveText('Còn 9/10 lượt hôm nay');
  const { body, auth } = asked[0]!;
  expect(auth).toBe('Bearer e2e-token');
  expect(body).toMatchObject({ place: 'lab', action: 'diagnose', question: '' });
  expect(body.context).toContain('FAILED');
  expect(body.context).toContain('R1');
  // Neither instructions nor the learner's data are shown or sent as something the browser wrote.
  expect(Object.keys(body).sort()).toEqual(['action', 'context', 'history', 'language', 'place', 'question', 'workbench']);
  await expect(panel).not.toContainText(/context|harness|prompt|DeepSeek/i);

  // A follow-up carries the conversation.
  await panel.getByLabel('Câu hỏi cho Nori').fill('Vì sao?');
  await page.keyboard.press('Enter');
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(2);
  expect(asked[1]!.body.history.map((m) => m.role)).toEqual(['user', 'assistant']);
  // The briefing folded to make room comes back with the column gone.
  await expect(page.getByTestId('lab-ask-nori')).toBeHidden();
  await panel.getByTestId('nori-close').click();
  await expect(page.getByTestId('lab-ask-nori')).toBeVisible();
});

test('Nori measures the network, tries commands on a copy and says what came of it, and the lab stays as it is', async ({ page }) => {
  const wrong = 'Sai cổng.\n\n```Router\nconfigure terminal\ninterface GigabitEthernet0/0\ndescription LAN\nend\n```';
  const right = 'Thiếu địa chỉ.\n\n```Router\nconfigure terminal\nhostname R1\ninterface GigabitEthernet0/0\nip address 192.168.1.1 255.255.255.0\nno shutdown\ninterface GigabitEthernet0/1\nip address 192.168.2.1 255.255.255.0\nno shutdown\nend\n```';
  const { asked, results } = await serve(page, { tries: ['Router: show ip interface brief\npath PC1 192.168.1.1'], answers: [wrong, right] });
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('/#/labs/router-basics');
  await page.getByTestId('lab-ask-nori').click();
  await chip(page, 'diagnose').click();
  const panel = page.getByTestId('nori-panel');
  const badge = panel.getByTestId('nori-tried');
  await expect(badge).toBeVisible({ timeout: 30_000 });
  // The answer that did nothing was sent back once, and only the better one is on screen.
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(1);
  await expect(panel.getByTestId('nori-assistant')).toContainText('Thiếu địa chỉ');
  await expect(panel).not.toContainText(/Sai cổng|workbench|turn1/i);
  await expect(badge).toHaveText('Đã gõ thử trên bản sao: ping thông 0 → 2/2');
  expect(asked).toHaveLength(1);
  expect(asked[0]!.body.workbench).toBe(true);
  expect(asked[0]!.body.context).toContain('## Measured');
  expect(results.map((r) => r.body.check ?? false)).toEqual([false, true]);
  expect(results[0]!.body.result).toContain('GigabitEthernet0/0');
  expect(results[0]!.body.result).toContain('PC1 >');
  expect(results[1]!.body.result).toContain('Objectives:');
  await expect(panel.getByTestId('nori-left')).toHaveText('Còn 9/10 lượt hôm nay');
  // Another question: the network of the learner still has none of these commands.
  await chip(page, 'diagnose').click();
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(2, { timeout: 30_000 });
  expect(asked[1]!.body.context).toContain('0 of 2 work');
  expect(asked[1]!.body.context).not.toContain('description LAN');
  await fits(page);
});

test('when the free turns are used up the setup opens, and the waiting question is sent with the new key', async ({ page }) => {
  const { asked } = await serve(page, { remaining: 1 });
  await page.route('**/api/v1/llm/test', (r) => r.fulfill(r.request().headers()['x-llm-api-key'] === 'my-own-key-123456' ? { json: { ok: true } } : { status: 401, json: { code: 'AUTH_INVALID', message: 'bad key' } }));
  await page.goto('/#/');
  await page.getByTestId('sandbox-ask-ai').click();
  const panel = page.getByTestId('nori-panel');
  const input = panel.getByLabel('Câu hỏi cho Nori');
  await input.fill('VLAN là gì?');
  await input.press('Enter');
  await expect(panel.getByTestId('nori-left')).toContainText('Hết lượt hôm nay');
  await input.fill('Trunk là gì?');
  await input.press('Enter');
  await expect(panel.getByTestId('nori-notice')).toHaveText('Bạn đã dùng hết 10 lượt thử hôm nay. Nhập API key của bạn để tiếp tục.');
  const offered = await panel.getByTestId('nori-provider').locator('option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  for (const id of ['openai', 'gemini', 'anthropic', 'openrouter', 'deepinfra', 'groq', 'together', 'deepseek', 'mistral', 'xai', 'ollama', 'custom']) expect(offered).toContain(id);
  await panel.getByTestId('nori-provider').selectOption('deepinfra');
  await panel.getByTestId('nori-key').fill('wrong-key-000');
  await panel.getByTestId('nori-connect').click();
  await expect(panel.getByTestId('nori-setup-error')).toBeVisible();
  await panel.getByTestId('nori-key').fill('my-own-key-123456');
  await panel.getByTestId('nori-connect').click();
  await expect(panel.getByTestId('nori-user').last()).toHaveText('Trunk là gì?');
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(2);
  await expect(panel.getByTestId('nori-left')).toHaveText('Đang dùng API key của bạn');
  expect(asked.at(-1)).toMatchObject({ key: 'my-own-key-123456', body: { question: 'Trunk là gì?', provider: { providerId: 'deepinfra' } } });
  expect(JSON.stringify(asked.at(-1)!.body)).not.toContain('my-own-key');
});

test('a busy or slow provider is named, in the setup and in the conversation', async ({ page }) => {
  await serve(page, { ownKey: true });
  let answer = { status: 424, json: { code: 'PROVIDER_BUSY', message: 'overloaded' } };
  await page.route('**/api/v1/llm/test', (r) => r.fulfill(answer));
  await page.route('**/api/v1/ai/chat', (r) => r.fulfill(answer));
  await page.goto('/#/');
  await page.getByTestId('sandbox-ask-ai').click();
  const panel = page.getByTestId('nori-panel');
  const input = panel.getByLabel('Câu hỏi cho Nori');
  await input.fill('VLAN là gì?');
  await input.press('Enter');
  await expect(panel.getByTestId('nori-error')).toContainText('Nhà cung cấp AI đang bận.');
  answer = { status: 424, json: { code: 'UPSTREAM_TIMEOUT', message: 'timed out' } };
  await panel.getByRole('button', { name: 'Thử lại' }).click();
  await expect(panel.getByTestId('nori-error')).toContainText('Model trả lời quá chậm.');
  // No credit left: the settings open, with the words of the provider.
  answer = { status: 402, json: { code: 'NO_CREDIT', message: 'Balance is 0' } };
  await panel.getByRole('button', { name: 'Thử lại' }).click();
  await expect(panel.getByTestId('nori-setup-error')).toContainText('đã hết tiền hoặc hết hạn mức');
  await expect(panel.getByTestId('nori-setup-error')).toContainText('Balance is 0');
  answer = { status: 424, json: { code: 'PROVIDER_BUSY', message: 'overloaded' } };
  await panel.getByTestId('nori-connect').click();
  await expect(panel.getByTestId('nori-setup-error')).toHaveText('Nhà cung cấp AI đang bận. Thử lại sau ít phút, hoặc chọn model khác.');
});

test('a guest is asked to sign in and nothing is sent', async ({ page }) => {
  const { asked } = await serve(page, { signedIn: false });
  await page.goto('/#/labs/router-basics');
  await page.getByTestId('lab-ask-nori').click();
  const panel = page.getByTestId('nori-panel');
  await expect(panel.getByTestId('nori-left')).toHaveText('Đăng nhập để có 10 lượt miễn phí mỗi ngày');
  await chip(page, 'diagnose').click();
  await expect(panel.getByTestId('nori-notice')).toContainText('Đăng nhập để có 10 lượt miễn phí mỗi ngày');
  await expect(panel.getByTestId('nori-notice').getByRole('link')).toHaveAttribute('href', '#/login?next=%23%2Flabs%2Frouter-basics');
  expect(asked).toHaveLength(0);
});

test('a hint for a question never carries the answer', async ({ page }) => {
  const { asked } = await serve(page);
  await page.goto('/#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  await page.getByTestId('qbank-ask-nori').click();
  await fits(page);
  await chip(page, 'hint').click();
  await expect(page.getByTestId('nori-assistant')).toHaveCount(1);
  expect(asked[0]!.body).toMatchObject({ place: 'question', action: 'hint' });
  expect(asked[0]!.body.context).not.toMatch(/official (answer|explanation):/i);
});

test('Nori is off during a timed exam and explains the review afterwards', async ({ page }) => {
  const { asked } = await serve(page);
  await page.goto('/#/exam');
  await page.getByRole('button', { name: 'Bắt đầu thi' }).click();
  await expect(page.getByRole('button', { name: 'Nộp bài' }).first()).toBeVisible();
  await expect(page.locator('.ask-nori, .nori')).toHaveCount(0);
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Nộp bài' }).first().click();
  await page.getByTestId('exam-review-ai-0').click();
  await expect(page.getByTestId('nori-panel')).toBeVisible();
  await expect(page.getByTestId('nori-assistant')).toHaveCount(1);
  expect(asked[0]!.body).toMatchObject({ place: 'review', action: 'explain' });
});

test('curates Core 50 CCNA Labs track and launches any lab live inside 3D Data Center Rack Studio', async ({ page }) => {
  await page.goto('/#/labs');
  await expect(page.getByTestId('lab-catalog')).toBeVisible();
  await expect(page.getByTestId('lab-track-all')).toContainText('157');

  // Filter to Core 50 CCNA Exam Track
  await page.getByTestId('lab-track-core50').click();
  await expect(page.getByTestId('lab-track-core50')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('lab-track-core50')).toContainText('50');
  const totals = await page.locator('.rack-unit small').allTextContents();
  expect(totals.reduce((n, t) => n + parseInt(t, 10), 0)).toBe(50);

  // Launch a CCNA lab directly inside Data Center 3D Rack Studio!
  await page.goto('/#/datacenter?lab=ospf-single-area');
  await openTools(page);
  await expect(page.getByTestId('dc-lab-preset-select')).toHaveValue('ospf-single-area', { timeout: 20000 });
  await page.getByTestId('grade-rack-lab-btn').click();
  await expect(page.getByTestId('studio-objectives-panel')).toBeVisible();
  await expect(page.getByTestId('studio-objectives-panel')).toContainText('Rack 3D: Run single-area OSPF');
  await expect(page.getByTestId('studio-objectives-panel')).toContainText('R1 has router ID 1.1.1.1');
});

test('the answer appears while it is written; Stop, another try and a new chat work', async ({ page }) => {
  await serve(page);
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (!String(url).endsWith('/ai/chat')) return original(url, options);
      if (document.body.dataset.failNext) {
        delete document.body.dataset.failNext;
        return Response.json({ code: 'BUSY', message: '' }, { status: 429 });
      }
      return new Response(new ReadableStream({
        start(controller) {
          const send = (data: object) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`));
          window.addEventListener('first-chunk', () => send({ t: 'Kiểm tra ' }), { once: true, signal: options?.signal ?? undefined });
          options?.signal?.addEventListener('abort', () => {
            document.body.dataset.stopped = 'true';
            controller.error(new DOMException('Stopped', 'AbortError'));
          });
          window.addEventListener('finish-stream', () => {
            if (options?.signal?.aborted) return;
            send({ t: '**VLAN**' });
            send({ done: true, remaining: 7 });
            controller.close();
          }, { once: true });
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  const tell = (name: string) => page.evaluate((n) => window.dispatchEvent(new Event(n)), name);
  await page.goto('/#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  await page.getByTestId('qbank-ask-nori').click();
  const panel = page.getByTestId('nori-panel');
  const avatar = panel.locator('.nori-head picture');
  const stream = panel.getByTestId('nori-stream');
  const input = panel.getByLabel('Câu hỏi cho Nori');
  await expect(panel.locator('.nori-hello picture')).toHaveAttribute('data-pose', 'welcome');
  await chip(page, 'hint').click();
  await expect(stream.getByRole('status')).toHaveText('Đang xem bài của bạn…');
  await expect(avatar).toHaveAttribute('data-pose', 'thinking');

  // The drawing really moves, and stands still for whoever asked for less motion.
  const image = avatar.locator('img');
  const frame = await image.screenshot();
  await expect.poll(async () => (await image.screenshot()).equals(frame)).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await image.screenshot();
  await tell('first-chunk');
  await expect(stream).toContainText('Kiểm tra');
  await expect(avatar).toHaveAttribute('data-pose', 'speaking');
  expect((await image.screenshot()).equals(still)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await panel.getByRole('button', { name: 'Dừng', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-stopped', 'true');
  await expect(stream).toHaveCount(0);
  await expect(panel.getByTestId('nori-assistant')).toContainText('Đã dừng');
  await expect(avatar).toHaveAttribute('data-pose', 'idle');

  await input.fill('VLAN');
  await expect(avatar).toHaveAttribute('data-pose', 'listening');
  await input.press('Shift+Enter');
  await input.press('Enter');
  await expect(stream.getByRole('status')).toHaveText('Đang xem bài của bạn…');
  await tell('first-chunk');
  await expect(stream).toContainText('Kiểm tra');
  await tell('finish-stream');
  await expect(panel.getByTestId('nori-assistant').last().locator('strong')).toHaveText('VLAN');
  await expect(avatar).toHaveAttribute('data-pose', 'happy');
  await expect(panel.getByTestId('nori-left')).toHaveText('Còn 7/10 lượt hôm nay');

  await page.evaluate(() => { document.body.dataset.failNext = 'true'; });
  await input.fill('OSPF');
  await input.press('Enter');
  await expect(panel.getByTestId('nori-error')).toBeVisible();
  await expect(avatar).toHaveAttribute('data-pose', 'worried');
  await panel.getByRole('button', { name: 'Thử lại' }).click();
  await expect(panel.getByTestId('nori-user').filter({ hasText: 'OSPF' })).toHaveCount(1);
  await tell('finish-stream');
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(3);
  await panel.getByTestId('nori-new').click();
  await expect(panel.getByTestId('nori-assistant')).toHaveCount(0);
  await expect(panel.locator('.nori-hello picture')).toHaveAttribute('data-pose', 'welcome');
});

test('the number of a list stays on the line it belongs to', async ({ page }) => {
  await serve(page, { answers: ['1. Trên SW1, cổng `GigabitEthernet0/1` đang là `switchport access vlan 20`, nên PC1 nằm sai VLAN và nhận nhầm địa chỉ.\n2. Trên R1, `interface GigabitEthernet0/0` đang tắt, nên không máy nào ra được khỏi mạng con này.'] });
  await page.goto('/#/');
  await page.getByTestId('sandbox-ask-ai').click();
  const input = page.getByTestId('nori-panel').getByLabel('Câu hỏi cho Nori');
  await input.fill('Sai ở đâu?');
  await input.press('Enter');
  const marks = page.getByTestId('nori-assistant').locator('.ai-md-li > :first-child');
  await expect(marks).toHaveText(['1.', '2.']);
  for (const mark of await marks.all()) expect(await mark.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '1'))).toBeLessThan(1.5);
});
