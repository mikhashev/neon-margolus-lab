import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import {
  BASE_RULE,
  ROTATION_CW_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
} from '../src/core/rules.ts';
import type { Phase } from '../src/core/types.ts';

describe('1000-step forward + backward reversibility', () => {
  it('restores 2x2, 4x4, and 32x32 fields across multiple seeds and initial phases', () => {
    const sizes = [2, 4, 32];
    const seeds = ['s-alpha', 's-beta', 's-gamma'];
    const phases: Phase[] = [0, 1];

    for (const size of sizes) {
      for (const seed of seeds) {
        for (const startPhase of phases) {
          const engine = new MargolusEngine({
            width: size,
            height: size,
            rule: BASE_RULE,
            nextPhase: startPhase,
          });
          applyPreset(engine, 'random', seed, 0.4);
          engine.nextPhase = startPhase;

          const res = runReversibilitySelfTest(engine, 1000);
          expect(res.passed).toBe(true);
          expect(res.mismatchedCells).toBe(0);
          expect(res.phaseMatched).toBe(true);
          expect(res.stepCountMatched).toBe(true);
        }
      }
    }
  });

  it('works for random conservative and arbitrary permutations', () => {
    const rules = [
      generateConservativeRule('cons-1'),
      generateConservativeRule('cons-2'),
      generateArbitraryPermutationRule('arb-1'),
      generateArbitraryPermutationRule('arb-2'),
    ];

    for (const rule of rules) {
      const engine = new MargolusEngine({ width: 32, height: 32, rule });
      applyPreset(engine, 'random', 'perm-seed', 0.35);
      const res = runReversibilitySelfTest(engine, 1000);
      expect(res.passed).toBe(true);
      expect(res.mismatchedCells).toBe(0);
    }
  });

  it('restores non-self-inverse 90-degree rotation rule after 1000 steps', () => {
    const engine = new MargolusEngine({
      width: 32,
      height: 32,
      rule: ROTATION_CW_RULE,
      nextPhase: 1,
    });
    expect(engine.ruleValidation.isSelfInverse).toBe(false);
    applyPreset(engine, 'cluster', 'rot-test', 0.4);
    engine.nextPhase = 1;

    const res = runReversibilitySelfTest(engine, 1000);
    expect(res.passed).toBe(true);
    expect(res.mismatchedCells).toBe(0);
    expect(res.phaseMatched).toBe(true);
  });

  it('supports stepping backward into negative step counts and returning to 0', () => {
    const engine = new MargolusEngine({
      width: 16,
      height: 16,
      rule: generateArbitraryPermutationRule('neg-time'),
    });
    applyPreset(engine, 'cluster', 'neg-seed', 0.35);
    const snapshot0 = engine.cloneCells();

    for (let i = 0; i < 25; i += 1) {
      engine.stepBackward();
    }
    expect(engine.stepCount).toBe(-25);

    for (let i = 0; i < 25; i += 1) {
      engine.stepForward();
    }
    expect(engine.stepCount).toBe(0);
    expect(engine.nextPhase).toBe(0);
    expect(Array.from(engine.cells)).toEqual(Array.from(snapshot0));
  });

  it('returns null verification fields when run on a non-reversible rule', () => {
    const engine = new MargolusEngine({
      width: 8,
      height: 8,
      rule: new Array(16).fill(0),
    });
    const res = runReversibilitySelfTest(engine, 50, 'en');
    expect(res.passed).toBe(false);
    expect(res.mismatchedCells).toBeNull();
    expect(res.phaseMatched).toBeNull();
    expect(res.stepCountMatched).toBeNull();
    expect(res.message).toMatch(/not a reversible permutation/i);
  });
});
