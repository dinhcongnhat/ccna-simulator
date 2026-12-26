import { fingerprint } from '../security/pki';
import { guarded } from '../core/input-error';
import { DriveCommands } from './pc-files';
import { isValidIp, networkAddress, parsePrefix, prefixToMask } from '../core/addressing';
import { isLinkLocal, isValidIpv6, normaliseIpv6, parseIpv6Prefix } from '../core/ipv6';
import type { Device } from '../devices/device';
import { IpDevice, type ConnectResult } from '../devices/ip-device';
import { Pc } from '../devices/pc';
import { CliSession } from './session';
import { windowsTool } from './windows-tools';
import { mcastCommand } from './pc-multicast';
import { finished, runToEnd, type ShellJob } from './job';
import { pathping, windowsPingJob, windowsTraceJob, type WindowsPing } from './ping';
import { rasdial, remoteAdapters, vpnCommand } from './pc-remote';
import { arpCommand, dashed, getMac, hostShow, netstatCommand, routeCommand, routePrint, systemInfo, taskList, windowsVersion } from './host-commands';
import { Interaction, SessionLink, beginLogin, parseSsh, type Shell } from './remote';
import { SECURITY_LABEL } from '../wireless/wifi';
import type { DnsMessage, DnsRecord, DnsType } from '../core/frames';
import { trafficCommand } from '../services/traffic';
import { DNS_TYPES, RCODE_TEXT, canonicalName, formatRecord, reverseName, soaBlock } from '../services/dns';

const PING_USAGE = `Usage: ping [-t] [-n count] [-l size] [-f] [-i TTL] [-v TOS] [-w timeout] target_name

Options:
    -t             Ping the specified host until stopped (Ctrl+C).
    -n count       Number of echo requests to send.
    -l size        Send buffer size.
    -f             Set Don't Fragment flag in packet (IPv4-only).
    -i TTL         Time To Live.
    -v TOS         Type Of Service: 184 is DSCP EF.
    -w timeout     Timeout in milliseconds to wait for each reply.`;

const PC_HELP = `Available commands:
  show ?                                 OneNetLab utility: show arp, ip, ip route, interfaces, dns, dhcp ...
  hostname | whoami | ver | systeminfo | tasklist | taskkill /PID <n> | getmac [/v] | set | date /t | time /t | cls
  shutdown /r                            Restart this computer
  ftp <host> | tftp -i <host> get|put <file>   Copy files with a server
  nbtstat -n | -a <host>                 NetBIOS names
  Test-NetConnection <host> [-Port n] | Resolve-DnsName <name> | Get-NetIPAddress | Get-NetIPConfiguration   (PowerShell)
  route print | route add <net> mask <mask> <gateway> | route delete <net>
  dir | cd | md | rd | type | echo text > file | copy | move | ren | del
  net share | net view \\\\host | net use Z: \\\\host\\share | net use Z: /delete
  ipconfig [/all]                        Show the IP configuration
  ipconfig <ip> <mask|/len> [gateway] [dns]   Set a static IP address (Packet Tracer style)
  ipconfig /renew                        Get an address from DHCP
  ipconfig /release                      Give the DHCP address back
  ipconfig /displaydns                   Show cached records and remaining TTL
  ipconfig /flushdns                     Clear the DNS resolver cache
  netsh interface ip show config | show dns
  netsh interface ip set dns Ethernet0 static <ip> | dhcp   Set the DNS server
  nslookup [-type=A|AAAA|CNAME|MX|NS|PTR|SOA] <name|ip> [server]   Ask a DNS server
  ipv6config                             Show the IPv6 configuration
  ipv6config <ipv6>/<len> [gateway]      Set a static IPv6 address
  ipv6config autoconfig                  Get an IPv6 address with SLAAC
  ping [-t] [-n count] [-l size] [-i ttl] [-f] [-w ms] [-v tos] <host>   Send ICMP echo requests
  tracert [-d] [-h hops] <host>          Trace the route to a host
  pathping <host>                        Loss and delay to every hop on the way
  arp -a [ip]                            Show the ARP cache
  arp -d [ip] | arp -s <ip> <mac>        Remove entries, or add a static one
  telnet <host> [port]                   Open a telnet session (or a TCP connection to a port)
  ssh -l <user> <host>                   Open an SSH session
  curl [-Ivk] <url> | wget <url>              Fetch a web page (tests TCP 80 or 443)
  certreq -enroll [-site <name>] [-san <a,b>] <url> "CN=..."  Ask a certificate authority for a certificate
  certutil -store My                       Certificates of this computer
  certutil -store | -addstore | -delstore Root ["CN=..."]   Certificate authorities this computer trusts
  rasdial "Broadband Connection" <user> <password> | rasdial /disconnect   Dial a provider with PPPoE
  vpn list | add | connect | status | disconnect | remove   Company VPN (vpn /? for details)
  netstat -an | -r | -s | -e             Connections, routes, protocol or interface statistics
  (<host> is an IPv4 or IPv6 address, or a name the DNS server resolves)
  arpspoof <ip> [-n count]               Lab attack tool: gratuitous ARP claiming <ip> (ARP poisoning)
  fake_router6 <prefix>/64               Lab attack tool: rogue IPv6 router advertisement
  flood broadcast|multicast|unicast [-n count]   Lab traffic generator: count frames in one second (default 1000)
  mcast join <group> [source] | leave <group>    Listen to a multicast group (IGMP)
  mcast send <group> [-n count] [-i ttl]         Send a test stream to a group (10 packets, TTL 32)
  mcast show                             Groups joined, and what arrived
  traffic add <name> <ip> rate <kbps> [dscp <v>] [udp|tcp <port>] [size <bytes>] [burst <on-ms> <off-ms>]
  traffic [delete <name> | clear]        List or remove this host's traffic flows
  traffic run [seconds]                  Run every host's flows at once: rates, loss, delay and jitter`;

/** A label dotted out to Windows' fixed column, then the value. */
function dottedRow(label: string, value: string): string {
  let out = label;
  while (out.length < 34) out += out.length % 2 === 0 && out.length !== label.length + (label.endsWith('Suffix') ? 0 : -1) ? '.' : ' ';
  return `   ${out}: ${value}`;
}

const WIFI_HELP = `
Wi-Fi (laptops):
  netsh lan add profile user=<name> password=<password>   Log in to a wired port with 802.1X
  netsh lan show interfaces | show profiles | reconnect | delete profile
  netsh wlan show networks               WLANs in range
  netsh wlan connect ssid=<ssid> key=<passphrase>
  netsh wlan connect ssid=<ssid> user=<name> password=<password>   (WPA2-Enterprise)
  netsh wlan show interfaces             Connection state, SSID, BSSID and channel
  netsh wlan disconnect                  Leave the network`;

/** A Windows-flavoured command prompt for PCs, close to Packet Tracer's. */
export class PcShell implements Shell {
  readonly io = new Interaction();
  private lookup?: { type?: DnsType; server?: string };

  /** `set`. */
  private readonly env = new Map([['OS', 'Windows_NT'], ['PATH', 'C:\\Windows\\system32;C:\\Windows'], ['USERNAME', 'Admin'], ['HOMEDRIVE', 'C:'], ['TEMP', 'C:\\Temp']]);

  private readonly drive: DriveCommands;
  constructor(readonly pc: Pc) { this.drive=new DriveCommands(pc.shares); }

  get prompt(): string {
    if (this.lookup) return '> ';
    return this.io.prompt ?? this.drive.cwd+'>';
  }

  get masked(): boolean {
    return this.io.masked;
  }

  get instantHelp(): boolean {
    return this.io.remote !== undefined && this.io.instantHelp;
  }

  /** The command prompt has no Tab completion of its own; inside telnet or SSH the far end completes. */
  complete(line: string): string | undefined {
    return this.io.complete(line);
  }

  drain(): string {
    return this.io.drain();
  }

  /** The telnet client here has no escape sequence: Ctrl+Shift+6 and x go to the device logged into, which may have gone further. */
  suspend(): boolean {
    return this.io.remote?.shell.suspend?.() ?? false;
  }

  get composing(): boolean {
    return Boolean(this.io.remote?.shell.composing);
  }

  /** The window was closed: so are its connections. */
  hangUp(): void {
    this.io.hangUp();
  }

  /** Commands typed in this window, for `show history`. */
  readonly history: string[] = [];

  execute(line: string): string {
    if (!this.io.active && !this.lookup && line.trim()) {
      this.history.push(line.trim());
      if (this.history.length > 256) this.history.shift();
    }
    const out = guarded(() => (this.io.active ? this.io.execute(line) : this.lookup ? this.lookupCommand(line.trim()) : this.run(line)));
    this.pc.network?.converge();
    return out;
  }

  protected run(line: string): string {
    const [cmd = '', ...args] = line.trim().split(/\s+/);
    switch (cmd.toLowerCase()) {
      case '':
        return '';
      case '?':
      case 'help':
        return this.pc.wifi ? PC_HELP + WIFI_HELP : PC_HELP;
      case 'hostname':
        return this.pc.hostname;
      case 'cls':
      case 'clear':
        return '\x1b[2J\x1b[H\x1b[3J';
      case 'getmac':
        return getMac(this.pc, args.some((a) => /^[-/]v$/i.test(a)));
      case 'route':
        return routeCommand(this.pc, args);
      case 'ver':
        return windowsVersion();
      case 'systeminfo':
        return systemInfo(this.pc);
      case 'tasklist':
        return taskList(this.pc);
      case 'show':
      case 'sh':
        return hostShow(this.pc, args, this.history);
      case 'netsh':
        return this.netsh(args);
      case 'ipconfig':
        return this.ipconfigCommand(args);
      case 'certreq':
        return this.certreq(line);
      case 'certutil':
        return this.certutil(line);
      case 'rasdial':
        return rasdial(this.pc, line.trim());
      case 'vpn':
        return vpnCommand(this.pc, line.trim());
      case 'nslookup':
        return this.nslookup(args);
      case 'ipv6config':
        return this.ipv6config(args);
      case 'ping':
        return this.ping(args);
      case 'tracert':
      case 'traceroute':
        return this.tracert(args);
      case 'pathping':
        return this.pathping(args);
      case 'arp':
        return arpCommand(this.pc, args);
      case 'telnet':
        return this.telnet(args);
      case 'ssh':
        return this.ssh(args);
      case 'wget':
      case 'curl':
        return this.curl(args);
      case 'netstat':
        return this.netstat(args);
      case 'arpspoof':
        return this.arpspoof(args);
      case 'fake_router6':
        return this.fakeRouter6(args);
      case 'mcast':
        return mcastCommand(this.pc, args);
      case 'flood':
        return this.flood(args);
      case 'traffic':
        return trafficCommand(this.pc, args);
      default:
        return (this.windows ? windowsTool({ pc: this.pc, io: this.io, drive: this.drive, env: this.env, host: (n) => this.host(n) }, cmd.toLowerCase(), args) : undefined) ?? (this.pc.hasDesktop ? this.drive.run(line) : undefined) ?? this.unknown(cmd);
    }
  }

  /** Whether this prompt is a Windows one. */
  protected readonly windows: boolean = true;

  protected unknown(cmd: string): string {
    return `'${cmd}' is not recognized as an internal or external command,\noperable program or batch file.`;
  }

  private ipconfigCommand(args: string[]): string {
    const option=args[0]?.toLowerCase();
    if (!option) return this.ipconfig(false);
    const flag='/'+option.replace(/^[-/]/,'');
    if(flag==='/?'||flag==='/help')return 'ipconfig [/all | /release | /renew | /flushdns | /displaydns] [adapter]';
    if((flag==='/renew'||flag==='/release') && args[1]){
      const requested=args.slice(1).join(' ').replaceAll('"','').toLowerCase();
      if(![this.pc.nic.name.toLowerCase(),this.pc.wifi?'wi-fi':'ethernet','*'].includes(requested))return 'No adapter is in the state permissible for this operation.';
    }
    if (flag === '/all') return this.ipconfig(true);
    if (flag === '/renew') {
      this.pc.renew();
      this.pc.network?.run();
      if (this.pc.dhcpState !== 'bound') {
        return `${this.ipconfig(false)}\nAn error occurred while renewing interface ${this.pc.nic.name} : unable to contact your DHCP server. Request has timed out.`;
      }
      return this.ipconfig(false);
    }
    if (flag === '/displaydns') return this.pc.dnsCache().map(r =>
      `Record Name . . . . . : ${r.name}\nTime To Live  . . . . : ${r.ttl}\n${isValidIp(r.address) ? 'A' : 'AAAA'} Record : ${r.address}`
    ).join('\n\n') || 'DNS Resolver Cache is empty.';
    if (flag === '/flushdns') {
      this.pc.flushDns();
      return '\nWindows IP Configuration\n\nSuccessfully flushed the DNS Resolver Cache.\n';
    }
    if (flag === '/release') {
      this.pc.release();
      this.pc.network?.run();
      return this.ipconfig(false);
    }
    return this.setIp(args);
  }

  // ---------------------------------------------------------------- Wi-Fi

  private netsh(args: string[]): string {
    const wifi = this.pc.wifi;
    const [ctx, verb, ...rest] = args.map((a, i) => (i < 2 ? a.toLowerCase() : a));
    if (ctx === 'interface' && (verb === 'ip' || verb === 'ipv4') && rest[0]?.toLowerCase() === 'show') {
      const option = rest[1]?.toLowerCase();
      if (option === 'config' || option === 'address' || option === 'addresses') return this.netshConfig();
      if (option === 'route') return routePrint(this.pc);
      if (option === 'neighbors') return arpCommand(this.pc, ['-a']);
      if (option === 'interfaces') return hostShow(this.pc, ['interfaces'], []);
      if (option === 'dns' || option === 'dnsservers') return 'DNS Servers: ' + (this.pc.dnsServer ?? 'None');
    }
    if (ctx === 'interface') return this.netshDns(args);
    if (ctx === 'lan') return this.netshLan(verb, rest);
    if (ctx !== 'wlan') return 'The following command was not found: netsh ' + args.join(' ');
    if (!wifi) return 'There is no wireless interface on the system.';
    if (verb === 'show' && rest[0]?.toLowerCase() === 'networks') return this.networks();
    if (verb === 'show' && rest[0]?.toLowerCase() === 'interfaces') return this.wifiStatus();
    if (verb === 'disconnect') {
      wifi.disconnect();
      this.pc.network?.run();
      return 'Disconnection request was completed successfully for interface "Wireless0".';
    }
    if (verb === 'connect') {
      const opts: Record<string, string> = {};
      for (const a of rest) {
        const at = a.indexOf('=');
        if (at > 0) opts[a.slice(0, at).toLowerCase()] = a.slice(at + 1);
      }
      const ssid = opts.ssid ?? opts.name;
      if (!ssid) return 'Usage: netsh wlan connect ssid=<ssid> [key=<passphrase>] [user=<name> password=<password>]';
      wifi.connect({ ssid, key: opts.key, username: opts.user, password: opts.password });
      this.pc.network?.run();
      if (wifi.connected) return 'Connection request was completed successfully.';
      const reason = wifi.reason ?? 'The access point did not answer.';
      if (wifi.state !== 'disconnected') wifi.disconnect();
      return `Unable to connect to "${ssid}". ${reason}`;
    }
    return 'Usage: netsh wlan show networks | show interfaces | connect ssid=<ssid> ... | disconnect';
  }

  private networks(): string {
    const seen = new Map<string, { auth: string; cipher: string; bssids: string[] }>();
    for (const b of this.pc.wifi!.scanAll()) {
      const name = b.wlan.hidden ? '' : b.wlan.ssid;
      const entry = seen.get(name) ?? { ...SECURITY_LABEL[b.wlan.security], bssids: [] };
      entry.bssids.push(`${b.radio.mac} (${b.apName}, channel ${b.channel})`);
      seen.set(name, entry);
    }
    const lines = ['', `Interface name : ${this.pc.nic.name}`, `There are ${seen.size} networks currently visible.`];
    let n = 0;
    for (const [ssid, e] of seen) {
      lines.push('', `SSID ${++n} : ${ssid}`, '    Network type            : Infrastructure', `    Authentication          : ${e.auth}`, `    Encryption              : ${e.cipher}`);
      e.bssids.forEach((b, k) => lines.push(`    BSSID ${k + 1}                 : ${b}`));
    }
    return lines.join('\n');
  }

  private wifiStatus(): string {
    const w = this.pc.wifi!;
    const lines = ['', 'There is 1 interface on the system:', '', `    Name                   : ${this.pc.nic.name}`, `    Physical address       : ${this.pc.nic.mac}`, `    State                  : ${w.connected ? 'connected' : w.state === 'disconnected' ? 'disconnected' : 'authenticating'}`];
    if (w.connected && w.bss) {
      lines.push(
        `    SSID                   : ${w.bss.wlan.ssid}`,
        `    BSSID                  : ${w.bss.radio.mac}`,
        `    Authentication         : ${SECURITY_LABEL[w.bss.wlan.security].auth}`,
        `    Cipher                 : ${SECURITY_LABEL[w.bss.wlan.security].cipher}`,
        `    Radio type             : ${w.bss.radio.name.endsWith('0') ? '802.11n' : '802.11ac'}`,
        `    Channel                : ${w.bss.channel}`,
        `    Access point           : ${w.bss.apName}`,
      );
    } else if (w.reason) lines.push(`    Last error             : ${w.reason}`);
    return lines.join('\n');
  }

  /** Laid out like Windows: one block per adapter, labels dotted out to a fixed column. */
  private ipconfig(all: boolean): string {
    const pc = this.pc;
    const { nic } = pc;
    const row = dottedRow;
    const suffix = pc.dnsSuffix ?? pc.lease?.domain ?? '';
    const out = ['', 'Windows IP Configuration', ''];
    if (all) out.push(row('Host Name', pc.hostname), row('Primary Dns Suffix', suffix), row('IP Routing Enabled', 'No'), '');
    out.push(`${pc.wifi ? 'Wireless LAN' : 'Ethernet'} adapter ${nic.name}:`, '');
    if (!nic.isUp) out.push(row('Media State', 'Media disconnected'));
    out.push(row('Connection-specific DNS Suffix', suffix));
    if (all) out.push(row('Physical Address', dashed(nic.mac)), row('DHCP Enabled', pc.dhcp ? 'Yes' : 'No'), row('Autoconfiguration Enabled', 'Yes'));
    const preferred = all ? '(Preferred)' : '';
    for (const a of pc.ipv6.globals(nic)) out.push(row('IPv6 Address', `${a.address.toLowerCase()}${preferred}`));
    out.push(row('Link-local IPv6 Address', `${pc.ipv6.linkLocal(nic).toLowerCase()}${preferred}`));
    if (nic.ip) out.push(row(pc.apipa ? 'Autoconfiguration IPv4 Address' : 'IPv4 Address', `${nic.ip.address}${preferred}`), row('Subnet Mask', prefixToMask(nic.ip.prefix)));
    // Windows lists the IPv6 gateway first, with the IPv4 one underneath.
    const gateways = [pc.gateway6?.toLowerCase(), pc.defaultGateway].filter((g): g is string => !!g);
    out.push(row('Default Gateway', gateways[0] ?? ''), ...gateways.slice(1).map((g) => `${' '.repeat(39)}${g}`));
    if (all) {
      if (pc.lease?.serverId) out.push(row('DHCP Server', pc.lease.serverId));
      if (pc.dnsServer) out.push(row('DNS Servers', pc.dnsServer));
    }
    out.push(...remoteAdapters(pc, row, all));
    return [...out, ''].join('\n');
  }

  /** `netsh interface ip show config`. */
  /** The wired 802.1X profile. Windows keeps it in an XML file; the simulator takes the account itself. */
  private netshLan(verb: string | undefined, rest: string[]): string {
    const { pc } = this;
    const what = rest[0]?.toLowerCase();
    const opts = Object.fromEntries(rest.filter((x) => x.includes('=')).map((x) => [x.slice(0, x.indexOf('=')).toLowerCase(), x.slice(x.indexOf('=') + 1)]));
    if (verb === 'add' && what === 'profile') {
      if (!opts.user || !opts.password) return 'Usage: netsh lan add profile user=<name> password=<password>';
      pc.setWiredProfile({ username: opts.user, password: opts.password });
      pc.network?.run();
      return `The profile was added successfully on the interface ${pc.nic.name}.`;
    }
    if (verb === 'delete' && what === 'profile') {
      pc.setWiredProfile(undefined);
      pc.network?.run();
      return `The profile was deleted successfully on the interface ${pc.nic.name}.`;
    }
    if (verb === 'reconnect') {
      if (pc.wiredProfile) pc.setWiredProfile(pc.wiredProfile);
      pc.network?.run();
      return 'Request to reconnect has been sent successfully.';
    }
    if (verb === 'show' && what === 'profiles') return pc.wiredProfile ? `Profile on interface ${pc.nic.name}\n${'='.repeat(55)}\nApplied: User Profile\n    802.1X            : Enabled\n    802.1X            : Enforced\n    EAP type          : Microsoft: Protected EAP (PEAP)\n    User name         : ${pc.wiredProfile.username}` : `There is no profile on interface ${pc.nic.name}.`;
    if (verb === 'show' && what === 'interfaces') {
      const state = !pc.nic.isUp ? 'Network cable unplugged.' : !pc.wiredProfile || pc.wiredState === 'none' ? 'Connected. Network does not support authentication.' : pc.wiredState === 'authenticated' ? 'Connected. Authentication succeeded.' : pc.wiredState === 'failed' ? 'Connected. Authentication failed.' : 'Authenticating.';
      return ['There is 1 interface on the system:', '', `    Name             : ${pc.nic.name}`, `    Physical Address : ${pc.nic.mac.replace(/\./g, '').replace(/(..)(?=.)/g, '$1-').toUpperCase()}`, `    State            : ${state}`].join('\n');
    }
    return 'Usage: netsh lan show interfaces|profiles, netsh lan add profile user=<name> password=<password>, netsh lan delete profile, netsh lan reconnect';
  }

  private netshConfig(): string {
    const { pc } = this;
    const { ip } = pc.nic;
    const row = (label: string, value: string) => `    ${label.padEnd(38)}${value}`;
    return ['', `Configuration for interface "${pc.nic.name}"`, row('DHCP enabled:', pc.dhcp ? 'Yes' : 'No'), ...(ip ? [row('IP Address:', ip.address), row('Subnet Prefix:', `${networkAddress(ip.address, ip.prefix)}/${ip.prefix} (mask ${prefixToMask(ip.prefix)})`)] : []), ...(pc.defaultGateway ? [row('Default Gateway:', pc.defaultGateway)] : []), row(pc.dhcp ? 'DNS servers configured through DHCP:' : 'Statically Configured DNS Servers:', pc.dnsServer ?? 'None')].join('\n');
  }

  private setIp(args: string[]): string {
    // Accept "ipconfig 10.0.0.5 255.255.255.0 10.0.0.1" and "ipconfig 10.0.0.5/24 10.0.0.1".
    let [address = '', mask, gateway, dns] = args;
    if (address.includes('/')) [address = '', mask, gateway, dns] = [address.split('/')[0]!, address.split('/')[1], args[1], args[2]];
    if (!isValidIp(address) || !mask) return 'Invalid Command.';
    if (gateway && !isValidIp(gateway)) return 'Invalid gateway address.';
    if (dns && !isValidIp(dns)) return 'Invalid DNS server address.';
    try {
      this.pc.configure(address, parsePrefix(mask), gateway);
    } catch (err) {
      return (err as Error).message;
    }
    if (dns) this.pc.dnsServer = dns;
    return '';
  }

  private ipv6config(args: string[]): string {
    const pc = this.pc;
    const [first, gateway] = args;
    if (first && /^\/?auto/i.test(first)) {
      pc.autoconfigureIpv6();
      pc.network?.run();
      // The advertisement may send the PC to DHCPv6 instead: ask now, not at the next round.
      pc.dhcp6.tick();
      pc.network?.run();
      if (!pc.ipv6.globals(pc.nic).length) return pc.gateway6 ? 'A router answered, but no DHCPv6 server gave an address. Only the link-local address is configured.' : 'No router advertisement received. Only the link-local address is configured.';
    } else if (first) {
      let parsed: { address: string; prefix: number };
      try {
        parsed = parseIpv6Prefix(first);
      } catch {
        return 'Invalid Command.';
      }
      if (isLinkLocal(parsed.address)) return 'Use a global or unique local address; the link-local address is automatic.';
      if (gateway && !isValidIpv6(gateway)) return 'Invalid gateway address.';
      pc.configureIpv6(parsed.address, parsed.prefix, gateway);
      return '';
    }
    const v6 = pc.nic.ipv6!;
    const lines = ['', `${pc.wifi ? 'Wireless LAN' : 'Ethernet'} adapter ${pc.nic.name}:`, ''];
    const lease = pc.dhcp6.leases.get(pc.nic);
    lines.push(dottedRow('IPv6 Configuration', v6.autoconfig ? `Automatic (${lease?.address ? 'DHCPv6' : lease ? 'SLAAC + DHCPv6 options' : 'SLAAC'})` : 'Static'));
    for (const a of v6.addresses) lines.push(dottedRow('IPv6 Address', `${a.address}/${a.prefix}${a.duplicate ? ' (Duplicate)' : ''}`));
    for (const d of lease?.dns ?? []) lines.push(dottedRow('DNS Servers', d));
    lines.push(dottedRow('Link-local IPv6 Address', pc.ipv6.linkLocal(pc.nic)), dottedRow('Default Gateway', pc.gateway6 ?? ''), '');
    return lines.join('\n');
  }

  /** Reads Windows' ping options, or says what is wrong with them. */
  private pingOptions(args: string[]): { target?: string; o: WindowsPing; v6?: boolean } | string {
    const o: WindowsPing = {};
    let target: string | undefined;
    for (let k = 0; k < args.length; k++) {
      const a = args[k]!;
      if (!/^[-/][a-z46]$/i.test(a)) {
        target = a;
        continue;
      }
      const flag = a[1]!.toLowerCase();
      const value = (max: number, min = 0): number | string => {
        const raw = args[++k];
        if (raw === undefined) return `Value must be supplied for option -${flag}.`;
        const n = Number(raw);
        return Number.isInteger(n) && n >= min && n <= max ? n : `Bad value for option -${flag}, valid range is from ${min} to ${max}.`;
      };
      let v: number | string | undefined;
      switch (flag) {
        case 't':
          o.forever = true;
          break;
        case 'f':
          o.df = true;
          break;
        case 'a':
        case '4':
        case '6':
          break;
        case 'n':
          v = value(4294967295, 1);
          if (typeof v === 'number') o.count = v;
          break;
        case 'l':
          v = value(65500);
          if (typeof v === 'number') o.bytes = v;
          break;
        case 'i':
          v = value(255, 1);
          if (typeof v === 'number') o.ttl = v;
          break;
        case 'w':
          v = value(600_000, 1);
          if (typeof v === 'number') o.timeoutMs = v;
          break;
        case 'v':
          // Windows' -v sets the whole ToS byte; the DSCP is its top six bits.
          v = value(255);
          if (typeof v === 'number') o.dscp = v >> 2;
          break;
        default:
          return `Bad option ${a}.\n\n${PING_USAGE}`;
      }
      if (typeof v === 'string') return v;
    }
    return { target, o };
  }

  private ping(args: string[]): string {
    const parsed = this.pingOptions(args);
    if (typeof parsed === 'string') return parsed;
    if (!parsed.target) return PING_USAGE;
    const host = this.host(parsed.target);
    if (!host) return `Ping request could not find host ${parsed.target}. Please check the name and try again.`;
    return this.launch(this.pingJob(host, parsed.o), parsed.o.forever);
  }

  protected pingJob(host: { address: string; name?: string }, o: WindowsPing): ShellJob {
    return windowsPingJob(this.pc, host.address, host.name, o);
  }

  private tracert(args: string[]): string {
    let maxHops = 30;
    let timeoutMs: number | undefined;
    let target: string | undefined;
    for (let k = 0; k < args.length; k++) {
      const a = args[k]!.toLowerCase();
      if (a === '-d' || a === '-n' || a === '-4' || a === '-6') continue;
      if (a === '-h' || a === '-m' || a === '-w') {
        const n = Number(args[++k]);
        if (!Number.isInteger(n) || n < 1 || n > (a === '-w' ? 60_000 : 255)) return `Bad value for option ${a}.`;
        if (a === '-w') timeoutMs = n;
        else maxHops = n;
      } else target = args[k];
    }
    if (!target) return 'Usage: tracert [-d] [-h maximum_hops] [-w timeout] target_name';
    const host = this.host(target);
    if (!host) return `Unable to resolve target system name ${target}.`;
    return this.launch(this.traceJob(host, { maxHops, timeoutMs }));
  }

  protected traceJob(host: { address: string; name?: string }, o: { maxHops: number; timeoutMs?: number }): ShellJob {
    return windowsTraceJob(this.pc, host.address, host.name, o);
  }

  private pathping(args: string[]): string {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) return 'Usage: pathping target_name';
    const host = this.host(target);
    if (!host) return `Unable to resolve target system name ${target}.`;
    return pathping(this.pc, host.address, host.name);
  }

  /** Hands a job to the terminal when it can show output as it arrives; otherwise runs it to the end. */
  protected launch(job: ShellJob, endless = false): string {
    if (this.onJob) {
      this.onJob(job);
      return '';
    }
    // Without a terminal nobody can press Ctrl+C, so `ping -t` stops after four echoes.
    return endless ? runToEnd(job, 4) : runToEnd(job).replace(/\n$/, '');
  }

  private onJob?: (job: ShellJob) => void;

  /** A PC does not page; a telnet or SSH session it opened does. */
  get pageLength(): number {
    return this.io.pageLength ?? 0;
  }

  start(line: string): ShellJob {
    let job: ShellJob | undefined;
    this.onJob = (j) => (job = j);
    try {
      const out = this.execute(line);
      return job ?? finished(out);
    } finally {
      this.onJob = undefined;
    }
  }

  protected connect(dst: string, port: number) {
    const result = this.pc.connect(dst, port);
    this.pc.network?.run();
    return result;
  }

  private telnet(args: string[]): string {
    const [name, p = '23'] = args;
    const port = Number(p);
    if (!name || !Number.isInteger(port) || port < 1 || port > 65535) return 'Usage: telnet <host> [port]';
    const dst = this.host(name)?.address;
    if (!dst) return `Connecting To ${name}...Could not open connection to the host, on port ${port}: Connect failed`;
    if (!isValidIp(dst) && !isValidIpv6(dst)) return 'Usage: telnet <host> [port]';
    const r = this.connect(dst, port);
    if (r.status === 'open' && port === 23) return `Trying ${dst} ...Open${this.login(dst, 'telnet', undefined, r)}`;
    if (r.status === 'open') {
      new SessionLink(this.pc, r, 'telnet').closeFromServer();
      return `Trying ${dst} ...Open\n\n[Connection to ${dst} closed by foreign host]`;
    }
    return `Trying ${dst} ...\n% Connection ${r.status === 'refused' ? 'refused by remote host' : 'timed out; remote host not responding'}`;
  }

  private ssh(args: string[]): string {
    const { user, host: name } = parseSsh(args);
    if (!user || !name) return 'Usage: ssh -l <username> <host>';
    const host = this.host(name)?.address;
    if (!host || (!isValidIp(host) && !isValidIpv6(host))) return `ssh: Could not resolve hostname ${name}: No such host is known.`;
    const r = this.connect(host, 22);
    if (r.status === 'open') return this.login(host, 'ssh', user, r);
    return `% Connection ${r.status === 'refused' ? 'refused by remote host' : 'timed out; remote host not responding'}`;
  }

  private login(host: string, protocol: 'ssh' | 'telnet', user: string | undefined, conn: ConnectResult): string {
    return beginLogin(this.io, this.pc, host, protocol, user, (device, privilege, name, place) => new CliSession(device, { remote: true, privilege, user: name, place }), conn);
  }

  protected curl(args: string[]): string {
    const flags = args.filter(a => a.startsWith('-')).join('');
    const url = args.find(a => !a.startsWith('-')) ?? '';
    const r = this.pc.web.fetch(url, { head: flags.includes('I'), insecure: flags.includes('k') });
    if (!r.response) return 'curl: ' + r.error;
    const verbose = flags.includes('v');
    const prefix = verbose ? `* Connected to ${r.ip}\n> ${r.request?.trim()}\n` : '';
    const headers = verbose || /[Ii]/.test(flags) ? r.response.headers + '\r\n\r\n' : '';
    return prefix + headers + r.response.body;
  }

  /** The "Trusted Root" store: a company CA has to be in it before HTTPS a firewall reads opens without a warning. */
  private certreq(line: string): string {
    const m = /^certreq(?:\.exe)?\s+-enroll(?:\s+-site\s+(\S+))?(?:\s+-san\s+(\S+))?\s+(http:\/\/\S+)\s+"?(CN=[^"]{1,120})"?\s*$/i.exec(line.trim());
    if (!m) return 'Usage:\n  certreq -enroll [-site <web site>] [-san <name,address,...>] http://<authority> "CN=<name>"\nWithout -site the certificate is for the user, to log in to a VPN.';
    const result = this.pc.web.enroll(m[3]!, m[4]!, { ...(m[1] ? { site: m[1].toLowerCase() } : {}), ...(m[2] ? { san: m[2].split(',') } : {}) });
    if (result === 'granted') return `Certificate issued for ${m[4]}.\nCertReq: The certificate is installed.`;
    if (result === 'pending') return 'Certificate request sent.\nCertReq: The request is pending: an administrator of the authority has to grant it. Run the same command again after that.';
    return `CertReq: The request failed: ${result}`;
  }

  private certutil(line: string): string {
    if (/^certutil(?:\.exe)?\s+-store\s+my\s*$/i.test(line.trim())) {
      const own = [...this.pc.pki.trustpoints.values()].flatMap((t) => t.certificate ?? []);
      return ['my "Personal"', ...own.map((c, k) => `================ Certificate ${k} ================\nSerial Number: ${c.serial.toString(16).padStart(8, '0')}\nIssuer: ${c.issuer}\nSubject: ${c.subject}\nNotAfter: ${new Date(c.to).toISOString().slice(0, 10)}\nCert Hash(sha256): ${fingerprint(c).toLowerCase()}`), 'CertUtil: -store command completed successfully.'].join('\n');
    }
    const m = /^certutil(?:\.exe)?\s+(?:-f\s+)?-(store|addstore|delstore)\s+root(?:\s+"?([^"]+?)"?)?\s*$/i.exec(line.trim());
    if (!m) return 'Usage:\n  certutil -store Root                     Authorities this computer trusts\n  certutil -addstore Root "<CN=...>"       Trust the authority of a certificate met while browsing\n  certutil -delstore Root "<CN=...>"       Stop trusting it';
    const { web } = this.pc;
    const verb = m[1]!.toLowerCase();
    const done = `CertUtil: -${verb} command completed successfully.`;
    if (verb === 'store') return ['Root "Trusted Root Certification Authorities"', ...[...web.trusted].map(([id, name], k) => `================ Certificate ${k} ================\nIssuer: ${name}\nCert Hash(sha1): ${id.toLowerCase()}`), done].join('\n');
    const name = m[2] ?? '';
    if (verb === 'addstore') {
      const added = web.trust(name);
      return added ? `Root "Trusted Root Certification Authorities"\nCertificate "${added}" added to store.\n${done}` : `CertUtil: -addstore command FAILED: 0x80070002\nNo certificate signed by "${name}" has been seen on this computer yet: open an HTTPS site first.`;
    }
    return web.distrust(name) ? `Root "Trusted Root Certification Authorities"\nDeleting Certificate "${name}"\n${done}` : 'CertUtil: -delstore command FAILED: 0x80090011 NTE_NOT_FOUND';
  }

  /**
   * One HTTP exchange on an open connection: the request, the response (sent from the server's
   * side of the connection when it is tracked there), then the client closes.
   */
  protected http(r: ConnectResult, request: string, response: string): void {
    const app = r.port === 443 ? 'https' : 'http';
    const c = r.conn;
    const sealed = app === 'https';
    const [ours, theirs] = [this.pc.web.session('client'), this.pc.web.session('server')];
    if (sealed) this.pc.tcpSend(r, { app, tls: 'ClientHello', text: `ClientHello ${r.destination}`, share: ours.share });
    else this.pc.tcpSend(r, { app, text: request });
    this.pc.network?.run();
    const server = c && [...(this.pc.network?.devices.values() ?? [])].find((d): d is IpDevice => d instanceof IpDevice && d.answersTo(c.remote));
    const tcb = c && server?.tcp.find(c.remote, c.remotePort, c.local, c.localPort);
    if (server && tcb && sealed) {
      server.tcpSend(tcb, { app, tls: 'ServerHello', text: 'ServerHello', share: theirs.share });
      this.pc.network?.run();
      // On the way a firewall may have put its own share in place of either; neither end can tell from here.
      ours.finish(theirs.share);
      theirs.finish(ours.share);
      this.pc.tcpSend(r, ours.seal({ app, text: request }));
      this.pc.network?.run();
      server.tcpSend(tcb, theirs.seal({ app, text: response }));
    } else if (server && tcb) server.tcpSend(tcb, { app, text: response });
    this.pc.network?.run();
    this.pc.tcpClose(r);
  }

  /** `netstat -an`: TCP connections and listening ports (Windows layout). */
  protected netstat(args: string[]): string {
    return netstatCommand(this.pc, args);
  }

  /** An address typed as is, or a name looked up through the PC's DNS server. */
  protected host(arg: string | undefined): { address: string; name?: string } | undefined {
    const address = target(arg);
    if (address) return { address };
    if (!arg || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.?$/i.test(arg) || /^[\d.]+$/.test(arg)) return undefined;
    const r = this.pc.resolveName(arg);
    return r.address ? { address: r.address, name: r.fqdn } : undefined;
  }

  /** `netsh interface ip set dns "Ethernet0" static 192.168.1.100` (or `dhcp`). */
  private netshDns(args: string[]): string {
    const words = args.map((a) => a.toLowerCase().replace(/^name=/, '').replace(/"/g, ''));
    const at = words.findIndex((w) => w === 'static' || w === 'source=static' || w === 'dhcp' || w === 'source=dhcp');
    if (!(words[1] === 'ip' || words[1] === 'ipv4') || words[2] !== 'set') return `The following command was not found: netsh ${args.join(' ')}`;
    if (!['dns', 'dnsservers'].includes(words[3] ?? '') || at < 0) return 'Usage: netsh interface ip set dns Ethernet0 static <ip> | dhcp';
    if (words[at]!.endsWith('dhcp')) {
      this.pc.dnsServer = this.pc.lease?.dns;
      return '';
    }
    const server = args[at + 1]?.replace(/^(addr|address)=/i, '');
    if (!server || !isValidIp(server)) return 'The parameter is incorrect.';
    this.pc.dnsServer = server;
    return '';
  }

  /** Windows nslookup: names the server (by a reverse lookup of its address), then asks the question. */
  private lookupCommand(line: string): string {
    const session = this.lookup!;
    if (/^exit$/i.test(line)) { this.lookup = undefined; return ''; }
    if (!line) return '';
    if (/^(help|\?)$/i.test(line)) return 'name [server] | set type=A|AAAA|CNAME|MX|NS|PTR|SOA | server <ip> | exit';
    const set = /^set\s+(?:type|q|querytype)=(\w+)$/i.exec(line);
    if (set) {
      const type = set[1]!.toUpperCase() as DnsType;
      if (!DNS_TYPES.includes(type)) return 'unknown query type: ' + type;
      session.type = type;
      return '';
    }
    const server = /^server\s+(\S+)$/i.exec(line);
    if (server) {
      if (!isValidIp(server[1]!)) return 'Invalid DNS server address.';
      session.server = server[1];
      return 'Default Server: ' + session.server;
    }
    const args = line.split(/\s+/);
    if (session.server && args.length === 1) args.push(session.server);
    if (session.type) args.unshift('-type=' + session.type);
    return this.nslookup(args);
  }

  private nslookup(args: string[]): string {
    let qtype: DnsType | undefined;
    const rest: string[] = [];
    for (const a of args) {
      const m = /^-(?:type|q|querytype)=(\w+)$/i.exec(a);
      if (!m) {
        rest.push(a);
        continue;
      }
      const t = m[1]!.toUpperCase() as DnsType;
      if (!DNS_TYPES.includes(t)) return `unknown query type: ${m[1]}`;
      qtype = t;
    }
    const [name, serverArg] = rest;
    if (!name || name === '-') {
      if (serverArg && !isValidIp(serverArg)) return 'Invalid DNS server address.';
      this.lookup = { type: qtype, server: serverArg };
      return 'Default Server: ' + (serverArg ?? this.pc.dnsServer ?? 'UnKnown');
    }
    if (serverArg && !isValidIp(serverArg)) return `*** Can't find address for server ${serverArg}: Non-existent domain`;
    const server = serverArg ?? this.pc.dnsServer;
    if (!server) return ['*** Default servers are not available', 'Server:  UnKnown', 'Address:  127.0.0.1', '', `*** UnKnown can't find ${name}: No response from server`].join('\n');
    const timedOut = ['DNS request timed out.', '    timeout was 2 seconds.'];
    const out: string[] = [];
    const ptr = this.pc.dnsQuery(server, reverseName(server), 'PTR');
    if (ptr.status !== 'answer') out.push(...timedOut);
    const serverName = (ptr.status === 'answer' && ptr.reply.answers?.find((a) => a.type === 'PTR')?.data) || 'UnKnown';
    out.push(`Server:  ${serverName}`, `Address:  ${server}`, '');
    const reverse = isValidIp(name);
    const suffix = this.pc.searchSuffix;
    const qname = reverse ? reverseName(name) : canonicalName(!name.includes('.') && suffix ? `${name}.${suffix}` : name);
    const types: DnsType[] = qtype ? [qtype] : reverse ? ['PTR'] : ['A', 'AAAA'];
    const replies: DnsMessage[] = [];
    for (const t of types) {
      const r = this.pc.dnsQuery(server, qname, t);
      if (r.status !== 'answer') return [...out, ...timedOut, `*** Request to ${serverName} timed-out`].join('\n');
      replies.push(r.reply);
    }
    const failed = replies.find((r) => r.rcode && r.rcode !== 'NOERROR');
    if (failed) return [...out, `*** ${serverName} can't find ${reverse ? name : qname}: ${RCODE_TEXT[failed.rcode!]}`].join('\n');
    const answers = replies.flatMap((r) => r.answers ?? []);
    if (answers.length && !replies.every((r) => r.aa)) out.push('Non-authoritative answer:');
    const typed = qtype !== undefined && qtype !== 'A' && qtype !== 'AAAA';
    if (typed || (reverse && qtype)) {
      if (!answers.length) out.push(...replies.flatMap((r) => (r.authority ?? []).filter((a) => a.type === 'SOA').map(soaBlock)));
      out.push(...answers.map(formatRecord));
      const extra = dedupe(replies.flatMap((r) => r.additional ?? []));
      if (extra.length) out.push('', ...extra.map(formatRecord));
    } else if (reverse) {
      const p = answers.find((a) => a.type === 'PTR');
      out.push(`Name:    ${p?.data ?? qname}`, `Address:  ${name}`);
    } else {
      const addresses = dedupe(answers.filter((a) => a.type === 'A' || a.type === 'AAAA'));
      const aliases = [...new Set(answers.filter((a) => a.type === 'CNAME').map((a) => a.name))];
      out.push(`Name:    ${addresses[0]?.name ?? answers.find((a) => a.type === 'CNAME' && !aliases.includes(a.data))?.data ?? qname}`);
      // Windows lists IPv6 addresses before IPv4 ones.
      const list = [...addresses.filter((a) => a.type === 'AAAA'), ...addresses.filter((a) => a.type === 'A')].map((a) => a.data);
      if (list.length) out.push(`${list.length > 1 ? 'Addresses' : 'Address'}:  ${list.join('\n          ')}`);
      if (aliases.length) out.push(`Aliases:  ${aliases.join('\n          ')}`);
    }
    out.push('');
    return out.join('\n');
  }

  private arpspoof(args: string[]): string {
    let count = 1;
    const n = args.findIndex((a) => a.toLowerCase() === '-n');
    if (n >= 0) {
      count = Number(args[n + 1]);
      args = args.filter((_, i) => i !== n && i !== n + 1);
      if (!Number.isInteger(count) || count < 1 || count > 500) return 'Bad value for option -n.';
    }
    const ip = args[0];
    if (!ip || !isValidIp(ip)) return 'Usage: arpspoof <ip> [-n count]';
    if (!this.pc.nic.isUp) return 'Ethernet0 is not connected.';
    this.pc.gratuitousArp(ip, count);
    this.pc.network?.run();
    const mac = this.pc.nic.mac;
    return `Sent ${count} gratuitous ARP ${count === 1 ? 'reply' : 'replies'}: ${ip} is-at ${mac}`;
  }

  private fakeRouter6(args: string[]): string {
    let parsed: { address: string; prefix: number };
    try {
      parsed = parseIpv6Prefix(args[0] ?? '');
    } catch {
      return 'Usage: fake_router6 <prefix>/64';
    }
    if (!this.pc.nic.isUp) return 'Ethernet0 is not connected.';
    this.pc.rogueRouterAdvert(parsed.address, parsed.prefix);
    this.pc.network?.run();
    return `Starting to advertise router ${this.pc.ipv6.linkLocal(this.pc.nic).toUpperCase()} with prefix ${args[0]!.toUpperCase()} (Press Control-C to end) ...`;
  }

  private flood(args: string[]): string {
    let count = 1000;
    const n = args.findIndex((a) => a.toLowerCase() === '-n');
    if (n >= 0) {
      count = Number(args[n + 1]);
      args = args.filter((_, i) => i !== n && i !== n + 1);
      if (!Number.isInteger(count) || count < 1 || count > 5000) return 'Bad value for option -n (1-5000).';
    }
    const kind = (['broadcast', 'multicast', 'unicast'] as const).find((k) => k.startsWith(args[0]?.toLowerCase() ?? '-'));
    if (!kind) return 'Usage: flood broadcast|multicast|unicast [-n count]';
    if (!this.pc.nic.isUp) return 'Ethernet0 is not connected.';
    const before = this.pc.nic.counters.out;
    this.pc.flood(kind, count);
    this.pc.network?.run();
    return `Sent ${this.pc.nic.counters.out - before} ${kind} frames in 1 second (${count} pps).`;
  }
}

/** A valid IPv4 or IPv6 address, normalised, or undefined. */
function target(arg: string | undefined): string | undefined {
  if (!arg) return undefined;
  if (arg.includes(':')) return isValidIpv6(arg) ? normaliseIpv6(arg) : undefined;
  return isValidIp(arg) ? arg : undefined;
}

/** The same record once, however many answers carried it. */
function dedupe(records: DnsRecord[]): DnsRecord[] {
  const seen = new Set<string>();
  return records.filter((r) => {
    const key = `${r.name}|${r.type}|${r.data}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
