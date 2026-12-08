import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { estimateSubmissionCellSteps, verifySubmission } from '../src/core/submission.ts';

// A whole record placed where a lattice snapshot belongs is verified at its own size, which the cost
// estimate does not read: the estimate came out null (no budget) or as small as a fake size said.
const RECORD = path.join(
  process.cwd(),
  'public/experiments/community/2026-12-08-cluster-block-entropy-a-one-step-fall-th-3e230dfe.json',
);

function loadRecord(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(RECORD, 'utf8')) as Record<string, unknown>;
}

describe('a record nested as a snapshot (NESTED-RECORD-SNAPSHOT-ESCAPES-THE-COMPUTE-BUDGET)', () => {
  it('refuses a record whose work cannot be estimated, before any work', () => {
    const inner = loadRecord();
    const outer = { ...inner, reproduction: { mode: 'snapshot', snapshot: inner } };
    expect(estimateSubmissionCellSteps(outer)).toBeNull();

    const res = verifySubmission(outer, { computeClass: 'relay' });
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(res.errors.join(' ')).toMatch(/cannot be estimated/);
  });

  it('refuses a nested record even when fake size fields let the estimate pass', () => {
    const inner = loadRecord();
    const outer = {
      ...inner,
      reproduction: { mode: 'snapshot', snapshot: { ...inner, width: 2, height: 2 } },
    };
    const estimate = estimateSubmissionCellSteps(outer);
    expect(estimate).not.toBeNull();
    expect(estimate!).toBeLessThan(100_000);

    const started = Date.now();
    const res = verifySubmission(outer, { computeClass: 'relay' });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/not a nested "neon-margolus-submission"/);
    // Refused before the inner record is verified: no reversibility replay of a 64x64 field runs.
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('still verifies the same record when it is not nested', () => {
    const res = verifySubmission(loadRecord(), { computeClass: 'submission' });
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
  });
});
