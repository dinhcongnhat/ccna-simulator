import { useState, type FormEvent } from 'react';
import { loadSite } from '../../state/site';
import { apiClient } from '../../services/apiClient';
import type { Chapter } from '../academy/chapters';
import chapters from '../academy/textbooks.json';
import type { Change } from './types';
import { Module, number, Problem, send, State, useLoad, useT, useWork, when } from './ui';

interface Doc {
  id: string;
  file: string;
  titleVi: string;
  titleEn: string;
  term: number;
  pages: number;
  published: boolean;
  size: number;
  updatedAtUtc: string;
}
const MOST = 25 * 1024 * 1024;

async function countPages(file: File): Promise<number> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  GlobalWorkerOptions.workerSrc = worker.default;
  const task = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
  try {
    return (await task.promise).numPages;
  } finally {
    void task.destroy();
  }
}

export function Books() {
  const { vi, t } = useT();
  const content = useLoad<{ changes: Change[] }>('/admin/content');
  const docs = useLoad<Doc[]>('/admin/documents');
  const { run, busy, line, say } = useWork();
  const [open, edit] = useState<string>();
  const after = (reload: () => void) => () => {
    edit(undefined);
    reload();
    void loadSite(true);
  };
  const change = (b: Chapter) => content.data?.changes?.find((c) => c.kind === 'book' && c.key === b.file);
  const put = (b: Chapter, next: Partial<Change>) => {
    const { hidden = false, titleVi = '', titleEn = '' } = { ...change(b), ...next };
    return run(() => send('PUT', '/admin/content/book/' + b.file, { hidden, titleVi, titleEn }), t('Đã lưu.', 'Saved.'), after(content.reload));
  };
  const upload = async (file: File) => {
    if (file.size > MOST) return say({ text: t('Tệp tối đa 25 MB.', 'Files may have 25 MB.'), bad: true });
    let pages: number;
    try {
      pages = await countPages(file);
    } catch {
      return say({ text: t('Không đọc được tệp PDF này.', 'This PDF cannot be read.'), bad: true });
    }
    const title = file.name.replace(/\.pdf$/i, '');
    await run(
      async () => {
        return apiClient.request(`/admin/documents?title=${encodeURIComponent(title)}&pages=${pages}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file });
      },
      t('Đã tải lên, đang ẩn. Bấm Hiện để mở cho học viên.', 'Uploaded and hidden. Choose Show to open it to learners.'),
      docs.reload,
    );
  };
  const saveDoc = (d: Doc, next: Partial<Doc>) => run(() => send('PUT', '/admin/documents/' + d.id, { ...d, ...next }), t('Đã lưu.', 'Saved.'), after(docs.reload));
  return (
    <Module
      id="books"
      title={t('Giáo trình', 'Textbooks')}
      actions={
        <label className="btn-primary btn-sm" style={{ cursor: 'pointer' }}>
          {t('Tải PDF lên', 'Upload PDF')}
          <input type="file" className="sr-only" accept="application/pdf" disabled={busy} data-testid="document-upload" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }} />
        </label>
      }
    >
      {line}
      <Problem error={docs.error} reload={docs.reload} />
      {!!docs.data?.length && (
        <section className="panel-card" data-testid="documents">
          <h2>{t('Tài liệu đã thêm', 'Added documents')}</h2>
          <div className="admin-scroll">
            <table className="academy-table">
              <tbody>
                {docs.data.map((d) => (
                  <tr key={d.id}>
                    <td>
                      {open === d.id ? (
                        <Titles vi={d.titleVi} en={d.titleEn} term={d.term} busy={busy} close={() => edit(undefined)} save={(titleVi, titleEn, term) => void saveDoc(d, { titleVi, titleEn, term })} />
                      ) : (
                        <><strong>{(!vi && d.titleEn) || d.titleVi}</strong><small>{t('Kỳ', 'Term')} {d.term} · {d.pages} {t('trang', 'pages')} · {number(d.size / 1e6, vi, 1)} MB · {when(d.updatedAtUtc)}</small></>
                      )}
                    </td>
                    <td><State on={d.published} yes={t('Đang hiện', 'Shown')} no={t('Đang ẩn', 'Hidden')} /></td>
                    <td>
                      <div className="admin-actions">
                        {d.published && <a className="btn-xs" href={'#/textbooks/' + d.file}>{t('Đọc', 'Read')}</a>}
                        <button type="button" className="btn-xs" onClick={() => edit(d.id)}>{t('Sửa', 'Edit')}</button>
                        <button type="button" className="btn-xs" disabled={busy} onClick={() => void saveDoc(d, { published: !d.published })}>{d.published ? t('Ẩn', 'Hide') : t('Hiện', 'Show')}</button>
                        <button type="button" className="btn-xs" disabled={busy} onClick={() => window.confirm(t(`Xóa “${d.titleVi}”?`, `Delete “${d.titleVi}”?`)) && void run(() => send('DELETE', '/admin/documents/' + d.id), t('Đã xóa.', 'Deleted.'), after(docs.reload))}>{t('Xóa', 'Delete')}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <Problem error={content.error} reload={content.reload} />
      {[1, 2, 3].map((term) => (
        <section className="panel-card" key={term}>
          <h2>{t('Kỳ', 'Term')} {term}</h2>
          <div className="admin-scroll">
            <table className="academy-table">
              <tbody>
                {chapters.filter((b) => b.term === term).map((b) => {
                  const c = change(b);
                  return (
                    <tr key={b.file}>
                      <td>
                        {open === b.file ? (
                          <Titles vi={c?.titleVi || b.title} en={c?.titleEn || b.en} busy={busy} close={() => edit(undefined)}
                            save={(titleVi, titleEn) => void put(b, { titleVi: titleVi === b.title ? '' : titleVi, titleEn: titleEn === b.en ? '' : titleEn })} />
                        ) : (
                          <><strong>{b.no}. {(vi ? c?.titleVi : c?.titleEn) || (vi ? b.title : b.en)}</strong><small>{vi ? b.pages : b.enPages} {t('trang', 'pages')}</small></>
                        )}
                      </td>
                      <td><State on={!c?.hidden} yes={t('Đang hiện', 'Shown')} no={t('Đang ẩn', 'Hidden')} /></td>
                      <td>
                        <div className="admin-actions">
                          <button type="button" className="btn-xs" onClick={() => edit(b.file)}>{t('Đổi tên', 'Rename')}</button>
                          <button type="button" className="btn-xs" disabled={busy || !content.data} onClick={() => void put(b, { hidden: !c?.hidden })}>{c?.hidden ? t('Hiện', 'Show') : t('Ẩn', 'Hide')}</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </Module>
  );
}

function Titles({ vi, en, term, busy, save, close }: { vi: string; en: string; term?: number; busy: boolean; save: (vi: string, en: string, term: number) => void; close: () => void }) {
  const { t } = useT();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    save(String(form.get('vi')).trim(), String(form.get('en')).trim(), Number(form.get('term') ?? 1));
  };
  return (
    <form className="admin-form" onSubmit={submit}>
      <label>{t('Tên tiếng Việt', 'Vietnamese title')}<input name="vi" required maxLength={200} defaultValue={vi} /></label>
      <label>{t('Tên tiếng Anh', 'English title')}<input name="en" maxLength={200} defaultValue={en} /></label>
      {term && <label>{t('Kỳ', 'Term')}<select name="term" defaultValue={term}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>}
      <div className="admin-actions wide"><button type="submit" className="btn-sm btn-primary" disabled={busy}>{t('Lưu', 'Save')}</button><button type="button" className="btn-sm" onClick={close}>{t('Hủy', 'Cancel')}</button></div>
    </form>
  );
}
