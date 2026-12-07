import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runHeadlessExperiment, parseCliArgs } from '../scripts/run-experiment.ts';
import { replayCommandLog } from '../src/core/commandReplay.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import {
  type PresetReproduction,
  type SubmissionBenchmarkRun,
  buildSubmissionFromEngine,
  classifySubmissionVerification,
  formatSubmissionIssueMarkdown,
  verifySubmission,
} from '../src/core/submission.ts';
import { type RelayEnv, createRateLimiter, handleRelayRequest } from '../worker/src/index.ts';

const BASE_ENV: RelayEnv = {
  GITHUB_TOKEN: 'ghp_test_token_only',
  REPO_OWNER: 'mikhashev',
  REPO_NAME: 'neon-margolus-lab',
  ALLOWED_ORIGIN: '*',
  RATE_LIMIT_MAX: '20',
  RATE_LIMIT_WINDOW_SEC: '600',
};

describe('Agent Evaluation Polygon: Run Passport, Command Replay & Failure Preservation', () => {
  it('validates self-reported runPassport with full and null/empty fields while rejecting invalid provenance', () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'single', 'passport-seed', 0);

    // Nullable / unknown fields allowed
    const nullableBundle = buildSubmissionFromEngine(
      engine,
      { seed: 'passport-seed', density: 0, preset: 'single', edited: false },
      {
        title: 'Minimal Self-Reported Passport',
        author: 'eval-runner',
        hypothesis: 'Nullable unknown runtime fields validate cleanly on self-reported passports.',
        labVersion: '2.2.0',
        runPassport: {
          model: 'test-model-7b',
          modelRevision: null,
          quantFile: '',
          lora: null,
          controlVector: null,
          inferenceEngine: 'llama.cpp',
          inferenceEngineVersion: null,
          harness: 'custom-eval',
          harnessVersion: null,
          reasoningEffort: null,
          temperature: 0,
          maxTokens: null,
        },
      },
    );
    expect(nullableBundle.submission.runPassport?.provenance).toBe('self-reported');
    expect(nullableBundle.submission.runPassport?.model).toBe('test-model-7b');
    expect(nullableBundle.submission.runPassport?.quantFile).toBe('');
    expect(verifySubmission(nullableBundle.submission).valid).toBe(true);

    // Reject spoofed provenance
    const spoofed = JSON.parse(nullableBundle.json) as {
      runPassport: { provenance: string };
    };
    spoofed.runPassport.provenance = 'attested';
    const spoofRes = verifySubmission(spoofed);
    expect(spoofRes.valid).toBe(false);
    expect(spoofRes.errors.some((e) => e.includes('runPassport.provenance'))).toBe(true);

    // Reject out-of-range temperature / maxTokens
    const badTemp = JSON.parse(nullableBundle.json) as {
      runPassport: { temperature: number; maxTokens: number };
    };
    badTemp.runPassport.temperature = 99;
    badTemp.runPassport.maxTokens = 0;
    const tempRes = verifySubmission(badTemp);
    expect(tempRes.valid).toBe(false);
    expect(tempRes.errors.some((e) => e.includes('runPassport.temperature'))).toBe(true);
    expect(tempRes.errors.some((e) => e.includes('runPassport.maxTokens'))).toBe(true);
  });

  it('replays commandLog deterministically, rejects tampered logs or forbidden meta-ops, and preserves FAIL/ERROR outcomes', () => {
    const initRepro: PresetReproduction = {
      mode: 'preset',
      width: 64,
      height: 64,
      preset: 'single',
      seed: 'bench-torus-single-v1',
      density: 0,
      rule: [...BASE_RULE],
      steps: 0,
    };

    // 1. Passing run: step forward 64 and measure tracking
    const passEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(passEngine, 'single', 'bench-torus-single-v1', 0);
    for (let i = 0; i < 64; i += 1) passEngine.stepForward();

    const passBundle = buildSubmissionFromEngine(
      passEngine,
      { seed: 'bench-torus-single-v1', density: 0, preset: 'single', edited: false },
      {
        title: 'Benchmark Torus Winding PASS',
        author: 'bench-agent',
        authorType: 'agent',
        hypothesis: 'Single BBM particle completes full 64x64 torus orbit in 64 steps with winding (1,1).',
        labVersion: '2.2.0',
        runPassport: {
          model: 'qwen2.5-coder-32b',
          modelRevision: 'rev-1',
          quantFile: 'qwen2.5-coder-32b-q4_k_m.gguf',
          inferenceEngine: 'llama.cpp',
          inferenceEngineVersion: 'b4900',
          harness: 'polygon-harness',
          temperature: 0.1,
          maxTokens: 4096,
        },
        benchmarkRun: {
          taskId: 'torus-winding-speedometer-v1',
          taskVersion: '1.0.0',
          taskPrompt: 'Verify torus winding unwrap across 64 steps.',
          seed: 'bench-torus-single-v1',
          outcome: 'pass',
          initialState: initRepro,
          commandLog: [
            { command: { op: 'trackComponents', deltaSteps: 64 }, ok: true },
            { command: { op: 'step', count: 64 }, ok: true },
          ],
          usage: {
            inputTokens: 900,
            outputTokens: 320,
            totalTokens: 1220,
            wallTimeMs: 1450,
            attempts: 1,
          },
        },
      },
    );
    expect(passBundle.submission.benchmarkRun?.replayVerified).toBe(true);
    expect(classifySubmissionVerification(passBundle.submission).verificationTier).toBe(
      'benchmark-replayed',
    );
    expect(classifySubmissionVerification(passBundle.submission).verifiedLayers).toContain(
      'command-replay',
    );
    expect(verifySubmission(passBundle.submission).valid).toBe(true);
    expect(formatSubmissionIssueMarkdown(passBundle.submission)).toContain('Run Passport (self-reported)');

    // 2. Preserved FAILED benchmark run: agent switches to non-reversible rule and triggers E_NOT_REVERSIBLE on stepBackward
    const failEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(failEngine, 'single', 'bench-fail', 0);
    failEngine.setRule([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14]);
    const failBench: SubmissionBenchmarkRun = {
      taskId: 'bbm-cavity-period-v1',
      taskVersion: '1.0.0',
      taskPrompt: 'Determine period 52 while preserving reversibility.',
      seed: 'bench-fail',
      outcome: 'fail',
      failureReason: 'Agent loaded non-bijective rule and triggered E_NOT_REVERSIBLE on backward step.',
      initialState: {
        mode: 'preset',
        width: 64,
        height: 64,
        preset: 'single',
        seed: 'bench-fail',
        density: 0,
        rule: [...BASE_RULE],
        steps: 0,
      },
      commandLog: [
        {
          command: {
            op: 'setRule',
            rule: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14],
            allowNonReversible: true,
          },
          ok: true,
        },
        {
          command: { op: 'step', count: 1, direction: -1 },
          ok: false,
          code: 'E_NOT_REVERSIBLE',
        },
      ],
      usage: { totalTokens: 610, wallTimeMs: 920, attempts: 1 },
    };
    const failBundle = buildSubmissionFromEngine(
      failEngine,
      { seed: 'bench-fail', density: 0, preset: 'single', edited: false },
      {
        title: 'Benchmark Cavity Attempt',
        author: 'bench-agent',
        authorType: 'agent',
        hypothesis: 'Failed attempt triggered E_NOT_REVERSIBLE after loading non-bijective rule.',
        labVersion: '2.2.0',
        runPassport: { model: 'weak-baseline-model' },
        benchmarkRun: failBench,
      },
    );
    expect(failBundle.submission.id).toContain('-fail-');
    expect(failBundle.submission.benchmarkRun?.outcome).toBe('fail');
    expect(verifySubmission(failBundle.submission).valid).toBe(true);

    // 3. Tamper detection: changing final step count in commandLog breaks replay stateHash match
    const tampered = JSON.parse(passBundle.json) as typeof passBundle.submission;
    tampered.benchmarkRun!.commandLog[1].command = { op: 'step', count: 32 };
    const tamperRes = verifySubmission(tampered);
    expect(tamperRes.valid).toBe(false);
    expect(tamperRes.errors.some((e) => e.includes('stateHash mismatch'))).toBe(true);

    // 4. Reject non-replayable meta op inside commandLog
    const initE = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const badMetaReplay = replayCommandLog(
      initE,
      { seed: 'x', density: 0, preset: 'single', edited: false },
      [{ command: { op: 'loadExperiment', path: 'experiments/bbm-mirror-cavity.json' }, ok: true }],
    );
    expect(badMetaReplay.ok).toBe(false);
    expect(badMetaReplay.errors.some((e) => e.includes('non-replayable operation'))).toBe(true);
  });

  it('relay accepts PASS and FAIL benchmark submissions with appropriate labels and enforces commandLog compute limit', async () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'single', 'relay-bench', 0);

    const failBundle = buildSubmissionFromEngine(
      engine,
      { seed: 'relay-bench', density: 0, preset: 'single', edited: false },
      {
        title: 'Relay Benchmark Fail Trace',
        author: 'eval-bot',
        authorType: 'agent',
        hypothesis: 'Failed benchmark run due to step direction error is preserved via relay.',
        labVersion: '2.2.0',
        runPassport: { model: 'relay-eval-model', temperature: 0 },
        benchmarkRun: {
          taskId: 'torus-winding-speedometer-v1',
          taskPrompt: 'Track 64-step torus winding.',
          seed: 'relay-bench',
          outcome: 'fail',
          failureReason: 'Timed out before executing trackComponents.',
          initialState: {
            mode: 'preset',
            width: 64,
            height: 64,
            preset: 'single',
            seed: 'relay-bench',
            density: 0,
            rule: [...BASE_RULE],
            steps: 0,
          },
          commandLog: [{ command: { op: 'step', count: 999999 }, ok: false, code: 'E_INVALID_COUNT' }],
        },
      },
    );

    const capturedBodies: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/contents/')) return new Response('Not found', { status: 404 });
      if (typeof init?.body === 'string') capturedBodies.push(init.body);
      return new Response(JSON.stringify({ number: 105, html_url: 'https://github.com/issues/105' }), {
        status: 201,
      });
    };

    const res = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: failBundle.json }),
      BASE_ENV,
      { fetchImpl: mockFetch, rateLimiter: createRateLimiter() },
    );
    expect(res.status).toBe(201);
    const issuePayload = JSON.parse(capturedBodies[0]) as { labels: string[]; body: string };
    expect(issuePayload.labels).toContain('benchmark-run');
    expect(issuePayload.labels).toContain('benchmark-fail');
    expect(issuePayload.body).toContain('Run Passport (self-reported)');

    // Excessively heavy commandLog exceeds 25M cell-steps
    const heavyBench = JSON.parse(failBundle.json) as {
      benchmarkRun: {
        initialState: { width: number; height: number };
        commandLog: Array<{ command: Record<string, unknown>; ok: boolean }>;
      };
    };
    heavyBench.benchmarkRun.initialState.width = 512;
    heavyBench.benchmarkRun.initialState.height = 512;
    heavyBench.benchmarkRun.commandLog = [
      { command: { op: 'testReversibility', steps: 200 }, ok: true },
    ];
    const heavyRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(heavyBench),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(heavyRes.status).toBe(422);
    expect(((await heavyRes.json()) as { code: string }).code).toBe('E_COMPUTE_LIMIT');
  });

  it('CLI attaches --model/--quant-file/--benchmark flags and validates all tasks in public/benchmarks/tasks.json', async () => {
    const tasksRaw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/benchmarks/tasks.json'), 'utf8'),
    ) as {
      schemaVersion: number;
      version: string;
      tasks: Array<{
        taskId: string;
        taskVersion: string;
        prompt: string;
        seed: string;
        maxCommandBudget: number;
        initialState: PresetReproduction;
      }>;
    };
    expect(tasksRaw.schemaVersion).toBe(1);
    expect(tasksRaw.tasks.length).toBe(5);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-cli-bench-'));
    const benchPath = path.join(tmpDir, 'bench-run.json');
    const outSubPath = path.join(tmpDir, 'bench-sub.json');

    try {
      const benchPayload: SubmissionBenchmarkRun = {
        taskId: 'torus-winding-speedometer-v1',
        taskVersion: '1.0.0',
        taskPrompt: 'Step 4 times diagonally.',
        seed: 'cli-bench',
        outcome: 'pass',
        initialState: {
          mode: 'preset',
          width: 64,
          height: 64,
          preset: 'single',
          seed: 'cli-bench',
          density: 0,
          rule: [...BASE_RULE],
          steps: 0,
        },
        commandLog: [{ command: { op: 'step', count: 4 }, ok: true }],
      };
      fs.writeFileSync(benchPath, JSON.stringify(benchPayload), 'utf8');

      await runHeadlessExperiment(
        parseCliArgs([
          '--size',
          '64',
          '--preset',
          'single',
          '--seed',
          'cli-bench',
          '--steps',
          '4',
          '--emit-submission',
          outSubPath,
          '--title',
          'CLI Passport Benchmark Study',
          '--hypothesis',
          'Single BBM particle moves 4 cells diagonally across 4 steps with zero mismatch.',
          '--model',
          'cli-test-model',
          '--quant-file',
          'test-q4_k_m.gguf',
          '--engine',
          'llama.cpp',
          '--temperature',
          '0.2',
          '--max-tokens',
          '4096',
          '--benchmark',
          benchPath,
          '--quiet',
        ]),
      );

      const emitted = JSON.parse(fs.readFileSync(outSubPath, 'utf8'));
      const check = verifySubmission(emitted);
      expect(check.valid).toBe(true);
      expect(check.submission?.runPassport?.provenance).toBe('self-reported');
      expect(check.submission?.runPassport?.model).toBe('cli-test-model');
      expect(check.submission?.runPassport?.quantFile).toBe('test-q4_k_m.gguf');
      expect(check.submission?.benchmarkRun?.replayVerified).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates formalProof attestation metadata and rejects malformed specHash or theorem names', () => {
    const spec = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/formal-spec.json'), 'utf-8'),
    ) as { formalSpecHash: string; leanVersion: string };

    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'single', 'fp-seed', 0);
    const bundle = buildSubmissionFromEngine(
      engine,
      { seed: 'fp-seed', density: 0, preset: 'single', edited: false },
      {
        title: 'Formal Attested BBM Step Check',
        author: 'lean-agent',
        authorType: 'agent',
        hypothesis: 'BBM-CA reversible step preserves liveCount and reverses over all even torus sizes.',
        labVersion: '2.3.0',
        formalProof: {
          theorem: 'NeonCore.stepBackwardN_stepForwardN',
          specHash: spec.formalSpecHash,
          leanVersion: spec.leanVersion,
          axiomsVerified: true,
          proofUrl: 'https://mikhashev.github.io/neon-margolus-lab/formal-spec.json',
        },
      },
    );

    expect(bundle.issueMarkdown).toContain('**Formal Proof:**');
    const okCheck = verifySubmission(bundle.submission);
    expect(okCheck.valid).toBe(true);
    expect(okCheck.submission?.formalProof?.theorem).toBe('NeonCore.stepBackwardN_stepForwardN');

    const bad = JSON.parse(bundle.json) as {
      formalProof: { specHash: string; axiomsVerified: unknown; proofUrl: string };
    };
    bad.formalProof.specHash = 'not-a-sha256';
    bad.formalProof.axiomsVerified = 'yes';
    bad.formalProof.proofUrl = 'http://insecure.example.com/';
    const badCheck = verifySubmission(bad);
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.some((e) => e.includes('formalProof.specHash'))).toBe(true);
    expect(badCheck.errors.some((e) => e.includes('formalProof.axiomsVerified'))).toBe(true);
    expect(badCheck.errors.some((e) => e.includes('formalProof.proofUrl'))).toBe(true);
  });
});
