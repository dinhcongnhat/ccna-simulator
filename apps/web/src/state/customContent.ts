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
import type { XY } from './network';
import { apiClient } from '../services/apiClient';
import { loadSite, useSite } from './site';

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

const CUSTOM_LABS_KEY = 'cnetlab:custom-labs:v1';
const HIDDEN_BUILTIN_LABS_KEY = 'cnetlab:hidden-labs:v1';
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

/** A lab on the server, as the admin page has it. */
export interface SiteLab {
  id: string;
  published: boolean;
  revision: number;
  authorEmail: string;
  updatedAtUtc: string;
  definition: LabDefinition;
}

interface CustomContentState {
  /** Labs of this browser, and those administrators published for everyone. */
  customLabs: StoredCustomLab[];
  hiddenBuiltinLabIds: string[];
  /** The lab an administrator is changing in the Sandbox. */
  editing?: SiteLab;
  /** Unpublished labs an administrator opened. */
  drafts: LabDefinition[];
  /** Keeps a personal lab in this browser. Labs for everyone go through `saveSiteLab`. */
  saveCustomLab: (lab: StoredCustomLab) => void;
  deleteCustomLab: (id: string) => void;
}

const stored = loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []);
const personal = (labs: StoredCustomLab[]) => labs.filter((l) => l.scope === 'personal');
const published = (labs: LabDefinition[]): StoredCustomLab[] =>
  labs.map((definition) => ({ id: definition.id, scope: 'admin', ownerEmail: '', createdAt: '', updatedAt: '', published: true, definition }));

export const useCustomContent = create<CustomContentState>((set, get) => {
  const keep = (labs: StoredCustomLab[]) => {
    // What an older release kept here for administrators waits until it is uploaded.
    saveJson(CUSTOM_LABS_KEY, [...labs, ...loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []).filter((l) => l.scope === 'admin')]);
    set({ customLabs: [...published(useSite.getState().labs), ...labs] });
  };
  return {
    customLabs: [...published(useSite.getState().labs), ...personal(stored)],
    hiddenBuiltinLabIds: useSite.getState().hidden.lab ?? [],
    drafts: [],
    saveCustomLab: (lab) => keep([...personal(get().customLabs).filter((l) => l.id !== lab.id), { ...lab, scope: 'personal' }]),
    deleteCustomLab: (id) => keep(personal(get().customLabs).filter((l) => l.id !== id)),
  };
});

useSite.subscribe((site, before) => {
  if (site.labs !== before.labs) useCustomContent.setState((s) => ({ customLabs: [...published(site.labs), ...personal(s.customLabs)] }));
  if (site.hidden !== before.hidden) useCustomContent.setState({ hiddenBuiltinLabIds: site.hidden.lab ?? [] });
});

/** `adm-` and the title, with a few characters that keep two labs of the same name apart. */
export function siteLabId(title: string): string {
  const slug = title.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  return `adm-${slug || 'lab'}-${Date.now().toString(36).slice(-4)}`;
}

/** Saves a lab for everyone. `revision` is the one that was changed, 0 for a new lab. */
export async function saveSiteLab(definition: LabDefinition, isPublished: boolean, revision: number) {
  const res = await apiClient.request<{ id: string; revision: number }>(`/admin/labs/${encodeURIComponent(definition.id)}`, {
    method: 'PUT',
    body: JSON.stringify({ definition, published: isPublished, revision }),
  });
  if (res.ok) {
    useCustomContent.setState((s) => ({ drafts: [definition, ...s.drafts.filter((d) => d.id !== definition.id)] }));
    await loadSite(true);
  }
  return res;
}

/** Labs and hidden ids that an older release kept only in the browser of the administrator. */
export function leftovers() {
  return { labs: loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []).filter((l) => l.scope === 'admin'), hidden: loadJson<string[]>(HIDDEN_BUILTIN_LABS_KEY, []) };
}

/** Moves them to the server. What the server refuses stays in the browser. */
export async function uploadLeftovers(): Promise<{ moved: number; failed: string[] }> {
  const { labs, hidden } = leftovers();
  const failed: string[] = [];
  let moved = 0;
  for (const lab of labs) {
    const res = await saveSiteLab(lab.definition, lab.published, 0);
    if (res.ok) {
      moved++;
      saveJson(CUSTOM_LABS_KEY, loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []).filter((l) => l.id !== lab.id));
    } else failed.push(`${lab.definition.title}: ${res.message}`);
  }
  for (const id of hidden) {
    const res = await apiClient.request(`/admin/content/lab/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ hidden: true }) });
    if (res.ok) {
      moved++;
      saveJson(HIDDEN_BUILTIN_LABS_KEY, loadJson<string[]>(HIDDEN_BUILTIN_LABS_KEY, []).filter((x) => x !== id));
    } else failed.push(`${id}: ${res.message}`);
  }
  await loadSite(true);
  return { moved, failed };
}

/** Resolves ANY lab — built-in 84 CCNA labs OR Admin-published labs OR Personal Custom labs! */
export function findAnyLab(labId: string): LabDefinition | undefined {
  const builtin = findLab(labId) ?? pathLabs[useUiPrefs.getState().locale].find(l=>l.id===labId);
  if (builtin) return builtin;
  const { customLabs, drafts } = useCustomContent.getState();
  return customLabs.find((l) => l.id === labId)?.definition ?? drafts.find((l) => l.id === labId);
}

/** Returns all active system labs (built-in minus hidden + Admin-published custom labs). */
export function getAllPublicLabs(): LabDefinition[] {
  const { customLabs, hiddenBuiltinLabIds } = useCustomContent.getState();
  const hidden = new Set(hiddenBuiltinLabIds);
  const builtinVisible = LABS.filter((l) => !hidden.has(l.id));
  const adminPublished = customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition);
  return [...adminPublished, ...builtinVisible];
}
