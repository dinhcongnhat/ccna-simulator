import { IosDevice, createShell, takesExecEverywhere, type LabDefinition, type LabRun, type LabTopology, type Objective, type Shell } from '@ccna-sim/engine';

export type Commands = [device: string, lines: string[]][];
export interface BookNet {
  id: string;
  title: string;
  topology: LabTopology;
  objectives: Objective[];
  difficulty: 1 | 2 | 3;
  minutes?: number;
  steps?: { title: string; text: string; cmds: Commands }[];
}
/** Pages of the book that go with a network. `step` counts from 1; 0 is the lab as a whole. */
export interface BookSpot {
  from: number;
  to: number;
  use: string;
  step?: number;
  cmds?: [string, string][];
}
export interface BookDesk {
  labs: BookNet[];
  nets: BookNet[];
  spots: BookSpot[];
}

/** The lab the engine runs for a network of the book. */
export const toLab = (net: BookNet): LabDefinition => ({
  id: net.id,
  title: net.title,
  domain: '1.0',
  blueprint: [],
  kind: 'guided',
  difficulty: net.difficulty,
  summary: '',
  briefing: '',
  topology: net.topology,
  objectives: net.objectives,
  solution: {},
});

/** A console as the book prints it: in privileged mode, unless the first command to type there is `enable` itself. */
export function openConsole(run: LabRun, device: string, commands: Commands): Shell {
  const shell = takesExecEverywhere(createShell(run.device(device)));
  const first = commands.find(([name]) => name === device)?.[1][0];
  if (run.device(device) instanceof IosDevice && /^[^\s(]+>\s*$/.test(shell.prompt) && first !== 'enable') shell.execute('enable');
  return shell;
}

export const spotAt = (desk: BookDesk | undefined, first: number, last: number) =>
  desk?.spots.find((s) => s.from <= last && s.to >= first);
export const netOf = (desk: BookDesk, id: string) => [...desk.labs, ...desk.nets].find((n) => n.id === id);

export const bookTitle = (book: { no: number; title: string; en: string }, vi: boolean) =>
  vi ? `Chương ${book.no}. ${book.title}` : `Chapter ${book.no}. ${book.en}`;
