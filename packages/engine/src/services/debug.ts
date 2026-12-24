import type { EapolFrame, Frame, HsrpMessage, IpPacket, Ipv6Packet, NtpMessage, PppoePacket, RadiusMessage, TacacsMessage, UdpPacket, VrrpMessage } from '../core/frames';
import { iosIpv6 } from '../core/ipv6';
import { packetBytes } from './qos';
import { shortName, type Interface } from '../devices/device';

/**
 * `debug` commands. A device with debugging on looks at each frame that enters or leaves it and
 * logs what IOS would print for it; protocol events (NAT translations) call `Debug.event`.
 */

export const DEBUG_FLAGS = {
  'ip icmp': 'ICMP packet debugging is on',
  arp: 'ARP packet debugging is on',
  'ip packet': 'IP packet debugging is on',
  'ip ospf hello': 'OSPF hello debugging is on',
  'ip ospf adj': 'OSPF adjacency debugging is on',
  'ip rip': 'RIP protocol debugging is on',
  'eigrp packets': 'EIGRP Packet debugging is on\n    (UPDATE, REQUEST, QUERY, REPLY, HELLO, UNKNOWN, PROBE, ACK, STUB, SIAQUERY, SIAREPLY)',
  'isis adj-packets': 'IS-IS Adjacency related packets debugging is on',
  'isis update-packets': 'IS-IS Update related packet debugging is on',
  'ip bgp updates': 'BGP updates debugging is on for address family: IPv4 Unicast',
  'ip bgp events': 'BGP events debugging is on',
  'ip dhcp server packet': 'DHCP server packet debugging is on.',
  'ip nat': 'IP NAT debugging is on',
  'ip policy': 'Policy routing debugging is on',
  'ip pim': 'PIM debugging is on',
  'ip igmp': 'IGMP debugging is on',
  'crypto isakmp': 'Crypto ISAKMP debugging is on',
  'crypto ikev2': 'IKEv2 default debugging is on',
  'crypto ipsec': 'Crypto IPSEC debugging is on',
  'ipv6 pim': 'IPv6 PIM debugging is on',
  'ipv6 mld': 'IPv6 MLD debugging is on',
  'ip msdp': 'MSDP debugging is on',
  'ppp negotiation': 'PPP protocol negotiation debugging is on',
  'ppp authentication': 'PPP authentication debugging is on',
  'pppoe events': 'PPPoE protocol events debugging is on',
  'spanning-tree events': 'Spanning Tree event debugging is on',
  'ip routing': 'IP routing debugging is on',
  'ip ospf events': 'OSPF events debugging is on',
  'ip ospf packet': 'OSPF packet debugging is on',
  'ip ospf spf': 'OSPF SPF debugging is on',
  'ip eigrp': 'EIGRP-IPv4 Route Event debugging is on',
  'ip bgp': 'BGP debugging is on for address family: IPv4 Unicast',
  dhcp: 'DHCP client activity debugging is on',
  'ip dhcp server events': 'DHCP server event debugging is on.',
  standby: 'HSRP debugging is on',
  vrrp: 'VRRP debugging is on',
  glbp: 'GLBP debugging is on',
  'ip ssh': 'Incoming SSH debugging is on',
  'aaa authentication': 'AAA Authentication debugging is on',
  'aaa authorization': 'AAA Authorization debugging is on',
  radius: 'Radius protocol debugging is on',
  tacacs: 'TACACS access control debugging is on',
  'ntp all': 'NTP events debugging is on\nNTP core messages debugging is on\nNTP clock adjustments debugging is on\nNTP reference clocks debugging is on\nNTP packets debugging is on',
  'ntp packet': 'NTP packets debugging is on',
  'cdp packets': 'CDP packet info debugging is on',
  'lldp packets': 'LLDP packet info debugging is on',
  'ipv6 icmp': 'ICMPv6 Packet debugging is on',
  'ipv6 nd': 'ICMP Neighbor Discovery events debugging is on',
  'ipv6 packet': 'IPv6 unicast packet debugging is on',
  etherchannel: 'FEC All debugging is on',
  lacp: 'Link Aggregation Control Protocol packet debugging is on',
  pagp: 'Port Aggregation Protocol packet debugging is on',
  'dot1x all': 'All Dot1x debugging is on',
  'sw-vlan vtp events': 'vtp events debugging is on',
} as const;
export type DebugFlag = keyof typeof DEBUG_FLAGS;

/** Debug lines a device may print in one virtual second, so `debug ip packet` cannot run away with the simulator. */
const RATE_LIMIT = 200;

const isIp = (p: Frame['payload']): p is IpPacket => 'src' in p && 'dst' in p && 'ttl' in p;

export class Debug {
  readonly flags = new Set<DebugFlag>();
  private windowStart = 0;
  private inWindow = 0;

  constructor(private readonly env: { print: (line: string) => void; now: () => number; owns: (ip: string) => boolean }) {}

  get on(): boolean {
    return this.flags.size > 0;
  }

  event(flag: DebugFlag, line: string): void {
    if (!this.flags.has(flag)) return;
    const now = this.env.now();
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.inWindow = 0;
    }
    if (++this.inWindow > RATE_LIMIT) return;
    this.env.print(line);
  }

  /** One frame on the wire at `i`, in or out. */
  frame(dir: 'in' | 'out', i: Interface, frame: Frame): void {
    const p = frame.payload;
    const name = i.name;
    const recv = dir === 'in';
    if (p.kind === 'arp') {
      const what = p.op === 'request' ? 'req' : 'rep';
      return this.event('arp', recv ? `IP ARP: rcvd ${what} src ${p.senderIp} ${p.senderMac}, dst ${p.targetIp} ${name}` : `IP ARP: sent ${what} src ${p.senderIp} ${p.senderMac},\n                 dst ${p.targetIp} ${p.targetMac} ${name}`);
    }
    if (p.kind === 'bpdu') return this.event('spanning-tree events', `STP: ${recv ? 'rcvd' : 'sent'} BPDU ${recv ? 'on' : 'from'} ${name}`);
    if (p.kind === 'isis') {
      const m = p.isis;
      if (m.type === 'hello') return this.event('isis adj-packets', `ISIS-Adj: ${recv ? 'Rec' : 'Sending'} ${m.lan ? `L${m.levels[0]} LAN` : 'serial'} IIH ${recv ? `from ${frame.src} (${name})` : `on ${name}`}, cir type L${m.levels.join('L')}, length ${m.mtu || 60}`);
      return this.event('isis update-packets', m.type === 'lsp' ? `ISIS-Upd: ${recv ? 'Rec' : 'Sending'} L${m.level} LSP ${m.lsp.id}, seq ${m.lsp.seq.toString(16).toUpperCase()}, ht ${m.lsp.lifetime}, ${recv ? `from SNPA ${frame.src} (${name})` : `on ${name}`}` : `ISIS-SNP: ${recv ? 'Rec' : 'Sending'} L${m.level} ${m.type.toUpperCase()} ${recv ? `from ${m.system} (${name})` : `on ${name}`}`);
    }
    if (p.kind === 'pppoe') return this.pppoe(recv, i, p);
    if (p.kind === 'cdp') return this.event('cdp packets', recv ? `CDP-PA: Packet received from ${p.deviceId} on interface ${name}` : `CDP-PA: version 2 packet sent out on ${name}`);
    if (p.kind === 'lldp') return this.event('lldp packets', recv ? `LLDP advertisement packet RX'd on intf ${name}` : `LLDP advertisement packet TX'd on intf ${name}`);
    if (p.kind === 'lacp') return this.event('lacp', recv ? `LACP :lacp_bugpak: Receive LACP-PDU packet via ${shortName(name)}, partner ${p.system} key ${p.group}` : `LACP :lacp_bugpak: Send LACP-PDU packet via ${shortName(name)}, actor ${p.system} key ${p.group}`);
    if (p.kind === 'pagp') return this.event('pagp', recv ? `PAgP: Receive information packet via ${shortName(name)}, partner ${p.system}` : `PAgP: Send information packet via ${shortName(name)}`);
    if (p.kind === 'eapol') return this.eapol(recv, name, frame.src, p);
    if (p.kind === 'vtp') return this.event('sw-vlan vtp events', `VTP LOG RUNTIME: Summary packet ${recv ? 'received' : 'sent'} ${recv ? 'on' : 'from'} trunk ${shortName(name)}, domain = ${p.domain || 'NULL'}, rev = ${p.revision}, followers = 1`);
    if (p.kind === 'icmpv6' || p.kind === 'ipv6') return this.ipv6(recv, name, p);
    if (!isIp(p)) return;
    const mine = this.env.owns(p.dst);
    if (this.flags.has('ip packet')) {
      const what = recv ? (mine ? `, len ${packetLength(p)}, rcvd 3` : undefined) : `, len ${packetLength(p)}, ${this.env.owns(p.src) ? 'sending' : 'forward'}`;
      if (what) this.event('ip packet', `IP: s=${p.src} (${recv ? name : this.env.owns(p.src) ? 'local' : 'transit'}), d=${p.dst}${recv ? '' : ` (${name})`}${what}`);
    }
    if (p.kind === 'icmp' && (recv ? mine : this.env.owns(p.src))) return this.icmp(recv, p);
    if (p.kind === 'ospf') {
      const m = p.ospf;
      if (recv) this.event('ip ospf packet', `OSPF-1 PAK  : ${shortName(name)}: IN: ${p.src}->${p.dst}: ver:2 type:${m.type === 'hello' ? 1 : m.type === 'dbd' ? 2 : 4} len:${packetBytes(p) - 20} rid:${m.routerId} area:0.0.0.${m.area} auth:${m.auth?.type ?? 0}`);
      if (m.type === 'hello') this.event('ip ospf hello', recv ? `OSPF-1 HELLO ${shortName(name)}: Rcv hello from ${m.routerId} area ${m.area} ${p.src}` : `OSPF-1 HELLO ${shortName(name)}: Send hello to ${p.dst} area ${m.area} from ${p.src}`);
      else this.event('ip ospf adj', `OSPF-1 ADJ   ${shortName(name)}: ${recv ? `Rcv ${m.type.toUpperCase()} from ${m.routerId}` : `Send ${m.type.toUpperCase()} to ${p.dst}`} area ${m.area}`);
      return;
    }
    if (p.kind === 'eigrp') {
      const e = p.eigrp;
      this.event('eigrp packets', `EIGRP: ${recv ? 'Received' : 'Sending'} ${e.opcode.toUpperCase()} on ${shortName(name)}${recv ? ` nbr ${p.src}` : ''}\n  AS ${e.as}, Flags 0x0:(NULL), Seq 0/0`);
      if (recv && e.opcode !== 'hello' && e.opcode !== 'ack' && e.routes?.length) {
        const rows = e.routes.map((r) => `EIGRP-IPv4(${e.as}): ${r.external ? 'Ext' : 'Int'} ${r.network}/${r.prefix} ${Number.isFinite(r.delay) ? `metric ${Math.floor(1e7 / r.bandwidth) * 256 + Math.floor(r.delay / 10) * 256} - ${Math.floor(1e7 / r.bandwidth) * 256} ${Math.floor(r.delay / 10) * 256}` : 'M 4294967295 - 0 4294967295'}`);
        this.event('ip eigrp', [`EIGRP-IPv4(${e.as}): Processing incoming ${e.opcode.toUpperCase()} packet`, ...rows].join('\n'));
      }
      return;
    }
    if (p.kind === 'udp' && p.rip) {
      const r = p.rip;
      if (r.command === 'request') return this.event('ip rip', recv ? `RIP: received v2 request from ${p.src} on ${name}` : `RIP: sending request on ${name} to ${p.dst}`);
      const rows = r.routes.map((x) => (recv ? `      ${x.network}/${x.prefix} via ${x.nextHop ?? '0.0.0.0'} in ${x.metric} hops${x.metric >= 16 ? ' (inaccessible)' : ''}` : `      ${x.network}/${x.prefix} via ${x.nextHop ?? '0.0.0.0'}, metric ${x.metric}, tag 0`));
      return this.event('ip rip', [recv ? `RIP: received v2 update from ${p.src} on ${name}` : `RIP: sending v2 update to ${p.dst} via ${name} (${p.src})`, ...(recv ? [] : ['RIP: build update entries']), ...rows].join('\n'));
    }
    if (p.kind === 'vrrp' && (recv || this.env.owns(p.src))) return this.event('vrrp', recv ? `VRRP: Grp ${p.vrrp.group} Advertisement priority ${p.vrrp.priority}, ipaddr ${p.src}` : `VRRP: Grp ${p.vrrp.group} sending Advertisement checksum ${vrrpChecksum(p.vrrp)}`);
    if (p.kind === 'udp') this.services(recv, name, p, mine);
    if (p.kind === 'tcp' && p.tacacs && (recv ? mine : this.env.owns(p.src))) return this.tacacs(recv, recv ? p.src : p.dst, p.tacacs);
    if (p.kind === 'udp' && p.dhcp) {
      const d = p.dhcp;
      const mac = d.chaddr;
      return this.event('ip dhcp server packet', recv ? `DHCPD: DHCP${d.op.toUpperCase()} received from client ${mac} ${d.giaddr ? `through relay ${d.giaddr}` : `on interface ${name}`}.` : `DHCPD: Sending DHCP${d.op.toUpperCase()} to client ${mac} (${d.yiaddr ?? '0.0.0.0'}).`);
    }
    if (p.kind === 'tcp' && p.bgp && (recv ? mine : this.env.owns(p.src))) {
      const peer = recv ? p.src : p.dst;
      const b = p.bgp;
      if (b.type !== 'update') return this.event('ip bgp events', `BGP: ${peer} ${recv ? 'rcv' : 'send'} message type ${b.type.toUpperCase()}`);
      const lines = [...(b.paths ?? []).map((x) => `BGP(0): ${peer} ${recv ? 'rcvd' : 'send UPDATE (format)'} ${x.network}/${x.prefix}, next ${x.nextHop}, metric ${x.med ?? 0}, path ${x.asPath.join(' ') || 'Local'}`), ...(b.withdrawn ?? []).map((x) => `BGP(0): ${peer} ${recv ? 'rcv' : 'send'} UPDATE about ${x.network}/${x.prefix} -- withdrawn`)];
      for (const l of lines) this.event('ip bgp updates', l);
    }
  }

  /** Hellos of the gateway protocols, RADIUS and NTP. */
  private services(recv: boolean, name: string, p: UdpPacket, mine: boolean): void {
    if (p.hsrp) return this.hsrp(recv, name, p.src, p.hsrp);
    if (p.glbp) return this.event('glbp', `GLBP: ${shortName(name)} ${p.glbp.group} Hello ${recv ? 'in ' : 'out'} ${p.src} VG ${p.glbp.state[0]!.toUpperCase()}${p.glbp.state.slice(1)} pri ${p.glbp.priority} vIP ${p.glbp.vip ?? '0.0.0.0'} weight ${p.glbp.weighting}`);
    if (!(recv ? mine : this.env.owns(p.src))) return;
    if (p.radius) return this.radius(recv, p, p.radius);
    if (p.ntp) return this.ntp(recv, name, p, p.ntp);
  }

  private hsrp(recv: boolean, name: string, src: string, m: HsrpMessage): void {
    this.event('standby', `HSRP: ${shortName(name)} Grp ${m.group} Hello  ${recv ? 'in ' : 'out'} ${src} ${m.state[0]!.toUpperCase()}${m.state.slice(1)} pri ${m.priority} vIP ${m.vip ?? '0.0.0.0'}`);
  }

  private ntp(recv: boolean, name: string, p: UdpPacket, m: NtpMessage): void {
    const line = recv ? `NTP message received from ${p.src} on interface '${name}' (${p.dst}).` : `NTP message sent to ${p.dst}, from interface '${name}' (${p.src}).`;
    this.event('ntp packet', line);
    this.event('ntp all', `${line}${m.stratum === undefined ? '' : `\nNTP Core(DEBUG): ${recv ? 'ntp_receive: message received' : 'message sent'}, stratum ${m.stratum}`}`);
  }

  private radius(recv: boolean, p: UdpPacket, m: RadiusMessage): void {
    const title = m.code.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join('-');
    const id = `1645/${m.id}`;
    const lines = recv ? [`RADIUS: Received from id ${id} ${p.src}:${p.srcPort}, ${title}, len ${packetBytes(p) - 28}`] : [`RADIUS(00000000): Send ${title} to ${p.dst}:${p.dstPort} id ${id}, len ${packetBytes(p) - 28}`];
    if (m.username) lines.push(`RADIUS:  User-Name           [1]   ${m.username.length + 2}  "${m.username}"`);
    if (m.password !== undefined) lines.push('RADIUS:  User-Password       [2]   18  *');
    if (m.portType) lines.push(`RADIUS:  NAS-Port-Type       [61]  6   ${m.portType}`);
    if (m.record) lines.push(`RADIUS:  Acct-Status-Type    [40]  6   ${m.record === 'start' ? 'Start                     [1]' : 'Stop                      [2]'}`);
    if (m.privilege !== undefined) lines.push(`RADIUS:   Cisco AVpair       [1]   ${17 + String(m.privilege).length}  "shell:priv-lvl=${m.privilege}"`);
    if (!recv) lines.push(`RADIUS:  NAS-IP-Address      [4]   6   ${p.src}`);
    this.event('radius', lines.join('\n'));
  }

  private tacacs(recv: boolean, peer: string, m: TacacsMessage): void {
    const what = m.type === 'authen' ? 'Authentication' : m.type === 'author' ? 'Authorization' : 'Accounting';
    this.event('tacacs', recv ? `TPLUS(${m.session.toString(16).toUpperCase().padStart(8, '0')})/0/READ: Processing the reply packet\nTPLUS: Received ${m.type} response status ${(m.status ?? 'error').toUpperCase()}` : `TPLUS: Queuing AAA ${what} request ${m.session} for processing\nTPLUS: Using server ${peer}`);
  }

  private eapol(recv: boolean, name: string, src: string, p: EapolFrame): void {
    const what = p.type === 'eap' ? `EAP ${p.eap ?? ''}` : p.type === 'start' ? 'EAPOL-Start' : 'EAPOL-Logoff';
    this.event('dot1x all', recv ? `dot1x-packet:[${src}, ${shortName(name)}] Received ${what}${p.identity ? ` "${p.identity}"` : ''}` : `dot1x-packet:[${shortName(name)}] EAPOL packet sent to client: ${what}`);
  }

  private ipv6(recv: boolean, name: string, p: Ipv6Packet): void {
    const mine = this.env.owns(p.dst) || p.dst.startsWith('ff');
    const from = iosIpv6(p.src);
    const to = iosIpv6(p.dst);
    if (this.flags.has('ipv6 packet') && !p.dst.startsWith('ff')) this.event('ipv6 packet', recv ? `IPv6-Fwd: ${mine ? 'Destination lookup for' : 'Received packet for'} ${to}, source ${from} (${name})` : `IPv6-Sas: ${this.env.owns(p.src) ? 'sending' : 'forwarding'} ${from} -> ${to} (${name})`);
    if (p.kind !== 'icmpv6') return;
    const type = { ns: 'NS', na: 'NA', rs: 'RS', ra: 'RA' }[p.type as string];
    if (type) return this.event('ipv6 nd', `ICMPv6-ND: ${recv ? 'Received' : 'Sending'} ${type} ${p.target && type[0] === 'N' ? `for ${iosIpv6(p.target)} ` : ''}${recv ? `from ${from}` : `to ${to}`} on ${name}`);
    if (recv ? mine : this.env.owns(p.src)) this.event('ipv6 icmp', `ICMPv6: ${recv ? 'Received' : 'Sent'} ${p.type.replace('-', ' ')}, Src=${from}, Dst=${to}`);
  }

  private pppoe(recv: boolean, i: Interface, p: PppoePacket): void {
    const name = shortName(i.name);
    const x = p.ppp;
    if (!x) return this.event('pppoe events', `PPPoE ${p.session}: ${recv ? 'I' : 'O'} ${p.code} ${recv ? 'R' : 'L'}:${i.mac} ${name}`);
    if (x.protocol === 'IP' || x.protocol === 'IPv6') return;
    const line = `${name} ${x.protocol === 'PAP' || x.protocol === 'CHAP' ? x.protocol : `PPP: ${x.protocol}`}: ${recv ? 'I' : 'O'} ${x.code.toUpperCase().replace('CONFIGURE-', 'CONF').replace('REQUEST', 'REQ').replace('REJECT', 'REJ')} id ${x.id}`;
    if (x.protocol === 'LCP') this.event('ppp negotiation', `${line}${x.mru ? `\n${name} LCP:    MRU ${x.mru}` : ''}${x.auth ? `\n${name} LCP:    AuthProto ${x.auth.toUpperCase()}` : ''}`);
    else if (x.protocol === 'IPCP') this.event('ppp negotiation', `${line}${x.address ? `\n${name} IPCP:    Address ${x.address}` : ''}${x.dns?.length ? `\n${name} IPCP:    PrimaryDNS ${x.dns[0]}` : ''}`);
    else this.event(this.flags.has('ppp authentication') ? 'ppp authentication' : 'ppp negotiation', `${line}${x.protocol === 'CHAP' && x.name ? ` from "${x.name}"` : x.protocol === 'PAP' && x.username ? ` from "${x.username}"` : ''}`);
  }

  private icmp(recv: boolean, p: Extract<IpPacket, { kind: 'icmp' }>): void {
    const ends = `src ${p.src}, dst ${p.dst}`;
    const text: Record<string, string> = {
      'echo-reply': recv ? `ICMP: echo reply rcvd, ${ends}, topology BASE, dscp ${p.dscp ?? 0} topoid 0` : `ICMP: echo reply sent, ${ends}, topology BASE, dscp ${p.dscp ?? 0} topoid 0`,
      unreachable: recv ? `ICMP: dst (${p.dst}) ${unreachableWord(p.code)} unreachable rcv from ${p.src}` : `ICMP: dst (${p.dst}) ${unreachableWord(p.code)} unreachable sent to ${p.dst}`,
      'ttl-exceeded': recv ? `ICMP: time exceeded rcvd from ${p.src}` : `ICMP: time exceeded (time to live) sent to ${p.dst} (dest was ${p.original?.dst ?? 'unknown'})`,
    };
    const line = text[p.type];
    if (line) this.event('ip icmp', line);
  }

  /** `show debugging`. */
  show(): string {
    return [...this.flags].map((f) => DEBUG_FLAGS[f]).join('\n');
  }
}

function unreachableWord(code: string | undefined): string {
  return code === 'net' ? 'net' : code === 'admin' ? 'administratively prohibited' : code === 'frag' ? 'frag. needed and DF set' : 'host';
}

function packetLength(p: IpPacket): number {
  return p.kind === 'icmp' ? 28 + (p.bytes ?? 32) : p.kind === 'tcp' ? 40 + (p.data?.text.length ?? 0) : 48;
}

/** The checksum in a VRRPv2 advertisement (RFC 3768): the one's complement sum over its 16-bit words. */
export function vrrpChecksum(m: VrrpMessage): string {
  const text = m.auth && !m.auth.md5 ? m.auth.key.slice(0, 8).padEnd(8, '\0') : '\0'.repeat(8);
  const vip = m.vip.split('.').map(Number);
  const bytes = [0x21, m.group, m.priority, 1, m.auth ? (m.auth.md5 ? 254 : 1) : 0, m.interval, 0, 0, ...vip, ...[...text].map((c) => c.charCodeAt(0) & 0xff)];
  let sum = 0;
  for (let k = 0; k < bytes.length; k += 2) sum += (bytes[k]! << 8) + bytes[k + 1]!;
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}
