import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
  measureTrajectory,
} from '../src/core/observables.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE, ROTATION_CW_RULE, generateArbitraryPermutationRule } from '../src/core/rules.ts';

describe('Scientific observables, rule algebra, and trajectory analysis', () => {
  it('computes exact cycle decomposition, order, parity, fixed points, and meanAbsPopcountDelta', () => {
    const baseAnalysis = analyzeRule(BASE_RULE);
    expect(baseAnalysis.isReversible).toBe(true);
    expect(baseAnalysis.isParticleConserving).toBe(true);
    expect(baseAnalysis.isSelfInverse).toBe(true);
    expect(baseAnalysis.order).toBe(2);
    expect(baseAnalysis.parity).toBe('odd');
    expect(baseAnalysis.meanAbsPopcountDelta).toBe(0);
    expect(baseAnalysis.fixedPoints).toEqual([0, 3, 5, 7, 10, 11, 12, 13, 14, 15]);

    const rotAnalysis = analyzeRule(ROTATION_CW_RULE);
    expect(rotAnalysis.isReversible).toBe(true);
    expect(rotAnalysis.isParticleConserving).toBe(true);
    expect(rotAnalysis.isSelfInverse).toBe(false);
    expect(rotAnalysis.order).toBe(4);
    expect(rotAnalysis.meanAbsPopcountDelta).toBe(0);
    expect(rotAnalysis.fixedPoints).toEqual([0, 15]);

    const expRule = generateArbitraryPermutationRule('exp-42');
    const expAnalysis = analyzeRule(expRule);
    expect(expAnalysis.meanAbsPopcountDelta).toBeGreaterThan(0);

    const nonRev = analyzeRule(new Array(16).fill(0));
    expect(nonRev.isReversible).toBe(false);
    expect(nonRev.cycles).toBeNull();
    expect(nonRev.order).toBeNull();
    expect(nonRev.imageSize).toBe(1);
  });

  it('measureFieldObservables computes exact covariance vs Pearson correlation without mutating state', () => {
    const engine = new MargolusEngine({ width: 16, height: 16, rule: BASE_RULE });
    applyPreset(engine, 'single', 'obs', 0.2);
    const snapshotBefore = engine.cloneCells();

    const obs = measureFieldObservables(engine);
    expect(obs.liveCells).toBe(1);
    expect(obs.activePerimeterEdges).toBe(4);
    expect(obs.perimeterPerLiveCell).toBe(4);
    expect(obs.shannonEntropyBits).toBeGreaterThan(0);
    expect(obs.blockEntropyBits).toBeGreaterThan(0);
    expect(obs.nextStepActivity.changedCells).toBe(2);
    expect(obs.toroidalCenterOfMass.concentrationR).toBeCloseTo(1, 5);
    // Single isolated live cell -> adjacentLivePairs = 0 -> cov = -rho^2, corr = -rho / (1 - rho)
    const rho = 1 / 256;
    expect(obs.neighborPairCovariance).toBeCloseTo(-(rho * rho), 6);
    expect(obs.neighborPairCorrelation).toBeCloseTo(-rho / (1 - rho), 6);

    expect(Array.from(engine.cells)).toEqual(Array.from(snapshotBefore));
    expect(engine.stepCount).toBe(0);
    expect(engine.nextPhase).toBe(0);

    // Empty field returns 0 covariance and 0 correlation cleanly
    engine.clear();
    const emptyObs = measureFieldObservables(engine);
    expect(emptyObs.neighborPairCovariance).toBe(0);
    expect(emptyObs.neighborPairCorrelation).toBe(0);
  });

  it('measureTrajectory detects exact recurrence on small grids and restores initial state', () => {
    const engine = new MargolusEngine({ width: 4, height: 4, rule: ROTATION_CW_RULE });
    engine.setCell(0, 0, 1);
    const initial = engine.cloneCells();

    const traj = measureTrajectory(engine, 20, 1, true);
    expect(traj.restored).toBe(true);
    expect(traj.minLiveCells).toBe(1);
    expect(traj.maxLiveCells).toBe(1);
    expect(traj.firstRecurrenceStep).not.toBeNull();
    expect(Array.from(engine.cells)).toEqual(Array.from(initial));
    expect(engine.stepCount).toBe(0);
    expect(engine.nextPhase).toBe(0);
  });
});
