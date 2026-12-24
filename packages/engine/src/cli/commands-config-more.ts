import { parseClockSet } from '../services/ntp';
import type { KeyLife } from '../services/key-chains';
import { IF_MODES, INVALID, L2_IF_MODES, abbrev, iface, int, requireIos, requireL3, requireRouter, requireSwitch, vlanId, wrong, type Command, type Mode, type Session } from './common';
import { KEPT_MARK, knobs } from './kept';

/** Configuration commands that the files by subject have no place for. */

const CONFIG: Mode[] = ['config'];
const R: Mode[] = ['config-router', 'config-rtr'];
const KEY: Mode[] = ['config-keychain-key'];
const LINE: Mode[] = ['config-line'];
const POOL: Mode[] = ['dhcp-config'];

// ---------------------------------------------------------------- key chains

function lifeOf(s: Session, make = false): KeyLife | undefined {
  const { keyLives } = requireL3(s);
  const at = s.currentName!;
  if (make && !keyLives.has(at)) keyLives.set(at, {});
  return keyLives.get(at);
}

/** `accept-lifetime 00:00:00 Jan 1 2026 infinite|duration <s>|<time> <month> <day> <year>`. */
function setLife(s: Session, which: 'accept' | 'send', text: string): void {
  const w = text.trim().split(/\s+/);
  const local = abbrev(w[0], 'local');
  if (local) w.shift();
  const { timezone } = requireIos(s).ntp;
  const zone = local ? timezone : { name: 'UTC', hours: 0, minutes: 0 };
  if (w.length < 5) throw new Error('Incomplete command.');
  const from = parseClockSet(w[0]!, w[1]!, w[2]!, w[3]!, zone);
  const rest = w.slice(4);
  let to: number;
  if (abbrev(rest[0], 'infinite') && rest.length === 1) to = Infinity;
  else if (abbrev(rest[0], 'duration') && rest.length === 2) to = from + int(rest[1], 1, 2_147_483_646) * 1000;
  else if (rest.length === 4) to = parseClockSet(rest[0]!, rest[1]!, rest[2]!, rest[3]!, zone);
  else throw wrong(rest.at(-1)!);
  if (to <= from) throw new Error('The end of the lifetime must be after its start');
  lifeOf(s, true)![which] = { from, to, text: text.trim().replace(/\s+/g, ' ') };
}

const ALGORITHMS = ['md5', 'hmac-sha-1', 'hmac-sha-256', 'hmac-sha-384', 'hmac-sha-512'];

const keyCommands: Command[] = [
  ...(['accept', 'send'] as const).flatMap((k): Command[] => [
    { syntax: `${k}-lifetime <start...>`, modes: KEY, help: `When this key may be ${k === 'accept' ? 'accepted' : 'sent'}: hh:mm:ss <month> <day> <year> infinite | duration <seconds> | <end>`, run: (s, [t]) => setLife(s, k, t!) },
    { syntax: `no ${k}-lifetime`, modes: KEY, help: 'Always', run: (s) => void delete lifeOf(s)?.[k] },
    { syntax: `no ${k}-lifetime <start...>`, modes: KEY, help: 'Always', run: (s) => void delete lifeOf(s)?.[k] },
  ]),
  { syntax: 'cryptographic-algorithm <algorithm>', modes: KEY, help: ALGORITHMS.join(' | '), choices: ALGORITHMS, run: (s, [a]) => {
    const hit = ALGORITHMS.find((x) => x === a!.toLowerCase()) ?? ALGORITHMS.find((x) => abbrev(a, x));
    if (!hit) throw wrong(a!);
    lifeOf(s, true)!.algorithm = hit;
  } },
  { syntax: 'no cryptographic-algorithm', modes: KEY, help: 'MD5', run: (s) => void delete lifeOf(s)?.algorithm },
];

// ---------------------------------------------------------------- router

const routerCommands: Command[] = [
  { syntax: 'router ospfv3 <pid>', modes: ['config', ...R], help: 'OSPFv3 process for IPv6 (the same process as ipv6 router ospf)', run: (s, [n]) => s.execute(`ipv6 router ospf ${n}`) },
  { syntax: 'no router ospfv3 <pid>', modes: CONFIG, help: 'Remove the process', run: (s, [n]) => s.execute(`no ipv6 router ospf ${n}`) },
  ...['address-family ipv6 unicast', 'address-family ipv6', 'exit-address-family'].map((syntax): Command => ({ syntax, modes: ['config-rtr'], help: syntax.startsWith('exit') ? 'Leave the address family' : 'IPv6 is the address family of this process', run: () => undefined })),
  { syntax: 'ospfv3 <pid> ipv6 area <area>', modes: IF_MODES, help: 'Run OSPFv3 on this interface', run: (s, [p, a]) => s.execute(`ipv6 ospf ${p} area ${a}`) },
  { syntax: 'no ospfv3 <pid> ipv6 area <area>', modes: IF_MODES, help: 'Stop OSPFv3 here', run: (s, [p, a]) => s.execute(`no ipv6 ospf ${p} area ${a}`) },
  { syntax: 'show ospfv3 neighbor', modes: ['user', 'privileged'], help: 'OSPFv3 neighbors', run: (s) => s.execute('show ipv6 ospf neighbor') },
  { syntax: 'show ospfv3 interface', modes: ['user', 'privileged'], help: 'OSPFv3 settings per interface', run: (s) => s.execute('show ipv6 ospf interface') },
  { syntax: 'show ospfv3 database', modes: ['user', 'privileged'], help: 'OSPFv3 link-state database', run: (s) => s.execute('show ipv6 ospf database') },

  { syntax: 'tunnel mode ipv6ip', modes: IF_MODES, help: 'IPv6 right inside IPv4 (a manual tunnel)', run: (s) => {
    const i = iface(s);
    if (i.kind !== 'tunnel') throw new Error(INVALID);
    Object.assign(i.tunnel!, { mode: 'ipip', six: true, multipoint: undefined });
  } },
  { syntax: 'channel-group <1-64>', modes: L2_IF_MODES, help: 'Bundle this port into a port-channel, without a protocol', run: (s, [n]) => {
    if (s.device.kind === 'switch') throw new Error('% Incomplete command.');
    return requireRouter(s).joinChannel(iface(s), int(n, 1, 64), 'on');
  } },
  { syntax: 'ip accounting', modes: IF_MODES, help: 'Count packets per address pair', run: (s) => s.execute('ip accounting output-packets') },
  { syntax: 'no ip accounting', modes: IF_MODES, help: 'Stop counting', run: (s) => s.execute('no ip accounting output-packets') },
  { syntax: 'access-class <acl> out', modes: LINE, help: 'Where users of this line may connect to', run: (s, [acl]) => requireIos(s).kept.set(lineSection(s), 'access-class out', `access-class ${acl} out`) },
  { syntax: 'no access-class <acl> out', modes: LINE, help: 'Anywhere', run: (s) => requireIos(s).kept.unset(lineSection(s), 'access-class out') },
  ...knobs([
    { syntax: 'ip classless', modes: CONFIG, help: 'Use the best route for a packet, whatever its class (always so here)', on: true },
    { syntax: 'ip arp proxy disable', modes: CONFIG, help: 'No proxy ARP on any interface', real: true },
    { syntax: 'ip access-list log-update threshold <0-2147483647>', modes: CONFIG, help: 'Matches between two log lines' },
    { syntax: 'license accept end user agreement', modes: CONFIG, help: 'Accept the license terms' },
    { syntax: 'file prompt <alert|noisy|quiet>', modes: CONFIG, help: 'How much file commands ask', key: 2 },
    { syntax: 'ip nat log translations syslog', modes: CONFIG, help: 'Log every translation' },
    { syntax: 'ip nat service <name...>', modes: CONFIG, help: 'Protocols whose payload NAT also changes', key: 4 },
    { syntax: 'ip dhcp relay information option', modes: CONFIG, help: 'Add option 82 when relaying' },
    { syntax: 'ip dhcp bootp ignore', modes: CONFIG, help: 'Do not answer BOOTP (never answered here)' },
    { syntax: 'client-name <name>', modes: POOL, help: 'Name of the client this address is for' },
    { syntax: 'tunnel path-mtu-discovery', modes: IF_MODES, help: 'Find the largest packet for the tunnel' },
    { syntax: 'ip route-cache', modes: IF_MODES, help: 'Fast switching', on: true },
    { syntax: 'ip rip v2-broadcast', modes: IF_MODES, help: 'Send version 2 updates as broadcasts' },
    { syntax: 'ip dhcp client lease <0-365>', modes: IF_MODES, help: 'Days to ask for' },
    { syntax: 'ipv6 redirects', modes: IF_MODES, help: 'Send ICMPv6 redirects', on: true },
    { syntax: 'standby delay minimum <0-10000>', modes: IF_MODES, help: 'Seconds to wait after the interface comes up', key: 2 },
    { syntax: 'standby delay minimum <0-10000> reload <0-10000>', modes: IF_MODES, help: 'The same, and after a reload', key: 2 },
    { syntax: 'standby use-bia', modes: IF_MODES, help: 'Use the address of the port for the virtual router' },
    { syntax: 'area <area> nssa translate type7 always', modes: R, help: 'Always translate type 7 LSAs here', key: 4 },
    { syntax: 'area <area> virtual-link <router-id> authentication message-digest', modes: R, help: 'Authenticate the virtual link with MD5', key: 5 },
    { syntax: 'domain-id <id>', modes: ['config-router'], help: 'Domain of this process for MPLS VPNs' },
    { syntax: 'graceful-restart', modes: R, help: 'Keep forwarding while the process restarts' },
    { syntax: 'queue-depth hello <1-2147483647>', modes: R, help: 'Hello packets waiting' },
    { syntax: 'queue-depth update <1-2147483647>', modes: R, help: 'Other packets waiting' },
    { syntax: 'timers throttle lsa all <0-600000> <1-600000> <1-600000>', modes: R, help: 'Delay between LSAs, in ms (older spelling)' },
    { syntax: 'redistribute maximum-prefix <1-4294967295>', modes: R, help: 'Most routes taken from other protocols' },
    { syntax: 'adjacency stagger <1-1000> <1-1000>', modes: R, help: 'Neighbors brought up at one time' },
    { syntax: 'discard-route external <1-254>', modes: R, help: 'Distance of the discard route of external summaries' },
    { syntax: 'discard-route internal <1-254>', modes: R, help: 'Distance of the discard route of area summaries' },
    { syntax: 'distance <1-255> <router-id> <wildcard>', modes: ['config-router'], help: 'Distance of the routes one router advertises', key: 4 },
    { syntax: 'refuse-message <text...>', modes: LINE, help: 'Text for a connection that is refused' },
    { syntax: 'logout-warning <1-4294967295>', modes: LINE, help: 'Seconds of warning before the line closes' },
    { syntax: 'activation-character <0-127>', modes: LINE, help: 'Character that wakes the line' },
    { syntax: 'monitor', modes: LINE, help: 'Send log messages to this line' },
    { syntax: 'notify', modes: LINE, help: 'Tell when another session has output' },
    { syntax: 'databits <5-8>', modes: LINE, help: 'Data bits of the serial line' },
    { syntax: 'parity <none|even|odd|space|mark>', modes: LINE, help: 'Parity of the serial line' },
    { syntax: 'modem <InOut|Dialin|Host>', modes: LINE, help: 'Modem control' },
    { syntax: 'flowcontrol <none|software|hardware>', modes: LINE, help: 'Flow control of the serial line' },
  ]),
];

function lineSection(s: Session): string {
  const { console: con, aux } = requireIos(s).mgmt;
  return s.currentLine === con ? 'line con' : s.currentLine === aux ? 'line aux' : 'line vty';
}

// ---------------------------------------------------------------- switch

const switchCommands: Command[] = [
  { syntax: 'switchport access vlan name <name>', modes: L2_IF_MODES, help: 'The VLAN with this name', run: (s, [n]) => {
    const hit = [...requireSwitch(s).vlans].find(([, name]) => name === n);
    if (!hit) throw new Error(`% VLAN name ${n} does not exist`);
    return s.execute(`switchport access vlan ${hit[0]}`);
  } },
  { syntax: 'switchport port-security violation shutdown vlan', modes: L2_IF_MODES, help: 'Shut only the VLAN the violation was in', run: (s) => {
    requireSwitch(s);
    s.execute('switchport port-security violation shutdown');
    iface(s).portSecurity!.violation = 'shutdown vlan';
  } },
  { syntax: 'mac address-table learning vlan <vlan>', modes: CONFIG, help: 'Learn addresses in a VLAN (on by default)', run: (s, [v]) => void requireSwitch(s).noLearning.delete(vlanId(v)) },
  { syntax: 'no mac address-table learning vlan <vlan>', modes: CONFIG, help: 'Do not learn there: every frame is flooded', run: (s, [v]) => {
    const sw = requireSwitch(s);
    const id = vlanId(v);
    sw.noLearning.add(id);
    sw.flushMacs((e) => e.vlan === id);
  } },
  { syntax: 'ip igmp snooping vlan <vlan> querier', modes: CONFIG, help: 'Ask the hosts of one VLAN (needs an address in it)', run: (s, [v]) => void requireSwitch(s).igmpSnooping.querierIn.add(vlanId(v)) },
  { syntax: 'no ip igmp snooping vlan <vlan> querier', modes: CONFIG, help: 'Leave asking to the routers', run: (s, [v]) => void requireSwitch(s).igmpSnooping.querierIn.delete(vlanId(v)) },
  { syntax: 'auto qos trust', modes: L2_IF_MODES, help: 'Keep the marking that arrives', run: (s) => {
    const sw = requireSwitch(s);
    const i = iface(s);
    sw.mlsQos = true;
    i.qosTrust = i.mode === 'trunk' ? 'cos' : 'dscp';
    sw.kept.set(`interface ${i.name}`, 'auto qos', 'auto qos trust');
  } },
  ...(['dot1p', 'untagged', 'none'] as const).map((w): Command => ({ syntax: `switchport voice vlan ${w}`, modes: L2_IF_MODES, help: `${{ dot1p: 'The phone tags its frames with priority only, in the access VLAN', untagged: 'The phone sends untagged frames', none: 'Tell the phone nothing' }[w]} ${KEPT_MARK}`, run: (s) => {
    requireSwitch(s).kept.set(`interface ${iface(s).name}`, 'switchport voice vlan', `switchport voice vlan ${w}`);
    iface(s).voiceVlan = undefined;
  } })),
  ...knobs([
    { syntax: 'switchport priority extend <cos|trust>', modes: L2_IF_MODES, help: 'What a phone does with the marking of the PC behind it' },
    { syntax: 'switchport priority extend cos <0-7>', modes: L2_IF_MODES, help: 'Marking for the PC behind a phone', key: 3 },
    { syntax: 'device-tracking', modes: L2_IF_MODES, help: 'Remember who is behind this port', real: true },
    { syntax: 'udld message time <1-90>', modes: CONFIG, help: 'Seconds between UDLD messages' },
    { syntax: 'pagp port-priority <0-255>', modes: L2_IF_MODES, help: 'Which port PAgP prefers' },
    { syntax: 'ip arp inspection log-buffer entries <0-1024>', modes: CONFIG, help: 'Denied packets kept' },
  ]),
];

export const CONFIG_MORE_COMMANDS: Command[] = [...keyCommands, ...routerCommands, ...switchCommands];

/** Running-config lines of a key: its lifetimes and algorithm. */
export function keyLifeLines(life: KeyLife | undefined): string[] {
  if (!life) return [];
  return [
    ...(life.accept ? [`  accept-lifetime ${life.accept.text}`] : []),
    ...(life.send ? [`  send-lifetime ${life.send.text}`] : []),
    ...(life.algorithm ? [`  cryptographic-algorithm ${life.algorithm}`] : []),
  ];
}
