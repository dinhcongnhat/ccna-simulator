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
