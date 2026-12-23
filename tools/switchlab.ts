// Offline staging only. Use with permission for public CCNA content.
// node --experimental-strip-types tools/switchlab.ts /path/outside/webroot [exam]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const out = resolve(process.argv[2] || '.ui-check/switchlab');
mkdirSync(out, { recursive: true, mode: 0o700 });
const origin = 'https://switchlab.dev';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(12000);
const save = (name: string, data: unknown) => {
  const path = join(out, name + '.json');
  writeFileSync(path + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(path + '.tmp', path);
};
const text = () => page.locator('body').innerText();
async function open(path: string) {
  const url = new URL(path, origin);
  if (url.origin !== origin || !/^\/(dashboard|lab\/|network-foundations\/|activity\/|exams\/ccna|learning-paths\/ccna)/.test(url.pathname))
    throw Error('Outside source scope');
  await delay(1100);
  const r = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25000 });
  if (!r?.ok() || new URL(page.url()).origin !== origin) throw Error('Source returned ' + r?.status());
  if (await page.getByRole('button', { name: 'Decline', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Decline', exact: true }).click();
}
const links = (selector: string) =>
  page.locator(selector).evaluateAll((nodes) =>
    nodes.map((n) => ({
      url: n.getAttribute('href')!,
      access: (n as HTMLElement).innerText.trim(),
      description: (n.closest('article') ?? n.parentElement?.parentElement?.parentElement)?.innerText?.slice(0, 800),
    })),
  );
async function inventory() {
  await open('/learning-paths/ccna');
  await page
    .getByRole('button', { name: /CLI operations/i })
    .first()
    .waitFor();
  const sections = await page.locator('button[aria-expanded=false]').all();
  for (const section of sections.reverse()) if (await section.isVisible()) await section.click();
  save('outline', await links('a[href*="stage="]'));
  await open('/dashboard?path=ccna');
  const inventory = [];
  for (const name of [
    'Meet the CLI',
    'Learn Network Foundations',
    'Learn Switching',
    'Learn Routing',
    'Learn Network Security',
    'Learn Automation',
    'Final CCNA Capstone',
  ]) {
    await page
      .getByRole('button', { name: new RegExp(name, 'i') })
      .first()
      .click();
    await page.waitForFunction(
      (title) =>
        document.body.innerText.toLowerCase().split('reset')[0]?.split('course stages').at(-1)?.includes(title.toLowerCase()) &&
        document.body.innerText.toLowerCase().includes('reset'),
      name,
    );
    await page
      .waitForFunction(
        (title) => Array.from(document.querySelectorAll('h1,h2,h3')).some((n) => n.textContent?.trim().startsWith(title)),
        name,
        { timeout: 2500 },
      )
      .catch(() => {});
    const entries = await links('a[href^="/lab/"],a[href^="/network-foundations/"],a[href^="/sandbox?activity="]');
    console.log(name, entries.length, entries[0]?.url);
    inventory.push({ name, entries });
  }
  save('inventory', inventory);
  const report = [];
  for (const { name, entries } of inventory)
    for (const row of entries) {
      const id = row.url.split('?')[0]!.split('/').at(-1)!;
      let status = 'preview';
      if (/^start$|open section$/i.test(row.access) && /^[\w-]+$/.test(id))
        try {
          if (existsSync(join(out, id + '.json'))) status = 'cached';
          else {
            await open(row.url);
            await page
              .getByText(/^(scenario|reset section|member access required|lab not found|sign in to continue)$/i)
              .first()
              .waitFor();
            const body = await text();
            if (/Reset section/.test(body)) {
              save(id, { ...row, units: await links('a[href^="/network-foundations/"]') });
              status = 'section';
            } else if (
              /CHECK RESULTS|CHECKPOINT|CHECK OBJECTIVES|SUBMIT LAB/i.test(body) &&
              !/member access required|unlock this lab/i.test(body)
            ) {
              save(id, { ...row, body });
              status = 'staged';
            } else status = 'restricted';
          }
        } catch (error) {
          status = 'unavailable';
          console.warn(row.url, String(error).slice(0, 88));
        }
      report.push({ name, ...row, status });
      save('report', report);
    }
}
async function foundations() {
  const rows = [];
  for (const section of JSON.parse(readFileSync(join(out, 'inventory.json'), 'utf8'))[1].entries) {
    await open(section.url);
    await page.getByText('Reset section', { exact: true }).first().waitFor();
    const units = await links('a[href^="/network-foundations/"]');
    for (const unit of units) {
      try {
        await open(unit.url);
        await page.getByText('Reset unit', { exact: true }).first().waitFor({ timeout: 5000 });
        const activities = await links('a[href^="/activity/"]');
        rows.push({ section: section.url, unit, activities });
        save('foundations', rows);
      } catch {
        console.warn('Unavailable', unit.url);
      }
    }
  }
  await activitiesOf(rows);
}
async function activitiesOf(rows: { activities: { access: string; url: string }[] }[]) {
  for (const row of rows)
    for (const activity of row.activities) {
      if (existsSync(join(out, activity.url.split('/').at(-1) + '.json'))) continue;
      if (!/open activity/i.test(activity.access) || /preview|member access/i.test(activity.access)) continue;
      try {
        await open(activity.url);
        await page
          .getByText(
            /What you will learn|Ready to begin|Start quiz|Start practice|Start lesson|What you will practice|Start activity|Start check|Start lab|Reset lab|Start sandbox|Start simulation|Start trace|Section complete/i,
          )
          .first()
          .waitFor({ timeout: 5500 });
        const intro = await text();
        if (/member access required/i.test(intro)) continue;
        const screens = [intro];
        for (let i = 0; i < 16; i++) {
          const advance = page
            .getByRole('button', { name: /^(Start (lesson|quiz|check|practice|activity|module)|next|continue|next step)$/i })
            .first();
          if (!(await advance.isVisible()) || !(await advance.isEnabled())) break;
          await advance.click();
          await page.waitForFunction((prev) => document.body.innerText !== prev, screens.at(-1), { timeout: 2500 }).catch(() => {});
          const content = await text();
          if (screens.includes(content)) break;
          screens.push(content);
        }
        save(activity.url.split('/').at(-1)!, { ...activity, screens });
      } catch {
        console.warn('Could not open', activity.url);
      }
    }
}
// Public practice modules only. Use their visible Check answer / Try again controls.
async function foundationChecks() {
  const units = JSON.parse(readFileSync(join(out, 'foundations.json'), 'utf8'));
  const path = join(out, 'knowledge.json');
  const bank: Record<string, unknown[]> = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  for (const { activities } of units)
    for (const a of activities) {
      if (!/KNOWLEDGE CHECK/.test(a.access) || !/OPEN ACTIVITY/.test(a.access) || bank[a.url]) continue;
      try {
        await open(a.url);
        const btn = (name: RegExp) => page.getByRole('button', { name }).last();
        await btn(/^Start /i).click({ timeout: 6000 });
        const entries = [];
        for (let i = 0; i < 14; i++) {
          const screen = await text();
          if (/member access required|sign in to continue/i.test(screen)) break;
          const labels = page.locator('label:has(input[type=radio])');
          const choices = await labels.allInnerTexts();
          if (choices.length < 2 || !(await btn(/^Check answer$/i).isVisible())) break;
          const stem = screen.split(choices[0]!)[0]!.trim().split('\n').at(-1)!;
          const context = screen.split('KNOWLEDGE CHECK\n\n').at(-1)!.split(choices[0]!)[0]!.trim();
          let accepted = false;
          for (const [j, choice] of choices.entries()) {
            await labels.nth(j).click();
            await btn(/^Check answer$/i).click();
            const feedback = await text();
            if (!(await btn(/^Check answer$/i).isVisible())) {
              entries.push({ stem, context, choices, answer: j, note: feedback.split('KEEP THIS\n\n')[1]?.split('\n\n')[0] ?? '' });
              accepted = true;
              break;
            }
            if (!/try again|not yet/i.test(feedback)) break;
          }
          if (!accepted || !(await btn(/^Continue$/i).isVisible())) break;
          await btn(/^Continue$/i).click();
        }
        console.log(a.url, entries.length);
        if (entries.length) {
          bank[a.url] = entries;
          save('knowledge', bank);
        }
      } catch {
        console.warn('Unavailable', a.url);
      }
    }
}
async function exam() {
  await open('/exams/ccna');
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  await button('Start free exam').click();
  page.on('dialog', (d) => (/submit|next|return|continue|leave|forward|unanswered/i.test(d.message()) ? d.accept() : d.dismiss()));
  const items: string[] = [];
  for (let i = 1; i <= 100; i++) {
    await page
      .getByText(new RegExp('Item ' + i + ' of 100', 'i'))
      .first()
      .waitFor();
    let question = await text();
    if (await button('Topology & ports').isVisible()) {
      await button('Topology & ports').click();
      question += '\nDIAGRAM\n' + (await text()).split('REFERENCE WINDOW').at(-1);
      await page.keyboard.press('Escape');
    }
    items.push(question);
    save('exam-staging', items);
    await delay(1250);
    await button('Next').click();
  }
  const review = page.locator('summary').filter({ hasText: /^Item \d/ });
  await review.nth(99).waitFor({ state: 'attached' });
  const results: string[] = [];
  for (let i = 0; i < 100; i++) {
    const summary = review.nth(i);
    await summary.click();
    const row = summary.locator('..');
    await row.getByText('Open explanation and study references').click();
    await row
      .getByText(/Explanation · CCNA-/)
      .first()
      .waitFor();
    results.push(await row.innerText());
    save('exam-review', results);
    await delay(1100);
  }
}
try {
  if (process.argv[3] === 'checks') await foundationChecks();
  else if (process.argv[3] === 'activities') await activitiesOf(JSON.parse(readFileSync(join(out, 'foundations.json'), 'utf8')));
  else if (process.argv[3] === 'foundations') await foundations();
  else if (process.argv[3] === 'exam') await exam();
  else await inventory();
} finally {
  await browser.close();
}
