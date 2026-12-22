/** Triple DES (FIPS 46-3), one 8-byte block at a time. Only for `3des` proposals: old, slow and no longer recommended, as the lab says. */

const IP = [58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8, 57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7];
const FP = IP.map((_, k) => IP.indexOf(k + 1) + 1);
const E = Array.from({ length: 48 }, (_, k) => ((Math.floor(k / 6) * 4 + (k % 6) + 31) % 32) + 1);
const P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25];
const PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4];
const PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
/** Each S-box as four rows of sixteen hex digits. */
const S = [
  'e4d12fb83a6c59070f74e2d1a6cb953841e8d62bfc973a50fc8249175b3ea06d',
  'f18e6b34972dc05a3d47f28ec01a69b50e7ba4d158c6932fd8a13f42b67c05e9',
  'a09e63f51dc7b428d709346a285ecbf1d6498f30b12c5ae71ad069874fe3b52c',
  '7de3069a1285bc4fd8b56f03472c1ae9a690cb7df13e52843f06a1d8945bc72e',
  '2c417ab6853fd0e9eb2c47d150fa3986421bad78f9c5630eb8c71e2d6f09a453',
  'c1af92680d34e75baf427c9561de0b389ef528c3704a1db6432c95fabe17608d',
  '4b2ef08d3c975a61d0b7491ae35c2f8614bdc37eaf6805926bd814a7950fe23c',
  'd2846fb1a93e50c71fd8a374c56b0e927b419ce206adf35821e74a8dfc90356b',
];

const permute = (bits: number[], table: number[]): number[] => table.map((k) => bits[k - 1]!);
const toBits = (b: Uint8Array): number[] => [...b].flatMap((x) => [7, 6, 5, 4, 3, 2, 1, 0].map((k) => (x >> k) & 1));
const fromBits = (bits: number[]): Uint8Array => Uint8Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => (n << 1) | b, 0));

function schedule(key: Uint8Array): number[][] {
  let bits = permute(toBits(key), PC1);
  return SHIFTS.map((n) => {
    const [c, d] = [bits.slice(0, 28), bits.slice(28)];
    bits = [...c.slice(n), ...c.slice(0, n), ...d.slice(n), ...d.slice(0, n)];
    return permute(bits, PC2);
  });
}

function des(block: number[], keys: number[][]): number[] {
  const bits = permute(block, IP);
  let [l, r] = [bits.slice(0, 32), bits.slice(32)];
  for (const k of keys) {
    const x = permute(r, E).map((b, i) => b ^ k[i]!);
    const s = S.flatMap((box, i) => {
      const [a, b, c, d, e, f] = x.slice(i * 6, i * 6 + 6) as [number, number, number, number, number, number];
      const v = parseInt(box[(a * 2 + f) * 16 + b * 8 + c * 4 + d * 2 + e]!, 16);
      return [(v >> 3) & 1, (v >> 2) & 1, (v >> 1) & 1, v & 1];
    });
    const next = permute(s, P).map((b, i) => b ^ l[i]!);
    l = r;
    r = next;
  }
  return permute([...r, ...l], FP);
}

/** CBC with three keys; the text must already fill whole blocks. */
export function tripleDes(key: Uint8Array, iv: Uint8Array, text: Uint8Array, decrypt: boolean): Uint8Array {
  const [k1, k2, k3] = [0, 8, 16].map((n) => schedule(key.slice(n, n + 8))) as [number[][], number[][], number[][]];
  const back = (k: number[][]) => [...k].reverse();
  const steps = decrypt ? [back(k3), k2, back(k1)] : [k1, back(k2), k3];
  const out = new Uint8Array(text.length);
  let chain = toBits(iv);
  for (let n = 0; n < text.length; n += 8) {
    const block = toBits(text.slice(n, n + 8));
    const mixed = decrypt ? block : block.map((b, i) => b ^ chain[i]!);
    let x = mixed;
    for (const s of steps) x = des(x, s);
    if (decrypt) x = x.map((b, i) => b ^ chain[i]!);
    chain = decrypt ? block : x;
    out.set(fromBits(x), n);
  }
  return out;
}
