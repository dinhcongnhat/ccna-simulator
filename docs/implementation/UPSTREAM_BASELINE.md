# Upstream Baseline Audit

- **Upstream Repository:** `https://github.com/Onesayi/ccna-simulator.git`
- **Pinned Commit Hash:** `f1bb32b50aff55925af42689b8ef7e0f84316c1b`
- **Working Branch:** `feature/network-academy`
- **License:** MIT License (`Copyright (c) 2026 Alistair`), preserved intact at root `LICENSE` and `UPSTREAM_README.md`.
- **Audit Date:** 2026-12-20
- **Environment:** Ubuntu 24.04 LTS (amd64), Node.js `v22.24.0`, npm `10.9.9`, Git `2.43+`, 12 GiB RAM.

## Verified Workspace Manifests & Versions

- Root workspace (`ccna-sim`): workspaces `packages/*`, `apps/*`, `typescript ^5.9.3`, `engines.node >= 20`.
- `@ccna-sim/engine`: pure TypeScript (`noEmit` build, `type: module`), `yaml ^2.9.1`, `vitest ^5.0.3`, `@vitest/coverage-v8 ^5.0.3`.
- `@ccna-sim/web`: `react ^19.3.0`, `react-dom ^19.3.0`, `vite ^8.3.2`, `@xyflow/react ^12.12.0`, `@xterm/xterm ^6.0.0`, `@xterm/addon-fit ^0.11.0`, `zustand ^5.0.15`, `@playwright/test 1.56`.
  - **React compatibility check:** React 19.3.0 pairs with `@react-three/fiber` v9 (`9.8.2`, peer `>=19 <19.4`) and `@react-three/drei` v10 (`10.7.9`).

## Verified Content Inventory (Source of Truth)

| Catalog | Count (Verified in Code) | Location |
|---|---|---|
| Labs | **84** (README noted 64/71) | `packages/engine/src/labs/catalog/*.ts` |
| Practice Exam Questions | **208** | `packages/engine/src/exam/bank/*.ts` |
| Performance-Based Questions (PBQs) | **31** | `packages/engine/src/pbq/bank/*.ts` |
| Engine Unit/Integration Test Files | **40** (`1,150` tests) | `packages/engine/test/*.test.ts` |
| Playwright E2E Test Specs | **4** (`29` tests, excluding screenshot spec) | `apps/web/e2e/*.spec.ts` |

## Baseline Execution Evidence

| Check | Exact Command | Result | Details |
|---|---|---|---|
| Install | `npm ci` | PASS | 86 packages installed in 4s |
| Typecheck | `npm run typecheck` | PASS | `@ccna-sim/engine` and `@ccna-sim/web` zero TS errors |
| Unit Tests | `npm test` | PASS | 40/40 test files, 1,150/1,150 tests passed (18.02s) |
| Coverage | `npx vitest run --coverage --testTimeout=15000` (in `packages/engine`) | PASS | Statements 94.69%, Branches 87.47%, Functions 95.23%, Lines 97.76% (Note: default `npm run coverage` timed out `test/capture.test.ts` at 5000ms under V8 coverage instrumentation because iterating all 84 labs took ~5.1s; passes cleanly with 15s timeout) |
| Production Build | `npm run build` | PASS | Built `apps/web/dist` in 649ms (`index.js` 1,954.89 kB / 570.27 kB gzip) |
| E2E Tests | `npm run test:e2e` | PASS | 29/29 Chromium Playwright tests passed (31.4s) |

## Engine API & Architecture Audit Findings

1. **Device Factories & Default Ports:**
   - `Router(hostname, portCount = 3)` -> `GigabitEthernet0/0..2` (`adminUp: false`), supports subinterfaces (`Gi0/0.10`) and `LoopbackN`.
   - `Switch(hostname, portCount = 8)` -> `GigabitEthernet0/1..8` (`adminUp: true`, 1-indexed) + `Vlan1` SVI, supports `VlanN` and `Port-channelN`. Constructor already accepts `portCount` parameter (must verify 24-port profile with tests before exposing).
   - `Pc(hostname, { wireless?, nicName? })` -> `Ethernet0` (or `Wireless0` radio when `wireless: true`).
   - `Server(hostname)` extends `Pc` -> `Ethernet0` + AAA/DNS/TFTP/FTP/SCP/SFTP/SNMP/Ansible.
   - `WirelessController(hostname)` -> `GigabitEthernet1` + `management` subinterface.
   - `LightweightAp(hostname)` extends `Pc` -> `GigabitEthernet0` + `Dot11Radio0/1`.
2. **Topology & Delivery Audit Gap Found:**
   - `Topology.connect(a, b, cable?)` enforces physical ports, unoccupied endpoints, and non-self device; `disconnect(link)` clears `link.a.link` and `link.b.link`.
   - **Audit gap identified:** `Topology.deliver(...)` schedules delivery at `t + LINK_DELAY_MS` (`1ms`) without verifying whether the wired link is still connected or operational at delivery time. If a cable is unplugged while a frame is in flight, the scheduled callback still delivers the frame. **Action:** Add link-liveness check in `Topology.deliver` with regression test in Phase 1.
3. **Power State Gap Found:**
   - Upstream `Device` has no `powered` concept distinct from interface `adminUp` (`shutdown`). **Action:** Add non-breaking `powered = true` gating on `Device` + `Topology` with regression tests in Phase 1/2.
4. **Reload & Persistence:**
   - Contrary to older notes, commit `f1bb32b` already includes `reload`, `reload in/at/cancel`, ROMMON, `startup-config`, `archive`, and `configure replace` (84 round-trip tests passing in `reload-roundtrip.test.ts`).
5. **Web App Architecture:**
   - Hash routing (`#/`, `#/labs`, `#/labs/:id`, `#/exam`, `#/pbq`), Zustand stores (`network.ts`, `study.ts`, `exam.ts`, `pbq.ts`), React Flow 2D canvas, xterm.js terminal (`WeakMap<Shell, ConsoleSession>`).
   - Currently runs engine synchronously on the main thread with no physical rack model, no 3D view, no IndexedDB autosave, and English-only UI.

## CNETLAB services · 2026-12-21

Local HEAD `3976abe2c47af5d32dd4b3abbb2a64ab86abdba6`, origin unchanged. Started with 91 modified/untracked entries from `git status --short`, including DeviceConfigView and API endpoints. Preserved the working tree. Inspected workspace scripts, engine barrel, TCP/PC/server/CLI, capture, DNS, existing unit and Playwright cases. Node 22.24.0, npm 10.9.9, .NET 8.0.134. Checked-in lockfile unchanged at start. `npm ci --offline --no-audit` passed. `dotnet test server/Academy.Tests --no-restore` passed 19/19.
Baseline `npm run typecheck`, `npm test`, `npm run build` passed. In apps/web, `npx playwright test --project=chromium --project=upstream-en --workers=3` passed 41/43. Both Data Center flows hit the 30s deadline (grade after reload, camera dialog close).

### Office hardware and rack follow-up, 2026-12-21

Local HEAD 3976abe2c47af5d32dd4b3abbb2a64ab86abdba6 had 148 changed/untracked entries before this pass. Retained the workspace lockfile and prior work. Reviewed the engine exports, Pc TCP dispatcher, CAPWAP, CME, physical contracts and both lab views. Baseline `npm test -w @ccna-sim/engine -- cme.test sfp.test wireless.test cables.test shares.test` passed 23/23. The printer previously opened TCP listeners and updated counters in React without transporting jobs.

### Print, HTML and guided cabling, 2026-12-21

HEAD 3976abe2c47af5d32dd4b3abbb2a64ab86abdba6. Started with 156 changed/untracked entries and existing workspace dependencies. Preserved prior changes and lockfile. Reviewed the shared Preview, OfficeService, Studio validation and account components. Baseline `npm test -w @ccna-sim/engine -- office.test desktop.test` passed 7/7.

### Enterprise campus lab, 2026-12-21

Started with 157 entries from `git status --short` at HEAD 3976abe2c47af5d32dd4b3abbb2a64ab86abdba6. Retained the checked-in dependency setup and earlier changes. Reviewed LabRun, the My Lab serializer, multilayer switch/SVI handling, DHCP server and relay paths, the DNS and office starters, and grading checks. Baseline `npm test -w @ccna-sim/engine -- office.test desktop.test` passed 9/9.

## CNETLAB V3 · 2026-12-23
Local HEAD 577903844e030e02dfebf3fa855876b0687d6a5f, feature/realism-v2. Only MANUALTESTREPORT.MD untracked before work. Node 22.24.0, npm 10.9.9, .NET 8.0.134. React/Vite + Zustand, LabRun, LabPbq and DeviceTerminal, ASP.NET attempts and Node grader inspected. Read MASTER_PROMPT and academy 01–07. Existing MIT notices preserved.
- On a clean git archive of HEAD, npm ci --prefer-offline --no-audit --no-fund succeeded using package-lock.json.
- npm test -w @ccna-sim/engine -- test/exam.test.ts test/pbq.test.ts test/labs.test.ts test/topology.test.ts test/full-system-lab.test.ts passed 700.
- npm test -w @ccna-sim/web -- test/console-session.test.ts test/lab-file.test.ts test/sandbox-cabling.test.ts passed 8.
- dotnet test server/Academy.Tests --no-restore --filter 'FullyQualifiedName~AcademyApiTests' --verbosity quiet passed 5 with stub grader.
- Full clean archive baseline at 5779038 passed `npm run typecheck` (9 workspaces), `npm test` (3,428), `npm run build`, and `npm run test:e2e` (102 Chromium cases across both locale projects). Validation ran outside the working tree with the original lockfile.

## Public homepage · 2026-12-23
Started at 577903844e030e02dfebf3fa855876b0687d6a5f with 55 working tree entries including V3 and MANUALTESTREPORT.MD. Using the same V3 lockfile and workspace as above. Reviewed the web entry point, locale, auth, existing hash links, lab and exam content, simulator exports and Chromium specs. Before homepage changes, `npm test -w @ccna-sim/web -- test/path.test.ts` passed 72/72.

## OneNetLab branding and homepage slideshow · 2026-12-23
HEAD 577903844e030e02dfebf3fa855876b0687d6a5f. Preserved the 70 entries already present in the V3 and homepage working tree. Reviewed the shared logo, app routes, home assets, authentication, email and exam defaults, example lab files, storage keys and simulator labels. On the same lockfile, `npm test -w @ccna-sim/web -- test/path.test.ts` passed 72/72 before changes.

## OneNetLab sign-in art and homepage lettering · 2026-12-23
Started at 577903844e030e02dfebf3fa855876b0687d6a5f on feature/realism-v2 with 122 working-tree entries including the previous home, sign-in, brand, OAuth and lab work. Kept the installed lockfile environment. From apps/web, `npx playwright test --workers=2 --project=chromium e2e/academy-home.spec.ts e2e/academy-auth.spec.ts` passed 10/10 against the existing build before editing.

## OneNetLab shared lettering and Data Center slides · 2026-12-23
Started at 577903844e030e02dfebf3fa855876b0687d6a5f on feature/realism-v2 with 124 working-tree entries, including the login artwork, V3 and the custom hero lettering. Reused the lockfile environment. From apps/web, `npx playwright test --workers=2 --project=chromium e2e/academy-home.spec.ts e2e/academy-auth.spec.ts` passed 11/11 against the existing build before editing.

## onenetlab.com and dynamic DNS · 2026-12-23
HEAD 577903844e030e02dfebf3fa855876b0687d6a5f, feature/realism-v2, 124 existing working-tree entries. No dependency changes planned. `docker compose config -q` passed. The four production containers were running. Verified both public IPv4 providers and the existing Cloudflare A record agree. DNS only, automatic TTL. The existing public edge routes the former hostname via netlab-edge-tunnel to the web container. Before this change curl returned empty HTTP and TLS unrecognized_name on the new hostname. The other hostname's updater already has its own systemd timer.

## OneNetLab production and OAuth preparation · 2026-12-23
User authorized production on onenetlab.com. HEAD 577903844e030e02dfebf3fa855876b0687d6a5f, 127 existing working tree entries. Live baseline was a CNETLAB shell with a healthy production API, PostgreSQL 16, grader and no unexpired exams in progress. `docker compose config -q` passed. Kept rollback tags and a private environment backup. Dumped and restored all 19 table data entries into a transient network-isolated PostgreSQL container. Built separately tagged web, grader and API images with the current lockfile. Verified DB counts, health, both mixed templates and Google start/cancellation against the restored copy with dummy OAuth settings. No live OAuth credentials supplied.

## OneNetLab navigation, lab usability and language parity · 2026-12-23
HEAD 577903844e030e02dfebf3fa855876b0687d6a5f, 129 working-tree entries before UI changes. Existing package-lock.json installation, no dependency changes. Read the academy integration contract and reviewed engine exports, app routes and tests. In apps/web, npm test -- test/path.test.ts passed 72/72. Home used its own header, app routes used two alternate headers and default light surfaces. The 70 translated path briefings pointed to card summaries. The 87 engine lab sheets did not use the Vietnamese catalog metadata.

## CCNA Documents · 2026-12-25
Clean a3a1ba9689c3d292eba45733862d06a5a5d6ddb2, Node 22.24.0, existing npm lockfile and workspace install. Before edits `npm run typecheck` passed across workspaces. Reviewed MASTER_PROMPT, academy-01…07, engine src/index.ts, App routes, academy-library and language specs. No changes to engine, CLI or assessment grading. Existing bank opens pdf-246 directly.

## Inline assessment labs · 2026-12-25
Same HEAD and lockfile with the local CCNA Documents changes retained. Inspected engine exam/console.ts, labs/checks.ts, mixed grader tests and local exam session, navigation and browser tests. Existing web build and 14 library/language browser tests passed before this slice.

## Navigation · 2026-12-25
HEAD a3a1ba9689c3d292eba45733862d06a5a5d6ddb2. Retained local library and assessment work with its passing build and tests. Inspected SiteHeader, Navigation, UserMenu, the shared locale store, boot script, Data Center toolbar and the existing header, path and language specs. The original header used fixed dark colors and an auto right margin for the links. cnetlab-gui-login explicitly expected a dark header after light mode was selected.

## Tutor and homepage · 2026-12-25
HEAD a3a1ba9689c3d292eba45733862d06a5a5d6ddb2. Retained the library, CLI assessments and navigation changes and the previous navigation build and browser baseline. Reviewed AiTutorDrawer, aiGateway store, provider adapters, API service, home slider, release scripts and Playwright suites. Both HTTP paths previously read the full JSON response. The four Compose services were healthy before preparation.

## Question bank and exam publishing · 2026-12-25
HEAD a013f6612f185964909ce64b3d4a7b0a203a3499, clean tree. Existing workspace install with committed npm lockfile, no dependency changes. Prior MASTER_PROMPT, academy docs and engine review retained. `npm run typecheck -w @ccna-sim/web` passed. Reviewed QuestionBankView, AdminView, API roles, SchemaUpgrader, MixedExams, browser and Academy.Tests fixtures. Dark already defaults on, the practice importer and browser-only admin writes bypassed publication, and staff roles could modify server questions.

## Homepage and textbook shelf · 2026-12-26
HEAD 03786a061d530cf34c4121995e853d3f46a37a94, clean tree. Retained project docs and engine review from the textbook release. Inspected Home, HeroSlider, ConsoleDemo, Textbooks, Reader, document titles, hash routes, mobile styles, production prerender and browser specs. In apps/web, `npm run typecheck` passed with the checked-in dependency versions. Existing public home lacks direct term links. The API container predates the locally configured Google values. Four containers healthy.

## Login, policies and PDF reading · 2026-12-26
Clean HEAD 553bbf8 with the existing workspace lockfile and prior academy documentation review. Inspected LoginView, LegalView, account.css, Reader, Documents, Textbooks, the PDF delivery and learning stores, tests and deployed services. All 47 student PDFs use landscape 16:9 pages. In apps/web, `npm run typecheck` passed. No public support email configured at baseline.

## Larger textbook pages · 2026-12-26
Clean HEAD 0701d25, existing lockfile and same academy documentation/engine baseline as the reader release. Reviewed MASTER_PROMPT, academy learning and UI scope, Reader.tsx, PageTurn.tsx, reader.css, Glyph and the Playwright fixture. In apps/web, `npm run typecheck` passed. At 1280 × 720 the two-page sample allocates 592 px per page with a 96 px shared horizontal reserve and 32 px vertical reserve.

## Scrollbars · 2026-12-26
Clean HEAD 40f9658, same checked-in lockfile, documentation and engine baseline as the textbook reader release. Reviewed the global style imports, legal navigation and its active-section tracking, reader themes, simulator and AI scroll styles, xterm theme API and existing Playwright checks. In apps/web, `npm run typecheck` passed. The policy index and several panels use browser-specific thin controls alongside an unstyled window scrollbar.

## Legal header theme · 2026-12-26
Clean HEAD 78f092a. Same lockfile, documentation and engine baseline as the scrollbar release. Reviewed LegalView, BrandLogo, theme boot script, common header and legal styles. The policy header and both controls override theme variables with fixed dark colors. In apps/web, `npm run typecheck` passed.

## Nori thinking animation · 2026-12-27
HEAD `a646cf7`, upstream/main `f1bb32b`, unchanged lockfile. Reviewed the workspace scripts, engine exports, tutor drawer, gateway store, SVG and streaming test. The header, history and pending reply all use the static image. From the root, `npm test -w @ccna-sim/ai-gateway` passed 10/10. Before edits, `npm run typecheck -w @ccna-sim/web` failed in LinkConditionsForm.tsx, rack/messages.ts and lab-domain/src/stands.ts amid existing simulator changes. In apps/web, `npx playwright test --project=chromium academy-ai-gateway.spec.ts -g 'Nori'` passed 1/1 against the existing preview build.

## Nori expressions and silhouette · 2026-12-27
Same HEAD, upstream and lockfile as the thinking animation. Inspected the edited SVG, chat state transitions, active and archived avatars and streaming test. The original silhouette ends at a straight cut 15 viewBox units below the head. The SVG canvas is already transparent, while the earlier GIF preview had an opaque background. Before this pass, `npm test -w @ccna-sim/ai-gateway` passed 10/10.

## Home and search coverage · 2026-12-27
HEAD `a646cf7`, upstream/main `f1bb32b`, existing Nori edits and unrelated simulator work in progress. Reviewed routing, Home, the demo, SEO pages and generator, catalog, learning path, engine commands, textbooks and browser tests. The deployed build recipe enumerates the 87 engine labs but omits the 70 path labs and textbook library. Before these edits, `cd apps/web && npm run typecheck` failed with existing rack stackLine errors in RoomBar, StudioInspector, StudioLogical2DCanvas and messages.

## Nori network mascot · 2026-12-27
Same HEAD `a646cf7` and lockfile as the Home pass. Reviewed NoriAvatar, header, pending turn, history, Home interaction, the public SVG and the reduced-motion and streaming checks. The existing poses use the same waving robot. Before this pass, `npm test -w @ccna-sim/ai-gateway` passed 10/10.

## GA4 collection · 2026-12-28

Clean feature/production-v3 at 1cd726cb87fd481beefbbf733b2228855fc1bd22. The release checkout dc21816 has the same deploy/security-headers.conf. Reviewed the workspace scripts, engine exports and admin tests. With the existing lockfile and Playwright 1.56.1, `node_modules/.bin/vitest run apps/web/test/admin.test.ts` passed 9/9 and `docker compose config -q` passed. In Chromium the live Google tag loaded after consent, but connect-src blocked https://analytics.google.com/g/collect. Intercepting the outbound hits and adding just this path to the document policy allowed both page views.

## Admin and learning analytics · 2026-12-28

Clean main and origin/main a367e2090d8d1e610266c08d7bd29d16e396c39d, upstream/main f1bb32b50aff55925af42689b8ef7e0f84316c1b (local refs). Reviewed AGENTS, MASTER_PROMPT, academy-01 through 07, examples, npm workspace scripts, engine index (topology, CLI session, labs, progress and capture), admin tests, SiteHeader, DashboardView, StudyChart and API. The users list only identifies linked accounts. The API already writes AUTH_LOGIN_GOOGLE and AUTH_LOGIN against stable user IDs.
Node 24.22.3, npm 11.6.2. Compared installed package versions to package-lock.json (zero mismatches). On a git archive of HEAD, npm ci --no-audit --no-fund --fetch-retries=1 passed (166 packages). Before changes, node_modules/.bin/vitest run apps/web/test/admin.test.ts passed 9/9 and dotnet test server/Academy.Tests passed 61/61 (.NET SDK 8.0.428). The existing preview failed to launch Chromium without LD_LIBRARY_PATH=$HOME/.local/share/onenetlab-chromium/usr/lib/x86_64-linux-gnu. Recheck against a clean build below.

npm run typecheck passed all nine packages. npm run build on the clean archive passed (336 pages, existing chunk-size and boot.js warnings). npm test started before UI changes and finished during development, 4199 passed, 3 skipped. For an isolated browser baseline, cd apps/web && npx playwright test --project=chromium academy-admin.spec.ts --workers=2 against the pre-existing preview failed 5/5 with missing libatk, then 5/5 without fonts. With both LD_LIBRARY_PATH as above and FONTCONFIG_FILE=$HOME/.local/share/onenetlab-chromium/fonts.conf it passed 5/5 before editing UI source.

## Public site follow-up · 2026-12-28

Same main a367e209 and upstream/main f1bb32b5, checked-in lockfile and clean install baseline above. Preserving 34 outstanding admin, learner, API and setup changes. Reviewed Home, course, catalog, textbook and exam views at 1440 and 390 px, both ReactFlow consumers, SEO generator, client routing and tests. Before changes, cd apps/web && npx playwright test --project=chromium academy-home.spec.ts -g 'public home|reduced motion' --workers=2 passed 3/3 against the existing build with VITE_API_PROXY_TARGET=http://127.0.0.1:49867 (offline). Mobile catalog filter clipped, textbook metadata reported 52 vs 56 chapters, and route changes left the original JSON-LD in the DOM.

### Cable rendering follow-up · 2026-12-28

Same lockfile, HEAD and upstream as above. A screenshot from the original public site review reproduced the user's missing branches (a plug at the SVG origin). The original Strand emits empty paths and unpositioned plugs until an effect writes their attributes. Reviewed PathCable, path-cable.css, LearningPath and academy-path browser tests. Current intermediate build after moving the effect earlier passed cd apps/web && npm run build. npx playwright test --project=chromium academy-{home,navbar,library,platform,admin,auth,seo,path,datacenter}.spec.ts --workers=3 --timeout=90000 passed 66/67. The new SEO test used a rendered-text matcher on a nonvisual JSON script. A settled image shows the wires but first-render coverage is still needed.

## Profile-only progress and requested production refresh · 2026-12-28

Same HEAD a367e209 and upstream/main f1bb32b5 as the preceding work, 59 local pending paths, unchanged package-lock.json and npm ci baseline. Reviewed the academy contract and documentation, workspace scripts, engine exports, profile, dashboard, study stores, browser tests, release and backup scripts, AcademyDbContext, SeedData and AdminEndpoints. node_modules/.bin/vitest run apps/web/test/studyMetrics.test.ts apps/web/test/admin.test.ts passed 11/11. docker compose config -q passed. The loopback health endpoint returned healthy with the grader online. docker ps failed with permission denied, sudo -n docker compose ps required interactive authentication. The highest existing role is admin. User deletion also removes owned learning and lab data, credentials and AI quota. Preserve shared content, historical audit events and the retained account. No automatic purge on startup.

## Fluid layouts and new thumbnail artwork · 2026-12-28

HEAD a367e2090d8d1e610266c08d7bd29d16e396c39d and upstream/main f1bb32b50aff55925af42689b8ef7e0f84316c1b. 66 paths pending from the earlier phases. Same checked-in package-lock.json and npm ci setup. Rechecked MASTER_PROMPT.md, docs/academy-*.md, workspace scripts, engine exports and academy browser tests. node_modules/.bin/vitest run apps/web/test/studyMetrics.test.ts apps/web/test/admin.test.ts passed 22/22 before changes. At a 1920px viewport the page and home widths stop growing at 1240px while at 1366px they use 86%. Dashboard cards reuse the hero images from other tabs. sudo -n true still requires local authentication. No deployment in this baseline.

## Default traffic measurement without a prompt · 2026-12-28

HEAD a367e209 and upstream/main f1bb32b5, 76 pending paths including the fluid layout. Rechecked MASTER_PROMPT.md, docs/academy-*.md, workspace scripts, engine exports, analytics service, privacy text, site store, React entry and tests. Unchanged package-lock.json and npm ci setup. node_modules/.bin/vitest run apps/web/test/studyMetrics.test.ts apps/web/test/admin.test.ts passed 33/33 before editing. The loopback site has a configured GA4 ID. The first-party /visits counter already runs independently. Consent.tsx prompted when no preference was saved, and the Google tag required an explicit yes. git diff --check passed.

## Automatic home banner without playback controls · 2026-12-28

HEAD a367e209, upstream/main f1bb32b5. 82 pending paths from prior phases. Rechecked MASTER_PROMPT.md, docs/academy-*.md, scripts, engine exports, HeroSlider, ConsoleDemo, home.css and browser tests. Same lockfile and npm ci setup. Root node_modules/.bin/vitest run apps/web/test/studyMetrics.test.ts apps/web/test/admin.test.ts also discovers duplicate suites in local release snapshots. The scoped baseline cd apps/web && ../../node_modules/.bin/vitest run test/studyMetrics.test.ts test/admin.test.ts passed 11/11. git diff --check passed. The production entry bundle is index-CC-CLB_o.js. sudo -n true still requires local authentication.

## Practice setup, approved CCNA Exam Question and remaining motion controls · 2026-12-28

Same HEAD, upstream and package-lock as above. Reviewed docs/CCNA_DOCUMENTS.md, tools/ccna_documents.py, existing preview, exam endpoints, auth, assessment and UI tests. 7 parts numbered 5 through 11 exist in the local preview with 504 unique part/question pairs, 452 extracted answer keys, 52 self-review questions and 1210 referenced PNG files, none missing. The production build excludes this folder and did not supply an authenticated alternative. User confirmed rights and approval for all seven parts including figures and solutions for signed-in learners, excluding confidential exam material. Earlier 17/17 browser tests and 11/11 scoped baseline as above.

## Full release retest after a textbook HTTP 429 · 2026-12-28

Workspace HEAD a367e2090d8d1e610266c08d7bd29d16e396c39d, upstream/main f1bb32b50aff55925af42689b8ef7e0f84316c1b, 104 pending paths from previous work. Reviewed existing MASTER_PROMPT.md, docs/academy-*.md, workspace scripts, packages/engine/src/index.ts, deploy/release scripts, API rate limits and test evidence. Same checked-in package-lock.json installation. cd apps/web && ../../node_modules/.bin/vitest run test/studyMetrics.test.ts test/admin.test.ts passed 11/11. git diff --check passed. The clean standalone release 53438e39e860dfa02710b554a5c73e209cf6f025 has the identical release check. The operator's log shows the 121st authenticated request failed with 429 at ONL-3-20-en.pdf after 7 practice requests, 2 authorization checks and 111 successful PDF range reads. The API allows 120 per learner per minute. The site still serves index-CC-CLB_o.js. sudo -n true requires interactive authentication and docker compose ps --services returned permission denied.

## WAF proxy 502 during release validation · 2026-12-28

Rechecked MASTER_PROMPT.md, docs/academy-*.md, workspace scripts, engine exports, release scripts and Nginx settings. Workspace HEAD a367e2090d8d1e610266c08d7bd29d16e396c39d, upstream/main f1bb32b50aff55925af42689b8ef7e0f84316c1b, 106 pending paths. Same checked-in package-lock and installed packages. cd apps/web && ../../node_modules/.bin/vitest run test/studyMetrics.test.ts test/admin.test.ts passed 11/11. git diff --check passed. The operator's 7cd41e2d release got through the learner checks. Line 102 of the Node block in check-waf.sh requires HTTP 200 on all 90 requests from an unnamed visitor to the isolated Node stand-in. Nine 502 responses stopped the release. The earlier startup check recovered. The prior live bundle is index-CC-CLB_o.js. sudo -n true requires terminal authentication and docker compose ps --services cannot access the daemon.
