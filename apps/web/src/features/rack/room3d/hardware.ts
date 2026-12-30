import type { Id, ProjectedDevice, ProjectedPort } from '@ccna-sim/contracts';
import type { Box, Lamp } from './gpu';
import { gearHeight, socketSize } from './scene';
import { STATUS_LAMPS, fanSize, fanSpots, isPassive } from './skins';

/** The small parts of a device that stand out of its front: socket frames, plugs, drive bays, lamps. In mm around its middle. */

export interface PlugLook {
  media: string;
  color: string;
}
export interface Parts {
  solid: Box[];
  glass: Box[];
  lamps: Lamp[];
}

const STEEL = '#a9b9c7';
const DARK = '#0c121a';
const TRIM = '#465563';
const CONSOLE = '#5cc4ee';
const LAMP: Partial<Record<ProjectedPort['led'], string>> = { green: '#3dff7c', amber: '#ffa51f' };

function socket(out: Parts, p: ProjectedPort, gear: boolean, plug?: PlugLook, ultra = false) {
  const [x, y, z] = p.anchorMm;
  const s = p.outwardNormal[2] || 1;
  const box = (dx: number, dy: number, dz: number, w: number, h: number, d: number, color: string, to = out.solid) => to.push([x + dx, y + dy, z + s * dz, w, h, d, color]);
  const fiber = p.connector === 'sfp';
  const [w, h] = socketSize(p, true).map((v) => v * 1000) as [number, number];
  const rim = p.role === 'console' ? CONSOLE : p.role === 'power' ? TRIM : STEEL;
  for (const side of [-1, 1]) {
    box(side * (w / 2 + 0.2), 0, 1.5, 0.9, h + 1.3, 3, rim);
    box(0, side * (h / 2 + 0.2), 1.5, w, 0.9, 3, rim);
  }
  if (!gear) {
    // On the desk nothing is painted behind it.
    box(0, 0, 0.5, w, h, 1, '#020407');
    if (p.role === 'network' || p.role === 'console') for (let i = 0; i < 8; i++) box((i - 3.5) * 1.23, 3.4, 1.2, 0.55, 2.6, 0.6, '#d9a441');
  }
  if (ultra && gear && !plug && !fiber && (p.role === 'network' || p.role === 'console')) {
    // An open socket: its eight contacts, and the notch for the clip.
    for (let i = 0; i < 8; i++) box((i - 3.5) * 1.23, 2.6, 1.1, 0.5, 2.8, 0.7, '#d9a441');
    box(0, -h / 2 + 1, 1.4, 4.4, 1.7, 2.6, '#020407');
  }
  if (ultra && gear && fiber && !p.optic) for (const side of [-1, 1]) box(side * (w / 2 - 1.6), 0, 1.2, 0.7, h - 2, 2, '#6f7f90');
  const boot = p.role === 'console' ? CONSOLE : p.role === 'power' ? '#161c25' : (plug?.color ?? TRIM);
  if (p.role === 'power') {
    if (plug) {
      box(0, 0, 9, 19, 13, 17, boot);
      box(0, 0, 20, 10, 9, 7, '#0a0e14');
    }
  } else if (p.role === 'stack') {
    // Two rows of gold in a metal shroud; the plug is a flat metal head with two thumbscrews.
    if (plug) {
      box(0, 0, 9, w - 1.6, h - 1.4, 17, '#c3ccd6');
      box(0, 0, 24, w + 3, h + 3.4, 15, '#232c38');
      box(0, h / 2 + 1.9, 24, w - 7, 0.6, 9, boot);
      for (const side of [-1, 1]) {
        box(side * (w / 2 + 4), 0, 20, 4.4, 4.4, 22, STEEL);
        box(side * (w / 2 + 4), 0, 33, 6, 6, 6, '#7d8995');
      }
      box(0, 0, 35, 15, 12.4, 9, '#161c25');
    } else for (const row of [-1, 1]) box(0, row * 1.6, 1.1, w - 5, 0.9, 1.2, '#d9a441');
    for (const side of [-1, 1]) box(side * (w / 2 + 4), 0, 1.2, 5, 5, 2.4, TRIM);
  } else if (fiber) {
    if (plug?.media === 'sfp-dac') {
      box(0, 0, 7, w - 1.4, 8.4, 13, STEEL);
      box(0, 0, 16, 11, 7.6, 7, '#1a212b');
      box(0, 0, 21, 8, 6.6, 4, boot);
    } else if (p.optic) {
      box(0, 0, 4, w - 1.8, 8, 7, STEEL);
      const pull = p.optic.startsWith('sm') ? '#2a8bf2' : '#1a212b';
      box(0, -3.7, 9.2, w - 1.8, 1, 3.4, pull);
      for (const side of [-1, 1]) {
        box(side * 2.9, 0.4, 7.7, 4.9, 4.9, 0.8, DARK);
        if (plug) {
          box(side * 2.85, 0.4, 12, 4.6, 4.9, 8.4, '#e3ebf3');
          box(side * 2.85, 0.4, 19, 3.6, 3.8, 7, boot);
        }
      }
    }
  } else if (plug) {
    box(0, -0.4, 6, 11.4, 8.2, 11, '#cfe9ff', out.glass);
    box(0, -4.6, 8, 4, 1.2, 9, '#dff1ff');
    box(0, -0.4, 14.5, 10.6, 8.6, 8, boot);
    box(0, -0.4, 20.5, 8, 7, 5, boot);
  }
}

/** Where the lamp of a port is: over its upper left corner, as it is painted. */
function lampOf(p: ProjectedPort, gear: boolean): Lamp | undefined {
  const lit = LAMP[p.led];
  const outlet = p.connector === 'iec-c13';
  if (!lit || !(p.role === 'network' || p.role === 'stack' || p.role === 'passive' || outlet)) return undefined;
  const [w, h] = socketSize(p, true).map((v) => v * 1000) as [number, number];
  const [x, y, z] = p.anchorMm;
  return [x - (outlet ? 0 : w / 2 - 1.6), y + h / 2 + (outlet ? 4.4 : gear ? 2.2 : 3.2), z + (p.outwardNormal[2] || 1) * 2.4, lit, gear ? 7.5 : 11];
}

/** `plugs` tells how the cable in a port looks, for the ports that have one. The plug of `pulled` is in somebody's hand. */
export function partsOf(device: ProjectedDevice, gear: boolean, plugs: ReadonlyMap<Id, PlugLook>, pulled?: Id, ultra = false): Parts {
  const out: Parts = { solid: [], glass: [], lamps: [] };
  for (const p of device.ports) {
    if (p.supported) socket(out, p, gear, p.cableId && p.id !== pulled ? plugs.get(p.cableId) : undefined, ultra);
    const lamp = lampOf(p, gear);
    if (lamp) out.lamps.push(lamp);
  }
  if (!gear) return out;
  const [z, high] = [device.depthMm / 2, gearHeight(device.heightU) * 1000];
  if (!isPassive(device) && device.category !== 'pdu') {
    if (device.powered) {
      out.lamps.push([STATUS_LAMPS.x, STATUS_LAMPS.power, z + 2, '#3dff7c', 9], [STATUS_LAMPS.x, STATUS_LAMPS.system, z + 2, '#35b6ff', 9]);
    }
    // Folded edges catch the light.
    for (const side of [-1, 1]) out.solid.push([0, side * (high / 2 - 0.7), z + 0.9, 438, 1, 1.8, TRIM]);
  }
  // At the back: a frame around every fan, a handle and a latch on every power supply.
  if (!isPassive(device) && device.category !== 'pdu') {
    for (const x of fanSpots(device)) {
      const wide = fanSize(high);
      for (const side of [-1, 1]) out.solid.push([x + side * wide * 0.55, 0, -z - 1, 1.6, wide + 1.5, 2, TRIM], [x, side * wide * 0.52, -z - 1, wide * 1.1, 1.6, 2, TRIM]);
      out.solid.push([x, 0, -z - 0.9, wide * 0.3, wide * 0.3, 1.6, DARK]);
      // Its blades, and the guard in front of them.
      if (ultra) {
        for (let i = 0; i < 7; i++) {
          const a = (i * Math.PI * 2) / 7;
          out.solid.push([x + Math.cos(a) * wide * 0.27, Math.sin(a) * wide * 0.27, -z - 0.5, wide * 0.3, wide * 0.13, 0.8, '#2b3643', 0, a + 0.5]);
        }
        for (let i = 0; i < 4; i++) out.solid.push([x, 0, -z - 2, wide * 0.98, 0.9, 0.9, STEEL, 0, (i * Math.PI) / 4]);
      }
    }
    for (const p of device.ports) {
      if (p.role !== 'power' || p.face !== 'rear') continue;
      const [x, y] = [p.anchorMm[0], p.anchorMm[1]];
      out.solid.push([x + 17, y + 6, -z - 4, 1.8, 16, 7, STEEL], [x + 17, y - 9, -z - 1.6, 5, 4, 3, '#d8572f']);
    }
  }
  if (ultra) {
    // Screws in the ears, and pulls on what is too heavy to be held by them.
    for (const x of [-232.6, 232.6]) for (const y of device.heightU > 1 ? [high / 2 - 14, 14 - high / 2] : [0]) out.solid.push([x, y, z + 1.4, 6.2, 6.2, 2.6, STEEL, 0, Math.PI / 4], [x, y, z + 2.9, 4.4, 1, 0.6, DARK, 0, 0.6]);
    if (device.heightU > 1 && !isPassive(device)) for (const x of [-222, 222]) {
      out.solid.push([x, 0, z + 17, 6, high * 0.62, 5, STEEL]);
      for (const e of [-1, 1]) out.solid.push([x, e * high * 0.29, z + 8.5, 6, 5, 17, STEEL]);
    }
  }
  if (device.category === 'server') {
    const pitch = device.widthMm * 0.07 + 1.5;
    for (const row of [1, -1]) {
      for (let i = 0; i < 8; i++) {
        const [x, y] = [-device.widthMm * 0.3 + i * pitch + device.widthMm * 0.035, row * high * 0.22];
        out.solid.push([x, y, z + 1.6, pitch - 1.7, high * 0.355, 3.2, '#111821'], [x, y - high * 0.1, z + 4.4, pitch - 6, 2.6, 2.4, STEEL], [x, y + high * 0.03, z + 3.4, pitch - 7, high * 0.15, 0.6, '#1c2632']);
        if (ultra) for (let k = 0; k < 6; k++) out.solid.push([x + (k - 2.5) * ((pitch - 9) / 6), y + high * 0.03, z + 3.9, (pitch - 9) / 9, high * 0.13, 0.7, '#05080c']);
      }
    }
  } else if (device.category === 'router' && !device.modules?.length) {
    out.solid.push([24, 0, z + 0.9, 90, 27, 1.8, TRIM], [24, 0, z + 2, 84, 22.5, 0.8, '#1b232e']);
    for (const side of [-1, 1]) out.solid.push([24 + side * 37, 0, z + 3, 5, 5, 1.6, STEEL]);
  } else if (device.category === 'firewall') {
    out.solid.push([198, 0, z + 1, 15, 21, 2, DARK], [198, -2.4, z + 2.4, 9, 7.4, 1, '#ef6a5b'], [195.4, 3.6, z + 2.4, 1.6, 5, 1, '#ef6a5b'], [200.6, 3.6, z + 2.4, 1.6, 5, 1, '#ef6a5b'], [198, 6, z + 2.4, 6.8, 1.6, 1, '#ef6a5b']);
  }
  return out;
}
