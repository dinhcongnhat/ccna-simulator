import type { AaaUserEntry } from '../services/aaa-server';
import { isValidIp, parsePrefix, prefixToMask } from '../core/addressing';
import { parseIpv6Prefix } from '../core/ipv6';
import type { Interaction, Shell } from '../cli/remote';
import { CliSession } from '../cli/session';
import { createShell } from '../cli/shells';
import { runningConfig } from '../cli/show';
import { WlcShell } from '../cli/wlc-shell';
import { fitOptic } from '../core/topology';
import { LightweightAp } from '../devices/ap';
import type { Device } from '../devices/device';
import { createDevice } from '../devices/factory';
import { IosDevice } from '../devices/ios-device';
import { Pc } from '../devices/pc';
import { cageOf, layoutOf, layoutText, opticOf } from '../devices/ports';
import { Server } from '../devices/server';
import { WirelessController } from '../devices/wlc';
import { flowText, parseFlow } from '../services/traffic';
import { Switch } from '../devices/switch';
import type { LabDeviceSpec } from './types';

/** A device written down and built again: saved labs, rack snapshots and copies of a device all use this. */
export type DeviceSpec = Omit<LabDeviceSpec, 'at'>;

/** Converts running-config output of an IOS device into clean, verified replayable config commands. */
function extractReplayableIosConfig(dev: IosDevice): string | undefined {
  const raw = runningConfig(dev);
  const candidateLines: string[] = [];
  let inInterface: string | null = null;
  for (const rawLine of raw.split('\n')) {
    const trimmed = rawLine.trim();
    if (
      !trimmed ||
      trimmed === '!' ||
      trimmed === 'end' ||
      trimmed.startsWith('Building configuration') ||
      trimmed.startsWith('Current configuration') ||
      /^version \d+\./.test(trimmed) ||
      trimmed === 'duplex auto' ||
      trimmed === 'speed auto'
    ) {
      if (trimmed === '!' && inInterface) {
        const ifaceObj = dev.findIface(inInterface);
        if (ifaceObj?.adminUp) candidateLines.push('no shutdown');
        inInterface = null;
      }
      continue;
    }
    if (trimmed.startsWith('interface ')) {
      inInterface = trimmed.slice('interface '.length).trim();
    }
    candidateLines.push(trimmed);
  }
  if (inInterface) {
    const ifaceObj = dev.findIface(inInterface);
    if (ifaceObj?.adminUp) candidateLines.push('no shutdown');
  }

  // Dry-run against a fresh clone so ONLY 100% error-free IOS commands are persisted
  const probe = createDevice(dev.kind, dev.hostname, { portCount: layoutOf(dev.interfaces.filter((i) => i.kind === 'physical')) });
  if (probe instanceof Switch && dev instanceof Switch && dev.stack) probe.stack?.restore(dev.stack.save());
  const cli = new CliSession(probe, { loggedIn: true, internal: true });
  cli.execute('enable');
  cli.execute('conf t');
  const verified: string[] = ['conf t'];
  // The keys for SSH are not part of the running-config. Without them a saved device would refuse every SSH login.
  const bits = dev.mgmt.rsaModulus;
  if (bits !== undefined && probe instanceof IosDevice) probe.mgmt.rsaModulus = bits;
  let named = 0;
  for (const line of candidateLines) {
    const out = cli.execute(line);
    if (isShellError(out)) continue;
    verified.push(line);
    if (/^(hostname|(ip )?domain[- ]name) /.test(line)) named = verified.length;
  }
  if (bits !== undefined) verified.splice(named || 1, 0, `crypto key generate rsa modulus ${bits}`);
  verified.push('end');
  return verified.length > 2 ? verified.join('\n') : undefined;
}

function portLines(u: AaaUserEntry): string[] {
  const p = u.port;
  if (!p) return [];
  return [
    ...(p.vlan !== undefined ? [`aaa user vlan ${u.name} ${p.vlan}`] : []),
    ...(p.filter ? [`aaa user filter ${u.name} ${p.filter}`] : []),
    ...(p.voice ? [`aaa user voice ${u.name}`] : []),
    ...(p.timeout ? [`aaa user timeout ${u.name} ${p.timeout}`] : []),
  ];
}

/** Everything a person configured on a device, whichever window or shell they used. */
export function captureDevice(dev: Device): DeviceSpec {
  const spec: DeviceSpec = { hostname: dev.hostname, kind: dev.kind };
  if (dev.icon) spec.icon = dev.icon;
  if (dev instanceof IosDevice) {
    const log = dev.syslog.saved();
    if (log.length) spec.log = log;
  }
  if (dev instanceof Pc) {
    if (dev.isLaptop) {
      spec.wireless = true;
      if (dev.wifi?.profile) spec.wifi = { ...dev.wifi.profile };
    }
    if (dev.wiredProfile) spec.dot1x = { ...dev.wiredProfile };
    if (dev.marking) spec.dscp = dev.marking;
    if (dev.flows.length) spec.flows = dev.flows.map(flowText);
    if (dev.isCamera) {
      spec.camera = true;
      if (dev.cameraConfig) spec.cameraSettings = { ...dev.cameraConfig };
    }
    if (dev.kind === 'ap' && dev instanceof LightweightAp && dev.primaryBase) spec.primaryBase={...dev.primaryBase};
    if (dev.isPrinter && dev.printerConfig) {
      spec.printer=true;
      spec.scannerOnly=dev.scannerOnly;
      spec.printerSettings={...dev.printerConfig};
    }
    if (dev.office.address) spec.officeAddress=dev.office.address;
    if (dev.camera.list.length) spec.cameras = [...dev.camera.list];
    if (dev.isVoip) {
      spec.voip = true;
      spec.mac = dev.nic.mac;
    }
    if (dev.hasDesktop) spec.share = dev.shares.snapshot();
    const remote = dev.remote.snapshot();
    if (remote) spec.remote = remote;
    if (dev.kind === 'server' || (dev.kind === 'pc' && !dev.isVoip && !dev.isCamera && !dev.isPrinter)) spec.web = dev.web.snapshot();
    if (dev.dhcp) spec.ip = 'dhcp';
    else if (dev.nic.ip) spec.ip = `${dev.nic.ip.address}/${dev.nic.ip.prefix}`;
    if (dev.defaultGateway) spec.gateway = dev.defaultGateway;
    if (dev.dnsServer) spec.dns = dev.dnsServer;
    const groups = dev.igmp.joins(dev.nic).map((j) => `${j.group}${j.source ? ` ${j.source}` : ''}`);
    if (groups.length) spec.groups = groups;
    const g6 = dev.nic.ipv6?.addresses[0];
    if (dev.nic.ipv6?.autoconfig) spec.ipv6 = 'auto';
    else if (g6) spec.ipv6 = `${g6.address}/${g6.prefix}`;
    if (dev.gateway6) spec.gateway6 = dev.gateway6;
  }
  if (dev instanceof Server) {
    const cage = cageOf(dev.nic);
    if (cage) spec.nic = cage;
    const all = [dev.nic, ...dev.cards];
    if (all.length > 1) spec.layout = layoutOf(all);
    const optics = all.flatMap((i) => (i.transceiver ? [[i.name, opticOf(i)!] as const] : []));
    if (optics.length) spec.optics = Object.fromEntries(optics);
    const cards = dev.cards.flatMap((i) => (i.ip ? [[i.name, `${i.ip.address}/${i.ip.prefix}`] as const] : []));
    if (cards.length) spec.cards = Object.fromEntries(cards);
    spec.dnsEnabled = dev.dnsEnabled;
    if (dev.files.size > 0) {
      spec.files = Object.fromEntries(dev.files.entries());
    }
    const srvLines: string[] = [];
    for (const pool of dev.dhcpServer.pools.values()) {
      if (pool.network && pool.prefix) {
        srvLines.push(
          `dhcp pool ${pool.name} ${pool.network} ${prefixToMask(pool.prefix)}${pool.defaultRouter ? ` ${pool.defaultRouter}` : pool.dns ? ' -' : ''}${pool.dns ? ` ${pool.dns}` : ''}`,
        );
      }
    }
    if (dev.dhcpEnabled && srvLines.length === 0) srvLines.push('dhcp on');
    if (!dev.dhcpEnabled && srvLines.length) srvLines.push('dhcp off');
    for (const [lo, hi] of dev.dhcpServer.excluded) srvLines.push(`dhcp exclude ${lo} ${hi}`);
    for (const [u, p] of dev.fileUsers.entries()) srvLines.push(`adduser ${u} ${p}`);
    for (const [ip, cl] of dev.aaa.clients.entries()) srvLines.push(`aaa client add ${ip} ${cl.key}`);
    for (const u of dev.aaa.users.values()) srvLines.push(`aaa user add ${u.name} ${u.password} privilege ${u.privilege}`, ...portLines(u), ...(u.denied ?? []).map((c) => `aaa user deny ${u.name} ${c}`));
    if (srvLines.length > 0) spec.config = srvLines.join('\n');
  } else if (dev instanceof WirelessController) {
    spec.config = new WlcShell(dev).config({ forLabReplay: true }).join('\n');
  } else if (dev instanceof IosDevice) {
    const ports = dev.interfaces.filter((i) => i.kind === 'physical');
    const physical = ports.length;
    const defaultPorts = dev.kind === 'switch' ? 8 : dev.kind === 'router' ? 3 : dev.kind === 'firewall' ? 8 : physical;
    const modules = dev.interfaces.flatMap(i => i.transceiver ? [[i.name, opticOf(i)!] as const] : []);
    if (modules.length) spec.optics = Object.fromEntries(modules);
    if (physical !== defaultPorts) spec.ports = physical;
    const layout = layoutOf(ports);
    if (dev instanceof Switch && dev.stack) spec.stack = dev.stack.save();
    if ((dev.kind === 'router' || dev.kind === 'firewall' || dev.kind === 'switch') && (layout.includes('|') || layout !== layoutText(dev.kind, physical))) spec.layout = layout;
    spec.config = extractReplayableIosConfig(dev);
  }
  return spec;
}

/** Lines that mean a command was refused, on any of the shells. */
export const SHELL_ERROR = /^(% |%Error|Invalid Command|Incorrect input|Request failed|Error|usage:|ERROR!|Unable to connect)/;

/** IOS notices that start with `%` but report success: an access or voice VLAN created on the fly, a crypto map that is still empty. */
export function isVlanCreatedNotice(out: string): boolean {
  return /^% (?:(Access|Voice) VLAN does not exist\. Creating vlan|NOTE: This new crypto map|No specific protocol configured)/.test(out);
}

/** True when a command's output is an error, not one of IOS's informational `%` notices. */
export function isShellError(out: string): boolean {
  // IOS puts the ^ marker on a line of its own before the message.
  return (SHELL_ERROR.test(out) || /^\s*\^\n%/.test(out)) && !isVlanCreatedNotice(out);
}

/** The line as typed: trimmed, except while a shell collects the lines of a file (YAML needs its indentation). */
export function typed(shell: Shell, line: string): string {
  const io = (shell as { io?: Interaction }).io;
  return io?.pending?.raw ? line.replace(/\s+$/, '') : line.trim();
}

/**
 * Runs a device's starting configuration and throws on the first error, so a broken lab fails its
 * tests. IOS devices start from privileged EXEC; other devices take their own shell's commands.
 */
function configure(device: Device, commands: string): void {
  const ios = device instanceof IosDevice;
  const shell = ios ? new CliSession(device, { loggedIn: true }) : createShell(device);
  if (ios) shell.execute('enable');
  for (const raw of commands.trim().split('\n')) {
    const line = typed(shell, raw);
    const out = shell.execute(line);
    if (isShellError(out)) throw new Error(`${device.hostname}: "${line}" -> ${out}`);
  }
}

/** Puts a written-down configuration on a device fresh from the factory. */
export function configureDevice(d: Device, spec: Partial<DeviceSpec>): void {
  if (typeof spec.icon === 'string' && /^[a-z0-9-]{1,32}$/.test(spec.icon)) d.icon = spec.icon;
  if (d instanceof Pc && spec.printerSettings) d.office.restore(spec.printerSettings);
  if (d instanceof Pc && spec.cameraSettings) d.configureCamera(spec.cameraSettings);
  if (d instanceof Pc && spec.officeAddress) d.office.restoreTarget(spec.officeAddress);
  if (d instanceof Pc && spec.cameras) d.camera.restore(spec.cameras);
  if (d instanceof LightweightAp && spec.primaryBase && typeof spec.primaryBase.name==='string' && spec.primaryBase.name.length<=64 && typeof spec.primaryBase.address==='string' && isValidIp(spec.primaryBase.address)) d.primaryBase={...spec.primaryBase};
  if (d instanceof Pc && spec.share) d.shares.restore(spec.share);
  if (d instanceof Pc && spec.web) d.web.restore(spec.web);
  if (d instanceof Pc && spec.remote) d.remote.restore(spec.remote);
  if (d instanceof Server && typeof spec.dnsEnabled === 'boolean') d.dnsEnabled = spec.dnsEnabled;
  if (d instanceof Server && spec.cards && typeof spec.cards === 'object') {
    for (const port of d.cards) {
      const [address = '', len = '24'] = String(spec.cards[port.name] ?? '').split('/');
      if (isValidIp(address)) d.addressCard(port, address, parsePrefix(len));
    }
  }
  if (d instanceof Pc && spec.mac) d.nic.mac = spec.mac;
  if (d instanceof Pc && spec.dscp !== undefined) d.marking = spec.dscp;
  if (d instanceof Pc && spec.ip && spec.ip !== 'dhcp') {
    const [address = '', len = '24'] = spec.ip.split('/');
    d.configure(address, parsePrefix(len), spec.gateway);
  }
  if (d instanceof Pc && spec.dns) d.dnsServer = spec.dns;
  for (const line of d instanceof Pc ? (spec.groups ?? []) : []) {
    const [group = '', source] = line.split(' ');
    (d as Pc).igmp.join((d as Pc).nic, group, source);
  }
  if (d instanceof Pc && spec.flows) d.flows.length = 0;
  for (const line of d instanceof Pc ? (spec.flows ?? []) : []) {
    const [name = '', dst = '', ...opts] = line.split(/\s+/);
    (d as Pc).flows.push(parseFlow(name, dst, opts));
  }
  if (d instanceof Pc && spec.ipv6 && spec.ipv6 !== 'auto') {
    const { address, prefix } = parseIpv6Prefix(spec.ipv6);
    d.configureIpv6(address, prefix, spec.gateway6);
  }
  if (d instanceof Server) for (const [path, text] of Object.entries(spec.files ?? {})) d.files.set(path, text.replace(/^\n/, ''));
  // A saved Wi-Fi profile: the laptop joins on its own once the APs are up.
  if (d instanceof Pc && d.wifi && spec.wifi) d.wifi.profile = { ...spec.wifi };
  if (d instanceof Pc && spec.dot1x) d.setWiredProfile(spec.dot1x);
  if (d instanceof Switch && spec.stack) d.stack?.restore(spec.stack);
  if (spec.config) configure(d, spec.config);
  // Power-cycled with a break during boot: the router waits in ROMMON.
  if (spec.rommon && d instanceof IosDevice) d.reload('power-on', { rommon: true });
}

/** DHCP and SLAAC clients ask for their addresses once the network around them is up. */
export function startClients(d: Device, spec: Partial<DeviceSpec>): void {
  if (d instanceof Pc && spec.ip === 'dhcp') d.renew();
  if (d instanceof Pc && spec.ipv6 === 'auto') d.autoconfigureIpv6();
}
