// Run against the local Vite server after generating ccna-preview.
import { chromium, expect } from '@playwright/test';

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH });
try {
  const page = await browser.newPage({ baseURL: 'http://localhost:5173/' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('./#/questions');
  const folders = page.locator('.doc-folders button');
  await expect(folders).toHaveCount(9, {timeout:15000});
  await expect(page.locator('.qbank-stem,.doc-practice')).toHaveCount(0);
  for (let i = 0; i < 7; i++) {
    await folders.nth(i).click();
    const practice = page.locator('.doc-practice');
    await expect(practice).toContainText('Phần ' + (i + 5));
    await expect(practice.locator('option')).toHaveCount([51,33,54,82,107,95,82][i]);
    const choices = practice.locator('.doc-text button[aria-pressed], .doc-tools button[aria-pressed]');
    if (i === 0) {
      await choices.nth(3).click();
      await choices.nth(1).click();
    } else {
      await choices.first().click();
    }
    await practice.getByText('Kiểm tra', { exact: true }).click();
    await expect(practice).toContainText(i === 0 ? 'Đúng 1/1' : '/1 câu đã chấm');
    if (i === 0) {
      await practice.locator('select').selectOption('1');
      await practice.getByText('Xem đáp án').click();
      await expect(practice).toContainText('Đúng 1/1');
    }
    await expect.poll(() => practice.locator('.doc-scan img').evaluateAll(imgs =>
      imgs.length > 0 && imgs.every(img => img.naturalWidth > 0))).toBe(true);
    if (i === 0) {
      await practice.locator('select').selectOption('4');
      await practice.getByRole('button',{name:/Sau →/}).click();
      await expect(practice.locator('.lab-desk textarea')).toBeAttached();
      await practice.locator('.step-foot .btn-primary').click();
      await expect(practice.locator('select')).toHaveValue('5');
    }
    await practice.getByText('← Kho đề').click();
  }
  await page.goto('./#/courses');
  const terms = page.locator('.doc-library .doc-tools').first().locator('button');
  for (let i = 0; i < 3; i++) {
    await terms.nth(i).click();
    const books = page.locator('.doc-grid button');
    await expect(books).toHaveCount([17,16,14][i]);
    expect((await books.allTextContents()).every(title=>title.startsWith('Học phần '))).toBe(true);
    await page.getByTestId('locale-toggle').click();
    expect((await books.allTextContents()).every(title=>title.startsWith('Module '))).toBe(true);
    await page.getByTestId('locale-toggle').click();
    await books.first().click();
    await page.waitForFunction(() => document.querySelector('dialog canvas')?.width === 2160);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(count => Object.keys(localStorage).filter(k =>
       k.startsWith('ebook:') && localStorage[k] === '2').length === count, i+1, {timeout:10000});
    await page.keyboard.press('Escape');
    await books.first().click();
    await expect(page.locator('dialog select')).toHaveValue('2');
    await page.keyboard.press('Escape');
  }
  await page.goto('./#/labs');
  await page.locator('.doc-library summary').click();
  for (let i = 0; i < 3; i++) {
    await terms.nth(i).click();
    const links = page.locator('.doc-links a');
    await expect(links).toHaveCount([41,33,32][i]);
    const vi = await links.allTextContents();
    await page.getByTestId('locale-toggle').click();
    const en = await links.allTextContents();
    expect(vi.every((name,n)=>name!==en[n])).toBe(true);
    await page.getByTestId('locale-toggle').click();
    const [download] = await Promise.all([page.waitForEvent('download'),links.first().click()]);
    expect(await download.failure()).toBeNull();
  }
  expect(errors).toEqual([]);
  console.log('Verified 7 sets, scoring, 3 readers with resume, 3 lab downloads');
} finally {
  await browser.close();
}
