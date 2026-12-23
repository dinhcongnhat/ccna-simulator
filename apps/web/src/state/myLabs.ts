import { create } from 'zustand';
import { LabRun, type LabDefinition } from '@ccna-sim/engine';
import {
  apiClient,
  type ApiResult,
  type UserLabActivity,
  type UserLabDetail,
  type UserLabSummary,
  type UserLabVersion,
} from '../services/apiClient';
import { useAuth } from './auth';

/**
 * My Lab storage. Signed-in users keep their labs on the server (private to them, synced across
 * devices); guests keep them in this browser's localStorage with the same operations, and can
 * move them into their account after signing in.
 */

const LOCAL_KEY = 'cnetlab:my-labs:v1';
const LOCAL_MAX_VERSIONS = 20;
const LOCAL_MAX_ACTIVITY = 100;

interface LocalLab extends UserLabDetail {
  versions: (UserLabVersion & { definitionJson: string })[];
  activity: UserLabActivity[];
}

function readLocal(): LocalLab[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as LocalLab[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(labs: LocalLab[]): string | null {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(labs));
    return null;
  } catch {
    return 'Bộ nhớ trình duyệt đã đầy: hãy xóa bớt lab hoặc đăng nhập để lưu trên máy chủ.';
  }
}

function counts(json: string): { deviceCount: number; linkCount: number } {
  try {
    const def = JSON.parse(json) as Partial<LabDefinition>;
    return {
      deviceCount: def.topology?.devices.length ?? 0,
      linkCount: def.topology?.links.length ?? 0,
    };
  } catch {
    return { deviceCount: 0, linkCount: 0 };
  }
}

function summary(l: UserLabDetail): UserLabSummary {
  const { definitionJson: _omit, ...rest } = l;
  void _omit;
  return rest;
}

const now = () => new Date().toISOString();
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const fail = <T>(message: string, status = 400): ApiResult<T> => ({
  ok: false,
  status,
  message,
});

/** Parses and sanity-checks a stored definition before the engine rebuilds it. */
/** "Đề bài 1" becomes "de-bai-1.onenetlab.json". */
export function labFileName(title: string): string {
  const name = title
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `${name || 'my-lab'}.onenetlab.json`;
}

const KINDS: string[] = ['pc', 'server', 'switch', 'router', 'firewall', 'wlc', 'ap'] satisfies LabDefinition['topology']['devices'][number]['kind'][];

/** A lab from a file somebody chose: checked part by part, then built once, so that what is saved also opens. */
export function readLabFile(json: string, isVi: boolean): { lab: LabDefinition } | { error: string } {
  const bad = (vi: string, en: string) => ({ error: isVi ? `File không phải lab OneNetLab hợp lệ: ${vi}` : `This file is not a valid OneNetLab lab: ${en}` });
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return bad('nội dung không phải JSON.', 'it is not JSON.');
  }
  const topology = (data as LabDefinition | null)?.topology;
  if (!topology || !Array.isArray(topology.devices) || !Array.isArray(topology.links))
    return bad('thiếu danh sách thiết bị (topology.devices) hoặc dây nối (topology.links).', 'the devices (topology.devices) or cables (topology.links) are missing.');
  const names = new Set<string>();
  for (const [k, d] of topology.devices.entries()) {
    if (!d || typeof d !== 'object' || typeof d.hostname !== 'string' || !d.hostname || typeof d.kind !== 'string')
      return bad(`thiết bị thứ ${k + 1} thiếu tên (hostname) hoặc loại (kind).`, `device ${k + 1} has no hostname or kind.`);
    if (!KINDS.includes(d.kind)) return bad(`thiết bị ${d.hostname} có loại lạ: ${String(d.kind)}.`, `device ${d.hostname} has an unknown kind: ${String(d.kind)}.`);
    if (!Array.isArray(d.at) || !d.at.slice(0, 2).every(Number.isFinite) || d.at.length < 2)
      return bad(`thiết bị ${d.hostname} thiếu vị trí (at).`, `device ${d.hostname} has no position (at).`);
    if (names.has(d.hostname.toLowerCase())) return bad(`có hai thiết bị tên ${d.hostname}.`, `two devices are called ${d.hostname}.`);
    names.add(d.hostname.toLowerCase());
  }
  for (const [k, link] of topology.links.entries()) {
    const ends: unknown[] = Array.isArray(link) ? link.slice(0, 2) : [];
    if (ends.length < 2 || !ends.every((e) => typeof e === 'string' && /^\S+ \S/.test(e)))
      return bad(`dây nối thứ ${k + 1} phải có dạng ["R1 Gi0/0", "SW1 Gi0/1"].`, `cable ${k + 1} has to look like ["R1 Gi0/0", "SW1 Gi0/1"].`);
    const missing = (ends as string[]).map((e) => e.slice(0, e.indexOf(' '))).find((n) => !names.has(n.toLowerCase()));
    if (missing) return bad(`dây nối thứ ${k + 1} nối tới thiết bị ${missing} không có trong lab.`, `cable ${k + 1} goes to ${missing}, which is not in the lab.`);
  }
  const given = data as LabDefinition;
  // What the lists and the grader read without asking.
  const lab: LabDefinition = {
    ...given,
    title: typeof given.title === 'string' ? given.title : '',
    summary: typeof given.summary === 'string' ? given.summary : '',
    briefing: typeof given.briefing === 'string' ? given.briefing : '',
    domain: given.domain ?? '2.0',
    difficulty: given.difficulty ?? 1,
    kind: given.kind ?? 'guided',
    blueprint: Array.isArray(given.blueprint) ? given.blueprint : [],
    solution: given.solution ?? {},
    objectives: given.objectives ?? [],
  };
  if (!Array.isArray(lab.objectives)) return bad('mục tiêu (objectives) phải là một danh sách.', 'objectives has to be a list.');
  try {
    new LabRun(lab);
  } catch (err) {
    return bad(`không dựng được mạng (${(err as Error).message}).`, `the network cannot be built (${(err as Error).message}).`);
  }
  return { lab };
}

export function parseDefinition(json: string): LabDefinition | null {
  try {
    const def = JSON.parse(json) as LabDefinition;
    if (!def || typeof def !== 'object' || !def.topology || !Array.isArray(def.topology.devices) || !Array.isArray(def.topology.links))
      return null;
    return def;
  } catch {
    return null;
  }
}

const local = {
  list(): ApiResult<UserLabSummary[]> {
    return ok(
      readLocal()
        .sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc))
        .map(summary),
    );
  },
  get(id: string): ApiResult<UserLabDetail> {
    const lab = readLocal().find((l) => l.id === id);
    return lab ? ok(lab) : fail('Không tìm thấy lab.', 404);
  },
  create(
    p: {
      title: string;
      description?: string;
      tags?: string;
      definitionJson: string;
    },
    note = 'Tạo lab',
    kind = 'created',
  ): ApiResult<UserLabDetail> {
    if (!parseDefinition(p.definitionJson)) return fail('Định dạng lab không hợp lệ.');
    const labs = readLocal();
    const t = now();
    const c = counts(p.definitionJson);
    const lab: LocalLab = {
      id: `local-${crypto.randomUUID()}`,
      title: p.title.trim().slice(0, 160) || 'My Lab',
      description: (p.description ?? '').slice(0, 2000),
      tags: (p.tags ?? '').slice(0, 400),
      definitionJson: p.definitionJson,
      ...c,
      revision: 1,
      createdAtUtc: t,
      updatedAtUtc: t,
      lastOpenedAtUtc: null,
      versions: [
        {
          revision: 1,
          note,
          ...c,
          createdAtUtc: t,
          definitionJson: p.definitionJson,
        },
      ],
      activity: [
        {
          kind,
          summary: `${note} "${p.title}" (${c.deviceCount} thiết bị, ${c.linkCount} kết nối).`,
          createdAtUtc: t,
        },
      ],
    };
    labs.push(lab);
    const err = writeLocal(labs);
    return err ? fail(err, 507) : ok(lab);
  },
  update(
    id: string,
    p: {
      title?: string;
      description?: string;
      tags?: string;
      definitionJson?: string;
      createVersion?: boolean;
      note?: string;
    },
  ): ApiResult<UserLabDetail> {
    const labs = readLocal();
    const lab = labs.find((l) => l.id === id);
    if (!lab) return fail('Không tìm thấy lab.', 404);
    const t = now();
    if (p.title !== undefined) {
      if (p.title.trim() && p.title.trim() !== lab.title)
        lab.activity.unshift({
          kind: 'renamed',
          summary: `Đổi tên thành "${p.title.trim()}".`,
          createdAtUtc: t,
        });
      lab.title = p.title.trim().slice(0, 160) || lab.title;
    }
    if (p.description !== undefined) lab.description = p.description.slice(0, 2000);
    if (p.tags !== undefined) lab.tags = p.tags.slice(0, 400);
    if (p.definitionJson !== undefined) {
      if (!parseDefinition(p.definitionJson)) return fail('Định dạng lab không hợp lệ.');
      lab.definitionJson = p.definitionJson;
      Object.assign(lab, counts(p.definitionJson));
    }
    lab.updatedAtUtc = t;
    if (p.createVersion) {
      lab.revision += 1;
      const note = p.note?.trim() || `Phiên bản ${lab.revision}`;
      lab.versions.unshift({
        revision: lab.revision,
        note,
        deviceCount: lab.deviceCount,
        linkCount: lab.linkCount,
        createdAtUtc: t,
        definitionJson: lab.definitionJson,
      });
      lab.versions = lab.versions.slice(0, LOCAL_MAX_VERSIONS);
      lab.activity.unshift({
        kind: 'version',
        summary: `Lưu phiên bản ${lab.revision}: ${note}.`,
        createdAtUtc: t,
      });
    }
    lab.activity = lab.activity.slice(0, LOCAL_MAX_ACTIVITY);
    const err = writeLocal(labs);
    return err ? fail(err, 507) : ok(lab);
  },
  remove(id: string): ApiResult<void> {
    writeLocal(readLocal().filter((l) => l.id !== id));
    return ok(undefined);
  },
  duplicate(id: string): ApiResult<UserLabDetail> {
    const src = readLocal().find((l) => l.id === id);
    if (!src) return fail('Không tìm thấy lab.', 404);
    return local.create(
      {
        title: `${src.title} (bản sao)`,
        description: src.description,
        tags: src.tags,
        definitionJson: src.definitionJson,
      },
      'Nhân bản',
      'duplicated',
    );
  },
  versions(id: string): ApiResult<UserLabVersion[]> {
    const lab = readLocal().find((l) => l.id === id);
    return lab ? ok(lab.versions.map(({ definitionJson: _d, ...v }) => (void _d, v))) : fail('Không tìm thấy lab.', 404);
  },
  version(
    id: string,
    revision: number,
  ): ApiResult<{
    revision: number;
    note: string;
    definitionJson: string;
    createdAtUtc: string;
  }> {
    const v = readLocal()
      .find((l) => l.id === id)
      ?.versions.find((x) => x.revision === revision);
    return v
      ? ok({
          revision: v.revision,
          note: v.note,
          definitionJson: v.definitionJson,
          createdAtUtc: v.createdAtUtc,
        })
      : fail('Không tìm thấy phiên bản.', 404);
  },
  restore(id: string, revision: number): ApiResult<UserLabDetail> {
    const v = local.version(id, revision);
    if (!v.ok) return v;
    const res = local.update(id, {
      definitionJson: v.data.definitionJson,
      createVersion: true,
      note: `Khôi phục từ phiên bản ${revision}`,
    });
    if (res.ok) local.log(id, 'restored', `Khôi phục phiên bản ${revision}.`);
    return res.ok ? local.get(id) : res;
  },
  activity(id: string): ApiResult<UserLabActivity[]> {
    const lab = readLocal().find((l) => l.id === id);
    return lab ? ok(lab.activity) : fail('Không tìm thấy lab.', 404);
  },
  log(id: string, kind: string, text: string): ApiResult<void> {
    const labs = readLocal();
    const lab = labs.find((l) => l.id === id);
    if (!lab) return fail('Không tìm thấy lab.', 404);
    if (kind === 'opened') lab.lastOpenedAtUtc = now();
    lab.activity.unshift({ kind, summary: text, createdAtUtc: now() });
    lab.activity = lab.activity.slice(0, LOCAL_MAX_ACTIVITY);
    writeLocal(labs);
    return ok(undefined);
  },
};

/** Which store a lab id belongs to: local ids are prefixed, server ids are GUIDs. */
const isLocalId = (id: string) => id.startsWith('local-');
const signedIn = () => Boolean(useAuth.getState().user) && apiClient.hasToken;

export const myLabsRepo = {
  usesServer: signedIn,
  list: async (): Promise<ApiResult<UserLabSummary[]>> => (signedIn() ? apiClient.listMyLabs() : local.list()),
  get: async (id: string) => (isLocalId(id) ? local.get(id) : apiClient.getMyLab(id)),
  create: async (p: { title: string; description?: string; tags?: string; definitionJson: string }) =>
    signedIn() ? apiClient.createMyLab(p) : local.create(p),
  update: async (id: string, p: Parameters<typeof local.update>[1]) => (isLocalId(id) ? local.update(id, p) : apiClient.updateMyLab(id, p)),
  remove: async (id: string) => (isLocalId(id) ? local.remove(id) : apiClient.deleteMyLab(id)),
  duplicate: async (id: string) => (isLocalId(id) ? local.duplicate(id) : apiClient.duplicateMyLab(id)),
  versions: async (id: string) => (isLocalId(id) ? local.versions(id) : apiClient.listMyLabVersions(id)),
  version: async (id: string, rev: number) => (isLocalId(id) ? local.version(id, rev) : apiClient.getMyLabVersion(id, rev)),
  restore: async (id: string, rev: number) => (isLocalId(id) ? local.restore(id, rev) : apiClient.restoreMyLabVersion(id, rev)),
  activity: async (id: string) => (isLocalId(id) ? local.activity(id) : apiClient.listMyLabActivity(id)),
  log: async (id: string, kind: string, text: string) =>
    isLocalId(id) ? local.log(id, kind, text) : apiClient.addMyLabActivity(id, kind, text),
  /** Labs saved in this browser before signing in. */
  localCount: () => readLocal().length,
  /** Copies every browser-local lab into the signed-in account, then removes the local copies. */
  async migrateLocalToAccount(): Promise<{ moved: number; failed: number }> {
    if (!signedIn()) return { moved: 0, failed: 0 };
    let moved = 0;
    let failed = 0;
    const remaining: LocalLab[] = [];
    for (const lab of readLocal()) {
      const res = await apiClient.createMyLab({
        title: lab.title,
        description: lab.description,
        tags: lab.tags,
        definitionJson: lab.definitionJson,
      });
      if (res.ok) {
        moved++;
        await apiClient.addMyLabActivity(res.data.id, 'imported', 'Chuyển từ bộ nhớ trình duyệt lên tài khoản.');
      } else {
        failed++;
        remaining.push(lab);
      }
    }
    writeLocal(remaining);
    return { moved, failed };
  },
};

/** UI state for the My Lab list page. */
interface MyLabsState {
  labs: UserLabSummary[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export const useMyLabs = create<MyLabsState>((set) => ({
  labs: [],
  loading: false,
  error: null,
  refresh: async () => {
    set({ loading: true, error: null });
    const res = await myLabsRepo.list();
    if (res.ok) set({ labs: res.data, loading: false });
    else set({ loading: false, error: res.message });
  },
}));
