import type { NoriAction } from '@ccna-sim/ai-gateway';
import { useUiPrefs } from '../../i18n/locale';
import { isLocked, useNori, type NoriScene } from './store';
import './nori.css';

/**
 * The one button that leads to Nori. Without an action it opens the column, with one it asks at once.
 * It is not there during an exam.
 */
export function AskNori({ scene, action, question = '', label, testId = 'ask-nori' }: { scene?: () => NoriScene; action?: NoriAction; question?: string; label?: [vi: string, en: string]; testId?: string }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const locked = useNori(isLocked);
  if (locked) return null;
  const text = label ? label[vi ? 0 : 1] : vi ? 'Hỏi Nori' : 'Ask Nori';
  return (
    <button
      type="button"
      className="ask-nori"
      data-testid={testId}
      aria-label={text}
      onClick={() => {
        const nori = useNori.getState();
        if (action) void nori.ask(action, question, text, scene?.());
        else {
          if (scene) useNori.setState({ pinned: scene() });
          nori.set({ view: 'chat' });
          nori.show(true);
        }
      }}
    >
      <img src="./nori.svg" width="22" height="22" alt="" /> <span>{text}</span>
    </button>
  );
}
