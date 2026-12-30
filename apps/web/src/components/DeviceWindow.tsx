import { Suspense, type ComponentProps } from 'react';
import { lazyPage } from '../services/pageLoad';
import { CodeLoad } from './PageLoad';
import type { DeviceConfigModal as Modal } from './DeviceConfigModal';
import type { DeviceConfigView as View } from './DeviceConfigView';

/**
 * The windows of a device: every form of every kind of device, and the programs of the computers. They
 * are loaded when the first one is opened, or a little earlier, once the page itself is up.
 */
const modal = () => import('./DeviceConfigModal');
const view = () => import('./DeviceConfigView');
const LazyModal = lazyPage(() => modal().then((m) => ({ default: m.DeviceConfigModal })));
const LazyView = lazyPage(() => view().then((m) => ({ default: m.DeviceConfigView })));

export const DeviceConfigModal = (props: ComponentProps<typeof Modal>) => (
  <Suspense fallback={<div className="device-window-loading"><CodeLoad /></div>}>
    <LazyModal {...props} />
  </Suspense>
);
export const DeviceConfigView = (props: ComponentProps<typeof View>) => (
  <Suspense fallback={<CodeLoad />}>
    <LazyView {...props} />
  </Suspense>
);

/** What the page itself needs goes first. */
const LATER_MS = 5000;

/** Asks for the windows a little later, once the browser has nothing better to do, so the first one opens at once. */
export function warmDeviceWindows(): () => void {
  const load = () => void modal().catch(() => {});
  let idle: number | undefined;
  const timer = window.setTimeout(() => {
    if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(load, { timeout: 5000 });
    else load();
  }, LATER_MS);
  return () => {
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
