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
