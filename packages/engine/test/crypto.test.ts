// @ts-nocheck: the engine has no Node types, on purpose; only this test talks to OpenSSL through Node.
import { createCipheriv, createHmac, createECDH, createVerify, createPublicKey, getDiffieHellman } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { dhKey, dhShared, keyLength, modpPrime, open, publicKey, seal, sha, sign, signingKey, tlsKey, tlsKeys, verify } from '../src/security/crypto';
import { tripleDes } from '../src/security/des';

/** Everything is checked against OpenSSL, which is not in the browser but is in Node. */
describe('cryptography', () => {
  it('3DES gives what OpenSSL gives', () => {
    for (let n = 0; n < 40; n++) {
      const key = sha(`k${n}`).slice(0, 24);
      const iv = sha(`i${n}`).slice(0, 8);
      const text = sha(`t${n}`);
      const c = createCipheriv('des-ede3-cbc', key, iv).setAutoPadding(false);
      const theirs = Buffer.concat([c.update(text), c.final()]).toString('hex');
      const ours = tripleDes(key, iv, text, false);
      expect(Buffer.from(ours).toString('hex')).toBe(theirs);
      expect(tripleDes(key, iv, ours, true)).toEqual(text);
    }
  });

  it('a sealed text is AES-CBC with an HMAC, and opens only with the right key, header and bytes', () => {
    for (const suite of ['aes-256/sha512', 'aes-192/sha384', 'aes/sha256', '3des/sha']) {
      const key = Buffer.concat([sha('a'), sha('b'), sha('c')]).subarray(0, keyLength(suite));
      const box = seal(suite, key, 'spi 1', 'xin chào');
      expect(open(suite, key, 'spi 1', box)).toBe('xin chào');
      expect(open(suite, key, 'spi 2', box)).toBeUndefined();
      expect(open(suite, sha('other', 'x').length ? Buffer.alloc(key.length, 7) : key, 'spi 1', box)).toBeUndefined();
      expect(open(suite, key, 'spi 1', box.replace(/^../, (x) => (x === '00' ? '01' : '00')))).toBeUndefined();
    }
    const key = Buffer.concat([sha('a'), sha('b')]);
    const box = Buffer.from(seal('aes-256/sha256', key, 'h', 'hello'), 'hex');
    const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), box.subarray(0, 16));
    expect(box.subarray(16, 32).toString('hex')).toBe(Buffer.concat([c.update('hello'), c.final()]).toString('hex'));
    expect(box.subarray(32).toString('hex')).toBe(createHmac('sha256', key.subarray(32)).update('h').update(box.subarray(0, 32)).digest('hex').slice(0, 32));
  });

  it('the MODP primes are those of the RFCs, and both ends reach the same secret in every group', () => {
    for (const g of [1, 2, 5, 14, 15, 16]) expect(modpPrime(g).toString(16)).toBe(getDiffieHellman(`modp${g}`).getPrime('hex'));
    for (const g of [1, 2, 5, 14, 15, 16, 19, 20, 21]) {
      const [a, b] = [dhKey(g, 'a'), dhKey(g, 'b')];
      expect(Buffer.from(dhShared(a, b.share)).toString('hex')).toBe(Buffer.from(dhShared(b, a.share)).toString('hex'));
    }
    const a = dhKey(19, 'a');
    const them = createECDH('prime256v1');
    them.generateKeys();
    expect(Buffer.from(dhShared(a, them.getPublicKey('hex'))).toString('hex')).toBe(them.computeSecret(a.share, 'hex').toString('hex'));
    expect(() => dhShared(dhKey(14, 'a'), '01')).toThrow();
  });

  it('OpenSSL accepts our signatures', () => {
    const secret = signingKey('fw1');
    const s = sign(secret, 'text');
    expect(verify(publicKey(secret), 'text', s)).toBe(true);
    expect(verify(publicKey(secret), 'Text', s)).toBe(false);
    const raw = createECDH('prime256v1');
    raw.setPrivateKey(secret, 'hex');
    const point = raw.getPublicKey();
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(createVerify('sha256').update('text').verify({ key, dsaEncoding: 'ieee-p1363' }, s, 'hex')).toBe(true);
  });

  it('both ends of a TLS greeting get the same two keys', () => {
    const [c, s] = [tlsKey('c'), tlsKey('s')];
    expect(tlsKeys(c.secret, s.share, c.share, s.share)).toEqual(tlsKeys(s.secret, c.share, c.share, s.share));
  });
});
