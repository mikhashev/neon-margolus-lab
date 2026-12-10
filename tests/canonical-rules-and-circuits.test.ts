import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeBlock } from '../src/core/block.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { analyzeRule, measureTrajectory } from '../src/core/observables.ts';
import { measureLoschmidtEcho, measureModeDiffusion } from '../src/core/physics.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import {
  BASE_RULE,
  BBM_RULE,
  CANONICAL_RULES,
  CRITTERS_RULE,
  HPP_GAS_RULE,
  ROTATION_CW_RULE,
  SINGLE_ROTATION_RULE,
  resolveRuleName,
} from '../src/core/rules.ts';
import { parseAndValidateImport } from '../src/core/serialization.ts';

function loadExperimentSnapshot(filename: string): MargolusEngine {
  const raw = fs.readFileSync(
    path.resolve(process.cwd(), 'public', 'experiments', filename),
    'utf8',
  );
  const parsed = parseAndValidateImport(raw, 'en');
  expect(parsed.kind).toBe('snapshot');
  expect(parsed.snapshot).toBeDefined();
  const snap = parsed.snapshot!;
  const engine = new MargolusEngine({
    width: snap.width,
    height: snap.height,
    rule: snap.rule,
    nextPhase: snap.nextPhase,
    stepCount: snap.stepCount,
  });
  engine.loadState(snap.cells, snap.nextPhase, snap.stepCount);
  return engine;
}

describe('Phase 3: Canonical Margolus rule families & bundled BBM-CA circuits', () => {
  it('verifies algebraic invariants, HPP particle-hole symmetry, and alias lookup for all 5 canonical rules', () => {
    expect(BBM_RULE).toEqual(BASE_RULE);
    expect(CANONICAL_RULES.length).toBe(5);

    for (const meta of CANONICAL_RULES) {
      const alg = analyzeRule(meta.table);
      expect(alg.isReversible).toBe(true);
      expect(alg.order).toBe(meta.order);
      expect(alg.isParticleConserving).toBe(meta.isParticleConserving);
      expect(alg.isSelfInverse).toBe(meta.isSelfInverse);
    }

    // HPP-Margolus exact particle-hole duality: rule[15 - x] === 15 - rule[x]
    for (let x = 0; x < 16; x++) {
      expect(HPP_GAS_RULE[15 - x]).toBe(15 - HPP_GAS_RULE[x]);
    }

    expect(resolveRuleName('BBM')?.table).toEqual(BASE_RULE);
    expect(resolveRuleName('base')?.id).toBe('bbm');
    expect(resolveRuleName('rot90')?.table).toEqual(ROTATION_CW_RULE);
    expect(resolveRuleName('Critters')?.table).toEqual(CRITTERS_RULE);
    expect(resolveRuleName('hpp')?.table).toEqual(HPP_GAS_RULE);
    // tm_gas was a misattribution: the book's TM-GAS (section 12.7) is a different, phase-dependent rule.
    expect(resolveRuleName('tm-gas')).toBeNull();
    expect(resolveRuleName('single_rot')?.table).toEqual(SINGLE_ROTATION_RULE);
    expect(resolveRuleName('nonexistent-rule')).toBeNull();
  });

  it('HPP-GAS swaps every block column-pair and row-pair sum, so whole-lattice column and row sums travel as two counter-propagating streams and return after width and height steps', () => {
    // ADR-003 (docs/decisions/003-from-model-physics-to-known-physics.md), item 2 and item 5:
    // the spurious table invariants, checked here on the table and on a torus.
    // Block layout: a = top-left, b = top-right, c = bottom-left, d = bottom-right.
    for (let x = 0; x < 16; x++) {
      const [a, b, c, d] = decodeBlock(x);
      const [na, nb, nc, nd] = decodeBlock(HPP_GAS_RULE[x]);
      expect(na + nc, `left column after code ${x}`).toBe(b + d);
      expect(nb + nd, `right column after code ${x}`).toBe(a + c);
      expect(na + nb, `top row after code ${x}`).toBe(c + d);
      expect(nc + nd, `bottom row after code ${x}`).toBe(a + b);
    }

    const width = 32;
    const height = 24;
    const engine = new MargolusEngine({ width, height, rule: HPP_GAS_RULE });
    let state = 0x2545f491;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        engine.setCell(x, y, (state & 1) as 0 | 1);
      }
    }
    const profiles = () => {
      const columns = new Array<number>(width).fill(0);
      const rows = new Array<number>(height).fill(0);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const v = engine.getCell(x, y);
          columns[x] += v;
          rows[y] += v;
        }
      }
      return { columns, rows };
    };
    const mod = (v: number, n: number) => ((v % n) + n) % n;
    // ADR-003 item 2, from start phase 0: n(x, t) = n0(x - t) where x - t is even, n0(x + t) where it is odd.
    // Sums that start on even lines move one line per step towards higher x (y), the others towards lower.
    const transported = (n0: number[], t: number) =>
      n0.map((_, x) => (mod(x - t, 2) === 0 ? n0[mod(x - t, n0.length)] : n0[mod(x + t, n0.length)]));

    const start = profiles();
    const lcm = 96; // lcm(32, 24)
    for (let t = 1; t <= lcm; t++) {
      engine.stepForward();
      const now = profiles();
      expect(now.columns, `columns at step ${t}`).toEqual(transported(start.columns, t));
      expect(now.rows, `rows at step ${t}`).toEqual(transported(start.rows, t));
      if (t % width === 0) expect(now.columns, `columns back at step ${t}`).toEqual(start.columns);
      if (t % height === 0) expect(now.rows, `rows back at step ${t}`).toEqual(start.rows);
    }
  });

  it('bbm-mirror-cavity.json forms an exact period-52 closed 90-degree BBM-CA optical cavity', () => {
    const engine = loadExperimentSnapshot('bbm-mirror-cavity.json');
    expect(engine.getLiveCount()).toBe(50);

    const rev = runReversibilitySelfTest(engine, 104, 'en');
    expect(rev.passed).toBe(true);

    const traj = measureTrajectory(engine, 60, 1, true);
    expect(traj.restored).toBe(true);
    expect(traj.firstRecurrenceStep).toBe(52);
    expect(traj.minLiveCells).toBe(50);
    expect(traj.maxLiveCells).toBe(50);
  });

  it('bbm-interaction-gate.json shifts both colliding 2-cell balls by Delta x = -2 vs isolated runs', () => {
    const gateEngine = loadExperimentSnapshot('bbm-interaction-gate.json');
    expect(gateEngine.getLiveCount()).toBe(4);
    expect(runReversibilitySelfTest(gateEngine, 60, 'en').passed).toBe(true);

    // Ball A alone: (20,20),(22,22) moving SE (+1,+1)
    const aloneA = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    aloneA.setCell(20, 20, 1);
    aloneA.setCell(22, 22, 1);

    // Ball B alone: (22,41),(20,43) moving NE (+1,-1)
    const aloneB = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    aloneB.setCell(22, 41, 1);
    aloneB.setCell(20, 43, 1);

    for (let t = 0; t < 26; t++) {
      gateEngine.stepForward();
      aloneA.stepForward();
      aloneB.stepForward();
    }

    // Isolated trajectories reach (46,46),(48,48) and (48,15),(46,17)
    expect(aloneA.getCell(46, 46)).toBe(1);
    expect(aloneA.getCell(48, 48)).toBe(1);
    expect(aloneB.getCell(48, 15)).toBe(1);
    expect(aloneB.getCell(46, 17)).toBe(1);

    // Colliding interaction gate displaces both exit tracks laterally by Delta x = -2
    expect(gateEngine.getCell(44, 46)).toBe(1);
    expect(gateEngine.getCell(46, 48)).toBe(1);
    expect(gateEngine.getCell(46, 15)).toBe(1);
    expect(gateEngine.getCell(44, 17)).toBe(1);
    expect(gateEngine.getCell(48, 48)).toBe(0);
    expect(gateEngine.getCell(48, 15)).toBe(0);
  });

  it('critters-gliders.json propagates South and North c/2 orthogonal gliders and stays strictly reversible', () => {
    const engine = loadExperimentSnapshot('critters-gliders.json');
    expect(engine.getLiveCount()).toBe(8);
    expect(engine.ruleValidation.isReversible).toBe(true);
    expect(engine.ruleValidation.isParticleConserving).toBe(false);

    // After 12 steps (6 full 2-step cycles at c/2), South glider shifted (0, +6) and North glider shifted (0, -6)
    for (let t = 0; t < 12; t++) {
      engine.stepForward();
    }
    expect(engine.getLiveCount()).toBe(8);
    expect(engine.getCell(20, 22)).toBe(1);
    expect(engine.getCell(23, 22)).toBe(1);
    expect(engine.getCell(21, 24)).toBe(1);
    expect(engine.getCell(22, 24)).toBe(1);

    expect(engine.getCell(40, 40)).toBe(1);
    expect(engine.getCell(43, 40)).toBe(1);
    expect(engine.getCell(41, 41)).toBe(1);
    expect(engine.getCell(42, 41)).toBe(1);

    const rev = runReversibilitySelfTest(engine, 60, 'en');
    expect(rev.passed).toBe(true);
  });

  it('hpp-lattice-gas.json sustains undamped mode-1 standing oscillation while Loschmidt echo scrambles', () => {
    const engine = loadExperimentSnapshot('hpp-lattice-gas.json');
    expect(runReversibilitySelfTest(engine, 64, 'en').passed).toBe(true);

    const diff = measureModeDiffusion(engine, {
      steps: 64,
      sampleEvery: 16,
      trials: 4,
      modeIndex: 1,
      seed: 'hpp-wave-test',
    });
    expect(diff.diffusionCoefficientD).toBe(0);
    const halfPeriod = diff.series.find((s) => s.step === 32);
    const fullPeriod = diff.series.find((s) => s.step === 64);
    expect(halfPeriod?.normalizedAmplitude).toBeLessThan(-0.9);
    expect(fullPeriod?.normalizedAmplitude).toBeGreaterThan(0.9);

    const echo = measureLoschmidtEcho(engine, { steps: 40, sampleEvery: 10, x: 32, y: 32 });
    expect(echo.finalHammingDistance).toBeGreaterThan(100);
  });
});
