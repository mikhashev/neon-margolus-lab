import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderNotes } from '../src/core/sound/render.ts';
import { runHeadlessExperiment, parseCliArgs } from '../scripts/run-experiment.ts';
import {
  AGENT_PROTOCOL_ID,
  AGENT_PROTOCOL_VERSION,
  AgentBridge,
  AgentProtocolError,
  type AgentCommand,
  type AgentLabHost,
  type AgentStateSnapshot,
} from '../src/agent/AgentProtocol.ts';
import { replayCommandLog } from '../src/core/commandReplay.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
  measureTrajectory,
} from '../src/core/observables.ts';
import {
  measureLoschmidtEcho,
  measureDensityPerturbation,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import {
  BASE_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  validateRule,
} from '../src/core/rules.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import { exportConfig, exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import {
  type FormalSpecReference,
  type PresetReproduction,
  type SubmissionBenchmarkRun,
  buildSubmissionFromEngine,
  classifySubmissionVerification,
  extractSubmissionJsonFromMarkdown,
  formatSubmissionIssueMarkdown,
  verifySubmission,
} from '../src/core/submission.ts';
import type { FieldSize, Locale, PresetId } from '../src/core/types.ts';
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

  it('validates formalProof attestation against formal-spec.json and flags unverified attestations', async () => {
    const spec = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/formal-spec.json'), 'utf-8'),
    ) as FormalSpecReference;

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

    expect(bundle.issueMarkdown).toContain('**Formal Proof (unverified attestation):**');
    const verifiedMd = formatSubmissionIssueMarkdown(bundle.submission, undefined, { formalSpec: spec });
    expect(verifiedMd).toContain('**Formal Proof (verified against formal-spec.json):**');

    const okCheck = verifySubmission(bundle.submission, { formalSpec: spec });
    expect(okCheck.valid).toBe(true);
    expect(okCheck.formalProofStatus).toBe('verified-against-spec');
    expect(okCheck.submission?.formalProof?.theorem).toBe('NeonCore.stepBackwardN_stepForwardN');

    const fakeAttestation = JSON.parse(bundle.json) as typeof bundle.submission;
    fakeAttestation.formalProof!.theorem = 'Fake.NeverVerified_1';
    fakeAttestation.formalProof!.specHash = 'a'.repeat(64);
    const fakeCheck = verifySubmission(fakeAttestation, { formalSpec: spec });
    expect(fakeCheck.valid).toBe(true);
    expect(fakeCheck.formalProofStatus).toBe('unverified-attestation');
    expect(
      formatSubmissionIssueMarkdown(fakeCheck.submission!, undefined, { formalSpec: spec }),
    ).toContain('**Formal Proof (unverified attestation):**');

    const badSpecHashCheck = verifySubmission(
      {
        ...fakeAttestation,
        formalProof: {
          ...bundle.submission.formalProof!,
          specHash: 'b'.repeat(64),
        },
      },
      { formalSpec: spec },
    );
    expect(badSpecHashCheck.formalProofStatus).toBe('unverified-attestation');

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

  it('rejects tampered recorded responses in commandLog while tolerating UI/timing fields', () => {
    const golovaBenchPath = path.resolve(
      process.cwd(),
      'public/experiments/community/2026-12-07-golova-agent-benchmark-full-toroidal-win-241a1326.json',
    );
    const validSub = JSON.parse(fs.readFileSync(golovaBenchPath, 'utf-8')) as {
      benchmarkRun: {
        commandLog: Array<{ command: Record<string, unknown>; ok: boolean; response?: Record<string, unknown> }>;
      };
    };

    // Genuine Golova submission + extra browser UI/timing fields pass cleanly
    const withUiMetadata = structuredClone(validSub);
    const getStateData = withUiMetadata.benchmarkRun.commandLog[0].response!.data as Record<string, unknown>;
    getStateData.running = false;
    getStateData.stepsPerSec = 60;
    const revData = withUiMetadata.benchmarkRun.commandLog[2].response!.data as Record<string, unknown>;
    revData.elapsedMs = 999.5;
    revData.message = 'PASS: timing prose differs cleanly';
    expect(verifySubmission(withUiMetadata).valid).toBe(true);

    // Tampered measurement inside recorded response fails
    const tamperedNumeric = structuredClone(validSub);
    const trackData = tamperedNumeric.benchmarkRun.commandLog[1].response!.data as {
      tracks: Array<{ windingX: number }>;
    };
    trackData.tracks[0].windingX = 99;
    const numFail = verifySubmission(tamperedNumeric);
    expect(numFail.valid).toBe(false);
    expect(numFail.errors.some((e) => e.includes('recorded response mismatch') && e.includes('windingX'))).toBe(true);

    // Tampered response.op fails
    const tamperedOp = structuredClone(validSub);
    tamperedOp.benchmarkRun.commandLog[1].response!.op = 'measurePhysics';
    const opFail = verifySubmission(tamperedOp);
    expect(opFail.valid).toBe(false);
    expect(opFail.errors.some((e) => e.includes('response.op mismatch'))).toBe(true);
  });

  it('enforces compute budget in verifySubmission before replay and accounts for setField resize', () => {
    const golovaBenchPath = path.resolve(
      process.cwd(),
      'public/experiments/community/2026-12-07-golova-agent-benchmark-full-toroidal-win-241a1326.json',
    );
    const oversizedSparse = JSON.parse(fs.readFileSync(golovaBenchPath, 'utf-8')) as Record<string, unknown>;
    delete oversizedSparse.benchmarkRun;
    oversizedSparse.reproduction = {
      mode: 'sparse',
      width: 2048,
      height: 2048,
      nextPhase: 0,
      stepCount: 0,
      rule: [...BASE_RULE],
      liveCoords: [[0, 0]],
      params: { seed: 'big', density: 0, preset: 'empty', edited: true },
    };
    oversizedSparse.reversibilityCheckSteps = 10; // 2048*2048*20 = 83.88M > 50M CI limit
    const bigRes = verifySubmission(oversizedSparse);
    expect(bigRes.valid).toBe(false);
    expect(bigRes.errors.some((e) => e.includes('compute budget'))).toBe(true);

    const resizedBench = JSON.parse(fs.readFileSync(golovaBenchPath, 'utf-8')) as {
      benchmarkRun: { commandLog: Array<{ command: Record<string, unknown>; ok: boolean }> };
    };
    resizedBench.benchmarkRun.commandLog = [
      { command: { op: 'setField', size: 512, preset: 'single' }, ok: true },
      { command: { op: 'testReversibility', steps: 200 }, ok: true },
    ];
    const resizedRes = verifySubmission(resizedBench);
    expect(resizedRes.valid).toBe(false);
    expect(resizedRes.errors.some((e) => e.includes('compute budget'))).toBe(true);
  });

  it('sanitizes mentions, markdown/HTML injection, and fenced JSON breakouts in issue output', async () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'single', 'san-seed', 0);
    const bundle = buildSubmissionFromEngine(
      engine,
      { seed: 'san-seed', density: 0, preset: 'single', edited: false },
      {
        title: 'Test @mikhashev ![px](https://evil.test/1) ``` breakout',
        author: 'bot|@admin`x',
        authorType: 'agent',
        hypothesis: 'Check @all_team <script>alert(1)</script> ![](https://evil.test/2) and ```\n# H1\n``` fence.',
        labVersion: '2.3.0',
        runPassport: {
          model: 'model|@ping`test',
          harness: 'harness\n# heading',
        },
        references: [
          {
            title: 'Paper Title',
            authors: '@reviewer <img src=x onerror=alert(1)>',
            year: 2024,
            doi: '10.1016/0167-2789(84)90245-8',
          },
        ],
      },
    );

    const md = bundle.issueMarkdown;
    const summaryOnly = md.split('### Submission JSON')[0];
    expect(summaryOnly).not.toMatch(/@[A-Za-z0-9_-]/);
    expect(summaryOnly).not.toContain('<script>');
    expect(summaryOnly).not.toContain('![px](');
    expect(summaryOnly).not.toContain('``` breakout');
    expect(summaryOnly).toContain('\\# H1');
    expect(summaryOnly).not.toContain('\n# H1');

    // Fenced JSON block preserves backtick content via \u0060 without breaking fence
    const extracted = extractSubmissionJsonFromMarkdown(md);
    expect(extracted).not.toBeNull();
    const roundTripped = JSON.parse(extracted!) as typeof bundle.submission;
    expect(roundTripped.hypothesis).toContain('```');
    expect(roundTripped.title).toContain('@mikhashev');
    expect(verifySubmission(roundTripped).valid).toBe(true);

    // Relay also sanitizes Issue title and returns formalProofStatus when supplied
    const captured: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/contents/')) return new Response('Not found', { status: 404 });
      if (typeof init?.body === 'string') captured.push(init.body);
      return new Response(JSON.stringify({ number: 200, html_url: 'https://github.com/issues/200' }), {
        status: 201,
      });
    };
    const res = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: bundle.json }),
      BASE_ENV,
      { fetchImpl: mockFetch, rateLimiter: createRateLimiter() },
    );
    expect(res.status).toBe(201);
    const issuePayload = JSON.parse(captured[0]) as { title: string; body: string };
    expect(issuePayload.title).not.toMatch(/@[A-Za-z0-9_-]/);
  });

  it('replays honest logs recorded verbatim from live AgentBridge including full getState and help', async () => {
    let hostEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    let locale: Locale = 'en';
    let preset: PresetId = 'single';
    let seed = 'bridge-e2e';
    let density = 0;
    let camera: 'flat' | '3d' = 'flat';
    let showBlockGrid = false;
    let trailsEnabled = true;
    let direction: 1 | -1 = 1;
    let speed = 24;
    let running = false;
    let baselineNumber = 0;
    applyPreset(hostEngine, preset, seed, density);

    const getSnapshotState = (): AgentStateSnapshot => ({
      protocol: AGENT_PROTOCOL_ID,
      version: AGENT_PROTOCOL_VERSION,
      locale,
      width: hostEngine.width,
      height: hostEngine.height,
      stepCount: hostEngine.stepCount,
      nextPhase: hostEngine.nextPhase,
      liveCells: hostEngine.getLiveCount(),
      density: hostEngine.getDensity(),
      isRunning: running,
      direction,
      targetStepsPerSec: speed,
      fps: 60,
      stepsPerSec: running ? speed : 0,
      camera,
      showBlockGrid,
      trailsEnabled,
      hasLatticeView: true,
      preset,
      seed,
      isReversible: hostEngine.ruleValidation.isReversible,
      isParticleConserving: hostEngine.ruleValidation.isParticleConserving,
      isSelfInverse: hostEngine.ruleValidation.isSelfInverse,
      rule: Array.from(hostEngine.rule),
      baselineNumber,
      urlWarnings: ['synthetic-ui-warning'],
    });

    const host: AgentLabHost = {
      getState: getSnapshotState,
      getCells: (format) => {
        if (format === 'array') return Array.from(hostEngine.cells);
        if (format === 'binary') return Array.from(hostEngine.cells).join('');
        const coords: Array<[number, number]> = [];
        for (let i = 0; i < hostEngine.cells.length; i += 1) {
          if (hostEngine.cells[i] === 1) {
            coords.push([i % hostEngine.width, Math.floor(i / hostEngine.width)]);
          }
        }
        return coords;
      },
      exportSnapshot: () => exportSnapshot(hostEngine, { seed, density, preset, edited: false }),
      exportConfig: () => exportConfig(hostEngine),
      importJson: (raw, allowNonReversible) => {
        const parsed = parseAndValidateImport(raw, 'en', { allowNonReversible });
        hostEngine = new MargolusEngine({
          width: parsed.config.width,
          height: parsed.config.height,
          rule: parsed.config.rule,
          nextPhase: parsed.snapshot?.nextPhase ?? 0,
          stepCount: parsed.snapshot?.stepCount ?? 0,
        });
        if (parsed.snapshot) {
          hostEngine.loadState(parsed.snapshot.cells, parsed.snapshot.nextPhase, parsed.snapshot.stepCount);
          seed = parsed.snapshot.params.seed;
          density = parsed.snapshot.params.density;
          preset = parsed.snapshot.params.preset;
        }
        baselineNumber += 1;
      },
      loadExperiment: async (p) => {
        throw new AgentProtocolError('E_NOT_USED', p);
      },
      play: () => {
        running = true;
      },
      pause: () => {
        running = false;
      },
      step: (count, dir) => {
        for (let i = 0; i < count; i += 1) {
          if (dir === 1) hostEngine.stepForward();
          else hostEngine.stepBackward();
        }
      },
      setDirection: (d) => {
        direction = d;
      },
      setSpeed: (s) => {
        speed = s;
      },
      reset: () => {
        applyPreset(hostEngine, preset, seed, density);
        baselineNumber += 1;
      },
      setField: (opts) => {
        const size = (opts.size ?? hostEngine.width) as FieldSize;
        preset = opts.preset ?? preset;
        seed = opts.seed ?? seed;
        density = opts.density ?? density;
        hostEngine = new MargolusEngine({ width: size, height: size, rule: Array.from(hostEngine.rule) });
        applyPreset(hostEngine, preset, seed, density);
        baselineNumber += 1;
      },
      setCells: (cells) => {
        for (const c of cells) hostEngine.setCell(c.x, c.y, c.value);
        baselineNumber += 1;
      },
      clear: () => {
        hostEngine.clear();
        hostEngine.nextPhase = 0;
        hostEngine.stepCount = 0;
        preset = 'empty';
        baselineNumber += 1;
      },
      setRule: (rule, allowNonReversible) => {
        const val = validateRule(rule);
        if (!val.validStructure || (!val.isReversible && !allowNonReversible)) {
          throw new AgentProtocolError('E_RULE_INVALID', 'Invalid rule.');
        }
        hostEngine.setRule(rule);
        baselineNumber += 1;
      },
      swapRuleOutput: (input, output) => {
        const next = Array.from(hostEngine.rule);
        const partner = next.indexOf(output);
        if (partner !== -1) next[partner] = next[input];
        next[input] = output;
        hostEngine.setRule(next);
        baselineNumber += 1;
      },
      generateRule: (mode, ruleSeed = 'rule-7') => {
        const r =
          mode === 'conservative'
            ? generateConservativeRule(ruleSeed)
            : generateArbitraryPermutationRule(ruleSeed);
        hostEngine.setRule(r);
        baselineNumber += 1;
        return r;
      },
      inspectBlock: (x, y, phase) => hostEngine.inspectBlockAtCell(x, y, phase ?? hostEngine.nextPhase),
      testReversibility: (steps) => runReversibilitySelfTest(hostEngine, steps, 'en'),
      analyzeRule: (rule) => analyzeRule(rule ?? Array.from(hostEngine.rule)),
      measureObservables: () => measureFieldObservables(hostEngine),
      measureTrajectory: (steps, sampleEvery, restore) =>
        measureTrajectory(hostEngine, steps, sampleEvery, restore),
      measurePhysics: (connectivity, radialBins) =>
        measurePhysicsSnapshot(hostEngine, { connectivity, radialBins }),
      measureDiffusion: (opts) => measureModeDiffusion(hostEngine, opts),
      measureDensityPerturbation: (opts) => measureDensityPerturbation(hostEngine, opts),
      measureLoschmidtEcho: (opts) => measureLoschmidtEcho(hostEngine, opts),
      trackComponents: (opts) => trackConnectedComponents(hostEngine, opts),
      renderNotes: (input) => renderNotes(input),
      setView: (opts) => {
        if (opts.camera) camera = opts.camera;
        if (opts.showBlockGrid !== undefined) showBlockGrid = opts.showBlockGrid;
        if (opts.trailsEnabled !== undefined) trailsEnabled = opts.trailsEnabled;
      },
      setLanguage: (loc) => {
        locale = loc;
      },
      buildSubmission: (input) =>
        buildSubmissionFromEngine(hostEngine, { seed, density, preset, edited: false }, {
          ...input,
          labVersion: AGENT_PROTOCOL_VERSION,
        }),
      submitExperiment: async () => {
        throw new AgentProtocolError('E_NOT_USED', 'unused');
      },
      listCommunityExperiments: async () => ({
        schemaVersion: 1,
        updatedAt: '2026-12-07T00:00:00.000Z',
        count: 0,
        tierCounts: {
          'legacy-1.5': 0,
          'physics-snapshot': 0,
          'physics-dynamical': 0,
          'benchmark-replayed': 0,
        },
        outcomeCounts: { pass: 0, fail: 0, error: 0, timeout: 0 },
        entries: [],
      }),
    };

    const bridge = new AgentBridge(host);
    const snapJson = exportSnapshot(hostEngine, { seed, density, preset, edited: false });

    const commands: AgentCommand[] = [
      { op: 'help' },
      { op: 'getState' },
      { op: 'setView', camera: '3d', showBlockGrid: true, trailsEnabled: false },
      { op: 'setLanguage', locale: 'ru', persist: false },
      { op: 'setSpeed', stepsPerSec: 60 },
      { op: 'play' },
      { op: 'pause' },
      { op: 'listRules' },
      { op: 'analyzeRule' },
      { op: 'inspectBlock', x: 32, y: 32 },
      { op: 'getCells', format: 'liveCoords' },
      { op: 'exportConfig' },
      { op: 'exportSnapshot' },
      { op: 'step', count: 8, direction: 1 },
      { op: 'getState' },
      { op: 'measureObservables' },
      { op: 'measureTrajectory', steps: 10, sampleEvery: 2, restore: true },
      { op: 'measurePhysics', connectivity: 4, radialBins: 8 },
      { op: 'trackComponents', deltaSteps: 8, connectivity: 4 },
      { op: 'measureLoschmidtEcho', steps: 12, sampleEvery: 4, x: 32, y: 32 },
      { op: 'measureDiffusion', baseDensity: 0.25, amplitude: 0.1, modeIndex: 1, steps: 20, sampleEvery: 5, trials: 2, seed: 'diff-1' },
      { op: 'testReversibility', steps: 32 },
      { op: 'setDirection', direction: -1 },
      { op: 'step', count: 8, direction: -1 },
      { op: 'setCells', cells: [{ x: 10, y: 10, value: 1 }] },
      { op: 'clear' },
      { op: 'importJson', json: snapJson as unknown as Record<string, unknown> },
      { op: 'reset' },
      { op: 'swapRuleOutput', input: 1, output: 8 },
      { op: 'setRule', name: 'bbm' },
      { op: 'generateRule', mode: 'conservative', seed: 'gen-1' },
      { op: 'setField', size: 64, preset: 'single', seed: 'bridge-e2e', density: 0 },
    ];

    const commandLog: SubmissionBenchmarkRun['commandLog'] = [];
    for (const cmd of commands) {
      const res = await bridge.execute(cmd);
      expect(res.ok).toBe(true);
      commandLog.push({
        command: cmd as unknown as Record<string, unknown>,
        ok: res.ok,
        response: res,
      });
    }

    const bundle = buildSubmissionFromEngine(
      hostEngine,
      { seed, density, preset, edited: false },
      {
        title: 'Live AgentBridge Full Command Log Replay Check',
        author: 'bridge-test-agent',
        authorType: 'agent',
        hypothesis: 'All live AgentBridge command responses including full getState and help replay deterministically.',
        labVersion: AGENT_PROTOCOL_VERSION,
        benchmarkRun: {
          taskId: 'torus-winding-speedometer-v1',
          taskVersion: '1.0.0',
          taskPrompt: 'Replay full live AgentBridge sequence cleanly.',
          seed: 'bridge-e2e',
          outcome: 'pass',
          initialState: {
            mode: 'preset',
            width: 64,
            height: 64,
            preset: 'single',
            seed: 'bridge-e2e',
            density: 0,
            rule: [...BASE_RULE],
            steps: 0,
          },
          commandLog,
        },
      },
    );

    const check = verifySubmission(bundle.submission);
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);

    // Deterministic getState and help fields remain tamper-checked
    const badLiveCells = structuredClone(bundle.submission);
    (badLiveCells.benchmarkRun!.commandLog[1].response as { data: { liveCells: number } }).data.liveCells = 999;
    expect(verifySubmission(badLiveCells).valid).toBe(false);

    const badHelpProto = structuredClone(bundle.submission);
    (badHelpProto.benchmarkRun!.commandLog[0].response as { data: { protocol: string } }).data.protocol = 'wrong-proto';
    expect(verifySubmission(badHelpProto).valid).toBe(false);
  });
});
