import { DOMAINS, PBQ_BANK, type LabDefinition } from '@ccna-sim/engine';
import { RichText } from '../components/RichText';
import { SiteHeader } from '../components/SiteHeader';
import pbqVi from '../components/pbq/pbqVi.json';
import { pathStages } from '../features/academy/pathStages';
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

function DomainList({ vi }: { vi: boolean }) {
  return (
    <ul>
      {domains.map((d) => (
        <li key={d}>
          {d} {vi ? DOMAINS_VI[d] : DOMAINS[d]}
        </li>
      ))}
    </ul>
  );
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
                  <li key={book.file}>{vi ? book.title : book.en} · {book.pages} {vi ? 'trang' : 'pages'}</li>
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
      return (
        <section>
          <h2>{vi ? 'Nội dung theo đề cương CCNA 200-301' : 'Topics from the CCNA 200-301 blueprint'}</h2>
          <DomainList vi={vi} />
          <p>
            {vi
              ? 'Câu hỏi, đáp án và phần giải thích đều có tiếng Việt và tiếng Anh. Đổi ngôn ngữ giữa chừng không làm mất câu trả lời.'
              : 'Questions, answers and explanations are available in English and Vietnamese. Switching language part-way keeps your answers.'}
          </p>
        </section>
      );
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
    case 'datacenter':
    case 'sandbox': {
      const steps =
        id === 'datacenter'
          ? vi
            ? ['Chọn tủ rack và lắp thiết bị vào vị trí U bạn muốn.', 'Nối cáp mạng giữa các cổng, cáp console từ thiết bị tới máy tính trên bàn.', 'Mở PuTTY trên máy tính, kết nối cổng Serial và cấu hình bằng dòng lệnh.', 'Chuyển sang chế độ 2D khi cần xem mặt trước, mặt sau của tủ.']
            : ['Pick a rack and mount devices in the rack units you want.', 'Cable network ports, and run a console cable from a device to the PC on the desk.', 'Open PuTTY on the PC, connect to the serial port and configure from the command line.', 'Switch to 2D to see the front or the rear of a rack.']
          : vi
            ? ['Thêm router, switch, máy tính và nối dây giữa các cổng.', 'Mở console của thiết bị và gõ lệnh cấu hình.', 'Dùng ping, traceroute và bắt gói tin để xem mạng hoạt động ra sao.']
            : ['Add routers, switches and PCs, then cable their ports.', 'Open a device console and type configuration commands.', 'Use ping, traceroute and packet capture to see how the network behaves.'];
      return (
        <section>
          <h2>{vi ? 'Cách sử dụng' : 'How it works'}</h2>
          <ol>
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>
      );
    }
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
            <LabLinks locale={locale} labs={publicLabs(locale).filter((l) => l.domain === lab.domain && l.id !== lab.id).slice(0, 6)} />
          </>
        ) : (
          <Body id={id} locale={locale} />
        )}
      </main>
      <Footer vi={vi} signedIn={false} />
    </div>
  );
}
