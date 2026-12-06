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

describe('Обратимость на 1000 шагов вперёд и назад', () => {
  it('поля 2×2, 4×4 и 32×32 при разных seeds и фазах 0/1 восстанавливаются полностью', () => {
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

  it('работает для нескольких случайных консервативных и произвольных перестановок', () => {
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

  it('заведомо несамообратимое правило (поворот 90°) точно восстанавливается за 1000 шагов', () => {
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

  it('разрешает уходить назад за начальное состояние (отрицательные шаги) и возвращаться обратно', () => {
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
});
