import { L3Device } from '../devices/l3-device';
import type { Interface } from '../devices/device';
import { abbrev, iface, IF_MODES, int, INVALID, L2_IF_MODES, requireIos, requireL3, requireSwitch, type Command, type Session } from './common';

/**
 * The `no` forms people get by typing `no` in front of a line of the running-config, for settings
 * whose own module only has a shorter form.
 */

/** Settings typed on a port-channel apply to its members too. */
const changed = (s: Session): void => requireSwitch(s).syncChannel(iface(s));

/** `no ip hello-interval eigrp 100 [10]`. */
function eigrpTimer(key: 'hello' | 'hold') {
  return (s: Session, [as]: string[]): void => {
    const i: Interface = iface(s);
    const n = int(as, 1, 65535);
    if (!i.eigrp?.[n]) return;
    const { [key]: _gone, ...rest } = i.eigrp[n];
    const { [n]: _old, ...others } = i.eigrp;
    i.eigrp = Object.keys(rest).length ? { ...others, [n]: rest } : others;
  };
}

function removeSpan(s: Session, id: string, name: string, side: 'source' | 'destination'): void {
  const sw = requireSwitch(s);
  const n = int(id, 1, 66);
  const session = sw.extras.span.get(n);
  if (!session) return;
  const port = sw.iface(name);
  if (side === 'source') session.sources = session.sources.filter((x) => x.name !== port.name);
  else if (session.destination === port.name) session.destination = undefined;
  if (!session.sources.length && !session.destination) sw.extras.span.delete(n);
}

export const NO_COMMANDS: Command[] = [
  { syntax: 'no ip address dhcp', modes: IF_MODES, help: 'Stop being a DHCP client', run: (s) => {
    const i = iface(s);
    if (i.dhcpClient && s.device instanceof L3Device) s.device.disableDhcpClient(i);
    i.ip = undefined;
  } },
  ...(['hello', 'hold'] as const).flatMap((key): Command[] => {
    const syntax = `no ip ${key === 'hello' ? 'hello-interval' : 'hold-time'} eigrp <as>`;
    return [syntax, `${syntax} <seconds>`].map((x) => ({ syntax: x, modes: IF_MODES, help: `Default EIGRP ${key} time`, run: eigrpTimer(key) }));
  }),
  { syntax: 'no switchport', modes: L2_IF_MODES, help: 'Make this a routed port', run: (s) => requireSwitch(s).setRouted(iface(s), true) },
  { syntax: 'switchport', modes: L2_IF_MODES, help: 'Make this a switchport again', run: (s) => requireSwitch(s).setRouted(iface(s), false) },
  ...['no switchport access vlan', 'no switchport access vlan <id>'].map((syntax): Command => ({ syntax, modes: L2_IF_MODES, help: 'Back to VLAN 1', run: (s) => {
    iface(s).accessVlan = 1;
    changed(s);
  } })),
  ...['no switchport trunk native vlan', 'no switchport trunk native vlan <id>'].map((syntax): Command => ({ syntax, modes: L2_IF_MODES, help: 'Back to VLAN 1', run: (s) => {
    iface(s).nativeVlan = 1;
    changed(s);
  } })),
  ...['no switchport trunk allowed vlan', 'no switchport trunk allowed vlan <list>'].map((syntax): Command => ({ syntax, modes: L2_IF_MODES, help: 'Allow every VLAN', run: (s) => {
    iface(s).allowedVlans = 'all';
    changed(s);
  } })),
  { syntax: 'no spanning-tree guard root', modes: L2_IF_MODES, help: 'Remove root guard', run: (s) => {
    requireSwitch(s);
    delete iface(s).stp?.guardRoot;
  } },
  { syntax: 'no monitor session <id> source interface <name>', modes: ['config'], help: 'Remove a SPAN source', run: (s, [id, name]) => removeSpan(s, id!, name!, 'source') },
  { syntax: 'no monitor session <id> source interface <name> <direction>', modes: ['config'], help: 'Remove a SPAN source', run: (s, [id, name]) => removeSpan(s, id!, name!, 'source') },
  { syntax: 'no monitor session <id> destination interface <name>', modes: ['config'], help: 'Remove the SPAN destination', run: (s, [id, name]) => removeSpan(s, id!, name!, 'destination') },
  { syntax: 'no ip prefix-list <name> seq <n>', modes: ['config'], help: 'Remove one entry', run: (s, [name, n]) => removePrefix(s, name!, n!) },
  { syntax: 'no ip prefix-list <name> seq <n> <rule...>', modes: ['config'], help: 'Remove one entry', run: (s, [name, n]) => removePrefix(s, name!, n!) },
  { syntax: 'no route-map <name> <action> <0-65535>', modes: ['config'], help: 'Remove one entry', run: (s, [name, action, n]) => {
    if (!abbrev(action, 'permit') && !abbrev(action, 'deny')) throw new Error(INVALID);
    const maps = requireL3(s).routeMaps;
    const left = (maps.get(name!) ?? []).filter((e) => e.seq !== int(n, 0, 65535));
    if (left.length) maps.set(name!, left);
    else maps.delete(name!);
  } },
  { syntax: 'no snmp-server enable traps <types...>', modes: ['config'], help: 'Stop sending traps', run: (s) => void (requireIos(s).snmp.trapsEnabled = false) },
  { syntax: 'no enable secret <rest...>', modes: ['config'], help: 'Remove the enable secret', run: (s) => void (requireIos(s).mgmt.enableSecret = undefined) },
  { syntax: 'no login local', modes: ['config-line'], help: 'Stop using the local user database', run: (s) => void (s.currentLine!.login = 'none') },
  ...['no exec-timeout', 'no exec-timeout <minutes> <seconds>'].map((syntax): Command => ({ syntax, modes: ['config-line'], help: 'Back to 10 minutes', run: (s) => void (s.currentLine!.execTimeout = undefined) })),
];

function removePrefix(s: Session, name: string, seq: string): void {
  const lists = requireL3(s).prefixLists;
  const left = (lists.get(name) ?? []).filter((e) => e.seq !== int(seq, 1, 4294967294));
  if (left.length) lists.set(name, left);
  else lists.delete(name);
}
