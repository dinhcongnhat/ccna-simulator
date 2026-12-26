import { rendererName } from './room3d/renderer';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
let bySoftware: boolean | undefined;
/** There is no graphics card: the processor draws, so it gets the simple picture. Known once `detectWebGL` has looked. */
export const drawnByProcessor = () => Boolean(bySoftware);

/** Whether this browser can draw in 3D at all; without it there is Rack 2D (A13). */
export function detectWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if ((window as unknown as { __DISABLE_WEBGL_TEST__?: boolean }).__DISABLE_WEBGL_TEST__) return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (gl) bySoftware ??= SOFTWARE.test(rendererName(gl));
    // Browsers allow only a few at a time.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}
