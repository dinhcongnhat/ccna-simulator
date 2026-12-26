import { useLabSteps } from './LabDesk';
import { Folders } from './Documents';
import { useEffect, useMemo, useState } from 'react';
import { findLab } from '@ccna-sim/engine';
import {
  type ImportQuestionItem,
  type QuestionTopologyDiagram as TopologySpec,
} from '@ccna-sim/contracts';
import type { QuestionContextPayload } from '@ccna-sim/ai-gateway';
import { academyDb, recordSpacedReview, type SpacedReviewRecord } from '../../storage/academyDb';
import { track } from '../../state/learning';
import { useUiPrefs } from '../../i18n/locale';
import { useAiGateway } from '../../state/aiGateway';
import { FULL_CCNA_QUESTION_BANK, PDF_CCNA_246_QUESTIONS } from './curriculumData';
import { QuestionTopologyDiagram } from './QuestionTopologyDiagram';
import { AiMarkdownBody } from './AiMarkdownBody';
import { localizeQuestion } from './questionI18n';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { FilterMenu, Popover } from '../../components/FilterMenu';
import { DOMAIN_ICON } from '../../components/domainNames';
import { Glyph } from '../../components/Glyph';
import { getLabVi } from './ccnaLabsVi';

function summarizeTopologyForAi(topo?: TopologySpec): string | undefined {
  if (!topo) return undefined;
  const nodesStr = topo.nodes
    .map((n) => `${n.label} (${n.kind}${n.subtitle ? `, ${n.subtitle}` : ''})`)
    .join('; ');
  const linksStr = topo.links
    .map((l) => `${l.from}${l.fromLabel ? `:${l.fromLabel}` : ''} <--[${l.label ?? l.style}]--> ${l.to}${l.toLabel ? `:${l.toLabel}` : ''}`)
    .join('; ');
  return [topo.title ? `Title: ${topo.title}` : '', `Nodes: ${nodesStr}`, `Links: ${linksStr}`, topo.note ? `Note: ${topo.note}` : '']
    .filter(Boolean)
    .join('\n');
}

function shuffleWithSeed<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = (seed >>> 0) || 1;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

type SourceFilter = 'all' | 'pdf-246' | 'topology-only' | 'academy' | 'blueprint';

const LEVELS = {
  vi: { beginner: 'Cơ bản', intermediate: 'Trung bình', advanced: 'Nâng cao' },
  en: { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' },
};
const KINDS: Record<'vi' | 'en', Record<ImportQuestionItem['type'], string>> = {
  vi: {
    'single-choice': 'Một đáp án', 'multi-choice': 'Nhiều đáp án', matching: 'Ghép nối', 'drag-drop': 'Ghép nối',
    order: 'Sắp thứ tự', subnetting: 'Chia subnet', 'cli-output': 'Đọc đầu ra CLI', 'topology-based': 'Theo sơ đồ',
  },
  en: {
    'single-choice': 'Single answer', 'multi-choice': 'Multiple answers', matching: 'Matching', 'drag-drop': 'Matching',
    order: 'Ordering', subnetting: 'Subnetting', 'cli-output': 'CLI output', 'topology-based': 'Topology',
  },
};
const DOMAINS = {
  vi: ['1.0 Hạ tầng', '2.0 Chuyển mạch và VLAN', '3.0 Định tuyến IP', '4.0 Dịch vụ và bảo mật', '5.0 Vận hành và tự động hóa'],
  en: ['1.0 Infrastructure', '2.0 Switching and VLANs', '3.0 IP Routing', '4.0 Security and Services', '5.0 Operations and Automation'],
};

export function QuestionBankView() {
  const [source, enter] = useState<SourceFilter>();
  return source ? <Bank source={source} close={() => enter(undefined)}/> : <Folders enter={enter}/>;
}

function Bank({ source, close }: { source: SourceFilter; close: () => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const questions = FULL_CCNA_QUESTION_BANK;
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(source);
  const [domainFilter, setDomainFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState('all');
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const [onlyDue, setOnlyDue] = useState(false);
  const [reviews, setReviews] = useState<Record<string, SpacedReviewRecord>>({});
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());

  // Custom Practice Session Engine (30 / 50 / 100 / All / User-typed count!)
  const [sessionLimit, setSessionLimit] = useState<number | null>(null); // null = all matching
  const [customCountInput, setCustomCountInput] = useState('30');
  const [shuffleSession, setShuffleSession] = useState(false);
  const [sessionSeed, setSessionSeed] = useState(1);
  const [sessionResults, setSessionResults] = useState<Record<string, boolean>>({});
  const [showSessionSummary, setShowSessionSummary] = useState(false);
  const [jumping, setJumping] = useState(false);

  // Active question practice state
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [numericDraft, setNumericDraft] = useState('');
  const [matchAnswers, setMatchAnswers] = useState<Record<string, string>>({});
  const [orderDraft, setOrderDraft] = useState<string[]>([]);
  const [checked, setChecked] = useState<{ correct: boolean; revealed?: boolean } | null>(null);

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

  const poolFiltered = useMemo(() => {
    const now = Date.now();
    const needle = searchQuery.trim().toLowerCase();
    return questions.filter((q) => {
      if (sourceFilter === 'pdf-246' && !q.externalId.startsWith('pdf-ccna-')) return false;
      if (sourceFilter === 'topology-only' && !q.topology) return false;
      if (sourceFilter === 'academy' && !/^(original|vi-ccna)-/.test(q.externalId)) return false;
      if (sourceFilter === 'blueprint' && !q.externalId.startsWith('ccna-')) return false;
      if (domainFilter !== 'all' && q.domainTag !== domainFilter) return false;
      if (difficultyFilter !== 'all' && q.difficulty !== difficultyFilter) return false;
      const rev = reviews[q.externalId];
      if (onlyMistakes && (!rev || rev.lastCorrect)) return false;
      if (onlyDue && (!rev || rev.dueAt > now)) return false;
      if (needle) {
        const hay =
          `${q.externalId} ${localizeQuestion(q, 'vi').stem} ${localizeQuestion(q, 'en').stem} ${q.cliExhibit ?? ''} ${q.tags.join(' ')} ${q.objectiveTag ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [questions, searchQuery, sourceFilter, domainFilter, difficultyFilter, onlyMistakes, onlyDue, reviews]);

  // Apply custom session count (30 / 50 / 100 / custom number) + optional deterministic shuffle
  const filtered = useMemo(() => {
    const ordered = shuffleSession ? shuffleWithSeed(poolFiltered, sessionSeed) : poolFiltered;
    if (sessionLimit === null || sessionLimit >= ordered.length) return ordered;
    return ordered.slice(0, Math.max(1, sessionLimit));
  }, [poolFiltered, sessionLimit, shuffleSession, sessionSeed]);

  const safeIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const active = filtered[safeIndex];
  const labs = useLabSteps(filtered.length,safeIndex,setActiveIndex);
  /** What is read on screen. Answers are kept and marked with the original strings, so a change of language keeps them. */
  const shown = useMemo(() => active && localizeQuestion(active, locale), [active, locale]);
  const jumpWindowSize = 20;
  const jumpWindowStart = Math.floor(safeIndex / jumpWindowSize) * jumpWindowSize;
  const jumpWindowEnd = Math.min(filtered.length, jumpWindowStart + jumpWindowSize);

  // Deduplicated & shuffled right-side dropdown options for matching/drag-drop questions
  const uniqueMatchingOptions = useMemo(() => {
    if (!active?.matchingPairs) return [];
    const unique = [...new Set(active.matchingPairs.map((p) => p.right))];
    return shuffleWithSeed(unique, active.externalId.split('').reduce((a, c) => a + c.charCodeAt(0), 17));
  }, [active?.externalId, active?.matchingPairs]);

  useEffect(() => {
    setSelectedIds([]);
    setNumericDraft('');
    setMatchAnswers({});
    setChecked(null);
    if (active?.type === 'order' && active.orderedItems) {
      setOrderDraft([...active.orderedItems].reverse());
    } else {
      setOrderDraft([]);
    }
  }, [active?.externalId]);

  const startPracticeSession = (count: number | null, shouldShuffle = shuffleSession) => {
    labs.reset();
    setSessionLimit(count);
    setShuffleSession(shouldShuffle);
    setSessionSeed((s) => s + 1);
    setSessionResults({});
    setShowSessionSummary(false);
    setActiveIndex(0);
    setChecked(null);
  };

  const handleApplyCustomCount = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(customCountInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const clamped = Math.min(parsed, Math.max(1, poolFiltered.length));
    setCustomCountInput(String(clamped));
    startPracticeSession(clamped, true);
  };

  const buildQuestionContext = (): QuestionContextPayload | null => {
    if (!active || !shown) return null;
    let userSelectionSummary: string | undefined;
    if (active.type === 'subnetting') {
      userSelectionSummary = numericDraft.trim() || undefined;
    } else if (active.type === 'matching' && Object.keys(matchAnswers).length > 0) {
      userSelectionSummary = Object.entries(matchAnswers)
        .map(([k, v]) => `${shown.text(k)} -> ${shown.text(v)}`)
        .join('; ');
    } else if (active.type === 'order' && orderDraft.length > 0) {
      userSelectionSummary = orderDraft.map(shown.text).join(' -> ');
    } else if (selectedIds.length > 0) {
      userSelectionSummary = selectedIds
        .map((id) => {
          const ch = shown.choices.find((c) => c.id === id);
          return ch ? `${ch.id.toUpperCase()}. ${ch.text}` : id;
        })
        .join(' | ');
    }

    const correctAnswerSummary =
      active.type === 'subnetting'
        ? active.numericAnswer
        : active.type === 'matching' && active.matchingPairs
          ? active.matchingPairs.map((p) => `${shown.text(p.left)} -> ${shown.text(p.right)}`).join('; ')
          : active.type === 'order' && active.orderedItems
            ? active.orderedItems.map(shown.text).join(' -> ')
            : active.correctChoiceIds
                .map((id) => {
                  const ch = shown.choices.find((c) => c.id === id);
                  return ch ? `${ch.id.toUpperCase()}. ${ch.text}` : id.toUpperCase();
                })
                .join(' | ');

    return {
      source: 'question-bank',
      questionId: active.externalId,
      type: active.type,
      domainTag: active.domainTag,
      difficulty: active.difficulty,
      stem: shown.stem,
      cliExhibit: active.cliExhibit,
      topologySummary: summarizeTopologyForAi(shown.topology),
      choices: shown.choices,
      matchingPairs: active.matchingPairs?.map((p) => ({ left: shown.text(p.left), right: shown.text(p.right) })),
      orderedItems: active.orderedItems?.map(shown.text),
      userSelectionSummary,
      isChecked: Boolean(checked),
      isCorrect: checked?.correct,
      correctAnswerSummary: checked ? correctAnswerSummary : undefined,
      officialExplanation: checked ? shown.explanation : undefined,
    };
  };

  useEffect(() => {
    useAiGateway.getState().setActiveQuestion(buildQuestionContext());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.externalId, locale, checked, selectedIds, numericDraft, matchAnswers, orderDraft]);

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

    track('question', active.externalId, isCorrect);
    setChecked({ correct: isCorrect });
    setSessionResults((prev) => ({ ...prev, [active.externalId]: isCorrect }));
    const updated = await recordSpacedReview(active.externalId, active.domainTag, isCorrect);
    if (updated) {
      setReviews((prev) => ({ ...prev, [active.externalId]: updated }));
    }
  };

  const handleRevealStudyAnswer = () => {
    if (!active) return;
    setChecked({ correct: true, revealed: true });
  };

  const verdict = !checked
    ? ''
    : checked.revealed
      ? locale === 'vi' ? 'Đáp án và giải thích:' : 'Answer and explanation:'
      : checked.correct
        ? locale === 'vi' ? 'Chính xác! Đã cập nhật lịch ôn tập.' : 'Correct! Your review schedule is updated.'
        : locale === 'vi'
          ? 'Chưa chính xác. Xem đáp án đúng được tô màu và phần giải thích bên dưới.'
          : 'Not quite. See the highlighted answer and the explanation below.';
  const levels = locale === 'vi' ? LEVELS.vi : LEVELS.en;
  const kinds = locale === 'vi' ? KINDS.vi : KINDS.en;
  const domains = locale === 'vi' ? DOMAINS.vi : DOMAINS.en;

  const sessionAnsweredCount = Object.keys(sessionResults).length;
  const sessionCorrectCount = Object.values(sessionResults).filter(Boolean).length;
  const sessionWrongIds = Object.entries(sessionResults)
    .filter(([, ok]) => !ok)
    .map(([id]) => id);
  const vi = locale === 'vi';
  const filterCount = [sourceFilter !== 'pdf-246', domainFilter !== 'all', difficultyFilter !== 'all', onlyMistakes, onlyDue, Boolean(searchQuery.trim())].filter(Boolean).length;
  const topoCount = useMemo(() => questions.filter((q) => Boolean(q.topology)).length, [questions]);

  return (
    <div className="academy-page bank-running" data-testid="question-bank-view">
      <div className="library-head">
        <button onClick={close}>{vi ? '← Kho đề' : '← Folders'}</button>
        <strong className="session-title">{vi ? 'Luyện tập' : 'Practice'} · {safeIndex + (filtered.length ? 1 : 0)} / {filtered.length}</strong>
      <div className="library-bar qbank-bar">
        <LanguageSwitch compact />
        <progress className="sr-only" value={sessionAnsweredCount} max={Math.max(1, filtered.length)} aria-label={vi ? 'Tiến độ' : 'Progress'} />
        <span className="qbank-score" data-testid="qbank-session-counter">
          <b className="ok-text">✓ {sessionCorrectCount}</b> <b className="bad-text">✗ {sessionAnsweredCount - sessionCorrectCount}</b> / {filtered.length}
        </span>
        <FilterMenu
          count={filterCount}
          onClear={() => {
            setSearchQuery('');
            setSourceFilter('pdf-246');
            setDomainFilter('all');
            setDifficultyFilter('all');
            setOnlyMistakes(false);
            setOnlyDue(false);
            setActiveIndex(0);
          }}
        >
        <label className="qbank-search-field">
          <span className="sr-only">{locale === 'vi' ? 'Tìm kiếm câu hỏi' : 'Search questions'}</span>
          <input
            type="search"
            data-testid="qbank-search-input"
            placeholder={locale === 'vi' ? 'Tìm OSPF, VLAN, NAT…' : 'Search OSPF, VLAN, NAT…'}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setActiveIndex(0);
            }}
          />
        </label>
        <label>
          {locale === 'vi' ? 'Bộ câu hỏi' : 'Bank'}
          <select
            data-testid="qbank-source-select"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as SourceFilter);
              setActiveIndex(0);
              setSessionLimit(null);
            }}
          >
            <option value="pdf-246">
              {locale === 'vi'
                ? `Bộ đề PDF luyện tập (${PDF_CCNA_246_QUESTIONS.length} câu)`
                : `Uploaded CCNA PDF (${PDF_CCNA_246_QUESTIONS.length})`}
            </option>
            <option value="all">
              {locale === 'vi' ? `Toàn bộ ngân hàng (${questions.length} câu)` : `All Questions (${questions.length})`}
            </option>
            <option value="topology-only">
              {locale === 'vi' ? `Chỉ câu có sơ đồ Topology (${topoCount} câu)` : `Topology Diagrams Only (${topoCount})`}
            </option>
            <option value="academy">{locale === 'vi' ? 'Câu hỏi OneNetLab' : 'OneNetLab questions'}</option>
            <option value="blueprint">{locale === 'vi' ? 'Theo CCNA blueprint v2.0' : 'CCNA blueprint v2.0'}</option>
          </select>
        </label>
        <label>
          {locale === 'vi' ? 'Chủ đề' : 'Domain'}
          <select value={domainFilter} onChange={(e) => { setDomainFilter(e.target.value); setActiveIndex(0); }}>
            <option value="all">{locale === 'vi' ? 'Tất cả' : 'All'}</option>
            {domains.map((name) => (
              <option key={name} value={name.slice(0, 3)}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {locale === 'vi' ? 'Độ khó' : 'Difficulty'}
          <select value={difficultyFilter} onChange={(e) => { setDifficultyFilter(e.target.value); setActiveIndex(0); }}>
            <option value="all">{locale === 'vi' ? 'Tất cả' : 'All'}</option>
            {Object.entries(levels).map(([level, name]) => (
              <option key={level} value={level}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="toolbar-check">
          <input type="checkbox" checked={onlyMistakes} onChange={(e) => { setOnlyMistakes(e.target.checked); setActiveIndex(0); }} />
          {locale === 'vi' ? 'Chỉ câu làm sai' : 'Mistakes only'}
        </label>
        <label className="toolbar-check">
          <input type="checkbox" checked={onlyDue} onChange={(e) => { setOnlyDue(e.target.checked); setActiveIndex(0); }} />
          {locale === 'vi' ? 'Đến hạn ôn tập' : 'Due for review'}
        </label>
        </FilterMenu>
        <Popover label={vi ? 'Phiên luyện' : 'Session'} icon="list" testId="session-btn">
          <div className="session-sizes" role="group" aria-label={vi ? 'Số câu' : 'Session size'} data-testid="qbank-session-bar">
            {[null, 30, 50, 100].map((n) => (
              <button
                key={n ?? 'all'}
                type="button"
                className={sessionLimit === n ? 'active' : ''}
                aria-pressed={sessionLimit === n}
                data-testid={`session-size-${n ?? 'all'}`}
                disabled={poolFiltered.length === 0}
                onClick={() => startPracticeSession(n && Math.min(n, poolFiltered.length), n !== null)}
              >
                {n ?? (vi ? 'Tất cả' : 'All')}
              </button>
            ))}
          </div>
          <form className="qbank-custom-count" onSubmit={handleApplyCustomCount}>
            <label htmlFor="custom-q-count">{vi ? 'Số câu khác' : 'Another number'}</label>
            <input id="custom-q-count" data-testid="session-custom-input" type="number" min={1} max={Math.max(1, poolFiltered.length)} value={customCountInput} onChange={(e) => setCustomCountInput(e.target.value)} />
            <button type="submit" className="btn-sm" data-testid="session-custom-start">
              {vi ? 'Bắt đầu' : 'Start'}
            </button>
          </form>
          <label className="toolbar-check">
            <input type="checkbox" checked={shuffleSession} onChange={(e) => startPracticeSession(sessionLimit, e.target.checked)} />
            {vi ? 'Trộn ngẫu nhiên' : 'Shuffle'}
          </label>
          {sessionAnsweredCount > 0 && (
            <button type="button" data-testid="qbank-finish-session" onClick={() => setShowSessionSummary(!showSessionSummary)}>
              {showSessionSummary ? (vi ? 'Ẩn tổng kết' : 'Hide summary') : vi ? 'Tổng kết phiên' : 'Session summary'}
            </button>
          )}
        </Popover>
      </div>
      </div>

      {/* Optional Practice Session Summary Card */}
      {showSessionSummary && (
        <section className="panel-card" style={{ marginBottom: 14 }} role="status" data-testid="qbank-session-summary">
          <div className="panel-head-row">
            <div>
              <h2>
                {locale === 'vi' ? 'Tổng kết phiên luyện tập' : 'Practice Session Summary'}:{' '}
                {sessionCorrectCount}/{sessionAnsweredCount} (
                {sessionAnsweredCount > 0 ? Math.round((sessionCorrectCount / sessionAnsweredCount) * 100) : 0}%)
              </h2>
              <p className="small muted">
                {locale === 'vi'
                  ? `Đã hoàn thành ${sessionAnsweredCount} trên tổng số ${filtered.length} câu trong phiên hiện tại.`
                  : `Completed ${sessionAnsweredCount} of ${filtered.length} questions in this session.`}
              </p>
            </div>
            <div className="insp-btn-row">
              {sessionWrongIds.length > 0 && (
                <button
                  type="button"
                  className="btn-sm btn-warning"
                  onClick={() => {
                    setOnlyMistakes(true);
                    startPracticeSession(null, false);
                  }}
                >
                  {locale === 'vi' ? `Ôn lại ${sessionWrongIds.length} câu sai` : `Retry ${sessionWrongIds.length} missed`}
                </button>
              )}
              <button
                type="button"
                className="btn-sm btn-primary"
                onClick={() => startPracticeSession(sessionLimit, true)}
              >
                {locale === 'vi' ? '↻ Tạo bộ đề mới' : '↻ New Shuffled Set'}
              </button>
            </div>
          </div>
        </section>
      )}

      {labs.toolbar}
      {labs.desk ? labs.desk : !active || !shown ? (
        <div className="panel-card">
          <p className="muted">
            {locale === 'vi'
              ? 'Không có câu hỏi nào khớp bộ lọc hiện tại. Hãy bỏ chọn bộ lọc để tiếp tục luyện tập.'
              : 'No questions match the current filters. Clear filters to continue.'}
          </p>
        </div>
      ) : (
        <article className="qbank-card">
          <div className="qbank-meta">
            <Glyph name={DOMAIN_ICON[active.domainTag as keyof typeof DOMAIN_ICON] ?? 'browser'} size={19} />
            <span>
              {[active.domainTag, levels[active.difficulty], active.type === 'multi-choice' && active.correctChoiceIds.length > 1 ? (vi ? `Chọn ${active.correctChoiceIds.length} đáp án` : `Choose ${active.correctChoiceIds.length}`) : kinds[active.type]].join(' · ')}
            </span>
            <button type="button" className="btn-icon" data-testid="qbank-ai-explain-btn" aria-label={vi ? 'Giải thích câu hỏi này bằng AI' : 'Explain this question with AI'} title={vi ? 'Giải thích bằng AI' : 'Explain with AI'} onClick={() => handleAskAiQuestion('explain-question')}>
              <img src="./nori.svg" width="24" height="24" alt="" />
            </button>
            <button
              type="button"
              className="btn-icon"
              aria-pressed={bookmarks.has(active.externalId)}
              aria-label={vi ? 'Lưu câu hỏi' : 'Bookmark'}
              title={vi ? 'Lưu câu hỏi' : 'Bookmark'}
              onClick={() =>
                setBookmarks((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(active.externalId)) next.add(active.externalId);
                  return next;
                })
              }
            >
              <Glyph name="star" size={17} />
            </button>
          </div>

          <div className={`qbank-body${shown.topology || active.cliExhibit ? ' beside' : ''}`}>
          <div className="qbank-ask">
          <h2 className="qbank-stem" lang={shown.onlyIn ?? locale}>{shown.stem}</h2>
          {shown.onlyIn && (
            <p className="small muted">
              {locale === 'vi' ? 'Câu hỏi được nhập này chỉ có tiếng Anh.' : 'This imported question exists in Vietnamese only.'}
            </p>
          )}

          {/* Recreated Clean Vector Topology Diagram */}
          {shown.topology && <QuestionTopologyDiagram topology={shown.topology} />}

          {/* Verbatim CLI / Routing Table / JSON Exhibit */}
          {active.cliExhibit && (
            <pre className="cli-code-block" translate="no">
              <code>{active.cliExhibit}</code>
            </pre>
          )}

          </div>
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
              {active.matchingPairs.map((pair) => {
                const chosen = matchAnswers[pair.left] ?? '';
                const isRight = checked ? chosen === pair.right : undefined;
                return (
                  <label key={pair.left} className="matching-row">
                    <strong>{shown.text(pair.left)}</strong>
                    <select
                      value={chosen}
                      onChange={(e) => {
                        setChecked(null);
                        setMatchAnswers((prev) => ({ ...prev, [pair.left]: e.target.value }));
                      }}
                    >
                      <option value="">{locale === 'vi' ? '-- Chọn ghép nối đúng --' : '-- Select match --'}</option>
                      {uniqueMatchingOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {shown.text(opt)}
                        </option>
                      ))}
                    </select>
                    {checked && (
                      <span className={`small ${isRight ? 'ok-text' : 'bad-text'}`}>
                        {isRight ? (locale === 'vi' ? '✓ Đúng' : '✓ Correct') : `→ ${locale === 'vi' ? 'Đáp án' : 'Answer'}: ${shown.text(pair.right)}`}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          ) : active.type === 'order' ? (
            <ol className="order-list">
              {orderDraft.map((item, idx) => (
                <li key={item} className="order-row">
                  <code>{shown.text(item)}</code>
                  <div className="insp-btn-row">
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={idx === 0}
                      aria-label={locale === 'vi' ? `Chuyển ${shown.text(item)} lên` : `Move ${shown.text(item)} up`}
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
                      aria-label={locale === 'vi' ? `Chuyển ${shown.text(item)} xuống` : `Move ${shown.text(item)} down`}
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
              {shown.choices.map((c) => {
                const isMulti = active.type === 'multi-choice';
                const on = selectedIds.includes(c.id);
                const isCorrectOpt = active.correctChoiceIds.includes(c.id);
                const revealCls = checked
                  ? isCorrectOpt
                    ? 'opt-correct'
                    : on
                      ? 'opt-wrong'
                      : ''
                  : '';
                return (
                  <label key={c.id} className={`quiz-opt-row${on ? ' selected' : ''} ${revealCls}`}>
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
                    <strong className="opt-key">{c.id.toUpperCase()}</strong>
                    <span>
                      {c.text}
                      {checked && isCorrectOpt && (
                        <strong className="ok-text"> {locale === 'vi' ? '✓ Đáp án đúng' : '✓ Correct'}</strong>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          </div>
          <div className="qbank-actions">
            <div className="insp-btn-row">
              <button type="button" className="btn-primary" data-testid="qbank-check-btn" onClick={() => void handleCheck()}>
                {locale === 'vi' ? 'Kiểm tra' : 'Check'}
              </button>
              {!checked && (
                <button type="button" className="btn-sm" data-testid="qbank-reveal-btn" onClick={handleRevealStudyAnswer}>
                  {locale === 'vi' ? 'Xem đáp án' : 'Show answer'}
                </button>
              )}
            </div>
            <div className="insp-btn-row">
              <button
                type="button"
                disabled={safeIndex <= 0}
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              >
                ← {locale === 'vi' ? 'Câu trước' : 'Previous'}
              </button>
              <button type="button" className="num" data-testid="qbank-jump-btn" aria-expanded={jumping} aria-label={vi ? `Câu ${safeIndex + 1} trên ${filtered.length}, chọn câu khác` : `Question ${safeIndex + 1} of ${filtered.length}, pick another`} onClick={() => setJumping(!jumping)}>
                {safeIndex + 1} / {filtered.length}
              </button>
              <button
                type="button"
                disabled={safeIndex >= filtered.length - 1}
                onClick={labs.advance}
              >
                {locale === 'vi' ? 'Câu sau' : 'Next'} →
              </button>
            </div>
          </div>

          {checked && (
            <div className={`quiz-feedback ${checked.correct ? 'pass' : 'fail'}`} role="status" data-testid="qbank-explanation-box">
              <strong>{verdict}</strong>
              <AiMarkdownBody text={shown.explanation} />
              {active.references.some((ref) => findLab(ref)) && (
                <div className="insp-btn-row" style={{ marginTop: 6 }}>
                  <span className="small muted">{locale === 'vi' ? 'Thực hành trên Lab:' : 'Practice Lab:'}</span>
                  {active.references
                    .map((id) => findLab(id))
                    .filter((l): l is NonNullable<typeof l> => Boolean(l))
                    .map((lab) => (
                      <a key={lab.id} href={`#/labs/${lab.id}`} className="tag">
                        {locale === 'vi' ? (getLabVi(lab.id)?.titleVi ?? lab.title) : lab.title} →
                      </a>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Quick-Jump Navigator across the current session */}
          {jumping && filtered.length > 1 && (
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
                  const sRes = sessionResults[item.externalId];
                  const rev = reviews[item.externalId];
                  const stateCls =
                    sRes !== undefined
                      ? sRes
                        ? 'rev-ok'
                        : 'rev-bad'
                      : rev
                        ? rev.lastCorrect
                          ? 'rev-ok'
                          : 'rev-bad'
                        : '';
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
