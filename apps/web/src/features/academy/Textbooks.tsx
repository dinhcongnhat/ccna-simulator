import { lazy, Suspense, useEffect, useState } from 'react';
import { useUiPrefs } from '../../i18n/locale';
import { useAuth } from '../../state/auth';
import { useLearning } from '../../state/learning';
import { TermShelf, termsOf, librarySize } from '../../components/TermShelf';
import { Glyph } from '../../components/Glyph';
import type { BookDesk } from './bookDesk';
import { bookTitle, edition, placeIn, type Chapter } from './chapters';
import { useShelf } from './library';
import './textbooks.css';

const Reader = lazy(() => import('./Reader'));
const desks = import.meta.glob<{ default: BookDesk }>('./books/*.json');
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
const url = (file: string) => '#/textbooks/' + file;
const title = (book: Chapter, vi: boolean) => (vi ? book.title : book.en);

export default function Textbooks({ bookId }: { bookId?: string }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const { loading, marks } = useLearning();
  const { user, ready } = useAuth();
  const books = useShelf();
  const terms = termsOf(books);
  const active = books.find((b) => b.file === bookId);
  const opened = active && edition(active, vi);
  const place = (b: Chapter) => placeIn(marks, b, vi);
  const [desk, setDesk] = useState<{ file: string; data: BookDesk }>();
  useEffect(() => {
    const load = opened && desks[opened.desk];
    if (!opened || !load) return;
    let live = true;
    void load().then(({ default: data }) => live && setDesk({ file: opened.file, data }));
    return () => {
      live = false;
    };
  }, [opened?.file]);
  const started = books
    .filter(place)
    .sort((a, b) => place(b)!.updatedAtUtc.localeCompare(place(a)!.updatedAtUtc));
  const recent = started[0];
  const term = active?.term ?? terms.find((t) => 'term-' + t.number === bookId)?.number ?? recent?.term ?? 1;
  const current = terms[term - 1]!;
  const [query, search] = useState('');
  const [list, setList] = useState(() => {
    try {
      return localStorage.getItem('onl:book-view') === 'list';
    } catch {
      return false;
    }
  });
  const needle = normalize(query);
  const modules = needle
    ? books.filter((b) => normalize([b.title, b.en].join(' ')).includes(needle))
    : current.modules;
  const open = (file: string) => (user ? url(file) : '#/login?next=' + encodeURIComponent(url(file)));
  const target = active ?? started.find((b) => b.term === term) ?? current.modules[0];
  const last = target && place(target);
  const size = (b: Chapter) => edition(b, vi).pages;
  const completed = terms.map((t) => t.modules.filter((b) => place(b)?.completed).length);
  const count = completed[term - 1];
  const pages = current.modules.reduce((total, b) => total + size(b), 0);
  const select = (n: number) => {
    search('');
    location.hash = '#/textbooks/term-' + n;
  };
  return (
    <div className="learn-page textbooks" data-testid="textbooks" data-term={term}>
      <section className="shelf-hero">
        <div className="shelf-copy">
          <div className="shelf-heading">
            <Glyph name="book" size={26} />
            <h1>{vi ? 'Giáo trình OneNetLab' : 'OneNetLab textbooks'}</h1>
          </div>
          <p>{librarySize(vi, books)}</p>
          <div className="shelf-resume">
            {user && target && last && (
              <span>
                {vi ? 'Kỳ' : 'Term'} {target.term} · {title(target, vi)}
                <br />
                {vi ? 'Trang' : 'Page'} {last.position}/{size(target)}
              </span>
            )}
            {target && <a className="btn-primary" href={open(target.file)}>
              <Glyph name={user ? 'book' : 'vpn'} size={18} />
              {!user
                ? vi
                  ? 'Đăng nhập để đọc'
                  : 'Sign in to read'
                : last
                  ? vi
                    ? 'Đọc tiếp'
                    : 'Resume reading'
                  : vi
                    ? 'Bắt đầu đọc'
                    : 'Start reading'}
              <Glyph name="chevron" size={16} />
            </a>}
          </div>
        </div>
        <TermShelf vi={vi} selected={term} onSelect={select} completed={user ? completed : undefined} />
      </section>
      <div className="book-toolbar">
        <div className="book-section">
          <h2>{needle ? (vi ? 'Kết quả trong 3 kỳ' : 'Results across 3 terms') : vi ? current.vi : current.en}</h2>
          <span aria-live="polite">
            {modules.length} {vi ? 'chương' : 'chapters'}
            {!needle && (
              <>
                {' '}
                · {pages} {vi ? 'trang' : 'pages'}
                {user && (
                  <>
                    {' '}
                    · {count}/{modules.length} {vi ? 'đã đọc' : 'read'}
                  </>
                )}
              </>
            )}
          </span>
        </div>
        <div className="book-controls">
          <label>
            <Glyph name="search" size={18} />
            <input
              type="search"
              aria-label={vi ? 'Tìm chương' : 'Find a chapter'}
              placeholder={vi ? 'Tìm trong 3 kỳ…' : 'Search all terms…'}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div role="group" aria-label={vi ? 'Cách hiển thị' : 'Display mode'}>
            {(['grid', 'list'] as const).map((mode, i) => (
              <button
                key={mode}
                aria-label={vi ? (i ? 'Danh sách' : 'Lưới') : i ? 'List' : 'Grid'}
                aria-pressed={list === !!i}
                onClick={() => {
                  setList(!!i);
                  try {
                    localStorage.setItem('onl:book-view', mode);
                  } catch {
                    /* optional preference */
                  }
                }}
              >
                <Glyph name={mode} size={19} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="book-network" data-view={list ? 'list' : 'grid'}>
        {modules.map((b) => {
          const m = place(b);
          return (
            <a key={b.file} className="book-node" data-term={b.term} href={open(b.file)}>
              <span className="book-icon">
                <Glyph name={b.icon as Parameters<typeof Glyph>[0]['name']} size={25} />
              </span>
              <span className="module-name">
                <small>
                  {vi ? 'Kỳ' : 'Term'} {b.term} <i /> {b.no ? (vi ? 'Chương ' : 'Chapter ') + String(b.no).padStart(2, '0') : vi ? 'Tài liệu' : 'Document'}
                </small>
                <strong>{title(b, vi)}</strong>
              </span>
              <span className="module-pages">
                <Glyph name="book" size={16} />
                {m ? (vi ? 'Trang ' : 'Page ') + m.position + ' / ' + size(b) : size(b) + (vi ? ' trang' : ' pages')}
              </span>
              <span className="module-open">
                {m?.completed ? (vi ? 'Đã đọc' : 'Read') : m ? (vi ? 'Đọc tiếp' : 'Resume') : ''}
                <Glyph name={m?.completed ? 'check' : 'chevron'} size={17} />
              </span>
              {m && <progress aria-label={title(b, vi)} value={m.furthest} max={size(b)} />}
            </a>
          );
        })}
        {!modules.length && (
          <div className="book-empty">
            <p>{vi ? 'Không tìm thấy chương phù hợp.' : 'No matching chapters.'}</p>
            <button onClick={() => search('')}>{vi ? 'Xóa tìm kiếm' : 'Clear search'}</button>
          </div>
        )}
      </div>
      {active && opened && ready && user && !loading && (
        <Suspense fallback={<progress />}>
          <Reader
            key={opened.file + user.id}
            book={{ ...active, ...opened, title: bookTitle(active, vi) }}
            desk={desk?.file === opened.file ? desk.data : undefined}
            series={(vi ? 'Giáo trình · Kỳ ' : 'Textbook · Term ') + active.term}
            vi={vi}
            url={'/api/v1/textbooks/' + opened.file}
            secured
            initialPage={place(active)?.position ?? 1}
            close={() => {
              location.hash = '#/textbooks/term-' + active.term;
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
