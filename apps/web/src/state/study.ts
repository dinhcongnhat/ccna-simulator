import { track, useLearning, clearLabs } from './learning';
import { create } from 'zustand';
import {
  type Annotation,
  LabRun,
  PROBE_CHECKS,
  Progress,
  isComplete,
  parseProgress,
  type ObjectiveResult,
  type ProgressStore,
  type Topology,
} from '@ccna-sim/engine';
import { useNetwork, type XY } from './network';
import { useAuth } from './auth';
import { findAnyLab } from './customContent';

const storageKey = () => 'ccna-sim:progress:v1' + (useAuth.getState().user ? ':' + useAuth.getState().user!.id : '');

function loadProgress(): ProgressStore {
  try {
    return parseProgress(localStorage.getItem(storageKey()));
  } catch {
    return {};
  }
}

function saveProgress(progress: ProgressStore): void {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(progress));
  } catch {
    // Private windows and blocked storage: progress lasts for this visit only.
  }
}

/** The sandbox network, parked while a lab borrows the canvas. */
let parked: { topology: Topology; positions: Map<string, XY>; annotations: Annotation[] } | undefined;

// Keep live simulated configurations in this tab only. Avoid storing CLI credentials on disk.
const paused=new Map<string,LabRun>();
function pause(run?:LabRun){
  if(!run?.lab.id.startsWith('sl-dev-'))return;
  paused.set(run.lab.id,run);
  if(paused.size>3)paused.delete(paused.keys().next().value!);
}
useAuth.subscribe((state,prev)=>{if(state.user?.id!==prev.user?.id)paused.clear()});

interface StudyState {
  run?: LabRun;
  results: ObjectiveResult[];
  /** Probe results from the last "Check my work", valid until the network changes. */
  probes: Map<number, ObjectiveResult>;
  probesAt?: number;
  /** True right after a check that passed every objective. */
  completed: boolean;
  progress: ProgressStore;
  hints: Set<number>;
  showSolution: boolean;
  start: (labId: string) => void;
  exit: () => void;
  reset: () => void;
  check: () => void;
  answer: (index: number, option: number) => void;
  revealHint: (index: number) => void;
  revealSolution: () => void;
  forgetProgress: () => void;
  regrade: () => void;
}

export const useStudy = create<StudyState>((set, get) => ({
  results: [],
  probes: new Map(),
  completed: false,
  progress: loadProgress(),
  hints: new Set(),
  showSolution: false,

  start: (labId) => {
    const lab = findAnyLab(labId);
    if (!lab) return;
    const net = useNetwork.getState();
    if (!get().run) parked = { topology: net.topology, positions: net.positions, annotations: net.annotations };
    pause(get().run);
    const run = paused.get(lab.id)??new LabRun(lab);
    paused.delete(lab.id);
    const progress = Progress.start(get().progress, lab.id);
    saveProgress(progress);
    track('lab', lab.id, !!progress[lab.id]?.completedAt);
    set({ run, progress, probes: new Map(), probesAt: undefined, completed: false, hints: new Set(), showSolution: false });
    net.load(run.topology, run.positions, run.annotations);
    get().regrade();
  },

  exit: () => {
    if (!get().run) return;
    pause(get().run);
    set({ run: undefined, results: [], probes: new Map(), probesAt: undefined, completed: false });
    if (parked) useNetwork.getState().load(parked.topology, parked.positions, parked.annotations);
    parked = undefined;
  },

  reset: () => {
    const { run } = get();
    if (!run) return;
    const fresh = new LabRun(run.lab);
    set({ run: fresh, probes: new Map(), probesAt: undefined, completed: false, showSolution: false });
    useNetwork.getState().load(fresh.topology, fresh.positions, fresh.annotations);
    get().regrade();
  },

  check: () => {
    const { run } = get();
    if (!run) return;
    const results = run.grade({ probes: true });
    const probes = new Map<number, ObjectiveResult>();
    results.forEach((r, i) => {
      if (PROBE_CHECKS.includes(r.objective.check.type)) probes.set(i, r);
    });
    const passed = results.filter((r) => r.status === 'pass').length;
    const progress = Progress.check(get().progress, run.lab.id, passed, results.length);
    saveProgress(progress);
    track('lab', run.lab.id, !!progress[run.lab.id]?.completedAt);
    // Pings ran on the virtual clock: redraw, but do not invalidate the probe results just taken.
    useNetwork.getState().touch(false);
    set({ results, probes, probesAt: useNetwork.getState().configVersion, progress, completed: isComplete(results) });
  },

  answer: (index, option) => {
    get().run?.answers.set(index, option);
    get().regrade();
  },

  revealHint: (index) => {
    const { run, hints } = get();
    if (!run || hints.has(index)) return;
    const progress = Progress.hint(get().progress, run.lab.id);
    saveProgress(progress);
    set({ hints: new Set([...hints, index]), progress });
  },

  revealSolution: () => {
    const { run } = get();
    if (!run) return;
    const progress = Progress.solution(get().progress, run.lab.id);
    saveProgress(progress);
    set({ showSolution: true, progress });
  },

  forgetProgress: async () => {
    if (!await clearLabs()) { window.alert('Không thể xóa tiến độ / Could not reset progress'); return; }
    paused.clear();
    saveProgress({});
    set({ progress: {} });
  },

  regrade: () => {
    const { run, probes, probesAt } = get();
    if (!run) return;
    const fresh = probesAt === useNetwork.getState().configVersion;
    const results = run.grade().map((r, i) => (fresh && probes.has(i) ? probes.get(i)! : r));
    set({ results, completed: get().completed && isComplete(results) });
  },
}));

// Re-grade the cheap checks after every command or cabling change.
useNetwork.subscribe((s, prev) => {
  if (s.configVersion !== prev.configVersion) useStudy.getState().regrade();
});

function restoreLabs() {
  let progress = loadProgress();
  for (const m of Object.values(useLearning.getState().marks)) {
    if (m.kind !== 'lab' || !findAnyLab(m.resource)) continue;
    const time = Date.parse(m.updatedAtUtc);
    progress = Progress.start(progress, m.resource, time);
    if (m.completed) progress[m.resource]!.completedAt ??= time;
  }
  saveProgress(progress);
  useStudy.setState({ progress });
}
useAuth.subscribe((state, prev) => { if (state.user?.id !== prev.user?.id) restoreLabs(); });
useLearning.subscribe((state, prev) => { if (prev.loading && !state.loading) restoreLabs(); });
