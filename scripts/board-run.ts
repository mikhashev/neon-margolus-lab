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
 *   node scripts/board-run.ts suite-expect [--rule hpp_gas] [--width 32 --height 32]
 *   node scripts/board-run.ts suite-params [--rule hpp_gas]   # parameters for Yosys `chparam`
 *   node scripts/board-run.ts suite-check <captured.txt> [--rule hpp_gas] [--width 32 --height 32]
 *
 * A board run request (hardware/board-run-request.md) carries a run's rule table, inverse, seed,
 * start phase and step count to a board over its UART; the board answers with one `NML2` line:
 *
 *   node scripts/board-run.ts request-bytes [--rule hpp_gas] [--width --height]   # one hex frame per run
 *   node scripts/board-run.ts request-expect [--rule hpp_gas] [--width --height]  # the NML2 lines
 *   node scripts/board-run.ts request-check <captured.txt> [--rule hpp_gas] [--width --height]
 *
 * With --rule only that rule's runs are taken, numbered from 0. At 32x32 on margolus_torus.v a
 * table that changes between runs does not fit the GW2AR-18 (148% of its LUT4, nextpnr 2026-12-10),
 * so that board gets one bitstream per rule, in which the table is a constant. The scan engine
 * (hardware/rtl/nml_board_scan.v, margolus_scan.v) reads its rule when a step starts, so the whole
 * suite runs from one bitstream; its lines are checked with --width 64 --height 64.
 */
import fs from 'node:fs';
import { MargolusEngine } from '../src/core/engine.ts';
import { computeInverseRule, resolveRuleName } from '../src/core/rules.ts';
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

/**
 * One suite run: its three hashes, and the lattices at the start, one step short of the forward
 * point, at it, and one step past it. Lattices are compared rather than hashes because a hash also
 * covers the phase, which changes on every step, so the hashes of neighbouring steps always differ.
 */
export function suiteRunStates(
  run: SuiteRun,
  width: number,
  height: number,
): RunStates {
  return runStates({ table: tableOf(run.rule), seed: run.seed, phase: run.phase, steps: run.steps }, width, height);
}

interface RunStates {
  start: string;
  forward: string;
  back: string;
  startCells: Uint8Array;
  cellsMinus1: Uint8Array;
  forwardCells: Uint8Array;
  cellsPlus1: Uint8Array;
}

function runStates(run: BoardRunRequest, width: number, height: number): RunStates {
  const engine = new MargolusEngine({ width, height, rule: [...run.table] });
  engine.loadState(boardStartCells(width, height, run.seed), run.phase, 0);
  const start = hashOf(engine);
  const startCells = engine.cells.slice();
  for (let k = 0; k < run.steps - 1; k += 1) engine.stepForward();
  const cellsMinus1 = engine.cells.slice();
  engine.stepForward();
  const forward = hashOf(engine);
  const forwardCells = engine.cells.slice();
  engine.stepForward();
  const cellsPlus1 = engine.cells.slice();
  engine.stepBackward();
  for (let k = 0; k < run.steps; k += 1) engine.stepBackward();
  const back = hashOf(engine);
  return { start, forward, back, startCells, cellsMinus1, forwardCells, cellsPlus1 };
}

function sameCells(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * The lines the suite must print. A run is refused unless its forward lattice differs from the
 * start lattice and from the lattices one step short and one step past it, and its back hash equals
 * its start hash. Then the forward hash is not also the answer of an engine whose lattice stood
 * still or moved one step too few or too many (a pattern from the MD5 preimage verifier, team chat
 * #100). It shows no more than that: a lattice with period p repeats every p steps, and the
 * rotation_cw runs have period 4, so they tell the step count only modulo 4.
 */
export function expectedSuiteLines(
  runs: readonly SuiteRun[] = BOARD_SUITE,
  width = BOARD_SUITE_SIZE.width,
  height = BOARD_SUITE_SIZE.height,
): string[] {
  return runs.map((run, i) => {
    const h = checkedStates(suiteRequest(run), width, height, `Run ${i} (${run.rule})`);
    return `NML1 ${i.toString(16).padStart(2, '0')} ${h.start} ${h.forward} ${h.back}`;
  });
}

/** The hashes of a run, refused unless they can show the step count (see expectedSuiteLines). */
function checkedStates(run: BoardRunRequest, width: number, height: number, label: string): RunStates {
  const h = runStates(run, width, height);
  if (sameCells(h.forwardCells, h.startCells)) {
    throw new Error(
      `${label}: the lattice after ${run.steps} steps equals the start lattice, so the run cannot show that the engine stepped.`,
    );
  }
  if (sameCells(h.forwardCells, h.cellsMinus1) || sameCells(h.forwardCells, h.cellsPlus1)) {
    throw new Error(
      `${label}: the lattice after ${run.steps} steps equals the lattice one step short of it or one step past it.`,
    );
  }
  if (h.back !== h.start) {
    throw new Error(`${label}: ${run.steps} steps back do not return to the start.`);
  }
  return h;
}

/**
 * The run parameters of a board run request (docs/GLOSSARY.md, hardware/board-run-request.md). The
 * rule is a table, not a name, so a rule without a name can be sent too.
 */
export interface BoardRunRequest {
  table: readonly number[];
  seed: number;
  phase: 0 | 1;
  steps: number;
}

export function suiteRequest(run: SuiteRun): BoardRunRequest {
  return { table: tableOf(run.rule), seed: run.seed, phase: run.phase, steps: run.steps };
}

/** CRC-16/CCITT-FALSE: polynomial 0x1021, initial 0xFFFF, no reflection, no final XOR. */
export function crc16CcittFalse(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let k = 0; k < 8; k += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** A rule table as 8 bytes: byte j holds table[2j] in its low nibble and table[2j + 1] in its high one. */
function tableBytes(table: readonly number[]): number[] {
  return Array.from({ length: 8 }, (_, j) => (table[2 * j] & 15) | ((table[2 * j + 1] & 15) << 4));
}

/** A rule table as the 16 hex digits of its 64-bit value, table[15] first, as Verilog writes it. */
export function tableHex(table: readonly number[]): string {
  return [...table].reverse().map((v) => v.toString(16)).join('');
}

/**
 * The 32 bytes of a board run request: `NMLR`, version 1, rule, inverse rule, seed, start phase,
 * steps (multi-byte fields little-endian) and the CRC-16/CCITT-FALSE of bytes 0-29, low byte first.
 * Refuses what the board would refuse, and a rule that is not a bijection, which has no inverse.
 */
export function encodeBoardRunRequest(run: BoardRunRequest): Uint8Array {
  const inverse = computeInverseRule(run.table);
  if (!inverse) throw new Error('The rule is not a bijection of the 16 block codes, so it has no inverse.');
  if (run.phase !== 0 && run.phase !== 1) throw new Error(`The start phase must be 0 or 1, not ${run.phase}.`);
  if (!Number.isInteger(run.seed) || run.seed <= 0 || run.seed > 0xffffffff) {
    throw new Error(`The seed must be an integer from 1 to 0xffffffff, not ${run.seed}.`);
  }
  if (!Number.isInteger(run.steps) || run.steps < 1 || run.steps > 0xffffffff) {
    throw new Error(`The step count must be an integer from 1 to 0xffffffff, not ${run.steps}.`);
  }
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  const frame = new Uint8Array(32);
  frame.set([0x4e, 0x4d, 0x4c, 0x52, 1, ...tableBytes(run.table), ...tableBytes([...inverse]), ...u32(run.seed), run.phase, ...u32(run.steps)]);
  const crc = crc16CcittFalse(frame.subarray(0, 30));
  frame[30] = crc & 0xff;
  frame[31] = crc >>> 8;
  return frame;
}

/** The line a board answers a request with on a W x H torus, after the checks of expectedSuiteLines. */
export function expectedRequestLine(run: BoardRunRequest, width: number, height: number): string {
  const h = checkedStates(run, width, height, `Request (seed ${run.seed}, ${run.steps} steps)`);
  const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
  return `NML2 ${width} ${height} ${tableHex(run.table)} ${hex8(run.seed)} ${run.phase} ${hex8(run.steps)} ${h.start} ${h.forward} ${h.back}`;
}

/** Verilog literals for nml_board_suite's parameters; run 0 is the least significant field. */
export function suiteParams(runs: readonly SuiteRun[] = BOARD_SUITE): Record<string, string> {
  const k = runs.length;
  const nibbles = tableHex;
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

/**
 * The result lines of a capture. A line is taken from the first place the prefix appears in it,
 * because the UID reader's last output and the first result line can share a line in a capture.
 * The board ends every line with CR LF, so text after the last line break is a line the capture
 * cut off, and it is not read.
 */
export function resultLines(text: string, prefix: string): string[] {
  return text
    .slice(0, text.lastIndexOf('\n') + 1)
    .split(/\r?\n/)
    .map((l) => l.slice(Math.max(0, l.indexOf(prefix))))
    .filter((l) => l.startsWith(prefix));
}

function checkLines(file: string, expected: readonly string[], prefix: string): number {
  const lines = resultLines(fs.readFileSync(file, 'latin1'), prefix);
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

/** BOARD_SUITE, or only the runs of the rule named by --rule, and the torus of --width, --height. */
function suiteArgs(argv: string[]): { runs: SuiteRun[]; width: number; height: number } {
  const value = (key: string): string | undefined => {
    const i = argv.indexOf(key);
    return i < 0 ? undefined : argv[i + 1];
  };
  const width = Number(value('--width') ?? BOARD_SUITE_SIZE.width);
  const height = Number(value('--height') ?? BOARD_SUITE_SIZE.height);
  const rule = value('--rule');
  const runs = rule === undefined ? [...BOARD_SUITE] : BOARD_SUITE.filter((r) => r.rule === rule);
  if (runs.length === 0) throw new Error(`No suite runs for rule "${rule}".`);
  return { runs, width, height };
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
    const a = suiteArgs(rest);
    for (const line of expectedSuiteLines(a.runs, a.width, a.height)) console.log(line);
    return 0;
  }
  if (command === 'suite-params') {
    console.log(
      Object.entries(suiteParams(suiteArgs(rest).runs))
        .map(([k, v]) => `-set ${k} ${v}`)
        .join(' '),
    );
    return 0;
  }
  if (command === 'request-bytes') {
    const a = suiteArgs(rest);
    for (const run of a.runs) console.log(Buffer.from(encodeBoardRunRequest(suiteRequest(run))).toString('hex'));
    return 0;
  }
  if (command === 'request-expect') {
    const a = suiteArgs(rest);
    for (const run of a.runs) console.log(expectedRequestLine(suiteRequest(run), a.width, a.height));
    return 0;
  }
  if (command === 'request-check') {
    const [file, ...more] = rest;
    if (!file) throw new Error('request-check needs the captured output file.');
    const a = suiteArgs(more);
    return checkLines(file, a.runs.map((run) => expectedRequestLine(suiteRequest(run), a.width, a.height)), 'NML2 ');
  }
  if (command === 'suite-check') {
    const [file, ...more] = rest;
    if (!file) throw new Error('suite-check needs the captured output file.');
    const a = suiteArgs(more);
    return checkLines(file, expectedSuiteLines(a.runs, a.width, a.height), 'NML1 ');
  }
  if (command === 'check') {
    const [file, ...more] = rest;
    if (!file) throw new Error('check needs the captured output file.');
    const expected = expectedBoardLine(parseOptions(more));
    const lines = resultLines(fs.readFileSync(file, 'latin1'), 'NML0 ');
    const matching = lines.filter((l) => l === expected).length;
    console.log(`expected: ${expected}`);
    console.log(`board lines: ${lines.length}, matching: ${matching}`);
    for (const l of new Set(lines)) if (l !== expected) console.log(`different: ${l}`);
    const ok = lines.length > 0 && matching === lines.length;
    console.log(ok ? 'BOARD RUN PASS' : 'BOARD RUN FAIL');
    return ok ? 0 : 1;
  }
  console.error(
    'usage: node scripts/board-run.ts expect|check <file> [--width --height --steps --seed --rule]\n' +
      '       node scripts/board-run.ts suite-expect|suite-params|suite-check <file> [--rule <name>] [--width --height]\n' +
      '       node scripts/board-run.ts request-bytes|request-expect|request-check <file> [--rule <name>] [--width --height]',
  );
  return 2;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('board-run.ts')) {
  process.exitCode = main(process.argv.slice(2));
}
