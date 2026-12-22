import { create } from 'zustand';
import { useNetwork } from './network';
import { useStudio } from './studio';

/**
 * The one clock of the app. Each real second moves the network on screen on by a second: Sandbox,
 * a lab and My Lab share one network; the Data Center has its own. The clock stops while the tab is
 * hidden, and on return makes up at most half a minute, so a tab left open overnight does not
 * replay the night. Passing time is not an edit: it does not touch undo, revisions or autosave.
 */

const STEP_MS = 1000;
const MAX_CATCH_UP_MS = 30_000;

/** Bumped every simulated second, for consoles and views that show ages, counters and rates. */
export const useSimClock = create<{ seconds: number }>(() => ({ seconds: 0 }));

export function startSimClock(dataCenter: () => boolean): () => void {
  let last = performance.now();
  const step = () => {
    if (document.hidden) return;
    const now = performance.now();
    const passed = Math.min(MAX_CATCH_UP_MS, Math.floor((now - last) / STEP_MS) * STEP_MS);
    if (passed < STEP_MS) return;
    // Keep the remainder, so the clock neither drifts nor skips.
    last = now - ((now - last) % STEP_MS);
    if (dataCenter()) useStudio.getState().tick(passed);
    else useNetwork.getState().tick(passed);
    useSimClock.setState((s) => ({ seconds: s.seconds + passed / STEP_MS }));
  };
  const timer = window.setInterval(step, 250);
  document.addEventListener('visibilitychange', step);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', step);
  };
}
