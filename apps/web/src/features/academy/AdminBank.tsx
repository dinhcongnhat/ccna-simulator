import { useState, type FormEvent } from 'react';
import { QuestionImportPayloadSchema, type ImportQuestionItem } from '@ccna-sim/contracts';
import { apiClient } from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';
import { FULL_CCNA_QUESTION_BANK } from './curriculumData';
import './admin-bank.css';

type Question = ImportQuestionItem & { id: string };
type Paper = { id?: string; title: string; minutes: number; published: boolean; revision: number; keys: string[] };
export type Bank = { questions: Question[]; papers: Paper[]; labs: { id: string; vi: string; en: string }[] };
export type Integrations = { google: boolean; callback: string; error?: string; books: number };
const blank = (): Paper => ({ title: '', minutes: 30, published: false, revision: 0, keys: [] });
const letters = 'abcdefghijkl';
const csvHeader = 'externalId,type,language,domain,difficulty,stem,choice_a,choice_b,choice_c,choice_d,correct,explanation';

function csv(text: string) {
  const rows: string[][] = [];
  let quoted = false,
    cell = '',
    row: string[] = [];
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(cell.trim());
      cell = '';
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else cell += c;
  }
  const header = rows.shift()?.map((x) => x.toLowerCase()) ?? [];
  if (quoted || !header.includes('stem') || rows.some((r) => r.length !== header.length)) throw Error('CSV');
  return {
    schemaVersion: 1,
    source: 'CSV',
    rightsStatus: 'admin-confirmed',
    questions: rows.map((r) => {
      const value = (key: string) => r[header.indexOf(key)] || '';
      return {
        externalId: value('externalid'),
        type: value('type') || 'single-choice',
        language: value('language') || 'vi',
        domainTag: value('domain'),
        difficulty: value('difficulty') || 'beginner',
        stem: value('stem'),
        choices: [...letters].map((id) => ({ id, text: value('choice_' + id) })).filter((c) => c.text),
        correctChoiceIds: value('correct')
          .split(/[;|]/)
          .map((k) => k.trim().toLowerCase()),
        explanation: value('explanation'),
        rightsStatus: 'admin-confirmed',
      };
    }),
  };
}

export function AdminBank({
  bank,
  reload,
  initialNew = false,
}: {
  bank: Bank;
  reload: () => Promise<void>;
  initialNew?: boolean;
}) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const t = (a: string, b: string) => (vi ? a : b);
  const [mode, setMode] = useState<'bank' | 'compose' | 'new' | 'import' | 'builtin'>(initialNew ? 'new' : 'bank');
  const [busy, wait] = useState(false);
  const [notice, say] = useState('');
  const [search, filter] = useState('');
  const [state, status] = useState('');
  const [text, edit] = useState('');
  const [draft, change] = useState<Paper>(blank);
  const [source, pick] = useState<ImportQuestionItem>();
  const [limit, more] = useState(30);
  const panel = (tab: typeof mode) => {
    setMode(tab);
    say('');
    filter('');
    status('');
    more(30);
  };
  const labels = new Map([
    ...bank.questions.map((q) => [q.id, q.stem] as const),
    ...bank.labs.map((l) => [l.id, vi ? l.vi : l.en] as const),
  ]);
  const patch = (p: Partial<Paper>) => change((prev) => ({ ...prev, ...p }));
  const move = (i: number, d: number) => {
    const keys = draft.keys.slice();
    const [key] = keys.splice(i, 1);
    if (d) keys.splice(i + d, 0, key!);
    patch({ keys });
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    wait(true);
    say('');
    try {
      await work();
    } finally {
      wait(false);
    }
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const get = (k: string) => String(form.get(k) ?? '').trim();
    const choices = [...letters].map((id) => ({ id, text: get(id) })).filter((c) => c.text);
    const correctChoiceIds = form.getAll('correct').map(String);
    if (!correctChoiceIds.length || correctChoiceIds.some((k) => !choices.some((c) => c.id === k))) {
      say(t('Chọn đáp án đúng có nội dung.', 'Select a non-empty correct answer.'));
      return;
    }
    void run(async () => {
      const result = await apiClient.createAdminQuestion({
        externalId: get('external') || 'adm-' + crypto.randomUUID(),
        stem: get('stem'),
        language: get('language'),
        domainTag: get('domain'),
        difficulty: get('difficulty'),
        type: correctChoiceIds.length > 1 ? 'multi-choice' : 'single-choice',
        cliExhibit: get('exhibit'),
        explanation: get('explanation'),
        choices,
        correctChoiceIds,
      });
      if (!result.ok) return say(result.message);
      await reload();
      panel('bank');
      say(t('Đã lưu câu hỏi chờ duyệt.', 'Saved for review.'));
    });
  };
  const stage = () =>
    run(async () => {
      try {
        const raw = text.trim();
        const parsed = QuestionImportPayloadSchema.parse(raw.startsWith('{') ? JSON.parse(raw) : csv(raw));
        if (parsed.questions.some((q) => !['single-choice', 'multi-choice', 'cli-output'].includes(q.type) || q.topology)) {
          say(
            t(
              'Chỉ nhập câu trắc nghiệm và câu có đầu ra CLI dạng văn bản.',
              'Import multiple choice or text CLI questions only.',
            ),
          );
          return;
        }
        const result = await apiClient.stageQuestionImport({ ...parsed, rightsConfirmedByAdmin: true });
        if (!result.ok) return say(result.message);
        const { accepted, duplicates, rejected } = result.data;
        await reload();
        say(
          vi
            ? `Chờ duyệt ${accepted} · Trùng ${duplicates} · Từ chối ${rejected}`
            : `Pending ${accepted} · Duplicates ${duplicates} · Rejected ${rejected}`,
        );
      } catch {
        say(t('Kiểm tra định dạng JSON/CSV và các trường bắt buộc.', 'Check the JSON/CSV format and required fields.'));
      }
    });
  const publish = (q: Question) =>
    run(async () => {
      const path = q.status === 'published' ? '/admin/questions/' + q.id + '/withdraw' : '/questions/' + q.id + '/publish';
      const res = await apiClient.request(path, { method: 'POST' });
      if (!res.ok) return say(res.message);
      await reload();
      say(t('Đã cập nhật trạng thái.', 'Status updated.'));
    });
  const commit = (paper: Paper) =>
    run(async () => {
      const res = await apiClient.request('/admin/papers', { method: 'POST', body: JSON.stringify(paper) });
      if (!res.ok) return say(res.message);
      await reload();
      change(blank());
      panel('compose');
      say(t('Đã lưu đề trên máy chủ.', 'Exam saved on server.'));
    });
  const add = (id: string) => (
    <button
      disabled={busy || draft.keys.length >= 100 || draft.keys.includes(id)}
      onClick={() => patch({ keys: [...draft.keys, id] })}
    >
      {draft.keys.includes(id) ? '✓' : t('+ Thêm', '+ Add')}
    </button>
  );
  const match = (q: ImportQuestionItem) =>
    [q.stem, q.domainTag, q.externalId].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const list = bank.questions.filter(
    (q) => match(q) && (mode === 'compose' ? q.status === 'published' : !state || q.status === state),
  );
  const builtins = FULL_CCNA_QUESTION_BANK.filter(
    (q) => match(q) && ['single-choice', 'multi-choice', 'cli-output'].includes(q.type) && !q.topology,
  );
  const find = (
    <input
      type="search"
      placeholder={t('Tìm theo mã, chủ đề hoặc nội dung', 'Search ID, domain or text')}
      value={search}
      onChange={(e) => {
        filter(e.target.value);
        more(30);
      }}
    />
  );
  const pagination = (size: number) =>
    size > limit && (
      <button onClick={() => more(limit + 30)}>
        {t('Xem thêm', 'Show more')} · {size - limit}
      </button>
    );
  return (
    <div className="editor-bank" data-testid="admin-module-questions">
      <h1>{t('Ngân hàng câu hỏi và đề thi', 'Questions and exams')}</h1>
      <div className="editor-actions">
        <button aria-pressed={mode === 'bank'} onClick={() => panel('bank')}>
          {t('Duyệt câu hỏi', 'Review questions')} · {bank.questions.length}
        </button>
        <button
          data-testid="admin-add-question-btn"
          aria-pressed={mode === 'new'}
          onClick={() => {
            pick(undefined);
            panel('new');
          }}
        >
          {t('+ Soạn câu hỏi', '+ New question')}
        </button>
        <button aria-pressed={mode === 'import'} onClick={() => panel('import')}>
          {t('Nhập câu hỏi JSON / CSV', 'Import JSON / CSV')}
        </button>
        <button aria-pressed={mode === 'builtin'} onClick={() => panel('builtin')}>
          {t('Kho luyện có sẵn', 'Practice library')}
        </button>
        <button data-testid="admin-compose" aria-pressed={mode === 'compose'} onClick={() => panel('compose')}>
          {t('Soạn đề', 'Exam builder')} · {bank.papers.length}
        </button>
      </div>
      {notice && (
        <p role="status" className="panel-card">
          {notice}
        </p>
      )}
      {mode === 'new' && (
        <form className="panel-card" key={source?.externalId} onSubmit={save} data-testid="admin-add-question-form">
          <div className="editor-actions">
            <input name="external" maxLength={128} placeholder={t('Mã tự động', 'Automatic ID')} />
            <select name="language" defaultValue={source?.language ?? (vi ? 'vi' : 'en')}>
              <option value="vi">VI</option>
              <option value="en">EN</option>
            </select>
            <label>
              {t('Chủ đề', 'Domain')} <input name="domain" maxLength={32} required defaultValue={source?.domainTag ?? '1.0'} />
            </label>
            <select name="difficulty" defaultValue={source?.difficulty}>
              <option value="beginner">{t('Cơ bản', 'Beginner')}</option>
              <option value="intermediate">{t('Trung bình', 'Intermediate')}</option>
              <option value="advanced">{t('Nâng cao', 'Advanced')}</option>
            </select>
          </div>
          <textarea
            name="stem"
            required
            maxLength={4000}
            placeholder={t('Nội dung câu hỏi', 'Question')}
            data-testid="admin-q-stem-input"
            defaultValue={source?.stem}
          />
          <textarea
            name="exhibit"
            maxLength={8000}
            placeholder={t('Đầu ra CLI (tùy chọn)', 'CLI exhibit (optional)')}
            defaultValue={source?.cliExhibit}
          />
          <strong>{t('Tích một hoặc nhiều đáp án đúng', 'Check one or more correct choices')}</strong>
          {[...letters.slice(0, Math.max(4, source?.choices.length ?? 0))].map((k, i) => (
            <label key={k} className="editor-line">
              <input
                type="checkbox"
                name="correct"
                value={k}
                defaultChecked={source ? source.correctChoiceIds.includes(source.choices[i]?.id ?? '') : i === 0}
              />
              {k.toUpperCase()}
              <input
                name={k}
                required={i < 2}
                maxLength={1000}
                data-testid={'admin-q-opt-' + k}
                defaultValue={source?.choices[i]?.text}
              />
            </label>
          ))}
          <textarea
            name="explanation"
            maxLength={4000}
            placeholder={t('Lời giải', 'Explanation')}
            defaultValue={source?.explanation}
          />
          <button className="btn-primary" disabled={busy} data-testid="admin-q-save-btn">
            {t('Lưu chờ duyệt', 'Save for review')}
          </button>
        </form>
      )}
      {mode === 'import' && (
        <form
          className="panel-card import-card"
          onSubmit={(e) => {
            e.preventDefault();
            void stage();
          }}
        >
          <strong>{t('Tối đa 500 câu mỗi lần · Cột CSV', 'Up to 500 items · CSV columns')}</strong>
          <code>{csvHeader}</code>
          <input
            type="file"
            accept=".json,.csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) edit(await file.text());
            }}
          />
          <textarea id="q-import-text" required rows={8} value={text} onChange={(e) => edit(e.target.value)} />
          <label>
            <input type="checkbox" required key={text} />{' '}
            {t('Tôi xác nhận nguồn và quyền sử dụng các câu hỏi này.', 'I confirm the source and rights to use these questions.')}
          </label>
          <button type="submit" disabled={busy}>
            {t('Nhập để duyệt', 'Stage for review')}
          </button>
        </form>
      )}
      {mode === 'builtin' && (
        <section className="panel-card">
          {find}
          {builtins.slice(0, limit).map((q) => (
            <div className="editor-line" key={q.externalId}>
              <span>{q.stem}</span>
              <button
                onClick={() => {
                  pick(q);
                  panel('new');
                }}
              >
                {t('Soạn từ mẫu', 'Use as draft')}
              </button>
            </div>
          ))}
          {pagination(builtins.length)}
        </section>
      )}
      {mode === 'compose' && (
        <>
          {bank.papers.map((p) => (
            <div key={p.id} className="editor-line panel-card">
              <span>
                <b>{p.title}</b> · {p.keys.length} · {p.published ? t('Đã mở', 'Published') : t('Nháp', 'Draft')}
              </span>
              <button onClick={() => change(p)}>{t('Sửa', 'Edit')}</button>
              <button disabled={busy} onClick={() => void commit({ ...p, published: !p.published })}>
                {p.published ? t('Gỡ đề', 'Unpublish') : t('Mở đề', 'Publish')}
              </button>
            </div>
          ))}
          <section className="panel-card">
            <div className="editor-actions">
              <input
                value={draft.title}
                maxLength={120}
                onChange={(e) => patch({ title: e.target.value })}
                placeholder={t('Tên đề thi', 'Exam title')}
              />
              <label>
                {t('Phút', 'Minutes')}{' '}
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={draft.minutes}
                  onChange={(e) => patch({ minutes: Number(e.target.value) })}
                />
              </label>
              <button onClick={() => change(blank())}>{t('Đề mới', 'New exam')}</button>
            </div>
            <strong>
              {t('Thứ tự làm bài', 'Item order')} · {draft.keys.length}/100
            </strong>
            {draft.keys.map((k, i) => (
              <div className="editor-line" key={k}>
                <span>
                  {i + 1}. {labels.get(k) ?? k}
                </span>
                <button disabled={!i} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button disabled={i === draft.keys.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button onClick={() => move(i, 0)}>×</button>
              </div>
            ))}
            <div className="editor-actions">
              {[false, true].map((pub) => (
                <button
                  key={String(pub)}
                  className={pub ? 'btn-primary' : ''}
                  disabled={busy || !draft.title.trim() || !draft.keys.length || draft.minutes < 1 || draft.minutes > 180}
                  onClick={() => void commit({ ...draft, published: pub })}
                >
                  {pub
                    ? t('Xuất bản vào kho đề', 'Publish exam')
                    : draft.published
                      ? t('Gỡ và lưu nháp', 'Unpublish and save')
                      : t('Lưu nháp', 'Save draft')}
                </button>
              ))}
            </div>
          </section>
          <details className="panel-card">
            <summary>{t('Chèn lab CLI có chấm điểm', 'Insert graded CLI lab')}</summary>
            {bank.labs.map((l) => (
              <div key={l.id} className="editor-line">
                <span>{labels.get(l.id)}</span>
                {add(l.id)}
              </div>
            ))}
          </details>
        </>
      )}
      {(mode === 'bank' || mode === 'compose') && (
        <section className="panel-card">
          <div className="editor-actions">
            {find}
            {mode === 'bank' && (
              <select value={state} onChange={(e) => status(e.target.value)}>
                <option value="">{t('Tất cả', 'All')}</option>
                <option value="needs_review">{t('Chờ duyệt', 'Pending')}</option>
                <option value="published">{t('Đã duyệt', 'Approved')}</option>
                <option value="withdrawn">{t('Đã gỡ', 'Withdrawn')}</option>
              </select>
            )}
          </div>
          {list.slice(0, limit).map((q) => (
            <div key={q.id} className="editor-line">
              <details>
                <summary>
                  <small>
                    {q.externalId} · {q.domainTag} ·{' '}
                    {q.status === 'published'
                      ? t('Đã duyệt', 'Approved')
                      : q.status === 'withdrawn'
                        ? t('Đã gỡ', 'Withdrawn')
                        : t('Chờ duyệt', 'Pending')}
                  </small>
                  <br />
                  {q.stem}
                </summary>
                {q.cliExhibit && <pre>{q.cliExhibit}</pre>}
                {q.choices.map((c) => (
                  <p key={c.id}>
                    {q.correctChoiceIds.includes(c.id) ? '✓ ' : ''}
                    {c.text}
                  </p>
                ))}
                <p>{q.explanation}</p>
                <button
                  onClick={() => {
                    pick(q);
                    panel('new');
                  }}
                >
                  {t('Tạo bản mới', 'Duplicate')}
                </button>
              </details>
              {mode === 'compose' ? (
                add(q.id)
              ) : (
                <button disabled={busy} onClick={() => void publish(q)}>
                  {q.status === 'published' ? t('Gỡ', 'Withdraw') : t('Duyệt', 'Approve')}
                </button>
              )}
            </div>
          ))}
          {!list.length && <p>{t('Chưa có câu hỏi phù hợp.', 'No matching questions.')}</p>}
          {pagination(list.length)}
        </section>
      )}
    </div>
  );
}
