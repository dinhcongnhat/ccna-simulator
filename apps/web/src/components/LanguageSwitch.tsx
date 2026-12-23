import { useUiPrefs, type Locale } from '../i18n/locale';

const NAMES: Record<Locale, string> = { vi: 'Tiếng Việt', en: 'English' };

/** Vietnamese or English, side by side: changing it mid-question keeps the chosen answers. */
export function LanguageSwitch({ compact }: { compact?: boolean }) {
  const { locale, setLocale } = useUiPrefs();
  return (
    <div className="lang-switch" role="group" aria-label={locale === 'vi' ? 'Ngôn ngữ câu hỏi' : 'Question language'}>
      {(['vi', 'en'] as const).map((l) => (
        <button key={l} type="button" lang={l} data-testid={`lang-${l}`} aria-pressed={locale === l} aria-label={NAMES[l]} onClick={() => setLocale(l)}>
          {compact ? l.toUpperCase() : NAMES[l]}
        </button>
      ))}
    </div>
  );
}
