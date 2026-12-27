import { useEffect, useState } from 'react';
import { useUiPrefs } from '../i18n/locale';
import { choice, choose, startGoogle, viewName } from '../services/analytics';
import { useSite } from '../state/site';
import './consent.css';

/** Asks once whether Google Analytics may run. Not over a lab, an exam or the 3D room. */
export function Consent({ hash }: { hash: string }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const id = useSite((s) => s.analytics);
  const [answered, answer] = useState(() => choice() !== undefined);
  useEffect(() => startGoogle(id), [id, hash]);
  const view = viewName(hash);
  if (!id || answered || !view || /^(sandbox|datacenter|pbq|exam|my-labs|login|register|forgot)|^labs\//.test(view)) return null;
  const pick = (value: 'yes' | 'no') => {
    choose(value, id);
    answer(true);
  };
  return (
    <section className="consent" data-testid="consent" aria-label={vi ? 'Thống kê truy cập' : 'Usage statistics'}>
      <p>
        {vi ? 'Cho phép Google Analytics đếm lượt xem trang?' : 'Allow Google Analytics to count page views?'}{' '}
        <a href="./privacy">{vi ? 'Chi tiết' : 'Details'}</a>
      </p>
      <button type="button" onClick={() => pick('no')}>{vi ? 'Từ chối' : 'Decline'}</button>
      <button type="button" className="btn-primary" onClick={() => pick('yes')}>{vi ? 'Đồng ý' : 'Allow'}</button>
    </section>
  );
}

/** On the privacy page: the choice, and a way to change it. */
export function ConsentChoice() {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const id = useSite((s) => s.analytics);
  const [value, set] = useState(choice);
  if (!id) return null;
  const pick = (next: 'yes' | 'no') => {
    choose(next, id);
    set(next);
  };
  return (
    <p className="consent-choice" data-testid="consent-choice">
      Google Analytics
      <button type="button" className="btn-sm" aria-pressed={value === 'yes'} onClick={() => pick('yes')}>{vi ? 'Cho phép' : 'Allow'}</button>
      <button type="button" className="btn-sm" aria-pressed={value !== 'yes'} onClick={() => pick('no')}>{vi ? 'Không' : 'Do not allow'}</button>
    </p>
  );
}
