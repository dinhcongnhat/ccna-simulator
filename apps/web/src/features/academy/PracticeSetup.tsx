import { useEffect, useState } from 'react';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import { useUiPrefs } from '../../i18n/locale';
import { useAuth } from '../../state/auth';
import { academyDb } from '../../storage/academyDb';
import { PageBanner } from '../../components/PageBanner';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { Glyph } from '../../components/Glyph';
import { PageGuide } from '../guide/PageGuide';
import { MixedTemplates } from './MixedExam';
import { Practice, type PaperItem } from './Documents';
import parts from './practice-parts.json';
import {
  defaults,
  DOMAINS,
  LEVELS,
  filterQuestions,
  matches,
  shuffleWithSeed,
  type Plan,
  type SourceFilter,
} from './practice';
import './practice.css';

const papers: PaperItem[] = parts.flatMap((p) =>
  p.numbers.map((number) => ({
    part: p.part,
    number,
    manual: p.manual.includes(number),
    id: p.part + '-' + number,
  })),
);
const manualCount = papers.filter((p) => p.manual).length;
type Bank = SourceFilter | 'exam';
type Props = { questions: ImportQuestionItem[]; added: ImportQuestionItem[]; start: (plan: Plan) => void };

export function PracticeSetup({ questions, added, start }: Props) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const userId = useAuth((s) => s.user?.id);
  const [bank, setBank] = useState<Bank>(() => (location.hash.endsWith('?bank=exam') ? 'exam' : 'pdf-246'));
  const [filters, update] = useState(defaults);
  const [reviews, setReviews] = useState<Plan['reviews']>({});
  const [part, setPart] = useState(0);
  const [mode, setMode] = useState('all');
  const [offset, setOffset] = useState(0);
  const [size, setSize] = useState('10');
  const [custom, edit] = useState(false);
  const [shuffle, mix] = useState(false);
  const [labs, includeLabs] = useState(false);
  const [session, open] = useState<{ items: PaperItem[]; owner: string }>();
  useEffect(() => {
    void academyDb.spacedReviews
      .toArray()
      .then((records) => setReviews(Object.fromEntries(records.map((r) => [r.questionId, r]))))
      .catch(() => setReviews({}));
  }, []);
  const paper = bank === 'exam';
  const all = vi ? 'Tất cả' : 'All';
  const unit = vi ? 'câu' : 'questions';
  const countOf = (source: SourceFilter) => questions.filter((q) => matches(q, source, added)).length;
  const banks = [
    [
      'pdf-246',
      'book',
      vi ? 'Bộ câu hỏi CCNA' : 'CCNA question set',
      vi ? 'Song ngữ · Giải thích từng câu' : 'Bilingual · Answer explanations',
      countOf('pdf-246'),
      'open-pdf-bank',
    ],
    [
      'exam',
      'files',
      'CCNA Exam Question',
      vi ? '7 phần · Tiếng Anh · Lời giải gốc' : '7 parts · English · Original solutions',
      papers.length,
      'exam-question-bank',
    ],
    [
      'topology-only',
      'ip',
      vi ? 'Câu hỏi có sơ đồ' : 'Topology questions',
      vi ? 'Phân tích kết nối và xử lý sự cố' : 'Analyse links and troubleshoot',
      countOf('topology-only'),
      'topology-bank',
    ],
    [
      'all',
      'list',
      vi ? 'Luyện tổng hợp' : 'Mixed practice',
      vi ? 'Tất cả chủ đề của OneNetLab' : 'All OneNetLab topics',
      questions.length,
      'mixed-bank',
    ],
    [
      'site',
      'star',
      vi ? 'Câu hỏi mới' : 'New questions',
      vi ? 'Do OneNetLab biên soạn' : 'Added by OneNetLab',
      countOf('site'),
      'site-bank',
    ],
  ] as const;
  const candidates = papers.filter(
    (q) => (!part || q.part === part) && (mode === 'all' || q.manual === (mode === 'manual')),
  );
  const available = paper ? candidates.length - offset : filterQuestions(questions, added, filters, reviews).length;
  const requested = size === 'all' ? available : Number(size);
  const count = Number.isInteger(requested) && requested > 0 ? Math.min(available, requested) : 0;
  function begin() {
    const seed = Date.now();
    if (!count) return;
    if (paper) {
      if (!userId) return;
      const pool = candidates.slice(offset);
      open({ owner: userId, items: (shuffle ? shuffleWithSeed(pool, seed) : pool).slice(0, count) });
      document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
    } else start({ ...filters, count, labs, shuffle, seed, reviews });
  }
  if (session && session.owner === userId)
    return <Practice items={session.items} labsEnabled={labs} close={() => open(undefined)} />;
  return (
    <div className="exam-page bank-home" data-testid="question-bank-view">
      <div className="exam-setup">
        <PageBanner
          art="practice"
          title={vi ? 'Luyện tập CCNA' : 'CCNA practice'}
          about={
            vi ? 'Chọn bộ câu hỏi và luyện theo nhịp của bạn.' : 'Choose a question set and practise at your own pace.'
          }
          corner={<LanguageSwitch compact />}
        >
          <a href="#/exam">
            <Glyph name="clock" />
            {vi ? 'Thi thử có tính giờ' : 'Timed practice exam'} →
          </a>
        </PageBanner>
        <div className="practice-builder">
          <section>
            <h2>
              <i>01</i>
              {vi ? 'Chọn bộ câu hỏi' : 'Choose a question set'}
            </h2>
            <div className="practice-banks">
              {banks.map(
                ([id, icon, name, caption, n, testId]) =>
                  n > 0 && (
                    <div key={id} data-testid={id === 'site' ? 'site-questions' : undefined}>
                      <button
                        data-testid={testId}
                        aria-pressed={bank === id}
                        onClick={() => {
                          if (id === bank) return;
                          setBank(id);
                          update({ ...defaults, sourceFilter: id === 'exam' ? 'pdf-246' : id });
                          setSize('10');
                          edit(false);
                        }}
                      >
                        <span>
                          <Glyph name={icon} size={22} />
                        </span>
                        <span>
                          <strong>{name}</strong>
                          <small>{caption}</small>
                        </span>
                        <b>
                          {n} {unit}
                        </b>
                      </button>
                    </div>
                  ),
              )}
            </div>
          </section>
          <section>
            <h2>
              <i>02</i>
              {vi ? 'Thiết lập phiên luyện' : 'Session settings'}
            </h2>
            {paper ? (
              <>
                <div className="practice-fields">
                  <label>
                    {vi ? 'Phần' : 'Part'}
                    <select
                      data-testid="paper-part"
                      value={part}
                      onChange={(e) => {
                        setPart(+e.target.value);
                        setOffset(0);
                      }}
                    >
                      <option value={0}>
                        {all} ({papers.length})
                      </option>
                      {parts.map((p) => (
                        <option key={p.part} value={p.part}>
                          {vi ? 'Phần' : 'Part'} {p.part} · {p.numbers.length} {unit}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {vi ? 'Cách chấm' : 'Grading'}
                    <select
                      data-testid="paper-mode"
                      value={mode}
                      onChange={(e) => {
                        setMode(e.target.value);
                        setOffset(0);
                      }}
                    >
                      <option value="all">{all}</option>
                      <option value="auto">{vi ? 'Tự động' : 'Automatic'}</option>
                      <option value="manual">{vi ? 'Tự đối chiếu' : 'Self-review'}</option>
                    </select>
                  </label>
                  <label>
                    {shuffle ? (vi ? 'Trộn từ câu' : 'Shuffle from') : vi ? 'Bắt đầu từ' : 'Start from'}
                    <select value={offset} onChange={(e) => setOffset(+e.target.value)}>
                      {candidates.map((q, i) => (
                        <option key={q.id} value={i}>
                          {vi ? 'Phần' : 'Part'} {q.part} · {vi ? 'Câu' : 'Q'} {q.number}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <small>
                  {vi
                    ? `Cả bộ có ${papers.length - manualCount} câu chấm theo đáp án gốc và ${manualCount} câu tự đối chiếu không tính điểm.`
                    : `The set includes ${papers.length - manualCount} source-key questions and ${manualCount} unscored self-reviews.`}
                </small>
              </>
            ) : (
              <div className="practice-fields">
                <label>
                  {vi ? 'Chủ đề' : 'Topic'}
                  <select
                    data-testid="practice-topic"
                    value={filters.domainFilter}
                    onChange={(e) => update({ ...filters, domainFilter: e.target.value })}
                  >
                    <option value="all">{all}</option>
                    {DOMAINS[locale].map((name) => (
                      <option key={name} value={name.slice(0, 3)}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {vi ? 'Độ khó' : 'Difficulty'}
                  <select
                    value={filters.difficultyFilter}
                    onChange={(e) => update({ ...filters, difficultyFilter: e.target.value })}
                  >
                    <option value="all">{all}</option>
                    {Object.entries(LEVELS[locale]).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {vi ? 'Ôn tập' : 'Review'}
                  <select
                    value={filters.onlyDue ? 'due' : filters.onlyMistakes ? 'missed' : 'all'}
                    onChange={(e) =>
                      update({
                        ...filters,
                        onlyDue: e.target.value === 'due',
                        onlyMistakes: e.target.value === 'missed',
                      })
                    }
                  >
                    <option value="all">{all}</option>
                    <option value="missed">{vi ? 'Câu đã sai' : 'Mistakes'}</option>
                    <option value="due">{vi ? 'Đến hạn ôn' : 'Due now'}</option>
                  </select>
                </label>
              </div>
            )}
            <div className="practice-size">
              <strong>{vi ? 'Số câu mỗi phiên' : 'Session size'}</strong>
              <small>
                {available} {vi ? 'câu phù hợp' : 'available'}
              </small>
            </div>
            <div className="practice-length">
              {['10', '20', '30', '50', '100', 'all'].map((n) => (
                <button
                  key={n}
                  data-testid={'practice-' + n}
                  aria-pressed={!custom && size === n}
                  onClick={() => {
                    edit(false);
                    setSize(n);
                  }}
                >
                  {n === 'all' ? all : n}
                </button>
              ))}
              <input
                aria-label={vi ? 'Số câu tùy chọn' : 'Custom size'}
                type="number"
                min="1"
                max={available}
                placeholder={vi ? 'Khác' : 'Other'}
                value={custom ? size : ''}
                onChange={(e) => {
                  edit(true);
                  setSize(e.target.value);
                }}
              />
            </div>
            <div className="practice-options">
              <label>
                <input type="checkbox" checked={shuffle} onChange={(e) => mix(e.target.checked)} />
                {vi ? 'Trộn câu hỏi' : 'Shuffle questions'}
              </label>
              <label>
                <input
                  type="checkbox"
                  data-testid="practice-labs"
                  disabled={count < 2}
                  checked={count >= 2 && labs}
                  onChange={(e) => includeLabs(e.target.checked)}
                />
                {vi ? 'Xen kẽ lab CLI' : 'Include CLI labs'}
              </label>
            </div>
            <div className="practice-launch">
              <span role="status">
                {count ? (
                  <>
                    <b>{count}</b> {unit} · {shuffle ? (vi ? 'Ngẫu nhiên' : 'Random') : vi ? 'Theo thứ tự' : 'In order'}
                  </>
                ) : available ? (
                  vi ? (
                    'Nhập số câu'
                  ) : (
                    'Enter a size'
                  )
                ) : vi ? (
                  'Không có câu phù hợp'
                ) : (
                  'No matching questions'
                )}
              </span>
              {paper && !userId ? (
                <a className="btn-primary" href="#/login?next=%23%2Fquestions%3Fbank%3Dexam">
                  {vi ? 'Đăng nhập để luyện' : 'Sign in to practise'} →
                </a>
              ) : (
                <button className="btn-primary" data-testid="practice-start" disabled={!count} onClick={begin}>
                  {vi ? 'Bắt đầu luyện' : 'Start practice'} →
                </button>
              )}
            </div>
          </section>
        </div>
        <MixedTemplates papers />
        <PageGuide id="questions" locale={locale} />
      </div>
    </div>
  );
}
