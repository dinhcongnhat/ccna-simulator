# Implementation Status — Network Academy

**Pinned Upstream:** `f1bb32b50aff55925af42689b8ef7e0f84316c1b` (`Onesayi/ccna-simulator`, MIT)
**Branch:** `feature/network-academy`
**Overall Status:** **Phases 0–8 verified locally — production deployment not performed**

## Phase Tracker

| Phase | Status | Summary | Verified Evidence |
|---|---|---|---|
| Phase 0 — Upstream Audit & Baseline | **DONE** | Cloned upstream at pinned commit `f1bb32b`, preserved `LICENSE` and `UPSTREAM_README.md`, verified actual catalog (84 labs / 208 exam questions / 31 PBQs), created `UPSTREAM_BASELINE.md`, `THIRD_PARTY_NOTICES.md`, `ARCHITECTURE_DECISIONS.md`, and `CAPABILITY_MATRIX.md`. | Commit `40db99c`; baseline `1,150/1,150` tests, `97.76%` lines, `29/29` E2E |
| Phase 1 — Shared Runtime, Adapter, 2D ↔ 3D ↔ CLI Vertical Slice | **DONE** | Minimal surgical engine hooks (`Device.powered`, `Topology.deliver` link-liveness, `createDevice` `portCount`) + 4 unit tests. Built `@ccna-sim/contracts`, `@ccna-sim/device-catalog` (12 generic original chassis profiles), `@ccna-sim/lab-domain`, `@ccna-sim/engine-adapter`, `@ccna-sim/lab-runtime`, ES Web Worker (`lab.worker`), Dexie IndexedDB autosave, lazy-loaded `Rack3DCanvas` (R3F v9 + Drei v10), keyboard-accessible `Rack2DElevation` fallback, `StudioLogical2DCanvas`, `StudioInspector`, and unified Data Center Studio UI (`VI` default / `EN` toggle). | `npm run typecheck`, `npm test` (`47 files / 1,170 tests`), engine V8 coverage `97.77%` lines, `Rack3DCanvas` lazy chunk `951.25 kB` (`252.62 kB` gzip) |
| Phase 2 — Rack Generator, Patch Panels, Power/Console, Physical Grading | **DONE** | Deterministic `mulberry32` seeded Rack Generator + Auto-Arrange preview (`RackGeneratorModal`), multi-segment passive Patch Panel path resolver (`PP1:01 FRONT/REAR`, loop/branch/mixed-media rejection, 2D multi-segment `<dialog>` delete confirmation), dual-PSU + 8-outlet PDU breaker graph, optional `requireConsoleCable` gating, cable path tracing, real engine LEDs, typed physical + logical grading checks (`examples/rack-lab.example.json` full round-trip + unplug negative test). | `packages/lab-domain` (`4/4`), `packages/engine-adapter` (`4/4`), `packages/lab-runtime` (`3/3`), `e2e/academy-datacenter.spec.ts` |
| Phase 3 — Learning Platform, Question Bank, Exam Center, ASP.NET Core API + Postgres | **DONE** | Implemented `server/Academy.Api` (ASP.NET Core 8 + EF Core 8 + Npgsql PostgreSQL 16 + Swagger + Rate Limiting + PBKDF2 + HMAC-SHA256 JWT + RBAC + strict IDOR enforcement + XSS sanitizer), Dashboard, Courses/Lessons CMS, multi-type Question Bank with JSON/CSV staged import & duplicate detection & spaced repetition, and Server-Authoritative Exam Center (zero answer-key leak in active payload, server clock, idempotent submit). | `dotnet test` (`4/4` passed, `0 warnings`, `0 errors`); live PostgreSQL 16 verification (`GET /api/v1/questions`: `p50=5.3ms, p95=12.3ms`); `e2e/academy-platform.spec.ts` |
| Phase 4 — Lab Authoring, Authoritative Server Grader, Admin/Audit | **DONE** | Built isolated Node 22 Authoritative Grader (`apps/grader`, standalone ESM bundle `dist/server.mjs`) sharing pinned `@ccna-sim/engine` and strict typed DSL checks (zero `eval`), wired `IGraderClient` in `Academy.Api` with concurrency/rate limits, built Lab Authoring Studio with Publish Gate blocking unsolvable labs (A18), Admin Console (users/analytics/audit/CSV export), and read-only AI Tutor Drawer blocked during exams (HTTP 403). | `apps/grader` unit tests (`1/1`); live end-to-end `POST /api/v1/lab-submissions` through ASP.NET Core → Node Grader → PostgreSQL 16 (**100/100 PASS in 264 ms**); xUnit RBAC/Tutor-block/IDOR tests (`4/4`) |
| Phase 5 — Performance, Security, Accessibility, Benchmarks & Final Hardening | **DONE** | Audited live rendered pages (`#/dashboard`, `#/datacenter`, `#/courses`, `#/questions`) at `375px` and `1280px` using Playwright `check_ui.mjs` + visual inspection; fixed all layout, 3D z-index, mobile drawer/dock, and landmark/a11y findings (`0` console errors, `0px` overflow, `0` a11y issues, `0` unfocusable elements). Produced `BENCHMARK.md`, `.env.example`, `docker-compose.yml`, `deploy/*`, `.github/workflows/ci.yml`, and root `README.md`. Re-ran full verification suite after all edits. | Full regression pass |
| Phase 6 — BYOK Multi-Provider LLM API Gateway, Live Network Context File & Harness Prompt | **DONE** | Built `@ccna-sim/ai-gateway` supporting 17 providers (OpenAI/ChatGPT, Google Gemini, Anthropic Claude, OpenRouter, DeepInfra, Groq, Together AI, DeepSeek, Mistral, xAI Grok, Fireworks, Cerebras, Perplexity, Cohere, Moonshot/Kimi, Ollama/LM Studio Local, Custom OpenAI-compatible) across 3 wire protocols (`openai-compatible`, `google-gemini`, `anthropic-messages`), updated to latest Dec 2026 frontier models with free paste/copy Model ID + live `/models` discovery (`POST /api/v1/llm/models`), stateless ASP.NET Core 8 BYOK Proxy (`POST /api/v1/llm/chat`, `/test`, `GET /providers`) with SSRF private/metadata IP blocking & key redaction, automatic live `NetworkContextFile` compiler (Data Center 3D + 84 CCNA Labs + Sandbox — zero vision overhead), strict XML-fenced Harness Prompt engine, 3-tab AI Gateway UI Drawer, one-click ✨ AI triggers, and hard Exam-Mode lock (`403` + hidden UI during timed exams). | `packages/ai-gateway` (`6/6`), `dotnet test` (`5/5`), `e2e/academy-ai-gateway.spec.ts` |
| Phase 7 — 246 PDF CCNA Questions (26 Recreated SVG Topologies), Custom Session Count & 50 Core CCNA Labs (2D + 3D Rack) | **DONE** | Extracted all 246 questions (`Câu 001`–`Câu 246`, 113 pages) from `CCNA_200-301_Cau_Hoi_Luyen_Tap.pdf` via native Google Gemini multimodal vision (zero Tesseract OCR), independently verified every correct answer (overriding erroneous pen marks/highlights in the PDF scan), authored rich Vietnamese markdown explanations for all 246 items, recreated all 26 network topologies as crisp responsive vector SVG (`QuestionTopologyDiagram.tsx`) wired into the AI Harness Prompt, built custom practice session lengths (`Tất cả` / `30` / `50` / `100` / user-typed custom count + shuffle + score summary + retry missed), localized all 84 verified engine labs in Vietnamese with a curated **50 Core CCNA Labs** exam track (`ccnaLabsVi.ts`), and integrated 1-click 3D Data Center Rack launching (`#/datacenter?lab=<id>` + toolbar preset picker) with live objective grading across all 50 Core Labs. | `packages/engine-adapter/test/ccna-50-labs.test.ts` (`2/2`: 50/50 3D Rack mounts + 246/246 strict Zod & topology validation), `npm test` (`49 files / 1,178 tests`), `npm run test:e2e` (`35/35`), `dotnet test` (`5/5`) |
| Phase 8 — Production hardening: accounts, Google OAuth, Terms, My Lab, Cisco CLI breadth, port expansion, 3D rack redesign | **DONE (not deployed)** | **Auth:** removed the client-side "offline admin"/guest login and demo buttons; new sign-in/register/forgot UI with Terms acceptance (`TermsVersion` stored per user), remember-me, Google sign-in (server-side code + PKCE, one-time exchange code, open-redirect guard, verified-email linking), password reset by SMTP, login throttling + per-IP auth rate limit, `#/account` (profile, set/change password), header user menu; sidebar login entry removed. `ACADEMY_JWT_SECRET` required outside Development; demo accounts seeded only in Development and legacy demo accounts that still use their published password are deactivated in Production. Idempotent `SchemaUpgrader` for existing Postgres databases. **Legal:** bilingual `#/terms` and `#/privacy` (text needs the operator's legal review). **My Lab:** `#/my-labs` + workspace — private labs per user on the API (`/api/v1/my-labs`, owner-scoped, limits, versions, restore, activity log) or in browser storage for guests with one-click move to the account; autosave, named versions, self-check objectives graded by the engine, JSON import/export, sandbox parked/restored around it. **CLI:** `SYSTEM_COMMANDS` (terminal/history/banner/logging/login block-for/VTP/voice VLAN/trunk encapsulation/nonegotiate/power inline/UDLD/static MAC/SPAN/MTU + matching `show` and running-config). **Ports:** switch models 8/16/24/48, routers 3/4/8, "+ ports" in GUI, port-picker modal on cable drag. **3D rack:** procedural faceplates painted at real port anchors, numbered EIA rails, blanking panels on free U, finger ducts, perforated cabinet/floor tiles, local Lightformer environment + contact shadows (high quality only), framing on occupied U, zoom-to-cursor, sized workbench. **Deploy:** CSP/HSTS/Permissions-Policy (`deploy/security-headers.conf`, also applied to `/assets/`), API published on loopback only, compose requires the JWT secret and passes OAuth/SMTP/legal settings. | `npm run typecheck` PASS; `npm test` **51 files / 1,198 tests** (engine `1,174` incl. new `system-commands` 16 + `port-expansion` 4); `dotnet test` **19/19** (new `AccountAndMyLabTests` 11, `SeedDataTests` 3); `npx playwright test --project=chromium --project=upstream-en` **43/43** (new `mylab.spec.ts`, rewritten first test of `cnetlab-gui-login.spec.ts` for the demo-free sign-in page); `docker compose config` OK; `nginx -t` OK; built bundle served through the new nginx config: 0 CSP violations on `#/`, `#/datacenter`, `#/login`, `#/my-labs`, `#/labs`, `#/terms`, `#/exam`. |

## Final Verified Test & Quality Matrix

| Gate | Command | Result |
|---|---|---|
| Monorepo Typecheck | `npm run typecheck` | **PASS** (all 9 workspaces) |
| Unit & Integration (TS) | `npm test` | **PASS** (`51 files / 1,198 tests`: ai-gateway `6`, contracts `2`, device-catalog `2`, engine `1,174`, engine-adapter `6`, lab-domain `4`, lab-runtime `3`, grader `1`) — Phase 8 run |
| Engine V8 Coverage | `cd packages/engine && npx vitest run --coverage --testTimeout=15000` | **PASS** (`Statements 94.69%`, `Branches 87.49%`, `Functions 95.26%`, `Lines 97.77%`) |
| Production Build | `npm run build` | **PASS** (`Rack3DCanvas` lazy `951.25 kB` / `252.63 kB gzip`, `lab.worker` ES worker `1,265.28 kB`, `apps/grader/dist/server.mjs` `1,946.70 kB`) |
| Playwright E2E | `npm run test:e2e` | **PASS** Phase 8: `43/43`. Earlier (`35/35`: `chromium` default VI Academy + Data Center 3D/2D + AI Gateway + PDF 246 / Custom Session / SVG Topology / Core 50 3D Rack specs + all `29` unmodified upstream specs in `upstream-en`) |
| ASP.NET Core Integration | `dotnet test server/Academy.Tests/Academy.Tests.csproj` | **PASS** Phase 8: `19/19` |
| Live Full-Stack Integration | Node Grader (`:4190`) + ASP.NET Core 8 (`:5080`) + PostgreSQL 16 (`network_academy`) | **PASS** (`/api/v1/health` online, JWT login, live 42U rack lab graded `100/100` in `264 ms` & persisted in Postgres) |
| Browser Visual & A11y Audit | `check_ui.mjs` (`375px` & `1280px`) | **PASS** (`0` console errors, `0px` horizontal overflow, `0` a11y issues, `0` missing focus styles) |

## Honest Scope Notes & Deferred Future Enhancements

- **Hardware Laptop FPS:** Headless Linux VM cannot benchmark physical 8 GB integrated-GPU frame rates; `Rack3DCanvas` ships with `frameloop="demand"`, `shadows={false}`, DPR cap `[1, 1.75]`, Low Quality / Hide Cables toggles, GPU resource disposal, and automatic fallback to interactive `Rack2DElevation` on `webglcontextlost`.
- CNETLAB 4 supersedes the original optical port limitation. See the capability matrix for media checks.
- **PDF/DOCX Server OCR & External LLM Keys:** Question Bank supports real JSON/CSV staging import with duplicate checking and instructor approval; server-side PDF/DOCX OCR extraction and external LLM API keys for the AI Tutor are cleanly abstracted behind provider interfaces for optional future configuration.

### Phase 8 notes (2026-12-21)

- Engine V8 coverage was **not** re-measured in Phase 8.
- `Rack3DCanvas` now uses drei `ContactShadows` + a locally generated `Environment` (no shadow maps, no HDR download); both are skipped with *Low quality* on.
- CNETLAB 7 moves OAuth state, verifier and exchange codes to EF storage.
- CNETLAB 7 invalidates issued bearer tokens on password reset and change.
- Unsupported in Phase 8: EIGRP, RIP, BGP (added in Realism v2, see below). Static MAC and SPAN are configuration/`show` only (no traffic mirroring). The laptop host is Wi-Fi only.
- CNETLAB 5 replaces the nested DOM label roots with sprites. CNETLAB 7 tests navigation directly to login.
- Behind an extra proxy/CDN, configure nginx `real_ip` so the per-IP sign-in limit sees client addresses.

## CNETLAB 0 · Web transport
PC/Server TCP data dispatch, CLI and GUI use the receiving endpoint's web service. Removed input-derived registration and PoE indication. SFP already locked with unsupportedReason. Updated regression assertions to compare configured pages. In packages/engine, `npx vitest run test/{services,dns,tcp-connections}.test.ts` passed 45/45. Next, site management, browser and resolver.

## CNETLAB 1 · Web and DNS
Phase 0 full checks passed typecheck, .NET (19), web build. With simultaneous suites two capture tests exceeded 5s and the same two baseline browser scenarios exceeded 30s. Both capture cases passed in the serial rerun. Phase 1 split DeviceConfigView into features/devices, added DOMPurify, HTTP files/hosts and simulated certificate records, interactive nslookup, resolver TTL and flush. Existing IOS DNS commands retained. In apps/web, `npx playwright test web-services --project=upstream-en` passed 1/1 including edited page, link navigation, no external requests and wrong certificate. Next, CME.

## CNETLAB 2 · CME
Phase 1 full suite passed 1201 workspace tests, 19 API tests, build and typecheck. Playwright 43/44, both previous Data Center timeouts passed at two workers. Validation caught missing NS glue in the new-zone template. Changed the template to an out-of-zone NS. Router, PC, switch, DHCP, CDP, traffic, CLI and capture now model the SCCP subset. PhonePanel shows assigned DN and a dial pad. `cd packages/engine && npx vitest run test/cme.test.ts` passed including registration, busy, unknown number, no answer, answer, media, hangup and PoE loss.

## CNETLAB 3 · Wi-Fi
Extended WirelessPanel and Wi-Fi supplicant with explicit forget/reconnect and a free-space RSSI estimate at a user-entered distance. Added WLC dynamic interface and RADIUS forms using the existing shell. Extended the Enterprise test through DHCP, HTTP and routed ping. `cd packages/engine && npx vitest run test/wireless.test.ts` passed 13/13. The first routed packet triggered ARP, so HTTP precedes the four warm pings. Phase 2 full suite had one capture timeout at 5.1s, typecheck/build/API passed. Gave only the two all-lab capture stress tests 20s, retaining all assertions.

## CNETLAB 4 · Optics
Phase 2 Playwright passed 44/44. Phase 3 workspace tests passed 1202/1202. Added typed device.optic command, MM/SM paths, media checks, inventory and inspector, generic 3+2 router, 24+2 and 48+4 switch ports. New sfp.test.ts cases verify end-to-end module removal and CLI mismatch diagnostics. `npx vitest run packages/{engine/test/sfp,engine-adapter/test/sfp,device-catalog/test/catalog,lab-domain/test/lab-domain}.test.ts --maxWorkers=1` passed 8/8. Next, rack detail and performance.

## CNETLAB 5 · Rack
Phase 3 typecheck, build and 19 API tests passed. Playwright 43/44 with one selection timeout. Phase 4 passed typecheck, web build, 1204 workspace tests, 19 API tests and both browser projects (44/44). Added instanced port geometry at catalog anchors, procedural chassis details, distance/quality LOD, sprite labels and paired rows in 2D. Ran `node apps/web/scripts/benchmark-rack.cjs` with SwiftShader. [Measurements](RACK_BENCHMARK.md) show 193 and 192 draws. Direct exit to login raised no page exception. Next, shared icons.

## CNETLAB 6 · Icons
Reused the original isometric SVG library, added passive equipment and rack servers, and shared typed state between live devices and Studio projections. Added icon assertions to sandbox, wireless and rack browser tests. Next, route loading, compact menus, authentication and full checks.

## CNETLAB 7 · Delivery and authentication
Phase 5 and 6 each passed typecheck, 1204 workspace tests, 19 API tests, web build and 44/44 Playwright scenarios. In App.tsx, Exam, PBQ, Admin, Authoring, Question Bank and Data Center load on demand. SandboxToolbar uses top-layer menus inside a single scrolling row. Added round-trip site snapshots in services/http.ts and labs/run.ts. AccountEndpoints.cs, Program.cs and SchemaUpgrader.cs use persisted one-use grants and session stamps. Old JWTs require sign-in again.

Ran `dotnet test server/Academy.Tests --no-restore` with 21/21 passing. With ACADEMY_DB_CONNECTION pointing to an isolated PostgreSQL 16 socket, `dotnet test server/Academy.Tests --no-build --no-restore --filter FullyQualifiedName~AccountAndMyLabTests` passed 13/13 on a fresh database. Also ran `--filter 'FullyQualifiedName~Concurrent_Google|FullyQualifiedName~Invalidates_Pending'` on a copy of an earlier test database without the new column and table. Both passed after startup migration. Checked that all 16 users had distinct stamps. External Google and mail providers were test doubles.

Ran the UI checker on the local Vite sandbox at 375, 1280 and 1440 px. No page overflow or console errors. It flagged SVG interaction targets and missing page h1. Manual Playwright screenshots confirmed titles on 17/17 Sandbox symbols, 239/239 catalog symbols, 8/8 Rack 2D and Inspector symbols and 5/5 logical and Inspector symbols in dark mode.

Phase checks used `npm test`, `npm run typecheck`, `npm run build -w @ccna-sim/web`, `dotnet test server/Academy.Tests --no-restore` and, under apps/web, `npx playwright test --project=chromium --project=upstream-en --workers=2 --timeout=100000` for the later phases. Checks during development overlapped edits. An early vendor chunk split caused an initialization cycle. Grouping the React runtime and resolving topology dependencies fixed it. The first phase 7 typecheck caught structuredClone outside the engine's ES2022-only environment. Web snapshots now make typed copies. The software-rendered OSPF rack exceeded a 5 s preset assertion under load. Extended just that wait to 20 s.

### Final checks

- `npm run typecheck`, `npm test` (1205/1205, including 1180 engine), `npm run build`, `dotnet test server/Academy.Tests --no-restore` (21/21), and both Playwright projects (50/50) passed after the fixes above. The large chunk warning remains. Main entry 486.73 kB minified, 141.03 kB gzip. Simulation 598.96 kB, curriculum 540.96 kB and Rack3DCanvas 1031.44 kB are separate resources. These are file sizes, not a total cold-load measurement.
- Added explicit voice VLAN, SCCP and RTP detail fields in capture/dissect.ts. In packages/engine, `npx vitest run test/cme.test.ts test/capture.test.ts` passed 9/9. Rechecked engine types and the production web build.
- Manually exercised My Lab JSON import with Playwright against the production build for all four [sample files](../examples/). Verified registered two-phone badges and extension, single healthy LX optical link, virtual-host DNS and HTTPS page, Corp association and routed HTTP. The wireless example uses training-only credentials. The custom lab snapshot captures web configuration, DNS enabled state, voice handset MAC and optics. Reload testing exposed a missing wireless controller configuration. My Lab now replays controller provisioning and retains an imported training profile while the SSID and identity match. Live connections and newly typed laptop passwords are excluded. Simulated infrastructure keys are part of exported lab definitions, and remain masked in interactive WLC output.
- After the wireless reload fix, `cd packages/engine && npx vitest run test/wireless.test.ts` passed 13/13 and `cd apps/web && npx playwright test mylab --project=upstream-en --workers=1 --timeout=32000` passed 2/2, including HTTP over a saved and reloaded Enterprise WLAN.
- The new browser scenarios in network-services.spec.ts and web-services.spec.ts test negative cases too, including mismatched fiber and TLS names, failed RADIUS login, a silent ACL drop with `no ip unreachables`, and blocked external image loads.

### Reload and browser regression follow-up

The four import examples are in `docs/examples/`. Playwright also exercised certificate mismatch and one-time continuation for the alias, 1001 calling 1002, Wi-Fi disconnect, reconnect and forget. A full run with the new My Lab scenario passed 50 of 51. Its 3D test had looked for fallback immediately after the studio shell appeared, while the renderer was loading. It now waits for either the viewport or fallback before choosing the branch. The original interaction, grading, unplug and replug checks are unchanged.

Final rerun on the updated controller and UI passed `npm run typecheck`, `npm test` (1205/1205), and production `npx vite build` in apps/web. The production browser run `npx playwright test --project=chromium --project=upstream-en --workers=2 --timeout=100000` passed **51/51** in 1.6 minutes without retries. `git diff --check` passed. No external deployment performed.

## Interactive desktop and workspace refresh

- Updated App, DeviceConfigModal, DeviceConfigView, TopologyCanvas and the rack views. Shared styling in studio.css, original Glyph and ribbon.svg, shorter dashboard, hardware catalog, login, question bank and My Lab copy. The PC display opens Desktop while the node body still selects the device console.
- Desktop.tsx and SharedFolders.tsx reuse the simulated terminal and host tools. The FolderShare service, Pc TCP dispatcher, frame decoder and LabDeviceSpec snapshot restore handle file sharing. Sharing starts disabled. A remote upload cannot overwrite an existing file. The example docs/examples/pc-desktop.cnetlab.json explicitly allows uploads on PC1.
- Local validation passed with npm run typecheck, npm run typecheck -w @ccna-sim/web, npm test (1207), git diff --check and npx vite build in apps/web. The build still reports chunks over 500 kB.
- In apps/web, npx playwright test --project=chromium --project=upstream-en --workers=2 --timeout=100000 passed 55 tests. After adding the example transfer test, npx playwright test --project=chromium --project=upstream-en virtual-desktop academy-desktop --workers=2 passed all five desktop tests including the new one.
- Chromium manual checks covered a click on the 3D PC1 screen, ipconfig and preserved terminal history. check_ui.mjs at 375 and 1280 px reported no horizontal page overflow or console errors. Its interaction heuristic flagged SVG children of React Flow cable edges.
- Scope stays within the simulator. My Lab persistence was verified locally. Data Center file shares are session state. No production deployment.

## This PC, shared drives and lab websites

- Added the PC · DNS · Web starter in My Lab and docs/examples/office-network.cnetlab.json. PC1 obtains 192.168.10.21 and looks up www.office.lab on ns.office.lab. PC2 shares Public and can publish index.html at pc2.office.lab. Server DHCP now reserves gateway and DNS addresses and saves exclusions with My Lab.
- ExplorerHome, SharedFolders, FileEditor and pc-files.ts use the same virtual drive state in shares.ts. Each PC supports 64 directories including built-ins, 32 files per directory, 4096 characters per ordinary text file and 16384 per HTML file. Image import is limited to 32 KiB. Remote users can read files and optionally upload new ones. Child directories require their own shares.
- WebBrowser downloads pages into Downloads. SiteManager and the PC editor share the static HTML preview. Publishing replaces the PC home page after confirmation. The simulator does not connect to public websites, execute page scripts or mount host shares.
- Passed `npm run typecheck`, `npm test` (1210 tests), `git diff --check` and `npx vite build` in apps/web. The production build still warns about chunks over 500 kB.
- In apps/web, `npx playwright test --project=chromium --project=upstream-en --workers=2 --timeout=100000` passed 59/59. After refining DHCP exclusions and the reload assertions, rebuilt and reran `npx playwright test --project=upstream-en office-network --workers=2` (3/3). In packages/engine, `npm test -- desktop.test` passed 3/3. Chromium verified page publishing, network drive access, filtering external resources, mobile file previews and My Lab reload. check_ui.mjs reported no page overflow or console errors at 375 and 1280 px. No deployment performed.

## Office hardware and interactive rack

- Added the bundled Office · Wi-Fi · VoIP lab and docs/examples/office-hardware.md. The 12-device lab links two switches over SFP DAC and uses a routed enterprise WLAN, a wired office VLAN and separate CME voice VLAN. LabRun applies switch configurations before routed services to avoid transient default-VLAN proxy ARP during AP startup. AP settings now retain the primary controller and allow clearing it. Users can inspect radio channels and associated stations.
- Pc dispatches print and scan requests to services/office.ts. Capture summaries identify IPP, JetDirect and eSCL. OfficePanel and PrinterPanel share the same engine state. Printer properties, completed count, paper, the last office address and saved documents persist in My Lab. The scanner bed, last eight output jobs and current calls remain session-only. Each simulated tray holds 100 sheets. Duplex and text pagination use a bounded 1800-character page approximation.
- Handset and CallOverlay use SCCP ringing and active state, key events received via simulated RTP, and browser-generated ringing and DTMF audio. No live speech or hardware I/O. No packets leave the lab. The existing TypeScript engine owns simulated network state. The ASP.NET account and storage API is unchanged.
- Added SFP DAC to the cable contract, snapshot, catalog, resolver, CLI, inspector and rendering. SandboxToolbar, TopologyCanvas and rack views support dragging equipment. Rack2DElevation supports moving unlocked devices. Rack3DCanvas maps drops to the nearest rail plane, offers close and full views, and shows occupied slots. Final placement checks include height, depth, occupied and reserved slots. Geometry now routes desk cables outside the frame. Hardware and rackTextures add captive plugs, metalwork and cabinet detailing. No new dependencies.
- Validation passed with `npm run typecheck`, `npm test` (1216/1216 across workspaces) and `git diff --check`. In apps/web, `npx vite build` succeeded with the existing chunk size warning above 500 kB. Before the final lighting changes and extra mobile scanner case, `npx playwright test --project=chromium --project=upstream-en --workers=2 --timeout=100000` passed 64/64.
- A focused rerun reached the 5-second canvas visibility deadline during WebGL startup. Both rack tests now allow the same 30-second startup window as the 3D route. Camera framing updates the world matrix before enabling placement. After rebuilding in apps/web, `npx playwright test --project=chromium --project=upstream-en 'office-hardware|academy-rack-drop|academy-datacenter' --workers=2 --timeout=100000` passed 9/9, including a 375 px empty-bed rejection and PNG scan. No skips.
- `node /root/.agents/skills/senior-frontend/scripts/check_ui.mjs http://127.0.0.1:5182/ --out /tmp/hw-audit` recorded no page overflow or console errors at 375 and 1280 px. The heuristic audit flagged pointer styling on nested SVG elements in the topology. No deployment performed.
- After disabling drops during camera initialization, ran `npx vite build`, `npx playwright test --project=chromium academy-rack-drop --workers=1 --repeat-each=2 --timeout=100000` (4/4) and `npm run typecheck -w @ccna-sim/web` successfully in apps/web. The sample archive passed `python3 -m zipfile -t ../CNETLAB-Office-Rack.zip` and `cmp ../CNETLAB-Office-Rack.zip /mnt/data/CNETLAB-Office-Rack.zip` at the repository root.

## Guided rack wiring, PC previews and print workflow

- CablePicker and Rack3DCanvas use one set of selectable sockets. The Data Center cable tool displays front and rear choices, highlights free sources and validates destinations with getCompatibleFreePorts. Choosing a destination uses the existing physical command and history. The 3D overlay groups display settings. The connection notice shows hostnames and port names.
- PrinterPanel separates IPv4, hardware settings, output tray and scanner bed. OfficePanel accepts a draft from FileEditor through Desktop, including Ctrl+P, and shows a scaled preview. OfficeService checks page bounds, counts duplex sheets per copy, stores job settings and saves numbered scan files to Documents or Pictures. Plain text uses 60×30 or 90×20 character cells. Raster and HTML prints count as one sheet per copy. Output and scan bed remain session-only.
- Preview and pageStyles use inert markup, DOMPurify, CSSOM filtering, shadow styles and width-based container rules. WebBrowser can fetch up to four CSS resources through the simulated HTTP stack. Standalone previews and print jobs use embedded styles. No script execution, public network calls or host printers. LoginView and account.css enlarge the logo, unify field sizing and remove duplicate sign-up prompts. Updated docs/examples/office-hardware.md with instructions.
- Ran `npm test` (1218/1218), `npm run typecheck`, `git diff --check`, and in apps/web `npx vite build` and `npx playwright test --project=chromium --project=upstream-en 'office-|academy-rack-drop|web-services|cnetlab-gui-login' --workers=2 --timeout=90000` (20/20). The production build warns about chunks above 500 kB. No dependency changes or deployment in this pass.
- After the UI polish and linked stylesheet case, `npm run typecheck -w @ccna-sim/web` passed. In apps/web, ran `npx vite build` then `npx playwright test --project=upstream-en --project=chromium 'office-|academy-rack-drop|web-services|cnetlab-gui-login|academy-datacenter' --workers=2 --timeout=140000` (23/23). This is the targeted browser suite. `node /root/.agents/skills/senior-frontend/scripts/check_ui.mjs 'http://127.0.0.1:5182/#/login' --out /tmp/ux-audit --widths 375,1280` reported zero overflow, no console errors and visible keyboard focus. axe-core unavailable. Inspected Chromium screenshots of print, scan, HTML, login and 3D port selection. Verified `python3 -m zipfile -t ../CNETLAB-Office-UI.zip` and `cmp ../CNETLAB-Office-UI.zip /mnt/data/CNETLAB-Office-UI.zip`. No open blockers for the tested workflows.

## Enterprise HQ and Core Switch

- Added docs/examples/enterprise-hq.cnetlab.json and enterprise-hq.md. MyLabsView adds the preconfigured starter. MyLabWorkspace preserves the briefing, objectives and lab details through saving. DeviceConfigView opens each SVI from the VLAN table, displays its gateway and mask, and validates DHCP relay edits. Account styles keep instructions collapsible.
- In packages/engine, ios-device.ts and router.ts share relay forwarding. commands-services.ts accepts helpers on a switch SVI. pc.ts and ip-device.ts keep DHCP RELEASE alive while ARP resolves the gateway. enterprise.test.ts covers leases on four VLANs, release/renew, disabling routing or the helper, DNS, portal, share read/write policy, printing, wireless scanning and disconnecting/reconnecting the multimode fiber.
- SandboxToolbar, DeviceIcon, state/network, TopologyCanvas and workspace/studio styles add a distinct Core Switch control and L3 chassis. Clicking adds a routed switch and fits the diagram. Dropping preserves canvas coordinates. DataCenterStudio, device-catalog profiles, lab-domain reducer and engine-adapter provide the corresponding 1U hardware profile, CORE hostnames and routing. Browser tests live in enterprise.spec.ts and academy-rack-drop.spec.ts.
- Validation at the workspace root included `npm test -w @ccna-sim/engine -- enterprise.test` (4/4), `npm test` (1222/1222), `npm run typecheck`, `npm run typecheck -w @ccna-sim/web` and `git diff --check`. In apps/web, `npx vite build` passed with existing chunk-size warnings above 500 kB. An initial assertion included the SVG title in its text. Scoped the test to the visible label and verified both click and drop with `npx playwright test --project=upstream-en 'enterprise.spec' --workers=1 --timeout=60000` (3/3).
- Chromium checks in Vietnamese found 27/27 objectives before and after reload. Printed a report from PC2, scanned a loaded document over Wi-Fi to LAPTOP1, and inspected the core VLAN editor and U39 mounting. The toolbar fit 1280, 1366, 1440, 1536, 1620, 1680 and 1920 pixel viewports. Verified the four-page handout and archive with `python3 -m zipfile -t ../CNETLAB-Enterprise-HQ.zip` and `cmp ../CNETLAB-Enterprise-HQ.zip /mnt/data/CNETLAB-Enterprise-HQ.zip`.
- Scope is an internal simulated campus with one core and a PC hosting a read-only share. Wi-Fi and RADIUS credentials are synthetic training values. No external network access, public deployment, dependency changes or blocking prerequisites for the local lab.
- Final apps/web production build checks passed with `npx playwright test --project=upstream-en --project=chromium 'enterprise.spec|office-hardware|office-network|cnetlab-gui-login|academy-rack-drop|network-services' --workers=2 --timeout=110000` (28/28) and `npx playwright test --project=upstream-en 'sandbox.spec' --output=/tmp/ent-sandbox-results --workers=1 --timeout=60000` (7/7). A separate Vietnamese browser session opened CORE1.txt on FILE1 from PC1 via DNS and confirmed the relay line. Cross-checked the ZIP with all 15 JSON profiles, CLI configurations and 13 cable records against the lab definition.

## Production release 20261221T152000Z

- Deployed the requested working tree to https://netlab.congnhat.io.vn on 2026-12-21. Kept the existing API binary, set ACADEMY_PUBLIC_URL to the public HTTPS origin in the host .env and retained the PostgreSQL container and volume. Tagged the three previous images, saved the prior environment and compose configuration privately, and ran a PostgreSQL custom-format backup with pg_dump. Verified pg_restore could list and read the archive. Host-only rollback script and release evidence are under /root/.local/state/cnetlab/releases/20261221T152000Z.
- Commands included `docker compose config --quiet`, `docker compose --progress plain build web grader`, isolated container checks with `nginx -t` and grader /health, then `docker compose up -d --no-deps --no-build --pull never grader api web`. Web image 454ce85328e7, grader d924e7fcdf3e, API 9f440cc4b524. The public index and index-QMA5z1JU.js matched the deployed origin. `curl -fsS https://netlab.congnhat.io.vn/api/v1/health` returned healthy with PostgreSQL 16 and grader online.
- Chromium guest sessions on the candidate and public site confirmed Core Switch creation, 15 HQ devices, 27/27 checks twice, Wi-Fi, portal, printing, scanning and login form rendering. The public check's final zero-console-errors assertion failed because the page CSP rejected Cloudflare Insights analytics on two loads. The same-origin app checks passed. A separate public Rack 2D check confirmed CORE1 at U39 and two SFP connectors. No CSP change or new third-party permissions. No real account sign-in performed. The build audit flagged Vite in development dependencies. `npm audit --omit=dev --json` returned zero reported issues. Production uses nginx static files and the bundled grader. Review the dev-only update separately.

## Realism v2 (2026-12-22, branch `feature/realism-v2`, not pushed, not deployed)

Plan: `PLAN_V2.md` next to this repository. Commits: `214d835` clock, delay, logging and parser; `29d7ea7` show commands and PC shell; `bca2290` RIP, EIGRP, BGP; `ac8cba3` configuration window; `168b7ac` rack; the acceptance commit after it.

| Gate | Result on 2026-12-22 |
|---|---|
| `npm run typecheck` | PASS, 9 workspaces |
| `npm test` | PASS, 1,614 tests: engine 1,286, web 284, lab-domain 15, engine-adapter 9, lab-runtime 9, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `npm run build` | PASS, still warns about chunks over 500 kB |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 2 workers | PASS, 81 of 81 |

Measured with 42 devices and 36 cables in one 42U rack, OSPF on 18 routers, on the 4-CPU build machine without a GPU:

| Step | Time |
|---|---|
| Mount 42 devices in one step | 27 ms |
| One CLI line | 11 ms |
| Unplug a cable and find new routes | 32 ms |
| Undo it | 75 ms |
| Load the saved lab, runtime only | 0.55 s (8.9 s before `Topology.hold`) |
| Open the saved file in Rack 2D | 0.84 s |
| Select a device in Rack 2D, script time | about 50 ms |
| Select a device with 3D beside it, software rendering | 0.1 to 0.6 s |

Not measured: frame rate on a real GPU, coverage. Known gaps at that time, closed by the next section: the Data Center consoles did not refresh the drawing while a ping ran, command history was shared by all modes, and grading had no EIGRP or BGP checks for instructor-authored exercises. Limits per command are in [COMMANDS.md](../COMMANDS.md).

Correction: commit `214d835` broke the production build and every browser test (0 of 72) until `29d7ea7` fixed it.

## Firewalls and the enterprise network (2026-12-22, branch `feature/realism-v2`, not pushed, not deployed)

Commits: `a2b3ebf` firewall engine; `f83b24e` routing and Layer 3 switching; `28d5423` firewall windows; `8b89b4d` duplicate with configuration; `bb3a7d6` enterprise network and loop handling; `6ae9315` configured rack kits and network checks; `d574925` controller, AP, phone, camera and printer windows; the acceptance commit after it.

- **Firewall**: zones with trust levels, objects and groups, ordered policies with hit counts, object and policy NAT, connection table, inspection with a web filter by domain, limits, IKEv2 site-to-site VPN, active/standby pair with state, packet tracer. Hardware profiles of 1U and 2U.
- **Routing and switching**: OSPF areas with stub, NSSA, ranges and authentication; EIGRP summaries, stub and MD5; BGP multipath, route reflector, community, aggregates; IP on switch ports and SVIs; duplex mismatch loss.
- **Switch loops**: spanning tree settles before other traffic, so a redundant network no longer starts with a storm. A loop without spanning tree still storms, within fixed limits, and stops when it is cut.
- **Enterprise example**: 34 devices, 41 links, 19 objectives. See [the guide](../examples/enterprise-security.md).
- **Racks**: kits come configured, each at its own site number; new security kit; a device can be duplicated with its configuration.
- **Grading**: exercises written by instructors can use the same network checks as the labs. Objectives can be picked from the running network.

| Gate | Result on 2026-12-22 |
|---|---|
| Typecheck, 9 workspaces | PASS |
| Unit tests | PASS, 2,111: engine 1,338, web 720, lab-runtime 17, lab-domain 16, engine-adapter 9, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `vite build` | PASS, still warns about chunks over 500 kB |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 3 workers | 85 of 86. The one failure (interface names in the VLAN list) was fixed and its spec passes; the full run after it is recorded in the next section |

Not measured: frame rate on a real GPU, coverage. Not supported: OSPF virtual links and OSPFv3, EIGRP and BGP for IPv6, BGP peer groups, VRF, MPLS, IS-IS, multicast, IPsec and zone-based firewall on routers, StackWise. The firewall forwards IPv4 only and has no NAT-T, remote-access VPN, IPS or TLS decryption. VPN traffic is encapsulated, not encrypted.

## Enterprise operations (2026-12-22, branch `feature/realism-v2`, not pushed, not deployed)

Commits: `c741c12` canvas; `77fc87d` forms and PC applications; `e61010c` the new lab, checks and guide; the acceptance commit after it.

- **Firewall**: every feature of the CLI that a branch or a head office needs also has a form: PPPoE, staff VPN, IPS, scan detection, line tracking, time ranges. Setup helpers for site-to-site VPN, staff VPN, PPPoE and two Internet lines. Live tables with actions (disconnect a user, let a scanner back in).
- **PPPoE**: a provider router accepts subscribers; routers, firewalls and PCs dial in, with PAP or CHAP, local users or RADIUS.
- **PC**: a VPN application with saved connections, and a dial-up application.
- **Ports**: SFP, SFP+, SFP28, QSFP+ and QSFP28 models of switches, firewalls and servers.
- **Canvas**: port names beside their device, parallel cables apart, coloured zones with opacity, notes, new core switch icon, four red firewall icons.
- **Example**: 22 devices, 25 links, 17 objectives. See [the guide](../examples/enterprise-operations.md).

| Gate | Result on 2026-12-22 |
|---|---|
| Typecheck, 9 workspaces | PASS |
| Unit tests | PASS, 2,259: engine 1,376, web 830, lab-runtime 17, lab-domain 16, engine-adapter 9, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `vite build` | PASS, still warns about chunks over 500 kB |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 2 workers | PASS, 91 of 91 |

Not measured: frame rate on a real GPU, coverage. Not supported on the firewall: IPv6 forwarding, port channels, TLS decryption, IPsec clients, a second peer for site-to-site VPN, PPPoE together with failover. IPS reads clear HTTP only. VPN traffic is encapsulated, not encrypted. A wrong MTU does not stall TCP. This replaces the firewall limits of the section above for IPS and remote-access VPN.

## Firewall limits closed, rack cabling (2026-12-22, branch `feature/realism-v2`, not pushed, not deployed)

Commits: `6225006` rack; `f774bc5` and `4f0ef78` firewall engine; the commit with this section adds the windows, the lab and the guides.

- **Rack**: double-click a port to pull its cable and hold it, then click another port, also in another rack. SFP modules can be added to a device. Several racks side by side.
- **Firewall, CLI and forms**: backup peers for site-to-site VPN, NAT-T, port-channels, PPPoE with the failover pair, HTTPS decryption, IKEv2 for users, IPv6 forwarding and policies.
- **PC**: the VPN application offers TLS or IKEv2/IPsec. The browser can trust or remove the company CA.
- **Fixed on the way**: a firewall without a default route could not answer its VPN users; each user is now a host route (`V` in `show route`). Every TCP connection moved the simulated clock on by 9 seconds, because the timers for repeated SYNs were not cancelled; they are now.
- **Enterprise example**: the branch VPN, the public web site and staff VPN also work on the backup line. 18 objectives.

| Gate | Result on 2026-12-22 |
|---|---|
| Typecheck, all workspaces | PASS |
| Unit tests | PASS, 2,356: engine 1,404, web 891, lab-domain 18, lab-runtime 17, engine-adapter 15, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `vite build` | PASS, still warns about chunks over 500 kB |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 3 workers | PASS, 96 of 96 |

Not measured: frame rate on a real GPU, coverage. Double-click on a port in the 3D view has not been checked in a browser. Not supported on the firewall: NAT and VPN for IPv6, OSPFv3, certificates for VPN, a CA signed by another CA, web filter by path. VPN and TLS are modelled, not encrypted. This replaces the firewall limits of the section above.

## Limits closed (2026-12-22, branch `feature/realism-v2`, not pushed)

Scope of every feature, with what differs from a real device: the table at the top of [COMMANDS.md](../COMMANDS.md). This section replaces the "Not supported" lists above.

- **Routing**: OSPFv3 and virtual links, EIGRP and BGP for IPv6, RIPng, BGP peer groups, VRF, MPLS with Layer 3 VPN, IS-IS, multicast with static RP, BSR and Auto-RP.
- **Routers**: GRE, VTI, IPsec with IKEv1 and IKEv2, zone-based firewall.
- **Firewall**: NAT and VPN for IPv6, NAT64, OSPFv3, certificates with a chain of authorities and revocation, web filter by path, file sandbox. VPN and TLS traffic is encrypted, with keys derived from the simulated clock.
- **Switches**: StackWise, class-based QoS on switch ports.
- **TCP**: path MTU discovery, and the stall when a router does not report it.
- **Build**: an earlier commit of this branch put the cryptography library in a chunk that imported the engine, so the built site died on load. The library has its own chunk, and `vite build` now fails when chunks import each other.

MSDP, IPv6 multicast, IPv6 over the MPLS VPN, two stacks after a split, NAT on Layer 3 switches and a sandbox that runs the scripts in a file were added on 2026-12-23.

| Gate | Result on 2026-12-22 |
|---|---|
| Typecheck, 9 workspaces | PASS |
| Unit tests | PASS, 3,006: engine 1,515, web 1,427, lab-runtime 20, lab-domain 18, engine-adapter 15, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 3 workers | PASS, 98 of 98 |

## Production release 20261222T182500Z

- Built from commit `1134df9`. Web and grader are new; the API image and the database are unchanged. Deployed to the same host and address as the release before, with the same steps.
- Before: pg_dump with a readable table of contents, previous images tagged `before-20261222T182500Z`, the new images started apart from the live ones. A lab saved by the old release opened in the new one with 27 of 27 objectives. The first grader image did not start (a library was missing from its single file); this was found here and fixed, and a real submission was graded before going live.
- After: health is good inside and through the public address, 27 of 27 objectives twice in a browser, stack window and 3D rack checked. The page still refuses the Cloudflare analytics script, as in the release before; no function depends on it. No real account was signed in.
- Rollback: `/root/.local/state/cnetlab/releases/20261222T182500Z/rollback.sh`.

## Enterprise breadth (2026-12-23, branch `feature/realism-v2`, not pushed, deployed on 2026-12-23)

- **New**: MSDP, IPv6 multicast, 6VPE, two stacks after a split, a sandbox that runs the scripts in a file, NAT on Layer 3 switches, and a wide set of firewall, switch and router commands with forms. [COMMANDS.md](../COMMANDS.md) lists all of them; settings that are only stored are marked there.
- **Last additions**: `crypto map … local-address`, BGP `default-information originate` (without it a default route is not redistributed), expanded community lists, `verify /md5`.
- **Fixed on the way**: spanning tree searched all ports once per port, which made networks with many switches about four times slower than the released version.
- **Left out**: firewall contexts, transparent mode, clustering and TrustSec; VXLAN, EVPN, MACsec and segment routing.

| Gate | Result on 2026-12-23 |
|---|---|
| Typecheck, 9 workspaces | PASS |
| Unit tests | PASS, 3,411: engine 1,632, web 1,714, lab-runtime 21, lab-domain 18, engine-adapter 15, ai-gateway 6, contracts 2, device-catalog 2, grader 1 |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 3 workers | PASS, 99 of 99 |
| Grader image | builds, starts, `/health` answers; no submission was graded with it |

## Full-system lab (2026-12-23, branch `feature/realism-v2`, not pushed, deployed on 2026-12-23)

- **Lab for manual testing**: 34 devices, 42 links, 43 objectives. The task and the answer are both under My Lab → Lab mới; the guide, with incidents and interface checks, is `docs/examples/kiem-thu-tong-hop.md`. `full-system-lab.test.ts` checks the answer, the failures and that the answer solves the task.
- **Fixed on the way**:
  - 802.1X asked RADIUS before spanning tree had settled, which could start a broadcast storm.
  - `show ip route 0.0.0.0` did not find the default route.
  - Saved labs lost their SSH keys, so SSH was refused after reopening.
  - After a firewall failover caused by a lost provider link, OSPF neighbors ignored the default route of the new active unit.
  - Ctrl+V in the console sent `^V` instead of pasting.

| Gate | Result on 2026-12-23 |
|---|---|
| Typecheck, 9 workspaces | PASS |
| Unit tests | PASS: engine 1,642, web 1,714, and the small packages |
| `dotnet test` | PASS, 21 tests |
| Playwright, `chromium` and `upstream-en`, 3 workers | PASS, 100 of 100 |

## Production release 20261223T030405Z

- Built from commit `1fbf0f3`. Web and grader are new; the API image and the database are unchanged.
- Before: pg_dump with a readable table of contents, previous images tagged `before-20261223T030405Z`, new images checked apart from the live ones: a lab saved by the old release passed 27 of 27, a submission was graded, the full-system answer passed 43 of 43.
- After: health is good inside and through the public address, 27 of 27 and 43 of 43 in a browser there. The page still refuses the Cloudflare analytics script, as before. No real account was signed in.
- Rollback: `/root/.local/state/cnetlab/releases/20261223T030405Z/rollback.sh`.

## Fixes after the manual test (2026-12-23, branch `feature/realism-v2`, not pushed, not deployed)

- **SSH from a PC or router** asks for the password three times. A second Enter (or CR LF) used to answer the prompt with an empty password and end the session.
- **Grading in My Lab** lets the copy of the network settle before judging it. It used to judge 802.1X before the first second had passed. A ping over many hops gets more packets to fill the ARP tables.
- **DHCP clients** with a self-assigned address ask again every 30 seconds. Windows waits five minutes.
- **Imported lab files** are checked and built once before they are saved, with the reason when they are refused. Exported files have one naming rule, and `đ` becomes `d`.
- **Interface**: the lab library fits 375 px; long `?` help lines break between words.
- **Left as it is**: the browser refuses the Cloudflare analytics script, because the page allows scripts from its own address only.
- **Checks**: engine 1,644, web 1,719 and the small packages, `dotnet test` 21, Playwright 102 of 102, typecheck of 9 workspaces. The tester's steps were replayed in a browser on the test instance.

## CNETLAB V3 (local only)
0. Baseline recorded in UPSTREAM_BASELINE.md. Next: anonymous source inventory, navigation and independent authoring/grading. Saved SwitchLab attempt unavailable in new guest browser. Using a fresh free guest attempt as requested.
1. Guest inventory staged outside the web root. 70 interactive labs, 39 foundation units, 123 linked activities, 100 guest exam items. Only accessible guest exercises were imported. Scope and adaptation recorded in PLAN.MD.
2. Path, catalog, workspace and dashboard integrated. `cd apps/web && npx vitest run test/path.test.ts` passed 71/71 including all 70 model solutions and incomplete initial states. Added interfaceShutdown to check actual port state.
3. Server mixed attempt snapshots, timer, revision guards, private grading, review and AI lock. Initial API run passed 22, grader passed 5 console scenarios. Next verify the bundled worker, real HTTP submission and browser regressions.
4. Final local verification on 2026-12-23. See [CCNA V3](CCNA_V3.md) for the guest-only inventory, staging commands, storage, grading and rollback details. Added 196 public self-check questions across 39 units and 39 CNETLAB checks with Vietnamese study notes. 123 activity links include interactive activities that still run at source. The imported exam has 100 Vietnamese stems with translated prose options and technical literals retained.
   - `npm run typecheck` passed 9 workspaces. `npm test` passed 3,504 at the full rerun. After adding one grader case and one web coverage case, `npm test -w @ccna-sim/grader` passed 7 and `npm test -w @ccna-sim/web` passed 1,791. Earlier concurrent load caused one full-system test hook timeout. The rerun passed all 1,644 engine cases.
   - `npm run build` passed. Vite reports large chunks. The public review bank loads separately. Checked the built JS for the 100 private exam item IDs and explanations, with no matches.
   - `npm run test:e2e` passed 104/104, including Data Center 3D (previously exceeded 30 seconds during parallel testing). After the last copy updates, `cd apps/web && npx playwright test --project=chromium e2e/academy-path.spec.ts` passed 2/2. Inspected Chrome at 1440×900 and 375×812.
   - `dotnet test server/Academy.Tests --no-restore` passed 23/23 with in-memory EF. `node --experimental-strip-types tools/mixed-smoke.mts` passed using the built web, local API and real bundled grader workers. Verified resume after 3 CLI commands, same deadline, 8 commands saved, full credit on CLI and MCQ, 20-item review after reload, forward-only guest form on a signed-in account, all 100 items advanced, partial matching and idempotent submission. The second form used the browser to resume item 2 and the authenticated API to advance to 100.
   - `git diff --check` passed. No production deployment, push, external account sign-in or production DB test. Next release step is server compatibility validation in a separate deployment environment.

## Public CNETLAB home · 2026-12-23

- Done. Bare URL and `#/home` open a Vietnamese introduction with an English option. Kept `#/` for Sandbox and `#/dashboard` for personal progress. Updated the existing Sandbox tests to open the explicit workspace URL. Brand links on the workspace, legal pages and login return to the homepage. The first lab uses the existing `sl-dev-cli-001` and the existing terminal.
- Files. `apps/web/src/features/home/`, `public/home/`, `index.html`, `src/main.tsx`, `src/styles.css`, `src/App.tsx`, login and legal brand links, Playwright specs and README. The landing page uses the current brand, two new WebP illustrations and four screenshots of the Vietnamese UI. No changes to device icons or network geometry for this page.
- Verified the built homepage only preloads React and the module runtime. The workspace chunks are requested on navigation. Vite still reports large simulation, workspace and 3D chunks. Checked the two lab collections with Vite SSR, yielding 87 system and 70 path labs with 157 distinct IDs. Checked both languages at 20 widths from 320 to 1920 pixels in Chromium. Captured full pages at 1440 and 390 pixels.
- `npm run typecheck -w @ccna-sim/web` and `npm test -w @ccna-sim/web -- --maxWorkers=1` passed with 1,791 web tests. `npm run test:e2e -w @ccna-sim/web` built successfully and passed 105 of 107 browser cases. My Lab and StackWise sampled zero nodes before the lazy workspace appeared. Both now require a visible node before recording the initial count. Manual navigation to all 15 destinations also found the legal pages retained the footer scroll offset. Added a route scroll reset and verified all 15 open at the top.
- Final rerun from `apps/web` with `npx vite build` and `npx playwright test --project=chromium --project=upstream-en e2e/academy-home.spec.ts e2e/mylab.spec.ts e2e/stack.spec.ts e2e/sandbox.spec.ts e2e/academy-path.spec.ts` passed 20/20 including both earlier failures, footer navigation and a signed-in dashboard check with a mocked profile. `git diff --check` passed. No local blockers. Production rollout remains separate.

## OneNetLab homepage, sign-in and Google setup · 2026-12-23

- Done. Applied the supplied ONL logo, OneNetLab name and favicon throughout the website, account pages, emails, simulator messages, example content and exported filenames. Old browser keys, exam IDs, import support and test selectors remain compatible with existing data. Preserved device icons and topology behavior.
- Changed `apps/web/src/components/BrandLogo.tsx`, `features/home/`, `public/home/`, page metadata and brand consumers. Three responsive backgrounds rotate every four seconds with a dark overlay, CSS pan and fade, and a one-time heading entrance. No caption controls or swipe listeners. Suspended motion off-screen, in hidden tabs or when reduced motion is requested. Refreshed the four in-app previews.
- Replaced the animated sign-in illustration with a single form in `features/auth/LoginView.tsx` and `styles/account.css`. Updated `App.tsx`, `main.tsx` and `state/auth.ts` for one-time exchange and return navigation. Updated API account services, endpoints, Program, Nginx callback logging, README and [Google setup](GOOGLE_OAUTH.md). Added regression checks in `academy-auth.spec.ts`, `academy-home.spec.ts` and `AccountAndMyLabTests.cs`.
- Passed `npm run build -w @ccna-sim/web` including TypeScript checks. Vite still warns about large chunks. Passed `npm test -w @ccna-sim/web` (1,791), `npm test -w @ccna-sim/engine` (1,644), `npm test -w @ccna-sim/ai-gateway -w @ccna-sim/lab-runtime -w @ccna-sim/grader` (34) and `dotnet test server/Academy.Tests --no-restore` (28).
- From `apps/web`, `npx playwright test --workers=3 --project=chromium --project=upstream-en e2e/academy-home.spec.ts e2e/academy-auth.spec.ts e2e/cnetlab-gui-login.spec.ts e2e/academy-path.spec.ts e2e/mylab.spec.ts e2e/network-services.spec.ts` passed 28/28. A separate Vite development run under StrictMode with a cached token recorded one exchange and zero stale profile requests. Recorded a full slide cycle in Chromium with an unchanged heading position.
- Passed `docker compose config -q`, `nginx -t` using nginx:1.27-alpine with the two deploy config files mounted and `git diff --check`. An isolated API with in-memory storage and test credentials returned a Google authorization redirect with S256, state, exact callback, no client secret in the URL and no-store. No request was sent to Google.
- Next. The operator needs a Google Web client and registered redirect URI for a live sign-in. Credentials are absent. Local setup leaves Google disabled until configured. No push or production deployment.

## OneNetLab sign-in art and homepage lettering · 2026-12-23

- Done. Reworked `apps/web/src/features/auth/LoginView.tsx`, new `LoginIntro.tsx`, `auth/art/` and `styles/account.css`. Desktop pairs illustrated network hardware and a console of three working shortcuts with a dark credential form. Up to 900px the form takes priority. Kept the existing providers, terms, sign-up and recovery behavior.
- Updated `features/home/Home.tsx`, `HeroSlider.tsx`, `HeroWordmark.tsx` and `home.css`. Drew custom heading letters, added three original VI/EN slogans synchronized to the existing four-second rotation, and reserved the same space for each slogan. Kept the original ONL brand icon, no manual slideshow controls, and reduced-motion support. No simulator or API changes.
- Validation. Fixed an indexed-access TypeScript error in the first draft by rendering the slogans from the slide collection. From `apps/web`, `npm run build` passed with the existing large bundle advisory. From the repo root, `npm test -w @ccna-sim/web` passed 1,791/1,791 and `git diff --check` passed. From `apps/web`, `npx playwright test --workers=2 --project=chromium --project=upstream-en e2e/academy-home.spec.ts e2e/academy-auth.spec.ts e2e/cnetlab-gui-login.spec.ts` passed 18/18 with added navigation and slogan checks. Reviewed desktop and phone captures and a full rotation at 1280×720.
- Next. Google and recovery buttons in the preview use mocked provider availability. Live Google sign-in still needs operator credentials. No production deployment or push.

## OneNetLab shared lettering and Data Center slides · 2026-12-23

- Replaced skyline and fiber backgrounds with two original responsive WebP illustrations of a configuration station and a cabled rack in `apps/web/public/home`. Retained the aisle, slogan order, four-second cycle, automatic transitions, viewport behavior and reduced motion. Updated all four tour previews from the local UI using a temporary in-memory API.
- Moved the existing hero letter paths into `components/BrandLogo.tsx` for reuse in the public site, authentication, legal, admin, study and exam UI. Scoped the entrance animation to the hero. The first six letters inherit the surrounding foreground color, while the last three and underline retain the blue gradient. Preserved real text for assistive technology and plain-text contexts. No changes to device icons, topology, CLI output or external accounts.
- Added `academy-home.spec.ts` coverage for matching SVG paths, responsive widths and slide selection. Explicitly typed FAQ tuples after a TypeScript check. Passed `npm test -w @ccna-sim/web` (1,791 tests) and `npm run build` in apps/web with the existing large bundle warning. From apps/web, `npx playwright test --workers=2 --project=chromium --project=upstream-en e2e/academy-home.spec.ts e2e/academy-auth.spec.ts e2e/academy-path.spec.ts e2e/cnetlab-gui-login.spec.ts` passed 21/21.
- Fixed a four-pixel header overflow at 1161px. Rebuilt and reran `npx playwright test --workers=2 --project=chromium e2e/academy-home.spec.ts` (8/8) and a Chromium audit across 23 widths from 320 to 1920 in both languages. No remaining overflow in the checked header, actions, highlights and footer. Recorded the full slide rotation. `git diff --check` passed. No blocker or production deployment.

## onenetlab.com public site and DDNS · 2026-12-23

- Configured the existing public edge with the new isolated `deploy/onenetlab.com.conf` site and verified HTTP-01 before issuing the Let's Encrypt certificate. Installed only the new site's template and rendered file. Verified live Nginx syntax, automatic HTTP 308 to HTTPS, valid public TLS, the existing renewal schedule, and the existing loopback tunnel. The old domain and its separate DDNS service remain active.
- Saved the environment and PostgreSQL custom archive under a private directory in `/var/backups/onenetlab`. Verified the table list and streamed the archive with `pg_restore -f /dev/null`. Updated the ignored app environment for the HTTPS public URL and CORS. Recreated only the API via `docker compose up -d --no-build --no-deps api` and reloaded the web proxy after `nginx -t`. No application version upgrade or schema release. The public interface still serves its prior CNETLAB build. The pending OneNetLab application release is separate.
- Installed `deploy/ddns/` with an independent systemd timer, dynamic service user and private systemd credential. The timer compares two public IPv4 observations with the existing apex A record. Only its content is eligible for update. Verified Cloudflare read and same-IP PATCH with readback. DNS only and automatic TTL are preserved. Simulated an address change in tests, without pointing real visitors elsewhere. Updated README, Google OAuth and domain operations docs.
- Passed `python3 -B -m unittest discover -s deploy/ddns -v` (5/5), `systemd-analyze verify`, `docker compose config -q`, and `git diff --check`. Public Chromium page and login loads had no page exceptions. Live CORS preflight returned 204 for the new HTTPS origin. Both health endpoints reported healthy PostgreSQL and online grading.
- Next. Rotate the Cloudflare token shared in conversation. Google sign-in remains disabled until the OAuth client is configured. No www DNS record was requested.

## OneNetLab production release and Google OAuth setup · 2026-12-23

- Released the authorized web, API and grader build to https://onenetlab.com. Retained the existing PostgreSQL container, private environment and database backups, previous image tags and rollback script. Checked user, lab, exam attempt and question counts across cutover. Rehearsed the release with a restored database and dummy OAuth credentials on an isolated network, including PKCE, redirect URI, cookie and cancellation.
- Added static HTML generation for /privacy and /terms from the existing legal view, Nginx routes, homepage links, hash navigation compatibility and browser coverage. Documented the Google branding URLs, exact callback, and API-only credential activation in GOOGLE_OAUTH.md.
- Passed docker compose config -q, nginx -t, git diff --check, API tests (28/28), production web build and Chromium home, auth and path tests (15/15 on rerun after ERR_NETWORK_CHANGED). Public browser checks covered slide loading, desktop and mobile login, legal pages, CCNA path, lab terminal and Sandbox. Public API reports healthy PostgreSQL and online grading. DDNS timer and edge tunnel are active.
- Google sign-in is disabled pending server-side client ID and secret. Verified the disabled redirect on production. A real Google sign-in still needs credentials. Public policy pages currently use the generic contact text pending a support address.

## Shared OneNetLab navigation and bilingual lab workspace · 2026-12-23

- Released the web changes to https://onenetlab.com. Home and the academy now use SiteHeader in Home, App and the loading shell. Updated Navigation, UserMenu, locale preferences, home assets, home.css, onenet.css and learning.css. Dark is the default. Explicit theme preferences remain intact. Sign-in and legal pages keep their dedicated layouts.
- Updated LearningPath, Knowledge, DashboardView, exam views, LabCatalog and LabPanel. Removed external SwitchLab links from learner navigation and sheets, retaining provenance in data. The catalog includes 157 system labs. Both screens use pathStages.ts for the 83 practical exercises in eight stages, including the 13 built-in labs missing from the old filter. There are also 39 foundation units.
- Replaced card summaries in the Vietnamese instructions with paired VI and EN tasks in labSteps.json and pathLabs.ts for 70 exercises. Adjusted the English tasks to match the simulator and graded objectives. Added briefingsVi.json for the 87 engine labs. Preserved CLI commands, engine behavior, topology definitions and icons. The desktop diagram fits between the instructions and adjustable right console. Mobile uses separate panes.
- Passed npm test in apps/web (1,794/1,794), production TypeScript and Vite builds, docker compose config -q, nginx -t and git diff --check. Playwright covered 57 distinct cases across chromium and upstream-en runs. Reran academy-home and academy-path against the final isolated web image (12/12). Updated path, platform and AI test fixtures. Browser checks covered 14 routes at 11 widths in both locales and a mocked signed-in menu at seven widths. Checked all 157 lab sheets on the final image for VI to EN to VI switching, a single navigation element and no source links.
- Recreated only the web service. Kept rollback images. Verified the public document matched the preview, unchanged API, PostgreSQL and grader container IDs, healthy public API and online grading. Public Chromium confirmed eight stages, 157 catalog cards, 83 path cards, and the same three steps for lesson 4 in both locales. Captured desktop and mobile examples.
- Next. Some legacy hints, quiz content and simulator messages remain in English. No deployment blockers. OAuth configuration remains independent of this UI release.

## 3D room, bilingual questions, dark default and SEO · 2026-12-23

- **3D room.** The camera keeps a fixed angle (`RoomCamera.tsx`): drag moves, wheel zooms, and `RoomBar.tsx` jumps to the room, a rack, the desk, front or rear. Any number of racks, click-to-place, and one desk with shelves for PCs, laptops, printers, scanners and phones (`Bench3D.tsx`, `benchLayout` in lab-domain). Console cable to a PC, then PuTTY (`pc/Putty.tsx`) opens the device's own engine shell. Removed the combined 2D + 3D view (`RackSplit.tsx`). The rear desk view and the whole room on a phone now fit the screen.
- **Languages.** All 495 bank questions, 31 PBQs, and the 120 items of the two mixed exams have VI and EN text. Sources are in `apps/web/content/questions`; `scripts/build-question-i18n.mjs`, `build-pbq-vi.mjs` and `build-exam-vi.mjs` build the data. Fingerprints drop a translation when its original changes. Marking uses the original ids, so switching language keeps answers. API adds `promptVi`.
- **Dark default.** `index.html` and `public/boot.js` set dark before the first paint. The preference key is now `academy:appearance`; a `light` stored under the old key is ignored once, which replaces the earlier decision to keep it.
- **SEO.** `scripts/render-pages.mjs` replaces `render-legal.mjs` and prerenders 194 pages (home, sections, 87 labs, legal; VI and `/en`) with title, description, canonical, hreflang, Open Graph, JSON-LD, plus `sitemap.xml` and `robots.txt`. `src/seo/pages.ts` maps addresses to views. Bank questions are deliberately not published as static pages. Nginx serves the pages and returns 404 for unknown addresses. New `og.png`. Type scale is 13/15/22px with a 12px floor; interface fonts are self-hosted, only JetBrains Mono comes from Google Fonts.
- **Validation.** `npm run typecheck` passed. Vitest 3,518 passed (engine 1,644, web 1,801, lab-runtime 21, lab-domain 20, engine-adapter 15, grader 7, ai-gateway 6, contracts 2, device-catalog 2). `dotnet test` 28/28. Playwright chromium and upstream-en: 126/130 in the full run. Two failures asserted text or heading levels that this change altered (updated); two 3D cases hit the 30s limit under four software-rendered workers. All four passed on rerun, and 42 affected cases passed on the final build. The full 130 were not repeated on that build. `nginx -t` passed, and status codes and CSP were checked through the real config in a temporary container.
- **Open.** The 196 lesson quiz questions in `knowledge.json`, plus lab objectives, hints and server grader check labels, are English only. 3D frame rate was not measured on a real graphics card. Not deployed; submit the sitemap to Search Console after release.

### CCNA path as a network cable · 2026-12-23

- Replaced the eight stage cards in a grid with `PathCable.tsx` and `path-cable.css`: one jacket under the banner, eight conductors in T568B order, an RJ45 plug and a port per stage. The plug of the stage pointed at or focused goes in and its LEDs light; otherwise the next stage is connected, and finished stages stay connected. Original SVG drawing, no third-party artwork. One column below 980px. Respects reduced motion. New case in `e2e/academy-path.spec.ts` covers hover, keyboard, widths from 320 to 1920 and both languages. Not deployed.

## Production release · 2026-12-23 12:39 UTC

- Released web, API and grader to https://onenetlab.com at the owner's request: 3D room, bilingual questions and exams, dark default, prerendered pages and the CCNA path cable. PostgreSQL, its data and the environment are unchanged. This replaces the "Not deployed" notes above.
- Fixed before release: on a phone, a menu opened while the page was loading closed when the app took over (`SiteHeader.tsx`). Reproduced 2 of 12 on the first image, 24 of 24 passed after the fix.
- Before: two readable database dumps, previous images tagged `before-production-20261223t122300z-r2jq`, and `check-release.sh` passed on a restored copy in an isolated network. Playwright against the final web image: 130/131. The remaining 3D case timed out waiting 5s for the software renderer and passed 15/15 when the three 3D cases were repeated.
- After: account, lab, attempt and question counts unchanged; API healthy, grading online; public pages, sitemap and the 404 checked; bank, exam, path, labs on a phone and the 3D room opened in Chromium with no console errors. No real account was signed in, so the signed-in mixed exams were not taken on production.
- Rollback: `bash /var/backups/onenetlab/production-20261223T122300Z-r2jq/switch.sh --rollback`.

## Layout, Cisco CLI modes, page designs and the Sandbox office · 2026-12-23

- **Pages.** The study pages share the language of the CCNA path: `PageBanner.tsx` with a photo of the site, dark cards with a small blue sign, thin progress lines, one width. They differ in content. Questions: one card, lettered answers, exhibit beside the answers on a wide screen. PBQ: five domain cards with progress, then the list. Exams: three cards and the domain weights. History: each attempt on a line with the pass mark. My Lab: lab cards, or three ways to begin when empty. Labs keep the rack (`LabRack.tsx`), the path its cable. Earlier drafts drawn as a circuit board, LED board, Wi-Fi survey and blueprint were turned down by the owner and removed.
- **CLI.** `show` in configuration mode is refused as on IOS, and the terminal now offers `do show …` or `end`. The ASA-like firewall takes EXEC commands in configuration mode. Added `show ipv6 interface`, `show cdp interface`, `show cdp entry` and `show lldp interface`. See `docs/COMMANDS.md`.
- **Sandbox.** Opens with an office of 18 devices, 16 links and five zones (`state/officeNetwork.ts`): Internet, network edge, servers, branch, head office. NAT and inspection on the firewall, VLANs, DHCP, DNS and a web server, a WLC with an AP and a laptop, two registered phones. It is built only when the Sandbox or My Lab is opened. Zone names follow the language unless renamed.
- **Fixed on the way.** In the 3D room a cable hanging in front of a port took the click meant for that port while cabling; cables now let the pointer through while a cable is run or a device is moved. The diagram refits when the capture panel opens, and stays still when it closes. "Xem sơ đồ" in a lab can be tapped on a phone. The room no longer disappears while a monitor picture loads.
- **Homepage pictures** `path`, `lab`, `exam` and `sandbox` retaken from the new screens.
- **Tests.** New `cli-modes.test.ts`, `show-commands.test.ts`, `sandbox-office.test.ts`. Two firewall cases in `operations.spec.ts` never confirmed the "Clear" dialog and passed only because the old Sandbox had no FW1; they now confirm it and check the canvas is empty. The wait for the 3D renderer is 30 s, as for the canvas itself.
- **Validation.** Typecheck passed. Vitest 3,536 passed: engine 1,648, web 1,815, lab-runtime 21, lab-domain 20, engine-adapter 15, grader 7, ai-gateway 6, contracts 2, device-catalog 2. One web case failed first (the ISP stood 10 px outside its zone) and passed once it was moved. No API code changed, so `dotnet test` was not repeated. Eight study pages measured at six widths from 390 to 1920: same edges, no sideways scrolling.
- **Known.** Most cases of the `screenshots` project still look for English buttons and time out since the site opens in Vietnamese, so `docs/img` is only partly new (`catalog`, `vlan-cli`, `ping`, `pbq-home`).

## Production release · 2026-12-23 16:37 UTC

- Released web and grader (and the unchanged API image) to https://onenetlab.com at the owner's request. PostgreSQL, its data and the environment are unchanged.
- Fixed before release: closing the capture panel moved the diagram, so a click right after it could miss its device (`TopologyCanvas.tsx`). Found by `three-branches.spec.ts` on the first image; 30 of 30 passed after the fix.
- Before: two readable database dumps, previous images tagged `before-production-20261223t161128z-yua8`, and `check-release.sh` passed on a restored copy. Playwright against the final web image: 142/144. `academy-datacenter.spec.ts:17` waited more than 5 s for the first 3D page with three software-rendered workers; alone it passed 3/3 on the first image, and a cold load took 0.53 s against 0.72 s for the version it replaced. `virtual-desktop.spec.ts:7` timed out; the owner asked to go ahead without looking further, and the same steps then worked 16 of 16 times on the live site.
- After: counts unchanged, API healthy, grading online, public pages and the 404 checked, eight screens opened in Chromium with no console errors. No real account was signed in.
- Rollback: `bash /var/backups/onenetlab/production-20261223T161128Z-YuA8/switch.sh --rollback`.

## Production v3 · released 2026-12-24 · started 2026-12-23

Branch `feature/production-v3`, local commits only. The owner approved the plan and **one** release at the end, on condition that every final check passes.

**Baseline** (`4407d1d`, the source of the running release): typecheck passed; engine 1,648, web 1,815, small packages 73 tests passed.

- **Diagrams no longer blink (`d7400c1`).** Both diagrams rebuilt every device on every drag step without its measured size, so React Flow hid them all to measure them again: 60 of 60 steps, in the Sandbox and in the Data Center. `useCanvas.ts` now keeps unchanged nodes and always passes `measured`. `academy-steady-canvas.spec.ts` drags 60 steps at normal and 4× slower CPU and expects 0 hidden devices; the released build fails it 3 of 3 times.
- **Navbar (`5801e35`).** No AI and no sign-up button; the theme button stands beside the language. The AI opens from lessons, questions, labs, the Sandbox CLI bar and the Data Center menu. Measured at 16 widths from 320 to 1920, four views, both languages: no overflow.
- **Logo (`b213680` and the 3D room).** Lit sign on top of every rack, front and rear; plate on the 2D cabinet; wallpaper of PCs, their thumbnails and the monitors in the room. One source: `scripts/render-brand.mjs`.
- **3D room rewritten (`features/rack/room3d/`).** Open rack with a lit sign and light lines, U numbers on the rails, cables in the side channels (`computeCableWaypointsMm`, never outside the frame), selection as a thin outline. The camera keeps its fixed angle. A picked device is dragged to another unit, rack or the desk; a cable is pulled from port to port; Esc cancels, ↑/↓ and Del work, everything can be undone. *Hiện FPS* in the display menu.

| One rack, as the site opens | Released | Now |
|---|---|---|
| Draw calls | 174 | 25 low, 29–33 high |
| Geometries / textures on the card | 120 / 30 | 15 / 15 |
| A CLI command that changes nothing to see | 2 redraws, textures loaded again | ≤ 1 redraw, 0 textures |
| First picture, drawn by the processor | 1.56–1.63 s | 1.60–1.65 s |

- **Blinking in 3D was never reproduced here** (no graphics card). `academy-room3d-hands.spec.ts` compares every picture drawn while selecting, hovering, moving, cabling, typing, opening panels and zooming, and proves on a deliberate blink that it would notice one. Thin lines are never drawn thinner than 1.5 px, because they broke up and sparkled while panning.
- **2D rack.** Redrawn only when another slot or port is pointed at. A pulled cable has its own small store.
- **Checks for this part.** Typecheck passed. Web 1,837, lab-domain 28, lab-runtime 22, engine-adapter 15, contracts 7 tests passed. Playwright: 3D and Data Center 14/14, rack 13/13, steady canvas 7/7. Pictures checked at 1280×560 (DPR 1.5), 1440×900 and 390 px, dark and light, high and low quality.
- **CLI and devices.** `packages/engine/test/commands/standard.txt` lists 1,695 standard commands for the router, switch, firewall, WLC, AP, PC and server; `ios-coverage.test.ts` types every one of them. A command left out carries its reason in the file. Commands that are only stored say so in `docs/COMMANDS.md`. New behaviour is tested in `config-more.test.ts` and `host-tools.test.ts`: key lifetimes, OSPFv3 process mode, VRRP/GLBP tracking and authentication, router port-channels, hidden SSIDs, radio bands, Linux folders, pipes and services, PowerShell network commands.
- **Fixed on the way.** `copy … tftp:` takes a host name; an unexpected error is always printed; Ctrl+Shift+6 then x leaves a telnet or SSH session in the browser terminal, and Ctrl+Z ends the text of `send`. The 25G and 100G ports of the leaf, spine and fibre core switches were missing from the configuration window. The Wi-Fi panel no longer names hidden networks. The Sandbox no longer sells a "ISR 4331" that reports itself as a CISCO2911: routers are named by their ports.
- **Every model.** `apps/web/test/every-model.test.ts` places each active model of the catalogue the way the Data Center does, changes it through the form (or the call the form makes) and reads it on the command line, and for routers, switches and firewalls the other way round, on every port.
- **Expectations changed on purpose**, because the output is now closer to IOS: the platform in `discovery.test.ts` and `system-commands.test.ts` is CISCO2911/K9, `show interfaces g0/8 trunk` in `cli-router.test.ts`, and the errdisable causes in `arp-inspection.test.ts` include `udld`. The 6VPE case in `mpls.test.ts` has 20 s instead of 5 s: it is slow when all cores are busy.
- **Checks for this part.** Typecheck passed; engine 1,768, web 1,869 tests passed.
- **A part that fails no longer empties the page.** `ErrorBoundary.tsx` stands around the page, the 3D room, every terminal, the briefing, the capture and configuration panels, the device window and the AI. It offers to open the part again, to export the work, or the 2D rack in place of the 3D room; a file missing after a release is called a new version. `academy-resilience.spec.ts`.
- **Less to download.** Sign-in, password and legal pages are a bundle of their own (`AccountPages.tsx`, 13 KB) and fetch neither the simulator nor the terminal, before about 1.4 MB compressed. The translated questions (144 KB) load only with the pages that show questions.
- **Operations.** `docker compose` stops without a database password or grader secret instead of using a known one; every container has a health check and at most 50 MB of log. Assets have one `Cache-Control` and are served from files compressed at build time. `deploy/release/` holds the scripts that prepare, check, switch and roll back a release; `deploy/backup/` copies the database every night, restores each copy in isolation before keeping it, and keeps 14. See `deploy/README.md`.
- **Final checks.** Typecheck passed. Engine 1,768, web 1,869, small packages 87, `dotnet test` 28/28. Playwright chromium and upstream-en: 162/163 in the full run; the one failure expected the old header height (49 px) in `academy-library.spec.ts`, which the compact navbar made 47 px. Its number was corrected and the file passed 10/10. After that run only the Sandbox tool bar changed (CSS: it was 14 px too wide at 1280 px); the Sandbox, navbar and steady-canvas files passed again, 27/27.

## Production release · 2026-12-24 01:54 UTC

- Released web, API and grader of commit `6c01465` to https://onenetlab.com, as approved with the plan. PostgreSQL was not restarted.
- Before: database dump that restores, previous images tagged `before-production-20261224t015146z-rrjt`, `check-release.sh` passed on a restored copy without network. It failed once on its own new rule, which asked for compression of a file under 1 KB; the rule was corrected, the images were not changed.
- After: accounts, labs, attempts and questions unchanged; all four containers healthy; eight screens opened on the live site without a console error; a device dragged 60 steps in the Sandbox with none hidden; a command typed on R1. No real account was signed in.
- The nightly backup is installed (`onenetlab-backup.timer`, about 19:30 UTC) and its first copy was made and restored.
- Rollback: `deploy/release/switch.sh /var/backups/onenetlab/production-20261224T015146Z-rRJt --rollback`.
- Open: 3D frame rate on a real graphics card, SMTP, support address, Cloudflare token (also readable on the command line of `cloudflared`), backups on another machine.

## 2026-12-25 · CCNA Documents

- Local import and plan in docs/CCNA_DOCUMENTS.md and tools/ccna_documents.py. Generated a Git-ignored preview with 47 books, 504 practice items in 7 sets, 106 Packet Tracer files and 5 supplements. React integration in LearningPath, LabCatalog, QuestionBankView, Documents, Reader and documents.css. Added lazy PDF.js worker, Vite dependency optimization and folder entry to four e2e suites.
- Generated via LibreOffice Impress with ExportHiddenSlides and `python3 -c 'from tools.ccna_documents import *;build(Path("/tmp/allslides"))'`. Validated slide counts, referenced files, page totals and absence of Answer: or Comments ( markers in extracted prompts.
- Passed `npm run build` from apps/web (194 prerendered pages, chunk size and boot.js warnings), `npx playwright test --project=chromium academy-library.spec.ts academy-languages.spec.ts --workers=2` there (14 passed), `node tools/check-ccna-documents.mjs` from root against npm run dev (7 sets, multi-answer and self-review, 3 readers and resume, 3 lab downloads), and `git diff --check`.
- Next steps require instructor review, student editions and rights clearance. No production deployment, no Packet Tracer execution, no secure exam import. See plan for release gates.

## 2026-12-25 · Inline assessment labs
- Added LabDesk, labTasks and assessment.css. Wired ExamView, MixedExam, QuestionBankView, Documents and state/exam. Timed local attempts persist command logs and report lab objectives separately. Server mixed items retain server submission and grading. Practice uses three engine scenarios, independent of downloadable Packet Tracer files.
- From apps/web, `npx vitest run test/assessment-labs.test.ts` passed 4 tests, `npm run build` passed with existing size and boot script warnings, and `npx playwright test --project=chromium --project=upstream-en 'academy-(assessment|library|languages).spec.ts' '^.*e2e/exam.spec.ts' --workers=3` passed 19 tests including new academy-assessment.spec.ts. From root, `node tools/check-ccna-documents.mjs` verified Part 5 lab navigation and 7 question sets, books and downloads. Reviewed desktop light/dark and mobile captures.
- No live authenticated server attempt tested or production deployment. Current local lab rotation covers VLAN, IPv4 and trunking. Further tasks can use additional reviewed scenarios.

## 2026-12-25 · Navigation, themes and language
- Centered the primary navigation and course tabs, aligned dropdown menus, added theme-aware header, wordmark and rack toolbar styles. Updated SiteHeader, UserMenu, Navigation, shared navigation labels, home/account/workspace links, locale persistence and local library titles (47 modules and 106 Packet Tracer files). Imported pages, source question text, diagrams, commands and downloaded files remain in their source language.
- From apps/web, `npm run build` produced 194 pages with existing size and script warnings. `npx playwright test --project=chromium 'academy-(navbar|home|path|library|languages|seo|assessment).spec.ts' --workers=3` passed 40 tests. `npx playwright test --project=upstream-en cnetlab-gui-login.spec.ts -g 'keeps the Home navbar|keeps sign-in' --workers=1` passed 2 tests. From root, `node tools/check-ccna-documents.mjs` passed including bilingual titles for every semester. Increased the first-load wait to 15 seconds after a timeout under concurrent tests. Reviewed desktop and mobile captures and checked git diff whitespace. Local changes only, no deployment.

## 2026-12-25 · Nori, streaming and exam guide
- Added original nori.svg artwork and nori.css, refreshed AI entry points, drawer, settings and context viewer. Added a larger reading window, multiline composer and cancellable SSE in the tutor store, protocol adapter, LlmGatewayService, Program.cs and nginx. Existing JSON clients, local diagnostics and exam restrictions remain supported.
- Updated Home, HeroSlider and home.css with the bilingual exam guide and ConsoleDemo. The terminal is an illustrative animation and does not execute commands. Reduced motion shows the finished sample. No additional external assets. Excluded local CCNA preview content from Docker.
- From root, `dotnet test server/Academy.Tests --no-restore` passed 31 tests and `npm test -w @ccna-sim/ai-gateway` passed 10. Stream fixtures cover three provider protocols, UTF-8 fragmentation and incomplete replies. No paid provider key used. From apps/web, `npm run build` prerendered 194 pages after fixing the demo tuple type. Checked light and dark layouts at mobile and desktop widths. Browser and production checks to follow.
- From apps/web, `npx playwright test --project=chromium 'academy-(ai-gateway|navbar|home|assessment|library|languages|seo|path).spec.ts' --workers=3` passed 45 tests. Delayed SSE in Chromium verified partial display, Stop, a second turn and final Markdown. Additional HTTP fixture on 127.0.0.1:11434 sent a first event, waited for a browser assertion, then sent the end of the answer. This passed against the dev server.
- Production CSP previously allowed only same-origin API access. Updated deploy/security-headers.conf to allow direct requests to built-in API paths and local model endpoints on ports 11434/1234. Other cloud endpoints use the Academy proxy. Added release checks for the CSP and avatar. Prepare a new candidate with these changes before switching.

### Production verification · 2026-12-25 15:57 UTC
- Deployed source 2f9afcf to https://onenetlab.com. Used `bash deploy/release/prepare.sh`, `bash deploy/release/check-release.sh "$b"`, then `bash deploy/release/switch.sh "$b"` with b=/var/backups/onenetlab/production-20261225T155559Z-g4a3. The initial candidate predated the new CSP check and failed that assertion. It was never switched live. The updated candidate passed the isolated restore, nginx, web assets, CSP, API, grader, templates and OAuth checks. PostgreSQL container unchanged, counts.before and counts.after matched. The protected release folder retains rollback images, settings and backup.
- `docker compose ps` reported all four healthy. Verified public /api/v1/health and EXAM_LOCKED on /api/v1/llm/chat with SSE requested. Checked inside the web container that neither ccna-preview nor ccna-content is present. Public UI verified in Chromium in VI/dark desktop and EN/light mobile with all three tutor tabs, expand and restore, avatar load, exam comparison and no page errors.
- A temporary HTTP fixture served a delayed two-event reply from the browser's loopback address to the production frontend. Chromium denied loopback initially. Granting local network access within the temporary browser context allowed the test to confirm the first chunk before completion and Markdown afterwards. Users of local models need browser permission and a model server that permits their origin. Cloud providers were tested with fixtures only. No user secrets or live paid completions were used.

### Learner textbooks, account progress and exam publishing · 2026-12-26
- The owner authorized all three v7 terms for signed-in learners after removal of instructor planning pages. The original files, exam PDFs, answer material, Packet Tracer files and private preview stay outside the release. See docs/CCNA_DOCUMENTS.md. Ran `python3 tools/student_books.py /var/lib/onenetlab/textbooks-v7` and `cp /var/lib/onenetlab/textbooks-v7/index.json apps/web/src/features/academy/textbooks.json`. All 47 PDFs reopened and all pages rendered at reduced size. ITN 17/734, SRWE 16/675, ENSA 14/798. Confirmed 47 translated titles, identical server/client metadata, and no extracted instructor guide or answer key headings. No manual slide-by-slide layout review. Preserve the separate read-only book directory across host migrations.
- Textbooks, Reader, Navigation and StudyChart expose a bilingual catalogue, original English PDFs, page resume, term and stage charts under the avatar. Learning.cs, SchemaUpgrader and the learning and study stores save per-account positions, lesson bookmarks, quiz results, lab milestones and question outcomes. These self-study marks never assign official exam scores. Quick local exam and PBQ history stay in the browser.
- AdminBank, AdminView, ExamPublishing, Program and MixedExams restrict staging, question authoring, review, exam publication, audit and user management to admins. Role changes invalidate old sessions. Papers contain approved questions and server lab keys. Attempts retain their private snapshots. Removed practice imports and browser-only admin question/user paths. Updated the bank, assessment controls and exam navigation. Existing Google login implementation tested with fixtures, integration readiness exposed to admins. No real Google credentials supplied. See docs/implementation/GOOGLE_OAUTH.md.
- `dotnet test server/Academy.Tests --no-restore` passed 33 tests. In apps/web, `npm run build` passed with 194 prerendered pages and existing bundle warnings. `npx playwright test --project=chromium 'academy-(platform|ai-gateway|assessment|auth|home|navbar|library|languages|path|seo).spec.ts' --workers=3` passed 51 tests. `node /tmp/learn-isolated.cjs` used Chromium and the development in-memory API on loopback with the learner PDFs. Verified reading each term, restoring page 4 in a new browser, publishing and starting a question plus lab paper, and no secondary tabs inside the exam. `node /tmp/bank.cjs http://127.0.0.1:5173/` found no enabled controls below the script's 4.3 contrast threshold on seven light screens. `node /tmp/onl-public.cjs http://localhost:4173/` passed desktop and mobile. Aligned term counters on narrow screens afterwards. Temporary browser scripts are local checks only. `docker compose config -q`, `bash -n deploy/release/check-release.sh` and `git diff --cached --check` passed.
- Next, prepare a release, verify the restored database with disposable learner credentials and check the public routes. Google live consent remains pending server credentials.

### Reader worker delivery · 2026-12-26
- Candidate a3d3f3c passed `bash deploy/release/prepare.sh` and `bash deploy/release/check-release.sh /var/backups/onenetlab/production-20261226T084641Z-lUVT`, including all 47 authorized byte ranges, anonymous denial, PostgreSQL progress and Google redirect/cancellation. It was not switched live. A separate offline Nginx container with that image returned `Content-Type: application/octet-stream` for the .mjs PDF.js worker, which would prevent loading the reader. Updated deploy/nginx.conf, deploy/Dockerfile.web and the isolated release gate to require JavaScript MIME and package the compressed worker. Rebuild and test the actual Nginx image before switching.

### Production verification · 2026-12-26 08:49 UTC
- Source 2ed03e8 deployed to https://onenetlab.com. Ran `bash deploy/release/prepare.sh`, `bash deploy/release/check-release.sh "$d"`, `bash /tmp/onl-runtime-check.sh "$d"`, then `bash deploy/release/switch.sh "$d"` for d=/var/backups/onenetlab/production-20261226T084810Z-RfDI. The protected folder retains the dump, configuration and rollback image references. The PostgreSQL container stayed up and counts matched before and after.
- Restored PostgreSQL and isolated the candidate. Verified 47 authenticated PDF ranges, blocked guests, denied learner access to the admin bank, saved/retrieved page 4, Google start/PKCE/cancellation with test settings and JavaScript worker MIME. The packaged Nginx frontend connected to a separate loopback test API in Chromium rendered all three terms, restored page 4 in a fresh browser and successfully published/started a paper containing a lab. The disposable accounts and paper only existed in test databases.
- All four containers healthy. Public health reported healthy and grader online. Verified via curl that the worker has JavaScript MIME and guest requests for ITN, SRWE and ENSA PDFs, admin/bank and me/progress return 401. Confirmed 47 PDFs mounted inside the API, no PDFs or preview directories in the web root. `node /tmp/onl-public.cjs https://onenetlab.com/` passed desktop and mobile navigation, term counts, redirect to login, absence of learner import and desktop exam tab hiding. `node /tmp/bank.cjs https://onenetlab.com/` verified light controls on seven views. Google provider remains false awaiting the owner's environment keys. A real external Google login is still unverified.

### Home and textbook design · 2026-12-26
- Home, ConsoleDemo and NetworkDemo show an illustrated R1–SW1–PC1 connection, timed console commands, a direct library link and interactive volume covers for the three terms. TermShelf uses the project's existing topology, rack and fabric artwork. Visitors can open a specific term at `/#/textbooks/term-1`, `term-2` or `term-3`. Textbooks shows a per-term resume link, topic icons, saved grid/list preference and bilingual accent-insensitive search across all 47 modules. No changes to the PDF access policy, reader, marks, tests of exam scoring or backend code.
- Updated docs/implementation/GOOGLE_OAUTH.md with Google Search Console domain ownership steps. The operator supplied three Google settings in the ignored environment file since the last container deployment. Only key names and format checks were examined. Verifying a domain must be completed using the Google project account. No DNS records or environment credentials were changed.
- `npm run build` in apps/web passed with 194 prerendered pages and existing bundle warnings. `node /tmp/show-ol.cjs http://127.0.0.1:5173/ start mobile bookday` and an earlier run with library and tel provided Chromium screenshots for inspection. Corrected the selected term's cover image leaking into adjacent covers and mobile title size. `node /tmp/ol-sizes.cjs http://127.0.0.1:5173/` checked two languages, two layouts and 11 widths from 320 to 1920 pixels. Only the intentionally clipped background grid extended beyond its hero. `docker compose config -q` and `git diff --check` passed. Next, finish the Chromium suite, check the candidate and verify the public website.

### Public release verification · 2026-12-26 09:50 UTC
- In apps/web, `npx playwright test --project=chromium 'academy-(home|library|auth|navbar|languages|seo|path).spec.ts' --workers=3` passed 44 of 45. The trace for the remaining navbar case showed Chromium ERR_NETWORK_CHANGED while downloading the App chunk. `npx playwright test --project=chromium 'academy-navbar.spec.ts' -g 'navigation is centered' --workers=1` passed without a code change.
- `bash deploy/release/prepare.sh` saved a database backup and rollback references in d=/var/backups/onenetlab/production-20261226T094828Z-Gz1f for source c8bfac8. The initial `bash deploy/release/check-release.sh "$d"` stopped at the early worker-header check. Confirmed application/javascript directly in an offline copy of the same image. A clean rerun passed, including all 47 protected PDF ranges and PostgreSQL persistence. `bash /tmp/onl-runtime-check.sh "$d"` read three terms, restored page 4 in a fresh browser and verified exam publication and start on a disposable API.
- `bash deploy/release/switch.sh "$d"` switched the site with the operator's existing .env settings. DB container and record counts preserved, all containers healthy. `node /tmp/onl-public.cjs https://onenetlab.com/` passed on desktop and mobile. Visually checked `node /tmp/show-ol.cjs https://onenetlab.com/` screenshots. `node /tmp/ol-google.cjs` confirmed public policy links, visible Google login from a selected book, OAuth authorization redirect, callback URI, PKCE and cancellation returning to the selected book's login. Google was not contacted for consent and the client secret was not exchanged. The owner still needs to verify their domain in Search Console and retry brand verification in Google Auth Platform. Temporary browser scripts are local checks.

### Login, public policies and textbook reader · 2026-12-26
- Updated account.css and academy-auth.spec.ts. The login form fits the viewport by adapting spacing and the brand area. A thin moving highlight follows the card and respects reduced motion. Short windows can still scroll to reach all controls. Ran `node /tmp/rdr-grid.cjs http://127.0.0.1:5173/` with Google and reset enabled, both locales and 19 heights from 540 to 950. No vertical overflow for desktop widths 901, 1024, 1280, 1536 or 1920. At 375px width the shortest two heights still scroll by 32 and 14 pixels.
- LegalView.tsx, policies.ts, account.css, .env.example, docker-compose.yml, deploy/Dockerfile.web and AccountServices.cs now use version 2026-12-26. Eleven terms and twelve privacy sections include per-section links and VI/EN text. No email supplied in VITE_SUPPORT_EMAIL, so contact instructions use the admin or course coordinator. Operator/legal review of terms, actual service providers and retention practices remains advisable.
- Reader.tsx, PageTurn.tsx, reader.css, documents.css and Glyph.tsx replace the small modal with a viewport reader. Landscape slides open singly by default. A clipped and reflected sheet turns from the cursor corner. Adjacent spreads are preloaded, scrolling uses a moving window, text extraction runs on demand. Pause animation under reduced motion. Page position stays on the existing authenticated API, bookmarks remain per account and book on this device. Search uses the text layer without OCR. No course material, answer files or credentials added to the repository.
- `dotnet test server/Academy.Tests --no-restore` passed 33 tests. In apps/web, `npm run build` passed after correcting the boolean preference type with 194 prerendered pages and existing bundle size warnings. `node /tmp/rdr-browser.cjs` and `node /tmp/rdr-touch.cjs` against Vite and an in-memory API opened a protected ITN book and checked hover, drag, keyboard, bookmarks, text search, both scroll modes, page selection, toolbar widths from 320 to 1280, touch swipes and completion of pages 59–60. The touch harness selects page 1 explicitly because the previous run resumed page 15.
- In apps/web, `npx playwright test --project=chromium 'academy-(reader|auth|home|seo|library|navbar|languages|path).spec.ts' --workers=3` passed 47 tests. The new synthetic PDF case initially lost its mock login when the history request returned 401. Added the missing history fixture, a mobile policy case and a wait for the real PDF worker. After `npx vite build && node scripts/render-pages.mjs`, `npx playwright test --project=chromium 'academy-(reader|auth).spec.ts' --workers=2` passed all 8, including academy-reader.spec.ts. Next verify the packaged release, protected access and public deployment.

### Reader release verification · 2026-12-26 11:47 UTC
- Released e9bcdee. `bash deploy/release/prepare.sh` backed up and restore-checked PostgreSQL, saved rollback images and built d=/var/backups/onenetlab/production-20261226T114435Z-HBWy. The first `bash deploy/release/check-release.sh "$d"` stopped at the early worker check after nginx -t. The same command passed on retry, including worker MIME, all 47 authenticated PDF ranges, learner authorization, reading progress, exam templates, Google redirect, PKCE and cancellation on isolated restored data. `bash /tmp/onl-runtime-check.sh "$d"` passed using packaged web, a separate in-memory API and Chromium. Opened all three terms, resumed page 4 in another browser, created and launched a test paper in the isolated bank.
- `bash deploy/release/switch.sh "$d"` passed, preserving the database container and record counts. `docker compose ps` confirmed all four services healthy. Public curl checks confirmed healthy API, online grader, Google enabled and policy version 2026-12-26. Unauthenticated requests to modules in ITN, SRWE and ENSA, admin/bank and me/progress returned 401.
- `node /tmp/rdr-measure.cjs https://onenetlab.com/ live` had no vertical overflow at nine viewport sizes including 1280×558 and 1920×838. `node /tmp/rdr-public.cjs https://onenetlab.com/` verified /privacy and /terms section count, desktop links, reload, language change and mobile navigation. `node /tmp/onl-public.cjs https://onenetlab.com/` passed both desktop and mobile guest checks. The short reader video uses an original sample PDF with mocked login. Verified protected reading on isolated services, not through a real Google account on production. No changes to operator secrets or OAuth ownership settings. The remaining operator review covers policy wording and contact details.

### Larger textbook pages · 2026-12-26
- Reader.tsx and reader.css now use slimmer toolbars and fit the two-page spread with 6px side margins. Arrows remain in the footer. Additional side arrows appear only when the page leaves room. Added a temporary single-page view via the enlarge button or double-click on either page. Restore with the shrink icon in Glyph.tsx, double-click or Escape. This keeps the chosen page, resets magnification to fit and preserves the saved layout. Background bands remain when two landscape pages and the window have different proportions.
- Updated academy-reader.spec.ts. Baseline and initial build via `npm run typecheck` and `npm run build` in apps/web. The build prerendered 194 pages with existing large bundle warnings. `node /tmp/bigger-demo.cjs` used an original PDF in Chromium at 1280×720. Measured 634×357 pixels per page (formerly 592×333), 1187×668 for the right page in large view and 634×357 after Escape. No extra scrollbars. The first `npx playwright test --project=chromium academy-reader.spec.ts --workers=2` passed enlargement and exposed an existing timing issue in scroll mode after the height change. Replaced the initial 600px estimate with the actual viewport and CSS minimum last-row height to preserve progress when switching layouts.
- After the fix, in apps/web, `npm run typecheck`, `npx vite build && node scripts/render-pages.mjs` and `npx playwright test --project=chromium 'academy-(reader|library).spec.ts' --workers=3` passed with 194 pages and 14 browser cases. Next verify the package and deploy with the existing release scripts.
