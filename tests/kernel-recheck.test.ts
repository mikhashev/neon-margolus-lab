import { describe, expect, it } from 'vitest';
import { ALLOWED_AXIOMS, buildNanodaConfig, parseNanodaCheckedCount } from '../scripts/verify-lean.ts';

// Phase 7, step 1: leanchecker and nanoda_bin re-check the built library (scripts/verify-lean.ts
// --kernel-recheck-only). The end-to-end run takes about 45 s and is done in CI, not here.
describe('kernel re-check with nanoda', () => {
  it('permits exactly the three standard axioms and skips any other, so a use of one fails', () => {
    const config = buildNanodaConfig('/tmp/NeonCore.export');
    expect(config.permitted_axioms).toEqual([...ALLOWED_AXIOMS]);
    expect(config.unpermitted_axiom_hard_error).toBe(false);
    expect(config.use_stdin).toBe(false);
    expect(config.export_file_path).toBe('/tmp/NeonCore.export');
    expect(config).not.toHaveProperty('unsafe_permit_all_axioms');
  });

  it('reads the checked count from a success line and nothing from other output', () => {
    expect(
      parseNanodaCheckedCount(
        'Checked 60160 declarations with no typechecker errors, 1 pretty printer errors: [\n    "Unable to print axioms",\n]',
      ),
    ).toBe(60160);
    expect(parseNanodaCheckedCount("thread 'main' panicked at src/tc.rs:230:13:\ndeclaration not found in infer_const, sorryAx")).toBeNull();
    expect(parseNanodaCheckedCount('')).toBeNull();
  });
});
