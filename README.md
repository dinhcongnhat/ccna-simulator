# OneNetLab — CCNA & Data Center Lab 3D

Nền tảng học tập, thực hành mạng máy tính toàn diện (**OneNetLab**) kết hợp **Data Center & 19-inch Rack Lab 3D** xây dựng trên nền tảng mô phỏng thuần TypeScript phía trình duyệt từ [`Onesayi/ccna-simulator`](https://github.com/Onesayi/ccna-simulator) (MIT).

> **Tuyên bố miễn trừ / Disclaimer:** Dự án này là nền tảng mô phỏng và đào tạo độc lập phục vụ học tập theo khung nội dung CCNA 200-301 v2.0. Dự án **không liên kết, không được tài trợ và không được chứng nhận bởi Cisco Systems, Inc.** Toàn bộ vỏ thiết bị 3D được tạo mới bằng hình học procedural tổng quát, không sử dụng logo hay hình ảnh độc quyền.

---

## Thực hành dịch vụ OneNetLab

Để bắt đầu nhanh, mở **My Lab → Lab mới → Nhập file JSON** rồi chọn một tệp mẫu. Cả sáu tệp đều chứa cấu hình khởi đầu và dùng được khi chưa đăng nhập.

**Chỉ sử dụng thông tin đăng nhập dành cho bài tập.** Tệp JSON và các phiên bản My Lab có thể chứa khóa Wi-Fi, khóa RADIUS và tài khoản mô phỏng. Hãy kiểm tra nội dung trước khi chia sẻ. Lệnh `show run-config commands` trên WLC che khóa khi hiển thị.

| Tệp | Thao tác kiểm tra |
| --- | --- |
| [Web và DNS](docs/examples/web-dns.cnetlab.json) | Trên PC1 mở `https://www.onenetlab.local`, sau đó thử `https://alias.onenetlab.local` để xem cảnh báo chứng chỉ. |
| [Điện thoại CME](docs/examples/phone-cme.cnetlab.json) | Trên PHONE1 nhập 1002 rồi chọn Gọi. Mở PHONE2 và chọn Trả lời. |
| [Wi-Fi Enterprise](docs/examples/wifi-enterprise.cnetlab.json) | Trên LAPTOP1 kiểm tra SSID Corp, IP VLAN 20 và mở `http://192.168.10.100`. Dùng tài khoản lab `alice` với mật khẩu `Wonder1` để kết nối lại. |
| [Ba chi nhánh](docs/examples/three-branches.cnetlab.json) | Trên PC1 chạy `tracert 10.2.10.10`, tháo cáp HQ–BR1 rồi chạy lại để thấy đường vòng qua BR2 và thời gian tăng từ 6 ms lên 21 ms. Xem `show logging` trên HQ. |
| [CCIE demo](docs/examples/ccie-ospf-mpls.cnetlab.json) | 18 thiết bị, IPv4 và IPv6: OSPF bốn vùng với hai virtual link, MPLS LDP, RIPv2, EIGRP, EtherChannel. Trên PC1 chạy `tracert 178.1.3.100`, `shutdown` Gi0/0 trên R5 rồi chạy lại để thấy đường vòng. |
| [Doanh nghiệp vận hành thực tế](docs/examples/enterprise-operations.cnetlab.json) | 22 thiết bị: hai đường Internet (kênh thuê riêng và PPPoE), chi nhánh quay PPPoE, nhân viên ở nhà vào VPN, IPS đọc cả HTTPS, VPN và web chạy trên cả đường phụ, lõi 100G. Làm theo [hướng dẫn](docs/examples/enterprise-operations.md). |
| [Doanh nghiệp có firewall](docs/examples/enterprise-security.cnetlab.json) | 34 thiết bị: cặp firewall dự phòng, DMZ, hai ISP, Wi-Fi khách và chi nhánh qua VPN. Làm theo [hướng dẫn](docs/examples/enterprise-security.md). |
| [SFP-LX](docs/examples/sfp-lx.cnetlab.json) | Kiểm tra Gi0/25 của SW1 và Gi0/52 của SW2, sau đó thay cáp SM bằng MM để xem trạng thái lỗi. |

- Mở `#/labs/dns-records`. Trên SRV, vào GUI → Services → DNS để thêm bản ghi A trỏ tới IP của SRV. Trong HTTP, sửa `/index.html` và lưu. Đặt DNS của PC1 trỏ tới SRV rồi mở Web Browser hoặc gõ `curl http://www.ccna.lab`. Tên host phải khớp bản ghi vừa tạo. Dùng `ipconfig /displaydns`, `ipconfig /flushdns`, `nslookup -type=MX ccna.lab` và `curl -Iv https://www.ccna.lab` để chẩn đoán. Chứng chỉ dùng thời gian mô phỏng bắt đầu ngày 01/01/2026 UTC.
- Mở `#/labs/wlan-enterprise-guest`. Trên WLC1, dùng Web GUI để khai báo RADIUS và ánh xạ WLAN Corp vào giao diện staff. Thử mật khẩu sai và đúng trên LAPTOP1, kiểm tra địa chỉ DHCP VLAN 20 và truy cập `http://192.168.10.100`. RSSI là ước tính theo khoảng cách.
- Với điện thoại IP, cấu hình voice VLAN và PoE trên switch, DHCP option 150 và CME trên router. Xem [cấu hình hai máy 1001 và 1002](packages/engine/test/cme.test.ts). Kiểm tra `show ephone registered`, sau đó bấm gọi và trả lời. Capture hiển thị TFTP, SCCP qua TCP 2000 và RTP có DSCP 46. Mô hình hỗ trợ một line mỗi máy, chưa có truyền âm thanh hoặc tương tác với điện thoại vật lý.
- Trong Sandbox chọn switch Generic 24 GE hoặc 48 GE có SFP. Lắp LX ở hai đầu và chọn Quang SM. Thử thay bằng MM để thấy lỗi trong `show interfaces g0/25` trên switch 24 cổng. Dùng `show interfaces transceiver` và `show inventory` để xem module. Trong Data Center có thể thay module từ Inspector. Xem [đo hiệu năng rack 42U](docs/implementation/RACK_BENCHMARK.md).

HTTP và HTTPS chỉ chạy trên mạng IPv4 mô phỏng. TLS mô phỏng bản ghi bắt tay và kiểm tra tên, hạn chứng chỉ. Trình duyệt lọc HTML tĩnh bằng DOMPurify, giới hạn ảnh raster và điều hướng nội bộ. My Lab lưu cấu hình web và module quang cùng sơ đồ. Xem [phạm vi hỗ trợ](docs/implementation/CAPABILITY_MATRIX.md).

## Kiến trúc & Nguyên lý cốt lõi

1. **Pure Client-Side Simulation Engine (`@ccna-sim/engine`)**: Toàn bộ định tuyến, chuyển mạch, VLAN, STP, OSPF, DHCP, NAT, ACL, IPv6, Wireless, SSH/AAA, SNMP, RESTCONF/NETCONF cùng **87 bài lab hệ thống** (trong đó tuyển chọn lộ trình **50 Bài Lab Trọng Tâm CCNA** Việt hóa đầy đủ, chạy mượt trên cả **Lab 2D** lẫn **Tủ Rack 3D**) chạy trực tiếp bằng TypeScript trong trình duyệt — **không cần GNS3, EVE-NG, Cisco IOS image hay VM/container cho từng thiết bị**.
2. **Single Source of Truth (`@ccna-sim/lab-runtime`)**: Một phiên làm việc duy nhất đồng bộ thời gian thực giữa **Logical 2D (React Flow)**, **Rack 3D (React Three Fiber / Drei — lazy-loaded)**, **Rack 2D Elevation (fallback có hỗ trợ bàn phím)**, **IOS-style CLI (xterm.js)**, **Packet Capture**, **Passive Patch Panel Path Resolver**, **Power/PDU Graph** và **Grading**.
3. **Zero-Trust Server Authoritative Platform (`server/Academy.Api` + `apps/grader`)**:
   - **ASP.NET Core 8 Web API + EF Core 8 + PostgreSQL 16**: Quản lý người dùng, RBAC (`student`, `instructor`, `admin`), khóa học/bài học, ngân hàng câu hỏi (hỗ trợ import JSON/CSV qua vùng staging), kỳ thi tính giờ server (không lộ đáp án trong payload), audit log và phân tích kết quả.
   - **Isolated Authoritative Grader (`apps/grader`)**: Dịch vụ Node.js độc lập dùng chung chính xác commit engine đã pin và DSL kiểm tra định kiểu an toàn (không dùng `eval` / arbitrary JS) để phát lại snapshot lab và chấm điểm chống gian lận.
4. **Song ngữ & Trợ năng (Accessibility)**: Giao diện mặc định **Tiếng Việt (`vi`)** với nút chuyển nhanh sang **English (`en`)**; CLI giữ nguyên cú pháp chuẩn tiếng Anh; hỗ trợ đầy đủ bàn phím, chế độ Sáng/Tối và phục hồi khi mất WebGL context.

---

## Cấu trúc Monorepo

| Thư mục / Package | Vai trò |
|---|---|
| `packages/engine` | Bộ mô phỏng mạng thuần TypeScript (87 labs, 208 câu hỏi thi, 31 PBQ) với các hook vật lý tối thiểu (`powered`, link-liveness, `portCount`). |
| `packages/contracts` | Schema Zod định kiểu cho không gian vật lý, command envelope, projection, snapshot + migration và grading DSL. |
| `packages/device-catalog` | Danh mục thiết bị procedural tổng quát (Router 1U, Firewall 1U/2U, Switch 8/24 cổng, Core Switch L3, Server 2U, WLC, PC, Laptop, AP, Patch Panel 1U/24p, PDU 8 ổ, Cable Manager, Blank Panel). |
| `packages/lab-domain` | Hình học 19-inch Rack (mm→m, 1U=44.45mm), kiểm tra va chạm/độ sâu/cáp, trình giải đường dẫn Patch Panel đa đoạn, đồ thị nguồn/PDU & console, bộ sinh Rack theo seed (`mulberry32`) và Auto-Arrange. |
| `packages/engine-adapter` | Cầu nối 1–1 giữa trạng thái vật lý và `@ccna-sim/engine` (reconcile nguyên tử có rollback, đèn LED thật từ engine, trace gói tin, chấm điểm vật lý + logic). |
| `packages/lab-runtime` | Quản lý phiên làm việc (`LabSessionRuntime`), kiểm soát revision, dedup `requestId`, undo/redo có phạm vi, snapshot JSON + phục hồi cấu hình CLI/VLAN, và giao thức Web Worker. |
| `packages/ai-gateway` | **BYOK Multi-Provider LLM API Gateway** (17 nhà cung cấp: ChatGPT, Gemini, Claude, OpenRouter, DeepInfra, Groq, Together AI, DeepSeek, Mistral, xAI Grok, Fireworks, Cerebras, Perplexity, Cohere, Moonshot/Kimi, Ollama Local, Custom OpenAI-compat), **Network Context File Compiler** tự sinh file ngữ cảnh mạng thời gian thực từ engine (không dùng xử lý ảnh), và **Harness Prompt Engine** chống prompt-injection. |
| `apps/web` | Ứng dụng React 19 + Vite 8 + R3F v9 + Drei v10 + Dexie IndexedDB (Dashboard, Khóa học, Data Center 3D/2D Studio hỗ trợ nạp trực tiếp 50+ Lab CCNA vào Tủ Rack 3D, Kho Lab 157 bài gồm cả 50 Lab Trọng Tâm, Thi thử, PBQ, Ngân hàng 495 câu hỏi gồm trọn bộ 246 câu PDF kèm 26 sơ đồ Topology vector SVG tái tạo + luyện tập theo 30/50/100/số câu tự nhập, Soạn Lab có Publish Gate, Quản trị, BYOK AI Tutor Drawer 3 tab). |
| `apps/grader` | Dịch vụ chấm bài Node 22 độc lập (bundle ESM tại `apps/grader/dist/server.mjs`) chạy ở mạng nội bộ. |
| `server/Academy.Api` | Backend ASP.NET Core 8 + EF Core 8 + Npgsql (PostgreSQL 16) + xUnit tests (`server/Academy.Tests`). |
| `deploy/` & `docker-compose.yml` | Cấu hình triển khai containerized cho PostgreSQL 16, Node Grader, ASP.NET Core API và Nginx Web. |

---

## Cài đặt & Chạy phát triển (Local Development)

### Yêu cầu hệ thống
- **Node.js** `>= 22` và **npm** `>= 10`
- **.NET SDK** `8.0+` (nếu chạy backend ASP.NET Core)
- **PostgreSQL** `16+` (nếu chạy lưu trữ bền vững trên DB)

### 1. Chạy Frontend & Simulation Studio (chỉ cần Node.js)

```bash
npm ci
npm run dev
```

Mở trang chủ OneNetLab tại địa chỉ Vite hiển thị (mặc định `http://localhost:5173`). Từ đây có thể vào lab CLI đầu tiên mà không cần tài khoản. Logo OneNetLab đưa bạn về `#/home`. Các liên kết `#/`, `#/dashboard` và `#/courses` lần lượt mở Sandbox, Tổng quan cá nhân và Lộ trình CCNA.

Kho Lab gồm 87 bài hệ thống và 70 bài thực hành chuyển thể. Mô phỏng chạy trên trình duyệt. Đề thi trộn có console yêu cầu đăng nhập và máy chủ theo [hướng dẫn CCNA V3](docs/implementation/CCNA_V3.md).

### 2. Chạy Full-Stack (PostgreSQL 16 + Node Grader + ASP.NET Core API + Web)

Sao chép biến môi trường mẫu và điều chỉnh mật khẩu:

```bash
cp .env.example .env
```

Khởi chạy từng dịch vụ trong các terminal riêng (hoặc dùng Docker Compose):

```bash
# Terminal 1 — Build và chạy Authoritative Node Grader (port 4190)
npm run build --workspace=apps/grader
GRADER_PORT=4190 GRADER_HOST=127.0.0.1 node apps/grader/dist/server.mjs

# Terminal 2 — Chạy ASP.NET Core 8 API kết nối PostgreSQL 16 (port 5080)
cd server/Academy.Api
ASPNETCORE_ENVIRONMENT=Development \
ACADEMY_DB_CONNECTION="Host=127.0.0.1;Port=5432;Database=network_academy;Username=academy;Password=academy_dev_change_me" \
GRADER_BASE_URL="http://127.0.0.1:4190" \
ASPNETCORE_URLS="http://127.0.0.1:5080" \
dotnet run
# Không có PostgreSQL? Dùng ACADEMY_USE_INMEMORY_DB=true thay cho ACADEMY_DB_CONNECTION.

# Terminal 3 — Chạy Web UI
npm run dev
```

Hoặc triển khai toàn bộ ngăn xếp bằng Docker Compose:

```bash
cp .env.example .env
docker compose up --build
```

> Tài khoản demo (`admin@ / instructor@ / learner@network-academy.local`) **chỉ** được tạo khi
> `ASPNETCORE_ENVIRONMENT=Development`. Ở Production không có tài khoản demo nào; tài khoản demo cũ
> còn dùng mật khẩu công khai sẽ tự bị vô hiệu hóa khi API khởi động.

### 3. Triển khai Production

Khi nâng cấp, API chạy `SchemaUpgrader` để bổ sung `Users.SecurityStamp` và `OAuthGrants`. Các JWT cũ thiếu claim `security_stamp` sẽ bị từ chối. Người dùng phải đăng nhập lại sau khi đổi hoặc đặt lại mật khẩu. Các instance cần cùng PostgreSQL, cấu hình JWT và Google OAuth. State kèm PKCE hết hạn sau 10 phút, mã đổi token dùng một lần hết hạn sau 2 phút. Hãy bắt đầu lại các lượt đăng nhập đang dở khi nâng cấp. Cơ sở dữ liệu InMemory chỉ phục vụ phát triển và kiểm thử cục bộ.

1. **Bí mật bắt buộc** trong `.env`: `ACADEMY_JWT_SECRET` (≥ 32 ký tự ngẫu nhiên — `openssl rand -base64 48`),
   `POSTGRES_PASSWORD`, `GRADER_SHARED_SECRET`. Thiếu một trong ba thì `docker compose` dừng ngay.
   Phát hành, quay lại bản cũ và sao lưu hằng ngày: xem [`deploy/README.md`](deploy/README.md).
2. **Địa chỉ công khai**: `ACADEMY_PUBLIC_URL=https://<tên-miền>` và `ACADEMY_CORS_ORIGINS` cùng giá trị.
   Xem [cấu hình onenetlab.com, HTTPS và DDNS](docs/implementation/DOMAIN_DDNS.md) khi vận hành máy chủ hiện tại.
3. **Quản trị viên đầu tiên**: đặt `ACADEMY_SEED_ADMIN_EMAIL` + `ACADEMY_SEED_ADMIN_PASSWORD` (≥ 12 ký tự).
   Chỉ được tạo/kích hoạt lại khi chưa có admin nào đang hoạt động.
4. [**Đăng nhập Google**](docs/implementation/GOOGLE_OAUTH.md) là tùy chọn. Nút Google chỉ hiện khi API nhận đủ cấu hình hợp lệ.
   Tài khoản Google có email đã xác minh trùng với tài khoản email/mật khẩu sẽ được liên kết vào tài khoản đó.
5. **Quên mật khẩu** (tùy chọn): cấu hình `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`.
   Khi chưa có SMTP, liên kết "Quên mật khẩu?" được ẩn.
6. **Điều khoản & quyền riêng tư**: trang `#/terms` và `#/privacy`. Đặt `VITE_LEGAL_ENTITY` (tên pháp nhân),
   `VITE_SUPPORT_EMAIL` (email liên hệ) và tăng `ACADEMY_TERMS_VERSION` khi nội dung thay đổi. Nội dung mẫu cần
   được bộ phận pháp lý của bạn rà soát trước khi công bố.
7. **Reverse proxy / CDN**: chỉ container `web` (nginx) được công khai; API chỉ nghe `127.0.0.1:5080`.
   Nếu phía trước còn một proxy/CDN (ví dụ Cloudflare), cấu hình `set_real_ip_from` + `real_ip_header` trong
   [`deploy/nginx.conf`](deploy/nginx.conf) để giới hạn tần suất đăng nhập tính theo IP thật của người dùng.
8. Header bảo mật (CSP, HSTS, Permissions-Policy…) nằm ở [`deploy/security-headers.conf`](deploy/security-headers.conf).

---

## Kiểm thử & Xác minh chất lượng (Testing & Quality Gates)

```bash
# 1. Kiểm tra kiểu TypeScript trên toàn monorepo
npm run typecheck

# 2. Chạy toàn bộ unit & integration tests (Engine + Contracts + Catalog + Domain + Adapter + Runtime + Grader)
npm test

# 3. Kiểm tra độ bao phủ mã nguồn của @ccna-sim/engine (>= 95% lines)
cd packages/engine && npx vitest run --coverage --testTimeout=15000 && cd ../..

# 4. Build production (kiểm tra lazy chunk Rack3DCanvas và Web Worker)
npm run build

# 5. Chạy Playwright E2E (bao gồm toàn bộ 29 test gốc + bộ test OneNetLab & Data Center 3D)
npm run test:e2e

# 6. Chạy bộ test tích hợp backend ASP.NET Core (Auth, RBAC, IDOR, Exam zero-leak, Concurrency, Authoritative Grading)
dotnet test server/Academy.Tests/Academy.Tests.csproj
```

---

## Tài liệu kỹ thuật & Ghi nhận bản quyền

- [Bảng lệnh IOS được hỗ trợ (`COMMANDS.md`)](docs/COMMANDS.md)
- [Trạng thái triển khai (`STATUS.md`)](docs/implementation/STATUS.md)
- [Đánh giá gốc Upstream (`UPSTREAM_BASELINE.md`)](docs/implementation/UPSTREAM_BASELINE.md)
- [Ma trận năng lực đã xác minh (`CAPABILITY_MATRIX.md`)](docs/implementation/CAPABILITY_MATRIX.md)
- [Quyết định kiến trúc (`ARCHITECTURE_DECISIONS.md`)](docs/implementation/ARCHITECTURE_DECISIONS.md)
- [Báo cáo hiệu năng thực đo (`BENCHMARK.md`)](docs/implementation/BENCHMARK.md)
- [Thông báo bản quyền bên thứ ba (`THIRD_PARTY_NOTICES.md`)](docs/implementation/THIRD_PARTY_NOTICES.md)
- [README gốc của upstream (`UPSTREAM_README.md`)](UPSTREAM_README.md)
- [Giấy phép MIT (`LICENSE`)](LICENSE)

### Ghi nhận nguồn gốc (MIT Attribution)
Dự án này kế thừa và mở rộng từ [`Onesayi/ccna-simulator`](https://github.com/Onesayi/ccna-simulator) (Copyright © 2026 Alistair, phát hành theo giấy phép MIT tại [`LICENSE`](LICENSE)).
