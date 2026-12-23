import type { Pc } from '../devices/pc';
import { prefixToMask } from '../core/addressing';

/** `rasdial` (PPPoE) and `vpn` (the company VPN) on a PC. */

const words = (line: string): string[] => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);

export function rasdial(pc: Pc, line: string): string {
  const w = words(line).slice(1);
  const r = pc.remote;
  const s = r.dialSession;
  const done = 'Command completed successfully.';
  if (w[0] === '/?') return 'rasdial "Broadband Connection" <user> <password>   Dial a provider with PPPoE\nrasdial /disconnect                                 Hang up\nrasdial                                             Show what is connected';
  if (!w.length) return s ? `Connected to\nBroadband Connection\n${done}` : `No connections\n${done}`;
  if (w.some((x) => /^\/d(isconnect)?$/i.test(x))) {
    if (!r.dialling) return `No connections\n${done}`;
    r.hangUp();
    return done;
  }
  const [, username, password] = w;
  const login = username !== undefined ? { username, password: password ?? '' } : r.dial;
  if (!login) return 'Usage: rasdial "Broadband Connection" <user> <password>';
  if (s) return `You are already connected to Broadband Connection.\n${done}`;
  const why = r.connectDial(login);
  if (!why) return `Connecting to Broadband Connection...\nVerifying username and password...\nRegistering your computer on the network...\nSuccessfully connected to Broadband Connection.\n${done}`;
  const code = /refused/.test(why) ? 691 : /unplugged/.test(why) ? 815 : 651;
  return `Connecting to Broadband Connection...\nRemote Access error ${code} - ${why[0]!.toUpperCase()}${why.slice(1)}.`;
}

const VPN_HELP = `vpn list                                            Saved connections
vpn add <name> <server> [group] [user]              Save a connection (TLS)
vpn add <name> <server> <group> <user> ikev2 <key>  Save a connection with IKEv2/IPsec
vpn connect <name> [user] [password] [group]        Log in at the company firewall
vpn status                                          The connection, its address, routes and counters
vpn disconnect
vpn remove <name>`;

export function vpnCommand(pc: Pc, line: string): string {
  const [, verb = 'status', ...w] = words(line);
  const r = pc.remote;
  switch (verb.toLowerCase()) {
    case 'list':
      return r.profiles.size ? [...r.profiles.values()].map((p) => `${p.name.padEnd(24)}${p.server.padEnd(24)}${(p.group ?? '-').padEnd(16)}${(p.type === 'ikev2' ? 'IKEv2' : 'TLS').padEnd(8)}${r.state.profile === p.name ? r.state.status : 'disconnected'}`).join('\n') : 'No VPN connections are saved.';
    case 'add': {
      const ike = w.length > 3 && w.at(-2)?.toLowerCase() === 'ikev2' ? w.splice(-2) : undefined;
      if (w.length < 2) return 'Usage: vpn add <name> <server> [group] [user] [ikev2 <key>]';
      try {
        r.saveProfile({ name: w[0]!, server: w[1]!, group: w[2], username: w[3], ...(ike ? { type: 'ikev2' as const, key: ike[1] } : {}) });
      } catch (err) {
        return (err as Error).message;
      }
      return `Saved "${w[0]}".`;
    }
    case 'remove':
      if (!r.profiles.has(w[0] ?? '')) return `There is no VPN connection "${w[0] ?? ''}".`;
      r.removeProfile(w[0]!);
      return `Removed "${w[0]}".`;
    case 'connect': {
      const name = w[0] ?? [...r.profiles.keys()][0];
      if (!name || !r.profiles.has(name)) return `There is no VPN connection "${name ?? ''}". Save one first: vpn add <name> <server>`;
      const s = r.connect(name, { username: w[1], password: w[2], group: w[3] });
      if (s.status !== 'connected') return `Connecting to ${r.profiles.get(name)!.server}...\nConnection failed: ${s.error}.${s.groups?.length ? `\nGroups: ${s.groups.join(', ')}` : ''}`;
      return [`Connecting to ${r.profiles.get(name)!.server}...`, 'Logging in...', ...(s.settings!.banner ? [s.settings!.banner] : []), `Connected. Your address in the company network is ${s.settings!.address}.`].join('\n');
    }
    case 'disconnect':
      if (r.state.status === 'disconnected') return 'Not connected.';
      r.disconnect();
      return 'Disconnected.';
    case 'status': {
      const s = r.state;
      if (s.status !== 'connected' || !s.settings) return `State:      ${s.status}${s.error ? `\nReason:     ${s.error}` : ''}`;
      const seconds = Math.floor(((pc.network?.scheduler.now ?? 0) - s.since!) / 1000);
      return [
        `State:      connected`,
        `Protocol:   ${s.ike ? `IKEv2 (${s.ike.suite}), IPsec (${s.ike.esp})` : 'TLS and DTLS'}`,
        `Connection: ${s.profile} (${s.server}), group ${s.settings.group}, user ${s.user}`,
        `Address:    ${s.settings.address}`,
        `DNS:        ${s.settings.dns.join(', ') || '-'}`,
        `Through the tunnel: ${s.settings.routes ? s.settings.routes.map((x) => `${x.network}/${x.prefix}`).join(', ') || 'nothing' : 'everything'}`,
        `Sent:       ${s.sent.packets} packets, ${s.sent.bytes} bytes`,
        `Received:   ${s.received.packets} packets, ${s.received.bytes} bytes`,
        `Duration:   ${[Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')}`,
      ].join('\n');
    }
    default:
      return VPN_HELP;
  }
}

/** The adapters `ipconfig` lists next to the network card. */
export function remoteAdapters(pc: Pc, row: (label: string, value: string) => string, all: boolean): string[] {
  const out: string[] = [];
  for (const i of pc.interfaces) {
    if (i.kind !== 'ppp' && i.kind !== 'vpn') continue;
    const vpn = i.kind === 'vpn';
    out.push('', `${vpn ? 'Ethernet' : 'PPP'} adapter ${i.name}:`, '');
    if (!i.ip) {
      out.push(row('Media State', 'Media disconnected'));
      continue;
    }
    out.push(row('Connection-specific DNS Suffix', (vpn ? pc.remote.domain : undefined) ?? ''));
    if (all) out.push(row('Description', vpn ? 'OneNetLab VPN Adapter' : 'WAN Miniport (PPPOE)'), row('DHCP Enabled', 'No'));
    const wide = vpn ? !pc.remote.state.settings?.routes : true;
    out.push(row('IPv4 Address', `${i.ip.address}${all ? '(Preferred)' : ''}`), row('Subnet Mask', prefixToMask(vpn ? (pc.remote.state.settings?.prefix ?? 32) : 32)), row('Default Gateway', wide ? '0.0.0.0' : ''));
    const dns = vpn ? pc.remote.state.settings?.dns : pc.remote.dialSession?.dns;
    if (all && dns?.length) out.push(row('DNS Servers', dns[0]!), ...dns.slice(1).map((d) => `${' '.repeat(39)}${d}`));
  }
  return out;
}
