# Tích hợp CCNA V3

## Phạm vi đã kiểm tra ngày 23/12/2026

| Nguồn | Dữ liệu chạy trong OneNetLab | Phạm vi |
| --- | --- | --- |
| [Lộ trình](https://switchlab.dev/learning-paths/ccna) | 18 bài CLI, 44 bài chuyển mạch, 8 bài định tuyến | 70 bài có thể bắt đầu bằng phiên khách. 57 mục còn lại trong 127 liên kết lab và bài tổng hợp chỉ có xem trước. |
| Nền tảng mạng | 7 phần, 39 bài, 123 liên kết hoạt động, 196 câu tự kiểm tra và 39 câu OneNetLab | Có ghi chú tiếng Việt, tóm tắt gốc, 54 hoạt động có thêm ghi chú hoặc tình huống và các liên kết đến lab tương ứng. Phần mô phỏng từng bước của hoạt động gốc mở trên SwitchLab. |
| [Đề miễn phí](https://switchlab.dev/exams/ccna) | Một phiên khách mới gồm 71 câu chọn một, 17 câu chọn nhiều, 9 câu ghép và 3 console | 100 câu trong 120 phút. Chỉ đi tiếp. Nút chuyển câu khóa câu hiện tại sau khi lưu. Lượt cũ thiếu phiên lưu nên không nhập. |
| OneNetLab Mixed | 18 câu trắc nghiệm và 2 console | 20 câu trong 40 phút. Cho đánh dấu và quay lại. |
| Hệ thống hiện có | 87 lab gốc, Core 50, lab cá nhân, My Lab, kho câu hỏi, PBQ, thi thử | 13 bài OneNetLab đã có được chọn làm bài bổ sung ở chặng 5–8, không tính thêm vào tổng số lab. |

Tiếng Việt là mặc định. Các bài chuyển thể dùng tiêu đề và hướng dẫn tiếng Việt, có bản tiếng Anh. Đề miễn phí có câu dẫn tiếng Việt, 77 bộ lựa chọn và 8 nhóm dòng ghép được dịch. Địa chỉ, số, tên giao thức, dữ liệu JSON, lệnh và các trường kỹ thuật giữ nguyên. Ngữ cảnh gốc, giải thích sau thi và 196 câu tự kiểm tra từ nguồn vẫn bằng tiếng Anh. Lời giải và tiêu chí chấm console do OneNetLab triển khai lại trên engine hiện có. Bài quan sát dùng câu hỏi xác nhận, không kiểm tra từng phím bấm.

## Mô hình dữ liệu và luồng sử dụng

- Dùng `#/courses`, `#/courses/cli`, `#/courses/foundations`, `#/courses/switching`, `#/courses/routing`, `#/courses/services`, `#/courses/security`, `#/courses/automation`, `#/courses/capstone`. `#/labs` mở kho hiện tại. Tab SwitchLab có mã ổn định `sl-dev-*`. Xem trước dùng bản vẽ của PBQ và DeviceIcon hiện có.
- Khách học trên trình duyệt. Điểm lab lưu trong ProgressStore, trạng thái hoàn thành bài nền tảng lưu trong IndexedDB sau khi trả lời đúng cả hai nhóm. Ba phiên lab chuyển thể gần nhất được giữ trong bộ nhớ của tab khi đổi trang. Tải lại sẽ khởi tạo lại mạng thực hành. My Lab giữ cơ chế lưu và phiên bản riêng.
- `#/questions`, `#/pbq`, `#/exam`, `#/history` cùng thuộc Luyện & Thi. `#/exam/{uuid}` tải lượt thi hoặc kết quả của tài khoản. Lịch sử thi trên máy và lịch sử đề trộn trên máy chủ hiển thị riêng.
- Gọi `GET /api/v1/exams/templates`, `POST /api/v1/exams/attempts` với `templateId`, `GET /api/v1/exams/history`. Các thao tác trên lượt thi gồm GET lượt, PUT `answers`, PUT `items/{itemId}/lab`, POST `next`, POST `submit` và GET `result`. Không truyền đáp án, giải thích hay rubric trước khi nộp.
- Máy chủ lưu bản đề cố định trong cột JSON sẵn có của ExamAttempt, phân biệt bằng templateId. Lượt cũ tiếp tục dùng danh sách GUID. Phiên bản, người sở hữu, hạn và vị trí câu được xác minh khi ghi. Đề trộn cần API, DB và grader tương thích. Không cần chuyển đổi bảng. Đề đã khởi tạo dùng phiên bản 1 của các kịch bản CLI, khi thay đổi kịch bản phải cấp phiên bản mới.
- Máy chủ tính giờ và từ chối sửa sau hạn. Tác vụ nền kiểm tra lượt hết hạn mỗi 20 giây. Khi grader không trả được kết quả, không ghi điểm giả và có thể thử nộp lại. Lệnh chưa được máy chủ xác nhận trước hạn có thể không được tính. Chỉ sử dụng dữ liệu mô phỏng, không nhập thông tin đăng nhập thật.
- Grader chạy lại tối đa 500 lệnh, 256 ký tự mỗi dòng cho từng console trong worker Node có giới hạn 10 giây. Mỗi câu tối đa 1 điểm, nhiều lựa chọn phải đúng trọn bộ, ghép cặp tính theo từng dòng, lab tính theo từng tiêu chí. Quy đổi thang 300–1000, ngưỡng đạt 825 theo quy tắc nội bộ. Không dùng để suy ra điểm thi chứng chỉ chính thức.
- Khi cần quay lui, giữ bản sao DB và kết thúc các lượt đang chạy trước khi gỡ tính năng. Giữ bản API đọc được lịch sử đề trộn vì mã xử lý cũ chỉ hiểu JSON dạng danh sách GUID. Bản triển khai này chưa tác động môi trường thật.

## Chuẩn bị dữ liệu khi có quyền

Dùng Node 22, Playwright Chromium và một thư mục riêng ngoài web root. Chỉ bật các lệnh lấy dữ liệu trong phạm vi được chủ nguồn cho phép. Trình duyệt khởi tạo mới, không nạp cookie đăng nhập hoặc sử dụng API riêng. Không cần chạy lại để sử dụng bản đã nhập.

```bash
out=$(mktemp -d)
node --experimental-strip-types tools/switchlab.ts "$out"
node --experimental-strip-types tools/switchlab.ts "$out" foundations
node --experimental-strip-types tools/switchlab.ts "$out" checks
node --experimental-strip-types tools/prepare-path.mts "$out"
node --experimental-strip-types tools/switchlab.ts "$out" exam
node --experimental-strip-types tools/prepare-exam.mts "$out/exam-review.json" "$out/proposed-exam.json"
```

Chế độ `exam` tạo và kết thúc một lượt khách. Nếu nguồn đổi mã hay thứ tự, dừng đối chiếu bản dịch, đáp án và kịch bản trước khi tạo phiên bản khác. `prepare-path.mts` ghi hai tệp dữ liệu học vào dự án, nên đối chiếu diff trước khi sử dụng. Giữ mã ánh xạ kịch bản trong `path-vi.txt` theo thứ tự đã kiểm thử. Không đưa bản thô, dữ liệu phiên hoặc đề có đáp án vào tài nguyên tĩnh. Dữ liệu thi được nhúng riêng vào assembly API.

## Kiểm tra cục bộ

```bash
npm ci --prefer-offline --no-audit --no-fund
npm run typecheck
npm test
dotnet test server/Academy.Tests
npm run build
npm run test:e2e
```

Để kiểm tra cả ba tiến trình với DB tạm, dùng ba terminal tại thư mục dự án sau khi build. Dùng riêng các cổng loopback dưới đây. Tài khoản test sinh ngẫu nhiên chỉ nằm trong DB tạm.

```bash
GRADER_PORT=44190 node apps/grader/dist/server.mjs

ACADEMY_USE_INMEMORY_DB=true ASPNETCORE_ENVIRONMENT=Development \
  ASPNETCORE_URLS=http://127.0.0.1:45005 GRADER_BASE_URL=http://127.0.0.1:44190 \
  ACADEMY_JWT_SECRET="$(openssl rand -hex 32)" dotnet run --no-launch-profile --project server/Academy.Api

npm run preview -w @ccna-sim/web -- --host 127.0.0.1 --port 44173 --strictPort
```

Chạy `node --experimental-strip-types tools/mixed-smoke.mts` trong terminal khác. Trình duyệt gửi yêu cầu tới API cục bộ, dùng CLI thật và mở lại bài sau khi tải lại trang. Thử cả thao tác nộp lại và câu ghép trong phiên 100 câu. Dừng cả ba tiến trình sau khi kiểm tra.
