type Section = [string, string, ...[string, string][]];
const contact: Section = [
  'Liên hệ và gửi yêu cầu',
  'Contact and requests',
  [
    'Khi cần hỗ trợ, hãy nêu email tài khoản, tính năng liên quan, thời điểm xảy ra sự việc và kết quả bạn mong muốn. Nếu cần kiểm tra một bài thi, hãy thêm tên đề và mã lượt thi nếu có. Che thông tin của người khác trên ảnh chụp.',
    'Include your account email, the feature involved, when the issue occurred and the outcome you want. For an exam review, include the paper title and attempt ID if available. Redact other people’s information from screenshots.',
  ],
  [
    'Quản trị viên có thể cần xác minh bạn là chủ tài khoản trước khi cung cấp hoặc thay đổi dữ liệu. Không gửi mật khẩu, mã xác thực, mã khôi phục, khóa API hoặc tệp cấu hình có bí mật.',
    'An administrator may need to verify account ownership before disclosing or changing records. Never send passwords, authentication codes, recovery codes, API keys or configuration files containing secrets.',
  ],
];

export const policies: Record<'terms' | 'privacy', Section[]> = {
  terms: [
    [
      'Phạm vi sử dụng',
      'Scope of use',
      [
        'Điều khoản áp dụng khi bạn truy cập trang web, học giáo trình, thực hành mô phỏng, lưu bài lab hoặc làm bài thi thử. Hãy đọc cả Chính sách bảo mật trước khi tạo tài khoản hoặc chọn đăng nhập bằng Google.',
        'These terms cover the website, textbooks, simulations, saved labs and practice exams. Read the Privacy Policy before creating an account or choosing Google sign-in.',
      ],
      [
        'Bạn có thể khám phá mô phỏng và một số bài luyện với tư cách khách. Đọc giáo trình, đồng bộ tiến độ và thi trực tuyến cần tài khoản. Quyền truy cập từng nội dung có thể phụ thuộc vào vai trò và trạng thái xuất bản.',
        'Guests can explore the simulator and selected exercises. Reading textbooks, syncing progress and taking online exams require an account. Access to individual materials can depend on your role and publication status.',
      ],
    ],
    [
      'Tài khoản và đăng nhập',
      'Accounts and sign-in',
      [
        'Dùng địa chỉ email mà bạn kiểm soát, giữ thông tin chính xác và chỉ sử dụng tài khoản của mình. Không bán, cho mượn hoặc chia sẻ tài khoản, mã đăng nhập hay liên kết đặt lại mật khẩu.',
        'Use an email address you control, keep details accurate and use only your own account. Do not sell, lend or share accounts, sign-in codes or password reset links.',
      ],
      [
        'Nếu email đã xác minh của Google trùng với tài khoản có sẵn chưa liên kết, hệ thống có thể liên kết hai cách đăng nhập. Trên máy dùng chung, hãy bỏ chọn ghi nhớ đăng nhập và đăng xuất khi kết thúc. Báo ngay cho quản trị viên nếu nghi ngờ có người truy cập trái phép.',
        'A verified Google email matching an existing unlinked account may link the two sign-in methods. On shared devices, disable persistent sign-in and sign out when finished. Report suspected unauthorized access to an administrator promptly.',
      ],
    ],
    [
      'Giáo trình và quyền tác giả',
      'Textbooks and copyright',
      [
        'Học viên được đọc tài liệu đã cấp quyền trong trình xem để tự học. Không chia sẻ tài khoản để người khác tải sách, trích xuất hàng loạt, đăng lại, bán hoặc phân phối bản sao trái phép. Tôn trọng thông báo bản quyền trên từng tài liệu và các ngoại lệ do pháp luật quy định.',
        'Learners may read authorized materials in the viewer for personal study. Do not share accounts to enable downloads, extract content in bulk, republish, sell or distribute unauthorized copies. Respect each work’s copyright notices and applicable legal exceptions.',
      ],
      [
        'Tác giả và bên cấp phép giữ quyền đối với giáo trình, hình ảnh, câu hỏi, phần mềm và bài lab của họ. Các thành phần mã nguồn mở vẫn tuân theo giấy phép tương ứng, bao gồm MIT. Khi báo cáo vi phạm, vui lòng cung cấp đường dẫn, trang và thông tin về quyền của bạn.',
        'Authors and licensors retain rights in their textbooks, artwork, questions, software and labs. Open-source components retain their licenses, including MIT. To report an infringement, include the URL, page and information about your rights.',
      ],
    ],
    [
      'Mô phỏng và Lab của tôi',
      'Simulation and My Lab',
      [
        'Lệnh và gói tin trong bài lab được mô phỏng. Thiết bị thật có thể xử lý khác tùy phiên bản và cấu hình. Chỉ thử thay đổi trên mạng thật khi có thẩm quyền và có phương án khôi phục.',
        'Commands and packets in labs are simulated. Physical equipment may behave differently depending on its version and configuration. Make changes on real networks only with authorization and a recovery plan.',
      ],
      [
        'Bạn giữ quyền với sơ đồ, ghi chú và cấu hình do mình tạo. Bạn cho phép hệ thống lưu, sao lưu, xử lý và hiển thị chúng để cung cấp dịch vụ. Chỉ tải lên dữ liệu bạn có quyền sử dụng. Dùng địa chỉ và thông tin đăng nhập giả lập. Xuất bản sao riêng trước khi xóa bài hoặc đổi thiết bị.',
        'You retain rights to diagrams, notes and configurations you create. You allow storage, backup, processing and display to deliver the service. Upload only data you have permission to use. Use sample addresses and credentials. Export a backup before deleting work or changing devices.',
      ],
    ],
    [
      'Luyện tập, thi thử và chấm điểm',
      'Practice, exams and grading',
      [
        'Đọc quy tắc, thời lượng và cách điều hướng của đề trước khi bắt đầu. Với bài thi trực tuyến có đồng hồ máy chủ, đóng tab không dừng thời gian. Khi mất mạng, thao tác chưa gửi có thể chưa được lưu. Mở lại lượt thi sớm và kiểm tra trạng thái trước khi nộp.',
        'Check the rules, duration and navigation before starting. Closing a tab does not pause the server timer for online exams. Unsynced work may be lost during an outage. Reopen the attempt promptly and check its status before submitting.',
      ],
      [
        'Hệ thống chấm theo đáp án và tiêu chí cấu hình của từng bài. Không sửa điểm, can thiệp tiến trình chấm, lấy đáp án trái phép hoặc làm thay người khác. Không sử dụng công cụ hỗ trợ mà quy tắc đề cấm. Nếu cho rằng kết quả sai, hãy gửi yêu cầu kiểm tra theo mục liên hệ.',
        'Scoring uses each item’s answer key or configuration checks. Do not change scores, interfere with grading, access unauthorized keys or take an exam for someone else. Follow the exam’s assistance rules. Report suspected grading errors using the contact section.',
      ],
    ],
    [
      'Trợ lý Nori AI',
      'Nori AI assistant',
      [
        'Trợ lý hỗ trợ ôn tập và bị tắt trong bài thi tính giờ. Hãy kiểm tra gợi ý bằng giáo trình và lab trước khi áp dụng. Phản hồi có thể thiếu thông tin hoặc không phù hợp với phiên bản thiết bị của bạn.',
        'The assistant supports study and is disabled during timed exams. Verify suggestions against the textbook and lab before using them. Responses may be incomplete or unsuitable for your device version.',
      ],
      [
        'Tài khoản đã đăng nhập có một số lượt hỏi miễn phí mỗi ngày; số lượt còn lại hiện trong khung chat và có thể thay đổi. Nếu kết nối nhà cung cấp riêng, bạn chịu trách nhiệm quản lý khóa API, hạn mức và chi phí theo thỏa thuận với họ. Nội dung bài đang mở được gửi kèm câu hỏi. Không nhập bí mật của tổ chức hoặc dữ liệu của người khác.',
        'Signed-in accounts have a number of free questions each day; the chat shows how many are left, and the number may change. When connecting your own provider, manage your API key, usage limits and costs under your agreement with that provider. The exercise you have open is sent with your question. Keep organizational secrets and other people’s data out of prompts.',
      ],
    ],
    [
      'Hành vi bị cấm và phân quyền',
      'Prohibited conduct and permissions',
      [
        'Không gây quá tải, dò quét, vượt kiểm soát truy cập, giả mạo danh tính hoặc can thiệp vào tài khoản, bài thi hay tài liệu của người khác. Không dùng công cụ tự động thu thập kho đề và tài liệu khi chưa được phép.',
        'Do not overload, probe or bypass access controls, impersonate people or tamper with their accounts, attempts or files. Do not automate collection of questions or materials without permission.',
      ],
      [
        'Việc nhập, duyệt và xuất bản đề dành cho quản trị viên. Người xuất bản phải kiểm tra nguồn, quyền sử dụng và đáp án. Không đưa đề thi bảo mật hoặc nội dung vi phạm quyền riêng tư lên hệ thống.',
        'Only administrators may import, review and publish exam papers. Publishers must check the source, rights and answers. Do not upload confidential exam content or materials violating privacy.',
      ],
    ],
    [
      'Gián đoạn, giới hạn và xử lý vi phạm',
      'Availability, limits and violations',
      [
        'Bảo trì, lỗi thiết bị hoặc gián đoạn mạng có thể ảnh hưởng đến phiên học. Dịch vụ được cung cấp theo hiện trạng. Trong phạm vi pháp luật cho phép, chúng tôi không chịu trách nhiệm về thiệt hại gián tiếp do gián đoạn dịch vụ. Các quyền bắt buộc theo luật vẫn được bảo đảm.',
        'Maintenance, device problems and network interruptions can affect a session. The service is provided as available. To the extent permitted by law, we exclude liability for indirect loss from service interruption. Mandatory legal rights remain unaffected.',
      ],
      [
        'Chúng tôi có thể giới hạn chức năng, tạm khóa hoặc chấm dứt quyền truy cập khi có vi phạm hoặc rủi ro bảo mật. Nếu cho rằng có nhầm lẫn, bạn có thể đề nghị quản trị viên xem xét và cung cấp thông tin liên quan.',
        'We may restrict features, suspend or end access for violations or security risks. If you believe a restriction was applied in error, ask an administrator for review and provide relevant details.',
      ],
    ],
    [
      'Tính độc lập và nhãn hiệu',
      'Independence and trademarks',
      [
        'OneNetLab là nền tảng học tập độc lập, không liên kết, được tài trợ hay chứng nhận bởi Cisco Systems, Inc. Cisco và CCNA là nhãn hiệu của chủ sở hữu tương ứng. Điểm thi thử chỉ để tự đánh giá và không có giá trị cấp chứng chỉ.',
        'OneNetLab is independent and is not affiliated with, sponsored or certified by Cisco Systems, Inc. Cisco and CCNA belong to their respective owners. Practice scores are for self-assessment and do not award certification.',
      ],
    ],
    [
      'Thay đổi và giải quyết tranh chấp',
      'Changes and disputes',
      [
        'Phiên bản và ngày cập nhật được ghi ở đầu trang. Khi điều khoản thay đổi đáng kể, chúng tôi sẽ thông báo trong ứng dụng. Hãy xem lại trước khi tiếp tục sử dụng. Điều khoản chịu sự điều chỉnh của pháp luật Việt Nam. Các bên ưu tiên trao đổi để giải quyết bất đồng và có thể yêu cầu cơ quan có thẩm quyền giải quyết theo luật.',
        'The version appears at the top of this page. We will announce material changes in the app. Review them before continuing. Vietnamese law governs these terms. We encourage discussion to resolve disputes and either party may seek resolution from a competent authority under applicable law.',
      ],
    ],
    contact,
  ],
  privacy: [
    [
      'Phạm vi và lựa chọn của bạn',
      'Scope and choices',
      [
        'Chính sách này giải thích dữ liệu phát sinh khi bạn truy cập OneNetLab, đọc giáo trình, thực hành lab, làm đề hoặc dùng Nori AI. Khi dùng thử với tư cách khách, bạn vẫn tạo ra dữ liệu kỹ thuật và một số kết quả được lưu trên trình duyệt.',
        'This policy explains what happens to data when you visit OneNetLab, read textbooks, practice labs, take exams or use Nori AI. Guest use still produces technical records and some results are saved in your browser.',
      ],
      [
        'Tài khoản cần thiết để đồng bộ giữa thiết bị và truy cập nội dung giới hạn. Bạn có thể dùng email và mật khẩu thay cho Google nếu đã thiết lập mật khẩu. Kết nối nhà cung cấp AI là tùy chọn.',
        'An account is needed for cross-device syncing and restricted content. You can use email and password instead of Google if you have set up a password. Connecting an AI provider is optional.',
      ],
    ],
    [
      'Tài khoản và đăng nhập Google',
      'Account and Google sign-in',
      [
        'Chúng tôi xử lý email, tên hiển thị, vai trò, trạng thái tài khoản, thời điểm tạo và đăng nhập, phiên bản điều khoản đã chấp nhận và mật khẩu dạng băm nếu có. Email cũng được dùng để gửi liên kết khôi phục khi tính năng này được bật.',
        'We process your email, display name, role, account status, creation and login times, accepted terms version and password hash if applicable. Email is also used for recovery links when enabled.',
      ],
      [
        'Khi bạn chọn Google, chúng tôi yêu cầu thông tin nhận dạng, email và hồ sơ cơ bản (openid, email, profile). Mã định danh, email đã xác minh, tên và ảnh giúp tạo, liên kết và hiển thị tài khoản. Email trùng khớp có thể liên kết với tài khoản chưa gắn Google. Chúng tôi không nhận mật khẩu Google hoặc yêu cầu đọc Gmail hay Drive.',
        'Google sign-in requests identity, email and basic profile scopes (openid, email, profile). Your identifier, verified email, name and picture help create, link and display your account. A matching email can link an existing account to Google. We do not receive your Google password or request Gmail or Drive access.',
      ],
    ],
    [
      'Giáo trình và tiến độ học',
      'Textbooks and progress',
      [
        'Để mở đúng trang đang đọc và vẽ biểu đồ trong hồ sơ, tài khoản lưu mã học phần, trang gần nhất, trang xa nhất đã mở, trạng thái hoàn thành và thời điểm cập nhật. Mở trang cuối đánh dấu học phần đã đọc. Dấu trang trong trình đọc được lưu riêng trên trình duyệt theo tài khoản và sách.',
        'To resume reading and display profile charts, your account stores module IDs, last and furthest pages opened, completion and update times. Opening the last page marks the module as read. Reader bookmarks are stored separately in the browser for each account and book.',
      ],
      [
        'Tiến độ còn có thể gồm bài học đã đánh dấu, kết quả câu hỏi ôn tập và trạng thái lab. Thay đổi chưa gửi có thể chờ đồng bộ trên thiết bị khi kết nối trở lại. Điểm tự luyện và kết quả thi do máy chủ chấm được quản lý riêng.',
        'Progress may include lesson bookmarks, practice question outcomes and lab milestones. Unsynced changes can wait on the device until connectivity returns. Practice results are kept separate from server-graded exam results.',
      ],
    ],
    [
      'Lab và dữ liệu thi',
      'Labs and assessment records',
      [
        'Lab của tôi có thể chứa sơ đồ, cấu hình, ghi chú, phiên bản đã lưu và lịch sử thao tác. Khi bạn nộp bài, máy chủ có thể xử lý cả lệnh CLI và cấu hình để kiểm tra mục tiêu lab. Không đưa thông tin đăng nhập thật vào bài mô phỏng.',
        'My Lab may contain diagrams, configurations, notes, saved versions and activity records. Submissions can include CLI commands and configurations for server grading. Keep production credentials out of simulated exercises.',
      ],
      [
        'Bài thi trực tuyến lưu lượt thi, thời gian, lựa chọn, thao tác, trạng thái nộp và điểm để bạn tiếp tục bài hoặc xem kết quả. Lịch sử thi nhanh và PBQ cục bộ có thể chỉ có trên trình duyệt đã sử dụng.',
        'Online exams store attempts, times, selections, actions, submission status and scores so you can resume or review. Local quick-exam and PBQ history may be available only in the browser where you practiced.',
      ],
    ],
    [
      'Trợ lý AI và khóa API',
      'AI assistant and API keys',
      [
        'Khi bạn hỏi Nori, câu hỏi được gửi kèm vài tin nhắn gần nhất và nội dung bài đang mở: đề, lựa chọn, trang giáo trình, sơ đồ, lệnh đã gõ và cấu hình, trong đó mật khẩu đã được che. Với lượt miễn phí, máy chủ chuyển dữ liệu này tới DeepInfra (Hoa Kỳ) để tạo câu trả lời, không kèm tên hay email của bạn. Với khóa API riêng, dữ liệu tới nhà cung cấp bạn chọn qua máy chủ của chúng tôi, hoặc thẳng tới mô hình trên máy của bạn. Chúng tôi không lưu câu hỏi, câu trả lời hay khóa API; chỉ đếm số lượt mỗi ngày theo tài khoản và theo mã băm của địa chỉ IP, và xóa sau 30 ngày.',
        'When you ask Nori, your question goes with the last few messages and the exercise you have open: the task, selected answers, textbook page, topology, typed commands and configuration, with passwords masked. For free questions our server passes this to DeepInfra (United States) to write the answer, without your name or email. With your own API key it goes to the provider you chose through our server, or straight to a model on your computer. We do not store questions, answers or API keys; we only count questions per day for each account and for a hash of the IP address, and delete the counts after 30 days.',
      ],
      [
        'Cấu hình và khóa có thể nằm trong bộ nhớ phiên hoặc bộ nhớ lâu dài của trình duyệt theo lựa chọn của bạn. Hãy xóa cấu hình trên máy dùng chung, thu hồi khóa tại nhà cung cấp nếu bị lộ và xem chính sách lưu trữ của họ trước khi gửi dữ liệu.',
        'Your settings and key can be stored for a tab session or persist in the browser according to your choice. Remove profiles on shared devices, revoke exposed keys at the provider and review its retention policy before sending data.',
      ],
    ],
    [
      'Cookie, bộ nhớ và nhật ký',
      'Cookies, browser storage and logs',
      [
        'Trình duyệt lưu ngôn ngữ, giao diện, bố cục đọc và dữ liệu thực hành. Chọn ghi nhớ đăng nhập sẽ lưu mã phiên trong bộ nhớ lâu dài thay vì bộ nhớ của tab. Khi đăng nhập Google, cookie HttpOnly tồn tại tối đa 10 phút để đối chiếu phiên xác thực. Chúng tôi không dùng cookie quảng cáo của bên thứ ba.',
        'The browser stores language, appearance, reading layout and practice data. Remembering sign-in stores the session token persistently instead of in tab storage. Google sign-in uses an HttpOnly cookie for up to ten minutes to check the login session. We do not use third-party advertising cookies.',
      ],
      [
        'Máy chủ OneNetLab thống kê lượt xem theo tên trang, website giới thiệu, ngôn ngữ và loại thiết bị. Trình duyệt giữ một mã ngẫu nhiên trong một ngày để phân biệt lượt truy cập. Máy chủ chỉ lưu mã băm của mã này và không liên kết với tài khoản.',
        'OneNetLab counts views by page name, referring website, language and device type. Your browser keeps a random ID for one day to distinguish visitors. Our server stores only a hash of this ID and does not link it to your account.',
      ],
      [
        'Khi website kết nối Google Analytics, trình duyệt mặc định gửi tín hiệu lượt xem cho Google mà không dùng cookie Analytics. Google có thể nhận tên trang, thông tin thiết bị và địa chỉ IP khi trình duyệt kết nối. Bạn có thể tắt Google Analytics hoặc cho phép dùng cookie _ga bên dưới. Lựa chọn này áp dụng cho trình duyệt hiện tại và không ảnh hưởng đến bộ đếm của OneNetLab.',
        'When Google Analytics is configured, your browser sends page view signals to Google without Analytics cookies by default. Google may receive the page name, device information and IP address as part of the connection. You can switch off Google Analytics or allow _ga cookies below. Your choice applies to this browser and does not affect the OneNetLab counter.',
      ],
      [
        'Các yêu cầu có thể tạo bản ghi địa chỉ IP, thời gian truy cập, trình duyệt, đường dẫn, trạng thái phản hồi và sự kiện bảo mật. Nhật ký giúp phát hiện lạm dụng, giới hạn tần suất và chẩn đoán lỗi. Xóa dữ liệu trang web có thể làm mất tiến độ chưa đồng bộ và dấu trang trên máy.',
        'Requests may record IP address, access times, browser, URL paths, response status and security events. Logs support abuse detection, rate limiting and diagnostics. Clearing site data can remove unsynced progress and local bookmarks.',
      ],
    ],
    [
      'Mục đích và cơ sở xử lý',
      'Purposes and grounds for processing',
      [
        'Chúng tôi sử dụng dữ liệu để thực hiện dịch vụ bạn yêu cầu, xác thực, lưu bài, chấm điểm, hỗ trợ, bảo vệ hệ thống và thực hiện nghĩa vụ pháp lý. Tùy mục đích và pháp luật áp dụng, việc xử lý dựa trên sự đồng ý, việc thực hiện thỏa thuận hoặc trường hợp khác được pháp luật cho phép.',
        'We use data to provide requested features, authenticate users, save work, grade submissions, offer support, secure the platform and meet legal duties. Depending on purpose and applicable law, processing relies on consent, performance of an agreement or another permitted ground.',
      ],
    ],
    [
      'Bên nhận và nơi xử lý',
      'Recipients and processing locations',
      [
        'Chúng tôi không bán dữ liệu cá nhân. Người có thẩm quyền quản trị có thể xử lý dữ liệu cần thiết để hỗ trợ và vận hành. Nhà cung cấp máy chủ, mạng, gửi thư và các dịch vụ bạn chọn như Google hoặc AI có thể nhận dữ liệu cần thiết cho chức năng tương ứng.',
        'We do not sell personal data. Authorized administrators may handle records as needed for support and operations. Hosting, network and email providers and services you choose, such as Google or an AI provider, may receive data required for their functions.',
      ],
      [
        'Tùy nhà cung cấp, dữ liệu có thể được xử lý ngoài Việt Nam và chịu chính sách riêng của họ. Chúng tôi có thể cung cấp dữ liệu cho cơ quan có thẩm quyền khi pháp luật yêu cầu.',
        'Depending on the provider, processing can occur outside Vietnam and be subject to its policies. We may disclose data to competent authorities when required by law.',
      ],
    ],
    [
      'Thời gian lưu và bảo vệ dữ liệu',
      'Retention and safeguards',
      [
        'Thông tin tài khoản, tiến độ và kết quả được lưu để phục vụ tài khoản đang hoạt động. Một số bản ghi bảo mật, bản sao lưu hoặc thông tin cần giải quyết tranh chấp có thể còn tồn tại sau khi xóa dữ liệu chính. Thời gian phụ thuộc mục đích và nghĩa vụ pháp lý. Tệp bạn đã xuất nằm ngoài hệ thống.',
        'Account information, progress and results support your active account. Security records, backups and information needed for disputes may remain after primary records are removed. Retention depends on purpose and legal duties. Exported files are outside the service.',
      ],
      [
        'Website sử dụng HTTPS, phân quyền và mã phiên có thời hạn. Mã khôi phục mật khẩu được lưu dạng băm và hết hạn sau 30 phút. Nếu nghi ngờ lộ thông tin, hãy đổi mật khẩu và liên hệ quản trị viên ngay.',
        'The website uses HTTPS, access controls and expiring sessions. Password reset tokens are stored as hashes and expire after 30 minutes. If you suspect unauthorized access, change your password and contact an administrator promptly.',
      ],
    ],
    [
      'Quyền và cách quản lý dữ liệu',
      'Your rights and controls',
      [
        'Trong Hồ sơ cá nhân, bạn có thể xem tiến độ và sửa tên hiển thị. Trong Lab của tôi, bạn có thể xuất hoặc xóa bài. Đăng xuất không xóa tài khoản. Ngắt kết nối trong tài khoản Google không tự xóa dữ liệu trên OneNetLab.',
        'Your profile lets you view progress and edit your display name. My Lab lets you export or delete work. Signing out does not delete your account. Removing access in Google does not erase records held by OneNetLab.',
      ],
      [
        'Theo pháp luật áp dụng, bạn có thể yêu cầu biết, truy cập, chỉnh sửa, cung cấp, xóa hoặc hạn chế xử lý dữ liệu, phản đối việc xử lý, rút lại sự đồng ý, khiếu nại hoặc yêu cầu bồi thường. Hãy nêu dữ liệu và phạm vi yêu cầu theo mục liên hệ. Một số chức năng có thể ngừng hoạt động nếu thiếu dữ liệu cần thiết.',
        'Subject to applicable law, you may request information, access, correction, a copy, deletion or restricted processing, object to processing, withdraw consent, complain or seek compensation. Specify the records and scope using the contact section. Some functions may become unavailable without required data.',
      ],
    ],
    [
      'Cập nhật chính sách',
      'Policy updates',
      [
        'Chúng tôi cập nhật chính sách khi tính năng hoặc cách xử lý dữ liệu thay đổi. Bạn có thể đối chiếu phiên bản ở đầu trang và yêu cầu giải thích về thay đổi ảnh hưởng đến mình.',
        'We update this policy as features or data practices change. Check the version at the top of the page and ask for clarification about changes affecting you.',
      ],
    ],
    contact,
  ],
};
