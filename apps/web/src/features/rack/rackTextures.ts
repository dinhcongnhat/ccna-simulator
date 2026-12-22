import * as THREE from 'three';
import type { ProjectedDevice } from '@ccna-sim/contracts';

/**
 * Procedural canvas textures for the 3D rack: device faceplates, rails, blanking panels, cable
 * managers and floor tiles. Everything is drawn here (original, generic artwork, no vendor marks),
 * so the scene needs no downloaded assets. Port sockets are painted at the same anchor positions
 * the interactive port meshes use, so the picture and the hit targets always line up.
 */

const FONT = "'Inter', 'Be Vietnam Pro', system-ui, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, monospace";

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement, opts: { repeat?: [number, number]; anisotropy?: number } = {}): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = opts.anisotropy ?? 4;
  if (opts.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.needsUpdate = true;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + 255 * amount)));
  return `rgb(${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
}

/** Fine horizontal brushing over a metal surface. */
function brushed(ctx: CanvasRenderingContext2D, w: number, h: number, alpha = 0.05) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < h; y += 1) {
    ctx.fillStyle = `rgba(255,255,255,${(rnd() * alpha).toFixed(3)})`;
    ctx.fillRect(0, y, w, 1);
  }
}

/** A field of rounded vent slots inside a rectangle. */
function vents(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, px: number, color = 'rgba(0,0,0,0.55)') {
  const slotW = 1.6 * px;
  const slotH = Math.min(h * 0.8, 9 * px);
  const gap = 1.6 * px;
  ctx.fillStyle = color;
  const rows = Math.max(1, Math.floor(h / (slotH + gap)));
  const top = y + (h - rows * (slotH + gap) + gap) / 2;
  for (let r = 0; r < rows; r++) {
    for (let cx = x + gap; cx + slotW < x + w; cx += slotW + gap) {
      roundRect(ctx, cx, top + r * (slotH + gap), slotW, slotH, slotW / 2);
      ctx.fill();
    }
  }
}

/** Honeycomb perforation, as on server bezels and cabinet doors. */
function honeycomb(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color = 'rgba(0,0,0,0.6)') {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  const dx = r * 2.1;
  const dy = r * 1.82;
  for (let row = 0, cy = y + r; cy < y + h + r; row++, cy += dy) {
    for (let cx = x + (row % 2 ? dx / 2 : 0); cx < x + w + r; cx += dx) {
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        const px = cx + r * 0.78 * Math.cos(a);
        const py = cy + r * 0.78 * Math.sin(a);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  opts: { mono?: boolean; weight?: number; align?: CanvasTextAlign; baseline?: CanvasTextBaseline } = {},
) {
  ctx.font = `${opts.weight ?? 600} ${size}px ${opts.mono ? MONO : FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = opts.align ?? 'left';
  ctx.textBaseline = opts.baseline ?? 'middle';
  ctx.fillText(text, x, y);
}

/** Asset-tag sticker with the hostname, as data-centre staff label their gear. */
function assetTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, h: number, px: number) {
  ctx.font = `700 ${Math.round(h * 0.56)}px ${MONO}`;
  const w = ctx.measureText(text).width + 4 * px;
  roundRect(ctx, x, y, w, h, 0.8 * px);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.35)';
  ctx.lineWidth = Math.max(1, 0.25 * px);
  ctx.stroke();
  label(ctx, text, x + 2 * px, y + h / 2 + 0.2 * px, Math.round(h * 0.56), '#0b1b34', { mono: true, weight: 700 });
  return w;
}

const CATEGORY_NAME: Partial<Record<ProjectedDevice['category'], string>> = {
  router: 'ROUTER',
  firewall: 'FIREWALL',
  switch: 'SWITCH',
  server: 'SERVER',
  wlc: 'WLC',
  'patch-panel': 'PATCH PANEL',
  pdu: 'PDU',
};

/** Generic silkscreen line: category and port make-up, never a vendor model name. */
function modelLine(device: ProjectedDevice): string {
  const net = device.ports.filter((p) => p.role === 'network');
  const copper = net.filter((p) => p.connector !== 'sfp').length;
  const cages = (['sfp', 'sfp+', 'sfp28', 'qsfp28'] as const).map((c) => [net.filter((p) => p.connector === 'sfp' && (p.cage ?? 'sfp') === c).length, c.toUpperCase()] as const);
  const parts = [[copper, 'GE'] as const, ...cages].flatMap(([n, what]) => (n ? [`${n}×${what}`] : [])).join(' + ');
  return `${CATEGORY_NAME[device.category] ?? device.category.toUpperCase()}${parts ? ` · ${parts}` : ''}`;
}

export interface FaceplateSpec {
  device: ProjectedDevice;
  /** Face the texture is for: front ports are drawn on 'front', rear ports on 'rear'. */
  face: 'front' | 'rear';
  heightMm: number;
  quality: 'low' | 'high';
}

/** Stable key for memoizing a faceplate: only what changes the artwork. */
export function faceplateKey(s: FaceplateSpec): string {
  const d = s.device;
  const ports = d.ports
    .filter((p) => p.face === s.face)
    .map((p) => `${p.id}:${p.role}:${p.connector}:${p.anchorMm[0].toFixed(1)},${p.anchorMm[1].toFixed(1)}`)
    .join('|');
  return [d.id, d.category, d.hostname, d.chassisColor, d.accentColor, d.widthMm, s.heightMm, s.face, s.quality, ports].join('#');
}

/** Draws a device front or rear panel with sockets at the real port anchors. */
export function makeFaceplateTexture(s: FaceplateSpec): THREE.CanvasTexture {
  const { device, face } = s;
  const px = s.quality === 'high' ? 3.2 : 1.7; // canvas pixels per millimetre
  const W = Math.min(2048, device.widthMm * px);
  const scale = W / device.widthMm;
  const H = s.heightMm * scale;
  const [c, ctx] = canvas(W, H);
  const mm = (v: number) => v * scale;
  // Device-local mm (origin at the centre) to canvas pixels. The rear face is seen mirrored.
  const toX = (x: number) => (face === 'front' ? (x + device.widthMm / 2) * scale : (device.widthMm / 2 - x) * scale);
  const toY = (y: number) => (s.heightMm / 2 - y) * scale;

  const cat = device.category;
  const base = cat === 'patch-panel' || cat === 'cable-manager' || cat === 'blank-panel' || cat === 'pdu' ? '#16191e' : device.chassisColor;

  // Body: vertical gradient + brushing.
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, shade(base, 0.07));
  g.addColorStop(0.5, base);
  g.addColorStop(1, shade(base, -0.06));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  brushed(ctx, W, H, 0.045);
  // Top and bottom chamfer highlights.
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, 0, W, Math.max(1, mm(0.6)));
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, H - Math.max(1, mm(0.8)), W, Math.max(1, mm(0.8)));

  const ports = device.ports.filter((p) => p.face === face);
  const portBoxes = ports.map((p) => {
    const big = p.role === 'power';
    const sfp = p.connector === 'sfp';
    const w = big ? 22 : p.cage === 'qsfp28' ? 19 : 13;
    const h = big ? 15 : sfp ? 9 : 12;
    return { p, x: toX(p.anchorMm[0]), y: toY(p.anchorMm[1]), w: mm(w), h: mm(h), sfp, big };
  });

  // Port field: a recessed dark area around the data ports so groups read as one block.
  const data = portBoxes.filter((b) => !b.big && b.p.role !== 'console');
  if (data.length) {
    const minX = Math.min(...data.map((b) => b.x - b.w / 2)) - mm(3);
    const maxX = Math.max(...data.map((b) => b.x + b.w / 2)) + mm(3);
    const minY = Math.min(...data.map((b) => b.y - b.h / 2)) - mm(5.5);
    const maxY = Math.max(...data.map((b) => b.y + b.h / 2)) + mm(3.5);
    roundRect(ctx, minX, Math.max(mm(1), minY), maxX - minX, Math.min(H - mm(2), maxY) - Math.max(mm(1), minY), mm(1.2));
    ctx.fillStyle = 'rgba(5,8,12,0.55)';
    ctx.fill();
  }

  // Category artwork in the free areas.
  const leftFree = data.length ? Math.min(...data.map((b) => b.x - b.w / 2)) - mm(6) : W * 0.45;
  const rightStart = data.length ? Math.max(...data.map((b) => b.x + b.w / 2)) + mm(6) : W * 0.55;
  const tagH = Math.min(mm(7), H * 0.34);

  if (face === 'front') {
    if (cat === 'server') {
      // 2.5" drive carriers across the bezel, with honeycomb either side.
      const bays = 8;
      const bayW = mm(device.widthMm * 0.07);
      const bayH = H * 0.36;
      const startX = W * 0.22;
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < bays; i++) {
          const bx = startX + i * (bayW + mm(1.5));
          const by = H * 0.1 + row * (bayH + H * 0.08);
          roundRect(ctx, bx, by, bayW, bayH, mm(0.8));
          ctx.fillStyle = '#0d1117';
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ctx.fillRect(bx + mm(1), by + bayH * 0.72, bayW - mm(2), Math.max(1, mm(0.8)));
          vents(ctx, bx + mm(1), by + mm(1), bayW - mm(2), bayH * 0.55, scale * 0.6, 'rgba(255,255,255,0.08)');
        }
      }
      honeycomb(ctx, mm(26), H * 0.12, W * 0.22 - mm(30), H * 0.76, mm(2.2));
      honeycomb(
        ctx,
        startX + bays * (bayW + mm(1.5)) + mm(4),
        H * 0.12,
        W - (startX + bays * (bayW + mm(1.5))) - mm(30),
        H * 0.76,
        mm(2.2),
      );
    } else if (cat === 'patch-panel') {
      // Keystone numbers above each socket.
      portBoxes.forEach((b, i) =>
        label(ctx, String(i + 1), b.x, b.y - b.h / 2 - mm(2.6), Math.max(7, mm(2.6)), '#cbd5e1', { align: 'center', weight: 600 }),
      );
    } else if (cat === 'cable-manager') {
      // Brush strip with D-ring fingers.
      roundRect(ctx, mm(30), H * 0.28, W - mm(60), H * 0.44, mm(2));
      ctx.fillStyle = '#05070a';
      ctx.fill();
      for (let x = mm(36); x < W - mm(36); x += mm(1.2)) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x, H * 0.3, Math.max(1, mm(0.3)), H * 0.4);
      }
      for (let i = 0; i < 5; i++) {
        const x = mm(40) + ((W - mm(80)) / 4) * i;
        roundRect(ctx, x - mm(6), H * 0.08, mm(12), H * 0.84, mm(3));
        ctx.fillStyle = '#2b3038';
        ctx.fill();
      }
    } else if (cat === 'blank-panel') {
      vents(ctx, mm(30), H * 0.2, W - mm(60), H * 0.6, scale);
    } else if (cat === 'pdu') {
      label(ctx, 'PDU', mm(28), H / 2, Math.max(8, H * 0.32), '#e2e8f0', { weight: 800 });
    } else {
      // Network gear: ventilation in the free zones.
      if (leftFree - mm(60) > mm(20)) vents(ctx, mm(56), H * 0.18, leftFree - mm(60), H * 0.64, scale, 'rgba(0,0,0,0.45)');
      if (W - mm(28) - rightStart > mm(24)) vents(ctx, rightStart, H * 0.18, W - mm(28) - rightStart, H * 0.64, scale, 'rgba(0,0,0,0.45)');
    }

    // Model line and hostname tag at the left, behind the status LEDs (meshes sit at x = 18 mm).
    if (cat !== 'cable-manager' && cat !== 'blank-panel') {
      const model = modelLine(device);
      const textX = mm(26);
      if (H > mm(30)) {
        label(ctx, model, textX, H * 0.24, Math.max(8, mm(3.4)), 'rgba(241,245,249,0.85)', { weight: 600 });
        assetTag(ctx, device.hostname, textX, H * 0.42, tagH, scale);
      } else {
        const maxW = Math.max(mm(30), leftFree - textX - mm(4));
        ctx.save();
        ctx.beginPath();
        ctx.rect(textX, 0, maxW, H);
        ctx.clip();
        assetTag(ctx, device.hostname, textX, (H - tagH) / 2, tagH, scale);
        ctx.restore();
      }
      if (cat !== 'patch-panel' && cat !== 'pdu') {
        // Silk-screened legends for the two real status LEDs (power + system).
        label(ctx, 'PWR', mm(12.5), toY(0.005 * 1000) - 0.1, Math.max(6, mm(1.9)), 'rgba(226,232,240,0.7)', {
          align: 'right',
          weight: 700,
        });
        label(ctx, 'SYS', mm(12.5), toY(-0.006 * 1000), Math.max(6, mm(1.9)), 'rgba(226,232,240,0.7)', { align: 'right', weight: 700 });
      }
    }
    // Accent stripe along the top edge (vendor-neutral colour from the profile).
    if (cat !== 'blank-panel' && cat !== 'cable-manager') {
      ctx.fillStyle = device.accentColor;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(mm(20), mm(1.2), W - mm(40), Math.max(1, mm(0.9)));
      ctx.globalAlpha = 1;
    }
  } else {
    // Rear: fans and PSU blocks for active gear.
    if (cat !== 'patch-panel' && cat !== 'cable-manager' && cat !== 'blank-panel' && cat !== 'pdu') {
      const fanD = Math.min(H * 0.8, mm(38));
      const fans = Math.max(1, Math.min(4, Math.floor(device.widthMm / 120)));
      for (let i = 0; i < fans; i++) {
        const cx = W - mm(30) - i * (fanD + mm(8)) - fanD / 2;
        ctx.beginPath();
        ctx.arc(cx, H / 2, fanD / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#05070a';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = Math.max(1, mm(0.5));
        for (let r = fanD * 0.15; r < fanD / 2; r += fanD * 0.12) {
          ctx.beginPath();
          ctx.arc(cx, H / 2, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    if (H > mm(30))
      label(ctx, device.hostname, mm(20), H * 0.2, Math.max(8, mm(3.2)), 'rgba(241,245,249,0.75)', { mono: true, weight: 700 });
  }

  // Sockets under every port mesh on this face (the meshes add state colour and the LED).
  for (const b of portBoxes) {
    if (b.big) {
      // IEC C14 inlet.
      roundRect(ctx, b.x - b.w / 2 - mm(2), b.y - b.h / 2 - mm(2), b.w + mm(4), b.h + mm(4), mm(2));
      ctx.fillStyle = '#05070a';
      ctx.fill();
      continue;
    }
    // Metal shield frame around the socket.
    roundRect(ctx, b.x - b.w / 2 - mm(1), b.y - b.h / 2 - mm(1), b.w + mm(2), b.h + mm(2), mm(0.8));
    ctx.fillStyle = b.sfp ? '#9aa4b2' : '#7b8594';
    ctx.fill();
    roundRect(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, mm(0.5));
    ctx.fillStyle = '#020305';
    ctx.fill();
    if (!b.sfp) {
      // RJ45 latch notch.
      ctx.fillStyle = '#7b8594';
      ctx.fillRect(b.x - mm(2.5), b.y + b.h / 2 - mm(2.2), mm(5), mm(2.2));
    }
    if (b.p.role === 'console') {
      label(ctx, 'CON', b.x, b.y + b.h / 2 + mm(2.6), Math.max(6, mm(2.2)), '#7dd3fc', { align: 'center', weight: 800 });
    } else if (cat !== 'patch-panel' && data.length <= 52 * device.heightU) {
      const short = (b.p.nativeName ?? b.p.label).replace(/^[A-Za-z]+/, '').replace(/^0\//, '');
      label(ctx, short, b.x, b.y - b.h / 2 - mm(2.4), Math.max(6, mm(2)), 'rgba(226,232,240,0.75)', { align: 'center', weight: 600 });
    }
  }

  return toTexture(c, { anisotropy: s.quality === 'high' ? 8 : 2 });
}

/** One U of blanking panel; repeat vertically for multi-U gaps. */
export function makeBlankingTexture(): THREE.CanvasTexture {
  const px = 2.4;
  const W = 482.6 * px;
  const H = 44.45 * px;
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#2a2e35';
  ctx.fillRect(0, 0, W, H);
  brushed(ctx, W, H, 0.04);
  vents(ctx, 40 * px, H * 0.3, W - 80 * px, H * 0.4, px, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 0, W, 1.5);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(0, H - 2, W, 2);
  // Mounting holes in the ears.
  for (const x of [7 * px, W - 7 * px]) {
    ctx.beginPath();
    ctx.arc(x, H / 2, 2.6 * px, 0, Math.PI * 2);
    ctx.fillStyle = '#0a0b0d';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();
  }
  return toTexture(c, { repeat: [1, 1] });
}

/** Front rail strip: square cage-nut holes with a U number every unit. */
export function makeRailTexture(units: number): THREE.CanvasTexture {
  const pxPerU = 36;
  const W = 40;
  const H = Math.min(4096, units * pxPerU);
  const s = H / (units * pxPerU);
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#b8c0cb';
  ctx.fillRect(0, 0, W, H);
  brushed(ctx, W, H, 0.12);
  for (let u = 0; u < units; u++) {
    const top = H - (u + 1) * pxPerU * s;
    // Three holes per U (EIA-310 pattern), square cage-nut openings.
    for (const f of [0.18, 0.5, 0.82]) {
      ctx.fillStyle = '#20252c';
      ctx.fillRect(W * 0.58, top + pxPerU * s * f - 3 * s, 7 * s + 1, 7 * s + 1);
    }
    ctx.fillStyle = 'rgba(15,23,42,0.35)';
    ctx.fillRect(0, top, W, Math.max(1, s));
    label(ctx, String(u + 1), W * 0.32, top + (pxPerU * s) / 2, Math.max(8, 13 * s), '#1e293b', { align: 'center', weight: 800 });
  }
  return toTexture(c, { anisotropy: 4 });
}

/** Vertical finger-duct cable manager face. */
export function makeDuctTexture(units: number): THREE.CanvasTexture {
  const W = 48;
  const H = Math.min(2048, units * 24);
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#0c0e11';
  ctx.fillRect(0, 0, W, H);
  const step = H / units;
  for (let i = 0; i < units; i++) {
    roundRect(ctx, 6, i * step + step * 0.2, W - 12, step * 0.6, 3);
    ctx.fillStyle = '#1d2128';
    ctx.fill();
  }
  return toTexture(c);
}

/** 600 mm raised-floor tile; `perforated` for cold-aisle tiles in front of the racks. */
export function makeFloorTileTexture(dark: boolean, perforated = false): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const base = dark ? '#0f1f38' : '#dde3ea';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  // Subtle speckle of a laminate tile.
  let seed = perforated ? 11 : 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = dark ? `rgba(255,255,255,${rnd() * 0.035})` : `rgba(0,0,0,${rnd() * 0.035})`;
    ctx.fillRect(rnd() * S, rnd() * S, 2, 2);
  }
  if (perforated) {
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.55)' : 'rgba(40,48,60,0.55)';
    for (let y = 22; y < S - 16; y += 11) for (let x = 22; x < S - 16; x += 11) ctx.fillRect(x, y, 6, 6);
  }
  // Seams.
  ctx.strokeStyle = dark ? 'rgba(0,0,0,0.6)' : 'rgba(90,104,122,0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, S - 3, S - 3);
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 1;
  ctx.strokeRect(4, 4, S - 8, S - 8);
  return toTexture(c, { repeat: [1, 1], anisotropy: 8 });
}

/** Perforated steel for cabinet side vents / door-less frames. */
export function makePerforatedTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = '#435269';
  ctx.fillRect(0, 0, S, S);
  honeycomb(ctx, 0, 0, S, S, 7, '#141c26');
  return toTexture(c, { repeat: [1, 1] });
}
