import type { Ipv4Address } from '../core/addressing';
import type { DiscoveryPdu } from '../core/frames';
import { shortName, type Interface } from '../devices/device';

/** CDP sends every 60 seconds and neighbors keep an entry for 180; LLDP uses 30 and 120. */
export const DISCOVERY_TIMERS = { cdp: { interval: 60, holdtime: 180 }, lldp: { interval: 30, holdtime: 120 } } as const;

export interface DiscoveryNeighbor {
  local: Interface;
  pdu: DiscoveryPdu;
  /** Virtual time the last advertisement arrived, for the holdtime column. */
  heardAt: number;
}

export interface DiscoveryHooks {
  /** Ports that send and receive advertisements: physical ports, bundled or not. */
  ports(): Interface[];
  /** Builds this device's advertisement for one port. */
  advertise(port: Interface, kind: 'cdp' | 'lldp'): DiscoveryPdu;
  send(port: Interface, pdu: DiscoveryPdu): void;
  now(): number;
  /** `cdp timer`, `cdp holdtime` and the LLDP ones, in seconds. */
  timers(kind: 'cdp' | 'lldp'): { interval: number; holdtime: number };
}

/** Advertisements sent, received and neighbors forgotten: `show cdp traffic`. */
export interface DiscoveryTraffic {
  sent: number;
  received: number;
  aged: number;
}

/**
 * CDP and LLDP for one router or switch. Every round each enabled port advertises, and a
 * neighbor that was not heard in a round is dropped, standing in for the holdtime running out.
 * CDP runs by default; LLDP has to be turned on with `lldp run`.
 */
export class Discovery {
  cdpEnabled = true;
  lldpEnabled = false;
  readonly traffic: Record<'cdp' | 'lldp', DiscoveryTraffic> = { cdp: { sent: 0, received: 0, aged: 0 }, lldp: { sent: 0, received: 0, aged: 0 } };
  private readonly table = new Map<string, DiscoveryNeighbor>();
  private heard = new Set<string>();

  constructor(private readonly hooks: DiscoveryHooks) {}

  timers(kind: 'cdp' | 'lldp'): { interval: number; holdtime: number } {
    return this.hooks.timers(kind);
  }

  private advertise(port: Interface, kind: 'cdp' | 'lldp'): void {
    this.traffic[kind].sent++;
    this.hooks.send(port, this.hooks.advertise(port, kind));
  }

  /** `clear cdp counters`, `clear lldp counters`. */
  clearCounters(kind: 'cdp' | 'lldp'): void {
    this.traffic[kind] = { sent: 0, received: 0, aged: 0 };
  }

  /** `clear cdp table`, `clear lldp table`: neighbors come back with their next advertisement. */
  clearTable(kind: 'cdp' | 'lldp'): void {
    for (const [key, n] of [...this.table]) if (n.pdu.kind === kind) this.table.delete(key);
  }

  tick(): void {
    this.heard = new Set();
    for (const port of this.hooks.ports()) {
      if (!port.isUp) continue;
      if (this.cdpEnabled && port.cdp !== false) this.advertise(port, 'cdp');
      if (this.lldpEnabled && port.lldp?.transmit !== false) this.advertise(port, 'lldp');
    }
  }

  receive(port: Interface, pdu: DiscoveryPdu): void {
    if (pdu.kind === 'cdp' && (!this.cdpEnabled || port.cdp === false)) return;
    if (pdu.kind === 'lldp' && (!this.lldpEnabled || port.lldp?.receive === false)) return;
    this.traffic[pdu.kind].received++;
    const key = `${pdu.kind}|${port.name}|${pdu.deviceId}|${pdu.portId}`;
    this.table.set(key, { local: port, pdu, heardAt: this.hooks.now() });
    this.heard.add(key);
  }

  /** Forgets neighbors not heard this round. Neighbor tables never change another protocol, so this reports no change. */
  settle(): boolean {
    for (const [key, n] of [...this.table]) {
      if (this.heard.has(key)) continue;
      this.table.delete(key);
      this.traffic[n.pdu.kind].aged++;
    }
    return false;
  }

  neighbors(kind: 'cdp' | 'lldp'): DiscoveryNeighbor[] {
    return [...this.table.values()].filter((n) => n.pdu.kind === kind).sort((a, b) => a.pdu.deviceId.localeCompare(b.pdu.deviceId) || a.local.name.localeCompare(b.local.name));
  }
}

// ---------------------------------------------------------------- show commands

/** CDP abbreviates interface names with a space: "Gig 0/1". */
function cdpPort(name: string): string {
  return name.replace(/^GigabitEthernet/, 'Gig ').replace(/^TenGigabitEthernet/, 'Ten ').replace(/^TwentyFiveGigE/, 'Twe ').replace(/^HundredGigE/, 'Hun ').replace(/^FastEthernet/, 'Fas ').replace(/^Ethernet/, 'Eth ');
}

const CDP_CAPABILITY_NAMES: Record<string, string> = { R: 'Router', B: 'Source-Route-Bridge', S: 'Switch', I: 'IGMP' };

function remaining(n: DiscoveryNeighbor, now: number): number {
  return Math.max(0, n.pdu.holdtime - Math.floor((now - n.heardAt) / 1000));
}

export function showCdp(d: Discovery): string {
  if (!d.cdpEnabled) return '% CDP is not enabled';
  const { interval, holdtime } = d.timers('cdp');
  return ['Global CDP information:', `\tSending CDP packets every ${interval} seconds`, `\tSending a holdtime value of ${holdtime} seconds`, '\tSending CDPv2 advertisements is  enabled'].join('\n');
}

export function showCdpTraffic(d: Discovery): string {
  if (!d.cdpEnabled) return '% CDP is not enabled';
  const t = d.traffic.cdp;
  return ['CDP counters :', `\tTotal packets output: ${t.sent}, Input: ${t.received}`, '\tHdr syntax: 0, Chksum error: 0, Encaps failed: 0', '\tNo memory: 0, Invalid packet: 0, ', '\tCDP version 1 advertisements output: 0, Input: 0', `\tCDP version 2 advertisements output: ${t.sent}, Input: ${t.received}`].join('\n');
}

export function showLldpTraffic(d: Discovery): string {
  if (!d.lldpEnabled) return '% LLDP is not enabled';
  const t = d.traffic.lldp;
  return ['LLDP traffic statistics:', `    Total frames out: ${t.sent}`, `    Total entries aged: ${t.aged}`, `    Total frames in: ${t.received}`, '    Total frames received in error: 0', '    Total frames discarded: 0', '    Total TLVs discarded: 0', '    Total TLVs unrecognized: 0'].join('\n');
}

export function showCdpNeighbors(d: Discovery, now: number, detail = false, only = '*', on?: string): string {
  if (!d.cdpEnabled) return '% CDP is not enabled';
  const all = d.neighbors('cdp').filter((n) => (only === '*' || n.pdu.deviceId.toLowerCase() === only.toLowerCase()) && (on === undefined || n.local.name === on));
  if (detail) {
    return all
      .map((n) => {
        const p = n.pdu;
        return [
          '-------------------------',
          `Device ID: ${p.deviceId}`,
          'Entry address(es): ',
          ...(p.address ? [`  IP address: ${p.address}`] : []),
          `Platform: ${p.platform},  Capabilities: ${p.capabilities.map((c) => CDP_CAPABILITY_NAMES[c]).join(' ')} `,
          `Interface: ${n.local.name},  Port ID (outgoing port): ${p.portId}`,
          `Holdtime : ${remaining(n, now)} sec`,
          '',
          'Version :',
          p.version,
          '',
          'advertisement version: 2',
          ...(p.nativeVlan !== undefined ? [`Native VLAN: ${p.nativeVlan}`] : []),
          `Duplex: ${p.duplex ?? 'full'}`,
          '',
        ].join('\n');
      })
      .join('\n')
      .concat(all.length ? '' : '\n')
      .concat(`Total cdp entries displayed : ${all.length}`);
  }
  const rows = all.map((n) => {
    const p = n.pdu;
    const id = p.deviceId.length > 16 ? `${p.deviceId}\n${' '.repeat(17)}` : p.deviceId.padEnd(17);
    const platform = p.platform.replace(/^cisco /i, '').slice(0, 9);
    return `${id}${cdpPort(n.local.name).padEnd(18)}${String(remaining(n, now)).padEnd(11)}${p.capabilities.join(' ').padStart(10)}  ${platform.padEnd(10)}${cdpPort(p.portId)}`;
  });
  return [
    'Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge',
    '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone,',
    '                  D - Remote, C - CVTA, M - Two-port Mac Relay',
    '',
    'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
    ...rows,
    '',
    `Total cdp entries displayed : ${rows.length}`,
  ].join('\n');
}

export function showLldp(d: Discovery): string {
  if (!d.lldpEnabled) return '% LLDP is not enabled';
  const { interval, holdtime } = d.timers('lldp');
  return [
    'Global LLDP Information:',
    '    Status: ACTIVE',
    `    LLDP advertisements are sent every ${interval} seconds`,
    `    LLDP hold time advertised is ${holdtime} seconds`,
    '    LLDP interface reinitialisation delay is 2 seconds',
  ].join('\n');
}

export function showLldpNeighbors(d: Discovery, now: number, detail = false): string {
  if (!d.lldpEnabled) return '% LLDP is not enabled';
  const all = d.neighbors('lldp');
  if (detail) {
    return [
      ...all.map((n) => {
        const p = n.pdu;
        return [
          '------------------------------------------------',
          `Local Intf: ${shortName(n.local.name)}`,
          `Chassis id: ${p.chassisId}`,
          `Port id: ${shortName(p.portId)}`,
          `Port Description: ${p.portId}`,
          `System Name: ${p.deviceId}`,
          '',
          'System Description: ',
          p.version,
          '',
          `Time remaining: ${remaining(n, now)} seconds`,
          `System Capabilities: ${p.capabilities.join(',')}`,
          `Enabled Capabilities: ${p.capabilities.join(',')}`,
          'Management Addresses:',
          p.address ? `    IP: ${p.address}` : '    not advertised',
          'Auto Negotiation - supported, enabled',
          '',
        ].join('\n');
      }),
      '',
      `Total entries displayed: ${all.length}`,
    ].join('\n');
  }
  const rows = all.map((n) => {
    const p = n.pdu;
    return `${p.deviceId.slice(0, 20).padEnd(20)}${shortName(n.local.name).padEnd(15)}${String(remaining(n, now)).padEnd(11)}${p.capabilities.join(',').padEnd(16)}${shortName(p.portId)}`;
  });
  return [
    'Capability codes:',
    '    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device',
    '    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other',
    '',
    'Device ID           Local Intf     Hold-time  Capability      Port ID',
    ...rows,
    '',
    `Total entries displayed: ${rows.length}`,
  ].join('\n');
}

/** The address a device advertises from a port: the port's own, else its first other address. */
export function advertisedAddress(port: Interface, all: Interface[]): Ipv4Address | undefined {
  return port.ip?.address ?? all.find((i) => i.ip && i.isUp && i.kind !== 'loopback')?.ip?.address ?? all.find((i) => i.ip)?.ip?.address;
}
