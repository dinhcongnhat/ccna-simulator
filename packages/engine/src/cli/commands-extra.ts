import { classfulPrefix, intToIp, ipToInt, isValidIp, networkAddress, prefixToMask } from '../core/addressing';
import { clearCounters, peerUp, shortName, type Interface } from '../devices/device';
import { cageOf, opticsFor } from '../devices/ports';
import type { IosDevice } from '../devices/ios-device';
import type { IpDevice, Route } from '../devices/ip-device';
import { Router } from '../devices/router';
import type { L3Device } from '../devices/l3-device';
import type { Lsa } from '../core/frames';
import { Switch } from '../devices/switch';
import { showOspfInterfaceBrief, type OspfNeighbor, type OspfProcess } from '../routing/ospf';
import { showSpanningTreeOf } from '../switching/stp';
import { EXEC, INVALID, bundleMac, bundling, requireIos, requireIp, requireL3, requireRouter, requireSwitch, wrong, type Command, type Session } from './common';
import { runningConfig, showArp, showIpIntBrief, showIpRoute } from './show';
import { flashImage } from './commands-files';
import { showInterfaceDetail } from './commands-qos';


/** Everyday verification commands that read the engine's live state: counters, CEF, OSPF and STP detail, files. */

const now = (d: IosDevice | IpDevice) => d.network?.scheduler.now ?? 0;

function clockAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

const CODE_NAME: Record<string, string> = { C: 'connected', L: 'connected', S: 'static', O: 'ospf', R: 'rip', D: 'eigrp', B: 'bgp', I: 'isis' };

/** `show ip route 10.1.1.1`: the longest match for an address, and where it came from. */
/** The route to an address, or with `prefix` that network and no other. */
export function routeEntry(d: IpDevice, address: string, prefix?: number): string {
  const table = d.routingTable();
  const best = table.filter((r) => (prefix === undefined || (r.prefix === prefix && r.network === address)) && networkAddress(address, r.prefix) === r.network && (r.prefix > 0 || address === '0.0.0.0')).sort((a, b) => b.prefix - a.prefix)[0];
  if (!best) {
    const major = classfulPrefix(address);
    return `% ${table.some((r) => r.prefix > 0 && networkAddress(r.network, major) === networkAddress(address, major)) ? 'Subnet' : 'Network'} not in table`;
  }
  const paths = table.filter((r) => r.network === best.network && r.prefix === best.prefix && r.code === best.code);
  const t = now(d);
  const via = (r: Route) => {
    if (!r.nextHop) return [`  * directly connected, via ${r.iface?.name ?? 'Null0'}`, '      Route metric is 0, traffic share count is 1'];
    const from = r.learnedAt !== undefined ? `, from ${r.nextHop}, ${clockAge(t - r.learnedAt)} ago${r.iface ? `, via ${r.iface.name}` : ''}` : r.iface ? `, via ${r.iface.name}` : '';
    return [`  * ${r.nextHop}${from}`, `      Route metric is ${r.metric}, traffic share count is 1`];
  };
  return [
    `Routing entry for ${best.network}/${best.prefix}${best.prefix === 0 ? ', supernet' : ''}`,
    `  Known via "${CODE_NAME[best.code]}${best.process !== undefined ? ` ${best.process}` : ''}", distance ${best.ad}, metric ${best.metric}${best.code === 'O' ? `, type ${best.external ? `${best.nssa ? 'NSSA extern' : 'extern'} ${best.metricType ?? 2}` : best.interArea ? 'inter area' : 'intra area'}` : best.code === 'I' && best.level ? `, type ${best.interArea ? 'inter area' : `level-${best.level}`}` : ''}${best.code === 'C' || best.code === 'L' ? ' (connected, via interface)' : ''}${best.prefix === 0 ? ', candidate default path' : ''}`,
    '  Routing Descriptor Blocks:',
    ...paths.flatMap(via),
  ].join('\n');
}

function routeSummary(d: IpDevice): string {
  const table = d.routingTable();
  const kinds: [string, string[]][] = [['connected', ['C', 'L']], ['static', ['S']], ['rip', ['R']], ['eigrp', ['D']], ['ospf', ['O']], ['isis', ['I']], ['bgp', ['B']]];
  const rows = kinds.flatMap(([name, codes]) => {
    const rs = table.filter((r) => codes.includes(r.code));
    if (!rs.length && !['connected', 'static'].includes(name)) return [];
    const nets = rs.filter((r) => r.prefix <= classfulPrefix(r.network)).length;
    return [`${name.padEnd(16)}${String(nets).padEnd(12)}${rs.length - nets}`];
  });
  return ['IP routing table name is default (0x0)', 'IP routing table maximum-paths is 32', 'Route Source    Networks    Subnets', ...rows, `Total           ${String(table.filter((r) => r.prefix <= classfulPrefix(r.network)).length).padEnd(12)}${table.filter((r) => r.prefix > classfulPrefix(r.network)).length}`].join('\n');
}

/** `show ip cef`: what the router does with a packet, prefix by prefix, next hops resolved. */
export function showCef(d: IpDevice): string {
  const rows: [string, string, string][] = [];
  const table = d.routingTable();
  if (!table.some((r) => r.prefix === 0)) rows.push(['0.0.0.0/0', 'no route', '']);
  rows.push(['0.0.0.0/8', 'drop', ''], ['0.0.0.0/32', 'receive', '']);
  const seen = new Set<string>();
  for (const r of table) {
    const p = `${r.network}/${r.prefix}`;
    if (r.code === 'L') rows.push([p, 'receive', r.iface!.name]);
    else if (r.code === 'C') {
      rows.push([p, 'attached', r.iface!.name]);
      if (r.prefix < 31) rows.push([`${r.network}/32`, 'receive', r.iface!.name], [`${intToIp(ipToInt(r.network) + 2 ** (32 - r.prefix) - 1)}/32`, 'receive', r.iface!.name]);
    } else if (!seen.has(`${p}|${r.nextHop}`)) {
      seen.add(`${p}|${r.nextHop}`);
      const hop = r.nextHop ? d.lookup(r.nextHop) : undefined;
      rows.push([p, r.nextHop ?? 'attached', r.discard ? 'Null0' : ((r.iface ?? hop?.iface)?.name ?? 'unresolved')]);
    }
  }
  for (const [a, e] of d.arpTable) if (networkAddress(a, e.iface.ip?.prefix ?? 32) === networkAddress(e.iface.ip?.address ?? a, e.iface.ip?.prefix ?? 32)) rows.push([`${a}/32`, 'attached', e.iface.name]);
  rows.push(['224.0.0.0/4', 'drop', ''], ['224.0.0.0/24', 'receive', ''], ['240.0.0.0/4', 'drop', ''], ['255.255.255.255/32', 'receive', '']);
  rows.sort((a, b) => ipToInt(a[0].split('/')[0]!) - ipToInt(b[0].split('/')[0]!) || Number(a[0].split('/')[1]) - Number(b[0].split('/')[1]));
  return [`${'Prefix'.padEnd(21)}${'Next Hop'.padEnd(21)}Interface`, ...rows.map(([p, h, i]) => `${p.padEnd(21)}${h.padEnd(21)}${i}`.trimEnd())].join('\n');
}

export function showAdjacency(d: IpDevice): string {
  const rows = [...d.arpTable].map(([ip, e]) => `IP       ${e.iface.name.padEnd(26)}${ip}(${3 + d.routingTable().filter((r) => r.nextHop === ip).length})`);
  return ['Protocol Interface                 Address', ...rows].join('\n');
}

function showIpTraffic(d: IpDevice): string {
  const s = d.ipStats;
  return [
    'IP statistics:',
    `  Rcvd:  ${s.received} total, ${s.delivered} local destination`,
    '         0 format errors, 0 checksum errors, ' + `${s.ttlExpired} bad hop count`,
    '         0 unknown protocol, 0 not a gateway',
    '  Frags: 0 reassembled, 0 timeouts, 0 couldn\'t reassemble',
    `         0 fragmented, 0 fragments, ${s.cantFragment} couldn't fragment`,
    `  Sent:  ${s.sent} generated, ${s.forwarded} forwarded`,
    `  Drop:  ${s.arpFailed} encapsulation failed, 0 unresolved, 0 no adjacency`,
    `         ${s.noRoute} no route, 0 unicast RPF, 0 forced drop`,
    `         ${s.denied} administratively prohibited`,
    '',
    'ICMP statistics:',
    `  Rcvd: ${s.icmpIn.unreachable} unreachable, ${s.icmpIn['echo-request']} echo, ${s.icmpIn['echo-reply']} echo reply, ${s.icmpIn['time-exceeded']} time exceeded`,
    `  Sent: ${s.icmpOut.unreachable} unreachable, ${s.icmpOut['echo-request']} echo, ${s.icmpOut['echo-reply']} echo reply, ${s.icmpOut['time-exceeded']} time exceeded`,
    '',
    'ARP statistics:',
    `  Rcvd: ${s.arpIn.request} requests, ${s.arpIn.reply} replies, 0 reverse, 0 other`,
    `  Sent: ${s.arpOut.request} requests, ${s.arpOut.reply} replies (0 proxy), 0 reverse`,
  ].join('\n');
}

const physicalPorts = (d: IosDevice) => d.interfaces.filter((i) => i.kind === 'physical');

function countersTable(d: IosDevice): string {
  const row = (name: string, bytes: number, ucast: number, group: number) => `${name.padEnd(12)}${String(bytes).padStart(16)}${String(ucast).padStart(16)}${String(group).padStart(20)}`;
  const ports = physicalPorts(d);
  return [
    `${'Port'.padEnd(12)}${'InOctets'.padStart(16)}${'InUcastPkts'.padStart(16)}${'InMcast+BcastPkts'.padStart(20)}`,
    ...ports.map((i) => row(shortName(i.name), i.counters.inBytes, i.counters.in - i.counters.inGroup, i.counters.inGroup)),
    '',
    `${'Port'.padEnd(12)}${'OutOctets'.padStart(16)}${'OutUcastPkts'.padStart(16)}${'OutMcast+BcastPkts'.padStart(20)}`,
    ...ports.map((i) => row(shortName(i.name), i.counters.outBytes, i.counters.out - i.counters.outGroup, i.counters.outGroup)),
  ].join('\n');
}

function counterErrors(d: IosDevice): string {
  return [
    `${'Port'.padEnd(12)}${['Align-Err', 'FCS-Err', 'Xmit-Err', 'Rcv-Err', 'UnderSize', 'OutDiscards'].map((h) => h.padStart(12)).join('')}`,
    ...physicalPorts(d).map((i) => `${shortName(i.name).padEnd(12)}${[0, i.counters.lost, 0, i.counters.lost, 0, i.queueStats?.drops ?? 0].map((n) => String(n).padStart(12)).join('')}`),
  ].join('\n');
}

function capabilities(d: IosDevice, name?: string): string {
  const list = name ? [d.iface(name)] : physicalPorts(d);
  return list
    .map((i) => [
      i.name,
      `  Model:                 ${d.partNumber}`,
      `  Type:                  ${i.media === 'fiber' ? (i.transceiver?.type ?? 'Not Present') : '10/100/1000BaseTX'}`,
      `  Speed:                 ${i.media === 'fiber' ? [...new Set(opticsFor(cageOf(i)!).map((o) => o.module.mbps))].sort((a, b) => a - b).join(',') : '10,100,1000,auto'}`,
      '  Duplex:                half,full,auto',
      ...(d instanceof Switch ? ['  Trunk encap. type:     802.1Q', '  Trunk mode:            on,off,desirable,nonegotiate', '  Channel:               yes', '  Broadcast suppression: percentage(0-100)', '  Port Security:         yes', '  SPAN:                  source/destination'] : ['  Channel:               no']),
      '  CoS rewrite:           yes',
      '  UDLD:                  yes',
    ].join('\n'))
    .join('\n\n');
}

export function ospfNeighborDetail(r: L3Device, which: (n: OspfNeighbor, i: Interface) => boolean = () => true): string {
  return [r, ...r.vrfs.values()].flatMap((x) => [...x.ospf.values()])
    .flatMap((p) => p.neighbors().filter(({ oi, n }) => which(n, oi.iface)).map(({ oi, n }) => [
      ` Neighbor ${n.routerId}, interface address ${n.address}`,
      `    In the area ${oi.area} via interface ${oi.iface.name}`,
      `    Neighbor priority is ${n.priority}, State is ${n.state}, ${n.stateChanges} state changes`,
      `    DR is ${oi.dr} BDR is ${oi.bdr}`,
      `    Dead timer due in ${clockAge(p.deadIn(oi) * 1000)}`,
    ].join('\n')))
    .join('\n');
}

const LS_TYPES = {
  router: ['Router Link States', 'Router Links'],
  network: ['Net Link States', 'Network Links'],
  summary: ['Summary Net Link States', 'Summary Links(Network)'],
  'asbr-summary': ['Summary ASB Link States', 'Summary Links(AS Boundary Router)'],
  nssa: ['Type-7 AS External Link States', 'AS External Link'],
  external: ['Type-5 AS External Link States', 'AS External Link'],
} as const;

export function ospfDatabaseDetail(r: L3Device, type: keyof typeof LS_TYPES, which: (l: Lsa, p: OspfProcess) => boolean = () => true): string {
  const t = now(r);
  const out: string[] = [];
  const [title, name] = LS_TYPES[type];
  for (const [pid, p] of r.ospf) {
    out.push('', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${pid})`);
    for (const area of type === 'external' ? [undefined] : p.areas) {
      const list = [...p.lsdb.values()].filter((x) => x.lsType === type && x.area === area && which(x, p));
      if (!list.length && area !== undefined) continue;
      out.push('', `                ${title}${area === undefined ? '' : ` (Area ${area})`}`);
      for (const l of list) {
        out.push('', `  LS age: ${Math.floor((t - l.originatedAt) / 1000)}`, '  Options: (No TOS-capability, DC)', `  LS Type: ${name}`, `  Link State ID: ${l.id}`, `  Advertising Router: ${l.advRouter}`, `  LS Seq Number: ${l.seq.toString(16).toUpperCase()}`);
        if (l.lsType === 'router') {
          if (l.abr) out.push('  Area Border Router');
          if (l.asbr) out.push('  AS Boundary Router');
          out.push(`  Number of Links: ${l.links.length}`);
          for (const k of l.links) {
            if (k.type === 'stub') out.push('', '    Link connected to: a Stub Network', `     (Link ID) Network/subnet number: ${k.id}`, `     (Link Data) Network Mask: ${prefixToMask(k.prefix)}`);
            else if (k.type === 'transit') out.push('', '    Link connected to: a Transit Network', `     (Link ID) Designated Router address: ${k.id}`, `     (Link Data) Router Interface address: ${k.data}`);
            else out.push('', `    Link connected to: ${k.virtual ? 'a Virtual Link' : 'another Router (point-to-point)'}`, `     (Link ID) Neighboring Router ID: ${k.id}`, `     (Link Data) Router Interface address: ${k.data}`);
            out.push('      Number of MTID metrics: 0', `       TOS 0 Metrics: ${k.cost}`);
          }
        } else if (l.lsType === 'network') out.push(`  Network Mask: /${l.prefix}`, ...l.attached.map((a) => `        Attached Router: ${a}`));
        else if (l.lsType === 'summary' || l.lsType === 'asbr-summary') out.push(`  Network Mask: /${l.lsType === 'summary' ? l.prefix : 0}`, `        MTID: 0         Metric: ${l.metric}`);
        else if (l.lsType === 'external' || l.lsType === 'nssa') out.push(`  Network Mask: /${l.prefix}`, `        Metric Type: ${l.metricType === 1 ? '1 (Comparable directly to link state metric)' : '2 (Larger than any link state path)'}`, `        Metric: ${l.metric}`, '        Forward Address: 0.0.0.0');
      }
    }
  }
  return out.join('\n');
}

export function ospfBorderRouters(r: L3Device): string {
  const out: string[] = [];
  for (const [pid, p] of r.ospf) {
    out.push('', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${pid})`, '', '                Base Topology (MTID 0)', '', 'Internal Router Routing Table', 'Codes: i - Intra-area route, I - Inter-area route', '');
    for (const b of p.borderRouters()) {
      const roles = [b.abr && 'ABR', b.asbr && 'ASBR'].filter(Boolean).join('/');
      for (const h of b.hops) out.push(`${b.inter ? 'I' : 'i'} ${b.rid} [${b.cost}] via ${h.gw}, ${h.iface.name}, ${roles}, Area ${b.area}, SPF 1`);
    }
  }
  return out.join('\n');
}

function stpRoot(sw: Switch): string {
  const rows = [...sw.stp.vlans.values()].sort((a, b) => a.vlan - b.vlan).map((v) => `${sw.stp.label(v.vlan)}         ${`${v.root.priority} ${v.root.mac}`.padEnd(22)}${String(v.rootCost).padStart(8)}    2   20  15  ${v.rootPort ? shortName(v.rootPort.name) : ''}`);
  return ['                                        Root    Hello Max Fwd', 'Vlan                   Root ID          Cost    Time  Age Dly  Root Port', '---------------- -------------------- --------- ----- --- ---  ------------', ...rows].join('\n');
}

function stpBlocked(sw: Switch): string {
  let total = 0;
  const rows = [...sw.stp.vlans.values()].sort((a, b) => a.vlan - b.vlan).flatMap((v) => {
    const blocked = [...v.ports.keys()].filter((p) => !sw.stp.open(p, v.vlan));
    total += blocked.length;
    return blocked.length ? [`${sw.stp.label(v.vlan)}             ${blocked.map((p) => shortName(p.name)).join(', ')}`] : [];
  });
  return ['Name                 Blocked Interfaces List', '-------------------- ------------------------------------', ...rows, '', `Number of blocked ports (segments) in the system : ${total}`].join('\n');
}

const ROLE_NAME = { root: 'root', designated: 'designated', alternate: 'alternate', backup: 'backup' } as const;

function stpDetail(sw: Switch, only?: Interface): string {
  const out: string[] = [];
  for (const v of [...sw.stp.vlans.values()].sort((a, b) => a.vlan - b.vlan)) {
    const me = sw.stp.bridgeId(v.vlan);
    if (!only) {
      out.push(` ${sw.stp.label(v.vlan)} is executing the ${sw.stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'} compatible Spanning Tree protocol`, `  Bridge Identifier has priority ${me.priority}, address ${me.mac}`, '  Configured hello time 2, max age 20, forward delay 15');
      out.push(sw.stp.isRoot(v.vlan) ? '  We are the root of the spanning tree' : `  Current root has priority ${v.root.priority}, address ${v.root.mac}\n  Root port is ${sw.stp.portId(v.rootPort!, v.vlan).number} (${v.rootPort!.name}), cost of root path is ${v.rootCost}`, '');
    }
    for (const [p, i] of v.ports) {
      if (only && p !== only) continue;
      out.push(` Port ${i.portId.number} (${p.name}) of ${sw.stp.label(v.vlan)} is ${ROLE_NAME[i.role]} ${sw.stp.open(p, v.vlan) ? 'forwarding' : 'blocking'}`, `   Port path cost ${i.cost}, Port priority ${i.portId.priority}, Port Identifier ${i.portId.priority}.${i.portId.number}.`, `   Designated root has priority ${v.root.priority}, address ${v.root.mac}`, `   The port is ${i.edge ? '' : 'not '}in the portfast mode`, `   Link type is point-to-point by default`, '');
    }
  }
  return out.join('\n') || 'No spanning tree instance exists.';
}

function stpInterface(sw: Switch, i: Interface): string {
  const rows = [...sw.stp.vlans.values()].sort((a, b) => a.vlan - b.vlan).flatMap((v) => {
    const line = showSpanningTreeOf(sw.stp, v.vlan).split('\n').find((l) => l.startsWith(`${shortName(i.name)} `));
    return line ? [`${sw.stp.label(v.vlan)}            ${line.slice(20)}`] : [];
  });
  return rows.length ? ['Vlan                Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------', ...rows].join('\n') : `no spanning tree info available for ${i.name}`;
}

function etherchannelDetail(sw: Switch | Router): string {
  const flags = { P: 'Bndl', s: 'Suspend', D: 'Down', I: 'Indep' } as Record<string, string>;
  return sw.channels().map((c) => [
    `Group: ${c.id}`,
    '----------',
    `Group state = ${!c.po.isUp ? 'Down' : c.po.routed || sw.kind === 'router' ? 'L3' : 'L2'}`,
    `Ports: ${c.members.length}   Maxports = 8`,
    `Port-channels: 1 Max Port-channels = 1`,
    `Protocol:   ${c.protocol === 'on' ? '-' : c.protocol.toUpperCase()}`,
    '                Ports in the group:',
    ...c.members.flatMap(({ port, flag }) => ['                -------------------', `Port: ${shortName(port.name)}`, '------------', '', `Port state    = ${port.isUp ? 'Up' : 'Down'} ${flags[flag] ?? flag}`, `Channel group = ${c.id}           Mode = ${port.channelGroup!.mode}`, `Port-channel  = Po${c.id}`, '']),
  ].join('\n')).join('\n') || 'No EtherChannel is configured.';
}

function portChannelInfo(sw: Switch | Router): string {
  return ['                Channel-group listing:', '                ----------------------', '', ...sw.channels().flatMap((c) => [`Group: ${c.id}`, '----------', '                Port-channels in the group:', '                ---------------------------', '', `Port-channel: Po${c.id}${c.protocol === 'on' ? '' : `    (Primary Aggregator)`}`, '------------', '', `Port state          = Port-channel Ag-${c.po.isUp ? 'Inuse' : 'Not-Inuse'}`, `Protocol            =   ${c.protocol === 'on' ? '-' : c.protocol.toUpperCase()}`, '', 'Ports in the Port-channel:', '', 'Index   Load   Port     EC state        No of bits', '------+------+------+------------------+-----------', ...c.members.map(({ port }, k) => `  ${k}     00     ${shortName(port.name).padEnd(9)}${port.channelGroup!.mode.padEnd(19)}0`), ''])].join('\n');
}

function channelNeighbors(sw: Switch | Router, kind: 'lacp' | 'pagp'): string {
  const out = [`Flags:  ${kind === 'lacp' ? 'S - Device is requesting Slow LACPDUs   F - Device is requesting Fast LACPDUs\n        A - Device is in Active mode         P - Device is in Passive mode' : 'S - Device is sending Slow hello.  C - Device is in Consistent state.'}`, ''];
  for (const c of sw.channels().filter((x) => x.protocol === kind)) {
    out.push(`Channel group ${c.id} neighbors`, '', "Port      Flags   Partner's system ID    Partner's port", '--------- ------- ---------------------- ---------------');
    for (const { port, flag } of c.members) {
      const far = port.link && (port.link.a === port ? port.link.b : port.link.a);
      if (flag !== 'P' || !far?.channelGroup) continue;
      out.push(`${shortName(port.name).padEnd(10)}${(far.channelGroup.mode === 'passive' ? 'SP' : 'SA').padEnd(8)}${bundleMac(far.device).padEnd(23)}${shortName(far.name)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

function dhcpServerStats(r: L3Device): string {
  const s = r.dhcpServer;
  return ['Memory usage         0', `Address pools        ${s.pools.size}`, 'Database agents      0', `Automatic bindings   ${s.bindings.size}`, 'Manual bindings      0', 'Expired bindings     0', 'Malformed messages   0', '', 'Message              Received', ...['DISCOVER', 'REQUEST', 'DECLINE', 'RELEASE', 'INFORM'].map((m) => `${`DHCP${m}`.padEnd(21)}${s.received.get(m.toLowerCase()) ?? 0}`), '', 'Message              Sent', ...['OFFER', 'ACK', 'NAK'].map((m) => `${`DHCP${m}`.padEnd(21)}${s.sent.get(m.toLowerCase()) ?? 0}`)].join('\n');
}

function showBoot(d: IosDevice): string {
  return [`BOOT variable = ${d.bootSystem.map((f) => `flash:${f},1`).join(';')}`, 'CONFIG_FILE variable =', 'BOOTLDR variable does not exist', `Configuration register is 0x${d.configRegister.toString(16).toUpperCase()}${d.nextConfigRegister === d.configRegister ? '' : ` (will be 0x${d.nextConfigRegister.toString(16).toUpperCase()} at next reload)`}`].join('\n');
}

function fileSystems(d: IosDevice): string {
  const img = flashImage(d);
  const used = [...d.flash.values()].reduce((n, f) => n + f.length, img.size);
  const size = img.total;
  const nv = d.startupConfig?.length ?? 0;
  const row = (mark: string, total: string, free: string, type: string, flags: string, prefix: string) => `${mark}${total.padStart(11)}${free.padStart(13)}  ${type.padStart(8)}  ${flags.padStart(5)}   ${prefix}`;
  return ['File Systems:', '', '       Size(b)      Free(b)      Type  Flags  Prefixes', row('*', String(size), String(size - used), 'disk', 'rw', 'flash:'), row(' ', '262144', String(262_144 - nv), 'nvram', 'rw', 'nvram:'), row(' ', '-', '-', 'network', 'rw', 'tftp:'), row(' ', '-', '-', 'network', 'rw', 'ftp:'), row(' ', '-', '-', 'network', 'rw', 'scp:')].join('\n');
}

/** Everything support asks for, one command after another. */
function techSupport(s: Session): string {
  const d = requireIos(s);
  const part = (title: string, body: string) => `------------------ ${title} ------------------\n\n${body}\n`;
  const parts = [part('show clock', d.ntp.showClock()), part('show running-config', runningConfig(d)), part('show ip interface brief', showIpIntBrief(d)), part('show interfaces', physicalPorts(d).map(showInterfaceDetail).join('\n')), part('show ip arp', showArp(d)), part('show ip route', showIpRoute(d)), part('show logging', d.syslog.show())];
  if (d instanceof Switch) parts.push(part('show spanning-tree', stpDetail(d)));
  return parts.join('\n');
}

function interfaceArg(s: Session, name: string): Interface {
  return requireIos(s).iface(name);
}

export const EXTRA_COMMANDS: Command[] = [
  // Interfaces
  { syntax: 'show interfaces counters', modes: EXEC, help: 'Octets and packets per port', run: (s) => countersTable(requireIos(s)) },
  { syntax: 'show interfaces counters errors', modes: EXEC, help: 'Error counters per port', run: (s) => counterErrors(requireIos(s)) },
  { syntax: 'show interfaces capabilities', modes: EXEC, help: 'What each port supports', run: (s) => capabilities(requireIos(s)) },
  { syntax: 'show interfaces <name> capabilities', modes: EXEC, help: 'What the port supports', run: (s, [n]) => capabilities(requireIos(s), n) },
  { syntax: 'show interfaces <name> counters', modes: EXEC, help: 'Octets and packets of one port', run: (s, [n]) => {
    const i = interfaceArg(s, n!);
    return countersTable(requireIos(s)).split('\n').filter((l) => !l || l.startsWith('Port') || l.startsWith(`${shortName(i.name)} `)).join('\n');
  } },
  { syntax: 'show ip interface', modes: EXEC, help: 'IP settings of every interface', run: (s) => requireIos(s).interfaces.map((i) => showIpInterfaceFull(i)).join('\n') },
  { syntax: 'clear counters <name...>', modes: ['privileged'], help: 'Reset one interface', run: (s, [n]) => {
    const i = interfaceArg(s, n!);
    s.io.ask(`Clear "show interface" counters on this interface [confirm]`, (a) => {
      if (a !== '' && !'yes'.startsWith(a.toLowerCase())) return '';
      clearCounters(i);
      s.device.log.push(`%CLEAR-5-COUNTERS: Clear counter on interface ${i.name} by ${s.remote ? 'vty0' : 'console'}`);
      return '';
    });
  } },

  // IP
  { syntax: 'show ip route summary', modes: EXEC, help: 'Summary of all routes', run: (s) => routeSummary(requireIp(s)) },
  { syntax: 'show ip cef', modes: EXEC, help: 'Cisco Express Forwarding table', run: (s) => showCef(requireIp(s)) },
  { syntax: 'show adjacency', modes: EXEC, help: 'Resolved next hops', run: (s) => showAdjacency(requireIp(s)) },
  { syntax: 'show ip traffic', modes: EXEC, help: 'IP protocol statistics', run: (s) => showIpTraffic(requireIp(s)) },
  { syntax: 'arp <ip> <mac> arpa', modes: ['config'], help: 'An address that never has to be asked for', run: (s, [a, m]) => {
    if (!isValidIp(a!)) throw wrong(a!);
    const hex = m!.toLowerCase().replace(/[.:-]/g, '');
    if (!/^[\da-f]{12}$/.test(hex)) throw wrong(m!);
    const d = requireL3(s);
    d.extras.staticArps.set(a!, `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8)}`);
    d.syncStaticArps();
  } },
  ...['no arp <ip>', 'no arp <ip> <mac> arpa'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Ask for it again', run: (s, [a]) => {
    const d = requireL3(s);
    d.extras.staticArps.delete(a!);
    d.syncStaticArps();
  } })),
  { syntax: 'clear arp-cache', modes: ['privileged'], help: 'Clear the entire ARP cache', run: (s) => void requireIp(s).arpTable.clear() },
  { syntax: 'clear arp-cache <ip>', modes: ['privileged'], help: 'Clear one ARP entry', run: (s, [ip]) => {
    if (!isValidIp(ip!)) throw new Error(INVALID);
    requireIp(s).arpTable.delete(ip!);
  } },
  { syntax: 'clear ip route *', modes: ['privileged'], help: 'Delete all routes and learn them again', run: (s) => {
    const r = requireL3(s);
    for (const p of r.ospf.values()) p.reset();
    for (const p of r.eigrp.values()) p.reset();
    r.rip?.reset();
    for (const p of r.isis.values()) p.reset();
  } },

  // OSPF
  { syntax: 'show ip ospf neighbor detail', modes: EXEC, help: 'Detail of all neighbors', run: (s) => ospfNeighborDetail(requireL3(s)) },
  { syntax: 'show ip ospf interface brief', modes: EXEC, help: 'Summary of OSPF interfaces', run: (s) => showOspfInterfaceBrief([requireL3(s), ...requireL3(s).vrfs.values()].flatMap((x) => [...x.ospf.values()])) },
  { syntax: 'show ip ospf database router', modes: EXEC, help: 'Router link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'router') },
  { syntax: 'show ip ospf database network', modes: EXEC, help: 'Network link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'network') },
  { syntax: 'show ip ospf database summary', modes: EXEC, help: 'Network summary link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'summary') },
  { syntax: 'show ip ospf database asbr-summary', modes: EXEC, help: 'ASBR summary link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'asbr-summary') },
  { syntax: 'show ip ospf database nssa-external', modes: EXEC, help: 'NSSA external link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'nssa') },
  { syntax: 'show ip ospf database external', modes: EXEC, help: 'External link states', run: (s) => ospfDatabaseDetail(requireL3(s), 'external') },

  // Switching
  { syntax: 'show spanning-tree root', modes: EXEC, help: 'Root bridge of each VLAN', run: (s) => stpRoot(requireSwitch(s)) },
  { syntax: 'show spanning-tree blockedports', modes: EXEC, help: 'Blocked ports of each VLAN', run: (s) => stpBlocked(requireSwitch(s)) },
  { syntax: 'show spanning-tree detail', modes: EXEC, help: 'Detailed information', run: (s) => stpDetail(requireSwitch(s)) },
  { syntax: 'show spanning-tree interface <name>', modes: EXEC, help: 'Spanning tree on one port', run: (s, [n]) => stpInterface(requireSwitch(s), interfaceArg(s, n!)) },
  { syntax: 'show spanning-tree interface <name> detail', modes: EXEC, help: 'Detailed information', run: (s, [n]) => stpDetail(requireSwitch(s), interfaceArg(s, n!)) },
  { syntax: 'show etherchannel detail', modes: EXEC, help: 'Detail of every channel group', run: (s) => etherchannelDetail(bundling(s)) },
  { syntax: 'show etherchannel port-channel', modes: EXEC, help: 'Port-channel information', run: (s) => portChannelInfo(bundling(s)) },
  { syntax: 'show lacp neighbor', modes: EXEC, help: 'Partners heard over LACP', run: (s) => channelNeighbors(bundling(s), 'lacp') },
  { syntax: 'show pagp neighbor', modes: EXEC, help: 'Partners heard over PAgP', run: (s) => channelNeighbors(requireSwitch(s), 'pagp') },
  { syntax: 'clear mac address-table dynamic', modes: ['privileged'], help: 'Clear learned addresses', run: (s) => void (requireSwitch(s).macTable.length = 0) },

  // Services and system
  { syntax: 'show ip dhcp conflict', modes: EXEC, help: 'Address conflicts found by the server', run: (s) => {
    requireL3(s);
    return 'IP address        Detection method   Detection time          VRF';
  } },
  { syntax: 'show ip dhcp server statistics', modes: EXEC, help: 'Messages and bindings', run: (s) => dhcpServerStats(requireL3(s)) },
  { syntax: 'show boot', modes: EXEC, help: 'Boot attributes', run: (s) => showBoot(requireIos(s)) },
  { syntax: 'show bootvar', modes: EXEC, help: 'Boot attributes', run: (s) => showBoot(requireIos(s)) },
  { syntax: 'show file systems', modes: EXEC, help: 'List filesystems', run: (s) => fileSystems(requireIos(s)) },
  { syntax: 'show tech-support', modes: ['privileged'], help: 'Everything support asks for', run: techSupport },
];

/** `show ip interface` with the fields IOS prints, from the interface's real settings. */
export function showIpInterfaceFull(i: Interface): string {
  const status = !i.adminUp ? 'administratively down' : (i.kind === 'physical' ? peerUp(i) && !i.errDisabled : i.isUp) ? 'up' : 'down';
  const out = [`${i.name} is ${status}, line protocol is ${i.isUp ? 'up' : 'down'}`];
  if (!i.ip) return [...out, '  Internet protocol processing disabled'].join('\n');
  const router = i.device instanceof Router ? i.device : undefined;
  out.push(
    `  Internet address is ${i.ip.address}/${i.ip.prefix}`,
    '  Broadcast address is 255.255.255.255',
    `  Address determined by ${i.dhcpClient ? 'DHCP' : 'non-volatile memory'}`,
    `  MTU is ${i.mtu ?? 1500} bytes`,
    i.helpers?.length ? `  Helper ${i.helpers.length > 1 ? 'addresses are' : 'address is'} ${i.helpers.join('\n                       ')}` : '  Helper address is not set',
    '  Directed broadcast forwarding is disabled',
    `  Outgoing Common access list is not set`,
    `  Outgoing access list is ${i.accessGroup?.out ?? 'not set'}`,
    `  Inbound Common access list is not set`,
    `  Inbound  access list is ${i.accessGroup?.in ?? 'not set'}`,
    `  Proxy ARP is ${(i.device as IpDevice).proxyArp ? 'enabled' : 'disabled'}`,
    '  Local Proxy ARP is disabled',
    '  Security level is default',
    '  Split horizon is enabled',
    `  ICMP redirects are always sent`,
    `  ICMP unreachables are ${i.unreachables === false ? 'never' : 'always'} sent`,
    '  ICMP mask replies are never sent',
    '  IP fast switching is enabled',
    '  IP CEF switching is enabled',
    `  IP multicast fast switching is enabled`,
    '  Router Discovery is disabled',
    '  IP output packet accounting is disabled',
    '  TCP/IP header compression is disabled',
    `  Network address translation is ${i.nat ? `enabled, interface in domain ${i.nat}` : 'disabled'}`,
    '  BGP Policy Mapping is disabled',
    `  Input features: ${[i.accessGroup?.in && 'Access List', i.nat && 'NAT', router && i.servicePolicy?.input && 'QoS'].filter(Boolean).join(', ') || 'MCI Check'}`,
  );
  return out.join('\n');
}

