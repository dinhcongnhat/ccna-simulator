import { IosDevice } from '../devices/ios-device';
import { ipToInt, isValidIp, maskToPrefix, parsePrefix, networkAddress, prefixToMask } from '../core/addressing';
import { Switch } from '../devices/switch';
import type { L3Device } from '../devices/l3-device';
import { numberedAclType, parseAclEntry, showAccessLists, type Acl } from '../services/acl';
import { dotted, showDhcpBinding, showDhcpPool } from '../services/dhcp';
import { knobs } from './kept';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireIp, requireL3, requireRouter, type Command, type Session, wrong } from './common';
import { resolveHost } from './commands-dns';
import { SessionLink, beginLogin } from './remote';

// ---------------------------------------------------------------- ACL helpers

function addEntry(acl: Acl, words: string[], seq?: number): void {
  const rules = acl.entries.filter((e) => e.action !== 'remark');
  const own = acl.type === 'ipv6' && /\bsequence\s+(\d+)\s*$/i.exec(words.join(' '));
  const next = own ? int(own[1], 1, 4294967294) : seq ?? (rules.length ? Math.max(...rules.map((e) => e.seq)) + 10 : 10);
  const entry = parseAclEntry(acl.type, words, next);
  // A remark takes no sequence number of its own; it sits above the entry that follows it.
  if (entry.action !== 'remark' && rules.some((e) => e.seq === next)) throw new Error('Duplicate sequence number');
  const same = acl.entries.find((e) => e.action !== 'remark' && JSON.stringify({ ...e, seq: 0, matches: 0 }) === JSON.stringify({ ...entry, seq: 0, matches: 0 }));
  if (same) return; // IOS ignores a duplicate entry
  acl.entries.push(entry);
  acl.entries.sort((a, b) => a.seq - b.seq || (a.action === 'remark' ? -1 : 0) - (b.action === 'remark' ? -1 : 0));
}

function numbered(r: L3Device, num: string): Acl {
  const type = numberedAclType(Number(num));
  let acl = r.acls.get(num);
  if (!acl) r.acls.set(num, (acl = { name: num, type, entries: [], inRange: r.rangeActive, groups: r.objectGroups }));
  return acl;
}

function aclType(word: string | undefined): Acl['type'] {
  if (abbrev(word, 'standard')) return 'standard';
  if (abbrev(word, 'extended')) return 'extended';
  throw wrong(word);
}

function currentAcl(s: Session): Acl {
  return s.currentAcl!;
}

/** Names the client of a manual binding. */
function manual(s: Session, mac: string, byClientId: boolean): void {
  const pool = s.currentPool!;
  if (!pool.host) throw new Error('Specify the host address first');
  Object.assign(pool.host, { mac, byClientId });
}

const bindings = (d: L3Device): string => showDhcpBinding(d.dhcpServer, (at) => {
  // "*13:04:05.000 UTC Tue Dec 22 2026" becomes "Dec 22 2026 01:04 PM".
  const [time = '', , , month, day, year] = d.ntp.format(d.ntp.time + at - (d.network?.scheduler.now ?? 0)).split(' ');
  const h = Number(time.slice(0, 2));
  return `${month} ${day} ${year} ${String(h % 12 || 12).padStart(2, '0')}:${time.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
});

const ACL_MODES: Session['mode'][] = ['config-std-nacl', 'config-ext-nacl', 'config-ipv6-acl'];

const direction = (word: string | undefined): 'in' | 'out' => {
  const d = (['in', 'out'] as const).find((x) => abbrev(word, x));
  if (!d) throw new Error(INVALID);
  return d;
};

const allAcls = (d: L3Device): Acl[] => [...d.acls.values(), ...d.acls6.values()];

// ---------------------------------------------------------------- telnet

/** `transport output` on the line this session came in on. */
export function mayOpen(s: Session, protocol: 'ssh' | 'telnet'): void {
  if (!(s.device instanceof IosDevice)) return;
  const line = s.remote ? s.device.mgmt.vty : s.device.mgmt.console;
  if (line.output && !line.output.has(protocol)) throw new Error(`${protocol} connections not permitted from this terminal`);
}

/** Telnet to an address; `name` is the host name it was resolved from, for the "Trying" line. */
export function telnet(s: Session, dst: string, port: number, name?: string): string {
  const d = requireIp(s);
  mayOpen(s, 'telnet');
  const result = d.connect(ip(dst), port, undefined, 'telnet');
  d.network?.run();
  const head = name ? `Trying ${name} (${dst}${port !== 23 ? `, ${port}` : ''})... ` : `Trying ${dst}${port !== 23 ? `, ${port}` : ''} ... `;
  switch (result.status) {
    case 'open':
      if (port !== 23) {
        new SessionLink(d, result, 'telnet').closeFromServer();
        return `${head}Open\n\n[Connection to ${dst} closed by foreign host]`;
      }
      return `${head}Open${beginLogin(s.io, d, dst, 'telnet', undefined, (dev, prio, user, place) => s.spawn(dev, prio, user, place), result)}`;
    case 'refused':
      return `${head}\n% Connection refused by remote host`;
    case 'unreachable':
    case 'no-route':
      return `${head}\n% Destination unreachable; gateway or host down`;
    default:
      return `${head}\n% Connection timed out; remote host not responding`;
  }
}

function telnetTo(s: Session, host: string, port: number): string {
  if (/^[\d.]+$/.test(host) && !isValidIp(host)) throw new Error(INVALID);
  const r = resolveHost(s, host);
  if ('error' in r) return r.error;
  return r.banner + telnet(s, r.address, port, r.name);
}

/** DHCP, NAT, ACLs and telnet. */
export const SERVICE_COMMANDS: Command[] = [
  // DHCP server
  { syntax: 'ip dhcp excluded-address <low>', modes: ['config'], help: 'Never lease this address', run: (s, [lo]) => void requireL3(s).dhcpServer.excluded.push([ip(lo), lo!]) },
  { syntax: 'ip dhcp excluded-address <low> <high>', modes: ['config'], help: 'Never lease addresses in this range', run: (s, [lo, hi]) => {
    if (ipToInt(ip(hi)) < ipToInt(ip(lo))) throw new Error(INVALID);
    requireL3(s).dhcpServer.excluded.push([lo!, hi!]);
  } },
  { syntax: 'no ip dhcp excluded-address <low...>', modes: ['config'], help: 'Remove an excluded range', run: (s, [range]) => {
    const [lo, hi = lo] = range!.split(/\s+/);
    const ex = requireL3(s).dhcpServer.excluded;
    const k = ex.findIndex(([a, b]) => a === lo && b === hi);
    if (k >= 0) ex.splice(k, 1);
  } },
  { syntax: 'ip dhcp pool <name>', modes: ['config', 'dhcp-config'], help: 'Create or edit a DHCP pool', run: (s, [name]) => {
    const server = requireL3(s).dhcpServer;
    let pool = server.pools.get(name!);
    if (!pool) server.pools.set(name!, (pool = { name: name!, leaseDays: 1 }));
    s.currentPool = pool;
    s.mode = 'dhcp-config';
  } },
  { syntax: 'no ip dhcp pool <name>', modes: ['config'], help: 'Delete a DHCP pool', run: (s, [name]) => void requireL3(s).dhcpServer.pools.delete(name!) },
  { syntax: 'network <ip> <mask>', modes: ['dhcp-config'], help: 'Subnet this pool leases from', run: (s, [net, mask]) => {
    const prefix = parsePrefix(mask!);
    s.currentPool!.network = networkAddress(ip(net), prefix);
    s.currentPool!.prefix = prefix;
  } },
  { syntax: 'default-router <ip...>', modes: ['dhcp-config'], help: 'Default gateways handed to clients, the first one used', run: (s, [list]) => {
    const [first, ...more] = list!.split(/\s+/).map((x) => ip(x));
    Object.assign(s.currentPool!, { defaultRouter: first, moreRouters: more.length ? more : undefined });
  } },
  { syntax: 'no default-router', modes: ['dhcp-config'], help: 'Remove the default gateway', run: (s) => void Object.assign(s.currentPool!, { defaultRouter: undefined, moreRouters: undefined }) },
  { syntax: 'dns-server <ip...>', modes: ['dhcp-config'], help: 'DNS servers handed to clients, the first one used', run: (s, [list]) => {
    const [first, ...more] = list!.split(/\s+/).map((x) => ip(x));
    Object.assign(s.currentPool!, { dns: first, moreDns: more.length ? more : undefined });
  } },
  { syntax: 'no dns-server', modes: ['dhcp-config'], help: 'Hand out no DNS server', run: (s) => void Object.assign(s.currentPool!, { dns: undefined, moreDns: undefined }) },
  { syntax: 'option 43 hex <hex>', modes: ['dhcp-config'], help: 'Vendor option 43: controller addresses for lightweight APs (f104 + the WLC IP in hex)', run: (s, [hex]) => {
    const clean = hex!.toLowerCase();
    if (!/^[0-9a-f.]+$/.test(clean) || clean.replace(/\./g, '').length % 2) throw new Error('Invalid hex string, expected digits such as f104.0a00.0005');
    s.currentPool!.option43 = clean;
  } },
  { syntax: 'no option 43', modes: ['dhcp-config'], help: 'Remove option 43', run: (s) => void (s.currentPool!.option43 = undefined) },
  { syntax: 'domain-name <name>', modes: ['dhcp-config'], help: 'DNS domain handed to clients', run: (s, [name]) => void (s.currentPool!.domain = name) },
  { syntax: 'lease infinite', modes: ['dhcp-config'], help: 'Leases that never end', run: (s) => void (s.currentPool!.leaseDays = Infinity) },
  ...['lease <0-365>', 'lease <0-365> <0-23>', 'lease <0-365> <0-23> <0-59>'].map((syntax): Command => ({ syntax, modes: ['dhcp-config'], help: 'Lease time in days, hours and minutes', run: (s, [days, h, m]) => {
    const minutes = int(days, 0, 365) * 1440 + (h === undefined ? 0 : int(h, 0, 23) * 60) + (m === undefined ? 0 : int(m, 0, 59));
    if (!minutes) throw new Error(INVALID);
    s.currentPool!.leaseDays = minutes / 1440;
  } })),
  { syntax: 'no lease', modes: ['dhcp-config'], help: 'Back to one day', run: (s) => void (s.currentPool!.leaseDays = 1) },
  { syntax: 'host <ip> <mask>', modes: ['dhcp-config'], help: 'Keep this address for one client (manual binding)', run: (s, [a, mask]) => {
    const pool = s.currentPool!;
    if (pool.network) throw new Error('This command may not be used with network, origin, vrf or relay pools.');
    pool.host = { ...pool.host, address: ip(a), prefix: maskToPrefix(mask!) };
  } },
  { syntax: 'no host', modes: ['dhcp-config'], help: 'Drop the manual binding', run: (s) => void delete s.currentPool!.host },
  { syntax: 'client-identifier <id>', modes: ['dhcp-config'], help: 'The client of a manual binding: 01 and its MAC address', run: (s, [id]) => {
    const hex = id!.replace(/[.:-]/g, '').toLowerCase();
    if (!/^01[0-9a-f]{12}$/.test(hex)) throw new Error(INVALID);
    manual(s, dotted(hex.slice(2)), true);
  } },
  ...['hardware-address <mac>', 'hardware-address <mac> ethernet'].map((syntax): Command => ({ syntax, modes: ['dhcp-config'], help: 'The client of a manual binding, by MAC address', run: (s, [mac]) => {
    const hex = mac!.replace(/[.:-]/g, '').toLowerCase();
    if (!/^[0-9a-f]{12}$/.test(hex)) throw new Error(INVALID);
    manual(s, dotted(hex), false);
  } })),
  ...['ascii', 'hex', 'ip'].map((type): Command => ({ syntax: `option <n> ${type} <value...>`, modes: ['dhcp-config'], help: `DHCP option as ${type}`, run: (s, [n, value]) => {
    const pool = s.currentPool!;
    const k = int(n, 1, 254);
    if (type === 'ip') value!.split(/\s+/).forEach((x) => ip(x));
    if (type === 'hex' && !/^[0-9a-f.]+$/i.test(value!)) throw new Error(INVALID);
    pool.options = { ...pool.options, [k]: `${type} ${value}` };
  } })),
  { syntax: 'no option <n>', modes: ['dhcp-config'], help: 'Remove a DHCP option', run: (s, [n]) => void delete s.currentPool!.options?.[int(n, 1, 254)] },
  { syntax: 'next-server <ip>', modes: ['dhcp-config'], help: 'Boot server for clients that start from the network', run: (s, [a]) => void (s.currentPool!.nextServer = ip(a)) },
  { syntax: 'no next-server', modes: ['dhcp-config'], help: 'No boot server', run: (s) => void delete s.currentPool!.nextServer },
  { syntax: 'bootfile <name>', modes: ['dhcp-config'], help: 'Boot file for clients that start from the network', run: (s, [n]) => void (s.currentPool!.bootfile = n) },
  { syntax: 'no bootfile', modes: ['dhcp-config'], help: 'No boot file', run: (s) => void delete s.currentPool!.bootfile },
  ...knobs([
    { syntax: 'netbios-name-server <ip...>', modes: ['dhcp-config'], help: 'WINS servers' },
    { syntax: 'netbios-node-type <type>', modes: ['dhcp-config'], help: 'NetBIOS node type' },
    { syntax: 'import all', modes: ['dhcp-config'], help: 'Take options from the provider' },
    { syntax: 'update arp', modes: ['dhcp-config'], help: 'Secure ARP entries for leases' },
    { syntax: 'utilization mark high <1-100>', modes: ['dhcp-config'], help: 'Log when the pool is this full' },
    { syntax: 'utilization mark low <1-100>', modes: ['dhcp-config'], help: 'Log when the pool is this empty again' },
    { syntax: 'ip dhcp ping packets <0-10>', modes: ['config'], help: 'Pings before an address is offered' },
    { syntax: 'ip dhcp ping timeout <100-10000>', modes: ['config'], help: 'How long to wait for them' },
    { syntax: 'ip dhcp conflict logging', modes: ['config'], help: 'Remember address conflicts', on: true },
  ]),
  { syntax: 'show ip dhcp binding', modes: EXEC, help: 'Addresses leased by this DHCP server', run: (s) => bindings(requireL3(s)) },
  { syntax: 'show ip dhcp pool', modes: EXEC, help: 'DHCP pools and their usage', run: (s) => showDhcpPool(requireL3(s).dhcpServer) },
  { syntax: 'clear ip dhcp binding <which>', modes: ['privileged'], help: '* | <address>', run: (s, [which]) => {
    const b = requireL3(s).dhcpServer.bindings;
    if (which === '*') b.clear();
    else b.delete(ip(which));
  } },

  // DHCP relay and client
  { syntax: 'ip helper-address <ip>', modes: IF_MODES, help: 'Relay DHCP broadcasts to this server', run: (s, [addr]) => {
    const i = iface(s);
    requireL3(s);
    i.helpers = [...new Set([...(i.helpers ?? []), ip(addr)])];
  } },
  { syntax: 'no ip helper-address', modes: IF_MODES, help: 'Stop relaying', run: (s) => void (iface(s).helpers = undefined) },
  { syntax: 'no ip helper-address <ip>', modes: IF_MODES, help: 'Stop relaying to this server', run: (s, [addr]) => {
    const i = iface(s);
    i.helpers = i.helpers?.filter((h) => h !== addr);
    if (!i.helpers?.length) i.helpers = undefined;
  } },
  { syntax: 'ip dhcp relay information trusted', modes: IF_MODES, help: 'Accept DHCP option 82 from a snooping switch on this interface', run: (s) => {
    const i = iface(s);
    requireL3(s);
    i.dhcpRelayTrusted = true;
  } },
  { syntax: 'no ip dhcp relay information trusted', modes: IF_MODES, help: 'Drop DHCP packets with option 82 and no relay address', run: (s) => void (iface(s).dhcpRelayTrusted = undefined) },
  { syntax: 'ip dhcp relay information trust-all', modes: ['config'], help: 'Accept DHCP option 82 on every interface', run: (s) => void (requireL3(s).dhcpRelayTrustAll = true) },
  { syntax: 'no ip dhcp relay information trust-all', modes: ['config'], help: 'Check option 82 per interface', run: (s) => void (requireL3(s).dhcpRelayTrustAll = false) },
  { syntax: 'ip address dhcp', modes: IF_MODES, help: 'Get this interface address from a DHCP server', run: (s) => requireL3(s).enableDhcpClient(iface(s)) },

  // ACLs
  { syntax: 'access-list <number> <entry...>', modes: ['config'], help: 'Numbered ACL entry: permit|deny|remark ...', run: (s, [num, rest]) => addEntry(numbered(requireL3(s), num!), rest!.split(/\s+/)) },
  { syntax: 'no access-list <number>', modes: ['config'], help: 'Delete a numbered ACL', run: (s, [num]) => void requireL3(s).acls.delete(num!) },
  // The classic trap: on a numbered ACL, "no access-list 10 deny ..." deletes the whole list.
  { syntax: 'no access-list <number> <entry...>', modes: ['config'], help: 'Delete a numbered ACL (all of it)', run: (s, [num]) => void requireL3(s).acls.delete(num!) },
  { syntax: 'ip access-list <type> <name>', modes: ['config', 'config-std-nacl', 'config-ext-nacl'], help: 'standard | extended <name or number>', run: (s, [t, name]) => {
    const r = requireL3(s);
    const type = aclType(t);
    if (/^\d+$/.test(name!) && numberedAclType(Number(name)) !== type) throw new Error(INVALID);
    let acl = r.acls.get(name!);
    if (acl && acl.type !== type) throw new Error(`A named ${acl.type} IP access list with this name already exists`);
    if (!acl) r.acls.set(name!, (acl = { name: name!, type, entries: [], inRange: r.rangeActive, groups: r.objectGroups }));
    s.currentAcl = acl;
    s.mode = type === 'standard' ? 'config-std-nacl' : 'config-ext-nacl';
  } },
  { syntax: 'no ip access-list <type> <name>', modes: ['config'], help: 'Delete a named ACL', run: (s, [, name]) => void requireL3(s).acls.delete(name!) },
  { syntax: 'permit <entry...>', modes: ACL_MODES, help: 'Add a permit entry', run: (s, [rest]) => addEntry(currentAcl(s), ['permit', ...rest!.split(/\s+/)]) },
  { syntax: 'deny <entry...>', modes: ACL_MODES, help: 'Add a deny entry', run: (s, [rest]) => addEntry(currentAcl(s), ['deny', ...rest!.split(/\s+/)]) },
  { syntax: 'remark <text...>', modes: ACL_MODES, help: 'Add a comment', run: (s, [text]) => addEntry(currentAcl(s), ['remark', ...text!.split(/\s+/)]) },
  { syntax: '<seq> <entry...>', modes: ACL_MODES, help: 'Insert an entry at a sequence number', run: (s, [seq, rest]) => addEntry(currentAcl(s), rest!.split(/\s+/), int(seq, 1, 2147483647)) },
  { syntax: 'no <entry...>', modes: ACL_MODES, help: '<seq> | <entry>: delete an entry', run: (s, [rest]) => {
    const acl = currentAcl(s);
    if (/^\d+$/.test(rest!)) {
      acl.entries = acl.entries.filter((e) => e.seq !== Number(rest));
      return;
    }
    const target = parseAclEntry(acl.type, rest!.split(/\s+/), 0);
    const key = (e: object) => JSON.stringify({ ...e, seq: 0, matches: 0 });
    acl.entries = acl.entries.filter((e) => key(e) !== key(target));
  } },
  { syntax: 'ip access-group <acl> <direction>', modes: IF_MODES, help: 'Filter packets in | out with an ACL', choices: ['in', 'out'], run: (s, [name, dir]) => {
    requireL3(s);
    const i = iface(s);
    const d = abbrev(dir, 'in') ? 'in' : abbrev(dir, 'out') ? 'out' : undefined;
    if (!d) throw new Error(INVALID);
    i.accessGroup = { ...i.accessGroup, [d]: name };
  } },
  { syntax: 'no ip access-group <acl> <direction>', modes: IF_MODES, help: 'Remove the ACL from this interface', run: (s, [, dir]) => {
    const i = iface(s);
    const d = abbrev(dir, 'in') ? 'in' : 'out';
    if (i.accessGroup) delete i.accessGroup[d];
  } },
  { syntax: 'show access-lists', modes: EXEC, help: 'Every ACL with match counters', run: (s) => showAccessLists(allAcls(requireL3(s))) },
  { syntax: 'show access-lists <name>', modes: EXEC, help: 'One ACL', run: (s, [name]) => showAccessLists(allAcls(requireL3(s)).filter((a) => a.name === name)) },
  { syntax: 'show ip access-lists', modes: EXEC, help: 'Every IP ACL with match counters', run: (s) => showAccessLists(requireL3(s).acls.values()) },
  { syntax: 'clear access-list counters', modes: ['privileged'], help: 'Reset ACL match counters', run: (s) => {
    for (const acl of allAcls(requireL3(s))) for (const e of acl.entries) e.matches = 0;
  } },

  { syntax: 'ipv6 access-list <name>', modes: ['config', 'config-ipv6-acl'], help: 'IPv6 access list, by name', run: (s, [name]) => {
    const r = requireL3(s);
    let acl = r.acls6.get(name!);
    if (!acl) r.acls6.set(name!, (acl = { name: name!, type: 'ipv6', entries: [], inRange: r.rangeActive, groups: r.objectGroups }));
    s.currentAcl = acl;
    s.mode = 'config-ipv6-acl';
  } },
  { syntax: 'no ipv6 access-list <name>', modes: ['config'], help: 'Delete an IPv6 access list', run: (s, [name]) => void requireL3(s).acls6.delete(name!) },
  { syntax: 'sequence <seq> <entry...>', modes: ['config-ipv6-acl'], help: 'An entry with its sequence number', run: (s, [seq, rest]) => addEntry(currentAcl(s), rest!.split(/\s+/), int(seq, 1, 4294967294)) },
  { syntax: 'no sequence <seq>', modes: ['config-ipv6-acl'], help: 'Delete an entry by its sequence number', run: (s, [seq]) => {
    const acl = currentAcl(s);
    acl.entries = acl.entries.filter((e) => e.seq !== Number(seq));
  } },
  { syntax: 'ipv6 traffic-filter <acl> <direction>', modes: IF_MODES, help: 'Filter IPv6 packets in | out with an access list', choices: ['in', 'out'], run: (s, [name, dir]) => {
    requireL3(s);
    iface(s).trafficFilter = { ...iface(s).trafficFilter, [direction(dir)]: name };
  } },
  { syntax: 'no ipv6 traffic-filter <acl> <direction>', modes: IF_MODES, help: 'Remove the IPv6 access list from this interface', run: (s, [, dir]) => {
    delete iface(s).trafficFilter?.[direction(dir)];
  } },
  { syntax: 'show ipv6 access-list', modes: EXEC, help: 'IPv6 access lists with match counters', run: (s) => showAccessLists(requireL3(s).acls6.values()) },
  { syntax: 'show ipv6 access-list <name>', modes: EXEC, help: 'One IPv6 access list', run: (s, [name]) => showAccessLists([...requireL3(s).acls6.values()].filter((a) => a.name === name)) },
  { syntax: 'clear ipv6 access-list', modes: ['privileged'], help: 'Reset the match counters of IPv6 access lists', run: (s) => {
    for (const acl of requireL3(s).acls6.values()) for (const e of acl.entries) e.matches = 0;
  } },

  // Telnet as a reachability test for TCP (and extended ACLs)
  { syntax: 'telnet <host>', modes: EXEC, help: 'Open a telnet connection (address or name)', run: (s, [dst]) => telnetTo(s, dst!, 23) },
  { syntax: 'telnet <host> <port>', modes: EXEC, help: 'Open a TCP connection to a port', run: (s, [dst, port]) => telnetTo(s, dst!, int(port, 1, 65535)) },
];
