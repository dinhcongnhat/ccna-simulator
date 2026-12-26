import { readLocalFile } from './localFile';
import { useState, useRef } from 'react';
import {
  PUBLIC_DIR,
  USER_DIR,
  leaf,
  localPath,
  parentDir,
  type Pc,
  type ShareError,
  type SharedFile,
  type ShareRequest,
  type ShareReply,
} from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { FileEditor, templateHtml, htmlFile } from './FileEditor';
import { ExplorerHome, shortcuts, folderTitle } from './ExplorerHome';

const errors: Record<ShareError, [string, string]> = {
  address: ['Kiểm tra IP hoặc đường dẫn.', 'Check the address or path.'],
  offline: ['Không kết nối được máy đích.', 'Host unreachable.'],
  closed: ['Máy đích từ chối kết nối. Kiểm tra chia sẻ.', 'Connection refused. Check sharing.'],
  missing: ['Không tìm thấy tệp hoặc thư mục.', 'File or folder not found.'],
  readonly: ['Thư mục chỉ cho phép đọc.', 'Read-only folder.'],
  invalid: ['Kiểm tra tên tệp, tên chia sẻ hoặc kích thước.', 'Check the name, share alias or file size.'],
  limit: ['Ổ đĩa đầy hoặc thư mục quá nhiều tệp.', 'Disk full or too many files in the folder.'],
  quota: ['Bài lab đã chứa tối đa 10 MB tệp. Xóa bớt tệp trên các máy.', 'The lab holds 10 MB of files at most. Delete some on any computer.'],
  exists: ['Tên đã tồn tại.', 'File already exists.'],
  nonempty: ['Thư mục chưa trống.', 'Directory is not empty.'],
};
type Listing = Extract<ShareReply, { ok: true }>;
type Edit = { file: SharedFile; original?: string };
const home = 'This PC',
  net = 'network';
const showPath = (path: string) => (path === net ? '' : path.length === 2 ? path + '\\' : path);
export function SharedFolders({ pc, vi, onChanged, print, startHome = false }: { print?:(file:SharedFile)=>void; pc: Pc; vi: boolean; onChanged: () => void; startHome?: boolean }) {
  const disk = pc.shares;
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const initial = startHome ? home : PUBLIC_DIR;
  const [location, setLocation] = useState(initial);
  const [address, setAddress] = useState(initial);
  const [back, setBack] = useState<string[]>([]);
  const [forward, setForward] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<Listing>();
  const [edit, setEdit] = useState<Edit>();
  const [source, setSource] = useState('');
  const [clip, setClip] = useState<{ name: string; from: string; cut: boolean }>();
  const [folderName, setFolder] = useState(disk.directory(initial)?.folder ?? '');
  const [local, setLocal] = useState(PUBLIC_DIR);
  const [letter, setLetter] = useState('Z:');
  const remote = location === net || location.startsWith('\\\\');
  const dir = disk.directory(location);
  const filter = (name: string) => name.toLowerCase().includes(query.toLowerCase());
  const error = (code: ShareError) => setMessage(errors[code][vi ? 0 : 1]);
  function changed(msg = '') {
    setMessage(msg);
    onChanged();
  }
  function send(path: string, req: ShareRequest) {
    const reply = disk.request(path, req);
    onChanged();
    if (!reply.ok) {
      if (!['exists', 'limit', 'quota'].includes(reply.error)) {
        setResult(undefined);
        setEdit(undefined);
      }
      error(reply.error);
      return false;
    }
    setResult(reply);
    setEdit(reply.file ? { file: reply.file } : undefined);
    setMessage(req.op === 'write' ? (vi ? 'Đã gửi tệp.' : 'File sent.') : '');
    return true;
  }
  function go(raw: string, direction: 'back' | 'next' | 'new' = 'new') {
    let opening: Edit | undefined;
    let path = raw.trim().replaceAll('/', '\\');
    setMessage('');
    if (![home, net].includes(path)) {
      const mapped = disk.drives.get(path.slice(0, 2).toUpperCase());
      if (mapped) path = mapped + path.slice(2);
      if (path.startsWith('\\\\') || (!path.includes(':') && (remote || (/^[\w-]+(\.[\w-]+)+$/.test(path) && !dir)))) {
        const unc = '\\\\' + path.replace(/^\\+|\\+$/g, '');
        const view = path.startsWith('\\\\') && !unc.slice(2).includes('\\');
        const parts = unc.slice(2).split('\\');
        if (parts.length === 3) {
          const reply = disk.request(parentDir(unc), { op: 'read', name: leaf(unc) });
          onChanged();
          if (!reply.ok) return error(reply.error);
          if (!reply.file) return error('missing');
          opening = { file: reply.file };
          path = parentDir(unc);
          setResult(reply);
        } else {
          if (!send(unc, { op: view ? 'view' : 'list' })) return;
          path = view || unc.slice(2).includes('\\') ? unc : unc + '\\Public';
        }
      } else {
        const full = localPath(path, dir ? location : 'C:');
        const actual = disk.resolve(full);
        if (!actual) {
          const file = disk.directory(parentDir(full))?.files.find((f) => f.name.toLowerCase() === leaf(full).toLowerCase());
          if (!file) return error('missing');
          path = disk.resolve(parentDir(full))!;
          opening = { file, original: file.name };
        } else path = actual;
      }
    }
    if (path !== location) {
      setBack(direction === 'back' ? back.slice(0, -1) : [...back.slice(-49), location]);
      setForward(direction === 'back' ? [...forward, location] : direction === 'next' ? forward.slice(0, -1) : []);
    }
    if (!path.startsWith('\\\\')) setResult(undefined);
    if (dir) setLocal(location);
    setLocation(path);
    setAddress(showPath(path));
    setFolder(disk.directory(path)?.folder ?? '');
    setEdit(opening);
    setSource('');
    setQuery('');
  }
  function configure(enabled: boolean, writable: boolean, folder: string) {
    if (!disk.configure({ enabled, writable, folder }, location)) return error('invalid');
    changed(vi ? 'Đã lưu chia sẻ.' : 'Sharing updated.');
  }
  function save(file: SharedFile) {
    const target = remote ? local : location;
    const rename = edit?.original && edit.original !== file.name;
    const result = disk.save(file, !!edit?.original && !rename, target);
    if (!result.ok) return error(result.error);
    if (rename) disk.remove(edit!.original!, location);
    setEdit(undefined);
    changed((vi ? 'Đã lưu · ' : 'Saved · ') + target + '\\' + file.name);
  }
  function paste() {
    if (!clip) return;
    const file = disk.directory(clip.from)?.files.find((f) => f.name === clip.name);
    if (!file) return error('missing');
    const saved = disk.save(file, false, location);
    if (!saved.ok) return error(saved.error);
    if (clip.cut) {
      disk.remove(clip.name, clip.from);
      setClip(undefined);
    }
    changed();
  }
  function createFolder() {
    const name = window.prompt(vi ? 'Tên thư mục' : 'Folder name');
    if (!name) return;
    const reply = disk.mkdir(location + '\\' + name);
    if (!reply.ok) return error(reply.error);
    changed();
  }
  const tooLarge = vi ? 'Tối đa 1 MB văn bản, hoặc 2 MB ảnh, phông chữ, âm thanh, video.' : 'At most 1 MB of text, or a 2 MB picture, font, sound or video.';
  async function importFile(file: File) {
    try {
      const content = await readLocalFile(file);
      setEdit({ file: { name: file.name, content } });
      setMessage(vi ? 'Bản xem trước · Bấm Lưu để nhập tệp.' : 'Preview · Select Save to import.');
    } catch {
      setMessage(tooLarge);
    }
  }
  /** Several files, or a folder with what is in it, are saved right away. */
  async function importMany(chosen: File[]) {
    let done = 0;
    const left: string[] = [];
    let full: ShareError | undefined;
    for (const file of chosen.slice(0, 500)) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      const name = parts.pop()!;
      if (parts.some((p) => p.startsWith('.') || p === 'node_modules') || name.startsWith('.')) continue;
      const content = await readLocalFile(file).catch(() => undefined);
      let target = location;
      for (const p of parts) {
        const next = target + '\\' + p;
        if (!disk.resolve(next)) disk.mkdir(next);
        target = next;
      }
      const reply = content === undefined ? undefined : disk.save({ name, content }, true, target);
      if (reply?.ok) done++;
      else left.push(name);
      if (reply && !reply.ok && (reply.error === 'limit' || reply.error === 'quota')) full = reply.error;
    }
    setEdit(undefined);
    const skipped = left.length ? (vi ? ` · bỏ qua ${left.length}: ` : ` · ${left.length} left out: `) + left.slice(0, 3).join(', ') + (left.length > 3 ? '…' : '') : '';
    changed((vi ? `Đã nhập ${done} tệp` : `${done} files imported`) + skipped + (left.length ? '. ' + (full ? errors[full][vi ? 0 : 1] : tooLarge) : ''));
  }
  const files = remote ? result?.names : dir?.files.map((f) => f.name);
  const folders = remote ? result?.folders : dir?.folders;
  const selected = disk.directory(local)?.files.find((f) => f.name === source);
  const up = remote ? (location === net ? home : net) : parentDir(location) || home;
  const openFile = (name: string) => {
    setMessage('');
    if (remote) send(location, { op: 'read', name });
    else {
      const file = dir?.files.find((f) => f.name === name);
      if (file) setEdit({ original: name, file });
    }
  };
  return (
    <div className="share-app explorer">
      <form
        className="explorer-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (address) go(address);
        }}
      >
        <button type="button" title={vi ? 'Quay lại' : 'Back'} disabled={!back.length} onClick={() => go(back.at(-1)!, 'back')}>
          ←
        </button>
        <button type="button" title={vi ? 'Tiếp' : 'Forward'} disabled={!forward.length} onClick={() => go(forward.at(-1)!, 'next')}>
          →
        </button>
        <button type="button" title={vi ? 'Thư mục cha' : 'Up'} disabled={location === home} onClick={() => go(up)}>
          ↑
        </button>
        <div className="explorer-address">
          <Glyph name={remote ? 'ip' : 'computer'} size={16} />
          <input
            type="text"
            aria-label={remote ? (vi ? 'Đường dẫn mạng' : 'Network path') : vi ? 'Địa chỉ' : 'Address'}
            data-testid="share-path"
            maxLength={400}
            placeholder="\\192.168.10.10\Public"
            value={address}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setAddress(e.target.value)}
          />
          <button title={vi ? 'Mở' : 'Go'} data-testid="share-connect" disabled={!address}>
            {remote ? (vi ? 'Kết nối' : 'Connect') : '→'}
          </button>
        </div>
        <input
          className="explorer-search"
          type="search"
          aria-label={vi ? 'Tìm kiếm' : 'Search'}
          placeholder={vi ? 'Tìm kiếm…' : 'Search…'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      <div className="explorer-body">
        <nav className="explorer-side" aria-label="Explorer">
          <button aria-pressed={location === home} onClick={() => go(home)}>
            <Glyph name="computer" />
            This PC
          </button>
          {shortcuts.map((d) => (
            <button key={d.path} aria-pressed={location === d.path} onClick={() => go(d.path)}>
              <Glyph name={d.icon} />
              {folderTitle(d.name, vi)}
            </button>
          ))}
          <button aria-pressed={location === PUBLIC_DIR} onClick={() => go(PUBLIC_DIR)}>
            <Glyph name="files" />
            Public
          </button>
          <hr />
          {['C:', 'D:'].map((letter) => (
            <button key={letter} aria-pressed={location === letter} onClick={() => go(letter)}>
              <Glyph name="drive" />
              {letter === 'C:' ? 'Local Disk' : 'Data'} ({letter})
            </button>
          ))}
          <button aria-pressed={remote} onClick={() => go(net)}>
            <Glyph name="ip" />
            {vi ? 'Mạng' : 'Network'}
          </button>
          {[...disk.drives].map(([letter, path]) => (
            <button key={letter} title={path} onClick={() => go(path)}>
              <Glyph name="drive" />
              {letter} {leaf(path)}
            </button>
          ))}
        </nav>
        <main className="explorer-main">
          {location === home ? (
            <ExplorerHome
              pc={pc}
              vi={vi}
              filter={filter}
              go={go}
              unmap={(l) => {
                disk.unmap(l);
                changed();
              }}
            />
          ) : (
            <>
              {dir && (
                <div className="explorer-tools">
                  <button onClick={createFolder} data-testid="folder-new">
                    <Glyph name="files" size={16} />
                    {vi ? 'Thư mục mới' : 'New folder'}
                  </button>
                  <button
                    data-testid="share-new"
                    onClick={() => {
                      setMessage('');
                      setEdit({ file: { name: '', content: '' } });
                    }}
                  >
                    <Glyph name="plus" size={15} />
                    {vi ? 'Tệp mới' : 'New file'}
                  </button>
                  <button
                    data-testid="html-new"
                    onClick={() => {
                      setMessage('');
                      setEdit({ file: { name: 'index.html', content: templateHtml } });
                    }}
                  >
                    <Glyph name="code" size={16} />
                    HTML
                  </button>
                  <input
                    type="file"
                    data-testid="file-import"
                    ref={picker}
                    hidden
                    multiple
                    accept=".txt,.json,.csv,.html,.htm,.md,.css,.js,.mjs,.xml,.svg,.log,.png,.jpg,.jpeg,.gif,.webp,.avif,.ico,.woff,.woff2,.ttf,.otf,.mp3,.wav,.ogg,.mp4,.webm"
                    onChange={(e) => {
                      const chosen = [...(e.target.files ?? [])];
                      e.target.value = '';
                      if (chosen.length === 1) void importFile(chosen[0]!);
                      else if (chosen.length) void importMany(chosen);
                    }}
                  />
                  <input
                    type="file"
                    data-testid="folder-import"
                    ref={(el) => {
                      folderPicker.current = el;
                      el?.setAttribute('webkitdirectory', '');
                    }}
                    hidden
                    multiple
                    onChange={(e) => {
                      const chosen = [...(e.target.files ?? [])];
                      e.target.value = '';
                      if (chosen.length) void importMany(chosen);
                    }}
                  />
                  <button onClick={() => picker.current?.click()}>
                    <Glyph name="upload" size={15} />
                    {vi ? 'Mở tệp' : 'Open files'}
                  </button>
                  <button onClick={() => folderPicker.current?.click()} title={vi ? 'Nhập cả thư mục trang web từ máy của bạn' : 'Bring in a whole web site folder from your computer'}>
                    <Glyph name="upload" size={15} />
                    {vi ? 'Mở thư mục' : 'Open folder'}
                  </button>
                  {clip && (
                    <button onClick={paste} title={clip.name}>
                      <Glyph name="copy" size={15} />
                      {vi ? 'Dán' : 'Paste'}
                    </button>
                  )}
                </div>
              )}
              {dir && location.length > 2 && (
                <div className="explorer-perms">
                  <label>
                    <input
                      type="checkbox"
                      data-testid="share-enabled"
                      checked={dir.enabled}
                      onChange={(e) => configure(e.target.checked, dir.writable, dir.folder)}
                    />
                    {vi ? 'Chia sẻ thư mục' : 'Share folder'}
                  </label>
                  {dir.enabled && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          data-testid="share-write"
                          checked={dir.writable}
                          onChange={(e) => configure(dir.enabled, e.target.checked, dir.folder)}
                        />
                        {vi ? 'Cho gửi tệp' : 'Allow uploads'}
                      </label>
                      <code>{pc.nic.ip ? '\\\\' + pc.nic.ip.address + '\\' + dir.folder : vi ? 'Chưa có IP' : 'No IP'}</code>
                      <details>
                        <summary>{vi ? 'Tên chia sẻ' : 'Share name'}</summary>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            configure(true, dir.writable, folderName);
                          }}
                        >
                          <input
                            type="text"
                            maxLength={48}
                            aria-label="Share name"
                            value={folderName}
                            onChange={(e) => setFolder(e.target.value)}
                          />
                          <button>{vi ? 'Đổi tên' : 'Rename'}</button>
                        </form>
                      </details>
                    </>
                  )}
                </div>
              )}
              {remote && !result && (
                <div className="explorer-network">
                  <Glyph name="ip" size={40} />
                  <h3>{vi ? 'Kết nối thư mục mạng' : 'Connect to a shared folder'}</h3>
                  <code>\\192.168.10.10\Public</code>
                  <p>{vi ? 'Nhập IP hoặc đường dẫn ở thanh địa chỉ.' : 'Enter a host or folder path in the address bar.'}</p>
                </div>
              )}
              {remote && result && !result.folders && (
                <>
                  <div className="explorer-tools">
                    <strong>{result.writable ? (vi ? 'Đọc và gửi' : 'Read & upload') : vi ? 'Chỉ đọc' : 'Read only'}</strong>
                    <select aria-label="Drive letter" value={letter} onChange={(e) => setLetter(e.target.value)}>
                      {Array.from('ZYXWVUTSRQPONMLKJIHGFE', (c) => c + ':').map((l) => (
                        <option key={l} disabled={disk.drives.has(l)}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        if (!disk.mapDrive(letter, location)) return error('exists');
                        changed(vi ? 'Đã kết nối ổ mạng.' : 'Drive mapped.');
                      }}
                    >
                      {vi ? 'Gắn ổ mạng' : 'Map drive'}
                    </button>
                  </div>
                  <div className="explorer-tools">
                    <label>{vi ? 'Máy này' : 'This PC'}</label>
                    <select
                      aria-label="Local folder"
                      value={local}
                      onChange={(e) => {
                        setLocal(e.target.value);
                        setSource('');
                      }}
                    >
                      {[...new Set([local, PUBLIC_DIR, ...shortcuts.map((d) => d.path), 'C:', 'D:'])].map((p) => (
                        <option key={p} value={p}>
                          {leaf(p)}
                        </option>
                      ))}
                    </select>
                    {result.writable && (
                      <>
                        <select aria-label={vi ? 'Tệp trên máy' : 'Local file'} value={source} onChange={(e) => setSource(e.target.value)}>
                          <option value="">{vi ? 'Chọn tệp' : 'Select a file'}</option>
                          {disk.directory(local)?.files.map((f) => (
                            <option key={f.name}>{f.name}</option>
                          ))}
                        </select>
                        <button disabled={!selected} onClick={() => selected && send(location, { op: 'write', ...selected })}>
                          <Glyph name="upload" size={15} />
                          {vi ? 'Gửi' : 'Upload'}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
              {(files || folders) && (
                <div className={'explorer-columns' + (edit ? ' editing' : '')}>
                  <div className="share-list">
                    {folders?.filter(filter).map((name) => (
                      <div key={name} className="explorer-item">
                        <button onClick={() => go(location + '\\' + name)}>
                          <Glyph name="files" />
                          {name}
                        </button>
                        {!remote &&
                          location !== USER_DIR &&
                          location !== 'C:\\Users' &&
                          !['C:\\Users', PUBLIC_DIR].includes(location + '\\' + name) && (
                            <>
                              <button
                                title={vi ? 'Đổi tên' : 'Rename'}
                                onClick={() => {
                                  const next = window.prompt(vi ? 'Tên mới' : 'New name', name);
                                  if (next) {
                                    const reply = disk.renameDirectory(location + '\\' + name, next);
                                    if (!reply.ok) return error(reply.error);
                                    changed();
                                  }
                                }}
                              >
                                <Glyph name="edit" size={14} />
                              </button>
                              <button
                                title={vi ? 'Xóa thư mục' : 'Delete folder'}
                                onClick={() => {
                                  if (!confirm((vi ? 'Xóa ' : 'Delete ') + name + '?')) return;
                                  const reply = disk.rmdir(location + '\\' + name);
                                  if (!reply.ok) return error(reply.error);
                                  changed();
                                }}
                              >
                                <Glyph name="trash" size={14} />
                              </button>
                            </>
                          )}
                      </div>
                    ))}
                    {files?.filter(filter).map((name) => (
                      <button key={name} aria-pressed={name === edit?.file.name} onClick={() => openFile(name)}>
                        <Glyph name={htmlFile(name) ? 'code' : 'file'} />
                        {name}
                      </button>
                    ))}
                    {!folders?.some(filter) && !files?.some(filter) && (
                      <span>{query ? (vi ? 'Không có kết quả' : 'No results') : vi ? 'Thư mục trống' : 'Empty folder'}</span>
                    )}
                  </div>
                  {edit && (
                    <FileEditor print={print}
                      key={location + '|' + (edit.original ? 'edit:' : 'new:') + edit.file.name + '|' + edit.file.content.length}
                      pc={pc}
                      vi={vi}
                      remote={remote}
                      folder={remote ? local : location}
                      original={edit.original}
                      initial={edit.file}
                      save={save}
                      close={() => setEdit(undefined)}
                      changed={changed}
                      remove={() => {
                        if (edit.original && window.confirm((vi ? 'Xóa ' : 'Delete ') + edit.original + '?')) {
                          disk.remove(edit.original, location);
                          setEdit(undefined);
                          changed();
                        }
                      }}
                      copy={(cut) => {
                        setClip({ name: edit.original!, from: location, cut });
                        changed(vi ? 'Chọn thư mục đích và bấm Dán.' : 'Choose a destination and select Paste.');
                      }}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      <div className="explorer-status" role="status">
        {message || (location === home ? pc.hostname : (files?.length ?? 0) + (folders?.length ?? 0) + (vi ? ' mục' : ' items'))}
      </div>
    </div>
  );
}
