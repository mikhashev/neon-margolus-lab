import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndValidateImport } from '../src/core/serialization.ts';
import {
  type CommunityIndexEntry,
  checkObsoletionPairs,
  toCommunityIndexEntry,
  verifySubmission,
} from '../src/core/submission.ts';

// ADR-001 D4: a published record is corrected, not edited in place.
const COMMUNITY_DIR = path.join(process.cwd(), 'public', 'experiments', 'community');
const CORRECTED_ID = '2026-12-06-single-particle-period-scales-with-torus-b28c2da1';

function loadRecord(id: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(COMMUNITY_DIR, `${id}.json`), 'utf8')) as Record<
    string,
    unknown
  >;
}

function withoutCorrections(record: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(record);
  delete copy.corrections;
  return copy;
}

const VALID_CORRECTION = {
  date: '2026-12-08',
  field: 'hypothesis',
  oldText: 'An earlier wording of the hypothesis that the record did not support.',
  reason: 'The earlier wording stated more than the record holds.',
};

describe('corrections and obsoletion links (ADR-001 D4)', () => {
  it('keeps a corrected published record valid: hashes are untouched', () => {
    const record = loadRecord(CORRECTED_ID);
    expect(Array.isArray(record.corrections)).toBe(true);
    const res = verifySubmission(record, { allowCorrections: true });
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('refuses corrections on a new submission', () => {
    const record = loadRecord(CORRECTED_ID);
    const res = verifySubmission(record);
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/added by maintainers to a published record/);

    const obsoleted = {
      ...withoutCorrections(record),
      isObsoletedBy: { id: 'some-other-record-id', date: '2026-12-08', reason: 'Replaced by a record with its own measurements.' },
    };
    expect(verifySubmission(obsoleted).valid).toBe(false);
  });

  it('accepts obsoletes on a new submission', () => {
    const record = { ...withoutCorrections(loadRecord(CORRECTED_ID)), obsoletes: 'some-earlier-record-id' };
    const res = verifySubmission(record);
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('refuses malformed corrections with a reason for each', () => {
    const base = withoutCorrections(loadRecord(CORRECTED_ID));
    const cases: Array<[unknown, RegExp]> = [
      [[], /array of 1\.\.20 entries/],
      [[{ ...VALID_CORRECTION, date: '2026-13-40' }], /calendar date/],
      [[{ ...VALID_CORRECTION, date: '2026-12-01' }], /before the submission date 2026-12-06/],
      [[{ ...VALID_CORRECTION, field: 'claimed' }], /"title" or "hypothesis"/],
      [[{ ...VALID_CORRECTION, oldText: base.hypothesis }], /equals the current hypothesis/],
      [[{ ...VALID_CORRECTION, reason: 'too short' }], /reason must be a string of 15\.\.500/],
      [[{ ...VALID_CORRECTION, newText: 'x' }], /unknown field\(s\): newText/],
      [
        [
          { ...VALID_CORRECTION, date: '2026-12-09' },
          { ...VALID_CORRECTION, date: '2026-12-08' },
        ],
        /goes back from the previous correction/,
      ],
    ];
    for (const [corrections, pattern] of cases) {
      const res = verifySubmission({ ...base, corrections }, { allowCorrections: true });
      expect(res.valid, String(pattern)).toBe(false);
      expect(res.errors.join(' ')).toMatch(pattern);
    }
  });

  it('refuses obsoletion links that point at the record itself', () => {
    const base = withoutCorrections(loadRecord(CORRECTED_ID));
    const selfObsoleted = verifySubmission(
      { ...base, isObsoletedBy: { id: base.id, date: '2026-12-08', reason: 'Replaced by a later record of its own.' } },
      { allowCorrections: true },
    );
    expect(selfObsoleted.errors.join(' ')).toMatch(/isObsoletedBy\.id must name another record/);
    const selfObsoletes = verifySubmission({ ...base, obsoletes: base.id });
    expect(selfObsoletes.errors.join(' ')).toMatch(/"obsoletes" must name another record/);
  });

  it('carries corrections into the catalogue index entry', () => {
    const record = loadRecord(CORRECTED_ID);
    const res = verifySubmission(record, { allowCorrections: true });
    expect(res.submission).toBeDefined();
    const entry = toCommunityIndexEntry(res.submission!, `experiments/community/${CORRECTED_ID}.json`);
    expect(entry.corrections).toEqual(record.corrections);
  });

  it('requires a replaced record and its replacement to point at each other', () => {
    const entry = (id: string, extra: Partial<CommunityIndexEntry>): CommunityIndexEntry =>
      ({ id, ...extra }) as CommunityIndexEntry;
    const link = { date: '2026-12-08', reason: 'Replaced by a record with its own measurements.' };
    expect(
      checkObsoletionPairs([
        entry('old-record', { isObsoletedBy: { id: 'new-record', ...link } }),
        entry('new-record', { obsoletes: 'old-record' }),
      ]),
    ).toEqual([]);
    expect(checkObsoletionPairs([entry('old-record', { isObsoletedBy: { id: 'new-record', ...link } })]).join(' ')).toMatch(
      /not in the catalogue/,
    );
    expect(
      checkObsoletionPairs([entry('old-record', {}), entry('new-record', { obsoletes: 'old-record' })]).join(' '),
    ).toMatch(/does not point back/);
  });

  it('loads a corrected record into the simulator', () => {
    const raw = fs.readFileSync(path.join(COMMUNITY_DIR, `${CORRECTED_ID}.json`), 'utf8');
    expect(() => parseAndValidateImport(raw)).not.toThrow();
  });
});
