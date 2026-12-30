# Giáo trình OneNetLab và kiểm kê CCNA Documents

Từ ngày 26/12/2026, thư viện **Lộ trình CCNA → Giáo trình** (`/#/textbooks`) dùng bộ sách do OneNetLab tự soạn. Sách của Cisco không còn được phát hành. Khách xem danh mục. API kiểm tra phiên trước khi trả PDF.

| Kỳ | Chương | Trang tiếng Việt | Trang tiếng Anh |
|---|---:|---:|---:|
| 1 · Nền tảng mạng | 18 | 877 | 883 |
| 2 · Chuyển mạch, định tuyến và Wi-Fi | 18 | 1.035 | 1.042 |
| 3 · Mạng doanh nghiệp và tự động hóa | 20 | 1.095 | 1.104 |
| Tổng | 56 | 3.007 | 3.029 |

- Nguồn: `books/*.md` (tiếng Việt) và `books/en/*.md` (tiếng Anh), cú pháp và nguyên tắc biên soạn trong `books/README.md`. Tài liệu của Cisco chỉ dùng để đối chiếu phạm vi. Câu chữ, hình, sơ đồ, địa chỉ, câu hỏi và lab đều viết mới.
- Phạm vi: [CCNA_COVERAGE.md](CCNA_COVERAGE.md) đối chiếu từng mục của đề thi 200-301 bản 1.1 và 2.0 với chương và lab, có kiểm tra tự động.
- Dựng sách: `node tools/books/build.mjs <thư mục ra> [1-01 …]`, thêm `BOOK_LANG=en` ở trước để dựng bản tiếng Anh. Công cụ gõ từng lệnh in trong sách vào engine của học viện, so với kết quả mong đợi, làm từng lab theo các bước và chấm. Sai một chỗ thì chương đó không được xuất. Kết quả là `ONL-<kỳ>-<chương>.pdf` (bản tiếng Anh thêm `-en`), `index.json` và dữ liệu console tại `apps/web/src/features/academy/books/`.
- Khi cập nhật: dựng cả hai thứ tiếng vào một thư mục phiên bản mới, chạy `node tools/books/catalog.mjs <thư mục>` để ghi `index.json` cho API và `apps/web/src/features/academy/textbooks.json` cho web, đặt PDF tại `/var/lib/onenetlab/textbooks-onl-N` và đổi `ACADEMY_TEXTBOOK_DIR` cùng lúc với bản web. Chỉ container API gắn thư mục này, ở chế độ chỉ đọc.
- `apps/web/test/textbooks.test.ts` làm lại mọi lab của cả hai thứ tiếng theo các bước đã in, kiểm tra danh mục và so hai bản: cùng mạng, cùng số bước, cùng phép chấm.

Danh mục và điều khiển hỗ trợ VI/EN. Trình đọc mở bản sách theo ngôn ngữ của giao diện. Đổi ngôn ngữ thì trang đang đọc được quy đổi theo số trang của bản kia; chương đã đọc xong ở một thứ tiếng thì tính cho cả hai. Khi một trang hiển thị thành công, API lưu trang gần nhất và trang xa nhất vào tài khoản. Đọc đến trang cuối sẽ đánh dấu xong học phần. Hồ sơ cá nhân hiển thị biểu đồ theo từng kỳ và chặng học. Tiến độ tự học tách khỏi kết quả thi do máy chủ chấm.

## 1. Kiểm kê thư mục nguồn (chỉ dùng nội bộ, không phát hành)

| Kì | Nguồn | Ebook | Trang | Tệp Packet Tracer |
|---|---|---:|---:|---:|
| 1 · ITN | PDF | 17 | 768 | 41 |
| 2 · SRWE | PPTX | 16 | 811 | 33 |
| 3 · ENSA | PPTX | 14 | 923 | 32 |
| Tổng | | 47 | 2.502 | 106 |

- Mỗi module là một ebook. Giữ PDF gốc của ITN, chuyển SRWE và ENSA bằng LibreOffice Impress, xuất cả slide ẩn để kiểm kê. Đếm trang từng bản xuất so với số slide trong PPTX. PDF giữ bố cục tĩnh, không chạy hoạt ảnh PowerPoint.
- Mục Lộ trình CCNA → Ebook CCNA cho phép chọn kì, tìm module, lật trang, nhảy trang, phóng to và mở PDF. Vị trí đọc được lưu theo module trong trình duyệt.
- Kho Lab → Packet Tracer có 99 PKA và 7 PKT. Trong đó 101 tệp nằm ngoài ZIP. ZIP bổ sung hai tệp Skill-S1 và ba biến thể cùng tên nhưng khác nội dung. Gắn nhãn ZIP, loại bản trùng SHA-256. Kì được xác định theo thư mục nguồn, bao gồm Test Final của Kì 3. Tải về để mở bằng Packet Tracer.
- Tài liệu bổ trợ gồm hai DOC Kì 1, một XLSX Kì 2, một PDF và một JPG dùng chung. Bỏ qua tệp khóa Office và XML phụ của OneDrive. Giữ nguyên thư mục nguồn.

## 2. Luyện tập CCNA

Ngày 28/12/2026, chủ hệ thống xác nhận quyền dùng cả 7 phần CCNA Exam Question, gồm hình và lời giải, cho học viên đăng nhập OneNetLab. Chủ hệ thống xác nhận các phần này không chứa đề thi bảo mật. Quyền này chỉ áp dụng cho bộ đã duyệt. Không đưa nội dung vào Git, trang công khai, thư mục tĩnh hoặc bộ đề thi tính điểm.

Mở Luyện & Thi → Kho câu hỏi. Chọn Bộ câu hỏi CCNA (246 câu song ngữ), CCNA Exam Question, câu hỏi có sơ đồ hoặc luyện tổng hợp. Mặc định là 10 câu. Với CCNA Exam Question có thể chọn phần, cách chấm và câu bắt đầu. Chỉ tải từng câu sau khi đăng nhập. Đề do quản trị viên xuất bản và điểm thi phía máy chủ vẫn hoạt động riêng.

| Part | Câu | Chấm theo khóa gốc | Tự đối chiếu |
|---|---:|---:|---:|
| 5 | 51 | 50 | 1 |
| 6 | 33 | 31 | 2 |
| 7 | 54 | 48 | 6 |
| 8 | 82 | 75 | 7 |
| 9 | 107 | 98 | 9 |
| 10 | 95 | 82 | 13 |
| 11 | 82 | 68 | 14 |
| Tổng | 504 | 452 | 52 |

Chỉ lấy nội dung trước phần bình luận. Part 7 câu 43 và Part 9 câu 16 là hai thông báo đã xóa câu trùng. Với câu có hình, giữ ảnh cắt từ PDF và tách phần lời giải. Với câu chọn nhiều, so khớp đủ tập đáp án. Có 50 câu kéo thả và hai câu cần xem lại khóa hoặc cách tách lựa chọn (Part 6 câu 2, Part 10 câu 49). Các câu này chỉ hiển thị lời giải khi mở, không tính điểm. Khóa trích xuất chưa được giảng viên thẩm định.

## 3. Quy trình cập nhật

Chạy tại thư mục gốc của dự án (CCNA). CCNA Documents nằm trong đó và không đưa vào Git. Môi trường đã dùng Node 22, Python 3 với PyMuPDF 1.23.7, LibreOffice Impress 24.2, phông Carlito và Chromium của Playwright. Dùng npm ci khi cài mới.

```sh
python3 tools/ccna_documents.py
node tools/package-practice.mjs
```

Trình nhập tạo apps/web/ccna-preview, index.json, sources.json chứa SHA-256 nguồn và từng part-N.json. Chạy trên máy nội bộ, không mở Vite ra Internet. Khi cập nhật, tạo bản sao riêng của bộ cũ, nhập từ nguồn vào thư mục đầu ra sạch, so sánh danh sách và SHA-256. Kiểm tra lại số lượng kỳ vọng trong trình nhập và kiểm thử nếu bổ sung module hoặc đề. Chạy lại kiểm thử trước khi đổi phiên bản. Không lấy toàn bộ thư mục xem thử đưa vào bản phát hành.

Gói được kiểm tra bằng SHA-256 và đối chiếu với `practice-parts.json`. Chỉ cài 504 JSON từ `output/practice-data` vào `/var/lib/onenetlab/private/practice-v1`. Thư mục cha riêng tư có quyền 0700, thư mục con có quyền 0755 và tệp có quyền 0644 để tiến trình API đọc được sau khi gắn vào `/practice:ro`. GET `/api/v1/practice/ccna/{part}/{number}` yêu cầu đăng nhập và trả `private, no-store`. Mỗi lần đổi tài liệu cần duyệt lại dấu kiểm và dùng thư mục phiên bản mới.

Kiểm thử cục bộ trên cơ sở dữ liệu trong bộ nhớ, chạy các tiến trình phục vụ ở các terminal riêng. Phép thử 504 câu chờ giới hạn tốc độ mặc định và có thể mất hơn 4 phút.

```sh
dotnet build server/Academy.Api
ASPNETCORE_ENVIRONMENT=Development ASPNETCORE_URLS=http://127.0.0.1:5196 ACADEMY_USE_INMEMORY_DB=true ACADEMY_PRACTICE_ROOT="$PWD/output/practice-data" dotnet server/Academy.Api/bin/Debug/net8.0/Academy.Api.dll
(cd apps/web && npm run build && VITE_API_PROXY_TARGET=http://127.0.0.1:5196 ../../node_modules/.bin/vite preview --host 127.0.0.1 --port 4174 --strictPort)
node tools/check-practice.mjs
node tools/check-practice-browser.mjs
```

## 4. Điều kiện phát hành tài liệu bổ sung

1. Quản trị viên xác nhận quyền sử dụng từng nguồn, phiên bản và đối tượng được truy cập. Loại nội dung đề thi bảo mật và nguồn chưa đủ quyền. Giảng viên tách phần Instructor Planning Guide, đáp án lab và slide nội bộ khỏi bộ học viên. So sánh sơ đồ, phông chữ, nội dung chồng lớp và liên kết trên PDF với bản gốc.
2. Giảng viên kiểm tra đáp án và ảnh từng câu theo số trang nguồn. Chuyển các câu kéo thả sang cặp ghép có thể chấm sau khi duyệt. Bản hiện tại dành cho luyện tập, khóa đáp án nằm trong dữ liệu trình duyệt. Muốn dùng cho thi tính điểm cần tạo phiên và chấm phía máy chủ, tách khóa khỏi dữ liệu gửi xuống.
3. Mở thử từng PKT/PKA bằng Packet Tracer, ghi phiên bản tương thích, phân biệt bài tập và bài đã giải. Muốn chạy trên web cần chuyển từng topology và tiêu chí đánh giá sang engine của học viện rồi đối chiếu kết quả. Ưu tiên lab cơ bản ITN, liên VLAN SRWE và OSPF ENSA.
4. Chỉ phân phối gói đã duyệt qua API kiểm soát quyền truy cập tại máy chủ. Kiểm thử trên di động và máy tính. Không cấp đường dẫn công khai tới thư mục xem trước.
5. Sau nghiệm thu và phê duyệt triển khai, chuyển sang phiên bản mới, kiểm tra tải tệp, mở sách và kết quả từng đề. Nếu sai, khôi phục cả danh mục, nội dung và bản web trước đó.

PDF.js (pdfjs-dist, Apache-2.0) chỉ tải khi mở sách. Giữ thông báo giấy phép của thư viện và các nguồn tài liệu riêng khi phát hành.
