import { create } from 'zustand';
import { LabRun } from '@ccna-sim/engine';
import { findAnyLab } from './customContent';
import type {
  AcademyObjective,
  CableMedia,
  DomainCommand,
  DomainError,
  Id,
  LabGradeReport,
  PortRef,
  ResultEnvelope,
  SessionProjection,
} from '@ccna-sim/contracts';
import {
  ADAPTER_REVISION,
  PINNED_UPSTREAM_COMMIT,
  wrapUpstreamLabRun,
} from '@ccna-sim/engine-adapter';
import {
  LabSessionRuntime,
  type WorkerRequestMessage,
  type WorkerResponseMessage,
} from '@ccna-sim/lab-runtime';
import { loadLabDraft, saveLabDraft } from '../storage/academyDb';

export type StudioViewMode = 'logical-2d' | 'rack-3d' | 'rack-2d';
export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface CableToolState {
  active: boolean;
  media: CableMedia;
  repeat: boolean;
  source?: PortRef;
}

/** Optional Web Worker verification client for non-blocking background grading/replay. */
class BackgroundWorkerClient {
  private worker: Worker | null = null;
  private callSeq = 0;
  private readonly pending = new Map<string, { resolve: (r: WorkerResponseMessage) => void; reject: (e: Error) => void }>();

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      this.worker = new Worker(new URL('../workers/lab.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponseMessage>) => {
        const entry = this.pending.get(ev.data.callId);
        if (entry) {
          this.pending.delete(ev.data.callId);
          entry.resolve(ev.data);
        }
      };
      this.worker.onerror = () => {
        // Recover gracefully on worker crash without breaking user's active lab
        for (const [, p] of this.pending) p.reject(new Error('Worker restarted'));
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
      return this.worker;
    } catch {
      return null;
    }
  }

  async verifySnapshotInWorker(snapshotJson: string, objectives: AcademyObjective[]): Promise<LabGradeReport | null> {
    const w = this.ensureWorker();
    if (!w) return null;
    const send = (msg: WorkerRequestMessage): Promise<WorkerResponseMessage> =>
      new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
          this.pending.delete(msg.callId);
          reject(new Error('Worker timeout'));
        }, 8_000);
        this.pending.set(msg.callId, {
          resolve: (r) => {
            window.clearTimeout(timer);
            resolve(r);
          },
          reject: (e) => {
            window.clearTimeout(timer);
            reject(e);
          },
        });
        w.postMessage(msg);
      });

    try {
      const loadRes = await send({ kind: 'load-snapshot-json', callId: `w-${++this.callSeq}`, json: snapshotJson });
      if (loadRes.kind === 'error') return null;
      const gradeRes = await send({ kind: 'grade', callId: `w-${++this.callSeq}`, runProbes: true, objectives });
      return gradeRes.kind === 'grade' ? gradeRes.report : null;
    } catch {
      return null;
    }
  }
}

const bgWorker = new BackgroundWorkerClient();
let autosaveTimer: number | undefined;

interface StudioState {
  runtime: LabSessionRuntime;
  /** When a CCNA engine lab from the 84-lab catalog is opened in 3D Rack Mode, its live LabRun grades objectives directly. */
  activeCcnaRun?: LabRun;
  activeCcnaLabId?: string;
  projection: SessionProjection;
  viewMode: StudioViewMode;
  selectedDeviceId?: Id;
  selectedPortRef?: PortRef;
  selectedCableId?: Id;
  selectedRackId?: Id;
  cableTool: CableToolState;
  lastError?: DomainError;
  statusNotice?: string;
  gradeReport?: LabGradeReport;
  gradingBusy: boolean;
  saveStatus: SaveStatus;
  lastSavedAt?: number;
  cameraPreset: 'front' | 'rear' | 'iso';
  hideCables: boolean;
  selectedCablesOnly: boolean;
  lowQuality: boolean;
  webglLost: boolean;
  inspectorOpen: boolean;
  terminalOpen: boolean;
  objectivesOpen: boolean;
  guiConfigDeviceId?: Id;
  guiDesktop?: boolean;

  // Actions
  setViewMode: (mode: StudioViewMode) => void;
  selectDevice: (deviceId?: Id) => void;
  openGuiConfig: (deviceId?: Id, desktop?: boolean) => void;
  selectPort: (ref?: PortRef) => void;
  selectCable: (cableId?: Id) => void;
  selectRack: (rackId?: Id) => void;
  setCameraPreset: (preset: 'front' | 'rear' | 'iso') => void;
  setHideCables: (hide: boolean) => void;
  setSelectedCablesOnly: (only: boolean) => void;
  setLowQuality: (low: boolean) => void;
  setWebglLost: (lost: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setTerminalOpen: (open: boolean) => void;
  setObjectivesOpen: (open: boolean) => void;
  clearError: () => void;

  // Cabling workflow state machine: idle -> choose media -> pick A -> pick B -> validate/commit
  startCableTool: (media: CableMedia, repeat?: boolean) => void;
  stopCableTool: () => void;
  clickPortInCableMode: (ref: PortRef) => ResultEnvelope | undefined;

  // Runtime commands (always go through single LabSessionRuntime!)
  dispatch: (command: DomainCommand) => ResultEnvelope;
  /** Moves the simulated clock on; not an edit, so nothing is saved or undone. */
  tick: (ms: number) => void;
  touchFromExternalCli: () => void;
  gradeNow: (useWorker?: boolean) => Promise<LabGradeReport>;
  saveDraftNow: () => Promise<boolean>;
  restoreSavedDraft: (sessionId?: string) => Promise<boolean>;
  exportSnapshotJson: () => string;
  importSnapshotJson: (json: string) => { ok: boolean; message?: string };
  loadVerticalSliceDemo: () => void;
  loadCcnaLabIn3D: (labId: string) => boolean;
}

const initialRuntime = LabSessionRuntime.createVerticalSliceDemo('datacenter-default');

export const useStudio = create<StudioState>((set, get) => {
  const scheduleAutosave = () => {
    set({ saveStatus: 'unsaved' });
    if (typeof window === 'undefined') return;
    if (autosaveTimer) window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => {
      void get().saveDraftNow();
    }, 900);
  };

  return {
    runtime: initialRuntime,
    projection: initialRuntime.getProjection(),
    viewMode: 'rack-3d',
    selectedDeviceId: 'r1',
    selectedRackId: 'rack1',
    cableTool: { active: false, media: 'copper-straight', repeat: false },
    gradingBusy: false,
    saveStatus: 'saved',
    cameraPreset: 'front',
    hideCables: false,
    selectedCablesOnly: false,
    lowQuality: false,
    webglLost: false,
    inspectorOpen: true,
    terminalOpen: true,
    objectivesOpen: false,
    guiConfigDeviceId: undefined,

    setViewMode: (mode) => set({ viewMode: mode }),
    openGuiConfig: (deviceId, desktop=false) =>
      set((s) => ({
        guiConfigDeviceId: deviceId,
        guiDesktop: desktop,
        selectedDeviceId: deviceId ?? s.selectedDeviceId,
      })),
    selectDevice: (deviceId) =>
      set((s) => ({
        selectedDeviceId: deviceId,
        selectedPortRef: undefined,
        selectedCableId: undefined,
        inspectorOpen: deviceId ? true : s.inspectorOpen,
      })),
    selectPort: (ref) =>
      set({
        selectedPortRef: ref,
        selectedDeviceId: ref?.deviceId ?? get().selectedDeviceId,
        selectedCableId: undefined,
        inspectorOpen: true,
      }),
    selectCable: (cableId) =>
      set({
        selectedCableId: cableId,
        inspectorOpen: cableId ? true : get().inspectorOpen,
      }),
    selectRack: (rackId) => set({ selectedRackId: rackId }),
    setCameraPreset: (cameraPreset) => set({ cameraPreset }),
    setHideCables: (hideCables) => set({ hideCables }),
    setSelectedCablesOnly: (selectedCablesOnly) => set({ selectedCablesOnly }),
    setLowQuality: (lowQuality) => set({ lowQuality }),
    setWebglLost: (webglLost) =>
      set((s) => ({
        webglLost,
        viewMode: webglLost && s.viewMode === 'rack-3d' ? 'rack-2d' : s.viewMode,
      })),
    setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
    setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
    setObjectivesOpen: (objectivesOpen) => set({ objectivesOpen }),
    clearError: () => set({ lastError: undefined, statusNotice: undefined }),

    startCableTool: (media, repeat = false) =>
      set({
        cableTool: { active: true, media, repeat, source: undefined },
        lastError: undefined,
        statusNotice: `Cable tool active (${media}): select Port A, then Port B. Press Esc to cancel.`,
      }),

    stopCableTool: () =>
      set((s) => ({
        cableTool: { ...s.cableTool, active: false, source: undefined },
        statusNotice: undefined,
      })),

    clickPortInCableMode: (ref) => {
      const { cableTool, dispatch } = get();
      if (!cableTool.active) {
        get().selectPort(ref);
        return undefined;
      }
      if (!cableTool.source) {
        set({
          cableTool: { ...cableTool, source: ref },
          selectedPortRef: ref,
          selectedDeviceId: ref.deviceId,
          lastError: undefined,
          statusNotice: `Endpoint A selected (${ref.deviceId}:${ref.portId}). Select compatible Endpoint B.`,
        });
        return undefined;
      }
      const cableId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const res = dispatch({
        type: 'cable.connect',
        cableId,
        a: cableTool.source,
        b: ref,
        media: cableTool.media,
        label: `${cableTool.source.deviceId}-${ref.deviceId}`,
      });
      if (res.ok) {
        const endpoint = (p: PortRef) => {
          const device = get().projection.devices.find(d=>d.id===p.deviceId);
          const socket = device?.ports.find(x=>x.id===p.portId);
          return (device?.hostname ?? p.deviceId) + ' · ' + (socket?.nativeName ?? socket?.label ?? p.portId);
        };
        set({
          cableTool: {
            ...cableTool,
            active: cableTool.repeat,
            source: undefined,
          },
          selectedCableId: cableId,
          statusNotice: `${endpoint(cableTool.source)} ↔ ${endpoint(ref)}`,
        });
      } else {
        // Keep source selected or reset cleanly while displaying exact actionable error
        set({
          cableTool: { ...cableTool, source: undefined },
        });
      }
      return res;
    },

    dispatch: (command) => {
      const { runtime } = get();
      const res = runtime.execute(command);
      if (res.ok && res.projection) {
        set({
          projection: res.projection,
          lastError: undefined,
          statusNotice:
            command.type === 'device.place'
              ? `Placed ${command.deviceId} at U${command.startU}.`
              : command.type === 'cable.disconnect'
                ? `Disconnected cable ${command.cableId}.`
                : command.type === 'history.undo'
                  ? 'Undid last physical action.'
                  : command.type === 'history.redo'
                    ? 'Redid physical action.'
                    : undefined,
        });
        scheduleAutosave();
      } else if (!res.ok) {
        set({ lastError: res.error, statusNotice: undefined });
      }
      return res;
    },

    tick: (ms) => {
      const { runtime } = get();
      if (runtime.tick(ms)) set({ projection: runtime.getProjection() });
    },

    touchFromExternalCli: () => {
      const { runtime } = get();
      // Sync any CLI-driven hostname rename back into physical devices
      const phys = runtime.currentPhysical;
      for (const pd of phys.devices) {
        const eng = runtime.engineAdapter.getEngineDevice(pd.id);
        if (eng && eng.hostname !== pd.hostname) {
          pd.hostname = eng.hostname;
        }
      }
      set({ projection: runtime.getProjection() });
      scheduleAutosave();
    },

    gradeNow: async (useWorker = false) => {
      const { runtime, activeCcnaRun } = get();
      set({ gradingBusy: true });
      try {
        let report: LabGradeReport | null = null;
        if (activeCcnaRun) {
          const engResults = activeCcnaRun.grade({ probes: true });
          const perObj = engResults.length > 0 ? Math.round((100 / engResults.length) * 10) / 10 : 100;
          const normalized = engResults.map((r, i) => ({
            objectiveId: `ccna-obj-${i + 1}`,
            title: r.objective.text,
            status: (r.status === 'pass' ? 'pass' : 'fail') as 'pass' | 'fail',
            earned: r.status === 'pass' ? perObj : 0,
            max: perObj,
            observed: r.detail ?? (r.status === 'pass' ? 'Verified on live engine' : 'Not yet satisfied'),
            hint: r.objective.hint,
          }));
          const earnedPoints = Math.round(normalized.reduce((s, r) => s + r.earned, 0));
          const maxPoints = Math.round(normalized.reduce((s, r) => s + r.max, 0));
          report = {
            gradedAt: Date.now(),
            mode: 'practice',
            engineCommit: PINNED_UPSTREAM_COMMIT,
            adapterRevision: ADAPTER_REVISION,
            earnedPoints,
            maxPoints,
            passed: normalized.every((r) => r.status === 'pass'),
            results: normalized,
          };
        } else if (useWorker) {
          const snapJson = JSON.stringify(runtime.exportSnapshot());
          report = await bgWorker.verifySnapshotInWorker(snapJson, runtime.currentObjectives);
        }
        if (!report) {
          report = runtime.grade({ mode: 'practice', runProbes: true });
        }
        set({
          gradeReport: report,
          projection: runtime.getProjection(),
          gradingBusy: false,
          objectivesOpen: true,
          statusNotice: `Graded: ${report.earnedPoints}/${report.maxPoints} pts (${report.passed ? 'PASS' : 'INCOMPLETE'}).`,
        });
        return report;
      } finally {
        set({ gradingBusy: false });
      }
    },

    saveDraftNow: async () => {
      const { runtime } = get();
      set({ saveStatus: 'saving' });
      const snap = runtime.exportSnapshot();
      const res = await saveLabDraft(runtime.sessionId, snap);
      if (res.ok) {
        set({ saveStatus: 'saved', lastSavedAt: res.savedAt });
        return true;
      }
      set({ saveStatus: 'error', lastError: { code: 'VALIDATION_ERROR', message: res.error } });
      return false;
    },

    restoreSavedDraft: async (sessionId) => {
      const { runtime } = get();
      const targetId = sessionId ?? runtime.sessionId;
      const draft = await loadLabDraft(targetId);
      if (!draft) return false;
      const loaded = runtime.loadSnapshotJson(draft.snapshotJson);
      if (!loaded.ok) return false;
      set({
        projection: loaded.projection,
        saveStatus: 'saved',
        lastSavedAt: draft.updatedAt,
        lastError: undefined,
        statusNotice: `Restored draft "${draft.title}" (rev ${loaded.projection.revision}).`,
      });
      return true;
    },

    exportSnapshotJson: () => {
      return JSON.stringify(get().runtime.exportSnapshot(), null, 2);
    },

    importSnapshotJson: (json) => {
      const { runtime } = get();
      const loaded = runtime.loadSnapshotJson(json);
      if (!loaded.ok) {
        set({ lastError: { code: 'VALIDATION_ERROR', message: loaded.message } });
        return { ok: false, message: loaded.message };
      }
      set({
        projection: loaded.projection,
        selectedDeviceId: loaded.projection.devices[0]?.id,
        selectedRackId: loaded.projection.racks[0]?.id,
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: `Imported "${runtime.title}" (${loaded.projection.devices.length} devices, ${loaded.projection.cables.length} cables).`,
      });
      scheduleAutosave();
      return { ok: true };
    },

    loadVerticalSliceDemo: () => {
      const fresh = LabSessionRuntime.createVerticalSliceDemo('datacenter-default');
      set({
        runtime: fresh,
        activeCcnaRun: undefined,
        activeCcnaLabId: undefined,
        projection: fresh.getProjection(),
        selectedDeviceId: 'r1',
        selectedRackId: 'rack1',
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: 'Loaded 42U Rack Vertical Slice demo.',
      });
      scheduleAutosave();
    },

    loadCcnaLabIn3D: (labId) => {
      const lab = findAnyLab(labId);
      if (!lab) return false;
      const run = new LabRun(lab);
      const { physical, adapter } = wrapUpstreamLabRun(run);
      const fresh = new LabSessionRuntime({
        sessionId: `dc-ccna-${lab.id}`,
        title: `Rack 3D: ${lab.title}`,
        templateId: lab.id,
        templateVersion: 1,
        physical,
        adapter,
        objectives: lab.objectives.map((o, i) => ({
          id: `ccna-obj-${i + 1}`,
          title: o.text,
          points: Math.round(100 / Math.max(1, lab.objectives.length)),
          hint: o.hint,
          check: { type: 'reachability', from: 'noop', toIpv4: '0.0.0.0', expectReachable: false },
        })),
      });
      const proj = fresh.getProjection();
      set({
        runtime: fresh,
        activeCcnaRun: run,
        activeCcnaLabId: lab.id,
        projection: proj,
        selectedDeviceId: proj.devices[0]?.id,
        selectedRackId: proj.racks[0]?.id,
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: `Đã nạp bài Lab "${lab.title}" vào tủ Rack 42U 3D (${proj.devices.length} thiết bị).`,
      });
      return true;
    },
  };
});
