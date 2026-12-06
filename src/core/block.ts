/**
 * Encodes a 2x2 block:
 * a b
 * c d
 * code = a + 2*b + 4*c + 8*d
 */
export function encodeBlock(a: number, b: number, c: number, d: number): number {
  return (a & 1) | ((b & 1) << 1) | ((c & 1) << 2) | ((d & 1) << 3);
}

/**
 * Decodes a 4-bit block code (0..15) into [a, b, c, d].
 */
export function decodeBlock(code: number): [number, number, number, number] {
  return [code & 1, (code >> 1) & 1, (code >> 2) & 1, (code >> 3) & 1];
}

/**
 * Returns the Hamming weight (number of 1-bits, 0..4) for a 4-bit block code.
 */
export function popcount4(code: number): number {
  const c = code & 0xf;
  return (c & 1) + ((c >> 1) & 1) + ((c >> 2) & 1) + ((c >> 3) & 1);
}

/**
 * Block code equivalence classes grouped by particle count (popcount 0..4).
 */
export const POPCOUNT_GROUPS: readonly (readonly number[])[] = [
  [0],
  [1, 2, 4, 8],
  [3, 5, 6, 9, 10, 12],
  [7, 11, 13, 14],
  [15],
];
