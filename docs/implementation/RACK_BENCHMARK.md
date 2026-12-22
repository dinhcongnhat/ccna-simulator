# 42U rack benchmark

Start Vite with `npm run dev -w @ccna-sim/web -- --host 127.0.0.1 --port 5182`. In another shell at the repository root run `node apps/web/scripts/benchmark-rack.cjs`. Override VITE_URL and OUTPUT_DIR if needed. This uses a development-only renderer handle. The default image directory is apps/web/test-results.

Chromium, SwiftShader, 1440 × 900 viewport. One cabinet with ten 48 GE + 4 SFP access switches mounted at U16–25, remaining units blanked, one SM and one copper crossover cable. Fifteen explicit camera movement renders per mode, max renderer.info.render.calls per main pass. FPS includes waiting for animation frames. A static demand-driven scene does not render continuously.

| Mode | Draws | FPS |
| --- | ---: | ---: |
| Normal | 193 | 3.60 |
| Low | 192 | 14.10 |

Close-up capture measured 136 calls. Both themes showed duplex LC, RJ45 contacts and boots. The draw budget applies to this fixture. Shadow/environment initialization, fully wired cabinets, and real GPU throughput are unmeasured.
