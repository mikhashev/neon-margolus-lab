import { describe, expect, it } from 'vitest';
import { MAX_KNOWN_IN_ADVANCE_NOTE_LENGTH, validateKnownInAdvance } from '../src/core/conditions.ts';

// knownInAdvance (Mike #290, option 1A of #286; Anti #288: note required only after exploration).
function check(raw: unknown) {
  const errors: string[] = [];
  const value = validateKnownInAdvance(raw, 'knownInAdvance', errors);
  return { value, errors };
}

describe('knownInAdvance in a task plan', () => {
  it('accepts no exploration without a note, and exploration with one, always as self-reported', () => {
    expect(check({ exploratoryRuns: false }).value).toEqual({ provenance: 'self-reported', exploratoryRuns: false });
    expect(check({ provenance: 'self-reported', exploratoryRuns: true, note: 'Probes on the same five rules.' }).value).toEqual({
      provenance: 'self-reported',
      exploratoryRuns: true,
      note: 'Probes on the same five rules.',
    });
  });

  it('refuses a missing statement, exploration without a note, another provenance and unknown keys', () => {
    expect(check(undefined).errors.join(' ')).toContain('knownInAdvance must be');
    expect(check({}).errors.join(' ')).toContain('knownInAdvance must be');
    expect(check({ exploratoryRuns: 'no' }).errors.join(' ')).toContain('knownInAdvance must be');
    expect(check({ exploratoryRuns: true }).errors.join(' ')).toContain('note is required when exploratoryRuns is true');
    expect(check({ exploratoryRuns: true, note: '   ' }).errors.join(' ')).toContain('non-empty string');
    expect(check({ exploratoryRuns: false, note: 'x'.repeat(MAX_KNOWN_IN_ADVANCE_NOTE_LENGTH + 1) }).errors.join(' ')).toContain(
      'at most',
    );
    expect(check({ provenance: 'verified', exploratoryRuns: false }).errors.join(' ')).toContain('must be "self-reported"');
    expect(check({ exploratoryRuns: false, verdict: 'blind' }).errors.join(' ')).toContain('unknown key(s): verdict');
  });
});
