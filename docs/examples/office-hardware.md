# Thực hành mạng văn phòng

Mở **My Lab → Lab mới → Office · Wi-Fi · VoIP**. Bạn cũng có thể nhập tệp `office-hardware.cnetlab.json`. Bấm màn hình máy tính để mở Desktop. Với các thiết bị khác, chọn biểu tượng trên sơ đồ rồi bấm **GUI** ở bảng bên phải. Nút phóng to mở cửa sổ cấu hình riêng.

## Sơ đồ

| Thiết bị | Kết nối | Vai trò |
| --- | --- | --- |
| PC1 | VLAN 10 · 192.168.10.21 | Máy tính có sẵn tệp Report.txt |
| MFP1 | VLAN 10 · 192.168.10.60 | Máy in kiêm máy quét |
| SCAN1 | VLAN 10 · 192.168.10.61 | Máy quét riêng |
| AP1 và WLC1 | VLAN 10 · WLC 192.168.10.5 | Phát Wi-Fi Corp qua CAPWAP |
| SRV | VLAN 10 · 192.168.10.100 | Xác thực RADIUS |
| LAPTOP1 | Wi-Fi · VLAN 20 · DHCP | In và quét qua định tuyến trên R1 |
| PHONE1 và PHONE2 | Voice VLAN 100 | Số nội bộ 1001 và 1002 do CME trên R1 cấp |
| SW1 và SW2 | Gi0/25 ↔ Gi0/25 | SFP DAC chuyển lưu lượng VLAN 10 |

## In và quét

1. Mở **MFP1 → GUI → Mạng**. Kiểm tra IP tĩnh `192.168.10.60`, mặt nạ `255.255.255.0` và cổng mặc định `192.168.10.1`. Trong **Cài đặt**, chọn vị trí máy và bật in hai mặt. Máy mới chưa có IP mở thẳng mục Mạng.
2. Trên PC1, mở **Chia sẻ tệp → Report.txt**. Bấm **In** hoặc **Ctrl+P** khi đang sửa tệp. Để in tệp đã lưu, bạn có thể mở **In & quét** từ Desktop. Bấm MFP1 hoặc nhập địa chỉ IP và bấm **Kết nối**.
3. Chọn số bản và số mặt. Khi tài liệu dài hơn một trang, chọn trang đầu và trang cuối. Mở **Tùy chọn** để đổi hướng giấy, in đen trắng hoặc chuyển từ IPP trên TCP 631 sang JetDirect trên TCP 9100. Kiểm tra số tờ trên nút **In** rồi bấm nút.
4. Mở **MFP1 → In → Khay đầu ra**. Chọn lệnh in để xem từng trang. Thử tạm dừng máy rồi gửi lại từ PC1. Bấm **Tiếp tục** để cho phép in. Mỗi khay chứa tối đa 100 tờ. Phân trang văn bản là gần đúng. HTML và ảnh được tính là một trang.
5. Trên **SCAN1 → Quét**, nhập văn bản hoặc chọn ảnh PNG, JPEG, GIF, WebP tối đa 32 KiB. Bấm **Đặt tài liệu**. Văn bản giới hạn 4096 ký tự. Nếu dùng máy đa năng, mở **MFP1 → Quét**.
6. Trên LAPTOP1, mở **In & quét**, bấm SCAN1. Chọn tên, thư mục Documents hoặc Pictures rồi bấm **Quét**. Đọc bản quét từ thư mục tương ứng trong **This PC**. Mỗi lượt tạo một tệp riêng.
7. Nếu mất Wi-Fi, kiểm tra AP1 đã kết nối với WLC1 và đang phát Corp. Tài khoản huấn luyện của lab là `alice` với mật khẩu `Wonder1`. Chỉ dùng thông tin mẫu trong mô phỏng.

## HTML trên PC

Trong **This PC**, mở một thư mục, bấm **HTML** rồi chọn **Song song** hoặc **Xem trước**. Trình xem hỗ trợ HTML tĩnh, bảng, ảnh, Flexbox, Grid và một số quy tắc theo chiều rộng cửa sổ. Trình duyệt mô phỏng có thể đọc CSS từ các trang trong lab qua `<link rel="stylesheet" href="/style.css">` nếu máy chủ lưu tệp với kiểu `text/css`. Bản xem tệp và bản in dùng CSS nhúng. Mã JavaScript và tài nguyên Internet bên ngoài bị chặn.

## Gọi nội bộ

Mở PHONE1, nhập **1002** rồi bấm **Gọi**. Chọn **Nghe máy** trên hộp thoại PHONE2. Bấm phím số trên PHONE1 để gửi âm DTMF. Kiểm tra bộ đếm RX và số vừa nhận trên PHONE2. Bấm **Kết thúc** hoặc thử **Từ chối** ở cuộc gọi tiếp theo. Trình duyệt có thể yêu cầu tương tác trước khi phát âm thanh. Lab có chuông và âm phím, chưa truyền giọng nói từ microphone.

## Kéo thả và đấu dây

Trong **Data Center → Rack 3D**, chọn loại dây rồi bấm **Đấu cáp**. Ở bảng bên phải, chọn thiết bị và cổng A rồi chọn thiết bị và cổng B. Có thể chọn cả cổng phía sau mà không cần xoay tủ. Cổng đã dùng hoặc không phù hợp bị khóa. Bấm **Đổi** để chọn lại đầu A, hoặc **Esc** để hủy. Ví dụ với tủ 42U mặc định, thử RJ45 thẳng từ R1 Gi0/1 sang SW1 Gi0/4. Dùng **Ctrl+Z** để hoàn tác.

- Trong My Lab hoặc Sandbox, kéo thiết bị từ thanh công cụ vào sơ đồ. Nút bên cạnh Switch cho phép chọn model có khe SFP. Chọn loại cáp, kéo từ điểm nối trên thiết bị đầu đến thiết bị thứ hai, chọn hai cổng rồi xác nhận.
- Dây RJ45 có kiểu thẳng và chéo. Cáp DAC cắm trực tiếp vào hai khe SFP trống. Cáp quang MM dùng hai module SX, cáp quang SM dùng hai module LX.
- Thử rút dây giữa SW1 và SW2. LAPTOP1 sẽ mất đường tới MFP1, trong khi PC1 và MFP1 vẫn cùng switch. Nối lại hai cổng Gi0/25 bằng DAC và thử in lại.
- Trong Data Center, kéo thiết bị từ danh mục vào Rack 2D hoặc Rack 3D. Bật **Toàn tủ** để xem các khe thấp. Trong Rack 2D, kéo tên thiết bị sang khe U trống hoặc dùng **Lắp / Di chuyển** bên bảng thuộc tính. Có thể xem mặt trước, mặt sau và vị trí dây. Dây console và dây nguồn dùng ở chế độ vật lý.

## Phạm vi lưu

My Lab lưu tệp trên PC, địa chỉ thiết bị văn phòng gần nhất và thông số máy in. Nội dung trên mặt kính, tám lượt in gần nhất và cuộc gọi đang diễn ra chỉ tồn tại trong phiên. Lưu bản quét trước khi đóng lab. Tất cả lưu lượng đi trong mạng mô phỏng. Các giao thức được mô hình hóa ở mức phục vụ bài thực hành, không điều khiển thiết bị thật.
