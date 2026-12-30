import { edition } from '../features/academy/chapters';
import { DOMAINS, PBQ_BANK, type LabDefinition } from '@ccna-sim/engine';
import { RichText } from '../components/RichText';
import { SiteHeader } from '../components/SiteHeader';
import pbqVi from '../components/pbq/pbqVi.json';
import { pathStages } from '../features/academy/pathStages';
import { PageGuide } from '../features/guide/PageGuide';
import { Footer } from '../features/home/Home';
import type { Locale } from '../i18n/locale';
import { terms, librarySize } from '../components/TermShelf';
import { labText, publicLabs } from './labs';
import { PAGES, pagePath, type PageId } from './pages';

/**
 * What a section or a lab is about, as plain HTML. It is rendered at build time so a search engine, a link preview or
 * a visitor without JavaScript can read it; the app replaces it once it has loaded.
 */

const DOMAINS_VI: Record<keyof typeof DOMAINS, string> = {
  '1.0': 'Hạ tầng và kết nối mạng',
  '2.0': 'Chuyển mạch và truy cập mạng',
  '3.0': 'Định tuyến IP',
  '4.0': 'Dịch vụ và bảo mật mạng',
  '5.0': 'AI, vận hành và quản lý mạng',
};
const domains = Object.keys(DOMAINS) as (keyof typeof DOMAINS)[];

function LabLinks({ labs, locale }: { labs: LabDefinition[]; locale: Locale }) {
  if (!labs.length) return null;
  return (
    <ul>
      {labs.map((lab) => {
        const { title, summary } = labText(lab, locale);
        return (
          <li key={lab.id}>
            <a href={pagePath(locale, 'labs/' + lab.id)}>{title}</a> – {summary}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Three labs before this one and three after it in its topic, going round at the ends. Every lab is then linked from six
 * others, which the first six of the topic for all would not give.
 */
export function relatedLabs(lab: LabDefinition, locale: Locale): LabDefinition[] {
  const topic = publicLabs(locale).filter((l) => l.domain === lab.domain);
  const at = topic.findIndex((l) => l.id === lab.id);
  const near = [1, -1, 2, -2, 3, -3].map((step) => topic[(at + step + topic.length) % topic.length]!);
  return [...new Set(near)].filter((l) => l.id !== lab.id);
}

function Body({ id, locale }: { id: PageId; locale: Locale }) {
  const vi = locale === 'vi';
  switch (id) {
    case 'textbooks':
      return (
        <>
          <p>{librarySize(vi)}</p>
          {terms.map(term => (
            <section key={term.number}>
              <h2>{vi ? 'Kỳ' : 'Term'} {term.number} · {term[locale]}</h2>
              <ol>
                {term.modules.map(book => (
                  <li key={book.file}>{vi ? book.title : book.en} · {edition(book, vi).pages} {vi ? 'trang' : 'pages'}</li>
                ))}
              </ol>
            </section>
          ))}
        </>
      );
    case 'courses':
      return pathStages(locale, []).map((stage, i) => {
        return (
          <section key={stage.slug}>
            <h2>
              {i + 1}. {stage.title}
            </h2>
            <LabLinks labs={stage.labs} locale={locale} />
            {stage.labs.length === 0 && (
              <p>{vi ? 'Bài học ngắn kèm câu hỏi kiểm tra và thực hành trên CLI.' : 'Short lessons with a quick check and hands-on CLI practice.'}</p>
            )}
          </section>
        );
      });
    case 'labs':
      return domains.map((d) => (
        <section key={d}>
          <h2>{vi ? DOMAINS_VI[d] : DOMAINS[d]}</h2>
          <LabLinks labs={publicLabs(locale).filter((l) => l.domain === d)} locale={locale} />
        </section>
      ));
    case 'questions':
    case 'exam':
    case 'sandbox':
    case 'datacenter':
      return <PageGuide id={id} locale={locale} />;
    case 'pbq':
      return (
        <section>
          <h2>{vi ? 'Danh sách bài PBQ' : 'All performance-based questions'}</h2>
          <ul>
            {PBQ_BANK.map((q) => (
              <li key={q.id}>{(vi && (pbqVi as Record<string, { t: Record<string, string> }>)[q.id]?.t[q.title]) || q.title}</li>
            ))}
          </ul>
        </section>
      );
    default:
      return null;
  }
}

export function StaticPage({ id, lab, locale }: { id: PageId; lab?: LabDefinition; locale: Locale }) {
  const vi = locale === 'vi';
  const text = lab && labText(lab, locale);
  const page = PAGES[id][locale];
  return (
    <div className="cnet-home">
      <SiteHeader view={lab ? 'lab' : id} />
      <main className="home-wrap static-page">
        <nav aria-label={vi ? 'Đường dẫn' : 'Breadcrumb'}>
          <a href={pagePath(locale, '')}>OneNetLab</a>
          {lab && (
            <>
              {' / '}
              <a href={pagePath(locale, 'labs')}>{vi ? 'Kho lab CCNA' : 'CCNA labs'}</a>
            </>
          )}
        </nav>
        <h1>{text ? text.title : page.title.replace(' · OneNetLab', '')}</h1>
        <p>{text ? text.summary : page.description}</p>
        {lab && text ? (
          <>
            <h2>{vi ? 'Đề bài' : 'Your task'}</h2>
            <RichText text={text.briefing} />
            {lab.addressing && (
              <>
                <h2>{vi ? 'Bảng địa chỉ IP' : 'Addressing table'}</h2>
                <table>
                  <thead>
                    <tr>
                      <th>{vi ? 'Thiết bị' : 'Device'}</th>
                      <th>{vi ? 'Cổng' : 'Interface'}</th>
                      <th>{vi ? 'Địa chỉ' : 'Address'}</th>
                      <th>Gateway</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lab.addressing.map((row, i) => (
                      <tr key={i}>
                        <td>{row.device}</td>
                        <td>{row.interface}</td>
                        <td>{row.address}</td>
                        <td>{row.gateway ?? '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <h2>{vi ? 'Lab liên quan' : 'Related labs'}</h2>
            <LabLinks locale={locale} labs={relatedLabs(lab, locale)} />
          </>
        ) : (
          <Body id={id} locale={locale} />
        )}
      </main>
      <Footer vi={vi} signedIn={false} />
    </div>
  );
}
