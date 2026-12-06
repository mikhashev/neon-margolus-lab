import { describe, expect, it } from 'vitest';
import { POPCOUNT_GROUPS, decodeBlock, encodeBlock, popcount4 } from '../src/core/block.ts';
import {
  BASE_RULE,
  ROTATION_CW_RULE,
  computeInverseRule,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  validateRule,
} from '../src/core/rules.ts';

describe('2x2 block encoding and rule table validation', () => {
  it('encodes and decodes all 16 combinations strictly via a + 2b + 4c + 8d', () => {
    for (let a = 0; a <= 1; a += 1) {
      for (let b = 0; b <= 1; b += 1) {
        for (let c = 0; c <= 1; c += 1) {
          for (let d = 0; d <= 1; d += 1) {
            const expected = a + 2 * b + 4 * c + 8 * d;
            const code = encodeBlock(a, b, c, d);
            expect(code).toBe(expected);
            expect(decodeBlock(code)).toEqual([a, b, c, d]);
            expect(popcount4(code)).toBe(a + b + c + d);
          }
        }
      }
    }

    const flat = POPCOUNT_GROUPS.flat().sort((x, y) => x - y);
    expect(flat).toEqual(Array.from({ length: 16 }, (_, i) => i));
  });

  it('base rule swaps 1<->8, 2<->4, 6<->9, is reversible, self-inverse, and particle-conserving', () => {
    expect(BASE_RULE).toEqual([0, 8, 4, 3, 2, 5, 9, 7, 1, 6, 10, 11, 12, 13, 14, 15]);
    const validation = validateRule(BASE_RULE);
    expect(validation.validStructure).toBe(true);
    expect(validation.isReversible).toBe(true);
    expect(validation.isParticleConserving).toBe(true);
    expect(validation.isSelfInverse).toBe(true);

    const inv = computeInverseRule(BASE_RULE);
    expect(inv).not.toBeNull();
    expect(Array.from(inv!)).toEqual(BASE_RULE);
  });

  it('90-degree clockwise rotation rule is reversible, conservative, and non-self-inverse', () => {
    const validation = validateRule(ROTATION_CW_RULE);
    expect(validation.validStructure).toBe(true);
    expect(validation.isReversible).toBe(true);
    expect(validation.isParticleConserving).toBe(true);
    expect(validation.isSelfInverse).toBe(false);

    const inv = computeInverseRule(ROTATION_CW_RULE)!;
    expect(inv).not.toBeNull();
    expect(Array.from(inv)).not.toEqual(ROTATION_CW_RULE);
    for (let i = 0; i < 16; i += 1) {
      expect(inv[ROTATION_CW_RULE[i]]).toBe(i);
      expect(ROTATION_CW_RULE[inv[i]]).toBe(i);
    }
  });

  it('diagnoses reversibility and particle conservation independently', () => {
    // Non-reversible rule with duplicates (both 1 and 8 map to 8)
    const nonReversible = [0, 8, 4, 3, 2, 5, 9, 7, 8, 6, 10, 11, 12, 13, 14, 15];
    const v1 = validateRule(nonReversible);
    expect(v1.validStructure).toBe(true);
    expect(v1.isReversible).toBe(false);
    expect(v1.isParticleConserving).toBe(true);
    expect(v1.duplicateOutputs).toEqual([8]);
    expect(v1.missingOutputs).toEqual([1]);
    expect(computeInverseRule(nonReversible)).toBeNull();

    // Reversible rule that does not conserve particle count (swap 0 <-> 15)
    const nonConserving = [15, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0];
    const v2 = validateRule(nonConserving);
    expect(v2.validStructure).toBe(true);
    expect(v2.isReversible).toBe(true);
    expect(v2.isParticleConserving).toBe(false);
    expect(v2.conservationViolations.length).toBe(2);
    expect(computeInverseRule(nonConserving)).not.toBeNull();
  });

  it('seeded rule generators are deterministic', () => {
    const c1 = generateConservativeRule('alpha-42');
    const c2 = generateConservativeRule('alpha-42');
    expect(c1).toEqual(c2);
    expect(validateRule(c1).isReversible).toBe(true);
    expect(validateRule(c1).isParticleConserving).toBe(true);

    const a1 = generateArbitraryPermutationRule('beta-99');
    const a2 = generateArbitraryPermutationRule('beta-99');
    expect(a1).toEqual(a2);
    expect(validateRule(a1).isReversible).toBe(true);
  });
});
