import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Book } from './Documents';

GlobalWorkerOptions.workerSrc = worker;

export default function Reader({
  book,
  url,
  close,
  vi,
}: {
  book: Book;
  url: string;
  close: () => void;
  vi: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, load] = useState<PDFDocumentProxy>();
  const [failed, fail] = useState(false);
  const [zoom, enlarge] = useState(false);
  const key = 'ebook:' + book.file;
  const [page, setPage] = useState(() => {
    try {
      return Math.max(1, Math.min(book.pages, parseInt(localStorage.getItem(key) ?? '') || 1));
    } catch {
      return 1;
    }
  });
  const move = (delta: number) => setPage((p) => Math.min(book.pages, Math.max(1, p + delta)));
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const task = getDocument({ url, isEvalSupported: false });
    let live = true;
    task.promise
      .then((doc) => {
        if (live) load(doc);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      modal.close();
      void task.destroy();
    };
  }, [url]);
  useEffect(() => {
    if (!pdf) return;
    let cancel: (() => void) | undefined;
    let live = true;
    pdf
      .getPage(page)
      .then((p) => {
        if (!live) return;
        const el = canvas.current!;
        const viewport = p.getViewport({ scale: 2160 / p.getViewport({ scale: 1 }).width });
        el.width = viewport.width;
        el.height = viewport.height;
        const render = p.render({ canvas: el, viewport });
        cancel = () => render.cancel();
        return render.promise.then(() => {
          if (!live) return;
          el.animate(
            [
              { transform: 'perspective(1200px) rotateY(-32deg)', opacity: 0.4 },
              { transform: 'none', opacity: 1 },
            ],
            matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
          );
          try {
            localStorage.setItem(key, String(page));
          } catch {
            /* Private storage disabled */
          }
        });
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      cancel?.();
    };
  }, [pdf, page, key]);
  return (
    <dialog
      className="doc-reader"
      aria-label={book.title}
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLSelectElement) return;
        if (e.key === 'ArrowRight') move(1);
        if (e.key === 'ArrowLeft') move(-1);
      }}
    >
      <div className="doc-tools">
        <strong>{book.title}</strong>
        <button onClick={close}>{vi ? 'Đóng' : 'Close'} ×</button>
      </div>
      <div className="doc-canvas">
        {failed ? (
          <p>{vi ? 'Không đọc được trang. Hãy mở PDF.' : 'Page unavailable. Open PDF.'}</p>
        ) : (
          <canvas
            key={page}
            ref={canvas}
            style={{ width: zoom ? '180%' : '100%' }}
            aria-label={book.title + ' · ' + page}
          />
        )}
      </div>
      <div className="doc-tools">
        <button disabled={page === 1} onClick={() => move(-1)}>
          ← {vi ? 'Trước' : 'Previous'}
        </button>
        <select aria-label={vi ? 'Trang' : 'Page'} value={page} onChange={(e) => setPage(+e.target.value)}>
          {Array.from({ length: book.pages }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>{' '}
        / {book.pages}
        <button disabled={page === book.pages} onClick={() => move(1)}>
          {vi ? 'Sau' : 'Next'} →
        </button>
        <button aria-pressed={zoom} onClick={() => enlarge(!zoom)}>
          {zoom ? '100%' : '180%'}
        </button>
        <a href={url + '#page=' + page} target="_blank" rel="noreferrer">
          PDF ↗
        </a>
      </div>
    </dialog>
  );
}
