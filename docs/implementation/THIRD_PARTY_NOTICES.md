# Third-Party Notices and Attribution

## Upstream Base Project

- **Name:** CCNA Simulator (`Onesayi/ccna-simulator`)
- **Repository:** https://github.com/Onesayi/ccna-simulator
- **Pinned Upstream Commit:** `f1bb32b50aff55925af42689b8ef7e0f84316c1b`
- **License:** MIT License
- **Copyright:** Copyright (c) 2026 Alistair
- **Preserved Artifacts:** Root `LICENSE` file and `UPSTREAM_README.md` are retained intact.

## Core Runtime & UI Dependencies

All runtime dependencies are open-source packages resolved via `package-lock.json` (and NuGet lock/manifest for the ASP.NET Core API):

- **React / React DOM** (`react`, `react-dom`) — MIT License
- **Vite / @vitejs/plugin-react** — MIT License
- **TypeScript** — Apache-2.0 License
- **@xyflow/react** — MIT License
- **@xterm/xterm & @xterm/addon-fit** — MIT License
- **Zustand** — MIT License
- **Three.js** (`three`) — MIT License
- **@react-three/fiber & @react-three/drei** — MIT License
- **Zod** — MIT License
- **Dexie** (IndexedDB wrapper) — Apache-2.0 License
- **yaml** — ISC License
- **Vitest / Playwright** — MIT / Apache-2.0 License
- **ASP.NET Core / Entity Framework Core / Npgsql** (server module) — MIT / PostgreSQL License

## Visual Assets, Hardware Profiles & Learning Content

- **3D & 2D Chassis Models:** All rack frames, patch panels, PDUs, cable managers, switches, routers, servers, PCs, and connectors are original generic procedural geometries and SVGs created for Network Academy. No proprietary Cisco logos, copyrighted hardware photos, IOS firmware images, or vendor CAD models are bundled.
- **Fonts:** UI uses licensed web-safe / open-source typography (`Be Vietnam Pro`, `Inter`, system sans-serif fallback) and monospace system stacks for terminal output.
- **Educational Content & Question Bank:** All Academy-authored lessons, seed questions, and physical rack lab templates are original training content tagged with provenance and license status (`original-academy`). No official Cisco exam dumps or NDA-protected exam items are included.
- **Disclaimer:** Network Academy is an independent educational simulation platform and is not affiliated with, endorsed by, or an official product of Cisco Systems, Inc.

- DOMPurify 3.5.2, Copyright Cure53 and other contributors. MPL-2.0 OR Apache-2.0. Used unmodified for simulated HTML in the web client. https://github.com/cure53/DOMPurify (see node_modules/dompurify/LICENSE).
