import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { READ_ONLY_CONDITION_OPS, runReadOnlyReplayOp } from '../src/core/commandReplay.ts';
import { measureDensityPerturbation, measureModeDiffusion, signChangeSteps } from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import { resolveRuleName } from '../src/core/rules.ts';

// measureDensityPerturbation (ADR-003 D4 item 1; name A'' of team chat #67, Mike #69): the relaxation
// of an initial periodic density perturbation along any lattice direction.
function engineFor(rule: string, size: number): MargolusEngine {
  return new MargolusEngine({ width: size, height: size, rule: [...resolveRuleName(rule)!.table] });
}

describe('measureDensityPerturbation', () => {
  it('reports the wave vector in radians per cell beside the integer mode indices', () => {
    const res = measureDensityPerturbation(engineFor('bbm', 64), { modeIndices: [1, 1], steps: 10, trials: 1 });
    expect(res.modeIndices).toEqual([1, 1]);
    expect(res.waveVector).toEqual([0.098175, 0.098175]);
    expect(res.wavenumberK).toBe(0.13884);
    expect(res.scope).toBe('rule-ensemble-probe');
    expect(res.usesCurrentField).toBe(false);
  });

  it('gives the free-streaming period L/m for an axis wave in hpp_gas', () => {
    // ADR-003 D3 item 2: along a grid axis hpp_gas streams without collisions, T = L/m.
    const res = measureDensityPerturbation(engineFor('hpp_gas', 32), {
      baseDensity: 0.25,
      modeIndices: [1, 0],
      steps: 100,
      trials: 2,
    });
    expect(res.oscillationPeriod).toBeCloseTo(32, 6);
  });

  it('puts the 45-degree hpp_gas period at L=64, rho0=0.5 near the finite-k Boltzmann value 45.21', () => {
    // ADR-003 D3 item 1 (Hardy, de Pazzis & Pomeau 1976); a sanity link, not the preregistered pilot.
    const res = measureDensityPerturbation(engineFor('hpp_gas', 64), {
      baseDensity: 0.5,
      amplitude: 0.1,
      modeIndices: [1, 1],
      steps: 200,
      trials: 8,
    });
    expect(res.oscillationPeriod).not.toBeNull();
    expect(Math.abs(res.oscillationPeriod! - 45.21) / 45.21).toBeLessThan(0.015);
  });

  it('reports no period where the perturbation only decays', () => {
    for (const rule of ['single_rotation', 'bbm']) {
      const res = measureDensityPerturbation(engineFor(rule, 64), { modeIndices: [1, 1], steps: 200, trials: 2 });
      expect(res.oscillationPeriod, rule).toBeNull();
      expect(Math.min(...res.series.map((s) => s.normalizedAmplitude)), rule).toBeGreaterThan(0);
    }
  });

  it('matches measureDiffusion along x for the same draws', () => {
    const opts = { baseDensity: 0.3, amplitude: 0.1, steps: 40, sampleEvery: 4, trials: 2, seed: 'same-draws' };
    const along = measureDensityPerturbation(engineFor('critters', 64), { ...opts, modeIndices: [2, 0] });
    const diffusion = measureModeDiffusion(engineFor('critters', 64), { ...opts, modeIndex: 2 });
    expect(along.series).toEqual(diffusion.series);
    expect(along.wavenumberK).toBe(diffusion.wavenumberK);
  });

  it('is deterministic and leaves the caller field alone', () => {
    const engine = engineFor('hpp_gas', 64);
    applyPreset(engine, 'random', 'density-perturbation-field', 0.3);
    const before = engine.cloneCells();
    const a = measureDensityPerturbation(engine, { modeIndices: [1, -1], steps: 30, trials: 2 });
    const b = measureDensityPerturbation(engine, { modeIndices: [1, -1], steps: 30, trials: 2 });
    expect(a).toEqual(b);
    expect(Array.from(engine.cells)).toEqual(Array.from(before));
    expect(engine.stepCount).toBe(0);
  });

  it('refuses mode indices that are both zero, not integers, or too fine for the field', () => {
    const engine = engineFor('bbm', 32);
    for (const modeIndices of [[0, 0], [1.5, 0], [9, 0], [0, -9], [1]] as [number, number][]) {
      expect(() => measureDensityPerturbation(engine, { modeIndices, steps: 10 }), JSON.stringify(modeIndices)).toThrow(
        /modeIndices/,
      );
    }
    expect(() => measureDensityPerturbation(engine, { modeIndices: [8, -8], steps: 10, trials: 1 })).not.toThrow();
    // The same amplitude cap as the protocol and the replay (Zcode #85 item 4).
    expect(() => measureDensityPerturbation(engine, { baseDensity: 0.5, amplitude: 0.46, steps: 10 })).toThrow(/amplitude/);
  });

  it('replays as a read-only measurement, with the same result and a coded refusal', () => {
    expect(READ_ONLY_CONDITION_OPS.has('measureDensityPerturbation')).toBe(true);
    const engine = engineFor('hpp_gas', 64);
    const cmd = { op: 'measureDensityPerturbation', modeIndices: [1, 1], steps: 30, trials: 2, seed: 'replayed' };
    const replayed = runReadOnlyReplayOp(engine, cmd);
    expect(replayed.ok).toBe(true);
    expect(replayed.data).toEqual(
      measureDensityPerturbation(engineFor('hpp_gas', 64), { modeIndices: [1, 1], steps: 30, trials: 2, seed: 'replayed' }),
    );
    const refused = runReadOnlyReplayOp(engine, { op: 'measureDensityPerturbation', modeIndices: [17, 0] });
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe('E_INVALID_MODE');
  });

  it('places each sign change between samples by linear interpolation', () => {
    const sample = (step: number, meanAmplitude: number) => ({ step, meanAmplitude, normalizedAmplitude: meanAmplitude });
    // +3 at step 0 and -1 at step 8 cross zero three quarters of the way, at step 6.
    expect(signChangeSteps([sample(0, 3), sample(8, -1)])).toEqual([6]);
    expect(signChangeSteps([sample(0, -1), sample(4, 1), sample(8, 1), sample(12, -3)])).toEqual([2, 9]);
    expect(signChangeSteps([sample(0, 1), sample(4, 2)])).toEqual([]);
  });
});
