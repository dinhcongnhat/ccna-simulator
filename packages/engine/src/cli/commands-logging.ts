import { DEBUG_FLAGS, type DebugFlag } from '../services/debug';
import { syslogLevel } from '../services/system-extras';
import type { LogTimestamps } from '../devices/ios-device';
import { EXEC, INVALID, abbrev, requireIos, type Command, type Session } from './common';

/** Log timestamps and numbering, `logging` destinations, login logging, and `debug`. */

/** Reads `uptime` or `datetime [msec] [localtime] [show-timezone]`. */
function timestamps(rest: string): LogTimestamps {
  const w = rest.split(/\s+/).filter(Boolean);
  if (abbrev(w[0], 'uptime') && w.length === 1) return { kind: 'uptime', msec: false, localtime: false, showTimezone: false };
  if (!abbrev(w[0], 'datetime')) throw new Error(INVALID);
  const flags = w.slice(1);
  const known = ['msec', 'localtime', 'show-timezone'];
  if (flags.some((f) => !known.some((k) => abbrev(f, k)))) throw new Error(INVALID);
  const has = (k: string) => flags.some((f) => abbrev(f, k));
  return { kind: 'datetime', msec: has('msec'), localtime: has('localtime'), showTimezone: has('show-timezone') };
}

const LEVELS = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
const PLAIN: LogTimestamps = { kind: 'uptime', msec: false, localtime: false, showTimezone: false };

export function setDebug(s: Session, flag: DebugFlag, on: boolean): string {
  requireIos(s).setDebug([flag], on);
  return DEBUG_FLAGS[flag].replace(/ is on/g, on ? ' is on' : ' is off');
}

const noDebug = (s: Session): string => {
  const d = requireIos(s);
  d.setDebug([...d.debug.flags], false);
  return 'All possible debugging has been turned off';
};

const DEBUG_HELP: Record<DebugFlag, string> = {
  'ip icmp': 'ICMP transactions',
  arp: 'IP ARP and HP Probe transactions',
  'ip packet': 'General IP debugging and IPSO security transactions',
  'ip ospf hello': 'OSPF hello events',
  'ip ospf adj': 'OSPF adjacency events',
  'ip rip': 'RIP protocol transactions',
  'eigrp packets': 'EIGRP packets',
  'isis adj-packets': 'IS-IS adjacency related packets',
  'isis update-packets': 'IS-IS update related packets',
  'ip bgp updates': 'BGP updates',
  'ip bgp events': 'BGP events',
  'ip dhcp server packet': 'DHCP server packets',
  'ip nat': 'NAT events',
  'ip policy': 'Policy routing',
  'ip pim': 'PIM joins, prunes and registers',
  'ip igmp': 'IGMP reports and leaves',
  'crypto isakmp': 'IKEv1 negotiation',
  'crypto ipsec': 'IPsec security associations',
  'ipv6 pim': 'PIM for IPv6',
  'ipv6 mld': 'MLD reports and leaves',
  'ip msdp': 'MSDP peers and the sources they tell of',
  'crypto ikev2': 'IKEv2 negotiation',
  'ppp negotiation': 'PPP link setup (LCP, IPCP)',
  'ppp authentication': 'CHAP and PAP',
  'pppoe events': 'PPPoE discovery',
  'spanning-tree events': 'Spanning tree topology events',
  'ip routing': 'Routes added to and removed from the table',
  'ip ospf events': 'OSPF events: neighbors, elections, link state changes',
  'ip ospf packet': 'OSPF packets received',
  'ip ospf spf': 'Shortest path calculations',
  'ip eigrp': 'EIGRP routes in updates',
  'ip bgp': 'BGP neighbors and their state',
  dhcp: 'DHCP client activity',
  'ip dhcp server events': 'Leases given and taken back',
  standby: 'HSRP hellos and state changes',
  vrrp: 'VRRP advertisements and state changes',
  glbp: 'GLBP hellos and state changes',
  'ip ssh': 'SSH sessions to this device',
  'aaa authentication': 'Logins and the methods that checked them',
  'aaa authorization': 'What users may do',
  radius: 'RADIUS packets and their attributes',
  tacacs: 'TACACS+ requests and answers',
  'ntp all': 'NTP events and packets',
  'ntp packet': 'NTP packets',
  'cdp packets': 'CDP packets',
  'lldp packets': 'LLDP packets',
  'ipv6 icmp': 'ICMPv6',
  'ipv6 nd': 'IPv6 neighbor discovery',
  'ipv6 packet': 'IPv6 packets',
  etherchannel: 'Ports that join and leave a channel',
  lacp: 'LACP packets',
  pagp: 'PAgP packets',
  'dot1x all': 'IEEE 802.1X',
  'sw-vlan vtp events': 'VTP advertisements and changes',
};

/** Second names of a debug. */
const SAME: Record<string, DebugFlag> = { 'dhcp detail': 'dhcp', 'ntp packets': 'ntp packet', 'ntp events': 'ntp all', 'standby events': 'standby', 'etherchannel all': 'etherchannel', dot1x: 'dot1x all', 'vrrp all': 'vrrp', 'radius authentication': 'radius', 'ip ssh client': 'ip ssh' };

const DEBUG_NAMES: [string, DebugFlag][] = [...(Object.keys(DEBUG_FLAGS) as DebugFlag[]).map((f): [string, DebugFlag] => [f, f]), ...Object.entries(SAME)];
const DEBUG_COMMANDS: Command[] = DEBUG_NAMES.flatMap(([name, flag]): Command[] => [
  { syntax: `debug ${name}`, modes: ['privileged'], help: DEBUG_HELP[flag], run: (s) => setDebug(s, flag, true) },
  { syntax: `undebug ${name}`, modes: ['privileged'], help: DEBUG_HELP[flag], run: (s) => setDebug(s, flag, false) },
  { syntax: `no debug ${name}`, modes: ['privileged'], help: DEBUG_HELP[flag], run: (s) => setDebug(s, flag, false) },
]);

export const LOGGING_COMMANDS: Command[] = [
  { syntax: 'clear logging', modes: ['privileged'], help: 'Clear logging buffer', run: (s) => {
    s.io.ask('Clear logging buffer [confirm]', (a) => {
      if (a === '' || 'yes'.startsWith(a.toLowerCase())) requireIos(s).syslog.clear();
      return '';
    });
  } },
  { syntax: 'service timestamps', modes: ['config'], help: 'Timestamp debug/log messages', run: (s) => {
    const d = requireIos(s);
    d.logTimestamps = { ...PLAIN };
    d.debugTimestamps = { ...PLAIN };
  } },
  { syntax: 'service timestamps log', modes: ['config'], help: 'Timestamp log messages', run: (s) => void (requireIos(s).logTimestamps = { ...PLAIN }) },
  { syntax: 'service timestamps debug', modes: ['config'], help: 'Timestamp debug messages', run: (s) => void (requireIos(s).debugTimestamps = { ...PLAIN }) },
  { syntax: 'service timestamps log <args...>', modes: ['config'], help: 'uptime | datetime [msec] [localtime] [show-timezone]', choices: ['datetime', 'uptime'], run: (s, [rest]) => void (requireIos(s).logTimestamps = timestamps(rest!)) },
  { syntax: 'service timestamps debug <args...>', modes: ['config'], help: 'uptime | datetime [msec] [localtime] [show-timezone]', choices: ['datetime', 'uptime'], run: (s, [rest]) => void (requireIos(s).debugTimestamps = timestamps(rest!)) },
  { syntax: 'no service timestamps', modes: ['config'], help: 'Messages without timestamps', run: (s) => {
    const d = requireIos(s);
    d.logTimestamps = d.debugTimestamps = undefined;
  } },
  { syntax: 'no service timestamps log', modes: ['config'], help: 'Log messages without timestamps', run: (s) => void (requireIos(s).logTimestamps = undefined) },
  { syntax: 'no service timestamps debug', modes: ['config'], help: 'Debug messages without timestamps', run: (s) => void (requireIos(s).debugTimestamps = undefined) },
  { syntax: 'service sequence-numbers', modes: ['config'], help: 'Stamp logger messages with a sequence number', run: (s) => void (requireIos(s).extras.sequenceNumbers = true) },
  { syntax: 'no service sequence-numbers', modes: ['config'], help: 'Messages without sequence numbers', run: (s) => void (requireIos(s).extras.sequenceNumbers = false) },

  { syntax: 'logging on', modes: ['config'], help: 'Enable logging to all enabled destinations', run: (s) => void (requireIos(s).extras.logging.enabled = true) },
  { syntax: 'no logging on', modes: ['config'], help: 'Log to the console only', run: (s) => void (requireIos(s).extras.logging.enabled = false) },
  { syntax: 'no logging buffered', modes: ['config'], help: 'Stop keeping messages in memory', run: (s) => void Object.assign(requireIos(s).extras.logging, { buffered: false, bufferedSize: undefined, bufferedLevel: undefined }) },
  { syntax: 'logging monitor', modes: ['config'], help: 'Set terminal line (monitor) logging level', run: (s) => void Object.assign(requireIos(s).extras.logging, { monitor: true, monitorLevel: undefined }) },
  { syntax: 'logging monitor <level>', modes: ['config'], help: 'Set terminal line (monitor) logging level', choices: LEVELS, run: (s, [l]) => void Object.assign(requireIos(s).extras.logging, { monitor: true, monitorLevel: syslogLevel(l) }) },
  { syntax: 'no logging monitor', modes: ['config'], help: 'No log messages on terminal lines', run: (s) => void (requireIos(s).extras.logging.monitor = false) },
  { syntax: 'logging source-interface <name...>', modes: ['config'], help: 'Interface whose address syslog packets carry', run: (s, [name]) => {
    const i = requireIos(s).findIface(name!);
    if (!i) throw new Error(INVALID);
    requireIos(s).extras.logging.sourceInterface = i.name;
  } },
  { syntax: 'no logging source-interface', modes: ['config'], help: 'Use the outgoing interface address', run: (s) => void (requireIos(s).extras.logging.sourceInterface = undefined) },

  { syntax: 'login on-success log', modes: ['config'], help: 'Log successful logins', run: (s) => void (requireIos(s).extras.loginLog.success = true) },
  { syntax: 'login on-failure log', modes: ['config'], help: 'Log failed logins', run: (s) => void (requireIos(s).extras.loginLog.failure = true) },
  { syntax: 'no login on-success log', modes: ['config'], help: 'Do not log successful logins', run: (s) => void (requireIos(s).extras.loginLog.success = false) },
  { syntax: 'no login on-failure log', modes: ['config'], help: 'Do not log failed logins', run: (s) => void (requireIos(s).extras.loginLog.failure = false) },

  ...DEBUG_COMMANDS,
  { syntax: 'undebug all', modes: ['privileged'], help: 'Turn all debugging off', run: noDebug },
  { syntax: 'no debug all', modes: ['privileged'], help: 'Turn all debugging off', run: noDebug },
  { syntax: 'show debugging', modes: EXEC, help: 'State of each debugging option', run: (s) => requireIos(s).debug.show() },
];

