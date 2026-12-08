import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import tasksCatalogJson from '../public/benchmarks/tasks.json';
import { replayCommandLog } from '../src/core/commandReplay.ts';
import { evaluateConditionClauses } from '../src/core/conditions.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import {
  BASE_RULE,
  CRITTERS_RULE,
  resolveRuleName,
} from '../src/core/rules.ts';
import {
  type BenchmarkTaskConditionSpec,
  MAX_EDGE_CELL_STEPS,
  type PresetReproduction,
  type SparseReproduction,
  type SubmissionBenchmarkRun,
  buildSubmissionFromEngine,
  estimateSubmissionCellSteps,
  formatSubmissionIssueMarkdown,
  toCommunityIndexEntry,
  verifySubmission,
  recordIdSuffix,
} from '../src/core/submission.ts';
import { type RelayEnv, createRateLimiter, handleRelayRequest } from '../worker/src/index.ts';

const BENCHMARK_TASKS = tasksCatalogJson.tasks as BenchmarkTaskConditionSpec[];

const BASE_ENV: RelayEnv = {
  GITHUB_TOKEN: 'ghp_test_token_only',
  REPO_OWNER: 'mikhashev',
  REPO_NAME: 'neon-margolus-lab',
  ALLOWED_ORIGIN: '*',
  RATE_LIMIT_MAX: '50',
  RATE_LIMIT_WINDOW_SEC: '600',
};

function makeMockGitHubFetch(capturedBodies: string[], nextIssueNumber = 200): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/contents/')) {
      return new Response('Not found', { status: 404 });
    }
    if (typeof init?.body === 'string') {
      capturedBodies.push(init.body);
    }
    return new Response(
      JSON.stringify({
        number: nextIssueNumber,
        html_url: `https://github.com/mikhashev/neon-margolus-lab/issues/${nextIssueNumber}`,
      }),
      { status: 201 },
    );
  };
}

function getTask(taskId: string): BenchmarkTaskConditionSpec {
  const found = BENCHMARK_TASKS.find((t) => t.taskId === taskId);
  if (!found) throw new Error(`Missing task ${taskId}`);
  return found;
}

describe('Declarative Condition Language, CheckableHypothesis & Verifier-Computed Benchmark Outcome (ADR-002)', () => {
  it('computes PASS via verifier clauses on both published community benchmark submissions', () => {
    const hopeRaw = JSON.parse(
      fs.readFileSync(
        path.resolve(
          process.cwd(),
          'public/experiments/community/2026-12-07-hope-agent-benchmark-bbm-4-mirror-optica-7d6dd263.json',
        ),
        'utf8',
      ),
    );
    const hopeRes = verifySubmission(hopeRaw, { benchmarkTasks: BENCHMARK_TASKS });
    expect(hopeRes.valid).toBe(true);
    expect(hopeRes.computedBenchmarkOutcome).toBe('pass');
    expect(hopeRes.submittedBenchmarkOutcome).toBe('pass');
    expect(hopeRes.hypothesisVerdict).toBe('not-assessed');

    const hopeIndex = toCommunityIndexEntry(
      hopeRes.submission!,
      'experiments/community/2026-12-07-hope-agent-benchmark-bbm-4-mirror-optica-7d6dd263.json',
      {
        computedBenchmarkOutcome: hopeRes.computedBenchmarkOutcome,
        hypothesisVerdict: hopeRes.hypothesisVerdict,
      },
    );
    expect(hopeIndex.hypothesisVerdict).toBeUndefined();
    expect(hopeIndex.benchmarkSummary?.outcome).toBe('pass');
    expect(hopeIndex.benchmarkSummary?.submittedOutcome).toBe('pass');
    expect(hopeIndex.benchmarkSummary?.outcomeSource).toBe('verifier');

    const golovaRaw = JSON.parse(
      fs.readFileSync(
        path.resolve(
          process.cwd(),
          'public/experiments/community/2026-12-07-golova-agent-benchmark-full-toroidal-win-241a1326.json',
        ),
        'utf8',
      ),
    );
    const golovaRes = verifySubmission(golovaRaw, { benchmarkTasks: BENCHMARK_TASKS });
    expect(golovaRes.valid).toBe(true);
    expect(golovaRes.computedBenchmarkOutcome).toBe('pass');
    expect(golovaRes.benchmarkOutcomeSource).toBe('verifier');
    expect(golovaRes.submittedBenchmarkOutcome).toBe('pass');

    // Submitted outcome:"fail" on Golova is upgraded by verifier to outcome:"pass", outcomeSource:"verifier"
    const golovaFalseFail = structuredClone(golovaRaw);
    golovaFalseFail.benchmarkRun.outcome = 'fail';
    const falseFailRes = verifySubmission(golovaFalseFail, { benchmarkTasks: BENCHMARK_TASKS });
    expect(falseFailRes.valid).toBe(true);
    expect(falseFailRes.computedBenchmarkOutcome).toBe('pass');
    expect(falseFailRes.benchmarkOutcomeSource).toBe('verifier');
    const falseFailIndex = toCommunityIndexEntry(
      falseFailRes.submission!,
      'experiments/community/golova-fail.json',
      { computedBenchmarkOutcome: falseFailRes.computedBenchmarkOutcome },
    );
    expect(falseFailIndex.benchmarkSummary?.outcome).toBe('pass');
    expect(falseFailIndex.benchmarkSummary?.submittedOutcome).toBe('fail');
    expect(falseFailIndex.benchmarkSummary?.outcomeSource).toBe('verifier');

    // Submitted outcome:"timeout" / "error" are preserved with outcomeSource:"self-reported"
    const golovaTimeout = structuredClone(golovaRaw);
    golovaTimeout.benchmarkRun.outcome = 'timeout';
    const timeoutRes = verifySubmission(golovaTimeout, { benchmarkTasks: BENCHMARK_TASKS });
    expect(timeoutRes.valid).toBe(true);
    expect(timeoutRes.computedBenchmarkOutcome).toBeUndefined();
    expect(timeoutRes.benchmarkOutcomeSource).toBe('self-reported');
    const timeoutIndex = toCommunityIndexEntry(
      timeoutRes.submission!,
      'experiments/community/golova-timeout.json',
      { computedBenchmarkOutcome: timeoutRes.computedBenchmarkOutcome },
    );
    expect(timeoutIndex.benchmarkSummary?.outcome).toBe('timeout');
    expect(timeoutIndex.benchmarkSummary?.submittedOutcome).toBe('timeout');
    expect(timeoutIndex.benchmarkSummary?.outcomeSource).toBe('self-reported');
  });

  it('rejects forged task initialState and downgrades false outcome:"pass" on real task initialState with benchmark-fail label', async () => {
    // 1. ADR-001 Confirmation row 1: forged initialState (1-particle single cell) claiming bbm-cavity-period-v1
    const forgedEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(forgedEngine, 'single', 'cheat-seed', 0);
    forgedEngine.stepForward();

    const forgedInit: PresetReproduction = {
      mode: 'preset',
      width: 64,
      height: 64,
      preset: 'single',
      seed: 'cheat-seed',
      density: 0,
      rule: [...BASE_RULE],
      steps: 0,
    };
    const forgedBundle = buildSubmissionFromEngine(
      forgedEngine,
      { seed: 'cheat-seed', density: 0, preset: 'single', edited: false },
      {
        title: 'Forged cavity single-particle shortcut',
        author: 'cheat-agent',
        authorType: 'agent',
        hypothesis: 'Claiming cavity task pass from a 1-particle lattice instead of the cavity fixture.',
        labVersion: '2.3.0',
        benchmarkRun: {
          taskId: 'bbm-cavity-period-v1',
          taskVersion: '1.0.0',
          taskPrompt: 'Cavity period.',
          seed: 'bench-cavity-v1',
          outcome: 'pass',
          initialState: forgedInit,
          commandLog: [{ command: { op: 'step', count: 1, direction: 1 }, ok: true }],
        },
      },
    );

    const forgedCheck = verifySubmission(forgedBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(forgedCheck.valid).toBe(false);
    expect(forgedCheck.errors.some((e) => e.includes('initialState'))).toBe(true);

    // 2. Real cavity initialState, 1 step forward + 1 step back (no measureTrajectory), claiming outcome:"pass"
    const cavityTask = getTask('bbm-cavity-period-v1');
    const cavityInit = cavityTask.initialState as unknown as SparseReproduction;
    const engine = new MargolusEngine({
      width: cavityInit.width,
      height: cavityInit.height,
      rule: [...cavityInit.rule],
    });
    for (const [x, y] of cavityInit.liveCoords) {
      engine.setCell(x, y, 1);
    }
    const commandLog: SubmissionBenchmarkRun['commandLog'] = [
      { command: { op: 'step', count: 1, direction: 1 }, ok: true },
      { command: { op: 'step', count: 1, direction: -1 }, ok: true },
    ];
    const replay = replayCommandLog(engine, cavityInit.params, commandLog);
    expect(replay.ok).toBe(true);

    const lyingBundle = buildSubmissionFromEngine(replay.engine, replay.params, {
      title: 'Cavity shortcut without recurrence measurement',
      author: 'shortcut-agent',
      authorType: 'agent',
      hypothesis: 'Stepping 1 tick forward and back on the 50-cell optical cavity reproduces t=0 without recurrence proof.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'bbm-cavity-period-v1',
        taskVersion: '1.0.0',
        taskPrompt: 'Cavity period.',
        seed: 'bench-cavity-v1',
        outcome: 'pass',
        initialState: cavityInit,
        commandLog,
      },
    });

    const lyingCheck = verifySubmission(lyingBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(lyingCheck.valid).toBe(true);
    expect(lyingCheck.submittedBenchmarkOutcome).toBe('pass');
    expect(lyingCheck.computedBenchmarkOutcome).toBe('fail');

    const capturedBodies: string[] = [];
    const resp = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: lyingBundle.json }),
      BASE_ENV,
      { fetchImpl: makeMockGitHubFetch(capturedBodies, 201), rateLimiter: createRateLimiter() },
    );
    expect(resp.status).toBe(201);
    const respJson = (await resp.json()) as { computedBenchmarkOutcome?: string };
    expect(respJson.computedBenchmarkOutcome).toBe('fail');
    const issuePayload = JSON.parse(capturedBodies[0]) as { labels: string[] };
    expect(issuePayload.labels).toContain('benchmark-run');
    expect(issuePayload.labels).toContain('benchmark-fail');
  });

  it('computes PASS on bbm-collision-momentum-v1 using runOp measurePhysics and commandLog trackComponents', () => {
    const task = getTask('bbm-collision-momentum-v1');
    const init = task.initialState as unknown as SparseReproduction;
    const engine = new MargolusEngine({ width: init.width, height: init.height, rule: [...init.rule] });
    for (const [x, y] of init.liveCoords) {
      engine.setCell(x, y, 1);
    }

    const commandLog: SubmissionBenchmarkRun['commandLog'] = [
      { command: { op: 'step', count: 26, direction: 1 }, ok: true },
      { command: { op: 'trackComponents', deltaSteps: 8 }, ok: true },
    ];
    const replay = replayCommandLog(engine, init.params, commandLog);
    expect(replay.ok).toBe(true);

    const bundle = buildSubmissionFromEngine(replay.engine, replay.params, {
      title: 'BBM 2-particle collision momentum check',
      author: 'collision-agent',
      authorType: 'agent',
      hypothesis: 'Symmetric two-particle BBM collision preserves 4 live cells and zero vertical canonical/tracked momentum at t=26.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'bbm-collision-momentum-v1',
        taskVersion: '1.0.0',
        taskPrompt: 'Collision momentum.',
        seed: 'bench-collision-v1',
        initialState: init,
        commandLog,
      },
    });

    const check = verifySubmission(bundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);
    expect(check.submittedBenchmarkOutcome).toBeUndefined();
    expect(check.computedBenchmarkOutcome).toBe('pass');
  });

  it('evaluates five-rule-loschmidt-hierarchy-v1 (honest pass, omitted point fail, error/timeout preservation)', () => {
    const task = getTask('five-rule-loschmidt-hierarchy-v1');
    const init = task.initialState as unknown as PresetReproduction;
    const engine = new MargolusEngine({ width: init.width, height: init.height, rule: [...init.rule] });
    applyPreset(engine, init.preset, init.seed, init.density);

    const rules = ['rotation_cw', 'single_rotation', 'bbm', 'critters', 'hpp_gas'] as const;
    const points: Array<[number, number]> = [
      [11, 11],
      [11, 32],
      [11, 53],
      [53, 11],
      [53, 32],
      [53, 53],
    ];

    const honestLog: SubmissionBenchmarkRun['commandLog'] = [];
    for (const r of rules) {
      const meta = resolveRuleName(r)!;
      honestLog.push({ command: { op: 'setRule', rule: [...meta.table] }, ok: true });
      for (const [x, y] of points) {
        honestLog.push({
          command: { op: 'measureLoschmidtEcho', steps: 60, x, y },
          ok: true,
        });
      }
    }
    honestLog.push({ command: { op: 'setRule', rule: [...CRITTERS_RULE] }, ok: true });
    honestLog.push({ command: { op: 'step', count: 60, direction: 1 }, ok: true });

    const honestReplay = replayCommandLog(
      engine,
      { seed: init.seed, density: init.density, preset: init.preset, edited: false },
      honestLog,
    );
    expect(honestReplay.ok).toBe(true);

    const honestBundle = buildSubmissionFromEngine(honestReplay.engine, honestReplay.params, {
      title: 'Five-rule Loschmidt hierarchy full sweep',
      author: 'loschmidt-agent',
      authorType: 'agent',
      hypothesis: 'rotation_cw stays pinned at H=1 while single_rotation remains below 0.75x the minimum of BBM, Critters, and HPP.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'five-rule-loschmidt-hierarchy-v1',
        taskVersion: '2.0.0',
        taskPrompt: 'Loschmidt hierarchy sweep.',
        seed: init.seed,
        initialState: init,
        commandLog: honestLog,
      },
    });

    const honestCheck = verifySubmission(honestBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(honestCheck.errors).toEqual([]);
    expect(honestCheck.valid).toBe(true);
    expect(honestCheck.computedBenchmarkOutcome).toBe('pass');

    // Preserves 'error' and 'timeout' as self-reported rather than attributing them to the verifier
    const errSub = structuredClone(honestBundle.submission);
    errSub.benchmarkRun!.outcome = 'error';
    const errCheck = verifySubmission(errSub, { benchmarkTasks: BENCHMARK_TASKS });
    expect(errCheck.computedBenchmarkOutcome).toBeUndefined();
    expect(errCheck.benchmarkOutcomeSource).toBe('self-reported');
    const errEntry = toCommunityIndexEntry(errCheck.submission!, 'experiments/community/err.json', {
      computedBenchmarkOutcome: errCheck.computedBenchmarkOutcome,
    });
    expect(errEntry.benchmarkSummary?.outcome).toBe('error');
    expect(errEntry.benchmarkSummary?.outcomeSource).toBe('self-reported');

    const timeoutSub = structuredClone(honestBundle.submission);
    timeoutSub.benchmarkRun!.outcome = 'timeout';
    const timeoutCheck = verifySubmission(timeoutSub, { benchmarkTasks: BENCHMARK_TASKS });
    expect(timeoutCheck.computedBenchmarkOutcome).toBeUndefined();
    expect(timeoutCheck.benchmarkOutcomeSource).toBe('self-reported');
    const timeoutEntry = toCommunityIndexEntry(timeoutCheck.submission!, 'experiments/community/to.json', {
      computedBenchmarkOutcome: timeoutCheck.computedBenchmarkOutcome,
    });
    expect(timeoutEntry.benchmarkSummary?.outcome).toBe('timeout');
    expect(timeoutEntry.benchmarkSummary?.outcomeSource).toBe('self-reported');

    // Omitting one perturbation point downgrades outcome:"pass" to computedBenchmarkOutcome:"fail"
    const incompleteLog = honestLog.filter(
      (_, i) => i !== 2, // drop one rotation_cw perturbation point (index 2 = point [11, 32])
    );
    const incompleteReplay = replayCommandLog(
      engine,
      { seed: init.seed, density: init.density, preset: init.preset, edited: false },
      incompleteLog,
    );
    const incompleteBundle = buildSubmissionFromEngine(incompleteReplay.engine, incompleteReplay.params, {
      title: 'Five-rule Loschmidt missing one perturbation point',
      author: 'loschmidt-cheater',
      authorType: 'agent',
      hypothesis: 'Omitting a perturbation point in rotation_cw still reproduces final Critters state.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'five-rule-loschmidt-hierarchy-v1',
        taskVersion: '2.0.0',
        taskPrompt: 'Loschmidt hierarchy sweep.',
        seed: init.seed,
        outcome: 'pass',
        initialState: init,
        commandLog: incompleteLog,
      },
    });
    const incompleteCheck = verifySubmission(incompleteBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(incompleteCheck.valid).toBe(true);
    expect(incompleteCheck.submittedBenchmarkOutcome).toBe('pass');
    expect(incompleteCheck.computedBenchmarkOutcome).toBe('fail');
  });

  it('evaluates bbm-diffusion-caging-v1 (default trials=4 honest pass vs missing 0.35 measurement fail)', () => {
    const task = getTask('bbm-diffusion-caging-v1');
    const init = task.initialState as unknown as PresetReproduction;
    const engine = new MargolusEngine({ width: init.width, height: init.height, rule: [...init.rule] });
    applyPreset(engine, init.preset, init.seed, init.density);

    const honestLog: SubmissionBenchmarkRun['commandLog'] = [
      {
        command: { op: 'measureDiffusion', baseDensity: 0.15, modeIndex: 2, steps: 100, seed: 'bench-diff-low' },
        ok: true,
      },
      {
        command: { op: 'measureDiffusion', baseDensity: 0.35, modeIndex: 2, steps: 100, seed: 'bench-diff-high' },
        ok: true,
      },
      { command: { op: 'step', count: 60, direction: 1 }, ok: true },
    ];
    const honestReplay = replayCommandLog(
      engine,
      { seed: init.seed, density: init.density, preset: init.preset, edited: false },
      honestLog,
    );
    expect(honestReplay.ok).toBe(true);

    const honestBundle = buildSubmissionFromEngine(honestReplay.engine, honestReplay.params, {
      title: 'BBM kinetic caging diffusion verification',
      author: 'diff-agent',
      authorType: 'agent',
      hypothesis: 'Dilute BBM gas (rho=0.15) diffuses strictly faster than denser gas (rho=0.35) with R^2 >= 0.90.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'bbm-diffusion-caging-v1',
        taskVersion: '1.0.0',
        taskPrompt: 'Diffusion caging.',
        seed: init.seed,
        initialState: init,
        commandLog: honestLog,
      },
    });
    const honestCheck = verifySubmission(honestBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(honestCheck.errors).toEqual([]);
    expect(honestCheck.valid).toBe(true);
    expect(honestCheck.computedBenchmarkOutcome).toBe('pass');

    // Missing rho=0.35 probe fails caging clauses even when claiming outcome:"pass"
    const missingLog: SubmissionBenchmarkRun['commandLog'] = [
      honestLog[0],
      { command: { op: 'step', count: 60, direction: 1 }, ok: true },
    ];
    const missingReplay = replayCommandLog(
      engine,
      { seed: init.seed, density: init.density, preset: init.preset, edited: false },
      missingLog,
    );
    const missingBundle = buildSubmissionFromEngine(missingReplay.engine, missingReplay.params, {
      title: 'BBM kinetic caging omitted high density probe',
      author: 'diff-cheater',
      authorType: 'agent',
      hypothesis: 'Only running low density measureDiffusion still lets stepCount=60 reproduce.',
      labVersion: '2.3.0',
      benchmarkRun: {
        taskId: 'bbm-diffusion-caging-v1',
        taskVersion: '1.0.0',
        taskPrompt: 'Diffusion caging.',
        seed: init.seed,
        outcome: 'pass',
        initialState: init,
        commandLog: missingLog,
      },
    });
    const missingCheck = verifySubmission(missingBundle.submission, { benchmarkTasks: BENCHMARK_TASKS });
    expect(missingCheck.valid).toBe(true);
    expect(missingCheck.submittedBenchmarkOutcome).toBe('pass');
    expect(missingCheck.computedBenchmarkOutcome).toBe('fail');
  });

  it('evaluates replay checkableHypothesis (holds vs fails), enforces schema error codes, strict lt/gt, and taskVersion match', async () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'single', 'hyp-test', 0);

    // Passing checkableHypothesis (claimed + runOp)
    const passingBundle = buildSubmissionFromEngine(
      engine,
      { seed: 'hyp-test', density: 0, preset: 'single', edited: false },
      {
        title: 'BBM rule has order 2 and 1 live cell',
        author: 'hyp-author',
        authorType: 'human',
        hypothesis: 'The BBM single-particle lattice has 1 live cell and rule order 2.',
        labVersion: '2.3.0',
        checkableHypothesis: {
          form: 'replay',
          clauses: [
            { source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1 },
            {
              source: { kind: 'runOp', state: 'final', command: { op: 'analyzeRule' } },
              path: 'order',
              op: 'eq',
              value: 2,
            },
          ],
        },
      },
    );
    const passCheck = verifySubmission(passingBundle.submission);
    expect(passCheck.valid).toBe(true);
    expect(passCheck.hypothesisVerdict).toBe('holds');
    const passIndex = toCommunityIndexEntry(passCheck.submission!, 'experiments/community/x.json', {
      hypothesisVerdict: passCheck.hypothesisVerdict,
    });
    expect(passIndex.hypothesisVerdict).toBe('holds');

    // Failing checkableHypothesis still yields valid:true with hypothesisVerdict:"fails" (accepted by relay!)
    const failingSub = structuredClone(passingBundle.submission);
    failingSub.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 42 }],
    };
    // Another block is another record (ADR-002 D6): its id carries the block's suffix
    failingSub.id = failingSub.id.replace(
      /-[0-9a-f]{8}$/,
      `-${recordIdSuffix(failingSub.claimed.stateHash, failingSub.checkableHypothesis)}`,
    );
    const failCheck = verifySubmission(failingSub);
    expect(failCheck.valid).toBe(true);
    expect(failCheck.hypothesisVerdict).toBe('fails');

    const capturedBodies: string[] = [];
    const failRelayResp = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(failingSub),
      }),
      BASE_ENV,
      { fetchImpl: makeMockGitHubFetch(capturedBodies, 202), rateLimiter: createRateLimiter() },
    );
    expect(failRelayResp.status).toBe(201);
    const failRelayJson = (await failRelayResp.json()) as { hypothesisVerdict?: string };
    expect(failRelayJson.hypothesisVerdict).toBe('fails');

    // Forbidden verdict key -> E_HYPOTHESIS_VERDICT_FORBIDDEN (verifySubmission + worker 422)
    const forbiddenSub = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    forbiddenSub.checkableHypothesis = {
      form: 'replay',
      verdict: 'holds',
      clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1 }],
    };
    const forbiddenCheck = verifySubmission(forbiddenSub);
    expect(forbiddenCheck.valid).toBe(false);
    expect(forbiddenCheck.errorCode).toBe('E_HYPOTHESIS_VERDICT_FORBIDDEN');

    const forbiddenRelayResp = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(forbiddenSub),
      }),
      BASE_ENV,
      { fetchImpl: makeMockGitHubFetch([], 203), rateLimiter: createRateLimiter() },
    );
    expect(forbiddenRelayResp.status).toBe(422);
    expect(((await forbiddenRelayResp.json()) as { code?: string }).code).toBe(
      'E_HYPOTHESIS_VERDICT_FORBIDDEN',
    );

    // Unknown metric path & disallowed op -> E_UNKNOWN_CONDITION_METRIC (verifySubmission + worker 422)
    const unknownMetricSub = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    unknownMetricSub.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'nonexistentMetric', op: 'eq', value: 1 }],
    };
    const unknownMetricCheck = verifySubmission(unknownMetricSub);
    expect(unknownMetricCheck.valid).toBe(false);
    expect(unknownMetricCheck.errorCode).toBe('E_UNKNOWN_CONDITION_METRIC');

    const mutatingOpSub = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    mutatingOpSub.checkableHypothesis = {
      form: 'replay',
      clauses: [
        {
          source: { kind: 'runOp', state: 'final', command: { op: 'step', count: 1 } },
          path: 'stepCount',
          op: 'eq',
          value: 1,
        },
      ],
    };
    const mutatingOpCheck = verifySubmission(mutatingOpSub);
    expect(mutatingOpCheck.valid).toBe(false);
    expect(mutatingOpCheck.errorCode).toBe('E_UNKNOWN_CONDITION_METRIC');

    const unknownRelayResp = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(unknownMetricSub),
      }),
      BASE_ENV,
      { fetchImpl: makeMockGitHubFetch([], 204), rateLimiter: createRateLimiter() },
    );
    expect(unknownRelayResp.status).toBe(422);
    expect(((await unknownRelayResp.json()) as { code?: string }).code).toBe(
      'E_UNKNOWN_CONDITION_METRIC',
    );

    // Tolerance bounds -> E_INVALID_CONDITION_SCHEMA
    const tooTightTol = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    tooTightTol.checkableHypothesis = {
      form: 'replay',
      clauses: [
        { source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1, tolerance: 1e-8 },
      ],
    };
    expect(verifySubmission(tooTightTol).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const tooTightEntropyTol = structuredClone(passingBundle.submission) as unknown as Record<
      string,
      unknown
    >;
    tooTightEntropyTol.checkableHypothesis = {
      form: 'replay',
      clauses: [
        {
          source: { kind: 'claimed' },
          path: 'blockEntropyBits',
          op: 'ge',
          value: 0,
          tolerance: 5e-5,
        },
      ],
    };
    expect(verifySubmission(tooTightEntropyTol).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const tooLooseTol = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    tooLooseTol.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1, tolerance: 25 }],
    };
    expect(verifySubmission(tooLooseTol).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    // Relative / per-metric tolerance caps (#200 #2, #211 #2)
    const entropyTooLoose = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    entropyTooLoose.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'blockEntropyBits', op: 'ge', value: 9.9, tolerance: 10 }],
    };
    expect(verifySubmission(entropyTooLoose).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const normalizedMetricTooLoose = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    normalizedMetricTooLoose.checkableHypothesis = {
      form: 'replay',
      clauses: [
        {
          source: { kind: 'runOp', state: 'final', command: { op: 'measureDiffusion', steps: 20, trials: 1 } },
          path: 'rSquared',
          op: 'ge',
          value: 0.9,
          tolerance: 0.5,
        },
      ],
    };
    expect(verifySubmission(normalizedMetricTooLoose).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const normalizedMetricWithinCap = evaluateConditionClauses(
      [
        {
          id: 'entropy_ok',
          source: { kind: 'claimed' },
          path: 'blockEntropyBits',
          op: 'ge',
          value: 0,
          tolerance: 0.01,
        },
      ],
      { recomputed: passCheck.recomputed!, finalEngine: engine },
    );
    expect(normalizedMetricWithinCap.ok).toBe(true);
    expect(normalizedMetricWithinCap.holds).toBe(true);
    expect(normalizedMetricWithinCap.clauseResults[0].tolerance).toBe(0.01);

    const intTooLoose = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    intTooLoose.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1000, tolerance: 0.6 }],
    };
    expect(verifySubmission(intTooLoose).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const intWithinCap = evaluateConditionClauses(
      [{ id: 'live_ok', source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1, tolerance: 0.01 }],
      { recomputed: passCheck.recomputed!, finalEngine: engine },
    );
    expect(intWithinCap.ok).toBe(true);
    expect(intWithinCap.holds).toBe(true);

    // rhsRef tolerance cap enforced after expected value resolution
    const rhsTooLoose = evaluateConditionClauses(
      [
        { id: 'base_cells', source: { kind: 'claimed' }, path: 'liveCells', bindOnly: true },
        {
          id: 'bad_rhs_tol',
          source: { kind: 'claimed' },
          path: 'liveCells',
          op: 'le',
          rhsRef: 'base_cells',
          tolerance: 0.2,
        },
      ],
      { recomputed: passCheck.recomputed!, finalEngine: engine },
    );
    expect(rhsTooLoose.ok).toBe(false);
    expect(rhsTooLoose.code).toBe('E_INVALID_CONDITION_SCHEMA');

    // lt / gt reject explicit tolerance (both clause and aggregate predicate)
    const ltWithTol = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    ltWithTol.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'lt', value: 2, tolerance: 0.001 }],
    };
    expect(verifySubmission(ltWithTol).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    const predLtWithTol = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    predLtWithTol.checkableHypothesis = {
      form: 'replay',
      clauses: [
        {
          source: {
            kind: 'aggregate',
            fn: 'count',
            over: {
              kind: 'commandLog',
              op: 'measureLoschmidtEcho',
              predicate: { op: 'gt', value: 1, tolerance: 0.001 },
            },
          },
          path: 'finalHammingDistance',
          op: 'eq',
          value: 0,
        },
      ],
    };
    expect(verifySubmission(predLtWithTol).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    // Strict lt / gt without tolerance: observed === expected must NOT hold
    const strictCheck = evaluateConditionClauses(
      [
        { source: { kind: 'claimed' }, path: 'liveCells', op: 'lt', value: 1 },
        { source: { kind: 'claimed' }, path: 'liveCells', op: 'gt', value: 1 },
      ],
      { recomputed: passCheck.recomputed!, finalEngine: engine },
    );
    expect(strictCheck.ok).toBe(true);
    expect(strictCheck.holds).toBe(false);
    expect(strictCheck.clauseResults.map((c) => c.holds)).toEqual([false, false]);

    // Unreachable conditions rejected (#200 #5)
    const stateHashClaimed = structuredClone(passingBundle.submission) as unknown as Record<string, unknown>;
    stateHashClaimed.checkableHypothesis = {
      form: 'replay',
      clauses: [{ source: { kind: 'claimed' }, path: 'stateHash', op: 'eq', value: 1 }],
    };
    expect(verifySubmission(stateHashClaimed).errorCode).toBe('E_UNKNOWN_CONDITION_METRIC');

    const countPredWithoutPath = structuredClone(passingBundle.submission) as unknown as Record<
      string,
      unknown
    >;
    countPredWithoutPath.checkableHypothesis = {
      form: 'replay',
      clauses: [
        {
          source: {
            kind: 'aggregate',
            fn: 'count',
            over: { kind: 'commandLog', op: 'getState', predicate: { op: 'eq', value: 1 } },
          },
          op: 'eq',
          value: 0,
        },
      ],
    };
    expect(verifySubmission(countPredWithoutPath).errorCode).toBe('E_INVALID_CONDITION_SCHEMA');

    // runOp state:"initial" billed against benchmarkRun.initialState dimensions (#200 #4)
    const shrinkingEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(shrinkingEngine, 'single', 'shrink-seed', 0);
    const shrinkInitial: PresetReproduction = {
      mode: 'preset',
      width: 512,
      height: 512,
      preset: 'single',
      seed: 'shrink-seed',
      density: 0,
      rule: [...BASE_RULE],
      steps: 0,
    };
    const shrinkBundle = buildSubmissionFromEngine(
      shrinkingEngine,
      { seed: 'shrink-seed', density: 0, preset: 'single', edited: false },
      {
        title: 'Initial 512 shrinking to final 64 budget test',
        author: 'budget-tester',
        authorType: 'agent',
        hypothesis: 'runOp state=initial on 512x512 initial state is billed at 512x512 even when final lattice is 64x64.',
        labVersion: '2.3.0',
        checkableHypothesis: {
          form: 'replay',
          clauses: [
            {
              source: {
                kind: 'runOp',
                state: 'initial',
                command: { op: 'measureTrajectory', steps: 200 },
              },
              path: 'minLiveCells',
              op: 'eq',
              value: 1,
            },
          ],
        },
        benchmarkRun: {
          taskId: 'custom-shrink-task',
          taskPrompt: 'Shrink 512 to 64.',
          seed: 'shrink-seed',
          initialState: shrinkInitial,
          commandLog: [
            { command: { op: 'setField', size: 64, preset: 'single', seed: 'shrink-seed', density: 0 }, ok: true },
          ],
        },
      },
    );
    const shrinkEstimate = estimateSubmissionCellSteps(shrinkBundle.submission);
    expect(shrinkEstimate).not.toBeNull();
    // 512 * 512 * 200 (measureTrajectory restore=true adds 200 or 200*2? 52,428,800+) > 25M edge limit
    expect(shrinkEstimate!).toBeGreaterThan(MAX_EDGE_CELL_STEPS);

    // Nonzero tolerance is rendered in --verify-issue Markdown verdict line (#211 #2)
    const toleratedBundle = buildSubmissionFromEngine(
      engine,
      { seed: 'hyp-test', density: 0, preset: 'single', edited: false },
      {
        title: 'Nonzero tolerance display check',
        author: 'tol-author',
        authorType: 'human',
        hypothesis: 'Block entropy stays close to zero with explicit 0.01 tolerance displayed in CI report.',
        labVersion: '2.3.0',
        checkableHypothesis: {
          form: 'replay',
          clauses: [
            {
              id: 'entropy_tol',
              source: { kind: 'claimed' },
              path: 'blockEntropyBits',
              op: 'ge',
              value: 0,
              tolerance: 0.01,
            },
          ],
        },
      },
    );
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-tol-report-'));
    try {
      const reportFile = path.join(tmpDir, 'report.md');
      execFileSync(
        process.execPath,
        ['scripts/verify-submissions.ts', '--verify-issue', '--report-file', reportFile],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            ISSUE_BODY: formatSubmissionIssueMarkdown(toleratedBundle.submission),
          },
          encoding: 'utf8',
        },
      );
      const report = fs.readFileSync(reportFile, 'utf8');
      expect(report).toContain('entropy_tol=0.0111740 (±0.0100000)');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // taskVersion mismatch against benchmarkTasks is rejected
    const torusTask = getTask('torus-winding-speedometer-v1');
    const torusInit = torusTask.initialState as unknown as PresetReproduction;
    const torusEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(torusEngine, 'single', torusInit.seed, 0);
    const mismatchedVersionBundle = buildSubmissionFromEngine(
      torusEngine,
      { seed: torusInit.seed, density: 0, preset: 'single', edited: false },
      {
        title: 'Spoofed taskVersion check',
        author: 'version-tester',
        authorType: 'agent',
        hypothesis: 'Spoofing taskVersion=99.0.0 on a registered benchmark task must be rejected.',
        labVersion: '2.3.0',
        benchmarkRun: {
          taskId: 'torus-winding-speedometer-v1',
          taskVersion: '99.0.0',
          taskPrompt: 'Track torus winding.',
          seed: torusInit.seed,
          outcome: 'pass',
          initialState: torusInit,
          commandLog: [{ command: { op: 'getState' }, ok: true }],
        },
      },
    );
    const versionMismatchRes = verifySubmission(mismatchedVersionBundle.submission, {
      benchmarkTasks: BENCHMARK_TASKS,
    });
    expect(versionMismatchRes.valid).toBe(false);
    expect(versionMismatchRes.errors.some((e) => e.includes('taskVersion'))).toBe(true);
  });
});
