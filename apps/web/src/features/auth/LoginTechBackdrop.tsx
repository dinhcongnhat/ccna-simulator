import { useEffect, useRef, useState } from 'react';

interface MeshNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  tier: 'core' | 'relay' | 'edge';
  phase: number;
}

interface MeshPacket {
  from: number;
  to: number;
  t: number;
  speed: number;
  hue: 'cyan' | 'emerald';
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Interactive hardware-light HTML5 Canvas network routing mesh tuned for Light Mode.
 * Renders floating sky-blue & sapphire nodes, distance-weighted telemetry links,
 * traveling optical packets, and subtle pointer-reactive rays. Honors reduced motion.
 */
export function LoginTopologyCanvas({ paused }: { paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rand = mulberry32(0x2026c0de);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let tick = 0;
    const pointer = { x: -9999, y: -9999, active: false };

    const nodes: MeshNode[] = [];
    const packets: MeshPacket[] = [];

    const seedScene = (w: number, h: number) => {
      nodes.length = 0;
      packets.length = 0;
      const count = w < 640 ? 22 : 42;
      for (let i = 0; i < count; i++) {
        const roll = rand();
        const tier: MeshNode['tier'] = roll < 0.16 ? 'core' : roll < 0.48 ? 'relay' : 'edge';
        nodes.push({
          x: rand() * w,
          y: rand() * h,
          vx: (rand() - 0.5) * (tier === 'core' ? 0.22 : 0.35),
          vy: (rand() - 0.5) * (tier === 'core' ? 0.22 : 0.35),
          r: tier === 'core' ? 3.3 : tier === 'relay' ? 2.2 : 1.5,
          tier,
          phase: rand() * Math.PI * 2,
        });
      }
      const pktCount = w < 640 ? 8 : 16;
      for (let i = 0; i < pktCount; i++) {
        packets.push({
          from: i % nodes.length,
          to: (i + 3) % nodes.length,
          t: rand(),
          speed: 0.0055 + rand() * 0.006,
          hue: rand() < 0.72 ? 'cyan' : 'emerald',
        });
      }
    };

    const resize = () => {
      const parent = canvas.parentElement;
      const nextW = parent ? parent.clientWidth : window.innerWidth;
      const nextH = parent ? parent.clientHeight : window.innerHeight;
      if (nextW === width && nextH === height) return;
      width = Math.max(1, nextW);
      height = Math.max(1, nextH);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (nodes.length === 0) seedScene(width, height);
    };

    const drawFrame = (advance: boolean) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const linkDist = width < 640 ? 125 : 168;
      const linkDistSq = linkDist * linkDist;
      const pointerDist = 190;
      const pointerDistSq = pointerDist * pointerDist;

      if (advance) {
        tick += 0.018;
        for (const n of nodes) {
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < -16) n.x = width + 16;
          else if (n.x > width + 16) n.x = -16;
          if (n.y < -16) n.y = height + 16;
          else if (n.y > height + 16) n.y = -16;
        }
      }

      // Draw crisp sky-blue optical fiber links between neighboring nodes
      const neighbors: Array<[number, number]> = [];
      ctx.lineWidth = 1;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]!;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < linkDistSq) {
            const ratio = 1 - Math.sqrt(d2) / linkDist;
            neighbors.push([i, j]);
            ctx.strokeStyle = `rgba(14, 165, 233, ${(ratio * 0.24).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // Interactive pointer telemetry vectors
      if (pointer.active && !pausedRef.current) {
        for (const n of nodes) {
          const dx = n.x - pointer.x;
          const dy = n.y - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < pointerDistSq) {
            const ratio = 1 - Math.sqrt(d2) / pointerDist;
            ctx.strokeStyle = `rgba(2, 132, 199, ${(ratio * 0.34).toFixed(3)})`;
            ctx.lineWidth = 1.15;
            ctx.beginPath();
            ctx.moveTo(n.x, n.y);
            ctx.lineTo(pointer.x, pointer.y);
            ctx.stroke();
          }
        }
      }

      // Optical data packets gliding along live links
      if (neighbors.length > 0) {
        for (const p of packets) {
          if (advance) {
            p.t += p.speed;
            if (p.t >= 1) {
              const pair = neighbors[Math.floor(rand() * neighbors.length)]!;
              const flip = rand() < 0.5;
              p.from = flip ? pair[0] : pair[1];
              p.to = flip ? pair[1] : pair[0];
              p.t = 0;
            }
          }
          const a = nodes[p.from];
          const b = nodes[p.to];
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          if (dx * dx + dy * dy > linkDistSq * 1.4) {
            const pair = neighbors[Math.floor(rand() * neighbors.length)]!;
            p.from = pair[0];
            p.to = pair[1];
            p.t = 0;
            continue;
          }
          const px = a.x + dx * p.t;
          const py = a.y + dy * p.t;
          const tx = a.x + dx * Math.max(0, p.t - 0.15);
          const ty = a.y + dy * Math.max(0, p.t - 0.15);

          const rgb = p.hue === 'cyan' ? '2, 132, 199' : '5, 150, 105';
          const grad = ctx.createLinearGradient(tx, ty, px, py);
          grad.addColorStop(0, `rgba(${rgb}, 0)`);
          grad.addColorStop(1, `rgba(${rgb}, 0.82)`);
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.9;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(px, py);
          ctx.stroke();

          ctx.fillStyle = p.hue === 'cyan' ? '#0284c7' : '#059669';
          ctx.beginPath();
          ctx.arc(px, py, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw network nodes with crisp luminous halos
      for (const n of nodes) {
        const pulse = advance ? 0.68 + 0.32 * Math.sin(tick * 1.4 + n.phase) : 0.85;
        if (n.tier === 'core') {
          ctx.fillStyle = `rgba(14, 165, 233, ${(0.14 * pulse).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle =
          n.tier === 'core'
            ? `rgba(2, 132, 199, ${(0.78 * pulse).toFixed(3)})`
            : n.tier === 'relay'
              ? `rgba(14, 165, 233, ${(0.58 * pulse).toFixed(3)})`
              : `rgba(11, 27, 52, ${(0.24 * pulse).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = () => {
      if (pausedRef.current || document.hidden) {
        rafId = 0;
        return;
      }
      drawFrame(true);
      rafId = window.requestAnimationFrame(loop);
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    const onVisibility = () => {
      if (!document.hidden && !pausedRef.current && !rafId) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    resize();
    drawFrame(false);
    if (!pausedRef.current && !document.hidden) {
      rafId = window.requestAnimationFrame(loop);
    }

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            resize();
            if (pausedRef.current) drawFrame(false);
          })
        : null;
    if (ro && canvas.parentElement) ro.observe(canvas.parentElement);

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', onLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [paused]);

  return <canvas ref={canvasRef} className="auth-mesh-canvas" aria-hidden="true" />;
}

/**
 * Light-Mode precision animated holographic isometric network architecture diagram.
 * Depicts Core Router, dual Distribution Switches with SFP optical crosslink,
 * 42U Server Rack tower, and endpoint workstations with bidirectional animated packets.
 */
export function LoginIsometricTopology({ paused }: { paused: boolean }) {
  return (
    <div className="auth-topo-wrap" data-paused={paused ? 'true' : 'false'} aria-hidden="true">
      <svg className="auth-topo-svg" viewBox="0 0 600 330" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="cnet-plat-fill" x1="300" y1="90" x2="300" y2="306" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
            <stop offset="52%" stopColor="#e8f3fe" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#d4e9fc" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="cnet-plat-stroke" x1="68" y1="198" x2="532" y2="198" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.32" />
            <stop offset="50%" stopColor="#0284c7" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.32" />
          </linearGradient>
          <linearGradient id="cnet-router-top" x1="255" y1="92" x2="345" y2="136" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0ea5e9" />
            <stop offset="100%" stopColor="#0369a1" />
          </linearGradient>
          <linearGradient id="cnet-router-body" x1="255" y1="115" x2="345" y2="155" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0b1b34" />
            <stop offset="52%" stopColor="#143a6b" />
            <stop offset="100%" stopColor="#0b1b34" />
          </linearGradient>
          <linearGradient id="cnet-rack-face" x1="456" y1="22" x2="532" y2="178" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#122b4f" />
            <stop offset="100%" stopColor="#0b1b34" />
          </linearGradient>
          <linearGradient id="cnet-chassis" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#132f57" />
            <stop offset="100%" stopColor="#0b1b34" />
          </linearGradient>
          <radialGradient id="cnet-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.28" />
            <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
          <filter id="cnet-soft-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Ambient core sky-blue aura */}
        <ellipse cx="300" cy="144" rx="154" ry="74" fill="url(#cnet-core-glow)" />

        {/* Frosted glass isometric platform base */}
        <path d="M300 94L532 198L300 302L68 198Z" fill="url(#cnet-plat-fill)" stroke="url(#cnet-plat-stroke)" strokeWidth="1.5" />
        <path d="M300 302L532 198V208L300 312L68 208V198L300 302Z" fill="#b8d9f8" stroke="#0ea5e9" strokeOpacity="0.45" strokeWidth="1" />

        {/* Architectural isometric grid lattice */}
        <g stroke="#0284c7" strokeOpacity="0.16" strokeWidth="0.9">
          <path d="M126 172L358 276" />
          <path d="M184 146L416 250" />
          <path d="M242 120L474 224" />
          <path d="M474 172L242 276" />
          <path d="M416 146L184 250" />
          <path d="M358 120L126 224" />
        </g>

        {/* 42U Server Rack Tower (Top Right) */}
        <g transform="translate(446, 20)">
          <rect x="6" y="4" width="76" height="148" rx="7" fill="url(#cnet-rack-face)" stroke="#0ea5e9" strokeOpacity="0.55" strokeWidth="1.25" />
          <path d="M82 10L94 18V154L82 148Z" fill="#071326" stroke="#0ea5e9" strokeOpacity="0.3" strokeWidth="1" />
          {[18, 38, 58, 78, 98, 118].map((y, idx) => (
            <g key={y}>
              <rect x="14" y={y} width="60" height="14" rx="2.5" fill="#07162d" stroke="#244f82" strokeWidth="0.9" />
              <line x1="42" y1={y + 7} x2="68" y2={y + 7} stroke="#38bdf8" strokeOpacity="0.45" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 3" />
              <circle
                cx="22"
                cy={y + 7}
                r="2.1"
                fill={idx % 2 === 0 ? '#34d399' : '#38bdf8'}
                className={idx % 3 === 0 ? 'auth-led-a' : idx % 3 === 1 ? 'auth-led-b' : 'auth-led-c'}
              />
              <circle
                cx="30"
                cy={y + 7}
                r="1.8"
                fill="#38bdf8"
                className={idx % 2 === 0 ? 'auth-led-c' : 'auth-led-a'}
              />
            </g>
          ))}
          <text x="15" y="145" fill="#bae6fd" fontSize="8" fontFamily="JetBrains Mono, monospace" letterSpacing="0.08em">
            DC-RACK-42U
          </text>
        </g>

        {/* Floating Frosted Telemetry HUD Card (Top Left) */}
        <g transform="translate(38, 24)">
          <rect x="0" y="0" width="174" height="68" rx="10" fill="#ffffff" fillOpacity="0.94" stroke="#7dd3fc" strokeWidth="1.2" />
          <circle cx="14" cy="15" r="3.2" fill="#10b981" className="auth-led-a" />
          <text x="24" y="18" fill="#0b1b34" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fontWeight="700">
            OSPF AREA 0 · FULL
          </text>
          <line x1="12" y1="27" x2="162" y2="27" stroke="#dbeafe" />
          <text x="14" y="43" fill="#0369a1" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
            SFP-LX  1000Mb/s  UP
          </text>
          <text x="14" y="57" fill="#476282" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
            VLAN 10/20 · STP R-PVST
          </text>
        </g>

        {/* Base Links (Crisp engineering traces) */}
        <g stroke="#7eb3e0" strokeWidth="2" strokeLinecap="round">
          <path d="M342 126C386 120 416 112 452 106" />
          <path d="M262 146C222 154 202 172 192 190" />
          <path d="M338 146C378 154 398 172 408 190" />
          <path d="M236 205L364 205" stroke="#0ea5e9" strokeOpacity="0.55" strokeDasharray="4 4" />
          <path d="M168 220L132 252" />
          <path d="M196 220L216 264" />
          <path d="M404 220L384 264" />
          <path d="M432 220L468 252" />
        </g>

        {/* Animated High-Contrast Optical Data Packets */}
        <g fill="none" strokeLinecap="round" filter="url(#cnet-soft-glow)">
          <path d="M342 126C386 120 416 112 452 106" stroke="#10b981" strokeWidth="2.6" pathLength="100" className="auth-pkt-flow auth-pkt-fast" />
          <path d="M262 146C222 154 202 172 192 190" stroke="#0284c7" strokeWidth="2.6" pathLength="100" className="auth-pkt-flow" />
          <path d="M338 146C378 154 398 172 408 190" stroke="#0ea5e9" strokeWidth="2.6" pathLength="100" className="auth-pkt-flow auth-pkt-rev" />
          <path d="M236 205L364 205" stroke="#0284c7" strokeWidth="2.6" pathLength="100" className="auth-pkt-flow auth-pkt-fast" />
          <path d="M168 220L132 252" stroke="#0284c7" strokeWidth="2.2" pathLength="100" className="auth-pkt-flow auth-pkt-slow" />
          <path d="M196 220L216 264" stroke="#10b981" strokeWidth="2.2" pathLength="100" className="auth-pkt-flow auth-pkt-rev" />
          <path d="M404 220L384 264" stroke="#10b981" strokeWidth="2.2" pathLength="100" className="auth-pkt-flow" />
          <path d="M432 220L468 252" stroke="#0284c7" strokeWidth="2.2" pathLength="100" className="auth-pkt-flow auth-pkt-slow" />
        </g>

        {/* Core Router (CORE-R1) with holographic orbital ring */}
        <g transform="translate(300, 126)">
          <ellipse cx="0" cy="14" rx="64" ry="26" stroke="#0ea5e9" strokeOpacity="0.52" strokeWidth="1.2" strokeDasharray="6 6" className="auth-orbit-ring" />
          <path d="M-42 0V20C-42 30.5 -23.2 39 0 39C23.2 39 42 30.5 42 20V0Z" fill="url(#cnet-router-body)" stroke="#38bdf8" strokeWidth="1.5" />
          <ellipse cx="0" cy="0" rx="42" ry="18" fill="url(#cnet-router-top)" stroke="#bae6fd" strokeWidth="1.5" />
          <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M-20 0H20" />
            <path d="M-13 -4.5L-21 0L-13 4.5" />
            <path d="M13 -4.5L21 0L13 4.5" />
            <path d="M0 -9V9" />
            <path d="M-5 -4.5L0 -10L5 -4.5" />
            <path d="M-5 4.5L0 10L5 4.5" />
          </g>
          <circle cx="-22" cy="24" r="2.2" fill="#34d399" className="auth-led-a" />
          <circle cx="-13" cy="26" r="2.2" fill="#38bdf8" className="auth-led-b" />
          <g transform="translate(-33, -41)">
            <rect x="0" y="0" width="66" height="18" rx="9" fill="#0b1b34" stroke="#38bdf8" strokeWidth="1.1" />
            <text x="33" y="12" textAnchor="middle" fill="#ffffff" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
              CORE-R1
            </text>
          </g>
        </g>

        {/* Distribution Switch 1 (Left) */}
        <g transform="translate(142, 188)">
          <rect x="0" y="0" width="96" height="32" rx="6" fill="url(#cnet-chassis)" stroke="#38bdf8" strokeWidth="1.4" />
          <line x1="10" y1="9" x2="86" y2="9" stroke="#38bdf8" strokeOpacity="0.3" />
          <circle cx="14" cy="21" r="2.3" fill="#34d399" className="auth-led-a" />
          <circle cx="23" cy="21" r="2.3" fill="#38bdf8" className="auth-led-b" />
          {[36, 46, 56, 66, 76].map((px, i) => (
            <rect key={px} x={px} y="16" width="7" height="9" rx="1.5" fill="#061224" stroke={i === 4 ? '#34d399' : '#38bdf8'} strokeOpacity="0.88" strokeWidth="0.9" />
          ))}
          <text x="48" y="-6" textAnchor="middle" fill="#0b1b34" stroke="#eef6fe" strokeWidth="3" paintOrder="stroke" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="700">
            SW-DIST-1
          </text>
        </g>

        {/* Distribution Switch 2 (Right) */}
        <g transform="translate(362, 188)">
          <rect x="0" y="0" width="96" height="32" rx="6" fill="url(#cnet-chassis)" stroke="#38bdf8" strokeWidth="1.4" />
          <line x1="10" y1="9" x2="86" y2="9" stroke="#38bdf8" strokeOpacity="0.3" />
          <circle cx="14" cy="21" r="2.3" fill="#34d399" className="auth-led-c" />
          <circle cx="23" cy="21" r="2.3" fill="#38bdf8" className="auth-led-a" />
          {[36, 46, 56, 66, 76].map((px, i) => (
            <rect key={px} x={px} y="16" width="7" height="9" rx="1.5" fill="#061224" stroke={i === 0 ? '#34d399' : '#38bdf8'} strokeOpacity="0.88" strokeWidth="0.9" />
          ))}
          <text x="48" y="-6" textAnchor="middle" fill="#0b1b34" stroke="#eef6fe" strokeWidth="3" paintOrder="stroke" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="700">
            SW-DIST-2
          </text>
        </g>

        {/* SFP Badge on Crosslink */}
        <g transform="translate(274, 195)">
          <rect x="0" y="0" width="52" height="19" rx="9.5" fill="#ffffff" stroke="#0ea5e9" strokeWidth="1.2" />
          <text x="26" y="12.5" textAnchor="middle" fill="#0369a1" fontSize="8" fontFamily="JetBrains Mono, monospace" fontWeight="700">
            SFP 1G
          </text>
        </g>

        {/* Endpoint Hosts */}
        {[
          { x: 112, y: 248, label: 'PC1' },
          { x: 196, y: 262, label: 'PC2' },
          { x: 364, y: 262, label: 'VoIP' },
          { x: 448, y: 248, label: 'LAPTOP' },
        ].map((host) => (
          <g key={host.label} transform={`translate(${host.x}, ${host.y})`}>
            <rect x="0" y="0" width="40" height="26" rx="4.5" fill="#ffffff" stroke="#0284c7" strokeWidth="1.35" />
            <rect x="4" y="4" width="32" height="15" rx="2" fill="#0b1b34" />
            <path d="M9 11L16 11M9 14.5L22 14.5" stroke="#38bdf8" strokeWidth="1.3" strokeLinecap="round" />
            <path d="M12 26L8 31H32L28 26" fill="#bae6fd" stroke="#0284c7" strokeWidth="1.1" />
            <text x="20" y="44" textAnchor="middle" fill="#1e3a5f" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
              {host.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

interface SimStep {
  prompt?: string;
  cmd?: string;
  outputs: Array<{ text: string; tone: 'ok' | 'info' | 'dim' }>;
}

const LIVE_SIM_SCENARIOS: SimStep[] = [
  {
    prompt: 'CORE-R1(config)#',
    cmd: 'interface GigabitEthernet0/1',
    outputs: [],
  },
  {
    prompt: 'CORE-R1(config-if)#',
    cmd: 'ip address 10.0.12.1 255.255.255.252',
    outputs: [],
  },
  {
    prompt: 'CORE-R1(config-if)#',
    cmd: 'no shutdown',
    outputs: [
      { text: '%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to up', tone: 'ok' },
      { text: '%LINEPROTO-5-UPDOWN: Line protocol on Gi0/1, changed state to up', tone: 'ok' },
    ],
  },
  {
    prompt: 'CORE-R1(config)#',
    cmd: 'router ospf 1',
    outputs: [],
  },
  {
    prompt: 'CORE-R1(config-router)#',
    cmd: 'network 10.0.12.0 0.0.0.3 area 0',
    outputs: [
      { text: '%OSPF-5-ADJCHG: Process 1, Nbr 10.0.0.2 on Gi0/1, LOADING to FULL', tone: 'info' },
    ],
  },
  {
    prompt: 'CORE-R1#',
    cmd: 'ping 10.0.12.2 repeat 5',
    outputs: [
      { text: 'Sending 5, 100-byte ICMP Echos to 10.0.12.2, timeout is 2 seconds:', tone: 'dim' },
      { text: '!!!!!  Success rate is 100 percent (5/5), round-trip min/avg/max = 1/1/2 ms', tone: 'ok' },
    ],
  },
  {
    prompt: 'SW-DIST-1#',
    cmd: 'show interfaces transceiver',
    outputs: [
      { text: 'Gi0/25   1000BASE-LX   Temp 34.2C   Tx -4.1 dBm   Rx -4.6 dBm   UP', tone: 'info' },
    ],
  },
  {
    prompt: 'SW-DIST-1#',
    cmd: 'show spanning-tree vlan 10 summary',
    outputs: [
      { text: 'VLAN0010  rapid-pvst  Root ID 24586  Gi0/1 FWD  Gi0/25 FWD', tone: 'ok' },
    ],
  },
  {
    prompt: 'CORE-R1#',
    cmd: 'show ephone registered',
    outputs: [
      { text: 'ephone-1  MAC:001A.2B3C.4D01  DN 1001  VLAN 20  REGISTERED (SCCP)', tone: 'info' },
      { text: 'ephone-2  MAC:001A.2B3C.4D02  DN 1002  VLAN 20  REGISTERED (SCCP)', tone: 'info' },
    ],
  },
];

interface RenderedTerminalLine {
  id: number;
  prompt?: string;
  text: string;
  tone: 'cmd' | 'ok' | 'info' | 'dim';
}

const MAX_VISIBLE_LINES = 7;

/**
 * Auto-executing live Cisco IOS CLI simulator terminal.
 * Continuously types commands character-by-character, streams execution output,
 * and smoothly rolls older lines upward inside a fixed-height viewport.
 */
export function LoginLiveTerminal() {
  const [history, setHistory] = useState<RenderedTerminalLine[]>([
    { id: 1, prompt: 'CORE-R1#', text: 'show ip interface brief', tone: 'cmd' },
    { id: 2, text: 'GigabitEthernet0/0   192.168.10.1   YES manual  up    up', tone: 'dim' },
    { id: 3, text: 'GigabitEthernet0/1   10.0.12.1      YES manual  up    up', tone: 'ok' },
    { id: 4, prompt: 'CORE-R1#', text: 'show ip ospf neighbor', tone: 'cmd' },
    { id: 5, text: '10.0.0.2   1   FULL/DR   00:00:34   10.0.12.2   Gi0/1', tone: 'info' },
  ]);
  const [typingPrompt, setTypingPrompt] = useState(LIVE_SIM_SCENARIOS[0]!.prompt ?? 'CORE-R1#');
  const [typingText, setTypingText] = useState('');
  const [executing, setExecuting] = useState(false);

  useEffect(() => {
    let stepIdx = 0;
    let charIdx = 0;
    let outIdx = 0;
    let phase: 'typing' | 'pause-exec' | 'output' | 'pause-next' = 'typing';
    let nextId = 10;
    let timerId = 0;
    let cancelled = false;

    const schedule = (ms: number, fn: () => void) => {
      timerId = window.setTimeout(() => {
        if (!cancelled) fn();
      }, ms);
    };

    const tick = () => {
      if (document.hidden) {
        schedule(400, tick);
        return;
      }
      const step = LIVE_SIM_SCENARIOS[stepIdx]!;
      const cmd = step.cmd ?? '';

      if (phase === 'typing') {
        setExecuting(false);
        setTypingPrompt(step.prompt ?? 'CORE-R1#');
        if (charIdx < cmd.length) {
          charIdx += 1;
          setTypingText(cmd.slice(0, charIdx));
          // Natural keyboard cadence (slightly faster for spaces/digits)
          const ch = cmd[charIdx - 1] ?? '';
          const delay = ch === ' ' ? 52 : 34 + ((charIdx * 17) % 24);
          schedule(delay, tick);
        } else {
          phase = 'pause-exec';
          schedule(260, tick);
        }
        return;
      }

      if (phase === 'pause-exec') {
        setExecuting(true);
        const committedLine: RenderedTerminalLine = {
          id: nextId++,
          prompt: step.prompt,
          text: cmd,
          tone: 'cmd',
        };
        setHistory((prev) => [...prev, committedLine].slice(-(MAX_VISIBLE_LINES - 1)));
        setTypingText('');
        outIdx = 0;
        if (step.outputs.length > 0) {
          phase = 'output';
          schedule(220, tick);
        } else {
          phase = 'pause-next';
          schedule(280, tick);
        }
        return;
      }

      if (phase === 'output') {
        const out = step.outputs[outIdx];
        if (out) {
          const outLine: RenderedTerminalLine = {
            id: nextId++,
            text: out.text,
            tone: out.tone,
          };
          setHistory((prev) => [...prev, outLine].slice(-(MAX_VISIBLE_LINES - 1)));
          outIdx += 1;
          schedule(outIdx < step.outputs.length ? 300 : 520, tick);
        } else {
          phase = 'pause-next';
          schedule(360, tick);
        }
        return;
      }

      // Advance to next scenario smoothly
      stepIdx = (stepIdx + 1) % LIVE_SIM_SCENARIOS.length;
      charIdx = 0;
      phase = 'typing';
      schedule(260, tick);
    };

    schedule(320, tick);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, []);

  return (
    <div className="auth-terminal" aria-hidden="true">
      <div className="auth-terminal-bar">
        <span className="auth-terminal-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="auth-terminal-title">ttyS0 · CORE-R1 · IOS CLI</span>
        <span className={`auth-terminal-badge${executing ? ' busy' : ''}`}>
          <span className="auth-live-dot" />
          LIVE SIM
        </span>
      </div>
      <div className="auth-terminal-body">
        {history.map((line) => (
          <div key={line.id} className={`auth-term-line ${line.tone}`}>
            {line.prompt && <span className="p">{line.prompt} </span>}
            <span>{line.text}</span>
          </div>
        ))}
        <div className="auth-term-line cmd active">
          <span className="p">{typingPrompt} </span>
          <span>{typingText}</span>
          <span className="auth-term-cursor" />
        </div>
      </div>
    </div>
  );
}
