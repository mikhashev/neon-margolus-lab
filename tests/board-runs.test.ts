import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOARD_SUITE,
  DEFAULT_BOARD_RUN,
  crc16CcittFalse,
  encodeBoardRunRequest,
  expectedBoardLine,
  expectedRequestLine,
  expectedSuiteLines,
  resultLines,
  suiteRequest,
  tableHex,
} from '../scripts/board-run.ts';
import { expectedAudificationLine } from '../scripts/audification.ts';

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

  // The expected suite lines of a torus size, computed once: at 256x256 they take about a minute,
  // and the request captures below need the same hashes.
  const suiteCache = new Map<number, string[]>();
  const suiteLinesAt = (size: number): string[] => {
    if (!suiteCache.has(size)) suiteCache.set(size, expectedSuiteLines(BOARD_SUITE, size, size));
    return suiteCache.get(size)!;
  };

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
      const expected = suiteLinesAt(size);
      for (const board of boards) {
        const file = `${name}-board${board}.txt`;
        expect(new Set(captured(file, 'NML1 ')), file).toEqual(new Set(expected));
        const uids = new Set(captured(file, 'UID=').map((l) => l.slice(4, 36)));
        expect(uids, file).toEqual(new Set([BOARD_UID[board]]));
      }
    }, 600_000);
  }

  // Board run requests (hardware/board-run-request.md): one bitstream per size, every run of the
  // suite sent from the PC by capture.py --requests. An NML2 line carries the same three hashes as
  // the NML1 line of the same run (checked against expectedRequestLine in 'board run request'
  // below), so the expected lines are the suite's hashes after the torus and the run parameters.
  for (const [size, boards] of [
    [64, [1, 2]],
    [128, [1, 2]],
    [256, [1, 2]],
  ] as const) {
    it(`board run requests, ${size}x${size}: every board answers each request with the expected line, under its own UID`, () => {
      const expected = suiteLinesAt(size).map((suiteLine, i) => {
        const hashes = suiteLine.split(' ').slice(2).join(' ');
        const r = suiteRequest(BOARD_SUITE[i]);
        const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
        return `NML2 ${size} ${size} ${tableHex(r.table)} ${hex8(r.seed)} ${r.phase} ${hex8(r.steps)} ${hashes}`;
      });
      for (const board of boards) {
        const file = `request${size}-board${board}.txt`;
        expect(captured(file, 'NML2 '), file).toEqual(expected);
        expect(captured(file, 'NMLE '), file).toEqual([]);
        expect(captured(file, 'NMLH '), file).toEqual([`NMLH 1 ${size} ${size}`]);
        const uids = new Set(captured(file, 'UID=').map((l) => l.slice(4, 36)));
        expect(uids, file).toEqual(new Set([BOARD_UID[board]]));
      }
    }, 600_000);
  }
});

// Audification on the board (hardware/rtl/nml_board_audification.v): the board plays the local
// particle count of a 16x16 region of a 64x64 hpp_gas lattice over I2S and, every 46,875 samples,
// sends the hash of the counts; every line must be the one scripts/audification.ts computes.
describe('board audification captures of 2026-12-10', () => {
  it('every board sends exactly the expected NMLA line, under its own UID', () => {
    const BOARD_UID = { 1: '41503543393932000000000E0034002B', 2: '41503543393932000000000E007B002C' } as const;
    const expected = expectedAudificationLine({
      rule: 'hpp_gas', width: 64, height: 64, seed: 0x2545f491, phase: 0,
      region: { x: 0, y: 0, width: 16, height: 16 }, samples: 46875,
    });
    for (const board of [1, 2] as const) {
      const file = `audification64-board${board}.txt`;
      const lines = captured(file, 'NMLA ');
      expect(lines.length, file).toBeGreaterThan(0);
      expect(new Set(lines), file).toEqual(new Set([expected]));
      expect(new Set(captured(file, 'UID=').map((l) => l.slice(4, 36))), file).toEqual(new Set([BOARD_UID[board]]));
    }
  });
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

// The board run request of hardware/board-run-request.md. The reference frame is the one Zcode
// derived from the contract on his own (team chat 145); the same bytes from this encoder show that
// the contract reads one way only.
describe('board run request', () => {
  const HPP = suiteRequest({ rule: 'hpp_gas', seed: 0x2545f491, phase: 0, steps: 1001 });

  it('uses CRC-16/CCITT-FALSE (check value 0x29b1 for "123456789")', () => {
    expect(crc16CcittFalse(new TextEncoder().encode('123456789'))).toBe(0x29b1);
  });

  it('encodes the reference request byte for byte', () => {
    expect(Buffer.from(encodeBoardRunRequest(HPP)).toString('hex')).toBe(
      '4e4d4c52' + '01' + '80c4a2e961d5b3f7' + '80c4a2e961d5b3f7' + '91f44525' + '00' + 'e9030000' + '21c6',
    );
  });

  it('answers with the hashes of the matching suite line, and the torus and run parameters', () => {
    expect(expectedRequestLine(HPP, 64, 64)).toBe(
      'NML2 64 64 f7b3d561e9a2c480 2545f491 0 000003e9 a48321899ebd7789 5d954bb1984d6eaa a48321899ebd7789',
    );
    const suiteLine = expectedSuiteLines([BOARD_SUITE[6]], 64, 64)[0];
    expect(expectedRequestLine(suiteRequest(BOARD_SUITE[6]), 64, 64).split(' ').slice(-3)).toEqual(suiteLine.split(' ').slice(-3));
  });

  it('encodes every run of the board suite as 32 bytes with a matching check', () => {
    for (const run of BOARD_SUITE) {
      const frame = encodeBoardRunRequest(suiteRequest(run));
      expect(frame.length).toBe(32);
      expect(frame[30] | (frame[31] << 8)).toBe(crc16CcittFalse(frame.subarray(0, 30)));
    }
  });

  it('refuses what the board refuses, and a rule with no inverse', () => {
    expect(() => encodeBoardRunRequest({ ...HPP, seed: 0 })).toThrow(/seed/);
    expect(() => encodeBoardRunRequest({ ...HPP, steps: 0 })).toThrow(/step count/);
    expect(() => encodeBoardRunRequest({ ...HPP, steps: 2 ** 32 })).toThrow(/step count/);
    expect(() => encodeBoardRunRequest({ ...HPP, phase: 2 as 0 })).toThrow(/phase/);
    expect(() => encodeBoardRunRequest({ ...HPP, table: [0, ...HPP.table.slice(1, 15), 0] })).toThrow(/bijection/);
  });

  it('takes a rule by its table, so a rule without a name can be sent', () => {
    const swapped = [...HPP.table];
    [swapped[3], swapped[5]] = [swapped[5], swapped[3]];
    expect(encodeBoardRunRequest({ ...HPP, table: swapped }).length).toBe(32);
  });
});
