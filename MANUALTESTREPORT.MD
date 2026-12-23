# Báo cáo Kiểm thử Thủ công Toàn Hệ thống — CNETLAB

| Thông tin | Chi tiết |
| --- | --- |
| **Hệ thống** | `https://netlab.congnhat.io.vn` (`CNETLAB — CCNA Simulator & Virtual Network Labs`) |
| **Người kiểm thử** | Antigravity Computer Use (Browser Subagent) |
| **Tài khoản kiểm thử** | `test@cnetlab.example` |
| **Ngày kiểm thử** | 2026-12-23 |
| **Trình duyệt, độ phân giải** | Chromium 152 (`Chrome/152.0.7977.167 Antigravity/2.39.0`, Windows 10 x64) · `1056×906` (đăng nhập), `1896×906` (lab), `375×812` (mobile `G18`) |
| **Chế độ kiểm thử** | **Đầy đủ** — Tự cấu hình toàn bộ từ **Kiểm thử tổng hợp · Đề bài** (Phần 1–8), kiểm tra đối chiếu **Đáp án**, chạy toàn bộ **Mục 4 (`S1`–`S8`)** và **Mục 5 (`G1`–`G18`)** |

---

## Tóm tắt kết quả tổng thể

| Hạng mục | Tổng số | Đạt | Lỗi | Bỏ qua | Ghi chú |
| --- | :---: | :---: | :---: | :---: | --- |
| **Mục 3 · Phần 1–8 (`P1.1`–`P8.4`)** | 39 | **38** | **1** | 0 | Lỗi `P8.2` (SSH từ `PC-IT` không dừng nhập mật khẩu) |
| **Mục 3 · Tự chấm mục tiêu (`Đề bài`)** | 43 | **43** | 0 | 0 | Ban đầu `2/43` → hoàn thành `43/43` (đối chiếu `Đáp án`: `43/43`) |
| **Mục 4 · Tình huống sự cố (`S1`–`S8`)** | 8 | **8** | 0 | 0 | 8/8 sự cố & khôi phục đạt hoàn toàn; chấm lại sau S8: `43/43` |
| **Mục 5 · Giao diện & chức năng (`G1`–`G18`)** | 18 | **16** | **1** | **1** | Lỗi `G18` (tràn ngang `Kho Lab` ở `375px`); `G5` Xuất đạt, Nhập bị giới hạn sandbox `blob:` |
| **Tổng cộng bảng kiểm tra (`P` + `S` + `G`)** | **65** | **62** | **2** | **1** | 2 lỗi chính + 5 vấn đề kỹ thuật/UX phụ ghi chi tiết ở Mục 6 |

> [!IMPORTANT]
> Hai lỗi xác nhận tái hiện được 100%:
> 1. **`P8.2` (Nặng):** Lệnh `ssh -l quantri 10.10.255.100` trên `PC-IT` in `Password:` rồi lập tức báo `% Authentication failed.` mà không dừng chờ nhập mật khẩu (tái hiện trên cả **Đề bài** và **Đáp án**).
> 2. **`G18` (Nhẹ):** Trang **Kho Lab (`#/labs`)** ở độ rộng `375px` bị tràn ngang do thanh tab `Chọn bộ bài Lab` dài `350.23px` tại `x=33px`, làm cắt chữ tab `Lab cá nhân (0)` thành `"Lab cá nhân ("` và xuất hiện thanh cuộn ngang.

---

## 1. Chuẩn bị & Trạng thái ban đầu

- Đăng nhập thành công với `test@cnetlab.example`, chuyển tới `https://netlab.congnhat.io.vn/#/dashboard` (*Tổng quan học tập*).
- Trong **My Lab Riêng** (`#/my-labs`), cả hai bài lab mẫu đều đã có sẵn (`34 thiết bị`, `42 kết nối`, `v1`):
  - **Kiểm thử tổng hợp · Đề bài** (`#/my-labs/f156041c-641b-40c4-bb0c-932f0311e4e7`)
  - **Kiểm thử tổng hợp · Đáp án** (`#/my-labs/d460a192-bdf1-4f4d-a69f-686cabfbbbde`)
- Trạng thái chấm ban đầu của **Đề bài**: **2 / 43 đạt** (`6 · PC-DT không tới được mạng nhân viên` và `8 · PC-NV1 không SSH được vào R-HCM`), khớp hoàn toàn mô tả đề bài.
- Đã thử kết hợp **cả cửa sổ Cấu hình (GUI)** (`SW-BIEN` toàn phần, `CORE1` ở `G6`–`G7`, `WLC1` ở `P7.1`) **và CLI** cho các thiết bị còn lại; toàn bộ khối lệnh đáp án trong phụ lục đều được CLI chấp nhận với **0 lỗi cú pháp**.

---

## 3. Kết quả kiểm thử theo từng phần (`P1.1`–`P8.4`)

### Phần 1 · Switching ở trụ sở *(Tiến độ mục tiêu: 8/43 — 6/8 mục Phần 1)*

- `SW-BIEN` được cấu hình hoàn toàn qua cửa sổ **Cấu hình (GUI)** (`VLAN` + `Cổng switch` + `Xem trước lệnh` + `Áp dụng`) và đối chiếu khớp bằng `show running-config` & `show vlan brief`.
- `CORE1`, `CORE2`, `ACC1`, `ACC2` được cấu hình qua CLI (0 lỗi).

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P1.1** | CORE1 | `show etherchannel summary` | `1 Po1(SU) LACP Gi0/23(P) Gi0/24(P)` | **Đạt** |
| **P1.2** | CORE1 | `show standby brief` | Sau Phần 1: `Vl10` tạm Standby (Pri 90) vì `track 1` theo dõi `Gi0/2` nối `R-HCM` đang down. Sau Phần 2 (khi `R-HCM` lên): `Vl10`, `Vl40`, `Vl99` đều **Active** (Pri 120); `Vl20`, `Vl50` **Standby** (Pri 100) | **Đạt** |
| **P1.3** | ACC1 | `show spanning-tree vlan 10` | `Gi0/23` `Root FWD`, `Gi0/24` `Altn BLK`, Root Priority `4106` (`CORE1`) | **Đạt** |
| **P1.4** | PC-NV1 | `ipconfig` | IPv6 tự nhận `2001:db8:10:10:a8bb:ccff:fe00:1c9`. IPv4 giữ `169.254.2.202` sau >35s → chạy `ipconfig /renew` nhận `10.10.10.101/24`, gateway `10.10.10.1` *(ghi nhận lưu ý DHCP ở Mục 6)* | **Đạt** |
| **P1.5** | ACC1 | `show ip dhcp snooping binding` | Có `PC-NV1` (`10.10.10.101`, VLAN 10, `Gi0/1`) và `PC-KT1` (`10.10.20.100`, VLAN 20, `Gi0/2`) | **Đạt** |
| **P1.6** | ACC2 | `show authentication sessions` | `Gi0/2`, `aabb.cc00.01cc`, `dot1x`, `DATA`, `Auth`; `PC-NV2` thực tế nhận `10.10.10.100/24` *(tuy nhiên mục tự chấm `1 · PC-NV2` báo lỗi ở Phần 1–6 — xem Mục 6)* | **Đạt** |

### Phần 2 · Định tuyến trong trụ sở & Phần 3 · Cặp firewall *(Tiến độ mục tiêu: 19/43 — 4/4 Phần 2, 6/6 Phần 3)*

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P2.1** | CORE1 | `show ip ospf neighbor` | Thấy `CORE2` (`10.10.255.102`, `FULL/BDR`), `FW1` (`10.10.254.1`, `FULL/DROTHER`), `R-HCM` (`10.10.255.100`, `FULL/-`) | **Đạt** |
| **P2.2** | CORE1 | `show ipv6 ospf neighbor` | Thấy `CORE2` (`Vlan10`, `Vlan40`, `FULL/BDR`) và `R-HCM` (`Gi0/2`, `FULL/BDR`) | **Đạt** |
| **P2.3** | PC-NV1 | `ping 2001:db8:10:ff::1` | 4/4 replies (`time<1ms`–`2ms`, 0% loss) | **Đạt** |
| **P3.1** | FW1 | `show failover` | `This host: Primary - Active`, `Other host: Secondary - Standby Ready`, `FO GigabitEthernet0/7 (up)` | **Đạt** |
| **P3.2** | FW1 | `show track` | `Track 1` · `Reachability is Up`, `Latest operation return code: OK`, `RTT 1 ms` | **Đạt** |
| **P3.3** | PC-NV1 | `tracert -d 198.51.100.10` | Hop 1: `10.10.10.2` → Hop 2: `203.0.113.1` → Hop 3: `198.51.100.10` | **Đạt** |
| **P3.4** | FW1 | `packet-tracer input outside tcp 198.51.100.10 12345 203.0.113.4 443` | Có pha `UN-NAT` (`203.0.113.4/443` → `172.16.10.10/443`), `ACCESS-LIST` allow, `Action: allow` | **Đạt** |
| **P3.5** | FW1 | `packet-tracer ... 203.0.113.4 22` | Có pha `UN-NAT`, bị chặn ở `OUTSIDE-IN`, `Action: drop` (`acl-drop`) | **Đạt** |
| **P3.6** | PC-NHA | Trình duyệt mở `https://203.0.113.4` | Hiện cảnh báo `(60) Certificate name mismatch` → bấm `Tiếp tục một lần` → HTTP 200 OK, hiển thị trang `Công ty` (`www.congty.lab`, DMZ `172.16.10.10`) | **Đạt** |

### Phần 4 · MPLS, BGP, RIP và chi nhánh Đà Nẵng *(Tiến độ mục tiêu: 26/43 sau P4; 8/8 Phần 4 đạt từ P5)*

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P4.1** | PE1 | `show isis neighbors` | `P1`, `L2`, `Gi0/0`, `172.31.0.2`, `UP` | **Đạt** |
| **P4.2** | PE1 | `show mpls forwarding-table` | `10.255.0.3/32` có nhãn ra `17` qua `Gi0/0`; `10.10.0.0/16[V]` qua `Gi0/1` (`172.30.1.2`) | **Đạt** |
| **P4.3** | PE1 | `show ip bgp vpnv4 all` | Cả 3 mạng `10.20.10.0/24`, `10.20.20.0/24`, `10.20.50.0/24` qua Next Hop `10.255.0.3`, Path `65020 i` | **Đạt** |
| **P4.4** | R-HCM | `show ip route 10.20.10.0` | `Known via "bgp 65010", distance 20, metric 0`, next-hop `172.30.1.1` | **Đạt** |
| **P4.5** | R-DN | `show ip route rip` | `R 10.20.50.0/24 [120/1] via 10.20.255.2, GigabitEthernet0/1` | **Đạt** |
| **P4.6** | PC-NV1 | `tracert -d 10.20.50.10` | 8 chặng qua `172.30.1.1` (PE1) → `172.31.0.2` (P1) → `172.30.2.1` → `172.30.2.2` → `10.20.255.2` → `10.20.50.10`, độ trễ ~`9 ms` | **Đạt** |

### Phần 5 · DMVPN, PPPoE và firewall trên router *(Tiến độ mục tiêu: 33/43 — 6/6 Phần 5)*

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P5.1** | R-CT | `show pppoe session` | `1 client session`, `Gi0/0`, `Di1`, `UP` | **Đạt** |
| **P5.2** | R-HCM | `show dmvpn` | `Type:Hub, NHRP Peers:2`: `10.0.100.2` (`192.0.2.6`, `UP`) và `10.0.100.3` (`100.70.0.11`, `UP`) | **Đạt** |
| **P5.3** | R-HCM | `show ip eigrp neighbors` | `10.0.100.2` và `10.0.100.3` trên `Tunnel0` | **Đạt** |
| **P5.4** | PC-CT | `ping 10.10.40.10` | Sau `ipconfig /renew` nhận `10.30.10.100/24`; ping `10.10.40.10` đạt 4/4 replies (`2ms`–`4ms`, 0% loss) | **Đạt** |
| **P5.5** | R-CT | `show policy-map type inspect zone-pair sessions` | Đủ 3 zone-pair: `TRONG-NGOAI`, `TRONG-VPN`, `VPN-TRONG` | **Đạt** |

### Phần 6 · VPN với đối tác & VPN nhân viên *(Tiến độ mục tiêu: 40/43 — 5/5 Phần 6, 3/3 Phần 7)*

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P6.1** | PC-DT | `ping 10.10.40.10` hai lần | Lần 1: 3/4 replies (gói đầu dựng IKEv2); Lần 2: **4/4 replies** (`1ms`, `TTL=63`, 0% loss) | **Đạt** |
| **P6.2** | FW1 | `show crypto ikev2 sa` | `Remote 203.0.113.18/500`, `Status:UP-ACTIVE`, `aes-256/sha256/group 14` | **Đạt** |
| **P6.3** | FW1 | `show crypto ipsec sa` | `#pkts encaps: 7`, `#pkts decaps: 7` (lớn hơn 0), `peer 203.0.113.18` | **Đạt** |
| **P6.4** | PC-DT | `ping 10.10.10.2` | `Reply from 203.0.113.17: Destination net unreachable.` (không tới được mạng nhân viên) | **Đạt** |
| **P6.5** | FW1 | `show vpn-sessiondb anyconnect` | `Username: an`, `Assigned IP: 10.99.0.10`, `Group Policy: NHANVIEN`, `Tunnel Group: NHANVIEN-VPN` | **Đạt** |
| **P6.6** | PC-NHA | `curl http://10.10.40.10` | Trả HTML `<title>Cổng nội bộ</title>` · `file.congty.lab` · *Chỉ mở từ mạng công ty hoặc VPN* | **Đạt** |
| **P6.7** | PC-NHA | `ping 10.10.10.2` | `Request timed out.` × 4 (100% loss, bị `VPN-FILTER` chặn) | **Đạt** |
| **P6.8** | PC-NHA | `ping 198.51.100.10` | 4/4 replies (`time<1ms`, `TTL=62`, split-tunnel hoạt động đúng) | **Đạt** |

### Phần 7 · Wi-Fi

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P7.1** | WLC1 | Mở cửa sổ cấu hình (GUI) | `AP1` đã nối (`10.10.99.100`, `joined WLC1`), SSID `CongTy` (`WPA2-Enterprise`, VLAN 50) `Enabled`, client `LAPTOP1` (`10.10.50.100`) trạng thái `RUN` | **Đạt** |
| **P7.2** | LAPTOP1 | `ipconfig` | Tự động kết nối Wi-Fi `CongTy` và nhận `10.10.50.100/24`, gateway `10.10.50.1` | **Đạt** |
| **P7.3** | LAPTOP1 | `ping 10.10.40.10` | Lần 1: 3/4 replies; Lần 2: **4/4 replies** (`2ms`–`3ms`, 0% loss) | **Đạt** |

### Phần 8 · Quản trị và QoS *(Hoàn thành phần làm bài: **43 / 43 mục tiêu**)*

| Mã | Thiết bị | Lệnh / Việc làm | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | --- | :---: |
| **P8.1** | R-HCM | `show ntp associations` | `*~10.10.255.101`, `st 3`, `reach 377` | **Đạt** |
| **P8.2** | PC-IT | `ssh -l quantri 10.10.255.100` | Sau `ipconfig /renew` (`10.10.99.101/24`), gõ lệnh với **1 phím Enter duy nhất** chỉ in `Password:` rồi **lập tức** báo `% Authentication failed.` và đóng kết nối, không chờ nhập mật khẩu. Tái hiện giống hệt trên cả **Đề bài** (CLI + Desktop CMD) và **Đáp án** *(xem Lỗi #1 ở Mục 6)* | **Lỗi** |
| **P8.3** | PC-NV1 | `ssh -l quantri 10.10.255.100` | `% Connection refused by remote host` | **Đạt** |
| **P8.4** | R-DN | `show policy-map interface Gi0/3` | Đủ 3 lớp: `THOAI` (`Priority: 20%`), `NGHIEP-VU` (`bandwidth percent 40`), `class-default` (`Flow Based Fair Queueing`) | **Đạt** |

**Hoàn thành phần làm bài:** **43 / 43 mục tiêu** (đã lưu phiên bản `v2` trên lab Đề bài; kiểm tra chéo trên lab **Đáp án** cũng đạt **43 / 43**).

![Hoàn tất cấu hình bài lab đạt 43/43 mục tiêu](C:/Users/congnhat/.gemini/antigravity/brain/c57e137a-4afe-407f-a625-d9b65b4c7398/browser_evidence/34f64b03-6c43-4b8b-87ba-39c27566f194/final_step_394.png)

---

## 4. Kết quả kiểm thử Tình huống sự cố (`S1`–`S8`)

Thực hiện trực tiếp trên bài lab đã đạt `43/43`; khôi phục và xác minh xong từng tình huống trước khi chuyển tiếp.

| Mã | Tóm tắt sự cố | Kết quả quan sát khi gây sự cố | Kết quả sau khôi phục | Kết quả |
| --- | --- | --- | --- | :---: |
| **S1** | `ISP-A Gi0/1 shutdown` (60s) | `FW1 show track` báo `Down (Timeout)`; `CORE1 0.0.0.0/0` chuyển sang `10.10.255.1` (metric 100); `PC-NV1` ping `198.51.100.10` đạt 4/4 | `no shutdown` (60s): `Track 1 Up`, `CORE1 0.0.0.0/0` quay lại `10.10.254.1` (metric 10) | **Đạt** |
| **S2** | `PE1 Gi0/1 shutdown` (35s) | `R-HCM` route `10.20.10.0/24` chuyển sang `eigrp 100` qua `10.0.100.2 (Tunnel0)`; `PC-NV1` ping `10.20.50.10` đạt 4/4 (`9ms`–`10ms`) | *(Giữ sang S3, sau đó khôi phục chung)* | **Đạt** |
| **S3** | Giữ S2, `PC-CT` ping `10.20.50.10` × 2 | Lần 1 `TTL=124` (qua hub), lần 2 `TTL=125` (trực tiếp); `R-CT show ip nhrp shortcut` có `10.20.50.0/24 via 10.0.100.2, Tunnel0, NBMA 192.0.2.6` | `PE1 Gi0/1 no shutdown` (90s): `R-HCM` `10.20.10.0/24` trở lại `bgp 65010` qua `172.30.1.1` | **Đạt** |
| **S4** | `SW-BIEN Gi0/2 shutdown` (60s) | `FW2 show failover`: `This host: Secondary - Active`; `CORE1 0.0.0.0/0` giữ `10.10.254.1`; `PC-NV1` ping `198.51.100.10` 4/4; `PC-DT` ping `10.10.40.10` lần 2 đạt 4/4 | `no shutdown` (60s) + `FW1#failover active`: `FW1` về `Primary - Active`, `FW2` về `Standby Ready` | **Đạt** |
| **S5** | `CORE1 Gi0/2 shutdown` (25s) | `CORE2 show standby brief`: `Vl10` chuyển `Active` (Pri 100), `CORE1` xuống `Standby` (Pri 90); `PC-NV1` ping `10.20.50.10` lần 2 đạt 4/4 | `no shutdown` (25s): `CORE1 Vl10` về lại `Active` (Pri 120) | **Đạt** |
| **S6** | `CORE1 Gi0/23 shutdown` | `CORE1 show etherchannel summary`: `Po1(SU)` giữ hoạt động với `Gi0/23(D) Gi0/24(P)` | `no shutdown`: `Po1(SU)` phục hồi cả `Gi0/23(P) Gi0/24(P)` | **Đạt** |
| **S7** | `R-HCM` bỏ `route-map EIGRP-OSPF` | `CORE1 show ip route 10.0.0.0` hiện `10.0.0.0/8` qua `10.10.255.1`; `PC-NHA` ping `10.10.40.10` mất 100% (4/4 timeout) | Gắn lại `route-map EIGRP-OSPF`: `10.0.0.0/8` biến mất (`% Subnet not in table`), `PC-NHA` ping `10.10.40.10` đạt 4/4 | **Đạt** |
| **S8** | `PC-NHA` ngắt VPN, nhập sai mật khẩu | Báo `Không kết nối được VPN.` / `Sai tên đăng nhập hoặc mật khẩu`, trạng thái `Chưa kết nối` | Nhập đúng `Vpn-An26` → kết nối lại (`10.99.0.10/24`), ping `10.10.40.10` đạt 4/4 | **Đạt** |

*Kiểm tra chấm mục tiêu sau khi khôi phục toàn bộ S1–S8: **43 / 43 đạt**.*

---

## 5. Kết quả kiểm thử Giao diện và Chức năng khác (`G1`–`G18`)

| Mã | Hạng mục | Kết quả thực tế quan sát được | Kết quả |
| --- | --- | --- | :---: |
| **G1** | Đăng xuất, sai mật khẩu, đúng mật khẩu | Đăng xuất → nhập mật khẩu sai bị HTTP 401 + báo `Email hoặc mật khẩu không đúng.`; nhập đúng → HTTP 200 vào **Tổng quan** (`#/dashboard`) | **Đạt** |
| **G2** | Đổi VI/EN & sáng/tối, tải lại trang | Đổi sang `EN` + Dark mode (`data-theme="dark"`), reload trang giữ nguyên cả hai; chuyển lại `VI` + Light sạch sẽ | **Đạt** |
| **G3** | Đổi hostname, Lưu phiên bản, đóng/mở lại | Đổi `R-KHO` → `R-KHO-QA`, lưu `v3`, thoát sang `about:blank` rồi mở lại từ My Lab: `R-KHO-QA` còn nguyên, **Lịch sử** có `v3` | **Đạt** |
| **G4** | Lịch sử: khôi phục phiên bản cũ | Khôi phục `v2` (tạo bản `v4 · Khôi phục từ phiên bản 2`), `show running-config \| include hostname` trở lại `hostname R-KHO` | **Đạt** |
| **G5** | Xuất lab ra tệp, tạo lab mới từ tệp | **Xuất:** Đạt (tạo tải xuống `.cnetlab.json`). **Nhập từ chính tệp vừa xuất:** Bị giới hạn bởi sandbox trình duyệt `webview_browser` không lưu tệp `blob:` xuống đĩa (`download.path() = null`) nên không nạp lại được tệp vừa xuất; đã kiểm tra UI `Nhập file JSON` (tạo được lab nhưng thiếu validate JSON — xem Lỗi #4) | **Bỏ qua** |
| **G6** | CORE1 Cấu hình: đổi mô tả cổng, Xem trước & Áp dụng | Đổi `Gi0/5` → `SRV-GUI-TEST`, `Xem trước lệnh` sinh đúng block `configure terminal / interface GigabitEthernet0/5 / description SRV-GUI-TEST`, `Áp dụng` thành công và `show running-config` có thay đổi | **Đạt** |
| **G7** | CORE1 CLI đổi mô tả → Form cập nhật theo | CLI đổi `Gi0/5` → `SRV-CLI-TEST`, form GUI cập nhật đúng `SRV-CLI-TEST` (`Khớp với thiết bị`). *(Lưu ý nhỏ: tab Cấu hình & CLI không mở song song; khi chuyển tab phải chọn lại cổng)* | **Đạt** |
| **G8** | CLI: `sh ip int br`, `Tab`, `?`, lệnh sai | `sh ip int br` chạy tốt; `Tab` hoàn tất lệnh; `show ip ?` liệt kê gợi ý; `show ip boguscmd` báo `% Invalid input detected at '^' marker.` có dấu `^` đúng vị trí | **Đạt** |
| **G9** | Gói tin: ping từ PC-NV1, xem từng chặng & lớp | Hiện đủ từng chặng (`PC-NV1 Eth0 → ACC1 Gi0/1 → CORE1 → SRV` và chiều về) và từng lớp (`Ethernet II`, `IPv4`, `ICMP`) | **Đạt** |
| **G10** | Vùng màu & Ghi chú: đổi màu, độ mờ, lưu lại | Tạo `QA Zone G10` (`#0891b2`, `35%`) và `QA Note G10` (`#16a34a`, `60%`), tải lại trang vẫn giữ nguyên | **Đạt** |
| **G11** | Sandbox: StackWise × 3, rút cáp 2 & 3 | Hiện cảnh báo `"Cụm đã đứt đôi..."`, Switch 3 chuyển `"3 · Đang điều khiển (cụm tách ra)"` và có nút **Mở console** hoạt động | **Đạt** |
| **G12** | Nối lại cáp stack ở G11 | Cảnh báo biến mất, Switch 3 khởi động lại (`3 · Đang khởi động`, log `reason stack merge` / `%STACKMGR-6-SWITCH_ADDED`) rồi nhập cụm `Vòng kín, 480G` | **Đạt** |
| **G13** | Data Center: switch + patch panel, cắm cáp, 2D vs 3D | Cắm `SW2 Gi0/1 → PP2 01 FRONT` đèn patch panel sáng cam (`Patched (No Active Link)`); cắm `SW2 Gi0/2 → SW1 Gi0/4` cả 2 đèn sáng xanh (`Up / Forwarding`); vị trí U, cáp và LED giữa 3D và 2D khớp nhau | **Đạt** |
| **G14** | Data Center: nhấp đúp cổng rút cáp, cắm cổng khác | Nhấp đúp `SW1 Gi0/5` vào chế độ di chuyển cáp, bấm `SW1 Gi0/6` chuyển cáp mượt sang cổng mới trên cả 2D và 3D | **Đạt** |
| **G15** | Data Center: thêm tủ rack 2, nối cáp giữa 2 tủ | Thêm `RACK A02` + `SW3`, nối `SW1 Gi0/7 ↔ SW3 Gi0/1`: đèn xanh 2D/3D, `SW1#show cdp neighbors` thấy `SW3` trên `Gig 0/7` | **Đạt** |
| **G16** | Kho Lab: mở bài, làm theo đáp án, chấm | Bài `Khởi động & cấu hình cơ bản Router` (`#/labs/router-basics`): hoàn thành và chấm đạt **`7/7`** mục tiêu | **Đạt** |
| **G17** | Thi thử: làm vài câu rồi nộp | Thi `Quick (20 câu / 24 phút)`, trả lời 4 câu rồi nộp → hiển thị điểm `50/1000` (`1/20`), thống kê 5 domain và giải thích chi tiết từng câu | **Đạt** |
| **G18** | Thu cửa sổ còn `375px` | 4/5 trang đạt (`Tổng quan`, `My Lab`, `Thi thử`, `Sandbox`). **Trang `Kho Lab (#/labs)` lỗi tràn ngang**: thanh tab `Chọn bộ bài Lab` tràn quá `375px` (`380.2px`), cắt chữ `"Lab cá nhân ("` và tạo thanh cuộn ngang *(xem Lỗi #2)* | **Lỗi** |

![Lỗi tràn ngang trang Kho Lab ở độ rộng 375px (G18)](C:/Users/congnhat/.gemini/antigravity/brain/c57e137a-4afe-407f-a625-d9b65b4c7398/browser_evidence/34f64b03-6c43-4b8b-87ba-39c27566f194/final_step_765.png)

---

## 6. Ghi lỗi & Vấn đề phát hiện

### Lỗi #1 — SSH từ máy tính giả lập (`PC-IT`) không dừng chờ nhập mật khẩu

```text
Mã kiểm tra: P8.2
Mức độ: nặng
Thiết bị và lệnh (hoặc nút) đã dùng: PC-IT (cả tab CLI ở bảng bên phải và ứng dụng CMD trong Desktop), lệnh `ssh -l quantri 10.10.255.100` (gửi bằng đúng 1 phím Enter, không có ký tự xuống dòng thừa). Đã kiểm tra chéo trên cả bài lab "Kiểm thử tổng hợp · Đề bài" và "Kiểm thử tổng hợp · Đáp án".
Mong đợi: Sau khi gõ `ssh -l quantri 10.10.255.100`, terminal hiện `Password:` và dừng chờ người dùng gõ `Quantri-Lab26` rồi đăng nhập vào prompt `R-HCM#`.
Thực tế (dán đầu ra CLI hoặc ảnh):
C:\>ssh -l quantri 10.10.255.100
Password:
% Authentication failed.

[Connection to 10.10.255.100 closed by foreign host]
(Kiểm tra `ssh -h` cũng chỉ có cú pháp `Usage: ssh -l <username> <host>`, không có tham số truyền mật khẩu. Đáng chú ý là mục tiêu tự chấm `8 · SSH vào R-HCM từ PC-IT` vẫn báo Đạt, chứng tỏ cấu hình SSH/ACL trên R-HCM đúng nhưng client SSH tương tác trên PC giả lập bị lỗi không chờ input.)
Lặp lại được không: Có (100% trên cả Đề bài và Đáp án).
```

### Lỗi #2 — Trang Kho Lab (`#/labs`) bị tràn ngang và cắt chữ ở viewport `375px`

```text
Mã kiểm tra: G18
Mức độ: nhẹ
Thiết bị và lệnh (hoặc nút) đã dùng: Thu kích thước trình duyệt về 375×812 px, truy cập trang Kho Lab (`https://netlab.congnhat.io.vn/#/labs`).
Mong đợi: Không vỡ bố cục, không bị cắt chữ và không xuất hiện thanh cuộn ngang ở mức trang.
Thực tế (dán đầu ra CLI hoặc ảnh):
Thanh tab lọc `Chọn bộ bài Lab` (`Hệ thống (87)` | `50 lab trọng tâm` | `Lab cá nhân (0)`) không tự xuống dòng hoặc cuộn nội bộ (bounding box x=33, width=350.23 → mép phải 383.23px > 375px). Tab thứ 3 `Lab cá nhân (0)` bị đẩy tràn ra ngoài khung card (mép phải 380.2px), bị cắt chữ hiển thị thành `"Lab cá nhân ("` và làm xuất hiện thanh cuộn ngang ở đáy màn hình.
Ảnh minh chứng: final_step_765.png (đính kèm phía trên).
Lặp lại được không: Có (100% ở viewport 375px).
```

### Lỗi #3 — Công cụ tự chấm `Mục tiêu -> Kiểm tra` báo lỗi không ổn định với 802.1X+DHCP (`PC-NV2`) và ping đa chặng (`PC-KHO`)

```text
Mã kiểm tra: P1.6 / P4.6 (Mục tiêu tự chấm Phần 1 & Phần 4)
Mức độ: nặng
Thiết bị và lệnh (hoặc nút) đã dùng: Nút `Mục tiêu (43)` → `Kiểm tra` sau khi hoàn thành từng phần 1, 2, 3, 4, 5, 6 trên lab "Kiểm thử tổng hợp · Đề bài".
Mong đợi:
- Ngay sau Phần 1, khi `ACC2#show authentication sessions` đã hiển thị `Gi0/2 dot1x Auth` và `PC-NV2` đã nhận `10.10.10.100/24`, mục `1 · PC-NV2 qua được 802.1X và nhận IP` phải báo Đạt.
- Ngay sau Phần 4, khi `PC-NV1` đã ping và tracert đủ 8 chặng qua MPLS tới `10.20.50.10`, mục `4 · PC-NV1 ping được PC-KHO (RIP → BGP → OSPF)` phải báo Đạt.
Thực tế (dán đầu ra CLI hoặc ảnh):
- Mục `1 · PC-NV2 qua được 802.1X và nhận IP` báo lỗi liên tiếp 6 lần trong các Phần 1→6 với địa chỉ APIPA ngẫu nhiên mỗi lần chấm:
  ✗ 1 · PC-NV2 qua được 802.1X và nhận IP — PC-NV2 has a self-assigned 169.254.35.88 / 169.254.39.75 / 169.254.71.61 / 169.254.112.121 / 169.254.139.45 / 169.254.174.53 (no DHCP server answered)
  (dù trong mô phỏng live `PC-NV2` luôn giữ IP `10.10.10.100/24`), sau đó đột ngột chuyển sang Đạt ở lần chấm cuối Phần 8 và sau S8.
- Mục `4 · PC-NV1 ping được PC-KHO (RIP → BGP → OSPF)` báo lỗi ngay sau Phần 4 (`PC-NV1 cannot reach 10.20.50.10 (requests time out)`), dù trong mô phỏng live gói ping thứ 4 và tracert 8 chặng đều thông; sang Phần 5 thì mục này chuyển sang Đạt.
Lặp lại được không: Thường xuyên trong các lần chấm trung gian (nghi ngờ cửa sổ thời gian hội tụ 802.1X/RADIUS/DHCP và ARP warmup đa chặng của bộ chấm nền chưa đủ dài).
```

### Lỗi #4 — Nhập file JSON chưa kiểm tra schema hợp lệ, gây lỗi JavaScript thô khi mở lab

```text
Mã kiểm tra: G5 (Nhập file JSON)
Mức độ: nhẹ
Thiết bị và lệnh (hoặc nút) đã dùng: My Lab → `+ Lab mới` → `Nhập file JSON` → chọn tệp `.cnetlab.json` có cấu trúc liên kết không đúng schema mẫu → bấm `Tạo và mở lab`.
Mong đợi: Hệ thống kiểm tra định dạng/schema tệp JSON trước khi lưu và hiển thị thông báo lỗi tiếng Việt rõ ràng nếu tệp không hợp lệ.
Thực tế (dán đầu ra CLI hoặc ảnh):
Hệ thống vẫn chấp nhận tạo lab mới thành công (`Thiết bị 2 · Kết nối 1 · v1`), sau đó khi mở lab thì hiển thị thông báo lỗi JavaScript thô:
`Không dựng được topology: .for is not iterable`
Lặp lại được không: Có (100% khi nhập file JSON sai schema links).
```

### Lỗi #5 — Các máy tính (PC) ở trạng thái APIPA không tự xin lại DHCP sau khi cấu hình DHCP server/relay

```text
Mã kiểm tra: P1.4, P4, P5.4, P8.2
Mức độ: nhẹ
Thiết bị và lệnh (hoặc nút) đã dùng: Sau khi cấu hình xong VLAN/SVI/DHCP relay/DHCP pool và chờ >35–60 giây, chạy `ipconfig` trên `PC-NV1`, `PC-KT1`, `PC-DN1`, `PC-DN2`, `PC-CT`, `PC-IT`.
Mong đợi: Theo hướng dẫn ("Sau khi đổi cấu hình, chờ 30 đến 60 giây cho các giao thức hội tụ"), PC tự nhận IP động từ DHCP (tương tự `PC-NV2` và `LAPTOP1`) mà không cần gõ lệnh thủ công.
Thực tế (dán đầu ra CLI hoặc ảnh):
IPv6 SLAAC trên `PC-NV1` tự nhận (`2001:db8:10:10:...`), nhưng IPv4 trên toàn bộ 6 máy `PC-NV1`, `PC-KT1`, `PC-DN1`, `PC-DN2`, `PC-CT`, `PC-IT` vẫn giữ địa chỉ APIPA `169.254.2.x` sau >35 giây; chỉ khi mở từng máy gõ `ipconfig /renew` thì các máy mới nhận đúng IP từ DHCP ngay lập tức.
Lặp lại được không: Có (100% với các PC đã rơi về APIPA từ trước khi mở lab Đề bài).
```

### Ghi chú cải thiện nhỏ (UX / Hạ tầng)

1. **Tên tệp xuất `.cnetlab.json` không đồng nhất và mất dấu tiếng Việt (`G5`):** Nút `Xuất` trong trang lab xuất `Ki-m-th-t-ng-h-p-b-i.cnetlab.json`, trong khi nút `Xuất JSON` ngoài danh sách My Lab xuất `kiem-thu-tong-hop-e-bai.cnetlab.json` (mất chữ `đ`).
2. **CSP chặn Cloudflare Web Analytics:** Trên trang tải ứng dụng xuất hiện lỗi console `Refused to load the script 'https://static.cloudflareinsights.com/beacon.min.js/...' because it violates CSP script-src 'self'`.
3. **SW-BIEN GUI `Xem trước lệnh`:** Khi cổng mặc định đã là `Access`, bấm `Xem trước lệnh` không xuất dòng `switchport mode access` trừ khi người dùng chuyển đổi lại chế độ cổng.
4. **Ngắt dòng mô tả dài của `show ip ?` (`G8`):** Ở độ rộng panel CLI bên phải mặc định, một số dòng mô tả dài của lệnh `?` bị cắt giữa từ (ví dụ `otocol (EIGRP)`, `rs and statistics`).
5. **Tệp xuất lab đính kèm:** Do hạn chế `webview_browser` với tải xuống `blob:` (`download.path() = null`), tệp `.cnetlab.json` không được lưu ra ổ đĩa cục bộ; toàn bộ cấu hình 43/43 vẫn đang được lưu an toàn tại **phiên bản `v2` / `v4`** của lab **Kiểm thử tổng hợp · Đề bài** trong tài khoản `test@cnetlab.example`.
