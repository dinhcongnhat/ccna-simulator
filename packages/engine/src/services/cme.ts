import type { Tcb } from '../core/tcp';
import type { TcpData,UdpPacket } from '../core/frames';
import type { Router } from '../devices/router';
import type { Pc } from '../devices/pc';
import type { TrafficFlow } from './traffic';

interface DirectoryNumber {
  number?: string;
  name?: string;
}
interface PhoneDefinition {
  mac?: string;
  type?: string;
  dn?: number;
}
interface Line {
  lastSeen: number;
  mac: string;
  t: Tcb;
  number: string;
  peer?: Line;
  ringing?: boolean;
  deadline?: number;
}
export const phoneMac = (mac: string) => mac.replace(/[.:-]/g, '').toUpperCase();

export class Cme {
  enabled = false;
  source = '';
  maxPhones = 0;
  maxDn = 0;
  auto?: [number, number];
  ready = false;
  readonly dns = new Map<number, DirectoryNumber>();
  readonly phones = new Map<number, PhoneDefinition>();
  readonly lines = new Map<string, Line>();

  constructor(private router: Router) {}

  config() {
    if (!this.enabled) return [];
    const out = ['telephony-service'];
    if (this.maxPhones) out.push(' max-ephones ' + this.maxPhones);
    if (this.maxDn) out.push(' max-dn ' + this.maxDn);
    if (this.source) out.push(' ip source-address ' + this.source + ' port 2000');
    if (this.auto) out.push(' auto assign ' + this.auto.join(' to '));
    if (this.ready) out.push(' create cnf-files');
    for (const [id, d] of this.dns) {
      out.push('!', 'ephone-dn ' + id);
      if (d.number) out.push(' number ' + d.number);
      if (d.name) out.push(' name ' + d.name);
    }
    for (const [id, p] of this.phones) {
      out.push('!', 'ephone ' + id);
      if (p.mac) out.push(' mac-address ' + p.mac);
      if (p.type) out.push(' type ' + p.type);
      if (p.dn) out.push(' button 1:' + p.dn);
    }
    return [...out, '!'];
  }
  show(registered = false) {
    const lines = [...this.lines.values()].map((l) => 'SEP' + l.mac + ' REGISTERED ' + l.t.remote + ' DN ' + l.number);
    if (!registered)
      for (const [id, p] of this.phones) {
        if (![...this.lines.values()].some((l) => l.mac === p.mac)) lines.push('ephone ' + id + ' ' + (p.mac ?? '') + ' UNREGISTERED');
      }
    return lines.join('\n');
  }
  file(file: string) {
    const mac = /^SEP([A-F0-9]{12})\.cnf\.xml$/.exec(file)?.[1];
    if (mac && this.ready && this.enabled && this.source && (this.auto || [...this.phones.values()].some((p) => p.mac === mac)))
      return '<device><callManager>' + this.source + '</callManager><port>2000</port></device>';
  }
  private send(line: Line, text: string) {
    this.router.tcpSend(line.t, { app: 'sccp', text });
  }
  private end(line: Line, reason = 'idle') {
    const peer = line.peer;
    for (const l of peer ? [line, peer] : [line]) {
      l.peer = undefined;
      l.ringing = false;
      l.deadline = undefined;
      this.send(l, 'State ' + reason);
    }
  }
  expire(now: number) {
    for (const l of this.lines.values()) {
      if (l.deadline && now >= l.deadline) this.end(l, 'no-answer');
      if (l.t.state !== 'ESTABLISHED' || now - l.lastSeen >= 90000) {
        this.drop(l.t);
        if (l.t.state === 'ESTABLISHED') this.router.tcp.close(l.t);
      }
    }
  }
  drop(t: Tcb) {
    for (const [n, l] of this.lines)
      if (l.t === t) {
        this.end(l);
        this.lines.delete(n);
      }
  }
  private assign(mac: string) {
    const phones = [...this.phones.values()];
    const explicit = phones.find((p) => p.mac === mac);
    if (explicit) return this.dns.get(explicit.dn ?? 0);
    if (this.auto)
      for (let i = this.auto[0]; i <= this.auto[1]; i++) {
        const d = this.dns.get(i);
        if (d?.number && !this.lines.has(d.number) && !phones.some((p) => p.dn === i)) return d;
      }
  }
  receive(t: Tcb, text: string, now: number) {
    if (t.local !== this.source || t.localPort !== 2000 || !this.ready) return;
    const [op, arg = ''] = text.split(' ');
    if (op === 'Register' && /^[A-F0-9]{12}$/.test(arg)) {
      const previous = [...this.lines.values()].find((l) => l.mac === arg);
      if (previous) this.drop(previous.t);
      const d = this.assign(arg);
      if (!d?.number || this.lines.has(d.number) || this.lines.size >= this.maxPhones)
        return this.router.tcpSend(t, { app: 'sccp', text: 'RegisterReject' });
      const line = { mac: arg, t, number: d.number, lastSeen: now };
      this.lines.set(d.number, line);
      return this.send(line, 'RegisterAck ' + d.number + ' ' + (d.name ?? ''));
    }
    const line = [...this.lines.values()].find((l) => l.t === t);
    if (!line) return;
    line.lastSeen = now;
    if (op === 'KeepAlive') return this.send(line, 'KeepAliveAck');
    if (op === 'OnHook') return this.end(line);
    if (op === 'OffHook' && !line.peer) return this.send(line, 'State offhook');
    if (op === 'Dial' && !line.peer) {
      const target = this.lines.get(arg);
      if (!target) return this.send(line, 'State unknown-number');
      if (target === line || target.peer) return this.send(line, 'State busy');
      line.peer = target;
      target.peer = line;
      target.ringing = true;
      line.deadline = now + 30000;
      this.send(line, 'State calling ' + arg);
      this.send(target, 'State ringing ' + line.number);
    }
    if (op === 'Answer' && line.ringing && line.peer) {
      line.ringing = false;
      line.peer.deadline = undefined;
      for (const l of [line, line.peer]) this.send(l, 'State active ' + l.peer!.number + ' ' + l.peer!.t.remote);
    }
  }
}

export class Handset {
  vlan?: number;
  connection?: Tcb;
  media?: TrafficFlow;
  answered = false;
  state = 'Waiting for CDP';
  peer = '';
  private sent = 0;
  received=0;
  lastTone?:{seq:number;digit:string};
  receiveAudio(p:UdpPacket){
    if(!this.media||!p.rtp||p.src!==this.media.dst||p.dstPort!==this.media.port||p.srcPort!==16384)return;
    this.received++;
    if(p.dtmf&&/^[0-9*#]$/.test(p.dtmf))this.lastTone={seq:p.rtp,digit:p.dtmf};
  }
  sendTone(digit:string){
    if(this.media&&this.poe&&/^[0-9*#]$/.test(digit)){
      this.packet(digit);
      this.pc.network?.run();
    }
  }
  private lastAck = 0;
  private lastCheck = 0;
  private lastMedia = 0;
  constructor(private pc: Pc) {}
  get config() {
    return this.pc.voipConfig!;
  }
  get poe() {
    const { nic } = this.pc;
    const port = nic.link?.a === nic ? nic.link.b : nic.link?.a;
    return nic.isUp && port?.device.kind === 'switch' && port.powerInline !== 'never';
  }
  reset() {
    if (this.connection) this.pc.tcp.close(this.connection);
    this.connection = undefined;
    this.media = undefined;
    this.vlan = undefined;
    this.config.registered = false;
    this.config.lineStatus = 'idle';
    this.config.extension = '';
    this.config.callManagerIp = '';
    this.config.displayName = this.pc.hostname;
    this.lastTone=undefined;
    this.received=0;
    this.answered=false;
    this.state = 'Waiting for CDP';
    this.peer = '';
  }
  learn(vlan?: number) {
    if (vlan === this.vlan) return;
    this.reset();
    if (!this.poe || !vlan) return;
    this.vlan = vlan;
    this.config.voiceVlan = vlan;
    this.state = 'DHCP';
    this.pc.renew();
  }
  boot() {
    if (!this.poe) {
      this.reset();
      return;
    }
    if (this.vlan && !this.config.registered && (!this.pc.lease?.option150 || this.pc.apipa)) {
      this.pc.renew();
      this.pc.network?.run();
    }
    const server = this.pc.lease?.option150;
    if (!this.vlan || this.config.registered || this.pc.dhcpState !== 'bound') return;
    if (!server) {
      this.state = 'Missing DHCP option 150';
      return;
    }
    const mac = phoneMac(this.pc.nic.mac);
    const r = this.pc.transfer(server, { protocol: 'tftp', op: 'get', file: 'SEP' + mac + '.cnf.xml' });
    const manager = /<callManager>([\d.]+)<\/callManager>/.exec(r.data ?? '')?.[1];
    if (!manager || manager !== server) {
      this.state = 'TFTP unavailable';
      return;
    }
    const result = this.pc.connect(manager, 2000);
    this.pc.network?.run();
    this.connection = result.conn;
    this.config.callManagerIp = manager;
    this.state = 'SCCP unavailable';
    if (this.connection) {
      this.signal('Register ' + mac);
      if (!this.config.registered) this.pc.tcpClose(this.connection);
    }
  }
  signal(text: string) {
    if (!this.connection || !this.poe) return;
    this.pc.tcpSend(this.connection, { app: 'sccp', text });
    this.pc.network?.run();
  }
  dial(number: string) {
    if (!this.config.registered || !/^\d{1,16}$/.test(number)) return;
    this.signal('OffHook');
    this.signal('Dial ' + number);
  }
  receive(t: Tcb, d: TcpData, now: number) {
    if (t !== this.connection) return;
    const [op, arg = '', peer = '', ip = ''] = d.text.split(' ');
    if (op === 'KeepAliveAck' || op === 'RegisterAck') this.lastAck = this.lastCheck = now;
    if (op === 'RegisterReject') this.state = 'Registration rejected';
    if (op === 'RegisterAck') {
      this.config.extension = arg;
      this.config.registered = true;
      this.config.displayName = d.text.split(' ').slice(2).join(' ') || this.pc.hostname;
      this.state = 'idle';
    }
    if (op !== 'State') return;
    this.lastTone=undefined;
    this.received=0;
    this.answered=arg==='active' && (this.state==='ringing'||this.answered);
    this.state = arg;
    this.peer = peer;
    this.config.lineStatus = arg === 'active' || arg === 'ringing' ? arg : 'idle';
    this.media =
      arg === 'active' ? { name: 'RTP-' + this.config.extension, dst: ip, rateKbps: 80, port: 16384, size: 200, dscp: 46, protocol: 'udp' } : undefined;
    this.lastMedia = now;
    if (this.media) this.packet();
  }
  advance(now: number) {
    if (this.config.registered && now - this.lastCheck >= 30000) {
      this.lastCheck = now;
      this.signal('KeepAlive');
      if (now - this.lastAck >= 90000) this.reset();
    }
    if (!this.media) return;
    const count = Math.min(50, Math.floor((now - this.lastMedia) / 20));
    for (let i = 0; i < count; i++) this.packet();
    this.lastMedia += Math.floor((now - this.lastMedia) / 20) * 20;
  }
  private packet(dtmf?:string) {
    const f = this.media!;
    this.pc.sendFlowProbe(f.dst, (src) => ({ kind: 'udp', src, dst: f.dst, srcPort: 16384, dstPort: f.port, dscp: f.dscp, ttl: 128, rtp: ++this.sent,dtmf }));
  }
}
