import { lazy, type ComponentType } from 'react';
import { create } from 'zustand';

/** How much of a page has arrived, by the size of its files. Undefined where that is not known (the dev server). */
export const usePageLoad = create<{ percent?: number }>(() => ({}));

const FILES = 'link[rel=modulepreload], link[rel=preload][as=script], link[rel=stylesheet]';
const files = () => document.head.querySelectorAll<HTMLLinkElement>(FILES);
let sizes: Record<string, number> | undefined;
let pending = 0;
let total = 0;
let done = 0;

/** KB of a file, written into the page by the build (vite.config.ts). Small files are not listed. */
function sizeOf(link: HTMLLinkElement): number {
  if (!sizes) {
    try { sizes = JSON.parse(document.getElementById('chunk-sizes')?.textContent ?? '{}') as Record<string, number>; }
    catch { sizes = {}; }
  }
  return sizes[link.href.slice(link.href.lastIndexOf('/') + 1)] ?? 5;
}

/** The import of a page adds one link for every file it still needs: the files that finish are the progress. */
export async function withProgress<T>(load: () => Promise<T>): Promise<T> {
  const known = new Set(files());
  const first = pending++ === 0;
  const result = load();
  for (const link of files()) {
    if (known.has(link)) continue;
    const size = sizeOf(link);
    total += size;
    const arrived = () => {
      done += size;
      usePageLoad.setState((s) => ({ percent: Math.max(s.percent ?? 0, Math.min(99, Math.floor((100 * done) / total))) }));
    };
    link.addEventListener('load', arrived, { once: true });
    link.addEventListener('error', arrived, { once: true });
  }
  const measured = total > 0;
  // React asks for the page while it renders, where no other component may be updated.
  if (first) queueMicrotask(() => usePageLoad.setState({ percent: measured ? 0 : undefined }));
  try {
    return await result;
  } finally {
    if (--pending === 0) total = done = 0;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const lazyPage = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy(() => withProgress(load));

/** Runs once the browser has shown the current state. A hidden tab paints nothing, so it does not wait there. */
export function afterPaint(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (document.hidden) {
    timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  const frame = requestAnimationFrame(() => { timer = setTimeout(run); });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
