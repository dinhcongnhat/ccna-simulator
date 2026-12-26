import { leaf, localPath, parentDir, type FolderShare, type ShareReply, type SharedFile } from '../services/shares';

const missing = 'The system cannot find the path specified.';
const denied = 'Access is denied.';
const success = 'The command completed successfully.';
function status(reply: ShareReply) {
  if (reply.ok) return success;
  return {
    missing,
    address: missing,
    readonly: denied,
    closed: 'The network name cannot be found.',
    offline: 'The network path was not found.',
    invalid: 'Invalid name or file size.',
    exists: 'A file or directory already exists.',
    limit: 'Not enough storage.',
    quota: 'The lab cannot hold more files: all computers together are at their limit.',
    nonempty: 'The directory is not empty.',
  }[reply.error];
}
const printable = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
const display = (path: string) => (path.length === 2 ? path + '\\' : path);

/** The command prompt and Explorer share this host's virtual volumes and network drive mappings. */
export class DriveCommands {
  private current = 'C:';
  constructor(private disk: FolderShare) {}
  get cwd() {
    return display(this.current);
  }
  private path(raw: string) {
    if (raw.startsWith('\\\\')) return raw.replace(/\\+$/, '');
    const path = localPath(raw, this.current);
    const mapped = this.disk.drives.get(path.slice(0, 2));
    return mapped ? mapped + path.slice(2) : path;
  }
  private list(path: string): ShareReply {
    if (path.startsWith('\\\\')) return this.disk.request(path, { op: 'list' });
    const dir = this.disk.directory(path);
    return dir ? { ok: true, writable: true, names: dir.files.map((f) => f.name), folders: dir.folders } : { ok: false, error: 'missing' };
  }
  private read(path: string): ShareReply {
    const name = leaf(path),
      dir = parentDir(path);
    if (path.startsWith('\\\\')) return this.disk.request(dir, { op: 'read', name });
    const file = this.disk.directory(dir)?.files.find((f) => f.name.toLowerCase() === name.toLowerCase());
    return file ? { ok: true, names: [], writable: true, file } : { ok: false, error: 'missing' };
  }
  private write(path: string, file: SharedFile): ShareReply {
    return path.startsWith('\\\\') ? this.disk.request(path, { op: 'write', ...file }) : this.disk.save(file, false, path);
  }
  /** The text of a file, for a program that sends it away. */
  readText(name: string): string | undefined {
    const file = this.read(this.path(name));
    return file.ok ? file.file?.content : undefined;
  }
  /** Saves what a program fetched; returns the problem when it cannot. */
  saveText(name: string, content: string): string | undefined {
    const path = this.path(name);
    const file = { name: leaf(path), content };
    const reply = path.startsWith('\\\\') ? this.write(parentDir(path), file) : this.disk.save(file, true, parentDir(path));
    return reply.ok ? undefined : status(reply);
  }
  run(line: string): string | undefined {
    const args = (line.trim().match(/"[^"]*"|[^\s]+/g) ?? []).map((s) => s.replace(/^"|"$/g, ''));
    const cmd = args.shift()?.toLowerCase() ?? '';
    const [a = '', b = '', c = ''] = args;
    if (cmd === 'cd' || cmd === 'chdir' || cmd === 'cd..' || cmd === 'cd\\' || /^[a-z]:$/.test(cmd)) {
      if (!a && (cmd === 'cd' || cmd === 'chdir')) return this.cwd;
      const raw = cmd.endsWith(':') ? cmd : cmd.startsWith('cd') && cmd.length > 2 ? cmd.slice(2) : a.toLowerCase() === '/d' ? b : a;
      if (raw.startsWith('\\\\')) return 'CMD does not support UNC paths as current directories. Use net use.';
      const next = localPath(raw, this.current);
      const reply = this.list(this.path(next));
      if (!reply.ok) return status(reply);
      this.current = this.disk.resolve(next) ?? next;
      return '';
    }
    if (cmd === 'dir') {
      const path = this.path(a.toLowerCase() === '/b' ? b : a);
      const result = this.list(path);
      if (!result.ok) return status(result);
      const folders = result.folders ?? [];
      if (args.some((s) => s.toLowerCase() === '/b')) return [...folders, ...result.names].join('\n');
      return [
        ' Directory of ' + display(path),
        '',
        ...folders.map((n) => ' <DIR>   ' + n),
        ...result.names.map((n) => '         ' + n),
        '',
        result.names.length + ' File(s)    ' + folders.length + ' Dir(s)',
      ].join('\n');
    }
    if (cmd === 'md' || cmd === 'mkdir') return status(this.disk.mkdir(this.path(a)));
    if (cmd === 'rd' || cmd === 'rmdir') return status(this.disk.rmdir(this.path(a)));
    if (cmd === 'type') {
      const file = this.read(this.path(a));
      return file.ok ? printable(file.file?.content ?? '') : status(file);
    }
    if (cmd === 'echo') {
      const match = /^echo\s+(.*?)\s*(>>?)\s*(.+)$/i.exec(line.trim());
      if (!match) return printable(args.join(' '));
      const path = this.path(match[3]!.replace(/^"|"$/g, ''));
      const old = match[2] === '>>' ? this.read(path) : undefined;
      const file = { name: leaf(path), content: (old?.ok ? (old.file?.content ?? '') : '') + printable(match[1]!) + '\r\n' };
      const reply = path.startsWith('\\\\') ? this.write(parentDir(path), file) : this.disk.save(file, true, parentDir(path));
      return reply.ok ? '' : status(reply);
    }
    if (cmd === 'del' || cmd === 'erase') {
      const path = this.path(a);
      return this.disk.remove(leaf(path), parentDir(path)) ? '' : missing;
    }
    if (['copy', 'move', 'ren', 'rename'].includes(cmd)) {
      if (!a || !b) return 'The syntax of the command is incorrect.';
      const src = this.path(a);
      if (src.startsWith('\\\\') && cmd !== 'copy') return denied;
      const original = this.read(src);
      if (!original.ok || !original.file) return status(original);
      const dst = cmd.startsWith('ren') ? parentDir(src) + '\\' + b : this.path(b);
      const dir = this.list(dst).ok;
      const result = this.write(dir ? dst : parentDir(dst), { name: dir ? leaf(src) : leaf(dst), content: original.file.content });
      if (!result.ok) return status(result);
      if (cmd !== 'copy') this.disk.remove(leaf(src), parentDir(src));
      return cmd === 'copy' ? '        1 file(s) copied.' : success;
    }
    if (cmd === 'net') {
      if (a.toLowerCase() === 'use') {
        if (!b) return [...this.disk.drives].map(([k, v]) => k + '   ' + v).join('\n') || 'There are no entries in the list.';
        if (c.toLowerCase() === '/delete') return this.disk.unmap(b) ? success : missing;
        if (!c) return this.disk.drives.get(b.toUpperCase()) ?? missing;
        const result = this.disk.request(c, { op: 'list' });
        if (!result.ok) return status(result);
        return this.disk.mapDrive(b, c) ? success : 'Invalid or occupied drive letter.';
      }
      if (a.toLowerCase() === 'view' && b) {
        const result = this.disk.request(b, { op: 'view' });
        return result.ok ? (result.folders ?? []).join('\n') : status(result);
      }
      if (a.toLowerCase() === 'share')
        return (
          this.disk.shares.map((d) => d.name + '   ' + d.path + '   ' + (d.writable ? 'Read & upload' : 'Read')).join('\n') ||
          'No folders shared.'
        );
      return 'net share | net view \\\\host | net use Z: \\\\host\\share | net use Z: /delete';
    }
    return undefined;
  }
}
