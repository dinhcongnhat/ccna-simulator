import { isValidIp } from '../core/addressing';
import type { Tcb } from '../core/tcp';
import type { TcpData } from '../core/frames';
import type { Pc } from '../devices/pc';
import { DRIVE_CAPACITY, FOLDER_FILES, FOLDERS, LAB_CAPACITY, fitsFile } from './files';

export const PUBLIC_DIR = 'C:\\Public';
export const USER_DIR = 'C:\\Users\\Student';
export const USER_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos'];
const defaults = ['C:', 'D:', PUBLIC_DIR, 'C:\\Users', USER_DIR, ...USER_FOLDERS.map((name) => USER_DIR + '\\' + name)];
export type SharedFile = { name: string; content: string };
type Permissions = { enabled: boolean; writable: boolean; folder: string };
type Directory = Permissions & { files: SharedFile[] };
export type ShareConfig = Directory & { directories?: [string, Directory][]; drives?: [string, string][] };
export type ShareRequest = { op: 'view' } | { op: 'list' } | { op: 'read'; name: string } | ({ op: 'write' } & SharedFile);
export type ShareError = 'address' | 'offline' | 'closed' | 'readonly' | 'missing' | 'invalid' | 'limit' | 'quota' | 'exists' | 'nonempty';
export type ShareReply =
  { ok: false; error: ShareError } | { ok: true; names: string[]; writable: boolean; file?: SharedFile; folders?: string[] };
type Listing = Extract<ShareReply, { ok: true }>;
const fail = (error: ShareError): ShareReply => ({ ok: false, error });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const valid = (s: string) =>
  typeof s === 'string' &&
  /^[\p{L}\p{M}\p{N}_ .()@+,=~![\]-]{1,80}$/u.test(s) &&
  s.trim() === s &&
  !s.endsWith('.') &&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s);
const validFile = (f: SharedFile) =>
  f &&
  valid(f.name) &&
  typeof f.content === 'string' &&
  fitsFile(f.content);
/** The longest message between two computers: a file, written as JSON. */
const MOST_SENT = 8 * 1024 * 1024;
export function leaf(path: string) {
  return path.slice(path.lastIndexOf('\\') + 1);
}
export function parentDir(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf('\\')));
}
export function localPath(input: string, cwd = 'C:') {
  const path = input.trim().replaceAll('/', '\\');
  const absolute = /^[a-z]:/i.test(path);
  const parts = absolute ? [path.slice(0, 2).toUpperCase()] : path.startsWith('\\') ? [cwd.slice(0, 2)] : cwd.split('\\');
  for (const part of (absolute ? path.slice(2) : path).split('\\')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > 1) parts.pop();
    } else parts.push(part);
  }
  return parts.join('\\');
}
function remoteParts(path: string) {
  const [host, folder, ...rest] = path.trim().replaceAll('\\', '/').replace(/^\/\//, '').replace(/\/$/, '').split('/');
  if (!host || host.length > 253 || !/^[-.\w]+$/.test(host) || rest.length || (folder !== undefined && !valid(folder))) return;
  return { host, folder: folder ?? 'Public' };
}
function empty(path: string): Directory {
  return { folder: leaf(path), enabled: false, writable: false, files: [] };
}
function clone(d: Directory): Directory {
  return { folder: d.folder, writable: d.writable, enabled: d.enabled, files: d.files.map(({ name, content }) => ({ name, content })) };
}
/** Characters in the files and web pages of all computers of the lab. */
export function labUsage(host: Pc): number {
  let used = 0;
  for (const d of host.network?.devices.values() ?? [host]) if ('shares' in d) used += (d as Pc).shares.size + (d as Pc).web.size;
  return used;
}
const listing = (d: Directory): Listing => ({ ok: true, names: d.files.map((f) => f.name), writable: d.writable });
/** A bounded virtual disk. Only explicitly shared directories answer requests over simulated TCP. */
export class FolderShare {
  private dirs = new Map(defaults.map((path) => [path, empty(path)]));
  private replies = new WeakMap<Tcb, ShareReply>();
  private mappings = new Map<string, string>();
  constructor(private host: Pc) {}
  get enabled() {
    return this.host.hasDesktop && [...this.dirs.values()].some((d) => d.enabled);
  }
  get drives(): ReadonlyMap<string, string> {
    return this.mappings;
  }
  get shares() {
    return [...this.dirs].filter(([, d]) => d.enabled).map(([path, d]) => ({ path, name: d.folder, writable: d.writable }));
  }
  resolve(path: string) {
    return [...this.dirs.keys()].find((p) => same(path, p));
  }
  directory(path: string) {
    const actual = this.resolve(path);
    const d = actual && this.dirs.get(actual);
    if (!d) return;
    return { ...clone(d), folders: [...this.dirs.keys()].filter((p) => parentDir(p) === actual).map(leaf) };
  }
  usage(drive: string) {
    let used = 0;
    for (const [p, d] of this.dirs) if (p.startsWith(drive.toUpperCase())) for (const f of d.files) used += f.content.length;
    return used;
  }
  /** Characters on both drives. */
  get size() {
    return this.usage('C:') + this.usage('D:');
  }
  snapshot(): ShareConfig {
    const directories: [string, Directory][] = [];
    for (const [path, d] of this.dirs) {
      if (path !== PUBLIC_DIR && (!defaults.includes(path) || d.files.length || d.enabled || d.writable || d.folder !== leaf(path)))
        directories.push([path, clone(d)]);
    }
    return { ...clone(this.dirs.get(PUBLIC_DIR)!), directories, drives: [...this.mappings] };
  }
  restore(config: ShareConfig) {
    if (!this.host.hasDesktop || !config) return false;
    const dirs = config.directories ?? [],
      drives = config.drives ?? [];
    if (!Array.isArray(dirs) || dirs.length > FOLDERS || !Array.isArray(drives) || drives.length > 22) return false;
    // Rebuild off to the side so a malformed import never partially replaces a disk.
    const disk = new FolderShare(this.host);
    const seen = new Set<string>();
    for (const entry of [[PUBLIC_DIR, config] as [string, Directory], ...dirs]) {
      if (!Array.isArray(entry) || entry.length !== 2) return false;
      const [path, d] = entry;
      if (typeof path !== 'string' || path.length > 400 || seen.has(path.toLowerCase()) || !d || !Array.isArray(d.files) || d.files.length > FOLDER_FILES)
        return false;
      seen.add(path.toLowerCase());
      if (!disk.dirs.has(path) && !disk.mkdir(path).ok) return false;
      if (path.length === 2) {
        if (d.enabled !== false || d.writable !== false || d.folder !== path) return false;
      } else if (!disk.configure(d, path)) return false;
      for (const f of d.files) if (!disk.save(f, false, path).ok) return false;
    }
    for (const pair of drives) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== 'string' ||
        typeof pair[1] !== 'string' ||
        !disk.mapDrive(pair[0], pair[1])
      )
        return false;
    }
    this.dirs = disk.dirs;
    this.mappings = disk.mappings;
    return true;
  }
  mapDrive(letter: string, path: string) {
    const key = letter.toUpperCase(),
      parts = remoteParts(path);
    if (!/^[E-Z]:$/.test(key) || !parts || this.mappings.has(key)) return false;
    this.mappings.set(key, '\\\\' + parts.host + '\\' + parts.folder);
    return true;
  }
  unmap(letter: string) {
    return this.mappings.delete(letter.toUpperCase());
  }
  mkdir(path: string): ShareReply {
    const parent = this.resolve(parentDir(path)),
      name = leaf(path);
    if (!parent || !valid(name) || path.split('\\').length > 8) return fail('invalid');
    if (this.resolve(path) || this.dirs.get(parent)!.files.some((f) => same(f.name, name))) return fail('exists');
    if (this.dirs.size >= FOLDERS) return fail('limit');
    const actual = parent + '\\' + name;
    this.dirs.set(actual, empty(actual));
    return listing(this.dirs.get(actual)!);
  }
  rmdir(path: string): ShareReply {
    const actual = this.resolve(path);
    if (!actual || defaults.includes(actual)) return fail('invalid');
    const d = this.directory(actual)!;
    if (d.files.length || d.folders.length) return fail('nonempty');
    this.dirs.delete(actual);
    return listing(d);
  }
  configure({ enabled, writable, folder }: Permissions, path = PUBLIC_DIR) {
    const d = this.dirs.get(this.resolve(path) ?? '');
    if (!d || path.length === 2 || !this.host.hasDesktop || !valid(folder) || typeof enabled !== 'boolean' || typeof writable !== 'boolean')
      return false;
    if (enabled && [...this.dirs.values()].some((other) => other !== d && other.enabled && same(other.folder, folder))) return false;
    Object.assign(d, { enabled, writable, folder });
    return true;
  }
  save(f: SharedFile, overwrite = false, path = PUBLIC_DIR): ShareReply {
    if (!validFile(f)) return fail('invalid');
    const d = this.dirs.get(this.resolve(path) ?? '');
    if (!d) return fail('missing');
    const existing = d.files.find((item) => same(item.name, f.name));
    if ((existing && !overwrite) || this.resolve(path + '\\' + f.name)) return fail('exists');
    const more = f.content.length - (existing?.content.length ?? 0);
    if ((!existing && d.files.length >= FOLDER_FILES) || this.usage(path.slice(0, 2)) + more > DRIVE_CAPACITY) return fail('limit');
    if (more > 0 && this.host.shares === this && labUsage(this.host) + more > LAB_CAPACITY) return fail('quota');
    if (existing) existing.content = f.content;
    else d.files.push({ name: f.name, content: f.content });
    return listing(d);
  }
  remove(name: string, path = PUBLIC_DIR) {
    const d = this.dirs.get(this.resolve(path) ?? '');
    if (!d) return false;
    const index = d.files.findIndex((f) => same(f.name, name));
    if (index < 0) return false;
    d.files.splice(index, 1);
    return true;
  }
  renameDirectory(path: string, name: string): ShareReply {
    const actual = this.resolve(path);
    if (!actual || defaults.includes(actual) || !valid(name)) return fail('invalid');
    const parent = parentDir(actual),
      next = parent + '\\' + name;
    if ((!same(actual, next) && this.resolve(next)) || this.dirs.get(parent)?.files.some((f) => same(f.name, name))) return fail('exists');
    const updated = new Map<string, Directory>();
    for (const [key, value] of this.dirs) {
      const affected = key === actual || key.startsWith(actual + '\\');
      const newKey = affected ? next + key.slice(actual.length) : key;
      updated.set(newKey, value);
    }
    this.dirs = updated;
    const d = this.dirs.get(next)!;
    if (!d.enabled && same(d.folder, leaf(actual))) d.folder = name;
    return listing(d);
  }
  private serve(folder: string, req: ShareRequest): ShareReply {
    if (!this.enabled || !this.host.powered) return fail('closed');
    if (req?.op === 'view') return { ok: true, writable: false, names: [], folders: this.shares.map((s) => s.name) };
    if (!valid(folder)) return fail('invalid');
    const shared = this.shares.find((s) => same(s.name, folder));
    if (!shared) return fail('missing');
    const d = this.dirs.get(shared.path)!;
    if (req?.op === 'list') return listing(d);
    if (req?.op === 'write') return d.writable ? this.save(req, false, shared.path) : fail('readonly');
    if (req?.op !== 'read' || !valid(req.name)) return fail('invalid');
    const file = d.files.find((f) => same(f.name, req.name));
    return file ? { ...listing(d), file: { ...file } } : fail('missing');
  }
  receive(t: Tcb, data: TcpData) {
    if (t.active) {
      if (t.remotePort === 445 && data.shareReply) this.replies.set(t, data.shareReply);
      return;
    }
    if (t.localPort !== 445 || data.text.length > MOST_SENT) return;
    let reply: ShareReply;
    try {
      const { folder, ...req } = JSON.parse(data.text);
      reply = this.serve(folder, req);
    } catch {
      reply = fail('invalid');
    }
    this.host.tcpSend(t, { app: 'share', text: JSON.stringify(reply), shareReply: reply });
  }
  request(path: string, request: ShareRequest): ShareReply {
    if (!this.host.hasDesktop || !this.host.powered) return fail('offline');
    const parts = remoteParts(path);
    if (!parts) return fail('address');
    const ip = this.host.resolveName(parts.host).address;
    if (!ip || !isValidIp(ip)) return fail('address');
    const connection = this.host.connect(ip, 445);
    this.host.network?.run();
    const t = connection.conn;
    if (!t) return fail(connection.status === 'refused' ? 'closed' : 'offline');
    try {
      this.host.tcpSend(t, { app: 'share', text: JSON.stringify({ folder: parts.folder, ...request }) });
      this.host.network?.run();
      return this.replies.get(t) ?? fail('offline');
    } finally {
      this.host.tcpClose(t);
      this.host.network?.run();
    }
  }
}
