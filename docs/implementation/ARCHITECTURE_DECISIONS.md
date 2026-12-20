# Architecture Decision Records (ADRs)

## ADR-001: Preserve Upstream Engine with Minimal Targeted Patches

- **Status:** Accepted
- **Context:** `@ccna-sim/engine` (pinned at `f1bb32b50aff55925af42689b8ef7e0f84316c1b`) already provides a deterministic discrete-event network simulator with 1,150 passing tests across L2/L3/IPv6/OSPF/STP/EtherChannel/NAT/DHCP/ACL/FHRP/Wireless/Management/Automation/Reload/Archive/QoS/DNS/TCP.
- **Decision:** Keep `@ccna-sim/engine` as the sole protocol and CLI engine. Apply only two small, thoroughly tested patches:
  1. **Link-liveness & generation check in `Topology.deliver`**: verify the wired link is still attached and both endpoints remain operational/powered before delivering a scheduled frame, preventing phantom post-unplug frame arrivals.
  2. **Device power gating in `Device` / `Topology`**: add a clean `powered: boolean` property (default `true` for 100% backward compatibility) that gates interface `isUp`, frame transmit/receive, and control-plane `tick`/`settle`/`runTimers` without conflating power loss with interface `shutdown` configuration.
- **Consequences:** All 1,150 upstream tests remain green without modifying existing behavior; physical unplug and PSU power loss have true protocol-level impact.

## ADR-002: Clean Layered Workspace Architecture

- **Status:** Accepted
- **Context:** Physical rack modeling, passive patch paths, power/console graphs, worker RPC, and server grading must share pure domain logic without coupling to React, DOM, or Three.js.
- **Decision:** Organize Academy extensions into clean npm workspace packages with strict acyclic dependencies:
  - `@ccna-sim/contracts`: Zod schemas, DTOs, command/result envelopes, snapshot schema versioning & migrations, typed lab grading DSL.
  - `@ccna-sim/device-catalog`: Generic original chassis profiles (dimensions in mm, heightU, port anchors/normals, connector/media rules, engine interface selectors) validated against actual engine factories.
  - `@ccna-sim/lab-domain`: Pure immutable physical model (racks, placements, cables, patch panel pairs, power graph, console graph), deterministic rack generator, passive path resolver, collision validator, command executor & undo/redo state transitions.
  - `@ccna-sim/engine-adapter`: Typed adapter mapping stable Academy IDs to live `@ccna-sim/engine` `Device` & `Interface` instances, link diff reconciler with rollback, CLI/shell bridge, power-cycle & reload policy, real-time port LED/status projection, and physical+logical lab grader.
  - `@ccna-sim/lab-runtime`: Session runtime orchestrator owning the adapter + domain + command log + revision tracking + bounded scheduler/trace budgets + snapshot/replay + Web Worker RPC host/client.
  - `@ccna-sim/web`: React 19 + Vite 8 SPA integrating Dashboard, Learning Center, Question Bank, Exam Center, Lab Studio (Logical 2D + Lazy Rack 3D + Rack 2D Elevation + xterm.js CLI + Capture), Data Center Studio, Lab Authoring, and Admin.
  - `@ccna-sim/grader`: Isolated Node.js authoritative lab grading service importing `@ccna-sim/lab-runtime` (zero UI code) with strict execution budgets.
  - `server/Academy.Api` + `server/Academy.Tests`: ASP.NET Core 8 Web API + EF Core + PostgreSQL 16 (and test harness) implementing authentication, RBAC, ownership checks, learning catalog, question bank staging/import, server-authoritative exam attempts/timers, lab templates/sessions/snapshots, grading job orchestration, and audit logging.

## ADR-003: Single Source of Truth for Topology, Physical Layer, and CLI

- **Status:** Accepted
- **Decision:**
  - `@ccna-sim/lab-domain` owns racks, U placements, physical cable segments, passive patch pairs, console links, and power links.
  - `resolvePhysicalPaths()` computes complete end-to-end active interface pairs from direct copper/fiber segments and passive patch panel chains.
  - `@ccna-sim/engine-adapter` diffs desired active paths against `Topology.links`, applying disconnects before connects and rolling back on engine error.
  - Logical 2D (React Flow), Physical Rack 3D (Three.js/R3F), Rack 2D Elevation, and xterm.js CLI all observe revisioned projections from one session runtime. Switching views never resets engine state or CLI sessions.
  - Legacy upstream labs are seamlessly wrapped by synthesizing direct virtual cable segments and default rack-eligible metadata on import.

## ADR-004: 3D Stack Compatibility and Mandatory Accessibility Fallback

- **Status:** Accepted
- **Context:** Upstream `@ccna-sim/web` uses React `19.3.0`.
- **Decision:** Install `three`, `@react-three/fiber` v9 (React 19 compatible), and `@react-three/drei` v10, plus `zod` and `dexie`.
  - Lazy-load the 3D scene chunk (`React.lazy`) so initial page load and 2D/learning routes do not pay Three.js bundle cost.
  - Use `frameloop="demand"` with explicit invalidation on camera orbit, hover/selection, cabling, or engine status revision changes.
  - Share procedural geometries and materials, cap DPR, disable expensive shadow maps by default, and dispose GPU resources on unmount.
  - Provide a first-class interactive **2D Rack Elevation (Front/Rear)** view using the exact same domain commands and validations, accessible via keyboard and functioning automatically when WebGL is unavailable or context is lost.

## ADR-005: Default Vietnamese Locale & Upstream E2E Preservation

- **Status:** Accepted
- **Context:** Requirements specify Vietnamese (`vi`) as the default interface language with an English (`en`) option (CLI stays English), while also preserving upstream E2E tests that assert upstream English button copy and deep links (`#/`, `#/labs`, `#/labs/:id`, `#/exam`, `#/pbq`).
- **Decision:**
  - Default locale is `'vi'` on first load; users toggle `VI / EN` anytime in the top bar (persisted in `localStorage` under `academy:locale`).
  - Keep `#/` routed to the Lab Studio (demo 7-device topology ready immediately) and preserve `#/labs`, `#/labs/:id`, `#/exam`, `#/pbq` while adding `#/dashboard`, `#/courses`, `#/questions`, `#/datacenter`, `#/authoring`, `#/admin`.
  - All new Network Academy E2E specs run against the unmodified default `'vi'` locale. The 4 unmodified upstream E2E specs run in a dedicated `upstream-en` Playwright project (executed by `npm run test:e2e`) with `academy:locale = 'en'` initialized before load.

## ADR-006: Authoritative Server Grading & Content Security

- **Status:** Accepted
- **Decision:**
  - Practice labs and practice questions grade client-side with clear "Practice mode" labeling.
  - Exam attempts keep answer keys strictly server-side; the client receives sanitized question payloads without correct choice IDs until submission. Timer deadlines are enforced by server timestamps, and submission is idempotent.
  - Lab grading checks use an allowlisted typed JSON DSL (validated by Zod) — never `eval` or arbitrary JS/shell.
  - Imported Markdown/HTML/SVG content is sanitized and rendered safely without raw HTML injection.
  - All API endpoints enforce authentication, role checks (`learner`, `instructor`, `editor`, `admin`), and entity ownership checks.
