import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CheckableHypothesis } from '../src/core/conditions.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import {
  type ExperimentSubmissionV1,
  buildSubmissionFromEngine,
  canonicalJson,
  computeTextHash,
  recordIdSuffix,
  verifySubmission,
} from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';

const STATE_HASH = 'fnv1a64:3e230dfec8c59122';

/** The same field, title and date: records that differ in nothing but their hypothesis block. */
function build(checkableHypothesis?: CheckableHypothesis): ExperimentSubmissionV1 {
  const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
  const params: SnapshotParams = { seed: 'id-fixture', density: 0, preset: 'single', edited: false };
  applyPreset(engine, 'single', params.seed, 0);
  return buildSubmissionFromEngine(engine, params, {
    title: 'Identity fixture',
    author: 'test-agent',
    authorType: 'agent',
    hypothesis: 'Fixture of the id of a record; never submitted.',
    labVersion: '2.4.0',
    submittedAt: '2026-12-08T00:00:00.000Z',
    ...(checkableHypothesis !== undefined ? { checkableHypothesis } : {}),
  }).submission;
}

const lives = (count: number): CheckableHypothesis => ({
  form: 'replay',
  clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: count }],
});

describe('The last 8 characters of a record id', () => {
  it('come from stateHash, or from stateHash with the canonical JSON of the block', () => {
    expect(recordIdSuffix(STATE_HASH)).toBe('3e230dfe');

    // Canonical JSON: the keys of every object in code-unit order, arrays as they are
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 'x' }] } })).toBe(
      '{"a":{"c":[3,{"y":"x","z":1}],"d":2},"b":1}',
    );

    const otherKeyOrder = {
      clauses: [{ op: 'eq', value: 1, path: 'liveCells', source: { kind: 'claimed' } }],
      form: 'replay',
    } as unknown as CheckableHypothesis;
    const withBlock = recordIdSuffix(STATE_HASH, lives(1));
    expect(withBlock).toMatch(/^[0-9a-f]{8}$/);
    expect(withBlock).not.toBe('3e230dfe');
    expect(withBlock).toBe(recordIdSuffix(STATE_HASH, otherKeyOrder));
    expect(withBlock).toBe(
      computeTextHash(
        `${STATE_HASH}\n{"clauses":[{"op":"eq","path":"liveCells","source":{"kind":"claimed"},"value":1}],"form":"replay"}`,
      ).slice(8, 16),
    );
  });

  it('differ for records that differ only in their checkable hypothesis (ADR-002 D6)', () => {
    const plain = build();
    const oneCell = build(lives(1));
    const twoCells = build(lives(2));

    // One field: the date and the slug are the same, and a record without the block keeps the
    // 8 characters of its stateHash
    expect(plain.id.endsWith(plain.claimed.stateHash.slice(8, 16))).toBe(true);
    for (const sub of [oneCell, twoCells]) expect(sub.id.slice(0, -8)).toBe(plain.id.slice(0, -8));

    // ...and the block tells the records apart
    expect(new Set([plain.id, oneCell.id, twoCells.id]).size).toBe(3);

    // Ids the builder made pass the verifier's suffix check
    for (const sub of [plain, oneCell, twoCells]) expect(verifySubmission(sub).valid).toBe(true);
  });

  it('are checked by the verifier, with the one published record built before the formula kept as it is', () => {
    const plain = build();
    const withBlock = build(lives(1));

    // A record without a block whose suffix is not the stateHash prefix
    const wrongPlain = { ...plain, id: plain.id.replace(/-[0-9a-f]{8}$/, '-00000000') };
    expect(verifySubmission(wrongPlain).errors.join(' ')).toMatch(/must end with/);

    // A record with a block that reuses the plain suffix: the id would not name the block
    const reused = { ...withBlock, id: plain.id };
    const res = verifySubmission(reused);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/digest of stateHash and the checkable hypothesis block/);

    // Built ids pass
    expect(verifySubmission(plain).errors).toEqual([]);
    expect(verifySubmission(withBlock).errors).toEqual([]);
  });

  it('exempt the legacy id only for the exact published record, not a submission that borrows it', () => {
    // Anti #281: the exemption used to key on the id string alone.
    const legacyId = '2026-12-08-cluster-block-entropy-a-one-step-fall-th-3e230dfe';
    const legacy = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'public/experiments/community', `${legacyId}.json`), 'utf8'),
    ) as Record<string, unknown>;
    expect(verifySubmission(legacy, { allowCorrections: true }).errors).toEqual([]);

    const borrowed = { ...build(lives(1)), id: legacyId };
    expect(verifySubmission(borrowed).errors.join(' ')).toMatch(/must end with/);

    const block = legacy.checkableHypothesis as { clauses: Array<Record<string, unknown>> };
    const otherBlock = { ...block, clauses: [...block.clauses, { ...block.clauses[0], id: 'borrowed_extra' }] };
    const sameIdOtherBlock = { ...legacy, checkableHypothesis: otherBlock };
    expect(verifySubmission(sameIdOtherBlock, { allowCorrections: true }).errors.join(' ')).toMatch(
      /must end with/,
    );
  });
});

