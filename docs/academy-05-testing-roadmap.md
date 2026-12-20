# 05 — Roadmap, quality gates and acceptance

No duration guarantees. Complete each phase with running code and evidence. Preserve baseline features and license. Scope is staged so an AI agent does not attempt all modules in one untestable rewrite.

| Phase | Scope | Exit gate |
|---|---|---|
| 0 | Audit upstream, pin hash, inventory capabilities, baseline | Repo starts, tests documented; fix or explicitly document existing failures |
| 1 | Shared runtime/adapter, direct copper, 2D/3D rack, front/rear fallback, CLI, basic save | E2E vertical slice and unplug/replug, no mocked traffic |
| 2 | Rack generator, patch panels, cable tracing, physical grading, power/console integration, profiles | Physical graph tests, invalid paths rejected, patch and power faults affect network |
| 3 | Account, learning CMS, question bank/import, practice, exam, persistence | Original seed data, roles and real CRUD, no answer leak, import staging |
| 4 | Lab authoring, server grading/replay, optional AI Tutor | Equivalent solutions accepted; tampered grade ignored; unsupported features labeled |
| 5 | Performance, security, deployment, accessibility, coverage expansion | Load tests, backups/restore, regression and asset/license review |

## Test strategy

- Unit (Vitest): pure schema/validation, rack interval placement, deterministic generator, physical graph resolution, port ID resolution, media compatibility, occupancy, passive paths, undo/replay, migration. Property-based tests optional: randomized rack allocations/path graphs cannot yield double occupancy or duplicate engine links. Test duplicate IDs, invalid UTF/labels, missing endpoint, huge values, unsupported schema.
- Engine integration: use real upstream device instances and CLI, test direct link and patch-derived path; assert actual link count, endpoint IDs, CLI state, packet trace and ping/traceroute, not UI flags only. Verify pending transmission handling after disconnect, STP/OSPF convergence, power-off gating, console isolation, multiple unrelated links unaffected. Test transaction rollback when connect fails and concurrent revision conflict. Verify profile mapping after rename and restart.
- E2E Playwright: browser launches, switch views, rack creation, device placement, port connection, CLI, check objectives, unplug and replug, save/reload, fallback without WebGL, keyboard navigation. Use stable test IDs and accessible labels; avoid flaky frame time assumptions; advance virtual simulation and wait for observable state. For 3D click, deterministic camera + target pixel or test-only accessibility mirror for port selection; include at least one actual canvas pointer interaction and visual smoke check, not only store injection. Test direct and patch path both ways. Preserve original e2e.
- API tests: authentication/ownership, IDOR, CSRF, content publication, validation, private exam answers, timer, idempotent submissions, concurrency, safe uploads/import, rate limits, replay budget, no arbitrary code. Grader process isolated, no actual network access.
- Regression: upstream test suite, typecheck, build, coverage and e2e. Keep original coverage thresholds where practical, explain changed thresholds and add targeted tests. Report exact pass/fail/skip with command and commit. No snapshot-only proof of correctness.

## Mandatory acceptance cases

| ID | Scenario | Expected result |
|---|---|---|
| A01 | New rack 42U, place SW1 in U40, R1 U38; move device | Valid placement, no CLI reset, cable redraw |
| A02 | Place chassis over occupied U or outside rack | Reject; previous state unchanged |
| A03 | Cable active ports via 3D | One engine link; 2D shows correct endpoints |
| A04 | Occupied port, loopback, wrong role/media, same forbidden device | Reject; no extra link or partial state |
| A05 | VLANs 10/20, trunk, router-on-a-stick, correct IP/gateway via CLI | After convergence, inter-VLAN traffic passes; show output agrees |
| A06 | Unplug R1 link in 3D | Engine path absent, ping fails, LED/2D update; replug restores after settling |
| A07 | CLI shutdown then no shutdown | Cable stays; admin/oper LED and ping update |
| A08 | Patch front/back path complete, then remove one segment | Exactly one active link then zero; path trace accurate |
| A09 | Two cables incomplete/dangling; passive loop | No phantom engine link; invalid cycle rejected |
| A10 | Power feed removed / restored (phase 2) | Device forwarding disabled; boot policy verified; physical cables retained |
| A11 | Open CLI from 3D and 2D; rename device | Same session/device, stable mapping, history policy consistent |
| A12 | Save/export, reload/import, compare | Same persistent topology, config, rack, cables and objective state; declared transient-state behavior |
| A13 | WebGL disabled / context lost | 2D rack still functional, no lab reset |
| A14 | Exam answer/score tampering | Server computes result, solution not leaked beforehand |
| A15 | Replay same seed and command sequence | Equivalent verified outputs/states within deterministic model |
| A16 | Packet/command flood or large import | Bounded queue/size, recoverable error, UI usable |
| A17 | User A attempts to access user B lab or attempt | Unauthorized, no data leak |
| A18 | Instructor publishes unsolvable lab | Reject or keep draft; clear failing criteria |
| A19 | 2D deletes multi-segment path | Explicit segment choice/confirm; no unrelated wiring removed |
| A20 | Auto-generate multiple racks from existing topology | No duplicate devices or surprise cables/config, deterministic placement |

## Benchmark targets (not measurements)

Record browser version, hardware/CPU/GPU/RAM, lab type, number of active devices, ports, cables, scheduler events, API concurrency. Suggested reference laptop 8 GB RAM with integrated graphics; document actual hardware. Start with 12 active network devices / 48 active cables and 2 racks; stretch 50 active devices / 200 cables / 5 racks, lower graphics if needed. Upstream may not yet support every port count; use verified device profiles. Aim interactive 30 FPS minimum while orbiting baseline on reference device, stable 60 FPS where possible, direct UI response under 150 ms p95 excluding protocol convergence, no long task >100 ms from steady 3D interactions if achievable, bounded trace memory. These are targets; profile before optimizing; report gaps. Lazy load 3D; no render loop while 3D hidden; test repeated view open/close for memory leaks. Test Web Worker command throughput and packet queue budget. For platform server, benchmark static/content/API separately from 100 concurrent practice clients and from server exam replay queue; no fixed capacity promised. Use p50/p95 latency, memory and errors. Avoid multiplying server RAM by simulated devices.

## Definition of done

1. Feature runs with actual engine, no TODO/mock pretending to work.
2. Positive, negative and regression tests recorded; no hidden failing test removed.
3. Keyboard fallback, readable status and errors; no serious overlap on responsive UI.
4. Validated data, stable IDs, rollback/error recovery, ownership/security where relevant.
5. README updated, capability matrix and limitations accurate, third-party notices retained.
6. Agent records commit/hash, commands, actual outputs and outstanding blockers in implementation docs. Deliver source, not promise.
