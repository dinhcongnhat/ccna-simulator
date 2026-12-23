import { describe, it, expect } from 'vitest';
import { LabRun, isComplete, LABS } from '@ccna-sim/engine';
import { pathLabs } from '../src/features/academy/pathLabs';
import { pathStages } from '../src/features/academy/pathStages';

describe('CCNA public path', () => {
  it('shares the same 83 visible lab IDs across all stages and both languages', () => {
    const ids = (locale: 'vi' | 'en', hidden: string[] = []) =>
      pathStages(locale, hidden).flatMap((stage) => stage.labs.map((lab) => lab.id));
    const all = ids('vi');
    expect(all).toHaveLength(83);
    expect(new Set(all).size).toBe(83);
    expect(ids('en')).toEqual(all);
    const hidden = ['dhcp-server', 'sl-dev-cli-004'];
    expect(ids('vi', hidden)).toEqual(all.filter((id) => !hidden.includes(id)));
    expect(ids('vi', hidden)).toHaveLength(81);
  });
  it('uses the same distinct IDs and rules in both locales', () => {
    expect(new Set(pathLabs.vi.map((l) => l.id)).size).toBe(70);
    expect(pathLabs.vi.map((l) => l.id)).toEqual(pathLabs.en.map((l) => l.id));
  });
  for (const lab of pathLabs.vi)
    it(lab.id, () => {
      const run = new LabRun(lab);
      expect(isComplete(run.grade({ probes: true }))).toBe(false);
      run.applySolution();
      run.settle(5);
      expect(
        run
          .grade({ probes: true })
          .filter((r) => r.status !== 'pass')
          .map((r) => r.detail),
      ).toEqual([]);
    });
});

import { concepts, reading } from '../src/features/academy/foundations';
import bank from '../src/features/academy/knowledge.json';
import data from '../src/features/academy/pathData.json';
it('covers every public foundation unit with a bilingual self-check and a playable knowledge check', () => {
  expect(data.units).toHaveLength(39);
  expect(data.units.flatMap((u) => u.activities)).toHaveLength(123);
  expect(Object.values(bank).flat()).toHaveLength(196);
  for (const unit of data.units) {
    const [note, related] = reading[unit.url.split('/').at(-1)!]!;
    expect(note.length).toBeGreaterThan(40);
    if (related) expect([...LABS, ...pathLabs.vi].some((l) => l.id === related)).toBe(true);
    expect(concepts[unit.url.split('/').at(-1)!]).toBeTruthy();
    const keys = unit.activities.map((a) => a.url).filter((url) => Object.hasOwn(bank, url));
    expect(keys).toHaveLength(1);
    for (const question of bank[keys[0] as keyof typeof bank]) {
      expect(question.choices[question.answer]).toBeTruthy();
      expect(question.note).toBeTruthy();
    }
  }
});

import steps from '../src/features/academy/labSteps.json';
import briefings from '../src/features/academy/briefingsVi.json';
import { getLabVi } from '../src/features/academy/ccnaLabsVi';
it('has matching, distinct bilingual steps with identical CLI literals in every path lab', () => {
  expect(Object.keys(steps).sort()).toEqual(data.lessons.map((l) => l.id).sort());
  for (const [i, vi] of pathLabs.vi.entries()) {
    const en = pathLabs.en[i]!;
    expect(vi.topology).toEqual(en.topology);
    expect(vi.solution).toEqual(en.solution);
    expect(vi.briefing).not.toBe(vi.summary);
    const actions = vi.briefing.split('\n');
    expect(actions).toHaveLength(3);
    expect(en.briefing.split('\n')).toHaveLength(actions.length);
    for (const [j, action] of actions.entries()) {
      const other = en.briefing.split('\n')[j]!;
      expect(action).not.toEqual(other);
      expect(action.match(/`[^`]+`/g), vi.id).toEqual(other.match(/`[^`]+`/g));
    }
  }
});
it('covers each built-in lab with a Vietnamese title and separate numbered instructions', () => {
  expect(Object.keys(briefings).sort()).toEqual(LABS.map((l) => l.id).sort());
  for (const lab of LABS) {
    expect(getLabVi(lab.id)?.titleVi).toBeTruthy();
    const text = briefings[lab.id as keyof typeof briefings];
    expect(text).toContain('\n2. ');
    expect(text).not.toBe(getLabVi(lab.id)?.summaryVi);
  }
});
