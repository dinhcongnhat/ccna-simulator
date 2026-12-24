import { iosIpv6, ipv6Network, isValidIpv6, normaliseIpv6, parseIpv6Prefix } from '../core/ipv6';
import type { Interface, InterfaceDhcp6, Ipv6InterfaceConfig } from '../devices/device';
import type { IpDevice } from '../devices/ip-device';
import { RA_INTERVAL, RA_LIFETIME } from '../ipv6/stack';
import { showDhcp6Binding, showDhcp6Interface, showDhcp6Pool, type Dhcp6Pool } from '../services/dhcp6';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, abbrev, iface, int, requireL3, type Command, type Mode, type Session, wrong } from './common';

/** DHCP for IPv6 (server, relay, client, prefix delegation), autoconfiguration, and what router advertisements say. */

const POOL: Mode[] = ['config-dhcpv6'];

const v6 = (s: Session): Ipv6InterfaceConfig => (iface(s).ipv6 ??= { enabled: false, addresses: [] });
const nd = (s: Session, patch: Partial<NonNullable<Ipv6InterfaceConfig['nd']>>): void => void (v6(s).nd = { ...v6(s).nd, ...patch });
const dhcp = (s: Session, patch: Partial<InterfaceDhcp6>): void => {
  requireL3(s);
  const next = Object.fromEntries(Object.entries({ ...iface(s).dhcp6, ...patch }).filter(([, v]) => v !== undefined)) as InterfaceDhcp6;
  iface(s).dhcp6 = Object.keys(next).length ? next : undefined;
};
const pool = (s: Session): Dhcp6Pool => requireL3(s).dhcp6.pools.get(s.currentName!)!;
const address = (text: string | undefined): string => {
  if (!text || !isValidIpv6(text)) throw wrong(text);
  return normaliseIpv6(text);
};
const network = (text: string | undefined): { network: string; prefix: number } => {
  const { address: a, prefix } = parseIpv6Prefix(text!);
  return { network: ipv6Network(a, prefix), prefix };
};
const noAuto = (text: string): string => {
  if ('default'.startsWith(text.toLowerCase())) return 'default';
  const n = network(text);
  return `${n.network}/${n.prefix}`;
};

export const DHCP6_COMMANDS: Command[] = [
  // ---- addresses an interface finds by itself
  ...(['', ' default'] as const).map((rest): Command => ({ syntax: `ipv6 address autoconfig${rest}`, modes: IF_MODES, help: rest ? 'Also a default route to the router that advertises' : 'An address from router advertisements (SLAAC)', run: (s) => {
    requireL3(s);
    Object.assign(v6(s), { autoconfig: true, autoconfigDefault: rest ? true : undefined });
    s.device.network?.run();
    (s.device as IpDevice).ipv6.solicit(iface(s));
  } })),
  ...['no ipv6 address autoconfig', 'no ipv6 address autoconfig default'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No address from router advertisements', run: (s) => Object.assign(v6(s), { autoconfig: undefined, autoconfigDefault: undefined, addresses: v6(s).addresses.filter((a) => !a.slaac) }) && undefined })),
  { syntax: 'ipv6 address dhcp', modes: IF_MODES, help: 'An address from a DHCPv6 server', run: (s) => {
    v6(s).enabled = true;
    dhcp(s, { client: true });
  } },
  { syntax: 'no ipv6 address dhcp', modes: IF_MODES, help: 'Give the DHCPv6 address back', run: (s) => {
    requireL3(s).dhcp6.release(iface(s));
    dhcp(s, { client: undefined });
  } },
  { syntax: 'ipv6 address <name> <rest>', modes: IF_MODES, help: 'An address in the prefix DHCPv6 delegates to us: <prefix name> ::1/64', run: (s, [name, rest]) => {
    const [a, len] = rest!.split('/');
    const f = { name: name!, rest: address(a), prefix: int(len, 1, 128) };
    v6(s).fromPrefix = [...(v6(s).fromPrefix ?? []).filter((x) => x.name !== name || x.rest !== f.rest), f];
    renumber(s, name!);
  } },

  // ---- router advertisements
  { syntax: 'ipv6 nd managed-config-flag', modes: IF_MODES, help: 'Hosts should use DHCPv6 for addresses', run: (s) => nd(s, { managed: true }) },
  { syntax: 'no ipv6 nd managed-config-flag', modes: IF_MODES, help: 'Hosts make their own addresses', run: (s) => nd(s, { managed: undefined }) },
  { syntax: 'ipv6 nd other-config-flag', modes: IF_MODES, help: 'Hosts should use DHCPv6 for DNS and the domain', run: (s) => nd(s, { other: true }) },
  { syntax: 'no ipv6 nd other-config-flag', modes: IF_MODES, help: 'Nothing else to ask DHCPv6', run: (s) => nd(s, { other: undefined }) },
  ...['ipv6 nd ra suppress', 'ipv6 nd ra suppress all'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Send no router advertisements here', run: (s) => nd(s, { suppress: true }) })),
  ...['no ipv6 nd ra suppress', 'no ipv6 nd ra suppress all'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Send router advertisements', run: (s) => nd(s, { suppress: undefined }) })),
  { syntax: 'ipv6 nd prefix <prefix> no-autoconfig', modes: IF_MODES, help: 'Hosts build no address from this prefix (or "default": from any)', run: (s, [t]) => nd(s, { noAuto: [...new Set([...(v6(s).nd?.noAuto ?? []), noAuto(t!)])] }) },
  { syntax: 'no ipv6 nd prefix <prefix> no-autoconfig', modes: IF_MODES, help: 'Hosts may use the prefix again', run: (s, [t]) => nd(s, { noAuto: v6(s).nd?.noAuto?.filter((x) => x !== noAuto(t!)) }) },

  { syntax: 'ipv6 nd prefix <prefix> no-advertise', modes: IF_MODES, help: 'Leave this prefix (or "default": every one) out of the advertisements', run: (s, [t]) => nd(s, { hidden: [...new Set([...(v6(s).nd?.hidden ?? []), noAuto(t!)])] }) },
  { syntax: 'no ipv6 nd prefix <prefix> no-advertise', modes: IF_MODES, help: 'Advertise it again', run: (s, [t]) => nd(s, { hidden: v6(s).nd?.hidden?.filter((x) => x !== noAuto(t!)) }) },
  { syntax: 'ipv6 nd ra lifetime <0-9000>', modes: IF_MODES, help: 'Seconds hosts may use us as default router; 0: not at all', run: (s, [n]) => nd(s, { lifetime: int(n, 0, 9000) }) },
  { syntax: 'ipv6 nd ra interval <4-1800>', modes: IF_MODES, help: 'Seconds between advertisements, as `show ipv6 interface` gives them', run: (s, [n]) => nd(s, { interval: int(n, 4, 1800) }) },
  { syntax: 'ipv6 nd router-preference <preference>', modes: IF_MODES, help: 'high | medium | low: which of several routers hosts choose', choices: ['high', 'medium', 'low'], run: (s, [w]) => {
    const p = (['high', 'medium', 'low'] as const).find((x) => abbrev(w, x));
    if (!p) throw wrong(w);
    nd(s, { preference: p === 'medium' ? undefined : p });
  } },
  { syntax: 'ipv6 nd reachable-time <0-3600000>', modes: IF_MODES, help: 'Milliseconds a neighbor counts as reachable; hosts are told', run: (s, [n]) => nd(s, { reachable: int(n, 0, 3_600_000) || undefined }) },
  { syntax: 'ipv6 nd ns-interval <1000-3600000>', modes: IF_MODES, help: 'Milliseconds between two solicitations; hosts are told', run: (s, [n]) => nd(s, { retransmit: int(n, 1000, 3_600_000) }) },
  { syntax: 'ipv6 nd dad attempts <0-600>', modes: IF_MODES, help: 'How often to ask whether an address is taken; 0: not at all', run: (s, [n]) => nd(s, { dad: int(n, 0, 600) }) },
  ...([['ra lifetime', 'lifetime'], ['ra interval', 'interval'], ['router-preference', 'preference'], ['reachable-time', 'reachable'], ['ns-interval', 'retransmit'], ['dad attempts', 'dad']] as const).map(([words, key]): Command => ({ syntax: `no ipv6 nd ${words}`, modes: IF_MODES, help: 'The usual value', run: (s) => nd(s, { [key]: undefined }) })),

  // ---- the IPv6 side of an interface
  { syntax: 'ipv6 mtu <1280-9216>', modes: IF_MODES, help: 'Largest IPv6 packet of this interface; hosts are told', run: (s, [n]) => void (v6(s).mtu = int(n, 1280, 9216)) },
  { syntax: 'no ipv6 mtu', modes: IF_MODES, help: 'As the interface has it', run: (s) => void (v6(s).mtu = undefined) },
  { syntax: 'ipv6 unnumbered <name...>', modes: IF_MODES, help: 'No address here: our packets carry the one of another interface', run: (s, [n]) => {
    const lender = requireL3(s).iface(n!.replace(/\s+/g, ''));
    if (lender === iface(s)) throw new Error('% Cannot use an unnumbered interface: it is this one');
    v6(s).unnumbered = lender.name;
  } },
  { syntax: 'no ipv6 unnumbered', modes: IF_MODES, help: 'An address of its own again', run: (s) => void (v6(s).unnumbered = undefined) },
  { syntax: 'ipv6 verify unicast source reachable-via <mode>', modes: IF_MODES, help: 'rx | any: drop packets whose source is not reachable (out of this interface)', choices: ['rx', 'any'], run: (s, [w]) => {
    const mode = (['rx', 'any'] as const).find((x) => abbrev(w, x));
    if (!mode) throw wrong(w);
    v6(s).verify = { mode, drops: 0 };
  } },
  ...['no ipv6 verify unicast source reachable-via', 'no ipv6 verify unicast source reachable-via <mode>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Do not check sources', run: (s) => void (v6(s).verify = undefined) })),
  { syntax: 'ipv6 unreachables', modes: IF_MODES, help: 'Tell senders that a packet could not be delivered (default)', run: (s) => void (v6(s).unreachables = undefined) },
  { syntax: 'no ipv6 unreachables', modes: IF_MODES, help: 'Drop silently', run: (s) => void (v6(s).unreachables = false) },

  // ---- server
  { syntax: 'ipv6 dhcp pool <name>', modes: CONFIG_MODES, help: 'DHCPv6 pool: addresses, DNS, prefixes to delegate', run: (s, [name]) => {
    const { pools } = requireL3(s).dhcp6;
    if (!pools.has(name!)) pools.set(name!, { name: name!, dns: [] });
    s.currentName = name!;
    s.mode = 'config-dhcpv6';
  } },
  { syntax: 'no ipv6 dhcp pool <name>', modes: ['config'], help: 'Delete a DHCPv6 pool', run: (s, [name]) => void requireL3(s).dhcp6.pools.delete(name!) },
  { syntax: 'address prefix <prefix>', modes: POOL, help: 'Prefix to give addresses from', run: (s, [t]) => void (pool(s).address = network(t)) },
  ...['no address prefix', 'no address prefix <prefix>'].map((syntax): Command => ({ syntax, modes: POOL, help: 'Give no addresses', run: (s) => void (pool(s).address = undefined) })),
  { syntax: 'dns-server <address>', modes: POOL, help: 'DNS server for the clients', run: (s, [a]) => void (pool(s).dns = [...new Set([...pool(s).dns, address(a)])]) },
  { syntax: 'no dns-server <address>', modes: POOL, help: 'Remove a DNS server', run: (s, [a]) => void (pool(s).dns = pool(s).dns.filter((x) => x !== address(a))) },
  { syntax: 'domain-name <name>', modes: POOL, help: 'DNS domain for the clients', run: (s, [n]) => void (pool(s).domain = n) },
  { syntax: 'no domain-name', modes: POOL, help: 'No DNS domain', run: (s) => void (pool(s).domain = undefined) },
  { syntax: 'prefix-delegation pool <name>', modes: POOL, help: 'Give whole prefixes to routers, from an "ipv6 local pool"', run: (s, [n]) => void (pool(s).delegation = n) },
  ...['no prefix-delegation pool', 'no prefix-delegation pool <name>'].map((syntax): Command => ({ syntax, modes: POOL, help: 'Delegate no prefixes', run: (s) => void (pool(s).delegation = undefined) })),
  { syntax: 'ipv6 local pool <name> <prefix> <length>', modes: ['config'], help: 'Prefixes to give away: from this one, each of this length', run: (s, [name, t, length]) => {
    const n = network(t);
    const len = int(length, n.prefix, 128);
    requireL3(s).dhcp6.prefixes.set(name!, { name: name!, ...n, length: len });
  } },
  ...['no ipv6 local pool <name>', 'no ipv6 local pool <name> <prefix> <length>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove the pool', run: (s, [name]) => void requireL3(s).dhcp6.prefixes.delete(name!) })),
  { syntax: 'ipv6 dhcp server <name>', modes: IF_MODES, help: 'Answer DHCPv6 clients here from this pool', run: (s, [n]) => dhcp(s, { server: n, relay: undefined, client: undefined }) },
  ...['no ipv6 dhcp server', 'no ipv6 dhcp server <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Stop serving here', run: (s) => dhcp(s, { server: undefined }) })),

  // ---- relay and client
  { syntax: 'ipv6 dhcp relay destination <address>', modes: IF_MODES, help: 'Pass requests on to a server elsewhere', run: (s, [a]) => dhcp(s, { server: undefined, relay: [...new Set([...(iface(s).dhcp6?.relay ?? []), address(a)])] }) },
  { syntax: 'no ipv6 dhcp relay destination <address>', modes: IF_MODES, help: 'Stop relaying to a server', run: (s, [a]) => {
    const rest = (iface(s).dhcp6?.relay ?? []).filter((x) => x !== address(a));
    dhcp(s, { relay: rest.length ? rest : undefined });
  } },
  { syntax: 'ipv6 dhcp client pd <name>', modes: IF_MODES, help: 'Ask the provider for a prefix, and call it this', run: (s, [n]) => {
    v6(s).enabled = true;
    dhcp(s, { prefixName: n });
  } },
  ...['no ipv6 dhcp client pd', 'no ipv6 dhcp client pd <name>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Give the prefix back', run: (s) => {
    requireL3(s).dhcp6.release(iface(s));
    dhcp(s, { prefixName: undefined });
  } })),

  // ---- looking and resetting
  { syntax: 'show ipv6 dhcp pool', modes: EXEC, help: 'DHCPv6 pools', run: (s) => showDhcp6Pool(requireL3(s).dhcp6) },
  { syntax: 'show ipv6 dhcp binding', modes: EXEC, help: 'Addresses and prefixes given to clients', run: (s) => showDhcp6Binding(requireL3(s).dhcp6) },
  { syntax: 'show ipv6 dhcp interface', modes: EXEC, help: 'DHCPv6 role of each interface', run: (s) => showDhcp6Interface(requireL3(s).dhcp6, s.device.interfaces) },
  { syntax: 'show ipv6 general-prefix', modes: EXEC, help: 'Prefixes delegated to this router', run: (s) => [...requireL3(s).dhcp6.leases].flatMap(([i, l]) => (l.delegated && i.dhcp6?.prefixName ? [`IPv6 Prefix ${i.dhcp6.prefixName}, acquired via DHCP PD`, `  ${iosIpv6(l.delegated.network)}/${l.delegated.prefix} Valid lifetime 2592000, preferred lifetime 604800`, ...s.device.interfaces.flatMap((x) => (x.ipv6?.addresses ?? []).filter((a) => a.delegated === i.dhcp6!.prefixName).map((a) => `   ${x.name} (${iosIpv6(a.address)}/${a.prefix})`))] : [])).join('\n') },
  { syntax: 'clear ipv6 dhcp binding <which>', modes: ['privileged'], help: '*: forget every client', run: (s, [w]) => {
    if (w !== '*') throw new Error(INVALID);
    requireL3(s).dhcp6.bindings.length = 0;
  } },
];

/** Numbers our networks again after a change to what is built from a delegated prefix. */
export function renumber(s: Session, name: string): void {
  const d = requireL3(s);
  for (const [i, l] of d.dhcp6.leases) if (i.dhcp6?.prefixName === name && l.delegated) d.renumber(i, l);
}

export function dhcp6InterfaceConfig(i: Interface): string[] {
  const c = i.ipv6;
  const d = i.dhcp6;
  return [
    ...(c?.fromPrefix ?? []).map((f) => ` ipv6 address ${f.name} ${iosIpv6(f.rest)}/${f.prefix}`),
    ...(d?.client ? [' ipv6 address dhcp'] : []),
    ...(c?.autoconfig ? [` ipv6 address autoconfig${c.autoconfigDefault ? ' default' : ''}`] : []),
    ...(c?.nd?.noAuto ?? []).map((x) => ` ipv6 nd prefix ${x === 'default' ? x : x.replace(/^[^/]+/, (a) => iosIpv6(a))} no-autoconfig`),
    ...(c?.nd?.managed ? [' ipv6 nd managed-config-flag'] : []),
    ...(c?.nd?.other ? [' ipv6 nd other-config-flag'] : []),
    ...(c?.nd?.suppress ? [' ipv6 nd ra suppress'] : []),
    ...(c?.nd?.hidden ?? []).map((x) => ` ipv6 nd prefix ${x === 'default' ? x : x.replace(/^[^/]+/, (a) => iosIpv6(a))} no-advertise`),
    ...(c?.nd?.dad !== undefined && c.nd.dad !== 1 ? [` ipv6 nd dad attempts ${c.nd.dad}`] : []),
    ...(c?.nd?.retransmit ? [` ipv6 nd ns-interval ${c.nd.retransmit}`] : []),
    ...(c?.nd?.reachable ? [` ipv6 nd reachable-time ${c.nd.reachable}`] : []),
    ...(c?.nd?.lifetime !== undefined && c.nd.lifetime !== RA_LIFETIME ? [` ipv6 nd ra lifetime ${c.nd.lifetime}`] : []),
    ...(c?.nd?.interval !== undefined && c.nd.interval !== RA_INTERVAL ? [` ipv6 nd ra interval ${c.nd.interval}`] : []),
    ...(c?.nd?.preference ? [` ipv6 nd router-preference ${c.nd.preference[0]!.toUpperCase()}${c.nd.preference.slice(1)}`] : []),
    ...(c?.mtu ? [` ipv6 mtu ${c.mtu}`] : []),
    ...(c?.unnumbered ? [` ipv6 unnumbered ${c.unnumbered}`] : []),
    ...(c?.verify ? [` ipv6 verify unicast source reachable-via ${c.verify.mode}`] : []),
    ...(c?.unreachables === false ? [' no ipv6 unreachables'] : []),
    ...(d?.server ? [` ipv6 dhcp server ${d.server}`] : []),
    ...(d?.relay ?? []).map((x) => ` ipv6 dhcp relay destination ${iosIpv6(x)}`),
    ...(d?.prefixName ? [` ipv6 dhcp client pd ${d.prefixName}`] : []),
  ];
}

export function dhcp6Config(d: IpDevice): string[] {
  return [
    ...[...d.dhcp6.prefixes.values()].flatMap((p) => [`ipv6 local pool ${p.name} ${iosIpv6(p.network)}/${p.prefix} ${p.length}`, '!']),
    ...[...d.dhcp6.pools.values()].flatMap((p) => [
      `ipv6 dhcp pool ${p.name}`,
      ...(p.delegation ? [` prefix-delegation pool ${p.delegation}`] : []),
      ...(p.address ? [` address prefix ${iosIpv6(p.address.network)}/${p.address.prefix}`] : []),
      ...p.dns.map((x) => ` dns-server ${iosIpv6(x)}`),
      ...(p.domain ? [` domain-name ${p.domain}`] : []),
      '!',
    ]),
  ];
}
