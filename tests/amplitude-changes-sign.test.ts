import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { AMPLITUDE_SIGN_CHANGE_THRESHOLD, measureModeDiffusion } from '../src/core/physics.ts';
import { resolveRuleName } from '../src/core/rules.ts';

// amplitudeChangesSign (option 3A of team chat #286, Mike #290; HPP-GAS-DIFFUSION-COEFFICIENT-IS-BALLISTIC).
function probe(rule: string) {
  const engine = new MargolusEngine({ width: 64, height: 64, rule: [...resolveRuleName(rule)!.table] });
  const before = engine.cloneCells();
  const result = measureModeDiffusion(engine);
  expect(Array.from(engine.cells)).toEqual(Array.from(before));
  return result;
}

describe('amplitudeChangesSign of the relaxation-diffusion probe', () => {
  it('is set for hpp_gas, whose axis-aligned wave inverts instead of relaxing', () => {
    const hpp = probe('hpp_gas');
    expect(hpp.amplitudeChangesSign).toBe(true);
    expect(Math.min(...hpp.series.map((s) => s.normalizedAmplitude))).toBeLessThan(AMPLITUDE_SIGN_CHANGE_THRESHOLD);
  });

  it('is not set for rules whose wave relaxes', () => {
    for (const rule of ['bbm', 'critters', 'single_rotation']) {
      const res = probe(rule);
      expect(res.amplitudeChangesSign, rule).toBe(false);
      expect(Math.min(...res.series.map((s) => s.normalizedAmplitude)), rule).toBeGreaterThanOrEqual(
        AMPLITUDE_SIGN_CHANGE_THRESHOLD,
      );
    }
  });

  it('is deterministic: the same options give the same flag and series', () => {
    expect(probe('hpp_gas')).toEqual(probe('hpp_gas'));
  });
});
