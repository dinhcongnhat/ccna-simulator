# Network Academy — CCNA Network Academy & Data Center Lab 3D

Nền tảng học tập, thực hành mạng máy tính toàn diện (**Network Academy**) kết hợp **Data Center & 19-inch Rack Lab 3D** xây dựng trên nền tảng mô phỏng thuần TypeScript phía trình duyệt từ [`Onesayi/ccna-simulator`](https://github.com/Onesayi/ccna-simulator) (MIT).

> **Tuyên bố miễn trừ / Disclaimer:** Dự án này là nền tảng mô phỏng và đào tạo độc lập phục vụ học tập theo khung nội dung CCNA 200-301 v2.0. Dự án **không liên kết, không được tài trợ và không được chứng nhận bởi Cisco Systems, Inc.** Toàn bộ vỏ thiết bị 3D được tạo mới bằng hình học procedural tổng quát, không sử dụng logo hay hình ảnh độc quyền.

---

## Kiến trúc & Nguyên lý cốt lõi

1. **Pure Client-Side Simulation Engine (`@ccna-sim/engine`)**: Toàn bộ định tuyến, chuyển mạch, VLAN, STP, OSPF, DHCP, NAT, ACL, IPv6, Wireless, SSH/AAA, SNMP, RESTCONF/NETCONF cùng **84 bài lab CCNA** (trong đó tuyển chọn lộ trình **50 Bài Lab Trọng Tâm CCNA** Việt hóa đầy đủ, chạy mượt trên cả **Lab 2D** lẫn **Tủ Rack 3D**) chạy trực tiếp bằng TypeScript trong trình duyệt — **không cần GNS3, EVE-NG, Cisco IOS image hay VM/container cho từng thiết bị**.
2. **Single Source of Truth (`@ccna-sim/lab-runtime`)**: Một phiên làm việc duy nhất đồng bộ thời gian thực giữa **Logical 2D (React Flow)**, **Rack 3D (React Three Fiber / Drei — lazy-loaded)**, **Rack 2D Elevation (fallback có hỗ trợ bàn phím)**, **IOS-style CLI (xterm.js)**, **Packet Capture**, **Passive Patch Panel Path Resolver**, **Power/PDU Graph** và **Grading**.
3. **Zero-Trust Server Authoritative Platform (`server/Academy.Api` + `apps/grader`)**:
   - **ASP.NET Core 8 Web API + EF Core 8 + PostgreSQL 16**: Quản lý người dùng, RBAC (`student`, `instructor`, `admin`), khóa học/bài học, ngân hàng câu hỏi (hỗ trợ import JSON/CSV qua vùng staging), kỳ thi tính giờ server (không lộ đáp án trong payload), audit log và phân tích kết quả.
   - **Isolated Authoritative Grader (`apps/grader`)**: Dịch vụ Node.js độc lập dùng chung chính xác commit engine đã pin và DSL kiểm tra định kiểu an toàn (không dùng `eval` / arbitrary JS) để phát lại snapshot lab và chấm điểm chống gian lận.
4. **Song ngữ & Trợ năng (Accessibility)**: Giao diện mặc định **Tiếng Việt (`vi`)** với nút chuyển nhanh sang **English (`en`)**; CLI giữ nguyên cú pháp chuẩn tiếng Anh; hỗ trợ đầy đủ bàn phím, chế độ Sáng/Tối và phục hồi khi mất WebGL context.

---

## Cấu trúc Monorepo

| Thư mục / Package | Vai trò |
|---|---|
| `packages/engine` | Bộ mô phỏng mạng thuần TypeScript (84 labs, 208 câu hỏi thi, 31 PBQ) với các hook vật lý tối thiểu (`powered`, link-liveness, `portCount`). |
| `packages/contracts` | Schema Zod định kiểu cho không gian vật lý, command envelope, projection, snapshot + migration và grading DSL. |
| `packages/device-catalog` | Danh mục 12 thiết bị procedural tổng quát (Router 1U, Switch 8/24 cổng, Server 2U, WLC, PC, Laptop, AP, Patch Panel 1U/24p, PDU 8 ổ, Cable Manager, Blank Panel). |
| `packages/lab-domain` | Hình học 19-inch Rack (mm→m, 1U=44.45mm), kiểm tra va chạm/độ sâu/cáp, trình giải đường dẫn Patch Panel đa đoạn, đồ thị nguồn/PDU & console, bộ sinh Rack theo seed (`mulberry32`) và Auto-Arrange. |
| `packages/engine-adapter` | Cầu nối 1–1 giữa trạng thái vật lý và `@ccna-sim/engine` (reconcile nguyên tử có rollback, đèn LED thật từ engine, trace gói tin, chấm điểm vật lý + logic). |
| `packages/lab-runtime` | Quản lý phiên làm việc (`LabSessionRuntime`), kiểm soát revision, dedup `requestId`, undo/redo có phạm vi, snapshot JSON + phục hồi cấu hình CLI/VLAN, và giao thức Web Worker. |
| `packages/ai-gateway` | **BYOK Multi-Provider LLM API Gateway** (17 nhà cung cấp: ChatGPT, Gemini, Claude, OpenRouter, DeepInfra, Groq, Together AI, DeepSeek, Mistral, xAI Grok, Fireworks, Cerebras, Perplexity, Cohere, Moonshot/Kimi, Ollama Local, Custom OpenAI-compat), **Network Context File Compiler** tự sinh file ngữ cảnh mạng thời gian thực từ engine (không dùng xử lý ảnh), và **Harness Prompt Engine** chống prompt-injection. |
| `apps/web` | Ứng dụng React 19 + Vite 8 + R3F v9 + Drei v10 + Dexie IndexedDB (Dashboard, Khóa học, Data Center 3D/2D Studio hỗ trợ nạp trực tiếp 50+ Lab CCNA vào Tủ Rack 3D, Kho Lab 84 bài + lộ trình 50 Lab Trọng Tâm, Thi thử, PBQ, Ngân hàng 495 câu hỏi gồm trọn bộ 246 câu PDF kèm 26 sơ đồ Topology vector SVG tái tạo + luyện tập theo 30/50/100/số câu tự nhập, Soạn Lab có Publish Gate, Quản trị, BYOK AI Tutor Drawer 3 tab). |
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

Mở trình duyệt tại địa chỉ Vite hiển thị (mặc định `http://localhost:5173`). Toàn bộ 84 bài lab, Data Center 3D/2D Studio, Exam, PBQ và IndexedDB autosave hoạt động hoàn chỉnh ngay phía trình duyệt.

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
ConnectionStrings__Default="Host=127.0.0.1;Port=5432;Database=network_academy;Username=academy;Password=academy_dev_change_me" \
Grader__BaseUrl="http://127.0.0.1:4190" \
ASPNETCORE_URLS="http://127.0.0.1:5080" \
dotnet run

# Terminal 3 — Chạy Web UI
npm run dev
```

Hoặc triển khai toàn bộ ngăn xếp bằng Docker Compose:

```bash
cp .env.example .env
docker compose up --build
```

> Tài khoản demo mặc định khi bật `Academy:SeedDemoUsers=true` trong môi trường phát triển được ghi chú trong [`.env.example`](.env.example).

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

# 5. Chạy Playwright E2E (bao gồm toàn bộ 29 test gốc + bộ test Network Academy & Data Center 3D)
npm run test:e2e

# 6. Chạy bộ test tích hợp backend ASP.NET Core (Auth, RBAC, IDOR, Exam zero-leak, Concurrency, Authoritative Grading)
dotnet test server/Academy.Tests/Academy.Tests.csproj
```

---

## Tài liệu kỹ thuật & Ghi nhận bản quyền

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
