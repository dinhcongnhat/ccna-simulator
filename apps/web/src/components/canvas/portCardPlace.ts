import type { Rect } from './cableLayout';

interface Size {
  w: number;
  h: number;
}

const GAP = 12;
const EDGE = 8;

/** Where a card of this size can stand beside a device, kept inside the canvas. All in pixels of the canvas. */
export function placesBeside(device: Rect, card: Size, canvas: Size): Rect[] {
  const x = [device.x + device.w / 2 - card.w / 2, device.x, device.x + device.w - card.w];
  const y = [device.y + device.h / 2 - card.h / 2, device.y, device.y + device.h - card.h];
  const keep = (at: number, size: number, room: number) => Math.max(EDGE, Math.min(at, room - size - EDGE));
  return [
    ...x.map((left) => [left, device.y + device.h + GAP]),
    ...y.map((top) => [device.x + device.w + GAP, top]),
    ...x.map((left) => [left, device.y - card.h - GAP]),
    ...y.map((top) => [device.x - card.w - GAP, top]),
  ].map(([left, top]) => ({ x: keep(left!, card.w, canvas.w), y: keep(top!, card.h, canvas.h), w: card.w, h: card.h }));
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The place that hides least: above all not the device itself, then as little as possible of the others. */
export function bestPlace(device: Rect, others: readonly Rect[], card: Size, canvas: Size): number {
  const cost = placesBeside(device, card, canvas).map((p) => overlap(p, device) * 20 + others.reduce((n, o) => n + overlap(p, o), 0));
  return cost.indexOf(Math.min(...cost));
}
