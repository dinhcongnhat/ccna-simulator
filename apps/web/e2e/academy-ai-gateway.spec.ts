import { expect, test } from '@playwright/test';

test.describe('Network Academy — BYOK Multi-Provider LLM Gateway & Harness Prompt', () => {
  test('configures BYOK multi-provider key, explains Question Bank item via Harness Prompt, and diagnoses live Lab Context File', async ({ page }) => {
    const capturedCalls: { url: string; apiKeyHeader: string | null; body: Record<string, unknown> }[] = [];

    // Mock the stateless BYOK LLM Proxy endpoint to inspect exact Harness Prompt & headers cleanly
    await page.route('**/api/v1/llm/chat', async (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
      capturedCalls.push({
        url: req.url(),
        apiKeyHeader: req.headers()['x-llm-api-key'] ?? null,
        body,
      });

      const msgs = (body.messages as Array<{ content: string }>) ?? [];
      const lastMsg = msgs[msgs.length - 1]?.content ?? '';

      if (lastMsg === 'ping') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            providerId: body.providerId,
            providerName: 'OpenRouter (Multi-Model)',
            model: body.model,
            answer: 'OK',
            latencyMs: 42,
            usage: { promptTokens: 12, completionTokens: 1, totalTokens: 13 },
          }),
        });
        return;
      }

      const isQuestion = lastMsg.includes('# QUESTION CONTEXT');
      const reply = isQuestion
        ? '### 1. Trọng tâm kiến thức\nCâu hỏi kiểm tra nguyên lý CCNA cốt lõi.\n\n### 2. Đáp án đúng\nĐã đọc chính xác đề bài và các lựa chọn từ Harness Context.'
        : '### 1. Phát hiện lỗi từ Context File\nCổng `GigabitEthernet0/0` trên **R1** đang bị `administratively down`.\n\n### 2. Câu lệnh tiếp theo\n```ios\nconfigure terminal\ninterface GigabitEthernet0/0\n no shutdown\nend\n```';

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          providerId: body.providerId,
          providerName: 'OpenRouter (Multi-Model)',
          model: body.model,
          answer: reply,
          latencyMs: 128,
          usage: { promptTokens: 320, completionTokens: 85, totalTokens: 405 },
        }),
      });
    });

    // Mock live /models discovery endpoint too
    await page.route('**/api/v1/llm/models', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          models: [
            { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', ownedBy: 'deepseek-ai' },
            { id: 'Qwen/Qwen3.8-27B', ownedBy: 'Qwen' },
          ],
        }),
      });
    });

    // 1. Open Question Bank (249 legal original CCNA questions) and configure BYOK API Gateway (17 providers)
    await page.goto('/#/questions');
    await expect(page.getByTestId('question-bank-view')).toBeVisible();
    await expect(page.getByTestId('question-bank-view')).toContainText('249');

    await page.getByTestId('header-ai-tutor-btn').click();
    await expect(page.getByTestId('ai-tutor-drawer')).toBeVisible();
    await page.getByTestId('ai-tab-gateway').click();
    await expect(page.getByTestId('ai-gateway-settings')).toBeVisible();

    // Verify all requested providers exist in provider select
    const providerOptions = await page.getByTestId('llm-provider-select').locator('option').evaluateAll((opts) =>
      opts.map((o) => (o as HTMLOptionElement).value),
    );
    for (const pid of ['openai', 'gemini', 'anthropic', 'openrouter', 'deepinfra', 'groq', 'together', 'deepseek', 'mistral', 'xai', 'ollama', 'custom']) {
      expect(providerOptions).toContain(pid);
    }

    // Select DeepInfra, freely paste exact frontier model ID `deepseek-ai/DeepSeek-V4.1-Flash-1214`, fetch live /models, save & test!
    await page.getByTestId('llm-provider-select').selectOption('deepinfra');
    await page.getByTestId('llm-model-input').fill('deepseek-ai/DeepSeek-V4.1-Flash-1214');
    await page.getByTestId('llm-api-key-input').fill('di-demo-user-key-987654321');
    await page.getByTestId('llm-fetch-models-btn').click();
    await expect(page.getByTestId('llm-discover-status')).toContainText('Loaded 2 live model(s)');
    await page.getByTestId('llm-save-profile-btn').click();
    await expect(page.getByTestId('llm-save-status')).toBeVisible();

    await page.getByTestId('llm-test-connection-btn').click();
    await expect(page.getByTestId('llm-test-status')).toContainText('OK');

    // Close drawer, click ✨ AI Explain right on the Question Bank card!
    await page.getByLabel(/Đóng bảng Trợ lý AI|Close AI Tutor/i).click();
    await page.getByTestId('qbank-ai-explain-btn').click();

    await expect(page.getByTestId('ai-tutor-drawer')).toBeVisible();
    await expect(page.getByTestId('ai-msg-assistant').last()).toContainText('Trọng tâm kiến thức');

    // Verify Harness Prompt, pasted Model ID, and API key header were transmitted cleanly for the exact active question
    const qCall = capturedCalls[capturedCalls.length - 1]!;
    expect(qCall.apiKeyHeader).toBe('di-demo-user-key-987654321');
    expect(qCall.body.model).toBe('deepseek-ai/DeepSeek-V4.1-Flash-1214');
    expect(String(qCall.body.systemPrompt)).toContain('UNTRUSTED_CONTEXT_FILE');
    const qMessages = qCall.body.messages as Array<{ content: string }>;
    expect(qMessages[qMessages.length - 1]!.content).toContain('# QUESTION CONTEXT');

    // 2. Navigate to Data Center 3D Studio -> inspect auto-generated live Network Context File
    await page.goto('/#/datacenter');
    await page.getByTestId('dc-ai-context-btn').click();
    await expect(page.getByTestId('ai-context-inspector')).toBeVisible();
    const preview = await page.getByTestId('ai-context-preview').textContent();
    expect(preview).toContain('AI NETWORK CONTEXT FILE');
    expect(preview).toContain('R1');
    expect(preview).toContain('SW1');
    expect(preview).toContain('PP1');

    // 3. Navigate to Guided Lab (#/labs/router-basics) -> click ✨ AI Diagnose -> verify engine running-config + CLI block!
    await page.goto('/#/labs/router-basics');
    await page.getByTestId('lab-panel-ai-diagnose').click();
    await expect(page.getByTestId('ai-msg-assistant').last()).toContainText('no shutdown');
    await expect(page.getByTestId('ai-tutor-drawer').locator('.ai-code-block')).toBeVisible();

    const labCall = capturedCalls[capturedCalls.length - 1]!;
    const labMsgs = labCall.body.messages as Array<{ content: string }>;
    const lastLabPayload = labMsgs[labMsgs.length - 1]!.content;
    expect(lastLabPayload).toContain('AI NETWORK CONTEXT FILE');
    expect(lastLabPayload).toContain('Pre-Computed Engine Diagnostics');
    expect(lastLabPayload).toContain('no shutdown');
  });

  test('strictly locks AI during active timed Exam and unlocks AI Explain on post-exam Review screen', async ({ page }) => {
    await page.goto('/#/exam');
    // Before starting exam, header AI button is visible
    await expect(page.getByTestId('header-ai-tutor-btn')).toBeVisible();

    // Start timed practice exam -> AI button MUST disappear / be locked!
    await page.getByRole('button', { name: 'Start exam' }).click();
    await expect(page.getByTestId('header-ai-tutor-btn')).toHaveCount(0);
    await expect(page.getByTestId('ai-tutor-drawer')).toHaveCount(0);

    // Finish exam -> post-exam Results Review unlocks AI Explain button on missed questions!
    page.on('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Finish exam' }).first().click();
    await expect(page.getByTestId('header-ai-tutor-btn')).toBeVisible();
    await expect(page.getByTestId('exam-review-ai-0')).toBeVisible();
  });
});
