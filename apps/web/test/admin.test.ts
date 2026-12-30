import { describe, expect, it } from 'vitest';
import { ceiling, filled, weekly } from '../src/features/admin/charts';
import { edition, placeIn, bookTitle } from '../src/features/academy/chapters';
import { shelf } from '../src/features/academy/library';
import { viewName } from '../src/services/analytics';
import { siteLabId } from '../src/state/customContent';

describe('the name a view is counted under', () => {
  it('names public views', () => {
    const names = { '': 'home', '#/home': 'home', '#/': 'sandbox', '#/labs': 'labs', '#/labs/ospf-basic?x=1': 'labs/ospf-basic', '#/textbooks/ONL-1-01.pdf': 'textbooks/onl-1-01', '#/textbooks/term-2': 'textbooks', '#/courses/cli': 'courses/cli' };
    for (const [hash, name] of Object.entries(names)) expect(viewName(hash), hash).toBe(name);
  });
  it('never carries what is private', () => {
    for (const hash of ['#/reset-password?token=secret', '#/auth/callback?code=secret', '#/admin/users', '#/authoring', '#/anything/else']) expect(viewName(hash), hash).toBeUndefined();
    expect(viewName('#/packet-tracer-alternative')).toBe('packet-tracer-alternative');
    expect(viewName('#/exam/0b8c2c1e-aaaa')).toBe('exam/attempt');
    expect(viewName('#/my-labs/0b8c2c1e-aaaa')).toBe('my-labs/open');
    expect(viewName('#/labs/my-lab-of-nam-x1')).toBe('my-labs/open');
    expect(viewName('#/login?next=%23%2Faccount&error=a')).toBe('login');
  });
  it('fits what the server accepts', () => {
    for (const hash of ['', '#/', '#/labs/' + 'a_B'.repeat(60), '#/textbooks/doc-0123.pdf']) expect(viewName(hash)).toMatch(/^[a-z0-9][a-z0-9/-]{0,79}$/);
  });
});

describe('charts', () => {
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), value: 1 }));
  it('has a round top that covers the value', () => {
    expect([0, 3, 7, 11, 41, 100, 101].map(ceiling)).toEqual([4, 4, 10, 20, 50, 100, 200]);
  });
  it('joins days into weeks without losing any', () => {
    expect(weekly(days(90))).toHaveLength(90);
    const weeks = weekly(days(365));
    expect(weeks).toHaveLength(53);
    expect(weeks.reduce((n, w) => n + w.value, 0)).toBe(365);
    expect(weeks.at(-1)!.value).toBe(7);
  });
  it('fills the days Google leaves out, not those after the last', () => {
    expect(filled([{ day: '2026-12-30', value: 2 }, { day: '2026-12-27', value: 5 }]).map((p) => p.value)).toEqual([5, 0, 0, 2]);
    expect(filled([])).toEqual([]);
  });
});

describe('the shelf administrators changed', () => {
  const doc = { file: 'doc-1.pdf', vi: 'Tài liệu', en: '', term: 2, pages: 9 };
  const books = shelf({ hidden: { book: ['ONL-1-01.pdf'] }, titles: { 'ONL-1-02.pdf': { vi: 'Tên mới', en: '' } }, documents: [doc] });
  it('hides, renames and adds', () => {
    expect(books.some((b) => b.file === 'ONL-1-01.pdf')).toBe(false);
    expect(books.find((b) => b.file === 'ONL-1-02.pdf')).toMatchObject({ title: 'Tên mới', en: 'Meeting the command line' });
  });
  it('reads one file in both languages', () => {
    const added = books.at(-1)!;
    expect(edition(added, false)).toMatchObject({ file: 'doc-1.pdf', pages: 9 });
    expect(bookTitle(added, false)).toBe('Tài liệu');
    const mark = { position: 4, furthest: 5, completed: false, updatedAtUtc: '2026-12-27T00:00:00Z' };
    expect(placeIn({ 'book:doc-1.pdf': mark }, added, false)).toMatchObject({ position: 4, furthest: 5 });
  });
});

it('gives a lab an address the server accepts', () => {
  for (const title of ['Định tuyến động: OSPF & đường dự phòng', '!!!', 'x'.repeat(200)]) expect(siteLabId(title)).toMatch(/^adm-[a-z0-9-]{1,80}$/);
  expect(siteLabId('Đường đi')).toMatch(/^adm-duong-di-/);
});
