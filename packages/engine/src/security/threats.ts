import { ipToInt, type Ipv4Address } from '../core/addressing';
import type { TcpData } from '../core/frames';

/** Intrusion prevention (signatures in clear-text web traffic) and threat detection (who is scanning us). */

export interface Signature {
  id: number;
  name: string;
  severity: 'high' | 'medium' | 'low';
  pattern: RegExp;
}

/** A few well-known attacks, recognised in the decoded request. Traffic inside TLS is read only where an ssl-policy decrypts it. */
export const SIGNATURES: Signature[] = [
  { id: 1001, name: 'SQL injection', severity: 'high', pattern: /('|\b\d+)\s*(or|and)\s+('?\w+'?)\s*=\s*('?\w+'?)|union\s+(all\s+)?select|;\s*drop\s+table/i },
  { id: 1002, name: 'Cross-site scripting', severity: 'medium', pattern: /<script\b|javascript:|onerror\s*=/i },
  { id: 1003, name: 'Directory traversal', severity: 'high', pattern: /(\.\.[\\/]){2,}|\/etc\/passwd|boot\.ini/i },
  { id: 1004, name: 'Command injection', severity: 'high', pattern: /[;|`]\s*(cat|wget|curl|nc|bash|sh|powershell)\b|\$\(\w+/i },
  { id: 1005, name: 'Shellshock', severity: 'high', pattern: /\(\)\s*\{\s*:?;?\s*\}\s*;/ },
  { id: 1006, name: 'Log4Shell lookup', severity: 'high', pattern: /\$\{jndi:/i },
  { id: 1007, name: 'EICAR test file', severity: 'low', pattern: /EICAR-STANDARD-ANTIVIRUS-TEST-FILE/ },
];

export interface IpsEvent {
  at: number;
  signature: number;
  src: Ipv4Address;
  dst: Ipv4Address;
  blocked: boolean;
  request: string;
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
};

export class Ips {
  /** `ips inline` blocks, `ips promiscuous` only reports. */
  mode?: 'inline' | 'promiscuous';
  readonly disabled = new Set<number>();
  readonly hits = new Map<number, number>();
  /** Newest last. */
  readonly events: IpsEvent[] = [];

  /** `readable`: HTTPS the firewall has decrypted. */
  match(data: TcpData, readable = false): Signature | undefined {
    if (!this.mode || (data.app !== 'http' && !(readable && data.app === 'https' && !data.tls))) return undefined;
    const text = decode(data.text) + (data.web?.body ?? '');
    return SIGNATURES.find((s) => !this.disabled.has(s.id) && s.pattern.test(text));
  }

  record(e: IpsEvent): void {
    this.hits.set(e.signature, (this.hits.get(e.signature) ?? 0) + 1);
    this.events.push(e);
    if (this.events.length > 200) this.events.shift();
  }
}

/** Refused attempts at this many different addresses or ports within a minute make a scanner. */
export const SCAN_LIMIT = 20;
const WINDOW_MS = 60_000;
const MAX_HOSTS = 500;

export interface Scanner {
  ip: Ipv4Address;
  since: number;
  last: number;
  targets: number;
  shunned: boolean;
}

export class ThreatDetection {
  /** `threat-detection scanning-threat [shun]`. */
  scanning = false;
  shun = false;
  /** `threat-detection scanning-threat shun duration <seconds>`. */
  shunSeconds = 3600;
  readonly except: { network: Ipv4Address; prefix: number }[] = [];
  readonly scanners = new Map<Ipv4Address, Scanner>();
  /** What each source was refused lately, by target. */
  private readonly tries = new Map<Ipv4Address, Map<string, number>>();

  constructor(private readonly host: { now(): number; log(line: string): void; shun(ip: Ipv4Address, on: boolean): void }) {}

  refused(src: Ipv4Address, dst: Ipv4Address, port: number | undefined, nameif: string): void {
    if (!this.scanning) return;
    const now = this.host.now();
    let seen = this.tries.get(src);
    if (!seen) {
      if (this.tries.size >= MAX_HOSTS) this.tries.delete(this.tries.keys().next().value!);
      this.tries.set(src, (seen = new Map()));
    }
    for (const [k, at] of seen) if (now - at > WINDOW_MS) seen.delete(k);
    if (seen.size < 1000) seen.set(`${dst}|${port ?? ''}`, now);
    const known = this.scanners.get(src);
    if (known) Object.assign(known, { last: now, targets: Math.max(known.targets, seen.size) });
    if (known || seen.size < SCAN_LIMIT) return;
    const spared = !src.includes(':') && this.except.some((e) => e.prefix === 0 || ipToInt(src) >>> (32 - e.prefix) === ipToInt(e.network) >>> (32 - e.prefix));
    const s: Scanner = { ip: src, since: now, last: now, targets: seen.size, shunned: this.shun && !spared };
    this.scanners.set(src, s);
    this.host.log(`%FW-4-733101: Host ${src} is attacking. ${seen.size} different addresses or ports of ours were tried from interface ${nameif} within a minute`);
    if (!s.shunned) return;
    this.host.shun(src, true);
    this.host.log(`%FW-4-733102: Threat-detection adds host ${src} to shun list`);
  }

  /** Lets shunned scanners back in once their time is up. */
  expire(): void {
    const now = this.host.now();
    for (const s of [...this.scanners.values()]) {
      if (now - s.last < this.shunSeconds * 1000) continue;
      this.release(s.ip);
    }
  }

  release(ip: Ipv4Address): void {
    const s = this.scanners.get(ip);
    this.scanners.delete(ip);
    this.tries.delete(ip);
    if (!s?.shunned) return;
    this.host.shun(ip, false);
    this.host.log(`%FW-4-733103: Threat-detection removes host ${ip} from shun list`);
  }

  config(mask: (prefix: number) => string): string[] {
    return this.scanning
      ? [`threat-detection scanning-threat${this.shun ? ' shun' : ''}`, ...this.except.map((e) => `threat-detection scanning-threat shun except ip-address ${e.network} ${mask(e.prefix)}`), ...(this.shunSeconds !== 3600 ? [`threat-detection scanning-threat shun duration ${this.shunSeconds}`] : [])]
      : [];
  }
}
