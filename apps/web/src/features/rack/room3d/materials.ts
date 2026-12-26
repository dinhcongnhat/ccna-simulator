import * as THREE from 'three';
import lockup from '../../../assets/brand/lockup.webp';
import wallpaper from '../../../assets/brand/screen.webp';

/**
 * The few surfaces the whole room is made of. They live as long as the picture does: turning the
 * quality or the theme changes their numbers, never the objects, so nothing has to load again.
 */
export interface Surfaces {
  /** Solids that bring their own colours. */
  painted: THREE.MeshStandardMaterial;
  /** Small boxes, each with a colour. */
  metal: THREE.MeshStandardMaterial;
  /** The same up close only: comes and goes with the distance. */
  detail: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  /** Shines by itself, whatever the lamps in the room do. */
  lit: THREE.MeshBasicMaterial;
  shine: THREE.MeshBasicMaterial;
  shade: THREE.MeshBasicMaterial;
  sign: THREE.MeshBasicMaterial;
  screen: THREE.MeshBasicMaterial;
  /** Where something would land, see-through. */
  spot: THREE.MeshBasicMaterial;
  /** Over a socket that fits. */
  mark: THREE.MeshBasicMaterial;
  /** How wide the thinnest line is, for every metre it is away. */
  least: { value: number };
  dispose(): void;
}

const LEAST_PX = 1.5;
const GROW = {
  // A box grows along its own sides, a tube along its normals.
  box: 'transformed *= max(vec3(1.0), least * -(modelViewMatrix * instanceMatrix * vec4(transformed, 1.0)).z / vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));',
  tube: 'transformed += objectNormal * max(0.0, least * -(modelViewMatrix * vec4(transformed, 1.0)).z / 2.0 - 0.0026);',
};
/** What is thinner on the screen than a line can be drawn breaks up, and sparkles as the picture moves. So it is drawn a little wider from afar. */
export function neverThin<T extends THREE.Material>(material: T, least: Surfaces['least'], shape: keyof typeof GROW): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.least = least;
    shader.vertexShader = `uniform float least;\n${shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${GROW[shape]}`)}`;
  };
  material.customProgramCacheKey = () => `never-thin-${shape}`;
  return material;
}
/** To be told before every picture, for the window may have another size. */
export function fitLines(s: Surfaces, camera: THREE.PerspectiveCamera, pixels: number): void {
  s.least.value = (LEAST_PX * 2 * Math.tan((camera.fov * Math.PI) / 360)) / pixels;
}

/** A picture that shows up when it has loaded; until then its surface has a plain colour. */
function picture(url: string, material: THREE.MeshBasicMaterial, ready: () => void): THREE.Texture {
  const t = new THREE.TextureLoader().load(url, () => {
    material.map = t;
    material.visible = true;
    material.needsUpdate = true;
    ready();
  });
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeSurfaces(glow: THREE.Texture, ready: () => void): Surfaces {
  const unlit = (o: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, ...o });
  const seeThrough = { transparent: true, depthWrite: false } as const;
  const least = { value: 0 };
  const s = {
    // Some of its sheets are seen from one side only; the light goes by the same side, or they would keep it out.
    painted: new THREE.MeshStandardMaterial({ vertexColors: true, shadowSide: THREE.FrontSide }),
    metal: new THREE.MeshStandardMaterial(),
    detail: new THREE.MeshStandardMaterial({ transparent: true }),
    glass: new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.45, roughness: 0.15, metalness: 0, depthWrite: false }),
    wood: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02 }),
    lit: neverThin(unlit(), least, 'box'),
    shine: unlit({ map: glow, blending: THREE.AdditiveBlending, ...seeThrough }),
    shade: unlit({ map: glow, opacity: 0.72, ...seeThrough }),
    sign: unlit({ visible: false, ...seeThrough }),
    screen: unlit({ color: '#0b1526' }),
    spot: unlit({ opacity: 0.34, ...seeThrough }),
    mark: unlit({ opacity: 0.6, ...seeThrough }),
  };
  const pictures = [picture(lockup, s.sign, ready), picture(wallpaper, s.screen, () => { s.screen.color.set('#ffffff'); ready(); })];
  return {
    ...s,
    least,
    dispose: () => {
      for (const x of Object.values(s)) x.dispose();
      for (const p of pictures) p.dispose();
    },
  };
}

/** Metal needs a room to reflect; without one it would be black, so it is painted instead. */
export function tune(s: Surfaces, high: boolean): void {
  const finish = (m: THREE.MeshStandardMaterial, metalness: number, roughness: number) => {
    m.metalness = high ? metalness : metalness * 0.2;
    m.roughness = high ? roughness : Math.max(roughness, 0.6);
  };
  finish(s.painted, 0.42, 0.44);
  finish(s.metal, 0.45, 0.42);
  finish(s.detail, 0.45, 0.42);
}

/** Lamps on the ceiling and light from the sides, for metal to reflect. Drawn once. */
export function makeReflections(gl: THREE.WebGLRenderer, dark: boolean): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const add = (color: string, strength: number, size: [number, number, number], at: [number, number, number], side: THREE.Side = THREE.FrontSide) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side }));
    m.scale.set(...size);
    m.position.set(...at);
    room.add(m);
  };
  add(dark ? '#16263f' : '#b9c6d6', dark ? 0.7 : 0.75, [20, 9, 20], [0, 1.5, 0], THREE.BackSide);
  for (const x of [-3.6, 0, 3.6]) for (const z of [-3.4, 3.4]) add('#eaf4ff', dark ? 7 : 8, [0.7, 0.1, 4.6], [x, 5.6, z]);
  for (const z of [-9.6, 9.6]) {
    add('#cfe5ff', dark ? 1.5 : 1.7, [11, 1.7, 0.1], [0, 2.6, z]);
    add('#2f9dff', dark ? 1.5 : 0.7, [3, 0.35, 0.1], [-4, 0.3, z]);
  }
  for (const x of [-9.6, 9.6]) add('#a9cdf7', dark ? 1.7 : 1.6, [0.1, 3.4, 6], [x, 2, 0]);
  const maker = new THREE.PMREMGenerator(gl);
  const out = maker.fromScene(room, 0.035);
  maker.dispose();
  room.traverse((o) => o instanceof THREE.Mesh && (o.material as THREE.Material).dispose());
  box.dispose();
  return out;
}
