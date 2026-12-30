import { create } from 'zustand';
import { IosDevice, LabRun } from '@ccna-sim/engine';
import { cableTargets, mediaEver, planCable, planReplug, resolveDevicePortSpec, withoutCable } from '@ccna-sim/lab-domain';
import { useHand } from '../features/rack/room3d/state';
import { useUiPrefs } from '../i18n/locale';
import { findAnyLab } from './customContent';
import { fittedNote } from '../features/rack/messages';
import type { DesktopApp } from '../features/devices/pc/DesktopPreview';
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
  /** The room or lab on screen; none until the Data Center has been opened. */
  roomId?: string;
  /** Being opened right now. */
  opening?: string;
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
  /** How much detail the 3D room is drawn with. */
  quality: Quality;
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
  /** `chosen` by hand: then it is kept, and no longer follows how fast the machine is. */
  setQuality: (quality: Quality, chosen?: boolean) => void;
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
  /** Opens a room or a lab as it was left, or as new with `fresh`. False when there is no such lab. */
  openRoom: (id: string, options?: { fresh?: boolean }) => Promise<boolean>;
  /** Writes down what is not saved yet, at once. */
  flushDraft: () => Promise<void>;
  exportSnapshotJson: () => string;
  importSnapshotJson: (json: string) => { ok: boolean; message?: string };
}

export type Quality = 'low' | 'high' | 'ultra';
const QUALITY_KEY = 'academy:room-quality';
/** How the 3D room was asked to be drawn, once somebody chose it. */
function savedQuality(): Quality | undefined {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved !== 'low' && saved !== 'high' && saved !== 'ultra') return undefined;
    useHand.setState({ chosen: true });
    return saved;
  } catch {
    return undefined;
  }
}

/** The rooms that are always there. Each one, like every lab put in a rack, keeps a draft of its own. */
const ROOMS = {
  hall: { session: 'datacenter-hall', make: LabSessionRuntime.createHall, name: ['Data Center 3 tủ rack', 'Data Center with 3 racks'] },
  'rack-42u': { session: 'datacenter-default', make: LabSessionRuntime.createVerticalSliceDemo, name: ['Rack 42U: Inter-VLAN', 'Rack 42U: Inter-VLAN'] },
} as const;
export type RoomId = keyof typeof ROOMS;
export const DEFAULT_ROOM: RoomId = 'hall';
export const isRoom = (id: string): id is RoomId => id in ROOMS;
export const roomName = (id: RoomId, vi: boolean) => ROOMS[id].name[vi ? 0 : 1];
const LAST_ROOM = 'academy:room';
/** The address that opens a saved draft again. */
export function addressOfDraft(sessionId: string): string {
  const room = Object.entries(ROOMS).find(([, r]) => r.session === sessionId)?.[0] ?? sessionId.replace(/^dc-ccna-/, '');
  return `#/datacenter?lab=${room}`;
}
/** What the Data Center opens with: what the address names, else the room it was left with. */
export function wantedRoom(hash = window.location.hash): string {
  const named = /[?&]lab=([\w-]+)/.exec(hash)?.[1];
  if (named) return named;
  return lastRoom() ?? DEFAULT_ROOM;
}
function lastRoom(): RoomId | undefined {
  try {
    const last = localStorage.getItem(LAST_ROOM);
    return last && isRoom(last) ? last : undefined;
  } catch {
    // Private mode: the default will do.
    return undefined;
  }
}
/** Lets the page draw what it says about the wait before the work that makes it wait. */
const painted = () =>
  new Promise<void>((done) => {
    if (typeof requestAnimationFrame === 'undefined' || document.hidden) return void setTimeout(done);
    requestAnimationFrame(() => setTimeout(done));
  });

const rackIdOf = (labName: string) => labName.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
/** A lab of the catalog, mounted in a rack. */
function labInRack(run: LabRun, sessionId: string): LabSessionRuntime {
  const { lab } = run;
  const { physical, adapter } = wrapUpstreamLabRun(run);
  return new LabSessionRuntime({
    sessionId,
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
}

function noticeFor(command: DomainCommand, projection: SessionProjection, before: SessionProjection): string | undefined {
  // Losing power or getting it back matters more than whatever cable it hung on.
  const was = new Map(before.devices.map((d) => [d.id, d.powered]));
  const turned = projection.devices.filter((d) => d.engineKind && was.has(d.id) && was.get(d.id) !== d.powered);
  if (turned.length && !command.type.startsWith('history.')) {
    const names = turned.length > 3 ? say(`${turned.length} thiết bị`, `${turned.length} devices`) : turned.map((d) => d.hostname).join(', ');
    const off = !turned[0]!.powered;
    const cord = off && turned.some((d) => d.powerSwitchOn && !d.ports.some((p) => p.role === 'power' && p.cabled));
    if (cord) return say(`${names} mất điện vì rút dây nguồn. Cắm lại vào PDU để chạy tiếp.`, `${names} lost power with the cord. Plug it into a PDU to go on.`);
    return off ? say(`${names} đã tắt.`, `${names} is off.`) : say(`${names} đã có điện và đang chạy.`, `${names} has power and is running.`);
  }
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
  const scheduleAutosave = (soon = false) => {
    if (!get().roomId) return;
    set({ saveStatus: 'unsaved' });
    if (typeof window === 'undefined') return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => void get().flushDraft(), soon ? 0 : 900);
  };
  /** `write memory` was typed or clicked somewhere: then the lab itself is written down right away as well. */
  let nvram: (string | undefined)[] = [];
  const wroteMemory = () => {
    const { runtime } = get();
    const now = runtime.currentPhysical.devices.map((d) => {
      const device = runtime.engineAdapter.ownDevice(d.id);
      return device instanceof IosDevice ? device.startupConfig : undefined;
    });
    const wrote = now.some((text, i) => text !== nvram[i]);
    nvram = now;
    return wrote;
  };
  // A page that is closed or put away does not wait for the timer.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => document.hidden && void get().flushDraft());
    window.addEventListener('pagehide', () => void get().flushDraft());
  }
  // Empty until the Data Center is opened: other pages use parts of this store and should not wait for a network.
  const empty = new LabSessionRuntime({ sessionId: 'datacenter-none' });

  return {
    runtime: empty,
    projection: empty.getProjection(),
    viewMode: typeof window !== 'undefined' && window.innerWidth <= 900 ? 'rack-2d' : 'rack-3d',
    selectedDeviceId: undefined,
    selectedIds: [],
    rackFace: 'front',
    cableColorBy: 'type',
    cableTool: { active: false, media: 'auto', repeat: false },
    gradingBusy: false,
    saveStatus: 'saved',
    hideCables: false,
    selectedCablesOnly: false,
    quality: savedQuality() ?? 'high',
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
    setQuality: (quality, chosen = false) => {
      set({ quality });
      if (!chosen) return;
      useHand.setState({ chosen });
      try {
        localStorage.setItem(QUALITY_KEY, quality);
      } catch {
        // Private mode: it holds for this visit.
      }
    },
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
      const { runtime, projection: before } = get();
      const res = runtime.execute(command);
      if (res.ok && res.projection) {
        set({
          projection: res.projection,
          lastError: undefined,
          statusNotice: noticeFor(command, res.projection, before),
        });
        scheduleAutosave(wroteMemory());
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
      scheduleAutosave(wroteMemory());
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

    flushDraft: async () => {
      if (autosaveTimer) clearTimeout(autosaveTimer);
      autosaveTimer = undefined;
      if (get().saveStatus !== 'unsaved') return;
      await get().saveDraftNow();
    },

    openRoom: async (id, { fresh = false } = {}) => {
      const lab = isRoom(id) ? undefined : findAnyLab(id);
      if (!isRoom(id) && !lab) return false;
      // What is on screen is written down under its own name before something else takes its place.
      if (!fresh || get().roomId !== id) await get().flushDraft();
      set({ opening: id });
      await painted();
      const session = lab ? `dc-ccna-${lab.id}` : ROOMS[id as RoomId].session;
      const draft = fresh ? undefined : await loadLabDraft(session);
      if (get().opening !== id) return true;
      const run = lab && new LabRun(lab);
      const make = () => (run ? labInRack(run, session) : ROOMS[id as RoomId].make(session));
      let runtime: LabSessionRuntime | undefined;
      if (draft) {
        const saved = new LabSessionRuntime({ sessionId: session });
        if (saved.loadSnapshotJson(draft.snapshotJson).ok) {
          runtime = saved;
          run?.follow((name) => saved.engineAdapter.ownDevice(rackIdOf(name)));
        }
      }
      const restored = runtime !== undefined;
      // Whoever built something in the one-rack room before there was a hall is told where it went.
      const elsewhere = id === 'hall' && !draft && !fresh && !lastRoom() && (await loadLabDraft(ROOMS['rack-42u'].session)) !== undefined;
      runtime ??= make();
      const projection = runtime.getProjection();
      // The large room is looked at as a whole first; in a small one there is something to begin with.
      const first = id === 'hall' ? undefined : (projection.devices.find((d) => d.engineKind === 'router') ?? projection.devices.find((d) => d.engineKind) ?? projection.devices[0]);
      if (autosaveTimer) clearTimeout(autosaveTimer);
      autosaveTimer = undefined;
      const title = lab ? lab.title : roomName(id as RoomId, useUiPrefs.getState().locale === 'vi');
      set({
        runtime,
        roomId: id,
        opening: undefined,
        activeCcnaRun: run,
        activeCcnaLabId: lab?.id,
        projection,
        selectedDeviceId: first?.id,
        selectedIds: first ? [first.id] : [],
        portZoomId: undefined,
        guiConfigDeviceId: undefined,
        selectedRackId: projection.racks[0]?.id,
        selectedCableId: undefined,
        selectedPortRef: undefined,
        cableTool: { active: false, media: 'auto', repeat: false },
        movingId: undefined,
        gradeReport: undefined,
        lastError: draft && !restored ? { code: 'VALIDATION_ERROR', message: say(`Bản lưu của "${title}" không mở được, đây là bản mới.`, `The saved "${title}" could not be opened, so this is a new one.`) } : undefined,
        saveStatus: 'saved',
        lastSavedAt: restored ? draft?.updatedAt : undefined,
        statusNotice: restored
          ? say(`Đã mở lại "${title}" như lúc bạn rời đi.`, `"${title}" is open again as you left it.`)
          : fresh
            ? say(`"${title}" đã về như mới.`, `"${title}" is as new again.`)
            : lab
              ? say(`Đã đặt bài lab "${title}" vào tủ rack (${projection.devices.length} thiết bị).`, `Lab "${title}" is in the rack (${projection.devices.length} devices).`)
              : elsewhere
                ? say('Đây là phòng máy mới với 3 tủ rack. Phòng Rack 42U bạn đã làm vẫn còn: mở lại trong nút ⋯, mục Mở bài mẫu.', 'This is the new room with 3 racks. The Rack 42U you worked on is still there: open it from ⋯, Open a sample lab.')
                : undefined,
      });
      wroteMemory();
      if (fresh) scheduleAutosave(true);
      if (!lab) {
        try {
          localStorage.setItem(LAST_ROOM, id);
        } catch {
          // Private mode: next time it opens with the default.
        }
      }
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

  };
});
