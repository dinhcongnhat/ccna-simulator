import { isValidIp } from '../core/addressing';
import { displayIfName, type Interface, type PppConfig } from '../devices/device';
import { Router, type BbaGroup } from '../devices/router';
import { parseMethods } from '../services/aaa';
import { IpPool, showIpLocalPool } from '../services/ip-pool';
import { showPppAll, showPppoeSession, showPppoeStatistics } from '../services/pppoe';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, iface, int, ip, requireIos, requireIp, requireL3, requireRouter, type Command, type Mode, type Session } from './common';

/** Dial-up over Ethernet: dialers and PPP on the client, templates, BBA groups and address pools at the provider. */

/** PPP settings of the dialer or template being configured. */
function ppp(s: Session, ...kinds: Interface['kind'][]): PppConfig {
  const i = iface(s);
  if (!(kinds.length ? kinds : ['dialer', 'virtual-template']).includes(i.kind)) throw new Error(INVALID);
  return (i.ppp ??= {});
}

/** The Ethernet interface being configured: PPPoE runs on a port or a VLAN sub-interface. */
function ethernet(s: Session): NonNullable<Interface['pppoe']> {
  const i = iface(s);
  requireRouter(s);
  if (i.kind !== 'physical' && i.kind !== 'subinterface') throw new Error(INVALID);
  return (i.pppoe ??= {});
}

const secret = (text: string): string => {
  const w = text.trim().split(/\s+/);
  return w.length > 1 && w[0] === '0' ? w.slice(1).join(' ') : text.trim();
};

function group(s: Session): BbaGroup {
  const g = requireRouter(s).bbaGroups.get(s.currentName ?? '');
  if (!g) throw new Error(INVALID);
  return g;
}

const BBA: Mode[] = ['config-bba-group'];

function removePool(s: Session, name: string): void {
  const pool = requireL3(s).pools.get(name);
  if (!pool) throw new Error(`% Pool ${name} does not exist`);
  if (pool.used.size) throw new Error(`% Pool ${name} is in use by ${pool.used.size} user(s)`);
  requireL3(s).pools.delete(name);
}

export const PPP_COMMANDS: Command[] = [
  // ---- the client: a dialer, and the port it dials through
  { syntax: 'pppoe-client dial-pool-number <1-255>', modes: IF_MODES, help: 'Dial PPPoE through this port for a dialer pool', run: (s, [n]) => void (ethernet(s).dialPool = int(n, 1, 255)) },
  ...['no pppoe-client dial-pool-number', 'no pppoe-client dial-pool-number <1-255>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Stop dialling through this port', run: (s) => void delete ethernet(s).dialPool })),
  { syntax: 'encapsulation ppp', modes: IF_MODES, help: 'Point-to-Point Protocol', run: (s) => void (ppp(s).encapsulation = true) },
  { syntax: 'no encapsulation ppp', modes: IF_MODES, help: 'No PPP', run: (s) => void (ppp(s).encapsulation = undefined) },
  { syntax: 'dialer pool <1-255>', modes: IF_MODES, help: 'The dialer pool this interface uses', run: (s, [n]) => void (ppp(s, 'dialer').dialerPool = int(n, 1, 255)) },
  { syntax: 'no dialer pool', modes: IF_MODES, help: 'Leave the dialer pool', run: (s) => void (ppp(s, 'dialer').dialerPool = undefined) },
  { syntax: 'dialer-group <1-255>', modes: IF_MODES, help: 'Interesting traffic list (a PPPoE dialer stays connected)', run: (s, [n]) => void (ppp(s, 'dialer').dialerGroup = int(n, 1, 255)) },
  { syntax: 'no dialer-group', modes: IF_MODES, help: 'Remove the dialer group', run: (s) => void (ppp(s, 'dialer').dialerGroup = undefined) },
  { syntax: 'ip address negotiated', modes: IF_MODES, help: 'Take the address the provider gives (IPCP)', run: (s) => {
    ppp(s, 'dialer').negotiated = true;
    if (!iface(s).overlay) iface(s).ip = undefined;
  } },
  { syntax: 'no ip address negotiated', modes: IF_MODES, help: 'No address from the provider', run: (s) => {
    ppp(s, 'dialer').negotiated = undefined;
    iface(s).ip = undefined;
  } },
  { syntax: 'ip unnumbered <name...>', modes: IF_MODES, help: 'Borrow the address of another interface', run: (s, [n]) => {
    // A loopback may be created after the template that borrows from it.
    const name = s.device.findIface(n!)?.name ?? (/^loopback\d+$/i.test(displayIfName(n!)) ? displayIfName(n!) : undefined);
    if (!name || name === iface(s).name) throw new Error(`Invalid interface ${n}`);
    ppp(s, 'virtual-template').unnumbered = name;
    iface(s).ip = undefined;
  } },
  { syntax: 'no ip unnumbered', modes: IF_MODES, help: 'Stop borrowing an address', run: (s) => void (ppp(s, 'virtual-template').unnumbered = undefined) },
  { syntax: 'ppp authentication <methods...>', modes: IF_MODES, help: 'chap | pap, in order of preference [callin]', choices: ['chap', 'pap', 'chap pap', 'pap chap', 'chap callin', 'pap callin', 'chap pap callin'], run: (s, [m]) => {
    const words = m!.toLowerCase().split(/\s+/);
    const callin = words.at(-1) === 'callin';
    const auth = callin ? words.slice(0, -1) : words;
    if (!auth.length || auth.some((w) => w !== 'chap' && w !== 'pap') || new Set(auth).size !== auth.length) throw new Error(INVALID);
    Object.assign(ppp(s), { auth: auth as PppConfig['auth'], callin });
  } },
  { syntax: 'no ppp authentication', modes: IF_MODES, help: 'Let anyone in without a password', run: (s) => void Object.assign(ppp(s), { auth: undefined, callin: undefined }) },
  { syntax: 'ppp chap hostname <name>', modes: IF_MODES, help: 'User name for CHAP (default: the host name)', run: (s, [n]) => void (ppp(s).chapHost = n) },
  { syntax: 'no ppp chap hostname', modes: IF_MODES, help: 'Use the host name', run: (s) => void (ppp(s).chapHost = undefined) },
  { syntax: 'ppp chap password <password...>', modes: IF_MODES, help: '[0] <password>: password for CHAP', run: (s, [p]) => void (ppp(s).chapPassword = secret(p!)) },
  { syntax: 'no ppp chap password', modes: IF_MODES, help: 'Do not answer CHAP', run: (s) => void (ppp(s).chapPassword = undefined) },
  { syntax: 'ppp pap sent-username <name> password <password...>', modes: IF_MODES, help: 'User name and password for PAP (sent in clear text)', run: (s, [n, p]) => void Object.assign(ppp(s), { papUser: n, papPassword: secret(p!) }) },
  { syntax: 'no ppp pap sent-username', modes: IF_MODES, help: 'Do not use PAP', run: (s) => void Object.assign(ppp(s), { papUser: undefined, papPassword: undefined }) },
  { syntax: 'ppp ipcp dns request', modes: IF_MODES, help: 'Ask the provider for DNS servers', run: (s) => void (ppp(s, 'dialer').dnsRequest = true) },
  { syntax: 'no ppp ipcp dns request', modes: IF_MODES, help: 'Do not ask for DNS servers', run: (s) => void (ppp(s, 'dialer').dnsRequest = undefined) },
  { syntax: 'ppp ipcp route default', modes: IF_MODES, help: 'Install a default route to the provider', run: (s) => void (ppp(s, 'dialer').defaultRoute = true) },
  { syntax: 'no ppp ipcp route default', modes: IF_MODES, help: 'No default route from PPP', run: (s) => void (ppp(s, 'dialer').defaultRoute = undefined) },
  { syntax: 'ip tcp adjust-mss <500-1460>', modes: IF_MODES, help: 'Lower the segment size of TCP connections through here (1452 for PPPoE)', run: (s, [n]) => {
    requireIp(s);
    iface(s).adjustMss = int(n, 500, 1460);
  } },
  ...['no ip tcp adjust-mss', 'no ip tcp adjust-mss <500-1460>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Leave the segment size alone', run: (s) => void (iface(s).adjustMss = undefined) })),

  // ---- the provider: a BBA group on the port, a virtual template for the users
  { syntax: 'bba-group pppoe <name>', modes: CONFIG_MODES, help: 'Broadband access group: what PPPoE users get', run: (s, [n]) => {
    const r = requireRouter(s);
    if (!r.bbaGroups.has(n!)) r.bbaGroups.set(n!, { name: n! });
    s.currentName = n!;
    s.mode = 'config-bba-group';
  } },
  { syntax: 'no bba-group pppoe <name>', modes: ['config'], help: 'Remove the group and end its sessions', run: (s, [n]) => void requireRouter(s).bbaGroups.delete(n!) },
  { syntax: 'virtual-template <1-200>', modes: BBA, help: 'Template for the interface each user gets', run: (s, [n]) => void (group(s).template = int(n, 1, 200)) },
  { syntax: 'no virtual-template', modes: BBA, help: 'Remove the template', run: (s) => void (group(s).template = undefined) },
  { syntax: 'sessions per-mac limit <1-1000>', modes: BBA, help: 'Sessions one MAC address may open', run: (s, [n]) => void (group(s).perMac = int(n, 1, 1000)) },
  { syntax: 'no sessions per-mac limit', modes: BBA, help: 'Default limit', run: (s) => void (group(s).perMac = undefined) },
  { syntax: 'ac name <name>', modes: BBA, help: 'Name of the access concentrator in its offers', run: (s, [n]) => void (group(s).acName = n) },
  { syntax: 'no ac name', modes: BBA, help: 'Use the host name', run: (s) => void (group(s).acName = undefined) },
  { syntax: 'service name <name>', modes: BBA, help: 'Service clients may ask for', run: (s, [n]) => void (group(s).service = n) },
  { syntax: 'no service name', modes: BBA, help: 'Remove the service name', run: (s) => void (group(s).service = undefined) },
  { syntax: 'pppoe enable', modes: IF_MODES, help: 'Serve PPPoE clients on this port with the group "global"', run: (s) => void (ethernet(s).group = 'global') },
  { syntax: 'pppoe enable group <name>', modes: IF_MODES, help: 'Serve PPPoE clients on this port', run: (s, [n]) => void (ethernet(s).group = n) },
  ...['no pppoe enable', 'no pppoe enable group <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Stop serving PPPoE clients', run: (s) => void delete ethernet(s).group })),
  { syntax: 'peer default ip address pool <name>', modes: IF_MODES, help: 'Addresses for the users', run: (s, [n]) => void (ppp(s, 'virtual-template').pool = n) },
  { syntax: 'no peer default ip address', modes: IF_MODES, help: 'Give users no address', run: (s) => void (ppp(s, 'virtual-template').pool = undefined) },
  { syntax: 'peer default ipv6 pool <name>', modes: IF_MODES, help: 'A prefix for each user, from an "ipv6 local pool"', run: (s, [n]) => void (ppp(s, 'virtual-template').pool6 = n) },
  { syntax: 'no peer default ipv6 pool', modes: IF_MODES, help: 'Give users no IPv6 prefix', run: (s) => void (ppp(s, 'virtual-template').pool6 = undefined) },
  { syntax: 'ppp ipcp dns <ip>', modes: IF_MODES, help: 'DNS server for the users', run: (s, [a]) => void (ppp(s, 'virtual-template').dns = [ip(a)]) },
  { syntax: 'ppp ipcp dns <ip> <ip>', modes: IF_MODES, help: 'DNS servers for the users', run: (s, [a, b]) => void (ppp(s, 'virtual-template').dns = [ip(a), ip(b)]) },
  { syntax: 'no ppp ipcp dns', modes: IF_MODES, help: 'No DNS servers for the users', run: (s) => void (ppp(s, 'virtual-template').dns = undefined) },
  { syntax: 'ip local pool <name> <low> <high>', modes: ['config'], help: 'Addresses for dial-up users: first and last', run: (s, [n, a, b]) => {
    const d = requireL3(s);
    if (!isValidIp(a!) || !isValidIp(b!)) throw new Error(INVALID);
    const old = d.pools.get(n!);
    if (old && old.first === a && old.end === b) return;
    d.pools.set(n!, new IpPool(n!, a!, b!));
  } },
  { syntax: 'no ip local pool <name>', modes: ['config'], help: 'Remove the pool', run: (s, [n]) => removePool(s, n!) },
  { syntax: 'no ip local pool <name> <low> <high>', modes: ['config'], help: 'Remove the pool', run: (s, [n]) => removePool(s, n!) },
  { syntax: 'aaa authentication ppp <list> <methods...>', modes: ['config'], help: 'default then group radius, local: who checks dial-up users', run: (s, [list, m]) => {
    const { aaa } = requireIos(s);
    if (!aaa.newModel) throw new Error(INVALID);
    aaa.ppp.set(list!, parseMethods(m!.split(/\s+/)));
  } },
  { syntax: 'no aaa authentication ppp <list>', modes: ['config'], help: 'Delete the list', run: (s, [list]) => void requireIos(s).aaa.ppp.delete(list!) },

  // ---- looking and resetting
  { syntax: 'show pppoe session', modes: EXEC, help: 'PPPoE sessions, as client and as server', run: (s) => showPppoeSession(requireRouter(s).pppoe) },
  { syntax: 'show pppoe statistics', modes: EXEC, help: 'PPPoE packets by type', run: (s) => showPppoeStatistics(requireRouter(s).pppoe) },
  { syntax: 'show ppp all', modes: EXEC, help: 'PPP links: how far each one got, and who is at the far end', run: (s) => showPppAll(requireRouter(s).pppoe) },
  { syntax: 'show ip local pool', modes: EXEC, help: 'Address pools and who has which address', run: (s) => showIpLocalPool(requireL3(s).pools.values()) },
  { syntax: 'clear pppoe all', modes: ['privileged'], help: 'End every PPPoE session (clients dial again)', run: (s) => void requireRouter(s).pppoe.redial() },
];

// ---------------------------------------------------------------- running-config

/** Lines of an interface that have to do with PPP and PPPoE. */
export function pppInterfaceConfig(i: Interface): string[] {
  const p = i.ppp ?? {};
  const e = i.pppoe ?? {};
  return [
    ...(i.adjustMss !== undefined ? [` ip tcp adjust-mss ${i.adjustMss}`] : []),
    ...(p.encapsulation ? [' encapsulation ppp'] : []),
    ...(p.dialerPool !== undefined ? [` dialer pool ${p.dialerPool}`] : []),
    ...(p.dialerGroup !== undefined ? [` dialer-group ${p.dialerGroup}`] : []),
    ...(p.pool ? [` peer default ip address pool ${p.pool}`] : []),
    ...(p.pool6 ? [` peer default ipv6 pool ${p.pool6}`] : []),
    ...(p.auth ? [` ppp authentication ${p.auth.join(' ')}${p.callin ? ' callin' : ''}`] : []),
    ...(p.chapHost !== undefined ? [` ppp chap hostname ${p.chapHost}`] : []),
    ...(p.chapPassword !== undefined ? [` ppp chap password 0 ${p.chapPassword}`] : []),
    ...(p.papUser !== undefined ? [` ppp pap sent-username ${p.papUser} password 0 ${p.papPassword ?? ''}`] : []),
    ...(p.dnsRequest ? [' ppp ipcp dns request'] : []),
    ...(p.dns?.length ? [` ppp ipcp dns ${p.dns.join(' ')}`] : []),
    ...(p.defaultRoute ? [' ppp ipcp route default'] : []),
    ...(e.group !== undefined ? [` pppoe enable group ${e.group}`] : []),
    ...(e.dialPool !== undefined ? [` pppoe-client dial-pool-number ${e.dialPool}`] : []),
  ];
}

export function bbaConfig(r: Router): string[] {
  return [...r.bbaGroups.values()].flatMap((g) => [
    `bba-group pppoe ${g.name}`,
    ...(g.template !== undefined ? [` virtual-template ${g.template}`] : []),
    ...(g.perMac !== undefined ? [` sessions per-mac limit ${g.perMac}`] : []),
    ...(g.acName !== undefined ? [` ac name ${g.acName}`] : []),
    ...(g.service !== undefined ? [` service name ${g.service}`] : []),
    '!',
  ]);
}
