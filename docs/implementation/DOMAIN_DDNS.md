# Vận hành onenetlab.com

Tên miền chính là [onenetlab.com](https://onenetlab.com). Cloudflare giữ bản ghi A gốc ở chế độ **DNS only** và TTL tự động. Không cần nhập lại IP sau khi nhà mạng đổi IPv4. Thời gian người dùng thấy thay đổi còn phụ thuộc vào bộ nhớ đệm DNS.

## Kiểm tra nhanh

Trên máy chạy ứng dụng, dùng các lệnh sau để xem lần kiểm tra gần nhất và lịch chạy tiếp theo.

```sh
systemctl list-timers onenetlab-ddns.timer
journalctl -u onenetlab-ddns.service -n 12 --no-pager
systemctl is-active netlab-edge-tunnel.service
dig +short onenetlab.com A
curl -fsSL https://onenetlab.com/api/v1/health
```

`onenetlab-ddns.service` là tác vụ một lần. Trạng thái nghỉ giữa các lượt là bình thường. `onenetlab-ddns.timer` cần ở trạng thái active. Chạy `sudo systemctl start onenetlab-ddns.service` nếu cần đồng bộ ngay.

## Cấu hình

- Ứng dụng dùng `ACADEMY_PUBLIC_URL=https://onenetlab.com` và danh sách `ACADEMY_CORS_ORIGINS` có `https://onenetlab.com`. Tên miền cũ và đường truy cập nội bộ vẫn được giữ. Dữ liệu chỉ lưu trong trình duyệt ở tên miền cũ sẽ không tự chuyển sang tên miền mới.
- Đường dẫn [Google OAuth](GOOGLE_OAUTH.md) là `https://onenetlab.com/api/v1/auth/google/callback`. Cần thêm URI này trong OAuth client nếu bật Google.
- Nginx tại máy chủ biên sử dụng `sites.local/onenetlab.com.conf` theo mẫu [deploy/onenetlab.com.conf](../../deploy/onenetlab.com.conf). Cổng HTTP giữ đường dẫn xác thực ACME và chuyển hướng các yêu cầu khác sang HTTPS. Chứng chỉ Let's Encrypt sử dụng webroot. Lịch gia hạn có sẵn của máy chủ biên chạy `deploy-edge.sh --renew` hằng ngày. Lưu lượng HTTPS đi qua đường hầm `netlab-edge-tunnel` về dịch vụ web.
- Máy chạy OneNetLab phải ra Internet qua cùng IP công cộng với máy chủ biên. DDNS không tự cấu hình chuyển tiếp cổng trên router. Nếu nhà mạng chuyển sang CGNAT hoặc đổi tuyến ra Internet, cần kiểm tra điều kiện này.
- DDNS đọc tối đa ba nguồn qua HTTPS mỗi hai phút. Hai nguồn phải trả về cùng một IPv4 công cộng. Tác vụ đọc đúng bản ghi A của `onenetlab.com`, chỉ [PATCH trường content](https://developers.cloudflare.com/api/dns/records/methods/edit/) khi IP thay đổi rồi đọc lại. Lỗi xác minh, thiếu bản ghi hoặc IP không nhất quán sẽ được ghi nhận. Tác vụ không tạo bản ghi và không thay đổi TTL, chế độ proxy hay tên miền khác.
- Cấu hình chỉ dành cho root tại `/etc/onenetlab-ddns/`. Tệp `record.env` giữ `CF_ZONE_ID` và `CF_RECORD_ID`. Nếu xóa rồi tạo lại bản ghi, cập nhật ID tương ứng. Tệp `token` chứa duy nhất API token Cloudflare. Systemd chuyển token qua LoadCredential cho tiến trình riêng. Không đưa vào Git, tệp Compose, mã web hoặc nội dung trò chuyện.

## Thay token

Tạo token chỉ có quyền **Zone → DNS → Edit** trên zone **onenetlab.com**. Nên dùng token mới khi token cũ đã được chia sẻ. Có thể [xoay vòng token trên Cloudflare](https://developers.cloudflare.com/fundamentals/api/how-to/roll-token/). Nếu tạo một token khác, thu hồi token cũ sau khi kiểm tra token mới.

Trên máy chạy OneNetLab, dùng Bash với quyền root. Dán token tại lời nhắc ẩn, không ghi trực tiếp vào dòng lệnh.

```bash
sudo bash -c '
set -eu
umask 077
cd /etc/onenetlab-ddns
read -rsp "Cloudflare token mới " secret </dev/tty
echo
test -n "$secret"
tmp=$(mktemp .token.XXXXXX)
printf "%s\n" "$secret" > "$tmp"
unset secret
mv -f "$tmp" token
systemctl start onenetlab-ddns.service
journalctl -u onenetlab-ddns.service -n 5 --no-pager
'
```

## Cài lại DDNS từ mã nguồn

Với hai tệp cấu hình trên đã có sẵn, chạy từ thư mục `network-academy`. Các kiểm thử dùng dữ liệu giả lập, không tác động DNS thật.

```sh
python3 -B -m unittest discover -s deploy/ddns -v
sudo install -d -m 755 /usr/local/lib/onenetlab
sudo install -m 644 deploy/ddns/onenetlab_ddns.py /usr/local/lib/onenetlab/
sudo install -m 644 deploy/ddns/onenetlab-ddns.service deploy/ddns/onenetlab-ddns.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now onenetlab-ddns.timer
sudo systemctl start onenetlab-ddns.service
```

Để dừng riêng DDNS này, chạy `sudo systemctl disable --now onenetlab-ddns.timer`. Bản ghi Cloudflare sẽ giữ giá trị cuối cùng. Không sửa bộ hẹn giờ của tên miền cũ.
