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

## SwitchLab CCNA guest material

The [CCNA path](https://switchlab.dev/learning-paths/ccna) and [free practice exam](https://switchlab.dev/exams/ccna) are SwitchLab material. This integration uses the permission reported by the project owner for guest-accessible content. The written permission itself is held outside this repository. Check its scope before any further distribution. No transfer of the upstream simulator's MIT license to SwitchLab content is implied.

The localized practice adaptations, simulation setups and scoring rules are maintained by OneNetLab. The project retains the existing simulator artwork. The original saved attempt, paid lessons, private accounts, sessions, source code, and SwitchLab artwork are excluded. See [the integration record](CCNA_V3.md) for source coverage and verification.

## Public homepage

- Be Vietnam Pro, copyright 2021 The Be Vietnam Pro Project Authors. The Latin and Vietnamese WOFF2 subsets for weights 400, 600 and 700 are distributed unmodified from @fontsource/be-vietnam-pro 5.3.1. The [SIL Open Font License 1.1 and copyright notice](../../apps/web/public/home/Be-Vietnam-Pro-OFL.txt) ship with the static site.
- The server aisle, configuration workstation, cabled rack, topology and data center illustrations were generated for OneNetLab with OpenAI ImageGen and encoded as WebP. They illustrate the subject and do not represent simulator state. The four previews are captures of the local OneNetLab interface. The ONL artwork is the project owner’s supplied ONL_LOGO.png, resized for the header, authentication flows and tab icon. All simulator glyphs remain unchanged.
- The sign-in network illustration in `apps/web/src/features/auth/art/network.webp` was generated for OneNetLab using OpenAI ImageGen. The router, light trails and homepage display lettering are original SVG drawings. The console-style navigation links open the existing learning routes.

## Diagram views

- @xyflow/react (React Flow), MIT, webkid GmbH. Both diagram views hide the outbound attribution link. The original notice ships in [licenses/xyflow-react.txt](../../apps/web/public/licenses/xyflow-react.txt).

## Learning artwork

- The five WebP images for the learning path and dashboard shortcuts were generated for OneNetLab using the built-in OpenAI ImageGen tool. [Asset list and prompts](LEARNING_ART.md). The SVG light effects are part of the web source.

- The practice banner uses an original generated illustration. See LEARNING_ART.md for its provenance.
- CCNA Exam Question, parts 5 through 11, including illustrations and solutions, is separately licensed for signed-in OneNetLab learners per the owner's confirmation on 2026-12-28. The practice material stays outside the repository and web image. No redistribution under the code license. See docs/CCNA_DOCUMENTS.md.
