import { expect, test } from '@playwright/test';

const definition = (hostname: string, note = '') =>
  JSON.stringify({ id: 'x', title: 'Old lab', summary: note, briefing: '', domain: '2.0', difficulty: 1, kind: 'guided', blueprint: [], solution: {}, objectives: [], topology: { devices: [{ hostname, kind: 'pc', at: [0, 0] }], links: [] } });

test('labs that an earlier release kept in localStorage are still there, with their versions', async ({ page }) => {
  const when = '2026-11-01T08:00:00.000Z';
  const version = (revision: number, name: string) => ({ revision, note: `v${revision}`, deviceCount: 1, linkCount: 0, createdAtUtc: when, definitionJson: definition(name) });
  await page.addInitScript(
    (labs) => localStorage.getItem('cnetlab:my-labs:v1') ?? localStorage.setItem('cnetlab:my-labs:v1', labs),
    JSON.stringify([{ id: 'local-old', title: 'Kept from before', description: '', tags: '', definitionJson: definition('PCNEW'), deviceCount: 1, linkCount: 0, revision: 2, createdAtUtc: when, updatedAtUtc: when, lastOpenedAtUtc: null, versions: [version(2, 'PCNEW'), version(1, 'PCOLD')], activity: [] }]),
  );
  await page.goto('./#/my-labs');
  await page.getByText('Kept from before').first().click();
  await expect(page.locator('.device-node')).toContainText('PCNEW');
  await page.goto('./#/my-labs');
  await expect(page.getByText('Kept from before')).toHaveCount(1);
  // Not taken over a second time, and gone for good once deleted.
  await page.reload();
  await expect(page.getByText('Kept from before')).toHaveCount(1);
  const versions = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const open = indexedDB.open('NetworkAcademyDB_v1');
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    return new Promise<string[]>((done) => {
      const all = db.transaction('guestLabVersions').objectStore('guestLabVersions').getAll();
      all.onsuccess = () => done((all.result as { definitionJson: string }[]).map((v) => (JSON.parse(v.definitionJson) as { topology: { devices: { hostname: string }[] } }).topology.devices[0]!.hostname));
    });
  });
  expect(versions.sort()).toEqual(['PCNEW', 'PCOLD']);
});

test('a guest lab keeps megabytes of files on its computers, more than localStorage could hold', async ({ page }) => {
  test.slow();
  const id = (s: string) => page.getByTestId(s);
  await page.goto('./#/my-labs');
  await id('mylab-new').click();
  await page.getByLabel(/Lab name/).fill('Large files');
  await id('mylab-create-submit').click();
  await id('add-pc-btn').click();
  await page.locator('.pc-screen').click();
  await id('pc-app-files').click();
  const film = (name: string) => ({ name, mimeType: 'video/mp4', buffer: Buffer.alloc(2 * 1024 * 1024, 7) });
  await id('file-import').setInputFiles([film('a.mp4'), film('b.mp4'), { name: 'big.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) }]);
  await expect(page.locator('.explorer-status')).toContainText('1 files imported');
  await expect(page.locator('.explorer-status')).toContainText('2 left out: b.mp4, big.mp4');
  await page.getByRole('button', { name: 'Data (D:)' }).click();
  await id('file-import').setInputFiles([film('c.mp4'), { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<p>' + 'x'.repeat(1_000_000)) }]);
  await expect(page.locator('.explorer-status')).toContainText('2 files imported');
  await id('devcfg-close-btn').click();
  await expect(page.locator('.mylab-save-state')).toContainText('Saved', { timeout: 20000 });
  await page.reload();
  await page.locator('.pc-screen').click();
  await id('pc-app-computer').click();
  await expect(page.locator('.explorer-drives').first()).toContainText(/1[.,]4 MB free of 5 MB|1[.,]3 MB free of 5 MB/);
  await page.getByRole('button', { name: 'Data (D:)' }).first().click();
  await expect(page.locator('.share-list')).toContainText('page.html');
});
