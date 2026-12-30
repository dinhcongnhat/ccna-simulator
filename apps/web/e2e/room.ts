import { expect, test, type Page } from '@playwright/test';

type Vec = { clone(): Vec; set(x: number, y: number, z: number): Vec; project(c: unknown): Vec; x: number; y: number; z: number };
interface Info {
  render: { calls: number; frame: number };
  memory: { geometries: number; textures: number };
}
type Stage = HTMLCanvasElement & {
  studioRenderer: () => { camera: { position: Vec; quaternion: { toArray(): number[] } }; gl: { info: Info } };
  portOnScreen: (ref: { deviceId: string; portId: string }) => { x: number; y: number };
};

/** The room with one rack that most tests are about; `./#/datacenter` alone opens the one with three. */
export const ONE_RACK = './#/datacenter?lab=rack-42u';
/** Opens the 3D room, or skips where there is no WebGL. */
export async function room(page: Page, address = ONE_RACK) {
  await page.goto(address);
  const id = (x: string) => page.getByTestId(x);
  await expect(page.locator('.r3d-container canvas').or(id('webgl-fallback')).first()).toBeVisible({ timeout: 30000 });
  test.skip(await id('webgl-fallback').isVisible(), 'WebGL unavailable');
  await expect.poll(() => page.evaluate(() => Boolean((document.querySelector('.r3d-container canvas') as Stage | null)?.studioRenderer)), { timeout: 30000 }).toBe(true);
  // The view may load once more after it first shows.
  await expect.poll(async () => (await page.locator('.r3d-container canvas').boundingBox())?.width ?? 0).toBeGreaterThan(200);
  const canvas = page.locator('.r3d-container canvas');
  const still = () => expect(id('rack-3d-viewport')).toHaveAttribute('aria-busy', 'false');
  /** Where a point of the room (metres) is on the screen. */
  const at = (x: number, y: number, z: number) =>
    page.evaluate(
      ([px, py, pz]) => {
        const c = document.querySelector('.r3d-container canvas') as Stage;
        const { camera } = c.studioRenderer();
        const r = c.getBoundingClientRect();
        const v = camera.position.clone().set(px!, py!, pz!).project(camera);
        return { x: r.left + ((v.x + 1) * r.width) / 2, y: r.top + ((1 - v.y) * r.height) / 2 };
      },
      [x, y, z],
    );
  const camera = () =>
    page.evaluate(() => {
      const { camera: c } = (document.querySelector('.r3d-container canvas') as Stage).studioRenderer();
      return { angle: c.quaternion.toArray().map((n) => n.toFixed(4)).join(), x: c.position.x, y: c.position.y, z: c.position.z };
    });
  /** Where the middle of a port is on the screen. */
  const port = (deviceId: string, portId: string) => canvas.evaluate((c, ref) => (c as Stage).portOnScreen(ref), { deviceId, portId });
  /** What the graphics card has been given so far. */
  const drawn = () =>
    canvas.evaluate((c) => {
      const { info } = (c as Stage).studioRenderer().gl;
      return { calls: info.render.calls, frames: info.render.frame, ...info.memory };
    });
  /** Waits until nothing is drawn any more. */
  const settled = async () => {
    let before = -1;
    await expect
      .poll(async () => {
        const { frames } = await drawn();
        const same = frames === before;
        before = frames;
        return same;
      }, { intervals: [300], timeout: 20000 })
      .toBe(true);
  };
  return { id, canvas, at, camera, still, port, drawn, settled };
}
/** Height of the middle of a rack unit, in metres. */
export const unit = (u: number) => 0.09 + (u - 0.5) * 0.04445;

/**
 * Looks at every picture the room draws. One that differs from both the picture before and the one
 * after it, while those two are alike, is a blink; so is a canvas that is shown after it was made
 * larger or smaller but not drawn yet.
 */
export async function watchPictures(page: Page) {
  await page.evaluate(() => {
    type Renderer = { render: (...a: unknown[]) => void; setSize: (...a: unknown[]) => void; getRenderTarget(): unknown };
    const canvas = document.querySelector('.r3d-container canvas') as HTMLCanvasElement & { studioRenderer(): { gl: Renderer; scene: { visible: boolean }; invalidate(): void } };
    const { gl } = canvas.studioRenderer();
    const small = document.createElement('canvas');
    [small.width, small.height] = [64, 28];
    const ctx = small.getContext('2d', { willReadFrequently: true })!;
    const seen = { pictures: [] as Uint8ClampedArray[], blank: 0 };
    let cleared = 0;
    const [render, setSize] = [gl.render.bind(gl), gl.setSize.bind(gl)];
    gl.render = (...a) => {
      render(...a);
      if (gl.getRenderTarget()) return;
      cleared = 0;
      ctx.drawImage(canvas, 0, 0, 64, 28);
      seen.pictures.push(ctx.getImageData(0, 0, 64, 28).data);
    };
    gl.setSize = (...a) => {
      const before = canvas.width * 1e5 + canvas.height;
      setSize(...a);
      if (canvas.width * 1e5 + canvas.height !== before) cleared = performance.now();
    };
    // After every frame of the browser: what was cleared before it began should have been drawn in it.
    const look = () =>
      requestAnimationFrame(() => {
        const began = performance.now();
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          if (cleared && cleared < began) seen.blank++;
          look();
        };
        port2.postMessage(0);
      });
    look();
    Object.assign(window, { seenPictures: seen });
  });
  /**
   * What was wrong since the last time this was asked. While something travels, thin lines (an outline,
   * a cable) pass a spot within one picture; what counts then is a patch that nothing passes so fast.
   */
  const result = (travels = false) =>
    page.evaluate((travels) => {
      const seen = (window as unknown as { seenPictures: { pictures: Uint8ClampedArray[]; blank: number } }).seenPictures;
      const { pictures, blank } = seen;
      const far = (a: Uint8ClampedArray, b: Uint8ClampedArray, i: number) => Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
      let blinks = 0;
      for (let n = 1; n < pictures.length - 1; n++) {
        const [a, b, c] = [pictures[n - 1]!, pictures[n]!, pictures[n + 1]!];
        const spots = Array.from({ length: 64 * 28 }, (_, k) => Math.min(far(a, b, k * 4), far(b, c, k * 4)) > 45 && far(a, c, k * 4) < 12);
        const patches = spots.filter((on, k) => on && k % 64 < 63 && spots[k + 1] && spots[k + 64] && spots[k + 65]).length;
        if (travels ? patches >= 2 : spots.filter(Boolean).length >= 3) blinks++;
      }
      seen.pictures = pictures.slice(-1);
      seen.blank = 0;
      return { pictures: pictures.length, blinks, blank };
    }, travels);
  /** Leaves everything out of one picture, to see that a blink would be noticed. */
  const blinkOnce = () =>
    page.evaluate(async () => {
      const { scene, invalidate } = (document.querySelector('.r3d-container canvas') as unknown as { studioRenderer(): { scene: { visible: boolean }; invalidate(): void } }).studioRenderer();
      for (const visible of [true, false, true, true]) {
        scene.visible = visible;
        invalidate();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    });
  return { result, blinkOnce };
}
