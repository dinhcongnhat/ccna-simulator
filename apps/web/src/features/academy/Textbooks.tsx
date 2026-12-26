import { lazy, Suspense, useState } from 'react';
import { useUiPrefs } from '../../i18n/locale';
import { useAuth } from '../../state/auth';
import { useLearning } from '../../state/learning';
import { PageBanner } from '../../components/PageBanner';
import { Glyph } from '../../components/Glyph';
import { documentTitle } from './Documents';
import books from './textbooks.json';
import './textbooks.css';

const Reader = lazy(() => import('./Reader'));
const terms = [
  ['ITN', 'Nhập môn mạng', 'Introduction to Networks'],
  ['SRWE', 'Chuyển mạch, định tuyến và mạng không dây', 'Switching, Routing and Wireless Essentials'],
  ['ENSA', 'Mạng doanh nghiệp, bảo mật và tự động hóa', 'Enterprise Networking, Security and Automation'],
];
export default function Textbooks({ bookId }: { bookId?: string }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const { loading, marks } = useLearning();
  const { user, ready } = useAuth();
  const active = books.find((b) => b.file === bookId);
  const recent = books
    .filter((b) => marks['book:' + b.file])
    .sort((a, b) => marks['book:' + b.file]!.updatedAtUtc.localeCompare(marks['book:' + a.file]!.updatedAtUtc))[0];
  const [selected, select] = useState<number>();
  const term = active?.term ?? selected ?? recent?.term ?? 1;
  const [query, search] = useState('');
  const modules = books.filter(
    (b) => b.term === term && (b.title + ' ' + documentTitle(b, true)).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const url = (file: string) => '#/textbooks/' + file;
  const open = (file: string) => (user ? url(file) : '#/login?next=' + encodeURIComponent(url(file)));
  return (
    <div className="learn-page textbooks" data-testid="textbooks">
      <PageBanner
        art="topology"
        title={vi ? 'Giáo trình CCNA' : 'CCNA textbooks'}
        about={vi ? '3 kỳ · 47 học phần · 2.207 trang tiếng Anh' : '3 terms · 47 modules · 2,207 pages in English'}
      >
        {recent && user ? (
          <a className="btn-primary" href={url(recent.file)}>
            {vi ? 'Đọc tiếp' : 'Resume'} · {documentTitle(recent, vi).split(':')[0]} →
          </a>
        ) : (
          !user && (
            <a className="btn-primary" href={open((active ?? books[0])!.file)}>
              {vi ? 'Đăng nhập để đọc' : 'Sign in to read'} →
            </a>
          )
        )}
      </PageBanner>
      <div className="book-terms" role="group" aria-label={vi ? 'Học kỳ' : 'Term'}>
        {terms.map(([code, v, e], i) => {
          const list = books.filter((b) => b.term === i + 1);
          const done = list.filter((b) => marks['book:' + b.file]?.completed).length;
          return (
            <button
              key={code}
              aria-pressed={term === i + 1}
              onClick={() => {
                select(i + 1);
                search('');
                if (active) location.hash = '#/textbooks';
              }}
            >
              <span>
                <Glyph name="cli" size={18} /> {vi ? 'Kỳ' : 'Term'} {i + 1} · {code}
                <small>
                  {done}/{list.length}
                </small>
              </span>
              <strong>{vi ? v : e}</strong>
              <progress value={done} max={list.length} />
            </button>
          );
        })}
      </div>
      <div className="book-toolbar">
        <h2>
          {vi ? 'Kỳ' : 'Term'} {term} · {terms[term - 1]![0]}
        </h2>
        <input
          type="search"
          aria-label={vi ? 'Tìm học phần' : 'Find a module'}
          placeholder={vi ? 'Tìm học phần…' : 'Find a module…'}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="book-network">
        {modules.map((b) => {
          const m = marks['book:' + b.file];
          return (
            <a key={b.file} className="book-node" href={open(b.file)}>
              <span className="book-port">{b.title.match(/\d+/)?.[0].padStart(2, '0')}</span>
              <div>
                <strong>{documentTitle(b, vi).split(': ').slice(1).join(': ')}</strong>
                <small>
                  {m ? (vi ? 'Trang ' : 'Page ') + m.position + ' / ' + b.pages : b.pages + (vi ? ' trang' : ' pages')}
                </small>
                {m && <progress value={m.furthest} max={b.pages} />}
              </div>
              <span>{m?.completed ? '✓' : m ? (vi ? 'Đọc tiếp' : 'Resume') : vi ? 'Mở' : 'Read'} →</span>
            </a>
          );
        })}
        {!modules.length && <p>{vi ? 'Không có học phần phù hợp.' : 'No matching modules.'}</p>}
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
              select(active.term);
              location.hash = '#/textbooks';
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
