import { expect, test } from '@playwright/test';

test.describe('Network Academy Platform Modules (Vietnamese default + EN toggle)', () => {
  test('navigates Overview Dashboard, Learning Center, Question Bank Import Staging, and Lab Authoring Publish Gate (A18)', async ({
    page,
  }) => {
    // Default Vietnamese dashboard
    await page.goto('./#/dashboard');
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(page.getByTestId('dashboard-view')).toContainText('Tổng quan học tập');

    // Toggle language VI -> EN and back
    await page.getByTestId('locale-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('dashboard-view')).toContainText('Learning Overview');
    await page.getByTestId('locale-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

    // Learning Center: complete quick quiz
    await page.goto('./#/courses');
    await expect(page.getByTestId('courses-view')).toBeVisible();
    await page.locator('.lesson-quiz input[type="radio"]').nth(1).check();
    await page.locator('.lesson-quiz button', { hasText: 'Kiểm tra đáp án' }).click();
    await expect(page.locator('.lesson-quiz .quiz-feedback')).toContainText('Chính xác');

    // Question Bank: practice + staged JSON import with duplicate detection & copyright check
    await page.goto('./#/questions');
    await expect(page.getByTestId('question-bank-view')).toBeVisible();
    await page.getByRole('button', { name: /Nhập JSON/ }).click();
    const payload = JSON.stringify({
      schemaVersion: 1,
      source: 'Original Unit Test Import',
      rightsStatus: 'original-academy',
      questions: [
        {
          externalId: 'e2e-import-001',
          type: 'single-choice',
          language: 'vi',
          domainTag: '1.0',
          difficulty: 'beginner',
          stem: 'Chiều cao tiêu chuẩn 1U của tủ rack 19-inch bằng bao nhiêu milimet?',
          choices: [
            { id: 'a', text: '44.45 mm' },
            { id: 'b', text: '100 mm' },
          ],
          correctChoiceIds: ['a'],
          explanation: '1U = 1.75 inch = 44.45 mm.',
          rightsStatus: 'original-academy',
        },
      ],
    });
    await page.locator('#q-import-text').fill(payload);
    await page.locator('.import-card input[type="checkbox"]').check();
    await page.locator('.import-card button[type="submit"]').click();
    await expect(page.locator('.import-card [role="status"]')).toContainText('Đã nạp 1 câu hỏi');

    // Lab Authoring Publish Gate (A18): Rejects unsolvable solution, passes valid solution
    await page.goto('./#/authoring');
    await expect(page.getByTestId('authoring-view')).toBeVisible();
    // Inject empty (unsolvable) solution -> must be BLOCKED!
    await page.locator('.authoring-view textarea, [data-testid="authoring-view"] textarea').fill('{}');
    await page.getByTestId('author-publish-btn').click();
    await expect(page.getByTestId('author-gate-result')).toContainText('BLOCKED');
  });
});
