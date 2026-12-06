import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import {
  BASE_RULE,
  ROTATION_CW_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
} from '../src/core/rules.ts';

describe('Particle conservation and initial presets', () => {
  it('conserves live cell count at every step for conservative rules', () => {
    const conservativeRules = [
      BASE_RULE,
      ROTATION_CW_RULE,
      generateConservativeRule('mass-cons-1'),
    ];

    for (const rule of conservativeRules) {
      const engine = new MargolusEngine({ width: 32, height: 32, rule });
      applyPreset(engine, 'random', 'mass-seed', 0.37);
      const expectedMass = engine.getLiveCount();

      for (let i = 0; i < 150; i += 1) {
        engine.stepForward();
        expect(engine.getLiveCount()).toBe(expectedMass);
      }
      for (let i = 0; i < 150; i += 1) {
        engine.stepBackward();
        expect(engine.getLiveCount()).toBe(expectedMass);
      }
    }
  });

  it('allows live cell count variation under non-conserving permutations while staying reversible', () => {
    const nonConserving = [15, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0];
    const engine = new MargolusEngine({ width: 16, height: 16, rule: nonConserving });
    expect(engine.ruleValidation.isReversible).toBe(true);
    expect(engine.ruleValidation.isParticleConserving).toBe(false);

    expect(engine.getLiveCount()).toBe(0);
    engine.stepForward();
    expect(engine.getLiveCount()).toBe(256);
    engine.stepBackward();
    expect(engine.getLiveCount()).toBe(0);

    const arb = generateArbitraryPermutationRule('arb-mass');
    const e2 = new MargolusEngine({ width: 16, height: 16, rule: arb });
    applyPreset(e2, 'cluster', 'c-seed', 0.35);
    const startLive = e2.getLiveCount();
    const startCells = e2.cloneCells();
    let changed = false;
    for (let i = 0; i < 20; i += 1) {
      e2.stepForward();
      if (e2.getLiveCount() !== startLive) {
        changed = true;
      }
    }
    expect(changed).toBe(true);
    for (let i = 0; i < 20; i += 1) {
      e2.stepBackward();
    }
    expect(Array.from(e2.cells)).toEqual(Array.from(startCells));
  });

  it('preset "single" moves diagonally by (+1, +1) per step under the base rule', () => {
    const engine = new MargolusEngine({ width: 32, height: 32, rule: BASE_RULE });
    applyPreset(engine, 'single', 's', 0.2);
    expect(engine.getLiveCount()).toBe(1);
    expect(engine.getCell(16, 16)).toBe(1);

    for (let step = 1; step <= 10; step += 1) {
      engine.stepForward();
      expect(engine.getLiveCount()).toBe(1);
      expect(engine.getCell(16 + step, 16 + step)).toBe(1);
    }
  });

  it('preset "colliding" collides after step 5 (code 9 -> 6) and scatters 90 degrees to NE and SW', () => {
    const engine = new MargolusEngine({ width: 32, height: 32, rule: BASE_RULE });
    applyPreset(engine, 'colliding', 'c', 0.2);

    expect(engine.getCell(10, 10)).toBe(1);
    expect(engine.getCell(21, 21)).toBe(1);

    for (let s = 1; s <= 5; s += 1) {
      engine.stepForward();
    }
    expect(engine.getCell(15, 15)).toBe(1);
    expect(engine.getCell(16, 16)).toBe(1);

    engine.stepForward();
    expect(engine.getCell(16, 15)).toBe(1);
    expect(engine.getCell(15, 16)).toBe(1);
    expect(engine.getCell(15, 15)).toBe(0);
    expect(engine.getCell(16, 16)).toBe(0);
    expect(engine.getLiveCount()).toBe(2);
  });
});
