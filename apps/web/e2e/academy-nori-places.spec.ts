import { expect, test, type Page } from '@playwright/test';
import { sampleBook } from './fixtures/book';
import { chip, fits, serve } from './nori';

// Every place with an exercise has the same button, and Nori gets what is on the screen there.
// NORI_SHOTS=<folder> keeps a picture of each place; NORI_SIZE and NORI_THEME choose the window.
const shots = process.env.NORI_SHOTS;
const [width, height] = (process.env.NORI_SIZE ?? '1280x560').split('x').map(Number) as [number, number];
const theme = process.env.NORI_THEME;
if (shots) test.use({ deviceScaleFactor: width < 700 ? 2 : 1.5 });

interface Place {
  name: string;
  hash: string;
  open?: (page: Page) => Promise<void>;
  button: string;
  action: string;
  place: string;
  has: (string | RegExp)[];
}

const book = async (page: Page) => {
  await page.route('**/api/v1/textbooks/*', (r) => r.fulfill({ contentType: 'application/pdf', body: sampleBook(50) }));
  await expect(page.locator('dialog.doc-reader .flip-surface, dialog.doc-reader canvas').first()).toBeVisible({ timeout: 15_000 });
};

const PLACES: Place[] = [
  { name: 'sandbox', hash: '#/', button: 'sandbox-ask-ai', action: 'diagnose', place: 'sandbox', has: ['R1', 'interface'] },
  { name: 'lab', hash: '#/labs/router-basics', button: 'lab-ask-nori', action: 'next', place: 'lab', has: ['FAILED', 'R1'] },
  {
    name: 'my lab',
    hash: '#/my-labs',
    open: async (page) => {
      await page.getByTestId('mylab-new').click();
      await page.getByLabel('Tên lab').fill('Lab của mình');
      await page.getByTestId('mylab-create-submit').click();
      await expect(page).toHaveURL(/#\/my-labs\/local-/);
      await page.getByTestId('add-pc-btn').click();
      await expect(page.locator('.react-flow__node')).toHaveCount(1);
    },
    button: 'sandbox-ask-ai',
    action: 'diagnose',
    place: 'mylab',
    has: ['Lab của mình', 'PC1'],
  },
  { name: '3d room', hash: '#/datacenter?lab=rack-42u', button: 'dc-ask-nori', action: 'diagnose', place: 'datacenter', has: ['PP1', 'R1'] },
  {
    name: 'question bank',
    hash: '#/questions',
    open: async (page) => { await page.getByTestId('open-pdf-bank').click(); await page.getByTestId('practice-start').click(); },
    button: 'qbank-ask-nori',
    action: 'hint',
    place: 'question',
    has: [/A[.)]/],
  },
  {
    name: 'pbq',
    hash: '#/pbq',
    open: async (page) => {
      await page.getByRole('button', { name: /chi nhánh.*OSPF|OSPF.*chi nhánh|Add a branch router to OSPF/ }).first().click();
      await page.getByRole('tab', { name: 'R3' }).click();
    },
    button: 'pbq-ask-nori',
    action: 'hint',
    place: 'pbq',
    has: ['R3', 'OSPF'],
  },
  {
    name: 'path unit',
    hash: '#/courses',
    open: async (page) => {
      await page.locator('.stage-card').nth(1).click();
      await page.locator('.mark-review > summary').first().click();
    },
    button: 'unit-ask-nori',
    action: 'explain',
    place: 'lesson',
    has: [/## /],
  },
  { name: 'textbook', hash: '#/textbooks/ONL-1-01.pdf', open: book, button: 'book-ask-nori', action: 'explain', place: 'book', has: ['# Textbook:', '## Page'] },
  {
    name: 'book lab',
    hash: '#/textbooks/ONL-1-01.pdf',
    open: async (page) => {
      await book(page);
      await page.locator('dialog.doc-reader select').selectOption('36');
      await page.locator('dialog.doc-reader .read-lab').click();
      await expect(page.getByTestId('book-lab')).toBeVisible();
    },
    button: 'book-ask-nori',
    action: 'next',
    place: 'booklab',
    has: ['running-config'],
  },
];

for (const p of PLACES) {
  test(`Nori knows the ${p.name}`, async ({ page }) => {
    // Labs of one's own stay in the browser for a guest, who brings a key.
    const guest = p.name === 'my lab';
    const { asked } = await serve(page, { signedIn: !guest, ownKey: guest });
    if (theme) await page.addInitScript((t) => localStorage.setItem('academy:appearance', t), theme);
    await page.setViewportSize({ width, height });
    if (p.name.includes('book')) await page.route('**/api/v1/textbooks/*', (r) => r.fulfill({ contentType: 'application/pdf', body: sampleBook(50) }));
    await page.goto(`./${p.hash}`);
    await p.open?.(page);
    // On a phone the diagram and the console share the tab bar, and Nori has a tab there.
    const tab = width <= 640 && ['sandbox', 'my lab'].includes(p.name);
    const menu = width <= 470 && p.name === '3d room';
    if (menu) await page.getByTestId('dc-more-btn').click();
    const button = page.getByTestId(tab ? 'pane-nori' : menu ? 'dc-nori-item' : p.button).first();
    await expect(button).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/${p.name}-0.png` });
    await button.click();
    await fits(page);
    if (shots) await page.screenshot({ path: `${shots}/${p.name}-1.png` });
    await chip(page, p.action).click();
    await expect(page.getByTestId('nori-assistant')).toHaveCount(1);
    if (shots) await page.screenshot({ path: `${shots}/${p.name}-2.png` });
    await fits(page);
    const { body } = asked[0]!;
    expect(body).toMatchObject({ place: p.place, action: p.action });
    for (const text of p.has) expect(body.context).toMatch(typeof text === 'string' ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : text);
    if (process.env.NORI_CONTEXT) console.log(`=== ${p.name}\n${body.context.slice(0, 1500)}`);
    await page.getByTestId('nori-close').click();
    await expect(page.getByTestId('nori-panel')).toHaveCount(0);
  });
}
