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
