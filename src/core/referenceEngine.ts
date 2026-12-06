import { decodeBlock, encodeBlock } from './block.ts';
import type { Phase } from './types.ts';

/**
 * Простой эталонный шаг разбиения Марголуса через явный modulo по обеим осям.
 * Используется в тестах для перекрёстной проверки оптимизированного ядра.
 */
export function referenceApplyPartition(
  src: Uint8Array,
  dst: Uint8Array,
  width: number,
  height: number,
  phase: Phase,
  table: ArrayLike<number>,
): void {
  for (let by = 0; by < height; by += 2) {
    const y0 = (by + phase) % height;
    const y1 = (by + phase + 1) % height;
    const row0 = y0 * width;
    const row1 = y1 * width;

    for (let bx = 0; bx < width; bx += 2) {
      const x0 = (bx + phase) % width;
      const x1 = (bx + phase + 1) % width;

      const a = src[row0 + x0];
      const b = src[row0 + x1];
      const c = src[row1 + x0];
      const d = src[row1 + x1];

      const outCode = table[encodeBlock(a, b, c, d)];
      const [na, nb, nc, nd] = decodeBlock(outCode);

      dst[row0 + x0] = na;
      dst[row0 + x1] = nb;
      dst[row1 + x0] = nc;
      dst[row1 + x1] = nd;
    }
  }
}

/**
 * Подсчитывает число обращений на чтение и запись каждой клетки при одном применении разбиения.
 */
export function referenceTraceCoverage(
  width: number,
  height: number,
  phase: Phase,
): { reads: Uint32Array; writes: Uint32Array } {
  const total = width * height;
  const reads = new Uint32Array(total);
  const writes = new Uint32Array(total);

  for (let by = 0; by < height; by += 2) {
    const y0 = (by + phase) % height;
    const y1 = (by + phase + 1) % height;
    const row0 = y0 * width;
    const row1 = y1 * width;

    for (let bx = 0; bx < width; bx += 2) {
      const x0 = (bx + phase) % width;
      const x1 = (bx + phase + 1) % width;

      const indices = [row0 + x0, row0 + x1, row1 + x0, row1 + x1];
      for (const idx of indices) {
        reads[idx] += 1;
        writes[idx] += 1;
      }
    }
  }

  return { reads, writes };
}
