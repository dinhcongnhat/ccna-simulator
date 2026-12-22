import { VTP_MAC, type Frame, type VtpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import type { VtpMode } from '../services/system-extras';

export interface VtpSettings {
  mode: VtpMode;
  domain: string;
  password: string;
  version: number;
  revision: number;
  /** `vtp primary`: the one server of a version 3 domain that may change it. */
  primary?: boolean;
  pruning?: boolean;
}

export interface VtpHost {
  readonly vlans: Map<number, string>;
  readonly settings: VtpSettings;
  readonly log: string[];
  id(): string;
  now(): number;
  /** Trunks that are up. */
  trunks(): Interface[];
  send(port: Interface, frame: Frame): void;
}

/** VLANs 1 and 1002-1005 are always there. */
const FIXED = (id: number) => id === 1 || (id >= 1002 && id <= 1005);

/**
 * VTP: servers and clients of one domain share their VLANs over trunks. The highest revision wins,
 * whoever sent it, which is also how an old switch with a high revision can wipe a network.
 */
export class Vtp {
  /** The database at the end of the last round, to notice what was changed here. */
  private known?: string;
  private heard = false;
  private readonly warned = new Set<string>();
  readonly stats = { summaryIn: 0, summaryOut: 0, badDigest: 0, badRevision: 0 };
  lastChange?: { by: string; at: number };

  constructor(private readonly host: VtpHost) {}

  private database(): string {
    const top = this.host.settings.version >= 3 ? 4094 : 1005;
    return JSON.stringify([...this.host.vlans].filter(([id]) => !FIXED(id) && id <= top).sort(([a], [b]) => a - b));
  }

  /** Whether VLANs may be typed here. */
  refusal(): string | undefined {
    const v = this.host.settings;
    // While a saved configuration is read back its VLANs are taken as they are.
    if (this.known === undefined) return undefined;
    if (v.mode === 'client') return '%VTP VLAN configuration not allowed when device is in CLIENT mode.';
    if (v.version >= 3 && v.mode === 'server' && v.domain && !v.primary) return 'VTP VLAN configuration not allowed when device is not the primary server for vlan database.';
    return undefined;
  }

  tick(): void {
    const v = this.host.settings;
    const db = this.database();
    // The database starts at revision 0; what is there already counts once for each VLAN.
    if (this.known === undefined) v.revision ||= v.mode === 'server' ? (JSON.parse(db) as unknown[]).length : 0;
    else if (db !== this.known && v.mode === 'server') {
      v.revision++;
      this.lastChange = { by: this.host.id(), at: this.host.now() };
    }
    this.known = db;
    if (!v.domain || v.mode === 'transparent' || v.mode === 'off') return;
    for (const port of this.host.trunks()) {
      this.stats.summaryOut++;
      this.host.send(port, { src: port.mac, dst: VTP_MAC, payload: { kind: 'vtp', domain: v.domain, version: v.version, revision: v.revision, digest: digest(v.password), updater: this.host.id(), vlans: JSON.parse(db) as [number, string][] } });
    }
  }

  receive(on: Interface, p: VtpPacket): void {
    const v = this.host.settings;
    this.stats.summaryIn++;
    if (v.mode === 'off') return;
    if (v.mode === 'transparent') {
      // Passed on unread. Version 1 only does so inside its own domain.
      if (v.version > 1 || !v.domain || v.domain === p.domain) for (const t of this.host.trunks()) if (t !== on) this.host.send(t, { src: t.mac, dst: VTP_MAC, payload: p });
      return;
    }
    // A switch without a domain takes the first one it hears.
    if (!v.domain) v.domain = p.domain;
    if (v.domain !== p.domain) return;
    if (p.digest !== digest(v.password)) {
      this.stats.badDigest++;
      return;
    }
    if (p.revision < v.revision) return;
    const db = this.database();
    if (p.revision === v.revision) {
      if (p.revision && JSON.stringify(p.vlans) !== db && !this.warned.has(`${p.updater} ${p.revision}`)) {
        this.warned.add(`${p.updater} ${p.revision}`);
        this.stats.badRevision++;
        this.host.log.push(`%SW_VLAN-4-VTP_USER_NOTIFICATION: VTP protocol user notification: MD5 digest checksum mismatch on receipt of equal revision summary on trunk: ${on.name}`);
      }
      return;
    }
    const now = new Map(p.vlans);
    const top = v.version >= 3 ? 4094 : 1005;
    for (const id of [...this.host.vlans.keys()]) if (!FIXED(id) && id <= top && !now.has(id)) this.host.vlans.delete(id);
    for (const [id, name] of now) this.host.vlans.set(id, name);
    v.revision = p.revision;
    this.lastChange = { by: p.updater, at: this.host.now() };
    this.known = this.database();
    if (this.known !== db) this.heard = true;
  }

  /** Whether the VLANs changed since the last call. */
  settle(): boolean {
    const changed = this.heard;
    this.heard = false;
    return changed;
  }
}

const digest = (password: string): string => {
  let h = 0x811c9dc5;
  for (const c of password) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
};
