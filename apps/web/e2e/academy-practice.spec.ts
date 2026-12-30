import { test, expect } from '@playwright/test';

test('a short practice session starts on demand and retains drafts and marks', async ({ page }) => {
  await page.goto('./#/questions');
  await expect(page.getByTestId('open-pdf-bank')).toContainText('Bộ câu hỏi CCNA');
  await expect(page.getByTestId('practice-10')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.qbank-card')).toHaveCount(0);
  await page.getByTestId('practice-start').click();
  const map = page.getByTestId('session-map');
  await expect(map.locator('nav button')).toHaveCount(10);
  await expect(page.getByTestId('qbank-check-btn')).toBeDisabled();
  await page.locator('.quiz-opt-row').first().click();
  await page.getByRole('button', { name: 'Lưu câu hỏi' }).click();
  await map.locator('nav button').nth(2).click();
  await map.locator('nav button').first().click();
  await expect(page.getByRole('button', { name: 'Lưu câu hỏi' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.quiz-opt-row.selected')).toHaveCount(1);
  await page.getByTestId('qbank-check-btn').click();
  await expect(map.locator('progress')).toHaveAttribute('value', '1');
  await map.locator('nav button').nth(1).click();
  await map.locator('nav button').first().click();
  await expect(page.getByTestId('qbank-explanation-box')).toBeVisible();
  await map.getByText('Tổng kết phiên').click();
  await expect(page.getByTestId('qbank-session-summary')).toContainText('1 trên tổng số 10');
});

test('narrow layout with a custom topic session', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('./#/questions');
  await page.getByTestId('practice-topic').selectOption('2.0');
  await page.getByLabel('Số câu tùy chọn').fill('4');
  await expect(page.locator('.practice-launch')).toContainText('4 câu');
  await page.getByTestId('practice-start').click();
  await expect(page.locator('.qbank-meta')).toContainText('2.0');
  await expect(page.getByTestId('session-map').locator('nav button')).toHaveCount(4);
  expect(await page.locator('.catalog-wrap').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('guests see all seven parts and no restricted questions or answers', async ({ page }) => {
  let requested = false;
  page.on('request', (r) => {
    if (r.url().includes('/practice/ccna/')) requested = true;
  });
  await page.goto('./#/questions');
  await page.getByTestId('exam-question-bank').click();
  await expect(page.getByTestId('paper-part').locator('option')).toHaveCount(8);
  await page.getByTestId('practice-all').click();
  await expect(page.locator('.practice-launch')).toContainText('504 câu');
  await page.getByTestId('paper-mode').selectOption('manual');
  await expect(page.locator('.practice-launch')).toContainText('52 câu');
  await page.getByTestId('paper-mode').selectOption('auto');
  await expect(page.locator('.practice-launch')).toContainText('452 câu');
  await expect(page.getByTestId('practice-start')).toHaveCount(0);
  await expect(page.getByText('Đăng nhập để luyện', { exact: false })).toBeVisible();
  expect(requested).toBe(false);
});

test('timed exam jumps to blank and flagged questions without losing selections', async ({ page }) => {
  await page.goto('./#/exam');
  await page.getByRole('button', { name: 'Bắt đầu thi', exact: true }).click();
  await page.locator('.options label').first().click();
  await page.locator('.question-nav .flag').click();
  await page.locator('.exam-remaining button').first().click();
  await expect(page.locator('.exam-bar')).toContainText('Câu 2 / 20');
  await page.locator('.exam-remaining button').last().click();
  await expect(page.locator('.exam-bar')).toContainText('Câu 1 / 20');
  await expect(page.locator('.options input').first()).toBeChecked();
});
