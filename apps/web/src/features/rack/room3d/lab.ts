import * as THREE from 'three';
import type { Footprint } from '@ccna-sim/lab-domain';
import type { Box } from './gpu';
import { grain, plate, sheet, texture } from './skins';
import { WALL } from './noc';
import { Solid } from './solid';

/**
 * The room itself, furnished as a network lab: a wall with windows on the server hall and a wall
 * of screens (see `VideoWall`), air conditioners, cable trays, a raised floor and lines of light on
 * the ceiling. All of it is drawn here once and never moves, so it costs next to nothing while the
 * picture moves.
 */

export const ROOM_HIGH = 3.9;
export interface Walls {
  left: number;
  right: number;
  back: number;
  front: number;
}
/** From wall to wall in whole metres: moving something about does not move the walls each time. */
export const wallsOf = (f: Footprint): Walls => ({ left: Math.floor(f.left / 1000), right: Math.ceil(f.right / 1000), back: Math.floor(f.back / 500) / 2 - 0.5, front: Math.ceil(f.front / 500) / 2 + 0.5 });

/** The wall of screens on the wall at the back: its middle and size in metres. */
export function wallScreens({ left, right, back }: Walls): { x: number; y: number; z: number; w: number; h: number } {
  const w = Math.min(6.4, (right - left) * 0.46);
  return { x: (left + right) / 2, y: 2.52, z: back + 0.09, w, h: (w * WALL.h) / WALL.w };
}
/** What the rest of that wall has, from the screens to both sides: slats, a window, slats, a window, as far as it goes. */
function besides(wide: number): { slat: readonly [number, number]; glass?: readonly [number, number] }[] {
  const half = wide / 2;
  const out = [];
  for (let from = Math.min(6.4, wide * 0.46) / 2 + 0.3; from < half - 0.8; from += 4.8) {
    const [slat, glass] = [Math.min(1.08, half - from - 0.1), Math.min(3.2, half - from - 1.5)];
    out.push({ slat: [from, slat] as const, ...(glass > 1 ? { glass: [from + 1.32, glass] as const } : {}) });
  }
  return out;
}
/** How high the middle of an air conditioner hangs. */
export const COOLER_HUNG = 2.98;
/** Air conditioners high on the walls: beside the screens, and at both sides of the room. */
export function coolers({ left, right, back, front }: Walls): { at: readonly [number, number, number]; yaw: number }[] {
  const { x, w } = wallScreens({ left, right, back, front });
  const deep = front - back;
  const at = deep > 7 ? [0.3, 0.7] : [0.5];
  return [
    ...[-1, 1].map((side) => ({ at: [x + side * (w / 2 + 0.84), COOLER_HUNG, back] as const, yaw: 0 })),
    ...at.flatMap((k) => [
      { at: [left, COOLER_HUNG, back + deep * k] as const, yaw: Math.PI / 2 },
      { at: [right, COOLER_HUNG, back + deep * k] as const, yaw: -Math.PI / 2 },
    ]),
  ];
}

type Ctx = CanvasRenderingContext2D;
/** Sharp enough for a wall three metres behind what is looked at. */
const PX_PER_M = 230;
const MOST_PX = 4096;

const LOOK = {
  light: { top: '#f8fafc', middle: '#eaeff5', low: '#d3dce7', foot: '#8595a8', seam: 'rgba(96,116,142,0.32)', edge: 'rgba(255,255,255,0.95)', slat: '#c4cfdc', slot: '#8fa1b6', frame: '#5b6b7f', hall: ['#6d87a4', '#93abc4'], rack: '#3f536b', rackEdge: '#7b93ad', glass: 0.2, screen: ['#0f2442', '#18355e'], ink: '#46647f', led: '#2b8cff', wash: 'rgba(255,255,255,0.9)' },
  dark: { top: '#122239', middle: '#14263f', low: '#0f1d32', foot: '#050b16', seam: 'rgba(1,5,12,0.75)', edge: 'rgba(120,165,220,0.13)', slat: '#1a2f4d', slot: '#091424', frame: '#24384f', hall: ['#050c18', '#0b1a30'], rack: '#0a1220', rackEdge: '#1d3350', glass: 0.05, screen: ['#071326', '#0d2242'], ink: '#6f95bd', led: '#27b4ff', wash: 'rgba(92,170,255,0.34)' },
} as const;
type Look = (typeof LOOK)[keyof typeof LOOK];

/** A picture of a wall in metres from its left end and from the floor. */
function wallSheet(wide: number, fine: boolean): { canvas: HTMLCanvasElement; ctx: Ctx } {
  // Without a graphics card the smaller copies of a picture cost more than the picture: a quarter of it will do.
  const k = Math.min(PX_PER_M, MOST_PX / wide) / (fine ? 1 : 2);
  const [canvas, ctx] = sheet(wide * k, ROOM_HIGH * k);
  // Metres, with the floor at 0 and up as up.
  ctx.setTransform(canvas.width / wide, 0, 0, -canvas.height / ROOM_HIGH, 0, canvas.height);
  return { canvas, ctx };
}
/** Letters would stand on their heads there. */
function letters(ctx: Ctx, text: string, x: number, y: number, size: number, color: string, font: string, align: CanvasTextAlign = 'center') {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, -size / 100);
  ctx.font = `${font.replace('$', '100px')}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}
const fade = (ctx: Ctx, y0: number, y1: number, stops: readonly string[]) => {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
};
const GLOW = (color: string, alpha: number) => color + Math.round(alpha * 255).toString(16).padStart(2, '0');

/** A line of light, with its shine on the wall around it. */
function ledLine(ctx: Ctx, x: number, y: number, w: number, h: number, color: string, reach: number) {
  const flat = w > h;
  for (const s of [-1, 1]) {
    const g = flat ? ctx.createLinearGradient(0, y, 0, y + s * reach) : ctx.createLinearGradient(x, 0, x + s * reach, 0);
    g.addColorStop(0, GLOW(color, 0.42));
    g.addColorStop(1, GLOW(color, 0));
    ctx.fillStyle = g;
    if (flat) ctx.fillRect(x, s > 0 ? y : y - reach, w, reach);
    else ctx.fillRect(s > 0 ? x : x - reach, y, reach, h);
  }
  ctx.fillStyle = color;
  ctx.fillRect(x - (flat ? 0 : w / 2), y - (flat ? h / 2 : 0), w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(x - (flat ? 0 : w / 6), y - (flat ? h / 6 : 0), flat ? w : w / 3, flat ? h / 3 : h);
}

/** Plaster, panels with their joints, the foot of the wall and the light that falls from the ceiling. */
function panels(ctx: Ctx, wide: number, middle: number, c: Look) {
  ctx.fillStyle = fade(ctx, 0, ROOM_HIGH, [c.low, c.middle, c.middle, c.top]);
  ctx.fillRect(0, 0, wide, ROOM_HIGH);
  ctx.fillStyle = fade(ctx, ROOM_HIGH, 2.2, [c.wash, 'rgba(255,255,255,0)']);
  ctx.fillRect(0, 2.2, wide, ROOM_HIGH - 2.2);
  const line = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = c.seam;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c.edge;
    ctx.fillRect(w < h ? x + w : x, w < h ? y : y - 0.005, w < h ? 0.005 : w, w < h ? h : 0.005);
  };
  for (let x = middle % 1.2; x < wide; x += 1.2) line(x - 0.004, 0.12, 0.008, ROOM_HIGH - 0.46);
  for (const y of [0.72, ROOM_HIGH - 0.34]) line(0, y, wide, 0.008);
  ctx.fillStyle = c.foot;
  ctx.fillRect(0, 0, wide, 0.12);
  ledLine(ctx, 0, 0.13, wide, 0.014, c.led, 0.16);
}
/** Where the slats begin, and how high they are. */
const SLATS = [0.74, ROOM_HIGH - 1.1] as const;
const GLASS = [0.8, 1.78] as const;
/** Upright slats, which take the echo out of a room. */
function slats(ctx: Ctx, x: number, w: number, c: Look) {
  const [y, h] = SLATS;
  ctx.fillStyle = c.slot;
  ctx.fillRect(x, y, w, h);
  for (let i = 0; i * 0.06 < w - 0.02; i++) {
    const g = ctx.createLinearGradient(x + i * 0.06, 0, x + i * 0.06 + 0.044, 0);
    g.addColorStop(0, c.top);
    g.addColorStop(0.25, c.slat);
    g.addColorStop(1, c.slat);
    ctx.fillStyle = g;
    ctx.fillRect(x + i * 0.06 + 0.008, y, 0.044, h);
  }
  ctx.fillStyle = fade(ctx, y + h, y, ['rgba(255,255,255,0.14)', 'rgba(0,0,0,0.12)']);
  ctx.fillRect(x, y, w, h);
}
/** Through the glass: the racks of the server hall next door, with their lights. */
function hallWindow(ctx: Ctx, x: number, w: number, c: Look, dark: boolean, seed: number) {
  const [y, h] = GLASS;
  const next = grain(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = fade(ctx, y, y + h, [c.hall[1], c.hall[0], c.hall[1]]);
  ctx.fillRect(x, y, w, h);
  // Lamps on the ceiling over there.
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = `rgba(215,236,255,${dark ? 0.2 : 0.6})`;
    ctx.fillRect(x + (w * (i + 0.5)) / 4 - 0.16, y + h - 0.13, 0.32, 0.022);
  }
  const n = Math.max(2, Math.round((w - 0.1) / 0.5));
  const each = w / n;
  for (let i = 0; i < n; i++) {
    const [rx, rw, rh] = [x + i * each + 0.015, each - 0.03, h - 0.24];
    ctx.fillStyle = c.rack;
    ctx.fillRect(rx, y, rw, rh);
    ctx.fillStyle = c.rackEdge;
    ctx.fillRect(rx, y, 0.008, rh);
    ctx.fillRect(rx + rw - 0.008, y, 0.008, rh);
    for (let u = 0; u < 26; u++) {
      const uy = y + 0.06 + u * 0.056;
      ctx.fillStyle = dark ? 'rgba(120,170,230,0.07)' : 'rgba(190,212,236,0.16)';
      if (next() > 0.2) ctx.fillRect(rx + 0.04, uy, rw - 0.08, 0.04);
      const lights = Math.floor(next() * 7);
      for (let l = 0; l < lights; l++) {
        const tone = next();
        ctx.fillStyle = tone > 0.86 ? '#ffb648' : tone > 0.45 ? '#46d8ff' : '#4ff0a0';
        ctx.globalAlpha = 0.45 + next() * 0.55;
        ctx.fillRect(rx + 0.055 + l * 0.034, uy + 0.014, 0.015, 0.011);
        ctx.globalAlpha = 1;
      }
    }
    ledLine(ctx, rx + rw - 0.022, y + 0.05, 0.008, rh - 0.1, c.led, 0.05);
  }
  // The room mirrors in the glass.
  ctx.fillStyle = `rgba(235,245,255,${c.glass})`;
  ctx.fillRect(x, y, w, h);
  for (const [at, broad] of [[0.12, 0.3], [0.52, 0.12], [0.66, 0.05]] as const) {
    ctx.fillStyle = `rgba(255,255,255,${dark ? 0.045 : 0.16})`;
    ctx.beginPath();
    ctx.moveTo(x + w * at, y);
    ctx.lineTo(x + w * at + broad, y);
    ctx.lineTo(x + w * at + broad + 0.75, y + h);
    ctx.lineTo(x + w * at + 0.75, y + h);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = c.frame;
  ctx.lineWidth = 0.05;
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 0.026;
  for (let i = 1; i < Math.round(w / 1.2); i++) {
    ctx.beginPath();
    ctx.moveTo(x + i * 1.2, y);
    ctx.lineTo(x + i * 1.2, y + h);
    ctx.stroke();
  }
}

/** The wall one looks at, or with `plain` one of those at the sides. */
export function paintWall(wide: number, dark: boolean, plain = false, fine = true): THREE.CanvasTexture {
  const c = LOOK[dark ? 'dark' : 'light'];
  const { canvas, ctx } = wallSheet(wide, fine);
  const middle = wide / 2;
  panels(ctx, wide, middle, c);
  if (plain) slats(ctx, middle - 1.2, 2.4, c);
  else {
    besides(wide).forEach(({ slat, glass }, n) => {
      for (const side of [-1, 1]) {
        const at = (off: number, w: number) => (side < 0 ? middle - off - w : middle + off);
        slats(ctx, at(...slat), slat[1], c);
        if (glass) hallWindow(ctx, at(...glass), glass[1], c, dark, 11 + n * 2 + (side + 1) / 2);
      }
    });
    letters(ctx, 'NETWORK OPERATIONS CENTER', middle, 1.36, 0.13, c.ink, "700 $ 'Cnet Home', system-ui, sans-serif");
    ledLine(ctx, middle - 1.5, 1.2, 3, 0.01, c.led, 0.1);
  }
  return texture(canvas, 8);
}

/** A sheet for every wall, seen from inside only: standing behind it, one looks through it. */
export function wallSheets({ left, right, back, front }: Walls): { long: THREE.BufferGeometry; short: THREE.BufferGeometry } {
  const make = (sheets: readonly (readonly [number, number, number, number])[]) => {
    const [position, uv]: [number[], number[]] = [[], []];
    for (const [ax, az, bx, bz] of sheets) {
      for (const [k, y] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
        position.push(ax + (bx - ax) * k, y * ROOM_HIGH, az + (bz - az) * k);
        uv.push(k, y);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  };
  return { long: make([[left, back, right, back], [right, front, left, front]]), short: make([[left, front, left, back], [right, back, right, front]]) };
}

/** Panels of the ceiling, with a line of light in every third. Seen from below only. */
export function paintCeiling(dark: boolean): THREE.CanvasTexture {
  const [c, ctx] = sheet(512, 512);
  ctx.fillStyle = dark ? '#0b1626' : '#e3e9f0';
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = dark ? 'rgba(0,0,0,0.6)' : 'rgba(110,128,150,0.42)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 3; i++) for (let k = 0; k <= 3; k++) ctx.strokeRect((i * 512) / 3, (k * 512) / 3, 512 / 3, 512 / 3);
  const t = texture(c, 8);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
export function ceilingSheet({ left, right, back, front }: Walls): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(right - left, front - back);
  g.rotateX(Math.PI / 2).translate((left + right) / 2, ROOM_HIGH, (back + front) / 2);
  const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 1.8, p.getZ(i) / 1.8);
  return g;
}
/** Lamps that hang in lines from the back to the front, `dark` a little less bright. */
export function ceilingLights({ left, right, back, front }: Walls, dark: boolean): Box[] {
  const n = Math.max(2, Math.round((right - left) / 2.4));
  const long = Math.min(front - back - 1, 5.4);
  return Array.from({ length: n }, (_, i): Box => [left + ((right - left) * (i + 0.5)) / n, ROOM_HIGH - 0.2, back + 0.55 + long / 2, 0.07, 0.03, long, dark ? '#a9d8ff' : '#ffffff']);
}

/** What stands out from the wall and hangs from the ceiling: the tray with its cables, the bodies of the lamps, uprights at the wall. */
export function fittings(walls: Walls, dark: boolean, fine = false): THREE.BufferGeometry {
  const { left, right, back, front } = walls;
  const [wide, middle] = [right - left, (left + right) / 2];
  const s = new Solid();
  const [steel, body] = dark ? ['#3c4f67', '#1b2a3e'] : ['#93a2b4', '#b9c4d1'];
  const z = back + 0.34;
  const y = ROOM_HIGH - 0.27;
  for (const side of [-1, 1]) s.box([wide, 0.05, 0.012], [middle, y, z + side * 0.17], steel);
  for (let x = left + 0.2; x < right; x += 0.4) s.box([0.025, 0.012, 0.34], [x, y - 0.018, z], steel);
  for (let x = left + 0.6; x < right; x += 2.4) for (const side of [-1, 1]) s.box([0.012, ROOM_HIGH - y, 0.012], [x, (ROOM_HIGH + y) / 2, z + side * 0.17], steel);
  // The trunks in the tray, in the colours of the cables in the room.
  (['#2563eb', '#2563eb', '#06b6d4', '#eab308', '#475569', '#2563eb'] as const).forEach((color, i) => s.round(0.017, 0.017, wide, [middle, y + 0.008 + (i % 2) * 0.012, z - 0.12 + i * 0.046], color, { rz: Math.PI / 2 }, 7));
  for (const [x, , lz, , , long] of ceilingLights(walls, dark)) {
    s.box([0.1, 0.05, long + 0.04], [x, ROOM_HIGH - 0.158, lz], body);
    for (const end of [-1, 1]) s.box([0.006, 0.14, 0.006], [x, ROOM_HIGH - 0.07, lz + end * (long / 2 - 0.3)], steel);
  }
  // The frame the screens hang in, and a bar between any two of them.
  const wall = wallScreens(walls);
  const [edge, seam] = ['#0a0f18', '#04070c'];
  s.soft([wall.w + 0.1, wall.h + 0.1, 0.07], [wall.x, wall.y, back + 0.038], edge, 0.012);
  for (let i = 0; i <= WALL.columns; i++) s.box([i % WALL.columns ? 0.008 : 0.03, wall.h + 0.06, 0.012], [wall.x + (i / WALL.columns - 0.5) * (wall.w + (i % WALL.columns ? 0 : 0.03)), wall.y, wall.z + 0.004], i % WALL.columns ? seam : edge);
  for (let i = 0; i <= WALL.rows; i++) {
    // The map in the middle goes over both rows: its bar is left out.
    const spans = i % WALL.rows ? [[-3 / 8, 1 / 4], [3 / 8, 1 / 4]] : [[0, 1]];
    for (const [at, w] of spans) s.box([wall.w * w! + (w === 1 ? 0.06 : 0), i % WALL.rows ? 0.008 : 0.03, 0.012], [wall.x + at! * wall.w, wall.y + (i / WALL.rows - 0.5) * (wall.h + (i % WALL.rows ? 0 : 0.03)), wall.z + 0.004], i % WALL.rows ? seam : edge);
  }
  if (!fine) return s.build();

  // What is only painted on a simple picture stands out here: slats, window frames, the foot of the wall.
  const c = LOOK[dark ? 'dark' : 'light'];
  for (const { slat, glass } of besides(wide)) {
    for (const side of [-1, 1]) {
      for (let i = 0; i * 0.06 < slat[1] - 0.02; i++) s.soft([0.042, SLATS[1], 0.034], [middle + side * (slat[0] + i * 0.06 + 0.03), SLATS[0] + SLATS[1] / 2, back + 0.018], c.slat, 0.008);
      if (!glass) continue;
      const x = middle + side * (glass[0] + glass[1] / 2);
      for (const e of [-1, 1]) {
        s.soft([glass[1] + 0.1, 0.055, 0.07], [x, GLASS[0] + GLASS[1] / 2 + (e * GLASS[1]) / 2, back + 0.035], c.frame, 0.008);
        s.soft([0.055, GLASS[1] + 0.05, 0.07], [x + (e * glass[1]) / 2, GLASS[0] + GLASS[1] / 2, back + 0.035], c.frame, 0.008);
      }
      for (let i = 1; i < Math.round(glass[1] / 1.2); i++) s.box([0.026, GLASS[1], 0.045], [x - glass[1] / 2 + i * 1.2, GLASS[0] + GLASS[1] / 2, back + 0.022], c.frame);
    }
  }
  s.soft([wide, 0.12, 0.024], [middle, 0.06, back + 0.012], c.foot, 0.006);
  for (const [x, sign] of [[left, 1], [right, -1]] as const) {
    s.soft([0.024, 0.12, front - back], [x + sign * 0.012, 0.06, (front + back) / 2], c.foot, 0.006);
    for (let i = 0; i < 40; i++) s.soft([0.034, SLATS[1], 0.042], [x + sign * 0.018, SLATS[0] + SLATS[1] / 2, (front + back) / 2 - 1.17 + i * 0.06], c.slat, 0.008);
  }
  // Rails of the ceiling, and the posts that carry the room.
  for (let x = left + 1.8; x < right - 0.2; x += 1.8) s.box([0.028, 0.018, front - back], [x, ROOM_HIGH - 0.009, (front + back) / 2], body);
  for (let z = back + 1.8; z < front - 0.2; z += 1.8) s.box([wide, 0.018, 0.028], [middle, ROOM_HIGH - 0.009, z], body);
  for (const x of [left + 0.14, right - 0.14]) s.soft([0.24, ROOM_HIGH, 0.24], [x, ROOM_HIGH / 2, back + 0.14], c.slat, 0.02);
  return s.build();
}

/** Two and a half metres of raised floor: tiles that are not all quite the same, and some that let the cold air through. */
export function paintLabFloor(dark: boolean, fine = true): THREE.CanvasTexture {
  const S = 1024;
  const [c, ctx] = sheet(fine ? S : S / 2, fine ? S : S / 2);
  ctx.scale(c.width / S, c.height / S);
  const next = grain(3);
  const tile = S / 4;
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 4; k++) {
      const [x, y, tone] = [i * tile, k * tile, (next() - 0.5) * 7];
      const [r, g, b] = dark ? [34, 54, 84] : [214, 219, 226];
      ctx.fillStyle = `rgb(${r + tone},${g + tone},${b + tone})`;
      ctx.fillRect(x, y, tile, tile);
      if ((i === 1 && k === 2) || (i === 3 && k === 0)) {
        ctx.fillStyle = dark ? 'rgba(0,0,0,0.5)' : 'rgba(52,70,94,0.42)';
        for (let a = 0; a < 15; a++) for (let d = 0; d < 15; d++) ctx.fillRect(x + 30 + a * 13.4, y + 30 + d * 13.4, 6.5, 6.5);
      }
    }
  }
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = dark ? `rgba(190,215,255,${(next() * 0.035).toFixed(3)})` : `rgba(20,40,70,${(next() * 0.04).toFixed(3)})`;
    ctx.fillRect(next() * S, next() * S, 2, 2);
  }
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 4; k++) {
      ctx.strokeStyle = dark ? 'rgba(1,4,10,0.9)' : 'rgba(80,96,118,0.5)';
      ctx.lineWidth = 3;
      ctx.strokeRect(i * tile, k * tile, tile, tile);
      ctx.strokeStyle = dark ? 'rgba(130,185,250,0.26)' : 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(i * tile + 3, k * tile + 3, tile - 6, tile - 6);
    }
  }
  const t = texture(c, 16);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
