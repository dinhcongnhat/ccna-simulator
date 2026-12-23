import {pathLabs} from '../features/academy/pathLabs';
import {useUiPrefs} from '../i18n/locale';
import { create } from 'zustand';
import {
  LABS,
  captureDevice,
  findLab,
  shortName,
  type Annotation,
  type Check,
  type DomainId,
  type LabDefinition,
  type LabDeviceSpec,
  type Objective,
  type Topology,
} from '@ccna-sim/engine';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import type { XY } from './network';

export interface StoredCustomLab {
  id: string;
  /** 'personal' = created by learner; 'admin' = published by Admin into system Lab Catalog */
  scope: 'personal' | 'admin';
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  published: boolean;
  definition: LabDefinition;
}

export interface ManagedUserRecord {
  id: string;
  email: string;
  displayName: string;
  role: 'learner' | 'instructor' | 'editor' | 'admin';
  active: boolean;
  createdAtUtc: string;
}

const CUSTOM_LABS_KEY = 'cnetlab:custom-labs:v1';
const HIDDEN_BUILTIN_LABS_KEY = 'cnetlab:hidden-labs:v1';
const ADMIN_QUESTIONS_KEY = 'cnetlab:admin-questions:v1';
const DELETED_QUESTIONS_KEY = 'cnetlab:deleted-questions:v1';
const LOCAL_USERS_KEY = 'cnetlab:local-users:v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Browser-only user records an offline admin adds by hand. Starts empty: earlier builds seeded
 * three sample accounts here, and those are dropped on load so no fake users are listed.
 */
const DEFAULT_LOCAL_USERS: ManagedUserRecord[] = [];
const isLegacySeedUser = (u: ManagedUserRecord) => u.id.startsWith('seed-') && u.email.endsWith('@network-academy.local');

/** Captures the live Sandbox topology into a runnable, gradable LabDefinition. */
export function snapshotTopologyToLabDefinition(params: {
  id: string;
  title: string;
  summary: string;
  briefing: string;
  domain: DomainId;
  difficulty: 1 | 2 | 3;
  kind: LabDefinition['kind'];
  topology: Topology;
  positions: Map<string, XY>;
  annotations?: Annotation[];
  objectives: Objective[];
}): LabDefinition {
  const devices: LabDeviceSpec[] = [];
  for (const dev of params.topology.devices.values()) {
    const pos = params.positions.get(dev.id) ?? { x: 0, y: 0 };
    const { hostname, kind, ...rest } = captureDevice(dev);
    devices.push({ hostname, kind, at: [Math.round(pos.x), Math.round(pos.y)], ...rest });
  }

  const links: LabDefinition['topology']['links'] = [];
  for (const link of params.topology.links) {
    const ends = [`${link.a.device.hostname} ${shortName(link.a.name)}`, `${link.b.device.hostname} ${shortName(link.b.name)}`] as const;
    links.push(link.conditions ? [...ends, link.cable, { ...link.conditions }] : [...ends, link.cable]);
  }

  const safeObjectives: Objective[] =
    params.objectives.length > 0
      ? params.objectives
      : devices.length > 0
        ? [
            {
              text: `Thiết bị ${devices[0]!.hostname} giữ đúng tên định danh (${devices[0]!.hostname})`,
              check: { type: 'hostname', device: devices[0]!.hostname, name: devices[0]!.hostname } as Check,
            },
          ]
        : [];

  return {
    id: params.id,
    title: params.title.trim(),
    domain: params.domain,
    blueprint: [params.domain],
    difficulty: params.difficulty,
    kind: params.kind,
    summary: params.summary.trim() || params.title.trim(),
    briefing: params.briefing.trim() || params.summary.trim() || params.title.trim(),
    topology: { devices, links, ...(params.annotations?.length ? { annotations: params.annotations } : {}) },
    objectives: safeObjectives,
    solution: {},
  };
}

interface CustomContentState {
  customLabs: StoredCustomLab[];
  hiddenBuiltinLabIds: string[];
  adminQuestions: ImportQuestionItem[];
  deletedQuestionIds: string[];
  localUsers: ManagedUserRecord[];

  saveCustomLab: (lab: StoredCustomLab) => void;
  deleteCustomLab: (id: string) => void;
  toggleCustomLabPublished: (id: string) => void;
  toggleBuiltinLabHidden: (id: string) => void;

  upsertAdminQuestion: (q: ImportQuestionItem) => void;
  bulkAddAdminQuestions: (items: ImportQuestionItem[]) => number;
  deleteQuestion: (externalId: string) => void;

  upsertLocalUser: (u: ManagedUserRecord) => void;
  deleteLocalUser: (id: string) => void;
}

export const useCustomContent = create<CustomContentState>((set, get) => ({
  customLabs: loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []),
  hiddenBuiltinLabIds: loadJson<string[]>(HIDDEN_BUILTIN_LABS_KEY, []),
  adminQuestions: loadJson<ImportQuestionItem[]>(ADMIN_QUESTIONS_KEY, []),
  deletedQuestionIds: loadJson<string[]>(DELETED_QUESTIONS_KEY, []),
  localUsers: loadJson<ManagedUserRecord[]>(LOCAL_USERS_KEY, DEFAULT_LOCAL_USERS).filter((u) => !isLegacySeedUser(u)),

  saveCustomLab: (lab) => {
    const next = [...get().customLabs.filter((l) => l.id !== lab.id), lab];
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  deleteCustomLab: (id) => {
    const next = get().customLabs.filter((l) => l.id !== id);
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  toggleCustomLabPublished: (id) => {
    const next = get().customLabs.map((l) =>
      l.id === id ? { ...l, published: !l.published, updatedAt: new Date().toISOString() } : l,
    );
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  toggleBuiltinLabHidden: (id) => {
    const cur = get().hiddenBuiltinLabIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    saveJson(HIDDEN_BUILTIN_LABS_KEY, next);
    set({ hiddenBuiltinLabIds: next });
  },

  upsertAdminQuestion: (q) => {
    const next = [q, ...get().adminQuestions.filter((x) => x.externalId !== q.externalId)];
    const del = get().deletedQuestionIds.filter((id) => id !== q.externalId);
    saveJson(ADMIN_QUESTIONS_KEY, next);
    saveJson(DELETED_QUESTIONS_KEY, del);
    set({ adminQuestions: next, deletedQuestionIds: del });
  },

  bulkAddAdminQuestions: (items) => {
    const existing = new Set(get().adminQuestions.map((x) => x.externalId));
    const added = items.filter((it) => !existing.has(it.externalId));
    if (added.length === 0) return 0;
    const next = [...added, ...get().adminQuestions];
    saveJson(ADMIN_QUESTIONS_KEY, next);
    set({ adminQuestions: next });
    return added.length;
  },

  deleteQuestion: (externalId) => {
    const nextAdmin = get().adminQuestions.filter((x) => x.externalId !== externalId);
    const nextDel = [...new Set([...get().deletedQuestionIds, externalId])];
    saveJson(ADMIN_QUESTIONS_KEY, nextAdmin);
    saveJson(DELETED_QUESTIONS_KEY, nextDel);
    set({ adminQuestions: nextAdmin, deletedQuestionIds: nextDel });
  },

  upsertLocalUser: (u) => {
    const next = [...get().localUsers.filter((x) => x.id !== u.id), u];
    saveJson(LOCAL_USERS_KEY, next);
    set({ localUsers: next });
  },

  deleteLocalUser: (id) => {
    const next = get().localUsers.filter((x) => x.id !== id);
    saveJson(LOCAL_USERS_KEY, next);
    set({ localUsers: next });
  },
}));

/** Resolves ANY lab — built-in 84 CCNA labs OR Admin-published labs OR Personal Custom labs! */
export function findAnyLab(labId: string): LabDefinition | undefined {
  const builtin = findLab(labId) ?? pathLabs[useUiPrefs.getState().locale].find(l=>l.id===labId);
  if (builtin) return builtin;
  return useCustomContent.getState().customLabs.find((l) => l.id === labId)?.definition;
}

/** Returns all active system labs (built-in minus hidden + Admin-published custom labs). */
export function getAllPublicLabs(): LabDefinition[] {
  const { customLabs, hiddenBuiltinLabIds } = useCustomContent.getState();
  const hidden = new Set(hiddenBuiltinLabIds);
  const builtinVisible = LABS.filter((l) => !hidden.has(l.id));
  const adminPublished = customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition);
  return [...adminPublished, ...builtinVisible];
}
