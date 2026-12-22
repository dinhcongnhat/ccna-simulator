import type { EspPacket, IkeMessage, IpPacket } from '../core/frames';
import { expand, hex, keyLength, mac, open, seal, sealedSize, sha, sign, unhex, verify } from './crypto';
import type { Certificate } from './pki';

/** What IKEv2 leaves both ends with, and how messages and packets are sealed with it. Hex throughout, so a failover pair can copy it. */

export interface IkeKeys {
  suite: string;
  /** Digest of both nonces and both Diffie-Hellman shares: what the proofs are about. */
  transcript: string;
  /** From the side that started, and from the side that answered. */
  i: string;
  r: string;
  /** What the keys of the ESP tunnel are made from. */
  d: string;
}

export interface EspKeys {
  suite: string;
  in: string;
  out: string;
}

export const cipherOf = (ikeSuite: string): string => ikeSuite.split('/').slice(0, 2).join('/');
export const groupOf = (ikeSuite: string): number => Number(/group (\d+)$/.exec(ikeSuite)?.[1] ?? 14);

export function ikeKeys(suite: string, nonces: [string, string], shares: [string, string], secret: Uint8Array): IkeKeys {
  const seed = mac(nonces.join('|'), secret);
  const n = keyLength(cipherOf(suite));
  const all = expand(seed, nonces.join('|'), n * 2 + 32);
  return { suite: cipherOf(suite), transcript: hex(sha(nonces.join('|'), '|', shares.join('|'))), i: hex(all.slice(0, n)), r: hex(all.slice(n, n * 2)), d: hex(all.slice(n * 2)) };
}

/** `pfs`: the secret of a second Diffie-Hellman exchange, made for this tunnel only. */
export function espKeys(keys: IkeKeys, suite: string, initiator: boolean, pfs?: Uint8Array): EspKeys {
  const n = keyLength(suite);
  const all = expand(unhex(keys.d), pfs ? `${keys.transcript}|${hex(pfs)}` : keys.transcript, n * 2);
  const [i, r] = [hex(all.slice(0, n)), hex(all.slice(n))];
  return initiator ? { suite, in: r, out: i } : { suite, in: i, out: r };
}

const head = (m: IkeMessage): string => `${m.exchange}|${m.response}|${m.session}`;

/** Everything after SA_INIT travels encrypted: only the exchange and the session number can be read on the way. */
export function sealIke(keys: IkeKeys, fromInitiator: boolean, m: IkeMessage): IkeMessage {
  const { exchange, response, session, ...rest } = m;
  return { exchange, response, session, sealed: seal(keys.suite, unhex(fromInitiator ? keys.i : keys.r), head(m), JSON.stringify(rest)) };
}

export function openIke(keys: IkeKeys, fromInitiator: boolean, m: IkeMessage): IkeMessage | undefined {
  const text = m.sealed === undefined ? undefined : open(keys.suite, unhex(fromInitiator ? keys.i : keys.r), head(m), m.sealed);
  return text === undefined ? undefined : { exchange: m.exchange, response: m.response, session: m.session, ...(JSON.parse(text) as object) };
}

/** Shows that a side holds the shared key, without sending it. */
export const keyProof = (keys: IkeKeys, key: string, side: 'i' | 'r'): string => hex(mac(mac(key, 'Key Pad for IKEv2'), `${keys.transcript}|${side}`));
export const certProof = (keys: IkeKeys, secret: string, side: 'i' | 'r'): string => sign(secret, `${keys.transcript}|${side}`);
export const certProves = (keys: IkeKeys, cert: Certificate, proof: string, side: 'i' | 'r'): boolean => verify(cert.key, `${keys.transcript}|${side}`, proof);

type Esp = Pick<EspPacket, 'spi' | 'seq' | 'sealed' | 'size'>;

export function sealPacket(keys: EspKeys, spi: number, seq: number, p: IpPacket, bytes: number): Esp {
  return { spi, seq, sealed: seal(keys.suite, unhex(keys.out), `${spi}|${seq}`, JSON.stringify(p)), size: sealedSize(keys.suite, bytes) };
}

/** Undefined when it was not sealed with our keys, or was changed on the way. */
export function openPacket(keys: EspKeys, p: Esp): IpPacket | undefined {
  const text = open(keys.suite, unhex(keys.in), `${p.spi}|${p.seq}`, p.sealed);
  return text === undefined ? undefined : (JSON.parse(text) as IpPacket);
}
