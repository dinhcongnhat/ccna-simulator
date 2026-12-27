import { PageBanner } from '../../components/PageBanner';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { MixedTemplates } from './MixedExam';
import { useLabSteps } from './LabDesk';
import { AskNori } from '../nori/AskNori';
import { questionScene } from '../nori/scenes';
import { useNoriContext } from '../nori/store';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Glyph } from '../../components/Glyph';
import { useUiPrefs } from '../../i18n/locale';
import { useSite } from '../../state/site';
import './documents.css';

const root = import.meta.env.DEV
  ? './ccna-preview/'
  : import.meta.env.VITE_CCNA_CONTENT === 'approved'
    ? './ccna-content/'
    : '';
const file = z.string().regex(/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/);
const paper = z.object({ part: z.int(), count: z.int().positive(), graded: z.int(), file });
const catalog = z.object({ papers: paper.array() });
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
export type Book = { file: string; title: string; term: number; pages: number };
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

const useVietnamese = () => useUiPrefs((s) => s.locale === 'vi');

type Source = 'site' | 'pdf-246' | 'all' | 'topology-only';

export function Folders({ enter }: { enter: (source: Source) => void }) {
  const vi = useVietnamese();
  const { data, error } = useContent('index.json', catalog);
  const [active, select] = useState<Paper>();
  const added = useSite((s) => s.questions.length);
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
          {added>0&&<section data-testid="site-questions">
            <span className="card-top"><Glyph name="star" size={20}/>{added} {vi?'câu hỏi':'questions'}</span>
            <h2>{vi?'Câu hỏi mới':'New questions'}</h2>
            <p>{vi?'Do OneNetLab biên soạn thêm.':'Added by OneNetLab.'}</p>
            <button onClick={()=>enter('site')}>{vi?'Luyện câu mới':'Practise new questions'}</button>
          </section>}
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
  const asked = labs.desk ? undefined : data?.[index];
  useNoriContext(
    asked &&
      questionScene({
        source: 'question-bank',
        questionId: `${paper.part}-${asked.number}`,
        type: asked.key.length > 1 ? 'multi-choice' : 'single-choice',
        domainTag: '',
        stem: asked.text,
        userSelectionSummary: (answers[index] ?? []).join(', '),
        isChecked: Boolean(shown),
        isCorrect: asked.key.length ? correct(index) : undefined,
        correctAnswerSummary: asked.key.join(', '),
      }),
  );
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
            <AskNori testId="paper-ask-nori" />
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
