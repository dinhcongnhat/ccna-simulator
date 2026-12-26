import { useMemo, useState } from 'react';
import { HTML, LAB_CAPACITY, SITE_FILES, TEXT_LIMIT, dataType, fitsFile, isDataFile, isRasterFile, labUsage, typeOfFile, type Pc, type SharedFile } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { Preview } from '../browser/Preview';
import { diskLoader, diskUrl } from '../browser/sources';
import { webFiles } from './localFile';
export const templateHtml =
  '<style>\nbody { background: #eff6ff; padding: 24px; }\nh1 { color: #1d4ed8; }\n</style>\n<h1>OneNetLab</h1>\n<p>Xin chào!</p>';
export const htmlFile = (name: string) => /\.html?$/i.test(name);
function displayText(file: SharedFile) {
  if (/\.json$/i.test(file.name) && file.content.length < 200_000) {
    try {
      return JSON.stringify(JSON.parse(file.content), null, 2);
    } catch {
      /* Show unformatted drafts. */
    }
  }
  return file.content;
}
export function FileEditor({
  pc,
  vi,
  remote,
  folder,
  print,
  original,
  initial,
  save,
  remove,
  close,
  copy,
  changed,
}: {
  pc: Pc;
  vi: boolean;
  remote: boolean;
  /** Where the file is, on this computer. */
  folder: string;
  print?: (file: SharedFile) => void;
  original?: string;
  initial: SharedFile;
  save: (file: SharedFile) => void;
  remove: () => void;
  close: () => void;
  copy: (cut: boolean) => void;
  changed: (msg: string) => void;
}) {
  const [file, setFile] = useState(initial);
  const [mode, setMode] = useState<'source' | 'split' | 'preview'>(
    isDataFile(initial.content) ? 'preview' : htmlFile(initial.name) ? (remote ? 'preview' : 'split') : 'source',
  );
  const html = htmlFile(file.name);
  const printable = !!file.name.trim() && fitsFile(file.content) && (isRasterFile(file.content) || !isDataFile(file.content));
  const data = isDataFile(file.content);
  const load = useMemo(() => diskLoader(pc), [pc]);
  /** The page becomes the home page of this computer; its styles, scripts and pictures go with it. */
  function publish() {
    const site = pc.web.defaultSite;
    const others = webFiles(pc, folder).filter((f) => f.path !== '/index.html' && f.path !== '/' + encodeURIComponent(file.name));
    const files = new Map(site.files);
    for (const f of others) files.set(f.path, { body: f.content, contentType: typeOfFile(f.path, f.content) });
    if (file.name.toLowerCase() !== 'index.html') files.set('/' + encodeURIComponent(file.name), { body: file.content, contentType: HTML });
    files.set('/index.html', { body: file.content, contentType: HTML });
    let more = 0;
    for (const [path, f] of files) more += f.body.length - (site.files.get(path)?.body.length ?? 0);
    if (files.size > SITE_FILES || labUsage(pc) + more > LAB_CAPACITY) return changed(vi ? 'Trang web quá lớn cho bài lab này.' : 'The site is too large for this lab.');
    const with_ = others.length ? (vi ? ` cùng ${others.length} tệp trong thư mục` : ` with ${others.length} files of its folder`) : '';
    if (!window.confirm(vi ? `Đăng trang này${with_} và bật HTTP trên máy này?` : `Publish this page${with_} and enable HTTP on this PC?`)) return;
    for (const [path, f] of files) site.files.set(path, f);
    pc.httpEnabled = true;
    changed((vi ? 'Đã đăng tại ' : 'Published on ') + (pc.nic.ip ? 'http://' + pc.nic.ip.address + '/' : pc.hostname));
  }
  return (
    <form
      className="explorer-editor"
      onKeyDown={(e) => {
        if (print && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
          e.preventDefault();
          if (printable) print(file);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        save(file);
      }}
    >
      <div className="explorer-tools">
        <input
          type="text"
          required
          data-testid="share-filename"
          aria-label={vi ? 'Tên tệp' : 'File name'}
          maxLength={80}
          value={file.name}
          placeholder="note.txt"
          readOnly={remote}
          onChange={(e) => {
            const name = e.target.value;
            setFile({ ...file, name });
            if (htmlFile(name) && !html) setMode('split');
          }}
        />
        <button type="button" title={vi ? 'Đóng tệp' : 'Close file'} onClick={close}>
          <Glyph name="close" />
        </button>
      </div>
      <div className="explorer-tools view-modes">
        <button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>
          {vi ? 'Nội dung' : 'Source'}
        </button>
        <button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
          {vi ? 'Song song' : 'Split'}
        </button>
        <button type="button" data-testid="file-preview-btn" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
          {vi ? 'Xem trước' : 'Preview'}
        </button>
        {print && (
          <button
            type="button"
            disabled={!printable}
            data-testid="file-print"
            aria-keyshortcuts="Control+p Meta+p"
            title="Ctrl+P"
            onClick={() => print(file)}
          >
            <Glyph name="office" size={16} />
            {vi ? 'In' : 'Print'}
          </button>
        )}
      </div>
      <div className={'explorer-panes ' + mode}>
        {mode !== 'preview' && (
          <textarea
            spellCheck={false}
            data-testid="share-content"
            aria-label={vi ? 'Nội dung' : 'Contents'}
            value={data ? file.content.slice(0, 400) + '…' : file.content}
            maxLength={data ? undefined : TEXT_LIMIT}
            readOnly={remote || data}
            onChange={(e) => setFile({ ...file, content: e.target.value })}
          />
        )}
        {mode !== 'source' && <Preview body={displayText(file)} contentType={html ? HTML : (dataType(file.content.slice(0, 5) === 'data:' ? file.content : '') ?? (/\.svg$/i.test(file.name) ? 'image/svg+xml' : 'text/plain'))} url={diskUrl(folder + '\\' + (file.name || 'index.html'))} load={load} vi={vi} />}
      </div>
      <div className="explorer-tools">
        <button className="btn-primary" data-testid="share-save">
          <Glyph name={remote ? 'download' : 'save'} size={15} />
          {remote ? (vi ? 'Lưu về máy' : 'Save a copy') : vi ? 'Lưu' : 'Save'}
        </button>
        {html && !remote && (
          <button type="button" onClick={publish} title="/index.html" data-testid="file-publish">
            <Glyph name="browser" size={15} />
            {vi ? 'Đăng web' : 'Publish'}
          </button>
        )}
        {original && !remote && (
          <>
            <button type="button" title={vi ? 'Sao chép' : 'Copy'} onClick={() => copy(false)}>
              <Glyph name="copy" size={16} />
            </button>
            <button type="button" title={vi ? 'Cắt' : 'Cut'} onClick={() => copy(true)}>
              <Glyph name="cut" size={16} />
            </button>
            <button type="button" title={vi ? 'Xóa' : 'Delete'} onClick={remove}>
              <Glyph name="trash" size={16} />
            </button>
          </>
        )}
      </div>
    </form>
  );
}
