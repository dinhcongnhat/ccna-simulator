import { useEffect, useMemo, useState } from 'react';
import { findLab } from '@ccna-sim/engine';
import {
  QuestionImportPayloadSchema,
  type ImportQuestionItem,
} from '@ccna-sim/contracts';
import { academyDb, recordSpacedReview, type SpacedReviewRecord } from '../../storage/academyDb';
import { apiClient } from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';
import { useAiGateway } from '../../state/aiGateway';
import type { QuestionContextPayload } from '@ccna-sim/ai-gateway';
import { FULL_CCNA_QUESTION_BANK } from './curriculumData';

function normalizeStemFingerprint(stem: string): string {
  return stem.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/g, ' ').trim();
}

/** Simple CSV parser supporting quoted fields for Question Bank import staging. */
function parseQuestionCsv(text: string): ImportQuestionItem[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
  const out: ImportQuestionItem[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]!.match(/("([^"]|"")*"|[^,]*)/g)?.filter((_, idx, arr) => idx < arr.length - 1 || _ !== '') ?? [];
    const cell = (name: string) => {
      const idx = header.indexOf(name);
      if (idx < 0) return '';
      return (cols[idx] ?? '').replace(/^"|"$/g, '').replace(/""/g, '"').trim();
    };
    const stem = cell('stem');
    if (!stem) continue;
    const type = (cell('type') || 'single-choice') as ImportQuestionItem['type'];
    const choices = ['a', 'b', 'c', 'd']
      .map((id) => ({ id, text: cell(`choice_${id}`) }))
      .filter((c) => c.text.length > 0);
    const correctChoiceIds = cell('correct')
      .split(/[;|]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    out.push({
      externalId: cell('externalid') || `csv-${i}`,
      type,
      language: (cell('language') === 'en' ? 'en' : 'vi'),
      domainTag: cell('domain') || '1.0',
      difficulty: (['beginner', 'intermediate', 'advanced'].includes(cell('difficulty'))
        ? cell('difficulty')
        : 'beginner') as ImportQuestionItem['difficulty'],
      stem,
      choices,
      correctChoiceIds,
      numericAnswer: cell('numericanswer') || undefined,
      explanation: cell('explanation'),
      tags: cell('tags') ? cell('tags').split(/[;|]/).map((s) => s.trim()).filter(Boolean) : [],
      references: [],
      rightsStatus: cell('rightsstatus') || 'instructor-imported',
      status: 'needs_review',
    });
  }
  return out;
}

export function QuestionBankView() {
  const locale = useUiPrefs((s) => s.locale);
  const [questions, setQuestions] = useState<ImportQuestionItem[]>(FULL_CCNA_QUESTION_BANK);
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState<'all' | 'vi' | 'en'>('all');
  const [domainFilter, setDomainFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState('all');
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const [onlyDue, setOnlyDue] = useState(false);
  const [reviews, setReviews] = useState<Record<string, SpacedReviewRecord>>({});
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());

  // Active question practice state
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [numericDraft, setNumericDraft] = useState('');
  const [matchAnswers, setMatchAnswers] = useState<Record<string, string>>({});
  const [orderDraft, setOrderDraft] = useState<string[]>([]);
  const [checked, setChecked] = useState<{ correct: boolean; message: string } | null>(null);

  // Import Wizard state
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [importReport, setImportReport] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    academyDb.spacedReviews
      .toArray()
      .then((rows) => {
        if (ignore) return;
        setReviews(Object.fromEntries(rows.map((r) => [r.questionId, r])));
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const now = Date.now();
    const needle = searchQuery.trim().toLowerCase();
    return questions.filter((q) => {
      if (languageFilter !== 'all' && q.language !== languageFilter) return false;
      if (domainFilter !== 'all' && q.domainTag !== domainFilter) return false;
      if (difficultyFilter !== 'all' && q.difficulty !== difficultyFilter) return false;
      const rev = reviews[q.externalId];
      if (onlyMistakes && (!rev || rev.lastCorrect)) return false;
      if (onlyDue && (!rev || rev.dueAt > now)) return false;
      if (needle) {
        const hay = `${q.externalId} ${q.stem} ${q.cliExhibit ?? ''} ${q.tags.join(' ')} ${q.objectiveTag ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [questions, searchQuery, languageFilter, domainFilter, difficultyFilter, onlyMistakes, onlyDue, reviews]);

  const safeIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const active = filtered[safeIndex];
  const jumpWindowSize = 20;
  const jumpWindowStart = Math.floor(safeIndex / jumpWindowSize) * jumpWindowSize;
  const jumpWindowEnd = Math.min(filtered.length, jumpWindowStart + jumpWindowSize);

  useEffect(() => {
    setSelectedIds([]);
    setNumericDraft('');
    setMatchAnswers({});
    setChecked(null);
    if (active?.type === 'order' && active.orderedItems) {
      // Deterministically shuffle order options for practice
      setOrderDraft([...active.orderedItems].reverse());
    } else {
      setOrderDraft([]);
    }
  }, [active?.externalId]);

  const buildQuestionContext = (): QuestionContextPayload | null => {
    if (!active) return null;
    let userSelectionSummary: string | undefined;
    if (active.type === 'subnetting') {
      userSelectionSummary = numericDraft.trim() || undefined;
    } else if (active.type === 'matching' && Object.keys(matchAnswers).length > 0) {
      userSelectionSummary = Object.entries(matchAnswers)
        .map(([k, v]) => `${k} -> ${v}`)
        .join('; ');
    } else if (active.type === 'order' && orderDraft.length > 0) {
      userSelectionSummary = orderDraft.join(' -> ');
    } else if (selectedIds.length > 0) {
      userSelectionSummary = selectedIds
        .map((id) => {
          const ch = active.choices.find((c) => c.id === id);
          return ch ? `${ch.id.toUpperCase()}. ${ch.text}` : id;
        })
        .join(' | ');
    }

    const correctAnswerSummary =
      active.type === 'subnetting'
        ? active.numericAnswer
        : active.type === 'matching' && active.matchingPairs
          ? active.matchingPairs.map((p) => `${p.left} -> ${p.right}`).join('; ')
          : active.type === 'order' && active.orderedItems
            ? active.orderedItems.join(' -> ')
            : active.correctChoiceIds
                .map((id) => {
                  const ch = active.choices.find((c) => c.id === id);
                  return ch ? `${ch.id.toUpperCase()}. ${ch.text}` : id.toUpperCase();
                })
                .join(' | ');

    return {
      source: 'question-bank',
      questionId: active.externalId,
      type: active.type,
      domainTag: active.domainTag,
      difficulty: active.difficulty,
      stem: active.stem,
      cliExhibit: active.cliExhibit,
      choices: active.choices,
      matchingPairs: active.matchingPairs,
      orderedItems: active.orderedItems,
      userSelectionSummary,
      isChecked: Boolean(checked),
      isCorrect: checked?.correct,
      correctAnswerSummary: checked ? correctAnswerSummary : undefined,
      officialExplanation: checked ? active.explanation : undefined,
    };
  };

  useEffect(() => {
    useAiGateway.getState().setActiveQuestion(buildQuestionContext());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.externalId, checked, selectedIds, numericDraft, matchAnswers, orderDraft]);

  const handleAskAiQuestion = (action: 'explain-question' | 'hint-question') => {
    const qCtx = buildQuestionContext();
    if (!qCtx) return;
    useAiGateway.getState().triggerContextAsk({ kind: 'question', question: qCtx }, action);
  };

  const handleCheck = async () => {
    if (!active) return;
    let isCorrect = false;
    if (active.type === 'subnetting') {
      isCorrect = numericDraft.trim().toLowerCase() === (active.numericAnswer ?? '').trim().toLowerCase();
    } else if (active.type === 'matching' && active.matchingPairs) {
      isCorrect = active.matchingPairs.every((p) => matchAnswers[p.left] === p.right);
    } else if (active.type === 'order' && active.orderedItems) {
      isCorrect = active.orderedItems.every((item, i) => orderDraft[i] === item);
    } else {
      const want = [...active.correctChoiceIds].sort().join(',');
      const got = [...selectedIds].sort().join(',');
      isCorrect = want === got && want.length > 0;
    }

    setChecked({
      correct: isCorrect,
      message: isCorrect
        ? locale === 'vi'
          ? 'Chính xác! Đã cập nhật lịch ôn Spaced Repetition.'
          : 'Correct! Spaced repetition schedule updated.'
        : locale === 'vi'
          ? 'Chưa chính xác. Câu hỏi được đưa vào hàng đợi ôn tập sớm.'
          : 'Incorrect. Scheduled for near-term spaced review.',
    });

    const updated = await recordSpacedReview(active.externalId, active.domainTag, isCorrect);
    if (updated) {
      setReviews((prev) => ({ ...prev, [active.externalId]: updated }));
    }
  };

  const handleStageImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rightsConfirmed) {
      setImportReport(
        locale === 'vi'
          ? 'Bắt buộc xác nhận nguồn gốc bản quyền hợp lệ (không upload exam dumps).'
          : 'You must confirm valid copyright provenance (no proprietary exam dumps).',
      );
      return;
    }

    const trimmed = importText.trim();
    if (!trimmed) return;

    let incoming: ImportQuestionItem[] = [];
    let sourceLabel = 'Manual Staging Import';
    let rightsStatus = 'instructor-verified';

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const raw = JSON.parse(trimmed);
        const parsed = QuestionImportPayloadSchema.safeParse(raw);
        if (!parsed.success) {
          setImportReport(`JSON schema error: ${parsed.error.issues[0]?.message ?? 'invalid payload'}`);
          return;
        }
        incoming = parsed.data.questions;
        sourceLabel = parsed.data.source;
        rightsStatus = parsed.data.rightsStatus;
      } catch (err) {
        setImportReport(`Malformed JSON: ${(err as Error).message}`);
        return;
      }
    } else {
      incoming = parseQuestionCsv(trimmed);
      if (incoming.length === 0) {
        setImportReport('CSV parsed 0 valid rows. Expected header: externalId,type,domain,difficulty,stem,choice_a,choice_b,choice_c,choice_d,correct,explanation');
        return;
      }
    }

    // Duplicate detection by externalId AND normalized stem fingerprint
    const existingIds = new Set(questions.map((q) => q.externalId));
    const existingStems = new Set(questions.map((q) => normalizeStemFingerprint(q.stem)));
    const accepted: ImportQuestionItem[] = [];
    let dupCount = 0;

    for (const item of incoming) {
      const fp = normalizeStemFingerprint(item.stem);
      if (existingIds.has(item.externalId) || existingStems.has(fp)) {
        dupCount++;
        continue;
      }
      existingIds.add(item.externalId);
      existingStems.add(fp);
      accepted.push({ ...item, status: 'needs_review' });
    }

    if (accepted.length > 0) {
      setQuestions((prev) => [...prev, ...accepted]);
    }

    // Also attempt backend staging if API is running & user authenticated
    let apiNote = '';
    if (accepted.length > 0 && apiClient.hasToken) {
      const apiRes = await apiClient.stageQuestionImport({
        schemaVersion: 1,
        source: sourceLabel,
        rightsStatus,
        rightsConfirmedByAdmin: true,
        questions: accepted,
      });
      if (apiRes.ok) {
        apiNote = ` · Synced to server staging job ${apiRes.data.importJobId}`;
      }
    }

    setImportReport(
      locale === 'vi'
        ? `Đã nạp ${accepted.length} câu hỏi vào trạng thái chờ duyệt (needs_review), bỏ qua ${dupCount} câu trùng lặp.${apiNote}`
        : `Staged ${accepted.length} question(s) as needs_review; skipped ${dupCount} duplicate(s).${apiNote}`,
    );
  };

  return (
    <div className="academy-page" data-testid="question-bank-view">
      <div className="page-header">
        <div>
          <h1>{locale === 'vi' ? 'Ngân hàng câu hỏi & Spaced Repetition' : 'Question Bank & Spaced Repetition'}</h1>
          <p className="muted">
            {locale === 'vi'
              ? 'Hỗ trợ Single/Multi-choice, Subnetting, CLI Output, Matching, Ordering và nhập dữ liệu JSON/CSV có kiểm duyệt bản quyền.'
              : 'Supports Single/Multi-choice, Subnetting, CLI Output, Matching, Ordering, and staged JSON/CSV import with duplicate checks.'}
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setShowImport(!showImport)}>
          {showImport
            ? locale === 'vi'
              ? 'Đóng trình nhập câu hỏi'
              : 'Close Import Wizard'
            : locale === 'vi'
              ? 'Nhập JSON / CSV (Staging)'
              : 'Import JSON / CSV'}
        </button>
      </div>

      {/* Staged Import Wizard */}
      {showImport && (
        <form className="panel-card import-card" onSubmit={(e) => void handleStageImport(e)}>
          <h2>{locale === 'vi' ? 'Nhập ngân hàng câu hỏi (JSON hoặc CSV — Chế độ Staging)' : 'Question Import Wizard (JSON / CSV Staging)'}</h2>
          <p className="small muted">
            {locale === 'vi'
              ? 'Tương thích trực tiếp với schema `examples/questions.example.json`. Phát hiện trùng lặp theo externalId và nội dung câu hỏi; không tự động publish.'
              : 'Compatible with `examples/questions.example.json`. Detects duplicates by externalId & stem fingerprint; stages items as needs_review.'}
          </p>
          <label htmlFor="q-import-text" className="sr-only">
            JSON or CSV payload
          </label>
          <textarea
            id="q-import-text"
            rows={7}
            spellCheck={false}
            placeholder='{"schemaVersion":1,"source":"Original Lab Set","rightsStatus":"original-academy","questions":[...]}'
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <label className="policy-toggle">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => setRightsConfirmed(e.target.checked)}
            />
            <span>
              {locale === 'vi'
                ? 'Tôi xác nhận nội dung này là câu hỏi tự biên soạn hoặc có giấy phép hợp lệ (không phải exam dumps bảo mật).'
                : 'I confirm this content is original or properly licensed (no NDA/proprietary exam dumps).'}
            </span>
          </label>
          <div className="insp-btn-row">
            <button type="submit" className="btn-primary btn-sm">
              {locale === 'vi' ? 'Kiểm tra & Nạp vào Staging' : 'Validate & Stage Import'}
            </button>
          </div>
          {importReport && (
            <div className="dc-alert dc-alert-info" role="status">
              {importReport}
            </div>
          )}
        </form>
      )}

      {/* Filter Bar */}
      <div className="filter-bar">
        <label className="qbank-search-field">
          <span className="sr-only">{locale === 'vi' ? 'Tìm kiếm câu hỏi' : 'Search questions'}</span>
          <input
            type="search"
            data-testid="qbank-search-input"
            placeholder={locale === 'vi' ? 'Tìm OSPF, VLAN, STP, NAT, ACL, /26…' : 'Search OSPF, VLAN, STP, NAT, ACL, /26…'}
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setActiveIndex(0); }}
          />
        </label>
        <label>
          {locale === 'vi' ? 'Bộ câu hỏi' : 'Language'}
          <select value={languageFilter} onChange={(e) => { setLanguageFilter(e.target.value as 'all' | 'vi' | 'en'); setActiveIndex(0); }}>
            <option value="all">{locale === 'vi' ? `Tất cả (${questions.length})` : `All (${questions.length})`}</option>
            <option value="vi">{locale === 'vi' ? 'Tiếng Việt (Gốc)' : 'Vietnamese (Original)'}</option>
            <option value="en">{locale === 'vi' ? 'English (208 câu MIT)' : 'English (208 MIT)'}</option>
          </select>
        </label>
        <label>
          Domain
          <select value={domainFilter} onChange={(e) => { setDomainFilter(e.target.value); setActiveIndex(0); }}>
            <option value="all">{locale === 'vi' ? 'Tất cả' : 'All'}</option>
            <option value="1.0">1.0 Infrastructure</option>
            <option value="2.0">2.0 Switching & VLANs</option>
            <option value="3.0">3.0 IP Routing</option>
            <option value="4.0">4.0 Security & Services</option>
            <option value="5.0">5.0 Operations & Automation</option>
          </select>
        </label>
        <label>
          {locale === 'vi' ? 'Độ khó' : 'Difficulty'}
          <select value={difficultyFilter} onChange={(e) => { setDifficultyFilter(e.target.value); setActiveIndex(0); }}>
            <option value="all">{locale === 'vi' ? 'Tất cả' : 'All'}</option>
            <option value="beginner">Beginner</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </label>
        <label className="toolbar-check">
          <input type="checkbox" checked={onlyMistakes} onChange={(e) => { setOnlyMistakes(e.target.checked); setActiveIndex(0); }} />
          {locale === 'vi' ? 'Chỉ câu từng làm sai' : 'Mistakes only'}
        </label>
        <label className="toolbar-check">
          <input type="checkbox" checked={onlyDue} onChange={(e) => { setOnlyDue(e.target.checked); setActiveIndex(0); }} />
          {locale === 'vi' ? 'Đến hạn ôn tập' : 'Due for review'}
        </label>
        <span className="muted small num">
          {filtered.length} {locale === 'vi' ? 'câu hỏi' : 'questions'}
        </span>
      </div>

      {!active ? (
        <div className="panel-card">
          <p className="muted">
            {locale === 'vi'
              ? 'Không có câu hỏi nào khớp bộ lọc hiện tại. Hãy bỏ chọn bộ lọc để tiếp tục luyện tập.'
              : 'No questions match the current filters. Clear filters to continue.'}
          </p>
        </div>
      ) : (
        <article className="panel-card qbank-card">
          <div className="lesson-meta-bar">
            <div className="insp-btn-row">
              <span className="tag">{active.type}</span>
              <span className="tag">Domain {active.domainTag}</span>
              <span className="tag">{active.difficulty}</span>
              <span className="tag">{active.status}</span>
            </div>
            <div className="insp-btn-row">
              <button
                type="button"
                className="btn-ai-context"
                data-testid="qbank-ai-explain-btn"
                aria-label={locale === 'vi' ? 'Giải thích câu hỏi này bằng AI' : 'Explain this question with AI'}
                onClick={() => handleAskAiQuestion('explain-question')}
              >
                <span aria-hidden="true">✨</span>
                {locale === 'vi' ? 'Giải thích AI' : 'AI Explain'}
              </button>
              <button
                type="button"
                className="btn-sm"
                aria-pressed={bookmarks.has(active.externalId)}
                onClick={() =>
                  setBookmarks((prev) => {
                    const next = new Set(prev);
                    if (next.has(active.externalId)) next.delete(active.externalId);
                    else next.add(active.externalId);
                    return next;
                  })
                }
              >
                {bookmarks.has(active.externalId) ? '★ Saved' : '☆ Bookmark'}
              </button>
            </div>
          </div>

          <h2 className="qbank-stem">{active.stem}</h2>

          {active.cliExhibit && (
            <pre className="cli-code-block" translate="no">
              <code>{active.cliExhibit}</code>
            </pre>
          )}

          {/* Type-specific interactive answer input */}
          {active.type === 'subnetting' ? (
            <div className="qbank-input-block">
              <label htmlFor="subnet-answer">
                {locale === 'vi' ? 'Nhập đáp án số / địa chỉ subnet:' : 'Enter numeric / subnet answer:'}
              </label>
              <input
                id="subnet-answer"
                type="text"
                inputMode="numeric"
                spellCheck={false}
                value={numericDraft}
                onChange={(e) => setNumericDraft(e.target.value)}
                placeholder="e.g. 62"
              />
            </div>
          ) : active.type === 'matching' && active.matchingPairs ? (
            <div className="matching-grid">
              {active.matchingPairs.map((pair) => (
                <label key={pair.left} className="matching-row">
                  <strong>{pair.left}</strong>
                  <select
                    value={matchAnswers[pair.left] ?? ''}
                    onChange={(e) =>
                      setMatchAnswers((prev) => ({ ...prev, [pair.left]: e.target.value }))
                    }
                  >
                    <option value="">{locale === 'vi' ? '-- Chọn mô tả đúng --' : '-- Select match --'}</option>
                    {active.matchingPairs!.map((opt) => (
                      <option key={opt.right} value={opt.right}>
                        {opt.right}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          ) : active.type === 'order' ? (
            <ol className="order-list">
              {orderDraft.map((item, idx) => (
                <li key={item} className="order-row">
                  <code>{item}</code>
                  <div className="insp-btn-row">
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={idx === 0}
                      aria-label={`Move ${item} up`}
                      onClick={() =>
                        setOrderDraft((prev) => {
                          const copy = [...prev];
                          [copy[idx - 1], copy[idx]] = [copy[idx]!, copy[idx - 1]!];
                          return copy;
                        })
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={idx === orderDraft.length - 1}
                      aria-label={`Move ${item} down`}
                      onClick={() =>
                        setOrderDraft((prev) => {
                          const copy = [...prev];
                          [copy[idx], copy[idx + 1]] = [copy[idx + 1]!, copy[idx]!];
                          return copy;
                        })
                      }
                    >
                      ↓
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="quiz-options">
              {active.choices.map((c) => {
                const isMulti = active.type === 'multi-choice';
                const on = selectedIds.includes(c.id);
                return (
                  <label key={c.id} className={`quiz-opt-row${on ? ' selected' : ''}`}>
                    <input
                      type={isMulti ? 'checkbox' : 'radio'}
                      name={`qbank-${active.externalId}`}
                      checked={on}
                      onChange={() => {
                        setChecked(null);
                        if (isMulti) {
                          setSelectedIds((prev) =>
                            prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                          );
                        } else {
                          setSelectedIds([c.id]);
                        }
                      }}
                    />
                    <span>
                      <strong>{c.id.toUpperCase()}.</strong> {c.text}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          <div className="qbank-actions">
            <button type="button" className="btn-primary" onClick={() => void handleCheck()}>
              {locale === 'vi' ? 'Kiểm tra đáp án (Practice)' : 'Check Answer (Practice)'}
            </button>
            <div className="insp-btn-row">
              <button
                type="button"
                disabled={activeIndex <= 0}
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              >
                ← {locale === 'vi' ? 'Câu trước' : 'Previous'}
              </button>
              <span className="small muted num">
                {activeIndex + 1} / {filtered.length}
              </span>
              <button
                type="button"
                disabled={activeIndex >= filtered.length - 1}
                onClick={() => setActiveIndex((i) => Math.min(filtered.length - 1, i + 1))}
              >
                {locale === 'vi' ? 'Câu sau' : 'Next'} →
              </button>
            </div>
          </div>

          {checked && (
            <div className={`quiz-feedback ${checked.correct ? 'pass' : 'fail'}`} role="status">
              <strong>{checked.message}</strong>
              <p>{active.explanation}</p>
              {active.references.some((ref) => findLab(ref)) && (
                <div className="insp-btn-row" style={{ marginTop: 6 }}>
                  <span className="small muted">{locale === 'vi' ? 'Thực hành trên Lab:' : 'Practice Lab:'}</span>
                  {active.references
                    .map((id) => findLab(id))
                    .filter((l): l is NonNullable<typeof l> => Boolean(l))
                    .map((lab) => (
                      <a key={lab.id} href={`#/labs/${lab.id}`} className="tag">
                        {lab.title} →
                      </a>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Quick-Jump Navigator across all 244+ questions */}
          {filtered.length > 1 && (
            <nav className="qbank-jump-nav" aria-label={locale === 'vi' ? 'Chuyển nhanh câu hỏi' : 'Quick jump questions'}>
              <button
                type="button"
                className="btn-xs"
                disabled={jumpWindowStart === 0}
                onClick={() => setActiveIndex(Math.max(0, jumpWindowStart - jumpWindowSize))}
              >
                «
              </button>
              <div className="qbank-jump-grid">
                {filtered.slice(jumpWindowStart, jumpWindowEnd).map((item, offset) => {
                  const idx = jumpWindowStart + offset;
                  const rev = reviews[item.externalId];
                  const stateCls = rev ? (rev.lastCorrect ? 'rev-ok' : 'rev-bad') : '';
                  return (
                    <button
                      key={item.externalId}
                      type="button"
                      className={`btn-xs qbank-jump-btn ${idx === safeIndex ? 'active' : ''} ${stateCls}`}
                      aria-current={idx === safeIndex ? 'step' : undefined}
                      onClick={() => setActiveIndex(idx)}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn-xs"
                disabled={jumpWindowEnd >= filtered.length}
                onClick={() => setActiveIndex(Math.min(filtered.length - 1, jumpWindowEnd))}
              >
                »
              </button>
            </nav>
          )}
        </article>
      )}
    </div>
  );
}
