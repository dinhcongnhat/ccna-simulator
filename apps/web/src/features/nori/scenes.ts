import type { ExamConsole, LabRun, ObjectiveResult, PbqAttempt, PbqScore, Pbq, Shell } from '@ccna-sim/engine';
import { Workbench, compileDataCenterContextFile, compileTopologyContextFile, networkScreen, questionScreen, type NetworkSource, type NoriAction, type QuestionContextPayload } from '@ccna-sim/ai-gateway';
import { consoleText } from '../../components/consoleSession';
import { useNetwork } from '../../state/network';
import { useStudy } from '../../state/study';
import { useStudio } from '../../state/studio';
import type { NoriAsk, NoriChip, NoriScene } from './store';

/** The model answer goes along where commands are asked for, never with a hint or "the next step". */
const withAnswer = (action: NoriAction) => action === 'diagnose' || action === 'ask';

/**
 * A copy of the network, measured: who reaches whom, and where the packets of the others stop. Only for questions that
 * may end in a repair; a hint or the next step goes by what is on screen.
 */
function measure(source: NetworkSource, { action, question, onBench }: NoriAsk): string | undefined {
  if (action !== 'ask' && action !== 'diagnose') return undefined;
  try {
    const bench = new Workbench(source);
    const measured = bench.survey(question);
    onBench(bench);
    return measured;
  } catch (err) {
    // Without it Nori still has the screen.
    console.error('Nori workbench:', err);
    return undefined;
  }
}

/** The objectives of a lab that are checked on its network, and its devices by the names of the task. */
const goals = (run: LabRun | undefined): Pick<NetworkSource, 'objectives' | 'device'> => (run ? { objectives: run.lab.objectives, device: (name) => run.device(name) } : {});

const canvasConsole = () => {
  const net = useNetwork.getState();
  const device = net.selectedId ? net.topology.devices.get(net.selectedId) : undefined;
  return device ? { selected: device.hostname, console: consoleText(net.shellFor(device)) } : {};
};

/** The lab or the sandbox on the canvas. */
export function canvasScene(run: LabRun | undefined): NoriScene {
  return {
    key: run ? `lab:${run.lab.id}` : 'sandbox',
    place: run ? 'lab' : 'sandbox',
    context: (ask) => {
      const { action, question } = ask;
      // "Where is it wrong?" needs the pings as well: the same as pressing Check my work.
      if (run && action === 'diagnose') useStudy.getState().check();
      const net = useNetwork.getState();
      const { results } = useStudy.getState();
      const file = compileTopologyContextFile(net.topology, { revision: net.configVersion, run, results: run ? results : undefined });
      const measured = measure({ topology: net.topology, ...goals(run) }, ask);
      return networkScreen(file, { ...canvasConsole(), question, measured, solution: run && withAnswer(action) ? run.lab.solution : undefined });
    },
  };
}

export function myLabScene(id: string, title: string, briefing: string | undefined, grade: () => ObjectiveResult[] | null | Promise<ObjectiveResult[] | null>): NoriScene {
  return {
    key: `mylab:${id}`,
    place: 'mylab',
    context: async (ask) => {
      const results = await grade();
      const net = useNetwork.getState();
      const file = compileTopologyContextFile(net.topology, { revision: net.configVersion, results: results ?? undefined });
      return networkScreen({ ...file, labTitle: title, briefing }, { ...canvasConsole(), question: ask.question, measured: measure({ topology: net.topology }, ask) });
    },
  };
}

/** The 3D room. */
export function roomScene(shell: () => { name: string; shell: Shell | undefined } | undefined): NoriScene {
  const { runtime } = useStudio.getState();
  return {
    key: `room:${runtime.sessionId}`,
    place: 'datacenter',
    context: (ask) => {
      const st = useStudio.getState();
      const open = shell();
      const measured = measure({ topology: st.runtime.engineAdapter.topology }, ask);
      return networkScreen(compileDataCenterContextFile(st.runtime, st.projection, st.gradeReport ?? null), { question: ask.question, measured, selected: open?.name, console: consoleText(open?.shell) });
    },
  };
}

const LETTERS = 'ABCDEFGHIJ';
/** Options picked by number, as "B. 62 | C. 30". */
export const pickedOptions = (options: readonly string[], picked: readonly number[]) => picked.map((i) => `${LETTERS[i] ?? i + 1}. ${options[i]}`).join(' | ');
export const lettered = (options: readonly string[]) => options.map((text, i) => ({ id: LETTERS[i] ?? String(i + 1), text }));

const HINT: NoriChip = { action: 'hint', vi: 'Gợi ý', en: 'Give me a hint' };
const EXPLAIN: NoriChip = { action: 'explain', vi: 'Giải thích đáp án', en: 'Explain the answer' };

export function questionScene(q: QuestionContextPayload | (() => QuestionContextPayload)): NoriScene {
  const now = typeof q === 'function' ? q() : q;
  return {
    key: `question:${now.questionId}`,
    place: now.source === 'exam-review' ? 'review' : 'question',
    chips: now.isChecked ? [EXPLAIN] : [HINT, EXPLAIN],
    context: () => questionScreen(typeof q === 'function' ? q() : q),
  };
}

function pbqText(q: Pbq, a: PbqAttempt | undefined, score: PbqScore | undefined): string {
  const out = [`# ${q.title} (${q.type}, objective ${q.objective})`, q.prompt];
  if (q.exhibit) out.push(`\n## Exhibit\n${q.exhibit}`);
  if (a) {
    out.push('\n## What the learner has so far');
    if (q.type === 'match') out.push(`Tokens: ${q.tokens.join(' | ')}`, ...q.slots.map((s, i) => `- ${s.label}: ${a.placed[i] ?? '(empty)'}`));
    else if (q.type === 'order') out.push(...a.order.map((s, i) => `${i + 1}. ${s}`));
    else if (q.type === 'categorize') out.push(...a.items.map((i) => `- ${i}: ${a.sorted.get(i) ?? '(not placed)'}`));
    else if (q.type === 'fill') out.push(...q.rows.map((r, i) => `- ${r.label}: ${a.values[i]!.map((v) => v || '(empty)').join(' | ')}`));
    else out.push(...q.questions.map((x, i) => `- ${x.label} ${x.options.join(' / ')}. Picked: ${a.picks[i] === undefined ? 'nothing' : x.options[a.picks[i]!]}`));
  }
  if (score) {
    out.push(`\n## Marks: ${score.earned}/${score.total}`);
    for (const m of score.marks) out.push(`- ${m.ok ? 'right' : 'WRONG'}: ${m.label}${m.ok ? '' : `${m.given !== undefined ? ` | given: ${m.given}` : ''} | correct: ${m.expected}${m.why ? ` | why: ${m.why}` : ''}`}`);
    out.push(`Official explanation: ${q.explain}`);
  } else out.push('\nNot checked yet: the official answer is not shown.');
  return out.join('\n');
}

export function pbqScene(q: Pbq, attempt: PbqAttempt | undefined, score: PbqScore | undefined): NoriScene {
  return {
    key: `pbq:${q.id}`,
    place: 'pbq',
    chips: score
      ? [{ action: 'diagnose', vi: 'Mình sai ở đâu?', en: 'What did I get wrong?' }, { action: 'explain', vi: 'Giải thích', en: 'Explain' }]
      : [HINT, { action: 'next', vi: 'Bắt đầu từ đâu?', en: 'Where do I start?' }],
    context: ({ question }) => {
      const text = pbqText(q, attempt, score);
      if (!attempt?.run) return text.slice(0, 22_000);
      const file = compileTopologyContextFile(attempt.run.topology, { revision: 0, run: attempt.run, results: score ? attempt.run.grade() : undefined });
      return `${text}\n\n${networkScreen({ ...file, briefing: undefined }, { question, limit: 22_000 - text.length })}`;
    },
  };
}

/** A lab between two questions while practising. */
export function deskScene(id: string, title: string, session: ExamConsole, active: () => string, tasks: () => { label: string; ok?: boolean }[]): NoriScene {
  return {
    key: `desk:${id}`,
    place: 'desk',
    context: (ask) => {
      const name = active();
      const spec = session.spec.devices.find((d) => d.hostname === name);
      const file = compileTopologyContextFile(session.run.topology, { revision: 0 });
      const list = tasks().map((t) => `- ${t.ok === undefined ? '' : t.ok ? '[PASS] ' : '[FAILED] '}${t.label}`).join('\n');
      return networkScreen({ ...file, labTitle: title, briefing: `Keep the addresses of the PCs.\n${list}` }, { question: ask.question, measured: measure({ topology: session.run.topology }, ask), selected: name, console: consoleText(spec && session.shells.get(spec.key)) });
    },
  };
}

export function bookLabScene(id: string, run: LabRun, now: () => { device: string; shell: Shell; results: ObjectiveResult[]; step?: string }): NoriScene {
  return {
    key: `booklab:${id}`,
    place: 'booklab',
    context: (ask) => {
      const { device, shell, results, step } = now();
      const file = compileTopologyContextFile(run.topology, { revision: 0, run, results });
      return networkScreen({ ...file, briefing: step }, { question: ask.question, measured: measure({ topology: run.topology, ...goals(run) }, ask), selected: device, console: consoleText(shell) });
    },
  };
}
