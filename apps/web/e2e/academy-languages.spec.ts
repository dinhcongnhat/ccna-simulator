import { expect, test, type Page } from '@playwright/test';

const VIETNAMESE = /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
const english = (page: Page) => page.getByTestId('lang-en').first().click();
const vietnamese = (page: Page) => page.getByTestId('lang-vi').first().click();

test('a bank question, its answers and its explanation change language and keep the chosen answer', async ({ page }) => {
  await page.goto('./#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  const card = page.getByTestId('question-bank-view');
  await expect(card).toContainText('xác thực đa yếu tố');
  await card.getByRole('radio').nth(1).check();
  await page.getByTestId('qbank-check-btn').click();
  const box = page.getByTestId('qbank-explanation-box');
  await expect(box).toHaveText(VIETNAMESE);

  await english(page);
  await expect(card.getByRole('radio').nth(1)).toBeChecked();
  await expect(card).toContainText('multifactor authentication');
  await expect(box).not.toHaveText(VIETNAMESE);
  expect((await box.innerText()).length).toBeGreaterThan(60);

  await vietnamese(page);
  await expect(card).toContainText('xác thực đa yếu tố');
  await expect(box).toHaveText(VIETNAMESE);
});

test('every source in the bank has an English and a Vietnamese explanation', async ({ page }) => {
  await page.goto('./#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-start').click();
  const source = page.getByTestId('qbank-source-select');
  const box = page.getByTestId('qbank-explanation-box');
  for (const value of ['pdf-246', 'academy', 'blueprint']) {
    await page.getByTestId('filter-btn').click();
    await source.selectOption(value);
    await page.getByTestId('qbank-reveal-btn').click();
    await expect(box).toHaveText(VIETNAMESE);
    await english(page);
    await expect(box).not.toHaveText(VIETNAMESE);
    await vietnamese(page);
  }
});

test('a practice exam switches language half-way and keeps the answers', async ({ page }) => {
  await page.goto('./#/exam');
  await page.getByRole('button', { name: 'Bắt đầu thi' }).click();
  const choices = page.locator('.exam-run article input');
  await expect(choices.first()).toBeVisible();
  await choices.nth(1).check();
  const main = page.locator('.exam-run');
  const before = await main.innerText();
  await english(page);
  await expect(choices.nth(1)).toBeChecked();
  await expect(main).not.toHaveText(VIETNAMESE);
  await vietnamese(page);
  await expect(choices.nth(1)).toBeChecked();
  // The clock goes on meanwhile.
  const top = (text: string) => text.replace(/\d+:\d\d/, 'clock').slice(0, 40);
  expect(top(await main.innerText())).toBe(top(before));
});

test('performance-based questions are listed in the chosen language', async ({ page }) => {
  await page.goto('./#/pbq');
  await expect(page.locator('.pbq-bank')).toContainText('Chia subnet cho bốn địa chỉ host');
  await english(page);
  await expect(page.locator('.pbq-bank')).toContainText('Subnet four host addresses');
  await expect(page.locator('.pbq-bank')).not.toHaveText(VIETNAMESE);
});
