import { PageBanner } from '../../components/PageBanner';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { MixedTemplates } from './MixedExam';
import { useLabSteps } from './LabDesk';
import { lazy, Suspense, useEffect, useState } from 'react';
import { z } from 'zod';
import { Glyph } from '../../components/Glyph';
import { useUiPrefs } from '../../i18n/locale';
import titlesVi from './documentTitlesVi.json';
import './documents.css';

const Reader = lazy(() => import('./Reader'));
const root = import.meta.env.DEV
  ? './ccna-preview/'
  : import.meta.env.VITE_CCNA_CONTENT === 'approved'
    ? './ccna-content/'
    : '';
const file = z.string().regex(/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/);
const attachment = z.object({ file, title: z.string(), term: z.int().min(0).max(3) });
const book = attachment.extend({ pages: z.int().positive() });
const paper = z.object({ part: z.int(), count: z.int().positive(), graded: z.int(), file });
const catalog = z.object({ books: book.array(), files: attachment.array(), papers: paper.array() });
const question = z.object({
  number: z.int(),
  illustrated: z.boolean(),
  text: z.string(),
  images: file.array().min(1),
  solution: file.array().min(1),
  choices: z.string().array(),
  key: z.string().array(),
});
const items = question.array().min(1);
export type Book = z.infer<typeof book>;
type Paper = z.infer<typeof paper>;

function useContent<T>(name: string, schema: z.ZodType<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!root) return;
    const ctl = new AbortController();
    fetch(root + name, { signal: ctl.signal })
      .then((r) => r.json())
      .then((raw) => schema.parse(raw))
      .then((value) => {
        if (!ctl.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setError(true);
      });
    return () => ctl.abort();
  }, [name, schema]);
  return { data, error };
}

const vietnamese: Record<string, string> = titlesVi;
const supplemental: Record<string, string> = {
  '02. Cac Cau Lenh Co Ban Cau Hinh Router.pdf': 'Basic router configuration commands',
  'Hack Pass Router.doc': 'Router password recovery',
  'Hack Pass Switch.doc': 'Switch password recovery',
};

export function documentTitle(item: z.infer<typeof attachment>, vi: boolean) {
  if ('pages' in item) {
    const title = vietnamese[item.file];
    const number = /^Module (\d+):/.exec(item.title)?.[1];
    return vi && title && number ? `Học phần ${number}: ${title}` : item.title;
  }
  const name = item.title.replace(/^ZIP · /, '');
  const prefix = name === item.title ? '' : 'ZIP · ';
  const ext = name.slice(name.lastIndexOf('.'));
  const translated = vi ? vietnamese[name] : supplemental[name] ?? (ext === '.jpg' ? 'Illustration' : undefined);
  return prefix + (translated ? translated + ext : name.replace(/ +(?:Packet Tracer|Video Activity) - /, ' · '));
}

const useVietnamese = () => useUiPrefs((s) => s.locale === 'vi');

export function Library({ labs = false }: { labs?: boolean }) {
  const vi = useVietnamese();
  const { data, error } = useContent('index.json', catalog);
  const [term, select] = useState(1);
  const [active, open] = useState<Book>();
  const [query, search] = useState('');
  if (!data)
    return error && !import.meta.env.DEV ? (
      <p role="alert">{vi ? 'Không tải được thư viện.' : 'Library unavailable.'}</p>
    ) : null;
  const matches = (item: z.infer<typeof attachment>) =>
    [item.title, documentTitle(item, true), documentTitle(item, false)].some(text => text.toLowerCase().includes(query.trim().toLowerCase()));
  const files = data.files.filter((f) => /\.pk[at]$/.test(f.file) === labs);
  const entries = labs ? files : data.books;
  const books = labs ? [] : data.books.filter((b) => b.term === term && matches(b));
  const downloads = files.filter((f) => (f.term === term || !f.term) && matches(f));
  return (
    <details className="doc-library" open={!labs}>
      <summary>
        <Glyph name="files" size={21} />
        {labs ? 'Packet Tracer' : vi ? 'Sách điện tử CCNA' : 'CCNA ebooks'} · {entries.length} {labs ? (vi ? 'bài lab' : 'labs') : (vi ? 'học phần' : 'modules')}
      </summary>
      <div className="doc-tools">
        {[1, 2, 3].map((n) => (
          <button
            key={n}
            aria-pressed={term === n}
            onClick={() => {
              select(n);
              search('');
            }}
          >
            {vi ? 'Kì' : 'Term'} {n} · {['ITN', 'SRWE', 'ENSA'][n - 1]} ({entries.filter((f) => f.term === n).length})
          </button>
        ))}
        <input
          type="search"
          value={query}
          aria-label={vi ? 'Tìm trong kì' : 'Search term'}
          placeholder={vi ? 'Tìm trong kì…' : 'Search term…'}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {labs && (
        <p className="muted">
          {vi
            ? 'Tải tệp và mở bằng Cisco Packet Tracer. Bản ZIP được ghi riêng khi nội dung khác.'
            : 'Download and open in Cisco Packet Tracer. ZIP variants have distinct content.'}
        </p>
      )}
      <div className="doc-grid">
        {books.map((b) => (
          <button key={b.file} onClick={() => open(b)}>
            <small>
              {documentTitle(b, vi).split(':')[0]} · {b.pages} {vi ? 'trang' : 'pages'}
            </small>
            <strong>{documentTitle(b, vi).split(':').slice(1).join(':')}</strong>
          </button>
        ))}
      </div>
      {!labs && downloads.length > 0 && <h3>{vi ? 'Tài liệu bổ trợ' : 'Resources'}</h3>}
      <div className="doc-links">
        {downloads.map((f) => (
          <a key={f.file} download={f.title} title={f.title} href={root + f.file}>
            <Glyph name="file" size={18} />
            {documentTitle(f, vi)}
          </a>
        ))}
      </div>
      {!downloads.length && !books.length && <p>{vi ? 'Không có kết quả.' : 'No matches.'}</p>}
      {active && (
        <Suspense fallback={<p>…</p>}>
          <Reader book={{ ...active, title: documentTitle(active, vi) }} url={root + active.file} close={() => open(undefined)} vi={vi} />
        </Suspense>
      )}
    </details>
  );
}

type Source = 'pdf-246' | 'all' | 'topology-only';
export function Folders({ enter }: { enter: (source: Source) => void }) {
  const vi = useVietnamese();
  const { data, error } = useContent('index.json', catalog);
  const [active, select] = useState<Paper>();
  if (active) return <Practice paper={active} close={() => select(undefined)} />;
  return (
    <div className="exam-page bank-home" data-testid="question-bank-view">
      <div className="exam-setup">
        <PageBanner art="fabric" title={vi?'Kho đề CCNA':'CCNA question bank'}
          about={vi?'Chọn bộ câu hỏi, luyện theo chủ đề hoặc cấu hình thiết bị trong lab.':'Choose a question set, practise by topic or configure devices in a lab.'}
          corner={<LanguageSwitch compact/>}/>
        <div className="exam-cards">
          <section>
            <span className="card-top"><Glyph name="files" size={20}/>246 {vi?'câu hỏi':'questions'} · VI / EN</span>
            <h2>{vi?'Bộ đề PDF':'PDF practice'}</h2>
            <p>{vi?'Luyện theo thứ tự, xem đáp án và giải thích từng câu.':'Work through the bank in order and review each answer.'}</p>
            <button className="btn-primary" data-testid="open-pdf-bank" onClick={()=>enter('pdf-246')}>{vi?'Mở bộ đề':'Open set'} →</button>
          </section>
          <section>
            <span className="card-top"><Glyph name="cli" size={20}/> {vi?'Phân tích mạng':'Network analysis'}</span>
            <h2>{vi?'Câu hỏi có sơ đồ':'Topology questions'}</h2>
            <p>{vi?'Đọc sơ đồ, lần theo kết nối và tìm nguyên nhân sự cố.':'Read topologies, trace connections and troubleshoot faults.'}</p>
            <button onClick={()=>enter('topology-only')}>{vi?'Luyện với sơ đồ':'Practise topologies'}</button>
          </section>
          <section>
            <span className="card-top"><Glyph name="list" size={20}/>30 · 50 · 100</span>
            <h2>{vi?'Luyện tổng hợp':'Mixed practice'}</h2>
            <p>{vi?'Chọn chủ đề, độ khó, số câu hoặc ôn lại câu đã sai.':'Filter by topic and difficulty, set a length or revisit mistakes.'}</p>
            <button onClick={()=>enter('all')}>{vi?'Tạo phiên luyện':'Create session'}</button>
          </section>
        </div>
        <MixedTemplates papers />
        {!!data?.papers.length && <div className="doc-grid doc-folders">{data.papers.map(p=>(
          <button key={p.part} onClick={()=>select(p)}>
            <Glyph name="files" size={30}/><strong>CCNA · {vi?'Phần':'Part'} {p.part}</strong>
            <small>{p.count} {vi?'câu':'questions'} · {p.count-p.graded} {vi?'tự đối chiếu':'self-review'}</small>
          </button>
        ))}</div>}
      </div>
      {error && !import.meta.env.DEV && (
        <p role="alert">{vi ? 'Không tải được các đề bổ sung.' : 'Extra sets unavailable.'}</p>
      )}
    </div>
  );
}

function Practice({ paper, close }: { paper: Paper; close: () => void }) {
  const vi = useVietnamese();
  const { data, error } = useContent(paper.file, items);
  const [index, jump] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string[]>>({});
  const [reviewed, setReviewed] = useState<Record<number, boolean>>({});
  const q = data?.[index];
  const picked = answers[index] ?? [];
  const parts = q?.text.split(/^[A-H]\.\s*/m) ?? [];
  const native =
    q &&
    !q.illustrated &&
    q.choices.length &&
    parts.length === q.choices.length + 1 &&
    parts.every((s) => s.trim().length > 0);
  function choose(c: string) {
    if (!q) return;
    const next = q.key.length === 1 ? [c] : picked.includes(c) ? picked.filter((v) => v !== c) : [...picked, c].sort();
    setAnswers({ ...answers, [index]: next });
  }
  const shown = reviewed[index];
  const correct = (i: number) => Boolean(data?.[i]?.key.length && data[i].key.join() === answers[i]?.join());
  const checked = data?.filter((item, i) => item.key.length && reviewed[i]) ?? [];
  const labs = useLabSteps(paper.count, index, go);
  function go(i: number) {
    jump(i);
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  }
  return (
    <div className="academy-page doc-practice">
      <div className="doc-tools">
        <button onClick={close}>{vi ? '← Kho đề' : '← Folders'}</button>
        <strong>CCNA · {vi ? 'Phần' : 'Part'} {paper.part}</strong>
        <span>
          {vi ? 'Đúng' : 'Correct'} {data?.filter((_, i) => reviewed[i] && correct(i)).length ?? 0}/{checked.length}{' '}
          {vi ? 'câu đã chấm' : 'graded'}
        </span>
      </div>
      {labs.toolbar}
      {labs.desk ? (
        labs.desk
      ) : error ? (
        <p role="alert">{vi ? 'Không tải được đề.' : 'Set unavailable.'}</p>
      ) : !q ? (
        <p>…</p>
      ) : (
        <>
          <div className="doc-tools">
            <button disabled={!index} onClick={() => go(index - 1)}>
              ← {vi ? 'Trước' : 'Previous'}
            </button>
            <select aria-label={vi ? 'Chọn câu' : 'Question'} value={index} onChange={(e) => go(+e.target.value)}>
              {data.map((item, i) => (
                <option key={item.number} value={i}>
                  {vi ? 'Câu' : 'Question'} {item.number}{' '}
                  {reviewed[i] ? (!item.key.length ? '•' : correct(i) ? '✓' : '×') : ''}
                </option>
              ))}
            </select>
            <span>
              {index + 1} / {data.length}
            </span>
            <button disabled={index + 1 === data.length} onClick={labs.advance}>
              {vi ? 'Sau' : 'Next'} →
            </button>
          </div>
          {native ? (
            <section className="doc-text" lang="en">
              <h2>{parts[0]?.trim()}</h2>
              {q.choices.map((c, i) => (
                <button key={c} disabled={shown} aria-pressed={picked.includes(c)} onClick={() => choose(c)}>
                  <b>{c}</b>
                  <span>{parts[i + 1]?.trim()}</span>
                </button>
              ))}
              <details>
                <summary lang={vi ? 'vi' : 'en'}>{vi ? 'Xem bản gốc' : 'Original'}</summary>
                <Scan images={q.images} text={q.text} />
              </details>
            </section>
          ) : (
            <Scan images={q.images} text={q.text} />
          )}
          <div className="doc-tools">
            {q.key.length > 1 && <span>{vi ? 'Chọn nhiều đáp án' : 'Select multiple'}</span>}
            {!native &&
              q.choices.map((c) => (
                <button key={c} disabled={shown} aria-pressed={picked.includes(c)} onClick={() => choose(c)}>
                  {c}
                </button>
              ))}
            {!q.key.length && <span>{vi ? 'Tự đối chiếu với lời giải gốc' : 'Self-review with source answer'}</span>}
            {!shown ? (
              <button
                className="btn-primary"
                disabled={!!q.key.length && !picked.length}
                onClick={() => setReviewed({ ...reviewed, [index]: true })}
              >
                {q.key.length ? (vi ? 'Kiểm tra' : 'Check') : vi ? 'Xem đáp án' : 'Show answer'}
              </button>
            ) : (
              <strong>
                {q.key.length ? (correct(index) ? '✓ ' : '✗ ') + (vi ? 'Đáp án ' : 'Answer ') + q.key.join(', ') : ''}
              </strong>
            )}
          </div>
          {shown && (
            <div className="doc-scan">
              {q.solution.map((img) => (
                <img key={img} src={root + img} alt={vi ? 'Lời giải gốc' : 'Original solution'} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Scan({ images, text }: { images: string[]; text: string }) {
  return (
    <div className="doc-scan">
      {images.map((img, i) => (
        <img key={img} src={root + img} alt={i ? '…' : text} />
      ))}
    </div>
  );
}
