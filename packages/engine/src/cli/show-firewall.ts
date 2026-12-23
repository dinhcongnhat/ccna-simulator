import type { ClassActions, Police } from '../security/service-policy';
import { firewallAaaConfig } from './commands-firewall-admin';
import { firewallTlsConfig } from './commands-firewall-tls';
import { firewallAccessConfig } from './commands-firewall-access';
import { interfaceStatus, runningConfig, showIpRoute } from './show';
import { prefixToMask } from '../core/addressing';
import { isV6 } from '../ipv6/convert';
import { shortName } from '../devices/device';
import type { Firewall } from '../devices/firewall';
import { DEFAULT_TIMEOUTS, DROP_TEXT, type FwConn, type Timeouts, type Verdict } from '../security/engine';
import { formatNat, PAT_IDLE_MS, XLATE_IDLE_MS, type FwNatRule } from '../security/nat';
import { ruleText } from '../security/web-filter';
import { aceLine, formatAce, blockText, formatNetworkValue } from '../security/policy';

/** What a firewall prints: its part of the running-config and its `show` commands. */

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const TIMEOUT_WORDS: Record<keyof Timeouts, string> = { conn: 'conn', halfClosed: 'half-closed', embryonic: 'embryonic', udp: 'udp', icmp: 'icmp' };

/** The interface lines that only firewalls have. */
export function firewallInterfaceConfig(i: Firewall['interfaces'][number]): string[] {
  return [...(i.channelGroup ? [` channel-group ${i.channelGroup.id} mode ${i.channelGroup.mode}`] : []), ...(i.nameif ? [` nameif ${i.nameif}`, ` security-level ${i.securityLevel ?? 0}`] : []), ...(i.managementOnly ? [' management-only'] : []), ...(i.pppoe?.vpdn ? [` pppoe client vpdn group ${i.pppoe.vpdn}`] : [])];
}

/** Everything about policies, translations, tunnels and failover, in an order that can be typed back in. */
export function firewallConfig(d: Firewall): string[] {
  const out: string[] = [];
  const section = (lines: string[]) => {
    if (lines.length) out.push(...lines, '!');
  };
  const e = d.engine;
  const same: string[] = [];
  if (e.sameSecurity.inter) same.push('same-security-traffic permit inter-interface');
  if (e.sameSecurity.intra) same.push('same-security-traffic permit intra-interface');
  section(same);
  // Objects without a translation first: a translation may name them.
  const objects = [...e.policy.networks.values()].sort((a, b) => Number(e.nat.byObject.has(a.name)) - Number(e.nat.byObject.has(b.name)));
  section(objects.flatMap((o) => {
    const value = formatNetworkValue(o);
    const nat = e.nat.byObject.get(o.name);
    return [`object network ${o.name}`, ...(value ? [` ${value}`] : []), ...(o.description ? [` description ${o.description}`] : []), ...(nat ? [` ${formatNat(nat)}`] : [])];
  }));
  section(e.policy.config());
  section(e.policy.aclConfig());
  section(d.interfaces.filter((i) => i.nameif && i.ipMtu !== undefined).map((i) => `mtu ${i.nameif} ${i.ipMtu}`));
  section([
    ...(e.nat.xlateIdle !== XLATE_IDLE_MS ? [`timeout xlate ${clock(e.nat.xlateIdle)}`] : []),
    ...(e.nat.patIdle !== PAT_IDLE_MS ? [`timeout pat-xlate ${clock(e.nat.patIdle)}`] : []),
  ]);
  section([...e.rpf].map((n) => `ip verify reverse-path interface ${n}`));
  section(e.nat.manual.map(formatNat));
  section([
    ...[...e.groups.in].map(([n, a]) => `access-group ${a} in interface ${n}`),
    ...[...e.groups.out].map(([n, a]) => `access-group ${a} out interface ${n}`),
    ...(e.groups.global ? [`access-group ${e.groups.global} global`] : []),
    ...[...e.groups.control].map(([n, a]) => `access-group ${a} in interface ${n} control-plane`),
  ]);
  section((Object.keys(DEFAULT_TIMEOUTS) as (keyof Timeouts)[]).filter((k) => e.timeouts[k] !== DEFAULT_TIMEOUTS[k]).map((k) => `timeout ${TIMEOUT_WORDS[k]} ${clock(e.timeouts[k])}`));
  section([
    ...d.management.map((r) => `${r.service} ${isV6(r.network) ? `${r.network}/${r.prefix}` : `${r.network} ${prefixToMask(r.prefix)}`} ${r.nameif}`),
    ...d.icmpRules.map((r) => isV6(r.network) ? `ipv6 icmp ${r.action} ${r.prefix === 0 ? 'any' : r.prefix === 128 ? `host ${r.network}` : `${r.network}/${r.prefix}`} ${r.nameif}` : `icmp ${r.action} ${r.prefix === 0 ? 'any' : r.prefix === 32 ? `host ${r.network}` : `${r.network} ${prefixToMask(r.prefix)}`} ${r.nameif}`),
  ]);
  section(firewallAaaConfig(d));
  for (const lines of d.admin.config()) section(lines);
  section([...e.filters.values()].flatMap((f) => f.config()));
  for (const lines of firewallTlsConfig(d)) section(lines);
  const { conns, embryonic, perClient } = e.limits;
  const limits = [...(conns !== undefined ? [`conn-max ${conns}`] : []), ...(embryonic !== undefined ? [`embryonic-conn-max ${embryonic}`] : []), ...(perClient !== undefined ? [`per-client-max ${perClient}`] : [])];
  const mpf = e.mpf.config(clock);
  section(mpf.before);
  section(mpf.maps);
  section([
    'policy-map global_policy',
    ...(e.mpf.maps.get('global_policy')?.description ? [` description ${e.mpf.maps.get('global_policy')!.description}`] : []),
    ' class inspection_default',
    ...[...e.inspect].sort().map((p) => `  inspect ${p}`),
    ...(e.activeFilter ? [`  inspect http ${e.activeFilter}`] : []),
    ...(e.activeSsl ? [`  inspect tls ${e.activeSsl}`] : []),
    ...(e.ips.mode ? [`  ips ${e.ips.mode} fail-open`] : []),
    ...(e.sandbox.mode ? [`  inspect file ${e.sandbox.mode}`] : []),
    ...limits.map((l) => `  set connection ${l}`),
    ...(e.decrementTtl ? ['  set connection decrement-ttl'] : []),
    ...e.mpf.classConfig(e.mpf.maps.get('global_policy'), clock),
    'service-policy global_policy global',
    ...mpf.bind,
  ]);
  section(d.vpn.config());
  for (const lines of firewallAccessConfig(d)) section(lines);
  section(d.vpn.policyConfig());
  section(d.failover.config());
  return out;
}

// ---------------------------------------------------------------- connections and translations

const FLAGS = (c: FwConn): string => (c.protocol !== 'tcp' ? '-' : c.state === 'embryonic' ? 'saA' : `U${c.bytes ? 'IO' : ''}${c.fin.opener ? 'f' : ''}${c.fin.responder ? 'F' : ''}${c.outVpn || c.inVpn ? 'V' : ''}${c.tls ? 'D' : ''}`);

export function connections(d: Firewall): FwConn[] {
  if (!d.failover.passive) d.engine.expire();
  return [...d.engine.conns.values()].sort((a, b) => a.id - b.id);
}

export function showConn(d: Firewall, address?: string): string {
  const all = connections(d);
  const now = d.network?.scheduler.now ?? 0;
  const rows = all.filter((c) => !address || [c.src, c.dst, c.mappedSrc, c.mappedDst].includes(address));
  return [
    `${all.length} in use, ${d.engine.peak} most used`,
    ...rows.map((c) => `${c.protocol.toUpperCase()} ${c.outIf.nameif}  ${c.dst}:${c.dstPort} ${c.inIf.nameif}  ${c.src}:${c.srcPort}, idle ${clock(now - c.last)}, bytes ${c.bytes}, flags ${FLAGS(c)}`),
  ].join('\n');
}

export function showXlate(d: Firewall): string {
  connections(d);
  const now = d.network?.scheduler.now ?? 0;
  const e = d.engine;
  const rows: string[] = [];
  for (const r of e.nat.rules()) {
    if (r.kind !== 'static') continue;
    const real = e.policy.blocks(r.source).map(blockText).join(', ');
    const mapped = r.to.k === 'egress' ? (r.to.six ? d.interfaceNamed(r.mapped)?.ipv6?.addresses[0]?.address : d.interfaceNamed(r.mapped)?.ip?.address) ?? 'unassigned' : e.policy.blocks(r.to).map(blockText).join(', ');
    const port = (n: number | undefined) => (r.service ? ` ${n}-${n}` : '');
    rows.push(`NAT from ${r.real}:${real}${port(r.service?.real)} to ${r.mapped}:${mapped}${port(r.service?.mapped)}`, `    flags s${r.object ? '' : 'T'}${real === mapped ? 'I' : ''}${r.service ? 'r' : ''} idle 0:00:00 timeout 0:00:00`);
  }
  for (const x of e.nat.xlates) {
    const timeout = x.pat ? '0:00:30' : '3:00:00';
    rows.push(x.pat ? `${x.protocol.toUpperCase()} PAT from ${x.realIf}:${x.real}/${x.realPort} to ${x.mappedIf}:${x.mapped}/${x.mappedPort} flags ri idle ${clock(now - x.last)} timeout ${timeout}` : `NAT from ${x.realIf}:${x.real} to ${x.mappedIf}:${x.mapped} flags i idle ${clock(now - x.last)} timeout ${timeout}`);
  }
  const count = e.nat.rules().filter((r) => r.kind === 'static').length + e.nat.xlates.length;
  return [`${count} in use`, 'Flags: D - DNS, e - extended, I - identity, i - dynamic, r - portmap, s - static, T - twice', ...rows].join('\n');
}

export function showNat(d: Firewall): string {
  const line = (r: FwNatRule, k: number) => [
    `${k + 1} (${r.real}) to (${r.mapped}) ${formatNat(r).replace(/^nat \(\S+\) (?:after-auto )?/, r.object ? `source ${r.kind} ${r.object} ` : '').replace(/^(source (?:static|dynamic) \S+) (?:static|dynamic) /, '$1 ')}`,
    `    translate_hits = ${r.translated}, untranslate_hits = ${r.untranslated}`,
  ];
  const auto = d.engine.nat.rules().filter((r) => r.object);
  const out: string[] = [];
  const part = (title: string, rules: FwNatRule[]) => {
    if (rules.length) out.push(...(out.length ? [''] : []), title, ...rules.flatMap(line));
  };
  part('Manual NAT Policies (Section 1)', d.engine.nat.manual.filter((r) => !r.after));
  part('Auto NAT Policies (Section 2)', auto);
  part('Manual NAT Policies (Section 3)', d.engine.nat.manual.filter((r) => r.after));
  return out.length ? out.join('\n') : 'No NAT policies are configured';
}

export function showAccessList(d: Firewall, name?: string): string {
  const lists = [...d.engine.policy.acls.values()].filter((a) => !name || a.name === name);
  if (name && !lists.length) throw new Error(`access-list ${name} does not exist`);
  return lists
    .flatMap((a) => [
      `access-list ${a.name}; ${a.entries.filter((e) => e.action !== 'remark').length} elements`,
      ...a.entries.map((e, k) => `access-list ${a.name} line ${k + 1} ${aceLine(e)}${e.action === 'remark' ? '' : ` (hitcnt=${e.hits})${e.inactive ? ' (inactive)' : ''}`}`),
    ])
    .join('\n');
}

// ---------------------------------------------------------------- the rest

export function showPortChannels(d: Firewall): string {
  const views = d.channels();
  return [
    'Flags:  D - down        P - bundled in port-channel',
    '        I - stand-alone s - suspended',
    '        U - in use      N - not in use, no aggregation/nameif',
    `Number of channel-groups in use: ${views.length}`,
    'Group  Port-channel  Protocol  Ports',
    '------+-------------+---------+------------------------------------',
    ...views.map((v) => `${String(v.id).padEnd(7)}${`Po${v.id}(${v.po.isUp ? 'U' : 'N'})`.padEnd(14)}${(v.protocol === 'on' ? '-' : 'LACP').padEnd(10)}${v.members.map((m) => `${shortName(m.port.name)}(${m.flag})`).join('  ')}`),
  ].join('\n');
}

export function showLacpNeighbors(d: Firewall): string {
  const rows = d.channels().flatMap((v) => v.members.flatMap(({ port, flag }) => {
    const said = d.bundles.partner(port);
    return [`Po${v.id}     ${shortName(port.name).padEnd(10)}${flag.padEnd(7)}${said ? `${said.system}   ${said.mode.padEnd(8)} group ${said.group}` : '(nothing heard)'}`];
  }));
  return rows.length ? ['Group   Port      State  Partner system   Mode     Partner', ...rows].join('\n') : 'No port-channels are configured';
}

export function showNameif(d: Firewall): string {
  return ['Interface                Name                     Security', ...d.interfaces.filter((i) => i.nameif).map((i) => `${i.name.padEnd(25)}${i.nameif!.padEnd(25)}${String(i.securityLevel ?? 0).padStart(4)}`)].join('\n');
}

/** The routing table with interface names as the policies use them. */
export function showRoute(d: Firewall): string {
  let text = showIpRoute(d).replace('S - static, ', 'S - static, V - VPN, ');
  for (const i of [...d.interfaces].sort((a, b) => b.name.length - a.name.length)) if (i.nameif) text = text.replaceAll(i.name, i.nameif);
  return text;
}

/** What a class of a policy map did. */
function classLines(name: string, a: ClassActions): string[] {
  const police = (p: Police | undefined, dir: string) => (p ? [`      ${dir} police: cir ${p.rate} bps, bc ${p.burst} bytes`, `        conformed ${p.conformed} packets; actions: transmit`, `        exceeded ${p.exceeded} packets; actions: drop`] : []);
  return [
    `    Class-map: ${name}`,
    ...[...a.inspect].sort().map((p) => `      Inspect: ${p}, packet ${a.packets}, drop 0`),
    ...(a.httpMap ? [`      Inspect: http ${a.httpMap}, packet ${a.packets}, drop ${a.drops}`] : []),
    ...(a.conns || a.embryonic || a.perClient ? [`      Set connection policy: conn-max ${a.conns ?? 0} embryonic-conn-max ${a.embryonic ?? 0} per-client-max ${a.perClient ?? 0}`, `        flows ${a.packets}, drop ${a.drops}`] : []),
    ...(a.idle || a.halfClosed || a.halfOpen ? [`      Set connection timeout policy: ${[a.idle && `idle ${clock(a.idle)}`, a.halfClosed && `half-closed ${clock(a.halfClosed)}`, a.halfOpen && `embryonic ${clock(a.halfOpen)}`].filter(Boolean).join(' ')}`] : []),
    ...(a.stateBypass ? ['      Set connection advanced-options: tcp-state-bypass'] : []),
    ...(a.priority ? ['      Priority:', `        flows ${a.packets}`] : []),
    ...police(a.policeIn, 'Input'),
    ...police(a.policeOut, 'Output'),
  ];
}

function boundPolicies(d: Firewall, only?: string): string[] {
  return [...d.engine.mpf.on].filter(([n]) => !only || n === only).flatMap(([n, map]) => ['', `Interface ${n}:`, `  Service-policy: ${map}`, ...[...d.engine.mpf.maps.get(map)!.classes].flatMap(([c, a]) => classLines(c, a))]);
}

export function showServicePolicy(d: Firewall, only?: string): string {
  const e = d.engine;
  if (only) return boundPolicies(d, only).slice(1).join('\n');
  const count = (p: string) => e.inspected.get(p) ?? { packets: 0, drops: 0 };
  return [
    'Global policy:',
    '  Service-policy: global_policy',
    '    Class-map: inspection_default',
    ...[...e.inspect].sort().map((p) => `      Inspect: ${p}, packet ${count(p).packets}, drop ${count(p).drops}`),
    ...(e.activeFilter ? [`      Inspect: http ${e.activeFilter}, packet ${count('http').packets}, drop ${count('http').drops}`] : []),
    ...(e.activeSsl ? [`      Inspect: tls ${e.activeSsl}, packet ${count('tls').packets}, drop ${count('tls').drops}`] : []),
    ...(e.limits.conns !== undefined || e.limits.embryonic !== undefined || e.limits.perClient !== undefined
      ? [`      Set connection policy: conn-max ${e.limits.conns ?? 0} embryonic-conn-max ${e.limits.embryonic ?? 0} per-client-max ${e.limits.perClient ?? 0}`, `        current embryonic conns ${[...e.conns.values()].filter((c) => c.state === 'embryonic').length}, current conns ${e.conns.size}, drop ${e.drops.get('conn-limit') ?? 0}`]
      : []),
    ...[...(e.mpf.maps.get('global_policy')?.classes ?? [])].flatMap(([c, a]) => classLines(c, a)),
    ...boundPolicies(d),
  ].join('\n');
}

export function showDrops(d: Firewall): string {
  const rows = [...d.engine.drops].sort((a, b) => b[1] - a[1]).map(([code, n]) => `  ${`${DROP_TEXT[code]} (${code})`.padEnd(78)}${String(n).padStart(6)}`);
  return ['Frame drop:', ...(rows.length ? rows : ['  (none)'])].join('\n');
}

export function showFilters(d: Firewall): string {
  const rows = [...d.engine.filters.values()].flatMap((f) => [
    `url-filter ${f.name}${d.engine.activeFilter === f.name ? ' (in use)' : ''}, ${f.checked} requests checked`,
    ...f.rules.map((r) => `  ${ruleText(r)} (hitcnt=${r.hits})`),
    `  default ${f.fallback}`,
  ]);
  return rows.length ? rows.join('\n') : 'No url-filter is configured';
}

export function showFailover(d: Firewall): string {
  const f = d.failover;
  if (!f.enabled) return 'Failover Off';
  const now = d.network?.scheduler.now ?? 0;
  const title = (r: string) => (r === 'standby' ? 'Standby Ready' : r === 'negotiation' ? 'Negotiation' : r[0]!.toUpperCase() + r.slice(1));
  const link = f.linkInterface();
  const unit = f.unit === 'primary' ? 'Primary' : 'Secondary';
  const other = f.unit === 'primary' ? 'Secondary' : 'Primary';
  const side = (active: boolean) =>
    d.interfaces.filter((i) => i.nameif).map((i) => `      Interface ${i.nameif} (${(active ? i.failoverIp?.active : i.failoverIp?.standby) ?? (active ? i.ip?.address : undefined) ?? '0.0.0.0'})`);
  const mine = d.interfaces.filter((i) => i.nameif);
  const active = f.role === 'active';
  return [
    'Failover On',
    `Failover unit ${unit}`,
    `Failover LAN Interface: ${f.link?.name} ${f.link?.iface} (${link?.isUp ? 'up' : 'down'})`,
    `Last Failover at: ${clock(f.since)} (${f.lastReason})`,
    `  This host: ${unit} - ${title(f.role)}`,
    `    Active time: ${active ? Math.floor((now - f.since) / 1000) : 0} (sec)`,
    ...side(active).map((l, k) => `${l}: ${mine[k]!.isUp ? 'Normal' : mine[k]!.adminUp ? 'Failed' : 'Link Down (Shutdown)'} (${f.unmonitored.has(mine[k]!.nameif!) ? 'Not-Monitored' : 'Monitored'})`),
    `  Other host: ${other} - ${f.peer ? title(f.peer.role) : 'Not Detected'}`,
    ...(f.peer ? side(!active) : []),
    `Stateful Failover: ${link?.isUp && f.peer ? 'up' : 'down'}, ${d.engine.conns.size} connections, ${d.engine.nat.xlates.length} translations`,
  ].join('\n');
}

export function showIkeSa(d: Firewall): string {
  const now = d.network?.scheduler.now ?? 0;
  const live = [...d.vpn.tunnels.values()].filter((t) => t.v !== 1);
  const users = [...d.users.sessions.values()].filter((u) => u.ike);
  if (!live.length && !users.length) return 'There are no IKEv2 SAs';
  const computers = users.flatMap((u) => [`Session-id:${u.ike!.session}, Status:UP-ACTIVE`, `  Local ${d.interfaceNamed(u.iface)?.ip?.address ?? 'unassigned'}/4500  Remote ${u.publicIp}/${u.publicPort}  Role RESPONDER  User ${u.user} (${u.address})`, `    IKE ${u.ike!.suite}, ESP ${u.ike!.esp}`, `    ESP spi in/out: 0x${u.ike!.spiIn.toString(16)}/0x${u.ike!.spiOut.toString(16)}`]);
  return live
    .flatMap((t) => {
      const local = d.vpn.localOf(t);
      const head = [`Session-id:${t.session}, Status:${t.state === 'up' ? 'UP-ACTIVE' : t.state === 'down' ? 'DOWN' : 'NEGOTIATING'}`, `  Local ${local}/${t.natt === undefined ? 500 : 4500}  Remote ${t.peer}/${t.natt ?? 500}  Role ${t.initiator ? 'INITIATOR' : 'RESPONDER'}`];
      if (t.state === 'up') head.push(`    IKE ${t.ike}, ESP ${t.esp}`, ...(t.identity ? [`    Peer certificate: ${t.identity}`] : []), `    Life/Active Time: ${d.vpn.lifetime(t)}/${Math.floor((now - t.upSince!) / 1000)} sec`, `    ESP spi in/out: 0x${t.spiIn.toString(16)}/0x${t.spiOut.toString(16)}`);
      else if (t.error) head.push(`    Last error: ${t.error}`);
      return head;
    })
    .concat(computers)
    .join('\n');
}

export function showIpsecSa(d: Firewall): string {
  const live = [...d.vpn.tunnels.values()].filter((t) => t.state === 'up');
  if (!live.length) return 'There are no ipsec sas';
  return live
    .flatMap((t) => {
      const e = d.vpn.entryAt(t);
      return [
        `interface: ${t.iface}`,
        `    Crypto map tag: ${t.map}, seq num: ${t.seq}, local addr: ${d.vpn.localOf(t)}`,
        ...(d.engine.policy.acls.get(e?.acl ?? '')?.entries ?? []).filter((a) => a.action === 'permit').map((a) => `      access-list ${e!.acl} extended ${formatAce(a)}`),
        `      current_peer: ${t.peer}`,
        `      #pkts encaps: ${t.sent.packets}, #pkts encrypt: ${t.sent.packets}, #bytes: ${t.sent.bytes}`,
        `      #pkts decaps: ${t.received.packets}, #pkts decrypt: ${t.received.packets}, #bytes: ${t.received.bytes}`,
        `      outbound spi: 0x${t.spiOut.toString(16).padStart(8, '0').toUpperCase()}, inbound spi: 0x${t.spiIn.toString(16).padStart(8, '0').toUpperCase()}`,
        `      transform: esp ${t.esp}${t.pfs ? `, PFS group ${t.pfs.group}` : ''}`,
        `      sa timing: remaining key lifetime (sec): ${d.vpn.childLifetime(t) - (Math.floor(((d.network?.scheduler.now ?? 0) - t.upSince!) / 1000) % d.vpn.childLifetime(t))}`,
      ];
    })
    .join('\n');
}

/** `packet-tracer`: every step a packet goes through, and what became of it. */
export function showTrace(d: Firewall, input: string, v: Verdict): string {
  const out: string[] = [];
  v.phases.forEach((p, k) => {
    out.push(`Phase: ${k + 1}`, `Type: ${p.type}`, `Subtype: ${p.subtype ?? ''}`.trimEnd(), `Result: ${p.result}`, 'Config:', ...p.config, 'Additional Information:', ...(p.info ? [p.info] : []), '');
  });
  const side = (label: string, name: string | undefined) => {
    const i = name ? d.interfaceNamed(name) : undefined;
    const s = i && interfaceStatus(i);
    return i ? [`${label}-interface: ${name}`, `${label}-status: ${s!.status}`, `${label}-line-status: ${s!.protocol}`] : [];
  };
  out.push('Result:', ...side('input', input), ...side('output', v.egress?.nameif), `Action: ${v.drop ? 'drop' : 'allow'}`);
  if (v.drop) out.push(`Drop-reason: (${v.drop}) ${DROP_TEXT[v.drop]}`);
  return out.join('\n');
}

/** `show running-config <section>`: the lines (and what is under them) that start with these words. */
export function runningSection(d: Firewall, words: string): string {
  const want = words.toLowerCase();
  const out: string[] = [];
  let on = false;
  for (const line of runningConfig(d).split('\n')) {
    if (!line.startsWith(' ')) on = line.toLowerCase().replace(/^no /, '').startsWith(want);
    if (on) out.push(line);
  }
  return out.join('\n');
}

