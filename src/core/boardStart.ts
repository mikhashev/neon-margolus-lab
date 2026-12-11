/**
 * The start state the FPGA boards draw (hardware/rtl/nml_board_scan.v and the audification design): cell i
 * is the lowest bit of xorshift32 (shifts 13, 17, 5) after i + 1 draws from the seed. Moved here from
 * scripts/board-run.ts so the sound code in src/core/sound/ can draw the same gas (ADR-005 D2, D3.3).
 */
export function boardStartCells(width: number, height: number, seed: number): Uint8Array {
  const cells = new Uint8Array(width * height);
  let x = seed >>> 0;
  for (let i = 0; i < cells.length; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    cells[i] = x & 1;
  }
  return cells;
}
