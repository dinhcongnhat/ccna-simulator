import { useState } from 'react';
import { HTML, fileLimit, isRasterFile, type Pc, type SharedFile } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { Preview } from '../browser/Preview';
export const templateHtml =
  '<style>\nbody { background: #eff6ff; padding: 24px; }\nh1 { color: #1d4ed8; }\n</style>\n<h1>OneNetLab</h1>\n<p>Xin chào!</p>';
export const htmlFile = (name: string) => /\.html?$/i.test(name);
function displayText(file: SharedFile) {
  if (/\.json$/i.test(file.name)) {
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
    isRasterFile(initial.content) ? 'preview' : htmlFile(initial.name) ? (remote ? 'preview' : 'split') : 'source',
  );
  const html = htmlFile(file.name);
  const printable = !!file.name.trim() && (isRasterFile(file.content) || file.content.length <= fileLimit(file.name));
  const raster = isRasterFile(file.content);
  function publish() {
    const site = pc.web.defaultSite;
    if (!window.confirm(vi ? 'Thay trang chủ /index.html và bật HTTP trên máy này?' : 'Replace /index.html and enable HTTP on this PC?'))
      return;
    site.files.set('/index.html', { body: file.content, contentType: HTML });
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
          maxLength={48}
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
            value={file.content}
            maxLength={fileLimit(file.name)}
            readOnly={remote || raster}
            onChange={(e) => setFile({ ...file, content: e.target.value })}
          />
        )}
        {mode !== 'source' && <Preview body={displayText(file)} contentType={html ? HTML : raster ? 'image/png' : 'text/plain'} />}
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
