import type { Ipv4Address } from '../core/addressing';
import type { SiteCertificate } from '../services/http';
import { hex, publicKey, sha, signingKey } from './crypto';
import { DAY, PKI_EPOCH, type Pki, type Trustpoint } from './pki';
import { formatAddr, type AddrSpec, type PolicyStore } from './policy';

/**
 * Reading what is inside HTTPS. The firewall can do that in two ways:
 *
 * - `decrypt resign <ca>`, for staff opening sites outside: it answers in the name of the site with a
 *   certificate signed by a CA of its own. Computers that do not trust that CA show a warning.
 * - `decrypt known-key`, for the company's own servers: it holds a copy of their private key, so visitors
 *   see the real certificate and notice nothing.
 *
 * Sites that must stay private (banks, health) are left alone with `bypass domain`. The
 * records are really encrypted: a capture shows text only where the firewall has taken them apart.
 */

export class SslPolicy {
  /** The CA for sites outside; undefined leaves them alone. */
  ca?: string;
  /** Our own servers, whose keys the firewall holds. */
  readonly servers: AddrSpec[] = [];
  readonly bypass: string[] = [];
  readonly counts = { resign: 0, 'known-key': 0, bypass: 0, untouched: 0 };

  constructor(readonly name: string) {}

  /** What to do with a TLS session to this server, greeted by this name. */
  decide(policy: PolicyStore, dst: Ipv4Address, host: string): 'resign' | 'known-key' | undefined {
    const name = host.toLowerCase();
    const how = this.servers.some((s) => policy.covers(s, dst)) ? 'known-key' : this.bypass.some((d) => name === d || name.endsWith(`.${d}`)) ? 'bypass' : this.ca ? 'resign' : 'untouched';
    this.counts[how]++;
    return how === 'resign' || how === 'known-key' ? how : undefined;
  }

  config(): string[] {
    return [
      `ssl-policy ${this.name}`,
      ...this.servers.map((s) => ` decrypt known-key ${formatAddr(s)}`),
      ...this.bypass.map((d) => ` bypass domain ${d}`),
      ...(this.ca ? [` decrypt resign ${this.ca}`] : []),
    ];
  }
}

/** The certificate a client sees instead of the real one, and its key. Its name and dates stay, so a bad one still looks bad. */
export function resign(pki: Pki, ca: Trustpoint, cert: SiteCertificate): { certificate: SiteCertificate; secret: string } {
  const secret = signingKey(`site|${pki.secretOf(ca)}`);
  const serial = (parseInt(hex(sha(cert.cn, cert.issuer)).slice(0, 7), 16) || 1) + 1;
  const leaf = pki.issue(ca, { subject: `CN=${cert.cn}`, key: publicKey(secret), san: cert.san, from: PKI_EPOCH - DAY, to: cert.expires, serial });
  const chain = [leaf, ...pki.chainOf(ca)];
  return { certificate: { cn: cert.cn, san: [...cert.san], issuer: ca.subject, expires: cert.expires, chain }, secret };
}
