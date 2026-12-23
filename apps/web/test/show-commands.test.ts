import { describe, expect, it } from 'vitest';
import { CliSession, createDevice, createShell, IosDevice, isCliError, LABS, LabRun, PBQ_BANK, QUESTION_BANK, type LabDefinition } from '@ccna-sim/engine';
import briefingsVi from '../src/features/academy/briefingsVi.json';
import steps from '../src/features/academy/labSteps.json';
import { pathLabs } from '../src/features/academy/pathLabs';
import pdf from '../src/features/academy/pdfQuestionsData.json';
import translations from '../src/features/academy/questionTranslations.json';

/** A `show` command that a lesson or a question names must exist on the simulated devices. */

const strings = (x: unknown): string[] => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);
const IS_SHOW = /^(?:do )?sh(?:ow)? [a-z0-9 /.:*-]+$/i;
const shows = (texts: string[]) => {
  const inCode = texts.flatMap((t) => [...t.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!.trim()));
  return new Set([...inCode, ...texts].filter((t) => IS_SHOW.test(t)).map((t) => t.replace(/^do /i, '')));
};
const privileged = { loggedIn: true, privilege: 15 };

describe('show commands named in the lessons', () => {
  const check = (labs: readonly LabDefinition[]) => {
    const bad: string[] = [];
    let typed = 0;
    for (const lab of labs) {
      const run = new LabRun(lab);
      run.applySolution();
      run.settle(5);
      const texts = [lab.briefing, ...strings(lab.objectives), (briefingsVi as Record<string, string>)[lab.id] ?? '', ...strings((steps as Record<string, unknown>)[lab.id])];
      for (const c of shows(texts)) {
        typed++;
        const taken = [...run.topology.devices.values()].some((d) => {
          const out = (d instanceof IosDevice ? new CliSession(d, privileged) : createShell(d)).execute(c);
          return !isCliError(out) && !/not found|not recognized|Incorrect/i.test(out);
        });
        if (!taken) bad.push(`${lab.id}: ${c}`);
      }
    }
    expect(bad).toEqual([]);
    expect(typed).toBeGreaterThan(20);
  };
  it('labs by topic', () => check(LABS), 120_000);
  it('labs of the path', () => check([...pathLabs.vi, ...pathLabs.en]), 120_000);

  it('questions and exam tasks', () => {
    const devices = (['router', 'switch', 'firewall'] as const).map((k) => createDevice(k, 'X') as IosDevice);
    const all = [...shows(strings([QUESTION_BANK, PBQ_BANK, pdf, translations]))];
    expect(all.length).toBeGreaterThan(20);
    expect(all.filter((c) => devices.every((d) => isCliError(new CliSession(d, privileged).execute(c))))).toEqual([]);
  });
});
