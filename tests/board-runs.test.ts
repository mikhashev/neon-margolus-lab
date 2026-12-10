import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOARD_SUITE,
  DEFAULT_BOARD_RUN,
  expectedBoardLine,
  expectedSuiteLines,
  resultLines,
} from '../scripts/board-run.ts';

// The board captures kept in hardware/runs (ADR-004 D4) must stay exactly what MargolusEngine
// computes for those runs: every expected line seen, and no other result line.
const RUNS = path.join(process.cwd(), 'hardware', 'runs', '2026-12-10');

function captured(file: string, prefix: string): string[] {
  return resultLines(fs.readFileSync(path.join(RUNS, file), 'latin1'), prefix);
}

describe('board captures of 2026-12-10', () => {
  it('single run: every NML0 line on both boards is the MargolusEngine line', () => {
    const expected = expectedBoardLine(DEFAULT_BOARD_RUN);
    for (const file of ['run-board1.txt', 'run-board1-again.txt', 'run-board2.txt']) {
      const lines = captured(file, 'NML0 ');
      expect(lines.length, file).toBeGreaterThan(0);
      expect(new Set(lines), file).toEqual(new Set([expected]));
    }
  });

  it('a result line that shares a line with the UID reader output is still read', () => {
    expect(resultLines('UID=00TN20NML0 aa bb aa\nNML0 aa bb aa\r\nnoise\n', 'NML0 ')).toEqual([
      'NML0 aa bb aa',
      'NML0 aa bb aa',
    ]);
  });

  it('a last line the capture cut off is not read', () => {
    expect(resultLines('NML1 00 aa bb aa\r\nNML1 01 aa b', 'NML1 ')).toEqual(['NML1 00 aa bb aa']);
    expect(resultLines('NML1 00 aa bb aa\r\n', 'NML1 ')).toEqual(['NML1 00 aa bb aa']);
  });

  for (const rule of ['bbm', 'rotation_cw', 'critters', 'hpp_gas', 'single_rotation']) {
    it(`suite, ${rule}: both boards print exactly the expected lines`, () => {
      const expected = expectedSuiteLines(BOARD_SUITE.filter((r) => r.rule === rule));
      for (const board of [1, 2]) {
        const lines = captured(`suite-${rule}-board${board}.txt`, 'NML1 ');
        expect(new Set(lines), `${rule} board ${board}`).toEqual(new Set(expected));
      }
    }, 120_000);
  }

  // The scan engine runs the whole suite from one bitstream per torus size; each capture begins
  // with the UID line of the board it came from.
  const BOARD_UID = { 1: '41503543393932000000000E0034002B', 2: '41503543393932000000000E007B002C' } as const;
  // `scan64-again` was built after a start in the same clock as set_phase was made to step from
  // the new phase, and captured with hardware/tang-nano-20k/capture.py.
  for (const [name, size, boards] of [
    ['scan64', 64, [1, 2]],
    ['scan64-again', 64, [1, 2]],
    ['scan128', 128, [1, 2]],
    ['scan256', 256, [1, 2]],
  ] as const) {
    it(`scan engine, ${name}: every board prints exactly the expected lines, under its own UID`, () => {
      const expected = expectedSuiteLines(BOARD_SUITE, size, size);
      for (const board of boards) {
        const file = `${name}-board${board}.txt`;
        expect(new Set(captured(file, 'NML1 ')), file).toEqual(new Set(expected));
        const uids = new Set(captured(file, 'UID=').map((l) => l.slice(4, 36)));
        expect(uids, file).toEqual(new Set([BOARD_UID[board]]));
      }
    }, 600_000);
  }
});

describe('expectedSuiteLines refuses runs that cannot show the step count', () => {
  it('refuses a lattice that never moves (seed 0 draws an empty lattice)', () => {
    for (const phase of [0, 1] as const) {
      expect(() => expectedSuiteLines([{ rule: 'hpp_gas', seed: 0, phase, steps: 1001 }], 16, 8)).toThrow(
        /equals the start lattice/,
      );
    }
  });

  it('refuses a run whose lattice returns to the start (rotation_cw, period 4)', () => {
    expect(() => expectedSuiteLines([{ rule: 'rotation_cw', seed: 0x2545f491, phase: 0, steps: 1000 }], 16, 8)).toThrow(
      /equals the start lattice/,
    );
  });

  it('refuses a run whose lattice equals the lattice one step short of it or one step past it', () => {
    // Found by search on the 4x2 torus: with seed 2 the bbm lattice does not change from step 5 to
    // step 6, with seed 16 it does not change from step 4 to step 5; neither returns to the start.
    for (const seed of [2, 16]) {
      expect(() => expectedSuiteLines([{ rule: 'bbm', seed, phase: 0, steps: 5 }], 4, 2)).toThrow(
        /one step short of it or one step past it/,
      );
    }
  });

  it('accepts the runs loaded on the boards', () => {
    expect(expectedSuiteLines()).toHaveLength(BOARD_SUITE.length);
  }, 120_000);
});
