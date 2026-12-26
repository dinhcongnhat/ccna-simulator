# Đăng nhập Google cho OneNetLab

OneNetLab xử lý OAuth trên API bằng authorization code và PKCE. Trình duyệt chỉ cần truy cập được trang web và đường dẫn `/api/v1/` qua cùng tên miền. Có thể dùng email và mật khẩu khi chưa bật Google.

## 1. Tạo ứng dụng trên Google Cloud

Trong [Google Auth Platform](https://console.cloud.google.com/auth/clients), chọn dự án và cấu hình tên ứng dụng **OneNetLab**, email hỗ trợ và đối tượng đăng nhập. Nếu dự án giới hạn ở người dùng thử, thêm địa chỉ Google dùng để kiểm tra vào danh sách thử nghiệm. Ứng dụng yêu cầu `openid email profile`.

Trong **Branding**, nhập thông tin của bản production theo [hướng dẫn xác minh thương hiệu của Google](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification).

| Trường | Giá trị |
| --- | --- |
| App name | `OneNetLab` |
| Application home page | `https://onenetlab.com/` |
| Application privacy policy link | `https://onenetlab.com/privacy` |
| Application terms of service link | `https://onenetlab.com/terms` |
| Authorized domains | `onenetlab.com` |

Chọn email hỗ trợ thực tế và kiểm tra nội dung hai trang chính sách trước khi gửi xác minh. Để hiển thị địa chỉ hỗ trợ trên trang, đặt `VITE_SUPPORT_EMAIL` rồi build và phát hành lại web.

Trong **Clients**, tạo OAuth client loại **Web application**. OneNetLab xử lý đăng nhập trên máy chủ nên có thể bỏ trống **Authorized JavaScript origins**. Nếu cần khai báo origin, dùng `https://onenetlab.com`. Trong **Authorized redirect URIs**, thêm đúng URI cho môi trường cần sử dụng. Nên dùng client riêng khi thử ở máy cá nhân.

| Môi trường | URI |
| --- | --- |
| Tên miền hiện tại | `https://onenetlab.com/api/v1/auth/google/callback` |
| Docker Compose cục bộ với cổng 8080 | `http://localhost:8080/api/v1/auth/google/callback` |

URI phải khớp cả giao thức, tên miền, cổng và đường dẫn. Giữ nguyên chữ thường, bỏ dấu gạch chéo cuối và không thêm `#`. Xem [hướng dẫn OAuth cho ứng dụng web của Google](https://developers.google.com/identity/protocols/oauth2/web-server).

### Khi Google báo chưa xác minh quyền sở hữu trang chủ

Theo [yêu cầu xác minh thương hiệu của Google](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification), hãy dùng tài khoản Google có vai trò Owner hoặc Editor trong dự án OAuth và có quyền sở hữu tên miền đã xác minh trong Search Console.

1. Đăng nhập [Google Search Console](https://search.google.com/search-console/welcome) bằng tài khoản đó. Chọn thêm tài sản loại **Domain**, nhập `onenetlab.com`.
2. Sao chép bản ghi TXT mà Search Console cấp. Trong Cloudflare, vào mục DNS của `onenetlab.com` và thêm bản ghi TXT mới, tên `@`, nội dung là toàn bộ chuỗi `google-site-verification=…` đã sao chép. Giữ nguyên các bản ghi khác. Không dùng Client ID hoặc Client secret làm bản ghi DNS.
3. Quay lại Search Console, bấm **Verify**. Nếu Google chưa tìm thấy bản ghi, kiểm tra thời gian cập nhật DNS theo [hướng dẫn Search Console](https://support.google.com/webmasters/answer/9008080). Giữ bản ghi sau khi xác minh thành công.
4. Theo thông báo của Google Auth Platform cho dự án này, đợi 24 giờ sau khi xác minh thành công rồi chọn **I have fixed the issues** và **Proceed** để yêu cầu xét duyệt lại.

Nếu đã có người sở hữu được xác minh, kiểm tra tài khoản trong phần quản lý người dùng và quyền của tài sản trước khi thêm bản ghi. Nút đăng nhập có thể xuất hiện trước khi Google duyệt thương hiệu.

## 2. Cấu hình API

Trong `network-academy/.env`, điền Client ID và Client secret vào hai dòng tương ứng. Giữ các biến khác của hệ thống. Ví dụ cho tên miền hiện tại

```dotenv
ACADEMY_PUBLIC_URL="https://onenetlab.com"
GOOGLE_CLIENT_ID=""
GOOGLE_CLIENT_SECRET=""
GOOGLE_REDIRECT_URI=""
```

Để trống `GOOGLE_REDIRECT_URI` để API tự ghép địa chỉ công khai với `/api/v1/auth/google/callback`. Chỉ ghi đè khi cần. Giữ cùng máy chủ tiếp nhận yêu cầu bắt đầu đăng nhập và callback để trình duyệt gửi lại cookie xác nhận phiên. Dùng HTTPS trên tên miền thật. Khi chạy ở máy cá nhân, dùng cùng địa chỉ localhost trong trình duyệt và `ACADEMY_PUBLIC_URL`.

Chỉ đặt secret trong môi trường máy chủ. Không đưa vào biến `VITE_*`, mã nguồn, ảnh chụp hoặc Git. Nếu có reverse proxy khác trước Nginx, tắt ghi chuỗi truy vấn của đường dẫn callback tại proxy đó.

## 3. Áp dụng và kiểm tra

Sau khi lưu hai giá trị vào `/root/CCNA/network-academy/.env` trên máy chủ, chạy các lệnh sau để cập nhật API và cho Nginx nhận lại địa chỉ của API. API có thể gián đoạn vài giây. Lệnh này dùng lại các image đã phát hành và giữ nguyên cơ sở dữ liệu.

```sh
cd /root/CCNA/network-academy &&
docker compose config -q &&
docker compose up -d --no-deps --no-build --pull never api &&
docker compose exec -T web nginx -t &&
docker compose exec -T web nginx -s reload &&
curl -fsS --retry 8 --retry-delay 2 https://onenetlab.com/api/v1/auth/providers
```

- Mở `/api/v1/auth/providers` trên cùng tên miền. Giá trị `google` chuyển sang `true` khi API nhận đủ cấu hình đúng định dạng. Giá trị này chưa xác minh secret với Google.
- Mở `/#/login?next=%23%2Fcourses` trong cửa sổ riêng tư, chọn **Tiếp tục với Google** và đăng nhập bằng tài khoản thử. Sau khi thành công, OneNetLab mở lộ trình CCNA. Đăng xuất và thử hủy trên Google để kiểm tra đường quay về.
- Nếu nút bị ẩn, tìm thông báo `Google sign-in disabled` trong nhật ký khởi động API. Nếu gặp `redirect_uri_mismatch`, đối chiếu URI trong Google Cloud với địa chỉ callback của API.
- Khi Google xác minh email trùng với tài khoản nội bộ chưa liên kết, hệ thống liên kết với tài khoản đó. Để kiểm tra tạo người dùng mới, kiểm tra cài đặt cho phép đăng ký của hệ thống.
- Để tắt Google, xóa giá trị của cả hai biến thông tin đăng nhập rồi tạo lại container API.
