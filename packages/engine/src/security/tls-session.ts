import type { TcpData } from '../core/frames';
import { expand, hex, keyLength, openRecord, sealRecord, sha, sign, tlsKey, tlsKeys, verify, type TlsKeys } from './crypto';
import type { EspKeys } from './ike';
import type { Certificate } from './pki';

/**
 * One end of a TLS connection. The greetings carry a key share each way; after that everything travels in sealed
 * records. A firewall that reads HTTPS holds two of these, one towards each side, and seals again what it has read.
 */
export class TlsSession {
  private readonly own: { secret: Uint8Array; share: string };
  private keys?: TlsKeys;
  private master = '';
  private sent = 0;
  /** Both greetings, for whoever has to sign or check them. */
  transcript = '';

  /** `seed` must be something only this end knows, new for each connection. */
  constructor(readonly role: 'client' | 'server', seed: string) {
    this.own = tlsKey(seed);
  }

  get share(): string {
    return this.own.share;
  }

  get ready(): boolean {
    return this.keys !== undefined;
  }

  /** The other end's share arrived. False when it is no share at all. */
  finish(theirs: string | undefined): boolean {
    const [c, s] = this.role === 'client' ? [this.share, theirs] : [theirs, this.share];
    try {
      this.keys = tlsKeys(this.own.secret, theirs!, c!, s!);
    } catch {
      return false;
    }
    this.transcript = hex(sha(c!, '|', s!));
    this.master = hex(sha(this.keys.client, this.keys.server));
    return true;
  }

  seal(data: TcpData): TcpData {
    const seq = ++this.sent;
    const { app, ...rest } = data;
    return { app, text: '', record: { seq, sealed: sealRecord(this.keys![this.role], seq, JSON.stringify(rest)) } };
  }

  /** Undefined when the record was not made with our keys. */
  open(data: TcpData): TcpData | undefined {
    if (!data.record || !this.keys) return undefined;
    const text = openRecord(this.keys[this.role === 'client' ? 'server' : 'client'], data.record.seq, data.record.sealed);
    return text === undefined ? undefined : { app: data.app, ...(JSON.parse(text) as Omit<TcpData, 'app'>) };
  }

  /** Keys for the DTLS tunnel of a VPN user who logged in on this connection. */
  tunnelKeys(): EspKeys {
    const suite = 'aes-256/sha256';
    const n = keyLength(suite);
    const all = expand(sha(this.master), 'dtls tunnel', n * 2);
    const [c, s] = [hex(all.slice(0, n)), hex(all.slice(n))];
    return this.role === 'client' ? { suite, out: c, in: s } : { suite, out: s, in: c };
  }

  /** Shows that this end holds the key of its certificate. */
  prove(secret: string): string {
    return sign(secret, `${this.role}|${this.transcript}`);
  }

  proves(cert: Certificate, proof: string | undefined): boolean {
    return proof !== undefined && verify(cert.key, `${this.role === 'client' ? 'server' : 'client'}|${this.transcript}`, proof);
  }
}
