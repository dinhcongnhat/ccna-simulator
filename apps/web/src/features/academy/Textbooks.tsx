import { lazy, Suspense, useState } from 'react';
import { useUiPrefs } from '../../i18n/locale';
import { useAuth } from '../../state/auth';
import { useLearning } from '../../state/learning';
import { TermShelf, terms, librarySize } from '../../components/TermShelf';
import { Glyph } from '../../components/Glyph';
import { documentTitle } from './Documents';
import books from './textbooks.json';
import './textbooks.css';

const Reader = lazy(() => import('./Reader'));
const topics: Record<string, Parameters<typeof Glyph>[0]['name'][]> = {
  ITN: [
    'browser',
    'cli',
    'cube',
    'cable',
    'code',
    'ip',
    'site',
    'browser',
    'target',
    'cli',
    'computer',
    'computer',
    'tools',
    'ip',
    'desktop',
    'vpn',
    'dial',
  ],
  SRWE: [
    'cli',
    'site',
    'ip',
    'ip',
    'cube',
    'cable',
    'computer',
    'computer',
    'dial',
    'vpn',
    'vpn',
    'wifi',
    'wifi',
    'ip',
    'cli',
    'tools',
  ],
  ENSA: ['ip', 'cli', 'vpn', 'list', 'vpn', 'browser', 'browser', 'vpn', 'tools', 'site', 'ip', 'tools', 'cube', 'code'],
};
const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
const url = (file: string) => '#/textbooks/' + file;
const title = (book: (typeof books)[number], vi: boolean) => documentTitle(book, vi).replace(/^[^:]+: /, '');
export default function Textbooks({ bookId }: { bookId?: string }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const { loading, marks } = useLearning();
  const { user, ready } = useAuth();
  const active = books.find((b) => b.file === bookId);
  const started = books
    .filter((b) => marks['book:' + b.file])
    .sort((a, b) => marks['book:' + b.file]!.updatedAtUtc.localeCompare(marks['book:' + a.file]!.updatedAtUtc));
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
    ? books.filter((b) => normalize([b.title, documentTitle(b, true), b.file.split('_')[0]].join(' ')).includes(needle))
    : current.modules;
  const open = (file: string) => (user ? url(file) : '#/login?next=' + encodeURIComponent(url(file)));
  const target = active ?? started.find((b) => b.term === term) ?? current.modules[0]!;
  const last = marks['book:' + target.file];
  const completed = terms.map((t) => t.modules.filter((b) => marks['book:' + b.file]?.completed).length);
  const count = completed[term - 1];
  const pages = current.modules.reduce((total, b) => total + b.pages, 0);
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
            <h1>{vi ? 'Giáo trình CCNA' : 'CCNA textbooks'}</h1>
          </div>
          <p>{librarySize(vi)}</p>
          <div className="shelf-resume">
            {user && last && (
              <span>
                {vi ? 'Kỳ' : 'Term'} {target.term} · {title(target, vi)}
                <br />
                {vi ? 'Trang' : 'Page'} {last.position}/{target.pages}
              </span>
            )}
            <a className="btn-primary" href={open(target.file)}>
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
            </a>
          </div>
        </div>
        <TermShelf vi={vi} selected={term} onSelect={select} completed={user ? completed : undefined} />
      </section>
      <div className="book-toolbar">
        <div className="book-section">
          <h2>{needle ? (vi ? 'Kết quả trong 3 kỳ' : 'Results across 3 terms') : vi ? current.vi : current.en}</h2>
          <span aria-live="polite">
            {!needle && <b>{current.code} · </b>}
            {modules.length} {vi ? 'học phần' : 'modules'}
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
              aria-label={vi ? 'Tìm học phần' : 'Find a module'}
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
          const m = marks['book:' + b.file];
          const code = terms[b.term - 1]!.code;
          const number = b.title.match(/\d+/)![0];
          return (
            <a key={b.file} className="book-node" data-term={b.term} href={open(b.file)}>
              <span className="book-icon">
                <Glyph name={topics[code]?.[+number - 1] ?? 'book'} size={25} />
              </span>
              <span className="module-name">
                <small>
                  {code} <i /> {vi ? 'Học phần' : 'Module'} {number.padStart(2, '0')}
                </small>
                <strong>{title(b, vi)}</strong>
              </span>
              <span className="module-pages">
                <Glyph name="book" size={16} />
                {m ? (vi ? 'Trang ' : 'Page ') + m.position + ' / ' + b.pages : b.pages + (vi ? ' trang' : ' pages')}
              </span>
              <span className="module-open">
                {m?.completed ? (vi ? 'Đã đọc' : 'Read') : m ? (vi ? 'Đọc tiếp' : 'Resume') : ''}
                <Glyph name={m?.completed ? 'check' : 'chevron'} size={17} />
              </span>
              {m && <progress aria-label={title(b, vi)} value={m.furthest} max={b.pages} />}
            </a>
          );
        })}
        {!modules.length && (
          <div className="book-empty">
            <p>{vi ? 'Không tìm thấy học phần phù hợp.' : 'No matching modules.'}</p>
            <button onClick={() => search('')}>{vi ? 'Xóa tìm kiếm' : 'Clear search'}</button>
          </div>
        )}
      </div>
      {active && ready && user && !loading && (
        <Suspense fallback={<progress />}>
          <Reader
            key={active.file + user.id}
            book={{ ...active, title: documentTitle(active, vi) }}
            vi={vi}
            url={'/api/v1/textbooks/' + active.file}
            secured
            initialPage={marks['book:' + active.file]?.position ?? 1}
            close={() => {
              location.hash = '#/textbooks/term-' + active.term;
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
