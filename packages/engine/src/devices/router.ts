import { Cme } from '../services/cme';
import type { Tcb } from '../core/tcp';
import type { Frame, IpPacket, TcpData, UdpPacket } from '../core/frames';
import { sameSubnet, type Ipv4Address } from '../core/addressing';
import { evaluateAcl } from '../services/acl';
import { Nat } from '../services/nat';
import { Qos } from '../services/qos';
import { displayIfName, normaliseIfName, type Interface } from './device';
import { L3Device } from './l3-device';

/**
 * An IOS-style router. Physical GigabitEthernet ports start shut down, like a fresh ISR.
 * Supports 802.1Q sub-interfaces for router-on-a-stick and loopbacks, NAT/PAT, QoS and Call
 * Manager Express, on top of the routing, redundancy and access lists of {@link L3Device}.
 */
export class Router extends L3Device {
  readonly kind: 'router' | 'firewall' = 'router';
  readonly defaultHostname: string = 'Router';
  readonly platform: string = 'cisco ISR4331';
  readonly software: string = 'Cisco IOS Software, ISR Software (X86_64_LINUX_IOSD-UNIVERSALK9-M), Version 15.2(4)M, RELEASE SOFTWARE (fc1)';
  readonly cme = new Cme(this);
  protected override get listeningPorts() {
    return this.cme.enabled && this.cme.source ? [...super.listeningPorts,2000] : super.listeningPorts;
  }
  protected override connectionClosed(t:Tcb) { this.cme.drop(t); }
  protected override applicationData(t:Tcb,data:TcpData) {
    if(data.app==='sccp') this.cme.receive(t,data.text,this.now);
  }
  override runTimers(): boolean {
    this.cme.expire(this.now);
    return super.runTimers();
  }
  protected override handleUdp(p:UdpPacket) {
    if(p.tftp?.op==='rrq' && p.dstPort===69 && this.cme.ready) {
      const {file,id}=p.tftp;
      const data=this.cme.file(file);
      this.sendIp({kind:'udp',src:p.dst,dst:p.src,ttl:64,srcPort:69,dstPort:p.srcPort,tftp:{id,file,op:data?'data':'error',data}});
      return;
    }
    super.handleUdp(p);
  }

  readonly nat = new Nat({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    interfaceAddress: (name) => this.findIface(name)?.ip?.address,
  });
  readonly qos = new Qos({
    aclPermits: (name, p) => {
      const acl = this.acls.get(name);
      return acl ? evaluateAcl(acl, p) === 'permit' : undefined;
    },
    now: () => this.now,
  });

  /** Most GigabitEthernet ports a router model in the simulator carries (with NIM modules). */
  static readonly MAX_PORTS = 8;

  constructor(hostname: string, portCount = 3) {
    super(hostname);
    for (let i = 0; i < portCount; i++) {
      const port=this.addInterface(`GigabitEthernet0/${i}`,false);
      if (portCount===5 && i>=3) port.media='fiber';
    }
  }

  /** Adds `count` GigabitEthernet ports (shut down, like a new NIM), up to {@link Router.MAX_PORTS}. */
  addPorts(count: number): Interface[] {
    const have = this.interfaces.filter((i) => i.kind === 'physical').length;
    if (!Number.isInteger(count) || count < 1 || have + count > Router.MAX_PORTS) {
      throw new Error(`${this.hostname} supports at most ${Router.MAX_PORTS} ports (has ${have})`);
    }
    const names = Array.from({ length: count }, (_, k) => `GigabitEthernet0/${have + k}`);
    return this.appendPhysicalPorts(names, false);
  }

  get forwarding(): boolean {
    return true;
  }

  override configureInterface(name: string): Interface {
    const existing = this.findIface(name);
    if (existing) return existing;
    const canonical = normaliseIfName(name);
    const sub = /^(.+)\.(\d+)$/.exec(canonical);
    if (sub) {
      const parent = this.findIface(sub[1]!);
      if (!parent || parent.kind !== 'physical') throw new Error(`Invalid interface ${name}`);
      const iface = this.addInterface(displayIfName(canonical), true, 'subinterface', (i) => i.adminUp && i.parent!.isUp && i.encapVlan !== undefined);
      iface.parent = parent;
      iface.mac = parent.mac; // sub-interfaces share the physical port's burned-in address
      return iface;
    }
    if (/^loopback\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'loopback', (i) => i.adminUp);
    throw new Error(`Invalid interface ${name}`);
  }

  receive(on: Interface, frame: Frame): void {
    if (this.receiveDiscovery(on, frame)) return;
    const subs = this.interfaces.filter((i) => i.parent === on && i.isUp);
    let target: Interface | undefined;
    if (frame.vlan !== undefined) target = subs.find((i) => i.encapVlan === frame.vlan && !i.encapNative);
    else target = subs.find((i) => i.encapNative) ?? on;
    if (!target) return; // tag with no matching sub-interface: dropped
    const { vlan: _tag, ...untagged } = frame;
    this.receiveL3(target, untagged);
  }

  protected cdpCapabilities(): string[] {
    return ['R', 'B', 'S', 'I'];
  }

  protected lldpCapabilities(): string[] {
    return ['R'];
  }

  // ---------------------------------------------------------------- QoS and NAT

  protected override qosIn(iface: Interface, p: IpPacket): IpPacket | undefined {
    return this.qos.apply(iface, 'input', p);
  }

  protected override qosOut(iface: Interface, p: IpPacket): IpPacket | undefined {
    return this.qos.apply(iface, 'output', p);
  }

  protected override natInbound(iface: Interface, p: IpPacket): IpPacket {
    if (iface.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.inbound(p);
    if (out.dst !== p.dst) this.debug.event('ip nat', `NAT*: s=${p.src}, d=${p.dst}->${out.dst} [0]`);
    return out;
  }

  protected override natOutbound(ingress: Interface, egress: Interface, p: IpPacket): IpPacket | undefined {
    if (ingress.nat !== 'inside' || egress.nat !== 'outside' || !this.nat.configured) return p;
    const out = this.nat.outbound(p);
    if (out && out.src !== p.src) this.debug.event('ip nat', `NAT*: s=${p.src}->${out.src}, d=${p.dst} [0]`);
    return out;
  }

  /** Answer ARP on the outside for NAT global addresses (static and pool), as IOS does. */
  protected override answersArpFor(iface: Interface, ip: Ipv4Address): boolean {
    if (iface.nat !== 'outside' || !iface.ip || !sameSubnet(ip, iface.ip.address, iface.ip.prefix)) return false;
    return this.nat.globals().includes(ip);
  }
}
