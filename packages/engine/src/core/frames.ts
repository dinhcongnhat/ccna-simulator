import type { Ipv4Address, MacAddress } from './addressing';

export type IcmpType = 'echo-request' | 'echo-reply' | 'time-exceeded' | 'unreachable';

interface IpHeader {
  src: Ipv4Address;
  dst: Ipv4Address;
  ttl: number;
  /** DiffServ code point (0-63) from the ToS byte. Unset means 0 (best effort). */
  dscp?: number;
  /** A traffic generator probe: the id of the flow whose path it traces (see services/traffic.ts). */
  flow?: string;
}

export interface IcmpPacket extends IpHeader {
  kind: 'icmp';
  type: IcmpType;
  /** Echo identifier and sequence. Error messages (time-exceeded, unreachable) copy them from the
   *  packet that caused the error, standing in for the quoted original header. */
  id: number;
  seq: number;
  /** Errors only: the packet that caused the error, so the sender (and NAT) can match it up. */
  original?: IpPacket;
  /** Data bytes in an echo (Windows sends 32; IOS sends 100-byte packets, 72 of them data). */
  bytes?: number;
  /** The Don't Fragment bit. */
  df?: boolean;
  /** Why a packet was unreachable: `frag` is "fragmentation needed and DF set". */
  code?: 'net' | 'host' | 'admin' | 'frag';
  /** With `frag`: the largest packet the next link takes. */
  mtu?: number;
}

/**
 * TCP flag combinations the simulator sends: `syn`, `syn-ack`, `ack`, `psh` (PSH, ACK: data),
 * `fin` (FIN, ACK), `rst` and `rst-ack`. Everything except a bare SYN has the ACK or RST bit set,
 * which is what an ACL's `established` keyword matches.
 */
export type TcpFlags = 'syn' | 'syn-ack' | 'ack' | 'psh' | 'fin' | 'rst' | 'rst-ack';

/** Application bytes in a TCP segment: Telnet and HTTP travel in clear text; SSH and HTTPS are encrypted. */
export interface TcpData {
  tls?: 'ClientHello' | 'ServerHello' | 'Certificate';
  certificate?: import('../services/http').SiteCertificate;
  web?: import('../services/http').WebResponse;
  /** The key share of a TLS greeting. */
  share?: string;
  /** With a certificate: a signature over both greetings, made with its key. */
  proof?: string;
  /** Application data as it travels: sealed with the keys of the session, numbered per direction. */
  record?: { seq: number; sealed: string };
  /** A request to a certificate authority, or its answer. */
  pki?: import('../security/pki').PkiMessage;
  /** The login of a remote-access VPN client, inside TLS. */
  vpn?: VpnControl;
  shareReply?: import('../services/shares').ShareReply;
  officeReply?: import('../services/office').OfficeReply;
  cameraReply?: import('../services/camera').CameraReply;
  app: 'ipp' | 'escl' | 'jetdirect' | 'rtsp' | 'share' | 'sccp' | 'telnet' | 'ssh' | 'http' | 'https';
  text: string;
}

/**
 * A TCP segment. Connections open with the three-way handshake (SYN, SYN-ACK, ACK) and close with
 * FIN, ACK in each direction (see core/tcp.ts). Sequence and acknowledgement numbers are relative
 * to each side's initial sequence number, as Wireshark shows them.
 */
export interface TcpPacket extends IpHeader {
  kind: 'tcp';
  srcPort: number;
  dstPort: number;
  flags: TcpFlags;
  /** Relative sequence number (0 for the SYN). */
  seq?: number;
  /** Relative acknowledgement number (set whenever the ACK bit is). */
  ack?: number;
  /** Receive window advertised. */
  window?: number;
  /** Maximum segment size option, on SYN and SYN-ACK. */
  mss?: number;
  /** Data that fills whole segments travels as one packet here: how long the largest of those segments is. */
  segment?: number;
  /** Telnet keystrokes and output, SSH records or an HTTP request and response. */
  data?: TcpData;
  /** A data segment (`psh`) carrying TACACS+. The simulator skips the handshake for these. */
  tacacs?: TacacsMessage;
  bgp?: BgpMessage;
  ldp?: LdpMessage;
  msdp?: MsdpMessage;
  /** A data segment carrying a whole FTP, SCP or SFTP file transfer (or its reply). */
  transfer?: TransferMessage;
}

/**
 * A file transfer over TCP, squeezed into one request and one reply: FTP on port 21 (user,
 * password and file travel in clear text), SCP and SFTP on port 22 (inside SSH, so encrypted).
 */
export interface TransferMessage {
  protocol: 'ftp' | 'scp' | 'sftp';
  op: 'get' | 'put' | 'reply';
  /** Matches a reply to its request. */
  id: number;
  file: string;
  username?: string;
  password?: string;
  /** The file's contents: in a put, or in the reply to a get. */
  data?: string;
  status?: 'ok' | 'login-failed' | 'not-found';
}

/** TFTP (UDP 69): no login at all. A read or write request, the data, and an ACK or an error. */
export interface TftpMessage {
  op: 'rrq' | 'wrq' | 'data' | 'ack' | 'error';
  id: number;
  file: string;
  data?: string;
  error?: string;
}

/**
 * TACACS+ (TCP 49). The whole body is encrypted with the shared key, so a capture shows only the
 * header. `key` is the key the sender used; a server with a different key cannot read the body.
 */
export interface TacacsMessage {
  type: 'authen' | 'author' | 'acct';
  session: number;
  /** Requests carry the user; replies carry the status. */
  username?: string;
  password?: string;
  status?: 'pass' | 'fail' | 'error' | 'success';
  /** Authorization replies: `priv-lvl` for an EXEC shell. */
  privilege?: number;
  /** Accounting: start or stop record. */
  record?: 'start' | 'stop';
  /** Command authorization and accounting. */
  command?: string;
  level?: number;
  key: string;
}

/**
 * RADIUS (UDP 1812 for authentication, 1813 for accounting). Only the password is hidden with the
 * shared secret; the user name and attributes travel in clear text.
 */
export interface RadiusMessage {
  code: 'access-request' | 'access-accept' | 'access-reject' | 'accounting-request' | 'accounting-response';
  id: number;
  username?: string;
  password?: string;
  /** Access-Accept: Cisco-AVPair `shell:priv-lvl=N`. */
  privilege?: number;
  /** Accounting-Request: Acct-Status-Type. */
  record?: 'start' | 'stop';
  /** NAS-Port-Type: a VTY login, or a wireless client authenticating with 802.1X. */
  portType?: 'Virtual' | 'Wireless-802.11' | 'PPPoEoE' | 'Ethernet';
  /** Service-Type Call-Check: the name and password are the address of a device (MAB). */
  callCheck?: boolean;
  /** Calling-Station-Id and NAS-Port-Id: the device, and the switch port it is on. */
  station?: string;
  portName?: string;
  /** Access-Accept: what the switch port should become. */
  attributes?: RadiusAttributes;
  /** CHAP-Password: the answer to a challenge, when the user did not send the password itself. */
  chap?: ChapProof;
  /** The secret the sender signed with (the Request/Response Authenticator stands in for it). */
  key: string;
}

/** What a server may say about a device it lets in. */
export interface RadiusAttributes {
  /** Tunnel-Private-Group-ID: the number or the name of a VLAN. */
  vlan?: string;
  /** Filter-Id: an ACL of the switch. */
  filter?: string;
  /** `device-traffic-class=voice`. */
  voice?: boolean;
  /** Session-Timeout. */
  timeout?: number;
}

/** A CHAP answer: a digest of the password and the challenge. */
export interface ChapProof {
  id: number;
  challenge: string;
  value: string;
}

/** An SNMP variable binding: an OID and, in responses and sets, its value. */
export interface SnmpVarbind {
  oid: string;
  type?: 'INTEGER' | 'STRING' | 'OID' | 'Timeticks' | 'Counter32' | 'Gauge32' | 'IpAddress' | 'Hex-STRING' | 'noSuchObject' | 'endOfMibView';
  value?: string | number;
}

/** SNMP over UDP 161 (requests) and 162 (traps). */
export interface SnmpMessage {
  version: '1' | '2c' | '3';
  pdu: 'get' | 'getnext' | 'set' | 'response' | 'trap' | 'report';
  requestId: number;
  /** v1/v2c: the community string, sent in clear text. */
  community?: string;
  /** v3 (USM): the user, security level and the passwords the sender keyed with. */
  user?: string;
  level?: 'noAuthNoPriv' | 'authNoPriv' | 'authPriv';
  authKey?: string;
  privKey?: string;
  varbinds: SnmpVarbind[];
  error?: 'noError' | 'noSuchName' | 'noAccess' | 'badValue' | 'notWritable' | 'wrongValue';
  /** v3 reports: why the agent refused the request. */
  report?: 'unknownUserName' | 'wrongDigest' | 'unsupportedSecLevel';
}

/**
 * CAPWAP between a lightweight AP and its controller: control messages on UDP 5246 (discovery,
 * join, echo), and client traffic tunneled on UDP 5247 with the client's frame inside.
 */
/** The security a WLAN asks for, as clients see it in beacons. */
export type WlanSecurity = 'open' | 'wpa2-psk' | 'wpa3-sae' | 'wpa2-enterprise';

/** A WLAN as the controller pushes it to its APs, which beacon it. */
export interface WlanAdvert {
  id: number;
  ssid: string;
  security: WlanSecurity;
  /** Not named in beacons (`config wlan broadcast-ssid disable`): a client has to know it. */
  hidden?: boolean;
}

export interface CapwapMessage {
  type: 'discovery-request' | 'discovery-response' | 'join-request' | 'join-response' | 'echo-request' | 'echo-response' | 'data';
  apName?: string;
  wlcName?: string;
  /** The controller's management address, in discovery responses. */
  wlcIp?: string;
  /** Join and echo responses: the WLANs to beacon and the radio channels (2.4 GHz, 5 GHz) to use. */
  wlans?: WlanAdvert[];
  channels?: [number, number];
  /** The same: whether the 2.4 GHz and the 5 GHz network are switched off. */
  bandsOff?: [boolean, boolean];
  /** Data: the wireless client the frame is from or to, and the 802.11 or Ethernet frame itself. */
  client?: MacAddress;
  inner?: Frame;
}

export interface DhcpMessage {
  op: 'discover' | 'offer' | 'request' | 'ack' | 'nak' | 'release';
  xid: number;
  /** Client hardware address. */
  chaddr: MacAddress;
  /** Address offered or assigned. */
  yiaddr?: Ipv4Address;
  /** Relay agent address, set by the router running `ip helper-address`. */
  giaddr?: Ipv4Address;
  /** Server identifier (option 54). */
  serverId?: Ipv4Address;
  /** Requested address (option 50). */
  requested?: Ipv4Address;
  prefix?: number;
  router?: Ipv4Address;
  dns?: Ipv4Address;
  domain?: string;
  leaseDays?: number;
  /** Other options by number, as text. */
  options?: Record<number, string>;
  /** Boot server and file (`next-server`, `bootfile`). */
  siaddr?: Ipv4Address;
  bootfile?: string;
  /** Relay agent information (option 82), inserted by a DHCP snooping switch. */
  option82?: { circuitId: string; remoteId: string };
  /** Vendor-specific option 43, as hex: Cisco APs read their controller addresses from it. */
  option150?: string;
  option43?: string;
}

/** An HSRP hello (UDP 1985). Active and standby routers send one every hello interval. */
export interface HsrpMessage {
  version: 1 | 2;
  group: number;
  state: 'speak' | 'standby' | 'active';
  priority: number;
  /** The virtual IP, when the sender knows it. */
  vip?: Ipv4Address;
  /** The key the hello is signed with, or the clear text it carries. */
  auth?: { md5: boolean; key: string };
  /** The sender's hello and hold time in milliseconds, when it was told its own. */
  timers?: { hello: number; hold: number };
}

/** A VRRP advertisement (IP protocol 112). Only the master sends them, from the virtual MAC. */
export interface VrrpMessage {
  group: number;
  priority: number;
  vip: Ipv4Address;
  /** Advertisement interval in seconds. */
  interval: number;
  auth?: { md5: boolean; key: string };
}

/**
 * A GLBP hello (UDP 3222). Every member sends one: it carries the sender's AVG priority and state,
 * and from the active virtual gateway the forwarder table (which router answers for which virtual MAC).
 */
export interface GlbpMessage {
  group: number;
  priority: number;
  state: 'speak' | 'standby' | 'active';
  weighting: number;
  vip?: Ipv4Address;
  forwarders?: GlbpForwarder[];
  /** Its weighting fell below the lower threshold: it forwards for nobody. */
  idle?: boolean;
  auth?: { md5: boolean; key: string };
  /** Hello and hold time in seconds; members take those of the active gateway. */
  timers?: { hello: number; hold: number };
}

export interface GlbpForwarder {
  /** 1 to 4: the last byte of the virtual MAC. */
  number: number;
  /** The router the AVG first gave this forwarder to. */
  primary: Ipv4Address;
  /** The router answering for it now (another one after the primary fails). */
  owner: Ipv4Address;
}

/** An NTP request (mode 3) or reply (mode 4) on UDP 123. */
export interface NtpMessage {
  mode: 'client' | 'server';
  /** Server replies: the server's stratum and its clock, in milliseconds since 1970. */
  stratum?: number;
  time?: number;
  /** The server's reference, for `show ntp associations` on the client. */
  reference?: string;
  /** `ntp authenticate`: the number of the key, and proof of knowing it. */
  key?: number;
  mac?: string;
}

/** The DNS record types the simulator serves (CCNA v2.0 objective 4.4, plus SOA for zones). */
export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'PTR' | 'SOA';

/** A resource record. Names are absolute, lower case and without the trailing dot. */
export interface DnsRecord {
  name: string;
  type: DnsType;
  ttl: number;
  /** An address (A, AAAA), a name (CNAME, MX, NS, PTR), or for SOA the primary server. */
  data: string;
  /** MX only: lower is preferred. */
  preference?: number;
  /** SOA only: the responsible mailbox (as a name) and the serial number. */
  rname?: string;
  serial?: number;
}

export type DnsRcode = 'NOERROR' | 'NXDOMAIN' | 'SERVFAIL' | 'REFUSED';

/** A DNS query or response on UDP 53: one question, and in a response the answer, authority and additional sections. */
export interface DnsMessage {
  id: number;
  response: boolean;
  name: string;
  qtype: DnsType;
  /** Recursion desired (queries) and available (responses). */
  rd?: boolean;
  ra?: boolean;
  /** Authoritative answer: the server owns the zone. */
  aa?: boolean;
  rcode?: DnsRcode;
  answers?: DnsRecord[];
  authority?: DnsRecord[];
  additional?: DnsRecord[];
}

/** A syslog message (RFC 3164) to UDP 514. */
export interface SyslogMessage {
  /** Facility * 8 + severity. */
  priority: number;
  severity: number;
  hostname: string;
  text: string;
}

/** One route in a RIPv2 update. A metric of 16 means unreachable. */
export interface RipRoute {
  network: Ipv4Address;
  prefix: number;
  metric: number;
  nextHop?: Ipv4Address;
  tag?: number;
}

export interface RipMessage {
  command: 'request' | 'response';
  version: 1 | 2;
  routes: RipRoute[];
  auth?: KeyedAuth;
}

/** Key-chain authentication (RIP, EIGRP): the password itself, or a digest that does not show it. */
export type KeyedAuth = { mode: 'text'; key: string } | { mode: 'md5'; keyId: number; digest: string };

/** DHCP for IPv6 (RFC 8415), with the options the simulator uses in plain fields. */
export interface Dhcp6Message {
  type: 'solicit' | 'advertise' | 'request' | 'reply' | 'release' | 'information-request';
  xid: number;
  /** The client's identifier, and the server's. */
  duid: string;
  serverDuid?: string;
  /** IA_NA and IA_PD: the client asks for an address, for a prefix. */
  wantAddress?: boolean;
  wantPrefix?: boolean;
  address?: string;
  delegated?: { network: string; prefix: number };
  dns?: string[];
  domain?: string;
  status?: 'NoAddrsAvail' | 'NoPrefixAvail';
  /** Inside a Relay-forward or Relay-reply: the client's link, and its link-local address. */
  relay?: { link: string; peer: string };
}

/** A BFD control packet (UDP 3784). */
export interface BfdMessage {
  state: 'Down' | 'Init' | 'Up';
  mine: number;
  yours: number;
  interval: number;
  minRx: number;
  multiplier: number;
}

/** One flow, as a router counted it. */
export interface NetflowRecord {
  src: Ipv4Address;
  dst: Ipv4Address;
  protocol: number;
  srcPort: number;
  dstPort: number;
  tos: number;
  input: string;
  output: string;
  direction: 'input' | 'output';
  packets: number;
  bytes: number;
  first: number;
  last: number;
}

export interface UdpPacket extends IpHeader {
  kind: 'udp';
  srcPort: number;
  dstPort: number;
  dhcp?: DhcpMessage;
  dhcp6?: Dhcp6Message;
  ldp?: LdpMessage;
  hsrp?: HsrpMessage;
  glbp?: GlbpMessage;
  rtp?: number;
  /** An IP SLA operation measuring the path to a responder. */
  sla?: { id: number; seq: number; reply?: boolean };
  bfd?: BfdMessage;
  /** NetFlow export: finished flows on their way to a collector. */
  netflow?: { version: number; flows: NetflowRecord[] };
  /** One packet of a test stream to a multicast group. */
  stream?: { id: number; seq: number; bytes: number };
  dtmf?: string;
  syslog?: SyslogMessage;
  rip?: RipMessage;
  autorp?: AutoRpMessage;
  tftp?: TftpMessage;
  ntp?: NtpMessage;
  radius?: RadiusMessage;
  snmp?: SnmpMessage;
  capwap?: CapwapMessage;
  dns?: DnsMessage;
  ike?: IkeMessage;
  failover?: FailoverMessage;
  dtls?: DtlsMessage;
  /** ESP inside UDP 4500, for tunnels that cross a NAT (NAT-T). */
  esp?: Pick<EspPacket, 'spi' | 'seq' | 'sealed' | 'size'>;
}

// ---------------------------------------------------------------- OSPF

export type LsaLink =
  /** A point-to-point adjacency: `id` is the neighbor's router ID, `data` our interface address. */
  | { type: 'p2p'; id: Ipv4Address; data: Ipv4Address; cost: number; virtual?: boolean }
  /** A link to a multi-access network: `id` is the DR's interface address, `data` ours. */
  | { type: 'transit'; id: Ipv4Address; data: Ipv4Address; cost: number }
  /** A network with no OSPF neighbors on it (a LAN, a loopback, a passive interface). */
  | { type: 'stub'; id: Ipv4Address; prefix: number; cost: number };

interface LsaHeader {
  advRouter: Ipv4Address;
  /** The area the LSA is flooded in. External (type 5) LSAs belong to no area: they cross them all. */
  area?: number;
  seq: number;
  /** Virtual time the LSA was originated, for the age column. */
  originatedAt: number;
  /** Set when the originator withdraws the LSA (MaxAge); receivers delete it. */
  flushed?: boolean;
}

/** Type 1: every router describes its own links. */
export interface RouterLsa extends LsaHeader {
  lsType: 'router';
  id: Ipv4Address;
  /** The B and E bits: an area border router, an AS boundary router. */
  abr?: boolean;
  asbr?: boolean;
  links: LsaLink[];
}

/** Type 2: the DR describes a multi-access network and the routers attached to it. */
export interface NetworkLsa extends LsaHeader {
  lsType: 'network';
  id: Ipv4Address;
  prefix: number;
  attached: Ipv4Address[];
}

/** Type 3: an area border router tells one area about a network in another. */
export interface SummaryLsa extends LsaHeader {
  lsType: 'summary';
  id: Ipv4Address;
  prefix: number;
  metric: number;
}

/** Type 4: how far an AS boundary router in another area is from this border router. */
export interface AsbrSummaryLsa extends LsaHeader {
  lsType: 'asbr-summary';
  id: Ipv4Address;
  metric: number;
}

/** Type 7: an external route inside a not-so-stubby area; a border router turns it into type 5. */
export interface NssaLsa extends LsaHeader {
  lsType: 'nssa';
  id: Ipv4Address;
  prefix: number;
  metric: number;
  metricType?: 1 | 2;
  tag?: number;
}

/** Type 5: a route from outside OSPF. */
export interface ExternalLsa extends LsaHeader {
  lsType: 'external';
  id: Ipv4Address;
  prefix: number;
  metric: number;
  /** Type 1 adds the cost to reach the advertising router; type 2 (the default) does not. */
  metricType?: 1 | 2;
  tag?: number;
}

/** OSPFv3 type 8: what a router has on one link. It never leaves that link. */
export interface LinkLsa extends LsaHeader {
  lsType: 'link';
  id: string;
  /** The interface of whoever holds the copy. */
  link: string;
  address: string;
  prefixes: { network: string; prefix: number }[];
}

/** OSPFv3 type 9: the networks behind a router or on a multi-access link; in OSPFv2 types 1 and 2 carry them. */
export interface PrefixLsa extends LsaHeader {
  lsType: 'prefix';
  id: string;
  ref: 'router' | 'network';
  /** `host`: an address of the router itself, for the far end of a virtual link (the LA bit). */
  prefixes: { network: string; prefix: number; cost: number; host?: boolean }[];
}

export type Lsa = LinkLsa | PrefixLsa | RouterLsa | NetworkLsa | SummaryLsa | AsbrSummaryLsa | ExternalLsa | NssaLsa;

/** OSPF authentication: a password in the clear (type 1), or a keyed digest that never shows the key (type 2). */
export type OspfAuth = { type: 1; password: string } | { type: 2; keyId: number; digest: string };

export interface OspfHello {
  type: 'hello';
  routerId: Ipv4Address;
  area: number;
  auth?: OspfAuth;
  /** The E and N bits: both ends must agree on what kind of area this is. */
  areaType?: 'stub' | 'nssa';
  prefix: number;
  /** OSPFv3: the number of the sending interface, which stands where OSPFv2 has its address. */
  ifId?: number;
  helloInterval: number;
  deadInterval: number;
  priority: number;
  dr: Ipv4Address;
  bdr: Ipv4Address;
  /** Router IDs heard on this segment. Seeing ourselves here is what makes a neighbor 2-Way. */
  neighbors: Ipv4Address[];
}

/**
 * Database description and link state update. Real OSPF trades LSA headers first and then
 * requests what is missing; the simulator sends whole LSAs in the DBD, which ends in the same state.
 */
export interface OspfDbd {
  type: 'dbd' | 'lsu';
  routerId: Ipv4Address;
  area: number;
  auth?: OspfAuth;
  /** Database descriptions: the IP MTU of the sending interface. */
  mtu?: number;
  /** Database descriptions: when the list was made. On a slow link it arrives after newer LSAs did elsewhere. */
  at?: number;
  lsas: Lsa[];
}

export type OspfMessage = OspfHello | OspfDbd;

export interface OspfPacket extends IpHeader {
  kind: 'ospf';
  ospf: OspfMessage;
}

/** A route in an EIGRP update, with the vector metric the receiver adds its own link to. */
export interface EigrpRouteTlv {
  network: Ipv4Address;
  prefix: number;
  /** Slowest link on the path, in kbps. */
  bandwidth: number;
  /** Total delay, in microseconds. Infinity means unreachable. */
  delay: number;
  hops: number;
  external?: boolean;
  tag?: number;
  /** Who to send to, when that is not the router that says so (`no ip next-hop-self eigrp`). */
  nextHop?: Ipv4Address;
}

export interface EigrpMessage {
  opcode: 'hello' | 'update' | 'query' | 'reply' | 'ack';
  as: number;
  k: [number, number, number, number, number];
  hold?: number;
  routerId: Ipv4Address;
  /** The neighbors a hello sender already hears, so both ends agree before exchanging routes. */
  heard?: Ipv4Address[];
  /** A full update to a new neighbor (the INIT flag). */
  init?: boolean;
  routes?: EigrpRouteTlv[];
  /** A stub router says in its hellos what it advertises; neighbors do not send it queries. */
  stub?: string[];
  auth?: KeyedAuth;
}

export interface EigrpPacket extends IpHeader {
  kind: 'eigrp';
  eigrp: EigrpMessage;
}

export const EIGRP_GROUP: Ipv4Address = '224.0.0.10';
export const EIGRP_MAC: MacAddress = '0100.5e00.000a';
export const RIP_GROUP: Ipv4Address = '224.0.0.9';
export const RIP_MAC: MacAddress = '0100.5e00.0009';

/** BGP messages, carried in TCP 179 segments. */
export interface BgpPath {
  /** Member autonomous systems of a confederation it went through: shown in brackets, not counted. */
  confed?: number[];
  network: Ipv4Address;
  prefix: number;
  nextHop: Ipv4Address;
  asPath: number[];
  origin: 'i' | 'e' | '?';
  med?: number;
  localPref?: number;
  /** `65001:100`, `no-export`, `no-advertise`. */
  communities?: string[];
  /** Set by a route reflector: who brought the route into the AS, and the clusters it has crossed. */
  originatorId?: Ipv4Address;
  clusterList?: Ipv4Address[];
  /** VPNv4: the route distinguisher, the MPLS label to reach it with, and the VRFs it is meant for. */
  rd?: string;
  label?: number;
  routeTargets?: string[];
}

/** The kinds of routes one BGP session can carry. */
export type BgpFamily = 'ipv4' | 'ipv6' | 'vpnv4' | 'vpnv6';

export type BgpMessage =
  | { type: 'open'; as: number; routerId: Ipv4Address; hold: number; md5?: string; families?: BgpFamily[] }
  | { type: 'keepalive' }
  | { type: 'update'; paths: BgpPath[]; withdrawn: { network: Ipv4Address; prefix: number; rd?: string }[]; family?: BgpFamily }
  | { type: 'notification'; code: string };

export interface VrrpPacket extends IpHeader {
  kind: 'vrrp';
  vrrp: VrrpMessage;
}

/** IPsec ESP (IP protocol 50): a packet carried encrypted between two firewalls. Only the SPI and sequence number show. */
export interface EspPacket extends IpHeader {
  kind: 'esp';
  spi: number;
  seq: number;
  /** IV, encrypted packet and authentication tag, in hex. */
  sealed: string;
  /** Bytes from the SPI to the tag. */
  size: number;
}

/**
 * IKEv2 between VPN peers (UDP 500, or 4500 once a NAT was found on the way). SA_INIT agrees on the encryption of the negotiation itself, AUTH
 * proves both sides hold the same pre-shared key and sets up the ESP tunnel, INFORMATIONAL checks that
 * the peer is alive or tears the tunnel down.
 */
export interface IkeMessage {
  /** IKEv2, and the exchanges of IKEv1: main mode (proposals, keys, identity) and quick mode. */
  exchange: 'SA_INIT' | 'AUTH' | 'INFORMATIONAL' | 'MM_SA' | 'MM_KE' | 'MM_AUTH' | 'QM';
  response: boolean;
  /** The initiator's number for this negotiation. */
  session: number;
  /** What the sender offers, best first, or the one proposal the answer picked. */
  proposals?: string[];
  nonce?: string;
  /** Diffie-Hellman: the group and the sender's public share. */
  ke?: { group: number; share: string };
  /** Everything below, encrypted, once both sides have keys. */
  sealed?: string;
  /** Proof of who the sender is: made with the shared key, or signed with the key of `cert`. */
  auth?: string;
  cert?: import('../security/pki').Certificate[];
  /** The tunnel (CHILD_SA): the SPI the sender wants to receive on, ESP proposals and protected networks. */
  child?: { spi: number; proposals: string[]; selectors: { local: string; remote: string }[]; ke?: { group: number; share: string } };
  notify?: 'NO_PROPOSAL_CHOSEN' | 'INVALID_KE_PAYLOAD' | 'AUTHENTICATION_FAILED' | 'TS_UNACCEPTABLE' | 'INVALID_SPI' | 'DELETE' | 'ALIVE';
  /** NAT detection in SA_INIT: the sender's own address, and in the answer the address the request came from. */
  from?: Ipv4Address;
  seen?: Ipv4Address;
  /** A computer rather than a site: the name of its VPN client. */
  client?: string;
  /** The connection profile the computer asks for (its identity, IDi). */
  group?: string;
  /** EAP: the firewall asks who the user is, and the user answers. Encrypted on the wire. */
  eap?: 'request' | { username: string; password: string };
  /** The firewall also (or only) wants a certificate of the user. */
  wants?: 'certificate' | 'both';
  /** Configuration payload: address, DNS servers and networks for the computer. */
  config?: VpnControl;
  /** Why the login was refused or the session ended. */
  reason?: string;
}

/** A remote-access VPN client logging in over TLS, and the firewall's answer. */
export type VpnControl =
  | { op: 'login'; username: string; password: string; group?: string; client: string; /** The user's certificate, and proof that its key is here. */ cert?: import('../security/pki').Certificate[]; proof?: string }
  | { op: 'accept'; session: string; address?: Ipv4Address; prefix: number; address6?: string; prefix6?: number; dns: Ipv4Address[]; domain?: string; banner?: string; /** Networks behind the tunnel; everything when absent. */ routes?: { network: Ipv4Address; prefix: number }[]; mtu: number; group: string }
  | { op: 'reject'; reason: string; groups?: string[] };

/** DTLS (UDP 443) between a VPN client and the firewall: packets of the user, and "are you there?". */
export interface DtlsMessage {
  type: 'data' | 'dpd' | 'dpd-ack' | 'bye';
  session: string;
  /** What `data` carries, sealed with keys from the TLS login. */
  esp?: Pick<EspPacket, 'spi' | 'seq' | 'sealed' | 'size'>;
  reason?: string;
}

/** What travels inside a PPP session: link setup, the login, the address, then ordinary IP packets. */
export type PppPayload =
  | { protocol: 'LCP'; code: PppCode | 'Terminate-Request' | 'Terminate-Ack' | 'Echo-Request' | 'Echo-Reply'; id: number; mru?: number; magic?: string; auth?: 'chap' | 'pap' }
  | { protocol: 'PAP'; code: 'Authenticate-Request' | 'Authenticate-Ack' | 'Authenticate-Nak'; id: number; username?: string; password?: string; message?: string }
  | { protocol: 'CHAP'; code: 'Challenge' | 'Response' | 'Success' | 'Failure'; id: number; name?: string; value?: string; message?: string }
  | { protocol: 'IPCP'; code: PppCode; id: number; address?: Ipv4Address; dns?: Ipv4Address[] }
  | { protocol: 'IPV6CP'; code: PppCode; id: number; interfaceId: string }
  | { protocol: 'IP'; packet: IpPacket }
  | { protocol: 'IPv6'; packet: Ipv6Packet };

export type PppCode = 'Configure-Request' | 'Configure-Ack' | 'Configure-Nak' | 'Configure-Reject';

/**
 * PPP over Ethernet, as DSL and fibre-to-the-home subscribers dial in. Discovery (ethertype 0x8863)
 * finds the provider's access concentrator and gets a session number; everything after that travels in
 * session frames (0x8864), eight bytes shorter than Ethernet allows: hence the MTU of 1492.
 */
export interface PppoePacket {
  kind: 'pppoe';
  code: 'PADI' | 'PADO' | 'PADR' | 'PADS' | 'PADT' | 'SESSION';
  session: number;
  service?: string;
  /** The access concentrator's name, in its offer. */
  ac?: string;
  /** Chosen by the client, so it can tell answers to its own dial apart. */
  hostUniq?: string;
  /** The concentrator's cookie, which the client must return. */
  cookie?: string;
  error?: string;
  ppp?: PppPayload;
}

/** Between the two units of a failover pair: hellos on every interface, configuration and connections on the failover link. */
export interface FailoverMessage {
  unit: 'primary' | 'secondary';
  hostname: string;
  role: 'negotiation' | 'active' | 'standby' | 'failed';
  /** Grows each time a unit takes over; the higher one is right about who is active. */
  term: number;
  /** Monitored interfaces that work. */
  health: number;
  /** Monitored interfaces that are enabled and do not work. */
  failures: number;
  /** The active unit was told to step down. */
  yield?: boolean;
  /** Burned-in MAC addresses by interface, so the active unit can always use the primary's. */
  macs: Record<string, MacAddress>;
  /** The configuration the sender runs, as a digest, and the text itself when it is being replicated. */
  configDigest: string;
  config?: string;
  /** Connections and tunnels, as the active unit knows them. */
  state?: unknown;
}

export const OSPF_ALL_ROUTERS: Ipv4Address = '224.0.0.5';
export const OSPF_ALL_ROUTERS_MAC: MacAddress = '0100.5e00.0005';
/** The same groups in IPv6: OSPFv3, RIPng and EIGRP. */
export const OSPF6_GROUP = 'ff02::5';
export const RIP6_GROUP = 'ff02::9';
export const EIGRP6_GROUP = 'ff02::a';

export interface ArpPacket {
  kind: 'arp';
  op: 'request' | 'reply';
  senderMac: MacAddress;
  senderIp: Ipv4Address;
  targetMac: MacAddress;
  targetIp: Ipv4Address;
}

/** IP packets, i.e. everything that is routed (ARP is not). */
export type IpPacket = IcmpPacket | TcpPacket | UdpPacket | OspfPacket | VrrpPacket | EigrpPacket | EspPacket | GrePacket | IpipPacket | IgmpPacket | PimPacket;

/** GRE (IP protocol 47), or an IP packet right inside another (`ipip`, protocol 4). Without `inner` it is a keepalive coming home. */
export interface GrePacket extends IpHeader {
  kind: 'gre';
  key?: number;
  inner?: IpPacket | Ipv6Packet | IsisPacket;
  nhrp?: NhrpMessage;
}

/** NHRP, right inside GRE: who is at which outside address of a DMVPN. */
export interface NhrpMessage {
  type: 'registration-request' | 'registration-reply' | 'resolution-request' | 'resolution-reply' | 'redirect';
  /** The tunnel address and the outside address of the sender. */
  from: Ipv4Address;
  nbma: Ipv4Address;
  target: Ipv4Address;
  holdtime: number;
  authentication?: string;
  unique?: boolean;
  refused?: boolean;
  hops?: number;
  /** What a resolution covers. */
  network?: Ipv4Address;
  prefix?: number;
}

export interface IpipPacket extends IpHeader {
  kind: 'ipip';
  key?: undefined;
  inner?: IpPacket | Ipv6Packet;
}

/** One group in an IGMP report. `include` nobody means leaving; `exclude` nobody means anybody may send. */
export interface IgmpRecord {
  group: Ipv4Address;
  mode: 'include' | 'exclude';
  sources: Ipv4Address[];
}

export type IgmpMessage =
  /** Without `group` it asks about all of them. `maxResp` in seconds. */
  | { type: 'query'; version: number; group?: Ipv4Address; maxResp: number }
  | { type: 'report'; version: number; records: IgmpRecord[] }
  | { type: 'leave'; version: 2; group: Ipv4Address };

/** IGMP (IP protocol 2): hosts tell the routers and switches on their link which groups they listen to. */
export interface IgmpPacket extends IpHeader {
  kind: 'igmp';
  igmp: IgmpMessage;
}

/** (*, G) without a source. `rpt`: this source on the shared tree. */
export interface PimEntry {
  group: Ipv4Address;
  source?: Ipv4Address;
  rpt?: boolean;
}

/** A rendezvous point a bootstrap router tells everybody about. */
export interface PimRp {
  address: Ipv4Address;
  priority: number;
  groups: { network: Ipv4Address; prefix: number }[];
}

/** Auto-RP, in UDP 496: candidates announce themselves to 224.0.1.39, the mapping agent tells everybody on 224.0.1.40. */
export type AutoRpMessage =
  | { type: 'announce'; rp: PimRp }
  | { type: 'discovery'; agent: Ipv4Address; rps: PimRp[] };

export type PimMessage =
  | { type: 'hello'; holdtime: number; priority: number; addresses?: Ipv4Address[] }
  | { type: 'join-prune'; upstream: Ipv4Address; joins: PimEntry[]; prunes: PimEntry[] }
  | { type: 'graft'; upstream: Ipv4Address; joins: PimEntry[] }
  | { type: 'register'; source: Ipv4Address; group: Ipv4Address; inner?: IpPacket }
  | { type: 'register-stop'; source: Ipv4Address; group: Ipv4Address }
  | { type: 'assert'; source: Ipv4Address; group: Ipv4Address; rpt: boolean; ad: number; metric: number }
  | { type: 'bootstrap'; bsr: Ipv4Address; priority: number; hash: number; rps: PimRp[] }
  | { type: 'rp-advertise'; rp: PimRp };

/** PIM version 2 (IP protocol 103): routers build the trees multicast follows. */
export interface PimPacket extends IpHeader {
  kind: 'pim';
  pim: PimMessage;
}

const IP_KINDS = new Set<string>(['icmp', 'tcp', 'udp', 'ospf', 'vrrp', 'eigrp', 'esp', 'gre', 'ipip', 'igmp', 'pim']);
export function isIpPacket(p: Packet): p is IpPacket {
  return IP_KINDS.has(p.kind);
}

/** The IP packet in a frame, also when it travels in a PPPoE session. */
export function ipOf(p: Packet): IpPacket | undefined {
  if (isIpPacket(p)) return p;
  return p.kind === 'pppoe' && p.ppp?.protocol === 'IP' ? p.ppp.packet : undefined;
}

// ---------------------------------------------------------------- IS-IS

export type IsisLevel = 1 | 2;
/** How metrics are written: 6 bits, 24 bits, or both. */
export type IsisStyle = 'narrow' | 'wide' | 'transition';

export interface IsisHello {
  type: 'hello';
  /** A LAN hello for one level, or a point-to-point hello for all of them. */
  lan: boolean;
  levels: IsisLevel[];
  system: string;
  areas: string[];
  priority: number;
  /** The designated system's number for the LAN. */
  lanId?: string;
  hold: number;
  /** The size the hello is padded to; 0 without padding. */
  mtu: number;
  /** Who we hear: MAC addresses on a LAN, system IDs on a point-to-point link. */
  heard: string[];
  ip?: Ipv4Address;
  prefix?: number;
  ip6?: string;
  auth?: KeyedAuth;
}

export interface IsisPrefix {
  network: string;
  prefix: number;
  metric: number;
  external?: boolean;
  /** Came down from level 2: never goes back up. */
  down?: boolean;
}

/** A link state PDU: what one system, or one LAN (a pseudonode), knows about itself. */
export interface IsisLsp {
  /** `<system>.<pseudonode>-<fragment>`. */
  id: string;
  seq: number;
  /** Seconds left; 0 withdraws it. */
  lifetime: number;
  hostname?: string;
  areas: string[];
  attached: boolean;
  overload: boolean;
  style: IsisStyle;
  /** Multi-topology: the neighbors marked `six` are the IPv6 topology. */
  mt: boolean;
  neighbors: { id: string; metric: number; six: boolean }[];
  ip: IsisPrefix[];
  ip6: IsisPrefix[];
}

export interface IsisSeq {
  id: string;
  seq: number;
  lifetime: number;
}

export type IsisPdu =
  | IsisHello
  | { type: 'lsp'; level: IsisLevel; lsp: IsisLsp; auth?: KeyedAuth }
  | { type: 'csnp' | 'psnp'; level: IsisLevel; system: string; entries: IsisSeq[]; auth?: KeyedAuth };

/** IS-IS runs right on top of Ethernet (LLC 0xFE), without IP. */
export interface IsisPacket {
  kind: 'isis';
  isis: IsisPdu;
}

// ---------------------------------------------------------------- Layer 2 control protocols

/** A bridge ID: priority (with the VLAN added as the system ID extension) then the switch MAC. */
export interface BridgeId {
  priority: number;
  mac: MacAddress;
}

/** A Rapid PVST+ BPDU. PVST+ sends one per VLAN, so the VLAN travels in the BPDU itself. */
export interface BpduPacket {
  kind: 'bpdu';
  vlan: number;
  root: BridgeId;
  /** Cost from the sender to the root. */
  rootCost: number;
  bridge: BridgeId;
  /** Port priority and number, as `show spanning-tree` prints them ("128.1"). */
  portId: { priority: number; number: number };
  /** Bridges the BPDU has crossed since the root. Stale information dies at max age (20). */
  messageAge: number;
  /** The timers of the root bridge, in seconds, when they are not 2, 20 and 15. */
  timers?: { hello: number; maxAge: number; forward: number };
  /** Topology change: whoever hears it forgets the addresses it learned, and passes it on over this many bridges. */
  tc?: number;
  /** A notification towards the root: only the topology change counts, not the bridge it names. */
  tcn?: boolean;
  /** Multiple spanning tree: the region of the sender. `vlan` is the instance then. */
  mst?: { name: string; revision: number; digest: string };
}

/** PAgP or LACP: each member port tells the far end how it is set up, so both sides agree to bundle. */
interface ChannelPduFields {
  mode: 'active' | 'passive' | 'desirable' | 'auto';
  /** The sending switch, so ports wired to different switches never bundle together. */
  system: MacAddress;
  group: number;
  /** LACP: `lacp port-priority`, and whether it wants a message every second. */
  priority?: number;
  fast?: boolean;
}

export type ChannelPdu = (ChannelPduFields & { kind: 'lacp' }) | (ChannelPduFields & { kind: 'pagp' });

/**
 * A CDP or LLDP advertisement: who the sender is, which port it left from and what it can do.
 * Both protocols carry the same facts, so one shape serves both.
 */
interface DiscoveryFields {
  deviceId: string;
  /** Full interface name of the sending port. */
  portId: string;
  platform: string;
  /** CDP letters (R, B, S, I) for CDP; LLDP letters (R, B) for LLDP. */
  capabilities: string[];
  /** The sender's management address, if it has one. */
  address?: Ipv4Address;
  /** CDP only: the sending port's native (or access) VLAN. */
  voiceVlan?: number;
  nativeVlan?: number;
  /** CDP only: how the sending port runs. */
  duplex?: 'full' | 'half';
  /** Seconds a receiver keeps the entry: 180 for CDP, 120 for LLDP. */
  holdtime: number;
  version: string;
  /** LLDP chassis ID: the sender's base MAC. */
  chassisId: MacAddress;
}

export type DiscoveryPdu = (DiscoveryFields & { kind: 'cdp' }) | (DiscoveryFields & { kind: 'lldp' });

export const STP_MAC: MacAddress = '0100.0ccc.cccd';
export const VTP_MAC: MacAddress = '0100.0ccc.cccc';
export const CDP_MAC: MacAddress = '0100.0ccc.cccc';
export const LLDP_MAC: MacAddress = '0180.c200.000e';
export const HSRP_V1_GROUP: Ipv4Address = '224.0.0.2';
export const HSRP_V2_GROUP: Ipv4Address = '224.0.0.102';
export const HSRP_V1_MAC: MacAddress = '0100.5e00.0002';
export const HSRP_V2_MAC: MacAddress = '0100.5e00.0066';
export const VRRP_GROUP: Ipv4Address = '224.0.0.18';
export const VRRP_MAC: MacAddress = '0100.5e00.0012';
/** GLBP shares 224.0.0.102 with HSRP version 2, on its own UDP port. */
export const GLBP_GROUP: Ipv4Address = '224.0.0.102';
export const SLOW_PROTOCOLS_MAC: MacAddress = '0180.c200.0002';

// ---------------------------------------------------------------- IPv6

export type Icmpv6Type = 'echo-request' | 'echo-reply' | 'time-exceeded' | 'unreachable' | 'ns' | 'na' | 'rs' | 'ra';

/**
 * IPv6 with an ICMPv6 payload. Neighbor Discovery (NS, NA, RS, RA) replaces ARP and carries
 * SLAAC. TCP and UDP over IPv6 travel in `Ipv6DataPacket`.
 */
export interface Icmpv6Packet {
  kind: 'icmpv6';
  src: string;
  dst: string;
  hopLimit: number;
  type: Icmpv6Type;
  id: number;
  seq: number;
  /** NS and NA: the address being resolved. */
  target?: string;
  /** NA and RA: the sender's link-layer address. */
  mac?: MacAddress;
  /** RA: on-link prefixes for SLAAC. */
  prefixes?: { prefix: string; length: number; noAuto?: boolean }[];
  /** RA: addresses (M) or only other settings (O) come from DHCPv6. */
  managed?: boolean;
  other?: boolean;
  /** Errors only: the packet that caused the error. */
  original?: Ipv6Packet;
  /** RA: how long the router may be used, in seconds, how it ranks among others, and the timers for hosts. */
  lifetime?: number;
  preference?: 'high' | 'low';
  reachable?: number;
  retransmit?: number;
  /** Why a packet was unreachable. With `frag` this is a Packet Too Big message. */
  code?: IcmpPacket['code'];
  /** Packet Too Big: what would fit. RA: the MTU of the link, when it was set. */
  mtu?: number;
}

/** IPv6 with TCP or UDP inside; the addresses of `inner` are the same as those of the header. */
export interface Ipv6DataPacket {
  kind: 'ipv6';
  src: string;
  dst: string;
  hopLimit: number;
  inner: TcpPacket | UdpPacket | EspPacket | OspfPacket | EigrpPacket | IgmpPacket | PimPacket;
}

export type Ipv6Packet = Icmpv6Packet | Ipv6DataPacket;

export const isIpv6Packet = (p: Packet): p is Ipv6Packet => p.kind === 'icmpv6' || p.kind === 'ipv6';

// ---------------------------------------------------------------- 802.11

/**
 * 802.11 management frames and EAPOL between a wireless client and its AP. With a lightweight
 * AP these are relayed to the controller inside CAPWAP, which makes every decision (split MAC).
 */
export interface Dot11Frame {
  kind: 'dot11';
  subtype: 'auth' | 'assoc-request' | 'assoc-response' | 'deauth' | 'eapol-key' | 'eap';
  /** Authentication: open system, or WPA3's SAE (the password is proven without being sent). */
  algorithm?: 'open' | 'sae';
  ssid?: string;
  /** 0 is success; other values are IEEE status or reason codes. */
  status?: number;
  reason?: string;
  /** Association request: the security the client offers. */
  akm?: 'none' | 'psk' | 'sae' | '802.1x';
  /** EAPOL-Key: message 1 to 4 of the 4-way handshake. */
  message?: 1 | 2 | 3 | 4;
  /** EAPOL-Key message 2: a MIC derived from the client's key; SAE: the password-derived commit. */
  mic?: string;
  /** EAP: identity request or response, credentials (stands in for PEAP), success or failure. */
  eap?: 'request-identity' | 'response-identity' | 'credentials' | 'success' | 'failure';
  identity?: string;
  password?: string;
}

/** Layer 3 payloads the engine understands. New protocols extend this union. */
/** VTP between switches: a summary and the VLANs in one. */
/** The group address of the port access entity (IEEE 802.1X). */
export const EAPOL_MAC: MacAddress = '0180.c200.0003';

/** EAP over LAN between a device and the switch port it is plugged into. */
export interface EapolFrame {
  kind: 'eapol';
  type: 'start' | 'logoff' | 'eap';
  /** `credentials` stands in for the PEAP exchange. */
  eap?: 'request-identity' | 'response-identity' | 'request' | 'credentials' | 'success' | 'failure';
  identity?: string;
  password?: string;
}

export interface VtpPacket {
  kind: 'vtp';
  domain: string;
  version: number;
  revision: number;
  /** Stands for the MD5 digest with the password in it. */
  digest: string;
  updater: string;
  vlans: [number, string][];
}

export type Packet = VtpPacket | EapolFrame | ArpPacket | IpPacket | PppoePacket | Ipv6Packet | BpduPacket | ChannelPdu | DiscoveryPdu | IsisPacket | Dot11Frame;

/** An Ethernet II frame, optionally carrying an 802.1Q tag while on a trunk. */
export interface Frame {
  src: MacAddress;
  dst: MacAddress;
  vlan?: number;
  /** The customer's own tag inside a provider's (802.1Q tunneling). */
  innerVlan?: number;
  /** MPLS labels in front of an IP packet, top of the stack first. */
  mpls?: MplsLabel[];
  payload: Packet;
}

export interface MplsLabel {
  label: number;
  ttl: number;
}

/** Between rendezvous points: which sources are sending (`sa`), or just that we are here. */
export type MsdpMessage = { type: 'keepalive' } | { type: 'sa'; rp: Ipv4Address; sources: { source: Ipv4Address; group: Ipv4Address }[] };

/** LDP: hellos to all routers on a link (UDP 646), then a session (TCP 646) that hands out labels. */
export type LdpMessage =
  | { type: 'hello'; id: Ipv4Address; transport: Ipv4Address; /** Mappings heard in this session, by neighbor: a lost one is sent again, as TCP would. */ got?: Record<Ipv4Address, number> }
  | { type: 'init'; id: Ipv4Address }
  | { type: 'mapping'; /** Everything there is, in place of what was said before. */ all?: boolean; labels: { network: Ipv4Address; prefix: number; label: number }[]; withdrawn: { network: Ipv4Address; prefix: number }[]; addresses?: Ipv4Address[] };
