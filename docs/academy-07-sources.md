# 07 — References and verification notes

Checked public repository/documentation on 20 December 2026 (not a local clone or test execution). URLs may change; pin commit during implementation.

- Upstream project and README: https://github.com/Onesayi/ccna-simulator
- Live demo: https://onesayi.github.io/ccna-simulator/
- MIT license: https://github.com/Onesayi/ccna-simulator/blob/main/LICENSE
- Workspace scripts: https://github.com/Onesayi/ccna-simulator/blob/main/package.json
- Engine manifest: https://github.com/Onesayi/ccna-simulator/blob/main/packages/engine/package.json
- Web manifest: https://github.com/Onesayi/ccna-simulator/blob/main/apps/web/package.json
- Topology class (connect, disconnect, scheduler): https://github.com/Onesayi/ccna-simulator/blob/main/packages/engine/src/core/topology.ts
- React Flow per-port handles: https://reactflow.dev/learn/customization/handles
- React Three Fiber and React version compatibility: https://r3f.docs.pmnd.rs/getting-started/introduction
- Three.js documentation: https://threejs.org/docs/
- Drei documentation: https://drei.docs.pmnd.rs/
- xterm.js: https://xtermjs.org/
- IndexedDB: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
- Web Workers: https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API
- ASP.NET Core: https://learn.microsoft.com/aspnet/core/
- CCNA exam topics (verify current version before publishing): https://learningnetwork.cisco.com/s/ccna-exam-topics

Repo README reports extensive CLI/network protocol support and graded labs; short description and body differ on count (64 vs 71), so actual catalog/test suite is authoritative. README notes reload as future work at the time of review. Engine manifest points to TS entry and noEmit build. The public topology implementation exposes connect/disconnect on physical Interface instances and does not itself implement the proposed rack/panel model. The academy-specific contracts, architecture, layout generator, cable compatibility, passive graph, power, server grading, benchmark and UI are new design proposals, not functionality already present in the upstream project.

MIT permits modification/distribution subject to preserving copyright and license notice. Retain the actual upstream license text in copied/substantial code; review dependencies and asset rights separately. Cisco marks, images, actual exam questions and third-party textbooks do not become MIT merely by being used with the simulator. Use generic models and original/licensed learning content; review relevant terms before release.

No user question bank, textbook, repository clone, actual asset model or server credentials were supplied. Examples are original illustrative fixtures. All model/port selectors must be resolved from real engine profiles during coding; no claim of full IOS fidelity or validated capacity. The proposed stack keeps the existing Vite/React app rather than moving to Next.js; C# server is a later phase, chosen for the platform rather than simulation. These are editable technical decisions.
