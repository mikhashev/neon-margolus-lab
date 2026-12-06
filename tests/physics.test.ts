import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import {
  computeStructureFactor,
  measureBlockMomentum,
  measureConnectedComponents,
  measureLoschmidtEcho,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE, CRITTERS_RULE, ROTATION_CW_RULE } from '../src/core/rules.ts';

const IDENTITY_RULE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

describe('Phase 2 physical observables (S(k), momentum, components, diffusion, Loschmidt echo)', () => {
  it('verifies Parseval identity for 2D toroidal S(k) across random, single-particle, and checkerboard fields', () => {
    const randomEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(randomEngine, 'random', 'parseval-seed', 0.31);
    const sRand = computeStructureFactor(randomEngine);
    expect(sRand.density).toBeCloseTo(randomEngine.getLiveCount() / (64 * 64), 5);
    expect(sRand.dcPower).toBeCloseTo(0, 6);
    expect(Math.abs(sRand.parsevalMeanS - (1 - sRand.density))).toBeLessThan(1e-5);
    expect(sRand.radialBins.length).toBeGreaterThan(0);
    expect(sRand.topModes.length).toBeGreaterThan(0);

    const singleEngine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
    singleEngine.setCell(10, 12, 1);
    const sSingle = computeStructureFactor(singleEngine);
    expect(Math.abs(sSingle.parsevalMeanS - (1 - 1 / 1024))).toBeLessThan(1e-5);
    // Flat white-noise spectrum for a single localized cell
    expect(sSingle.topModes[0].S).toBeCloseTo(1, 5);

    // Checkerboard at density 0.5 has all non-DC variance concentrated at Nyquist (mx=W/2, my=H/2)
    const checkerEngine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        checkerEngine.setCell(x, y, ((x + y) & 1) as 0 | 1);
      }
    }
    const sCheck = computeStructureFactor(checkerEngine);
    expect(Math.abs(sCheck.parsevalMeanS - 0.5)).toBeLessThan(1e-5);
    expect(sCheck.topModes[0].mx).toBe(16);
    expect(sCheck.topModes[0].my).toBe(16);
    expect(sCheck.topModes[0].S).toBeCloseTo(512, 4);
  });

  it('measures canonical block momentum and verifies zero net momentum during head-on collision', () => {
    const single = new MargolusEngine({ width: 16, height: 16, rule: [...BASE_RULE] });
    single.setCell(4, 4, 1);
    const pSingle = measureBlockMomentum(single);
    expect(pSingle.canonicalMomentum.px).toBe(1);
    expect(pSingle.canonicalMomentum.py).toBe(1);
    expect(pSingle.ruleDisplacementCurrent.jx).toBe(1);
    expect(pSingle.ruleDisplacementCurrent.jy).toBe(1);
    expect(pSingle.singleParticleCounts.total).toBe(1);

    // Symmetric head-on pair in BASE_RULE: total momentum stays 0 across collision
    const collider = new MargolusEngine({ width: 16, height: 16, rule: [...BASE_RULE] });
    collider.setCell(4, 4, 1);
    collider.setCell(5, 5, 1);
    const before = measureBlockMomentum(collider);
    expect(before.canonicalMomentum.px).toBe(0);
    expect(before.canonicalMomentum.py).toBe(0);
    expect(before.ruleDisplacementCurrent.jx).toBe(0);
    expect(before.ruleDisplacementCurrent.jy).toBe(0);

    collider.stepForward();
    const after = measureBlockMomentum(collider);
    expect(after.canonicalMomentum.px).toBe(0);
    expect(after.canonicalMomentum.py).toBe(0);
    expect(after.ruleDisplacementCurrent.jx).toBe(0);
    expect(after.ruleDisplacementCurrent.jy).toBe(0);
  });

  it('counts toroidal connected components across X/Y boundaries under 4- vs 8-connectivity', () => {
    const engine = new MargolusEngine({ width: 16, height: 16, rule: [...BASE_RULE] });
    // Corner wrap-around cluster (2x2 across all 4 corners)
    engine.setCell(0, 0, 1);
    engine.setCell(15, 0, 1);
    engine.setCell(0, 15, 1);
    engine.setCell(15, 15, 1);
    // Diagonal neighbor connected only under 8-connectivity
    engine.setCell(1, 1, 1);

    const c4 = measureConnectedComponents(engine, 4);
    const c8 = measureConnectedComponents(engine, 8);
    expect(c4.connectivity).toBe(4);
    expect(c4.componentCount).toBe(2);
    expect(c4.maxSize).toBe(4);
    expect(c8.connectivity).toBe(8);
    expect(c8.componentCount).toBe(1);
    expect(c8.maxSize).toBe(5);

    const snap = measurePhysicsSnapshot(engine, { connectivity: 4, radialBins: 8 });
    expect(snap.components.componentCount).toBe(2);
    expect(snap.structureFactor.radialBins.length).toBeGreaterThan(0);
  });

  it('distinguishes frozen identity dynamics (D=0) from diffusive BASE_RULE transport (D>0)', () => {
    const idEngine = new MargolusEngine({ width: 32, height: 32, rule: [...IDENTITY_RULE] });
    const idDiff = measureModeDiffusion(idEngine, {
      steps: 40,
      sampleEvery: 10,
      trials: 2,
      seed: 'diff-test',
    });
    expect(idDiff.diffusionCoefficientD).toBe(0);
    expect(idDiff.finalModeAmplitude).toBeCloseTo(idDiff.initialModeAmplitude, 8);
    expect(idEngine.stepCount).toBe(0);

    const baseEngine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
    const baseDiff = measureModeDiffusion(baseEngine, {
      steps: 80,
      sampleEvery: 10,
      trials: 4,
      modeIndex: 1,
      seed: 'diff-test',
    });
    expect(baseDiff.scope).toBe('rule-ensemble-probe');
    expect(baseDiff.usesCurrentField).toBe(false);
    expect(baseDiff.diffusionCoefficientD).toBeGreaterThan(0);
    expect(baseDiff.finalModeAmplitude).toBeLessThan(baseDiff.initialModeAmplitude);
    expect(baseDiff.rSquared).toBeGreaterThan(0.8);
    expect(baseEngine.stepCount).toBe(0);
  });

  it('tracks single-bit perturbation spreading via Loschmidt echo without mutating host engine', () => {
    const rotEngine = new MargolusEngine({ width: 32, height: 32, rule: [...ROTATION_CW_RULE] });
    applyPreset(rotEngine, 'random', 'loschmidt-rot', 0.25);
    const beforeCells = Array.from(rotEngine.cells);
    const rotEcho = measureLoschmidtEcho(rotEngine, { steps: 32, sampleEvery: 8, x: 5, y: 5 });
    expect(rotEcho.initialPerturbationBits).toBe(1);
    expect(rotEcho.finalHammingDistance).toBe(1);
    expect(rotEcho.maxHammingDistance).toBe(1);
    expect(rotEngine.stepCount).toBe(0);
    expect(Array.from(rotEngine.cells)).toEqual(beforeCells);

    const baseEngine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
    applyPreset(baseEngine, 'random', 'loschmidt-base', 0.25);
    const baseEcho = measureLoschmidtEcho(baseEngine, { steps: 40, sampleEvery: 10, x: 5, y: 5 });
    expect(baseEcho.initialPerturbationBits).toBe(1);
    expect(baseEcho.finalHammingDistance).toBeGreaterThan(1);
    expect(baseEcho.maxHammingDistance).toBeGreaterThan(1);
    expect(baseEngine.stepCount).toBe(0);

    const nonRev = new MargolusEngine({
      width: 16,
      height: 16,
      rule: Array.from({ length: 16 }, () => 0),
    });
    expect(() => measureLoschmidtEcho(nonRev, { steps: 10 })).toThrow();
  });

  it('tracks localized equal-mass toroidal connected components for BBM particles and Critters gliders', () => {
    const bbmSingle = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
    bbmSingle.setCell(4, 4, 1);
    const bbmTrack = trackConnectedComponents(bbmSingle, { deltaSteps: 3, connectivity: 4 });
    expect(bbmTrack.matchedCount).toBe(1);
    expect(bbmTrack.tracks[0].mass).toBe(1);
    expect(bbmTrack.tracks[0].vx).toBe(1);
    expect(bbmTrack.tracks[0].vy).toBe(1);
    expect(bbmTrack.totalTrackedMomentum.px).toBe(1);
    expect(bbmTrack.totalTrackedMomentum.py).toBe(1);
    expect(bbmSingle.stepCount).toBe(0);

    // Opposite Critters c/2 4-cell orthogonal gliders (South +0.5/step and North -0.5/step under 8-connectivity)
    const critEngine = new MargolusEngine({ width: 64, height: 64, rule: [...CRITTERS_RULE] });
    critEngine.setCell(20, 16, 1);
    critEngine.setCell(23, 16, 1);
    critEngine.setCell(21, 18, 1);
    critEngine.setCell(22, 18, 1);
    critEngine.setCell(40, 46, 1);
    critEngine.setCell(43, 46, 1);
    critEngine.setCell(41, 47, 1);
    critEngine.setCell(42, 47, 1);

    const critTrack = trackConnectedComponents(critEngine, { deltaSteps: 4, connectivity: 8 });
    // South glider comprises (1+1+2)=4 cells across 3 8-connected components moving at vy=+0.5; North glider is 1 mass-4 cluster at vy=-0.5
    expect(critTrack.matchedCount).toBe(4);
    const northTrack = critTrack.tracks.find((t) => t.mass === 4);
    const southDimer = critTrack.tracks.find((t) => t.mass === 2);
    expect(northTrack?.vy).toBeCloseTo(-0.5, 4);
    expect(southDimer?.vy).toBeCloseTo(0.5, 4);
    expect(critTrack.totalTrackedMomentum.py).toBeCloseTo(0, 4);
  });

  it('unwraps full torus windings in trackConnectedComponents across deltaSteps = 2, 32, 40, 64 on 64x64', () => {
    const e = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    e.setCell(4, 4, 1);

    for (const dt of [2, 32, 40, 64]) {
      const res = trackConnectedComponents(e, { deltaSteps: dt });
      expect(res.unwrapStride).toBeLessThanOrEqual(4);
      expect(res.matchedCount).toBe(1);
      expect(res.tracks[0].dx).toBe(dt);
      expect(res.tracks[0].dy).toBe(dt);
      expect(res.tracks[0].vx).toBe(1);
      expect(res.tracks[0].vy).toBe(1);
      expect(res.tracks[0].windingX).toBe(dt === 64 ? 1 : 0);
      expect(res.tracks[0].windingY).toBe(dt === 64 ? 1 : 0);
    }
    expect(e.stepCount).toBe(0);
  });
});
