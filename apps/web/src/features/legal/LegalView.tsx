import { policies } from './policies';
import { useEffect, useState } from 'react';
import { useUiPrefs } from '../../i18n/locale';
import { ConsentChoice } from '../../components/Consent';
import { BrandMark, BrandName, brandText } from '../../components/BrandLogo';

/** Version shown on the pages; keep in step with ACADEMY_TERMS_VERSION on the API. */
export const TERMS_VERSION = (import.meta.env.VITE_TERMS_VERSION as string | undefined) ?? '2026-12-27';
const ENTITY = (import.meta.env.VITE_LEGAL_ENTITY as string | undefined) ?? 'OneNetLab';
const CONTACT = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

export function LegalView({ doc }: { doc: keyof typeof policies }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const setLocale = useUiPrefs((s) => s.setLocale);
  const content = policies[doc];
  const title = doc === 'terms' ? (vi ? 'Điều khoản sử dụng' : 'Terms of Use') : vi ? 'Chính sách bảo mật' : 'Privacy Policy';
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const link = document.querySelector<HTMLElement>('.legal-index [aria-current]');
    const nav = link?.parentElement;
    if (!link || !nav || nav.scrollHeight <= nav.clientHeight) return;
    const offset = link.offsetTop - nav.scrollTop;
    if (offset < 0 || offset + link.offsetHeight > nav.clientHeight) nav.scrollTop = link.offsetTop - nav.clientHeight / 2;
  }, [active]);
  const hash = typeof location === 'undefined' ? '' : location.hash;
  const link = (n: number) => '/' + doc + '?section=' + n;
  useEffect(() => {
    document.title = title + ' · OneNetLab';
    const entries = Array.from(document.querySelectorAll<HTMLElement>('.legal-page section'));
    function update() {
      let current = 0;
      for (const [index, element] of entries.entries()) {
        if (element.getBoundingClientRect().top > 120) break;
        current = index;
      }
      if (window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2) current = entries.length - 1;
      setActive(current);
    }
    window.addEventListener('scroll', update, { passive: true });
    update();
    return () => window.removeEventListener('scroll', update);
  }, [title]);
  useEffect(() => {
    const id = requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(id);
  }, [hash]);
  return (
    <div className="legal-screen">
      <header className="legal-topbar">
        <a href="./#/home" className="auth-brand-link" aria-label="OneNetLab">
          <BrandMark size={60} />
          <BrandName />
        </a>
        <span className="tb-spacer" />
        <button type="button" className="btn-sm" onClick={() => setLocale(vi ? 'en' : 'vi')}>
          {vi ? 'English' : 'Tiếng Việt'}
        </button>
        <a href="./#/dashboard" className="btn-sm">
          {vi ? 'Về ứng dụng' : 'Back to app'}
        </a>
      </header>
      <div className="legal-layout">
        <nav className="legal-index" aria-label={vi ? 'Mục lục' : 'Contents'}>
          <h2>{vi ? 'Mục lục' : 'Contents'}</h2>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {vi ? 'Mục lục' : 'Contents'} · {content.length} {vi ? 'mục' : 'sections'}
            <span aria-hidden="true">{expanded ? '−' : '+'}</span>
          </button>
          {content.map((row, i) => (
            <a
              key={i}
              onClick={() => setExpanded(false)}
              href={'#' + link(i + 1)}
              aria-current={active === i ? 'location' : undefined}
            >
              <span>{String(i + 1).padStart(2, '0')}</span>
              {row[vi ? 0 : 1]}
            </a>
          ))}
        </nav>
        <article className="legal-page" aria-labelledby="legal-title">
          <nav className="legal-tabs" aria-label={vi ? 'Văn bản pháp lý' : 'Legal documents'}>
            <a href="./terms" aria-current={doc === 'terms' ? 'page' : undefined}>
              {vi ? 'Điều khoản sử dụng' : 'Terms of Use'}
            </a>
            <a href="./privacy" aria-current={doc === 'privacy' ? 'page' : undefined}>
              {vi ? 'Chính sách bảo mật' : 'Privacy Policy'}
            </a>
          </nav>
          <header>
            <h1 id="legal-title">{title}</h1>
            <p className="muted">
              {vi ? 'Phiên bản' : 'Version'} {TERMS_VERSION} · {brandText(ENTITY)}
            </p>
          </header>
          {content.map(([local, en, ...paragraphs], i) => (
            <section key={i} tabIndex={-1} id={link(i + 1)}>
              <h2>
                {i + 1}. {vi ? local : en}
              </h2>
              {paragraphs.map((pair, k) => (
                <p key={k}>{pair[vi ? 0 : 1]}</p>
              ))}
              {doc === 'privacy' && en.startsWith('Cookies') && <ConsentChoice />}
              {i === content.length - 1 && (
                <p>
                  {CONTACT ? (
                    <>
                      {vi ? 'Email hỗ trợ' : 'Support email'} · <a href={'mailto:' + CONTACT}>{CONTACT}</a>
                    </>
                  ) : vi ? (
                    'Hãy gửi yêu cầu cho quản trị viên OneNetLab hoặc người phụ trách lớp để chuyển đến bộ phận quản trị.'
                  ) : (
                    'Contact a OneNetLab administrator directly or ask your course coordinator to forward the request.'
                  )}
                </p>
              )}
              <a className="legal-up" href={'#/' + doc}>
                {vi ? 'Về đầu trang' : 'Back to top'} ↑
              </a>
            </section>
          ))}
        </article>
      </div>
      <footer className="auth-footer">
        <span>
          © {new Date().getFullYear()} {brandText(ENTITY)}
        </span>
      </footer>
    </div>
  );
}
