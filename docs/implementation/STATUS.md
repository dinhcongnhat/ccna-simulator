# Implementation Status — Network Academy

**Pinned Upstream:** `f1bb32b50aff55925af42689b8ef7e0f84316c1b` (`Onesayi/ccna-simulator`, MIT)
**Branch:** `feature/network-academy`

## Phase Tracker

| Phase | Status | Summary | Evidence |
|---|---|---|---|
| Phase 0 — Upstream Audit & Baseline | **DONE** | Cloned upstream, preserved MIT license/README, verified 84 labs / 208 questions / 31 PBQs, ran baseline typecheck, unit tests (1,150/1,150), coverage (97.76% lines), build, and E2E (29/29). Documented gaps in `UPSTREAM_BASELINE.md` and `CAPABILITY_MATRIX.md`. | `npm run typecheck`, `npm test` (1150/1150), `npm run build`, `npm run test:e2e` (29/29) |
| Phase 1 — Shared Runtime, Adapter, 2D ↔ 3D ↔ CLI Vertical Slice | **IN PROGRESS** | Next: minimal engine patches (delivery liveness + power gating + factory portCount), workspace packages (`contracts`, `device-catalog`, `lab-domain`, `engine-adapter`, `lab-runtime`), Web Worker RPC, IndexedDB autosave, Rack 3D (R3F/Drei) + Rack 2D Elevation fallback, unified Lab Studio UI. | Pending |
| Phase 2 — Rack Generator, Patch Panels, Power/Console, Physical Grading | **PENDING** | Seeded room/rack generator, auto-placement, passive patch graph resolver, power/PDU & console cable integration, cable tracing, physical grading checks, negative tests. | Pending |
| Phase 3 — Learning Platform, Question Bank, Exam Center, ASP.NET Core API + Postgres | **PENDING** | ASP.NET Core 8 Web API + EF Core + PostgreSQL 16, Auth/RBAC, Courses/Lessons CMS, Question Bank + CSV/JSON/DOCX-staged import, server-authoritative Exam attempts/timers, Dashboard & full VI/EN UI. | Pending |
| Phase 4 — Lab Authoring, Authoritative Server Grader, Admin/Audit | **PENDING** | Isolated Node.js grader (`apps/grader`) with typed DSL checks, Lab Authoring Studio (publish gates), Admin moderation/audit/analytics, optional redacted AI Tutor provider interface. | Pending |
| Phase 5 — Performance, Security, Accessibility, Benchmarks & Final Hardening | **PENDING** | Browser UI audit (375px & 1280px), keyboard/a11y verification, WebGL context-loss & fallback tests, load/performance benchmarks (`BENCHMARK.md`), Docker/deployment & `.env.example`, full regression pass. | Pending |

## Active Decisions & Next Actions

- Installing React 19 compatible 3D & validation packages: `three`, `@types/three`, `@react-three/fiber@^9`, `@react-three/drei@^10`, `zod`, `dexie`.
- Applying minimal surgical patches to `@ccna-sim/engine` (`Topology.deliver` link-liveness check, `Device.powered` gating, `createDevice` `portCount` support) with unit tests verifying >=95% coverage.
- Building packages `@ccna-sim/contracts`, `@ccna-sim/device-catalog`, `@ccna-sim/lab-domain`, `@ccna-sim/engine-adapter`, `@ccna-sim/lab-runtime` with comprehensive Vitest suites covering A01–A20 scenarios.
