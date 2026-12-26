import { Brand, SiteHeader } from '../../components/SiteHeader';
import { useRef, useState } from 'react';
import { BrandName, brandText } from '../../components/BrandLogo';
import { Glyph } from '../../components/Glyph';
import { t, useUiPrefs } from '../../i18n/locale';
import { useAuth } from '../../state/auth';
import { TermShelf, librarySize } from '../../components/TermShelf';
import { HeroSlider } from './HeroSlider';
import './fonts.css';
import './home.css';

function Arrow() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12h17m-7-7 7 7-7 7" />
    </svg>
  );
}

function ExamGuide({ vi }: { vi: boolean }) {
  const [full, setFull] = useState(true);
  const features = [
    ['#/questions', vi ? '246 câu hỏi song ngữ' : '246 bilingual questions',
      vi ? 'Lọc theo chủ đề và độ khó. Luyện 30, 50, 100 câu hoặc tự chọn số lượng.' : 'Filter by topic and difficulty. Practise 30, 50, 100 questions or set your own target.'],
    ['#/pbq', vi ? 'Bài tập tương tác PBQ' : 'Interactive PBQs',
      vi ? 'Ghép cặp, kéo thả và điền khuyết. Mỗi phần làm đúng được tính điểm riêng.' : 'Match items, drag and drop, and fill in blanks. Get partial credit for each correct step.'],
    ['#/history', vi ? 'Lịch sử và kết quả' : 'History and results',
      vi ? 'Xem lại từng lần thi, tìm chủ đề cần ôn và thực hành lại những phần còn yếu.' : 'Review previous attempts, identify gaps and revisit topics that need more practice.'],
  ];
  return (
    <section className="home-wrap exam-guide">
      <div>
        <small>CCNA 200-301</small>
        <h2>{vi ? 'Kho đề và thi thử' : 'Practice and mock exams'}</h2>
        {features.map(([href, title, copy], i) => (
          <a href={href} key={href}>
            <span>0{i + 1}</span>
            <div><h3>{title}</h3><p>{copy}</p></div>
            <Arrow />
          </a>
        ))}
      </div>
      <div className="mock-preview">
        <div className="mock-options">
          {[false, true].map(long => <button key={String(long)} type="button" aria-pressed={full === long} onClick={() => setFull(long)}>
            {long ? (vi ? 'Đề đầy đủ' : 'Full exam') : (vi ? 'Đề nhanh' : 'Quick exam')}
          </button>)}
        </div>
        <div className="mock-facts" aria-live="polite">
          <span><strong>{full ? 100 : 20}</strong>{vi ? 'Câu hỏi' : 'Questions'}</span>
          <span><strong>{full ? 3 : 2}</strong>Lab CLI</span>
          <span><strong>{full ? 120 : 24}</strong>{vi ? 'Phút' : 'Minutes'}</span>
        </div>
        <p>{vi ? 'Cấu hình thiết bị xen kẽ câu hỏi lý thuyết. Xem điểm lab riêng khi nộp bài hoặc đăng nhập để thi đề kết hợp có tự động lưu.' : 'Configure devices between questions. Review separate lab scores on submission or sign in for mixed exams with autosave.'}</p>
        <a className="home-btn" href="#/exam">{vi ? 'Chọn đề thi' : 'Choose an exam'} <Arrow /></a>
        <div className="mock-tutor">
          <img src="./nori.svg" width="60" height="60" alt="" />
          <div><h3>{vi ? 'Ôn bài cùng Nori AI' : 'Study with Nori AI'}</h3>
          <p>{vi ? 'Kết nối API riêng để hỏi về đáp án và lỗi cấu hình khi luyện tập hoặc sau khi thi. AI tắt trong giờ thi.' : 'Connect your own API to discuss answers and configuration errors in practice or review. AI is off during timed exams.'}</p></div>
        </div>
      </div>
    </section>
  );
}

function LibraryGuide({ vi }: {vi:boolean}) {
  return <section className="home-library">
    <div className="home-wrap">
      <div>
        <h2>{vi ? 'Giáo trình OneNetLab' : 'OneNetLab textbooks'}</h2>
        <p>{librarySize(vi)}</p>
        <p>{vi ? 'Vừa đọc vừa gõ lệnh: console và bài lab mở ngay cạnh trang sách, hệ thống chấm kết quả tại chỗ. Đăng nhập để đọc và lưu trang.' :
          'Read and type side by side: a console and graded labs open next to the page. Sign in to read and keep your place.'}</p>
        <a className="home-btn home-outline" href="#/textbooks"><Glyph name="book" size={20}/>{vi?'Mở thư viện':'Open library'} <Arrow/></a>
      </div>
      <TermShelf vi={vi}/>
    </div>
  </section>
}

function Hero({ vi }: { vi: boolean }) {
  const highlights = [
    [
      '#/courses',
      'M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1zM12 6v14',
      vi ? '8 chặng học' : '8 stages',
      vi ? 'Lộ trình từng bước' : 'Step-by-step path',
    ],
    ['#/labs', 'M2 4h20v16H2zM6 9l3 3-3 3m6 0h5', vi ? '157 bài lab' : '157 labs', vi ? 'Thực hành với CLI' : 'Hands-on CLI practice'],
    [
      '#/questions',
      'M19.5 14a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM10 2h4m-2 0v4m0 8 3-3m3-3 2-2',
      vi ? '246 câu hỏi' : '246 questions',
      vi ? 'Luyện đề song ngữ' : 'Bilingual practice',
    ],
    ['#/datacenter', 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5', t(vi ? 'vi' : 'en', 'navDatacenter'), vi ? 'Tủ rack 2D và 3D' : '2D and 3D racks'],
  ];
  return (
    <section className="home-hero">
      <HeroSlider vi={vi}>
        <p className="home-summary">{vi ? 'Học CCNA ngay trên trình duyệt. Đọc giáo trình, cấu hình router và switch trong lab rồi thử sức với đề thi có chấm điểm.' : 'Learn CCNA in your browser. Read the textbooks, configure routers and switches in guided labs, then try a scored mock exam.'}</p>
        <div className="home-actions">
          <a className="home-btn" href="#/labs/sl-dev-cli-001">
            {vi ? 'Bắt đầu lab đầu tiên' : 'Start your first lab'}
            <Arrow />
          </a>
          <a className="home-btn home-outline" href="#/">
            <Glyph name="cli" size={21} />
            {vi ? 'Mở mô phỏng' : 'Open Sandbox'}
          </a>
        </div>
        <a className="home-library-link" href="#/textbooks">
          <Glyph name="book" size={20}/>
          {vi ? 'Giáo trình · 3 kỳ' : 'Textbooks · 3 terms'}
          <Glyph name="chevron" size={15}/>
        </a>
      </HeroSlider>
      <div className="home-wrap">
        <div className="home-highlights">
          {highlights.map(([href, d, title, caption]) => (
            <a href={href} key={href}>
              <svg
                width="34"
                height="34"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={d} />
              </svg>
              <span>
                <strong>{title}</strong>
                {caption}
              </span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

function Tour({ vi }: { vi: boolean }) {
  const items = [
    {
      id: 'sandbox',
      icon: 'ip',
      label: t(vi ? 'vi' : 'en', 'navStudio'),
      href: '#/',
      action: vi ? 'Mở mô phỏng' : 'Open Sandbox',
      text: vi
        ? 'Kéo thiết bị vào sơ đồ, nối cáp và mở máy tính ảo để thử ping giữa hai mạng. Lưu thiết kế vào Lab của tôi để tiếp tục sau.'
        : 'Drag devices onto the canvas, cable them together and ping across networks from a virtual PC. Save your design in My Lab.',
    },
    {
      id: 'path',
      icon: 'files',
      label: vi ? 'Lộ trình CCNA' : 'CCNA path',
      href: '#/courses',
      action: vi ? 'Xem 8 chặng học' : 'Explore all 8 stages',
      text: vi
        ? 'Bắt đầu với dấu nhắc lệnh của switch. Học tiếp về VLAN, định tuyến, bảo mật và tự động hóa trước khi làm bài tổng hợp.'
        : 'Start at the switch prompt. Work through VLANs, routing, security and automation before taking on a capstone lab.',
    },
    {
      id: 'lab',
      icon: 'cli',
      label: vi ? 'Lab có hướng dẫn' : 'Guided labs',
      href: '#/labs',
      action: vi ? 'Chọn bài trong Kho Lab' : 'Browse the labs',
      text: vi
        ? 'Đọc mục tiêu, chọn thiết bị trên sơ đồ rồi nhập lệnh vào console. Kiểm tra từng mục để biết cấu hình nào cần sửa.'
        : 'Read the objectives, pick a device on the diagram and enter commands in the console. Check each objective to see what needs fixing.',
    },
    {
      id: 'exam',
      icon: 'edit',
      label: vi ? 'Luyện & Thi' : 'Practice & exams',
      href: '#/exam',
      action: vi ? 'Xem các đề thi' : 'Browse the exams',
      text: vi
        ? 'Ôn theo chủ đề hoặc đăng nhập để thi thử với cả trắc nghiệm và lab console. Máy chủ giữ giờ, tự lưu bài và chấm điểm.'
        : 'Practice by topic or sign in for a timed mix of questions and console labs. The server tracks time, saves your work and scores your attempt.',
    },
  ] as const;
  const [active, setActive] = useState(0);
  const current = items[active]!;
  const dialog = useRef<HTMLDialogElement>(null);
  const image = (
    <img
      loading="lazy"
      src={'./home/' + current.id + '.webp'}
      width="1440"
      height="900"
      alt={vi ? 'Giao diện ' + current.label : current.label + ' interface in Vietnamese'}
    />
  );
  return (
    <section className="home-wrap home-tour">
      <h2>
        {vi ? 'Khám phá' : 'Explore'} <BrandName />
      </h2>
      <div className="home-demo">
        <div className="home-picker">
          {items.map((item, i) => (
            <div key={item.id} className={i === active ? 'chosen' : ''}>
              <h3>
                <button type="button" onClick={() => setActive(i)} aria-expanded={i === active} aria-controls={'info-' + item.id}>
                  <Glyph name={item.icon} size={22} />
                  {item.label}
                  <Glyph name="chevron" size={18} />
                </button>
              </h3>
              <div id={'info-' + item.id} hidden={i !== active}>
                <p>{item.text}</p>
                <a href={item.href}>
                  {item.action}
                  <Arrow />
                </a>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="home-preview"
          aria-label={(vi ? 'Phóng to ' : 'Enlarge ') + current.label}
          onClick={() => dialog.current?.showModal()}
        >
          {image}
          <span>
            <Glyph name="expand" size={20} />
          </span>
        </button>
      </div>
      <dialog ref={dialog} aria-label={current.label} onClick={() => dialog.current?.close()}>
        {image}
        <button type="button" aria-label={vi ? 'Đóng' : 'Close'}>
          <Glyph name="close" size={22} />
        </button>
      </dialog>
    </section>
  );
}

function Faq({ vi }: { vi: boolean }) {
  const questions: [string, string][] = vi
    ? [
        [
          'Tôi chưa biết cấu hình mạng, nên bắt đầu từ đâu?',
          'Mở bài lab đầu tiên để làm quen với dấu nhắc lệnh, cách xem trợ giúp và chuyển chế độ trên switch. Sau đó bạn có thể học theo từng chặng trong lộ trình CCNA.',
        ],
        [
          'Tôi cần chuẩn bị thiết bị gì?',
          'Bạn chỉ cần trình duyệt. Router, switch và máy tính trong lab đều được mô phỏng. Dùng máy tính có bàn phím sẽ thuận tiện hơn khi nhập lệnh và xem sơ đồ.',
        ],
        [
          'Khi nào tôi cần đăng nhập?',
          'Bạn có thể thử mô phỏng và làm lab với tư cách khách. Đăng nhập để đọc giáo trình, đồng bộ tiến độ, lưu lab cá nhân và thi đề kết hợp trắc nghiệm với console.',
        ],
        [
          'OneNetLab có phải kỳ thi CCNA chính thức không?',
          'OneNetLab là nền tảng học và thi thử độc lập. Điểm thi thử giúp bạn xác định nội dung cần ôn tập và không dùng để cấp chứng chỉ.',
        ],
      ]
    : [
        [
          'Where should I start as a beginner?',
          'Open the first lab to learn the switch prompt, get help and switch modes. Then follow the CCNA path one stage at a time.',
        ],
        [
          'What equipment do I need?',
          'You only need a browser. Routers, switches and PCs are simulated. A computer with a keyboard makes it easier to enter commands and read diagrams.',
        ],
        [
          'When do I need to sign in?',
          'You can use Sandbox and practice labs as a guest. Sign in to read textbooks, sync progress, save projects and take mixed exams with console tasks.',
        ],
        [
          'Is this an official CCNA exam?',
          'OneNetLab is an independent learning and practice platform. Scores help you decide what to review and do not count toward certification.',
        ],
      ];
  return (
    <section className="home-wrap home-faq">
      <h2>{vi ? 'Câu hỏi thường gặp' : 'Frequently asked questions'}</h2>
      <div>
        {questions.map(([q, a]) => (
          <details key={q}>
            <summary>
              <span>{brandText(q)}</span>
              <Glyph name="plus" size={21} />
            </summary>
            <p>{brandText(a)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Footer({ vi, signedIn }: { vi: boolean; signedIn: boolean }) {
  const groups = [
    {
      title: vi ? 'Học & Lab' : 'Learn & labs',
      links: [
        ['#/courses', vi ? 'Lộ trình CCNA' : 'CCNA path'],
        ['#/textbooks', vi ? 'Giáo trình' : 'Textbooks'],
        ['#/labs', vi ? 'Kho Lab' : 'Labs'],
        ['#/my-labs', t(vi ? 'vi' : 'en', 'navPersonal')],
      ],
    },
    {
      title: vi ? 'Luyện & Thi' : 'Practice & exams',
      links: [
        ['#/questions', vi ? 'Kho câu hỏi' : 'Questions'],
        ['#/pbq', vi ? 'Thực hành PBQ' : 'PBQ practice'],
        ['#/exam', vi ? 'Thi thử' : 'Mock exams'],
        ['#/history', vi ? 'Lịch sử thi' : 'Exam history'],
      ],
    },
    {
      title: vi ? 'Không gian làm việc' : 'Workspace',
      links: [
        ['#/dashboard', vi ? 'Tổng quan' : 'Overview'],
        ['#/', t(vi ? 'vi' : 'en', 'navStudio')],
        ['#/datacenter', t(vi ? 'vi' : 'en', 'navDatacenter')],
        signedIn ? ['#/account', vi ? 'Tài khoản' : 'Account'] : ['#/login', vi ? 'Đăng nhập' : 'Sign in'],
      ],
    },
  ];
  return (
    <footer className="home-footer">
      <div className="home-wrap">
        <div className="home-directory">
          <div>
            <Brand />
            <p>
              {vi ? 'Nền tảng mô phỏng mạng và luyện thi CCNA trên trình duyệt.' : 'Network simulation and CCNA practice in your browser.'}
            </p>
          </div>
          {groups.map(({ title, links }) => (
            <div key={title}>
              <h3>{title}</h3>
              {links.map(([href, name]) => (
                <a key={href} href={href}>
                  {name}
                </a>
              ))}
            </div>
          ))}
        </div>
        <div className="home-legal">
          <span>
            © {new Date().getFullYear()} <BrandName />
          </span>
          <a href="./terms">{vi ? 'Điều khoản sử dụng' : 'Terms of use'}</a>
          <a href="./privacy">{vi ? 'Chính sách bảo mật' : 'Privacy policy'}</a>
        </div>
      </div>
    </footer>
  );
}

export function Home() {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const signedIn = useAuth((s) => !!s.user);
  return (
    <div className="cnet-home">
      <SiteHeader />
      <main>
        <Hero vi={vi} />
        <LibraryGuide vi={vi} />
        <ExamGuide vi={vi} />
        <Tour vi={vi} />
        <section className="home-dc">
          <img loading="lazy" src="./home/data-center.webp" alt="" width="1672" height="941" />
          <div className="home-wrap">
            <h2>{vi ? 'Từ sơ đồ đến tủ rack' : 'From diagram to rack'}</h2>
            <p>
              {vi
                ? 'Vào trung tâm dữ liệu để bố trí thiết bị theo từng vị trí U, nối cáp giữa các cổng và kiểm tra mặt trước, mặt sau của tủ ở chế độ 2D hoặc 3D.'
                : 'Step into the Data Center to place devices by rack unit, cable individual ports and inspect the front and rear of each rack in 2D or 3D.'}
            </p>
            <a className="home-btn home-outline" href="#/datacenter">
              <Glyph name="cube" size={20} />
              {vi ? 'Mở trung tâm dữ liệu' : 'Open Data Center'}
            </a>
          </div>
        </section>
        <Faq vi={vi} />
      </main>
      <Footer vi={vi} signedIn={signedIn} />
    </div>
  );
}
