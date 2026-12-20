# Performance & Scalability Benchmark Report

> **Measured Evidence Only** — every figure below was measured on the actual built codebase in this environment (not estimates or targets).

## Test Environment

- **OS:** Ubuntu 24.04 LTS (`amd64`)
- **RAM:** 12 GiB total (~10 GiB available)
- **Node.js / npm:** `v22.24.0` / `10.9.9`
- **Backend Runtime:** `.NET 8.0.134` (ASP.NET Core 8 Web API) + `PostgreSQL 16.16`
- **Browser Engine:** Playwright Chromium `1.56` (headless)
- **Pinned Engine Commit:** `f1bb32b50aff55925af42689b8ef7e0f84316c1b`

## 1. Frontend Build & Code Splitting (`vite build`)

| Asset Chunk | Raw Size | Gzip Size | Loading Strategy |
|---|---:|---:|---|
| `dist/index.html` | 1.10 kB | 0.62 kB | Initial |
| `dist/assets/index-*.css` | 78.76 kB | 15.15 kB | Initial |
| `dist/assets/index-*.js` | 2,371.07 kB | 692.41 kB | Initial (2D + Engine + React + xterm + React Flow + Dexie + Zod) |
| `dist/assets/Rack3DCanvas-*.js` | 951.25 kB | 252.62 kB | **Lazy-loaded on demand** (`React.lazy` only when Rack 3D opens) |
| `dist/assets/lab.worker-*.js` | 1,264.71 kB | — | **Lazy Web Worker** (loaded only when worker execution invoked) |
| `apps/grader/dist/server.mjs` | 1,945.78 kB | 497.02 kB | Standalone Node 22 ESM authoritative grader bundle (build time: 260 ms) |

## 2. Simulation Runtime & Physical Graph Benchmarks

Measured directly on `@ccna-sim/lab-runtime` (`LabSessionRuntime` + `@ccna-sim/engine-adapter` + `@ccna-sim/lab-domain` + `@ccna-sim/engine`):

| Scenario | Racks | Devices | Cables / Active Links | Total Setup Time | Cable Connect `p50` | Cable Connect `p95` | Projection Build | Node Heap Used |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Baseline (`baseline-12dev`) | 2 × 42U | 16 (4× 24p SW + 12 PCs) | 12 / 12 | `72.1 ms` | `2.28 ms` | `5.79 ms` | `0.90 ms` | `30.5 MB` |
| Stretch (`stretch-50dev`) | 5 × 42U | 50 (10× 24p SW + 40 PCs) | 40 / 40 | `339.4 ms` | `3.95 ms` | `9.35 ms` | `1.92 ms` | `61.2 MB` |

- **UI Direct Interaction Latency:** Well below the 150 ms p95 target (`p95 = 5.79 ms` baseline, `9.35 ms` stretch).
- **3D Render Budget Controls Implemented:** `frameloop="demand"` (zero idle GPU ticks while static), `shadows={false}`, DPR capped at `[1, 1.75]` (`1` in Low Quality mode), GPU `TubeGeometry` disposal on unmount, `webglcontextlost` recovery to interactive Rack 2D without losing lab state.
- **Limitation / Honest Note:** Hardware FPS telemetry on physical 8 GB integrated-GPU laptops was not measured in this headless Linux VM; `Rack3DCanvas` uses demand-mode rendering and Low Quality / Hide Cables / Rack 2D fallback controls to preserve responsiveness on low-power GPUs.

## 3. Platform Backend & Authoritative Grader Benchmarks (Live PostgreSQL 16)

| Endpoint / Pipeline | Sample Size | Measured Latency | Notes |
|---|---:|---:|---|
| `GET /api/v1/questions?page=1&pageSize=25` (ASP.NET Core 8 + PostgreSQL 16) | 30 requests | `p50 = 5.3 ms`, `p95 = 12.3 ms` | Paginated, `AsNoTracking()`, indexed query |
| `POST /api/v1/lab-submissions` (ASP.NET Core 8 → HTTP Private Node Grader → Full 42U Rack Snapshot Replay + Inter-VLAN Ping → PostgreSQL 16 Insert) | End-to-end live run | `264 ms` | Zero per-learner VM/container; server RAM does not scale with practice devices |
| Rate Limiting & Concurrency Guards | Configured | 120 req/min API standard; 20 req/min grader; max 4 concurrent grader jobs (`429` on saturation) | Prevents CPU exhaustion under load |
