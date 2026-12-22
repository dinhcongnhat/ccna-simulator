# Enterprise HQ

## Mạng trụ sở doanh nghiệp

Trong **My Lab → Lab mới**, chọn **Enterprise · HQ → Tạo và mở lab**. Nếu mở từ ZIP, giải nén rồi chọn **Nhập file JSON** và mở `enterprise-hq.cnetlab.json`.

Mẫu đã nối sẵn 15 thiết bị. Bấm **Mục tiêu → Kiểm tra** để kiểm tra 27 điều kiện cấu hình và kết nối. Các bước in, quét và đọc tệp ở trang 3 giúp kiểm chứng kết quả sử dụng thực tế.

### Sáu mạng VLAN trên CORE1

| VLAN | Chức năng | Mạng IPv4 | Gateway | Cấp địa chỉ |
| --- | --- | --- | --- | --- |
| 10 | OPERATIONS · PC1 | 10.60.10.0/24 | 10.60.10.1 | DHCP .100–.199 |
| 20 | FINANCE · PC2 | 10.60.20.0/24 | 10.60.20.1 | DHCP .100–.199 |
| 30 | PRINT · In và quét | 10.60.30.0/24 | 10.60.30.1 | Tĩnh |
| 40 | SERVERS · Dịch vụ | 10.60.40.0/24 | 10.60.40.1 | Tĩnh |
| 50 | WIFI · LAPTOP1 | 10.60.50.0/24 | 10.60.50.1 | DHCP .100–.199 |
| 99 | MGMT · Quản trị | 10.60.99.0/24 | 10.60.99.1 | Tĩnh + DHCP cho AP |

Mặt nạ chung `255.255.255.0`. CORE1 định tuyến giữa các VLAN. Mỗi SVI là một cổng mạng ảo có địa chỉ gateway của VLAN tương ứng.

## Đấu nối và địa chỉ

### Switch lõi và switch truy cập

Trong Sandbox hoặc My Lab, bấm **Core Switch** cạnh Switch hoặc kéo biểu tượng **L3** vào sơ đồ. Nút này tạo switch mới đã bật `ip routing`. Mẫu HQ đã có CORE1 nên bạn có thể chọn ngay **CORE1 → GUI → VLAN & L3** rồi bấm tên từng VLAN để xem hoặc sửa SVI.

| Cổng thiết bị | Đầu bên kia | Cáp | Chế độ và VLAN |
| --- | --- | --- | --- |
| CORE1 Gi0/25 | ASW1 Gi0/25 | SFP DAC | Trunk 10, 30, 99 |
| CORE1 Gi0/26 | ASW2 Gi0/25 | Quang MM, SX hai đầu | Trunk 20, 30, 99 |
| CORE1 Gi0/6 | WLC1 Gi1 | RJ45 | Trunk 50, 99 |
| CORE1 Gi0/1–5 | DNS1, DHCP1, WEB1, FILE1, AAA1 | RJ45 | Access 40 |
| ASW1 Gi0/1–3 | PC1, MFP1, AP1 | RJ45 | Access 10, 30, 99 |
| ASW2 Gi0/1–2 | PC2, SCAN1 | RJ45 | Access 20, 30 |

Các dòng có nhiều cổng liệt kê thiết bị theo thứ tự cổng tăng dần. CORE1 có ưu tiên STP 4096. Các cổng access bật PortFast. Các cổng vật lý chưa dùng trên ba switch đã tắt.

### Danh bạ nội bộ

| Thiết bị | IPv4 | Tên DNS hoặc vai trò |
| --- | --- | --- |
| DNS1 | 10.60.40.10 | dns1.corp.lab · Phân giải tên và PTR |
| DHCP1 | 10.60.40.20 | dhcp1.corp.lab · Bốn dải cấp IP |
| WEB1 | 10.60.40.30 | portal.corp.lab · www là bí danh |
| FILE1 | 10.60.40.40 | files.corp.lab · PC chia sẻ Public chỉ đọc |
| AAA1 | 10.60.40.50 | aaa1.corp.lab · RADIUS UDP 1812 |
| MFP1 | 10.60.30.10 | print.corp.lab · IPP 631 và JetDirect 9100 |
| SCAN1 | 10.60.30.20 | scan.corp.lab · eSCL 80 |
| ASW1, ASW2 | 10.60.99.2, 10.60.99.3 | asw1.corp.lab, asw2.corp.lab |
| WLC1 | 10.60.99.5, 10.60.50.5 | Quản trị và giao diện Wi-Fi nhân viên |

### DHCP và Wi-Fi

Trên VLAN 10, 20, 50 và 99, CORE1 chuyển tiếp yêu cầu DHCP tới `10.60.40.20`. DHCP1 loại trừ .1–.99 và .200–.254, cấp gateway .1 và DNS `10.60.40.10`. AP1 nhận địa chỉ qua VLAN 99 rồi đăng ký với WLC1.

LAPTOP1 đã kết nối SSID **Corp** trên VLAN 50. Nếu cần xác thực lại, dùng tài khoản `staff` và mật khẩu `LabStaff60`. Khóa chung RADIUS của WLC1 và AAA1 là `LabRadius60`. Các giá trị này chỉ dành cho mô phỏng.

## Thực hành trên máy trạm

### 01   Kiểm tra IP và DNS

Mở **PC1 → CMD** và chạy từng dòng. PC1 nhận `10.60.10.100` khi tạo mới. PC2 nhận `10.60.20.100` và LAPTOP1 nhận `10.60.50.100`.

```
ipconfig /all
ping 10.60.10.1
nslookup print.corp.lab
nslookup scan.corp.lab
```

Đối chiếu kết quả phân giải với `10.60.30.10` và `10.60.30.20`. Nếu ping được gateway nhưng không tìm thấy tên máy, kiểm tra DNS trong kết quả `ipconfig /all` rồi kiểm tra bản ghi trên DNS1.

### 02   Truy cập tài nguyên

Từ LAPTOP1, mở **Trình duyệt** tới `https://portal.corp.lab`. Từ PC1, nhập `\\files.corp.lab\Public` vào thanh địa chỉ **This PC**. Mở `CORE1.txt` để xem cấu hình gốc và `HQ-Guide.txt` để tra nhanh địa chỉ.

### 03   In qua mạng

Mở **PC2 → In & quét**, kết nối `print.corp.lab`. Chọn `C:\Public\Report.txt`, số bản và chế độ in. Bấm **In**. Mở **MFP1 → GUI** để kiểm tra khay đầu ra và số tờ giấy còn lại.

### 04   Quét qua Wi-Fi

Trong **SCAN1 → GUI**, nhập nội dung mẫu và bấm **Đặt tài liệu**. Trên **LAPTOP1 → In & quét**, kết nối `scan.corp.lab`, chọn **Quét vào Documents**. Mở **This PC → Documents** và đối chiếu nội dung `Scan-001.txt` ở lần quét văn bản đầu tiên.

## Tìm và khắc phục lỗi

Tạo một bản lab riêng để thử sự cố. Sau mỗi lần khôi phục, bấm **Mục tiêu → Kiểm tra** và đối chiếu với kết quả ban đầu.

### 01   PC1 mất DHCP, PC2 vẫn hoạt động

Trong CMD của PC1, chạy `ipconfig /release`. Tại dấu nhắc `CORE1>` trong CLI, xóa địa chỉ chuyển tiếp của riêng VLAN 10.

```
enable
configure terminal
interface vlan 10
no ip helper-address
end
```

Chạy `ipconfig /renew` trên PC1. Máy không nhận được lease từ DHCP1. Thử lại trên PC2 để so sánh hai VLAN. Trở lại `CORE1#` và khôi phục cấu hình.

```
configure terminal
interface vlan 10
ip helper-address 10.60.40.20
end
```

Chạy lại `ipconfig /renew` rồi `nslookup scan.corp.lab` trên PC1. Có thể sửa bằng GUI tại **VLAN & L3 → OPERATIONS → Chuyển tiếp DHCP đến → Lưu SVI**.

### 02   Máy in hoạt động, máy quét mất kết nối

Ngắt tuyến quang giữa **CORE1 Gi0/26** và **ASW2 Gi0/25**. Từ PC1, thử kết nối MFP1 và SCAN1. Máy in còn truy cập được qua ASW1. SCAN1 và PC2 mất đường lên CORE1.

Gắn lại hai module SX nếu đã tháo, chọn **Quang MM** rồi nối lại đúng cổng. Đợi liên kết hoạt động và thử quét lại. Kiểm tra trunk cho phép VLAN 20, 30 và 99 ở cả hai đầu.

### Cấu hình tham chiếu

Trong ZIP, `configs` chứa lệnh, vùng DNS và trang web. `device-settings` lưu thông số của 15 thiết bị. `ports.csv` ghi từng đường nối và `ipv4.csv` ghi địa chỉ. Chỉ nhập tệp `enterprise-hq.cnetlab.json` vào My Lab.

Mô hình dùng một core, cho phép định tuyến liên VLAN và chỉ chạy trong mạng mô phỏng. Chưa cấu hình ACL cách ly phòng ban, dự phòng core, tường lửa biên hay Internet công cộng.
