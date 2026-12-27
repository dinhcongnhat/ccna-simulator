import { expect, type Page } from '@playwright/test';
export interface Asked {
  key: string | null;
  auth: string | null;
  body: { place: string; action: string; question: string; context: string; history: { role: string; content: string }[]; provider?: { providerId: string; model: string }; workbench?: boolean };
}

/** What the browser sent back after trying something on its copy of the network. */
export interface Tried {
  turn: string;
  body: { result: string; check?: boolean };
}

const sse = (...frames: object[]) => frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('');
const REPLY = 'Cổng `Gi0/0` trên **R1** đang tắt.\n\n```R1\nconfigure terminal\ninterface GigabitEthernet0/0\n no shutdown\nend\n```';

/** The server side of Nori: the turns that are left and an answer. */
export async function serve(page: Page, { signedIn = true, remaining = 10, ownKey = false, tries = [] as string[], answers = [REPLY] } = {}) {
  const asked: Asked[] = [];
  const results: Tried[] = [];
  const say = (left: number | null) => {
    const run = tries.shift();
    if (run) return sse({ run, turn: 'turn1' });
    const more = answers.length > 1;
    const text = more ? answers.shift()! : answers[0]!;
    // An answer can be repaired when the test has another one ready.
    return sse({ t: text }, { done: true, remaining: left, ...(more ? { turn: 'turn1' } : {}) });
  };
  const state = { remaining };
  const day = new Date(Date.now() + 3_600_000).toISOString();
  if (signedIn) await page.addInitScript(() => localStorage.setItem('academy:authToken', 'e2e-token'));
  if (ownKey)
    await page.addInitScript(() => localStorage.setItem('academy:byok:profiles:v1', JSON.stringify([{ id: 'openai', label: 'Test', providerId: 'openai', apiKey: 'stub-key', model: 'test', transport: 'auto', temperature: 0.2, maxTokens: 512 }])));
  await page.route('**/api/v1/auth/me', (r) => r.fulfill(signedIn ? { json: { id: 'u1', email: 'hoc@vien.test', displayName: 'Học viên', role: 'Student' } } : { status: 401, json: {} }));
  await page.route('**/api/v1/ai/status', (r) => r.fulfill({ json: { available: true, signedIn, limit: 10, remaining: signedIn ? state.remaining : 0, resetsAt: day } }));
  await page.route('**/api/v1/ai/chat', async (r) => {
    const body = r.request().postDataJSON() as Asked['body'];
    asked.push({ key: r.request().headers()['x-llm-api-key'] ?? null, auth: r.request().headers().authorization ?? null, body });
    if (!body.provider) {
      if (state.remaining <= 0) return r.fulfill({ status: 429, json: { code: 'TRIAL_USED_UP', message: '', remaining: 0 } });
      state.remaining--;
    }
    return r.fulfill({ contentType: 'text/event-stream', body: say(body.provider ? null : state.remaining) });
  });
  await page.route('**/api/v1/ai/chat/*', (r) => {
    results.push({ turn: r.request().url().split('/').at(-1)!, body: r.request().postDataJSON() as Tried['body'] });
    return r.fulfill({ contentType: 'text/event-stream', body: say(state.remaining) });
  });
  return { asked, state, results };
}

/** Nothing of the page may lie under the column or run out of the window. */
export async function fits(page: Page) {
  const panel = page.getByTestId('nori-panel');
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(Math.round(box.x + box.width)).toBe(width);
  expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(panel.getByLabel('Câu hỏi cho Nori')).toBeInViewport({ ratio: 1 });
  await expect(panel.getByTestId('nori-close')).toBeInViewport({ ratio: 1 });
}

export const chip = (page: Page, action: string) => page.locator(`.nori-chips [data-action="${action}"]`).first();
