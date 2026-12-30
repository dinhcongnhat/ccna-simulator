import type { ReactNode } from 'react';

/** The top of a study page: a photo of the site, the name of the page, one line about it and what to do there. */
export function PageBanner({ art, title, about, corner, children }: { art: 'rack' | 'data-center' | 'fabric' | 'topology' | 'practice'; title: string; about?: ReactNode; corner?: ReactNode; children?: ReactNode }) {
  return (
    <header className="learning-banner page-banner" style={{ '--art': `url('/home/${art}-small.webp')` } as React.CSSProperties}>
      {corner && <div className="banner-corner">{corner}</div>}
      <h1>{title}</h1>
      {about && <p>{about}</p>}
      {children && <div className="banner-actions">{children}</div>}
    </header>
  );
}
