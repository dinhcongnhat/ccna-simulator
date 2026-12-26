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
import { academyDb, type GuestLab } from '../storage/academyDb';

/**
 * My Lab storage. Signed-in users keep their labs on the server (private to them, synced across
 * devices); guests keep them in this browser's IndexedDB with the same operations, and can
 * move them into their account after signing in.
 */

/** Where guests' labs were before: localStorage holds 5 MB in all, too little for labs with files. */
const OLD_KEY = 'cnetlab:my-labs:v1';
const LOCAL_MAX_VERSIONS = 20;
const LOCAL_MAX_ACTIVITY = 100;
/** Older versions of a lab go once all of them together are larger than this. */
const LOCAL_MAX_CHARS = 60_000_000;
const FULL = 'Bộ nhớ trình duyệt đã đầy: hãy xóa bớt lab hoặc đăng nhập để lưu trên máy chủ.';

/** One change at a time, in every tab of the browser: each reads a lab, changes it and writes it back. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = () => (navigator.locks ? navigator.locks.request('onenetlab:guest-labs', work) as Promise<T> : work());
  const turn = queue.then(run, run);
  queue = turn.catch(() => {});
  return turn;
}

type OldLab = Omit<GuestLab, 'versions'> & { versions: (UserLabVersion & { definitionJson: string })[] };
let moved: Promise<void> | undefined;
/** Labs saved by an earlier release are taken over once. Their old copy stays a month, for a release that has to be taken back. */
const MOVED_KEY = 'cnetlab:my-labs:moved';
const MONTH = 30 * 86_400_000;
const ready = () =>
  (moved ??= (async () => {
    const raw = localStorage.getItem(OLD_KEY);
    if (!raw) return;
    const since = Number(localStorage.getItem(MOVED_KEY));
    if (since) {
      if (Date.now() - since > MONTH) localStorage.removeItem(OLD_KEY);
      return;
    }
    let labs: OldLab[];
    try {
      labs = JSON.parse(raw) as OldLab[];
    } catch {
      return;
    }
    await academyDb.transaction('rw', academyDb.guestLabs, academyDb.guestLabVersions, async () => {
      for (const { versions, ...lab } of labs) {
        if (await academyDb.guestLabs.get(lab.id)) continue;
        await academyDb.guestLabs.put({ ...lab, versions: versions.map(({ definitionJson: _, ...v }) => (void _, v)) });
        await academyDb.guestLabVersions.bulkPut(versions.map((v) => ({ labId: lab.id, revision: v.revision, size: v.definitionJson.length, definitionJson: v.definitionJson })));
      }
    });
    localStorage.setItem(MOVED_KEY, String(Date.now()));
  })().catch((e: unknown) => {
    moved = undefined;
    throw e;
  }));

/** Writes a lab, and with `version` what it is now as a version of it. */
async function write(lab: GuestLab, version = false): Promise<string | null> {
  try {
    await academyDb.transaction('rw', academyDb.guestLabs, academyDb.guestLabVersions, async () => {
      if (version) {
        await academyDb.guestLabVersions.put({ labId: lab.id, revision: lab.revision, size: lab.definitionJson.length, definitionJson: lab.definitionJson });
        const sizes = new Map<number, number>();
        await academyDb.guestLabVersions.where('labId').equals(lab.id).each((v) => void sizes.set(v.revision, v.size));
        let total = 0;
        const kept = lab.versions.filter((v, i) => i < LOCAL_MAX_VERSIONS && ((total += sizes.get(v.revision) ?? 0) <= LOCAL_MAX_CHARS || i === 0));
        lab.versions = kept;
        await academyDb.guestLabVersions.bulkDelete([...sizes.keys()].filter((r) => !kept.some((v) => v.revision === r)).map((r): [string, number] => [lab.id, r]));
      }
      await academyDb.guestLabs.put(lab);
    });
    return null;
  } catch {
    return FULL;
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

const missing = <T>() => fail<T>('Không tìm thấy lab.', 404);
const blocked = <T>() => fail<T>('Trình duyệt không cho lưu lab (chế độ riêng tư hoặc đã chặn bộ nhớ). Hãy đăng nhập để lưu trên máy chủ.', 507);
/** Does something with the labs of this browser, after those of an earlier release came over. */
async function withLabs<T>(work: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  try {
    return await inTurn(async () => {
      await ready();
      return work();
    });
  } catch {
    return blocked();
  }
}
const labOf = (id: string) => academyDb.guestLabs.get(id);

const local = {
  list: () =>
    withLabs<UserLabSummary[]>(async () => {
      const all: UserLabSummary[] = [];
      await academyDb.guestLabs.each((l) => void all.push(summary(l)));
      return ok(all.sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc)));
    }),
  get: (id: string) =>
    withLabs<UserLabDetail>(async () => {
      const lab = await labOf(id);
      return lab ? ok(lab) : missing();
    }),
  create(p: { title: string; description?: string; tags?: string; definitionJson: string }, note = 'Tạo lab', kind = 'created'): Promise<ApiResult<UserLabDetail>> {
    return withLabs<UserLabDetail>(async () => {
      if (!parseDefinition(p.definitionJson)) return fail('Định dạng lab không hợp lệ.');
      const t = now();
      const c = counts(p.definitionJson);
      const lab: GuestLab = {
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
        versions: [{ revision: 1, note, ...c, createdAtUtc: t }],
        activity: [{ kind, summary: `${note} "${p.title}" (${c.deviceCount} thiết bị, ${c.linkCount} kết nối).`, createdAtUtc: t }],
      };
      const err = await write(lab, true);
      return err ? fail(err, 507) : ok(lab);
    });
  },
  update(id: string, p: { title?: string; description?: string; tags?: string; definitionJson?: string; createVersion?: boolean; note?: string }): Promise<ApiResult<UserLabDetail>> {
    return withLabs<UserLabDetail>(async () => {
      const lab = await labOf(id);
      if (!lab) return missing();
      const t = now();
      if (p.title !== undefined) {
        if (p.title.trim() && p.title.trim() !== lab.title) lab.activity.unshift({ kind: 'renamed', summary: `Đổi tên thành "${p.title.trim()}".`, createdAtUtc: t });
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
        lab.versions.unshift({ revision: lab.revision, note, deviceCount: lab.deviceCount, linkCount: lab.linkCount, createdAtUtc: t });
        lab.activity.unshift({ kind: 'version', summary: `Lưu phiên bản ${lab.revision}: ${note}.`, createdAtUtc: t });
      }
      lab.activity = lab.activity.slice(0, LOCAL_MAX_ACTIVITY);
      const err = await write(lab, p.createVersion);
      return err ? fail(err, 507) : ok(lab);
    });
  },
  remove: (id: string) =>
    withLabs<void>(async () => {
      await academyDb.transaction('rw', academyDb.guestLabs, academyDb.guestLabVersions, async () => {
        await academyDb.guestLabVersions.where('labId').equals(id).delete();
        await academyDb.guestLabs.delete(id);
      });
      return ok(undefined);
    }),
  async duplicate(id: string): Promise<ApiResult<UserLabDetail>> {
    const src = await local.get(id);
    if (!src.ok) return src;
    const { title, description, tags, definitionJson } = src.data;
    return local.create({ title: `${title} (bản sao)`, description, tags, definitionJson }, 'Nhân bản', 'duplicated');
  },
  versions: (id: string) =>
    withLabs<UserLabVersion[]>(async () => {
      const lab = await labOf(id);
      return lab ? ok(lab.versions) : missing();
    }),
  version: (id: string, revision: number) =>
    withLabs<{ revision: number; note: string; definitionJson: string; createdAtUtc: string }>(async () => {
      const v = (await labOf(id))?.versions.find((x) => x.revision === revision);
      const kept = await academyDb.guestLabVersions.get([id, revision]);
      return v && kept ? ok({ revision, note: v.note, definitionJson: kept.definitionJson, createdAtUtc: v.createdAtUtc }) : fail('Không tìm thấy phiên bản.', 404);
    }),
  async restore(id: string, revision: number): Promise<ApiResult<UserLabDetail>> {
    const v = await local.version(id, revision);
    if (!v.ok) return v;
    const res = await local.update(id, { definitionJson: v.data.definitionJson, createVersion: true, note: `Khôi phục từ phiên bản ${revision}` });
    if (!res.ok) return res;
    await local.log(id, 'restored', `Khôi phục phiên bản ${revision}.`);
    return local.get(id);
  },
  activity: (id: string) =>
    withLabs<UserLabActivity[]>(async () => {
      const lab = await labOf(id);
      return lab ? ok(lab.activity) : missing();
    }),
  log: (id: string, kind: string, text: string) =>
    withLabs<void>(async () => {
      const lab = await labOf(id);
      if (!lab) return missing();
      if (kind === 'opened') lab.lastOpenedAtUtc = now();
      lab.activity = [{ kind, summary: text, createdAtUtc: now() }, ...lab.activity].slice(0, LOCAL_MAX_ACTIVITY);
      await write(lab);
      return ok(undefined);
    }),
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
  localCount: async () => {
    const labs = await local.list();
    return labs.ok ? labs.data.length : 0;
  },
  /** Copies every browser-local lab into the signed-in account, then removes the local copies. */
  async migrateLocalToAccount(): Promise<{ moved: number; failed: number }> {
    if (!signedIn()) return { moved: 0, failed: 0 };
    let moved = 0;
    let failed = 0;
    const labs = await local.list();
    for (const { id } of labs.ok ? labs.data : []) {
      const one = await local.get(id);
      if (!one.ok) continue;
      const lab = one.data;
      const res = await apiClient.createMyLab({
        title: lab.title,
        description: lab.description,
        tags: lab.tags,
        definitionJson: lab.definitionJson,
      });
      if (res.ok) {
        moved++;
        await local.remove(id);
        await apiClient.addMyLabActivity(res.data.id, 'imported', 'Chuyển từ bộ nhớ trình duyệt lên tài khoản.');
      } else {
        failed++;
      }
    }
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
