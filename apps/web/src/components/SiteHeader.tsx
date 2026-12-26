import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandMark, BrandName } from './BrandLogo';
import { Glyph } from './Glyph';
import { t, useUiPrefs } from '../i18n/locale';
import { readPath } from '../seo/pages';
import { useAuth } from '../state/auth';
import { UserMenu } from './UserMenu';

export function Brand() {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  return (
    <a
      className="home-brand"
      href="#/home"
      aria-label={vi ? 'Trang chủ OneNetLab' : 'OneNetLab home'}
      onClick={() => window.scrollTo(0, 0)}
    >
      <BrandMark size={78} />
      <BrandName />
    </a>
  );
}

/** Screens to work in: the header is lower there, the space belongs to the lab. */
const WORK_VIEWS = new Set(['lab', 'mylab', 'sandbox', 'datacenter']);

/** Kept outside the header: the one shown while a page loads is replaced, and a menu opened by then must stay open. */
let menuOpen = false;

export function SiteHeader({ view = 'home', tools }: { view?: string; tools?: ReactNode }) {
  const { locale, setLocale, theme, setTheme } = useUiPrefs();
  const vi = locale === 'vi';
  const signedIn = useAuth((s) => !!s.user);
  const next = view === 'home' ? '' : '?next=' + encodeURIComponent(location.hash || readPath(location.pathname).hash);
  const current: Record<string, string> = {
    courses: '#/courses',
    textbooks: '#/courses',
    labs: '#/labs',
    catalog: '#/labs',
    lab: '#/labs',
    mylab: '#/labs',
    mylabs: '#/labs',
    questions: '#/questions',
    exam: '#/questions',
    history: '#/questions',
    mixed: '#/questions',
    pbq: '#/questions',
    sandbox: '#/',
    datacenter: '#/datacenter',
  };
  const themeTitle = theme === 'light' ? (vi ? 'Giao diện tối' : 'Switch to dark theme') : vi ? 'Giao diện sáng' : 'Switch to light theme';
  const [open, setOpen] = useState(menuOpen);
  useEffect(() => {
    menuOpen = open;
  }, [open]);
  const menu = useRef<HTMLButtonElement>(null);
  const links = [
    ['#/courses', t(locale, 'navPath')],
    ['#/labs', t(locale, 'navLabs')],
    ['#/questions', t(locale, 'navPractice')],
    ['#/', t(locale, 'navStudio')],
    ['#/datacenter', t(locale, 'navDatacenter')],
  ];
  return (
    <header
      className={`home-header${WORK_VIEWS.has(view) ? ' compact' : ''}${view === 'datacenter' ? ' tight' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          menu.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div className="home-wrap">
        <Brand />
        {/* The studio puts its own tools here, so there is one bar and not two. */}
        {view === 'datacenter' && <div className="bar-slot" data-bar-slot />}
        <button type="button" className="home-menu" ref={menu} aria-label={t(locale, 'navMenu')} aria-expanded={open} aria-controls="home-nav" onClick={() => setOpen(!open)}>
          <span>{t(locale, 'navMenu')}</span> <Glyph name={open ? 'close' : 'menu'} size={17} />
        </button>
        <nav id="home-nav" aria-label={vi ? 'Điều hướng chính' : 'Main navigation'} data-open={open} onClick={() => setOpen(false)}>
          {links.map(([href, name]) => (
            <a href={href} key={href} aria-current={current[view] === href ? 'page' : undefined}>
              {name}
            </a>
          ))}
          {signedIn && (
            <a className="home-mobile-only" href="#/account">
              {vi ? 'Hồ sơ cá nhân' : 'Profile'}
            </a>
          )}
        </nav>
        <div className="home-account">
          {tools}
          <div className="site-prefs" role="group" aria-label={vi ? 'Ngôn ngữ và giao diện' : 'Language and appearance'}>
            <button
              type="button"
              className="site-locale"
              data-testid="locale-toggle"
              aria-label={vi ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
              title={vi ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
              onClick={() => setLocale(vi ? 'en' : 'vi')}
            >
              <Glyph name="browser" size={17} />
              {vi ? 'VI' : 'EN'}
            </button>
            <button
              type="button"
              className="site-theme"
              data-testid="theme-toggle"
              aria-label={themeTitle}
              title={themeTitle}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              <Glyph name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
            </button>
          </div>
          {signedIn ? (
            <>
              <a className="home-btn site-overview" href="#/dashboard">
                {t(locale, 'navOverview')}
              </a>
              <UserMenu
                onNavigate={(hash) => {
                  window.location.hash = hash;
                }}
              />
            </>
          ) : (
            // An account is made from the sign-in page.
            <a className="home-btn" data-testid="header-login-btn" href={'#/login' + next}>
              {vi ? 'Đăng nhập' : 'Sign in'}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
