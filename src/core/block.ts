/**
 * Кодирует блок 2×2:
 * a b
 * c d
 * code = a + 2*b + 4*c + 8*d
 */
export function encodeBlock(a: number, b: number, c: number, d: number): number {
  return (a & 1) | ((b & 1) << 1) | ((c & 1) << 2) | ((d & 1) << 3);
}

/**
 * Декодирует код 0..15 в кортеж [a, b, c, d].
 */
export function decodeBlock(code: number): [number, number, number, number] {
  return [code & 1, (code >> 1) & 1, (code >> 2) & 1, (code >> 3) & 1];
}

/**
 * Количество единичных клеток (popcount) в 4-битном коде блока 0..15.
 */
export function popcount4(code: number): number {
  const c = code & 0xf;
  return (c & 1) + ((c >> 1) & 1) + ((c >> 2) & 1) + ((c >> 3) & 1);
}

/**
 * Группы кодов 0..15 по количеству частиц (popcount 0..4).
 */
export const POPCOUNT_GROUPS: readonly (readonly number[])[] = [
  [0],
  [1, 2, 4, 8],
  [3, 5, 6, 9, 10, 12],
  [7, 11, 13, 14],
  [15],
];
