import { useUiPrefs } from '../i18n/locale';
import { usePageLoad } from '../services/pageLoad';

/** Without a percentage the bar only says that something is on its way: no number is made up. */
export function PageLoad({ label, percent }: { label?: [vi: string, en: string]; percent?: number }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const text = label ? label[vi ? 0 : 1] : vi ? 'Đang tải…' : 'Loading…';
  return (
    <div className="page-loading" data-testid="page-loading">
      <span role="status">{text}</span>
      {percent !== undefined && <b aria-hidden="true">{percent}%</b>}
      <progress max={100} value={percent} aria-label={text} />
    </div>
  );
}

/** The files of a page are being loaded. */
export function CodeLoad({ label }: { label?: [vi: string, en: string] }) {
  return <PageLoad label={label} percent={usePageLoad((s) => s.percent)} />;
}
