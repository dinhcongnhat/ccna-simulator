import { SiteHeader } from '../../components/SiteHeader';
import { useUiPrefs } from '../../i18n/locale';
import { PAGES } from '../../seo/pages';
import { useAuth } from '../../state/auth';
import { Footer } from '../home/Home';
import { PageGuide } from './PageGuide';

/** A page to read, with an address of its own. The build writes the same page as HTML (scripts/render-pages.mjs). */
export function GuidePage({ id }: { id: 'packet-tracer-alternative' }) {
  const locale = useUiPrefs((s) => s.locale);
  const signedIn = useAuth((s) => !!s.user);
  const vi = locale === 'vi';
  return (
    <div className="cnet-home">
      <SiteHeader view={id} />
      <main className="home-wrap static-page">
        <h1>{vi ? 'Thực hành CCNA trên trình duyệt thay cho Packet Tracer' : 'A Packet Tracer alternative that runs in your browser'}</h1>
        <p>
          {vi
            ? 'OneNetLab là phần mềm mô phỏng mạng chạy trên trình duyệt. Bạn vẽ sơ đồ, gõ lệnh cho router và switch, bắt gói tin rồi làm lab có chấm điểm mà không phải cài đặt.'
            : 'OneNetLab is a network simulator that runs in your browser. Draw a topology, configure routers and switches from the command line, capture packets and work through graded labs, all without installing anything.'}
        </p>
        <div className="home-actions">
          <a className="home-btn" href="#/">{vi ? 'Mở sandbox' : 'Open the sandbox'}</a>
          <a className="home-btn home-outline" href="#/labs">{vi ? 'Xem 157 bài lab' : 'Browse 157 labs'}</a>
        </div>
        <PageGuide id={id} locale={locale} />
      </main>
      <Footer vi={vi} signedIn={signedIn} />
    </div>
  );
}
