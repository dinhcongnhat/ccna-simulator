import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LabRun, isComplete, type Shell } from '@ccna-sim/engine';
import { openConsole, toLab, type BookDesk, type BookNet } from '../src/features/academy/bookDesk';
import catalog from '../src/features/academy/textbooks.json';

const folder = new URL('../src/features/academy/books/', import.meta.url);
const files = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
const read = (file: string): BookDesk => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));

describe('textbook catalog', () => {
  it('lists every chapter once, with its console file', () => {
    expect(catalog.map((b) => b.file).sort()).toEqual(files.map((f) => `ONL-${f.slice(0, -5)}.pdf`));
    expect(catalog).toHaveLength(52);
    expect(catalog.reduce((n, b) => n + b.pages, 0)).toBeGreaterThan(2207);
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
