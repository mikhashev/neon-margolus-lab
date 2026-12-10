/**
 * The host side of one board run (ADR-004 D4, hardware/rtl/nml_board_run.v).
 *
 * The board draws its start state from xorshift32 seeded with `seed` (cell i = lowest bit of the
 * generator after i + 1 draws), steps `steps` times forward with the rule and as many back, and
 * prints `NML0 <start> <after forward> <after back>`, each the computeStateHash FNV-1a of the
 * state. This script recomputes the same line with MargolusEngine and checks captured output.
 *
 *   node scripts/board-run.ts expect [--width 32 --height 32 --steps 1000 --seed 0x2545f491 --rule hpp_gas]
 *   node scripts/board-run.ts check <captured.txt> [same options]
 *
 * The suite (hardware/rtl/nml_board_suite.v) makes several such runs, each with its own rule, seed,
 * start phase and step count, and prints `NML1 <run> <start> <after forward> <after back>`:
 *
 *   node scripts/board-run.ts suite-expect [--rule hpp_gas]
 *   node scripts/board-run.ts suite-params [--rule hpp_gas]   # parameters for Yosys `chparam`
 *   node scripts/board-run.ts suite-check <captured.txt> [--rule hpp_gas]
 *
 * With --rule only that rule's runs are taken, numbered from 0. At 32x32 a table that changes
 * between runs does not fit the GW2AR-18 (148% of its LUT4, nextpnr 2026-12-10), so the board gets
 * one bitstream per rule, in which the table is a constant.
 */
import fs from 'node:fs';
import { MargolusEngine } from '../src/core/engine.ts';
import { resolveRuleName } from '../src/core/rules.ts';
import { computeStateHash } from '../src/core/submission.ts';

export interface BoardRunOptions {
  width: number;
  height: number;
  steps: number;
  seed: number;
  rule: string;
}

export const DEFAULT_BOARD_RUN: BoardRunOptions = {
  width: 32,
  height: 32,
  steps: 1000,
  seed: 0x2545f491,
  rule: 'hpp_gas',
};

/** The start state the board draws: cell i is the lowest bit of xorshift32 after i + 1 draws. */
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

function hashOf(engine: MargolusEngine): string {
  return computeStateHash(engine.width, engine.height, engine.nextPhase, engine.rule, engine.cells).replace(
    'fnv1a64:',
    '',
  );
}

/** The line the board must print for these options. */
export function expectedBoardLine(opts: BoardRunOptions = DEFAULT_BOARD_RUN): string {
  const meta = resolveRuleName(opts.rule);
  if (!meta) throw new Error(`Unknown rule "${opts.rule}".`);
  const engine = new MargolusEngine({ width: opts.width, height: opts.height, rule: [...meta.table] });
  engine.loadState(boardStartCells(opts.width, opts.height, opts.seed), 0, 0);
  const start = hashOf(engine);
  for (let k = 0; k < opts.steps; k += 1) engine.stepForward();
  const forward = hashOf(engine);
  for (let k = 0; k < opts.steps; k += 1) engine.stepBackward();
  const back = hashOf(engine);
  return `NML0 ${start} ${forward} ${back}`;
}

/** One run of the suite. */
export interface SuiteRun {
  rule: string;
  seed: number;
  phase: 0 | 1;
  steps: number;
}

/**
 * The suite loaded on the boards: every canonical rule from two seeds, a short run from phase 0 and
 * a long one from phase 1. Both counts are odd, so the forward hash is taken on the other phase than
 * the start (phase byte 1 in the first run, 0 in the second). 1000 steps of rotation_cw return to
 * the start, which would hide an engine that never stepped; 1001 do not.
 */
export const BOARD_SUITE: readonly SuiteRun[] = ['bbm', 'rotation_cw', 'critters', 'hpp_gas', 'single_rotation'].flatMap(
  (rule): SuiteRun[] => [
    { rule, seed: 0x2545f491, phase: 0, steps: 1001 },
    { rule, seed: 0x9e3779b9, phase: 1, steps: 100_001 },
  ],
);

export const BOARD_SUITE_SIZE = { width: 32, height: 32 };

function tableOf(rule: string): number[] {
  const meta = resolveRuleName(rule);
  if (!meta) throw new Error(`Unknown rule "${rule}".`);
  return [...meta.table];
}

function inverseOf(table: readonly number[]): number[] {
  const inv = new Array<number>(16);
  table.forEach((out, code) => {
    inv[out] = code;
  });
  return inv;
}

/** Hashes of one suite run, plus the hashes one step short and one step past the forward point. */
export function suiteRunHashes(
  run: SuiteRun,
  width: number,
  height: number,
): { start: string; forward: string; back: string; forwardMinus1: string; forwardPlus1: string } {
  const engine = new MargolusEngine({ width, height, rule: tableOf(run.rule) });
  engine.loadState(boardStartCells(width, height, run.seed), run.phase, 0);
  const start = hashOf(engine);
  for (let k = 0; k < run.steps - 1; k += 1) engine.stepForward();
  const forwardMinus1 = hashOf(engine);
  engine.stepForward();
  const forward = hashOf(engine);
  engine.stepForward();
  const forwardPlus1 = hashOf(engine);
  engine.stepBackward();
  for (let k = 0; k < run.steps; k += 1) engine.stepBackward();
  const back = hashOf(engine);
  return { start, forward, back, forwardMinus1, forwardPlus1 };
}

/**
 * The lines the suite must print. Before a line is trusted it must tell its step count apart:
 * the forward hash differs from the hashes one step short and one step past it (a pattern taken
 * from the MD5 preimage verifier Mike pointed at, team chat #100).
 */
export function expectedSuiteLines(
  runs: readonly SuiteRun[] = BOARD_SUITE,
  width = BOARD_SUITE_SIZE.width,
  height = BOARD_SUITE_SIZE.height,
): string[] {
  return runs.map((run, i) => {
    const h = suiteRunHashes(run, width, height);
    if (h.forward === h.start) {
      throw new Error(`Run ${i} (${run.rule}): the forward hash equals the start, so the run cannot show that the engine stepped.`);
    }
    if (h.forward === h.forwardMinus1 || h.forward === h.forwardPlus1) {
      throw new Error(`Run ${i} (${run.rule}): the forward hash does not tell ${run.steps} steps from one more or one less.`);
    }
    return `NML1 ${i.toString(16).padStart(2, '0')} ${h.start} ${h.forward} ${h.back}`;
  });
}

/** Verilog literals for nml_board_suite's parameters; run 0 is the least significant field. */
export function suiteParams(runs: readonly SuiteRun[] = BOARD_SUITE): Record<string, string> {
  const k = runs.length;
  const nibbles = (table: readonly number[]) => [...table].reverse().map((v) => v.toString(16)).join('');
  const rev = [...runs].reverse();
  return {
    K: String(k),
    RULES: `${64 * k}'h${rev.map((r) => nibbles(tableOf(r.rule))).join('')}`,
    INV_RULES: `${64 * k}'h${rev.map((r) => nibbles(inverseOf(tableOf(r.rule)))).join('')}`,
    SEEDS: `${32 * k}'h${rev.map((r) => (r.seed >>> 0).toString(16).padStart(8, '0')).join('')}`,
    PHASES: `${k}'b${rev.map((r) => String(r.phase)).join('')}`,
    STEPS: `${32 * k}'h${rev.map((r) => (r.steps >>> 0).toString(16).padStart(8, '0')).join('')}`,
  };
}

function checkLines(file: string, expected: readonly string[], prefix: string): number {
  const lines = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.startsWith(prefix));
  const want = new Set(expected);
  const seen = new Set(lines.filter((l) => want.has(l)));
  const wrong = [...new Set(lines.filter((l) => !want.has(l)))];
  for (const e of expected) console.log(`${seen.has(e) ? 'seen   ' : 'MISSING'} ${e}`);
  for (const w of wrong) console.log(`WRONG   ${w}`);
  console.log(`board lines: ${lines.length}, expected lines seen: ${seen.size} of ${expected.length}, wrong: ${wrong.length}`);
  const ok = seen.size === expected.length && wrong.length === 0;
  console.log(ok ? 'BOARD RUN PASS' : 'BOARD RUN FAIL');
  return ok ? 0 : 1;
}

/** BOARD_SUITE, or only the runs of the rule named by --rule. */
function suiteRuns(argv: string[]): SuiteRun[] {
  const i = argv.indexOf('--rule');
  if (i < 0) return [...BOARD_SUITE];
  const rule = argv[i + 1];
  const runs = BOARD_SUITE.filter((r) => r.rule === rule);
  if (runs.length === 0) throw new Error(`No suite runs for rule "${rule}".`);
  return runs;
}

function parseOptions(argv: string[]): BoardRunOptions {
  const opts = { ...DEFAULT_BOARD_RUN };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`Missing value for ${key}.`);
    if (key === '--width') opts.width = Number(value);
    else if (key === '--height') opts.height = Number(value);
    else if (key === '--steps') opts.steps = Number(value);
    else if (key === '--seed') opts.seed = Number(value);
    else if (key === '--rule') opts.rule = value;
    else throw new Error(`Unknown option ${key}.`);
  }
  return opts;
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (command === 'expect') {
    console.log(expectedBoardLine(parseOptions(rest)));
    return 0;
  }
  if (command === 'suite-expect') {
    for (const line of expectedSuiteLines(suiteRuns(rest))) console.log(line);
    return 0;
  }
  if (command === 'suite-params') {
    console.log(
      Object.entries(suiteParams(suiteRuns(rest)))
        .map(([k, v]) => `-set ${k} ${v}`)
        .join(' '),
    );
    return 0;
  }
  if (command === 'suite-check') {
    const [file, ...more] = rest;
    if (!file) throw new Error('suite-check needs the captured output file.');
    return checkLines(file, expectedSuiteLines(suiteRuns(more)), 'NML1 ');
  }
  if (command === 'check') {
    const [file, ...more] = rest;
    if (!file) throw new Error('check needs the captured output file.');
    const expected = expectedBoardLine(parseOptions(more));
    const lines = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.startsWith('NML0 '));
    const matching = lines.filter((l) => l === expected).length;
    console.log(`expected: ${expected}`);
    console.log(`board lines: ${lines.length}, matching: ${matching}`);
    for (const l of new Set(lines)) if (l !== expected) console.log(`different: ${l}`);
    const ok = lines.length > 0 && matching === lines.length;
    console.log(ok ? 'BOARD RUN PASS' : 'BOARD RUN FAIL');
    return ok ? 0 : 1;
  }
  console.error('usage: node scripts/board-run.ts expect|check <file> [--width --height --steps --seed --rule]');
  return 2;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('board-run.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
