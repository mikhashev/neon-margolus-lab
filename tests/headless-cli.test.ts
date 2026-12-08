import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCliArgs, runHeadlessExperiment } from '../scripts/run-experiment.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import {
  BASE_RULE,
  CRITTERS_RULE,
  HPP_GAS_RULE,
  SINGLE_ROTATION_RULE,
} from '../src/core/rules.ts';
import { verifySubmission } from '../src/core/submission.ts';
import { SimWorkerClient } from '../src/workers/SimWorkerClient.ts';

describe('Phase 1: Headless CLI runner and Web Worker client', () => {
  it('parseCliArgs parses defaults and custom experiment flags accurately', () => {
    const def = parseCliArgs([]);
    expect(def.size).toBe(64);
    expect(def.preset).toBe('cluster');
    expect(def.steps).toBe(0);
    expect(def.restoreTrajectory).toBe(true);

    const custom = parseCliArgs([
      '--size',
      '128',
      '--preset',
      'colliding',
      '--seed',
      'cli-1',
      '--density',
      '0.4',
      '--rule',
      'rotation',
      '--steps',
      '250',
      '--rev-steps',
      '100',
      '--trajectory-steps',
      '20',
      '--sample-every',
      '5',
      '--no-restore',
      '--emit-submission',
      'out/sub.json',
      '--title',
      'Headless Rotation Sweep',
      '--author',
      'cli-agent',
      '--author-type',
      'agent',
      '--hypothesis',
      'Exact order-4 reversibility.',
      '--quiet',
    ]);
    expect(custom.size).toBe(128);
    expect(custom.preset).toBe('colliding');
    expect(custom.seed).toBe('cli-1');
    expect(custom.density).toBe(0.4);
    expect(custom.steps).toBe(250);
    expect(custom.revSteps).toBe(100);
    expect(custom.trajectorySteps).toBe(20);
    expect(custom.sampleEvery).toBe(5);
    expect(custom.restoreTrajectory).toBe(false);
    expect(custom.authorType).toBe('agent');
    expect(custom.quiet).toBe(true);
  });

  it('runHeadlessExperiment reproduces periodic single-particle recurrence and emits verified submissions', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-headless-'));
    const subPath = path.join(tmpDir, 'test-sub.json');

    try {
      // 64x64 single particle recurs identically every 64 steps -> step 64 == step 0 state
      const singleReport = await runHeadlessExperiment(
        parseCliArgs([
          '--size',
          '64',
          '--preset',
          'single',
          '--seed',
          'recur',
          '--steps',
          '64',
          '--rev-steps',
          '64',
          '--quiet',
        ]),
      );
      expect(singleReport.state.stepCount).toBe(64);
      expect(singleReport.state.nextPhase).toBe(0);
      expect(singleReport.state.liveCells).toBe(1);
      expect(singleReport.reversibility?.passed).toBe(true);

      // Rotation rule + trajectory + submission export
      const rotReport = await runHeadlessExperiment(
        parseCliArgs([
          '--size',
          '64',
          '--preset',
          'colliding',
          '--seed',
          'rot-cli',
          '--rule',
          'rotation',
          '--steps',
          '24',
          '--trajectory-steps',
          '12',
          '--sample-every',
          '4',
          '--rev-steps',
          '50',
          '--emit-submission',
          subPath,
          '--title',
          'Headless Collision Order 4',
          '--author',
          'cli-bot',
          '--hypothesis',
          'Order-4 rule conserves colliding particle pair.',
          '--quiet',
        ]),
      );
      expect(rotReport.ruleAnalysis.order).toBe(4);
      expect(rotReport.trajectory?.samples.length).toBeGreaterThanOrEqual(4);
      expect(rotReport.reversibility?.passed).toBe(true);
      expect(rotReport.submission?.outputPath).toBe(subPath);
      expect(fs.existsSync(subPath)).toBe(true);

      const emitted = JSON.parse(fs.readFileSync(subPath, 'utf8'));
      const check = verifySubmission(emitted);
      expect(check.valid).toBe(true);
      expect(check.submission?.claimed.stateHash).toBe(rotReport.state.stateHash);

      // Load back via --in
      const reimported = await runHeadlessExperiment(
        parseCliArgs(['--in', subPath, '--rev-steps', '40', '--quiet']),
      );
      expect(reimported.state.stateHash).toBe(rotReport.state.stateHash);
      expect(reimported.reversibility?.passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes scripts/run-experiment.ts directly under Node CLI and outputs valid JSON', () => {
    const stdout = execFileSync(
      process.execPath,
      [
        path.resolve(process.cwd(), 'scripts/run-experiment.ts'),
        '--size',
        '64',
        '--preset',
        'single',
        '--steps',
        '64',
        '--rev-steps',
        '64',
        '--quiet',
      ],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(stdout) as {
      state: { width: number; stepCount: number; liveCells: number; stateHash: string };
      reversibility: { passed: boolean };
    };
    expect(parsed.state.width).toBe(64);
    expect(parsed.state.stepCount).toBe(64);
    expect(parsed.state.liveCells).toBe(1);
    expect(parsed.state.stateHash).toMatch(/^fnv1a64:/);
    expect(parsed.reversibility.passed).toBe(true);
  });

  it('supports Phase 2 physics flags (--physics, --loschmidt-steps, --diffusion-steps) in CLI and report', async () => {
    const opts = parseCliArgs([
      '--size',
      '64',
      '--preset',
      'random',
      '--seed',
      'cli-phys',
      '--steps',
      '10',
      '--physics',
      '--connectivity',
      '8',
      '--loschmidt-steps',
      '20',
      '--loschmidt-x',
      '4',
      '--loschmidt-y',
      '4',
      '--diffusion-steps',
      '30',
      '--diffusion-trials',
      '2',
      '--quiet',
    ]);
    const report = await runHeadlessExperiment(opts);
    expect(report.physics).toBeDefined();
    expect(report.physics?.components.connectivity).toBe(8);
    expect(
      Math.abs(
        (report.physics?.structureFactor.parsevalMeanS ?? 0) -
          (1 - (report.physics?.structureFactor.density ?? 0)),
      ),
    ).toBeLessThan(1e-5);
    expect(report.loschmidtEcho?.initialPerturbationBits).toBe(1);
    expect(report.loschmidtEcho?.finalHammingDistance).toBeGreaterThan(1);
    expect(report.diffusion?.diffusionCoefficientD).toBeGreaterThan(0);
    expect(report.state.stepCount).toBe(10);
  });

  it('SimWorkerClient falls back safely in non-Worker environments for reversibility, trajectory, and Phase 2 physics', async () => {
    const client = new SimWorkerClient();
    expect(client.isWorkerActive()).toBe(false);

    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'cluster', 'worker-fallback', 0.3);

    const rev = await client.runReversibility(engine, 120, 'en');
    expect(rev.passed).toBe(true);
    expect(engine.stepCount).toBe(0);

    const trajRestore = await client.runTrajectory(engine, 10, 2, true);
    expect(trajRestore.result.restored).toBe(true);
    expect(engine.stepCount).toBe(0);

    const trajAdvance = await client.runTrajectory(engine, 10, 5, false);
    expect(trajAdvance.result.restored).toBe(false);
    expect(trajAdvance.stateAdvanced).toBe(true);
    expect(engine.stepCount).toBe(10);
    expect(engine.nextPhase).toBe(0);

    const phys = await client.runPhysics(engine, 4, 8);
    expect(phys.structureFactor.radialBins.length).toBeGreaterThan(0);
    expect(phys.components.componentCount).toBeGreaterThan(0);

    const diff = await client.runDiffusion(engine, { steps: 30, sampleEvery: 10, trials: 2 });
    expect(diff.diffusionCoefficientD).toBeGreaterThan(0);

    const echo = await client.runLoschmidtEcho(engine, { steps: 20, sampleEvery: 5, x: 8, y: 8 });
    expect(echo.initialPerturbationBits).toBe(1);
    expect(engine.stepCount).toBe(10);

    const singleParticle = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    singleParticle.setCell(10, 10, 1);
    const tracked = await client.runTrackComponents(singleParticle, { deltaSteps: 3, connectivity: 4 });
    expect(tracked.matchedCount).toBe(1);
    expect(tracked.tracks[0].vx).toBe(1);
    expect(tracked.tracks[0].vy).toBe(1);

    client.dispose();
  });

  it('parses Phase 3 canonical rule names in CLI and verifies bbm-mirror-cavity period-52 recurrence + --track-steps', async () => {
    expect(parseCliArgs(['--rule', 'critters']).rule).toEqual([...CRITTERS_RULE]);
    expect(parseCliArgs(['--rule', 'hpp_gas']).rule).toEqual([...HPP_GAS_RULE]);
    expect(parseCliArgs(['--rule', 'single_rotation']).rule).toEqual([...SINGLE_ROTATION_RULE]);

    const initReport = await runHeadlessExperiment(
      parseCliArgs(['--in', 'public/experiments/bbm-mirror-cavity.json', '--quiet']),
    );
    const periodReport = await runHeadlessExperiment(
      parseCliArgs(['--in', 'public/experiments/bbm-mirror-cavity.json', '--steps', '52', '--quiet']),
    );
    expect(periodReport.state.stateHash).toBe(initReport.state.stateHash);
    expect(periodReport.state.liveCells).toBe(50);

    const trackReport = await runHeadlessExperiment(
      parseCliArgs(['--size', '64', '--preset', 'single', '--track-steps', '4', '--quiet']),
    );
    expect(trackReport.componentTracking?.matchedCount).toBe(1);
    expect(trackReport.componentTracking?.tracks[0].vx).toBe(1);
    expect(trackReport.componentTracking?.tracks[0].vy).toBe(1);
  });

  it('CLI --emit-submission enforces hypothesis gate and embeds verified dynamical claims + --ref citations', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-cli-dyn-'));
    const dynPath = path.join(tmpDir, 'dyn-sub.json');

    try {
      // Missing hypothesis rejected identically to HTTP relay
      await expect(
        runHeadlessExperiment(
          parseCliArgs([
            '--size',
            '64',
            '--preset',
            'single',
            '--emit-submission',
            dynPath,
            '--quiet',
          ]),
        ),
      ).rejects.toThrow(/hypothesis/i);

      // Dynamical flags + --ref embed verified tracking, echo, radialBins, and references
      const refJson = JSON.stringify({
        title: 'Physics-like models of computation',
        authors: 'Norman Margolus',
        year: 1984,
        doi: '10.1016/0167-2789(84)90252-5',
        openAlexId: 'W2016397907',
      });
      await runHeadlessExperiment(
        parseCliArgs([
          '--size',
          '64',
          '--preset',
          'single',
          '--track-steps',
          '6',
          '--loschmidt-steps',
          '8',
          '--emit-submission',
          dynPath,
          '--title',
          'CLI Dynamical Claim Study',
          '--hypothesis',
          'Single BBM particle moves diagonally at v=(1,1) with 8-step Loschmidt divergence.',
          '--ref',
          refJson,
          '--quiet',
        ]),
      );

      const emitted = JSON.parse(fs.readFileSync(dynPath, 'utf8'));
      const verified = verifySubmission(emitted);
      expect(verified.valid).toBe(true);
      expect(verified.submission?.claimed.physics?.radialBins?.length).toBe(8);
      expect(verified.submission?.claimed.physics?.tracking?.matchedCount).toBe(1);
      expect(verified.submission?.claimed.physics?.loschmidtEcho?.steps).toBe(8);
      expect(verified.submission?.references?.[0]?.openAlexId).toBe('W2016397907');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exits 2 when the reversibility check fails, and refuses --rule beside --in and out-of-range steps', () => {
    const script = path.resolve(process.cwd(), 'scripts/run-experiment.ts');
    let status: number | null = null;
    try {
      execFileSync(
        process.execPath,
        [script, '--rule', '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,14', '--allow-non-reversible', '--rev-steps', '10', '--quiet'],
        { encoding: 'utf8', stdio: 'pipe' },
      );
      status = 0;
    } catch (err) {
      status = (err as { status: number }).status;
    }
    expect(status).toBe(2);

    expect(() => parseCliArgs(['--in', 'x.json', '--rule', 'bbm'])).toThrow(/cannot be combined with --in/);
    expect(() => parseCliArgs(['--steps', '1000001'])).toThrow(/0\.\.1000000/);
    expect(() => parseCliArgs(['--rev-steps', '20001'])).toThrow(/1\.\.20000/);
  });

  it('omits elapsedMs with --no-timing so two runs give the same bytes', () => {
    const script = path.resolve(process.cwd(), 'scripts/run-experiment.ts');
    const run = () =>
      execFileSync(process.execPath, [script, '--steps', '5', '--quiet', '--no-timing'], { encoding: 'utf8' });
    const first = run();
    expect(first).toBe(run());
    expect(JSON.parse(first)).not.toHaveProperty('elapsedMs');
  });

  it('omits the nested reversibility time too, so --no-timing --rev-steps is byte-stable', () => {
    // Reported by an outside reviewer via Mike (team chat #309): the nested elapsedMs and the
    // time in the PASS message survived --no-timing.
    const script = path.resolve(process.cwd(), 'scripts/run-experiment.ts');
    const args = [script, '--size', '64', '--steps', '5', '--rev-steps', '100', '--quiet', '--no-timing'];
    const run = () => execFileSync(process.execPath, args, { encoding: 'utf8' });
    const first = run();
    expect(first).toBe(run());
    const report = JSON.parse(first) as { reversibility: { passed: boolean; message: string } };
    expect(report.reversibility.passed).toBe(true);
    expect(report.reversibility).not.toHaveProperty('elapsedMs');
    expect(report.reversibility.message).not.toMatch(/ms/);
  });
});
