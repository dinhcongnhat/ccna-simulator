import { BROADCAST_MAC, ipToInt } from '../core/addressing';
import type { SyslogMessage, DhcpMessage, SnmpMessage, TcpPacket, TransferMessage, UdpPacket } from '../core/frames';
import { AaaServerService } from '../services/aaa-server';
import { DhcpServer } from '../services/dhcp';
import { ZoneSet, loadZones } from '../services/dns';
import type { Interface } from './device';
import { LIMITED_BROADCAST, type SynTiming } from './ip-device';
import { formatVarbind, translateOid } from '../services/snmp';
import { Pc } from './pc';
import { setPortType, type PortType } from './ports';

/** UDP ports a RADIUS server answers on: the standard pair and the old Cisco pair. */
const RADIUS_PORTS = [1812, 1813, 1645, 1646];

/**
 * A Linux server: everything a PC does, plus the network services the operations labs need. It is
 * an AAA server (RADIUS and TACACS+, like ISE), an SNMP manager with a trap receiver, and an
 * automation host with files for Ansible inventories and playbooks. It is also a file server:
 * TFTP (UDP 69) is always on, and FTP (TCP 21) and SCP/SFTP (TCP 22) open once it has a user.
 */
export class Server extends Pc {
  override readonly kind = 'server' as const;
  readonly aaa: AaaServerService;
  /** Full Packet Tracer–style DHCP server engine (responds on UDP 67 when enabled). */
  readonly dhcpServer = new DhcpServer();
  dhcpEnabled = false;
  dnsEnabled = true;
  syslogEnabled = true;
  ntpEnabled = true;
  /** Text files on the server (playbooks, inventories), by path. */
  readonly files = new Map<string, string>();
  /** Accounts for FTP, SCP and SFTP, by user name. */
  readonly fileUsers = new Map<string, string>();
  /** One line per file transfer served, newest last (`cat /var/log/xferlog`). */
  readonly transferLog: string[] = [];
  /** One line per DNS query answered (`cat /var/log/named.log`). */
  readonly queryLog: string[] = [];
  /** Lines `snmptrapd` wrote, newest last. */
  readonly trapLog: string[] = [];
  /** Syslog messages received on UDP 514, newest last. */
  readonly syslogLog: string[] = [];
  /** Flows that routers exported to this server. */
  readonly netflowLog: (import('../core/frames').NetflowRecord & { exporter: string; port: number; at: number })[] = [];
  /** The same messages in parts, for the Syslog table. */
  readonly syslogMessages: ({ at: number; from: string } & SyslogMessage)[] = [];
  private readonly snmpReplies = new Map<number, SnmpMessage>();
  private snmpId = 1000;

  /** Servers run Linux, whose packets start at 64. */
  protected override readonly initialTtl = 64;

  constructor(hostname: string) {
    super(hostname);
    this.httpTitle = 'OneNetLab Enterprise Web Server';
    this.httpBody = '<h1>Welcome to OneNetLab Server</h1><p>HTTP/HTTPS service is running.</p>';
    this.aaa = new AaaServerService(() => this.now);
  }

  /** Most ports, with network cards of any kind. */
  static readonly MAX_PORTS = 9;

  /** Fits a network card with more ports: eth1, eth2 and so on, each with an address of its own. */
  addPorts(count: number, type: PortType = 'ge'): Interface[] {
    const have = this.interfaces.filter((i) => i.kind === 'physical').length;
    if (!Number.isInteger(count) || count < 1 || have + count > Server.MAX_PORTS) throw new Error(`${this.hostname} supports at most ${Server.MAX_PORTS} ports (has ${have})`);
    const added = this.appendPhysicalPorts(Array.from({ length: count }, (_, k) => `Ethernet${have + k}`), true);
    for (const p of added) setPortType(p, type);
    return added;
  }

  /** The ports of its extra network cards. */
  get cards(): Interface[] {
    return this.interfaces.filter((i) => i.kind === 'physical' && i !== this.nic);
  }

  /** The address of an extra port, or none. The way out stays the default gateway of eth0. */
  addressCard(port: Interface, address?: string, prefix = 24): void {
    if (!this.cards.includes(port)) throw new Error(`${port.name} is not an extra network port of ${this.hostname}`);
    if (address) {
      ipToInt(address);
      if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) throw new Error('A prefix is 1 to 32');
      port.ip = { address, prefix };
    } else port.ip = undefined;
    this.arpTable.clear();
  }

  /** Linux (tcp_syn_retries 6): SYNs at 0, 1, 3, 7, 15, 31 and 63 s, giving up at 127 s. */
  protected override get synTiming(): SynTiming {
    return { rto: 1_000, retries: 6 };
  }

  protected override get listeningPorts(): readonly number[] {
    return [
      ...super.listeningPorts,
      ...(this.aaa.clients.size ? [49] : []),
      ...(this.fileUsers.size ? [21, 22] : []),
    ];
  }

  /**
   * The DNS server (BIND): every file named `<zone>.zone` or `db.<zone>` is a zone, read afresh on
   * each query, so an edit takes effect at once. With no zone file, nothing listens on UDP 53.
   */
  get dnsZones(): ZoneSet {
    return new ZoneSet(loadZones(this.files));
  }

  /** True while the AAA service has any network device to serve. */
  get aaaRunning(): boolean {
    return this.aaa.clients.size > 0;
  }

  protected override handleDhcp(iface: Interface, p: UdpPacket): boolean {
    if (p.dstPort === 68) return super.handleDhcp(iface, p);
    // Each network card serves the clients of its own network.
    const own = (iface.ip ?? this.nic.ip)?.address;
    if (!this.dhcpEnabled || !own || !p.dhcp || (iface !== this.nic && !iface.ip)) return false;
    const msg = p.dhcp;
    const toUs = p.dst === LIMITED_BROADCAST || this.interfaces.some((i) => i.ip?.address === p.dst);
    if (!toUs) return false;
    const via = msg.giaddr ?? own;
    const pool = this.dhcpServer.poolFor(via);
    if (pool || msg.op === 'release') {
      const reserved = [own];
      if (pool?.defaultRouter) reserved.push(pool.defaultRouter);
      if (pool?.dns) reserved.push(pool.dns);
      const reply = this.dhcpServer.respond(msg, via, own, reserved, this.now);
      if (reply) this.sendDhcpReply(reply, iface.ip ? iface : this.nic);
      return true;
    }
    return false;
  }

  private sendDhcpReply(reply: DhcpMessage, out: Interface): void {
    if (!out.ip) return;
    if (reply.giaddr) {
      this.sendIp({ kind: 'udp', src: out.ip.address, dst: reply.giaddr, ttl: 64, srcPort: 67, dstPort: 67, dhcp: reply });
    } else {
      this.transmitL3(out, BROADCAST_MAC, {
        kind: 'udp',
        src: out.ip.address,
        dst: LIMITED_BROADCAST,
        ttl: 64,
        srcPort: 67,
        dstPort: 68,
        dhcp: reply,
      });
    }
  }

  protected override handleUdp(p: UdpPacket): void {
    if (p.tftp && p.dstPort === 69) return this.tftp(p);
    if (p.dns && !p.dns.response && p.dstPort === 53 && this.dnsEnabled) return this.dns(p);
    if (p.dstPort === 514 && this.syslogEnabled) {
      const s = Math.floor(this.now / 1000);
      const ts = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      const m = p.syslog;
      this.syslogLog.push(m ? `${ts} ${p.src} <${m.priority}>${m.hostname}: ${m.text}` : `${ts} ${p.src} (malformed syslog datagram)`);
      if (this.syslogLog.length > 1000) this.syslogLog.splice(0, this.syslogLog.length - 1000);
      if (m) {
        this.syslogMessages.push({ at: this.now, from: p.src, ...m });
        if (this.syslogMessages.length > 1000) this.syslogMessages.splice(0, this.syslogMessages.length - 1000);
      }
      return;
    }
    if (p.netflow) {
      this.netflowLog.push(...p.netflow.flows.map((f) => ({ ...f, exporter: p.src, port: p.dstPort, at: this.now })));
      if (this.netflowLog.length > 5000) this.netflowLog.splice(0, this.netflowLog.length - 5000);
      return;
    }
    if (p.radius && RADIUS_PORTS.includes(p.dstPort) && this.aaaRunning) {
      const reply = this.aaa.radius(p.src, p.radius);
      if (reply) this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 64, srcPort: p.dstPort, dstPort: p.srcPort, radius: reply });
      return;
    }
    if (!p.snmp) return;
    if (p.dstPort === 162 && p.snmp.pdu === 'trap') return this.logTrap(p.src, p.snmp);
    if (p.snmp.pdu === 'response' || p.snmp.pdu === 'report') this.snmpReplies.set(p.snmp.requestId, p.snmp);
  }

  protected override handleTcpData(p: TcpPacket): void {
    if (p.transfer && (p.dstPort === 21 || p.dstPort === 22) && this.fileUsers.size) return this.serveTransfer(p, p.transfer);
    if (!p.tacacs || p.dstPort !== 49 || !this.aaaRunning) return;
    const reply = this.aaa.tacacs(p.src, p.tacacs);
    if (reply) this.sendIp({ kind: 'tcp', src: p.dst, dst: p.src, ttl: 64, srcPort: 49, dstPort: p.srcPort, flags: 'psh', tacacs: reply });
  }

  private dns(p: UdpPacket): void {
    const zones = this.dnsZones;
    if (!zones.zones.length || p.dst === LIMITED_BROADCAST) return;
    const q = p.dns!;
    const reply = zones.answer(q);
    this.queryLog.push(`client ${p.src}#${p.srcPort}: query: ${q.name} IN ${q.qtype} ${q.rd ? '+' : '-'} (${p.dst}) -> ${reply.rcode}`);
    this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 64, srcPort: 53, dstPort: p.srcPort, dns: reply });
  }

  /** TFTP has no login: anyone who can reach the server reads and writes its files. */
  private tftp(p: UdpPacket): void {
    const m = p.tftp!;
    const reply = (msg: Omit<NonNullable<UdpPacket['tftp']>, 'id' | 'file'>) =>
      this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 64, srcPort: 69, dstPort: p.srcPort, tftp: { id: m.id, file: m.file, ...msg } });
    if (m.op === 'wrq') {
      this.files.set(m.file, m.data ?? '');
      this.logTransfer('tftp', p.src, 'i', m.file, undefined);
      return reply({ op: 'ack' });
    }
    if (m.op !== 'rrq') return;
    const data = this.files.get(m.file);
    if (data === undefined) return reply({ op: 'error', error: 'File not found' });
    this.logTransfer('tftp', p.src, 'o', m.file, undefined);
    reply({ op: 'data', data });
  }

  private serveTransfer(p: TcpPacket, m: TransferMessage): void {
    const reply = (status: TransferMessage['status'], data?: string) =>
      this.sendIp({ kind: 'tcp', src: p.dst, dst: p.src, ttl: 64, srcPort: p.dstPort, dstPort: p.srcPort, flags: 'psh', transfer: { protocol: m.protocol, op: 'reply', id: m.id, file: m.file, status, data } });
    if (m.op === 'reply') return;
    if (m.protocol === 'ftp' ? p.dstPort !== 21 : p.dstPort !== 22) return;
    if (!m.username || !this.fileUsers.has(m.username) || this.fileUsers.get(m.username) !== m.password) return reply('login-failed');
    if (m.op === 'put') {
      this.files.set(m.file, m.data ?? '');
      this.logTransfer(m.protocol, p.src, 'i', m.file, m.username);
      return reply('ok');
    }
    const data = this.files.get(m.file);
    if (data === undefined) return reply('not-found');
    this.logTransfer(m.protocol, p.src, 'o', m.file, m.username);
    reply('ok', data);
  }

  /** xferlog style: direction i (upload) or o (download). */
  private logTransfer(protocol: string, src: string, dir: 'i' | 'o', file: string, user: string | undefined): void {
    this.transferLog.push(`${protocol.toUpperCase().padEnd(4)} ${src.padEnd(15)} ${dir} ${(this.files.get(file) ?? '').length} bytes /${file} ${user ?? 'anonymous'}`);
  }

  private logTrap(src: string, m: SnmpMessage): void {
    const trapOid = m.varbinds.find((v) => v.oid === '1.3.6.1.6.3.1.1.4.1.0');
    const who = m.version === '3' ? `v3, user ${m.user}` : `v${m.version}, community ${m.community}`;
    const s = Math.floor(this.now / 1000);
    const t = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    this.trapLog.push(`${t} Trap from ${src} (${who}): ${trapOid ? translateOid(String(trapOid.value)) : 'unknown'}`);
    for (const v of m.varbinds) if (v !== trapOid) this.trapLog.push(`    ${formatVarbind(v)}`);
  }

  /**
   * Sends one SNMP request to an agent and runs the network until it answers. Returns undefined
   * on a timeout: a wrong community, an ACL, or no route all look the same to the manager.
   */
  snmpRequest(dst: string, msg: Omit<SnmpMessage, 'requestId'>): SnmpMessage | undefined {
    const requestId = ++this.snmpId;
    const snmp: SnmpMessage = { ...msg, requestId };
    if (!this.originate(dst, (src) => ({ kind: 'udp', src, dst, ttl: 64, srcPort: 50161, dstPort: 161, snmp }))) return undefined;
    this.network?.run();
    const reply = this.snmpReplies.get(requestId);
    this.snmpReplies.delete(requestId);
    return reply;
  }
}
