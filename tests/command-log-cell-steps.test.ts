import { describe, expect, it } from 'vitest';
import { estimateCommandLogCellSteps, trackCommandLogDimensions } from '../src/core/commandReplay.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import { exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import {
  type ExperimentSubmissionV1,
  MAX_CI_CELL_STEPS,
  buildSubmissionFromEngine,
  estimateSubmissionCellSteps,
  verifySubmission,
} from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';

const REV_STEPS = 2;

/** What one record costs to verify on its own: the reversibility check, forward and back. */
const ownCellSteps = (size: number): number => size * size * 2 * REV_STEPS;

/** A valid record of a field with one live cell. */
function record(size: number, title = `Cost fixture ${size}`): ExperimentSubmissionV1 {
  const engine = new MargolusEngine({ width: size, height: size, rule: [...BASE_RULE] });
  const params: SnapshotParams = { seed: `cost-${size}`, density: 0, preset: 'single', edited: false };
  applyPreset(engine, 'single', params.seed, 0);
  return buildSubmissionFromEngine(engine, params, {
    title,
    author: 'test-agent',
    authorType: 'agent',
    hypothesis: 'Fixture of the cost estimate of a command log; never submitted.',
    labVersion: '2.4.0',
    submittedAt: '2026-12-08T00:00:00.000Z',
    reversibilityCheckSteps: REV_STEPS,
  }).submission;
}

/**
 * The record with a benchmark run attached, as a verifier receives it. The builder replays a log
 * before it accepts one; the estimate and the budget refusal both come before any replay.
 */
function withCommandLog(base: ExperimentSubmissionV1, size: number, commandLog: unknown[]): ExperimentSubmissionV1 {
  return {
    ...base,
    benchmarkRun: {
      taskId: 'cost-estimate',
      taskPrompt: 'Cost estimate fixture.',
      seed: 'cost-estimate',
      initialState: {
        mode: 'preset',
        width: size,
        height: size,
        preset: 'single',
        seed: 'cost-estimate',
        density: 0,
        rule: [...BASE_RULE],
        steps: 0,
      },
      commandLog,
    },
  } as ExperimentSubmissionV1;
}

const importOf = (document: unknown): Record<string, unknown> => ({ op: 'importJson', json: document });
const step = (count: number): Record<string, unknown> => ({ op: 'step', count });

/** Options of a command log that imports no record. */
const NO_RECORDS = { estimateImportedSubmission: (): number => 0 };

function snapshot(size: number): Record<string, unknown> {
  const engine = new MargolusEngine({ width: size, height: size, rule: [...BASE_RULE] });
  const params: SnapshotParams = { seed: `snap-${size}`, density: 0, preset: 'single', edited: false };
  applyPreset(engine, 'single', params.seed, 0);
  return exportSnapshot(engine, params) as unknown as Record<string, unknown>;
}

describe('Cost estimate of a command log', () => {
  it('costs an imported record with its verification and the steps taken on its lattice', () => {
    const inner = record(512);
    // The record was read at the size of the session (64 * 64 * 10000 = 40,960,000) and its
    // verification cost nothing, so this log passed the 50,000,000 limit of its class.
    const outer = withCommandLog(record(64), 64, [
      { command: importOf(JSON.stringify(inner)), ok: true },
      { command: step(10000), ok: true },
    ]);
    expect(estimateSubmissionCellSteps(inner)).toBe(ownCellSteps(512));
    const expected = ownCellSteps(64) + ownCellSteps(512) + 512 * 512 * 10000;
    expect(expected).toBeGreaterThan(MAX_CI_CELL_STEPS);
    expect(estimateSubmissionCellSteps(outer)).toBe(expected);

    const refused = verifySubmission(outer);
    expect(refused.valid).toBe(false);
    expect(refused.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(refused.computeClass).toBe('submission');
    expect(refused.estimatedCellSteps).toBe(expected);
  });

  it('costs the verification of a record at every command that imports it', () => {
    const inner = JSON.parse(JSON.stringify(record(256))) as ExperimentSubmissionV1;
    const twice = withCommandLog(record(64), 64, [
      { command: importOf(JSON.stringify(inner)), ok: true },
      { command: importOf(inner), ok: true },
      { command: step(1), ok: true },
    ]);
    expect(estimateSubmissionCellSteps(twice)).toBe(ownCellSteps(64) + 2 * ownCellSteps(256) + 256 * 256);
  });

  it('costs nothing for a record its own verification refuses, and leaves the lattice as it was', () => {
    // Over the limit of the class an imported record is verified in: refused before any work.
    const overLimit = record(64);
    const heavy = {
      ...overLimit,
      reproduction: {
        ...(overLimit.reproduction as unknown as Record<string, unknown>),
        width: 512,
        height: 512,
        steps: 5000,
      },
    } as ExperimentSubmissionV1;
    expect(estimateSubmissionCellSteps(heavy)).toBeGreaterThan(MAX_CI_CELL_STEPS);
    expect(() => parseAndValidateImport(JSON.stringify(heavy))).toThrow(/exceeds compute budget/);

    // A shape the verifier refuses: refused before any work as well.
    const badShape = { ...record(512), id: 'Not A Valid Id' } as ExperimentSubmissionV1;
    expect(() => parseAndValidateImport(JSON.stringify(badShape))).toThrow(/must match/);

    for (const refusedRecord of [heavy, badShape]) {
      const outer = withCommandLog(record(64), 64, [
        { command: importOf(JSON.stringify(refusedRecord)), ok: false, code: 'E_INVALID_SUBMISSION' },
        { command: step(10000), ok: true },
      ]);
      expect(estimateSubmissionCellSteps(outer)).toBe(ownCellSteps(64) + 64 * 64 * 10000);
    }
  });

  it('reads the lattice of an imported record under its reproduction', () => {
    const fromPreset = record(128);
    const fromSparse = {
      ...record(64),
      reproduction: {
        mode: 'sparse',
        width: 256,
        height: 256,
        nextPhase: 0,
        stepCount: 0,
        rule: [...BASE_RULE],
        liveCoords: [[5, 7]],
        params: { seed: 'sparse', density: 0, preset: 'empty', edited: true },
      },
    } as unknown as ExperimentSubmissionV1;
    const asSnapshot = {
      ...fromPreset,
      reproduction: { mode: 'snapshot', snapshot: snapshot(512) },
    } as unknown as ExperimentSubmissionV1;

    for (const [imported, size] of [[fromPreset, 128], [fromSparse, 256], [asSnapshot, 512]] as const) {
      const outer = withCommandLog(record(64), 64, [
        { command: importOf(JSON.stringify(imported)), ok: true },
        { command: step(1), ok: true },
      ]);
      expect(estimateSubmissionCellSteps(outer)).toBe(ownCellSteps(64) + size * size * (1 + 2 * REV_STEPS));
    }
  });

  it('grows to an imported snapshot and is never taken as a shrink by one', () => {
    const small = snapshot(16);
    const large = snapshot(64);
    const imports = (document: unknown): unknown[] => [{ command: importOf(document) }, { command: step(10) }];
    // An import may fail at replay; the commands after it then run on the lattice that was there.
    expect(estimateCommandLogCellSteps(64, 64, imports(small), NO_RECORDS)).toBe(64 * 64 * 10);
    expect(estimateCommandLogCellSteps(16, 16, imports(large), NO_RECORDS)).toBe(64 * 64 * 10);
    expect(trackCommandLogDimensions(64, 64, imports(small))).toEqual({ width: 64, height: 64 });
    expect(trackCommandLogDimensions(16, 16, imports(large))).toEqual({ width: 64, height: 64 });

    // The size is the document's own; a `config` key is not one the replay reads.
    const decoy = { ...small, config: { width: 8, height: 8 } };
    expect(estimateCommandLogCellSteps(4, 4, imports(decoy), NO_RECORDS)).toBe(16 * 16 * 10);
  });

  it('keeps the lattice of a setField the replay refuses', () => {
    const log = (setField: Record<string, unknown>): unknown[] => [{ command: setField }, { command: step(10000) }];
    expect(estimateCommandLogCellSteps(512, 512, log({ op: 'setField', size: 64 }), NO_RECORDS)).toBe(64 * 64 * 10000);
    // A preset the replay refuses: the resize comes after every argument is checked.
    const refused = log({ op: 'setField', size: 64, preset: 'no-such-preset' });
    expect(estimateCommandLogCellSteps(512, 512, refused, NO_RECORDS)).toBe(512 * 512 * 10000);
    expect(estimateCommandLogCellSteps(512, 512, log({ op: 'setField', size: 64, seed: '' }), NO_RECORDS)).toBe(
      512 * 512 * 10000,
    );
    expect(trackCommandLogDimensions(512, 512, refused)).toEqual({ width: 512, height: 512 });

    // Without a size the replay squares the lattice to its width.
    const square: unknown[] = [{ command: { op: 'setField' } }, { command: step(1) }];
    expect(estimateCommandLogCellSteps(64, 2, square, NO_RECORDS)).toBe(64 * 64);
  });
});
