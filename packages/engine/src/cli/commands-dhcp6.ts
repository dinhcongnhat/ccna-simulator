import { iosIpv6, ipv6Network, isValidIpv6, normaliseIpv6, parseIpv6Prefix } from '../core/ipv6';
import type { Interface, InterfaceDhcp6, Ipv6InterfaceConfig } from '../devices/device';
import type { IpDevice } from '../devices/ip-device';
import { showDhcp6Binding, showDhcp6Interface, showDhcp6Pool, type Dhcp6Pool } from '../services/dhcp6';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, iface, int, requireL3, type Command, type Mode, type Session, wrong } from './common';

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
