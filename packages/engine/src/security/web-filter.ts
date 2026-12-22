import type { TcpData } from '../core/frames';

/** One line of a `url-filter`: a domain (with everything under it), or `*` for any site. */
export interface FilterRule {
  action: 'permit' | 'deny';
  domain: string;
  hits: number;
}

/** Decides which web sites may be opened, by the name in the HTTP request or the TLS greeting. */
export class WebFilter {
  readonly rules: FilterRule[] = [];
  /** What happens to sites no rule names. */
  fallback: 'permit' | 'deny' = 'permit';
  checked = 0;

  constructor(readonly name: string) {}

  check(host: string): { action: 'permit' | 'deny'; rule: string } {
    this.checked++;
    const name = host.toLowerCase();
    const r = this.rules.find((x) => x.domain === '*' || name === x.domain || name.endsWith(`.${x.domain}`));
    if (!r) return { action: this.fallback, rule: `default ${this.fallback}` };
    r.hits++;
    return { action: r.action, rule: `${r.action} domain ${r.domain}` };
  }

  config(): string[] {
    return [`url-filter ${this.name}`, ...this.rules.map((r) => ` ${r.action} domain ${r.domain}`), ...(this.fallback === 'deny' ? [' default deny'] : [])];
  }
}

/** The site a client asks for: `Host:` in clear HTTP, the server name in a TLS ClientHello. */
export function requestedHost(d: TcpData): { host: string; url: string } | undefined {
  if (d.tls === 'ClientHello') {
    const host = d.text.replace(/^ClientHello /, '').trim();
    return host ? { host, url: `https://${host}/` } : undefined;
  }
  if (d.app !== 'http') return undefined;
  const m = /^\S+ (\S+) HTTP\/[\d.]+\r\nHost: (\[[^\]\s]+\]|[^\s:]+)/i.exec(d.text);
  return m ? { host: m[2]!, url: `http://${m[2]}${m[1]}` } : undefined;
}
