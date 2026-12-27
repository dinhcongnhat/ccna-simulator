import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LabRun, isComplete, type Shell } from '@ccna-sim/engine';
import { openConsole, toLab, type BookDesk, type BookNet } from '../src/features/academy/bookDesk';
import { edition, placeIn } from '../src/features/academy/chapters';
import catalog from '../src/features/academy/textbooks.json';

const folder = new URL('../src/features/academy/books/', import.meta.url);
const files = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
const read = (file: string): BookDesk => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));

describe('textbook catalog', () => {
  it('lists every chapter once, with its console file', () => {
    expect([true, false].flatMap((vi) => catalog.map((b) => edition(b, vi).desk.slice(8))).sort()).toEqual(files);
    expect(catalog).toHaveLength(56);
    for (const pages of ['pages', 'enPages'] as const) expect(catalog.reduce((n, b) => n + b[pages], 0)).toBeGreaterThan(2207);
  });
  it('has the same networks, labs and checks in both languages', () => {
    // Names and texts differ. What is built and what is graded must not.
    const shape = (net: BookNet) => ({
      id: net.id,
      difficulty: net.difficulty,
      minutes: net.minutes,
      devices: net.topology.devices.map((d) => d.kind),
      cables: net.topology.links.length,
      checks: net.objectives.map((o) => o.check.type),
      steps: (net.steps ?? []).map((s) => s.cmds.map(([, lines]) => lines.length)),
    });
    for (const book of catalog) {
      const [vi, en] = [true, false].map((l) => read(edition(book, l).desk.slice(8)));
      expect([...en!.labs, ...en!.nets].map(shape), book.file).toEqual([...vi!.labs, ...vi!.nets].map(shape));
    }
  });
  it('keeps the place of a reader who changes the language', () => {
    const book = { file: 'ONL-1-01.pdf', pages: 40, enPages: 50 };
    const mark = (position: number, updatedAtUtc: string, completed = false) => ({ position, furthest: position, completed, updatedAtUtc });
    const marks = { 'book:ONL-1-01.pdf': mark(20, '2026-12-27T01:00:00Z') };
    expect(placeIn(marks, book, true)).toMatchObject({ position: 20 });
    expect(placeIn(marks, book, false)).toMatchObject({ position: 25, completed: false });
    const both = { ...marks, 'book:ONL-1-01-en.pdf': mark(50, '2026-12-27T02:00:00Z', true) };
    expect(placeIn(both, book, true)).toMatchObject({ position: 40, furthest: 40, completed: true });
    expect(placeIn({}, book, false)).toBeUndefined();
  });
  it('has a picture for every chapter icon', () => {
    const glyphs = readFileSync(new URL('../src/components/Glyph.tsx', import.meta.url), 'utf8');
    for (const icon of new Set(catalog.map((b) => b.icon))) expect(glyphs, icon).toMatch(new RegExp(`^\\s+${icon}:`, 'm'));
  });
});

const cmdsOf = (net: BookNet) => (net.steps ?? []).flatMap((s) => s.cmds);

/** Types the printed steps of a lab, as a reader does, and lets time pass between them. */
function follow(net: BookNet): LabRun {
  const run = new LabRun(toLab(net));
  const shells = new Map<string, Shell>();
  for (const { cmds } of net.steps ?? []) {
    for (const [device, lines] of cmds) {
      if (!shells.has(device)) shells.set(device, openConsole(run, device, cmdsOf(net)));
      const shell = shells.get(device)!;
      for (const line of lines) shell.execute(line === '<enter>' ? '' : line);
    }
    run.settle(60);
  }
  net.objectives.forEach(({ check }, i) => check.type === 'quiz' && run.answers.set(i, check.answer));
  return run;
}

describe.each(files)('labs of %s', (file) => {
  it.each(read(file).labs.map((lab) => [lab.id, lab] as const))('%s is open at first and solved by its steps', { timeout: 60_000 }, (_id, lab) => {
    expect(isComplete(new LabRun(toLab(lab)).grade({ probes: true }))).toBe(false);
    const open = follow(lab)
      .grade({ probes: true })
      .filter((r) => r.status !== 'pass')
      .map((r) => `${r.objective.text}: ${r.detail}`);
    expect(open).toEqual([]);
  });
});
