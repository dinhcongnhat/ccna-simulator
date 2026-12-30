import { useEffect, useState } from 'react';
import { useUiPrefs } from '../i18n/locale';
import { choice, choose, type Choice } from '../services/analytics';
import { useSite } from '../state/site';
import './consent.css';

/** On the privacy page: the choice, and a way to change it. */
export function ConsentChoice() {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const id = useSite((s) => s.analytics);
  const [value, set] = useState(choice);
  useEffect(() => {
    const refresh = () => set(choice());
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  if (!id) return null;
  const options: [Choice, string][] = [
    ['basic', vi ? 'Bật không dùng cookie (mặc định)' : 'On without cookies (default)'],
    ['yes', vi ? 'Bật kèm cookie' : 'On with cookies'],
    ['no', vi ? 'Tắt' : 'Off'],
  ];
  return (
    <div className="consent-choice" data-testid="consent-choice" role="group" aria-label="Google Analytics">
      Google Analytics
      {options.map(([key, label]) => (
        <button key={key} type="button" className="btn-sm" aria-pressed={value === key}
          onClick={() => set(choose(key, id))}>{label}</button>
      ))}
    </div>
  );
}
