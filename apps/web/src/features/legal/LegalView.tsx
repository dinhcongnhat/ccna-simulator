import { useEffect } from 'react';
import { useUiPrefs } from '../../i18n/locale';
import { BrandMark, BrandName, brandText } from '../../components/BrandLogo';

/** Version shown on the pages; keep in step with ACADEMY_TERMS_VERSION on the API. */
export const TERMS_VERSION = (import.meta.env.VITE_TERMS_VERSION as string | undefined) ?? '2026-12-21';
const ENTITY = (import.meta.env.VITE_LEGAL_ENTITY as string | undefined) ?? 'OneNetLab';
const CONTACT = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

interface Section {
  title: string;
  body: (string | string[])[];
}

function termsVi(): Section[] {
  return [
    {
      title: '1. Phạm vi áp dụng',
      body: [
        `Điều khoản này điều chỉnh việc bạn truy cập và sử dụng nền tảng ${ENTITY} (trang web, phòng Lab mô phỏng, ngân hàng câu hỏi, thi thử, My Lab và các dịch vụ liên quan). Khi tạo tài khoản, đăng nhập bằng Google hoặc tiếp tục sử dụng dịch vụ, bạn xác nhận đã đọc và đồng ý với Điều khoản này cùng Chính sách bảo mật.`,
      ],
    },
    {
      title: '2. Tài khoản',
      body: [
        [
          'Bạn cung cấp thông tin chính xác khi đăng ký và chịu trách nhiệm bảo mật mật khẩu cũng như mọi hoạt động diễn ra dưới tài khoản của mình.',
          'Mỗi người chỉ sử dụng tài khoản của chính mình; không chia sẻ, mua bán hoặc chuyển nhượng tài khoản.',
          'Thông báo ngay cho chúng tôi nếu phát hiện truy cập trái phép.',
          'Chúng tôi có thể tạm khóa hoặc chấm dứt tài khoản vi phạm Điều khoản này.',
        ],
      ],
    },
    {
      title: '3. Sử dụng hợp lệ',
      body: [
        'Bạn đồng ý không:',
        [
          'Tấn công, dò quét, làm quá tải hoặc tìm cách vượt qua cơ chế bảo mật, giới hạn truy cập của hệ thống.',
          'Dùng công cụ tự động thu thập dữ liệu, câu hỏi hoặc nội dung bài Lab khi chưa được phép.',
          'Gian lận trong thi thử/chấm điểm, hoặc can thiệp vào kết quả của người khác.',
          'Tải lên nội dung vi phạm pháp luật, xâm phạm quyền sở hữu trí tuệ hoặc quyền riêng tư của người khác.',
        ],
        'Phòng Lab là môi trường mô phỏng chạy trong trình duyệt: không có thiết bị thật, không gửi lưu lượng ra mạng bên ngoài.',
      ],
    },
    {
      title: '4. Nội dung do bạn tạo (My Lab)',
      body: [
        'Bạn giữ quyền đối với topology, cấu hình và ghi chú bạn tạo trong My Lab. Bạn cấp cho chúng tôi quyền lưu trữ, sao lưu và hiển thị nội dung đó cho chính bạn nhằm vận hành dịch vụ. My Lab là riêng tư: người dùng khác không xem được trừ khi bạn chủ động chia sẻ hoặc xuất bản.',
        'Bạn chịu trách nhiệm đảm bảo mình có quyền với nội dung tải lên.',
      ],
    },
    {
      title: '5. Sở hữu trí tuệ',
      body: [
        `Mã nguồn, giao diện, bài giảng, câu hỏi và bài Lab do ${ENTITY} biên soạn thuộc quyền sở hữu của ${ENTITY} hoặc bên cấp phép. Một phần mã nguồn mô phỏng được phát hành theo giấy phép MIT và giữ nguyên thông báo bản quyền gốc.`,
        `${ENTITY} là nền tảng học tập độc lập, không liên kết, không được tài trợ hay chứng nhận bởi Cisco Systems, Inc. Cisco, CCNA và các nhãn hiệu liên quan thuộc về chủ sở hữu tương ứng. Kết quả thi thử không thay thế kỳ thi chính thức.`,
      ],
    },
    {
      title: '6. Tính năng AI (tùy chọn)',
      body: [
        'Trợ lý AI dùng khóa API do chính bạn cung cấp (BYOK). Khóa được gửi kèm từng yêu cầu và không được lưu trên máy chủ của chúng tôi. Câu trả lời của AI chỉ mang tính tham khảo; bạn tự chịu trách nhiệm khi áp dụng. Việc sử dụng nhà cung cấp AI tuân theo điều khoản của nhà cung cấp đó. Trợ lý AI bị vô hiệu hóa trong chế độ thi.',
      ],
    },
    {
      title: '7. Tính sẵn sàng và giới hạn trách nhiệm',
      body: [
        'Dịch vụ được cung cấp theo hiện trạng. Chúng tôi nỗ lực duy trì hoạt động ổn định nhưng không cam kết dịch vụ luôn liên tục, không lỗi. Trong phạm vi pháp luật cho phép, chúng tôi không chịu trách nhiệm đối với thiệt hại gián tiếp phát sinh từ việc sử dụng hoặc không thể sử dụng dịch vụ. Hãy xuất (export) các bài My Lab quan trọng để tự sao lưu.',
      ],
    },
    {
      title: '8. Thay đổi điều khoản',
      body: [
        'Chúng tôi có thể cập nhật Điều khoản khi dịch vụ thay đổi. Phiên bản mới có hiệu lực kể từ ngày công bố trên trang này; với thay đổi quan trọng, chúng tôi sẽ thông báo trong ứng dụng. Việc tiếp tục sử dụng sau ngày hiệu lực đồng nghĩa với việc chấp nhận phiên bản mới.',
      ],
    },
    {
      title: '9. Luật áp dụng và liên hệ',
      body: [
        'Điều khoản được điều chỉnh bởi pháp luật nước Cộng hòa Xã hội Chủ nghĩa Việt Nam. Tranh chấp được ưu tiên giải quyết bằng thương lượng.',
        CONTACT ? `Liên hệ: ${CONTACT}` : 'Liên hệ: qua kênh hỗ trợ được công bố trên trang web.',
      ],
    },
  ];
}

function termsEn(): Section[] {
  return [
    {
      title: '1. Scope',
      body: [
        `These Terms govern your access to and use of ${ENTITY} (website, simulated labs, question bank, mock exams, My Lab and related services). By creating an account, signing in with Google or continuing to use the service you confirm that you have read and agree to these Terms and the Privacy Policy.`,
      ],
    },
    {
      title: '2. Accounts',
      body: [
        [
          'Provide accurate information and keep your password secure; you are responsible for activity under your account.',
          'Use only your own account; do not share, sell or transfer it.',
          'Tell us promptly about any unauthorised access.',
          'We may suspend or close accounts that breach these Terms.',
        ],
      ],
    },
    {
      title: '3. Acceptable use',
      body: [
        'You agree not to:',
        [
          'Attack, scan, overload or try to bypass the security or rate limits of the service.',
          'Scrape data, questions or lab content with automated tools without permission.',
          'Cheat in mock exams or grading, or interfere with other users’ results.',
          'Upload unlawful content or content that infringes others’ intellectual property or privacy.',
        ],
        'Labs are simulations running in your browser: no real devices, and no traffic is sent to outside networks.',
      ],
    },
    {
      title: '4. Your content (My Lab)',
      body: [
        'You keep your rights in the topologies, configurations and notes you create in My Lab. You grant us the right to store, back up and display that content to you in order to run the service. My Lab is private: other users cannot see it unless you share or publish it.',
        'You are responsible for having the rights to anything you upload.',
      ],
    },
    {
      title: '5. Intellectual property',
      body: [
        `Code, interface, lessons, questions and labs written by ${ENTITY} belong to ${ENTITY} or its licensors. Parts of the simulation code are released under the MIT licence and keep their original copyright notices.`,
        `${ENTITY} is an independent learning platform, not affiliated with, sponsored or certified by Cisco Systems, Inc. Cisco, CCNA and related marks belong to their owners. Mock exam results do not replace the official exam.`,
      ],
    },
    {
      title: '6. AI features (optional)',
      body: [
        'The AI assistant uses an API key you provide (BYOK). The key travels with each request and is not stored on our servers. AI answers are for reference only. Your use of an AI provider is subject to that provider’s terms. The assistant is disabled in exam mode.',
      ],
    },
    {
      title: '7. Availability and liability',
      body: [
        'The service is provided as is. We work to keep it available but do not promise uninterrupted or error-free operation. To the extent permitted by law we are not liable for indirect losses arising from use of, or inability to use, the service. Export important My Lab work to keep your own backup.',
      ],
    },
    {
      title: '8. Changes',
      body: [
        'We may update these Terms as the service changes. A new version takes effect when published here; for material changes we will notify you in the app. Continuing to use the service after that date means you accept the new version.',
      ],
    },
    {
      title: '9. Governing law and contact',
      body: [
        'These Terms are governed by the laws of the Socialist Republic of Vietnam. Disputes will first be resolved by negotiation.',
        CONTACT ? `Contact: ${CONTACT}` : 'Contact: through the support channel published on the website.',
      ],
    },
  ];
}

function privacyVi(): Section[] {
  return [
    {
      title: '1. Dữ liệu chúng tôi thu thập',
      body: [
        [
          'Thông tin tài khoản: email, tên hiển thị, mật khẩu (chỉ lưu dạng băm, không lưu bản rõ).',
          'Khi đăng nhập bằng Google: mã định danh tài khoản Google, email đã xác minh, tên và ảnh đại diện. Chúng tôi không nhận mật khẩu Google của bạn.',
          'Dữ liệu học tập: bài My Lab, các phiên bản và lịch sử thao tác, kết quả thi thử, bài nộp Lab, tiến độ bài học.',
          'Dữ liệu kỹ thuật: địa chỉ IP và thời điểm đăng nhập phục vụ bảo mật, chống lạm dụng và nhật ký kiểm toán.',
        ],
      ],
    },
    {
      title: '2. Mục đích xử lý',
      body: [
        [
          'Tạo và quản lý tài khoản, xác thực đăng nhập.',
          'Lưu và đồng bộ My Lab, tiến độ và kết quả của bạn.',
          'Bảo vệ hệ thống: giới hạn tần suất, phát hiện đăng nhập bất thường, nhật ký kiểm toán.',
          'Gửi email cần thiết (ví dụ liên kết đặt lại mật khẩu). Chúng tôi không gửi quảng cáo khi chưa có sự đồng ý của bạn.',
        ],
      ],
    },
    {
      title: '3. Cơ sở xử lý',
      body: [
        'Chúng tôi xử lý dữ liệu cá nhân trên cơ sở sự đồng ý của bạn khi đăng ký/đăng nhập và để thực hiện dịch vụ bạn yêu cầu, phù hợp với Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân và các quy định liên quan.',
      ],
    },
    {
      title: '4. Chia sẻ dữ liệu',
      body: [
        'Chúng tôi không bán dữ liệu cá nhân. Dữ liệu chỉ được chia sẻ với:',
        [
          'Google, khi bạn chọn đăng nhập bằng Google (theo chính sách của Google).',
          'Nhà cung cấp hạ tầng (máy chủ, cơ sở dữ liệu, gửi email) hoạt động theo chỉ dẫn của chúng tôi.',
          'Nhà cung cấp AI mà bạn tự chọn khi dùng trợ lý AI (chỉ nội dung bạn gửi).',
          'Cơ quan nhà nước có thẩm quyền khi pháp luật yêu cầu.',
        ],
      ],
    },
    {
      title: '5. Lưu trữ và bảo mật',
      body: [
        'Dữ liệu được truyền qua HTTPS. Mật khẩu được băm bằng PBKDF2; mã đặt lại mật khẩu chỉ lưu dạng băm và hết hạn sau 30 phút. Phiên đăng nhập dùng mã JWT có thời hạn. Dữ liệu tài khoản được lưu trong thời gian tài khoản còn hoạt động; nhật ký kiểm toán được lưu để phục vụ an ninh.',
        'Khi dùng chế độ khách (không đăng nhập), dữ liệu Lab chỉ nằm trong bộ nhớ trình duyệt (localStorage/IndexedDB) của bạn.',
      ],
    },
    {
      title: '6. Quyền của bạn',
      body: [
        [
          'Xem và cập nhật thông tin tài khoản trong trang Tài khoản.',
          'Xuất (export) hoặc xóa các bài My Lab bất kỳ lúc nào.',
          'Rút lại sự đồng ý, yêu cầu xóa tài khoản và dữ liệu liên quan qua kênh liên hệ.',
          'Khiếu nại về việc xử lý dữ liệu cá nhân theo quy định pháp luật.',
        ],
      ],
    },
    {
      title: '7. Cookie và lưu trữ cục bộ',
      body: [
        'Chúng tôi dùng lưu trữ cục bộ của trình duyệt để giữ phiên đăng nhập, ngôn ngữ, giao diện và dữ liệu Lab; và một cookie ngắn hạn (10 phút, HttpOnly) để chống giả mạo trong quá trình đăng nhập Google. Chúng tôi không dùng cookie quảng cáo của bên thứ ba.',
      ],
    },
    {
      title: '8. Liên hệ',
      body: [
        CONTACT
          ? `Mọi yêu cầu về dữ liệu cá nhân xin gửi tới: ${CONTACT}`
          : 'Mọi yêu cầu về dữ liệu cá nhân xin gửi qua kênh hỗ trợ được công bố trên trang web.',
      ],
    },
  ];
}

function privacyEn(): Section[] {
  return [
    {
      title: '1. Data we collect',
      body: [
        [
          'Account data: email, display name and password (stored only as a hash).',
          'With Google sign-in: your Google account ID, verified email, name and profile picture. We never receive your Google password.',
          'Learning data: My Lab topologies, versions and history, mock exam results, lab submissions and lesson progress.',
          'Technical data: IP address and sign-in times, for security, abuse prevention and audit logs.',
        ],
      ],
    },
    {
      title: '2. Why we use it',
      body: [
        [
          'To create and manage your account and authenticate you.',
          'To store and sync your My Lab work, progress and results.',
          'To protect the service: rate limits, unusual sign-in detection and audit logs.',
          'To send necessary email such as password reset links. No marketing without your consent.',
        ],
      ],
    },
    {
      title: '3. Legal basis',
      body: [
        'We process personal data on the basis of your consent when you register or sign in and to provide the service you request, in line with Vietnam’s Decree 13/2023/ND-CP on personal data protection and related rules.',
      ],
    },
    {
      title: '4. Sharing',
      body: [
        'We do not sell personal data. We share it only with:',
        [
          'Google, when you choose Google sign-in (under Google’s policies).',
          'Infrastructure providers (hosting, database, email) acting on our instructions.',
          'The AI provider you choose when using the AI assistant (only what you send).',
          'Competent authorities where the law requires.',
        ],
      ],
    },
    {
      title: '5. Retention and security',
      body: [
        'Data travels over HTTPS. Passwords are hashed with PBKDF2; reset codes are stored hashed and expire after 30 minutes. Sessions use time-limited JWTs. Account data is kept while the account is active; audit logs are kept for security.',
        'As a guest (not signed in), lab data stays only in your browser storage (localStorage/IndexedDB).',
      ],
    },
    {
      title: '6. Your rights',
      body: [
        [
          'View and update your account details on the Account page.',
          'Export or delete any My Lab item at any time.',
          'Withdraw consent and request deletion of your account and data via the contact channel.',
          'Complain about the processing of your personal data as provided by law.',
        ],
      ],
    },
    {
      title: '7. Cookies and local storage',
      body: [
        'We use browser storage to keep your session, language, theme and lab data, and a short-lived (10 minutes, HttpOnly) cookie to prevent forgery during Google sign-in. We do not use third-party advertising cookies.',
      ],
    },
    {
      title: '8. Contact',
      body: [
        CONTACT
          ? `Send any personal data request to: ${CONTACT}`
          : 'Send any personal data request through the support channel published on the website.',
      ],
    },
  ];
}

export function LegalView({ doc }: { doc: 'terms' | 'privacy' }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const setLocale = useUiPrefs((s) => s.setLocale);
  const sections = doc === 'terms' ? (isVi ? termsVi() : termsEn()) : isVi ? privacyVi() : privacyEn();
  const title = doc === 'terms' ? (isVi ? 'Điều khoản sử dụng' : 'Terms of Use') : isVi ? 'Chính sách bảo mật' : 'Privacy Policy';

  useEffect(() => {
    document.title = `${title} · OneNetLab`;
    return () => {
      document.title = 'OneNetLab';
    };
  }, [title]);

  return (
    <div className="legal-screen">
      <header className="legal-topbar">
        <a href="./#/home" className="auth-brand-link" aria-label="OneNetLab">
          <BrandMark size={60} />
          <BrandName />
        </a>
        <span className="tb-spacer" />
        <button type="button" className="btn-sm" onClick={() => setLocale(isVi ? 'en' : 'vi')}>
          {isVi ? 'English' : 'Tiếng Việt'}
        </button>
        <a href="./#/dashboard" className="btn-sm">
          ← {isVi ? 'Về ứng dụng' : 'Back to app'}
        </a>
      </header>
      <article className="legal-page" aria-labelledby="legal-title">
        <nav className="legal-tabs" aria-label={isVi ? 'Văn bản pháp lý' : 'Legal documents'}>
          <a href="./terms" aria-current={doc === 'terms' ? 'page' : undefined}>
            {isVi ? 'Điều khoản sử dụng' : 'Terms of Use'}
          </a>
          <a href="./privacy" aria-current={doc === 'privacy' ? 'page' : undefined}>
            {isVi ? 'Chính sách bảo mật' : 'Privacy Policy'}
          </a>
        </nav>
        <header>
          <h1 id="legal-title">{title}</h1>
          <p className="muted">
            {isVi ? 'Phiên bản' : 'Version'} {TERMS_VERSION} · {brandText(ENTITY)}
          </p>
        </header>
        {sections.map((s) => (
          <section key={s.title}>
            <h2>{s.title}</h2>
            {s.body.map((b, i) =>
              Array.isArray(b) ? (
                <ul key={i}>
                  {b.map((li) => (
                    <li key={li}>{brandText(li)}</li>
                  ))}
                </ul>
              ) : (
                <p key={i}>{brandText(b)}</p>
              ),
            )}
          </section>
        ))}
      </article>
      <footer className="auth-footer">
        <span>
          © {new Date().getFullYear()} {brandText(ENTITY)}
        </span>
      </footer>
    </div>
  );
}
