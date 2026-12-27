import { create } from 'zustand';
import { LabRun } from '@ccna-sim/engine';
import { cableTargets, mediaEver, planCable, planReplug, resolveDevicePortSpec, withoutCable } from '@ccna-sim/lab-domain';
import { useUiPrefs } from '../i18n/locale';
import { findAnyLab } from './customContent';
import { fittedNote } from '../features/rack/messages';
import type { DesktopApp } from '../features/devices/pc/Desktop';
import type {
  AcademyObjective,
  CableMedia,
  DomainCommand,
  DomainError,
  Id,
  LabGradeReport,
  MountFace,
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
/** `auto` picks the cable that fits the two ports. */
export type CableChoice = CableMedia | 'auto';
export type CableColorBy = 'type' | 'vlan' | 'state';
export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface CableToolState {
  active: boolean;
  media: CableChoice;
  repeat: boolean;
  /** The end that is plugged in, or will be: the other one follows the pointer. */
  source?: PortRef;
  /** Set when the cable in hand was pulled out of a port. It goes back there on Esc. */
  moving?: { cableId: Id; from: PortRef };
  /** Picked up in the rack itself, so no side panel opens and nothing on the page moves. */
  held?: boolean;
}

/** A notice in the language of the page. */
const say = (vi: string, en: string) => (useUiPrefs.getState().locale === 'vi' ? vi : en);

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
let redrawTimer: number | undefined;

export type DockTab = 'terminal' | 'gui' | 'capture' | 'objectives';

interface StudioState {
  runtime: LabSessionRuntime;
  /** When a CCNA engine lab from the 84-lab catalog is opened in 3D Rack Mode, its live LabRun grades objectives directly. */
  activeCcnaRun?: LabRun;
  activeCcnaLabId?: string;
  projection: SessionProjection;
  viewMode: StudioViewMode;
  selectedDeviceId?: Id;
  /** Every device picked in the rack, the selected one included. */
  selectedIds: Id[];
  /** The device whose ports are shown enlarged. */
  portZoomId?: Id;
  /** Side of the racks both views show. */
  rackFace: MountFace;
  cableColorBy: CableColorBy;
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
    hideCables: boolean;
  selectedCablesOnly: boolean;
  lowQuality: boolean;
  webglLost: boolean;
  inspectorOpen: boolean;
  /** The panel under the picture: closed until a console, capture or the objectives are asked for. */
  terminalOpen: boolean;
  dockTab: DockTab;
  objectivesOpen: boolean;
  guiConfigDeviceId?: Id;
  guiDesktop?: boolean;
  /** The program the desktop opens with. */
  guiApp?: DesktopApp;
  /** 3D: the device being put somewhere else. */
  movingId?: Id;

  // Actions
  setViewMode: (mode: StudioViewMode) => void;
  selectDevice: (deviceId?: Id) => void;
  /** Adds a device to the picked ones, or takes it out. */
  toggleDevice: (deviceId: Id) => void;
  setPortZoom: (deviceId?: Id) => void;
  setRackFace: (face: MountFace) => void;
  setCableColorBy: (by: CableColorBy) => void;
  openGuiConfig: (deviceId?: Id, desktop?: boolean, app?: DesktopApp) => void;
  selectPort: (ref?: PortRef) => void;
  selectCable: (cableId?: Id) => void;
  selectRack: (rackId?: Id) => void;
  /** 3D: picks a device up to put it in another place with a click. */
  startMove: (deviceId?: Id) => void;
  setHideCables: (hide: boolean) => void;
  setSelectedCablesOnly: (only: boolean) => void;
  setLowQuality: (low: boolean) => void;
  setWebglLost: (lost: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setTerminalOpen: (open: boolean) => void;
  openDock: (tab: DockTab) => void;
  setObjectivesOpen: (open: boolean) => void;
  clearError: () => void;

  // Cabling workflow state machine: idle -> choose media -> pick A -> pick B -> validate/commit
  startCableTool: (media: CableChoice, repeat?: boolean, source?: PortRef) => void;
  stopCableTool: () => void;
  /** Pulls the plug out of a port and holds it, or takes a new cable to a free port. */
  holdCable: (ref: PortRef) => void;
  clickPortInCableMode: (ref: PortRef) => ResultEnvelope | undefined;

  // Runtime commands (always go through single LabSessionRuntime!)
  dispatch: (command: DomainCommand) => ResultEnvelope;
  /** Moves the simulated clock on; not an edit, so nothing is saved or undone. */
  tick: (ms: number) => void;
  touchFromExternalCli: () => void;
  /** Redraws the network while a command is still running, at most four times a second. */
  redraw: () => void;
  gradeNow: (useWorker?: boolean) => Promise<LabGradeReport>;
  saveDraftNow: () => Promise<boolean>;
  restoreSavedDraft: (sessionId?: string) => Promise<boolean>;
  exportSnapshotJson: () => string;
  importSnapshotJson: (json: string) => { ok: boolean; message?: string };
  loadVerticalSliceDemo: () => void;
  loadCcnaLabIn3D: (labId: string) => boolean;
}

const initialRuntime = LabSessionRuntime.createVerticalSliceDemo('datacenter-default');

function noticeFor(command: DomainCommand, projection: SessionProjection): string | undefined {
  // Whose configuration goes on is the first thing people ask about a new stack.
  const joined = (command.type === 'batch' ? command.commands : [command]).find((c) => c.type === 'cable.connect' && c.media === 'stack');
  if (joined?.type === 'cable.connect') {
    const lead = projection.devices.find((d) => d.id === joined.a.deviceId)?.stack?.leadId;
    const name = projection.devices.find((d) => d.id === lead)?.hostname;
    return name ? say(`${name} giữ cấu hình và điều khiển cụm. Switch mới nối khởi động khoảng 20 giây rồi vào cụm.`, `${name} keeps its configuration and leads. A switch that joins starts for about 20 seconds first.`) : undefined;
  }
  switch (command.type) {
    case 'cable.disconnect':
      return say('Đã rút cáp. Ctrl+Z để cắm lại.', 'Cable unplugged. Ctrl+Z plugs it back in.');
    case 'device.remove':
      return say('Đã xóa thiết bị. Ctrl+Z để lấy lại cả cấu hình.', 'Device deleted. Ctrl+Z brings it back, configuration included.');
    case 'history.undo':
      return say('Đã hoàn tác.', 'Undone.');
    case 'history.redo':
      return say('Đã làm lại.', 'Redone.');
    default:
      return undefined;
  }
}

/** Ports the active cable tool can still go into, keyed `device::port`. */
export function openPorts(s: Pick<StudioState, 'cableTool' | 'runtime' | 'projection'>): Set<string> {
  const { cableTool, runtime, projection } = s;
  if (!cableTool.active) return new Set();
  const media = cableTool.media === 'auto' ? undefined : cableTool.media;
  const { source, moving } = cableTool;
  if (source) return new Set(cableTargets(withoutCable(runtime.currentPhysical, moving?.cableId), source, media).keys());
  const devices = new Map(runtime.currentPhysical.devices.map((d) => [d.id, d]));
  return new Set(
    projection.devices.flatMap((d) =>
      d.ports
        .filter((p) => {
          const spec = media && resolveDevicePortSpec(devices.get(d.id)!, p.id);
          return p.supported && !p.cabled && (!media || (spec && mediaEver(spec).includes(media)));
        })
        .map((p) => `${d.id}::${p.id}`),
    ),
  );
}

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
    viewMode: typeof window !== 'undefined' && window.innerWidth <= 900 ? 'rack-2d' : 'rack-3d',
    selectedDeviceId: 'r1',
    selectedIds: ['r1'],
    rackFace: 'front',
    cableColorBy: 'type',
    selectedRackId: 'rack1',
    cableTool: { active: false, media: 'auto', repeat: false },
    gradingBusy: false,
    saveStatus: 'saved',
    hideCables: false,
    selectedCablesOnly: false,
    lowQuality: false,
    webglLost: false,
    inspectorOpen: false,
    terminalOpen: false,
    dockTab: 'terminal',
    objectivesOpen: false,
    guiConfigDeviceId: undefined,

    // A graphics card that was reset works again: opening 3D once more tries it.
    setViewMode: (mode) => set({ viewMode: mode, webglLost: false }),
    openGuiConfig: (deviceId, desktop=false, guiApp) =>
      set((s) => ({
        guiConfigDeviceId: deviceId,
        guiDesktop: desktop,
        guiApp,
        selectedDeviceId: deviceId ?? s.selectedDeviceId,
        selectedIds: deviceId ? [deviceId] : s.selectedIds,
      })),
    toggleDevice: (deviceId) =>
      set((s) => {
        const selectedIds = s.selectedIds.includes(deviceId)
          ? s.selectedIds.filter((id) => id !== deviceId)
          : [...s.selectedIds, deviceId];
        return { selectedIds, selectedDeviceId: selectedIds.at(-1), selectedPortRef: undefined, selectedCableId: undefined };
      }),
    setPortZoom: (portZoomId) => set({ portZoomId }),
    setRackFace: (rackFace) => set({ rackFace }),
    setCableColorBy: (cableColorBy) => set({ cableColorBy }),
    selectDevice: (deviceId) =>
      set((s) => ({
        selectedDeviceId: deviceId,
        selectedIds: deviceId ? [deviceId] : [],
        // The rack on screen follows the selection, whichever view it was made in.
        selectedRackId: s.projection.devices.find((d) => d.id === deviceId)?.placement?.rackId ?? s.selectedRackId,
        selectedPortRef: undefined,
        selectedCableId: undefined,
      })),
    selectPort: (ref) =>
      set({
        selectedPortRef: ref,
        selectedRackId: get().projection.devices.find((d) => d.id === ref?.deviceId)?.placement?.rackId ?? get().selectedRackId,
        selectedDeviceId: ref?.deviceId ?? get().selectedDeviceId,
        selectedIds: ref ? [ref.deviceId] : get().selectedIds,
        selectedCableId: undefined,
      }),
    selectCable: (cableId) =>
      set({
        selectedCableId: cableId,
      }),
    selectRack: (rackId) => set({ selectedRackId: rackId }),
    startMove: (movingId) => set({ movingId, lastError: undefined }),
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
    openDock: (dockTab) => set({ dockTab, terminalOpen: true }),
    setObjectivesOpen: (objectivesOpen) => set({ objectivesOpen }),
    clearError: () => set({ lastError: undefined, statusNotice: undefined }),

    startCableTool: (media, repeat = false, source) =>
      set({
        movingId: undefined,
        cableTool: { active: true, media, repeat, source },
        lastError: undefined,
        statusNotice: source
          ? say('Chọn cổng còn lại. Các cổng cắm được đang sáng. Esc để hủy.', 'Choose the other port. Ports that fit are lit. Esc cancels.')
          : say('Chọn cổng thứ nhất, rồi cổng thứ hai. Esc để hủy.', 'Choose the first port, then the second. Esc cancels.'),
      }),

    stopCableTool: () =>
      set((s) => ({
        cableTool: { ...s.cableTool, active: false, source: undefined, moving: undefined, held: undefined },
        statusNotice: undefined,
        lastError: undefined,
      })),

    holdCable: (ref) => {
      const cable = get().projection.cables.find((c) => [c.a, c.b].some((e) => e.deviceId === ref.deviceId && e.portId === ref.portId));
      const fixed = cable && (cable.a.deviceId === ref.deviceId && cable.a.portId === ref.portId ? cable.b : cable.a);
      set({
        cableTool: { active: true, media: 'auto', repeat: false, held: true, source: fixed ?? ref, moving: cable && { cableId: cable.id, from: ref } },
        selectedPortRef: ref,
        selectedDeviceId: ref.deviceId,
        selectedIds: [ref.deviceId],
        selectedRackId: get().projection.devices.find((d) => d.id === ref.deviceId)?.placement?.rackId ?? get().selectedRackId,
        selectedCableId: undefined,
        lastError: undefined,
        // A banner that is up stays up, or the rack would jump under the pointer.
        statusNotice:
          get().statusNotice || get().lastError
            ? say('Đang cầm dây. Bấm cổng muốn cắm, Esc để cắm lại chỗ cũ.', 'Cable in hand. Click a port to plug it in, Esc puts it back.')
            : undefined,
      });
    },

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
          selectedIds: [ref.deviceId],
          lastError: undefined,
          statusNotice: say(
            'Chọn cổng còn lại. Các cổng cắm được đang sáng. Esc để hủy.',
            'Choose the other port. Ports that fit are lit. Esc cancels.',
          ),
        });
        return undefined;
      }
      const { source, moving, media } = cableTool;
      const same = (a: PortRef, b: PortRef) => a.deviceId === b.deviceId && a.portId === b.portId;
      // Back where it came from: the cable was never really out.
      if (same(ref, moving?.from ?? source)) {
        get().stopCableTool();
        return undefined;
      }
      const physical = get().runtime.currentPhysical;
      const cableId = moving?.cableId ?? `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nameOf = (id: Id) => get().projection.devices.find((d) => d.id === id)?.hostname ?? id;
      const plan = moving
        ? planReplug(physical, moving.cableId, moving.from, ref)
        : planCable(physical, source, ref, cableId, media === 'auto' ? undefined : media, `${nameOf(source.deviceId)}-${nameOf(ref.deviceId)}`.slice(0, 64));
      if (!plan.ok) {
        // The cable stays in the hand: the next port may take it.
        set((s) => ({ lastError: plan.error, statusNotice: s.cableTool.held ? s.statusNotice : undefined }));
        return undefined;
      }
      const res = dispatch(plan.commands.length === 1 ? plan.commands[0]! : { type: 'batch', commands: plan.commands });
      if (res.ok) {
        const endpoint = (p: PortRef) => {
          const socket = get().projection.devices.find((d) => d.id === p.deviceId)?.ports.find((x) => x.id === p.portId);
          return nameOf(p.deviceId) + ' · ' + (socket?.nativeName ?? socket?.label ?? p.portId);
        };
        const fitted = fittedNote(plan.commands, get().projection, useUiPrefs.getState().locale === 'vi') || get().statusNotice;
        set({
          cableTool: { ...cableTool, active: cableTool.repeat, source: undefined, moving: undefined, held: undefined },
          selectedCableId: cableId,
          statusNotice: `${endpoint(source)} ↔ ${endpoint(ref)}${fitted ? `. ${fitted}` : ''}`,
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
          statusNotice: noticeFor(command, res.projection),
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

    redraw: () => {
      if (redrawTimer !== undefined) return;
      redrawTimer = window.setTimeout(() => {
        redrawTimer = undefined;
        set({ projection: get().runtime.getProjection() });
      }, 250);
    },

    touchFromExternalCli: () => {
      const { runtime } = get();
      // Sync any CLI-driven hostname rename back into physical devices
      const phys = runtime.currentPhysical;
      for (const pd of phys.devices) {
        const eng = runtime.engineAdapter.ownDevice(pd.id);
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
            observed: r.detail ?? (r.status === 'pass' ? say('Đúng trên mô phỏng', 'Verified on the live simulation') : say('Chưa đạt', 'Not yet satisfied')),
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
          statusNotice: say(`Kết quả chấm: ${report.earnedPoints}/${report.maxPoints} điểm (${report.passed ? 'đạt' : 'chưa đạt'}).`, `Graded: ${report.earnedPoints}/${report.maxPoints} pts (${report.passed ? 'PASS' : 'INCOMPLETE'}).`),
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
        statusNotice: say(`Đã mở lại bản nháp "${draft.title}".`, `Draft "${draft.title}" is open again.`),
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
        selectedIds: loaded.projection.devices.slice(0, 1).map((d) => d.id),
        portZoomId: undefined,
        selectedRackId: loaded.projection.racks[0]?.id,
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: say(`Đã nhập "${runtime.title}" (${loaded.projection.devices.length} thiết bị, ${loaded.projection.cables.length} cáp).`, `Imported "${runtime.title}" (${loaded.projection.devices.length} devices, ${loaded.projection.cables.length} cables).`),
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
        selectedIds: ['r1'],
        portZoomId: undefined,
        selectedRackId: 'rack1',
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: say('Đã đặt lại tủ rack mẫu.', 'The sample rack is back.'),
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
        selectedIds: proj.devices.slice(0, 1).map((d) => d.id),
        portZoomId: undefined,
        selectedRackId: proj.racks[0]?.id,
        selectedCableId: undefined,
        selectedPortRef: undefined,
        gradeReport: undefined,
        lastError: undefined,
        statusNotice: say(`Đã đặt bài lab "${lab.title}" vào tủ rack (${proj.devices.length} thiết bị).`, `Lab "${lab.title}" is in the rack (${proj.devices.length} devices).`),
      });
      return true;
    },
  };
});
