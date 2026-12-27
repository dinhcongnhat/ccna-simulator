import books from '../features/academy/textbooks.json';
import { edition, type Chapter } from '../features/academy/chapters';
import { useShelf } from '../features/academy/library';
import './termShelf.css';

const TERMS = [
  { code: 'NỀN TẢNG', short: 'CORE', vi: 'Nền tảng mạng', en: 'Network foundations' },
  { code: 'KẾT NỐI', short: 'LINK', vi: 'Chuyển mạch, định tuyến và Wi-Fi', en: 'Switching, routing and Wi-Fi' },
  { code: 'VẬN HÀNH', short: 'SCALE', vi: 'Mạng doanh nghiệp và tự động hóa', en: 'Enterprise networks and automation' },
];
export const termsOf = (shelf: Chapter[]) => TERMS.map((item, index) => ({ ...item, number: index + 1, modules: shelf.filter((b) => b.term === index + 1) }));
/** As it ships, for the static pages. */
export const terms = termsOf(books);

export function librarySize(vi: boolean, shelf: Chapter[] = books) {
  const pages = shelf.reduce((n, b) => n + edition(b, vi).pages, 0).toLocaleString(vi ? 'vi-VN' : 'en-US');
  return vi
    ? `3 kỳ · ${shelf.length} chương · ${pages} trang`
    : `3 terms · ${shelf.length} chapters · ${pages} pages`;
}

export function TermShelf({
  vi,
  selected,
  onSelect,
  completed,
}: {
  vi: boolean;
  completed?: number[];
  selected?: number;
  onSelect?: (term: number) => void;
}) {
  const terms = termsOf(useShelf());
  return (
    <div className="book-terms" role="group" aria-label={vi ? 'Chọn học kỳ' : 'Choose a term'}>
      {terms.map(({ number, code, short, modules, vi: local, en }) => {
        const name = (vi ? 'Kỳ ' : 'Term ') + number;
        const title = vi ? local : en;
        const label = name + ' · ' + title;
        const content = (
          <>
            <span className="volume" aria-hidden="true">
              <span className="volume-face">
                <span className="volume-series">
                  <img src="./ONL_LOGO.png" alt="" width={54} height={18} />
                </span>
                <span className="volume-code">{vi ? code : short}</span>
                <span className="volume-caption">{title}</span>
                <span className="volume-index">{'0' + number}</span>
              </span>
            </span>
            {completed && (
              <span aria-hidden="true" className="shelf-meter">
                <span style={{ width: ((completed[number - 1] ?? 0) / Math.max(1, modules.length)) * 100 + '%' }} />
              </span>
            )}
            <span className="volume-label">
              {name}
              <span>
                {' '}
                · {completed ? `${completed[number - 1]}/` : ''}
                {modules.length} {vi ? 'chương' : 'chapters'}
              </span>
            </span>
          </>
        );
        return onSelect ? (
          <button
            key={code}
            data-term={number}
            aria-label={label}
            title={title}
            aria-pressed={selected === number}
            onClick={() => onSelect(number)}
          >
            {content}
          </button>
        ) : (
          <a key={code} href={'#/textbooks/term-' + number} data-term={number} aria-label={label} title={title}>
            {content}
          </a>
        );
      })}
    </div>
  );
}
