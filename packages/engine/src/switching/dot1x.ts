import { EAPOL_MAC, type EapolFrame, type Frame } from '../core/frames';
import type { MacAddress } from '../core/addressing';
import { shortName, type ErrDisableReason, type Interface } from '../devices/device';
import type { Aaa, AaaMethod, AaaOutcome } from '../services/aaa';
import { evaluateAcl, type Acl } from '../services/acl';

export type AuthMethod = 'dot1x' | 'mab';
export type HostMode = 'single-host' | 'multi-host' | 'multi-domain' | 'multi-auth';

/** What an access port asks of the devices plugged into it (`authentication …`, `mab`, `dot1x …`). */
export interface PortAuth {
  control: 'auto' | 'force-authorized' | 'force-unauthorized';
  host: HostMode;
  order: AuthMethod[];
  priority?: AuthMethod[];
  /** `dot1x pae authenticator`: without it the port never asks for 802.1X. */
  pae: boolean;
  mab: boolean;
  open: boolean;
  /** Where a device without 802.1X, one that failed, and one no server could judge end up. */
  guestVlan?: number;
  failVlan?: number;
  deadVlan?: number;
  aliveReinit: boolean;
  violation: 'shutdown' | 'restrict' | 'protect' | 'replace';
  periodic: boolean;
  reauth: number | 'server';
  txPeriod: number;
  maxReauthReq: number;
  quietPeriod: number;
}

export const newPortAuth = (): PortAuth => ({ control: 'force-authorized', host: 'single-host', order: ['dot1x', 'mab'], pae: false, mab: false, open: false, aliveReinit: false, violation: 'shutdown', periodic: false, reauth: 3600, txPeriod: 30, maxReauthReq: 2, quietPeriod: 60 });

export interface AuthSession {
  id: string;
  port: Interface;
  mac: MacAddress;
  username?: string;
  domain: 'DATA' | 'VOICE';
  state: 'running' | 'authorized' | 'failed';
  method?: AuthMethod;
  /** Why it is authorized without a server saying yes. */
  special?: 'guest' | 'auth-fail' | 'critical';
  tried: Map<AuthMethod, 'failed' | 'no response' | 'success'>;
  vlan?: number;
  filter?: string;
  since: number;
  /** Seconds the server allows. */
  timeout?: number;
  /** When a failed session tries again, or an authorized one is checked again. */
  next?: number;
  ip?: string;
}

export interface Dot1xHost {
  readonly ports: Interface[];
  readonly aaa: Aaa;
  readonly log: string[];
  now(): number;
  vlanExists(vlan: number | string): number | undefined;
  acl(name: string): Acl | undefined;
  send(port: Interface, frame: Frame): void;
  errDisable(port: Interface, reason: ErrDisableReason): void;
  flush(port: Interface): void;
  address(): string;
}

interface PortState {
  /** When the port last asked who is there, and how often. */
  asked: number;
  count: number;
  silent: boolean;
}

/** IEEE 802.1X and MAC authentication bypass: nothing passes an `auto` port until a server has said yes. */
export class Dot1x {
  /** `dot1x system-auth-control`. */
  enabled = false;
  /** `radius-server dead-criteria`/`authentication critical`: whether the servers answered last time. */
  serversDead = false;
  readonly sessions: AuthSession[] = [];
  readonly stats = { success: 0, failed: 0, violations: 0 };
  private readonly ports = new Map<Interface, PortState>();
  private serial = 0;

  constructor(private readonly host: Dot1xHost) {}

  /** Whether this port asks for proof at all. */
  controls(port: Interface): boolean {
    return port.auth?.control === 'force-unauthorized' || (port.auth?.control === 'auto' && (port.auth.mab || (this.enabled && port.auth.pae)));
  }

  of(port: Interface): AuthSession[] {
    return this.sessions.filter((s) => s.port === port);
  }

  authorized(port: Interface): boolean {
    return !this.controls(port) || port.auth!.open || this.of(port).some((s) => s.state === 'authorized');
  }

  /** Whether a frame that came in may go on. New addresses start a session. */
  admits(port: Interface, frame: Frame): boolean {
    const a = port.auth!;
    if (a.control === 'force-unauthorized') return false;
    let s = this.sessions.find((x) => x.port === port && x.mac === frame.src);
    if (!s) {
      if (a.host === 'multi-host' && this.of(port).some((x) => x.state === 'authorized')) return true;
      if (this.violates(port, frame.src)) return false;
      s = this.start(port, frame.src);
      if (this.methods(a)[0] === 'mab' || this.ports.get(port)?.silent) this.next(s);
      else this.ask(port);
    }
    const p = frame.payload;
    if (p.kind === 'arp' && p.senderIp !== '0.0.0.0') s.ip = p.senderIp;
    if (a.open) return true;
    if (s.state !== 'authorized') return false;
    if (s.filter && (p.kind === 'icmp' || p.kind === 'tcp' || p.kind === 'udp')) {
      const acl = this.host.acl(s.filter);
      if (acl && evaluateAcl(acl, p) === 'deny') return false;
    }
    return true;
  }

  receive(port: Interface, frame: Frame, p: EapolFrame): void {
    const a = port.auth;
    if (!a || a.control !== 'auto' || !this.enabled || !a.pae) return;
    let s = this.sessions.find((x) => x.port === port && x.mac === frame.src);
    if (p.type === 'logoff') return void (s && this.end(s));
    if (!s) {
      if (this.violates(port, frame.src)) return;
      s = this.start(port, frame.src);
    }
    this.port(port).silent = false;
    if (p.type === 'start') {
      // A device that proved itself by address may still do better with 802.1X.
      if (s.state === 'authorized' && s.method === 'dot1x') return;
      return this.send(port, frame.src, { kind: 'eapol', type: 'eap', eap: 'request-identity' });
    }
    if (p.eap === 'response-identity') {
      s.username = p.identity;
      return this.send(port, frame.src, { kind: 'eapol', type: 'eap', eap: 'request' });
    }
    if (p.eap === 'credentials') this.judge(s, 'dot1x', p.identity ?? '', p.password ?? '');
  }

  /** Asks devices on ports that came up, and again until somebody answers. */
  tick(): void {
    for (const port of this.host.ports) {
      if (!port.isUp || !this.controls(port) || port.auth!.control !== 'auto' || this.ports.has(port)) continue;
      this.ask(port);
    }
  }

  settle(): boolean {
    let changed = false;
    for (const s of [...this.sessions]) {
      if (s.port.isUp && this.controls(s.port) && s.port.auth!.control === 'auto') continue;
      this.end(s, true);
      changed = true;
    }
    for (const port of [...this.ports.keys()]) if (!port.isUp || !this.controls(port)) this.ports.delete(port);
    return changed;
  }

  runTimers(): boolean {
    const now = this.host.now();
    let fired = false;
    for (const [port, st] of [...this.ports]) {
      const a = port.auth;
      if (!a?.pae || !this.enabled || st.silent || this.of(port).some((s) => s.state === 'authorized') || now - st.asked < a.txPeriod * 1000) continue;
      fired = true;
      if (st.count <= a.maxReauthReq) {
        this.ask(port);
        continue;
      }
      // Nobody here speaks 802.1X.
      st.silent = true;
      for (const s of this.of(port)) {
        if (s.state !== 'running') continue;
        s.tried.set('dot1x', 'no response');
        this.host.log.push(`%DOT1X-5-FAIL: Authentication failed for client (${s.mac}) on Interface ${shortName(port.name)} AuditSessionID ${s.id}`);
        this.next(s);
      }
    }
    for (const s of [...this.sessions]) {
      if (s.next === undefined || now < s.next) continue;
      fired = true;
      s.next = undefined;
      this.restart(s);
    }
    return fired;
  }

  /** `clear authentication sessions`. */
  clear(match: (s: AuthSession) => boolean = () => true): void {
    for (const s of this.sessions.filter(match)) {
      this.end(s);
      this.ports.delete(s.port);
    }
  }

  // ---------------------------------------------------------------- inside

  private port(port: Interface): PortState {
    let st = this.ports.get(port);
    if (!st) this.ports.set(port, (st = { asked: this.host.now(), count: 0, silent: false }));
    return st;
  }

  private methods(a: PortAuth): AuthMethod[] {
    return a.order.filter((m) => (m === 'mab' ? a.mab : a.pae && this.enabled));
  }

  private ask(port: Interface): void {
    const st = this.port(port);
    if (!this.enabled || !port.auth!.pae) return;
    st.asked = this.host.now();
    st.count++;
    this.send(port, EAPOL_MAC, { kind: 'eapol', type: 'eap', eap: 'request-identity' });
  }

  private send(port: Interface, dst: MacAddress, payload: EapolFrame): void {
    this.host.send(port, { src: port.mac, dst, payload });
  }

  private violates(port: Interface, mac: MacAddress): boolean {
    const a = port.auth!;
    const here = this.of(port);
    // The second address of a multi-domain port may still turn out to be a phone.
    const full = a.host === 'single-host' ? here.length >= 1 : a.host === 'multi-domain' ? here.length >= 2 : a.host === 'multi-host' && here.length >= 1;
    if (!full || a.open) return false;
    if (a.violation === 'replace') {
      this.end(here[0]!);
      return false;
    }
    this.stats.violations++;
    if (a.violation !== 'protect') this.host.log.push(`%AUTHMGR-5-SECURITY_VIOLATION: Security violation on the interface ${shortName(port.name)}, new MAC address (${mac}) is seen.AuditSessionID ${here[0]!.id}`);
    if (a.violation === 'shutdown') this.host.errDisable(port, 'security-violation');
    return true;
  }

  private start(port: Interface, mac: MacAddress): AuthSession {
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(8, '0');
    const own = this.host.address().split('.').reduce((n, x) => n * 256 + Number(x), 0);
    const s: AuthSession = { id: `${hex(own)}${hex(++this.serial)}${hex(Math.floor(this.host.now()))}`, port, mac, domain: 'DATA', state: 'running', tried: new Map(), since: this.host.now() };
    this.port(port);
    this.sessions.push(s);
    return s;
  }

  private end(s: AuthSession, quiet = false): void {
    const k = this.sessions.indexOf(s);
    if (k >= 0) this.sessions.splice(k, 1);
    this.applyVlan(s.port);
    this.host.flush(s.port);
    if (!quiet) this.ports.delete(s.port);
  }

  /** The method after the ones already tried; with none left, the last resort of the port. */
  private next(s: AuthSession): void {
    const a = s.port.auth!;
    const m = this.methods(a).find((x) => !s.tried.has(x) && !(x === 'dot1x' && this.ports.get(s.port)?.silent));
    if (m === 'mab') {
      const name = s.mac.replace(/\./g, '');
      return this.judge(s, 'mab', name, name);
    }
    if (m === 'dot1x') return this.ask(s.port);
    if (a.guestVlan !== undefined && s.tried.get('dot1x') !== 'failed') return this.admit(s, { vlan: a.guestVlan, special: 'guest' });
    if (a.failVlan !== undefined && s.tried.get('dot1x') === 'failed') return this.admit(s, { vlan: a.failVlan, special: 'auth-fail' });
    s.state = 'failed';
    s.next = this.host.now() + a.quietPeriod * 1000;
    this.host.log.push(`%AUTHMGR-5-FAIL: Authorization failed or unapplied for client (${s.mac}) on Interface ${shortName(s.port.name)} AuditSessionID ${s.id}`);
    this.applyVlan(s.port);
    this.host.flush(s.port);
  }

  private restart(s: AuthSession): void {
    s.tried.clear();
    const st = this.port(s.port);
    st.count = 0;
    st.silent = false;
    if (s.state === 'authorized' && s.method === 'mab') {
      const name = s.mac.replace(/\./g, '');
      return this.judge(s, 'mab', name, name);
    }
    if (s.state !== 'authorized') s.state = 'running';
    if (this.methods(s.port.auth!)[0] === 'mab') return this.next(s);
    this.ask(s.port);
  }

  private judge(s: AuthSession, method: AuthMethod, username: string, password: string): void {
    const methods: AaaMethod[] | undefined = this.host.aaa.newModel ? this.host.aaa.dot1x : undefined;
    if (!methods) return this.verdict(s, method, username, { status: 'error' });
    this.host.aaa.authenticate(methods, { username, password, portType: 'Ethernet', callCheck: method === 'mab', station: s.mac, portName: s.port.name }, (o) => {
      if (this.sessions.includes(s)) this.verdict(s, method, username, o);
    });
  }

  private verdict(s: AuthSession, method: AuthMethod, username: string, o: AaaOutcome): void {
    const a = s.port.auth!;
    const at = `client (${s.mac}) on Interface ${shortName(s.port.name)} AuditSessionID ${s.id}`;
    const tag = method === 'mab' ? 'MAB' : 'DOT1X';
    const eap = (ok: boolean) => method === 'dot1x' && this.send(s.port, s.mac, { kind: 'eapol', type: 'eap', eap: ok ? 'success' : 'failure' });
    this.serversDead = o.status === 'error';
    if (o.status === 'pass') {
      s.username = username;
      s.tried.set(method, 'success');
      this.host.log.push(`%${tag}-5-SUCCESS: Authentication successful for ${at}`);
      this.stats.success++;
      eap(true);
      const vlan = o.attributes?.vlan === undefined ? undefined : this.host.vlanExists(o.attributes.vlan);
      if (o.attributes?.vlan !== undefined && vlan === undefined) {
        this.host.log.push(`%DOT1X_SWITCH-5-ERR_VLAN_NOT_FOUND: Attempt to assign non-existent or shutdown VLAN ${o.attributes.vlan} to 802.1x port ${s.port.name} AuditSessionID ${s.id}`);
        s.state = 'failed';
        s.next = this.host.now() + a.quietPeriod * 1000;
        return;
      }
      return this.admit(s, { vlan, method, filter: o.attributes?.filter, voice: o.attributes?.voice, timeout: o.attributes?.timeout });
    }
    if (o.status === 'error') {
      // Somebody already let in stays while no server can be asked.
      if (s.state === 'authorized') return this.schedule(s);
      this.host.log.push(`%${tag}-5-FAIL: Authentication failed for ${at}`);
      if (a.deadVlan !== undefined) return this.admit(s, { vlan: a.deadVlan, special: 'critical' });
      eap(false);
      s.state = 'failed';
      s.next = this.host.now() + a.quietPeriod * 1000;
      return;
    }
    this.stats.failed++;
    s.tried.set(method, 'failed');
    s.username = username;
    this.host.log.push(`%${tag}-5-FAIL: Authentication failed for ${at}`);
    eap(false);
    if (s.state === 'authorized') s.state = 'running';
    this.next(s);
  }

  private admit(s: AuthSession, how: { vlan?: number; method?: AuthMethod; special?: AuthSession['special']; filter?: string; voice?: boolean; timeout?: number }): void {
    const again = s.state === 'authorized';
    s.state = 'authorized';
    s.method = how.method;
    s.special = how.special;
    s.vlan = how.vlan;
    s.filter = how.filter;
    s.timeout = how.timeout;
    s.domain = how.voice ? 'VOICE' : 'DATA';
    if (s.vlan !== undefined && s.vlan !== s.port.accessVlan && !again) this.host.log.push(`%AUTHMGR-5-VLANASSIGN: VLAN ${s.vlan} assigned to Interface ${shortName(s.port.name)} AuditSessionID ${s.id}`);
    if (!again) this.host.log.push(`%AUTHMGR-5-SUCCESS: Authorization succeeded for client (${s.mac}) on Interface ${shortName(s.port.name)} AuditSessionID ${s.id}`);
    this.applyVlan(s.port);
    this.schedule(s);
  }

  private schedule(s: AuthSession): void {
    const a = s.port.auth!;
    const every = s.timeout ?? (a.periodic && a.reauth !== 'server' ? a.reauth : undefined);
    if (s.special === 'critical') s.next = a.aliveReinit ? this.host.now() + a.quietPeriod * 1000 : undefined;
    else s.next = every && (a.periodic || s.timeout) ? this.host.now() + every * 1000 : undefined;
  }

  /** The data VLAN of the port is the one its first authorized device was given. */
  private applyVlan(port: Interface): void {
    const vlan = this.of(port).find((s) => s.state === 'authorized' && s.domain === 'DATA' && s.vlan !== undefined)?.vlan;
    if (port.authVlan === vlan) return;
    port.authVlan = vlan;
    this.host.flush(port);
  }
}
