import { useUiPrefs } from '../../i18n/locale';
import type { GuideId } from './guides';
import { PageGuide } from './PageGuide';

/** The guide of a tool that fills the screen and has no room for it on the page. */
export function GuideDialog({ id, onClose }: { id: GuideId; onClose: () => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  return (
    <dialog
      className="guide-dialog"
      aria-label={vi ? 'Hướng dẫn sử dụng' : 'Guide'}
      data-testid="guide-dialog"
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onClose={onClose}
    >
      <button type="button" className="guide-close" onClick={onClose}>{vi ? 'Đóng' : 'Close'}</button>
      <PageGuide id={id} locale={locale} />
    </dialog>
  );
}
