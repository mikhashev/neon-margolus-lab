import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD_SUITE, DEFAULT_BOARD_RUN, expectedBoardLine, expectedSuiteLines } from '../scripts/board-run.ts';

// The board captures kept in hardware/runs (ADR-004 D4) must stay exactly what MargolusEngine
// computes for those runs: every expected line seen, and no other result line.
const RUNS = path.join(process.cwd(), 'hardware', 'runs', '2026-12-10');

function resultLines(file: string, prefix: string): string[] {
  return fs
    .readFileSync(path.join(RUNS, file), 'latin1')
    .split(/\r?\n/)
    .map((l) => l.slice(Math.max(0, l.indexOf(prefix))))
    .filter((l) => l.startsWith(prefix));
}

describe('board captures of 2026-12-10', () => {
  it('single run: every NML0 line on both boards is the MargolusEngine line', () => {
    const expected = expectedBoardLine(DEFAULT_BOARD_RUN);
    for (const file of ['run-board1.txt', 'run-board1-again.txt', 'run-board2.txt']) {
      const lines = resultLines(file, 'NML0 ');
      expect(lines.length, file).toBeGreaterThan(0);
      expect(new Set(lines), file).toEqual(new Set([expected]));
    }
  });

  for (const rule of ['bbm', 'rotation_cw', 'critters', 'hpp_gas', 'single_rotation']) {
    it(`suite, ${rule}: both boards print exactly the expected lines`, () => {
      const expected = expectedSuiteLines(BOARD_SUITE.filter((r) => r.rule === rule));
      for (const board of [1, 2]) {
        const lines = resultLines(`suite-${rule}-board${board}.txt`, 'NML1 ');
        expect(new Set(lines), `${rule} board ${board}`).toEqual(new Set(expected));
      }
    }, 120_000);
  }
});
