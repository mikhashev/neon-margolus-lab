import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { MargolusEngine } from '../src/core/engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
  measureTrajectory,
} from '../src/core/observables.ts';
import {
  measureLoschmidtEcho,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import { BASE_RULE, resolveRuleName, validateRule } from '../src/core/rules.ts';
import { parseAndValidateImport } from '../src/core/serialization.ts';
import { LAB_VERSION } from '../src/core/version.ts';
import {
  buildSubmissionFromEngine,
  computeStateHash,
  type SubmissionAuthorType,
  type SubmissionBenchmarkRun,
  type SubmissionFormalProof,
  type SubmissionPhysicsOptions,
  type SubmissionReference,
  type SubmissionRunPassportInput,
  validateReferences,
  verifySubmission,
} from '../src/core/submission.ts';
import type {
  ComponentTrackingResult,
  FieldObservables,
  FieldSize,
  LoschmidtEchoResult,
  ModeDiffusionResult,
  Phase,
  PhysicsSnapshotResult,
  PresetId,
  ReversibilityTestResult,
  RuleAlgebraAnalysis,
  SnapshotParams,
  TrajectoryResult,
} from '../src/core/types.ts';

const VALID_SIZES = new Set<number>([64, 128, 256, 512]);
const VALID_PRESETS = new Set<PresetId>(['single', 'colliding', 'cluster', 'random', 'empty']);

export interface HeadlessRunOptions {
  help: boolean;
  inputPath: string | null;
  size: FieldSize;
  preset: PresetId;
  seed: string;
  density: number;
  rule: number[];
  allowNonReversible: boolean;
  steps: number;
  trajectorySteps: number | null;
  sampleEvery: number;
  restoreTrajectory: boolean;
  revSteps: number | null;
  physics: boolean;
  connectivity: 4 | 8;
  trackSteps: number | null;
  loschmidtSteps: number | null;
  loschmidtX: number | undefined;
  loschmidtY: number | undefined;
  diffusionSteps: number | null;
  diffusionTrials: number;
  diffusionMode: 1 | 2 | 4;
  diffusionDensity: number;
  diffusionAmplitude: number | undefined;
  outPath: string | null;
  emitSubmissionPath: string | null;
  title: string | null;
  author: string;
  authorType: SubmissionAuthorType;
  hypothesis: string | null;
  references: SubmissionReference[];
  runPassport: SubmissionRunPassportInput | null;
  benchmarkRun: SubmissionBenchmarkRun | null;
  formalProof: SubmissionFormalProof | null;
  submissionRevSteps: number;
  submit: boolean;
  relayUrl: string | null;
  quiet: boolean;
  /** Omit `elapsedMs` so the JSON report is byte-stable across runs. */
  noTiming: boolean;
}

export interface HeadlessRunReport {
  config: {
    width: number;
    height: number;
    preset: PresetId;
    seed: string;
    density: number;
    rule: number[];
    steps: number;
    inputPath: string | null;
  };
  elapsedMs?: number;
  state: {
    width: number;
    height: number;
    stepCount: number;
    nextPhase: Phase;
    liveCells: number;
    density: number;
    stateHash: string;
  };
  ruleAnalysis: RuleAlgebraAnalysis;
  observables: FieldObservables;
  /** With `--no-timing`, `elapsedMs` is absent and `message` carries no time. */
  reversibility?: Omit<ReversibilityTestResult, 'elapsedMs'> & { elapsedMs?: number };
  trajectory?: TrajectoryResult;
  physics?: PhysicsSnapshotResult;
  componentTracking?: ComponentTrackingResult;
  loschmidtEcho?: LoschmidtEchoResult;
  diffusion?: ModeDiffusionResult;
  submission?: {
    id: string;
    filename: string;
    mode: string;
    stateHash: string;
    outputPath: string | null;
  };
  relayResult?: unknown;
}

/**
 * The reversibility result without its wall-clock time: `--no-timing` promises a byte-stable
 * report, and the nested `elapsedMs` and the time in the English PASS message broke it.
 */
export function withoutTiming(
  result: ReversibilityTestResult,
): Omit<ReversibilityTestResult, 'elapsedMs'> {
  const { elapsedMs: _elapsedMs, ...rest } = result;
  return { ...rest, message: rest.message.replace(/ in \d+(?:\.\d+)? ms\.$/, '.') };
}

export function formatCliHelp(): string {
  return [
    'Neon Margolus Lab — Headless Node CLI Runner',
    '',
    'Usage:',
    '  npm run sim -- [options]',
    '  node scripts/run-experiment.ts [options]',
    '',
    'Options:',
    '  -h, --help                     Show this help text',
    '  --in <path>                    Load initial snapshot, config, or submission JSON (not with --rule)',
    '  --size <64|128|256|512>        Torus size (default: 64)',
    '  --preset <name>                single|colliding|cluster|random|empty (default: cluster)',
    '  --seed <string>                Deterministic PRNG seed (default: neon-2026)',
    '  --density <0..1>               Fill density for random/cluster (default: 0.35)',
    '  --rule <name|16ints>           bbm|base|rotation_cw|critters|hpp_gas|single_rotation or 16 ints (default: base)',
    '  --allow-non-reversible         Permit non-bijective rules',
    '  --steps <0..1000000>           Forward simulation steps before measuring (default: 0)',
    '  --trajectory-steps <int >= 1>  Measure multi-step trajectory observables',
    '  --sample-every <int >= 1>      Trajectory sampling interval (default: 1)',
    '  --no-restore                   Keep final stepped state after trajectory measurement',
    '  --rev-steps <1..20000>         Run N-step forward+backward reversibility check (exit 2 if it fails)',
    '  --physics                      Compute S(k) structure factor, momentum, components',
    '  --connectivity <4|8>           Component connectivity (default: 4)',
    '  --track-steps <1..64>          Track equal-mass toroidal components across delta steps',
    '  --loschmidt-steps <1..2000>    Run 1-bit Loschmidt echo damage-spreading test',
    '  --loschmidt-x <int>            Perturbation X coordinate (default: width/2)',
    '  --loschmidt-y <int>            Perturbation Y coordinate (default: height/2)',
    '  --diffusion-steps <10..2000>   Estimate diffusion D via Fourier mode relaxation',
    '  --diffusion-trials <1..16>     Ensemble trials for diffusion (default: 4)',
    '  --diffusion-mode <1|2|4>       Cosine harmonic wavevector index (default: 1)',
    '  --diffusion-density <float>    Mean background density 0.05..0.95 (default: 0.25)',
    '  --diffusion-amplitude <float>  Initial mode modulation amplitude >= 0.01',
    '  --out <path>                   Write report JSON to file instead of stdout',
    '  --emit-submission <path>       Package and verify submission JSON to file',
    '  --title <string>               Submission title (3..120 chars)',
    '  --author <string>              Submission author/handle (default: headless-cli)',
    '  --author-type <human|agent>    Submission authorType (default: agent)',
    '  --hypothesis <string>          Scientific hypothesis statement (required >=15 chars on submit)',
    '  --ref <json>                   Add citation JSON {title,authors,year,doi?,openAlexId?,url?} (repeatable)',
    '  --passport <json|file>         Attach self-reported runPassport JSON or path to file',
    '  --benchmark <json|file>        Attach replay-verified benchmarkRun JSON or path to file',
    '  --model <string>               Passport shorthand: model name',
    '  --model-revision <string>      Passport shorthand: model commit/tag/revision',
    '  --quant-file <string>          Passport shorthand: GGUF/quant filename',
    '  --lora <string>                Passport shorthand: LoRA adapter identifier',
    '  --control-vector <string>      Passport shorthand: control vector identifier',
    '  --engine <string>              Passport shorthand: inference engine name',
    '  --engine-version <string>      Passport shorthand: inference engine version',
    '  --harness <string>             Passport shorthand: agent harness name',
    '  --harness-version <string>     Passport shorthand: agent harness version',
    '  --reasoning-effort <string>    Passport shorthand: reasoning effort level',
    '  --temperature <float>          Passport shorthand: sampling temperature (0..5)',
    '  --max-tokens <int>             Passport shorthand: max token limit',
    '  --formal-proof <json|file>     Lean 4 formalProof attestation object or JSON file',
    '  --submission-rev-steps <1..2000> Reversibility check horizon in submission (default: 100)',
    '  --submit                       POST built submission directly to relay',
    '  --relay <url>                  Override relay base URL (defaults to public/relay-config.json)',
    '  --quiet                        Suppress stderr timing log',
    '  --no-timing                    Omit elapsedMs so the JSON report is byte-stable',
    '',
  ].join('\n');
}

function parseRuleArg(raw: string): number[] {
  const canonical = resolveRuleName(raw);
  if (canonical) return [...canonical.table];
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'critters-toy') return [...BASE_RULE];
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s));
  const check = validateRule(parts);
  if (!check.validStructure) {
    throw new Error(
      check.errors[0] ??
        'Invalid --rule table (expected bbm/base, rotation_cw/rotation, critters, hpp_gas/hpp, single_rotation, or 16 ints 0..15).',
    );
  }
  return parts;
}

function readNextValue(argv: string[], index: number, flag: string): string {
  const val = argv[index + 1];
  if (val === undefined) {
    throw new Error(`Missing value after ${flag}.`);
  }
  return val;
}

function readJsonArgOrFile(raw: string, flagName: string): unknown {
  const trimmed = raw.trim();
  let text = trimmed;
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    const resolved = path.resolve(trimmed);
    if (!fs.existsSync(resolved)) {
      throw new Error(`${flagName}: path "${trimmed}" does not exist and value is not inline JSON.`);
    }
    text = fs.readFileSync(resolved, 'utf8');
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid JSON for ${flagName}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Upper bounds of the step options: the protocol's `testReversibility` limit, and a sane ceiling. */
export const MAX_CLI_STEPS = 1_000_000;
export const MAX_CLI_REV_STEPS = 20_000;

export function parseCliArgs(argv: string[]): HeadlessRunOptions {
  const opts: HeadlessRunOptions = {
    help: false,
    inputPath: null,
    size: 64,
    preset: 'cluster',
    seed: 'neon-2026',
    density: 0.35,
    rule: [...BASE_RULE],
    allowNonReversible: false,
    steps: 0,
    trajectorySteps: null,
    sampleEvery: 1,
    restoreTrajectory: true,
    revSteps: null,
    physics: false,
    connectivity: 4,
    trackSteps: null,
    loschmidtSteps: null,
    loschmidtX: undefined,
    loschmidtY: undefined,
    diffusionSteps: null,
    diffusionTrials: 4,
    diffusionMode: 1,
    diffusionDensity: 0.25,
    diffusionAmplitude: undefined,
    outPath: null,
    emitSubmissionPath: null,
    title: null,
    author: 'headless-cli',
    authorType: 'agent',
    hypothesis: null,
    references: [],
    runPassport: null,
    benchmarkRun: null,
    formalProof: null,
    submissionRevSteps: 100,
    submit: false,
    relayUrl: null,
    quiet: false,
    noTiming: false,
  };
  let ruleGiven = false;
  const passportShorthand: Partial<SubmissionRunPassportInput> = {};
  let hasPassportShorthand = false;
  const ensurePassportShorthand = (): Partial<SubmissionRunPassportInput> => {
    hasPassportShorthand = true;
    return passportShorthand;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') continue;
    if (token === '--help' || token === '-h') {
      opts.help = true;
      continue;
    }
    if (token === '--allow-non-reversible') {
      opts.allowNonReversible = true;
      continue;
    }
    if (token === '--no-restore') {
      opts.restoreTrajectory = false;
      continue;
    }
    if (token === '--submit') {
      opts.submit = true;
      continue;
    }
    if (token === '--quiet') {
      opts.quiet = true;
      continue;
    }
    if (token === '--no-timing') {
      opts.noTiming = true;
      continue;
    }
    if (token === '--physics') {
      opts.physics = true;
      continue;
    }

    const val = readNextValue(argv, i, token);
    i += 1;

    switch (token) {
      case '--in':
        opts.inputPath = val;
        break;
      case '--size': {
        const n = Number(val);
        if (!Number.isInteger(n) || !VALID_SIZES.has(n)) {
          throw new Error(`Invalid --size "${val}". Allowed: 64, 128, 256, 512.`);
        }
        opts.size = n as FieldSize;
        break;
      }
      case '--preset': {
        if (!VALID_PRESETS.has(val as PresetId)) {
          throw new Error(`Invalid --preset "${val}". Allowed: single, colliding, cluster, random, empty.`);
        }
        opts.preset = val as PresetId;
        break;
      }
      case '--seed': {
        if (val.trim().length === 0) {
          throw new Error('--seed must not be empty.');
        }
        opts.seed = val.trim();
        break;
      }
      case '--density': {
        const d = Number(val);
        if (!Number.isFinite(d) || d < 0 || d > 1) {
          throw new Error(`Invalid --density "${val}" (expected 0..1).`);
        }
        opts.density = d;
        break;
      }
      case '--rule':
        opts.rule = parseRuleArg(val);
        ruleGiven = true;
        break;
      case '--steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 0 || n > MAX_CLI_STEPS) {
          throw new Error(`Invalid --steps "${val}" (expected integer 0..${MAX_CLI_STEPS}).`);
        }
        opts.steps = n;
        break;
      }
      case '--trajectory-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1) {
          throw new Error(`Invalid --trajectory-steps "${val}" (expected integer >= 1).`);
        }
        opts.trajectorySteps = n;
        break;
      }
      case '--sample-every': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1) {
          throw new Error(`Invalid --sample-every "${val}" (expected integer >= 1).`);
        }
        opts.sampleEvery = n;
        break;
      }
      case '--rev-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > MAX_CLI_REV_STEPS) {
          throw new Error(`Invalid --rev-steps "${val}" (expected integer 1..${MAX_CLI_REV_STEPS}).`);
        }
        opts.revSteps = n;
        break;
      }
      case '--connectivity': {
        const c = Number(val);
        if (c !== 4 && c !== 8) {
          throw new Error(`Invalid --connectivity "${val}" (expected 4 or 8).`);
        }
        opts.connectivity = c;
        opts.physics = true;
        break;
      }
      case '--track-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > 64) {
          throw new Error(`Invalid --track-steps "${val}" (expected integer 1..64).`);
        }
        opts.trackSteps = n;
        break;
      }
      case '--loschmidt-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > 2000) {
          throw new Error(`Invalid --loschmidt-steps "${val}" (expected integer 1..2000).`);
        }
        opts.loschmidtSteps = n;
        break;
      }
      case '--loschmidt-x': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --loschmidt-x "${val}" (expected non-negative integer).`);
        }
        opts.loschmidtX = n;
        break;
      }
      case '--loschmidt-y': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 0) {
          throw new Error(`Invalid --loschmidt-y "${val}" (expected non-negative integer).`);
        }
        opts.loschmidtY = n;
        break;
      }
      case '--diffusion-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 10 || n > 2000) {
          throw new Error(`Invalid --diffusion-steps "${val}" (expected integer 10..2000).`);
        }
        opts.diffusionSteps = n;
        break;
      }
      case '--diffusion-trials': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > 16) {
          throw new Error(`Invalid --diffusion-trials "${val}" (expected integer 1..16).`);
        }
        opts.diffusionTrials = n;
        break;
      }
      case '--diffusion-mode': {
        const m = Number(val);
        if (m !== 1 && m !== 2 && m !== 4) {
          throw new Error(`Invalid --diffusion-mode "${val}" (expected 1, 2, or 4).`);
        }
        opts.diffusionMode = m;
        break;
      }
      case '--diffusion-density': {
        const d = Number(val);
        if (!Number.isFinite(d) || d < 0.05 || d > 0.95) {
          throw new Error(`Invalid --diffusion-density "${val}" (expected 0.05..0.95).`);
        }
        opts.diffusionDensity = d;
        break;
      }
      case '--diffusion-amplitude': {
        const a = Number(val);
        if (!Number.isFinite(a) || a < 0.01 || a > 0.45) {
          throw new Error(`Invalid --diffusion-amplitude "${val}" (expected 0.01..0.45).`);
        }
        opts.diffusionAmplitude = a;
        break;
      }
      case '--out':
        opts.outPath = val;
        break;
      case '--emit-submission':
        opts.emitSubmissionPath = val;
        break;
      case '--title':
        opts.title = val;
        break;
      case '--author':
        opts.author = val;
        break;
      case '--author-type':
        if (val !== 'human' && val !== 'agent') {
          throw new Error(`Invalid --author-type "${val}" (expected human or agent).`);
        }
        opts.authorType = val;
        break;
      case '--hypothesis':
        opts.hypothesis = val;
        break;
      case '--ref': {
        let parsedRef: unknown;
        try {
          parsedRef = JSON.parse(val);
        } catch (err) {
          throw new Error(`Invalid JSON for --ref: ${err instanceof Error ? err.message : String(err)}`);
        }
        const refErrors: string[] = [];
        const validated = validateReferences([parsedRef], refErrors);
        if (refErrors.length > 0 || !validated || validated.length === 0) {
          throw new Error(`Invalid --ref object: ${refErrors.join(' ')}`);
        }
        opts.references.push(validated[0]);
        break;
      }
      case '--passport': {
        const parsed = readJsonArgOrFile(val, '--passport');
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('--passport must be a JSON object.');
        }
        opts.runPassport = {
          ...(parsed as SubmissionRunPassportInput),
          provenance: 'self-reported',
        };
        break;
      }
      case '--benchmark': {
        const parsed = readJsonArgOrFile(val, '--benchmark');
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('--benchmark must be a JSON object.');
        }
        opts.benchmarkRun = parsed as SubmissionBenchmarkRun;
        break;
      }
      case '--formal-proof': {
        const parsed = readJsonArgOrFile(val, '--formal-proof');
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('--formal-proof must be a JSON object.');
        }
        opts.formalProof = parsed as SubmissionFormalProof;
        break;
      }
      case '--model':
        ensurePassportShorthand().model = val;
        break;
      case '--model-revision':
        ensurePassportShorthand().modelRevision = val;
        break;
      case '--quant-file':
        ensurePassportShorthand().quantFile = val;
        break;
      case '--lora':
        ensurePassportShorthand().lora = val;
        break;
      case '--control-vector':
        ensurePassportShorthand().controlVector = val;
        break;
      case '--engine':
        ensurePassportShorthand().inferenceEngine = val;
        break;
      case '--engine-version':
        ensurePassportShorthand().inferenceEngineVersion = val;
        break;
      case '--harness':
        ensurePassportShorthand().harness = val;
        break;
      case '--harness-version':
        ensurePassportShorthand().harnessVersion = val;
        break;
      case '--reasoning-effort':
        ensurePassportShorthand().reasoningEffort = val;
        break;
      case '--temperature': {
        const t = Number(val);
        if (!Number.isFinite(t) || t < 0 || t > 5) {
          throw new Error(`Invalid --temperature "${val}" (expected finite 0..5).`);
        }
        ensurePassportShorthand().temperature = t;
        break;
      }
      case '--max-tokens': {
        const m = Number(val);
        if (!Number.isInteger(m) || m < 1 || m > 10_000_000) {
          throw new Error(`Invalid --max-tokens "${val}" (expected integer 1..10000000).`);
        }
        ensurePassportShorthand().maxTokens = m;
        break;
      }
      case '--submission-rev-steps': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > 2000) {
          throw new Error(`Invalid --submission-rev-steps "${val}" (expected integer 1..2000).`);
        }
        opts.submissionRevSteps = n;
        break;
      }
      case '--relay':
        opts.relayUrl = val.trim().replace(/\/+$/, '');
        break;
      default:
        throw new Error(`Unknown CLI flag "${token}". Pass --help for usage.`);
    }
  }

  if (opts.trajectorySteps !== null && opts.sampleEvery > opts.trajectorySteps) {
    throw new Error(`--sample-every (${opts.sampleEvery}) cannot exceed --trajectory-steps (${opts.trajectorySteps}).`);
  }

  if (ruleGiven && opts.inputPath) {
    // The input document carries its own rule; a --rule beside it used to be dropped without a word.
    throw new Error('--rule cannot be combined with --in: the input document carries its own rule.');
  }

  if (hasPassportShorthand) {
    opts.runPassport = {
      ...(opts.runPassport ?? {}),
      ...passportShorthand,
      provenance: 'self-reported',
    };
  }

  return opts;
}

function readLabVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? LAB_VERSION;
  } catch {
    return LAB_VERSION;
  }
}

function resolveRelayUrl(explicitUrl: string | null): string {
  if (explicitUrl) return explicitUrl;
  const cfgPath = path.resolve(process.cwd(), 'public', 'relay-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { relayUrl?: unknown };
    if (typeof parsed.relayUrl === 'string' && parsed.relayUrl.trim().length > 0) {
      return parsed.relayUrl.trim().replace(/\/+$/, '');
    }
  }
  throw new Error('No relay URL configured. Pass --relay <url> or set public/relay-config.json.');
}

export async function runHeadlessExperiment(opts: HeadlessRunOptions): Promise<HeadlessRunReport> {
  const startedAt = performance.now();

  let engine: MargolusEngine;
  let params: SnapshotParams;

  if (opts.inputPath) {
    const raw = fs.readFileSync(path.resolve(opts.inputPath), 'utf8');
    const parsed = parseAndValidateImport(raw, 'en', {
      allowNonReversible: opts.allowNonReversible,
    });
    engine = new MargolusEngine({
      width: parsed.config.width,
      height: parsed.config.height,
      rule: parsed.config.rule,
      nextPhase: parsed.snapshot ? parsed.snapshot.nextPhase : 0,
      stepCount: parsed.snapshot ? parsed.snapshot.stepCount : 0,
    });
    if (parsed.snapshot) {
      engine.loadState(parsed.snapshot.cells, parsed.snapshot.nextPhase, parsed.snapshot.stepCount);
      params = { ...parsed.snapshot.params };
    } else {
      params = {
        seed: opts.seed,
        density: opts.density,
        preset: opts.preset,
        edited: false,
      };
      applyPreset(engine, params.preset, params.seed, params.density);
    }
  } else {
    const ruleCheck = validateRule(opts.rule);
    if (!ruleCheck.isReversible && !opts.allowNonReversible) {
      throw new Error('Non-reversible rule rejected without --allow-non-reversible.');
    }
    engine = new MargolusEngine({
      width: opts.size,
      height: opts.size,
      rule: opts.rule,
    });
    params = {
      seed: opts.seed,
      density: opts.density,
      preset: opts.preset,
      edited: false,
    };
    applyPreset(engine, params.preset, params.seed, params.density);
  }

  for (let i = 0; i < opts.steps; i += 1) {
    engine.stepForward();
  }

  let trajectory: TrajectoryResult | undefined;
  if (opts.trajectorySteps !== null) {
    trajectory = measureTrajectory(
      engine,
      opts.trajectorySteps,
      opts.sampleEvery,
      opts.restoreTrajectory,
    );
  }

  let reversibility: HeadlessRunReport['reversibility'];
  if (opts.revSteps !== null) {
    const measured = runReversibilitySelfTest(engine, opts.revSteps, 'en');
    reversibility = opts.noTiming ? withoutTiming(measured) : measured;
  }

  let physics: PhysicsSnapshotResult | undefined;
  if (opts.physics) {
    physics = measurePhysicsSnapshot(engine, { connectivity: opts.connectivity });
  }

  let componentTracking: ComponentTrackingResult | undefined;
  if (opts.trackSteps !== null) {
    componentTracking = trackConnectedComponents(engine, {
      deltaSteps: opts.trackSteps,
      connectivity: opts.connectivity,
    });
  }

  let loschmidtEcho: LoschmidtEchoResult | undefined;
  if (opts.loschmidtSteps !== null) {
    loschmidtEcho = measureLoschmidtEcho(engine, {
      steps: opts.loschmidtSteps,
      x: opts.loschmidtX,
      y: opts.loschmidtY,
    });
  }

  let diffusion: ModeDiffusionResult | undefined;
  if (opts.diffusionSteps !== null) {
    diffusion = measureModeDiffusion(engine, {
      baseDensity: opts.diffusionDensity,
      amplitude: opts.diffusionAmplitude,
      modeIndex: opts.diffusionMode,
      steps: opts.diffusionSteps,
      trials: opts.diffusionTrials,
      seed: opts.seed,
    });
  }

  const observables = measureFieldObservables(engine);
  const ruleAnalysis = analyzeRule(Array.from(engine.rule));
  const stateHash = computeStateHash(
    engine.width,
    engine.height,
    engine.nextPhase,
    engine.rule,
    engine.cells,
  );

  let submissionMeta: HeadlessRunReport['submission'];
  let relayResult: unknown;

  if (opts.emitSubmissionPath || opts.submit) {
    const physicsOptions: SubmissionPhysicsOptions = {
      radialBins: 8,
      ...(opts.trackSteps !== null
        ? { tracking: { deltaSteps: opts.trackSteps, connectivity: opts.connectivity } }
        : {}),
      ...(opts.diffusionSteps !== null
        ? {
            modeRelaxationDiffusion: {
              baseDensity: opts.diffusionDensity,
              amplitude: opts.diffusionAmplitude,
              modeIndex: opts.diffusionMode,
              steps: opts.diffusionSteps,
              sampleEvery: 2,
              trials: opts.diffusionTrials,
              seed: opts.seed,
            },
          }
        : {}),
      ...(opts.loschmidtSteps !== null
        ? {
            loschmidtEcho: {
              steps: opts.loschmidtSteps,
              x: opts.loschmidtX,
              y: opts.loschmidtY,
            },
          }
        : {}),
    };
    const bundle = buildSubmissionFromEngine(engine, params, {
      title: opts.title ?? undefined,
      author: opts.author,
      authorType: opts.authorType,
      hypothesis: opts.hypothesis ?? '',
      reversibilityCheckSteps: opts.submissionRevSteps,
      labVersion: readLabVersion(),
      physicsOptions,
      ...(opts.references.length > 0 ? { references: opts.references } : {}),
      ...(opts.runPassport ? { runPassport: opts.runPassport } : {}),
      ...(opts.benchmarkRun ? { benchmarkRun: opts.benchmarkRun } : {}),
      ...(opts.formalProof ? { formalProof: opts.formalProof } : {}),
    });
    // The compute class is named, as every caller outside the tests names it (ADR-002 D4): a run
    // from the command line is one record.
    const verification = verifySubmission(bundle.submission, { computeClass: 'submission' });
    if (!verification.valid) {
      throw new Error(`Built submission failed internal self-verification: ${verification.errors.join(' ')}`);
    }

    let resolvedOut: string | null = null;
    if (opts.emitSubmissionPath) {
      resolvedOut = path.resolve(opts.emitSubmissionPath);
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      fs.writeFileSync(resolvedOut, `${bundle.json}\n`, 'utf8');
    }

    submissionMeta = {
      id: bundle.submission.id,
      filename: bundle.filename,
      mode: bundle.submission.reproduction.mode,
      stateHash: bundle.submission.claimed.stateHash,
      outputPath: resolvedOut,
    };

    if (opts.submit) {
      const relayBase = resolveRelayUrl(opts.relayUrl);
      const resp = await fetch(`${relayBase}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bundle.json,
      });
      relayResult = await resp.json();
    }
  }

  const elapsedMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    config: {
      width: engine.width,
      height: engine.height,
      preset: params.preset,
      seed: params.seed,
      density: params.density,
      rule: Array.from(engine.rule),
      steps: opts.steps,
      inputPath: opts.inputPath,
    },
    ...(opts.noTiming ? {} : { elapsedMs }),
    state: {
      width: engine.width,
      height: engine.height,
      stepCount: engine.stepCount,
      nextPhase: engine.nextPhase,
      liveCells: observables.liveCells,
      density: observables.density,
      stateHash,
    },
    ruleAnalysis,
    observables,
    ...(reversibility ? { reversibility } : {}),
    ...(trajectory ? { trajectory } : {}),
    ...(physics ? { physics } : {}),
    ...(componentTracking ? { componentTracking } : {}),
    ...(loschmidtEcho ? { loschmidtEcho } : {}),
    ...(diffusion ? { diffusion } : {}),
    ...(submissionMeta ? { submission: submissionMeta } : {}),
    ...(relayResult !== undefined ? { relayResult } : {}),
  };
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry);
}

/** Exit code when the run completed but a check it ran failed (1 is kept for errors). */
export const CLI_EXIT_CHECK_FAILED = 2;

async function main(): Promise<number> {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(formatCliHelp());
      return 0;
    }

    const report = await runHeadlessExperiment(opts);
    const json = `${JSON.stringify(report, null, 2)}\n`;

    if (opts.outPath) {
      const target = path.resolve(opts.outPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, json, 'utf8');
    } else {
      process.stdout.write(json);
    }

    if (!opts.quiet) {
      const timing = report.elapsedMs === undefined ? '' : ` (${report.elapsedMs} ms)`;
      process.stderr.write(
        `[sim] ${report.state.width}x${report.state.height} step=${report.state.stepCount} live=${report.state.liveCells} hash=${report.state.stateHash}${timing}\n`,
      );
    }
    if (report.reversibility && !report.reversibility.passed) {
      // The JSON says the check failed; the shell must hear it too.
      process.stderr.write('[sim] reversibility check FAILED: the backward replay did not return to the start state.\n');
      return CLI_EXIT_CHECK_FAILED;
    }
    return 0;
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

if (isDirectExecution()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
