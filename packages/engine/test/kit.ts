import { expect } from 'vitest';
import { captureDevice, CliSession, configureDevice, runningConfig, Topology, type Device, type IosDevice, type Pc } from '../src/index';

/** Types configuration lines on a device; returns the lines it complained about. */
export const type = (d: IosDevice, lines: string | string[]): string[] => {
  const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
  cli.execute('configure terminal');
  return (typeof lines === 'string' ? lines.split('\n') : lines).map((l) => l.trim()).filter(Boolean).map((l) => [l, cli.execute(l)] as const).filter(([, x]) => /^%(?! Interface)|\^/m.test(x) && !/^%[A-Z]/.test(x)).map(([l, x]) => `${l} -> ${x}`);
};
export const show = (d: IosDevice, line: string): string => new CliSession(d, { loggedIn: true, privilege: 15 }).execute(line);
export const settle = (net: Topology, rounds = 10, ms = 1000): void => {
  for (let k = 0; k < rounds; k++) net.advance(ms), net.converge();
};
export const pings = (net: Topology, pc: Pc, dst: string): boolean => {
  const p = pc.pingAny(dst, 3);
  net.run();
  return p.at(-1)!.success;
};
/** The configuration survives being saved and loaded on a new device of the same kind. */
export const roundTrip = <D extends IosDevice>(d: D, fresh: D): void => {
  const again = new Topology().add(fresh as Device) as D;
  configureDevice(again, captureDevice(d));
  const text = (x: IosDevice) => runningConfig(x).split('\n').slice(3);
  expect(text(again)).toEqual(text(d));
};
