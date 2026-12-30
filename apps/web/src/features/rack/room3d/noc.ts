import type { ProjectedDevice, SessionProjection } from '@ccna-sim/contracts';
import { Firewall, IosDevice, shortName, type Device } from '@ccna-sim/engine';
import { plate } from './skins';

/**
 * What the wall of screens shows: the lab itself. Every number is read from the devices or from
 * the projection of the lab; nothing here is made up, and where there is nothing it says so.
 */

export type State = 'up' | 'warn' | 'down';
export interface NocFacts {
  devices: { id: string; name: string; kind: string; x: number; y: number; state: State }[];
  links: { a: string; b: string; up: boolean }[];
  up: number;
  linksUp: number;
  phones: [registered: number, all: number];
  cameras: [online: number, all: number];
  /** Ports that carry traffic, that are held back by spanning tree, and that were shut by a protection. */
  ports: { up: number; blocked: number; errDisabled: number };
  alarms: { state: State; host: string; code: 'power' | 'link' | 'err' | 'failover'; what: string }[];
  events: { at: number; host: string; severity: number; text: string }[];
  firewalls: { name: string; on: boolean; role?: string; conns: number; xlates: number; drops: number }[];
  drops: { why: string; n: number }[];
  pdus: { name: string; used: number; on: number; all: number }[];
  /** Bits a second through all ports, since the start of the memory. */
  traffic: readonly number[];
  talkers: { name: string; bps: number }[];
  /** Simulated time. */
  at: number;
}

const PASSIVE = new Set(['patch-panel', 'cable-manager', 'blank-panel', 'pdu']);
/** Things on the map; panels and power strips have a place of their own. */
const onMap = (d: ProjectedDevice) => !PASSIVE.has(d.category) && (Boolean(d.engineKind) || d.ports.some((p) => p.role === 'network'));
const EVENTS = 9;
const MEMORY = 48;

/** A speed is measured over this many looks, for a network that only says hello now and then. */
const LOOKS = 6;
/** The bytes every port has seen, so the next look can tell how fast they go. One for each lab. */
export class Traffic {
  private readonly looks: { at: number; bytes: Map<string, number> }[] = [];
  readonly history: number[] = [];
  talkers: NocFacts['talkers'] = [];

  /** Looks again when the simulated time has moved on. */
  sample(at: number, devices: Iterable<readonly [name: string, device: Device]>): void {
    const last = this.looks.at(-1);
    if (last && at < last.at) this.looks.length = 0;
    else if (last && at - last.at < 1000) return;
    const bytes = new Map<string, number>();
    for (const [name, d] of devices)
      for (const i of d.interfaces) if (!i.parent && i.link) bytes.set(`${name} ${shortName(i.name)}`, i.counters.inBytes + i.counters.outBytes);
    const from = this.looks[0];
    if (from) {
      const seconds = (at - from.at) / 1000;
      const rates = [...bytes].map(([name, n]) => ({ name, bps: Math.round((Math.max(0, n - (from.bytes.get(name) ?? n)) * 8) / seconds) }));
      this.talkers = rates.filter((r) => r.bps > 0).sort((a, b) => b.bps - a.bps).slice(0, 5);
      // Every bit is seen at both ends of its cable.
      this.history.push(Math.round(rates.reduce((sum, r) => sum + r.bps, 0) / 2));
      if (this.history.length > MEMORY) this.history.shift();
    }
    this.looks.push({ at, bytes });
    if (this.looks.length > LOOKS) this.looks.shift();
  }
}

export function nocFacts(projection: SessionProjection, deviceOf: (id: string) => Device | undefined, traffic: Traffic): NocFacts {
  const mine = projection.devices.filter(onMap);
  const engine = new Map(mine.flatMap((d) => { const e = deviceOf(d.id); return e ? [[d.id, e] as const] : []; }));
  const byId = new Map(projection.devices.map((d) => [d.id, d]));
  traffic.sample(projection.virtualTimeMs, [...engine].map(([id, e]) => [byId.get(id)!.hostname, e] as const));

  const alarms: NocFacts['alarms'] = [];
  const devices = mine.map((d) => {
    const bad = d.ports.filter((p) => p.errDisabled);
    const dark = d.powered ? d.ports.filter((p) => p.role === 'network' && p.cabled && p.adminUp && !p.operUp && !p.errDisabled) : [];
    if (!d.powered) alarms.push({ state: 'down', host: d.hostname, code: 'power', what: '' });
    for (const p of bad) alarms.push({ state: 'down', host: d.hostname, code: 'err', what: `${p.nativeName ?? p.label} ${p.errDisabled}` });
    for (const p of dark) alarms.push({ state: 'warn', host: d.hostname, code: 'link', what: p.nativeName ?? p.label });
    return { id: d.id, name: d.hostname, kind: d.engineKind === 'switch' && d.ipRouting ? 'l3switch' : d.category, x: d.logicalPosition.x, y: d.logicalPosition.y, state: (!d.powered ? 'down' : bad.length || dark.length ? 'warn' : 'up') as State };
  });
  const known = new Set(devices.map((d) => d.id));
  const links = projection.logicalLinks.filter((l) => known.has(l.sourceDeviceId) && known.has(l.targetDeviceId)).map((l) => ({ a: l.sourceDeviceId, b: l.targetDeviceId, up: l.up }));
  const network = mine.filter((d) => d.powered).flatMap((d) => d.ports.filter((p) => p.role === 'network'));

  const drops = new Map<string, number>();
  const firewalls = [...engine.values()].flatMap((e) => {
    if (!(e instanceof Firewall)) return [];
    let sum = 0;
    for (const [why, n] of e.engine.drops) {
      sum += n;
      drops.set(why, (drops.get(why) ?? 0) + n);
    }
    const role = e.failover.enabled ? e.failover.role : undefined;
    if (e.powered && role === 'failed') alarms.push({ state: 'warn', host: e.hostname, code: 'failover', what: role });
    return [{ name: e.hostname, on: e.powered, role, conns: e.powered ? e.engine.conns.size : 0, xlates: e.powered ? e.engine.nat.xlates.length : 0, drops: sum }];
  });
  const events = [...engine.values()]
    .flatMap((e) => (e instanceof IosDevice ? e.syslog.feed.filter((m) => m.severity < 7).slice(-EVENTS).map((m) => ({ at: m.at, host: e.hostname, severity: m.severity, text: m.text.slice(Math.max(0, m.text.indexOf('%'))) })) : []))
    .sort((a, b) => b.at - a.at)
    .slice(0, EVENTS);
  const some = (category: string) => mine.filter((d) => d.category === category);
  const [phones, cameras] = [some('voip'), some('camera')];
  return {
    devices,
    links,
    up: devices.filter((d) => d.state !== 'down').length,
    linksUp: links.filter((l) => l.up).length,
    phones: [phones.filter((d) => d.phoneRegistered).length, phones.length],
    cameras: [cameras.filter((d) => d.powered && d.ports.some((p) => p.operUp)).length, cameras.length],
    ports: { up: network.filter((p) => p.operUp).length, blocked: network.filter((p) => p.stpBlockedVlans.length).length, errDisabled: network.filter((p) => p.errDisabled).length },
    alarms: alarms.sort((a, b) => Number(b.state === 'down') - Number(a.state === 'down')),
    events,
    firewalls,
    drops: [...drops].map(([why, n]) => ({ why, n })).sort((a, b) => b.n - a.n).slice(0, 3),
    pdus: projection.devices.filter((d) => d.category === 'pdu').map((d) => {
      const outlets = d.ports.filter((p) => p.connector === 'iec-c13');
      return { name: d.hostname, used: outlets.filter((p) => p.cabled && p.outletOn).length, on: outlets.filter((p) => p.outletOn).length, all: outlets.length };
    }),
    traffic: [...traffic.history],
    talkers: traffic.talkers,
    at: projection.virtualTimeMs,
  };
}

/** The same in one line, for whoever does not see the wall. */
export function nocLine(f: NocFacts, vi: boolean): string {
  return vi
    ? `Màn giám sát: ${f.up}/${f.devices.length} thiết bị chạy, ${f.linksUp}/${f.links.length} liên kết thông, ${f.alarms.length} cảnh báo.`
    : `Monitoring wall: ${f.up}/${f.devices.length} devices up, ${f.linksUp}/${f.links.length} links up, ${f.alarms.length} alarms.`;
}

// ---- the picture

/** The wall in its own measures: four screens beside each other, two on top of each other. */
export const WALL = { w: 3200, h: 900, columns: 4, rows: 2 } as const;
const TONE: Record<State, string> = { up: '#2ee59d', warn: '#ffb020', down: '#ff4d5e' };
const INK = { bright: '#eaf5ff', plain: '#a9c6e6', dim: '#5f81a8', line: 'rgba(96,165,240,0.22)', accent: '#35c8ff' };
const MONO = "'JetBrains Mono', ui-monospace, monospace";
const SANS = "'Cnet Home', system-ui, sans-serif";
type Ctx = CanvasRenderingContext2D;

export const bits = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} Gb/s` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mb/s` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kb/s` : `${Math.round(n)} b/s`);
const clock = (ms: number) => [ms / 3600e3, (ms / 60e3) % 60, (ms / 1e3) % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');

function words(ctx: Ctx, text: string, x: number, y: number, size: number, color: string, { mono = false, weight = 600, align = 'left' as CanvasTextAlign, most = 0 } = {}) {
  ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (most && ctx.measureText(text).width > most) {
    while (text.length > 1 && ctx.measureText(`${text}…`).width > most) text = text.slice(0, -1);
    text += '…';
  }
  ctx.fillText(text, x, y);
}
/** A screen with its name on top. */
function screen(ctx: Ctx, x: number, y: number, w: number, h: number, title: string, side = '') {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, '#0a1a33');
  g.addColorStop(1, '#050d1c');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  const bar = ctx.createLinearGradient(x, 0, x + w, 0);
  bar.addColorStop(0, 'rgba(45,140,255,0.34)');
  bar.addColorStop(1, 'rgba(45,140,255,0.02)');
  ctx.fillStyle = bar;
  ctx.fillRect(x, y, w, 50);
  ctx.fillStyle = INK.accent;
  ctx.fillRect(x, y, 7, 50);
  words(ctx, title, x + 26, y + 27, 26, INK.bright, { weight: 700 });
  if (side) words(ctx, side, x + w - 22, y + 27, 22, INK.plain, { mono: true, align: 'right' });
}

/** A device on the map, as everybody draws it. */
function symbol(ctx: Ctx, kind: string, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 3;
  ctx.strokeStyle = color;
  ctx.fillStyle = '#0b2140';
  const body = (w: number, h: number, round = 5) => {
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, round);
    ctx.fill();
    ctx.stroke();
  };
  const lines = (...all: [number, number, number, number][]) => {
    ctx.beginPath();
    for (const [a, b, c, d] of all) {
      ctx.moveTo(a, b);
      ctx.lineTo(c, d);
    }
    ctx.stroke();
  };
  if (kind === 'router' || kind === 'l3switch') {
    if (kind === 'router') {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else body(r * 2.1, r * 1.7);
    const k = r * 0.52;
    lines([-k, -k, k, k], [k, -k, -k, k]);
  } else if (kind === 'switch') {
    body(r * 2.3, r * 1.25);
    const [k, d] = [r * 0.62, r * 0.24];
    lines([-k, -d, k, -d], [k, -d, k * 0.6, -d * 2.1], [-k, d, k, d], [-k, d, -k * 0.6, d * 2.1]);
  } else if (kind === 'firewall') {
    body(r * 2, r * 1.8, 3);
    lines([-r, -r * 0.3, r, -r * 0.3], [-r, r * 0.3, r, r * 0.3], [0, -r * 0.9, 0, -r * 0.3], [-r * 0.5, -r * 0.3, -r * 0.5, r * 0.3], [r * 0.5, -r * 0.3, r * 0.5, r * 0.3], [0, r * 0.3, 0, r * 0.9]);
  } else if (kind === 'server') {
    body(r * 1.5, r * 1.9, 4);
    for (const at of [-0.5, 0, 0.5]) lines([-r * 0.45, at * r, r * 0.2, at * r]);
  } else {
    body(r * 1.7, r * 1.25, 4);
    if (kind === 'pc' || kind === 'laptop') lines([-r * 0.5, r * 0.95, r * 0.5, r * 0.95]);
  }
  ctx.restore();
}

function map(ctx: Ctx, f: NocFacts, x: number, y: number, w: number, h: number) {
  if (!f.devices.length) return;
  const [xs, ys] = [f.devices.map((d) => d.x), f.devices.map((d) => d.y)];
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [wide, high] = [Math.max(1, Math.max(...xs) - x0), Math.max(1, Math.max(...ys) - y0)];
  const at = new Map(f.devices.map((d) => [d.id, [x + 70 + ((d.x - x0) / wide) * (w - 140), y + 34 + ((d.y - y0) / high) * (h - 92)] as const]));
  for (const l of f.links) {
    const [a, b] = [at.get(l.a)!, at.get(l.b)!];
    ctx.strokeStyle = l.up ? 'rgba(64,190,255,0.62)' : TONE.down;
    ctx.lineWidth = l.up ? 3 : 4;
    ctx.setLineDash(l.up ? [] : [12, 9]);
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const r = Math.max(12, Math.min(23, 260 / Math.sqrt(f.devices.length * 3)));
  for (const d of f.devices) {
    const [px, py] = at.get(d.id)!;
    if (d.state !== 'up') {
      const g = ctx.createRadialGradient(px, py, r * 0.4, px, py, r * 2.6);
      g.addColorStop(0, `${TONE[d.state]}aa`);
      g.addColorStop(1, `${TONE[d.state]}00`);
      ctx.fillStyle = g;
      ctx.fillRect(px - r * 2.6, py - r * 2.6, r * 5.2, r * 5.2);
    }
    symbol(ctx, d.kind, px, py, r, TONE[d.state]);
    words(ctx, d.name, px, py + r + 17, 19, d.state === 'up' ? INK.plain : TONE[d.state], { mono: true, align: 'center', weight: 600 });
  }
}

const SEVERITY: Record<number, string> = { 0: TONE.down, 1: TONE.down, 2: TONE.down, 3: TONE.down, 4: TONE.warn, 5: INK.accent };

/** Draws the whole wall. The picture may be of any size; the measures are those of `WALL`. */
export function paintNoc(canvas: HTMLCanvasElement, f: NocFacts, vi: boolean): void {
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(canvas.width / WALL.w, 0, 0, canvas.height / WALL.h, 0, 0);
  const t = (a: string, b: string) => (vi ? a : b);
  const alarmText = (a: NocFacts['alarms'][number]) =>
    ({ power: t('mất nguồn', 'has no power'), link: `${a.what} ${t('không có tín hiệu', 'link down')}`, err: `${a.what}`, failover: 'failover failed' })[a.code];

  // Left, above: every device.
  screen(ctx, 0, 0, 800, 450, t('TÌNH TRẠNG THIẾT BỊ', 'DEVICE HEALTH'), `${f.up}/${f.devices.length} UP`);
  const columns = Math.max(4, Math.ceil(Math.sqrt(f.devices.length * 0.86)));
  const rows = Math.max(5, Math.ceil(f.devices.length / columns));
  const [cw, ch] = [764 / columns, 378 / rows];
  f.devices.forEach((d, i) => {
    const [x, y] = [18 + (i % columns) * cw, 62 + Math.floor(i / columns) * ch];
    plate(ctx, x + 3, y + 3, cw - 6, ch - 6, 6, `${TONE[d.state]}${d.state === 'up' ? '1f' : '4a'}`);
    ctx.fillStyle = TONE[d.state];
    ctx.fillRect(x + 3, y + 3, 5, ch - 6);
    words(ctx, d.name, x + 16, y + ch / 2 + 1, Math.min(20, ch * 0.5, cw * 0.17), d.state === 'up' ? INK.bright : '#ffffff', { mono: true, most: cw - 24 });
  });

  // Left, below: how much goes through.
  const now = f.traffic.at(-1) ?? 0;
  screen(ctx, 0, 450, 800, 450, t('LƯU LƯỢNG TOÀN MẠNG', 'NETWORK TRAFFIC'), bits(now));
  const [gx, gy, gw, gh] = [26, 520, 430, 340];
  const top = Math.max(1000, ...f.traffic) * 1.15;
  ctx.strokeStyle = INK.line;
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(gx, gy + (gh * i) / 4);
    ctx.lineTo(gx + gw, gy + (gh * i) / 4);
    ctx.stroke();
  }
  words(ctx, bits(top), gx + 4, gy + 16, 18, INK.dim, { mono: true });
  if (f.traffic.length > 1) {
    const points = f.traffic.map((v, i) => [gx + gw - (f.traffic.length - 1 - i) * (gw / (MEMORY - 1)), gy + gh - (v / top) * gh] as const);
    const fill = ctx.createLinearGradient(0, gy, 0, gy + gh);
    fill.addColorStop(0, 'rgba(53,200,255,0.55)');
    fill.addColorStop(1, 'rgba(53,200,255,0.03)');
    ctx.beginPath();
    ctx.moveTo(points[0]![0], gy + gh);
    points.forEach((p) => ctx.lineTo(...p));
    ctx.lineTo(gx + gw, gy + gh);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.strokeStyle = INK.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
  } else words(ctx, t('Đang đo…', 'Measuring…'), gx + gw / 2, gy + gh / 2, 24, INK.dim, { align: 'center' });
  words(ctx, t('CỔNG BẬN NHẤT', 'BUSIEST PORTS'), 486, 530, 19, INK.dim, { weight: 700 });
  f.talkers.forEach((p, i) => {
    const y = 566 + i * 62;
    words(ctx, p.name, 486, y, 20, INK.bright, { mono: true, most: 180 });
    words(ctx, bits(p.bps), 778, y, 18, INK.plain, { mono: true, align: 'right' });
    plate(ctx, 486, y + 17, 292, 9, 4, 'rgba(96,165,240,0.16)');
    plate(ctx, 486, y + 17, Math.max(6, (292 * p.bps) / f.talkers[0]!.bps), 9, 4, i ? '#2b8cff' : INK.accent);
  });

  // The middle: the state of everything, and the map.
  const worst: State = f.alarms.some((a) => a.state === 'down') ? 'down' : f.alarms.length ? 'warn' : 'up';
  screen(ctx, 800, 0, 1600, 900, t('TRUNG TÂM GIÁM SÁT MẠNG · NOC', 'NETWORK OPERATIONS CENTER'), `T+${clock(f.at)}`);
  const pill = f.alarms.length ? `${f.alarms.length} ${t('CẢNH BÁO', f.alarms.length === 1 ? 'ALARM' : 'ALARMS')}` : t('MỌI THỨ BÌNH THƯỜNG', 'ALL SYSTEMS NORMAL');
  ctx.font = `700 24px ${SANS}`;
  const long = ctx.measureText(pill).width + 44;
  plate(ctx, 1600 - long / 2, 7, long, 37, 18, `${TONE[worst]}33`);
  words(ctx, pill, 1600, 27, 24, TONE[worst], { weight: 700, align: 'center' });
  const ratio = ([a, b]: readonly [number, number]) => (b ? `${a}/${b}` : '–');
  const tone = ([a, b]: readonly [number, number]) => (!b ? INK.dim : a === b ? TONE.up : a ? TONE.warn : TONE.down);
  const counts: [string, readonly [number, number]][] = [
    [t('THIẾT BỊ', 'DEVICES'), [f.up, f.devices.length]],
    [t('LIÊN KẾT', 'LINKS'), [f.linksUp, f.links.length]],
    ['CAMERA', f.cameras],
    [t('ĐIỆN THOẠI', 'PHONES'), f.phones],
  ];
  const tiles = [...counts.map(([name, n]) => [name, ratio(n), tone(n)] as const), [t('CỔNG STP CHẶN', 'STP BLOCKED'), String(f.ports.blocked), INK.accent] as const, ['ERR-DISABLED', String(f.ports.errDisabled), f.ports.errDisabled ? TONE.down : TONE.up] as const];
  tiles.forEach(([name, value, color], i) => {
    const x = 824 + i * 260;
    plate(ctx, x, 66, 248, 104, 10, 'rgba(64,140,230,0.11)');
    ctx.fillStyle = color;
    ctx.fillRect(x, 160, 248, 5);
    words(ctx, name, x + 18, 90, 19, INK.plain, { weight: 700 });
    words(ctx, value, x + 18, 131, 46, color, { mono: true, weight: 700 });
  });
  map(ctx, f, 800, 190, 1600, 700);

  // Right, above: what is wrong, then what the devices said.
  screen(ctx, 2400, 0, 800, 450, t('CẢNH BÁO VÀ NHẬT KÝ', 'ALARMS AND EVENTS'), 'SYSLOG');
  let y = 78;
  const shown = f.alarms.slice(0, 4);
  for (const a of shown) {
    plate(ctx, 2418, y - 17, 764, 34, 5, `${TONE[a.state]}2e`);
    words(ctx, a.host, 2434, y + 1, 21, TONE[a.state], { mono: true, weight: 700, most: 170 });
    words(ctx, alarmText(a), 2620, y + 1, 21, '#ffffff', { most: 540 });
    y += 40;
  }
  if (f.alarms.length > shown.length) {
    words(ctx, t(`và ${f.alarms.length - shown.length} cảnh báo khác`, `and ${f.alarms.length - shown.length} more`), 2434, y - 4, 18, INK.plain);
    y += 26;
  }
  for (const e of f.events) {
    if (y > 432) break;
    ctx.fillStyle = SEVERITY[e.severity] ?? INK.dim;
    ctx.fillRect(2420, y - 11, 5, 22);
    words(ctx, clock(e.at), 2436, y, 18, INK.dim, { mono: true });
    words(ctx, e.host, 2540, y, 18, INK.accent, { mono: true, most: 100 });
    words(ctx, e.text, 2650, y, 17, INK.plain, { mono: true, weight: 500, most: 530 });
    y += 33;
  }
  if (!f.alarms.length && !f.events.length) words(ctx, t('Chưa có sự kiện nào', 'Nothing has happened yet'), 2800, 250, 26, INK.dim, { align: 'center' });

  // Right, below: the firewalls and the power.
  screen(ctx, 2400, 450, 800, 450, t('AN NINH · SOC', 'SECURITY · SOC'), t('NGUỒN ĐIỆN', 'POWER'));
  if (f.firewalls.length) {
    f.firewalls.slice(0, 3).forEach((w, i) => {
      const at = 520 + i * 96;
      plate(ctx, 2418, at, 440, 86, 8, 'rgba(64,140,230,0.11)');
      ctx.fillStyle = w.on ? (w.role === 'failed' ? TONE.warn : TONE.up) : TONE.down;
      ctx.fillRect(2418, at, 6, 86);
      words(ctx, w.name, 2438, at + 23, 23, INK.bright, { mono: true, weight: 700, most: 190 });
      words(ctx, w.on ? (w.role ?? t('độc lập', 'standalone')).toUpperCase() : 'OFF', 2842, at + 23, 19, w.on ? (w.role === 'active' ? TONE.up : INK.plain) : TONE.down, { mono: true, align: 'right' });
      ([[t('Kết nối', 'Conns'), w.conns], ['NAT', w.xlates], [t('Đã chặn', 'Dropped'), w.drops]] as const).forEach(([name, n], k) => {
        const x = 2438 + [0, 142, 246][k]!;
        words(ctx, name, x, at + 61, 17, INK.dim);
        words(ctx, String(n), x + [68, 42, 78][k]!, at + 60, 22, k === 2 && n ? TONE.warn : INK.bright, { mono: true, weight: 700, most: 82 });
      });
    });
    const from = 520 + Math.min(3, f.firewalls.length) * 96 + 16;
    f.drops.forEach((d, i) => from + i * 32 < 880 && words(ctx, `${d.n} × ${d.why}`, 2438, from + i * 32, 19, INK.plain, { mono: true, most: 410 }));
  } else words(ctx, t('Không có tường lửa', 'No firewall'), 2638, 690, 24, INK.dim, { align: 'center' });
  const each = Math.min(58, 350 / Math.max(1, f.pdus.length));
  f.pdus.slice(0, 8).forEach((p, i) => {
    const at = 536 + i * each;
    words(ctx, p.name, 2886, at, 19, INK.bright, { mono: true, most: 150 });
    words(ctx, `${p.used}/${p.all}`, 3180, at, 19, INK.plain, { mono: true, align: 'right' });
    for (let k = 0; k < p.all; k++) plate(ctx, 2886 + (k * 294) / p.all, at + 14, 294 / p.all - 4, 10, 3, k < p.used ? TONE.up : k < p.on ? 'rgba(46,229,157,0.24)' : 'rgba(255,77,94,0.5)');
  });
  if (!f.pdus.length) words(ctx, t('Không có PDU', 'No PDU'), 3030, 690, 24, INK.dim, { align: 'center' });
}
