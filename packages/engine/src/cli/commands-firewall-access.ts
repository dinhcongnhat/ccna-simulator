import { parsePrefix, prefixToMask } from '../core/addressing';
import { NoSuchCommand } from '../core/input-error';
import { formatIpv6, isValidIpv6, parseIpv6 } from '../core/ipv6';
import { Firewall, type VpdnGroup } from '../devices/firewall';
import { DEFAULT_POLICY, plainPolicy, TUNNEL_PROTOCOLS, type ConnectionProfile, type GroupPolicy } from '../security/remote-access';
import { SIGNATURES } from '../security/threats';
import { IpPool, showIpLocalPool } from '../services/ip-pool';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, iface, int, ip, wrong, type Command, type Mode, type Session } from './common';

/** Firewall commands for the outside world: dialling a provider, staff connecting from home, attacks. */

const fw = (s: Session): Firewall => {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
};
const clock = (ms: number): string => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 3600)}h:${String(Math.floor(t / 60) % 60).padStart(2, '0')}m:${String(t % 60).padStart(2, '0')}s`;
};

const WEBVPN: Mode[] = ['config-webvpn'];
const POLICY: Mode[] = ['config-group-policy'];
const GENERAL: Mode[] = ['config-tunnel-general'];
const PORTAL: Mode[] = ['config-tunnel-webvpn'];

const vpdn = (s: Session, name: string | undefined): VpdnGroup => {
  const { vpdnGroups } = fw(s);
  let g = vpdnGroups.get(name!);
  if (!g) vpdnGroups.set(name!, (g = { name: name! }));
  return g;
};
const policy = (s: Session): GroupPolicy => {
  const g = fw(s).users.policies.get(s.currentName ?? '');
  if (!g) throw new Error(INVALID);
  return g;
};
const profileNamed = (s: Session, name: string | undefined): ConnectionProfile => {
  const p = fw(s).users.profiles.get(name ?? '');
  if (!p) throw new Error(`Create it first: tunnel-group ${name} type remote-access`);
  return p;
};
const profile = (s: Session): ConnectionProfile => profileNamed(s, s.currentName);
const pppoe = (s: Session) => {
  const i = iface(s);
  if (i.kind !== 'physical' && i.kind !== 'subinterface') throw new Error(INVALID);
  return (i.pppoe ??= {});
};
function dialIn(s: Session, setroute: boolean): void {
  const i = iface(s);
  if (i.dhcpClient) fw(s).disableDhcpClient(i);
  Object.assign(pppoe(s), { client: true, setroute });
  if (!i.overlay) i.ip = undefined;
  i.failoverIp = undefined;
}

export const FIREWALL_ACCESS_COMMANDS: Command[] = [
  // ---- PPPoE
  { syntax: 'vpdn group <name> request dialout pppoe', modes: ['config'], help: 'A provider to dial with PPPoE', run: (s, [n]) => void (vpdn(s, n).dialout = true) },
  { syntax: 'vpdn group <name> localname <username>', modes: ['config'], help: 'The subscriber name at the provider', run: (s, [n, u]) => void (vpdn(s, n).localname = u) },
  { syntax: 'vpdn group <name> ppp authentication <method>', modes: ['config'], help: 'pap | chap', choices: ['pap', 'chap'], run: (s, [n, m]) => {
    if (m !== 'pap' && m !== 'chap') throw wrong(m);
    vpdn(s, n).auth = m;
  } },
  ...([['request dialout pppoe', 'dialout'], ['localname <username>', 'localname'], ['ppp authentication <method>', 'auth']] as const).map(([tail, key]): Command => ({ syntax: `no vpdn group <name> ${tail}`, modes: ['config'], help: 'Remove this setting of the provider', run: (s, [n]) => {
    const g = fw(s).vpdnGroups.get(n!);
    if (!g) return;
    delete g[key];
    if (!g.dialout && g.localname === undefined && !g.auth) fw(s).vpdnGroups.delete(n!);
  } })),
  { syntax: 'no vpdn group <name>', modes: ['config'], help: 'Remove the provider', run: (s, [n]) => void fw(s).vpdnGroups.delete(n!) },
  { syntax: 'vpdn username <name> password <password>', modes: ['config'], help: 'Password of a subscriber name', run: (s, [n, p]) => void fw(s).vpdnUsers.set(n!, p!) },
  { syntax: 'no vpdn username <name>', modes: ['config'], help: 'Remove a subscriber name', run: (s, [n]) => void fw(s).vpdnUsers.delete(n!) },
  { syntax: 'pppoe client vpdn group <name>', modes: IF_MODES, help: 'Dial with this provider group', run: (s, [n]) => void (pppoe(s).vpdn = n) },
  { syntax: 'no pppoe client vpdn group', modes: IF_MODES, help: 'Remove the provider group', run: (s) => void delete pppoe(s).vpdn },
  { syntax: 'ip address pppoe', modes: IF_MODES, help: 'Address from the provider over PPPoE', run: (s) => dialIn(s, false) },
  { syntax: 'ip address pppoe setroute', modes: IF_MODES, help: 'Address and default route from the provider', run: (s) => dialIn(s, true) },
  ...['no ip address pppoe', 'no ip address pppoe setroute'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Stop dialling', run: (s) => {
    Object.assign(pppoe(s), { client: undefined, setroute: undefined });
    if (!iface(s).overlay) iface(s).ip = undefined;
  } })),
  { syntax: 'show vpdn session pppoe state', modes: EXEC, help: 'PPPoE sessions', run: (s) => showVpdn(fw(s)) },
  { syntax: 'show vpdn group', modes: EXEC, help: 'Provider groups', run: (s) => vpdnConfig(fw(s)).join('\n') },
  { syntax: 'clear pppoe all', modes: ['privileged'], help: 'Hang up and dial again', run: (s) => void fw(s).pppoe.redial() },
  { syntax: 'sysopt connection tcpmss <500-1460>', modes: ['config'], help: 'Largest TCP segment for connections through the firewall', run: (s, [n]) => void (fw(s).tcpMss = int(n, 500, 1460)) },
  { syntax: 'no sysopt connection tcpmss', modes: ['config'], help: 'Leave the segment size alone', run: (s) => void (fw(s).tcpMss = undefined) },

  // ---- remote access
  { syntax: 'ip local pool <name> <range> mask <mask>', modes: ['config'], help: 'Addresses for VPN users: <first>-<last>', run: (s, [n, r, m]) => {
    const [a, b = a] = r!.split('-');
    const next = new IpPool(n!, ip(a), ip(b), parsePrefix(m!));
    const old = fw(s).pools.get(n!);
    if (old && old.first === next.first && old.end === next.end && old.prefix === next.prefix) return;
    fw(s).pools.set(n!, next);
  } },
  { syntax: 'ipv6 local pool <name> <first/prefix> <count>', modes: ['config'], help: 'IPv6 addresses for VPN users: the first one, and how many', run: (s, [n, first, count]) => {
    const m = /^(.+)\/(\d+)$/.exec(first!);
    if (!m || !isValidIpv6(m[1]!) || Number(m[2]) > 128) throw wrong(first);
    const at = parseIpv6(m[1]!);
    fw(s).pools.set(n!, new IpPool(n!, formatIpv6(at), formatIpv6(at + BigInt(int(count, 1, 65536)) - 1n), Number(m[2])));
  } },
  { syntax: 'no ipv6 local pool <name>', modes: ['config'], help: 'Remove the pool', run: (s, [n]) => {
    const used = [...fw(s).users.profiles.values()].find((p) => p.pool6 === n);
    if (used) throw new Error(`Pool ${n} is used by tunnel-group ${used.name}`);
    fw(s).pools.delete(n!);
  } },
  ...['no ip local pool <name>', 'no ip local pool <name> <range> mask <mask>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove the pool', run: (s, [n]) => {
    const used = [...fw(s).users.profiles.values()].find((p) => p.pool === n);
    if (used) throw new Error(`Pool ${n} is used by tunnel-group ${used.name}`);
    fw(s).pools.delete(n!);
  } })),
  ...(['ip', 'ipv6'] as const).map((v): Command => ({ syntax: `show ${v} local pool`, modes: EXEC, help: `${v === 'ip' ? 'Address' : 'IPv6 address'} pools and who has which address`, run: (s) => showIpLocalPool([...fw(s).pools.values()].filter((p) => p.six === (v === 'ipv6'))) })),
  { syntax: 'webvpn', modes: CONFIG_MODES, help: 'VPN over TLS for users', run: (s) => {
    fw(s);
    s.mode = 'config-webvpn';
  } },
  { syntax: 'no webvpn', modes: ['config'], help: 'Stop serving VPN clients everywhere', run: (s) => {
    fw(s).users.endAll(() => true);
    fw(s).users.enabled.clear();
    fw(s).users.tunnels = false;
  } },
  { syntax: 'enable <nameif>', modes: WEBVPN, help: 'Let VPN clients connect on this interface', run: (s, [n]) => {
    if (!fw(s).interfaceNamed(n!)) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
    fw(s).users.enabled.add(n!);
  } },
  { syntax: 'no enable <nameif>', modes: WEBVPN, help: 'Stop answering VPN clients here', run: (s, [n]) => {
    fw(s).users.endAll((x) => x.iface === n);
    fw(s).users.enabled.delete(n!);
  } },
  { syntax: 'anyconnect enable', modes: WEBVPN, help: 'Allow tunnels from VPN clients', run: (s) => void (fw(s).users.tunnels = true) },
  { syntax: 'no anyconnect enable', modes: WEBVPN, help: 'Refuse VPN clients', run: (s) => {
    fw(s).users.endAll(() => true);
    fw(s).users.tunnels = false;
  } },
  // Names are offered whenever a group has an alias.
  { syntax: 'tunnel-group-list enable', modes: WEBVPN, help: 'Let users pick their group', run: (s) => void fw(s) },
  { syntax: 'group-policy <name> internal', modes: ['config'], help: 'Settings for a group of VPN users', run: (s, [n]) => {
    const { policies } = fw(s).users;
    if (!policies.has(n!)) policies.set(n!, { ...policies.get(DEFAULT_POLICY)!, name: n!, dns: [] });
  } },
  { syntax: 'group-policy <name> attributes', modes: CONFIG_MODES, help: 'Change a group policy', run: (s, [n]) => {
    if (!fw(s).users.policies.has(n!)) throw new Error(`Create it first: group-policy ${n} internal`);
    s.currentName = n!;
    s.mode = 'config-group-policy';
  } },
  { syntax: 'no group-policy <name> attributes', modes: ['config'], help: 'Put its settings back to the defaults', run: (s, [n]) => {
    const { policies } = fw(s).users;
    if (policies.has(n!)) policies.set(n!, { ...(n === DEFAULT_POLICY ? plainPolicy() : policies.get(DEFAULT_POLICY)!), name: n!, dns: [] });
  } },
  { syntax: 'no group-policy <name>', modes: ['config'], help: 'Remove a group policy', run: (s, [n]) => {
    if (n === DEFAULT_POLICY) throw new Error('The default policy cannot be removed');
    const used = [...fw(s).users.profiles.values()].find((p) => p.policy === n);
    if (used) throw new Error(`Policy ${n} is used by tunnel-group ${used.name}`);
    fw(s).users.policies.delete(n!);
  } },
  { syntax: 'split-tunnel-policy <which>', modes: POLICY, help: 'tunnelall | tunnelspecified | excludespecified', choices: ['tunnelall', 'tunnelspecified', 'excludespecified'], run: (s, [w]) => {
    if (w !== 'tunnelall' && w !== 'tunnelspecified' && w !== 'excludespecified') throw wrong(w);
    policy(s).split = w;
  } },
  { syntax: 'split-tunnel-network-list value <name>', modes: POLICY, help: 'Standard access list with the networks behind the VPN', run: (s, [n]) => void (policy(s).splitList = n) },
  { syntax: 'no split-tunnel-network-list', modes: POLICY, help: 'Remove the list', run: (s) => void (policy(s).splitList = undefined) },
  { syntax: 'dns-server value <ip>', modes: POLICY, help: 'DNS server for the users', run: (s, [a]) => void (policy(s).dns = [ip(a)]) },
  { syntax: 'dns-server value <ip> <ip>', modes: POLICY, help: 'DNS servers for the users', run: (s, [a, b]) => void (policy(s).dns = [ip(a), ip(b)]) },
  { syntax: 'no dns-server', modes: POLICY, help: 'Users keep their own DNS', run: (s) => void (policy(s).dns = []) },
  { syntax: 'default-domain value <name>', modes: POLICY, help: 'Domain added to short names', run: (s, [n]) => void (policy(s).domain = n) },
  { syntax: 'no default-domain', modes: POLICY, help: 'Remove the domain', run: (s) => void (policy(s).domain = undefined) },
  { syntax: 'banner value <text...>', modes: POLICY, help: 'Text users see after logging in', run: (s, [t]) => void (policy(s).banner = t) },
  { syntax: 'no banner', modes: POLICY, help: 'Remove the text', run: (s) => void (policy(s).banner = undefined) },
  { syntax: 'vpn-filter value <name>', modes: POLICY, help: 'Extended access list: what the users may reach', run: (s, [n]) => {
    if (!fw(s).engine.policy.acls.has(n!)) throw new Error(`access-list ${n} does not exist`);
    policy(s).filter = n;
  } },
  { syntax: 'no vpn-filter', modes: POLICY, help: 'No filter', run: (s) => void (policy(s).filter = undefined) },
  { syntax: 'vpn-simultaneous-logins <1-100>', modes: POLICY, help: 'Connections one user may have', run: (s, [n]) => void (policy(s).logins = int(n, 1, 100)) },
  { syntax: 'vpn-idle-timeout <time>', modes: POLICY, help: 'Minutes without traffic before a user is disconnected, or none', run: (s, [n]) => void (policy(s).idle = n === 'none' ? undefined : int(n, 1, 35_791_394)) },
  { syntax: 'vpn-tunnel-protocol <protocols...>', modes: POLICY, help: 'ikev2 and/or ssl-client: how the users may connect', choices: [...TUNNEL_PROTOCOLS], run: (s, [p]) => {
    const names = p!.trim().toLowerCase().split(/\s+/);
    const bad = names.find((n) => !TUNNEL_PROTOCOLS.includes(n as 'ikev2'));
    if (bad) throw wrong(bad);
    policy(s).protocols = TUNNEL_PROTOCOLS.filter((n) => names.includes(n));
  } },
  ...['no vpn-tunnel-protocol', 'no vpn-tunnel-protocol <protocols...>'].map((syntax): Command => ({ syntax, modes: POLICY, help: 'Back to ssl-client', run: (s) => void (policy(s).protocols = ['ssl-client']) })),
  { syntax: 'tunnel-group <name> type remote-access', modes: ['config'], help: 'A connection profile for VPN users', run: (s, [n]) => {
    const { profiles } = fw(s).users;
    if (!profiles.has(n!)) profiles.set(n!, { name: n!, aliases: [] });
  } },
  { syntax: 'tunnel-group <name> webvpn-attributes', modes: CONFIG_MODES, help: 'The names users pick from', run: (s, [n]) => {
    s.currentName = profileNamed(s, n).name;
    s.mode = 'config-tunnel-webvpn';
  } },
  { syntax: 'ipv6-address-pool <name>', modes: GENERAL, help: 'IPv6 addresses for the users as well', run: (s, [n]) => {
    if (!fw(s).pools.get(n!)?.six) throw new Error(`ipv6 local pool ${n} does not exist`);
    profile(s).pool6 = n;
  } },
  ...['no ipv6-address-pool', 'no ipv6-address-pool <name>'].map((syntax): Command => ({ syntax, modes: GENERAL, help: 'No IPv6 addresses', run: (s) => void (profile(s).pool6 = undefined) })),
  { syntax: 'authentication <methods...>', modes: PORTAL, help: 'aaa (name and password) | certificate | aaa certificate (both)', run: (s, [m]) => {
    const words = m!.toLowerCase().split(/\s+/);
    if (words.some((x) => x !== 'aaa' && x !== 'certificate')) throw wrong(m);
    profile(s).proof = !words.includes('certificate') ? undefined : words.includes('aaa') ? 'both' : 'certificate';
  } },
  { syntax: 'no authentication', modes: PORTAL, help: 'Back to a name and password', run: (s) => void (profile(s).proof = undefined) },
  { syntax: 'address-pool <name>', modes: GENERAL, help: 'Pool the users get an address from', run: (s, [n]) => {
    if (!fw(s).pools.has(n!) || fw(s).pools.get(n!)!.six) throw new Error(`ip local pool ${n} does not exist`);
    profile(s).pool = n;
  } },
  { syntax: 'no address-pool', modes: GENERAL, help: 'Remove the pool', run: (s) => void (profile(s).pool = undefined) },
  { syntax: 'authentication-server-group <name>', modes: GENERAL, help: 'LOCAL, or a AAA server group (RADIUS)', run: (s, [n]) => servers(s, n!, false) },
  { syntax: 'authentication-server-group <name> <fallback>', modes: GENERAL, help: 'LOCAL: local users when the servers do not answer', choices: ['LOCAL'], run: (s, [n, f]) => {
    if (f!.toUpperCase() !== 'LOCAL') throw wrong(f);
    servers(s, n!, true);
  } },
  { syntax: 'no authentication-server-group', modes: GENERAL, help: 'Local users', run: (s) => servers(s, 'LOCAL', false) },
  { syntax: 'group-alias <name> enable', modes: PORTAL, help: 'Name users see for this profile', run: (s, [n]) => {
    const taken = [...fw(s).users.profiles.values()].find((p) => p.aliases.includes(n!));
    if (taken && taken !== profile(s)) throw new Error(`Alias ${n} is already used by tunnel-group ${taken.name}`);
    if (!taken) profile(s).aliases.push(n!);
  } },
  ...['no group-alias <name>', 'no group-alias <name> enable'].map((syntax): Command => ({ syntax, modes: PORTAL, help: 'Remove a name', run: (s, [n]) => void (profile(s).aliases = profile(s).aliases.filter((a) => a !== n)) })),
  { syntax: 'show vpn-sessiondb', modes: EXEC, help: 'VPN sessions by type', run: (s) => sessionSummary(fw(s)) },
  { syntax: 'show vpn-sessiondb anyconnect', modes: EXEC, help: 'Users connected with a VPN client', run: (s) => sessionUsers(fw(s)) },
  { syntax: 'show vpn-sessiondb ra-ikev2-ipsec', modes: EXEC, help: 'Users connected with IKEv2 and IPsec', run: (s) => sessionUsers(fw(s), true) },
  { syntax: 'show vpn-sessiondb l2l', modes: EXEC, help: 'Site-to-site tunnels', run: (s) => sessionSites(fw(s)) },
  { syntax: 'vpn-sessiondb logoff name <name>', modes: ['privileged'], help: 'Disconnect one user', run: (s, [n]) => logoff(fw(s), n) },
  { syntax: 'vpn-sessiondb logoff all', modes: ['privileged'], help: 'Disconnect every user', run: (s) => logoff(fw(s)) },
  { syntax: 'show webvpn anyconnect', modes: EXEC, help: 'Whether VPN clients are allowed, and where', run: (s) => {
    const u = fw(s).users;
    return [`VPN clients are ${u.tunnels ? 'enabled' : 'disabled'}`, `Interfaces: ${[...u.enabled].join(', ') || 'none'}`, `Groups offered: ${u.choices.join(', ') || 'none'}`].join('\n');
  } },

  // ---- attacks
  { syntax: 'ips <mode> fail-open', modes: ['config-fw-pmap-c'], help: 'inline blocks attacks in web traffic, promiscuous only reports them', choices: ['inline', 'promiscuous'], run: (s, [m]) => {
    if (m !== 'inline' && m !== 'promiscuous') throw wrong(m);
    fw(s).engine.ips.mode = m;
  } },
  { syntax: 'no ips', modes: ['config-fw-pmap-c'], help: 'Stop looking for attacks', run: (s) => void (fw(s).engine.ips.mode = undefined) },
  { syntax: 'ips signature <id> disable', modes: ['config'], help: 'Ignore one signature', run: (s, [n]) => void fw(s).engine.ips.disabled.add(signature(n)) },
  { syntax: 'no ips signature <id> disable', modes: ['config'], help: 'Use the signature again', run: (s, [n]) => void fw(s).engine.ips.disabled.delete(signature(n)) },
  { syntax: 'show ips', modes: EXEC, help: 'Signatures, hits and the latest attacks', run: (s) => showIps(fw(s)) },
  { syntax: 'inspect file <mode>', modes: ['config-fw-pmap-c'], help: 'Send unknown files to the sandbox: block known malware, hold until the verdict, or only monitor', choices: ['block', 'hold', 'monitor'], run: (s, [m]) => {
    const mode = (['block', 'hold', 'monitor'] as const).find((x) => m !== undefined && x.startsWith(m.toLowerCase()));
    if (!mode) throw wrong(m);
    fw(s).engine.sandbox.mode = mode;
  } },
  { syntax: 'no inspect file', modes: ['config-fw-pmap-c'], help: 'Stop checking files', run: (s) => void (fw(s).engine.sandbox.mode = undefined) },
  { syntax: 'no inspect file <mode>', modes: ['config-fw-pmap-c'], help: 'Stop checking files', run: (s) => void (fw(s).engine.sandbox.mode = undefined) },
  { syntax: 'show sandbox', modes: EXEC, help: 'Files the sandbox has seen and what it thinks of them', run: (s) => showSandbox(fw(s)) },
  { syntax: 'show sandbox report <file>', modes: EXEC, help: 'What a file did on the computer of the sandbox, step by step', run: (s, [f]) => sandboxReport(fw(s), f!) },
  { syntax: 'clear sandbox', modes: ['privileged'], help: 'Forget every file and verdict', run: (s) => fw(s).engine.sandbox.files.clear() },
  { syntax: 'clear ips statistics', modes: ['privileged'], help: 'Forget hits and events', run: (s) => {
    const { ips } = fw(s).engine;
    ips.hits.clear();
    ips.events.length = 0;
  } },
  { syntax: 'threat-detection scanning-threat', modes: ['config'], help: 'Notice hosts that scan addresses and ports', run: (s) => void Object.assign(fw(s).threats, { scanning: true, shun: false }) },
  { syntax: 'threat-detection scanning-threat shun', modes: ['config'], help: 'Notice scanners and shut them out', run: (s) => void Object.assign(fw(s).threats, { scanning: true, shun: true }) },
  { syntax: 'threat-detection scanning-threat shun duration <30-2592000>', modes: ['config'], help: 'Seconds a scanner stays shut out', run: (s, [n]) => void Object.assign(fw(s).threats, { scanning: true, shun: true, shunSeconds: int(n, 30, 2_592_000) }) },
  { syntax: 'threat-detection scanning-threat shun except ip-address <network> <mask>', modes: ['config'], help: 'Never shut these addresses out', run: (s, [n, m]) => {
    const { except } = fw(s).threats;
    const e = { network: ip(n), prefix: parsePrefix(m!) };
    if (!except.some((x) => x.network === e.network && x.prefix === e.prefix)) except.push(e);
  } },
  { syntax: 'no threat-detection scanning-threat shun duration', modes: ['config'], help: 'Back to one hour', run: (s) => void (fw(s).threats.shunSeconds = 3600) },
  { syntax: 'no threat-detection scanning-threat shun except ip-address <network> <mask>', modes: ['config'], help: 'These addresses may be shut out again', run: (s, [n, m]) => {
    const { except } = fw(s).threats;
    const k = except.findIndex((x) => x.network === ip(n) && x.prefix === parsePrefix(m!));
    if (k >= 0) except.splice(k, 1);
  } },
  { syntax: 'no threat-detection scanning-threat', modes: ['config'], help: 'Stop looking for scanners', run: (s) => {
    const { threats } = fw(s);
    Object.assign(threats, { scanning: false, shun: false, shunSeconds: 3600 });
    threats.except.length = 0;
    for (const x of [...threats.scanners.keys()]) threats.release(x);
  } },
  { syntax: 'show threat-detection scanning-threat', modes: EXEC, help: 'Hosts caught scanning', run: (s) => {
    const { threats, network } = fw(s);
    const now = network?.scheduler.now ?? 0;
    const rows = [...threats.scanners.values()].map((x) => `    ${x.ip.padEnd(17)}${String(x.targets).padEnd(10)}${clock(now - x.last).padEnd(14)}${x.shunned ? 'shunned' : 'watched'}`);
    return [`Scanning threat detection is ${threats.scanning ? `on${threats.shun ? ', scanners are shut out' : ''}` : 'off'}`, 'Latest Attacker Host List:', '    Address          Targets   Last seen     State', ...rows].join('\n');
  } },
  { syntax: 'clear threat-detection shun', modes: ['privileged'], help: 'Let every scanner back in', run: (s) => {
    for (const x of [...fw(s).threats.scanners.keys()]) fw(s).threats.release(x);
  } },
];

function servers(s: Session, name: string, fallback: boolean): void {
  const p = profile(s);
  const local = name.toUpperCase() === 'LOCAL';
  if (!local && name.toLowerCase() !== 'radius' && !fw(s).aaa.groups.has(name)) throw new Error(`AAA server group ${name} does not exist (aaa group server radius ${name})`);
  Object.assign(p, { servers: local ? undefined : name, fallback: local ? undefined : fallback });
}

function signature(id: string | undefined): number {
  const n = int(id, 1, 65_535);
  if (!SIGNATURES.some((x) => x.id === n)) throw new Error(`There is no signature ${id}`);
  return n;
}

function logoff(d: Firewall, user?: string): string {
  const gone = [...d.users.sessions.values()].filter((x) => user === undefined || x.user === user);
  for (const x of gone) d.users.end(x, 'Administrator Reset');
  return `INFO: Number of sessions${user ? ` of user "${user}"` : ''} logged off : ${gone.length}`;
}

export function showIps(d: Firewall): string {
  const { ips } = d.engine;
  const now = d.network?.scheduler.now ?? 0;
  return [
    `Intrusion prevention: ${ips.mode === 'inline' ? 'inline (attacks are blocked)' : ips.mode === 'promiscuous' ? 'promiscuous (attacks are reported)' : 'off'}`,
    '',
    'ID     Severity  State     Hits  Signature',
    ...SIGNATURES.map((x) => `${String(x.id).padEnd(7)}${x.severity.padEnd(10)}${(ips.disabled.has(x.id) ? 'disabled' : 'enabled').padEnd(10)}${String(ips.hits.get(x.id) ?? 0).padStart(4)}  ${x.name}`),
    ...(ips.events.length ? ['', 'Latest events:', ...ips.events.slice(-10).reverse().map((e) => `  ${clock(now - e.at)} ago  ${e.src} -> ${e.dst}  ${SIGNATURES.find((x) => x.id === e.signature)?.name}  ${e.blocked ? 'blocked' : 'reported'}  ${e.request}`)] : []),
  ].join('\n');
}

function showSandbox(d: Firewall): string {
  const { sandbox } = d.engine;
  sandbox.finish();
  const now = d.network?.scheduler.now ?? 0;
  const mode = { block: 'block (malware is stopped once it is known)', hold: 'hold (unknown files wait for the verdict)', monitor: 'monitor (files are only reported)' };
  return [
    `File inspection: ${sandbox.mode ? mode[sandbox.mode] : 'off'}`,
    ...[...sandbox.files.values()].reverse().flatMap((f) => [
      '',
      `${f.name}, ${f.size} bytes, first seen ${clock(now - f.since)} ago`,
      `  SHA-256: ${f.hash}`,
      `  Verdict: ${f.verdict ? `${f.verdict}, score ${f.score}` : `analysing, ${Math.ceil((f.ready - now) / 1000)} seconds left`}`,
      ...(f.verdict ? f.does.map((x) => `    ${x}`) : []),
      ...(f.receivers.size ? [`  Received by: ${[...f.receivers].join(', ')}`] : []),
      ...(f.blocked ? [`  Blocked: ${f.blocked} times`] : []),
    ]),
  ].join('\n');
}

function sandboxReport(d: Firewall, name: string): string {
  const { sandbox } = d.engine;
  sandbox.finish();
  const f = [...sandbox.files.values()].reverse().find((x) => x.name.toLowerCase() === name.toLowerCase() || (name.length >= 6 && x.hash.startsWith(name.toLowerCase())));
  if (!f) throw new Error(`The sandbox has not seen ${name}`);
  if (!f.verdict) return `${f.name} is still being analysed`;
  const { report: r } = f;
  const at = (ms: number) => `${(ms / 1000).toFixed(2)}s`.padStart(10);
  const tree = (parent: number, depth: number): string[] => r.processes.filter((p) => p.parent === parent).flatMap((p) => [`  ${'  '.repeat(depth)}${p.pid} ${p.line}`, ...tree(p.pid, depth + 1)]);
  return [
    `File: ${f.name}`,
    `SHA-256: ${f.hash}`,
    `Verdict: ${f.verdict}, score ${f.score}`,
    `Opened on: a virtual ${r.computer} computer${r.ran ? '' : ' (only shown: this kind of file does not run)'}`,
    '',
    'What it did:',
    ...(f.does.length ? f.does.map((x) => `  ${x}`) : ['  Nothing suspicious']),
    ...(r.processes.length ? ['', 'Processes:', ...tree(0, 0)] : []),
    ...(r.contacts.length ? ['', 'Tried to reach (the sandbox has no way out and answers by itself):', ...r.contacts.map((c) => `  ${c}`)] : []),
    '',
    '      Time    PID  Step',
    ...r.steps.map((x) => `${at(x.at)} ${String(x.pid || '-').padStart(6)}  ${x.kind.padEnd(9)} ${x.text}`),
    ...(r.cut ? ['  The sandbox stopped watching here: too many steps.'] : []),
  ].join('\n');
}

function showVpdn(d: Firewall): string {
  const now = d.network?.scheduler.now ?? 0;
  const dials = [...d.pppoe.dials.values()];
  if (!dials.length) return '%No active PPPoE tunnels';
  const up = dials.filter((x) => x.session?.state === 'up').length;
  return [`PPPoE Session Information (Total tunnels=${up} sessions=${up})`, '', 'SessID TunID Intf     State       Last Chg', ...dials.map((x) => {
    const s = x.session;
    const state = s?.state === 'up' ? 'SESSION_UP' : !x.spec.ether.isUp ? 'LINK_DOWN' : s?.state === 'discovery' ? 'PADI_SENT' : 'WAITING';
    return `${String(s?.id ?? 0).padStart(6)} ${String(s?.id ? 1 : 0).padStart(5)} ${(x.spec.link.nameif ?? '').padEnd(8)} ${state.padEnd(11)} ${s?.upSince !== undefined ? clock(now - s.upSince) : '-'}${x.error && s?.state !== 'up' ? `\n       ${x.error}` : ''}`;
  })].join('\n');
}

function sessionSummary(d: Firewall): string {
  const sites = [...d.vpn.tunnels.values()].filter((t) => t.state === 'up').length;
  const { sessions, total, peak } = d.users;
  const row = (what: string, active: number, sum: number | string, most: number | string) => `${what.padEnd(29)}: ${String(active).padStart(6)} : ${String(sum).padStart(10)} : ${String(most).padStart(11)}`;
  return ['---------------------------------------------------------------------------', 'VPN Session Summary', '---------------------------------------------------------------------------', '                               Active : Cumulative : Peak Concur', '                             ----------------------------------------------', row('VPN client', sessions.size, total, peak), row('  TLS/DTLS', [...sessions.values()].filter((x) => !x.ike).length, '-', '-'), row('  IKEv2/IPsec', [...sessions.values()].filter((x) => x.ike).length, '-', '-'), row('Site-to-Site VPN', sites, '-', '-'), '---------------------------------------------------------------------------', `Total Active and Inactive    : ${String(sessions.size + sites).padStart(6)}`].join('\n');
}

function sessionUsers(d: Firewall, ikeOnly = false): string {
  const now = d.network?.scheduler.now ?? 0;
  const list = [...d.users.sessions.values()].filter((x) => x.ike || !ikeOnly);
  if (!list.length) return 'INFO: There are presently no active sessions';
  return ['Session Type: VPN client', ...list.flatMap((x) => [
    '',
    `Username     : ${x.user.padEnd(23)}Index        : ${x.number}`,
    `Assigned IP  : ${x.address.padEnd(23)}Public IP    : ${x.publicIp}`,
    `Protocol     : ${x.ike ? 'IKEv2 login, IPsec tunnel over UDP 4500' : 'TLS login, DTLS tunnel'}`,
    ...(x.ike ? [`Encryption   : IKEv2: ${x.ike.suite}  IPsec: ${x.ike.esp}`] : []),
    `Bytes Tx     : ${String(x.sent.bytes).padEnd(23)}Bytes Rx     : ${x.received.bytes}`,
    `Group Policy : ${x.policy.padEnd(23)}Tunnel Group : ${x.profile}`,
    `Duration     : ${clock(now - x.since).padEnd(23)}Inactivity   : ${clock(now - x.last)}`,
    `Client       : ${x.client}`,
  ])].join('\n');
}

function sessionSites(d: Firewall): string {
  const now = d.network?.scheduler.now ?? 0;
  const up = [...d.vpn.tunnels.values()].filter((t) => t.state === 'up');
  if (!up.length) return 'INFO: There are presently no active sessions';
  return ['Session Type: LAN-to-LAN', ...up.flatMap((t, k) => ['', `Connection   : ${t.peer}`, `Index        : ${String(k + 1).padEnd(23)}IP Addr      : ${t.peer}`, `Protocol     : IKEv${t.v ?? 2} IPsec`, `Encryption   : ${`IKEv${t.v ?? 2}: ${t.ike ?? '-'}`}  IPsec: ${t.esp ?? '-'}`, `Bytes Tx     : ${String(t.sent.bytes).padEnd(23)}Bytes Rx     : ${t.received.bytes}`, `Duration     : ${clock(now - (t.upSince ?? now))}`])].join('\n');
}

// ---------------------------------------------------------------- running-config

function vpdnConfig(d: Firewall): string[] {
  return [
    ...[...d.vpdnGroups.values()].flatMap((g) => [
      ...(g.dialout ? [`vpdn group ${g.name} request dialout pppoe`] : []),
      ...(g.localname !== undefined ? [`vpdn group ${g.name} localname ${g.localname}`] : []),
      ...(g.auth ? [`vpdn group ${g.name} ppp authentication ${g.auth}`] : []),
    ]),
    ...[...d.vpdnUsers].map(([n, p]) => `vpdn username ${n} password ${p}`),
  ];
}

/** Lines of the running-config, in the groups `firewallConfig` separates. */
export function firewallAccessConfig(d: Firewall): string[][] {
  return [
    vpdnConfig(d),
    [...(d.tcpMss !== undefined ? [`sysopt connection tcpmss ${d.tcpMss}`] : [])],
    d.threats.config(prefixToMask),
    [...d.engine.ips.disabled].map((n) => `ips signature ${n} disable`),
    [...d.pools.values()].map((p) => (p.six ? `ipv6 local pool ${p.name} ${p.first}/${p.prefix ?? 64} ${p.size}` : `ip local pool ${p.name} ${p.first}-${p.end} mask ${prefixToMask(p.prefix ?? 24)}`)),
    d.users.config(),
  ];
}
