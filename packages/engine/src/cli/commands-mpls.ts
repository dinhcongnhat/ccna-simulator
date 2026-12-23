import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import type { Vrf } from '../devices/vrf';
import { byPrefix } from '../routing/policy';
import { EXEC, IF_MODES, iface, requireL3, type Command, type Session, NoSuchCommand } from './common';
import { vrfNamed } from './commands-vrf';

/** MPLS and LDP, and the VPNv4 side of BGP. */

function lsr(s: Session): L3Device {
  const d = requireL3(s);
  if (!(d instanceof Router)) throw new NoSuchCommand();
  return d;
}

const vpnRows = (d: L3Device, only?: string) => [...rowsOf(d, false, only), ...rowsOf(d, true, only)];

const rowsOf = (d: L3Device, v6: boolean, only?: string) =>
  ([...d.vrfs.values()] as Vrf[]).filter((v) => (only === undefined ? true : v.vrfName === only) && v.rd !== undefined && v.exportTargets.size > 0).flatMap((v) => {
    const table = v6 ? v.ipv6.routingTable() : v.routingTable();
    return v.exported(v6).sort(byPrefix).map((p) => {
      const r = table.find((x) => x.network === p.network && x.prefix === p.prefix && x.code !== 'L');
      return { label: d.mpls.labelFor(`vrf ${v.vrfName} ${p.network}/${p.prefix}`), name: `${p.network}/${p.prefix}`, iface: r?.iface ?? (r?.nextHop ? (v6 ? v.ipv6 : v).lookup(r.nextHop)?.iface : undefined), nextHop: r?.nextHop };
    });
  });

export const MPLS_COMMANDS: Command[] = [
  { syntax: 'mpls ip', modes: ['config'], help: 'Label switching on this router (the default)', run: (s) => void (lsr(s).mpls.enabled = true) },
  { syntax: 'no mpls ip', modes: ['config'], help: 'No label switching at all', run: (s) => void (lsr(s).mpls.enabled = false) },
  { syntax: 'mpls label protocol ldp', modes: ['config', ...IF_MODES], help: 'Label Distribution Protocol (the only one here, and the default)', run: (s) => void lsr(s) },
  ...['mpls ldp router-id <interface>', 'mpls ldp router-id <interface> force'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'The address LDP goes by: usually Loopback0', run: (s, [n]) => {
    const d = lsr(s);
    d.mpls.routerIdFrom = d.iface(n!).name;
  } })),
  ...['no mpls ldp router-id', 'no mpls ldp router-id <interface>', 'no mpls ldp router-id <interface> force'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Highest loopback address', run: (s) => void (lsr(s).mpls.routerIdFrom = undefined) })),
  { syntax: 'mpls ip', modes: IF_MODES, help: 'LDP and labelled packets on this interface', run: (s) => {
    lsr(s);
    if (iface(s).kind !== 'physical' && iface(s).kind !== 'subinterface') throw new Error('MPLS runs on Ethernet ports and their subinterfaces');
    iface(s).mpls = true;
  } },
  { syntax: 'no mpls ip', modes: IF_MODES, help: 'No MPLS on this interface', run: (s) => {
    lsr(s);
    iface(s).mpls = undefined;
  } },
  { syntax: 'show mpls interfaces', modes: EXEC, help: 'Interfaces with MPLS', run: (s) => lsr(s).mpls.showInterfaces() },
  { syntax: 'show mpls ldp neighbor', modes: EXEC, help: 'LDP sessions', run: (s) => lsr(s).mpls.showNeighbors() },
  { syntax: 'show mpls ldp discovery', modes: EXEC, help: 'LDP hellos by interface', run: (s) => lsr(s).mpls.showDiscovery() },
  { syntax: 'show mpls ldp bindings', modes: EXEC, help: 'Labels: ours, and those of each neighbor', run: (s) => lsr(s).mpls.showBindings() },
  { syntax: 'show mpls forwarding-table', modes: EXEC, help: 'What happens to each incoming label', run: (s) => [lsr(s).mpls.showForwarding(), ...lsr(s).mpls.showForwarding(vpnRows(lsr(s))).split('\n').slice(vpnRows(lsr(s)).length ? 2 : 99)].join('\n') },
  { syntax: 'show mpls forwarding-table vrf <vrf>', modes: EXEC, help: 'Labels of the routes of a VRF', run: (s, [name]) => lsr(s).mpls.showForwarding(vpnRows(lsr(s), vrfNamed(s, name).vrfName)) },

  // ---- VPNv4
  { syntax: 'show ip bgp vpnv4 all', modes: EXEC, help: 'VPN routes, by route distinguisher', run: (s) => all(lsr(s)) },
  { syntax: 'show ip bgp vpnv4 all summary', modes: EXEC, help: 'Summary of VPNv4 neighbors', run: (s) => lsr(s).bgp?.family('vpnv4')?.showSummary() ?? '% BGP not active' },
  { syntax: 'show ip bgp vpnv4 all labels', modes: EXEC, help: 'Labels of the VPN routes', run: (s) => labels(lsr(s)) },

  // ---- VPNv6
  { syntax: 'show bgp vpnv6 unicast all', modes: EXEC, help: 'IPv6 VPN routes, by route distinguisher', run: (s) => all(lsr(s), 'vpnv6') },
  { syntax: 'show bgp vpnv6 unicast all summary', modes: EXEC, help: 'Summary of VPNv6 neighbors', run: (s) => lsr(s).bgp?.family('vpnv6')?.showSummary() ?? '% BGP not active' },
  { syntax: 'show bgp vpnv6 unicast all labels', modes: EXEC, help: 'Labels of the IPv6 VPN routes', run: (s) => labels(lsr(s), 'vpnv6') },
  { syntax: 'show bgp vpnv6 unicast vrf <vrf>', modes: EXEC, help: 'IPv6 BGP table of one VRF', run: (s, [name]) => vrfNamed(s, name).bgp?.family('ipv6')?.showTable() ?? '% BGP not active' },
  { syntax: 'show bgp vpnv6 unicast vrf <vrf> summary', modes: EXEC, help: 'IPv6 BGP neighbors of one VRF', run: (s, [name]) => vrfNamed(s, name).bgp?.family('ipv6')?.showSummary() ?? '% BGP not active' },
];

type VpnFamily = 'vpnv4' | 'vpnv6';

function groups(d: L3Device, family: VpnFamily) {
  const t = d.bgp?.family(family);
  const by = new Map<string, NonNullable<ReturnType<NonNullable<typeof t>['best']>>[][]>();
  for (const paths of t?.table.values() ?? []) by.set(paths[0]!.rd!, [...(by.get(paths[0]!.rd!) ?? []), paths]);
  const vrf = (rd: string) => ([...d.vrfs.values()] as Vrf[]).find((v) => v.rd === rd)?.vrfName;
  return { t, by, title: (rd: string) => `Route Distinguisher: ${rd}${vrf(rd) ? ` (default for vrf ${vrf(rd)})` : ''}` };
}

function all(d: L3Device, family: VpnFamily = 'vpnv4'): string {
  const { t, by, title } = groups(d, family);
  if (!t) return '% BGP not active';
  const text = t.showTable().split('\n');
  const head = text.findIndex((l) => l.startsWith('     Network'));
  const rowsOf = (rd: string) => t.rowsFor(by.get(rd)!);
  return [...text.slice(0, head + 1), ...[...by.keys()].sort().flatMap((rd) => [title(rd), ...rowsOf(rd)])].join('\n');
}

function labels(d: L3Device, family: VpnFamily = 'vpnv4'): string {
  const { by, title } = groups(d, family);
  return ['   Network          Next Hop      In label/Out label', ...[...by.keys()].sort().flatMap((rd) => [title(rd), ...by.get(rd)!.map(([p]) => `   ${`${p!.network}/${p!.prefix}`.padEnd(17)}${p!.nextHop.padEnd(16)}${p!.from ? `nolabel/${p!.label}` : `${p!.label}/nolabel`}`)])].join('\n');
}

export function mplsConfig(d: L3Device): string[] {
  const out = [...(d.mpls.enabled ? [] : ['no mpls ip']), ...(d.mpls.routerIdFrom ? [`mpls ldp router-id ${d.mpls.routerIdFrom}`] : [])];
  return out.length ? [...out, '!'] : [];
}
