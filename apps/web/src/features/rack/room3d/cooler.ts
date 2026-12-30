import * as THREE from 'three';
import { ROOM_HIGH } from './lab';
import { Solid } from './solid';

/**
 * An air conditioner on the wall, original and without a brand: a rounded white body, an inlet on
 * top, a flap over the outlet with its vanes, and the covered pipes that go up to the ceiling.
 * It hangs with its back at z = 0 and its middle at y = 0, `hung` metres above the floor.
 */
const WIDE = 1.12;
export function coolerSolid(hung: number, dark: boolean, fine: boolean): THREE.BufferGeometry {
  const s = new Solid();
  const [white, shell, grey, pit] = dark ? ['#cfdae6', '#b9c6d4', '#7f8ea0', '#0b1119'] : ['#ffffff', '#eef2f6', '#aeb9c5', '#27313d'];
  // Its side: flat at the wall, bulging to the front, cut away at the bottom where the air comes out.
  const side = new THREE.Shape();
  side.moveTo(0, 0.155);
  side.lineTo(0.165, 0.155);
  side.bezierCurveTo(0.218, 0.15, 0.232, 0.09, 0.232, 0.02);
  side.bezierCurveTo(0.232, -0.045, 0.222, -0.075, 0.2, -0.095);
  side.lineTo(0.128, -0.152);
  side.lineTo(0, -0.155);
  side.closePath();
  const steps = fine ? 20 : 6;
  // Drawn along z and looking along x, so it is turned: its depth goes to z, its length to x.
  const body = (w: number, x: number, color: string) => s.add(new THREE.ExtrudeGeometry(side, { depth: w, bevelEnabled: fine, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: steps }), [x + w / 2, 0, 0], color, { ry: -Math.PI / 2 });
  body(WIDE - 0.07, 0, white);
  for (const e of [-1, 1]) body(0.03, e * (WIDE / 2 - 0.016), shell);
  // The inlet on top.
  s.box([WIDE - 0.12, 0.003, 0.14], [0, 0.1595, 0.085], pit);
  for (let i = 0; i < (fine ? 46 : 14); i++) s.box([0.006, 0.006, 0.142], [-(WIDE - 0.14) / 2 + (i * (WIDE - 0.14)) / (fine ? 45 : 13), 0.163, 0.085], shell);
  // The outlet: a dark mouth along the lower edge, vanes in it, and the flap that turns the air down.
  const slope = Math.atan2(0.057, 0.072);
  s.box([WIDE - 0.16, 0.004, 0.082], [0, -0.1255, 0.166], pit, { rx: -slope });
  for (let i = 0; i < (fine ? 18 : 8); i++) s.box([0.004, 0.02, 0.06], [-(WIDE - 0.2) / 2 + (i * (WIDE - 0.2)) / (fine ? 17 : 7), -0.128, 0.166], grey, { rx: -slope });
  s.soft([WIDE - 0.165, 0.006, 0.07], [0, -0.166, 0.196], white, 0.003, { rx: 0.62 });
  // The seam of the front that opens to the filters.
  s.box([WIDE - 0.075, 0.0025, 0.002], [0, -0.052, 0.2325], grey);
  if (fine) for (const e of [-1, 1]) s.soft([0.05, 0.012, 0.004], [e * 0.34, -0.066, 0.2285], shell, 0.002);
  // The pipes, in a cover: to the side, then up through the ceiling.
  const up = ROOM_HIGH - hung;
  const x = WIDE / 2 + 0.05;
  s.soft([0.09, 0.075, 0.06], [x, 0.03, 0.031], shell, 0.01);
  s.soft([0.075, up - 0.03, 0.055], [x + 0.02, (up + 0.03) / 2, 0.028], shell, 0.01);
  for (const k of [0.35, 0.7]) s.soft([0.084, 0.022, 0.062], [x + 0.02, up * k, 0.031], white, 0.006);
  s.soft([0.12, 0.02, 0.09], [x + 0.02, up - 0.011, 0.046], white, 0.006);
  return s.build();
}
