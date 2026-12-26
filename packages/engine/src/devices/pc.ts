import { EAPOL_MAC, type EapolFrame } from '../core/frames';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { isV6, toIpv6 } from '../ipv6/convert';
import { CameraService, DEFAULT_CAMERA_AIM, cameraAim, type CameraAim } from '../services/camera';
import { OfficeService } from '../services/office';
import { FolderShare } from '../services/shares';
import { Handset } from '../services/cme';
import { HttpService, HTML } from '../services/http';
import type { Tcb } from '../core/tcp';
import type { TcpData } from '../core/frames';
import type { StaticRoute, SynTiming } from './ip-device';
import { RemoteClient } from '../services/vpn-client';
import type { TrafficFlow } from '../services/traffic';
import { BROADCAST_MAC, ipToInt, isValidIp, type Ipv4Address } from '../core/addressing';
import { ALL_NODES, ipv6MulticastMac, ipv6Network, isLinkLocal, isValidIpv6, normaliseIpv6, type Ipv6Address } from '../core/ipv6';
import type { DhcpMessage, Dot11Frame, Frame, PppoePacket, UdpPacket } from '../core/frames';
import { DHCP_ASK_AGAIN_MS, DhcpClient } from '../services/dhcp';
import { canonicalName } from '../services/dns';
import { WifiClient, isBeaconing } from '../wireless/wifi';
import { peerUp, type Interface } from './device';
import { IpDevice, LIMITED_BROADCAST } from './ip-device';

export type { PingResult } from './ip-device';

/** How a host name lookup went: the address, or why there is none. */
export interface HostResolution {
  /** The name actually looked up (with the DNS suffix added to a single label). */
  fqdn: string;
  address?: string;
  /** Every address of the name, best first: a client tries the next one when the first does not answer. */
  addresses?: string[];
  error?: 'no-server' | 'timeout' | 'NXDOMAIN' | 'SERVFAIL' | 'REFUSED' | 'no-address';
}

export interface PcOptions {
  /** A laptop: the NIC is a Wi-Fi radio (`Wireless0`) that is up only while associated. */
  wireless?: boolean;
  /** An IP camera (CCTV / PoE end host): wired NIC with camera stream metadata. */
  camera?: boolean;
  /** A network printer (IPP/LPD/JetDirect 9100). */
  printer?: boolean;
  scannerOnly?: boolean;
  /** An IP Phone / VoIP handset (SIP/SCCP, DSCP EF 46, Voice VLAN). */
  voip?: boolean;
  /** The NIC's name, for devices built on the PC (`GigabitEthernet0` on an AP). */
  nicName?: string;
}

export interface CameraSettings {
  location: string;
  resolution: '720p' | '1080p' | '4K';
  rtspPort: number;
  httpPort: number;
  motionDetect: boolean;
  streamPath: string;
  /** Which way it looks. Left out, it hangs as it was mounted. */
  aim?: CameraAim;
}

export interface PrinterSettings {
  model: string;
  location: string;
  ippPort: number;
  jetDirectPort: number;
  status: 'ready' | 'printing' | 'offline';
  paperTrayPercent: number;
  jobsCompleted: number;
  duplex: boolean;
}

export interface VoipSettings {
  extension: string;
  displayName: string;
  callManagerIp: string;
  protocol: 'SIP' | 'SCCP';
  sipPort: number;
  voiceVlan: number;
  registered: boolean;
  lineStatus: 'idle' | 'active' | 'ringing';
}

/**
 * An end host with one NIC, a static or DHCP-assigned IP config, an ARP cache, ping/tracert
 * clients and a web server on ports 80 and 443 (so it can stand in for a server in ACL labs).
 */
export class Pc extends IpDevice {
  readonly kind: 'pc' | 'server' | 'ap' = 'pc';
  readonly nic: Interface;
  protected override readonly queueDuringArp = true;
  protected override readonly initialTtl: number = 128;
  protected override readonly echoBytes = 32;
  protected override readonly ipv6HopLimit = 128;
  get hasDesktop() { return this.kind === 'pc' && !this.isVoip && !this.isCamera && !this.isPrinter; }
  /** PPPoE dial-up and the VPN client. */
  readonly remote: RemoteClient = new RemoteClient(this, {
    addAdapter: (kind, name) => this.addInterface(name, true, kind, (i) => i.adminUp && i.overlay !== undefined),
    removeAdapter: (i) => void this.interfaces.splice(this.interfaces.indexOf(i), 1),
    frame: (ether, to, p) => this.transmitFrame(ether, to, p),
    deliver: (link, p) => this.receiveL3(link, { src: link.mac, dst: link.mac, payload: isV6(p.dst) ? toIpv6(p)! : p }),
    send: (to, build) => this.originate(to, build),
    newPort: () => this.newPort(),
    now: () => this.now,
  });
  /** The DNS server in use: the VPN's or the dial-up provider's comes first. */
  get resolver(): Ipv4Address | undefined {
    return this.remote.dns ?? this.dnsServer ?? this.dhcp6.leases.get(this.nic)?.dns[0];
  }
  protected override extraStatics(): StaticRoute[] {
    return this.remote.routes();
  }
  protected override extraIpv6Statics(): Ipv6StaticRoute[] {
    return this.remote?.routes6() ?? [];
  }
  protected override addressOf(name: string): string | undefined {
    return this.resolveName(name).address;
  }
  protected override handlePppoe(ether: Interface, frame: Frame, p: PppoePacket): void {
    this.remote.pppoe.receive(ether, frame, p);
  }
  readonly office = new OfficeService(this);
  readonly camera = new CameraService(this);
  readonly shares = new FolderShare(this);
  readonly web = new HttpService(this);
  httpEnabled = true;
  httpsEnabled = true;
  get httpTitle() { return this.web.defaultSite.title; }
  set httpTitle(title: string) { this.web.defaultSite.title = title; }
  get httpBody() { return this.web.defaultSite.files.get('/index.html')?.body ?? ''; }
  set httpBody(body: string) { this.web.defaultSite.files.set('/index.html', { body, contentType: HTML }); }

  protected override applicationData(conn: Tcb, data: TcpData) {
    if (this.remote.tcpData(conn, data)) return;
    if (data.app === 'ipp'||data.app === 'escl'||data.app === 'jetdirect') this.office.receive(conn,data);
    if (data.app === 'rtsp') this.camera.receive(conn, data);
    if (data.app === 'share') this.shares.receive(conn, data);
    if (data.app === 'sccp') this.phone?.receive(conn,data,this.now);
    if (data.app === 'http' || data.app === 'https') this.web.receive(conn, data);
  }

  /** Settings of an IP camera. Throws on a port or path a camera would refuse. */
  configureCamera(next: CameraSettings): void {
    if (!this.isCamera) throw new Error(`${this.hostname} is not a camera`);
    const { location, resolution, rtspPort, httpPort, motionDetect, streamPath, aim = this.cameraConfig?.aim } = next;
    const port = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;
    if (!port(rtspPort) || !port(httpPort) || [80, 443].includes(rtspPort)) throw new Error('Invalid RTSP port');
    if (!['720p', '1080p', '4K'].includes(resolution)) throw new Error('Invalid resolution');
    if (typeof streamPath !== 'string' || !/^\/[\w./-]{1,63}$/.test(streamPath)) throw new Error('Invalid stream path');
    if (typeof location !== 'string' || location.length > 80) throw new Error('Invalid location');
    const turned = aim && cameraAim(aim);
    if (aim && !turned) throw new Error('Invalid direction');
    this.cameraConfig = { location, resolution, rtspPort, httpPort, motionDetect: Boolean(motionDetect), streamPath, ...(turned ? { aim: turned } : {}) };
  }
  get cameraAim(): CameraAim {
    return this.cameraConfig?.aim ?? DEFAULT_CAMERA_AIM;
  }
  /** Turns the camera. False when that is no direction. */
  aimCamera(aim: Partial<CameraAim>): boolean {
    const next = cameraAim(aim, this.cameraAim);
    if (!this.cameraConfig || !next) return false;
    this.cameraConfig = { ...this.cameraConfig, aim: next };
    return true;
  }

  protected override get listeningPorts(): readonly number[] {
    const ports = this.httpEnabled ? [80] : [];
    if (this.isPrinter) return this.scannerOnly ? ports : [...ports, 631, 9100];
    if (!this.isVoip && this.httpsEnabled) ports.push(443);
    if (this.shares.enabled) ports.push(445);
    if (this.cameraConfig) ports.push(this.cameraConfig.rtspPort);
    return ports;
  }
  /** Windows resends a SYN after 3 s and 6 s, then gives up 21 s after the first. */
  protected override get synTiming(): SynTiming {
    return { rto: 3_000, retries: 2 };
  }
  protected override get tcpWindow(): number {
    return 64240;
  }
  /** True when the address comes from DHCP rather than static configuration. */
  dhcp = false;
  /** Set while the PC has a self-assigned 169.254.x.x address because no DHCP server answered. */
  apipa = false;
  dnsServer?: Ipv4Address;
  private readonly cache = new Map<string, { server: string; name: string; fqdn: string; address: string; addresses?: string[]; expires: number }>();

  flushDns() { this.cache.clear(); }

  dnsCache() {
    for (const [key, entry] of this.cache) {
      if (entry.expires <= this.now || entry.server !== this.resolver) this.cache.delete(key);
    }
    return [...this.cache.values()].map(r => ({ ...r, ttl: Math.ceil((r.expires - this.now) / 1000) }));
  }
  /** Traffic generator flows this host sends during `traffic run`. */
  readonly flows: TrafficFlow[] = [];
  /** A DNS suffix set by hand; otherwise the domain name from DHCP is used. */
  dnsSuffix?: string;
  lease?: DhcpMessage;
  /** The Wi-Fi supplicant, on wireless clients only. */
  get wifi(): WifiClient | undefined {
    return this.docked ? undefined : this.radio;
  }
  private radio?: WifiClient;
  /** A laptop with a cable in its network adapter: the wire takes over from the Wi-Fi. */
  private docked = false;
  get isLaptop(): boolean {
    return this.radio !== undefined;
  }
  /** True when this host represents an IP Security Camera. */
  readonly isCamera: boolean;
  /** True when this host represents a Network Printer. */
  readonly isPrinter: boolean;
  readonly scannerOnly: boolean;
  /** True when this host represents an IP Phone (VoIP). */
  readonly isVoip: boolean;
  readonly phone?: Handset;
  /** Camera stream & management parameters (for IP Camera devices). */
  cameraConfig?: CameraSettings;
  /** Network printer parameters. */
  printerConfig?: PrinterSettings;
  /** VoIP IP Phone parameters. */
  voipConfig?: VoipSettings;
  private readonly client: DhcpClient;

  constructor(hostname: string, options: PcOptions = {}) {
    super(hostname);
    this.isCamera = Boolean(options.camera);
    this.scannerOnly = Boolean(options.scannerOnly);
    this.isPrinter = this.scannerOnly || Boolean(options.printer);
    this.isVoip = Boolean(options.voip);
    if (this.isCamera) {
      this.cameraConfig = {
        location: 'Main Entrance',
        resolution: '1080p',
        rtspPort: 554,
        httpPort: 80,
        motionDetect: true,
        streamPath: '/stream1',
      };
    }
    if (this.isPrinter) {
      this.printerConfig = {
        model: this.scannerOnly ? 'OneNetLab Scan 300' : 'OneNetLab MFP 400',
        location: 'Floor 2 Office',
        ippPort: 631,
        jetDirectPort: 9100,
        status: 'ready',
        paperTrayPercent: 85,
        jobsCompleted: 0,
        duplex: true,
      };
    }
    if (this.isVoip) {
      this.phone = new Handset(this);
      this.marking = 46; // Expedited Forwarding (EF) DSCP for VoIP QoS
      this.voipConfig = {
        extension: '',
        displayName: hostname,
        callManagerIp: '',
        protocol: 'SCCP',
        sipPort: 2000,
        voiceVlan: 100,
        registered: false,
        lineStatus: 'idle',
      };
    }
    this.nic = options.wireless
      ? this.addInterface('Wireless0', true, 'radio', (i) => i.adminUp && (this.docked ? peerUp(i) : this.radio!.connected))
      : this.addInterface(options.nicName ?? 'Ethernet0', true);
    if (options.wireless) {
      this.radio = new WifiClient({
        radio: this.nic,
        scan: () => [...(this.network?.devices.values() ?? [])].flatMap((d) => (isBeaconing(d) ? d.beacons() : [])),
        transmit: (to, frame) => this.network?.transmitAir(this.nic, to, `air:${to.device.id}`, { src: this.nic.mac, dst: to.mac, payload: frame }),
        // A new network means a new subnet: ask DHCP again, as Windows does.
        connected: () => {
          if (this.dhcp) this.renew();
        },
        disconnected: () => this.arpTable.clear(),
      });
    }
    // Windows runs IPv6 out of the box: a link-local address, and no global one until configured.
    this.nic.ipv6 = { enabled: true, addresses: [] };
    this.client = new DhcpClient(() => this.nic.mac, {
      send: (msg) => this.broadcast({ kind: 'udp', src: '0.0.0.0', dst: LIMITED_BROADCAST, ttl: 128, srcPort: 68, dstPort: 67, dhcp: msg }),
      bound: (ack) => {
        this.nic.ip = { address: ack.yiaddr!, prefix: ack.prefix ?? 24 };
        this.defaultGateway = ack.router;
        this.dnsServer = ack.dns;
        this.lease = ack;
        this.apipa = false;
      },
      failed: () => this.autoconfigure(),
      schedule: (ms, label, run) => this.schedule(ms, label, run),
      cancel: (e) => this.cancel(e),
    });
  }

  get forwarding(): boolean {
    return false;
  }

  get gateway(): Ipv4Address | undefined {
    return this.defaultGateway;
  }

  override takesCable(port: Interface): boolean {
    return super.takesCable(port) || (this.radio !== undefined && port === this.nic);
  }

  /** A laptop has a network adapter for a cable. While one is in, the Wi-Fi is off, as Windows prefers the wire. */
  override plugged(port: Interface, on: boolean): void {
    if (!this.radio || port !== this.nic || this.docked === on) return;
    if (on) this.radio.pause();
    this.docked = on;
    this.nic.kind = on ? 'physical' : 'radio';
    this.nic.name = on ? 'Ethernet0' : 'Wireless0';
    this.arpTable.clear();
    if (this.dhcp) {
      this.nic.ip = undefined;
      this.lease = undefined;
      this.renew();
    }
  }

  override findIface(name: string): Interface | undefined {
    return super.findIface(name) ?? (this.radio && /^(e|eth|ethernet)0$/i.test(name.trim()) ? this.nic : undefined);
  }

  /** ARP cache keyed by IP, for `arp -a` and tests. */
  get arpCache(): Map<Ipv4Address, string> {
    return new Map([...this.arpTable].map(([ip, e]) => [ip, e.mac]));
  }

  /** The DHCP exchange in progress or finished: idle, selecting, requesting or bound. */
  get dhcpState(): DhcpClient['state'] {
    return this.client.state;
  }

  configure(address: Ipv4Address, prefix: number, gateway?: Ipv4Address): void {
    ipToInt(address); // validates
    if (gateway) ipToInt(gateway);
    this.nic.ip = { address, prefix };
    this.defaultGateway = gateway;
    this.dhcp = false;
    this.apipa = false;
    this.lease = undefined;
  }

  /** A static IPv6 address and, optionally, a default gateway (often the router's link-local address). */
  configureIpv6(address: Ipv6Address, prefix: number, gateway?: Ipv6Address): void {
    const v6 = this.nic.ipv6!;
    v6.autoconfig = false;
    v6.addresses = [{ address: normaliseIpv6(address), prefix }];
    this.ipv6.gateway = gateway ? normaliseIpv6(gateway) : undefined;
  }

  /** SLAAC: ask for a router advertisement and build addresses from its /64 prefixes with EUI-64. */
  autoconfigureIpv6(): void {
    const v6 = this.nic.ipv6!;
    // The address below goes away, so must the lease it came from: DHCPv6 then asks again.
    this.dhcp6.release(this.nic);
    v6.autoconfig = true;
    v6.addresses = v6.addresses.filter((a) => a.slaac);
    this.ipv6.gateway = undefined;
    this.ipv6.solicit(this.nic);
  }

  get gateway6(): Ipv6Address | undefined {
    return this.ipv6.gateway;
  }

  /** True when the default gateway is a link-local address, as SLAAC sets it. */
  get gateway6IsLinkLocal(): boolean {
    return this.ipv6.gateway !== undefined && isLinkLocal(this.ipv6.gateway);
  }

  /** The suffix added to single-label names ("srv" becomes "srv.ccna.lab"). */
  get searchSuffix(): string | undefined {
    return this.remote.domain ?? this.dnsSuffix ?? this.lease?.domain ?? this.dhcp6.leases.get(this.nic)?.domain;
  }

  /**
   * The Windows resolver behind ping, tracert, telnet and curl: an IPv4 address is used as is;
   * a name is sent to the DNS server (A first, then AAAA), with the DNS suffix added to a single label.
   */
  resolveName(name: string): HostResolution {
    if (isValidIp(name)) return { fqdn: name, address: name };
    if (name.includes(':') && isValidIpv6(name)) return { fqdn: name, address: normaliseIpv6(name) };
    const fqdn = canonicalName(!name.includes('.') && this.searchSuffix ? `${name}.${this.searchSuffix}` : name);
    const server = this.resolver;
    if (!server) return { fqdn, error: 'no-server' };
    const cached = this.dnsCache().find(r => r.name === fqdn);
    if (cached) return { fqdn: cached.fqdn, address: cached.address, ...(cached.addresses ? { addresses: cached.addresses } : {}) };
    for (const qtype of ['A', 'AAAA'] as const) {
      const r = this.dnsQuery(server, fqdn, qtype);
      if (r.status !== 'answer') return { fqdn, error: 'timeout' };
      const { rcode = 'NOERROR', answers = [] } = r.reply;
      if (rcode !== 'NOERROR') return { fqdn, error: rcode };
      const hit = answers.find((a) => a.type === qtype);
      if (hit) {
        const all = answers.filter((a) => a.type === qtype).map((a) => a.data);
        const more = all.length > 1 ? { addresses: all } : {};
        const ttl = Math.min(...answers.map(a => a.ttl));
        if (ttl > 0 && Number.isFinite(ttl)) {
          if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(fqdn, { name: fqdn, server, fqdn: hit.name, address: hit.data, ...more, expires: this.now + ttl * 1000 });
        }
        return { fqdn: hit.name, address: hit.data, ...more };
      }
    }
    return { fqdn, error: 'no-address' };
  }

  /** Switches the NIC to DHCP and starts DORA (`ipconfig /renew`). Run the topology to finish it. */
  renew(): void {
    if (!this.dhcp) {
      this.nic.ip = undefined;
      this.defaultGateway = undefined;
    }
    this.dhcp = true;
    this.client.start();
  }

  /** `ipconfig /release`: tells the server and drops the address. */
  release(): void {
    const previousDns=this.lease?.dns;
    const msg = this.client.release();
    if(previousDns && previousDns===this.dnsServer)this.dnsServer=undefined;
    this.flushDns();
    if (msg && this.nic.ip && msg.serverId) {
      // An uncached gateway must be able to answer ARP before the source IP is removed.
      this.sendIp({ kind: 'udp', src: this.nic.ip.address, dst: msg.serverId, ttl: 128, srcPort: 68, dstPort: 67, dhcp: msg });
      this.network?.run();
    }
    this.dhcp = true;
    this.nic.ip = undefined;
    this.defaultGateway = undefined;
    this.lease = undefined;
    this.apipa = false;
  }

  /** Windows falls back to a link-local 169.254.0.0/16 address derived from the MAC, with no gateway. */
  private autoconfigure(): void {
    if (this.lease) return;
    const tail = parseInt(this.nic.mac.slice(-4), 16);
    this.nic.ip = { address: `169.254.${(tail >> 8) % 254 + 1}.${(tail & 0xff) % 254 + 1}`, prefix: 16 };
    this.defaultGateway = undefined;
    this.apipa = true;
    this.askAgainAt = (this.network?.scheduler.now ?? 0) + DHCP_ASK_AGAIN_MS;
  }

  /**
   * A lab attack tool: broadcasts gratuitous ARP replies claiming `ip` with this PC's MAC, which
   * overwrites the entry in every neighbour that already knows `ip` (ARP poisoning). Packets go
   * out `intervalMs` apart, so a large `count` is also an ARP flood.
   */
  gratuitousArp(ip: Ipv4Address, count = 1, intervalMs = 10): void {
    ipToInt(ip);
    for (let k = 0; k < count; k++) {
      this.schedule(k * intervalMs, `gratuitous ARP ${ip}`, () =>
        this.transmitL3(this.nic, BROADCAST_MAC, { kind: 'arp', op: 'reply', senderMac: this.nic.mac, senderIp: ip, targetMac: BROADCAST_MAC, targetIp: ip }),
      );
    }
  }

  /**
   * A lab traffic generator: sends `count` broadcast, multicast or unknown-unicast frames spread
   * evenly over one second, which is what a babbling NIC or a switching loop looks like to the
   * switch port (and what storm control measures).
   */
  flood(kind: 'broadcast' | 'multicast' | 'unicast', count: number): void {
    const dstMac = kind === 'broadcast' ? BROADCAST_MAC : kind === 'multicast' ? '0100.5e01.0101' : 'dead.beef.0001';
    const dst = kind === 'broadcast' ? LIMITED_BROADCAST : kind === 'multicast' ? '239.1.1.1' : '203.0.113.99';
    const src = this.nic.ip?.address ?? '0.0.0.0';
    for (let k = 0; k < count; k++) {
      this.schedule(Math.floor((k * 1000) / count), `flood ${kind}`, () =>
        this.transmitL3(this.nic, dstMac, { kind: 'udp', src, dst, ttl: 128, srcPort: 9, dstPort: 9 }),
      );
    }
  }

  /**
   * A lab attack tool (like THC's fake_router6): advertises this PC as an IPv6 router for
   * `prefix`. Hosts using SLAAC take an address in the prefix and this PC as their gateway.
   */
  rogueRouterAdvert(prefix: Ipv6Address, length: number): void {
    this.transmitL3(this.nic, ipv6MulticastMac(ALL_NODES), {
      kind: 'icmpv6',
      type: 'ra',
      src: this.ipv6.linkLocal(this.nic),
      dst: ALL_NODES,
      hopLimit: 255,
      id: 0,
      seq: 0,
      mac: this.nic.mac,
      prefixes: [{ prefix: ipv6Network(normaliseIpv6(prefix), length), length }],
    });
  }

  protected override handleUdp(p:UdpPacket):void {
    if (p.dtls) return this.remote.receive(p);
    if (p.ike || p.esp) return this.remote.receiveIke(p);
    if(this.phone && p.rtp)this.phone.receiveAudio(p);
    else super.handleUdp(p);
  }

  private broadcast(p: UdpPacket): void {
    this.transmitL3(this.nic, BROADCAST_MAC, p);
  }

  protected override handleDhcp(_iface: Interface, p: UdpPacket): boolean {
    if (p.dstPort !== 68 || !this.dhcp) return false;
    return this.client.receive(p.dhcp!);
  }

  /** A wireless client reconnects on its own while it still has a profile, like Windows does. */
  /** When a PC that no DHCP server answered asks again. */
  private askAgainAt = 0;

  override tick(): void {
    super.tick();
    this.remote.tick();
    if (this.wifi && this.wifi.state === 'disconnected' && this.wifi.profile) this.wifi.connect(this.wifi.profile);
  }

  /** On a wireless client, everything leaves through the radio to the AP we are associated with. */
  protected override send(out: Interface, frame: Frame): void {
    if (this.phone?.vlan) frame={...frame,vlan:this.phone.vlan};
    if (out.kind !== 'radio') return super.send(out, frame);
    const bss = this.wifi?.bss;
    if (!bss || (!this.wifi!.connected && frame.payload.kind !== 'dot11')) return;
    this.network?.transmitAir(out, bss.radio, `air:${bss.radio.device.id}`, frame);
  }

  override settle() {
    this.phone?.boot();
    const remote = this.remote.settle();
    return super.settle() || remote;
  }
  override runTimers() {
    if (!this.nic.isUp) this.wiredState = 'none';
    this.phone?.advance(this.now);
    const remote = this.remote.runTimers();
    const again = this.dhcp && this.apipa && this.client.state === 'idle' && this.nic.isUp && this.now >= this.askAgainAt;
    if (again) this.client.start();
    return super.runTimers() || remote || again;
  }
  /** The account for a wired port that asks for 802.1X (the "Wired AutoConfig" service of Windows). */
  private account?: { username: string; password: string };
  wiredState: 'none' | 'authenticating' | 'authenticated' | 'failed' = 'none';

  get wiredProfile() {
    return this.account;
  }

  /** Sets or removes the 802.1X account and tells the switch. */
  setWiredProfile(p: { username: string; password: string } | undefined): void {
    if (!p && this.account) this.eapol({ kind: 'eapol', type: 'logoff' });
    this.account = p && { ...p };
    this.wiredState = 'none';
    if (p) this.eapol({ kind: 'eapol', type: 'start' });
  }

  private eapol(payload: EapolFrame): void {
    if (this.nic.isUp && this.nic.kind === 'physical') this.send(this.nic, { src: this.nic.mac, dst: EAPOL_MAC, payload });
  }

  private answer(p: EapolFrame): void {
    const a = this.account;
    if (!a || p.type !== 'eap') return;
    if (p.eap === 'request-identity') {
      this.wiredState = 'authenticating';
      this.eapol({ kind: 'eapol', type: 'eap', eap: 'response-identity', identity: a.username });
    } else if (p.eap === 'request') this.eapol({ kind: 'eapol', type: 'eap', eap: 'credentials', identity: a.username, password: a.password });
    else if (p.eap === 'failure') this.wiredState = 'failed';
    else if (p.eap === 'success') {
      const first = this.wiredState !== 'authenticated';
      this.wiredState = 'authenticated';
      // The port may be in another VLAN now.
      if (first && this.dhcp) this.renew();
    }
  }

  receive(on: Interface, frame: Frame, from?: Interface): void {
    if (frame.payload.kind === 'eapol') return this.answer(frame.payload);
    if (this.phone) {
      if (frame.payload.kind==='cdp') return this.phone.learn(frame.payload.voiceVlan);
      if (!this.phone.poe || frame.vlan!==this.phone.vlan) return;
    }
    if (frame.payload.kind === 'dot11') {
      if (this.wifi && from) this.wifi.receive(frame.payload as Dot11Frame, from);
      return;
    }
    if (on.kind === 'radio' && !this.wifi?.connected) return;
    this.receiveL3(on, frame);
  }
}
