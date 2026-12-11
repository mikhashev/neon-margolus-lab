import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPRNG } from '../src/core/prng.ts';
import { referenceApplyPartition } from '../src/core/referenceEngine.ts';
import { CANONICAL_RULES, resolveRuleName } from '../src/core/rules.ts';
import type { Phase } from '../src/core/types.ts';
import { audificationCounts, audificationSample, expectedAudificationLine } from '../scripts/audification.ts';
import {
  BOARD_SUITE,
  type BoardRunRequest,
  crc16CcittFalse,
  encodeBoardRunRequest,
  expectedBoardLine,
  expectedRequestLine,
  expectedSuiteLines,
  suiteParams,
  suiteRequest,
} from '../scripts/board-run.ts';
import type { SuiteRun } from '../scripts/board-run.ts';

// ADR-004 D4: the RTL engine in hardware/ must match src/core/referenceEngine.ts cell for cell,
// forward and back, on both phases and across the torus wrap, before it runs on a board. Vectors
// are generated here from referenceEngine at test time, never committed. Icarus Verilog and
// Verilator run the same testbench; a missing simulator skips, unless NEON_REQUIRE_RTL=1 (CI).
const ROOT = process.cwd();
const RTL = path.join(ROOT, 'hardware', 'rtl', 'margolus_torus.v');
const TB = path.join(ROOT, 'hardware', 'sim', 'tb_margolus.v');
const TOP = path.join(ROOT, 'hardware', 'rtl', 'nml_board_run.v');
const TB_TOP = path.join(ROOT, 'hardware', 'sim', 'tb_board_run.v');
const SUITE = path.join(ROOT, 'hardware', 'rtl', 'nml_board_suite.v');
const TB_SUITE = path.join(ROOT, 'hardware', 'sim', 'tb_board_suite.v');
const SCAN = path.join(ROOT, 'hardware', 'rtl', 'margolus_scan.v');
const TB_SCAN = path.join(ROOT, 'hardware', 'sim', 'tb_margolus_scan.v');
const SCAN_TOP = path.join(ROOT, 'hardware', 'rtl', 'nml_board_scan.v');
const TB_SCAN_TOP = path.join(ROOT, 'hardware', 'sim', 'tb_board_scan.v');
const LOOPBACK = ['uart_rx.v', 'uart_tx.v', 'nml_board_loopback.v'].map((f) => path.join(ROOT, 'hardware', 'rtl', f));
const TB_LOOPBACK = path.join(ROOT, 'hardware', 'sim', 'tb_board_loopback.v');
const REQUEST = ['margolus_scan.v', 'uart_rx.v', 'uart_tx.v', 'nml_board_request.v'].map((f) =>
  path.join(ROOT, 'hardware', 'rtl', f),
);
const TB_REQUEST = path.join(ROOT, 'hardware', 'sim', 'tb_board_request.v');
const AUDIFICATION = ['margolus_scan.v', 'uart_tx.v', 'nml_board_audification.v'].map((f) =>
  path.join(ROOT, 'hardware', 'rtl', f),
);
const TB_AUDIFICATION = path.join(ROOT, 'hardware', 'sim', 'tb_board_audification.v');
const REQUIRE = process.env.NEON_REQUIRE_RTL === '1';

/** PATH with the optional OSS CAD Suite bin directory (NEON_OSS_CAD_SUITE) in front. */
function simEnv(): NodeJS.ProcessEnv {
  const suite = process.env.NEON_OSS_CAD_SUITE;
  if (!suite) return process.env;
  const extra = [path.join(suite, 'bin'), path.join(suite, 'lib')].join(path.delimiter);
  return { ...process.env, PATH: `${extra}${path.delimiter}${process.env.PATH ?? ''}` };
}

function hasTool(cmd: string, args: string[]): boolean {
  const res = spawnSync(cmd, args, { env: simEnv(), encoding: 'utf8' });
  return res.status === 0;
}

// A simulation that never finishes must fail its test, not hang it: spawnSync blocks the test's own
// timeout, so each run carries a limit just under that timeout (Zcode, team chat 126).
const ENGINE_RUN_MS = 240_000;
const BOARD_RUN_MS = 540_000;

/** Runs a compiled simulation in dir and returns its output, with a note if it was stopped. */
function simulate(cmd: string, args: string[], dir: string, limitMs: number): string {
  const run = spawnSync(cmd, args, { cwd: dir, env: simEnv(), encoding: 'utf8', timeout: limitMs, killSignal: 'SIGKILL' });
  const stopped = run.error ? `\nsimulation stopped after ${limitMs} ms: ${run.error.message}` : '';
  return `${run.stdout ?? ''}${run.stderr ?? ''}${stopped}`;
}

const hasIverilog = hasTool('iverilog', ['-V']);
// Verilator needs a C++ compiler and make to build its model; --binary fails without them.
const hasVerilator =
  hasTool('verilator', ['--version']) && hasTool('g++', ['--version']) && hasTool('make', ['--version']);

/** Hex of W*H bits, cell (x, y) = bit y*W + x, most significant nibble first. */
function stateHex(cells: Uint8Array): string {
  const nibbles = Math.ceil(cells.length / 4);
  let out = '';
  for (let j = nibbles - 1; j >= 0; j -= 1) {
    let v = 0;
    for (let b = 3; b >= 0; b -= 1) v = (v << 1) | (cells[4 * j + b] ?? 0);
    out += v.toString(16);
  }
  return out;
}

function tableHex(table: readonly number[]): string {
  let out = '';
  for (let i = 15; i >= 0; i -= 1) out += table[i].toString(16);
  return out;
}

interface Case {
  rule: string;
  width: number;
  height: number;
  steps: number;
  phase0: Phase;
  density: number;
}

/** Writes rules.hex and states.hex for one case into `dir` and returns the testbench parameters. */
function writeVectors(c: Case, dir: string): Record<string, number> {
  const table = [...resolveRuleName(c.rule)!.table];
  const inverse = new Array<number>(16);
  table.forEach((out, code) => {
    inverse[out] = code;
  });
  const rand = createPRNG(`rtl-${c.rule}-${c.width}x${c.height}`);
  let cells = new Uint8Array(c.width * c.height);
  for (let i = 0; i < cells.length; i += 1) cells[i] = rand() < c.density ? 1 : 0;
  const start = cells.slice();
  const states = [stateHex(cells)];
  let phase = c.phase0;
  for (let k = 0; k < c.steps; k += 1) {
    const next = new Uint8Array(cells.length);
    referenceApplyPartition(cells, next, c.width, c.height, phase, table);
    cells = next;
    phase = (phase ^ 1) as Phase;
    states.push(stateHex(cells));
  }
  // The reference run itself must return under the inverse table (the testbench checks the RTL does).
  for (let k = 0; k < c.steps; k += 1) {
    phase = (phase ^ 1) as Phase;
    const prev = new Uint8Array(cells.length);
    referenceApplyPartition(cells, prev, c.width, c.height, phase, inverse);
    cells = prev;
  }
  expect(Array.from(cells)).toEqual(Array.from(start));
  fs.writeFileSync(path.join(dir, 'rules.hex'), `${tableHex(table)}\n${tableHex(inverse)}\n`);
  fs.writeFileSync(path.join(dir, 'states.hex'), `${states.join('\n')}\n`);
  return { W: c.width, H: c.height, N: c.steps, P0: c.phase0 };
}

/** An engine and the testbench that checks it against the vectors of writeVectors. */
interface EngineBench {
  rtl: string | readonly string[];
  tb: string;
  top: string;
}

const TORUS_BENCH: EngineBench = { rtl: RTL, tb: TB, top: 'tb_margolus' };
const SCAN_BENCH: EngineBench = { rtl: SCAN, tb: TB_SCAN, top: 'tb_margolus_scan' };

function runIverilog(dir: string, params: Record<string, number>, bench: EngineBench = TORUS_BENCH): string {
  const p = Object.entries(params).flatMap(([k, v]) => ['-P', `${bench.top}.${k}=${v}`]);
  const compile = spawnSync('iverilog', ['-g2005', '-o', 'tb.vvp', ...p, ...[bench.rtl].flat(), bench.tb], {
    cwd: dir,
    env: simEnv(),
    encoding: 'utf8',
  });
  if (compile.status !== 0) throw new Error(`iverilog failed:\n${compile.stdout}${compile.stderr}`);
  return simulate('vvp', ['-n', 'tb.vvp'], dir, ENGINE_RUN_MS);
}

function runVerilator(dir: string, params: Record<string, number>, bench: EngineBench = TORUS_BENCH): string {
  const g = Object.entries(params).map(([k, v]) => `-G${k}=${v}`);
  const build = spawnSync(
    'verilator',
    ['--binary', '-Wno-fatal', '--top-module', bench.top, '-Mdir', 'obj', ...g, ...[bench.rtl].flat(), bench.tb],
    { cwd: dir, env: simEnv(), encoding: 'utf8' },
  );
  if (build.status !== 0) throw new Error(`verilator failed:\n${build.stdout}${build.stderr}`);
  return simulate(path.join(dir, 'obj', `V${bench.top}`), [], dir, ENGINE_RUN_MS);
}

const CASES: Case[] = [
  { rule: 'hpp_gas', width: 64, height: 64, steps: 24, phase0: 0, density: 0.3 },
  ...CANONICAL_RULES.map((r) => ({ rule: r.id, width: 16, height: 8, steps: 12, phase0: 1 as Phase, density: 0.4 })),
];

describe('RTL Margolus engine against referenceEngine (ADR-004)', () => {
  it('has both simulators when CI requires them, or is allowed to skip', () => {
    if (REQUIRE) {
      expect(hasIverilog, 'NEON_REQUIRE_RTL=1 but Icarus Verilog was not found').toBe(true);
      expect(hasVerilator, 'NEON_REQUIRE_RTL=1 but Verilator (with g++ and make) was not found').toBe(true);
    }
  });

  for (const [name, available, run] of [
    ['Icarus Verilog', hasIverilog, runIverilog],
    ['Verilator', hasVerilator, runVerilator],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      for (const c of CASES) {
        it(`matches ${c.rule} on ${c.width}x${c.height} from phase ${c.phase0}, ${c.steps} steps forward and back`, () => {
          const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-'));
          try {
            const out = run(dir, writeVectors(c, dir));
            expect(out).toContain(`RTL PASS ${2 * c.steps}`);
            expect(out).not.toContain('RTL FAIL');
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }, 300_000);
      }
    });
  }
});

// The scan engine (hardware/rtl/margolus_scan.v) keeps the lattice in memory and steps it one row
// pair per clock. Its own edges: a single row pair (H = 2), a pair count that is not a power of two
// (H = 6), the narrowest torus (W = 2) and the 64x64 the boards will run.
const SCAN_CASES: Case[] = [
  { rule: 'hpp_gas', width: 64, height: 64, steps: 24, phase0: 0, density: 0.3 },
  ...CANONICAL_RULES.map((r) => ({ rule: r.id, width: 16, height: 8, steps: 12, phase0: 1 as Phase, density: 0.4 })),
  { rule: 'critters', width: 8, height: 6, steps: 9, phase0: 0, density: 0.5 },
  { rule: 'bbm', width: 4, height: 2, steps: 7, phase0: 1, density: 0.5 },
  { rule: 'single_rotation', width: 2, height: 4, steps: 7, phase0: 0, density: 0.5 },
];

describe('RTL scan engine against referenceEngine (ADR-004)', () => {
  for (const [name, available, run] of [
    ['Icarus Verilog', hasIverilog, runIverilog],
    ['Verilator', hasVerilator, runVerilator],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      for (const c of SCAN_CASES) {
        it(`matches ${c.rule} on ${c.width}x${c.height} from phase ${c.phase0}, ${c.steps} steps forward and back`, () => {
          const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-scan-'));
          try {
            const out = run(dir, writeVectors(c, dir), SCAN_BENCH);
            expect(out).toContain(`RTL PASS ${2 * c.steps}`);
            expect(out).not.toContain('RTL FAIL');
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }, 300_000);
      }
    });
  }
});

// The board run itself (hardware/rtl/nml_board_run.v): the line its UART prints must be the one
// scripts/board-run.ts computes with MargolusEngine. BAUD_DIV only speeds the simulation up.
interface TopCase {
  width: number;
  height: number;
  steps: number;
}

function runTop(sim: 'iverilog' | 'verilator', c: TopCase): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-top-'));
  try {
    const params = { W: c.width, H: c.height, N: c.steps, BAUD_DIV: 8 };
    if (sim === 'iverilog') {
      const p = Object.entries(params).flatMap(([k, v]) => ['-P', `tb_board_run.${k}=${v}`]);
      const compile = spawnSync('iverilog', ['-g2005', '-o', 'top.vvp', ...p, RTL, TOP, TB_TOP], { cwd: dir, env: simEnv(), encoding: 'utf8' });
      if (compile.status !== 0) throw new Error(`iverilog failed:
${compile.stdout}${compile.stderr}`);
      return simulate('vvp', ['-n', 'top.vvp'], dir, BOARD_RUN_MS);
    }
    const g = Object.entries(params).map(([k, v]) => `-G${k}=${v}`);
    const build = spawnSync(
      'verilator',
      ['--binary', '-Wno-fatal', '--top-module', 'tb_board_run', '-Mdir', 'obj', ...g, RTL, TOP, TB_TOP],
      { cwd: dir, env: simEnv(), encoding: 'utf8' },
    );
    if (build.status !== 0) throw new Error(`verilator failed:
${build.stdout}${build.stderr}`);
    return simulate(path.join(dir, 'obj', 'Vtb_board_run'), [], dir, BOARD_RUN_MS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const TOP_CASES: TopCase[] = [
  { width: 16, height: 8, steps: 20 },
  // An odd count ends forward on phase 1, so the phase byte of the hash is checked as 1 too (Zcode #101).
  { width: 16, height: 8, steps: 21 },
  { width: 32, height: 32, steps: 1000 }, // the board's own parameters
];

describe('RTL board run against MargolusEngine (ADR-004)', () => {
  for (const [name, available, sim] of [
    ['Icarus Verilog', hasIverilog, 'iverilog'],
    ['Verilator', hasVerilator, 'verilator'],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      for (const c of TOP_CASES) {
        it(`prints the expected hashes for hpp_gas on ${c.width}x${c.height}, ${c.steps} steps forward and back`, () => {
          const out = runTop(sim, c);
          const line = out.match(/NML0 [0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{16}/)?.[0];
          const expected = expectedBoardLine({ width: c.width, height: c.height, steps: c.steps, seed: 0x2545f491, rule: 'hpp_gas' });
          expect(line, out).toBe(expected);
          const [, start, , back] = expected.split(' ');
          expect(back).toBe(start);
        }, 600_000);
      }
    });
  }
});

// The suite (hardware/rtl/nml_board_suite.v): the board's own runs with short step counts, so every
// rule, both seeds and both start phases go through the same RTL in simulation.
const SIM_SUITE = BOARD_SUITE.map((r) => ({ ...r, steps: r.steps > 5000 ? 21 : 13 }));

/** A suite top level, the engine it instantiates, and its testbench. */
interface SuiteBench {
  engine: string;
  rtl: string;
  tb: string;
  top: string;
}

const TORUS_SUITE: SuiteBench = { engine: RTL, rtl: SUITE, tb: TB_SUITE, top: 'tb_board_suite' };
const SCAN_SUITE: SuiteBench = { engine: SCAN, rtl: SCAN_TOP, tb: TB_SCAN_TOP, top: 'tb_board_scan' };

function runSuite(
  sim: 'iverilog' | 'verilator',
  bench: SuiteBench = TORUS_SUITE,
  runs: readonly SuiteRun[] = SIM_SUITE,
  width = 16,
  height = 8,
): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-suite-'));
  const { engine, rtl, tb, top } = bench;
  try {
    const params: Record<string, string> = { W: String(width), H: String(height), BAUD_DIV: '8', ...suiteParams(runs) };
    if (sim === 'iverilog') {
      const p = Object.entries(params).flatMap(([k, v]) => ['-P', `${top}.${k}=${v}`]);
      const compile = spawnSync('iverilog', ['-g2005', '-o', 'suite.vvp', ...p, engine, rtl, tb], {
        cwd: dir,
        env: simEnv(),
        encoding: 'utf8',
      });
      if (compile.status !== 0) throw new Error(`iverilog failed:\n${compile.stdout}${compile.stderr}`);
      return simulate('vvp', ['-n', 'suite.vvp'], dir, BOARD_RUN_MS);
    }
    const g = Object.entries(params).map(([k, v]) => `-G${k}=${v}`);
    const build = spawnSync(
      'verilator',
      ['--binary', '-Wno-fatal', '--top-module', top, '-Mdir', 'obj', ...g, engine, rtl, tb],
      { cwd: dir, env: simEnv(), encoding: 'utf8' },
    );
    if (build.status !== 0) throw new Error(`verilator failed:\n${build.stdout}${build.stderr}`);
    return simulate(path.join(dir, 'obj', `V${top}`), [], dir, BOARD_RUN_MS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('RTL board suite against MargolusEngine (ADR-004)', () => {
  for (const [name, available, sim] of [
    ['Icarus Verilog', hasIverilog, 'iverilog'],
    ['Verilator', hasVerilator, 'verilator'],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      it('prints the expected line for every rule, seed and start phase', () => {
        const out = runSuite(sim);
        const lines = out.match(/NML1 [0-9a-f]{2} [0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{16}/g) ?? [];
        expect(lines, out).toEqual(expectedSuiteLines(SIM_SUITE, 16, 8));
      }, 600_000);
    });
  }
});

// The suite on the scan engine (hardware/rtl/nml_board_scan.v): all runs of every rule share one
// bitstream, since the scan engine reads its rule when a step starts. At 16x8 with short step
// counts, at the boards' 64x64 with the board's own 1001-step runs, and under Verilator the whole
// board suite, 100,001-step runs included, at 128x128, so the long runs have a check that does not
// depend on the boards (about 40 s; 256x256 would add about 130 s; Mike, team chat 128).
const BOARD_SHORT_RUNS = BOARD_SUITE.filter((r) => r.steps === 1001);

describe('RTL scan suite against MargolusEngine (ADR-004)', () => {
  for (const [name, available, sim] of [
    ['Icarus Verilog', hasIverilog, 'iverilog'],
    ['Verilator', hasVerilator, 'verilator'],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      it('prints the expected line for every rule, seed and start phase, from one bitstream', () => {
        const out = runSuite(sim, SCAN_SUITE);
        const lines = out.match(/NML1 [0-9a-f]{2} [0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{16}/g) ?? [];
        expect(lines, out).toEqual(expectedSuiteLines(SIM_SUITE, 16, 8));
      }, 600_000);

      it('prints the board lines of the 1001-step runs on 64x64', () => {
        const out = runSuite(sim, SCAN_SUITE, BOARD_SHORT_RUNS, 64, 64);
        const lines = out.match(/NML1 [0-9a-f]{2} [0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{16}/g) ?? [];
        expect(lines, out).toEqual(expectedSuiteLines(BOARD_SHORT_RUNS, 64, 64));
      }, 600_000);

      it.skipIf(sim !== 'verilator')('prints the board lines of the whole board suite on 128x128', () => {
        const out = runSuite(sim, SCAN_SUITE, BOARD_SUITE, 128, 128);
        const lines = out.match(/NML1 [0-9a-f]{2} [0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{16}/g) ?? [];
        expect(lines, out).toEqual(expectedSuiteLines(BOARD_SUITE, 128, 128));
      }, 600_000);
    });
  }
});

// Step 0 of hardware/board-run-request.md: the board sends back every byte it receives. The
// testbench sends at the board's bit time and 3% either side of it, back to back and with gaps,
// with a glitch and a byte whose stop bit is low (Zcode, team chat 145, item D).
const LOOPBACK_BENCH: EngineBench = { rtl: LOOPBACK, tb: TB_LOOPBACK, top: 'tb_board_loopback' };

describe('RTL UART loopback (board run request, step 0)', () => {
  for (const [name, available, run] of [
    ['Icarus Verilog', hasIverilog, runIverilog],
    ['Verilator', hasVerilator, runVerilator],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      for (const sendDiv of [31, 32, 33]) {
        it(`returns every good byte and nothing else, PC bit time ${sendDiv} against the board's 32`, () => {
          const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-loopback-'));
          try {
            const out = run(dir, { BAUD_DIV: 32, SEND_DIV: sendDiv }, LOOPBACK_BENCH);
            expect(out).toContain('RTL PASS 81');
            expect(out).not.toContain('RTL FAIL');
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }, 300_000);
      }
    });
  }
});

// The board run request (hardware/board-run-request.md, section 5): the testbench plays a script
// of bytes on the board's receive pin and prints every line the board sends; the lines must be
// exactly those below, in this order. The requests come from encodeBoardRunRequest; a broken one
// is a good one with a byte changed and, where the fault is not the check itself, the check redone.
const REQ_W = 16;
const REQ_H = 8;
const REQ_TIMEOUT = 400;

function fixCheck(frame: Uint8Array): Uint8Array {
  const crc = crc16CcittFalse(frame.subarray(0, 30));
  frame[30] = crc & 0xff;
  frame[31] = crc >>> 8;
  return frame;
}

function requestScript(): { words: number[]; expected: string[] } {
  const words: number[] = [];
  const expected: string[] = [];
  const send = (bytes: ArrayLike<number>) => {
    for (const b of Array.from(bytes)) words.push(b & 0xff);
  };
  const ascii = (text: string) => send([...text].map((c) => c.charCodeAt(0)));
  const answer = (...lines: string[]) => {
    expected.push(...lines);
    words.push((2 << 24) | expected.length);
  };
  const hello = `NMLH 1 ${REQ_W} ${REQ_H}`;
  const line = (run: BoardRunRequest) => expectedRequestLine(run, REQ_W, REQ_H);
  const frame = (run: BoardRunRequest) => encodeBoardRunRequest(run);
  const hpp = suiteRequest(SIM_SUITE[6]);

  answer(hello);
  for (const run of SIM_SUITE) {
    send(frame(suiteRequest(run)));
    answer(line(suiteRequest(run)));
  }
  // a rule without a name: hpp_gas with two collisions swapped
  const unnamed = { ...hpp, table: [...hpp.table] };
  [unnamed.table[5], unnamed.table[10]] = [unnamed.table[10], unnamed.table[5]];
  send(frame(unnamed));
  answer(line(unnamed));
  ascii('NML?');
  answer(hello);
  // bytes that are no request, and a prefix that repeats, before a good request
  send([0x00, 0x41, 0x4e, 0x4e, 0x4d, 0x4c, 0x4e]);
  send(frame(hpp));
  answer(line(hpp));

  const bad = (edit: (f: Uint8Array) => void, recheck: boolean) => {
    const f = frame(hpp);
    edit(f);
    send(recheck ? fixCheck(f) : f);
  };
  bad((f) => (f[10] ^= 0x01), false);
  answer('NMLE CHECK');
  bad((f) => (f[4] = 2), true);
  answer('NMLE VERSION');
  bad((f) => (f[25] = 2), true);
  answer('NMLE PHASE');
  bad((f) => f.fill(0, 21, 25), true);
  answer('NMLE SEED');
  bad((f) => f.fill(0, 26, 30), true);
  answer('NMLE STEPS');
  const rot = encodeBoardRunRequest(suiteRequest({ ...SIM_SUITE[2], rule: 'rotation_cw' }));
  bad((f) => {
    f.set(rot.subarray(5, 13), 5);
    f.set(rot.subarray(5, 13), 13);
  }, true);
  answer('NMLE INVERSE');
  // several faults: the first code of the contract's order is the one sent
  bad((f) => { f[4] = 2; f[25] = 2; f.fill(0, 21, 25); }, true);
  answer('NMLE VERSION');
  bad((f) => { f[4] = 2; f[10] ^= 1; }, false);
  answer('NMLE CHECK');
  // a request cut short
  send(frame(hpp).subarray(0, 10));
  words.push((1 << 24) | (REQ_TIMEOUT + 200));
  answer('NMLE SHORT');
  // a request that arrives during a run is refused, and the run goes on
  const long = { ...hpp, steps: 3001 };
  send(frame(long));
  send(frame(hpp));
  answer('NMLE BUSY', line(long));
  // a short run is done within the second request, but its line is still being sent: still BUSY
  send(frame(hpp));
  send(frame(suiteRequest(SIM_SUITE[0])));
  answer(line(hpp), 'NMLE BUSY');
  words.push(3 << 24);
  return { words, expected };
}

const REQUEST_BENCH: EngineBench = { rtl: REQUEST, tb: TB_REQUEST, top: 'tb_board_request' };

describe('RTL board run request against scripts/board-run.ts (ADR-004)', () => {
  for (const [name, available, run] of [
    ['Icarus Verilog', hasIverilog, runIverilog],
    ['Verilator', hasVerilator, runVerilator],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      it('answers every request, ping and fault with exactly the expected line, in order', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-request-'));
        try {
          const { words, expected } = requestScript();
          fs.writeFileSync(path.join(dir, 'script.hex'), words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n') + '\n');
          const out = run(dir, { W: REQ_W, H: REQ_H, BAUD_DIV: 8, RX_TIMEOUT: REQ_TIMEOUT, STEPS_MAX: words.length }, REQUEST_BENCH);
          const lines = out.split(/\r?\n/).filter((l) => l.startsWith('LINE ')).map((l) => l.slice(5));
          expect(lines, out).toEqual(expected);
          expect(out).toContain(`TB DONE ${expected.length}`);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }, 600_000);
    });
  }
});

// Audification on the board (ROADMAP Phase 10 item 4): the testbench decodes the I2S stream as the
// amplifier reads it and the UART line; the samples must be the counts of scripts/audification.ts,
// played in order, the same in both channels, and the line must carry their countsHash.
function runAudification(sim: 'iverilog' | 'verilator', params: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-rtl-audification-'));
  const top = 'tb_board_audification';
  try {
    if (sim === 'iverilog') {
      const p = Object.entries(params).flatMap(([k, v]) => ['-P', `${top}.${k}=${v}`]);
      const compile = spawnSync('iverilog', ['-g2005', '-o', 'a.vvp', ...p, ...AUDIFICATION, TB_AUDIFICATION], {
        cwd: dir,
        env: simEnv(),
        encoding: 'utf8',
      });
      if (compile.status !== 0) throw new Error(`iverilog failed:\n${compile.stdout}${compile.stderr}`);
      return simulate('vvp', ['-n', 'a.vvp'], dir, ENGINE_RUN_MS);
    }
    const g = Object.entries(params).map(([k, v]) => `-G${k}=${v}`);
    const build = spawnSync(
      'verilator',
      ['--binary', '-Wno-fatal', '--top-module', top, '-Mdir', 'obj', ...g, ...AUDIFICATION, TB_AUDIFICATION],
      { cwd: dir, env: simEnv(), encoding: 'utf8' },
    );
    if (build.status !== 0) throw new Error(`verilator failed:\n${build.stdout}${build.stderr}`);
    return simulate(path.join(dir, 'obj', `V${top}`), [], dir, ENGINE_RUN_MS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('RTL audification against scripts/audification.ts (ADR-004)', () => {
  const cases = [
    { rule: 'hpp_gas', width: 16, height: 8, seed: 0x2545f491, phase: 0 as const, region: { x: 13, y: 6, width: 4, height: 4 }, samples: 40 },
    { rule: 'critters', width: 16, height: 8, seed: 0x9e3779b9, phase: 1 as const, region: { x: 2, y: 1, width: 8, height: 4 }, samples: 33 },
    // a height that is not a power of two, so the region's rows must wrap by comparison, not overflow
    { rule: 'bbm', width: 16, height: 12, seed: 0x1234567, phase: 0 as const, region: { x: 14, y: 10, width: 4, height: 4 }, samples: 30 },
    // a 2x2 region across both edges, whose count reaches 4 and 0: the clamp to 32767 and the bottom
    // -32768; two laps, so the board must start again from the seed with a fresh hash and play
    // silence between them (Zcode, team chat 210 of 2026-12-10: three surviving mutants)
    { rule: 'hpp_gas', width: 16, height: 8, seed: 0x2545f491, phase: 0 as const, region: { x: 15, y: 7, width: 2, height: 2 }, samples: 24, laps: 2 },
  ];
  for (const [name, available, sim] of [
    ['Icarus Verilog', hasIverilog, 'iverilog'],
    ['Verilator', hasVerilator, 'verilator'],
  ] as const) {
    describe.skipIf(!available)(name, () => {
      for (const c of cases) {
        const laps = ('laps' in c ? c.laps : undefined) ?? 1;
        it(`plays the counts of ${c.rule} in a ${c.region.width}x${c.region.height} region over I2S and sends their hash${laps > 1 ? `, ${laps} laps` : ''}`, () => {
          const table = resolveRuleName(c.rule)!.table;
          const rule = [...table].reverse().map((v) => v.toString(16)).join('');
          const out = runAudification(sim, {
            W: String(c.width), H: String(c.height), RULE: `64'h${rule}`, SEED: `32'h${c.seed.toString(16)}`,
            PHASE: `1'b${c.phase}`, X: String(c.region.x), Y: String(c.region.y), RW: String(c.region.width),
            RH: String(c.region.height), SAMPLES: `32'd${c.samples}`, BCK_HALF: '2', BAUD_DIV: '8',
            LINES: String(laps),
          });
          const expected = audificationCounts(c).counts.map((n) =>
            (audificationSample(n, c.region.width * c.region.height) & 0xffff).toString(16).padStart(4, '0'),
          );
          if (c.region.width * c.region.height === 4) expect(expected).toEqual(expect.arrayContaining(['7fff', '8000']));
          const pcm = out.split(/\r?\n/).filter((l) => l.startsWith('PCM ')).map((l) => l.slice(4));
          let from = 0;
          for (let lap = 0; lap < laps; lap += 1) {
            const at = pcm.findIndex((_, i) => i >= from && expected.every((e, k) => pcm[i + k] === e));
            expect(at, `lap ${lap + 1}\n${out}`).toBeGreaterThanOrEqual(0);
            // after the last sample the board draws the start state again and plays silence meanwhile
            expect(pcm[at + expected.length], `lap ${lap + 1}`).toBe('0000');
            from = at + expected.length;
          }
          expect(out).not.toContain('MISMATCH');
          expect(out).not.toContain('PA_EN LOW');
          const lines = out.split(/\r?\n/).filter((l) => l.startsWith('LINE ')).map((l) => l.slice(5));
          expect(lines).toEqual(Array(laps).fill(expectedAudificationLine(c)));
          expect(out).toContain(`TB DONE ${laps}`);
        }, 300_000);
      }
    });
  }
});
