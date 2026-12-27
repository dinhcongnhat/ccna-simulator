import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { NoriPlace, NoriStep, NoriTried } from '@ccna-sim/ai-gateway';
import { Glyph } from '../../components/Glyph';
import { NoriAvatar, type NoriPose } from '../../components/NoriAvatar';
import { useUiPrefs } from '../../i18n/locale';
import { AiMarkdownBody } from '../academy/AiMarkdownBody';
import { NoriSettings } from './NoriSettings';
import { isLocked, sceneNow, useNori, type NoriChip } from './store';
import './nori.css';

const FIX: NoriChip = { action: 'diagnose', vi: 'Mình sai ở đâu?', en: 'Where is it wrong?' };
const NEXT: NoriChip = { action: 'next', vi: 'Bước tiếp theo', en: 'Next step' };
const TASK: NoriChip = { action: 'explain', vi: 'Giải thích yêu cầu', en: 'Explain the task' };
const CHIPS: Record<NoriPlace, NoriChip[]> = {
  lab: [FIX, NEXT, TASK],
  mylab: [FIX, { action: 'explain', vi: 'Giải thích sơ đồ này', en: 'Explain this network' }],
  sandbox: [{ action: 'diagnose', vi: 'Tìm lỗi trong sơ đồ', en: 'Find faults' }, { action: 'explain', vi: 'Giải thích sơ đồ này', en: 'Explain this network' }],
  datacenter: [FIX, { action: 'explain', vi: 'Giải thích sơ đồ này', en: 'Explain this network' }],
  desk: [FIX, NEXT, TASK],
  booklab: [FIX, NEXT, { action: 'explain', vi: 'Giải thích bước này', en: 'Explain this step' }],
  pbq: [{ action: 'hint', vi: 'Gợi ý', en: 'Give me a hint' }],
  question: [{ action: 'hint', vi: 'Gợi ý', en: 'Give me a hint' }],
  review: [{ action: 'explain', vi: 'Giải thích đáp án', en: 'Explain the answer' }],
  book: [{ action: 'explain', vi: 'Giải thích trang này', en: 'Explain this page' }, { action: 'ask', vi: 'Cho ví dụ cấu hình', en: 'Show an example' }],
  lesson: [{ action: 'explain', vi: 'Tóm tắt bài học', en: 'Sum up this lesson' }, { action: 'ask', vi: 'Cho ví dụ cấu hình', en: 'Show an example' }],
  general: [
    { action: 'ask', vi: 'Chia subnet /26 thế nào?', en: 'How do I subnet a /26?' },
    { action: 'ask', vi: 'Trunk khác access ở đâu?', en: 'Trunk or access port?' },
    { action: 'ask', vi: 'OSPF chọn đường ra sao?', en: 'How does OSPF pick a path?' },
  ],
};

const HELLO: Partial<Record<NoriPlace, [vi: string, en: string]>> = {
  lab: ['Mình đang xem bài lab cùng bạn.', 'I can see this lab with you.'],
  mylab: ['Mình đang xem lab của bạn.', 'I can see your lab.'],
  sandbox: ['Mình đang xem sơ đồ cùng bạn.', 'I can see your diagram.'],
  datacenter: ['Mình đang xem phòng máy cùng bạn.', 'I can see this room with you.'],
  desk: ['Mình đang xem bài lab cùng bạn.', 'I can see this lab with you.'],
  booklab: ['Mình đang xem bài lab cùng bạn.', 'I can see this lab with you.'],
  pbq: ['Mình đang xem câu này cùng bạn.', 'I can see this question with you.'],
  question: ['Mình đang xem câu này cùng bạn.', 'I can see this question with you.'],
  review: ['Mình đang xem câu này cùng bạn.', 'I can see this question with you.'],
  book: ['Mình đang đọc trang này cùng bạn.', 'I am reading this page with you.'],
  lesson: ['Mình đang đọc bài này cùng bạn.', 'I am reading this lesson with you.'],
};

function errorText(code: string, detail: string, vi: boolean): string {
  switch (code) {
    case 'TOO_FAST':
    case 'RATE_LIMITED':
      return vi ? 'Bạn hỏi hơi nhanh. Chờ một phút rồi thử lại.' : 'Too many questions at once. Try again in a minute.';
    case 'BUSY':
      return vi ? 'Câu trước vẫn đang trả lời. Chờ một chút nhé.' : 'The last answer is still being written.';
    case 'EXAM_LOCKED':
      return vi ? 'Nori tắt trong giờ thi.' : 'Nori is off during an exam.';
    case 'NETWORK_ERROR':
      return vi ? 'Không kết nối được. Kiểm tra mạng rồi thử lại.' : 'No connection. Check your network and try again.';
    default:
      return `${vi ? 'Nori chưa trả lời được. Thử lại nhé.' : 'Nori could not answer. Please try again.'}${detail ? ` (${detail})` : ''}`;
  }
}

/** What Nori is doing while there is nothing to read yet. */
const STEPS: Record<NoriStep, [vi: string, en: string]> = {
  trying: ['Đang thử trên bản sao mạng của bạn…', 'Trying it on a copy of your network…'],
  writing: ['Đang viết câu trả lời…', 'Writing the answer…'],
  checking: ['Đang gõ thử các lệnh…', 'Typing the commands to check them…'],
  repairing: ['Chưa ổn, đang sửa lại…', 'Not right yet, working on it…'],
};

/** The commands of an answer were typed on a copy of the network first: what came of it. */
function Tried({ tried, vi }: { tried: NoriTried; vi: boolean }) {
  const { ok, before, after, pairs, renew = [] } = tried;
  const pings = pairs === 0 ? '' : vi ? `ping thông ${before === after ? '' : `${before} → `}${after}/${pairs}` : `pings ${before === after ? '' : `${before} → `}${after}/${pairs}`;
  const text = ok ? (vi ? 'Đã gõ thử trên bản sao' : 'Tried on a copy') : vi ? 'Đã gõ thử, còn lỗi chưa hết' : 'Tried on a copy, faults remain';
  return (
    <div className="nori-tried" data-ok={ok} data-testid="nori-tried">
      <Glyph name={ok ? 'check' : 'help'} size={15} />
      <span>
        {[text, pings].filter(Boolean).join(': ')}
        {renew.length > 0 && <> · {vi ? 'Chạy' : 'Run'} <code>ipconfig /renew</code> {vi ? 'trên' : 'on'} {renew.join(', ')}</>}
      </span>
    </div>
  );
}

/** The column on the right. It makes room for itself, so nothing it talks about is hidden behind it. */
export function NoriPanel() {
  const s = useNori();
  const locked = isLocked(s);
  const shown = s.open && !locked;
  const inside = Boolean(s.host);

  useLayoutEffect(() => {
    if (!shown || inside) return;
    const root = document.documentElement;
    root.dataset.nori = 'open';
    const bar = document.querySelector('.site-chrome');
    const place = () => root.style.setProperty('--nori-top', `${Math.max(0, bar?.getBoundingClientRect().bottom ?? 0)}px`);
    place();
    const watch = new ResizeObserver(place);
    if (bar) watch.observe(bar);
    return () => {
      delete root.dataset.nori;
      watch.disconnect();
    };
  }, [shown, inside]);

  if (!shown) return null;
  return createPortal(<Column />, s.host ?? document.body);
}

function Column() {
  const vi = useUiPrefs((x) => x.locale) === 'vi';
  const s = useNori();
  const { view, wide, messages, busy, stream, step, error, draft, status, useOwn } = s;
  const scene = sceneNow(s);
  const chips = (scene.chips ?? CHIPS[scene.place]).slice(0, 3);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const t = (a: string, b: string) => (vi ? a : b);

  useEffect(() => {
    if (view === 'chat' && window.matchMedia('(min-width: 961px)').matches) box.current?.focus({ preventScroll: true });
  }, [view]);
  // Follow the answer until its question reaches the top, and stay there: the fault is named in the first lines.
  // Whoever scrolls up to read is left alone until the next question.
  const asked = messages.filter((m) => m.role === 'user').at(-1)?.id;
  useLayoutEffect(() => {
    follow.current = true;
  }, [asked]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!follow.current || !el) return;
    const questions = el.querySelectorAll<HTMLElement>('.nori-msg.user');
    const top = questions[questions.length - 1]?.offsetTop ?? el.scrollHeight;
    el.scrollTop = error ? el.scrollHeight : Math.min(el.scrollHeight - el.clientHeight, top - el.offsetTop - 12);
  }, [messages, stream, busy, error]);

  const last = messages.at(-1);
  const pose: NoriPose = busy ? (stream && !step ? 'speaking' : 'thinking') : error ? 'worried' : draft.trim() ? 'listening' : last?.role === 'assistant' && !last.cut ? 'happy' : 'idle';
  const send = () => {
    const text = draft.trim();
    if (!text || busy) return;
    s.set({ draft: '' });
    void s.ask('ask', text);
  };
  const none = !useOwn && status?.signedIn && status.remaining <= 0;

  return (
    <aside
      className="nori"
      data-wide={wide}
      data-testid="nori-panel"
      aria-label="Nori AI"
      onKeyDown={(e) => {
        // Keys typed here are not shortcuts of the page (page turns, deleting a device).
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          s.show(false);
        }
      }}
    >
      <header className="nori-head">
        {view === 'settings' ? (
          <button type="button" aria-label={t('Quay lại trò chuyện', 'Back to the chat')} title={t('Quay lại trò chuyện', 'Back to the chat')} onClick={() => s.set({ view: 'chat' })} className="nori-back">
            <Glyph name="chevron" size={18} />
          </button>
        ) : (
          <NoriAvatar pose={pose} size={34} />
        )}
        <strong>{view === 'settings' ? t('Cấu hình API', 'API setup') : 'Nori'}</strong>
        {view === 'chat' && (
          <>
            {messages.length > 0 && (
              <button type="button" data-testid="nori-new" aria-label={t('Cuộc trò chuyện mới', 'New chat')} title={t('Cuộc trò chuyện mới', 'New chat')} onClick={s.clear}>
                <Glyph name="edit" size={17} />
              </button>
            )}
            <button type="button" data-testid="nori-settings-btn" aria-label={t('Cấu hình API', 'API setup')} title={t('Cấu hình API', 'API setup')} onClick={() => s.set({ view: 'settings' })}>
              <Glyph name="sliders" size={17} />
            </button>
          </>
        )}
        <button type="button" className="nori-grow" aria-pressed={wide} aria-label={wide ? t('Thu nhỏ', 'Shrink') : t('Phóng to', 'Enlarge')} title={wide ? t('Thu nhỏ', 'Shrink') : t('Phóng to', 'Enlarge')} onClick={() => s.set({ wide: !wide })}>
          <Glyph name={wide ? 'shrink' : 'expand'} size={16} />
        </button>
        <button type="button" data-testid="nori-close" aria-label={t('Đóng Nori', 'Close Nori')} title={t('Đóng Nori', 'Close Nori')} onClick={() => s.show(false)}>
          <Glyph name="close" size={17} />
        </button>
      </header>

      {view === 'settings' ? (
        <NoriSettings />
      ) : (
        <>
          <div
            className="nori-talk"
            ref={list}
            onWheel={() => (follow.current = false)}
            onTouchMove={() => (follow.current = false)}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) follow.current = false; // the scroll bar
            }}
            onKeyDown={() => (follow.current = false)}
            tabIndex={0}
          >
            {messages.length === 0 && !busy && (
              <div className="nori-hello">
                <NoriAvatar pose={draft.trim() ? 'listening' : 'welcome'} size={92} />
                <strong>{HELLO[scene.place]?.[vi ? 0 : 1] ?? t('Hỏi mình về mạng nhé.', 'Ask me about networking.')}</strong>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`nori-msg ${m.role}`} data-testid={`nori-${m.role}`}>
                {m.role === 'user' ? m.text : <AiMarkdownBody text={m.text} />}
                {m.tried && <Tried tried={m.tried} vi={vi} />}
                {m.cut && <small>{t('Đã dừng', 'Stopped')}</small>}
              </div>
            ))}
            {busy && (
              <div className="nori-msg assistant" data-testid="nori-stream">
                {stream && <AiMarkdownBody text={stream} />}
                <span role="status" className={stream && !step ? 'sr-only' : 'nori-wait'}>
                  {step ? t(...STEPS[step]) : stream ? t('Đang trả lời…', 'Answering…') : t('Đang xem bài của bạn…', 'Looking at your work…')}
                </span>
              </div>
            )}
            {error && (
              <div className="nori-error" role="alert" data-testid="nori-error">
                <span>{errorText(error.code, error.message, vi)}</span>
                <button type="button" onClick={s.retry}>
                  {t('Thử lại', 'Try again')}
                </button>
              </div>
            )}
          </div>

          <div className="nori-foot">
            {!busy && !draft && (
              <div className="nori-chips">
                {chips.map((c) => (
                  <button
                    key={c.vi}
                    type="button"
                    data-action={c.action}
                    onClick={() => {
                      const text = vi ? c.vi : c.en;
                      void s.ask(c.action, c.action === 'ask' ? text : '', text);
                    }}
                  >
                    {vi ? c.vi : c.en}
                  </button>
                ))}
              </div>
            )}
            <form
              className="nori-box"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <textarea
                ref={box}
                rows={1}
                maxLength={2000}
                value={draft}
                aria-label={t('Câu hỏi cho Nori', 'Your question for Nori')}
                placeholder={t('Hỏi về bài này hoặc về mạng…', 'Ask about this or about networking…')}
                onChange={(e) => s.set({ draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              {busy ? (
                <button type="button" className="nori-send" aria-label={t('Dừng', 'Stop')} title={t('Dừng', 'Stop')} onClick={s.stop}>
                  <i className="nori-stop" />
                </button>
              ) : (
                <button type="submit" className="nori-send" disabled={!draft.trim()} aria-label={t('Gửi', 'Send')} title={t('Gửi', 'Send')}>
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </form>
            <p className="nori-left" data-testid="nori-left">
              {useOwn ? (
                t('Đang dùng API key của bạn', 'Using your API key')
              ) : none ? (
                <>
                  {t('Hết lượt hôm nay.', 'No turns left today.')}{' '}
                  <button type="button" onClick={() => s.set({ view: 'settings' })}>
                    {t('Dùng API key', 'Use an API key')}
                  </button>
                </>
              ) : status?.signedIn ? (
                t(`Còn ${status.remaining}/${status.limit} lượt hôm nay`, `${status.remaining} of ${status.limit} turns left today`)
              ) : status ? (
                <>
                  <a href={`#/login?next=${encodeURIComponent(location.hash || '#/')}`}>{t('Đăng nhập', 'Sign in')}</a> {t(`để có ${status.limit} lượt miễn phí mỗi ngày`, `for ${status.limit} free turns a day`)}
                </>
              ) : (
                ' '
              )}
            </p>
          </div>
        </>
      )}
    </aside>
  );
}
