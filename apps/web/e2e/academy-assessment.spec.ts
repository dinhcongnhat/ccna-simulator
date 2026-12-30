import { expect, test } from '@playwright/test';

test('quick exam interleaves a graded lab and restores configuration after reload', async ({ page }) => {
  await page.goto('./#/exam');
  await page.getByRole('button', { name: 'Bắt đầu thi' }).click();
  await expect(page.locator('.course-tabs')).toHaveCount(0);
  await page.locator('.question-grid button').nth(4).click();
  await page.locator('.question-nav .primary').click();
  const desk = page.locator('.lab-desk');
  await expect(desk).toContainText('SW1');
  await desk.getByText('Chấm lab').click();
  await expect(desk.locator('footer')).not.toContainText('4/4');
  await desk.locator('textarea').focus();
  for (const line of [
    'conf t',
    'vlan 30',
    'name SALES',
    'int range g0/1 - 2',
    'switchport mode access',
    'switchport access vlan 30',
    'end',
  ]) {
    await page.keyboard.insertText(line);
    await page.keyboard.press('Enter');
  }
  await desk.getByText('Chấm lab').click();
  await expect(desk.locator('footer')).toContainText('4/4');
  await page.locator('.step-foot .btn-primary').click();
  await expect(page.locator('.exam-bar')).toContainText('Câu 6 / 20');
  await page.reload();
  await page.locator('.assessment-labs button').first().click();
  await desk.getByText('Chấm lab').click();
  await expect(desk.locator('footer')).toContainText('4/4');
  page.on('dialog', (d) => d.accept());
  await page.locator('.exam-bar').getByText('Nộp bài').click();
  await expect(page.locator('.exam-results')).toContainText('SALES · 4/4');
});

test('question practice opens the CLI between questions, with switchable device tabs', async ({ page }) => {
  await page.goto('./#/questions');
  await page.getByTestId('open-pdf-bank').click();
  await page.getByTestId('practice-all').click();
  await page.getByTestId('practice-labs').check();
  await page.getByTestId('practice-start').click();
  await page.getByTestId('qbank-jump-btn').click();
  await page.locator('.qbank-jump-btn').nth(4).click();
  await page.getByRole('button', { name: /Câu sau/ }).click();
  await expect(page.locator('.desk-right textarea')).toBeAttached();
  await page.locator('.desk-right').getByText('PC-A').click();
  await expect(page.locator('.desk-right [aria-pressed=true]')).toHaveText('PC-A');
  await page.locator('.step-foot .btn-primary').click();
  await expect(page.getByTestId('qbank-jump-btn')).toContainText('6 / 246');
});
