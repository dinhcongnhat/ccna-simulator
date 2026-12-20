# AGENTS.md — Coding contract

Applies to the academy extension and integration changes. Respect any more specific existing AGENTS rules; do not overwrite upstream ownership or licensing notices.

## Before editing

1. Read `MASTER_PROMPT.md` and `docs/academy-*.md`. Inspect actual files, workspace scripts, engine exports, tests, git status and upstream hash. Record evidence in `docs/implementation/UPSTREAM_BASELINE.md`.
2. Establish baseline using the checked-in lockfile. Record pass/fail and exact commands. Never report a test you did not execute.
3. Implement one vertical slice per phase; small coherent changes. Preserve existing labs, CLI, exam, deep links and captures. Do not rewrite a functioning engine from scratch or add alternative CLI simulation in UI.

## Non-negotiable

- No per-learner VM, Cisco image, GNS3, EVE-NG, arbitrary host shell, real network operations or actual packets sent to external networks. Simulated network traffic stays in the engine. No real SSH/Telnet through simulated CLI.
- Use TypeScript strict, validated serializable message contracts and stable IDs, not hostnames or array indexes. Use verified engine methods; proposed interfaces in these docs are our adapter contracts, not upstream APIs unless explicitly noted.
- Runtime/worker owns engine state. UI sends domain commands and renders projections. React Flow and Three.js never independently mutate connectivity or invent protocol state. Central transaction validator prevents duplicate/occupied ports and invalid paths.
- Use deterministic virtual clock and bounded event/trace queues; ensure cancellation/timeouts and prevent frozen UI under malformed input or loops. Don't advance simulation from renderer frame time.
- No placeholder fake CLI, ping, packet data, grades, LEDs or buttons. Label unsupported features clearly. Optional features hidden/disabled with explanation until implementation.
- Preserve MIT copyright/license and record third-party assets/licenses. Use generic original chassis graphics; do not copy Cisco proprietary firmware, labels, UI, brand assets or actual test questions without permission.
- No secrets in frontend, no unsanitized imported HTML/Markdown/SVG, no user-supplied executable grading rules. Validate all imports and backend auth/ownership. Don't trust client grades in exam mode.
- 3D should be lazy-loaded, accessible via fallback front/rear panel view, optimized with shared geometry/materials, bounded animation, correct cleanup. Port IDs and positions must not depend on rendered mesh traversal order.
- Don't claim CCNA coverage or Cisco parity without a tested feature matrix; distinguish simulated, partial, unsupported, verified. Don't remove failing tests to reach green.

## Working procedure

At every phase: update `docs/implementation/STATUS.md` with done / next / blocked, changed files, decisions and exact validation evidence; add tests, run them, fix regressions, and maintain reproducible setup. When something is impossible in this environment, explicitly document the blocker and continue safe work. Do not silently downgrade scope. No unauthorized production deployment or pushing changes.

Prefer code and user-visible running features over long explanations. Output a concise summary of work, test counts and limitations at phase end.
