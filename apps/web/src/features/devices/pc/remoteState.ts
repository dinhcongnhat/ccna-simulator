import type { Pc } from '@ccna-sim/engine';

/** For the taskbar: whether this PC is on the VPN or dialled in. */
export const remoteState = (pc: Pc): 'vpn' | 'dial' | undefined => (pc.remote.connected ? 'vpn' : pc.remote.dialSession ? 'dial' : undefined);
