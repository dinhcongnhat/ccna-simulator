import { apiClient } from '../../services/apiClient';
import { track } from '../../state/learning';
import { useAuth } from '../../state/auth';
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Book } from './Documents';
import { Glyph } from '../../components/Glyph';
import { PageTurn, Paper, type TurnHandle } from './PageTurn';
import { netOf, spotAt, type BookDesk } from './bookDesk';
import './reader.css';

import { AskNori } from '../nori/AskNori';
import { NoriPanel } from '../nori/NoriPanel';
import { useNori, useNoriContext } from '../nori/store';
import { CodeLoad, PageLoad } from '../../components/PageLoad';
import { lazyPage } from '../../services/pageLoad';

const BookLab = lazyPage(() => import('./BookLab'));

GlobalWorkerOptions.workerSrc = worker;
type Panel = 'search' | 'list' | 'bookmark' | 'settings';
type Mode = 'flip' | 'scroll' | 'pairs';
type PageInfo = { number: number; title: string; text: string };
const clamp = (n: number, end: number) => Math.max(1, Math.min(n, end));
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function ScrollPages({
  pdf,
  width,
  height,
  viewport,
  columns,
  page,
  seek,
  move,
  preview,
  onReady,
  onError,
}: {
  pdf: PDFDocumentProxy;
  width: number;
  height: number;
  viewport: number;
  columns: number;
  page: number;
  seek: number;
  move: (page: number) => void;
  preview: boolean;
  onReady: (page: number) => void;
  onError: (page: number) => void;
}) {
  const view = useRef<HTMLDivElement>(null);
  const length = Math.ceil(pdf.numPages / columns);
  const step = height + 20;
  const row = Math.floor((page - 1) / columns);
  const focus = useRef(row);
  focus.current = row;
  useLayoutEffect(() => {
    const node = view.current!;
    node.scrollTop = focus.current * step;
    node.scrollLeft = Math.max(0, (node.scrollWidth - node.clientWidth) / 2);
  }, [step, seek, columns, width, viewport]);
  const start = Math.max(0, row - 2);
  const end = Math.min(length, row + Math.ceil(viewport / step) + 2);
  return (
    <div
      className="scroll-pages"
      ref={view}
      onScroll={(e) => {
        const el = e.currentTarget;
        const y = el.scrollTop;
        const current =
          y + el.clientHeight >= el.scrollHeight - 2
            ? length - 1
            : Math.floor((y + Math.min(height / 2, el.clientHeight * 0.42)) / step);
        if (current !== row) move(clamp(current * columns + 1, pdf.numPages));
      }}
    >
      <div
        style={{
          position: 'relative',
          width: width * columns,
          height: length * step,
          // Give the final row enough scroll space before positioning it on mount.
          minHeight: `calc(100% + ${(length - 1) * step}px)`,
          margin: 'auto',
        }}
      >
        {Array.from({ length: end - start }, (_, i) => i + start).map((r) => (
          <div key={r} className="scroll-row" style={{ top: r * step + 10 }}>
            {Array.from({ length: columns }, (_, i) => r * columns + i + 1)
              .filter((n) => n <= pdf.numPages)
              .map((n) => (
                <div key={n} className="reader-paper" style={{ width, height }}>
                  <Paper number={n} pdf={pdf} preview={preview} onReady={onReady} onError={onError} />
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Reader({
  book,
  initialPage,
  secured,
  url,
  close,
  vi,
  desk,
  series = 'CCNA',
}: {
  book: Book;
  initialPage?: number;
  secured?: boolean;
  url: string;
  close: () => void;
  vi: boolean;
  /** Networks and labs of the book, for the console beside the page. */
  desk?: BookDesk;
  series?: string;
}) {
  const t = (vn: string, en: string) => (vi ? vn : en);
  const dialog = useRef<HTMLDialogElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const flip = useRef<TurnHandle>(null);
  const [pdf, load] = useState<PDFDocumentProxy>();
  const [ratio, aspect] = useState(16 / 9);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [panel, show] = useState<Panel>();
  const [preferredMode, layout] = useState<Mode>(() => {
    const pref = read<Mode>('reader:layout', 'flip');
    return pref === 'scroll' || pref === 'pairs' ? pref : 'flip';
  });
  const [double, two] = useState(() => read<boolean>('reader:spread', false) === true);
  useEffect(() => {
    save('reader:layout', preferredMode);
    save('reader:spread', double);
  }, [preferredMode, double]);
  const [large, setLarge] = useState(false);
  const mode = large ? 'flip' : preferredMode;
  const largeButton = useRef<HTMLButtonElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const [zoom, scale] = useState(1);
  const [tone, theme] = useState<'night' | 'paper' | 'light'>(() =>
    document.documentElement.dataset.theme === 'light' ? 'paper' : 'night',
  );
  const [failed, fail] = useState(false);
  const [seek, jump] = useState(0);
  const [query, search] = useState('');
  const [index, setIndex] = useState<PageInfo[]>([]);
  const [indexing, busy] = useState(false);
  const [indexFailed, setIndexFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const key = 'ebook:' + book.file;
  const uid = useAuth((s) => s.user?.id);
  const pins = 'reader:pins:' + (uid ?? 'guest') + ':' + book.file;
  const [bookmarks, mark] = useState<number[]>(() => {
    const list = read<number[]>(pins, []);
    return Array.isArray(list) ? list.filter((n) => Number.isInteger(n) && n >= 1 && n <= book.pages) : [];
  });
  const [temporary, warn] = useState(false);
  const [page, move] = useState(() => clamp(initialPage ?? (secured ? 1 : Number(read(key, 1)) || 1), book.pages));
  const [ready, rendered] = useState<Set<number>>(() => new Set());
  const onReady = useCallback((n: number) => rendered((prev) => (prev.has(n) ? prev : new Set([...prev, n]))), []);
  const onError = useCallback(() => fail(true), []);
  const total = pdf?.numPages ?? book.pages;
  const columns = !large && (mode === 'pairs' || (mode === 'flip' && double)) ? 2 : 1;
  const first = page - ((page - 1) % columns);
  const last = Math.min(total, first + columns - 1);
  const spot = spotAt(desk, first, last);
  const [bench, setBench] = useState<string>();
  const net = desk && bench ? netOf(desk, bench) : undefined;
  // The open console follows the page. Pages without a network keep the last one.
  useEffect(() => {
    if (spot) setBench((open) => open && spot.use);
  }, [spot]);
  // The dialog covers the window, so Nori stands inside it.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    useNori.getState().set({ host: body.current });
    return () => useNori.getState().set({ host: null });
  }, []);
  // With the console open, the network is what the reader asks about.
  useNoriContext(
    net
      ? undefined
      : {
          key: `book:${book.file}`,
          place: 'book',
          context: async () => {
            const pages: string[] = [];
            for (let n = first; pdf && n <= last; n++) {
              const text = (await (await pdf.getPage(n)).getTextContent()).items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : ' ') : '')).join('');
              pages.push(`## Page ${n}\n${text.trim()}`);
            }
            return `# Textbook: ${book.title}\n${pages.join('\n\n')}`.slice(0, 20_000);
          },
        },
  );
  // Fit the whole sheet. Only use side arrows when the aspect ratio leaves room for them.
  const gutter = large ? 4 : 12;
  const availableWidth = size.width - (mode === 'flip' ? gutter : 24);
  const availableHeight = size.height - (mode === 'flip' ? gutter : 20);
  const width = Math.max(1, Math.floor(Math.min(availableWidth / columns, availableHeight * ratio) * zoom));
  const height = Math.max(1, Math.round(width / ratio));
  const sideArrows = size.width - width * columns >= 96;
  const largeLabel = t('Đọc lớn', 'Enlarge page');
  const restoreLabel = t('Thu lại', 'Restore view');
  function toggleLarge(n = page) {
    if (!large) move(clamp(n, total));
    show(undefined);
    scale(1);
    setLarge(!large);
    requestAnimationFrame(() => (large ? largeButton : restoreButton).current?.focus({ preventScroll: true }));
  }
  const saved = bookmarks.includes(page);
  const needed = panel === 'list' || panel === 'search' || panel === 'bookmark';
  const label = {
    search: t('Tìm', 'Search'),
    list: t('Mục lục', 'Contents'),
    bookmark: t('Dấu trang', 'Bookmarks'),
    settings: t('Hiển thị', 'Display'),
  };
  const modes = { flip: t('Lật trang', 'Flip'), scroll: t('Cuộn', 'Scroll'), pairs: t('Cuộn 2 trang', 'Two-page scroll') };
  const go = (n: number) => {
    move(clamp(n, total));
    jump((k) => k + 1);
    if (window.innerWidth < 840) show(undefined);
  };
  function turn(d: 1 | -1) {
    if (mode === 'flip' && flip.current) flip.current.turn(d);
    else go(first + d * columns);
  }
  function pin() {
    const next = saved ? bookmarks.filter((n) => n !== page) : [...bookmarks, page].sort((a, b) => a - b);
    mark(next);
    warn(!save(pins, next));
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(surface.current!);
    return () => {
      observer.disconnect();
      element.close();
    };
  }, []);
  useEffect(() => {
    let live = true;
    const task = getDocument({
      url,
      isEvalSupported: false,
      rangeChunkSize: 524288,
      httpHeaders: secured ? { Authorization: 'Bearer ' + apiClient.getToken() } : undefined,
    });
    task.promise
      .then(async (doc) => {
        const firstPage = await doc.getPage(1);
        if (!live) return;
        const viewport = firstPage.getViewport({ scale: 1 });
        aspect(viewport.width / viewport.height);
        load(doc);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      void task.destroy();
    };
  }, [url, secured, attempt]);

  // Extract text only on request, keep it in this reader instance, yield to page paints.
  useEffect(() => {
    if (!pdf || !needed || index.length === total) return;
    let live = true;
    busy(true);
    setIndexFailed(false);
    async function collect(doc: PDFDocumentProxy) {
      const rows = index.slice();
      for (let number = rows.length + 1; number <= doc.numPages && live; number++) {
        const data = await (await doc.getPage(number)).getTextContent();
        if (!live) return;
        const items = data.items.flatMap((item) => ('str' in item && item.str.trim() ? [item] : []));
        const text = items
          .map((x) => x.str)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        const threshold = items.reduce((max, item) => Math.max(max, item.height), 0) * 0.84;
        const large = items.filter((x) => x.height >= threshold);
        const title = large
          .map((item) => item.str)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 130);
        rows.push({ number, title, text });
        if (number % 5 === 0 || number === doc.numPages) setIndex(rows.slice());
        await new Promise((resolve) => setTimeout(resolve, 12));
      }
      if (live) busy(false);
    }
    void collect(pdf).catch(() => {
      if (live) {
        busy(false);
        setIndexFailed(true);
      }
    });
    return () => {
      live = false;
    };
  }, [pdf, needed, total]);
  const position = last === total ? last : page;
  const shown = ready.has(position) && !!pdf;
  useEffect(() => {
    if (!shown) return;
    const commit = () => {
      if (secured) track('book', book.file, position === total, position);
      else save(key, position);
    };
    if (mode === 'flip') {
      commit();
      return;
    }
    const timer = setTimeout(commit, 180);
    return () => clearTimeout(timer);
  }, [position, shown, book.file, secured, total, key, mode]);
  useLayoutEffect(() => {
    const view = surface.current?.querySelector('.flip-viewport');
    if (view) {
      view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
      view.scrollTop = 0;
    }
  }, [width, first, mode, zoom, pdf]);
  const term = query.trim().toLowerCase();
  const rows =
    panel === 'bookmark'
      ? bookmarks.map((n) => index[n - 1] ?? { number: n, title: '', text: '' })
      : panel === 'search'
        ? term
          ? index.filter((entry) => entry.text.toLowerCase().includes(term))
          : []
        : index;
  const pinLabel = saved ? t('Bỏ dấu trang', 'Remove bookmark') : t('Đánh dấu trang', 'Bookmark page');
  const pageLabel = t('Trang', 'Page');
  const prevLabel = t('Trang trước', 'Previous page'),
    nextLabel = t('Trang sau', 'Next page');
  return (
    <dialog
      ref={dialog}
      className="doc-reader"
      data-tone={tone}
      data-large={large}
      aria-label={book.title}
      onCancel={(e) => {
        e.preventDefault();
        if (panel) show(undefined);
        else if (bench) setBench(undefined);
        else if (large) toggleLarge();
        else close();
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
        if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          if (e.key === 'Home') go(1);
          else if (e.key === 'End') go(total);
          else turn(e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 1);
        }
      }}
    >
      <header className="read-bar">
        <button onClick={close} aria-label={t('Đóng', 'Close')}>
          <Glyph name="close" size={20} />
          <span>{t('Đóng', 'Close')}</span>
        </button>
        <div className="read-title">
          <small>OneNetLab · {series}</small>
          <strong title={book.title}>{book.title}</strong>
        </div>
        {(spot || net) && (
          <button className="read-lab" aria-pressed={!!net} onClick={() => setBench(net ? undefined : spot!.use)}>
            <Glyph name="cli" size={18} />
            <span>{net ? t('Đóng console', 'Close console') : t('Mở console', 'Open console')}</span>
          </button>
        )}
        <AskNori testId="book-ask-nori" />
        <button
          className="read-enlarge"
          ref={largeButton}
          onClick={() => toggleLarge()}
          title={largeLabel}
          aria-label={largeLabel}
        >
          <Glyph name="expand" size={18} />
          <span>{largeLabel}</span>
        </button>
        <div className="read-actions">
          {(['search', 'list', 'bookmark', 'settings'] as const).map((k) => (
            <button
              key={k}
              aria-pressed={panel === k}
              aria-label={label[k]}
              title={label[k]}
              onClick={() => show(panel === k ? undefined : k)}
            >
              <Glyph name={k === 'settings' ? 'sliders' : k} size={19} />
              <span>{label[k]}</span>
            </button>
          ))}
        </div>
      </header>
      <div className="read-body" ref={body}>
        {panel && (
          <aside className="read-panel" aria-label={label[panel]}>
            <div className="panel-heading">
              <strong>{label[panel]}</strong>
              <button aria-label={t('Đóng bảng', 'Close panel')} onClick={() => show(undefined)}>
                <Glyph name="close" />
              </button>
            </div>
            {panel === 'settings' ? (
              <>
                <h3>{t('Nền đọc', 'Background')}</h3>
                <div className="reader-options">
                  {(['night', 'paper', 'light'] as const).map((v, i) => (
                    <button key={v} aria-pressed={tone === v} onClick={() => theme(v)}>
                      {vi ? ['Tối', 'Giấy', 'Sáng'][i] : ['Dark', 'Paper', 'Light'][i]}
                    </button>
                  ))}
                </div>
                <h3>{t('Bố cục', 'Layout')}</h3>
                <div className="reader-options">
                  {(Object.keys(modes) as Mode[]).map((k) => (
                    <button key={k} aria-pressed={mode === k} onClick={() => layout(k)}>
                      {modes[k]}
                    </button>
                  ))}
                </div>
                <h3>{t('Khi lật trang', 'In flip mode')}</h3>
                <div className="reader-options">
                  {[false, true].map((v) => (
                    <button
                      key={String(v)}
                      aria-pressed={double === v}
                      onClick={() => {
                        two(v);
                        layout('flip');
                      }}
                    >
                      {v ? t('Hai trang', 'Two pages') : t('Một trang', 'One page')}
                    </button>
                  ))}
                </div>
                <p>
                  {t(
                    'Rê chuột vào góc, bấm hoặc kéo để lật. Trên màn hình cảm ứng, vuốt ngang. Nhấp đúp vào giữa trang để đọc lớn hoặc thu lại. Dùng phím ← → để chuyển trang.',
                    'Hover over a corner, then click or drag to turn. Double-click the middle of a page to enlarge or restore it. Swipe on touchscreens or use the ← → keys.',
                  )}
                </p>
                {!secured && (
                  <a href={url + '#page=' + page} target="_blank" rel="noreferrer">
                    PDF ↗
                  </a>
                )}
              </>
            ) : (
              <>
                {panel === 'search' && (
                  <input
                    autoFocus
                    type="search"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    aria-label={t('Tìm trong sách', 'Search book')}
                    placeholder={t('Tìm trong sách…', 'Search book…')}
                  />
                )}
                {panel === 'bookmark' && (
                  <>
                    <button className="pin-action" onClick={pin}>
                      <Glyph name="bookmark" />
                      {pinLabel} {page}
                    </button>
                    <p>
                      {temporary
                        ? t(
                            'Trình duyệt chặn lưu. Dấu trang chỉ giữ khi sách đang mở.',
                            'Storage blocked. Bookmarks last until this book closes.',
                          )
                        : t('Dấu trang lưu trên trình duyệt này.', 'Bookmarks are saved in this browser.')}
                    </p>
                  </>
                )}
                {indexing && <progress value={index.length} max={total} />}
                {indexFailed && <p role="alert">{t('Không thể đọc hết văn bản.', 'Some text could not be read.')}</p>}
                {panel === 'search' && term && (
                  <p role="status">
                    {rows.length} {t('trang phù hợp', 'matching pages')}
                  </p>
                )}
                <div className="reader-hits">
                  {rows.map((row) => {
                    const pos = row.text.toLowerCase().indexOf(term);
                    return (
                      <button
                        key={row.number}
                        aria-current={row.number === page ? 'page' : undefined}
                        onClick={() => go(row.number)}
                      >
                        <b>{row.number}</b>
                        <span>
                          {row.title || pageLabel + ' ' + row.number}
                          {panel === 'search' && pos >= 0 && (
                            <small>
                              {row.text.slice(Math.max(0, pos - 28), pos)}
                              <mark>{row.text.slice(pos, pos + term.length)}</mark>
                              {row.text.slice(pos + term.length, pos + term.length + 40)}
                            </small>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </aside>
        )}
        <div className="read-surface" ref={surface}>
          {failed ? (
            <div className="reader-status" role="alert">
              <p>
                {t(
                  'Không tải được trang. Hãy kiểm tra kết nối và phiên đăng nhập.',
                  'Page unavailable. Check your connection and sign-in.',
                )}
              </p>
              <button
                onClick={() => {
                  load(undefined);
                  rendered(new Set());
                  fail(false);
                  retry((n) => n + 1);
                }}
              >
                {t('Thử lại', 'Retry')}
              </button>
            </div>
          ) : pdf && size.width > 0 ? (
            mode === 'flip' ? (
              <>
                <div
                  className="flip-viewport"
                  data-pan={width * columns + gutter > size.width}
                  onDoubleClick={(event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLCanvasElement) || !target.dataset.sheet) return;
                    const bounds = target.getBoundingClientRect();
                    // The outer edges are reserved for page turns.
                    if (
                      Math.min(event.clientX - bounds.left, bounds.right - event.clientX) <
                      Math.min(105, width * 0.21, height * 0.32)
                    )
                      return;
                    toggleLarge(Number(target.dataset.sheet));
                  }}
                >
                  <div className="flip-center" style={{ width: width * columns + gutter, height: height + gutter }}>
                    <PageTurn
                      key={columns}
                      ref={flip}
                      first={first}
                      pdf={pdf}
                      width={width}
                      height={height}
                      vi={vi}
                      spread={columns === 2}
                      onReady={onReady}
                      onError={onError}
                      change={go}
                      preview={!secured}
                    />
                  </div>
                </div>
                {sideArrows && first > 1 && (
                  <button className="read-side back" aria-label={prevLabel} onClick={() => turn(-1)}>
                    <Glyph name="chevron" size={22} />
                  </button>
                )}
                {sideArrows && last < total && (
                  <button className="read-side next" aria-label={nextLabel} onClick={() => turn(1)}>
                    <Glyph name="chevron" size={22} />
                  </button>
                )}
              </>
            ) : (
              <ScrollPages
                pdf={pdf}
                width={width}
                height={height}
                viewport={size.height}
                columns={columns}
                page={page}
                seek={seek}
                move={move}
                preview={!secured}
                onReady={onReady}
                onError={onError}
              />
            )
          ) : (
            <PageLoad label={['Đang mở chương…', 'Opening the chapter…']} />
          )}
        </div>
        {net && (
          <Suspense fallback={<CodeLoad />}>
            <BookLab net={net} spot={spot} vi={vi} close={() => setBench(undefined)} />
          </Suspense>
        )}
      </div>
      <footer className="read-foot">
        <input
          type="range"
          aria-label={t('Chuyển nhanh đến trang', 'Jump to page')}
          min={1}
          max={total}
          value={page}
          onChange={(e) => go(+e.target.value)}
          style={{ background: 'linear-gradient(to right,var(--highlight) ' + (page / total) * 100 + '%,var(--rule) 0)' }}
        />
        <div className="read-zoom">
          <button aria-label={t('Thu nhỏ', 'Zoom out')} disabled={zoom <= 0.5} onClick={() => scale((z) => z - 0.25)}>
            <Glyph name="minus" />
          </button>
          <button onClick={() => scale(1)} title={t('Vừa trang', 'Fit page')}>
            {Math.round(zoom * 100)}%<span>{t('Vừa trang', 'Fit page')}</span>
          </button>
          <button aria-label={t('Phóng to', 'Zoom in')} disabled={zoom >= 3} onClick={() => scale((z) => z + 0.25)}>
            <Glyph name="plus" />
          </button>
        </div>
        <div className="read-pages">
          <button disabled={first === 1} title={prevLabel} aria-label={prevLabel} onClick={() => turn(-1)}>
            <Glyph name="chevron" />
          </button>
          <label>
            <span>{pageLabel}</span>
            <select aria-label={pageLabel} value={page} onChange={(e) => go(+e.target.value)}>
              {Array.from({ length: total }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
            {last > first && (
              <span className="read-spread-info">{first === page ? '–' + last : '(' + first + '–' + last + ')'}</span>
            )}{' '}
            / {total}
          </label>
          <button disabled={last === total} title={nextLabel} aria-label={nextLabel} onClick={() => turn(1)}>
            <Glyph name="chevron" />
          </button>
        </div>
        {large ? (
          <button
            className="read-restore"
            ref={restoreButton}
            aria-label={restoreLabel}
            title={restoreLabel}
            onClick={() => toggleLarge()}
          >
            <Glyph name="shrink" size={18} />
            <span>{restoreLabel}</span>
          </button>
        ) : (
          <div className="read-layout">
            {(Object.keys(modes) as Mode[]).map((k) => (
              <button key={k} aria-pressed={mode === k} onClick={() => layout(k)}>
                {modes[k]}
              </button>
            ))}
          </div>
        )}
      </footer>
    </dialog>
  );
}
