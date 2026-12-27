import type { LdpMessage, PimEntry, PimMessage, IsisPdu, NhrpMessage } from '../core/frames';
import { BROADCAST_MAC } from '../core/addressing';
import { ipOf, isIpPacket, isIpv6Packet } from '../core/frames';
import type { BgpMessage, DnsMessage, DnsRecord, Frame, IpPacket, Packet, PppoePacket, PppPayload, TcpData, TcpFlags, TcpPacket, UdpPacket } from '../core/frames';
import { payloadLength } from '../core/tcp';
import { dscpName } from '../services/dscp';

/** One row of the capture list, Wireshark style. */
export interface FrameSummary {
  protocol: string;
  source: string;
  destination: string;
  info: string;
}

/** One layer of the packet detail tree: a heading and its fields. */
export interface Layer {
  title: string;
  fields: [string, string][];
}

/** The protocol name shown in the capture list, and matched by a bare filter word. */
export function protocolOf(p: Packet): string {
  switch (p.kind) {
    case 'arp':
      return 'ARP';
    case 'icmp':
      return 'ICMP';
    case 'tcp':
      if (p.data) return APP_PROTOCOL[p.data.app];
      return p.bgp ? 'BGP' : p.ldp ? 'LDP' : p.msdp ? 'MSDP' : p.tacacs ? 'TACACS+' : p.transfer ? (p.transfer.protocol === 'ftp' ? 'FTP' : 'SSHv2') : 'TCP';
    case 'udp':
      return p.syslog ? 'Syslog' : p.rip ? 'RIPv2' : p.autorp ? 'Auto-RP' : p.rtp ? 'RTP' : p.dns ? 'DNS' : p.dhcp ? 'DHCP' : p.dhcp6 ? 'DHCPv6' : p.ldp ? 'LDP' : p.hsrp ? 'HSRP' : p.glbp ? 'GLBP' : p.tftp ? 'TFTP' : p.ntp ? 'NTP' : p.radius ? 'RADIUS' : p.snmp ? 'SNMP' : p.ike ? (/^(MM|QM)/.test(p.ike.exchange) ? 'ISAKMP' : 'IKEv2') : p.esp ? 'ESP' : p.dtls ? 'DTLSv1.2' : p.failover ? 'Failover' : p.capwap ? (p.capwap.type === 'data' ? 'CAPWAP-Data' : 'CAPWAP') : 'UDP';
    case 'igmp':
      if (p.dst.includes(':')) return p.igmp.version === 3 ? 'MLDv2' : 'MLDv1';
      return p.igmp.version === 3 ? 'IGMPv3' : 'IGMPv2';
    case 'pim':
      return 'PIMv2';
    case 'ospf':
      return 'OSPF';
    case 'vrrp':
      return 'VRRP';
    case 'eigrp':
      return 'EIGRP';
    case 'esp':
      return 'ESP';
    case 'gre':
    case 'ipip':
      return p.inner ? protocolOf(p.inner) : p.kind === 'gre' && p.nhrp ? 'NHRP' : 'GRE';
    case 'ipv6':
      return protocolOf(p.inner);
    case 'icmpv6':
      return 'ICMPv6';
    case 'pppoe':
      if (!p.ppp) return 'PPPoED';
      return p.ppp.protocol === 'IP' || p.ppp.protocol === 'IPv6' ? protocolOf(p.ppp.packet) : `PPP ${p.ppp.protocol}`;
    case 'isis':
      return 'IS-IS';
    case 'bpdu':
      return 'STP';
    case 'vtp':
      return 'VTP';
    case 'lacp':
      return 'LACP';
    case 'pagp':
      return 'PAgP';
    case 'cdp':
      return 'CDP';
    case 'lldp':
      return 'LLDP';
    case 'eapol':
      return 'EAPOL';
    case 'dot11':
      return p.subtype === 'eapol-key' || p.subtype === 'eap' ? 'EAPOL' : '802.11';
  }
}

/** PIM message types: the number, and Wireshark's name. */
const PIM_TYPES: Record<PimMessage['type'], [number, string]> = { hello: [0, 'Hello'], register: [1, 'Register'], 'register-stop': [2, 'Register-stop'], 'join-prune': [3, 'Join/Prune'], bootstrap: [4, 'Bootstrap'], assert: [5, 'Assert'], graft: [6, 'Graft'], 'rp-advertise': [8, 'Candidate-RP-Advertisement'] };

const APP_PROTOCOL: Record<TcpData['app'], string> = { ipp:'IPP',escl:'eSCL',jetdirect:'JetDirect',rtsp: 'RTSP',share: 'File Share', sccp:'SCCP', telnet: 'TELNET', ssh: 'SSHv2', http: 'HTTP', https: 'TLSv1.2' };

/** Flag names as Wireshark lists them, and the flags byte. */
const TCP_FLAGS: Record<TcpFlags, [string, number]> = {
  syn: ['SYN', 0x002],
  'syn-ack': ['SYN, ACK', 0x012],
  ack: ['ACK', 0x010],
  psh: ['PSH, ACK', 0x018],
  fin: ['FIN, ACK', 0x011],
  rst: ['RST', 0x004],
  'rst-ack': ['RST, ACK', 0x014],
};

/** "49152 → 23 [SYN] Seq=0 Win=64240 Len=0 MSS=1460", as Wireshark's info column. */
function tcpInfo(p: TcpPacket): string {
  const parts = [`${p.srcPort} → ${p.dstPort} [${TCP_FLAGS[p.flags][0]}]`];
  if (p.seq !== undefined) parts.push(`Seq=${p.seq}`);
  if (p.ack !== undefined) parts.push(`Ack=${p.ack}`);
  if (p.window !== undefined) parts.push(`Win=${p.window}`);
  if (p.seq !== undefined) parts.push(`Len=${payloadLength(p)}`);
  if (p.mss !== undefined) parts.push(`MSS=${p.mss}`);
  return parts.join(' ');
}

/** The info column for a segment carrying application data. */
function appInfo(p: TcpPacket, d: TcpData): string {
  const toServer = p.dstPort < p.srcPort;
  switch (d.app) {
    case 'ipp': case 'jetdirect': case 'escl':
      if (d.officeReply) return d.officeReply.ok ? 'OK' : d.officeReply.error;
      return d.text.match(/"op":"(print|scan|status)"/)?.[1] ?? 'Office request';
    case 'share':
      if (d.shareReply) return d.shareReply.ok ? 'OK' : d.shareReply.error;
      return d.text.match(/"op":"(list|read|write|view)"/)?.[1]?.toUpperCase() ?? 'File request';
    case 'sccp': return d.text;
    case 'telnet':
      return `Telnet Data: ${printable(d.text) || '(Enter)'}`;
    case 'ssh':
      return `${toServer ? 'Client' : 'Server'}: Encrypted packet (len=${d.text.length + 36})`;
    case 'http': case 'rtsp':
      return d.text.split('\r\n')[0]!;
    case 'https':
      return d.tls ?? 'Application Data';
  }
}

/** Text as one line: control characters shown the way Wireshark escapes them. */
function printable(text: string): string {
  const shown = text.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  return shown.length > 60 ? `${shown.slice(0, 57)}...` : shown;
}

const DOT11_NAMES: Record<string, string> = {
  auth: 'Authentication',
  'assoc-request': 'Association Request',
  'assoc-response': 'Association Response',
  deauth: 'Deauthentication',
};

const RADIUS_NAMES: Record<string, string> = {
  'access-request': 'Access-Request',
  'access-accept': 'Access-Accept',
  'access-reject': 'Access-Reject',
  'accounting-request': 'Accounting-Request',
  'accounting-response': 'Accounting-Response',
};

const SNMP_PDUS: Record<string, string> = {
  get: 'get-request',
  getnext: 'get-next-request',
  set: 'set-request',
  response: 'get-response',
  trap: 'snmpV2-trap',
  report: 'report',
};

const SEVERITIES = ['EMERG', 'ALERT', 'CRIT', 'ERR', 'WARNING', 'NOTICE', 'INFO', 'DEBUG'];
const FACILITIES: Record<number, string> = { 16: 'LOCAL0', 17: 'LOCAL1', 18: 'LOCAL2', 19: 'LOCAL3', 20: 'LOCAL4', 21: 'LOCAL5', 22: 'LOCAL6', 23: 'LOCAL7' };

function bgpInfo(m: BgpMessage): string {
  return `${m.type.toUpperCase()} Message${m.type === 'update' ? ` (${m.paths.length} advertised, ${m.withdrawn.length} withdrawn)` : m.type === 'notification' ? ` (${m.code})` : ''}`;
}

function bgpFields(m: BgpMessage): [string, string][] {
  switch (m.type) {
    case 'open':
      return [['Version', '4'], ['My AS', String(m.as)], ['Hold Time', String(m.hold)], ['BGP Identifier', m.routerId]];
    case 'update':
      return [...m.withdrawn.map((w): [string, string] => ['Withdrawn Route', `${w.network}/${w.prefix}`]), ...m.paths.map((x): [string, string] => ['NLRI', `${x.network}/${x.prefix}, NEXT_HOP ${x.nextHop}, AS_PATH ${x.asPath.join(' ') || 'empty'}, ORIGIN ${x.origin === 'i' ? 'IGP' : x.origin === 'e' ? 'EGP' : 'INCOMPLETE'}${x.med !== undefined ? `, MED ${x.med}` : ''}${x.localPref !== undefined ? `, LOCAL_PREF ${x.localPref}` : ''}`])];
    case 'notification':
      return [['Error', m.code]];
    default:
      return [['Type', 'KEEPALIVE Message (4)']];
  }
}

function capitalised(s: string): string {
  return `${s[0]!.toUpperCase()}${s.slice(1)}`;
}

function snmpInfo(m: NonNullable<UdpPacket['snmp']>): string {
  if (m.version === '3' && m.level === 'authPriv') return `encryptedPDU: privKey Unknown`;
  const oids = m.varbinds.map((v) => v.oid).join(' ');
  return `${SNMP_PDUS[m.pdu]} ${oids}`.trim();
}

const ICMP_NAMES: Record<string, string> = {
  'echo-request': 'Echo (ping) request',
  'echo-reply': 'Echo (ping) reply',
  'time-exceeded': 'Time-to-live exceeded',
  unreachable: 'Destination unreachable',
};

const ICMPV6_NAMES: Record<string, string> = {
  ...ICMP_NAMES,
  ns: 'Neighbor Solicitation',
  na: 'Neighbor Advertisement',
  rs: 'Router Solicitation',
  ra: 'Router Advertisement',
};

/** Which unreachable: the code of RFC 792, or Packet Too Big in ICMPv6 (a type of its own there). */
const UNREACHABLE = { net: [0, 'Network unreachable'], host: [1, 'Host unreachable'], frag: [4, 'Fragmentation needed'], admin: [13, 'Communication administratively filtered'] } as const;
const icmpName = (p: { type: string; code?: keyof typeof UNREACHABLE }, names: Record<string, string>, v6 = false): string =>
  p.type !== 'unreachable' || !p.code ? names[p.type]! : v6 && p.code === 'frag' ? 'Packet Too Big' : v6 ? names[p.type]! : `${names[p.type]} (${UNREACHABLE[p.code][1]})`;

const isIp = isIpPacket;

const PPPOE_CODES: Record<PppoePacket['code'], [string, string]> = {
  PADI: ['Active Discovery Initiation (PADI)', '0x09'],
  PADO: ['Active Discovery Offer (PADO)', '0x07'],
  PADR: ['Active Discovery Request (PADR)', '0x19'],
  PADS: ['Active Discovery Session-confirmation (PADS)', '0x65'],
  PADT: ['Active Discovery Terminate (PADT)', '0xa7'],
  SESSION: ['Session Data', '0x00'],
};
const PPP_PROTOCOLS: Record<PppPayload['protocol'], [string, string]> = {
  LCP: ['Link Control Protocol', '0xc021'],
  PAP: ['Password Authentication Protocol', '0xc023'],
  CHAP: ['Challenge Handshake Authentication Protocol', '0xc223'],
  IPCP: ['Internet Protocol Control Protocol', '0x8021'],
  IPV6CP: ['IPv6 Control Protocol', '0x8057'],
  IP: ['Internet Protocol version 4', '0x0021'],
  IPv6: ['Internet Protocol version 6', '0x0057'],
};

function pppInfo(x: PppPayload): string {
  switch (x.protocol) {
    case 'IP':
    case 'IPv6':
      return info(x.packet);
    case 'PAP':
      return `${x.code}${x.username !== undefined ? ` (Peer-ID='${x.username}', Password='${x.password ?? ''}')` : ''}`;
    case 'CHAP':
      return `${x.code}${x.name !== undefined ? ` (NAME='${x.name}', VALUE=0x${x.value})` : x.message ? ` (MESSAGE='${x.message}')` : ''}`;
    default:
      return x.code.replace('-', ' ');
  }
}

function pppoeLayers(p: PppoePacket): Layer[] {
  const [name, code] = PPPOE_CODES[p.code];
  const fields: [string, string][] = [['Version / Type', '1 / 1'], ['Code', `${name} (${code})`], ['Session ID', `0x${p.session.toString(16).padStart(4, '0')}`]];
  if (p.service !== undefined) fields.push(['Service-Name', p.service || '(any)']);
  if (p.ac !== undefined) fields.push(['AC-Name', p.ac]);
  if (p.hostUniq !== undefined) fields.push(['Host-Uniq', p.hostUniq]);
  if (p.cookie !== undefined) fields.push(['AC-Cookie', p.cookie]);
  if (p.error) fields.push(['Generic-Error', p.error]);
  const x = p.ppp;
  if (!x) return [{ title: 'PPP-over-Ethernet Discovery', fields }];
  const [title, protocol] = PPP_PROTOCOLS[x.protocol];
  const out: Layer[] = [{ title: 'PPP-over-Ethernet Session', fields }, { title: 'Point-to-Point Protocol', fields: [['Protocol', `${title} (${protocol})`]] }];
  if (x.protocol === 'IP') return [...out, ...ipLayers(x.packet)];
  if (x.protocol === 'IPv6') return [...out, ...dissect({ src: '', dst: '', payload: x.packet }).slice(1)];
  const own: [string, string][] = [['Code', x.code], ['Identifier', String(x.id)]];
  if (x.protocol === 'LCP') {
    if (x.mru !== undefined) own.push(['Maximum Receive Unit', String(x.mru)]);
    if (x.auth) own.push(['Authentication Protocol', x.auth === 'pap' ? 'PAP (0xc023)' : 'CHAP (0xc223), MD5']);
    if (x.magic) own.push(['Magic Number', `0x${x.magic}`]);
  } else if (x.protocol === 'PAP') {
    if (x.username !== undefined) own.push(['Peer-ID', x.username], ['Password', `${x.password ?? ''} (sent in clear text)`]);
  } else if (x.protocol === 'CHAP') {
    if (x.name !== undefined) own.push(['Name', x.name], ['Value', `${x.value} (the password itself is never sent)`]);
  } else if (x.protocol === 'IPV6CP') {
    own.push(['Interface Identifier', x.interfaceId]);
  } else {
    if (x.address !== undefined) own.push(['IP Address', x.address]);
    (x.dns ?? []).forEach((d, k) => own.push([k ? 'Secondary DNS Server IP Address' : 'Primary DNS Server IP Address', d]));
  }
  if ('message' in x && x.message) own.push(['Message', x.message]);
  return [...out, { title: `PPP ${title}`, fields: own }];
}

function ipLayers(p: IpPacket): Layer[] {
  const proto = p.kind === 'icmp' ? 'ICMP (1)' : p.kind === 'tcp' ? 'TCP (6)' : p.kind === 'udp' ? 'UDP (17)' : p.kind === 'vrrp' ? 'VRRP (112)' : p.kind === 'eigrp' ? 'EIGRP (88)' : p.kind === 'esp' ? 'Encap Security Payload (50)' : p.kind === 'gre' ? 'Generic Routing Encapsulation (47)' : p.kind === 'ipip' ? 'IPIP (4)' : p.kind === 'igmp' ? 'IGMP (2)' : p.kind === 'pim' ? 'PIM (103)' : 'OSPF (89)';
  const dscp = p.dscp ?? 0;
  const ds = `0x${(dscp << 2).toString(16).padStart(2, '0')} (DSCP: ${dscp ? dscpName(dscp).toUpperCase() : 'CS0'}, ECN: Not-ECT)`;
  return [{ title: `Internet Protocol Version 4, Src: ${p.src}, Dst: ${p.dst}`, fields: [['Differentiated Services Field', ds], ['Time to Live', String(p.ttl)], ['Protocol', proto], ['Source Address', p.src], ['Destination Address', p.dst]] }, ...transport(p)];
}

/** FTP sends its login and commands in clear text; SCP and SFTP ride inside SSH, so nothing shows. */
function transferInfo(p: TcpPacket): string {
  const t = p.transfer!;
  if (t.protocol !== 'ftp') return `${p.dstPort === 22 ? 'Client' : 'Server'}: Encrypted packet (${t.protocol.toUpperCase()} over SSH)`;
  if (t.op === 'reply') return t.status === 'ok' ? 'Response: 226 Transfer complete' : t.status === 'login-failed' ? 'Response: 530 Login incorrect.' : 'Response: 550 Failed to open file.';
  return `Request: USER ${t.username ?? 'anonymous'} | PASS ${t.password ?? ''} | ${t.op === 'put' ? 'STOR' : 'RETR'} ${t.file}`;
}

function tftpInfo(t: NonNullable<UdpPacket['tftp']>): string {
  if (t.op === 'rrq') return `Read Request, File: ${t.file}, Transfer type: octet`;
  if (t.op === 'wrq') return `Write Request, File: ${t.file}, Transfer type: octet`;
  if (t.op === 'data') return 'Data Packet, Block: 1 (last)';
  if (t.op === 'ack') return 'Acknowledgement, Block: 1';
  return `Error Code, Message: ${t.error}`;
}

const RCODE_INFO: Record<string, string> = { NXDOMAIN: 'No such name', SERVFAIL: 'Server failure', REFUSED: 'Refused' };

function dnsRdata(r: DnsRecord): string {
  if (r.type === 'MX') return `MX ${r.preference} ${r.data}`;
  return `${r.type} ${r.data}`;
}

/** The start of a ciphertext, as an eavesdropper sees it. */
const hidden = (sealed: string): string => `${sealed.slice(0, 64)}${sealed.length > 64 ? '…' : ''} (${sealed.length / 2} bytes)`;

/** "Standard query 0x1a2b A www.ccna.lab", and for responses the rcode and answers, as Wireshark shows them. */
function dnsInfo(d: DnsMessage): string {
  const id = `0x${d.id.toString(16).padStart(4, '0')}`;
  if (!d.response) return `Standard query ${id} ${d.qtype} ${d.name}`;
  const rcode = d.rcode && d.rcode !== 'NOERROR' ? ` ${RCODE_INFO[d.rcode]}` : '';
  const answers = (d.answers ?? []).map(dnsRdata).join(' ');
  return `Standard query response ${id}${rcode} ${d.qtype} ${d.name}${answers ? ` ${answers}` : ''}`;
}

function dnsLayer(d: DnsMessage): Layer {
  const flags = [d.response ? 'Standard query response' : 'Standard query', d.rd ? 'recursion desired' : '', d.response && d.aa ? 'authoritative' : '', d.response && d.ra ? 'recursion available' : '', d.response ? (d.rcode === 'NOERROR' || !d.rcode ? 'No error' : RCODE_INFO[d.rcode]!) : '']
    .filter(Boolean)
    .join(', ');
  const fields: [string, string][] = [
    ['Transaction ID', `0x${d.id.toString(16).padStart(4, '0')}`],
    ['Flags', flags],
    ['Query', `${d.name}: type ${d.qtype}, class IN`],
  ];
  for (const [section, records] of [['Answer', d.answers], ['Authority', d.authority], ['Additional', d.additional]] as const) {
    for (const r of records ?? []) fields.push([section, `${r.name}: type ${r.type}, class IN, ${r.type === 'SOA' ? `mname ${r.data}` : dnsRdata(r).slice(r.type.length + 1)}`]);
  }
  return { title: `Domain Name System (${d.response ? 'response' : 'query'})`, fields };
}

const LDP_NAMES: Record<LdpMessage['type'], string> = { hello: 'Hello Message', init: 'Initialization Message', mapping: 'Label Mapping Message' };

const ldpInfo = (m: LdpMessage): string => `${LDP_NAMES[m.type]}${m.type === 'mapping' ? ` (${m.labels.length} labels${m.withdrawn.length ? `, ${m.withdrawn.length} withdrawn` : ''})` : ''}`;

function ldpFields(m: LdpMessage): [string, string][] {
  if (m.type !== 'mapping') return [['LSR ID', `${m.id}:0`], ...(m.type === 'hello' ? [['Transport Address', m.transport] as [string, string]] : [])];
  return [...m.labels.map((l): [string, string] => [`${l.network}/${l.prefix}`, l.label === 3 ? 'Implicit-Null (3)' : `Label ${l.label}`]), ...m.withdrawn.map((l): [string, string] => [`${l.network}/${l.prefix}`, 'Label Withdraw']), ...(m.addresses ? [['Addresses', m.addresses.join(', ')] as [string, string]] : [])];
}

const IKE1: Partial<Record<string, string>> = { MM_SA: 'Identity Protection (Main Mode), SA', MM_KE: 'Identity Protection (Main Mode), Key Exchange', MM_AUTH: 'Identity Protection (Main Mode), Identification', QM: 'Quick Mode' };

const NHRP_TYPES = { 'registration-request': 'NHRP Registration Request', 'registration-reply': 'NHRP Registration Reply', 'resolution-request': 'NHRP Resolution Request', 'resolution-reply': 'NHRP Resolution Reply', redirect: 'NHRP Traffic Indication' };
const nhrpText = (m: NhrpMessage): string => `${NHRP_TYPES[m.type]}${m.refused ? ' (refused)' : ''}, ${m.target}`;

function info(p: Packet): string {
  switch (p.kind) {
    case 'arp':
      if (p.op === 'request') return `Who has ${p.targetIp}? Tell ${p.senderIp}`;
      return p.senderIp === p.targetIp ? `Gratuitous ARP for ${p.senderIp} (Reply)` : `${p.senderIp} is at ${p.senderMac}`;
    case 'icmp':
      return p.type === 'unreachable' ? icmpName(p, ICMP_NAMES) : `${ICMP_NAMES[p.type]}  id=${p.id}, seq=${p.seq}, ttl=${p.ttl}`;
    case 'tcp':
      if (p.transfer) return transferInfo(p);
      if (p.bgp) return bgpInfo(p.bgp);
      if (p.ldp) return ldpInfo(p.ldp);
      if (p.msdp) return p.msdp.type === 'keepalive' ? 'KeepAlive' : `IPv4 Source-Active, RP ${p.msdp.rp}, ${p.msdp.sources.map((x) => `(${x.source}, ${x.group})`).join(' ')}`;
      if (p.tacacs) return `TACACS+ ${p.tacacs.type === 'authen' ? 'Authentication' : p.tacacs.type === 'author' ? 'Authorization' : 'Accounting'} ${p.dstPort === 49 ? 'Request' : 'Reply'} (body encrypted)`;
      if (p.data) return appInfo(p, p.data);
      return tcpInfo(p);
    case 'udp': {
      if (p.syslog) return `${FACILITIES[p.syslog.priority >> 3] ?? 'LOCAL7'}.${SEVERITIES[p.syslog.severity]}: ${p.syslog.text}`;
      if (p.autorp) return p.autorp.type === 'announce' ? `RP announcement, ${p.autorp.rp.address}` : `RP mapping, ${p.autorp.rps.length} RP${p.autorp.rps.length === 1 ? '' : 's'}`;
      if (p.rip) return p.rip.command === 'request' ? 'Request' : `Response, ${p.rip.routes.length} route${p.rip.routes.length === 1 ? '' : 's'}`;
      if (p.dns) return dnsInfo(p.dns);
      if (p.radius) return `${RADIUS_NAMES[p.radius.code]} id=${p.radius.id}${p.radius.username ? `, User-Name ${p.radius.username}` : ''}`;
      if (p.snmp) return snmpInfo(p.snmp);
      if (p.capwap) {
        const c = p.capwap;
        if (c.type === 'data') return c.inner ? `CAPWAP-Data (${summarize(c.inner).protocol}: ${summarize(c.inner).info})` : 'CAPWAP-Data keep-alive';
        return `CAPWAP-Control - ${c.type.split('-').map(capitalised).join(' ')}${c.apName ? ` (${c.apName})` : ''}`;
      }
      if (p.ldp) return ldpInfo(p.ldp);
      if (p.dhcp6) return `${p.dhcp6.relay ? `Relay-${p.dhcp6.type === 'reply' || p.dhcp6.type === 'advertise' ? 'reply' : 'forw'} L: ${p.dhcp6.relay.link} ` : ''}${capitalised(p.dhcp6.type)} XID: 0x${p.dhcp6.xid.toString(16)} CID: ${p.dhcp6.duid.toLowerCase()}${p.dhcp6.address ? ` IAA: ${p.dhcp6.address}` : ''}`;
      if (p.dhcp) return `DHCP ${p.dhcp.op[0]!.toUpperCase()}${p.dhcp.op.slice(1)}  - Transaction ID 0x${p.dhcp.xid.toString(16)}`;
      if (p.rtp) return 'RTP sequence '+p.rtp+(p.dtmf?' · DTMF '+p.dtmf:'');
      if (p.tftp) return tftpInfo(p.tftp);
      if (p.glbp) return `Hello, group ${p.glbp.group}, priority ${p.glbp.priority}${p.glbp.forwarders ? `, ${p.glbp.forwarders.length} forwarders` : ''}`;
      if (p.hsrp) return `Hello (state ${p.hsrp.state[0]!.toUpperCase()}${p.hsrp.state.slice(1)}), group ${p.hsrp.group}, priority ${p.hsrp.priority}`;
      if (p.ntp) return `NTP Version 4, ${p.ntp.mode}`;
      if (p.dtls) return `Application Data${p.dtls.type === 'data' ? '' : ' (control)'}, encrypted`;
      if (p.ike) return `${IKE1[p.ike.exchange] ?? p.ike.exchange} ${p.ike.response ? 'Response' : 'Request'}${p.ike.notify ? ` (${p.ike.notify})` : ''}`;
      if (p.esp) return `ESP in UDP (NAT-T), SPI=0x${p.esp.spi.toString(16).padStart(8, '0')}, sequence ${p.esp.seq}`;
      if (p.failover) return p.failover.config !== undefined ? 'Configuration replication' : `Hello, ${p.failover.unit} unit, ${p.failover.role}`;
      return `${p.srcPort} → ${p.dstPort}`;
    }
    case 'igmp': {
      const m = p.igmp;
      if (m.type === 'query') return m.group ? `Membership Query, specific for group ${m.group}` : 'Membership Query, general';
      if (m.type === 'leave') return `Leave Group ${m.group}`;
      if (m.version < 3) return `Membership Report group ${m.records[0]!.group}`;
      return `Membership Report / ${m.records.map((r) => (r.mode === 'include' && !r.sources.length ? `Leave group ${r.group}` : `Join group ${r.group} for ${r.mode === 'exclude' ? 'any sources' : `source {${r.sources.join(', ')}}`}`)).join(' / ')}`;
    }
    case 'pim':
      return PIM_TYPES[p.pim.type][1];
    case 'ospf':
      return p.ospf.type === 'hello' ? 'Hello Packet' : p.ospf.type === 'dbd' ? 'DB Description' : 'LS Update';
    case 'vrrp':
      return `Announcement (v2), VRID ${p.vrrp.group}, Prio ${p.vrrp.priority}, Addr ${p.vrrp.vip}`;
    case 'gre':
    case 'ipip':
      if (p.kind === 'gre' && p.nhrp) return nhrpText(p.nhrp);
      return p.inner ? info(p.inner) : 'Generic Routing Encapsulation (keepalive)';
    case 'esp':
      return `ESP (SPI=0x${p.spi.toString(16).padStart(8, '0')}), sequence ${p.seq}`;
    case 'eigrp':
      return `${capitalised(p.eigrp.opcode)}${p.eigrp.init ? ' (Init)' : ''}, AS ${p.eigrp.as}${p.eigrp.routes?.length ? `, ${p.eigrp.routes.length} routes` : ''}`;
    case 'pppoe':
      return p.ppp ? pppInfo(p.ppp) : `${PPPOE_CODES[p.code][0]}${p.ac !== undefined ? ` AC-Name='${p.ac}'` : ''}${p.error ? ` (${p.error})` : ''}`;
    case 'ipv6':
      return info(p.inner);
    case 'icmpv6':
      return p.target ? `${ICMPV6_NAMES[p.type]} for ${p.target}` : icmpName(p, ICMPV6_NAMES, true);
    case 'isis':
      return isisSummary(p.isis);
    case 'bpdu':
      return `${p.mst ? `MST${p.vlan}` : 'RST'}.${p.tc ? ' TC' : ''} Root = ${p.root.priority}/${p.root.mac}  Cost = ${p.rootCost}  Port = 0x${(p.portId.priority * 256 + p.portId.number).toString(16)}`;
    case 'vtp':
      return `Summary Advertisement, Revision: ${p.revision}, Domain: ${p.domain}`;
    case 'lacp':
    case 'pagp':
      return `${p.mode}, group ${p.group}`;
    case 'cdp':
    case 'lldp':
      return `Device ID: ${p.deviceId}  Port ID: ${p.portId}`;
    case 'eapol':
      return p.type === 'eap' ? eapInfo(p.eap, p.identity) : p.type === 'start' ? 'Start' : 'Logoff';
    case 'dot11':
      if (p.subtype === 'eapol-key') return `Key (Message ${p.message} of 4)`;
      if (p.subtype === 'eap') return eapInfo(p.eap, p.identity);
      return `${DOT11_NAMES[p.subtype]}${p.algorithm === 'sae' ? ' (SAE)' : ''}${p.ssid ? `, SSID "${p.ssid}"` : ''}${p.status ? `, status ${p.status}` : ''}${p.reason ? `, reason: ${p.reason}` : ''}`;
  }
}

function eapInfo(eap: string | undefined, identity?: string): string {
  if (eap === 'request-identity') return 'EAP Request, Identity';
  if (eap === 'response-identity') return `EAP Response, Identity (${identity})`;
  if (eap === 'request') return 'EAP Request, Protected EAP (PEAP)';
  if (eap === 'credentials') return 'EAP Response, Protected EAP (PEAP)';
  return `EAP ${capitalised(eap ?? '')}`;
}

export function summarize(frame: Frame): FrameSummary {
  const p = frame.payload;
  const protocol = protocolOf(p);
  const ip = p.kind === 'icmpv6' || p.kind === 'ipv6' ? p : ipOf(p);
  if (ip) return { protocol, source: ip.src, destination: ip.dst, info: info(p) };
  const destination = frame.dst === BROADCAST_MAC ? 'Broadcast' : frame.dst;
  return { protocol, source: frame.src, destination, info: info(p) };
}

/** The layered detail view of a frame, outermost header first. */
export function dissect(frame: Frame): Layer[] {
  const p = frame.payload;
  const layers: Layer[] = [];
  const ethertype = p.kind === 'arp' ? 'ARP (0x0806)' : p.kind === 'icmpv6' || p.kind === 'ipv6' ? 'IPv6 (0x86dd)' : p.kind === 'pppoe' ? (p.ppp ? 'PPPoE Session (0x8864)' : 'PPPoE Discovery (0x8863)') : isIp(p) ? 'IPv4 (0x0800)' : p.kind === 'dot11' && p.subtype.startsWith('ea') ? '802.1X Authentication (0x888e)' : 'none (802.3 with LLC)';
  layers.push({
    title: `Ethernet II, Src: ${frame.src}, Dst: ${frame.dst}`,
    fields: [
      ['Destination', frame.dst === BROADCAST_MAC ? `${frame.dst} (Broadcast)` : frame.dst],
      ['Source', frame.src],
      ['Type', frame.vlan !== undefined ? '802.1Q Virtual LAN (0x8100)' : ethertype],
    ],
  });
  if (frame.mpls?.length) layers[0]!.fields[2] = ['Type', frame.vlan !== undefined ? '802.1Q Virtual LAN (0x8100)' : 'MPLS label switched packet (0x8847)'];
  if (frame.vlan !== undefined) layers.push({ title: `802.1Q Virtual LAN, ID: ${frame.vlan}`, fields: [['VLAN ID', String(frame.vlan)], ['Type', frame.mpls?.length ? 'MPLS label switched packet (0x8847)' : ethertype]] });
  frame.mpls?.forEach((l, k) => layers.push({ title: `MultiProtocol Label Switching Header, Label: ${l.label}, S: ${k === frame.mpls!.length - 1 ? 1 : 0}, TTL: ${l.ttl}`, fields: [['Label', String(l.label)], ['Bottom of Label Stack', k === frame.mpls!.length - 1 ? '1' : '0'], ['TTL', String(l.ttl)]] }));

  switch (p.kind) {
    case 'arp':
      layers.push({
        title: `Address Resolution Protocol (${p.op})`,
        fields: [
          ['Opcode', p.op === 'request' ? 'request (1)' : 'reply (2)'],
          ['Sender MAC address', p.senderMac],
          ['Sender IP address', p.senderIp],
          ['Target MAC address', p.targetMac],
          ['Target IP address', p.targetIp],
        ],
      });
      break;
    case 'ipv6':
      layers.push({ title: `Internet Protocol Version 6, Src: ${p.src}, Dst: ${p.dst}`, fields: [['Hop Limit', String(p.hopLimit)], ['Next Header', p.inner.kind === 'tcp' ? 'TCP (6)' : 'UDP (17)']] });
      // The same transport header as over IPv4: everything after its own two layers.
      layers.push(...dissect({ ...frame, vlan: undefined, payload: p.inner }).slice(2));
      break;
    case 'icmpv6':
      layers.push({ title: `Internet Protocol Version 6, Src: ${p.src}, Dst: ${p.dst}`, fields: [['Hop Limit', String(p.hopLimit)], ['Next Header', 'ICMPv6 (58)']] });
      layers.push({
        title: 'Internet Control Message Protocol v6',
        fields: [['Type', icmpName(p, ICMPV6_NAMES, true)], ...(p.mtu ? [['MTU', String(p.mtu)] as [string, string]] : []), ...(p.target ? [['Target Address', p.target] as [string, string]] : []), ...(p.prefixes ?? []).map((x) => ['Prefix', `${x.prefix}/${x.length}${x.noAuto ? ' (no autoconfiguration)' : ''}`] as [string, string]), ...(p.type === 'ra' ? [['Flags', [p.managed && 'Managed address configuration', p.other && 'Other configuration'].filter(Boolean).join(', ') || 'none'] as [string, string]] : [])],
      });
      break;
    case 'bpdu':
      layers.push({
        title: 'Spanning Tree Protocol',
        fields: [
          ['Protocol', p.mst ? 'Multiple Spanning Tree' : 'Rapid Spanning Tree (PVST+)'],
          [p.mst ? 'Instance' : 'VLAN', String(p.vlan)],
          ...(p.mst ? ([['MST Config name', p.mst.name], ['MST Config revision', String(p.mst.revision)], ['MST Config digest', p.mst.digest]] as [string, string][]) : []),
          ['Root Identifier', `${p.root.priority} / ${p.root.mac}`],
          ['Root Path Cost', String(p.rootCost)],
          ['Bridge Identifier', `${p.bridge.priority} / ${p.bridge.mac}`],
          ['Port identifier', `${p.portId.priority}.${p.portId.number}`],
          ['Message Age', String(p.messageAge)],
          ...(p.tc ? [['Topology Change', 'Yes'] as [string, string]] : []),
        ],
      });
      break;
    case 'vtp':
      layers.push({ title: 'VLAN Trunking Protocol', fields: [['Version', String(p.version)], ['Management Domain', p.domain], ['Configuration Revision Number', String(p.revision)], ['Updater Identity', p.updater], ['VLANs', p.vlans.map(([id, name]) => `${id} ${name}`).join(', ')]] });
      break;
    case 'lacp':
    case 'pagp':
      layers.push({ title: p.kind === 'lacp' ? 'Link Aggregation Control Protocol' : 'Port Aggregation Protocol', fields: [['Mode', p.mode], ['System', p.system], ['Group', String(p.group)]] });
      break;
    case 'cdp':
    case 'lldp':
      layers.push({
        title: p.kind === 'cdp' ? 'Cisco Discovery Protocol' : 'Link Layer Discovery Protocol',
        fields: [
          ['Device ID', p.deviceId],
          ['Port ID', p.portId],
          ['Platform', p.platform],
          ['Capabilities', p.capabilities.join(' ')],
          ...(p.address ? [['Management Address', p.address] as [string, string]] : []),
          ...(p.voiceVlan !== undefined ? [['Voice VLAN', String(p.voiceVlan)] as [string, string]] : []),
          ...(p.nativeVlan !== undefined ? [['Native VLAN', String(p.nativeVlan)] as [string, string]] : []),
          ['Holdtime', `${p.holdtime} sec`],
        ],
      });
      break;
    case 'eapol':
      layers.push({
        title: '802.1X Authentication',
        fields: [
          ['Type', p.type === 'eap' ? 'EAP Packet (0)' : p.type === 'start' ? 'Start (1)' : 'Logoff (2)'],
          ...(p.eap ? [['Extensible Authentication Protocol', info(p)] as [string, string]] : []),
          ...(p.eap === 'response-identity' ? [['Identity', p.identity ?? ''] as [string, string]] : []),
          ...(p.eap === 'credentials' ? [['Data', 'TLS tunnel (inner credentials encrypted)'] as [string, string]] : []),
        ],
      });
      break;
    case 'dot11':
      layers.push({
        title: p.subtype === 'eapol-key' || p.subtype === 'eap' ? '802.1X Authentication' : 'IEEE 802.11 Wireless Management',
        fields: [
          ['Type', info(p)],
          ...(p.ssid ? [['SSID', p.ssid] as [string, string]] : []),
          ...(p.akm ? [['AKM suite', p.akm === 'none' ? 'none (open)' : p.akm === 'psk' ? 'PSK (WPA2-Personal)' : p.akm === 'sae' ? 'SAE (WPA3-Personal)' : '802.1X (Enterprise)'] as [string, string]] : []),
          ...(p.mic ? [['Key MIC', p.mic] as [string, string]] : []),
          ...(p.identity ? [['Identity', p.identity] as [string, string]] : []),
          ...(p.eap === 'credentials' ? [['Data', 'TLS tunnel (inner credentials encrypted)'] as [string, string]] : []),
        ],
      });
      break;
    case 'pppoe':
      layers.push(...pppoeLayers(p));
      break;
    case 'isis':
      layers.push(...isisLayers(p.isis));
      break;
    default:
      layers.push(...ipLayers(p));
  }
  return layers;
}

function transport(p: IpPacket): Layer[] {
  switch (p.kind) {
    case 'icmp':
      return [{ title: 'Internet Control Message Protocol', fields: [['Type', ICMP_NAMES[p.type]!], ...(p.type === 'unreachable' && p.code ? [['Code', `${UNREACHABLE[p.code][0]} (${UNREACHABLE[p.code][1]})`] as [string, string]] : []), ...(p.mtu ? [['MTU of next hop', String(p.mtu)] as [string, string]] : []), ['Identifier', String(p.id)], ['Sequence Number', String(p.seq)]] }];
    case 'tcp': {
      const [names, bits] = TCP_FLAGS[p.flags];
      const fields: [string, string][] = [['Source Port', String(p.srcPort)], ['Destination Port', String(p.dstPort)]];
      if (p.seq !== undefined) fields.push(['Sequence Number', `${p.seq}    (relative sequence number)`], ['TCP Segment Len', String(payloadLength(p))]);
      if (p.ack !== undefined) fields.push(['Acknowledgment Number', `${p.ack}    (relative ack number)`]);
      fields.push(['Flags', `0x${bits.toString(16).padStart(3, '0')} (${names})`]);
      if (p.window !== undefined) fields.push(['Window', String(p.window)]);
      if (p.mss !== undefined) fields.push(['Options', `Maximum segment size: ${p.mss} bytes`]);
      const title = `Transmission Control Protocol, Src Port: ${p.srcPort}, Dst Port: ${p.dstPort}${p.seq !== undefined ? `, Seq: ${p.seq}` : ''}${p.ack !== undefined ? `, Ack: ${p.ack}` : ''}, Len: ${payloadLength(p)}`;
      const layers: Layer[] = [{ title, fields }];
      const d = p.data;
      if (d?.app === 'telnet') layers.push({ title: 'Telnet', fields: d.text.split(/(?<=\n)/).map((line): [string, string] => ['Data', printable(line)]) });
      else if (d?.app === 'ssh') layers.push({ title: 'SSH Protocol', fields: [['Packet Length', String(d.text.length + 32)], ['Encrypted Packet', '(contents hidden by encryption)']] });
      else if (d?.app === 'sccp') {
        const [message, ...parameters] = d.text.split(' ');
        layers.push({ title: 'Skinny Client Control Protocol (SCCP)', fields: [
          ['Message', message!],
          ['Parameters', printable(parameters.join(' '))],
        ] });
      }
      else if(d?.app==='ipp'||d?.app==='escl'||d?.app==='jetdirect') layers.push({title:APP_PROTOCOL[d.app],fields:[['Operation',appInfo(p,d)]]});
      else if (d?.app === 'rtsp') layers.push({ title: 'Real Time Streaming Protocol', fields: d.text.split('\r\n').filter(Boolean).map((line): [string, string] => ['', printable(line)]) });
      else if (d?.app === 'share') layers.push({ title: 'Simulated File Share', fields: [['Message', appInfo(p, d)]] });
      else if (d?.app === 'http') layers.push({ title: 'Hypertext Transfer Protocol', fields: d.text.split('\r\n').filter(Boolean).map((line): [string, string] => ['', printable(line)]) });
      else if (d?.tls) layers.push({ title: 'Transport Layer Security', fields: [['Handshake', d.tls], ['Record', printable(d.text)]] });
      else if (d?.app === 'https') layers.push({ title: 'Transport Layer Security', fields: [['Content Type', 'Application Data (23)'], ['Encrypted Application Data', d.record ? hidden(d.record.sealed) : `(${d.text.length} bytes hidden by encryption)`]] });
      if (p.transfer?.protocol === 'ftp') layers.push({ title: 'File Transfer Protocol (FTP)', fields: [['Request/Response', transferInfo(p)], ...(p.transfer.data !== undefined ? [['Data', `${p.transfer.data.length} bytes (clear text)`] as [string, string]] : [])] });
      else if (p.transfer) layers.push({ title: 'SSH Protocol', fields: [['Protocol', 'SSH-2.0'], ['Encrypted Packet', `(${p.transfer.protocol.toUpperCase()} session hidden by encryption)`]] });
      if (p.ldp) layers.push({ title: `Label Distribution Protocol (${p.ldp.type})`, fields: ldpFields(p.ldp) });
      if (p.msdp) layers.push({ title: 'Multicast Source Discovery Protocol', fields: p.msdp.type === 'keepalive' ? [['Type', 'KeepAlive (4)']] : [['Type', 'IPv4 Source-Active (1)'], ['Entry Count', String(p.msdp.sources.length)], ['RP Address', p.msdp.rp], ...p.msdp.sources.map((x): [string, string] => ['(S,G) block', `(${x.source}, ${x.group})`])] });
      if (p.bgp) layers.push({ title: `Border Gateway Protocol - ${p.bgp.type.toUpperCase()} Message`, fields: bgpFields(p.bgp) });
      if (p.tacacs) layers.push({ title: 'TACACS+', fields: [['Packet type', p.tacacs.type === 'authen' ? 'Authentication (1)' : p.tacacs.type === 'author' ? 'Authorization (2)' : 'Accounting (3)'], ['Session ID', String(p.tacacs.session)], ['Flags', 'Encrypted payload'], ['Encrypted Reply/Request', '(entire body hidden by the shared key)']] });
      return layers;
    }
    case 'ospf': {
      const o = p.ospf;
      const fields: [string, string][] = [['Message Type', info(p)], ['Source OSPF Router', o.routerId], ['Area ID', String(o.area)]];
      if (o.type === 'hello') fields.push(['Hello Interval', `${o.helloInterval} sec`], ['Dead Interval', `${o.deadInterval} sec`], ['Router Priority', String(o.priority)], ['Designated Router', o.dr], ['Backup Designated Router', o.bdr]);
      else fields.push(['LSAs', String(o.lsas.length)]);
      return [{ title: 'Open Shortest Path First', fields }];
    }
    case 'igmp': {
      const m = p.igmp;
      const six = p.dst.includes(':');
      const own: [string, string][] = [[six ? 'MLD Version' : 'IGMP Version', String(six ? m.version - 1 : m.version)], ['Type', info(p)]];
      if (m.type === 'query') own.push(['Max Resp Time', `${m.maxResp} sec`], ['Multicast Address', m.group ?? (six ? '::' : '0.0.0.0')]);
      else if (m.type === 'leave') own.push(['Multicast Address', m.group]);
      else for (const r of m.records) own.push([m.version < 3 ? 'Multicast Address' : 'Group Record', m.version < 3 ? r.group : `${r.group}, ${r.mode === 'include' ? 'Mode Is Include' : 'Mode Is Exclude'}${r.sources.length ? `, ${r.sources.join(', ')}` : ''}`]);
      return [{ title: six ? 'Internet Control Message Protocol v6 (Multicast Listener Discovery)' : 'Internet Group Management Protocol', fields: own }];
    }
    case 'pim': {
      const m = p.pim;
      const entry = (e: PimEntry) => `${e.source ?? '*'}, ${e.group}${e.rpt ? ' (RPT)' : ''}`;
      const own: [string, string][] = [['Version', '2'], ['Type', `${PIM_TYPES[m.type][1]} (${PIM_TYPES[m.type][0]})`]];
      if (m.type === 'hello') own.push(['Hold Time', String(m.holdtime)], ['DR Priority', String(m.priority)]);
      if (m.type === 'join-prune' || m.type === 'graft') own.push(['Upstream-neighbor', m.upstream], ...m.joins.map((e): [string, string] => ['Join', entry(e)]));
      if (m.type === 'join-prune') own.push(...m.prunes.map((e): [string, string] => ['Prune', entry(e)]));
      if (m.type === 'register' || m.type === 'register-stop' || m.type === 'assert') own.push(['Source', m.source], ['Group', m.group]);
      if (m.type === 'assert') own.push(['RP Tree', String(m.rpt)], ['Metric Preference', String(m.ad)], ['Metric', String(m.metric)]);
      if (m.type === 'bootstrap') own.push(['BSR', m.bsr], ['BSR priority', String(m.priority)], ['Hash mask len', String(m.hash)], ...m.rps.map((r): [string, string] => ['RP', `${r.address}, priority ${r.priority}, ${r.groups.map((g) => `${g.network}/${g.prefix}`).join(' ')}`]));
      if (m.type === 'rp-advertise') own.push(['RP', m.rp.address], ['Priority', String(m.rp.priority)]);
      return [{ title: 'Protocol Independent Multicast', fields: own }, ...(m.type === 'register' && m.inner ? ipLayers(m.inner) : [])];
    }
    case 'vrrp':
      return [{ title: 'Virtual Router Redundancy Protocol', fields: [['Version', '2'], ['Packet type', 'Advertisement (1)'], ['Virtual Rtr ID', String(p.vrrp.group)], ['Priority', `${p.vrrp.priority}${p.vrrp.priority === 255 ? ' (Current Master, IP address owner)' : ''}`], ['Adver Int', String(p.vrrp.interval)], ['IP Address', p.vrrp.vip]] }];
    case 'gre':
    case 'ipip': {
      if (p.kind === 'gre' && p.nhrp) return [{ title: 'Generic Routing Encapsulation (NHRP)', fields: [['Protocol Type', 'NHRP (0x2001)']] }, { title: 'Next Hop Resolution Protocol', fields: [['Type', nhrpText(p.nhrp)], ['Source NBMA Address', p.nhrp.nbma], ['Source Protocol Address', p.nhrp.from], ['Destination Protocol Address', p.nhrp.target], ['Holding Time', String(p.nhrp.holdtime)], ...(p.nhrp.authentication !== undefined ? [['Authentication (clear text)', p.nhrp.authentication] as [string, string]] : [])] }];
      const own: Layer[] = p.kind === 'ipip' ? [] : [{ title: `Generic Routing Encapsulation (${p.inner ? (isIpv6Packet(p.inner) ? 'IPv6' : 'IP') : 'Keepalive'})`, fields: [['Protocol Type', p.inner ? (isIpv6Packet(p.inner) ? 'IPv6 (0x86dd)' : 'IP (0x0800)') : 'Possible GRE keepalive packet (0x0000)'], ...(p.key !== undefined ? [['Key', `0x${p.key.toString(16).padStart(8, '0')}`] as [string, string]] : [])] }];
      return p.inner ? [...own, ...(isIpv6Packet(p.inner) ? dissect({ src: '', dst: '', payload: p.inner }).slice(1) : isIpPacket(p.inner) ? ipLayers(p.inner) : [])] : own;
    }
    case 'esp':
      return [{ title: 'Encapsulating Security Payload', fields: [['ESP SPI', `0x${p.spi.toString(16).padStart(8, '0')}`], ['ESP Sequence', String(p.seq)], ['Encrypted Data', hidden(p.sealed)]] }];
    case 'eigrp': {
      const e = p.eigrp;
      const fields: [string, string][] = [['Version', '2'], ['Opcode', capitalised(e.opcode)], ['Autonomous System', String(e.as)], ['K values', e.k.join(', ')]];
      if (e.hold !== undefined) fields.push(['Hold Time', `${e.hold} sec`]);
      for (const r of e.routes ?? []) fields.push([`${r.external ? 'External' : 'Internal'} Route`, `${r.network}/${r.prefix}${Number.isFinite(r.delay) ? `, bandwidth ${r.bandwidth} kbps, delay ${r.delay} usec, ${r.hops} hops` : ' = unreachable'}`]);
      return [{ title: 'Cisco EIGRP', fields }];
    }
    case 'udp': {
      const layers: Layer[] = [{ title: `User Datagram Protocol, Src Port: ${p.srcPort}, Dst Port: ${p.dstPort}`, fields: [['Source Port', String(p.srcPort)], ['Destination Port', String(p.dstPort)]] }];
      if (p.rtp !== undefined) {
        layers.push({ title: 'Real-time Transport Protocol (RTP)', fields: [
          ['Sequence number', String(p.rtp)],
          ...(p.dtmf?[['DTMF',p.dtmf] as [string,string]]:[]),
          ['DSCP', String(p.dscp ?? 0)],
        ] });
      }
      if (p.syslog) layers.push({ title: 'Syslog message', fields: [['Facility', FACILITIES[p.syslog.priority >> 3] ?? 'LOCAL7'], ['Level', `${SEVERITIES[p.syslog.severity]} (${p.syslog.severity})`], ['Message', p.syslog.text]] });
      if (p.autorp) layers.push({ title: 'Cisco Auto-RP', fields: [['Packet type', p.autorp.type === 'announce' ? 'RP announcement (1)' : 'RP mapping (2)'], ['Holdtime', '181 seconds'], ...(p.autorp.type === 'announce' ? [p.autorp.rp] : p.autorp.rps).flatMap((x) => x.groups.map((g): [string, string] => ['RP', `${x.address}: ${g.network}/${g.prefix}`]))] });
      if (p.rip) layers.push({ title: 'Routing Information Protocol', fields: [['Command', capitalised(p.rip.command)], ['Version', `RIPv${p.rip.version}`], ...p.rip.routes.map((r): [string, string] => ['IP Address', `${r.network}/${r.prefix}, Metric: ${r.metric}`])] });
      if (p.esp) layers.push({ title: 'Encapsulating Security Payload (UDP encapsulated, NAT-T)', fields: [['ESP SPI', `0x${p.esp.spi.toString(16).padStart(8, '0')}`], ['ESP Sequence', String(p.esp.seq)], ['Encrypted Data', hidden(p.esp.sealed)]] });
      if (p.dtls) layers.push({ title: 'Datagram Transport Layer Security', fields: [['Content Type', 'Application Data (23)'], ['Encrypted Application Data', p.dtls.esp ? hidden(p.dtls.esp.sealed) : '(control message)']] });
      if (p.ldp) layers.push({ title: 'Label Distribution Protocol (hello)', fields: ldpFields(p.ldp) });
      if (p.dhcp6) {
        const d = p.dhcp6;
        const opt = (name: string, v: string | undefined): [string, string][] => (v === undefined ? [] : [[name, v]]);
        layers.push({ title: `DHCPv6 (${d.type})`, fields: [['Transaction ID', `0x${d.xid.toString(16)}`], ['Client Identifier', d.duid], ...opt('Server Identifier', d.serverDuid), ...opt('Relay: link address', d.relay?.link), ...opt('Relay: peer address', d.relay?.peer), ...opt('IA Address', d.address ?? (d.wantAddress ? '(requested)' : undefined)), ...opt('IA Prefix', d.delegated ? `${d.delegated.network}/${d.delegated.prefix}` : d.wantPrefix ? '(requested)' : undefined), ...opt('DNS recursive name server', d.dns?.join(', ')), ...opt('Domain search list', d.domain), ...opt('Status Message', d.status)] });
      }
      if (p.dhcp) {
        const d = p.dhcp;
        const opt = (name: string, v: string | number | undefined): [string, string][] => (v === undefined ? [] : [[name, String(v)]]);
        layers.push({
          title: `Dynamic Host Configuration Protocol (${d.op})`,
          fields: [
            ['Message type', d.op],
            ['Transaction ID', `0x${d.xid.toString(16)}`],
            ['Client MAC address', d.chaddr],
            ...opt('Your (client) IP address', d.yiaddr),
            ...opt('Relay agent IP address', d.giaddr),
            ...opt('DHCP Server Identifier', d.serverId),
            ...opt('Requested IP Address', d.requested),
            ...opt('Router', d.router),
            ...opt('Domain Name Server', d.dns),
            ...opt('Vendor Specific Information (43)', d.option43),
            ...opt('TFTP Server Address (150)', d.option150),
            ...Object.entries(d.options ?? {}).map(([k, v]) => [`Option (${k})`, v] as [string, string]),
            ...opt('Next server IP address', d.siaddr),
            ...opt('Boot file name', d.bootfile),
            ...(d.option82 ? [['Relay Agent Information (82)', `circuit-id ${d.option82.circuitId}, remote-id ${d.option82.remoteId}`] as [string, string]] : []),
          ],
        });
      }
      if (p.dns) layers.push(dnsLayer(p.dns));
      if (p.hsrp) layers.push({ title: 'Cisco Hot Standby Router Protocol', fields: [['Version', String(p.hsrp.version)], ['Group', String(p.hsrp.group)], ['State', p.hsrp.state], ['Priority', String(p.hsrp.priority)], ...(p.hsrp.vip ? [['Virtual IP Address', p.hsrp.vip] as [string, string]] : [])] });
      if (p.glbp) {
        const g = p.glbp;
        const fields: [string, string][] = [['Group', String(g.group)], ['State', g.state], ['Priority', String(g.priority)], ['Weighting', String(g.weighting)]];
        if (g.vip) fields.push(['Virtual IPv4', g.vip]);
        for (const f of g.forwarders ?? []) fields.push([`Forwarder ${f.number}`, `owner ${f.owner}${f.owner === f.primary ? '' : ` (primary ${f.primary})`}`]);
        layers.push({ title: 'Gateway Load Balancing Protocol', fields });
      }
      if (p.tftp) layers.push({ title: 'Trivial File Transfer Protocol', fields: [['Opcode', tftpInfo(p.tftp)], ['Source File', p.tftp.file], ...(p.tftp.data !== undefined ? [['Data', `${p.tftp.data.length} bytes`] as [string, string]] : [])] });
      if (p.ntp) layers.push({ title: 'Network Time Protocol', fields: [['Mode', p.ntp.mode], ...(p.ntp.stratum !== undefined ? [['Stratum', String(p.ntp.stratum)] as [string, string]] : [])] });
      if (p.radius) {
        const r = p.radius;
        const opt = (name: string, v: string | number | undefined): [string, string][] => (v === undefined ? [] : [[name, String(v)]]);
        layers.push({
          title: 'RADIUS Protocol',
          fields: [
            ['Code', RADIUS_NAMES[r.code]!],
            ['Packet identifier', String(r.id)],
            ...opt('User-Name', r.username),
            ...(r.password !== undefined ? [['User-Password', '(encrypted with the shared secret)'] as [string, string]] : []),
            ...opt('NAS-Port-Type', r.portType),
            ...opt('Service-Type', r.callCheck ? 'Call-Check (10)' : undefined),
            ...opt('Calling-Station-Id', r.station),
            ...opt('NAS-Port-Id', r.portName),
            ...opt('Tunnel-Private-Group-ID', r.attributes?.vlan),
            ...opt('Filter-Id', r.attributes?.filter),
            ...opt('Session-Timeout', r.attributes?.timeout),
            ...opt('Cisco-AVPair', r.attributes?.voice ? 'device-traffic-class=voice' : undefined),
            ...opt('Acct-Status-Type', r.record && capitalised(r.record)),
            ...opt('Cisco-AVPair', r.privilege !== undefined ? `shell:priv-lvl=${r.privilege}` : undefined),
          ],
        });
      }
      if (p.snmp) {
        const m = p.snmp;
        const fields: [string, string][] = [['version', m.version === '1' ? 'version-1 (0)' : m.version === '2c' ? 'v2c (1)' : 'v3 (3)']];
        if (m.community !== undefined) fields.push(['community', m.community]);
        if (m.user !== undefined) fields.push(['msgUserName', m.user], ['msgFlags', m.level ?? 'noAuthNoPriv']);
        if (m.version === '3' && m.level === 'authPriv') fields.push(['encryptedPDU', '(scoped PDU encrypted with the privacy key)']);
        else {
          fields.push(['data', SNMP_PDUS[m.pdu]!], ['request-id', String(m.requestId)]);
          if (m.error && m.error !== 'noError') fields.push(['error-status', m.error]);
          if (m.report) fields.push(['report', m.report]);
          for (const v of m.varbinds) fields.push([v.oid, v.value === undefined ? 'Value (Null)' : `${v.type}: ${v.value}`]);
        }
        layers.push({ title: 'Simple Network Management Protocol', fields });
      }
      if (p.capwap) {
        const c = p.capwap;
        const fields: [string, string][] = [['Type', c.type === 'data' ? 'Data (UDP 5247)' : `${c.type} (UDP 5246)`]];
        if (c.apName) fields.push(['AP Name', c.apName]);
        if (c.wlcName) fields.push(['AC Name', c.wlcName]);
        if (c.wlcIp) fields.push(['AC IPv4 Address', c.wlcIp]);
        if (c.client) fields.push(['Wireless client', c.client]);
        if (c.wlans) fields.push(['WLANs', c.wlans.map((w) => `${w.id}:${w.ssid}`).join(', ') || 'none']);
        if (c.channels) fields.push(['Channels', `2.4 GHz ${c.channels[0]}, 5 GHz ${c.channels[1]}`]);
        layers.push({ title: `Control And Provisioning of Wireless Access Points - ${c.type === 'data' ? 'Data' : 'Control'}`, fields });
        if (c.inner) layers.push(...dissect(c.inner).map((l) => ({ ...l, title: `[tunneled] ${l.title}` })));
      }
      return layers;
    }
  }
}

const ISIS_PDU = { lsp: 'Link State', csnp: 'Complete Sequence Numbers', psnp: 'Partial Sequence Numbers' } as const;

function isisSummary(m: IsisPdu): string {
  if (m.type === 'hello') return `${m.lan ? `L${m.levels[0]} LAN` : 'P2P'} HELLO, System-ID: ${m.system}`;
  if (m.type === 'lsp') return `L${m.level} LSP, LSP-ID: ${m.lsp.id}, Sequence: 0x${m.lsp.seq.toString(16).padStart(8, '0')}, Lifetime: ${m.lsp.lifetime}s`;
  return `L${m.level} ${m.type.toUpperCase()}, Source-ID: ${m.system}, ${m.entries.length} entries`;
}

function isisLayers(m: IsisPdu): Layer[] {
  const head: Layer = { title: 'ISO 10589 ISIS Intra Domain Routeing Information Exchange Protocol', fields: [['Intradomain Routeing Protocol Discriminator', 'ISIS (0x83)'], ['PDU Type', m.type === 'hello' ? (m.lan ? `L${m.levels[0]} HELLO` : 'P2P HELLO') : `L${m.level} ${m.type.toUpperCase()}`]] };
  const signed: [string, string][] = m.auth ? [['Authentication', m.auth.mode === 'md5' ? `HMAC-MD5, key ${m.auth.keyId}` : `clear text: ${m.auth.key}`]] : [];
  const prefixes = (ps: { network: string; prefix: number; metric: number; down?: boolean }[], label: string): [string, string][] => ps.map((p) => [label, `${p.network}/${p.prefix}, metric ${p.metric}${p.down ? ', down' : ''}`]);
  if (m.type === 'hello') {
    return [head, { title: 'ISIS HELLO', fields: [
      ['Circuit type', m.levels.map((l) => `Level ${l}`).join(' and ')], ['SystemID {Sender of PDU}', m.system], ['Holding timer', String(m.hold)], ['Padded to', String(m.mtu)],
      ...(m.lan ? [['Priority', String(m.priority)], ['SystemID {Designated IS}', m.lanId ?? '']] as [string, string][] : []),
      ...m.areas.map((a): [string, string] => ['Area address', a]), ...m.heard.map((h): [string, string] => [m.lan ? 'IS Neighbor' : 'Adjacency three-way: neighbor', h]),
      ...(m.ip ? [['IP Interface address', m.ip] as [string, string]] : []), ...(m.ip6 ? [['IPv6 Interface address', m.ip6] as [string, string]] : []), ...signed,
    ] }];
  }
  if (m.type === 'lsp') {
    const l = m.lsp;
    return [head, { title: `ISO 10589 ISIS Link State Protocol Data Unit, LSP-ID: ${l.id}`, fields: [
      ['LSP-ID', l.id], ['Sequence number', `0x${l.seq.toString(16).padStart(8, '0')}`], ['Remaining lifetime', String(l.lifetime)], ['Attached bit', l.attached ? '1' : '0'], ['Overload bit', l.overload ? '1' : '0'],
      ...(l.hostname ? [['Hostname', l.hostname] as [string, string]] : []), ...l.areas.map((a): [string, string] => ['Area address', a]), ['Metric style', l.style],
      ...l.neighbors.map((n): [string, string] => ['IS neighbor', `${n.id}, metric ${n.metric}`]), ...prefixes(l.ip, 'IP reachability'), ...prefixes(l.ip6, 'IPv6 reachability'), ...signed,
    ] }];
  }
  return [head, { title: `ISO 10589 ISIS ${ISIS_PDU[m.type]} Protocol Data Unit`, fields: [['Source-ID', m.system], ...m.entries.map((e): [string, string] => ['LSP entry', `${e.id}, sequence 0x${e.seq.toString(16).padStart(8, '0')}, lifetime ${e.lifetime}s`]), ...signed] }];
}
