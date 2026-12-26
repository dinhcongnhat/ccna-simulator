import books from '../features/academy/textbooks.json';
import './termShelf.css';

export const terms = [
  { code: 'ITN', vi: 'Nhập môn mạng', en: 'Introduction to Networks' },
  { code: 'SRWE', vi: 'Chuyển mạch, định tuyến và mạng không dây', en: 'Switching, Routing and Wireless Essentials' },
  { code: 'ENSA', vi: 'Mạng doanh nghiệp, bảo mật và tự động hóa', en: 'Enterprise Networking, Security and Automation' },
].map((item, index) => ({ ...item, number: index + 1, modules: books.filter((b) => b.term === index + 1) }));

export function librarySize(vi: boolean) {
  const pages = books.reduce((n, b) => n + b.pages, 0).toLocaleString(vi ? 'vi-VN' : 'en-US');
  return vi
    ? `3 kỳ · ${books.length} học phần · ${pages} trang tiếng Anh`
    : `3 terms · ${books.length} modules · ${pages} pages in English`;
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
  return (
    <div className="book-terms" role="group" aria-label={vi ? 'Chọn học kỳ' : 'Choose a term'}>
      {terms.map(({ number, code, modules, vi: local, en }) => {
        const name = (vi ? 'Kỳ ' : 'Term ') + number;
        const title = vi ? local : en;
        const label = name + ' · ' + code + ' · ' + title;
        const content = (
          <>
            <span className="volume" aria-hidden="true">
              <span className="volume-face">
                <span className="volume-series">
                  CCNA <b>v7</b>
                </span>
                <span className="volume-code">{code}</span>
                <span className="volume-caption">{title}</span>
                <span className="volume-index">{'0' + number}</span>
              </span>
            </span>
            {completed && (
              <span aria-hidden="true" className="shelf-meter">
                <span style={{ width: ((completed[number - 1] ?? 0) / modules.length) * 100 + '%' }} />
              </span>
            )}
            <span className="volume-label">
              {name}
              <span>
                {' '}
                · {completed ? `${completed[number - 1]}/` : ''}
                {modules.length} {vi ? 'học phần' : 'modules'}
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
