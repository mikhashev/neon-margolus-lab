import { modeIndicesProblem } from '../core/physics.ts';
import { CANONICAL_RULES, resolveRuleName, validateRule } from '../core/rules.ts';
import { ImportValidationError } from '../core/serialization.ts';
import { RATE as SOUND_SAMPLE_RATE } from '../core/sound/excitation.ts';
import {
  MAX_INCLUDED_PCM_SECS,
  SoundError,
  CLAIMED_SOUND_LIMITS,
  checkRenderInput,
  type RenderNotesInput,
  type RenderNotesResult,
} from '../core/sound/render.ts';
import type { SoundNote } from '../core/sound/clavichord.ts';

/** The sound `buildSubmission` renders and attaches as `claimed.sound` (ADR-005 D5). */
interface SubmissionSoundArgs {
  instrument?: 'clavichord';
  excitation: 'gas' | 'noise';
  seed: number;
  notes: SoundNote[];
}
import {
  type BuildSubmissionInput,
  type BuiltSubmissionBundle,
  type CommunityCatalogIndex,
  MIN_HYPOTHESIS_LENGTH,
  type SubmissionAuthorType,
  type SubmissionBenchmarkRun,
  type SubmissionFormalProof,
  type SubmissionPhysicsOptions,
  type SubmissionReference,
  type SubmissionRunPassportInput,
  isPlaceholderHypothesis,
  validateBenchmarkRun,
  validateFormalProof,
  validateReferences,
  validateRunPassport,
} from '../core/submission.ts';
import type {
  BlockInspection,
  CanonicalRuleId,
  ComponentTrackingResult,
  FieldObservables,
  DensityPerturbationResult,
  FieldSize,
  Locale,
  LoschmidtEchoResult,
  MargolusConfig,
  MargolusSnapshot,
  ModeDiffusionResult,
  Phase,
  PhysicsSnapshotResult,
  PresetId,
  ReversibilityTestResult,
  RuleAlgebraAnalysis,
  TrajectoryResult,
} from '../core/types.ts';

import { LAB_VERSION } from '../core/version.ts';

export const AGENT_PROTOCOL_ID = 'neon-margolus-agent-v1';
export const AGENT_PROTOCOL_VERSION = LAB_VERSION;

export type AgentOperationScope =
  | 'current-field'
  | 'rule-ensemble-probe'
  | 'rule-config'
  | 'catalog-io'
  | 'session-ui'
  | 'sound';

export class AgentProtocolError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'AgentProtocolError';
  }
}

export type AgentCommand =
  | { op: 'help' }
  | { op: 'getState' }
  | { op: 'getCells'; format?: 'array' | 'binary' | 'liveCoords' }
  | { op: 'exportSnapshot' }
  | { op: 'exportConfig' }
  | { op: 'importJson'; json: string | Record<string, unknown>; allowNonReversible?: boolean }
  | { op: 'loadExperiment'; path: string; allowNonReversible?: boolean }
  | { op: 'play' }
  | { op: 'pause' }
  | { op: 'step'; count?: number; direction?: 1 | -1 }
  | { op: 'setDirection'; direction: 1 | -1 }
  | { op: 'setSpeed'; stepsPerSec: number }
  | { op: 'reset' }
  | { op: 'setField'; size?: FieldSize; preset?: PresetId; seed?: string | number; density?: number }
  | { op: 'setCells'; cells: Array<{ x: number; y: number; value: 0 | 1 }> }
  | { op: 'clear' }
  | { op: 'setRule'; rule?: number[]; name?: CanonicalRuleId | string; allowNonReversible?: boolean }
  | { op: 'listRules' }
  | { op: 'swapRuleOutput'; input: number; output: number }
  | { op: 'generateRule'; mode?: 'conservative' | 'experimental'; seed?: string | number }
  | { op: 'inspectBlock'; x: number; y: number; phase?: Phase }
  | { op: 'testReversibility'; steps?: number }
  | { op: 'analyzeRule'; rule?: number[] }
  | { op: 'measureObservables' }
  | { op: 'measureTrajectory'; steps?: number; sampleEvery?: number; restore?: boolean }
  | {
      op: 'setView';
      camera?: 'flat' | '3d';
      resetView?: boolean;
      showBlockGrid?: boolean;
      trailsEnabled?: boolean;
    }
  | { op: 'setLanguage'; locale: Locale; persist?: boolean }
  | {
      op: 'buildSubmission';
      title?: string;
      author?: string;
      authorType?: SubmissionAuthorType;
      hypothesis: string;
      reversibilityCheckSteps?: number;
      physicsOptions?: SubmissionPhysicsOptions;
      references?: SubmissionReference[];
      runPassport?: SubmissionRunPassportInput;
      benchmarkRun?: SubmissionBenchmarkRun;
      formalProof?: SubmissionFormalProof;
      sound?: SubmissionSoundArgs;
    }
  | {
      op: 'submitExperiment';
      title?: string;
      author?: string;
      authorType?: SubmissionAuthorType;
      hypothesis: string;
      reversibilityCheckSteps?: number;
      physicsOptions?: SubmissionPhysicsOptions;
      references?: SubmissionReference[];
      runPassport?: SubmissionRunPassportInput;
      benchmarkRun?: SubmissionBenchmarkRun;
      formalProof?: SubmissionFormalProof;
      relayUrl?: string;
    }
  | { op: 'listCommunityExperiments' }
  | { op: 'measurePhysics'; connectivity?: 4 | 8; radialBins?: number }
  | {
      op: 'measureDiffusion';
      baseDensity?: number;
      amplitude?: number;
      modeIndex?: 1 | 2 | 4;
      steps?: number;
      sampleEvery?: number;
      trials?: number;
      seed?: string;
    }
  | {
      op: 'measureDensityPerturbation';
      baseDensity?: number;
      amplitude?: number;
      modeIndices?: [number, number];
      steps?: number;
      sampleEvery?: number;
      trials?: number;
      seed?: string;
    }
  | { op: 'measureLoschmidtEcho'; steps?: number; sampleEvery?: number; x?: number; y?: number }
  | {
      op: 'renderNotes';
      instrument?: string;
      excitation: string;
      seed: number;
      notes: Array<{ pitch: number; velocity: number; start: number; end: number }>;
      includePcm?: boolean;
    }
  | {
      op: 'trackComponents';
      deltaSteps?: number;
      connectivity?: 4 | 8;
      maxMatchDistance?: number;
    };

export interface AgentStateSnapshot {
  protocol: string;
  version: string;
  locale: Locale;
  width: number;
  height: number;
  stepCount: number;
  nextPhase: Phase;
  liveCells: number;
  density: number;
  isRunning: boolean;
  direction: 1 | -1;
  targetStepsPerSec: number;
  fps: number;
  stepsPerSec: number;
  camera: 'flat' | '3d';
  showBlockGrid: boolean;
  trailsEnabled: boolean;
  /** False when the browser has no WebGL: the lab runs, but nothing draws the lattice (2.8.0). */
  hasLatticeView: boolean;
  preset: PresetId;
  seed: string;
  isReversible: boolean;
  isParticleConserving: boolean;
  isSelfInverse: boolean;
  rule: number[];
  baselineNumber: number;
  urlWarnings: string[];
}

export interface AgentExecuteResponse<T = unknown> {
  ok: boolean;
  op: string;
  code?: string;
  data?: T;
  error?: string;
  state: AgentStateSnapshot;
}

export interface AgentResponse<T = unknown> {
  ok: boolean;
  op: string;
  code?: string;
  data?: T;
  error?: string;
  state?: AgentStateSnapshot;
}

export interface AgentBatchOptions {
  stopOnError?: boolean;
  includeState?: 'all' | 'last' | 'none';
}

export interface AgentBatchResponse {
  ok: boolean;
  results: AgentResponse[];
  state?: AgentStateSnapshot;
}

export interface AgentLabHost {
  getState(): AgentStateSnapshot;
  getCells(format: 'array' | 'binary' | 'liveCoords'): number[] | string | Array<[number, number]>;
  exportSnapshot(): MargolusSnapshot;
  exportConfig(): MargolusConfig;
  importJson(rawJson: string, allowNonReversible: boolean): void;
  loadExperiment(path: string, allowNonReversible: boolean): Promise<void>;
  play(): void;
  pause(): void;
  step(count: number, direction: 1 | -1): void;
  setDirection(direction: 1 | -1): void;
  setSpeed(stepsPerSec: number): void;
  reset(): void;
  setField(opts: { size?: FieldSize; preset?: PresetId; seed?: string; density?: number }): void;
  setCells(cells: Array<{ x: number; y: number; value: 0 | 1 }>): void;
  clear(): void;
  setRule(rule: number[], allowNonReversible: boolean): void;
  swapRuleOutput(input: number, output: number): void;
  generateRule(mode: 'conservative' | 'experimental', seed?: string): number[];
  inspectBlock(x: number, y: number, phase?: Phase): BlockInspection;
  testReversibility(steps: number): ReversibilityTestResult | Promise<ReversibilityTestResult>;
  analyzeRule(rule?: number[]): RuleAlgebraAnalysis;
  measureObservables(): FieldObservables;
  measureTrajectory(
    steps: number,
    sampleEvery: number,
    restore: boolean,
  ): TrajectoryResult | Promise<TrajectoryResult>;
  measurePhysics(connectivity: 4 | 8, radialBins: number): PhysicsSnapshotResult | Promise<PhysicsSnapshotResult>;
  measureDiffusion(opts: {
    baseDensity?: number;
    amplitude?: number;
    modeIndex?: 1 | 2 | 4;
    steps?: number;
    sampleEvery?: number;
    trials?: number;
    seed?: string;
  }): ModeDiffusionResult | Promise<ModeDiffusionResult>;
  measureDensityPerturbation(opts: {
    baseDensity?: number;
    amplitude?: number;
    modeIndices?: [number, number];
    steps?: number;
    sampleEvery?: number;
    trials?: number;
    seed?: string;
  }): DensityPerturbationResult | Promise<DensityPerturbationResult>;
  measureLoschmidtEcho(opts: {
    steps?: number;
    sampleEvery?: number;
    x?: number;
    y?: number;
  }): LoschmidtEchoResult | Promise<LoschmidtEchoResult>;
  renderNotes(input: RenderNotesInput): RenderNotesResult | Promise<RenderNotesResult>;
  trackComponents(opts: {
    deltaSteps?: number;
    connectivity?: 4 | 8;
    maxMatchDistance?: number;
  }): ComponentTrackingResult | Promise<ComponentTrackingResult>;
  setView(opts: {
    camera?: 'flat' | '3d';
    resetView?: boolean;
    showBlockGrid?: boolean;
    trailsEnabled?: boolean;
  }): void;
  setLanguage(locale: Locale, persist: boolean): void;
  buildSubmission(input: Omit<BuildSubmissionInput, 'labVersion'>): BuiltSubmissionBundle;
  submitExperiment(
    input: Omit<BuildSubmissionInput, 'labVersion'>,
    relayUrl?: string,
  ): Promise<Record<string, unknown>>;
  listCommunityExperiments(): Promise<CommunityCatalogIndex>;
}

export const AGENT_PROTOCOL_SCHEMA = {
  protocol: AGENT_PROTOCOL_ID,
  version: AGENT_PROTOCOL_VERSION,
  argumentStyle:
    'Arguments are top-level fields on the command object; an optional nested { op, args: {...} } wrapper is also accepted. Supplying conflicting values in both top-level and args returns E_ARGS_CONFLICT.',
  responseShape: {
    execute: '{ ok, op, data?, code?, error?, state }',
    batch:
      '{ ok, results: AgentResponse[], state } — stops on first error by default ({ stopOnError: true }) without rollback',
    postMessage:
      '{ type: "NEON_AGENT_RES", id: string|number|null, ok, op?, code?, data?, error?, results?, state } (flat fields; replies target event.origin when non-null, falling back to "*" for opaque null origins). Accepts NEON_AGENT_CMD messages from the lab\'s own origin. Another origin is refused with E_ORIGIN_NOT_ALLOWED (a reply without state) until the person using the page allows it with a click in the page, for that session; no URL parameter can allow an origin, and the opaque "null" origin is never allowed. Even an allowed origin cannot run submitExperiment, alone or in a batch (E_ORIGIN_NOT_ALLOWED, nothing is run).',
  },
  operationScopes: {
    help: { scope: 'session-ui' as AgentOperationScope, usesCurrentField: false },
    getState: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    getCells: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    exportSnapshot: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    exportConfig: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    importJson: { scope: 'catalog-io' as AgentOperationScope, usesCurrentField: true },
    loadExperiment: { scope: 'catalog-io' as AgentOperationScope, usesCurrentField: true },
    play: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    pause: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    step: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    setDirection: { scope: 'session-ui' as AgentOperationScope, usesCurrentField: false },
    setSpeed: { scope: 'session-ui' as AgentOperationScope, usesCurrentField: false },
    reset: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    setField: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    setCells: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    clear: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    listRules: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    setRule: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    swapRuleOutput: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    generateRule: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    inspectBlock: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    testReversibility: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    analyzeRule: { scope: 'rule-config' as AgentOperationScope, usesCurrentField: false },
    measureObservables: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    measureTrajectory: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    setView: { scope: 'session-ui' as AgentOperationScope, usesCurrentField: false },
    setLanguage: { scope: 'session-ui' as AgentOperationScope, usesCurrentField: false },
    buildSubmission: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    submitExperiment: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    listCommunityExperiments: { scope: 'catalog-io' as AgentOperationScope, usesCurrentField: false },
    measurePhysics: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    measureDiffusion: { scope: 'rule-ensemble-probe' as AgentOperationScope, usesCurrentField: false },
    measureDensityPerturbation: { scope: 'rule-ensemble-probe' as AgentOperationScope, usesCurrentField: false },
    measureLoschmidtEcho: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    trackComponents: { scope: 'current-field' as AgentOperationScope, usesCurrentField: true },
    renderNotes: { scope: 'sound' as AgentOperationScope, usesCurrentField: false },
  } as Record<string, { scope: AgentOperationScope; usesCurrentField: boolean }>,
  transports: [
    'window.NEON_AGENT.execute(command)',
    'window.NEON_AGENT.batch(commands, { stopOnError?: boolean, includeState?: "all" | "last" | "none" })',
    'window.postMessage({ type: "NEON_AGENT_CMD", id?, command?, commands? }, "*") (own origin; another origin after the user allows it in the page)',
    'DOM console: #agent-cmd-input + #btn-agent-exec -> #agent-cmd-output (disabled when ?agent=0)',
    'URL query parameters: ?lang=en|ru|zh&size=64|128|256|512&preset=single|colliding|cluster|random|empty&seed=...&density=0..1&rule=bbm|base|rotation_cw|critters|hpp_gas|single_rotation|16ints&allowNonReversible=0|1&experiment=...&steps=-5000..5000&camera=flat|3d&grid=0|1|true|false&trails=0|1|true|false&autoplay=0|1|true|false&speed=1..240&agent=0|1&relay=https://...',
  ],
  operations: {
    help: 'Returns this protocol schema and current state',
    getState: 'Returns full telemetry (including direction for play() loop, baselineNumber UI revision counter, rule flags, and urlWarnings)',
    getCells: '{ format?: "liveCoords" (default) | "array" | "binary" } — prefer "binary" for large grids',
    exportSnapshot: 'Returns full formatVersion=1 snapshot JSON',
    exportConfig: 'Returns rule config JSON',
    importJson: '{ json: string | object, allowNonReversible?: boolean (default false) }',
    loadExperiment: '{ path: string, allowNonReversible?: boolean (default false) } e.g. "experiments/collision-base.json"',
    play: 'Starts continuous fixed-timestep simulation in state.direction (rejects with E_NOT_REVERSIBLE if direction=-1 on non-reversible rule)',
    pause: 'Pauses simulation',
    step: '{ count?: number (1..10000, default 1), direction?: 1 | -1 (default 1; independent of state.direction) }',
    setDirection: '{ direction: 1 | -1 } — sets continuous play() loop direction (rejects -1 with E_NOT_REVERSIBLE on non-reversible rule)',
    setSpeed: '{ stepsPerSec: number (1..240) }',
    reset: 'Resets field to active preset/seed/density',
    setField: '{ size?: 64|128|256|512, preset?: "single"|"colliding"|"cluster"|"random"|"empty", seed?: non-empty string|number, density?: number (0..1; affects random across full torus and cluster central 12x12; ignored by single/colliding/empty) }',
    setCells: '{ cells: Array<{ x: number, y: number, value: 0 | 1 }> }',
    clear: 'Clears all cells to 0',
    listRules: '{} — returns canonical Margolus rule catalog (bbm, rotation_cw, critters, hpp_gas, single_rotation) with algebraic metadata and lookup tables',
    setRule: '{ rule?: number[16], name?: "bbm"|"base"|"rotation_cw"|"critters"|"hpp_gas"|"single_rotation", allowNonReversible?: boolean (default false) }',
    swapRuleOutput: '{ input: 0..15, output: 0..15 } — assigns rule[input]=output and moves old rule[input] to the previous owner of output to preserve bijection',
    generateRule: '{ mode?: "conservative" (default) | "experimental", seed?: non-empty string|number }',
    inspectBlock: '{ x: number, y: number, phase?: 0 | 1 }',
    testReversibility: '{ steps?: number (1..20000, default 1000) } — read data.passed for the check verdict',
    analyzeRule: '{ rule?: number[16] } — returns cycle decomposition, permutation order, parity, fixedPoints, meanHammingDistance, meanAbsPopcountDelta',
    measureObservables: '{} — returns non-mutating shannonEntropyBits, 2x2 blockHistogram (at nextPhase, bits a=1,b=2,c=4,d=8) & blockEntropyBits, activePerimeterEdges, perimeterPerLiveCell, neighborPairCovariance (P(1,1)-rho^2), neighborPairCorrelation (normalized by rho(1-rho)), toroidalCenterOfMass (per-axis null if resultant <= 1e-9), nextStepActivity',
    measureTrajectory: '{ steps?: number (1..2000, default 50), sampleEvery?: number (1..steps, default 1), restore?: boolean (default true; restores initial state when true, leaves stepped state when false; min/maxBlockEntropyBits computed across all steps 0..steps) }',
    setView: '{ camera?: "flat"|"3d", resetView?: boolean, showBlockGrid?: boolean, trailsEnabled?: boolean }',
    setLanguage: '{ locale: "en"|"ru"|"zh", persist?: boolean (default false for API calls) }',
    buildSubmission:
      '{ title?: string (3..120), author?: string (1..64), authorType?: "human"|"agent" (default "agent"), hypothesis: string (required >=15 chars, non-placeholder), reversibilityCheckSteps?: integer (1..2000, default 100), physicsOptions?: { radialBins?, tracking?, modeRelaxationDiffusion? (former name modeDiffusion, still accepted), loschmidtEcho? }, references?: SubmissionReference[], runPassport?: SubmissionRunPassportInput, benchmarkRun?: SubmissionBenchmarkRun, formalProof?: SubmissionFormalProof, sound?: { instrument?: "clavichord", excitation: "gas"|"noise", seed: 1..4294967295, notes: 1..64 notes ending by 10 s } } — packages current state + verified metrics, claimed.physics, optional self-reported runPassport, replay-verified benchmarkRun & formalProof attestation into submission JSON, stateHash, and pre-filled GitHub Issue/PR links; with sound, renders it in the Web Worker and attaches claimed.sound (the notes, instrument, excitation, seed, soundVersion and pcmSha256, never the PCM), which CI renders again under the sound compute class (ADR-005 D5)',
    submitExperiment:
      '{ title?: string (3..120), author?: string (1..64), authorType?: "human"|"agent" (default "agent"), hypothesis: string (required >=15 chars, non-placeholder), reversibilityCheckSteps?: integer (1..2000, default 100), physicsOptions?: { radialBins?, tracking?, modeRelaxationDiffusion? (former name modeDiffusion, still accepted), loschmidtEcho? }, references?: SubmissionReference[], runPassport?: SubmissionRunPassportInput, benchmarkRun?: SubmissionBenchmarkRun, formalProof?: SubmissionFormalProof, relayUrl?: string } — packages and POSTs verified submission (including PASS or FAIL benchmarkRun) directly to the anonymous HTTP relay; a sound is refused with E_SOUND_NOT_ALLOWED_ON_RELAY (use buildSubmission with sound and its GitHub Issue link)',
    listCommunityExperiments:
      '{} — fetches ./experiments/community/index.json listing CI-verified community experiments',
    measurePhysics:
      '{ connectivity?: 4 | 8 (default 4), radialBins?: integer 2..128 (default 16) } — returns 2D torus FFT structureFactor S(k), canonical block momentum & ruleDisplacementCurrent, and toroidal connected components',
    measureDiffusion:
      '{ baseDensity?: 0.05..0.95 (default 0.25), amplitude?: 0.01..0.45 (default max(0.01, min(0.12, min(0.45, baseDensity - 0.001, 1 - baseDensity - 0.001)))), modeIndex?: 1|2|4 (default 1), steps?: 10..2000 (default 120), sampleEvery?: 1..steps (default 2), trials?: 1..16 (default 4), seed?: non-empty string } — rule-ensemble-probe (usesCurrentField: false): fits Fourier mode relaxation exp(-D*k^2*t); amplitudeChangesSign: true when normalizedAmplitude falls below -0.15 anywhere in the series (D is then not a diffusion coefficient)',
    measureDensityPerturbation:
      '{ baseDensity?: 0.05..0.95 (default 0.25), amplitude?: 0.01..0.45 (default as measureDiffusion), modeIndices?: [m, n] integers, not both 0, |m|, |n| <= min(16, size/4) (default [1, 1]), steps?: 10..2000 (default 200), sampleEvery?: 1..steps (default 1), trials?: 1..16 (default 4), seed?: non-empty string } — rule-ensemble-probe (usesCurrentField: false): relaxation of an initial periodic density perturbation along the wave vector k = [2*pi*m/width, 2*pi*n/height]; returns waveVector (radians per cell), wavenumberK = |k|, the ensemble-mean series and oscillationPeriod (steps; null when the series changes sign fewer than twice)',
    measureLoschmidtEcho:
      '{ steps?: 1..2000 (default 100), sampleEvery?: 1..steps (default 1), x?: integer, y?: integer } — forward T steps -> 1-bit flip at (x,y) -> backward T steps Hamming divergence (requires reversible rule)',
    trackComponents:
      '{ deltaSteps?: 1..64 (default 2), connectivity?: 4|8 (default 4), maxMatchDistance?: number >= 1 } — non-mutating equal-mass toroidal connected-component tracker returning per-cluster dx, dy, vx, vy, px, py and totalTrackedMomentum',
    renderNotes:
      '{ instrument?: "clavichord" (default), excitation: "gas"|"noise", seed: integer 1..4294967295, notes: Array<{ pitch: integer 0..127, velocity: integer 1..127, start: seconds, end: seconds }> (1..2048 notes, 0 <= start < end <= 240: a whole piece from a MIDI file), includePcm?: boolean (default false; only for notes that end by 10 s, else E_SOUND_PCM_TOO_LONG) } — sound (usesCurrentField: false, ADR-005): renders the notes on a clavichord waveguide model excited by the 64x64 hpp_gas local particle count from the boards\' start state (seed) or by xorshift32 noise, to canonical 16-bit PCM at 46,875 Hz; returns soundVersion, pcmSha256 (SHA-256 of the PCM bytes, built to be the same in every engine; checked in Chromium, Firefox and Node), sampleCount, sampleRate, clippedCount, periodicShare (gas only) and, with includePcm, pcmBase64. A model built from published sources, not a recording; whether it sounds like a clavichord is not certified',
  },
};

export interface UrlBootstrapConfig {
  locale?: Locale;
  size?: FieldSize;
  preset?: PresetId;
  seed?: string;
  density?: number;
  rule?: number[];
  allowNonReversible?: boolean;
  experiment?: string;
  steps?: number;
  camera?: 'flat' | '3d';
  showBlockGrid?: boolean;
  trailsEnabled?: boolean;
  autoplay?: boolean;
  speed?: number;
  agentDisabled?: boolean;
  relayUrl?: string;
}

export interface UrlBootstrapParseResult {
  config: UrlBootstrapConfig;
  warnings: string[];
}

const VALID_SIZES = new Set([64, 128, 256, 512]);
const VALID_PRESETS = new Set<PresetId>(['single', 'colliding', 'cluster', 'random', 'empty']);
const VALID_CELL_FORMATS = new Set(['array', 'binary', 'liveCoords']);
const KNOWN_URL_PARAMS = new Set([
  'lang',
  'size',
  'preset',
  'seed',
  'density',
  'allowNonReversible',
  'rule',
  'experiment',
  'steps',
  'camera',
  'grid',
  'trails',
  'autoplay',
  'speed',
  'agent',
  'relay',
]);

/**
 * Validates a relay base URL (`https://...` or localhost `http://...`) and strips trailing slashes.
 */
export function normalizeRelayUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function parseBoolParam(raw: string): boolean | null {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return null;
}

/** `modeIndices` (default `[1, 1]`) checked against the current field size. */
function validateModeIndices(raw: unknown, state: AgentStateSnapshot): [number, number] {
  const value = raw ?? [1, 1];
  const problem = modeIndicesProblem(value, state.width, state.height);
  if (problem) throw new AgentProtocolError('E_INVALID_MODE', problem);
  return [(value as number[])[0], (value as number[])[1]];
}

function normalizeNonEmptySeed(raw: unknown): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new AgentProtocolError('E_INVALID_SEED', 'Field "seed" must be a finite number or non-empty string.');
    }
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new AgentProtocolError('E_INVALID_SEED', 'Field "seed" must not be empty.');
    }
    return trimmed;
  }
  throw new AgentProtocolError('E_INVALID_SEED', 'Field "seed" must be a non-empty string or finite number.');
}

export function parseUrlBootstrapConfig(search: string): UrlBootstrapParseResult {
  const params = new URLSearchParams(search);
  const config: UrlBootstrapConfig = {};
  const warnings: string[] = [];

  for (const key of new Set(params.keys())) {
    if (!KNOWN_URL_PARAMS.has(key)) {
      warnings.push(`Ignored unknown URL param "${key}".`);
    }
  }

  const lang = params.get('lang');
  if (lang !== null) {
    if (lang === 'en' || lang === 'ru' || lang === 'zh') {
      config.locale = lang;
    } else {
      warnings.push(`Ignored invalid URL param lang="${lang}" (expected en, ru, or zh).`);
    }
  }

  const sizeRaw = params.get('size');
  if (sizeRaw !== null) {
    const n = Number(sizeRaw);
    if (Number.isInteger(n) && VALID_SIZES.has(n)) {
      config.size = n as FieldSize;
    } else {
      warnings.push(`Ignored invalid URL param size="${sizeRaw}" (expected 64, 128, 256, or 512).`);
    }
  }

  const presetRaw = params.get('preset');
  if (presetRaw !== null) {
    if (VALID_PRESETS.has(presetRaw as PresetId)) {
      config.preset = presetRaw as PresetId;
    } else {
      warnings.push(
        `Ignored invalid URL param preset="${presetRaw}" (expected single, colliding, cluster, random, or empty).`,
      );
    }
  }

  const seedRaw = params.get('seed');
  if (seedRaw !== null) {
    if (seedRaw.trim().length > 0) {
      config.seed = seedRaw.trim();
    } else {
      warnings.push('Ignored empty URL param seed.');
    }
  }

  const densityRaw = params.get('density');
  if (densityRaw !== null) {
    const d = Number(densityRaw);
    if (densityRaw.trim() !== '' && Number.isFinite(d) && d >= 0 && d <= 1) {
      config.density = d;
    } else {
      warnings.push(`Ignored invalid URL param density="${densityRaw}" (expected number in 0..1).`);
    }
  }

  const allowNonRevRaw = params.get('allowNonReversible');
  if (allowNonRevRaw !== null) {
    const parsed = parseBoolParam(allowNonRevRaw);
    if (parsed !== null) {
      config.allowNonReversible = parsed;
    } else {
      warnings.push(`Ignored invalid URL param allowNonReversible="${allowNonRevRaw}".`);
    }
  }

  const ruleRaw = params.get('rule');
  if (ruleRaw !== null) {
    const resolvedRule = resolveRuleName(ruleRaw);
    if (resolvedRule) {
      config.rule = [...resolvedRule.table];
    } else {
      const nums = ruleRaw.split(',').map((s) => Number(s.trim()));
      if (nums.length === 16 && nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
        config.rule = nums;
      } else {
        warnings.push(
          `Ignored invalid URL param rule="${ruleRaw}" (expected bbm/base, rotation_cw/rotation, critters, hpp_gas/hpp, single_rotation, or 16 integers 0..15).`,
        );
      }
    }
  }

  const expRaw = params.get('experiment');
  if (expRaw !== null) {
    if (expRaw.trim().length > 0) {
      config.experiment = expRaw;
      if (
        config.size !== undefined ||
        config.preset !== undefined ||
        config.seed !== undefined ||
        config.density !== undefined
      ) {
        warnings.push(
          'URL param "experiment" takes precedence and overrides size, preset, seed, and density.',
        );
      }
    } else {
      warnings.push('Ignored empty URL param experiment.');
    }
  }

  const stepsRaw = params.get('steps');
  if (stepsRaw !== null) {
    const s = Number(stepsRaw);
    if (stepsRaw.trim() !== '' && Number.isInteger(s) && s >= -5000 && s <= 5000) {
      config.steps = s;
    } else {
      warnings.push(`Ignored invalid URL param steps="${stepsRaw}" (expected integer in -5000..5000).`);
    }
  }

  const camRaw = params.get('camera');
  if (camRaw !== null) {
    if (camRaw === 'flat' || camRaw === '3d') {
      config.camera = camRaw;
    } else {
      warnings.push(`Ignored invalid URL param camera="${camRaw}" (expected flat or 3d).`);
    }
  }

  const gridRaw = params.get('grid');
  if (gridRaw !== null) {
    const parsed = parseBoolParam(gridRaw);
    if (parsed !== null) {
      config.showBlockGrid = parsed;
    } else {
      warnings.push(`Ignored invalid URL param grid="${gridRaw}".`);
    }
  }

  const trailsRaw = params.get('trails');
  if (trailsRaw !== null) {
    const parsed = parseBoolParam(trailsRaw);
    if (parsed !== null) {
      config.trailsEnabled = parsed;
    } else {
      warnings.push(`Ignored invalid URL param trails="${trailsRaw}".`);
    }
  }

  const autoplayRaw = params.get('autoplay');
  if (autoplayRaw !== null) {
    const parsed = parseBoolParam(autoplayRaw);
    if (parsed !== null) {
      config.autoplay = parsed;
    } else {
      warnings.push(`Ignored invalid URL param autoplay="${autoplayRaw}".`);
    }
  }

  const speedRaw = params.get('speed');
  if (speedRaw !== null) {
    const sp = Number(speedRaw);
    if (speedRaw.trim() !== '' && Number.isFinite(sp) && sp >= 1 && sp <= 240) {
      config.speed = sp;
    } else {
      warnings.push(`Ignored invalid URL param speed="${speedRaw}" (expected number in 1..240).`);
    }
  }

  const agentRaw = params.get('agent');
  if (agentRaw !== null) {
    const parsed = parseBoolParam(agentRaw);
    if (parsed !== null) {
      config.agentDisabled = !parsed;
    } else {
      warnings.push(`Ignored invalid URL param agent="${agentRaw}".`);
    }
  }

  const relayRaw = params.get('relay');
  if (relayRaw !== null) {
    const normalized = normalizeRelayUrl(relayRaw);
    if (normalized) {
      config.relayUrl = normalized;
    } else {
      warnings.push(
        `Ignored invalid URL param relay="${relayRaw}" (expected https://... or http://localhost...).`,
      );
    }
  }

  return { config, warnings };
}

function validateSubmissionPhysicsOptions(raw: unknown): SubmissionPhysicsOptions | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AgentProtocolError('E_INVALID_TYPE', 'Field "physicsOptions" must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const opts: SubmissionPhysicsOptions = {};

  if (obj.radialBins !== undefined) {
    if (
      typeof obj.radialBins !== 'number' ||
      !Number.isInteger(obj.radialBins) ||
      obj.radialBins < 2 ||
      obj.radialBins > 128
    ) {
      throw new AgentProtocolError(
        'E_INVALID_TYPE',
        'Field "physicsOptions.radialBins" must be an integer between 2 and 128.',
      );
    }
    opts.radialBins = obj.radialBins;
  }

  if (obj.tracking !== undefined) {
    if (typeof obj.tracking !== 'object' || obj.tracking === null || Array.isArray(obj.tracking)) {
      throw new AgentProtocolError('E_INVALID_TYPE', 'Field "physicsOptions.tracking" must be a JSON object.');
    }
    const tr = obj.tracking as Record<string, unknown>;
    if (
      typeof tr.deltaSteps !== 'number' ||
      !Number.isInteger(tr.deltaSteps) ||
      tr.deltaSteps < 1 ||
      tr.deltaSteps > 64
    ) {
      throw new AgentProtocolError(
        'E_INVALID_STEPS',
        'Field "physicsOptions.tracking.deltaSteps" must be an integer between 1 and 64.',
      );
    }
    const conn = tr.connectivity ?? 4;
    if (conn !== 4 && conn !== 8) {
      throw new AgentProtocolError('E_INVALID_TYPE', 'Field "physicsOptions.tracking.connectivity" must be 4 or 8.');
    }
    opts.tracking = { deltaSteps: tr.deltaSteps, connectivity: conn };
  }

  // `modeDiffusion` is the former name of `modeRelaxationDiffusion`, still accepted (Mike #81, #290).
  if (obj.modeRelaxationDiffusion !== undefined && obj.modeDiffusion !== undefined) {
    throw new AgentProtocolError(
      'E_ARGS_CONFLICT',
      'Field "physicsOptions" carries both "modeRelaxationDiffusion" and its former name "modeDiffusion"; pass one.',
    );
  }
  const diffusionKey = obj.modeRelaxationDiffusion !== undefined ? 'modeRelaxationDiffusion' : 'modeDiffusion';
  const diffusionRaw = obj[diffusionKey];
  if (diffusionRaw !== undefined) {
    if (typeof diffusionRaw !== 'object' || diffusionRaw === null || Array.isArray(diffusionRaw)) {
      throw new AgentProtocolError('E_INVALID_TYPE', `Field "physicsOptions.${diffusionKey}" must be a JSON object.`);
    }
    const md = diffusionRaw as Record<string, unknown>;
    if (
      (md.baseDensity !== undefined &&
        (typeof md.baseDensity !== 'number' || !Number.isFinite(md.baseDensity) || md.baseDensity < 0.05 || md.baseDensity > 0.95)) ||
      (md.modeIndex !== undefined && md.modeIndex !== 1 && md.modeIndex !== 2 && md.modeIndex !== 4) ||
      (md.steps !== undefined &&
        (typeof md.steps !== 'number' || !Number.isInteger(md.steps) || md.steps < 10 || md.steps > 2000)) ||
      (md.trials !== undefined &&
        (typeof md.trials !== 'number' || !Number.isInteger(md.trials) || md.trials < 1 || md.trials > 16))
    ) {
      throw new AgentProtocolError(
        'E_INVALID_ARGS',
        `Field "physicsOptions.${diffusionKey}" has out-of-range parameters.`,
      );
    }
    opts.modeRelaxationDiffusion = md as SubmissionPhysicsOptions['modeRelaxationDiffusion'];
  }

  if (obj.loschmidtEcho !== undefined) {
    if (
      typeof obj.loschmidtEcho !== 'object' ||
      obj.loschmidtEcho === null ||
      Array.isArray(obj.loschmidtEcho)
    ) {
      throw new AgentProtocolError(
        'E_INVALID_TYPE',
        'Field "physicsOptions.loschmidtEcho" must be a JSON object.',
      );
    }
    const le = obj.loschmidtEcho as Record<string, unknown>;
    if (
      typeof le.steps !== 'number' ||
      !Number.isInteger(le.steps) ||
      le.steps < 1 ||
      le.steps > 2000
    ) {
      throw new AgentProtocolError(
        'E_INVALID_STEPS',
        'Field "physicsOptions.loschmidtEcho.steps" must be an integer between 1 and 2000.',
      );
    }
    if (le.x !== undefined && !Number.isInteger(le.x)) {
      throw new AgentProtocolError('E_INVALID_COORDS', 'Field "physicsOptions.loschmidtEcho.x" must be an integer.');
    }
    if (le.y !== undefined && !Number.isInteger(le.y)) {
      throw new AgentProtocolError('E_INVALID_COORDS', 'Field "physicsOptions.loschmidtEcho.y" must be an integer.');
    }
    opts.loschmidtEcho = {
      steps: le.steps,
      x: le.x as number | undefined,
      y: le.y as number | undefined,
    };
  }

  return opts;
}

function validateSubmissionMetaArgs(cmd: {
  title?: unknown;
  author?: unknown;
  authorType?: unknown;
  hypothesis?: unknown;
  reversibilityCheckSteps?: unknown;
  physicsOptions?: unknown;
  references?: unknown;
  runPassport?: unknown;
  benchmarkRun?: unknown;
  formalProof?: unknown;
}): Omit<BuildSubmissionInput, 'labVersion'> {
  if (cmd.title !== undefined) {
    if (typeof cmd.title !== 'string') {
      throw new AgentProtocolError('E_INVALID_TYPE', 'Field "title" must be a string.');
    }
    const len = cmd.title.trim().length;
    if (len < 3 || len > 120) {
      throw new AgentProtocolError(
        'E_INVALID_TITLE',
        'Field "title" must be 3..120 characters after trimming.',
      );
    }
  }
  if (cmd.author !== undefined) {
    if (typeof cmd.author !== 'string') {
      throw new AgentProtocolError('E_INVALID_TYPE', 'Field "author" must be a string.');
    }
    const len = cmd.author.trim().length;
    if (len < 1 || len > 64) {
      throw new AgentProtocolError(
        'E_INVALID_AUTHOR',
        'Field "author" must be 1..64 characters after trimming.',
      );
    }
  }
  const authorType = cmd.authorType ?? 'agent';
  if (authorType !== 'human' && authorType !== 'agent') {
    throw new AgentProtocolError(
      'E_INVALID_AUTHOR_TYPE',
      `Field "authorType" must be "human" or "agent" (got: ${String(authorType)}).`,
    );
  }
  if (cmd.hypothesis === undefined) {
    throw new AgentProtocolError(
      'E_INVALID_HYPOTHESIS',
      `Field "hypothesis" is required and must be a non-placeholder statement (>= ${MIN_HYPOTHESIS_LENGTH} chars). Its shape is checked, not its truth.`,
    );
  }
  if (typeof cmd.hypothesis !== 'string') {
    throw new AgentProtocolError('E_INVALID_TYPE', 'Field "hypothesis" must be a string.');
  }
  const hypTrimmed = cmd.hypothesis.trim();
  if (hypTrimmed.length > 2000 || isPlaceholderHypothesis(hypTrimmed)) {
    throw new AgentProtocolError(
      'E_INVALID_HYPOTHESIS',
      `Field "hypothesis" must be a non-placeholder statement (${MIN_HYPOTHESIS_LENGTH}..2000 chars). Its shape is checked, not its truth.`,
    );
  }
  const revSteps = cmd.reversibilityCheckSteps ?? 100;
  if (typeof revSteps !== 'number' || !Number.isInteger(revSteps) || revSteps < 1 || revSteps > 2000) {
    throw new AgentProtocolError(
      'E_INVALID_STEPS',
      'Field "reversibilityCheckSteps" must be an integer between 1 and 2000.',
    );
  }

  const physicsOptions = validateSubmissionPhysicsOptions(cmd.physicsOptions);
  let references: SubmissionReference[] | undefined;
  if (cmd.references !== undefined) {
    const refErrors: string[] = [];
    references = validateReferences(cmd.references, refErrors);
    if (refErrors.length > 0 || !references) {
      throw new AgentProtocolError('E_INVALID_ARGS', refErrors.join(' '));
    }
  }

  let runPassport: SubmissionRunPassportInput | undefined;
  if (cmd.runPassport !== undefined) {
    if (typeof cmd.runPassport !== 'object' || cmd.runPassport === null || Array.isArray(cmd.runPassport)) {
      throw new AgentProtocolError('E_INVALID_ARGS', 'Field "runPassport" must be a JSON object.');
    }
    const rawPass = cmd.runPassport as Record<string, unknown>;
    const passErrors: string[] = [];
    runPassport = validateRunPassport(
      { ...rawPass, provenance: rawPass.provenance ?? 'self-reported' },
      passErrors,
    );
    if (passErrors.length > 0 || !runPassport) {
      throw new AgentProtocolError('E_INVALID_ARGS', passErrors.join(' '));
    }
  }

  let benchmarkRun: SubmissionBenchmarkRun | undefined;
  if (cmd.benchmarkRun !== undefined) {
    const benchErrors: string[] = [];
    benchmarkRun = validateBenchmarkRun(cmd.benchmarkRun, benchErrors);
    if (benchErrors.length > 0 || !benchmarkRun) {
      throw new AgentProtocolError('E_INVALID_ARGS', benchErrors.join(' '));
    }
  }

  let formalProof: SubmissionFormalProof | undefined;
  if (cmd.formalProof !== undefined) {
    const fpErrors: string[] = [];
    formalProof = validateFormalProof(cmd.formalProof, fpErrors);
    if (fpErrors.length > 0 || !formalProof) {
      throw new AgentProtocolError('E_INVALID_ARGS', fpErrors.join(' '));
    }
  }

  return {
    title: cmd.title,
    author: cmd.author,
    authorType,
    hypothesis: hypTrimmed,
    reversibilityCheckSteps: revSteps,
    ...(physicsOptions ? { physicsOptions } : {}),
    ...(references ? { references } : {}),
    ...(runPassport ? { runPassport } : {}),
    ...(benchmarkRun ? { benchmarkRun } : {}),
    ...(formalProof ? { formalProof } : {}),
  };
}

function normalizeCommandObject(rawCmd: unknown): Record<string, unknown> {
  if (typeof rawCmd !== 'object' || rawCmd === null || Array.isArray(rawCmd)) {
    throw new AgentProtocolError('E_INVALID_COMMAND', 'Command must be a JSON object with an "op" field.');
  }

  const obj = rawCmd as Record<string, unknown>;
  if (obj.args === undefined) {
    return obj;
  }

  if (typeof obj.args !== 'object' || obj.args === null || Array.isArray(obj.args)) {
    throw new AgentProtocolError('E_INVALID_ARGS', 'Optional field "args" must be a plain JSON object.');
  }

  const argsObj = obj.args as Record<string, unknown>;
  for (const key of Object.keys(argsObj)) {
    if (key === 'op' || key === 'args') {
      throw new AgentProtocolError(
        'E_ARGS_CONFLICT',
        `Reserved key "${key}" is not allowed inside "args".`,
      );
    }
    if (obj[key] !== undefined && JSON.stringify(obj[key]) !== JSON.stringify(argsObj[key])) {
      throw new AgentProtocolError(
        'E_ARGS_CONFLICT',
        `Conflicting values for field "${key}" in top-level command and "args" wrapper.`,
      );
    }
  }

  return { ...obj, ...argsObj };
}

/** Operations another origin may not run over postMessage, even once allowed (relay quota, Anti #276). */
const SAME_ORIGIN_ONLY_OPS = new Set(['submitExperiment']);

function commandOp(cmd: unknown): unknown {
  return cmd !== null && typeof cmd === 'object' ? (cmd as { op?: unknown }).op : undefined;
}

export class AgentBridge {
  private host: AgentLabHost;
  /**
   * Origins the person using the page allowed for this session by a click in the page. Never
   * filled from a URL parameter: whoever frames the lab chooses its URL (Anti #276).
   */
  private allowedOrigins = new Set<string>();
  private originRefusedHandler: ((origin: string) => void) | null = null;

  constructor(host: AgentLabHost) {
    this.host = host;
  }

  /** Accepts postMessage commands from `origin` for this session; the opaque `"null"` origin never. */
  public allowOrigin(origin: string): void {
    if (origin && origin !== 'null') {
      this.allowedOrigins.add(origin);
    }
  }

  /** Called with the origin of each refused postMessage command, so the page can ask its user. */
  public onOriginRefused(handler: ((origin: string) => void) | null): void {
    this.originRefusedHandler = handler;
  }

  private isOriginAccepted(origin: string): boolean {
    if (!origin || origin === 'null') return false;
    const own = typeof window !== 'undefined' ? window.location?.origin : undefined;
    return origin === own || this.allowedOrigins.has(origin);
  }

  private isSameOrigin(origin: string): boolean {
    const own = typeof window !== 'undefined' ? window.location?.origin : undefined;
    return Boolean(origin) && origin !== 'null' && origin === own;
  }

  public async execute(rawCmd: unknown): Promise<AgentExecuteResponse> {
    let op = 'unknown';

    try {
      const normalized = normalizeCommandObject(rawCmd);
      if (typeof normalized.op !== 'string' || normalized.op.trim() === '') {
        throw new AgentProtocolError('E_MISSING_OP', 'Command must contain a string "op" field.');
      }
      op = normalized.op;
      const cmd = normalized as AgentCommand;

      switch (cmd.op) {
        case 'help': {
          return { ok: true, op, data: AGENT_PROTOCOL_SCHEMA, state: this.host.getState() };
        }
        case 'getState': {
          const state = this.host.getState();
          return { ok: true, op, data: state, state };
        }
        case 'getCells': {
          const fmt = cmd.format ?? 'liveCoords';
          if (typeof fmt !== 'string' || !VALID_CELL_FORMATS.has(fmt)) {
            throw new AgentProtocolError(
              'E_INVALID_FORMAT',
              `Unsupported format "${String(fmt)}". Allowed: liveCoords, array, binary.`,
            );
          }
          const cells = this.host.getCells(fmt);
          return { ok: true, op, data: { format: fmt, cells }, state: this.host.getState() };
        }
        case 'exportSnapshot': {
          return { ok: true, op, data: this.host.exportSnapshot(), state: this.host.getState() };
        }
        case 'exportConfig': {
          return { ok: true, op, data: this.host.exportConfig(), state: this.host.getState() };
        }
        case 'importJson': {
          if (
            cmd.allowNonReversible !== undefined &&
            typeof cmd.allowNonReversible !== 'boolean'
          ) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "allowNonReversible" must be a boolean.',
            );
          }
          if (
            typeof cmd.json !== 'string' &&
            (typeof cmd.json !== 'object' || cmd.json === null || Array.isArray(cmd.json))
          ) {
            throw new AgentProtocolError(
              'E_INVALID_JSON',
              'Field "json" must be a JSON string or JSON object.',
            );
          }
          const raw = typeof cmd.json === 'string' ? cmd.json : JSON.stringify(cmd.json);
          this.host.importJson(raw, Boolean(cmd.allowNonReversible));
          return { ok: true, op, state: this.host.getState() };
        }
        case 'loadExperiment': {
          if (
            cmd.allowNonReversible !== undefined &&
            typeof cmd.allowNonReversible !== 'boolean'
          ) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "allowNonReversible" must be a boolean.',
            );
          }
          if (typeof cmd.path !== 'string' || cmd.path.trim() === '') {
            throw new AgentProtocolError(
              'E_INVALID_PATH',
              'Field "path" must be a non-empty string.',
            );
          }
          await this.host.loadExperiment(cmd.path, Boolean(cmd.allowNonReversible));
          return { ok: true, op, state: this.host.getState() };
        }
        case 'play': {
          this.host.play();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'pause': {
          this.host.pause();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'step': {
          const count = cmd.count ?? 1;
          const dir = cmd.direction ?? 1;
          if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 10000) {
            throw new AgentProtocolError(
              'E_INVALID_COUNT',
              'Field "count" must be an integer between 1 and 10000.',
            );
          }
          if (dir !== 1 && dir !== -1) {
            throw new AgentProtocolError(
              'E_INVALID_DIRECTION',
              'Field "direction" must be 1 or -1.',
            );
          }
          this.host.step(count, dir);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setDirection': {
          if (cmd.direction !== 1 && cmd.direction !== -1) {
            throw new AgentProtocolError(
              'E_INVALID_DIRECTION',
              'Field "direction" must be 1 or -1.',
            );
          }
          this.host.setDirection(cmd.direction);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setSpeed': {
          if (
            typeof cmd.stepsPerSec !== 'number' ||
            !Number.isFinite(cmd.stepsPerSec) ||
            cmd.stepsPerSec < 1 ||
            cmd.stepsPerSec > 240
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SPEED',
              'Field "stepsPerSec" must be a finite number between 1 and 240.',
            );
          }
          this.host.setSpeed(cmd.stepsPerSec);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'reset': {
          this.host.reset();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setField': {
          if (
            cmd.size !== undefined &&
            (typeof cmd.size !== 'number' || !VALID_SIZES.has(cmd.size))
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SIZE',
              `Unsupported size "${String(cmd.size)}". Allowed: 64, 128, 256, 512.`,
            );
          }
          if (
            cmd.preset !== undefined &&
            (typeof cmd.preset !== 'string' || !VALID_PRESETS.has(cmd.preset))
          ) {
            throw new AgentProtocolError(
              'E_INVALID_PRESET',
              `Unsupported preset "${String(cmd.preset)}". Allowed: single, colliding, cluster, random, empty.`,
            );
          }
          if (
            cmd.density !== undefined &&
            (typeof cmd.density !== 'number' ||
              !Number.isFinite(cmd.density) ||
              cmd.density < 0 ||
              cmd.density > 1)
          ) {
            throw new AgentProtocolError(
              'E_INVALID_DENSITY',
              'Field "density" must be a finite number between 0 and 1.',
            );
          }
          const normalizedSeed = cmd.seed !== undefined ? normalizeNonEmptySeed(cmd.seed) : undefined;
          this.host.setField({
            size: cmd.size,
            preset: cmd.preset,
            seed: normalizedSeed,
            density: cmd.density,
          });
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setCells': {
          if (!Array.isArray(cmd.cells)) {
            throw new AgentProtocolError(
              'E_INVALID_CELLS',
              'Field "cells" must be an array of { x, y, value }.',
            );
          }
          for (const item of cmd.cells) {
            if (
              typeof item !== 'object' ||
              item === null ||
              !Number.isInteger(item.x) ||
              !Number.isInteger(item.y) ||
              (item.value !== 0 && item.value !== 1)
            ) {
              throw new AgentProtocolError(
                'E_INVALID_CELLS',
                'Each entry in "cells" must have integer x, y and value 0 or 1.',
              );
            }
          }
          this.host.setCells(cmd.cells);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'clear': {
          this.host.clear();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setRule': {
          if (
            cmd.allowNonReversible !== undefined &&
            typeof cmd.allowNonReversible !== 'boolean'
          ) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "allowNonReversible" must be a boolean.',
            );
          }
          if (cmd.rule !== undefined && cmd.name !== undefined) {
            throw new AgentProtocolError(
              'E_ARGS_CONFLICT',
              'Specify either "rule" or "name" on setRule, not both.',
            );
          }
          let ruleArray: unknown = cmd.rule;
          if (cmd.name !== undefined) {
            if (typeof cmd.name !== 'string') {
              throw new AgentProtocolError('E_INVALID_TYPE', 'Field "name" must be a string.');
            }
            const resolved = resolveRuleName(cmd.name);
            if (!resolved) {
              throw new AgentProtocolError(
                'E_INVALID_RULE_NAME',
                `Unknown rule name "${cmd.name}". Allowed: bbm (base), rotation_cw (rotation), critters, hpp_gas (hpp), single_rotation.`,
              );
            }
            ruleArray = [...resolved.table];
          }
          const ruleVal = validateRule(ruleArray);
          if (!ruleVal.validStructure) {
            throw new AgentProtocolError(
              'E_RULE_INVALID',
              ruleVal.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
            );
          }
          if (!ruleVal.isReversible && !cmd.allowNonReversible) {
            throw new AgentProtocolError(
              'E_RULE_NOT_REVERSIBLE',
              `${ruleVal.errors.join(' ')} Pass allowNonReversible: true to load a non-bijective rule.`,
            );
          }
          this.host.setRule(ruleArray as number[], Boolean(cmd.allowNonReversible));
          return { ok: true, op, state: this.host.getState() };
        }
        case 'listRules': {
          return {
            ok: true,
            op,
            data: {
              count: CANONICAL_RULES.length,
              rules: CANONICAL_RULES.map((meta) => ({
                ...meta,
                aliases: [...meta.aliases],
                table: [...meta.table],
              })),
            },
            state: this.host.getState(),
          };
        }
        case 'swapRuleOutput': {
          if (
            !Number.isInteger(cmd.input) ||
            cmd.input < 0 ||
            cmd.input > 15 ||
            !Number.isInteger(cmd.output) ||
            cmd.output < 0 ||
            cmd.output > 15
          ) {
            throw new AgentProtocolError(
              'E_INVALID_CODE',
              'Fields "input" and "output" must be integers between 0 and 15.',
            );
          }
          this.host.swapRuleOutput(cmd.input, cmd.output);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'generateRule': {
          const mode = cmd.mode ?? 'conservative';
          if (mode !== 'conservative' && mode !== 'experimental') {
            throw new AgentProtocolError(
              'E_INVALID_MODE',
              `Unsupported mode "${String(mode)}". Allowed: conservative, experimental.`,
            );
          }
          const normalizedSeed = cmd.seed !== undefined ? normalizeNonEmptySeed(cmd.seed) : undefined;
          const generated = this.host.generateRule(mode, normalizedSeed);
          return { ok: true, op, data: { rule: generated }, state: this.host.getState() };
        }
        case 'inspectBlock': {
          if (!Number.isInteger(cmd.x) || !Number.isInteger(cmd.y)) {
            throw new AgentProtocolError(
              'E_INVALID_COORDS',
              'Fields "x" and "y" must be integers.',
            );
          }
          if (cmd.phase !== undefined && cmd.phase !== 0 && cmd.phase !== 1) {
            throw new AgentProtocolError(
              'E_INVALID_PHASE',
              `Field "phase" must be 0 or 1 (got: ${String(cmd.phase)}).`,
            );
          }
          const info = this.host.inspectBlock(cmd.x, cmd.y, cmd.phase);
          return { ok: true, op, data: info, state: this.host.getState() };
        }
        case 'testReversibility': {
          const steps = cmd.steps ?? 1000;
          if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 20000) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "steps" must be an integer between 1 and 20000.',
            );
          }
          const result = await this.host.testReversibility(steps);
          return { ok: true, op, data: result, state: this.host.getState() };
        }
        case 'analyzeRule': {
          if (cmd.rule !== undefined) {
            const ruleVal = validateRule(cmd.rule);
            if (!ruleVal.validStructure) {
              throw new AgentProtocolError(
                'E_RULE_INVALID',
                ruleVal.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
              );
            }
          }
          const analysis = this.host.analyzeRule(cmd.rule);
          return { ok: true, op, data: analysis, state: this.host.getState() };
        }
        case 'measureObservables': {
          const obs = this.host.measureObservables();
          return { ok: true, op, data: obs, state: this.host.getState() };
        }
        case 'measureTrajectory': {
          const steps = cmd.steps ?? 50;
          const sampleEvery = cmd.sampleEvery ?? 1;
          const restore = cmd.restore ?? true;
          if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 2000) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "steps" must be an integer between 1 and 2000.',
            );
          }
          if (
            typeof sampleEvery !== 'number' ||
            !Number.isInteger(sampleEvery) ||
            sampleEvery < 1 ||
            sampleEvery > steps
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SAMPLE_EVERY',
              `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
            );
          }
          if (typeof restore !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "restore" must be a boolean.');
          }
          const traj = await this.host.measureTrajectory(steps, sampleEvery, restore);
          return { ok: true, op, data: traj, state: this.host.getState() };
        }
        case 'setView': {
          if (cmd.camera !== undefined && cmd.camera !== 'flat' && cmd.camera !== '3d') {
            throw new AgentProtocolError(
              'E_INVALID_CAMERA',
              `Unsupported camera "${String(cmd.camera)}". Allowed: flat, 3d.`,
            );
          }
          if (cmd.resetView !== undefined && typeof cmd.resetView !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "resetView" must be a boolean.');
          }
          if (cmd.showBlockGrid !== undefined && typeof cmd.showBlockGrid !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "showBlockGrid" must be a boolean.');
          }
          if (cmd.trailsEnabled !== undefined && typeof cmd.trailsEnabled !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "trailsEnabled" must be a boolean.');
          }
          this.host.setView({
            camera: cmd.camera,
            resetView: cmd.resetView,
            showBlockGrid: cmd.showBlockGrid,
            trailsEnabled: cmd.trailsEnabled,
          });
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setLanguage': {
          if (cmd.locale !== 'en' && cmd.locale !== 'ru' && cmd.locale !== 'zh') {
            throw new AgentProtocolError(
              'E_INVALID_LOCALE',
              `Unsupported locale "${String(cmd.locale)}". Allowed: en, ru, zh.`,
            );
          }
          if (cmd.persist !== undefined && typeof cmd.persist !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "persist" must be a boolean.');
          }
          this.host.setLanguage(cmd.locale, cmd.persist ?? false);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'buildSubmission': {
          const meta = validateSubmissionMetaArgs(cmd);
          if (cmd.sound !== undefined) {
            // ADR-005 D5: rendered here in the Web Worker, attached with its hash; CI renders it again.
            const s = cmd.sound as Partial<SubmissionSoundArgs> | null;
            const input: RenderNotesInput = {
              instrument: (s?.instrument ?? 'clavichord') as RenderNotesInput['instrument'],
              excitation: s?.excitation as RenderNotesInput['excitation'],
              seed: s?.seed as number,
              notes: s?.notes as SoundNote[],
            };
            let notes: SoundNote[];
            try {
              notes = checkRenderInput(input, CLAIMED_SOUND_LIMITS);
            } catch (e) {
              if (e instanceof SoundError) throw new AgentProtocolError(e.code, `sound: ${e.message}`);
              throw new AgentProtocolError('E_SOUND_NOTES', 'Field "sound.notes" must be an array of { pitch, velocity, start, end }.');
            }
            const rendered = await this.host.renderNotes(input);
            meta.sound = {
              instrument: 'clavichord',
              excitation: input.excitation,
              seed: input.seed,
              notes,
              soundVersion: rendered.soundVersion,
              pcmSha256: rendered.pcmSha256,
            };
          }
          try {
            const bundle = this.host.buildSubmission(meta);
            return { ok: true, op, data: bundle, state: this.host.getState() };
          } catch (err) {
            throw new AgentProtocolError(
              'E_INVALID_SUBMISSION',
              err instanceof Error ? err.message : String(err),
            );
          }
        }
        case 'submitExperiment': {
          if ((cmd as { sound?: unknown }).sound !== undefined) {
            throw new AgentProtocolError(
              'E_SOUND_NOT_ALLOWED_ON_RELAY',
              'A record with a sound is verified in CI only, never on the anonymous relay: use buildSubmission with sound and its GitHub Issue link (ADR-005 D1).',
            );
          }
          const meta = validateSubmissionMetaArgs(cmd);
          let relayUrl: string | undefined;
          if (cmd.relayUrl !== undefined) {
            if (typeof cmd.relayUrl !== 'string') {
              throw new AgentProtocolError('E_INVALID_TYPE', 'Field "relayUrl" must be a string.');
            }
            const normalized = normalizeRelayUrl(cmd.relayUrl);
            if (!normalized) {
              throw new AgentProtocolError(
                'E_INVALID_URL',
                'Field "relayUrl" must be a valid https:// (or localhost http://) URL.',
              );
            }
            relayUrl = normalized;
          }
          const result = await this.host.submitExperiment(meta, relayUrl);
          return { ok: true, op, data: result, state: this.host.getState() };
        }
        case 'listCommunityExperiments': {
          const catalog = await this.host.listCommunityExperiments();
          return { ok: true, op, data: catalog, state: this.host.getState() };
        }
        case 'measurePhysics': {
          const connectivity = cmd.connectivity ?? 4;
          if (connectivity !== 4 && connectivity !== 8) {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "connectivity" must be 4 or 8.');
          }
          const radialBins = cmd.radialBins ?? 16;
          if (
            typeof radialBins !== 'number' ||
            !Number.isInteger(radialBins) ||
            radialBins < 2 ||
            radialBins > 128
          ) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "radialBins" must be an integer between 2 and 128.',
            );
          }
          const phys = await this.host.measurePhysics(connectivity, radialBins);
          return { ok: true, op, data: phys, state: this.host.getState() };
        }
        case 'measureDiffusion': {
          const baseDensity = cmd.baseDensity ?? 0.25;
          if (
            typeof baseDensity !== 'number' ||
            !Number.isFinite(baseDensity) ||
            baseDensity < 0.05 ||
            baseDensity > 0.95
          ) {
            throw new AgentProtocolError(
              'E_INVALID_DENSITY',
              'Field "baseDensity" must be a finite number between 0.05 and 0.95.',
            );
          }
          if (cmd.amplitude !== undefined) {
            if (
              typeof cmd.amplitude !== 'number' ||
              !Number.isFinite(cmd.amplitude) ||
              cmd.amplitude < 0.01 ||
              cmd.amplitude > 0.45 ||
              baseDensity + cmd.amplitude > 1 ||
              baseDensity - cmd.amplitude < 0
            ) {
              throw new AgentProtocolError(
                'E_INVALID_DENSITY',
                'Field "amplitude" must be >= 0.01, <= 0.45, and satisfy 0 <= baseDensity +/- amplitude <= 1.',
              );
            }
          }
          const modeIndex = cmd.modeIndex ?? 1;
          if (modeIndex !== 1 && modeIndex !== 2 && modeIndex !== 4) {
            throw new AgentProtocolError('E_INVALID_MODE', 'Field "modeIndex" must be 1, 2, or 4.');
          }
          const steps = cmd.steps ?? 120;
          if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 10 || steps > 2000) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "steps" must be an integer between 10 and 2000.',
            );
          }
          const sampleEvery = cmd.sampleEvery ?? 2;
          if (
            typeof sampleEvery !== 'number' ||
            !Number.isInteger(sampleEvery) ||
            sampleEvery < 1 ||
            sampleEvery > steps
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SAMPLE_EVERY',
              `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
            );
          }
          const trials = cmd.trials ?? 4;
          if (typeof trials !== 'number' || !Number.isInteger(trials) || trials < 1 || trials > 16) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "trials" must be an integer between 1 and 16.',
            );
          }
          const seed = cmd.seed !== undefined ? normalizeNonEmptySeed(cmd.seed) : undefined;
          const diff = await this.host.measureDiffusion({
            baseDensity,
            amplitude: cmd.amplitude,
            modeIndex,
            steps,
            sampleEvery,
            trials,
            seed,
          });
          return { ok: true, op, data: diff, state: this.host.getState() };
        }
        case 'measureDensityPerturbation': {
          const baseDensity = cmd.baseDensity ?? 0.25;
          if (
            typeof baseDensity !== 'number' ||
            !Number.isFinite(baseDensity) ||
            baseDensity < 0.05 ||
            baseDensity > 0.95
          ) {
            throw new AgentProtocolError(
              'E_INVALID_DENSITY',
              'Field "baseDensity" must be a finite number between 0.05 and 0.95.',
            );
          }
          if (cmd.amplitude !== undefined) {
            if (
              typeof cmd.amplitude !== 'number' ||
              !Number.isFinite(cmd.amplitude) ||
              cmd.amplitude < 0.01 ||
              cmd.amplitude > 0.45 ||
              baseDensity + cmd.amplitude > 1 ||
              baseDensity - cmd.amplitude < 0
            ) {
              throw new AgentProtocolError(
                'E_INVALID_DENSITY',
                'Field "amplitude" must be >= 0.01, <= 0.45, and satisfy 0 <= baseDensity +/- amplitude <= 1.',
              );
            }
          }
          const modeIndices = validateModeIndices(cmd.modeIndices, this.host.getState());
          const steps = cmd.steps ?? 200;
          if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 10 || steps > 2000) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "steps" must be an integer between 10 and 2000.',
            );
          }
          const sampleEvery = cmd.sampleEvery ?? 1;
          if (
            typeof sampleEvery !== 'number' ||
            !Number.isInteger(sampleEvery) ||
            sampleEvery < 1 ||
            sampleEvery > steps
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SAMPLE_EVERY',
              `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
            );
          }
          const trials = cmd.trials ?? 4;
          if (typeof trials !== 'number' || !Number.isInteger(trials) || trials < 1 || trials > 16) {
            throw new AgentProtocolError(
              'E_INVALID_TYPE',
              'Field "trials" must be an integer between 1 and 16.',
            );
          }
          const seed = cmd.seed !== undefined ? normalizeNonEmptySeed(cmd.seed) : undefined;
          const wave = await this.host.measureDensityPerturbation({
            baseDensity,
            amplitude: cmd.amplitude,
            modeIndices,
            steps,
            sampleEvery,
            trials,
            seed,
          });
          return { ok: true, op, data: wave, state: this.host.getState() };
        }
        case 'measureLoschmidtEcho': {
          const steps = cmd.steps ?? 100;
          if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 2000) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "steps" must be an integer between 1 and 2000.',
            );
          }
          const sampleEvery = cmd.sampleEvery ?? 1;
          if (
            typeof sampleEvery !== 'number' ||
            !Number.isInteger(sampleEvery) ||
            sampleEvery < 1 ||
            sampleEvery > steps
          ) {
            throw new AgentProtocolError(
              'E_INVALID_SAMPLE_EVERY',
              `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
            );
          }
          if (cmd.x !== undefined && !Number.isInteger(cmd.x)) {
            throw new AgentProtocolError('E_INVALID_COORDS', 'Field "x" must be an integer.');
          }
          if (cmd.y !== undefined && !Number.isInteger(cmd.y)) {
            throw new AgentProtocolError('E_INVALID_COORDS', 'Field "y" must be an integer.');
          }
          const echo = await this.host.measureLoschmidtEcho({
            steps,
            sampleEvery,
            x: cmd.x,
            y: cmd.y,
          });
          return { ok: true, op, data: echo, state: this.host.getState() };
        }
        case 'renderNotes': {
          const input: RenderNotesInput = {
            instrument: (cmd.instrument ?? 'clavichord') as RenderNotesInput['instrument'],
            excitation: cmd.excitation as RenderNotesInput['excitation'],
            seed: cmd.seed,
            notes: cmd.notes,
          };
          let lastEnd = 0;
          try {
            lastEnd = checkRenderInput(input).reduce((a, n) => Math.max(a, n.end), 0);
          } catch (e) {
            if (e instanceof SoundError) throw new AgentProtocolError(e.code, e.message);
            throw new AgentProtocolError('E_SOUND_NOTES', 'Field "notes" must be an array of { pitch, velocity, start, end }.');
          }
          if (cmd.includePcm !== undefined && typeof cmd.includePcm !== 'boolean') {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "includePcm" must be a boolean.');
          }
          if (cmd.includePcm && lastEnd > MAX_INCLUDED_PCM_SECS) {
            throw new AgentProtocolError(
              'E_SOUND_PCM_TOO_LONG',
              `includePcm returns the PCM only for notes that end by ${MAX_INCLUDED_PCM_SECS} s; these end at ${lastEnd} s. Render without includePcm: pcmSha256 identifies the sound.`,
            );
          }
          const sound = await this.host.renderNotes(input);
          return {
            ok: true,
            op,
            data: {
              soundVersion: sound.soundVersion,
              pcmSha256: sound.pcmSha256,
              sampleCount: sound.sampleCount,
              sampleRate: SOUND_SAMPLE_RATE,
              clippedCount: sound.clippedCount,
              periodicShare: sound.periodicShare,
              ...(cmd.includePcm ? { pcmBase64: bytesToBase64(sound.pcm) } : {}),
            },
            state: this.host.getState(),
          };
        }
        case 'trackComponents': {
          const deltaSteps = cmd.deltaSteps ?? 2;
          if (!Number.isInteger(deltaSteps) || deltaSteps < 1 || deltaSteps > 64) {
            throw new AgentProtocolError(
              'E_INVALID_STEPS',
              'Field "deltaSteps" must be an integer between 1 and 64.',
            );
          }
          const connectivity = cmd.connectivity ?? 4;
          if (connectivity !== 4 && connectivity !== 8) {
            throw new AgentProtocolError('E_INVALID_TYPE', 'Field "connectivity" must be 4 or 8.');
          }
          if (cmd.maxMatchDistance !== undefined) {
            if (
              typeof cmd.maxMatchDistance !== 'number' ||
              !Number.isFinite(cmd.maxMatchDistance) ||
              cmd.maxMatchDistance < 1
            ) {
              throw new AgentProtocolError(
                'E_INVALID_ARGS',
                'Field "maxMatchDistance" must be a finite number >= 1.',
              );
            }
          }
          const tracked = await this.host.trackComponents({
            deltaSteps,
            connectivity,
            maxMatchDistance: cmd.maxMatchDistance,
          });
          return { ok: true, op, data: tracked, state: this.host.getState() };
        }
        default: {
          throw new AgentProtocolError(
            'E_UNKNOWN_OP',
            `Unknown operation "${String(op)}". Call { "op": "help" } for supported commands.`,
          );
        }
      }
    } catch (err) {
      const code =
        err instanceof AgentProtocolError || err instanceof ImportValidationError
          ? err.code
          : 'E_EXECUTION_FAILED';
      const error = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        op,
        code,
        error,
        state: this.host.getState(),
      };
    }
  }

  public async batch(
    commands: unknown[],
    options?: AgentBatchOptions,
  ): Promise<AgentBatchResponse> {
    const includeState = options?.includeState ?? 'all';
    if (includeState !== 'all' && includeState !== 'last' && includeState !== 'none') {
      return {
        ok: false,
        results: [
          {
            ok: false,
            op: 'batch',
            code: 'E_INVALID_TYPE',
            error: 'Option "includeState" must be "all", "last", or "none".',
          },
        ],
        state: this.host.getState(),
      };
    }

    if (!Array.isArray(commands)) {
      return {
        ok: false,
        results: [
          {
            ok: false,
            op: 'batch',
            code: 'E_INVALID_BATCH',
            error: 'Input must be an array of commands.',
            ...(includeState === 'all' ? { state: this.host.getState() } : {}),
          },
        ],
        ...(includeState === 'none' ? {} : { state: this.host.getState() }),
      };
    }

    const stopOnError = options?.stopOnError ?? true;
    const results: AgentResponse[] = [];
    let allOk = true;

    for (const cmd of commands) {
      const res = await this.execute(cmd);
      if (includeState === 'all') {
        results.push(res);
      } else {
        const { state: _omitted, ...rest } = res;
        results.push(rest);
      }
      if (!res.ok) {
        allOk = false;
        if (stopOnError) break;
      }
    }

    return {
      ok: allOk,
      results,
      ...(includeState === 'none' ? {} : { state: this.host.getState() }),
    };
  }

  public installDisabledPostMessageBridge(): void {
    if (typeof window === 'undefined') return;

    window.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { type?: string; id?: string | number } | undefined;
      if (!data || data.type !== 'NEON_AGENT_CMD') {
        return;
      }
      const reply = {
        type: 'NEON_AGENT_RES',
        id: data.id ?? null,
        ok: false,
        code: 'E_AGENT_DISABLED',
        error: 'Agent control protocol is disabled via ?agent=0.',
      };
      try {
        if (event.source && typeof (event.source as Window).postMessage === 'function') {
          const targetOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
          (event.source as Window).postMessage(reply, targetOrigin);
        }
      } catch {
        // ignore cross-origin reply errors if source is unavailable
      }
    });
  }

  public installBrowserGlobals(): void {
    if (typeof window === 'undefined') return;

    const api = {
      protocol: AGENT_PROTOCOL_ID,
      version: AGENT_PROTOCOL_VERSION,
      help: () => AGENT_PROTOCOL_SCHEMA,
      describe: () => ({ schema: AGENT_PROTOCOL_SCHEMA, state: this.host.getState() }),
      getState: () => this.host.getState(),
      execute: (cmd: unknown) => this.execute(cmd),
      batch: (commands: unknown[], options?: AgentBatchOptions) =>
        this.batch(commands, options),
    };

    const win = window as unknown as {
      NEON_AGENT?: typeof api;
    };
    win.NEON_AGENT = api;

    window.addEventListener('message', async (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            id?: string | number;
            command?: unknown;
            commands?: unknown[];
            options?: AgentBatchOptions;
          }
        | undefined;
      if (!data || data.type !== 'NEON_AGENT_CMD') {
        return;
      }

      // Same origin by default; another origin only after the user allowed it in the page.
      // A refused reply carries no state, so the frame learns nothing about the lab.
      let reply: Record<string, unknown>;
      if (!this.isOriginAccepted(event.origin)) {
        reply = {
          type: 'NEON_AGENT_RES',
          id: data.id ?? null,
          ok: false,
          code: 'E_ORIGIN_NOT_ALLOWED',
          error: `Commands from origin "${event.origin}" are not accepted. The lab accepts postMessage commands from its own origin; the person using the page can allow another origin for the session with a click in the page, then send again.`,
        };
        if (event.origin && event.origin !== 'null') {
          this.originRefusedHandler?.(event.origin);
        }
      } else if (
        !this.isSameOrigin(event.origin) &&
        (Array.isArray(data.commands) ? data.commands : [data.command]).some((cmd) =>
          SAME_ORIGIN_ONLY_OPS.has(String(commandOp(cmd))),
        )
      ) {
        reply = {
          type: 'NEON_AGENT_RES',
          id: data.id ?? null,
          ok: false,
          code: 'E_ORIGIN_NOT_ALLOWED',
          error: 'submitExperiment is not accepted over postMessage from another origin, so a framing page cannot spend the visitor\'s relay quota; the person using the page submits with its own button. Nothing was run.',
        };
      } else {
        const payload = Array.isArray(data.commands)
          ? await this.batch(data.commands, data.options)
          : await this.execute(data.command);
        reply = {
          type: 'NEON_AGENT_RES',
          id: data.id ?? null,
          ...payload,
        };
      }

      try {
        if (event.source && typeof (event.source as Window).postMessage === 'function') {
          const targetOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
          (event.source as Window).postMessage(reply, targetOrigin);
        }
      } catch {
        // ignore cross-origin reply errors if source is unavailable
      }
    });
  }
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 (RFC 4648, with padding), without btoa, which the worker and Node lack in older versions. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(n >> 18) & 63] + BASE64_ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[n & 63] : '=';
  }
  return out;
}
