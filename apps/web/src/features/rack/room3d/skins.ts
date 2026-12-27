import * as THREE from 'three';
import type { ProjectedDevice, ProjectedPort, Rack } from '@ccna-sim/contracts';
import { UNIT_HEIGHT_MM } from '@ccna-sim/lab-domain';
import { GEAR_WIDTH, gearHeight, socketSize } from './scene';

/**
 * The pictures on the hardware: faceplates, rails, headers and wood. All drawn here
 * (original, generic artwork, no vendor marks), so the room needs no downloaded assets. Sockets
 * are painted where the pointer looks for them: both go by the same anchors.
 */

const FONT = "'Cnet Home', system-ui, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, monospace";

type Ctx = CanvasRenderingContext2D;

export function sheet(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  return [c, c.getContext('2d')!];
}
export function texture(c: HTMLCanvasElement, anisotropy = 4): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
export function plate(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  ctx.fillStyle = fill;
  ctx.fill();
}
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + 255 * amount)));
  return `rgb(${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
}
/** The same grain every time. */
export function grain(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
function brushed(ctx: Ctx, x: number, y: number, w: number, h: number, strength: number) {
  const next = grain(7);
  for (let k = 0; k < h; k++) {
    ctx.fillStyle = `rgba(255,255,255,${(next() * strength).toFixed(3)})`;
    ctx.fillRect(x, y + k, w, 1);
  }
}
/** Rows of rounded slots. */
function vents(ctx: Ctx, x: number, y: number, w: number, h: number, px: number, color = 'rgba(0,0,0,0.5)') {
  const [slot, gap] = [1.7 * px, 1.7 * px];
  const tall = Math.min(h * 0.8, 9 * px);
  const rows = Math.max(1, Math.floor(h / (tall + gap)));
  const top = y + (h - rows * (tall + gap) + gap) / 2;
  for (let r = 0; r < rows; r++) for (let cx = x + gap; cx + slot < x + w; cx += slot + gap) plate(ctx, cx, top + r * (tall + gap), slot, tall, slot / 2, color);
}
function honeycomb(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color = 'rgba(0,0,0,0.6)') {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  for (let row = 0, cy = y + r; cy < y + h + r; row++, cy += r * 1.82) {
    for (let cx = x + (row % 2 ? r * 1.05 : 0); cx < x + w + r; cx += r * 2.1) {
      ctx.beginPath();
      for (let k = 0; k < 6; k++) ctx.lineTo(cx + r * 0.78 * Math.cos((Math.PI / 3) * k + Math.PI / 6), cy + r * 0.78 * Math.sin((Math.PI / 3) * k + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}
function words(ctx: Ctx, text: string, x: number, y: number, size: number, color: string, { mono = false, weight = 600, align = 'left' as CanvasTextAlign } = {}) {
  ctx.font = `${weight} ${size}px ${mono ? MONO : FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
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
/** What it is and which ports it has, never the model name of a vendor. */
function modelLine(device: ProjectedDevice): string {
  const net = device.ports.filter((p) => p.role === 'network');
  const cages = (['sfp', 'sfp+', 'sfp28', 'qsfp28'] as const).map((c) => [net.filter((p) => p.connector === 'sfp' && (p.cage ?? 'sfp') === c).length, c.toUpperCase()] as const);
  const parts = [[net.filter((p) => p.connector !== 'sfp').length, 'GE'] as const, ...cages].flatMap(([n, what]) => (n ? [`${n}×${what}`] : []));
  return [CATEGORY_NAME[device.category] ?? device.category.toUpperCase(), parts.join(' + ')].filter(Boolean).join(' · ');
}

export const isPassive = (d: ProjectedDevice) => d.category === 'patch-panel' || d.category === 'cable-manager' || d.category === 'blank-panel';
/** How large the fans at the back are, in mm. */
export const fanSize = (high: number) => Math.min(high * 0.82, 38);
/** Where the fans are, from the middle of the device: three beside each other, or as many as fit between its rear sockets. */
export function fanSpots(device: ProjectedDevice): number[] {
  const wide = fanSize(gearHeight(device.heightU) * 1000) * 1.12 + 3;
  const taken = device.ports
    .filter((p) => p.face === 'rear')
    .map((p) => {
      const half = socketSize(p, true)[0] * 500 + (p.role === 'stack' ? 9 : p.role === 'power' ? 20 : 6);
      return [p.anchorMm[0] - half, p.anchorMm[0] + half] as const;
    })
    .sort((a, b) => a[0] - b[0]);
  const free = (x: number) => taken.every(([a, b]) => x + wide / 2 <= a || x - wide / 2 >= b);
  const usual = [-76, -24, 28];
  if (usual.every(free)) return usual;
  const edge = device.widthMm / 2 - 8;
  let best: readonly [number, number] = [0, 0];
  let from = -edge;
  for (const [a, b] of [...taken, [edge, edge] as const]) {
    if (a - from > best[1] - best[0]) best = [from, a];
    from = Math.max(from, b);
  }
  const n = Math.min(3, Math.floor((best[1] - best[0]) / wide));
  const middle = (best[0] + best[1]) / 2;
  return Array.from({ length: n }, (_, i) => middle + (i - (n - 1) / 2) * wide);
}

/** Lamps for power and system stand here, in mm from the middle of the front. */
export const STATUS_LAMPS = { x: -201, power: 5.4, system: -5.4 } as const;

/** Only what changes the picture: a skin is drawn again when its key does. */
export function skinKey(d: ProjectedDevice, px: number): string {
  const ports = d.ports.map((p) => `${p.id}:${p.role}:${p.connector}:${p.cage ?? ''}:${p.face}:${p.supported}:${p.nativeName ?? p.label}:${p.anchorMm[0].toFixed(1)},${p.anchorMm[1].toFixed(1)}`);
  return [d.category, d.hostname, d.stack?.number ?? '', d.chassisColor, d.accentColor, d.widthMm, d.heightU, px, ...ports].join('|');
}

/** Share of the skin taken by the front, by a band of plain metal for the sides, and by the rear. */
export const SKIN = { front: 16 / 33, band: 1 / 33 } as const;

/** Front, sides and rear of a device in one picture. */
export function paintSkin(device: ProjectedDevice, px: number): THREE.CanvasTexture {
  const wide = GEAR_WIDTH * 1000;
  const high = gearHeight(device.heightU) * 1000;
  const [W, H] = [wide * px, high * px];
  const [c, ctx] = sheet(W, (H * 33) / 16);
  const base = isPassive(device) || device.category === 'pdu' ? '#171b22' : device.chassisColor;
  ctx.fillStyle = shade(base, 0.03);
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  paintFace(ctx, device, 'front', wide, high, px, base);
  ctx.restore();
  ctx.save();
  ctx.translate(0, (H * 17) / 16);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  paintFace(ctx, device, 'rear', wide, high, px, base);
  ctx.restore();
  return texture(c, px > 2 ? 8 : 2);
}

function paintFace(ctx: Ctx, device: ProjectedDevice, face: 'front' | 'rear', wide: number, high: number, px: number, base: string) {
  const [W, H] = [wide * px, high * px];
  const mm = (v: number) => v * px;
  const front = face === 'front';
  // From the middle of the device to the picture. The rear is seen the other way round.
  const X = (x: number) => (wide / 2 + (front ? x : -x)) * px;
  const Y = (y: number) => (high / 2 - y) * px;
  const cat = device.category;
  const half = device.widthMm / 2;

  const sheen = ctx.createLinearGradient(0, 0, 0, H);
  sheen.addColorStop(0, shade(base, 0.1));
  sheen.addColorStop(0.12, shade(base, 0.045));
  sheen.addColorStop(0.6, base);
  sheen.addColorStop(1, shade(base, -0.05));
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);
  brushed(ctx, 0, 0, W, H, 0.04);
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(0, 0, W, Math.max(1, mm(0.5)));
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.fillRect(0, H - Math.max(1, mm(0.7)), W, Math.max(1, mm(0.7)));

  if (front) {
    // The ears: a fold, a slot and a screw in it.
    for (const side of [-1, 1]) {
      const seam = X(side * half);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(seam - mm(0.35), 0, mm(0.7), H);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(seam + side * mm(0.8) - mm(0.2), 0, mm(0.4), H);
      const rows = device.heightU > 1 ? [high / 2 - 14, -high / 2 + 14] : [0];
      for (const y of rows) {
        plate(ctx, X(side * 232.6) - mm(5), Y(y) - mm(3.4), mm(10), mm(6.8), mm(3.4), '#05070a');
        ctx.beginPath();
        ctx.arc(X(side * 232.6), Y(y), mm(3.1), 0, Math.PI * 2);
        const steel = ctx.createLinearGradient(0, Y(y) - mm(3), 0, Y(y) + mm(3));
        steel.addColorStop(0, '#eef3f8');
        steel.addColorStop(1, '#77828f');
        ctx.fillStyle = steel;
        ctx.fill();
        ctx.fillStyle = '#2a323c';
        ctx.fillRect(X(side * 232.6) - mm(1.7), Y(y) - mm(0.35), mm(3.4), mm(0.7));
        ctx.fillRect(X(side * 232.6) - mm(0.35), Y(y) - mm(1.7), mm(0.7), mm(3.4));
      }
    }
  }

  const ports = device.ports.filter((p) => p.face === face);
  const at = (p: ProjectedPort) => {
    const [w, h] = socketSize(p, true);
    return { p, x: X(p.anchorMm[0]), y: Y(p.anchorMm[1]), w: mm(w * 1000), h: mm(h * 1000) };
  };
  const sockets = ports.map(at);
  const data = sockets.filter(({ p }) => p.role !== 'power' && p.role !== 'console');

  // Ports sit in one dark field, so they read as a block.
  if (data.length) {
    const edge = (f: (b: (typeof data)[number]) => number, pick: typeof Math.min) => pick(...data.map(f));
    const [x0, x1] = [edge((b) => b.x - b.w / 2, Math.min) - mm(3), edge((b) => b.x + b.w / 2, Math.max) + mm(3)];
    const [y0, y1] = [Math.max(mm(1.4), edge((b) => b.y - b.h / 2, Math.min) - mm(6)), Math.min(H - mm(1.4), edge((b) => b.y + b.h / 2, Math.max) + mm(3.4))];
    plate(ctx, x0, y0, x1 - x0, y1 - y0, mm(1.4), 'rgba(3,6,10,0.62)');
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = Math.max(1, mm(0.25));
    ctx.stroke();
  }
  const left = data.length ? Math.min(...data.map((b) => b.x - b.w / 2)) - mm(6) : W * 0.45;
  const right = data.length ? Math.max(...data.map((b) => b.x + b.w / 2)) + mm(6) : W * 0.55;
  const inner = X(front ? -half : half);
  const outer = X(front ? half : -half);

  if (front) {
    if (cat === 'server') {
      const [bays, bayW, bayH] = [8, mm(device.widthMm * 0.07), H * 0.36];
      const start = inner + (outer - inner) * 0.2;
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < bays; i++) {
          const [x, y] = [start + i * (bayW + mm(1.5)), H * 0.1 + row * (bayH + H * 0.08)];
          plate(ctx, x, y, bayW, bayH, mm(0.8), '#0b0f15');
          ctx.fillStyle = 'rgba(255,255,255,0.13)';
          ctx.fillRect(x + mm(1), y + bayH * 0.72, bayW - mm(2), Math.max(1, mm(0.8)));
          vents(ctx, x + mm(1), y + mm(1), bayW - mm(2), bayH * 0.55, px * 0.6, 'rgba(255,255,255,0.08)');
        }
      }
      const end = start + bays * (bayW + mm(1.5));
      honeycomb(ctx, inner + mm(4), H * 0.12, start - inner - mm(8), H * 0.76, mm(2.2));
      honeycomb(ctx, end + mm(4), H * 0.12, outer - end - mm(8), H * 0.76, mm(2.2));
    } else if (cat === 'patch-panel') {
      sockets.forEach((b, i) => words(ctx, String(i + 1), b.x, b.y - b.h / 2 - mm(2.8), Math.max(7, mm(2.8)), '#dbe4ee', { align: 'center' }));
    } else if (cat === 'cable-manager') {
      plate(ctx, inner + mm(10), H * 0.26, outer - inner - mm(20), H * 0.48, mm(2), '#040609');
      for (let x = inner + mm(14); x < outer - mm(14); x += mm(1.2)) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x, H * 0.29, Math.max(1, mm(0.3)), H * 0.42);
      }
      for (let i = 0; i < 5; i++) plate(ctx, inner + mm(18) + ((outer - inner - mm(36)) / 4) * i - mm(6), H * 0.08, mm(12), H * 0.84, mm(3), '#2b323c');
    } else if (cat === 'blank-panel') {
      vents(ctx, inner + mm(10), H * 0.2, outer - inner - mm(20), H * 0.6, px);
    } else if (cat === 'pdu') {
      words(ctx, 'PDU', inner + mm(8), H / 2, Math.max(8, H * 0.32), '#e2e8f0', { weight: 800 });
    } else {
      if (left - inner - mm(58) > mm(16)) vents(ctx, inner + mm(54), H * 0.2, left - inner - mm(56), H * 0.6, px, 'rgba(0,0,0,0.42)');
      if (outer - mm(6) - right > mm(24)) vents(ctx, right, H * 0.2, outer - mm(6) - right, H * 0.6, px, 'rgba(0,0,0,0.42)');
    }

    if (cat !== 'cable-manager' && cat !== 'blank-panel' && cat !== 'patch-panel' && cat !== 'pdu') {
      const lampX = X(STATUS_LAMPS.x);
      for (const [text, y] of [['PWR', STATUS_LAMPS.power], ['SYS', STATUS_LAMPS.system]] as const) {
        words(ctx, text, lampX - mm(3.4), Y(y), Math.max(6, mm(2.3)), 'rgba(226,232,240,0.78)', { align: 'right', weight: 700 });
        plate(ctx, lampX - mm(1.5), Y(y) - mm(1.5), mm(3), mm(3), mm(1.5), '#05080c');
      }
    }
    if (cat !== 'cable-manager' && cat !== 'blank-panel') {
      // The name on a white sticker, as people who run a data center label their gear.
      const plain = cat !== 'patch-panel' && cat !== 'pdu';
      let x = X(plain ? STATUS_LAMPS.x + 6 : cat === 'pdu' ? -half + 34 : -half + 5);
      // Where the ports begin right beside the lamps, the name goes to the widest gap further on, or on the strip below them.
      const crowded = plain && left - x < mm(34);
      let end = left;
      if (crowded) {
        const cols = [...sockets].sort((a, b) => a.x - b.x);
        let wide = mm(38);
        let after = cols[0]!.x + cols[0]!.w / 2;
        for (const b of cols) {
          const gap = b.x - b.w / 2 - after;
          if (gap > wide) [wide, x, end] = [gap, after + mm(6), b.x - b.w / 2 - mm(2)];
          after = Math.max(after, b.x + b.w / 2);
        }
        if (outer - after - mm(8) > wide) [x, end] = [after + mm(6), outer - mm(6)];
      }
      const strip = crowded && end === left;
      const tall = mm(strip ? 5.2 : plain ? 11 : 8.4);
      const size = Math.round(tall * 0.68);
      ctx.font = `700 ${size}px ${MONO}`;
      const roomy = high > 60;
      const digit = device.stack ? mm(strip ? 7 : 11) : 0;
      const most = Math.max(mm(32), end - x - mm(4) - digit);
      const w = Math.min(most, ctx.measureText(device.hostname).width + mm(5));
      const y = strip ? H - tall - mm(1.3) : roomy ? H * 0.4 : cat === 'patch-panel' ? H - tall - mm(3) : (H - tall) / 2 + mm(1.6);
      plate(ctx, x, y, w, tall, mm(1), '#f4f8fc');
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, tall);
      ctx.clip();
      words(ctx, device.hostname, x + mm(2.5), y + tall / 2 + mm(0.2), size, '#0b1b34', { mono: true, weight: 700 });
      ctx.restore();
      if (device.stack) {
        // The number of the member, lit in green the way real switches show it.
        plate(ctx, x + w + mm(1.6), y, mm(strip ? 5 : 8), tall, mm(0.8), '#04080c');
        words(ctx, String(device.stack.number), x + w + mm(strip ? 4.1 : 5.6), y + tall / 2 + mm(0.2), tall * 0.8, '#4dff88', { mono: true, weight: 800, align: 'center' });
      }
      const line = modelLine(device);
      ctx.font = `650 ${Math.max(7, mm(roomy ? 3.4 : 2.7))}px ${FONT}`;
      if (plain && !strip && ctx.measureText(line).width < Math.max(mm(34), end - x)) words(ctx, line, x, roomy ? H * 0.24 : mm(8.2), Math.max(7, mm(roomy ? 3.4 : 2.7)), 'rgba(233,240,247,0.82)', { weight: 650 });
      ctx.fillStyle = device.accentColor;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(inner + mm(4), mm(1.5), outer - inner - mm(8), Math.max(1, mm(1)));
      ctx.globalAlpha = 1;
    }
  } else {
    if (!isPassive(device) && cat !== 'pdu') {
      // The case is open for the air between everything else.
      const spots = fanSpots(device);
      const busy = [...sockets.map((b) => [b.x - b.w / 2 - mm(b.p.role === 'power' ? 20 : 9), b.x + b.w / 2 + mm(b.p.role === 'power' ? 20 : 9)] as const), ...spots.map((x) => [X(x) - mm(24), X(x) + mm(24)] as const)].sort((a, b) => a[0] - b[0]);
      let at = X(half) + mm(8);
      for (const [a, b] of [...busy, [X(-half) - mm(8), 0] as const]) {
        if (a - at > mm(13)) honeycomb(ctx, at, H * 0.24, a - at, H * 0.56, mm(1.9), 'rgba(0,0,0,0.5)');
        at = Math.max(at, b);
      }
      const fan = mm(fanSize(high));
      for (const spot of spots) {
        const cx = X(spot);
        plate(ctx, cx - fan * 0.56, H / 2 - fan / 2 - mm(1), fan * 1.12, fan + mm(2), mm(1.5), 'rgba(0,0,0,0.45)');
        ctx.beginPath();
        ctx.arc(cx, H / 2, fan / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#04070b';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.17)';
        ctx.lineWidth = Math.max(1, mm(0.5));
        for (let r = fan * 0.15; r < fan / 2; r += fan * 0.12) {
          ctx.beginPath();
          ctx.arc(cx, H / 2, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    if (cat !== 'cable-manager' && cat !== 'blank-panel') words(ctx, device.hostname, X(half) + mm(6), mm(7), Math.max(8, mm(3.4)), 'rgba(241,245,249,0.82)', { mono: true, weight: 700 });
  }

  for (const { p, x, y, w, h } of sockets) {
    if (p.role === 'power') {
      if (!front && cat !== 'pdu') powerBay(ctx, x, H, px);
      plate(ctx, x - w / 2 - mm(2), y - h / 2 - mm(2), w + mm(4), h + mm(4), mm(2), '#04070b');
      plate(ctx, x - w / 2, y - h / 2, w, h, mm(2.4), '#11161d');
      for (const pin of [-1, 0, 1]) plate(ctx, x + pin * mm(5) - mm(0.8), y - (pin ? -mm(0.4) : mm(4)), mm(1.6), mm(4), mm(0.4), '#8b96a3');
      continue;
    }
    if (p.role === 'stack') {
      for (const side of [-1, 1]) plate(ctx, x + side * (w / 2 + mm(4)) - mm(2.6), y - mm(2.6), mm(5.2), mm(5.2), mm(2.6), '#5b6877');
      plate(ctx, x - w / 2 - mm(1.1), y - h / 2 - mm(1.1), w + mm(2.2), h + mm(2.2), mm(1.4), '#c3ccd6');
      plate(ctx, x - w / 2, y - h / 2, w, h, mm(0.8), '#020407');
      for (const row of [-1, 1]) for (let i = 0; i < 22; i++) {
        ctx.fillStyle = '#d9a441';
        ctx.fillRect(x + mm((i - 10.5) * 1.18) - mm(0.3), y + mm(row * 1.7) - mm(0.8), mm(0.6), mm(1.6));
      }
      plate(ctx, x - w / 2 + mm(0.4), y - h / 2 - mm(4.4), mm(2.4), mm(1.5), mm(0.4), '#05080c');
      words(ctx, p.label, x + mm(1.4), y - h / 2 - mm(3.6), Math.max(6, mm(2.7)), '#dbe7f2', { align: 'center', weight: 800 });
      continue;
    }
    const fiber = p.connector === 'sfp';
    const rim = p.role === 'console' ? '#5cc4ee' : fiber ? '#a9b5c3' : '#8a95a4';
    plate(ctx, x - w / 2 - mm(0.9), y - h / 2 - mm(0.9), w + mm(1.8), h + mm(1.8), mm(0.9), rim);
    plate(ctx, x - w / 2, y - h / 2, w, h, mm(0.5), '#020407');
    if (!p.supported) {
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = mm(0.8);
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y - h / 2);
      ctx.lineTo(x + w / 2, y + h / 2);
      ctx.stroke();
    } else if (fiber) {
      ctx.fillStyle = 'rgba(169,181,195,0.35)';
      ctx.fillRect(x - w / 2 + mm(1), y - h / 2 + mm(1), w - mm(2), mm(0.7));
    } else {
      // The notch for the latch below, the eight contacts above.
      ctx.fillStyle = rim;
      ctx.fillRect(x - mm(2.6), y + h / 2 - mm(2.3), mm(1), mm(2.3));
      ctx.fillRect(x + mm(1.6), y + h / 2 - mm(2.3), mm(1), mm(2.3));
      ctx.fillStyle = '#d9a441';
      for (let i = 0; i < 8; i++) ctx.fillRect(x + mm((i - 3.5) * 1.23) - mm(0.26), y - h / 2 + mm(0.9), mm(0.52), mm(3));
    }
    if (p.role === 'console') words(ctx, 'CONSOLE', x, y + h / 2 + mm(3), Math.max(6, mm(2.1)), '#8fdcff', { align: 'center', weight: 800 });
    else if (cat !== 'patch-panel') {
      if (p.role === 'network') plate(ctx, x - w / 2 + mm(0.4), y - h / 2 - mm(3), mm(2.4), mm(1.5), mm(0.4), '#05080c');
      const short = (p.nativeName ?? p.label).replace(/^[A-Za-z]+/, '').replace(/^0\//, '');
      words(ctx, short, x + mm(0.8), y - h / 2 - mm(2.5), Math.max(6, mm(2.3)), 'rgba(233,240,247,0.86)', { align: 'center', weight: 650 });
    }
  }
}

/** A power supply that can be pulled out: its own plate with holes for the air, a handle and a lamp. */
function powerBay(ctx: Ctx, x: number, H: number, px: number) {
  const mm = (v: number) => v * px;
  const [left, wide] = [x - mm(20), mm(40)];
  plate(ctx, left, mm(2.4), wide, H - mm(4.8), mm(1.4), 'rgba(255,255,255,0.09)');
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(1, mm(0.5));
  ctx.stroke();
  honeycomb(ctx, left + mm(2), mm(4), wide - mm(4), mm(6), mm(1.2), 'rgba(0,0,0,0.55)');
}

/** Numbers and holes of the rails, the left rail beside the right one, unit 1 at the bottom. */
export function paintRails(units: number, high: boolean): THREE.CanvasTexture {
  const tall = Math.floor((high ? 4096 : 2048) / units);
  const px = tall / UNIT_HEIGHT_MM;
  const W = RAIL.width * px;
  const [c, ctx] = sheet(W * 2, tall * units);
  ctx.fillStyle = '#b4bfcc';
  ctx.fillRect(0, 0, c.width, c.height);
  brushed(ctx, 0, 0, c.width, c.height, 0.16);
  for (const side of [0, 1]) {
    // Holes on the inside, numbers on the outside where the ears of a device leave them free.
    const x0 = side * W;
    const hole = side ? (RAIL.holeFromInside - 0) * px : W - RAIL.holeFromInside * px;
    const digits = side ? W - RAIL.numbers * 0.5 * px : RAIL.numbers * 0.5 * px;
    ctx.fillStyle = '#10161e';
    ctx.fillRect(x0 + (side ? W - RAIL.numbers * px : 0), 0, RAIL.numbers * px, c.height);
    for (let u = 0; u < units; u++) {
      const top = c.height - (u + 1) * tall;
      for (const f of [0.143, 0.5, 0.857]) plate(ctx, x0 + hole - 4.6 * px, top + tall * f - 4.6 * px, 9.2 * px, 9.2 * px, 0.8 * px, '#141a22');
      ctx.fillStyle = 'rgba(8,14,24,0.55)';
      ctx.fillRect(x0, top, W, Math.max(1, px * 0.5));
      words(ctx, String(u + 1), x0 + digits, top + tall / 2, 9.4 * px, (u + 1) % 5 ? '#a9bbcf' : '#f1f7ff', { align: 'center', weight: 750 });
    }
  }
  return texture(c, 8);
}
/** The rail in mm: how wide, how far its holes are from the inside, and the strip with the numbers. */
export const RAIL = { inside: 222, width: 35, holeFromInside: 10.6, numbers: 14.5 } as const;

/** One row for each rack: its name on the left, the units in use on the right. */
export function paintHeaders(rows: readonly { label: string; used: string }[], wideMm: number, highMm: number): THREE.CanvasTexture {
  const px = rows.length > 8 ? 1.2 : 2.6;
  const [w, h] = [wideMm * px, highMm * px];
  const [c, ctx] = sheet(w, h * Math.max(1, rows.length));
  rows.forEach(({ label, used }, i) => {
    const y = h * (i + 0.5);
    words(ctx, label, 6 * px, y, highMm * 0.72 * px, '#f1f7ff', { weight: 750 });
    words(ctx, used, w - 6 * px, y, highMm * 0.6 * px, '#7cc7f5', { align: 'right', weight: 650 });
  });
  return texture(c, 4);
}
export const usedUnits = (rack: Rack, devices: readonly ProjectedDevice[]) => devices.reduce((sum, d) => sum + (d.placement?.rackId === rack.id ? d.placement.heightU : 0), 0);

/** Raised floor: tiles of 600 mm. */
export function paintWood(dark: boolean): THREE.CanvasTexture {
  const [W, H] = [1024, 256];
  const [c, ctx] = sheet(W, H);
  ctx.fillStyle = dark ? '#74573f' : '#c9a57d';
  ctx.fillRect(0, 0, W, H);
  const next = grain(19);
  for (let i = 0; i < 230; i++) {
    const y = next() * H;
    const bend = (next() - 0.5) * 16;
    ctx.strokeStyle = next() > 0.5 ? `rgba(35,18,6,${(next() * 0.2).toFixed(3)})` : `rgba(255,222,180,${(next() * 0.11).toFixed(3)})`;
    ctx.lineWidth = 0.6 + next() * 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(W * 0.3, y + bend, W * 0.7, y - bend, W, y);
    ctx.stroke();
  }
  const t = texture(c, 8);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
