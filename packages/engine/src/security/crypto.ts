import { cbc, gcm } from '@noble/ciphers/aes.js';
import { bytesToUtf8 } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { p256, p384, p521 } from '@noble/curves/nist.js';
import { hmac } from '@noble/hashes/hmac.js';
import { md5, sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { tripleDes } from './des';

/**
 * What protects tunnels, TLS and certificates. The algorithms are the real ones (AES, HMAC, Diffie-Hellman,
 * ECDSA), so a capture between two sites holds nothing but ciphertext and a wrong key opens nothing.
 *
 * One thing differs from a real device: secrets are derived from the device and the simulated clock instead of
 * from a random source, because a lab has to run the same way twice. Do not use any of this outside the lab.
 */

export type Hash = 'sha' | 'sha256' | 'sha384' | 'sha512';
const HASHES = { sha: sha1, sha256, sha384, sha512 } as const;
/** How much of the HMAC travels with each ESP packet (RFC 2404, RFC 4868). */
const TAG = { sha: 12, sha256: 16, sha384: 24, sha512: 32 } as const;
const KEY = { 'aes-256': 32, 'aes-192': 24, aes: 16, '3des': 24 } as const;
/** AES-GCM encrypts and signs in one go, so there is no hash (`null`). Its tag is 16 bytes and its IV 8 on the line. */
const GCM = { 'aes-gcm-256': 32, 'aes-gcm-192': 24, 'aes-gcm': 16 } as const;
const gcmKey = (suite: string): number | undefined => GCM[suite.split('/')[0] as keyof typeof GCM];

export const hex = bytesToHex;
export const unhex = hexToBytes;
const bytes = (x: string | Uint8Array): Uint8Array => (typeof x === 'string' ? utf8ToBytes(x) : x);

export const sha = (...parts: (string | Uint8Array)[]): Uint8Array => sha256(concatBytes(...parts.map(bytes)));
export const mac = (key: string | Uint8Array, text: string | Uint8Array, hash: Hash = 'sha256'): Uint8Array => hmac(HASHES[hash], bytes(key), bytes(text));

/** prf+ of IKEv2 (RFC 7296, 2.13): as many key bytes as needed. */
export function expand(key: Uint8Array, seed: string, length: number): Uint8Array {
  const out: Uint8Array[] = [];
  let last: Uint8Array = new Uint8Array();
  for (let n = 1, have = 0; have < length; n++, have += last.length) {
    last = mac(key, concatBytes(last, bytes(seed), Uint8Array.of(n)));
    out.push(last);
  }
  return concatBytes(...out).slice(0, length);
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.reduce((d, x, i) => d | (x ^ b[i]!), 0) === 0;

// ---------------------------------------------------------------- sealing

/** Splits `aes-256/sha256` (and `aes-256/sha256/group 14`) into its parts. */
function suiteOf(suite: string): { cipher: keyof typeof KEY; hash: Hash } {
  const [cipher, hash] = suite.split('/') as [keyof typeof KEY, Hash];
  if (!(cipher in KEY) || !(hash in HASHES)) throw new Error(`unknown cipher suite ${suite}`);
  return { cipher, hash };
}

/** Key bytes one direction of a suite needs: for the cipher, then for the HMAC. */
export const keyLength = (suite: string): number => gcmKey(suite) ?? KEY[suiteOf(suite).cipher] + HASHES[suiteOf(suite).hash].outputLen;

/** Encrypts and signs. `head` (SPI and sequence number) is signed but stays readable. Returns IV, ciphertext and tag in hex. */
export function seal(suite: string, key: Uint8Array, head: string, text: string): string {
  if (gcmKey(suite)) {
    const iv = mac(key, `iv|${head}|${text}`).slice(0, 12);
    return hex(concatBytes(iv, gcm(key, iv, bytes(head)).encrypt(bytes(text))));
  }
  const { cipher, hash } = suiteOf(suite);
  const n = KEY[cipher];
  const block = cipher === '3des' ? 8 : 16;
  const iv = mac(key, `iv|${head}|${text}`).slice(0, block);
  const plain = bytes(text);
  let body: Uint8Array;
  if (cipher === '3des') {
    const pad = 8 - (plain.length % 8);
    body = tripleDes(key.slice(0, n), iv, concatBytes(plain, new Uint8Array(pad).fill(pad)), false);
  } else body = cbc(key.slice(0, n), iv).encrypt(plain);
  const sent = concatBytes(iv, body);
  return hex(concatBytes(sent, mac(key.slice(n), concatBytes(bytes(head), sent), hash).slice(0, TAG[hash])));
}

/** Undefined when the key is wrong or something was changed on the way. */
export function open(suite: string, key: Uint8Array, head: string, sealed: string): string | undefined {
  if (gcmKey(suite)) {
    const all = unhex(sealed);
    try {
      return bytesToUtf8(gcm(key, all.slice(0, 12), bytes(head)).decrypt(all.slice(12)));
    } catch {
      return undefined;
    }
  }
  const { cipher, hash } = suiteOf(suite);
  const n = KEY[cipher];
  const block = cipher === '3des' ? 8 : 16;
  const all = unhex(sealed);
  const cut = all.length - TAG[hash];
  if (cut < block * 2) return undefined;
  const sent = all.slice(0, cut);
  if (!same(mac(key.slice(n), concatBytes(bytes(head), sent), hash).slice(0, TAG[hash]), all.slice(cut))) return undefined;
  const [iv, body] = [sent.slice(0, block), sent.slice(block)];
  if (cipher !== '3des') return bytesToUtf8(cbc(key.slice(0, n), iv).decrypt(body));
  const plain = tripleDes(key.slice(0, n), iv, body, true);
  return bytesToUtf8(plain.slice(0, plain.length - plain[plain.length - 1]!));
}

/** How long the ESP payload is, after padding: what a packet really weighs on the line. */
export function sealedSize(suite: string, size: number): number {
  if (gcmKey(suite)) return 8 + 8 + Math.ceil((size + 2) / 4) * 4 + 16;
  const { cipher, hash } = suiteOf(suite);
  const block = cipher === '3des' ? 8 : 16;
  return 8 + block + Math.ceil((size + 2) / block) * block + TAG[hash];
}

// ---------------------------------------------------------------- Diffie-Hellman

/** The MODP primes of RFC 2409 and RFC 3526: 2^n - 2^(n-64) - 1 + 2^64 * ([2^(n-130) pi] + c). */
const MODP: Record<number, [bits: number, c: number]> = { 1: [768, 149_686], 2: [1024, 129_093], 5: [1536, 741_804], 14: [2048, 124_476], 15: [3072, 1_690_314], 16: [4096, 240_904] };
const CURVES = { 19: p256, 20: p384, 21: p521 } as const;
const primes = new Map<number, bigint>();

/** 2^bits * pi, by Machin's formula. */
function piTimes(bits: number): bigint {
  const guard = 64n;
  const one = 1n << (BigInt(bits) + guard);
  const atan = (x: bigint) => {
    let sum = 0n;
    for (let term = one / x, n = 1n; term > 0n; term /= x * x, n += 2n) sum += (n % 4n === 1n ? term : -term) / n;
    return sum;
  };
  return (4n * (4n * atan(5n) - atan(239n))) >> guard;
}

export function modpPrime(group: number): bigint {
  let p = primes.get(group);
  if (!p) {
    const [n, c] = MODP[group]!;
    p = (1n << BigInt(n)) - (1n << BigInt(n - 64)) - 1n + (1n << 64n) * (piTimes(n - 130) + BigInt(c));
    primes.set(group, p);
  }
  return p;
}

function power(base: bigint, e: bigint, p: bigint): bigint {
  let r = 1n;
  for (const bit of e.toString(2)) {
    r = (r * r) % p;
    if (bit === '1') r = (r * base) % p;
  }
  return r;
}

export interface DhKey {
  group: number;
  secret: Uint8Array;
  /** What travels: hex. */
  share: string;
}

/** A key pair for one negotiation, made from a seed nobody else has. */
export function dhKey(group: number, seed: string): DhKey {
  if (group in CURVES) {
    const curve = CURVES[group as 19];
    const secret = curve.utils.randomSecretKey(expand(sha(seed), 'ecdh', curve.lengths.seed ?? 48));
    return { group, secret, share: hex(curve.getPublicKey(secret, false)) };
  }
  const secret = sha('modp|', seed);
  const share = power(2n, BigInt(`0x${hex(secret)}`), modpPrime(group)).toString(16);
  return { group, secret, share: share.padStart(MODP[group]![0] / 4, '0') };
}

/** The secret both ends arrive at. Throws on a share that cannot be one. */
export function dhShared(own: DhKey, share: string): Uint8Array {
  if (own.group in CURVES) return CURVES[own.group as 19].getSharedSecret(own.secret, unhex(share)).slice(1);
  const p = modpPrime(own.group);
  const y = BigInt(`0x${share}`);
  if (y <= 1n || y >= p - 1n) throw new Error('invalid Diffie-Hellman share');
  return unhex(power(y, BigInt(`0x${hex(own.secret)}`), p).toString(16).padStart(MODP[own.group]![0] / 4, '0'));
}

// ---------------------------------------------------------------- TLS

export interface TlsKeys {
  client: Uint8Array;
  server: Uint8Array;
}
const TLS_SUITE = 'aes/sha256';

/** An X25519 key share, as in the greeting of TLS 1.3. */
export function tlsKey(seed: string): { secret: Uint8Array; share: string } {
  const secret = sha('x25519|', seed);
  return { secret, share: hex(x25519.getPublicKey(secret)) };
}

export function tlsKeys(secret: Uint8Array, theirs: string, clientShare: string, serverShare: string): TlsKeys {
  const master = mac(sha(clientShare, '|', serverShare), x25519.getSharedSecret(secret, unhex(theirs)));
  const n = keyLength(TLS_SUITE);
  return { client: expand(master, 'client application traffic', n), server: expand(master, 'server application traffic', n) };
}

export const sealRecord = (key: Uint8Array, seq: number, text: string): string => seal(TLS_SUITE, key, `record|${seq}`, text);
export const openRecord = (key: Uint8Array, seq: number, sealed: string): string | undefined => open(TLS_SUITE, key, `record|${seq}`, sealed);

// ---------------------------------------------------------------- signatures

/** The private key (hex) a device makes for itself; `seed` must hold something only it has. */
export const signingKey = (seed: string): string => hex(p256.utils.randomSecretKey(expand(sha(seed), 'ecdsa', p256.lengths.seed ?? 48)));
export const publicKey = (secret: string): string => hex(p256.getPublicKey(unhex(secret)));
export const sign = (secret: string, text: string): string => hex(p256.sign(bytes(text), unhex(secret)));
export function verify(key: string, text: string, signature: string): boolean {
  try {
    return p256.verify(unhex(signature), bytes(text), unhex(key));
  } catch {
    return false;
  }
}

/** `verify /md5`. */
export const md5Hex = (text: string): string => hex(md5(utf8ToBytes(text)));
