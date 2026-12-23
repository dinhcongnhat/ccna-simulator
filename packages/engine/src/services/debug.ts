import type { Frame, IpPacket, PppoePacket } from '../core/frames';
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
    if (!isIp(p)) return;
    const mine = this.env.owns(p.dst);
    if (this.flags.has('ip packet')) {
      const what = recv ? (mine ? `, len ${packetLength(p)}, rcvd 3` : undefined) : `, len ${packetLength(p)}, ${this.env.owns(p.src) ? 'sending' : 'forward'}`;
      if (what) this.event('ip packet', `IP: s=${p.src} (${recv ? name : this.env.owns(p.src) ? 'local' : 'transit'}), d=${p.dst}${recv ? '' : ` (${name})`}${what}`);
    }
    if (p.kind === 'icmp' && (recv ? mine : this.env.owns(p.src))) return this.icmp(recv, p);
    if (p.kind === 'ospf') {
      const m = p.ospf;
      if (m.type === 'hello') this.event('ip ospf hello', recv ? `OSPF-1 HELLO ${shortName(name)}: Rcv hello from ${m.routerId} area ${m.area} ${p.src}` : `OSPF-1 HELLO ${shortName(name)}: Send hello to ${p.dst} area ${m.area} from ${p.src}`);
      else this.event('ip ospf adj', `OSPF-1 ADJ   ${shortName(name)}: ${recv ? `Rcv ${m.type.toUpperCase()} from ${m.routerId}` : `Send ${m.type.toUpperCase()} to ${p.dst}`} area ${m.area}`);
      return;
    }
    if (p.kind === 'eigrp') {
      const e = p.eigrp;
      this.event('eigrp packets', `EIGRP: ${recv ? 'Received' : 'Sending'} ${e.opcode.toUpperCase()} on ${shortName(name)}${recv ? ` nbr ${p.src}` : ''}\n  AS ${e.as}, Flags 0x0:(NULL), Seq 0/0`);
      return;
    }
    if (p.kind === 'udp' && p.rip) {
      const r = p.rip;
      if (r.command === 'request') return this.event('ip rip', recv ? `RIP: received v2 request from ${p.src} on ${name}` : `RIP: sending request on ${name} to ${p.dst}`);
      const rows = r.routes.map((x) => (recv ? `      ${x.network}/${x.prefix} via ${x.nextHop ?? '0.0.0.0'} in ${x.metric} hops${x.metric >= 16 ? ' (inaccessible)' : ''}` : `      ${x.network}/${x.prefix} via ${x.nextHop ?? '0.0.0.0'}, metric ${x.metric}, tag 0`));
      return this.event('ip rip', [recv ? `RIP: received v2 update from ${p.src} on ${name}` : `RIP: sending v2 update to ${p.dst} via ${name} (${p.src})`, ...(recv ? [] : ['RIP: build update entries']), ...rows].join('\n'));
    }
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
