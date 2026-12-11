import {
  type BenchmarkCommandLogEntry,
  type CommandLogCellStepOptions,
  type CommandReplayStepResult,
  MAX_COMMAND_LOG_LENGTH,
  cloneReplayEngine,
  estimateCommandLogCellSteps,
  replayCommandLog,
} from './commandReplay.ts';
import {
  type BenchmarkTaskConditionSpec,
  type CheckableHypothesis,
  type ClauseEvaluationResult,
  type ConditionErrorCode,
  type ConditionScalar,
  type EnsembleMemberResult,
  type EnsemblePlanRef,
  type KnownInAdvance,
  type ResolvedEnsemblePlan,
  estimateCheckableHypothesisCellSteps,
  estimateEnsemblePlanCellSteps,
  evaluateConditionClauses,
  validateCheckableHypothesis,
} from './conditions.ts';
import { MargolusEngine } from './engine.ts';
import { analyzeRule, measureFieldObservables } from './observables.ts';
import {
  measureLoschmidtEcho,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  type ModeDiffusionOptions,
  trackConnectedComponents,
} from './physics.ts';
import { applyPreset } from './presets.ts';
import { runReversibilitySelfTest } from './reversibilityTest.ts';
import { validateRule } from './rules.ts';
import { LAB_VERSION, compareLabVersions, parseLabVersion } from './version.ts';
import type { SoundNote } from './sound/clavichord.ts';
import { EXCITATION_SAMPLES, GAS_SIZE } from './sound/excitation.ts';
import { CLAIMED_SOUND_LIMITS, SoundError, checkRenderInput, soundRenderer } from './sound/render.ts';
import { exportSnapshot, parseAndValidateImport } from './serialization.ts';
import type {
  FieldSize,
  MargolusSnapshot,
  Phase,
  PresetId,
  SnapshotParams,
  StructureFactorRadialBin,
} from './types.ts';

export const SUBMISSION_SCHEMA_VERSION = 1 as const;
export const SUBMISSION_KIND = 'neon-margolus-submission' as const;
export const REPO_OWNER = 'mikhashev';
export const REPO_NAME = 'neon-margolus-lab';
export const LIVE_LAB_URL = 'https://mikhashev.github.io/neon-margolus-lab/';
export const MAX_GITHUB_URL_LENGTH = 6500;
export const MAX_SPARSE_COORDS = 2048;
export const MAX_EDGE_CELL_STEPS = 25_000_000;
export const MAX_CI_CELL_STEPS = 50_000_000;
/**
 * ADR-002 D4: the ensemble class is CI-only and starts at Anti's proposal. Re-set it from the first
 * run measured on a CI runner (`elapsedMs` and `estimatedCellSteps` are written by `--verify-issue`).
 */
export const MAX_ENSEMBLE_CELL_STEPS = 250_000_000;
/**
 * ADR-005 D4: a record whose sound is excited by the gas is verified in CI under its own class. The
 * gas is 468,750 steps of the 64x64 lattice (SOUND_GAS_CELL_STEPS, 1.92e9); the rest of the record
 * is still held to MAX_CI_CELL_STEPS (verifySubmission checks it apart), so the class pays for the
 * gas only. Re-set from the first render on a CI runner (Mike, team chat 145 of 2026-12-11).
 */
export const MAX_SOUND_CELL_STEPS = 2_000_000_000;
/** Cell-steps of one gas excitation (ADR-005 D3.3); a noise excitation costs none. */
export const SOUND_GAS_CELL_STEPS = EXCITATION_SAMPLES * GAS_SIZE * GAS_SIZE;

/**
 * ADR-002 D4, three compute classes chosen explicitly: the anonymous relay, one submission in CI,
 * and an ensemble plan in its own CI job.
 */
export type ComputeClass = 'relay' | 'submission' | 'ensemble' | 'sound';

export const COMPUTE_CLASS_CELL_STEPS: Readonly<Record<ComputeClass, number>> = {
  relay: MAX_EDGE_CELL_STEPS,
  submission: MAX_CI_CELL_STEPS,
  ensemble: MAX_ENSEMBLE_CELL_STEPS,
  sound: MAX_SOUND_CELL_STEPS,
};

/**
 * How an imported record is verified before the lab loads it (`parseAndValidateImport`): in the
 * `submission` class, without the members of an ensemble (ADR-002 D4) and without rendering its
 * sound again, whose shape is still checked (ADR-005 D5; CI renders it; Anti and Zcode, team chat
 * 149-150 of 2026-12-11: a gas sound kept a published record out of the lab).
 */
export const IMPORTED_SUBMISSION_VERIFICATION: Readonly<
  Required<Pick<VerifySubmissionOptions, 'allowCorrections' | 'computeClass' | 'evaluateEnsemble' | 'evaluateSound'>>
> = Object.freeze({
  allowCorrections: true,
  computeClass: 'submission',
  evaluateEnsemble: false,
  evaluateSound: false,
});

/**
 * The class a record is verified under in CI by what it carries: `ensemble` for an ensemble-form
 * hypothesis (ADR-002 D4), `sound` for a record whose `claimed.sound` is excited by the gas (ADR-005
 * D4), else `submission`. A noise sound costs no cell-steps, so it stays in the `submission` class:
 * the sound class must never widen what the lattice may cost (Anti and Zcode, team chat 149-150).
 */
export function recordComputeClass(candidate: unknown): ComputeClass {
  if (isEnsembleFormSubmission(candidate)) return 'ensemble';
  return hasGasSound(candidate) ? 'sound' : 'submission';
}

function hasGasSound(candidate: unknown): boolean {
  return (
    isPlainObject(candidate) &&
    isPlainObject(candidate.claimed) &&
    isPlainObject(candidate.claimed.sound) &&
    candidate.claimed.sound.excitation === 'gas'
  );
}

/** True when `candidate` carries a sound, `claimed.sound` (ADR-005 D5): CI renders it, the relay never does. */
export function hasClaimedSound(candidate: unknown): boolean {
  return isPlainObject(candidate) && isPlainObject(candidate.claimed) && candidate.claimed.sound !== undefined;
}

/**
 * The class a verification runs under: the caller's, or else the record's own (recordComputeClass),
 * so that an ensemble is never held to the single-submission limit (ADR-002 D4).
 */
export function resolveComputeClass(candidate: unknown, options?: VerifySubmissionOptions): ComputeClass {
  if (options?.computeClass !== undefined) return options.computeClass;
  return recordComputeClass(candidate);
}

/** True when `candidate` carries a checkable hypothesis of the `ensemble` form. */
export function isEnsembleFormSubmission(candidate: unknown): boolean {
  if (!isPlainObject(candidate)) return false;
  const hyp = candidate.checkableHypothesis;
  return isPlainObject(hyp) && hyp.form === 'ensemble';
}

const VALID_FIELD_SIZES = new Set<number>([64, 128, 256, 512]);
const VALID_PRESETS = new Set<PresetId>(['single', 'colliding', 'cluster', 'random', 'empty']);
const ID_REGEX = /^[a-z0-9][a-z0-9-]{2,80}$/;

export type SubmissionAuthorType = 'human' | 'agent';

export interface PresetReproduction {
  mode: 'preset';
  width: FieldSize;
  height: FieldSize;
  preset: PresetId;
  seed: string;
  density: number;
  rule: number[];
  allowNonReversible?: boolean;
  steps: number;
}

export interface SparseReproduction {
  mode: 'sparse';
  width: number;
  height: number;
  nextPhase: Phase;
  stepCount: number;
  rule: number[];
  allowNonReversible?: boolean;
  liveCoords: Array<[number, number]>;
  params: SnapshotParams;
}

export interface SnapshotReproduction {
  mode: 'snapshot';
  snapshot: MargolusSnapshot;
  allowNonReversible?: boolean;
}

export type SubmissionReproduction =
  | PresetReproduction
  | SparseReproduction
  | SnapshotReproduction;

export interface SubmissionReference {
  title: string;
  authors: string;
  year: number;
  doi?: string;
  openAlexId?: string;
  url?: string;
}

export interface SubmissionClaimedTracking {
  deltaSteps: number;
  connectivity: 4 | 8;
  unwrapStride: number;
  matchedCount: number;
  unmatchedBefore: number;
  unmatchedAfter: number;
  totalTrackedMomentum: {
    px: number;
    py: number;
  };
}

export interface SubmissionClaimedDiffusion {
  scope: 'rule-ensemble-probe';
  usesCurrentField: false;
  baseDensity: number;
  amplitude: number;
  modeIndex: 1 | 2 | 4;
  steps: number;
  sampleEvery: number;
  trials: number;
  seed: string;
  diffusionCoefficientD: number;
  rSquared: number;
  fittedDecayRate: number;
}

export interface SubmissionClaimedLoschmidtEcho {
  steps: number;
  perturbCoord: {
    x: number;
    y: number;
  };
  finalHammingDistance: number;
  maxHammingDistance: number;
  finalDamageFraction: number;
  meanDamageFraction: number;
}

export interface SubmissionPhysicsOptions {
  radialBins?: number;
  tracking?: {
    deltaSteps: number;
    connectivity?: 4 | 8;
  };
  modeRelaxationDiffusion?: ModeDiffusionOptions;
  /** Former name of `modeRelaxationDiffusion`, still accepted (Mike, team chat #81, #290). */
  modeDiffusion?: ModeDiffusionOptions;
  loschmidtEcho?: {
    steps: number;
    x?: number;
    y?: number;
  };
}

export type SubmissionVerificationTier =
  | 'legacy-1.5'
  | 'physics-snapshot'
  | 'physics-dynamical'
  | 'benchmark-replayed';

export type VerifiedLayer =
  | 'state-hash'
  | 'observables'
  | 'reversibility'
  | 'physics-snapshot'
  | 'structure-factor-bins'
  | 'component-tracking'
  | 'mode-diffusion'
  | 'loschmidt-echo'
  | 'command-replay';

export interface SubmissionRunPassport {
  provenance: 'self-reported';
  model?: string | null;
  modelRevision?: string | null;
  quantFile?: string | null;
  lora?: string | null;
  controlVector?: string | null;
  inferenceEngine?: string | null;
  inferenceEngineVersion?: string | null;
  harness?: string | null;
  harnessVersion?: string | null;
  reasoningEffort?: string | null;
  temperature?: number | null;
  maxTokens?: number | null;
}

export interface SubmissionFormalProof {
  theorem: string;
  specHash: string;
  leanVersion: string;
  axiomsVerified: boolean;
  proofUrl?: string | null;
}

export type SubmissionRunPassportInput = Omit<SubmissionRunPassport, 'provenance'> & {
  provenance?: 'self-reported';
};

export type BenchmarkOutcome = 'pass' | 'fail' | 'error' | 'timeout';

export interface BenchmarkUsageMetrics {
  inputTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  totalTokens?: number | null;
  wallTimeMs?: number | null;
  attempts?: number | null;
}

export type {
  BenchmarkTaskConditionSpec,
  CheckableHypothesis,
  CheckableHypothesisEnsemble,
  CheckableHypothesisReplay,
  ClauseEvaluationResult,
  ConditionClause,
  ConditionErrorCode,
  EnsembleMemberResult,
  EnsemblePlanMember,
  EnsemblePlanRef,
  EnsemblePlanSpec,
  ResolvedEnsemblePlan,
} from './conditions.ts';

export interface SubmissionBenchmarkRun {
  taskId: string;
  taskVersion?: string | null;
  taskPrompt: string;
  seed: string;
  outcome?: BenchmarkOutcome;
  failureReason?: string | null;
  initialState: SubmissionReproduction;
  commandLog: BenchmarkCommandLogEntry[];
  usage?: BenchmarkUsageMetrics;
  replayVerified?: boolean;
}

export interface CommunityBenchmarkSummary {
  taskId: string;
  taskVersion?: string | null;
  seed: string;
  outcome: BenchmarkOutcome;
  submittedOutcome?: BenchmarkOutcome;
  outcomeSource?: 'verifier' | 'self-reported';
  failureReason?: string | null;
  commandCount: number;
  replayVerified: boolean;
  usage?: BenchmarkUsageMetrics;
}

export interface SubmissionClaimedPhysics {
  parsevalMeanS: number;
  expectedWhiteNoiseS: number;
  fundamentalKx1: number;
  fundamentalKy1: number;
  canonicalPx: number;
  canonicalPy: number;
  displacementJx: number;
  displacementJy: number;
  componentCount4: number;
  maxComponentSize4: number;
  radialBinCount?: number;
  radialBins?: StructureFactorRadialBin[];
  tracking?: SubmissionClaimedTracking;
  modeRelaxationDiffusion?: SubmissionClaimedDiffusion;
  /**
   * The name records published before 2.5.0 carry for `modeRelaxationDiffusion`: read and verified
   * forever, never written (option A of team chat #286, Mike #290; a record is never rewritten).
   */
  modeDiffusion?: SubmissionClaimedDiffusion;
  loschmidtEcho?: SubmissionClaimedLoschmidtEcho;
}

/** The key under which a record's physics holds the relaxation-diffusion probe, new name first. */
export type RelaxationDiffusionKey = 'modeRelaxationDiffusion' | 'modeDiffusion';

/**
 * Shown wherever a record's `D` is shown when the probe's `amplitudeChangesSign` is `true`: the
 * verifier report, the Issue card and the catalogue entry (option C of team chat #310, Mike #61).
 * The same sentence as the screen's `phys.diffSignChange`.
 */
export const RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE =
  'The amplitude changes sign: the wave inverts instead of relaxing, so D is not a diffusion coefficient for this rule.';

/**
 * What a physics extraction or re-check computed beside the claimed numbers. A record does not
 * carry it: the flag is recomputed from the probe's parameters every time (records are never
 * rewritten, and a claimed flag would be one more number to compare).
 */
interface ComputedPhysicsNotes {
  relaxationDiffusionAmplitudeChangesSign?: boolean;
}

/** The relaxation-diffusion probe as the catalogue lists it: the claimed numbers plus the computed flag. */
export interface IndexedRelaxationDiffusion extends SubmissionClaimedDiffusion {
  /** Recomputed by the verifier, never claimed: `true` means `diffusionCoefficientD` is not a diffusion coefficient. */
  amplitudeChangesSign?: boolean;
}

/** A record's claimed physics as the catalogue lists it. */
export type CommunityIndexPhysics = Omit<SubmissionClaimedPhysics, 'modeRelaxationDiffusion' | 'modeDiffusion'> & {
  modeRelaxationDiffusion?: IndexedRelaxationDiffusion;
  modeDiffusion?: IndexedRelaxationDiffusion;
};

/** The probe result a record claims, under whichever of its two names the record uses. */
export function claimedRelaxationDiffusion(
  physics: Partial<Record<RelaxationDiffusionKey, unknown>> | undefined,
): { key: RelaxationDiffusionKey; value: unknown } | undefined {
  if (!physics) return undefined;
  if (physics.modeRelaxationDiffusion !== undefined) {
    return { key: 'modeRelaxationDiffusion', value: physics.modeRelaxationDiffusion };
  }
  if (physics.modeDiffusion !== undefined) {
    return { key: 'modeDiffusion', value: physics.modeDiffusion };
  }
  return undefined;
}

export interface SubmissionClaimedMetrics {
  stepCount: number;
  nextPhase: Phase;
  liveCells: number;
  stateHash: string;
  ruleOrder: number | null;
  isReversible: boolean;
  isParticleConserving: boolean;
  blockEntropyBits: number;
  activePerimeterEdges: number;
  reversibilityPassed: boolean;
  physics?: SubmissionClaimedPhysics;
  sound?: SubmissionClaimedSound;
}

/**
 * A sound attached to a record (ADR-005 D5): what makes it and the hash of its canonical PCM, never
 * the PCM. Up to 64 notes ending by 10 s (CLAIMED_SOUND_LIMITS). CI renders it again with the
 * renderer of its `soundVersion` and compares `pcmSha256`.
 */
export interface SubmissionClaimedSound {
  instrument: 'clavichord';
  excitation: 'gas' | 'noise';
  seed: number;
  notes: SoundNote[];
  soundVersion: string;
  pcmSha256: string;
}

/** Checks the shape of `claimed.sound`; returns it with the notes in canonical order, or undefined. */
export function validateClaimedSound(raw: unknown, errors: string[]): SubmissionClaimedSound | undefined {
  if (!isPlainObject(raw)) {
    errors.push('Field "claimed.sound" must be a JSON object.');
    return undefined;
  }
  const allowed = new Set(['instrument', 'excitation', 'seed', 'notes', 'soundVersion', 'pcmSha256']);
  const extra = Object.keys(raw).filter((k) => !allowed.has(k));
  if (extra.length > 0) {
    errors.push(`Field "claimed.sound" has unknown keys: ${extra.join(', ')}. It never carries the PCM itself (ADR-005 D5).`);
    return undefined;
  }
  if (typeof raw.soundVersion !== 'string' || soundRenderer(raw.soundVersion) === undefined) {
    errors.push(`Field "claimed.sound.soundVersion" names no renderer this verifier keeps (got ${JSON.stringify(raw.soundVersion)}).`);
    return undefined;
  }
  if (typeof raw.pcmSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.pcmSha256)) {
    errors.push('Field "claimed.sound.pcmSha256" must be 64 lowercase hexadecimal characters.');
    return undefined;
  }
  try {
    const notes = checkRenderInput(
      {
        instrument: raw.instrument as 'clavichord',
        excitation: raw.excitation as 'gas' | 'noise',
        seed: raw.seed as number,
        notes: raw.notes as SoundNote[],
      },
      CLAIMED_SOUND_LIMITS,
    );
    return {
      instrument: 'clavichord',
      excitation: raw.excitation as 'gas' | 'noise',
      seed: raw.seed as number,
      notes,
      soundVersion: raw.soundVersion,
      pcmSha256: raw.pcmSha256,
    };
  } catch (e) {
    errors.push(`Field "claimed.sound": ${e instanceof SoundError ? e.message : 'notes must be an array of { pitch, velocity, start, end }.'}`);
    return undefined;
  }
}

export const MIN_HYPOTHESIS_LENGTH = 15;

export function isPlaceholderHypothesis(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < MIN_HYPOTHESIS_LENGTH) return true;
  return /^Reproducible \d+x\d+ Margolus trajectory observation at step -?\d+\.?$/i.test(trimmed);
}

export interface FormalSpecReference {
  formalSpecHash: string;
  leanVersion: string;
  theorems: ReadonlyArray<string | { name: string }>;
}

export type FormalProofVerificationStatus = 'verified-against-spec' | 'unverified-attestation';

export function evaluateFormalProofStatus(
  formalProof: SubmissionFormalProof,
  formalSpec?: FormalSpecReference,
): FormalProofVerificationStatus {
  if (!formalSpec || !formalProof.axiomsVerified) {
    return 'unverified-attestation';
  }
  if (
    formalProof.specHash !== formalSpec.formalSpecHash ||
    formalProof.leanVersion !== formalSpec.leanVersion
  ) {
    return 'unverified-attestation';
  }
  const hasTheorem = formalSpec.theorems.some((entry) =>
    typeof entry === 'string' ? entry === formalProof.theorem : entry.name === formalProof.theorem,
  );
  return hasTheorem ? 'verified-against-spec' : 'unverified-attestation';
}

export interface VerifySubmissionOptions {
  requireHypothesis?: boolean;
  /**
   * ADR-001 D4: `corrections` and `isObsoletedBy` are added by maintainers to a record that is
   * already published. Only the catalogue check passes `true`; a new submission carrying them is
   * refused.
   */
  allowCorrections?: boolean;
  requirePhysics?: boolean;
  /** Compute class of this verification (ADR-002 D4). Absent: `ensemble` for an ensemble-form submission, else `submission`. */
  computeClass?: ComputeClass;
  /**
   * Cell-step limit. Absent: the limit of the compute class. Given: it overrides the class.
   */
  maxCellSteps?: number;
  /**
   * `false` validates an ensemble-form plan without running its members, for a caller that only
   * needs the record's own state (importing a submission into the lab).
   */
  evaluateEnsemble?: boolean;
  /**
   * `false` checks the shape of `claimed.sound` without rendering it again and without counting its
   * gas, for a caller that only loads the record's lattice (importing a submission into the lab).
   */
  evaluateSound?: boolean;
  formalSpec?: FormalSpecReference;
  benchmarkTasks?: readonly BenchmarkTaskConditionSpec[];
  /**
   * Stop once everything that comes before any work is checked, and return the cell-step estimate
   * with `valid: true` instead of running. `valid: false` then names what would stop the verifier
   * before it starts: the record's shape, or the limit of its compute class.
   */
  estimateOnly?: boolean;
}

export interface ExperimentSubmissionV1 {
  schemaVersion: 1;
  kind: 'neon-margolus-submission';
  id: string;
  title: string;
  author: string;
  authorType: SubmissionAuthorType;
  hypothesis: string;
  checkableHypothesis?: CheckableHypothesis;
  submittedAt: string;
  labVersion: string;
  reproduction: SubmissionReproduction;
  reversibilityCheckSteps: number;
  claimed: SubmissionClaimedMetrics;
  references?: SubmissionReference[];
  runPassport?: SubmissionRunPassport;
  benchmarkRun?: SubmissionBenchmarkRun;
  formalProof?: SubmissionFormalProof;
  corrections?: SubmissionCorrection[];
  isObsoletedBy?: SubmissionObsoletion;
  obsoletes?: string;
}

/** Fields of a published record whose wording a correction may change (ADR-001 D4). */
export type SubmissionCorrectedField = 'title' | 'hypothesis';

/**
 * A correction of a published record's wording, made when the corrected statement follows from
 * data the record already holds (ADR-001 D4). The hashes are untouched, so the replay still passes;
 * `oldText` keeps the earlier wording on the record. Name after Crossref's update type `correction`.
 */
export interface SubmissionCorrection {
  /** UTC date of the correction, `YYYY-MM-DD`. */
  date: string;
  field: SubmissionCorrectedField;
  oldText: string;
  reason: string;
}

/**
 * Set on a published record replaced by a later one whose corrected statement needed measurements
 * of its own (ADR-001 D4). Named after DataCite's relation type `IsObsoletedBy`; the replacing
 * record carries `obsoletes` with this record's `id`.
 */
export interface SubmissionObsoletion {
  id: string;
  /** UTC date, `YYYY-MM-DD`. */
  date: string;
  reason: string;
}

export interface BuildSubmissionInput {
  title?: string;
  author?: string;
  authorType?: SubmissionAuthorType;
  hypothesis: string;
  checkableHypothesis?: CheckableHypothesis;
  /** Resolves a plan that names a benchmark task. */
  benchmarkTasks?: readonly BenchmarkTaskConditionSpec[];
  reversibilityCheckSteps?: number;
  labVersion: string;
  submittedAt?: string;
  physicsOptions?: SubmissionPhysicsOptions;
  references?: SubmissionReference[];
  runPassport?: SubmissionRunPassportInput;
  benchmarkRun?: SubmissionBenchmarkRun;
  formalProof?: SubmissionFormalProof;
  /** A sound already rendered by the caller (in the Web Worker), with its pcmSha256 (ADR-005 D5). */
  sound?: SubmissionClaimedSound;
}

export interface BuiltSubmissionBundle {
  submission: ExperimentSubmissionV1;
  json: string;
  filename: string;
  reproductionUrl: string | null;
  githubIssueUrl: string;
  githubPrFileUrl: string;
  issueUrlTruncated: boolean;
  prUrlTruncated: boolean;
  issueMarkdown: string;
}

/** What the verifier computed about an ensemble plan as a whole (ADR-002 D1, D6). */
export interface EnsembleSummary {
  membersTotal: number;
  /**
   * Members on which every compared `memberClauses` clause holds. Absent when no member clause
   * compares anything (all are `bindOnly`): every member would hold by construction, and the plan
   * is then judged by its aggregates over the members alone.
   */
  membersHold?: number;
  /**
   * `true` only when the plan is the `ensemblePlan` of a benchmark task the verifier was given:
   * CI loads that list from `main`, so such a plan was there before the submission (ADR-002 D1).
   */
  preregistered: boolean;
  /** For a preregistered plan: what its author stated was known before it (self-reported). */
  knownInAdvance?: KnownInAdvance;
  planSource: { kind: 'inline' } | { kind: 'task'; taskId: string; taskVersion: string };
  /** Cell-steps the plan was estimated at before any member ran. */
  estimatedCellSteps: number;
}

export interface SubmissionVerificationResult {
  valid: boolean;
  errors: string[];
  errorCode?: ConditionErrorCode;
  recomputed?: SubmissionClaimedMetrics;
  engine?: MargolusEngine;
  submission?: ExperimentSubmissionV1;
  formalProofStatus?: FormalProofVerificationStatus;
  computedBenchmarkOutcome?: BenchmarkOutcome;
  submittedBenchmarkOutcome?: BenchmarkOutcome;
  benchmarkOutcomeSource?: 'verifier' | 'self-reported';
  benchmarkClauseResults?: ClauseEvaluationResult[];
  hypothesisVerdict?: 'holds' | 'fails' | 'not-assessed';
  hypothesisClauseResults?: ClauseEvaluationResult[];
  /** The class the budget gate applied. */
  computeClass?: ComputeClass;
  /** Present when the gate refused the submission. */
  estimatedCellSteps?: number;
  hypothesisForm?: CheckableHypothesis['form'];
  /** Ensemble form: every member's values and whether its clauses hold. */
  memberResults?: EnsembleMemberResult[];
  ensemble?: EnsembleSummary;
  /**
   * The recomputed relaxation-diffusion probe's `amplitudeChangesSign`, present when the record
   * claims the probe: `true` means its `D` is not a diffusion coefficient.
   */
  relaxationDiffusionAmplitudeChangesSign?: boolean;
}

export interface CommunityIndexEntry {
  id: string;
  title: string;
  author: string;
  authorType: SubmissionAuthorType;
  hypothesis: string;
  hypothesisVerdict?: 'holds' | 'fails' | 'not-assessed';
  hypothesisForm?: CheckableHypothesis['form'];
  /** Ensemble form only: the plan is the `ensemblePlan` of a benchmark task on `main` (ADR-002 D1). */
  preregistered?: boolean;
  /** Ensemble form only: every member's values and whether its clauses hold (ADR-002 D6). */
  memberResults?: EnsembleMemberResult[];
  ensemble?: { membersTotal: number; membersHold?: number };
  submittedAt: string;
  labVersion: string;
  path: string;
  width: number;
  height: number;
  stepCount: number;
  liveCells: number;
  blockEntropyBits: number;
  ruleOrder: number | null;
  isReversible: boolean;
  isParticleConserving: boolean;
  reversibilityPassed: boolean;
  stateHash: string;
  reproductionMode: SubmissionReproduction['mode'];
  verificationTier: SubmissionVerificationTier;
  verifiedLayers: VerifiedLayer[];
  referencesCount: number;
  references?: SubmissionReference[];
  physics?: CommunityIndexPhysics;
  runPassport?: SubmissionRunPassport;
  benchmarkSummary?: CommunityBenchmarkSummary;
  formalProof?: SubmissionFormalProof;
  formalProofStatus?: FormalProofVerificationStatus;
  corrections?: SubmissionCorrection[];
  isObsoletedBy?: SubmissionObsoletion;
  obsoletes?: string;
}

const DOI_REGEX = /^10\.\d{4,9}\/\S+$/;
const OPENALEX_ID_REGEX = /^W\d+$/;

const CORRECTION_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CORRECTIONS = 20;
const MIN_CORRECTION_REASON_LENGTH = 15;
const MAX_CORRECTION_REASON_LENGTH = 500;
const CORRECTION_KEYS = new Set(['date', 'field', 'oldText', 'reason']);
const OBSOLETION_KEYS = new Set(['id', 'date', 'reason']);

function isValidCorrectionDate(value: unknown): value is string {
  if (typeof value !== 'string' || !CORRECTION_DATE_REGEX.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateCorrectionReason(value: unknown, label: string, errors: string[]): void {
  if (
    typeof value !== 'string' ||
    value.trim().length < MIN_CORRECTION_REASON_LENGTH ||
    value.length > MAX_CORRECTION_REASON_LENGTH
  ) {
    errors.push(
      `${label}.reason must be a string of ${MIN_CORRECTION_REASON_LENGTH}..${MAX_CORRECTION_REASON_LENGTH} characters.`,
    );
  }
}

/**
 * Validates `corrections` (ADR-001 D4): each entry names the date, the corrected field, the
 * earlier wording and the reason. Dates are not before the submission date and do not go back
 * in array order; `oldText` must differ from the field's current wording.
 */
export function validateCorrections(
  raw: Record<string, unknown>,
  errors: string[],
): SubmissionCorrection[] | undefined {
  const rawList = raw.corrections;
  if (rawList === undefined) return undefined;
  if (!Array.isArray(rawList) || rawList.length < 1 || rawList.length > MAX_CORRECTIONS) {
    errors.push(`Field "corrections" must be an array of 1..${MAX_CORRECTIONS} entries.`);
    return undefined;
  }
  const submittedDay =
    typeof raw.submittedAt === 'string' && !Number.isNaN(Date.parse(raw.submittedAt))
      ? new Date(raw.submittedAt).toISOString().slice(0, 10)
      : null;
  const out: SubmissionCorrection[] = [];
  let previousDate: string | null = null;
  rawList.forEach((item, idx) => {
    const label = `corrections[${idx}]`;
    if (!isPlainObject(item)) {
      errors.push(`${label} must be a JSON object.`);
      return;
    }
    const unknownKeys = Object.keys(item).filter((key) => !CORRECTION_KEYS.has(key));
    if (unknownKeys.length > 0) {
      errors.push(`${label} has unknown field(s): ${unknownKeys.join(', ')}.`);
    }
    const errStart = errors.length;
    if (!isValidCorrectionDate(item.date)) {
      errors.push(`${label}.date must be a calendar date "YYYY-MM-DD".`);
    } else {
      if (submittedDay !== null && item.date < submittedDay) {
        errors.push(`${label}.date ${item.date} is before the submission date ${submittedDay}.`);
      }
      if (previousDate !== null && item.date < previousDate) {
        errors.push(`${label}.date ${item.date} goes back from the previous correction (${previousDate}).`);
      }
      previousDate = item.date;
    }
    if (item.field !== 'title' && item.field !== 'hypothesis') {
      errors.push(`${label}.field must be "title" or "hypothesis".`);
    }
    const maxOld = item.field === 'title' ? 120 : 2000;
    if (typeof item.oldText !== 'string' || item.oldText.trim().length < 1 || item.oldText.length > maxOld) {
      errors.push(`${label}.oldText must be a non-empty string of at most ${maxOld} characters.`);
    } else if (
      (item.field === 'title' || item.field === 'hypothesis') &&
      typeof raw[item.field] === 'string' &&
      (raw[item.field] as string).trim() === item.oldText.trim()
    ) {
      errors.push(`${label}.oldText equals the current ${item.field}; a correction must change the wording.`);
    }
    validateCorrectionReason(item.reason, label, errors);
    if (errors.length === errStart) {
      out.push({
        date: item.date as string,
        field: item.field as SubmissionCorrectedField,
        oldText: item.oldText as string,
        reason: item.reason as string,
      });
    }
  });
  return out.length === rawList.length ? out : undefined;
}

/** Validates `isObsoletedBy` and `obsoletes` (ADR-001 D4, DataCite relation types). */
export function validateObsoletionLinks(raw: Record<string, unknown>, errors: string[]): void {
  const ownId = typeof raw.id === 'string' ? raw.id : null;
  if (raw.isObsoletedBy !== undefined) {
    const link = raw.isObsoletedBy;
    if (!isPlainObject(link)) {
      errors.push('Field "isObsoletedBy" must be a JSON object { id, date, reason }.');
    } else {
      const unknownKeys = Object.keys(link).filter((key) => !OBSOLETION_KEYS.has(key));
      if (unknownKeys.length > 0) {
        errors.push(`isObsoletedBy has unknown field(s): ${unknownKeys.join(', ')}.`);
      }
      if (typeof link.id !== 'string' || !ID_REGEX.test(link.id)) {
        errors.push('isObsoletedBy.id must be a submission id.');
      } else if (link.id === ownId) {
        errors.push('isObsoletedBy.id must name another record.');
      }
      if (!isValidCorrectionDate(link.date)) {
        errors.push('isObsoletedBy.date must be a calendar date "YYYY-MM-DD".');
      }
      validateCorrectionReason(link.reason, 'isObsoletedBy', errors);
    }
  }
  if (raw.obsoletes !== undefined) {
    if (typeof raw.obsoletes !== 'string' || !ID_REGEX.test(raw.obsoletes)) {
      errors.push('Field "obsoletes" must be a submission id.');
    } else if (raw.obsoletes === ownId) {
      errors.push('Field "obsoletes" must name another record.');
    }
  }
}

export function validateReferences(
  rawRefs: unknown,
  errors: string[],
): SubmissionReference[] | undefined {
  if (rawRefs === undefined) return undefined;
  if (!Array.isArray(rawRefs) || rawRefs.length < 1 || rawRefs.length > 20) {
    errors.push('Field "references" must be a non-empty array of 1..20 reference objects.');
    return undefined;
  }

  const normalized: SubmissionReference[] = [];
  for (let i = 0; i < rawRefs.length; i += 1) {
    const item = rawRefs[i];
    if (!isPlainObject(item)) {
      errors.push(`references[${i}] must be a JSON object.`);
      continue;
    }

    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (title.length < 3 || title.length > 300) {
      errors.push(`references[${i}].title must be a string of 3..300 characters.`);
    }

    const authors = typeof item.authors === 'string' ? item.authors.trim() : '';
    if (authors.length < 1 || authors.length > 200) {
      errors.push(`references[${i}].authors must be a string of 1..200 characters.`);
    }

    const year = item.year;
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 2100) {
      errors.push(`references[${i}].year must be an integer between 1900 and 2100.`);
    }

    let doi: string | undefined;
    if (item.doi !== undefined) {
      if (typeof item.doi !== 'string' || !DOI_REGEX.test(item.doi.trim())) {
        errors.push(`references[${i}].doi must match /^10\\.\\d{4,9}\\/\\S+$/.`);
      } else {
        doi = item.doi.trim();
      }
    }

    let openAlexId: string | undefined;
    if (item.openAlexId !== undefined) {
      if (typeof item.openAlexId !== 'string' || !OPENALEX_ID_REGEX.test(item.openAlexId.trim())) {
        errors.push(`references[${i}].openAlexId must match /^W\\d+$/.`);
      } else {
        openAlexId = item.openAlexId.trim();
      }
    }

    let url: string | undefined;
    if (item.url !== undefined) {
      if (typeof item.url !== 'string' || !item.url.trim().startsWith('https://')) {
        errors.push(`references[${i}].url must be an https:// URL.`);
      } else {
        url = item.url.trim();
      }
    }

    if (typeof year === 'number') {
      normalized.push({
        title,
        authors,
        year,
        ...(doi ? { doi } : {}),
        ...(openAlexId ? { openAlexId } : {}),
        ...(url ? { url } : {}),
      });
    }
  }

  return errors.length === 0 ? normalized : undefined;
}

const TASK_ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const BENCHMARK_OUTCOMES = new Set<BenchmarkOutcome>(['pass', 'fail', 'error', 'timeout']);
const PASSPORT_STRING_FIELDS = [
  'model',
  'modelRevision',
  'quantFile',
  'lora',
  'controlVector',
  'inferenceEngine',
  'inferenceEngineVersion',
  'harness',
  'harnessVersion',
  'reasoningEffort',
] as const;

export function validateRunPassport(
  raw: unknown,
  errors: string[],
): SubmissionRunPassport | undefined {
  if (!isPlainObject(raw)) {
    errors.push('Field "runPassport" must be a JSON object.');
    return undefined;
  }
  if (raw.provenance !== 'self-reported') {
    errors.push('Field "runPassport.provenance" must equal "self-reported".');
  }

  const out: SubmissionRunPassport = { provenance: 'self-reported' };

  for (const key of PASSPORT_STRING_FIELDS) {
    const val = raw[key];
    if (val === undefined) continue;
    if (val === null) {
      out[key] = null;
      continue;
    }
    if (typeof val !== 'string' || val.length > 200) {
      errors.push(`Field "runPassport.${key}" must be null or a string of at most 200 characters.`);
    } else {
      out[key] = val.trim();
    }
  }

  if (raw.temperature !== undefined) {
    if (raw.temperature === null) {
      out.temperature = null;
    } else if (
      typeof raw.temperature !== 'number' ||
      !Number.isFinite(raw.temperature) ||
      raw.temperature < 0 ||
      raw.temperature > 5
    ) {
      errors.push('Field "runPassport.temperature" must be null or a finite number in 0..5.');
    } else {
      out.temperature = raw.temperature;
    }
  }

  if (raw.maxTokens !== undefined) {
    if (raw.maxTokens === null) {
      out.maxTokens = null;
    } else if (
      typeof raw.maxTokens !== 'number' ||
      !Number.isInteger(raw.maxTokens) ||
      raw.maxTokens < 1 ||
      raw.maxTokens > 10_000_000
    ) {
      errors.push('Field "runPassport.maxTokens" must be null or an integer in 1..10000000.');
    } else {
      out.maxTokens = raw.maxTokens;
    }
  }

  return errors.length === 0 ? out : undefined;
}

const FORMAL_THEOREM_REGEX = /^[A-Za-z][A-Za-z0-9_.]{2,159}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export function validateFormalProof(
  raw: unknown,
  errors: string[],
): SubmissionFormalProof | undefined {
  if (!isPlainObject(raw)) {
    errors.push('Field "formalProof" must be a JSON object.');
    return undefined;
  }

  const theorem = typeof raw.theorem === 'string' ? raw.theorem.trim() : '';
  if (!FORMAL_THEOREM_REGEX.test(theorem)) {
    errors.push('Field "formalProof.theorem" must match /^[A-Za-z][A-Za-z0-9_.]{2,159}$/.');
  }

  const specHash = typeof raw.specHash === 'string' ? raw.specHash.trim() : '';
  if (!SHA256_HEX_REGEX.test(specHash)) {
    errors.push('Field "formalProof.specHash" must be a 64-character lowercase hex SHA-256 digest.');
  }

  const leanVersion = typeof raw.leanVersion === 'string' ? raw.leanVersion.trim() : '';
  if (leanVersion.length === 0 || leanVersion.length > 40) {
    errors.push('Field "formalProof.leanVersion" must be a non-empty string (<= 40 chars).');
  }

  if (typeof raw.axiomsVerified !== 'boolean') {
    errors.push('Field "formalProof.axiomsVerified" must be a boolean.');
  }

  let proofUrl: string | null | undefined;
  if (raw.proofUrl !== undefined) {
    if (raw.proofUrl === null) {
      proofUrl = null;
    } else if (
      typeof raw.proofUrl !== 'string' ||
      raw.proofUrl.trim().length > 300 ||
      !raw.proofUrl.trim().startsWith('https://')
    ) {
      errors.push('Field "formalProof.proofUrl" must be null or an https:// URL (<= 300 chars).');
    } else {
      proofUrl = raw.proofUrl.trim();
    }
  }

  if (errors.length > 0) return undefined;

  return {
    theorem,
    specHash,
    leanVersion,
    axiomsVerified: raw.axiomsVerified as boolean,
    ...(proofUrl !== undefined ? { proofUrl } : {}),
  };
}

export function validateBenchmarkRun(
  raw: unknown,
  errors: string[],
): SubmissionBenchmarkRun | undefined {
  if (!isPlainObject(raw)) {
    errors.push('Field "benchmarkRun" must be a JSON object.');
    return undefined;
  }

  if (typeof raw.taskId !== 'string' || !TASK_ID_REGEX.test(raw.taskId)) {
    errors.push('Field "benchmarkRun.taskId" must match /^[a-z0-9][a-z0-9._-]{1,79}$/.');
  }
  if (raw.taskVersion !== undefined && raw.taskVersion !== null) {
    if (typeof raw.taskVersion !== 'string' || raw.taskVersion.length > 32) {
      errors.push('Field "benchmarkRun.taskVersion" must be null or a string of at most 32 characters.');
    }
  }
  if (typeof raw.taskPrompt !== 'string' || raw.taskPrompt.trim().length < 1 || raw.taskPrompt.length > 4000) {
    errors.push('Field "benchmarkRun.taskPrompt" must be a non-empty string of 1..4000 characters.');
  }
  if (typeof raw.seed !== 'string' || raw.seed.trim().length < 1 || raw.seed.length > 128) {
    errors.push('Field "benchmarkRun.seed" must be a non-empty string of 1..128 characters.');
  }
  if (
    raw.outcome !== undefined &&
    (typeof raw.outcome !== 'string' || !BENCHMARK_OUTCOMES.has(raw.outcome as BenchmarkOutcome))
  ) {
    errors.push('Field "benchmarkRun.outcome" must be "pass", "fail", "error", or "timeout".');
  }
  if (raw.failureReason !== undefined && raw.failureReason !== null) {
    if (typeof raw.failureReason !== 'string' || raw.failureReason.length > 2000) {
      errors.push('Field "benchmarkRun.failureReason" must be null or a string of at most 2000 characters.');
    }
  }
  if (!isPlainObject(raw.initialState)) {
    errors.push('Field "benchmarkRun.initialState" must be a JSON object.');
  }
  if (!Array.isArray(raw.commandLog) || raw.commandLog.length > MAX_COMMAND_LOG_LENGTH) {
    errors.push(`Field "benchmarkRun.commandLog" must be an array of at most ${MAX_COMMAND_LOG_LENGTH} commands.`);
  } else {
    for (let i = 0; i < raw.commandLog.length; i += 1) {
      const entry = raw.commandLog[i];
      if (!isPlainObject(entry)) {
        errors.push(`benchmarkRun.commandLog[${i}] must be a JSON object.`);
        continue;
      }
      if (!isPlainObject(entry.command)) {
        errors.push(`benchmarkRun.commandLog[${i}].command must be a JSON object.`);
      }
      if (typeof entry.ok !== 'boolean') {
        errors.push(`benchmarkRun.commandLog[${i}].ok must be a boolean.`);
      }
      if (entry.code !== undefined && entry.code !== null && typeof entry.code !== 'string') {
        errors.push(`benchmarkRun.commandLog[${i}].code must be null or a string.`);
      }
    }
  }

  if (raw.usage !== undefined) {
    if (!isPlainObject(raw.usage)) {
      errors.push('Field "benchmarkRun.usage" must be a JSON object.');
    } else {
      const u = raw.usage;
      for (const tokKey of ['inputTokens', 'outputTokens', 'reasoningTokens', 'totalTokens'] as const) {
        const tv = u[tokKey];
        if (
          tv !== undefined &&
          tv !== null &&
          (typeof tv !== 'number' || !Number.isSafeInteger(tv) || tv < 0)
        ) {
          errors.push(`Field "benchmarkRun.usage.${tokKey}" must be null or a non-negative integer.`);
        }
      }
      if (
        u.wallTimeMs !== undefined &&
        u.wallTimeMs !== null &&
        (typeof u.wallTimeMs !== 'number' || !Number.isFinite(u.wallTimeMs) || u.wallTimeMs < 0)
      ) {
        errors.push('Field "benchmarkRun.usage.wallTimeMs" must be null or a non-negative number.');
      }
      if (
        u.attempts !== undefined &&
        u.attempts !== null &&
        (typeof u.attempts !== 'number' || !Number.isInteger(u.attempts) || u.attempts < 1)
      ) {
        errors.push('Field "benchmarkRun.usage.attempts" must be null or an integer >= 1.');
      }
    }
  }

  if (raw.replayVerified !== undefined && typeof raw.replayVerified !== 'boolean') {
    errors.push('Field "benchmarkRun.replayVerified" must be a boolean.');
  }

  return errors.length === 0 ? (raw as unknown as SubmissionBenchmarkRun) : undefined;
}

export function classifySubmissionVerification(sub: ExperimentSubmissionV1): {
  verificationTier: SubmissionVerificationTier;
  verifiedLayers: VerifiedLayer[];
} {
  const verifiedLayers: VerifiedLayer[] = ['state-hash', 'observables', 'reversibility'];
  const phys = sub.claimed.physics;
  if (phys) {
    verifiedLayers.push('physics-snapshot');
    if (Array.isArray(phys.radialBins) && phys.radialBins.length > 0) {
      verifiedLayers.push('structure-factor-bins');
    }
    if (phys.tracking) {
      verifiedLayers.push('component-tracking');
    }
    if (claimedRelaxationDiffusion(phys)) {
      verifiedLayers.push('mode-diffusion');
    }
    if (phys.loschmidtEcho) {
      verifiedLayers.push('loschmidt-echo');
    }
  }
  if (sub.benchmarkRun) {
    verifiedLayers.push('command-replay');
  }

  const hasDynamical = Boolean(phys && (phys.tracking || claimedRelaxationDiffusion(phys) || phys.loschmidtEcho));
  const verificationTier: SubmissionVerificationTier = sub.benchmarkRun
    ? 'benchmark-replayed'
    : hasDynamical
      ? 'physics-dynamical'
      : phys
        ? 'physics-snapshot'
        : 'legacy-1.5';

  return { verificationTier, verifiedLayers };
}

function extractClaimedPhysics(
  engine: MargolusEngine,
  opts?: SubmissionPhysicsOptions,
  computed?: ComputedPhysicsNotes,
): SubmissionClaimedPhysics {
  const radialBinCount = opts?.radialBins ?? 8;
  if (!Number.isInteger(radialBinCount) || radialBinCount < 2 || radialBinCount > 128) {
    throw new Error('Field "radialBins" must be an integer between 2 and 128.');
  }

  const snap = measurePhysicsSnapshot(engine, { connectivity: 4, radialBins: radialBinCount });
  const result: SubmissionClaimedPhysics = {
    parsevalMeanS: snap.structureFactor.parsevalMeanS,
    expectedWhiteNoiseS: snap.structureFactor.expectedWhiteNoiseS,
    fundamentalKx1: snap.structureFactor.fundamentalModes.kx1,
    fundamentalKy1: snap.structureFactor.fundamentalModes.ky1,
    canonicalPx: snap.momentum.canonicalMomentum.px,
    canonicalPy: snap.momentum.canonicalMomentum.py,
    displacementJx: snap.momentum.ruleDisplacementCurrent.jx,
    displacementJy: snap.momentum.ruleDisplacementCurrent.jy,
    componentCount4: snap.components.componentCount,
    maxComponentSize4: snap.components.maxSize,
    radialBinCount,
    radialBins: snap.structureFactor.radialBins,
  };

  if (opts?.tracking) {
    const tr = trackConnectedComponents(engine, {
      deltaSteps: opts.tracking.deltaSteps,
      connectivity: opts.tracking.connectivity ?? 4,
    });
    result.tracking = {
      deltaSteps: tr.deltaSteps,
      connectivity: tr.connectivity,
      unwrapStride: tr.unwrapStride,
      matchedCount: tr.matchedCount,
      unmatchedBefore: tr.unmatchedBefore,
      unmatchedAfter: tr.unmatchedAfter,
      totalTrackedMomentum: tr.totalTrackedMomentum,
    };
  }

  if (opts?.modeRelaxationDiffusion !== undefined && opts?.modeDiffusion !== undefined) {
    throw new Error(
      'physicsOptions carries both "modeRelaxationDiffusion" and its former name "modeDiffusion"; pass one.',
    );
  }
  const diffusionOptions = opts?.modeRelaxationDiffusion ?? opts?.modeDiffusion;
  if (diffusionOptions) {
    const diff = measureModeDiffusion(engine, diffusionOptions);
    if (computed) computed.relaxationDiffusionAmplitudeChangesSign = diff.amplitudeChangesSign;
    result.modeRelaxationDiffusion = {
      scope: diff.scope,
      usesCurrentField: diff.usesCurrentField,
      baseDensity: diff.baseDensity,
      amplitude: diff.amplitude,
      modeIndex: diff.modeIndex,
      steps: diff.steps,
      sampleEvery: diff.sampleEvery,
      trials: diff.trials,
      seed: diff.seed,
      diffusionCoefficientD: diff.diffusionCoefficientD,
      rSquared: diff.rSquared,
      fittedDecayRate: diff.fittedDecayRate,
    };
  }

  if (opts?.loschmidtEcho) {
    const echo = measureLoschmidtEcho(engine, {
      steps: opts.loschmidtEcho.steps,
      sampleEvery: 1,
      x: opts.loschmidtEcho.x,
      y: opts.loschmidtEcho.y,
    });
    result.loschmidtEcho = {
      steps: echo.steps,
      perturbCoord: echo.perturbCoord,
      finalHammingDistance: echo.finalHammingDistance,
      maxHammingDistance: echo.maxHammingDistance,
      finalDamageFraction: echo.finalDamageFraction,
      meanDamageFraction: echo.meanDamageFraction,
    };
  }

  return result;
}

export interface CommunityCatalogIndex {
  schemaVersion: 1;
  updatedAt: string;
  count: number;
  tierCounts: Record<SubmissionVerificationTier, number>;
  outcomeCounts: Record<BenchmarkOutcome, number>;
  entries: CommunityIndexEntry[];
}

function feedUint32LE(hash: bigint, val: number): bigint {
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const v = val >>> 0;
  let h = hash;
  h = ((h ^ BigInt(v & 0xff)) * prime) & mask;
  h = ((h ^ BigInt((v >>> 8) & 0xff)) * prime) & mask;
  h = ((h ^ BigInt((v >>> 16) & 0xff)) * prime) & mask;
  h = ((h ^ BigInt((v >>> 24) & 0xff)) * prime) & mask;
  return h;
}

function feedByte(hash: bigint, byte: number): bigint {
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  return ((hash ^ BigInt(byte & 0xff)) * prime) & mask;
}

/**
 * Computes a deterministic 64-bit FNV-1a digest over lattice geometry, nextPhase,
 * 16-entry rule table, and every cell bit.
 */
export function computeStateHash(
  width: number,
  height: number,
  nextPhase: Phase,
  rule: ArrayLike<number>,
  cells: ArrayLike<number>,
): string {
  let h = 0xcbf29ce484222325n;
  h = feedUint32LE(h, width);
  h = feedUint32LE(h, height);
  h = feedByte(h, nextPhase);
  for (let i = 0; i < 16; i += 1) {
    h = feedByte(h, rule[i] ?? 0);
  }
  const len = width * height;
  for (let i = 0; i < len; i += 1) {
    h = feedByte(h, cells[i] ?? 0);
  }
  return `fnv1a64:${h.toString(16).padStart(16, '0')}`;
}

/**
 * Computes a deterministic 64-bit FNV-1a digest over the UTF-16 code units of `text`, two bytes
 * each, low byte first.
 */
export function computeTextHash(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    h = feedByte(h, unit & 0xff);
    h = feedByte(h, unit >>> 8);
  }
  return `fnv1a64:${h.toString(16).padStart(16, '0')}`;
}

/**
 * `JSON.stringify` with the keys of every object in code-unit order, so that two texts of one JSON
 * value give one text.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortJsonKeys(value));
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (!isPlainObject(value)) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = sortJsonKeys(value[key]);
  return sorted;
}

/**
 * The last part of a record's `id`, after the date and the slug of the title (ADR-001 D4): the first
 * 8 characters of `stateHash`. A record that carries a checkable hypothesis is another record when
 * only the block differs (ADR-002 D6, Identity), so the 8 characters are then read from a digest of
 * `stateHash` and the canonical JSON of the block.
 */
/**
 * Published records whose id was built before the block entered the suffix (ADR-002 D6 note): they
 * keep the id they were created with, since a published record is never rewritten (ADR-001 D4).
 */
const LEGACY_RECORD_IDS: ReadonlyMap<string, string> = new Map([
  // id -> recordIdDigest of the published record (its stateHash and block), so the exemption
  // holds for that exact record only, not for any submission that borrows its id (Anti #281).
  ['2026-12-08-cluster-block-entropy-a-one-step-fall-th-3e230dfe', 'fnv1a64:771c37a9d243276e'],
]);

/** The digest whose first 8 hex characters end a record `id`: `stateHash`, or its digest with the block. */
export function recordIdDigest(stateHash: string, checkableHypothesis?: CheckableHypothesis): string {
  return checkableHypothesis === undefined
    ? stateHash
    : computeTextHash(`${stateHash}\n${canonicalJson(checkableHypothesis)}`);
}

export function recordIdSuffix(stateHash: string, checkableHypothesis?: CheckableHypothesis): string {
  const digest = recordIdDigest(stateHash, checkableHypothesis);
  return digest.slice('fnv1a64:'.length, 'fnv1a64:'.length + 8);
}

/**
 * Normalizes free text into a safe ASCII slug (max 40 chars, fallback "experiment").
 */
export function sanitizeSlug(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'experiment';
}

function normalizeRevCheckSteps(raw?: number): number {
  if (raw === undefined) return 100;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 2000) {
    throw new Error('Field "reversibilityCheckSteps" must be an integer between 1 and 2000.');
  }
  return raw;
}

function collectLiveCoords(engine: MargolusEngine): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  const w = engine.width;
  const cells = engine.cells;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] === 1) {
      coords.push([i % w, Math.floor(i / w)]);
    }
  }
  return coords;
}

function buildPresetUrl(repro: PresetReproduction): string {
  const qs = new URLSearchParams({
    size: String(repro.width),
    preset: repro.preset,
    seed: repro.seed,
    density: String(repro.density),
    rule: repro.rule.join(','),
    steps: String(repro.steps),
  });
  if (repro.allowNonReversible) {
    qs.set('allowNonReversible', '1');
  }
  return `${LIVE_LAB_URL}?${qs.toString()}`;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Strips control characters, collapses line breaks, neutralizes @mentions,
 * and escapes Markdown/HTML metacharacters for untrusted inline prose.
 */
export function sanitizeMarkdownInline(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/@([A-Za-z0-9_-])/g, '@\u200B$1')
    .replace(/([\\`*_{}\[\]()#<>!|~])/g, '\\$1');
}

/**
 * Sanitizes untrusted text for single-backtick Markdown inline code spans (also safe inside tables).
 */
export function sanitizeCodeSpan(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/`/g, "'")
    .replace(/\|/g, '\\|')
    .replace(/@([A-Za-z0-9_-])/g, '@\u200B$1');
}

/**
 * Sanitizes untrusted submission titles for GitHub Issue titles.
 */
export function sanitizeIssueTitle(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/@([A-Za-z0-9_-])/g, '@\u200B$1')
    .slice(0, 140);
}

export interface SubmissionCellStepOptions {
  benchmarkTasks?: readonly BenchmarkTaskConditionSpec[];
  /** `false` leaves the members out, for a caller that will not run them. */
  includeEnsemble?: boolean;
  /** `false` leaves the sound's gas out, for a caller that will not render it. */
  includeSound?: boolean;
}

/**
 * Estimates worst-case total cell-steps needed to verify a candidate submission bundle
 * across initial reconstruction, reversibility check, physics measurements, benchmark replay
 * with the records it imports, and the members of an ensemble plan (ADR-002 D4: before any member
 * runs). `includeEnsemble: false` leaves the members out, for a caller that will not run them.
 */
export function estimateSubmissionCellSteps(
  candidate: unknown,
  options?: SubmissionCellStepOptions,
): number | null {
  if (!isPlainObject(candidate)) return null;
  const repro = candidate.reproduction;
  if (!isPlainObject(repro)) return null;

  let width: unknown;
  let height: unknown;
  let presetSteps = 0;

  if (repro.mode === 'snapshot') {
    const snap = repro.snapshot;
    if (!isPlainObject(snap)) return null;
    width = snap.width;
    height = snap.height;
  } else {
    width = repro.width;
    height = repro.height;
    if (repro.mode === 'preset') {
      if (typeof repro.steps !== 'number' || !Number.isFinite(repro.steps) || repro.steps < 0) {
        return null;
      }
      presetSteps = repro.steps;
    }
  }

  const revSteps = candidate.reversibilityCheckSteps;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    typeof revSteps !== 'number' ||
    !Number.isFinite(revSteps) ||
    revSteps <= 0
  ) {
    return null;
  }

  let dynamicalSteps = 0;
  const claimed = candidate.claimed;
  if (isPlainObject(claimed) && isPlainObject(claimed.physics)) {
    const p = claimed.physics;
    if (isPlainObject(p.tracking)) {
      const ds = p.tracking.deltaSteps;
      if (typeof ds === 'number' && Number.isFinite(ds) && ds > 0) {
        dynamicalSteps += ds;
      }
    }
    const claimedDiffusion = claimedRelaxationDiffusion(p)?.value;
    if (isPlainObject(claimedDiffusion)) {
      const md = claimedDiffusion;
      if (
        typeof md.steps === 'number' &&
        Number.isFinite(md.steps) &&
        md.steps > 0 &&
        typeof md.trials === 'number' &&
        Number.isFinite(md.trials) &&
        md.trials > 0
      ) {
        dynamicalSteps += md.steps * md.trials;
      }
    }
    if (isPlainObject(p.loschmidtEcho)) {
      const leSteps = p.loschmidtEcho.steps;
      if (typeof leSteps === 'number' && Number.isFinite(leSteps) && leSteps > 0) {
        dynamicalSteps += 2 * leSteps;
      }
    }
  }

  let benchCellSteps = 0;
  let benchInitialDims: { width: number; height: number } | undefined;
  const bench = candidate.benchmarkRun;
  if (isPlainObject(bench)) {
    const init = bench.initialState;
    let initW = width;
    let initH = height;
    if (isPlainObject(init)) {
      if (init.mode === 'snapshot' && isPlainObject(init.snapshot)) {
        const snap = init.snapshot;
        if (typeof snap.width === 'number' && Number.isFinite(snap.width) && snap.width > 0) initW = snap.width;
        if (typeof snap.height === 'number' && Number.isFinite(snap.height) && snap.height > 0) initH = snap.height;
      } else {
        if (typeof init.width === 'number' && Number.isFinite(init.width) && init.width > 0) initW = init.width;
        if (typeof init.height === 'number' && Number.isFinite(init.height) && init.height > 0) initH = init.height;
        if (init.mode === 'preset' && typeof init.steps === 'number' && Number.isFinite(init.steps) && init.steps > 0) {
          benchCellSteps += initW * initH * init.steps;
        }
      }
      benchInitialDims = { width: initW, height: initH };
    }
    benchCellSteps += estimateCommandLogCellSteps(initW, initH, bench.commandLog, commandLogCellStepOptions());
  }

  const hypCellSteps = estimateCheckableHypothesisCellSteps(
    width,
    height,
    candidate.checkableHypothesis,
    benchInitialDims,
  );

  let ensembleCellSteps = 0;
  if (options?.includeEnsemble !== false) {
    const hypCheck = validateCheckableHypothesis(candidate.checkableHypothesis, {
      benchmarkTasks: options?.benchmarkTasks,
    });
    if (hypCheck.ok && hypCheck.ensemblePlan) {
      const planCellSteps = estimateEnsemblePlanCellSteps(hypCheck.ensemblePlan, commandLogCellStepOptions());
      if (planCellSteps === null) return null;
      ensembleCellSteps = planCellSteps;
    }
  }

  // ADR-005 D4: a sound with the gas costs one excitation; noise costs no cell-steps.
  const soundCellSteps = options?.includeSound !== false && hasGasSound(candidate) ? SOUND_GAS_CELL_STEPS : 0;

  return (
    width * height * (presetSteps + 2 * revSteps + dynamicalSteps) +
    benchCellSteps +
    hypCellSteps +
    ensembleCellSteps +
    soundCellSteps
  );
}

/**
 * What the estimate of a `commandLog` needs to know about the records its commands import: the
 * verification an imported record gets, as `parseAndValidateImport` runs it, is the cost of the
 * `importJson` command that carries it. The verifier is asked what it decides before any work, so a
 * record it would refuse by its shape or by its class costs nothing.
 */
function commandLogCellStepOptions(): CommandLogCellStepOptions {
  const limit = COMPUTE_CLASS_CELL_STEPS[IMPORTED_SUBMISSION_VERIFICATION.computeClass];
  return {
    estimateImportedSubmission: (document) => {
      let decision: SubmissionVerificationResult;
      try {
        decision = verifySubmission(document, { ...IMPORTED_SUBMISSION_VERIFICATION, estimateOnly: true });
      } catch {
        // A record whose cost cannot be read is costed as the whole class of its verification.
        return limit;
      }
      return decision.valid ? decision.estimatedCellSteps ?? 0 : 0;
    },
  };
}

/** Says where the members of an ensemble plan come from, for the submitter's issue body. */
function describeEnsemblePlanRef(plan: EnsemblePlanRef): string {
  if ('members' in plan) {
    return `${plan.members.length} members; the plan is written in this submission, so it is not preregistered`;
  }
  return `plan of task \`${sanitizeCodeSpan(plan.task.taskId)}\` @ \`${sanitizeCodeSpan(plan.task.taskVersion)}\``;
}

/**
 * Formats a verified ExperimentSubmissionV1 bundle into a canonical GitHub Issue Markdown body
 * containing human-readable summary metadata and the machine-parseable fenced JSON block.
 */
export function formatSubmissionIssueMarkdown(
  submission: ExperimentSubmissionV1,
  extraNote?: string,
  options?: {
    formalSpec?: FormalSpecReference;
    /** The probe's computed `amplitudeChangesSign`; `true` adds RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE under `D`. */
    relaxationDiffusionAmplitudeChangesSign?: boolean;
  },
): string {
  const repro = submission.reproduction;
  const width = repro.mode === 'snapshot' ? repro.snapshot.width : repro.width;
  const height = repro.mode === 'snapshot' ? repro.snapshot.height : repro.height;
  const c = submission.claimed;
  const safeJson = JSON.stringify(submission, null, 2).replace(/`/g, '\\u0060');
  const reproductionUrl = repro.mode === 'preset' ? buildPresetUrl(repro) : null;
  const p = c.physics;
  const formalStatus = submission.formalProof
    ? evaluateFormalProofStatus(submission.formalProof, options?.formalSpec)
    : undefined;
  const formalLabel =
    formalStatus === 'verified-against-spec'
      ? 'Formal Proof (verified against formal-spec.json)'
      : 'Formal Proof (unverified attestation)';

  return [
    `## ${sanitizeMarkdownInline(submission.title)}`,
    '',
    ...(extraNote ? [`> ${extraNote}`, ''] : []),
    `- **Submission ID:** \`${sanitizeCodeSpan(submission.id)}\``,
    `- **Author:** \`${sanitizeCodeSpan(submission.author)}\` (${submission.authorType})`,
    `- **Hypothesis:** ${sanitizeMarkdownInline(submission.hypothesis)}`,
    ...(submission.checkableHypothesis
      ? [
          submission.checkableHypothesis.form === 'ensemble'
            ? `- **Checkable Hypothesis:** \`ensemble\` (${describeEnsemblePlanRef(submission.checkableHypothesis.plan)})`
            : `- **Checkable Hypothesis:** \`replay\` (${submission.checkableHypothesis.clauses.length} clauses)`,
        ]
      : []),
    `- **Lattice / Step:** \`${width}x${height}\`, step \`${c.stepCount}\`, live cells \`${c.liveCells}\``,
    `- **Rule order:** \`${c.ruleOrder ?? 'N/A'}\` | Reversible: \`${c.isReversible}\` | Particle-conserving: \`${c.isParticleConserving}\``,
    `- **Observables:** \`H_2x2 = ${c.blockEntropyBits.toFixed(6)} bits\`, perimeter \`${c.activePerimeterEdges}\`, reversibility(${submission.reversibilityCheckSteps}): \`${c.reversibilityPassed ? 'PASS' : 'FAIL'}\``,
    ...(p
      ? [
          `- **Physics:** \`Parseval S = ${p.parsevalMeanS.toFixed(6)}\`, \`p = (${p.canonicalPx}, ${p.canonicalPy})\`, \`j = (${p.displacementJx}, ${p.displacementJy})\`, \`components4 = ${p.componentCount4}\` (max \`${p.maxComponentSize4}\`)${p.radialBins ? `, \`radialBins = ${p.radialBins.length}\`` : ''}`,
          ...(p.tracking
            ? [
                `- **Tracking (${p.tracking.deltaSteps} steps, ${p.tracking.connectivity}-conn):** matched \`${p.tracking.matchedCount}\` (stride \`${p.tracking.unwrapStride}\`), \`totalTrackedMomentum = (${p.tracking.totalTrackedMomentum.px}, ${p.tracking.totalTrackedMomentum.py})\``,
              ]
            : []),
          ...([p.modeRelaxationDiffusion ?? p.modeDiffusion]
            .filter((pd): pd is SubmissionClaimedDiffusion => pd !== undefined)
            .map((pd) =>
                `- **Mode Relaxation Diffusion (${pd.scope}, usesCurrentField=${String(pd.usesCurrentField)}):** \`mode=${pd.modeIndex}\`, \`rho=${pd.baseDensity}\`, \`D = ${pd.diffusionCoefficientD.toFixed(6)}\`, \`R^2 = ${pd.rSquared.toFixed(6)}\`${options?.relaxationDiffusionAmplitudeChangesSign === true ? `. **${RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE}**` : ''}`,
            )),
          ...(p.loschmidtEcho
            ? [
                `- **Loschmidt Echo (${p.loschmidtEcho.steps} steps @ (${p.loschmidtEcho.perturbCoord.x},${p.loschmidtEcho.perturbCoord.y})):** \`finalHamming = ${p.loschmidtEcho.finalHammingDistance}\`, \`maxHamming = ${p.loschmidtEcho.maxHammingDistance}\`, \`damageFraction = ${p.loschmidtEcho.finalDamageFraction.toFixed(6)}\``,
              ]
            : []),
        ]
      : []),
    ...(submission.references && submission.references.length > 0
      ? [
          `- **References (${submission.references.length}):** ${submission.references
            .map((r) => `${sanitizeMarkdownInline(r.authors)} (${r.year})${r.doi ? ` [DOI ${sanitizeMarkdownInline(r.doi)}](https://doi.org/${encodeURI(r.doi)})` : r.openAlexId ? ` [OpenAlex ${sanitizeMarkdownInline(r.openAlexId)}](https://openalex.org/${encodeURIComponent(r.openAlexId)})` : ''}`)
            .join('; ')}`,
        ]
      : []),
    ...(submission.runPassport
      ? [
          `- **Run Passport (self-reported):** model=\`${sanitizeCodeSpan(submission.runPassport.model || 'N/A')}\` rev=\`${sanitizeCodeSpan(submission.runPassport.modelRevision || 'N/A')}\`, quant=\`${sanitizeCodeSpan(submission.runPassport.quantFile || 'N/A')}\`, engine=\`${sanitizeCodeSpan(submission.runPassport.inferenceEngine || 'N/A')}\` (\`${sanitizeCodeSpan(submission.runPassport.inferenceEngineVersion || 'N/A')}\`), harness=\`${sanitizeCodeSpan(submission.runPassport.harness || 'N/A')}\`, reasoning=\`${sanitizeCodeSpan(submission.runPassport.reasoningEffort || 'N/A')}\`, temp=\`${submission.runPassport.temperature ?? 'N/A'}\`, maxTokens=\`${submission.runPassport.maxTokens ?? 'N/A'}\``,
        ]
      : []),
    ...(submission.benchmarkRun
      ? [
          `- **Benchmark Run:** task=\`${sanitizeCodeSpan(submission.benchmarkRun.taskId)}\`, seed=\`${sanitizeCodeSpan(submission.benchmarkRun.seed)}\`, outcome=\`${(submission.benchmarkRun.outcome ?? 'unspecified').toUpperCase()}\`, commands=\`${submission.benchmarkRun.commandLog.length}\`, replayVerified=\`${String(submission.benchmarkRun.replayVerified ?? true)}\`${submission.benchmarkRun.failureReason ? `, reason="${sanitizeMarkdownInline(submission.benchmarkRun.failureReason)}"` : ''}`,
        ]
      : []),
    ...(submission.formalProof
      ? [
          `- **${formalLabel}:** theorem=\`${sanitizeCodeSpan(submission.formalProof.theorem)}\`, lean=\`${sanitizeCodeSpan(submission.formalProof.leanVersion)}\`, axiomsVerified=\`${String(submission.formalProof.axiomsVerified)}\`, specHash=\`${sanitizeCodeSpan(submission.formalProof.specHash.slice(0, 16))}...\``,
        ]
      : []),
    `- **State Hash:** \`${c.stateHash}\``,
    ...(reproductionUrl ? [`- **Reproduce Live:** ${reproductionUrl}`] : []),
    '',
    '### Submission JSON',
    '',
    '```json neon-margolus-submission',
    safeJson,
    '```',
    '',
  ].join('\n');
}

/**
 * Packages the current engine state + hypothesis into a reproducible, hashed submission bundle
 * with ready-to-use GitHub Issue / PR links and Markdown body. Does not mutate the input engine.
 */
export function buildSubmissionFromEngine(
  engine: MargolusEngine,
  params: SnapshotParams,
  input: BuildSubmissionInput,
): BuiltSubmissionBundle {
  const ruleArr = Array.from(engine.rule);
  const titleRaw = (input.title ?? '').trim();
  const title = (titleRaw.length >= 3 ? titleRaw : `Margolus ${engine.width}x${engine.height} Experiment`).slice(0, 120);
  const authorRaw = (input.author ?? '').trim();
  const author = (authorRaw.length > 0 ? authorRaw : 'anonymous').slice(0, 64);
  const authorType: SubmissionAuthorType = input.authorType === 'agent' ? 'agent' : 'human';
  const hypothesisRaw = typeof input.hypothesis === 'string' ? input.hypothesis.trim() : '';
  if (!hypothesisRaw || isPlaceholderHypothesis(hypothesisRaw)) {
    throw new Error(
      `Field "hypothesis" is required and must be a non-placeholder statement (>= ${MIN_HYPOTHESIS_LENGTH} characters). Its shape is checked, not its truth.`,
    );
  }
  const hypothesis = hypothesisRaw.slice(0, 2000);
  const revSteps = normalizeRevCheckSteps(input.reversibilityCheckSteps);

  let references: SubmissionReference[] | undefined;
  if (input.references !== undefined) {
    const refErrors: string[] = [];
    references = validateReferences(input.references, refErrors);
    if (refErrors.length > 0 || !references) {
      throw new Error(refErrors.join(' '));
    }
  }

  let runPassport: SubmissionRunPassport | undefined;
  if (input.runPassport !== undefined) {
    const passErrors: string[] = [];
    runPassport = validateRunPassport(
      { ...input.runPassport, provenance: input.runPassport.provenance ?? 'self-reported' },
      passErrors,
    );
    if (passErrors.length > 0 || !runPassport) {
      throw new Error(passErrors.join(' '));
    }
  }

  let checkableHypothesis: CheckableHypothesis | undefined;
  if (input.checkableHypothesis !== undefined) {
    const hypCheck = validateCheckableHypothesis(input.checkableHypothesis, {
      benchmarkTasks: input.benchmarkTasks,
    });
    if (!hypCheck.ok || !hypCheck.hypothesis) {
      throw new Error(hypCheck.errors.join(' '));
    }
    checkableHypothesis = hypCheck.hypothesis;
  }

  let formalProof: SubmissionFormalProof | undefined;
  if (input.formalProof !== undefined) {
    const fpErrors: string[] = [];
    formalProof = validateFormalProof(input.formalProof, fpErrors);
    if (fpErrors.length > 0 || !formalProof) {
      throw new Error(fpErrors.join(' '));
    }
  }

  const submittedAtRaw = input.submittedAt ?? new Date().toISOString();
  const parsedDate = Date.parse(submittedAtRaw);
  const submittedAt = Number.isNaN(parsedDate)
    ? new Date().toISOString()
    : new Date(parsedDate).toISOString();
  const datePrefix = submittedAt.slice(0, 10);

  // Clone into an isolated engine to keep caller engine untouched
  const probe = new MargolusEngine({
    width: engine.width,
    height: engine.height,
    rule: ruleArr,
    nextPhase: engine.nextPhase,
    stepCount: engine.stepCount,
  });
  probe.loadState(engine.cells, engine.nextPhase, engine.stepCount);

  const stateHash = computeStateHash(
    probe.width,
    probe.height,
    probe.nextPhase,
    probe.rule,
    probe.cells,
  );
  const analysis = analyzeRule(ruleArr);
  const obs = measureFieldObservables(probe);
  const rev = runReversibilitySelfTest(probe, revSteps, 'en');

  const computedPhysicsNotes: ComputedPhysicsNotes = {};
  const claimed: SubmissionClaimedMetrics = {
    stepCount: probe.stepCount,
    nextPhase: probe.nextPhase,
    liveCells: obs.liveCells,
    stateHash,
    ruleOrder: analysis.order,
    isReversible: analysis.isReversible,
    isParticleConserving: analysis.isParticleConserving,
    blockEntropyBits: obs.blockEntropyBits,
    activePerimeterEdges: obs.activePerimeterEdges,
    reversibilityPassed: rev.passed,
    physics: extractClaimedPhysics(probe, input.physicsOptions, computedPhysicsNotes),
  };
  if (input.sound !== undefined) {
    const soundErrors: string[] = [];
    const sound = validateClaimedSound(input.sound, soundErrors);
    if (!sound) throw new Error(soundErrors.join(' '));
    claimed.sound = sound;
  }

  const allowNonReversible = !analysis.isReversible;
  let reproduction: SubmissionReproduction | null = null;

  // Prefer ultra-compact deterministic preset replay when exact
  if (
    !params.edited &&
    probe.stepCount >= 0 &&
    probe.stepCount <= 5000 &&
    probe.width === probe.height &&
    VALID_FIELD_SIZES.has(probe.width) &&
    VALID_PRESETS.has(params.preset) &&
    params.seed.trim().length > 0 &&
    Number.isFinite(params.density) &&
    params.density >= 0 &&
    params.density <= 1
  ) {
    const replay = new MargolusEngine({
      width: probe.width,
      height: probe.height,
      rule: ruleArr,
    });
    applyPreset(replay, params.preset, params.seed, params.density);
    for (let i = 0; i < probe.stepCount; i += 1) {
      replay.stepForward();
    }
    const replayHash = computeStateHash(
      replay.width,
      replay.height,
      replay.nextPhase,
      replay.rule,
      replay.cells,
    );
    if (replayHash === stateHash && replay.nextPhase === probe.nextPhase) {
      reproduction = {
        mode: 'preset',
        width: probe.width as FieldSize,
        height: probe.height as FieldSize,
        preset: params.preset,
        seed: params.seed,
        density: params.density,
        rule: ruleArr,
        ...(allowNonReversible ? { allowNonReversible: true } : {}),
        steps: probe.stepCount,
      };
    }
  }

  if (!reproduction && obs.liveCells <= MAX_SPARSE_COORDS) {
    reproduction = {
      mode: 'sparse',
      width: probe.width,
      height: probe.height,
      nextPhase: probe.nextPhase,
      stepCount: probe.stepCount,
      rule: ruleArr,
      ...(allowNonReversible ? { allowNonReversible: true } : {}),
      liveCoords: collectLiveCoords(probe),
      params: { ...params },
    };
  }

  if (!reproduction) {
    reproduction = {
      mode: 'snapshot',
      snapshot: exportSnapshot(probe, params, { name: title, description: hypothesis }),
      ...(allowNonReversible ? { allowNonReversible: true } : {}),
    };
  }

  let benchmarkRun: SubmissionBenchmarkRun | undefined;
  if (input.benchmarkRun !== undefined) {
    const benchErrors: string[] = [];
    const validatedBench = validateBenchmarkRun(input.benchmarkRun, benchErrors);
    if (benchErrors.length > 0 || !validatedBench) {
      throw new Error(benchErrors.join(' '));
    }
    const initCheck = reconstructEngineFromReproduction(
      validatedBench.initialState as unknown as Record<string, unknown>,
      benchErrors,
      'benchmarkRun.initialState',
    );
    if (benchErrors.length > 0 || !initCheck.engine || !initCheck.params) {
      throw new Error(benchErrors.join(' '));
    }
    const replay = replayCommandLog(initCheck.engine, initCheck.params, validatedBench.commandLog);
    if (!replay.ok) {
      throw new Error(`benchmarkRun command replay failed: ${replay.errors.join(' ')}`);
    }
    const replayedHash = computeStateHash(
      replay.engine.width,
      replay.engine.height,
      replay.engine.nextPhase,
      replay.engine.rule,
      replay.engine.cells,
    );
    if (
      replayedHash !== stateHash ||
      replay.engine.stepCount !== probe.stepCount ||
      replay.engine.nextPhase !== probe.nextPhase ||
      replay.engine.getLiveCount() !== obs.liveCells
    ) {
      throw new Error(
        `benchmarkRun replayed state (${replayedHash}, step=${replay.engine.stepCount}) does not match submission state (${stateHash}, step=${probe.stepCount}).`,
      );
    }
    benchmarkRun = { ...validatedBench, replayVerified: true };
  }

  const baseSlug =
    benchmarkRun && benchmarkRun.outcome && benchmarkRun.outcome !== 'pass'
      ? `${title} ${benchmarkRun.outcome}`
      : title;
  const slug = sanitizeSlug(baseSlug);
  const hashShort = recordIdSuffix(stateHash, checkableHypothesis);
  const id = `${datePrefix}-${slug}-${hashShort}`;
  const filename = `${id}.json`;

  const submission: ExperimentSubmissionV1 = {
    schemaVersion: SUBMISSION_SCHEMA_VERSION,
    kind: SUBMISSION_KIND,
    id,
    title,
    author,
    authorType,
    hypothesis,
    ...(checkableHypothesis ? { checkableHypothesis } : {}),
    submittedAt,
    labVersion: input.labVersion,
    reproduction,
    reversibilityCheckSteps: revSteps,
    claimed,
    ...(references && references.length > 0 ? { references } : {}),
    ...(runPassport ? { runPassport } : {}),
    ...(benchmarkRun ? { benchmarkRun } : {}),
    ...(formalProof ? { formalProof } : {}),
  };

  const json = JSON.stringify(submission, null, 2);
  const reproductionUrl =
    reproduction.mode === 'preset' ? buildPresetUrl(reproduction) : null;

  const issueMarkdown = formatSubmissionIssueMarkdown(submission, undefined, {
    ...(computedPhysicsNotes.relaxationDiffusionAmplitudeChangesSign !== undefined
      ? { relaxationDiffusionAmplitudeChangesSign: computedPhysicsNotes.relaxationDiffusionAmplitudeChangesSign }
      : {}),
  });

  const issueBase = `https://github.com/${REPO_OWNER}/${REPO_NAME}/issues/new`;
  const fullIssueParams = new URLSearchParams({
    template: 'experiment_submission.yml',
    labels: 'experiment,community-submission',
    title: `[Submission]: ${title}`,
    submission_json: json,
    notes: reproductionUrl
      ? `Reproduce live: ${reproductionUrl}`
      : `Reproduction mode: ${reproduction.mode}`,
  });
  let githubIssueUrl = `${issueBase}?${fullIssueParams.toString()}`;
  let issueUrlTruncated = false;
  if (githubIssueUrl.length > MAX_GITHUB_URL_LENGTH) {
    issueUrlTruncated = true;
    const shortParams = new URLSearchParams({
      template: 'experiment_submission.yml',
      labels: 'experiment,community-submission',
      title: `[Submission]: ${title}`,
      submission_json:
        'PASTE COPIED SUBMISSION JSON FROM CLIPBOARD HERE (payload exceeded URL length limit).',
      notes: `State hash: ${stateHash}`,
    });
    githubIssueUrl = `${issueBase}?${shortParams.toString()}`;
  }

  const prBase = `https://github.com/${REPO_OWNER}/${REPO_NAME}/new/main`;
  const fullPrParams = new URLSearchParams({
    filename: `public/experiments/community/${filename}`,
    value: `${json}\n`,
  });
  let githubPrFileUrl = `${prBase}?${fullPrParams.toString()}`;
  let prUrlTruncated = false;
  if (githubPrFileUrl.length > MAX_GITHUB_URL_LENGTH) {
    prUrlTruncated = true;
    const shortPrParams = new URLSearchParams({
      filename: `public/experiments/community/${filename}`,
      value: '// PASTE COPIED SUBMISSION JSON FROM CLIPBOARD HERE (Ctrl+V)\n',
    });
    githubPrFileUrl = `${prBase}?${shortPrParams.toString()}`;
  }

  return {
    submission,
    json,
    filename,
    reproductionUrl,
    githubIssueUrl,
    githubPrFileUrl,
    issueUrlTruncated,
    prUrlTruncated,
    issueMarkdown,
  };
}

function checkFloatMatch(
  field: string,
  actual: unknown,
  expected: number,
  errors: string[],
): void {
  if (typeof actual !== 'number' || !Number.isFinite(actual) || Math.abs(actual - expected) > 1e-4) {
    errors.push(`${field} mismatch: claimed ${String(actual)}, recomputed ${expected}.`);
  }
}

function verifyClaimedPhysics(
  engine: MargolusEngine,
  pClaimed: Record<string, unknown>,
  errors: string[],
  computed?: ComputedPhysicsNotes,
): SubmissionClaimedPhysics {
  let radialBinCount = 8;
  if (pClaimed.radialBinCount !== undefined) {
    if (
      typeof pClaimed.radialBinCount !== 'number' ||
      !Number.isInteger(pClaimed.radialBinCount) ||
      pClaimed.radialBinCount < 2 ||
      pClaimed.radialBinCount > 128
    ) {
      errors.push('physics.radialBinCount must be an integer between 2 and 128.');
    } else {
      radialBinCount = pClaimed.radialBinCount;
    }
  }

  const baseSnap = measurePhysicsSnapshot(engine, { connectivity: 4, radialBins: radialBinCount });
  const recomputedPhysics: SubmissionClaimedPhysics = {
    parsevalMeanS: baseSnap.structureFactor.parsevalMeanS,
    expectedWhiteNoiseS: baseSnap.structureFactor.expectedWhiteNoiseS,
    fundamentalKx1: baseSnap.structureFactor.fundamentalModes.kx1,
    fundamentalKy1: baseSnap.structureFactor.fundamentalModes.ky1,
    canonicalPx: baseSnap.momentum.canonicalMomentum.px,
    canonicalPy: baseSnap.momentum.canonicalMomentum.py,
    displacementJx: baseSnap.momentum.ruleDisplacementCurrent.jx,
    displacementJy: baseSnap.momentum.ruleDisplacementCurrent.jy,
    componentCount4: baseSnap.components.componentCount,
    maxComponentSize4: baseSnap.components.maxSize,
  };

  for (const intKey of [
    'canonicalPx',
    'canonicalPy',
    'componentCount4',
    'maxComponentSize4',
  ] as const) {
    if (pClaimed[intKey] !== recomputedPhysics[intKey]) {
      errors.push(
        `physics.${intKey} mismatch: claimed ${String(pClaimed[intKey])}, recomputed ${recomputedPhysics[intKey]}.`,
      );
    }
  }

  for (const floatKey of [
    'parsevalMeanS',
    'expectedWhiteNoiseS',
    'fundamentalKx1',
    'fundamentalKy1',
    'displacementJx',
    'displacementJy',
  ] as const) {
    checkFloatMatch(`physics.${floatKey}`, pClaimed[floatKey], recomputedPhysics[floatKey], errors);
  }

  if (pClaimed.radialBins !== undefined) {
    const expectedBins = baseSnap.structureFactor.radialBins;
    recomputedPhysics.radialBinCount = radialBinCount;
    recomputedPhysics.radialBins = expectedBins;
    if (!Array.isArray(pClaimed.radialBins) || pClaimed.radialBins.length !== expectedBins.length) {
      errors.push(
        `physics.radialBins must be an array of length ${expectedBins.length} matching radialBinCount=${radialBinCount}.`,
      );
    } else {
      for (let i = 0; i < expectedBins.length; i += 1) {
        const bin = pClaimed.radialBins[i];
        const exp = expectedBins[i];
        if (!isPlainObject(bin)) {
          errors.push(`physics.radialBins[${i}] must be a JSON object.`);
          continue;
        }
        if (bin.modeCount !== exp.modeCount) {
          errors.push(
            `physics.radialBins[${i}].modeCount mismatch: claimed ${String(bin.modeCount)}, recomputed ${exp.modeCount}.`,
          );
        }
        checkFloatMatch(`physics.radialBins[${i}].k`, bin.k, exp.k, errors);
        checkFloatMatch(`physics.radialBins[${i}].meanS`, bin.meanS, exp.meanS, errors);
      }
    }
  }

  if (pClaimed.tracking !== undefined) {
    if (!isPlainObject(pClaimed.tracking)) {
      errors.push('Field "physics.tracking" must be a JSON object.');
    } else {
      const tr = pClaimed.tracking;
      const deltaSteps = tr.deltaSteps;
      const connectivity = tr.connectivity;
      if (
        typeof deltaSteps !== 'number' ||
        !Number.isInteger(deltaSteps) ||
        deltaSteps < 1 ||
        deltaSteps > 64
      ) {
        errors.push('physics.tracking.deltaSteps must be an integer between 1 and 64.');
      } else if (connectivity !== 4 && connectivity !== 8) {
        errors.push('physics.tracking.connectivity must be 4 or 8.');
      } else {
        const res = trackConnectedComponents(engine, { deltaSteps, connectivity });
        recomputedPhysics.tracking = {
          deltaSteps: res.deltaSteps,
          connectivity: res.connectivity,
          unwrapStride: res.unwrapStride,
          matchedCount: res.matchedCount,
          unmatchedBefore: res.unmatchedBefore,
          unmatchedAfter: res.unmatchedAfter,
          totalTrackedMomentum: res.totalTrackedMomentum,
        };
        for (const intKey of [
          'unwrapStride',
          'matchedCount',
          'unmatchedBefore',
          'unmatchedAfter',
        ] as const) {
          if (tr[intKey] !== recomputedPhysics.tracking[intKey]) {
            errors.push(
              `physics.tracking.${intKey} mismatch: claimed ${String(tr[intKey])}, recomputed ${recomputedPhysics.tracking[intKey]}.`,
            );
          }
        }
        if (!isPlainObject(tr.totalTrackedMomentum)) {
          errors.push('Field "physics.tracking.totalTrackedMomentum" must be a JSON object.');
        } else {
          checkFloatMatch(
            'physics.tracking.totalTrackedMomentum.px',
            tr.totalTrackedMomentum.px,
            res.totalTrackedMomentum.px,
            errors,
          );
          checkFloatMatch(
            'physics.tracking.totalTrackedMomentum.py',
            tr.totalTrackedMomentum.py,
            res.totalTrackedMomentum.py,
            errors,
          );
        }
      }
    }
  }

  const claimedDiffusion = claimedRelaxationDiffusion(pClaimed);
  if (pClaimed.modeRelaxationDiffusion !== undefined && pClaimed.modeDiffusion !== undefined) {
    errors.push(
      'physics carries both "modeRelaxationDiffusion" and its former name "modeDiffusion"; a record holds one.',
    );
  } else if (claimedDiffusion !== undefined) {
    const dk = `physics.${claimedDiffusion.key}`;
    if (!isPlainObject(claimedDiffusion.value)) {
      errors.push(`Field "${dk}" must be a JSON object.`);
    } else {
      const md = claimedDiffusion.value;
      if (md.scope !== 'rule-ensemble-probe') {
        errors.push(`${dk}.scope must be "rule-ensemble-probe".`);
      }
      if (md.usesCurrentField !== false) {
        errors.push(`${dk}.usesCurrentField must be false.`);
      }
      if (
        typeof md.baseDensity === 'number' &&
        typeof md.amplitude === 'number' &&
        (md.modeIndex === 1 || md.modeIndex === 2 || md.modeIndex === 4) &&
        typeof md.steps === 'number' &&
        typeof md.sampleEvery === 'number' &&
        typeof md.trials === 'number' &&
        typeof md.seed === 'string'
      ) {
        try {
          const res = measureModeDiffusion(engine, {
            baseDensity: md.baseDensity,
            amplitude: md.amplitude,
            modeIndex: md.modeIndex,
            steps: md.steps,
            sampleEvery: md.sampleEvery,
            trials: md.trials,
            seed: md.seed,
          });
          if (computed) computed.relaxationDiffusionAmplitudeChangesSign = res.amplitudeChangesSign;
          recomputedPhysics[claimedDiffusion.key] = {
            scope: res.scope,
            usesCurrentField: res.usesCurrentField,
            baseDensity: res.baseDensity,
            amplitude: res.amplitude,
            modeIndex: res.modeIndex,
            steps: res.steps,
            sampleEvery: res.sampleEvery,
            trials: res.trials,
            seed: res.seed,
            diffusionCoefficientD: res.diffusionCoefficientD,
            rSquared: res.rSquared,
            fittedDecayRate: res.fittedDecayRate,
          };
          checkFloatMatch(
            `${dk}.diffusionCoefficientD`,
            md.diffusionCoefficientD,
            res.diffusionCoefficientD,
            errors,
          );
          checkFloatMatch(`${dk}.rSquared`, md.rSquared, res.rSquared, errors);
          checkFloatMatch(
            `${dk}.fittedDecayRate`,
            md.fittedDecayRate,
            res.fittedDecayRate,
            errors,
          );
        } catch (err) {
          errors.push(`${dk} invalid: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else {
        errors.push(
          `${dk} must provide valid baseDensity, amplitude, modeIndex (1|2|4), steps, sampleEvery, trials, and seed.`,
        );
      }
    }
  }

  if (pClaimed.loschmidtEcho !== undefined) {
    if (!isPlainObject(pClaimed.loschmidtEcho)) {
      errors.push('Field "physics.loschmidtEcho" must be a JSON object.');
    } else {
      const le = pClaimed.loschmidtEcho;
      const steps = le.steps;
      const coord = le.perturbCoord;
      if (!engine.inverseRule) {
        errors.push('physics.loschmidtEcho requires a reversible rule.');
      } else if (
        typeof steps !== 'number' ||
        !Number.isInteger(steps) ||
        steps < 1 ||
        steps > 2000 ||
        !isPlainObject(coord) ||
        typeof coord.x !== 'number' ||
        typeof coord.y !== 'number' ||
        !Number.isInteger(coord.x) ||
        !Number.isInteger(coord.y) ||
        coord.x < 0 ||
        coord.x >= engine.width ||
        coord.y < 0 ||
        coord.y >= engine.height
      ) {
        errors.push(
          'physics.loschmidtEcho requires integer steps in 1..2000 and in-bounds integer perturbCoord { x, y }.',
        );
      } else {
        const res = measureLoschmidtEcho(engine, {
          steps,
          sampleEvery: 1,
          x: coord.x,
          y: coord.y,
        });
        recomputedPhysics.loschmidtEcho = {
          steps: res.steps,
          perturbCoord: res.perturbCoord,
          finalHammingDistance: res.finalHammingDistance,
          maxHammingDistance: res.maxHammingDistance,
          finalDamageFraction: res.finalDamageFraction,
          meanDamageFraction: res.meanDamageFraction,
        };
        if (le.finalHammingDistance !== res.finalHammingDistance) {
          errors.push(
            `physics.loschmidtEcho.finalHammingDistance mismatch: claimed ${String(le.finalHammingDistance)}, recomputed ${res.finalHammingDistance}.`,
          );
        }
        if (le.maxHammingDistance !== res.maxHammingDistance) {
          errors.push(
            `physics.loschmidtEcho.maxHammingDistance mismatch: claimed ${String(le.maxHammingDistance)}, recomputed ${res.maxHammingDistance}.`,
          );
        }
        checkFloatMatch(
          'physics.loschmidtEcho.finalDamageFraction',
          le.finalDamageFraction,
          res.finalDamageFraction,
          errors,
        );
        checkFloatMatch(
          'physics.loschmidtEcho.meanDamageFraction',
          le.meanDamageFraction,
          res.meanDamageFraction,
          errors,
        );
      }
    }
  }

  return recomputedPhysics;
}

function reconstructEngineFromReproduction(
  reproRaw: Record<string, unknown>,
  errors: string[],
  fieldLabel = 'reproduction',
): { engine?: MargolusEngine; params?: SnapshotParams } {
  const errCountStart = errors.length;
  let engine: MargolusEngine | undefined;
  let params: SnapshotParams | undefined;

  if (reproRaw.mode === 'preset') {
    const w = reproRaw.width;
    const h = reproRaw.height;
    if (typeof w !== 'number' || typeof h !== 'number' || w !== h || !VALID_FIELD_SIZES.has(w)) {
      errors.push(`${fieldLabel}: Preset requires square size width === height in {64, 128, 256, 512}.`);
    }
    if (typeof reproRaw.preset !== 'string' || !VALID_PRESETS.has(reproRaw.preset as PresetId)) {
      errors.push(`${fieldLabel}: Preset has unsupported "preset".`);
    }
    if (typeof reproRaw.seed !== 'string' || reproRaw.seed.trim().length === 0) {
      errors.push(`${fieldLabel}: Preset requires a non-empty string "seed".`);
    }
    if (
      typeof reproRaw.density !== 'number' ||
      !Number.isFinite(reproRaw.density) ||
      reproRaw.density < 0 ||
      reproRaw.density > 1
    ) {
      errors.push(`${fieldLabel}: Preset requires finite "density" in 0..1.`);
    }
    if (
      typeof reproRaw.steps !== 'number' ||
      !Number.isInteger(reproRaw.steps) ||
      reproRaw.steps < 0 ||
      reproRaw.steps > 5000
    ) {
      errors.push(`${fieldLabel}: Preset requires integer "steps" between 0 and 5000.`);
    }
    const allowNonRev = Boolean(reproRaw.allowNonReversible);
    const rv = validateRule(reproRaw.rule);
    if (!rv.validStructure) {
      errors.push(rv.errors[0] ?? `${fieldLabel}: Preset has invalid "rule".`);
    } else if (!rv.isReversible && !allowNonRev) {
      errors.push(`Non-reversible rule rejected unless ${fieldLabel}.allowNonReversible is true.`);
    }

    if (errors.length === errCountStart) {
      engine = new MargolusEngine({
        width: w as number,
        height: h as number,
        rule: reproRaw.rule as number[],
      });
      applyPreset(
        engine,
        reproRaw.preset as PresetId,
        reproRaw.seed as string,
        reproRaw.density as number,
      );
      const steps = reproRaw.steps as number;
      for (let i = 0; i < steps; i += 1) {
        engine.stepForward();
      }
      params = {
        seed: reproRaw.seed as string,
        density: reproRaw.density as number,
        preset: reproRaw.preset as PresetId,
        edited: false,
      };
    }
  } else if (reproRaw.mode === 'sparse') {
    const w = reproRaw.width;
    const h = reproRaw.height;
    if (
      typeof w !== 'number' ||
      !Number.isInteger(w) ||
      w < 2 ||
      w > 2048 ||
      w % 2 !== 0 ||
      typeof h !== 'number' ||
      !Number.isInteger(h) ||
      h < 2 ||
      h > 2048 ||
      h % 2 !== 0
    ) {
      errors.push(`${fieldLabel}: Sparse requires even integer width and height in 2..2048.`);
    }
    if (reproRaw.nextPhase !== 0 && reproRaw.nextPhase !== 1) {
      errors.push(`${fieldLabel}: Sparse requires nextPhase to be 0 or 1.`);
    }
    if (typeof reproRaw.stepCount !== 'number' || !Number.isSafeInteger(reproRaw.stepCount)) {
      errors.push(`${fieldLabel}: Sparse requires safe integer "stepCount".`);
    }
    const allowNonRev = Boolean(reproRaw.allowNonReversible);
    const rv = validateRule(reproRaw.rule);
    if (!rv.validStructure) {
      errors.push(rv.errors[0] ?? `${fieldLabel}: Sparse has invalid "rule".`);
    } else if (!rv.isReversible && !allowNonRev) {
      errors.push(`Non-reversible rule rejected unless ${fieldLabel}.allowNonReversible is true.`);
    }
    if (!Array.isArray(reproRaw.liveCoords)) {
      errors.push(`${fieldLabel}: Sparse requires array "liveCoords".`);
    } else if (reproRaw.liveCoords.length > MAX_SPARSE_COORDS) {
      errors.push(`${fieldLabel}: Sparse supports at most ${MAX_SPARSE_COORDS} coordinates.`);
    }

    if (errors.length === errCountStart) {
      const width = w as number;
      const height = h as number;
      const cells = new Uint8Array(width * height);
      const seen = new Set<number>();
      const coords = reproRaw.liveCoords as unknown[];
      for (let i = 0; i < coords.length; i += 1) {
        const pair = coords[i];
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          typeof pair[0] !== 'number' ||
          typeof pair[1] !== 'number' ||
          !Number.isInteger(pair[0]) ||
          !Number.isInteger(pair[1]) ||
          pair[0] < 0 ||
          pair[0] >= width ||
          pair[1] < 0 ||
          pair[1] >= height
        ) {
          errors.push(`Invalid liveCoords[${i}] coordinate pair.`);
          break;
        }
        const idx = pair[1] * width + pair[0];
        if (seen.has(idx)) {
          errors.push(`Duplicate coordinate (${pair[0]}, ${pair[1]}) in liveCoords.`);
          break;
        }
        seen.add(idx);
        cells[idx] = 1;
      }

      if (errors.length === errCountStart) {
        engine = new MargolusEngine({
          width,
          height,
          rule: reproRaw.rule as number[],
          nextPhase: reproRaw.nextPhase as Phase,
          stepCount: reproRaw.stepCount as number,
        });
        engine.loadState(cells, reproRaw.nextPhase as Phase, reproRaw.stepCount as number);
        const rawP = isPlainObject(reproRaw.params) ? reproRaw.params : {};
        params = {
          seed: typeof rawP.seed === 'string' && rawP.seed.trim() ? rawP.seed : 'sparse',
          density: typeof rawP.density === 'number' && Number.isFinite(rawP.density) ? rawP.density : 0,
          preset:
            typeof rawP.preset === 'string' && VALID_PRESETS.has(rawP.preset as PresetId)
              ? (rawP.preset as PresetId)
              : 'empty',
          edited: rawP.edited !== undefined ? Boolean(rawP.edited) : true,
        };
      }
    }
  } else if (reproRaw.mode === 'snapshot') {
    if (!isPlainObject(reproRaw.snapshot)) {
      errors.push(`${fieldLabel}: Snapshot requires object "snapshot".`);
    } else if (reproRaw.snapshot.kind === SUBMISSION_KIND) {
      // A record nested as a snapshot would be verified at its own size, which no cost estimate reads.
      errors.push(
        `${fieldLabel}: Snapshot must be a lattice snapshot (kind "neon-margolus-snapshot"), not a nested "${SUBMISSION_KIND}".`,
      );
    } else {
      try {
        const parsed = parseAndValidateImport(JSON.stringify(reproRaw.snapshot), 'en', {
          allowNonReversible: Boolean(reproRaw.allowNonReversible),
        });
        if (!parsed.snapshot) {
          errors.push(`${fieldLabel}: Snapshot must contain full cell data (kind "neon-margolus-snapshot").`);
        } else {
          engine = new MargolusEngine({
            width: parsed.config.width,
            height: parsed.config.height,
            rule: parsed.config.rule,
            nextPhase: parsed.snapshot.nextPhase,
            stepCount: parsed.snapshot.stepCount,
          });
          engine.loadState(
            parsed.snapshot.cells,
            parsed.snapshot.nextPhase,
            parsed.snapshot.stepCount,
          );
          params = { ...parsed.snapshot.params };
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  } else {
    errors.push(`Unsupported ${fieldLabel} mode: ${String(reproRaw.mode)}.`);
  }

  return { engine, params };
}

/**
 * Runs every member of an ensemble plan (ADR-002 D1): rebuilds the member's initial state, replays
 * its command log on a private clone, and evaluates `memberClauses` on the result. A member whose
 * state cannot be built or whose script does not replay pushes into `errors` and yields no result.
 * Does not mutate any engine passed in.
 */
function runEnsemblePlan(
  plan: ResolvedEnsemblePlan,
  recomputed: SubmissionClaimedMetrics,
  errors: string[],
): EnsembleMemberResult[] {
  const results: EnsembleMemberResult[] = [];
  // A member no clause of which compares anything holds by construction (ADR-002 D1: the share is
  // of members a condition judged), so its verdict and the share are not published.
  const membersJudged = plan.memberClauses.some((clause) => !clause.bindOnly);
  for (let i = 0; i < plan.members.length; i += 1) {
    const member = plan.members[i];
    const label = `checkableHypothesis.plan.members[${i}] ("${member.memberId}")`;
    const memberErrors: string[] = [];
    const rec = reconstructEngineFromReproduction(member.initialState, memberErrors, label);
    if (memberErrors.length > 0 || !rec.engine || !rec.params) {
      errors.push(...memberErrors);
      continue;
    }
    const initialEngine = cloneReplayEngine(rec.engine);
    // The plan says what to run: every command is expected to succeed, and no response is compared.
    const replay = replayCommandLog(
      rec.engine,
      rec.params,
      member.commandLog.map((entry) => ({ command: entry.command, ok: true })),
    );
    if (!replay.ok) {
      errors.push(...replay.errors.map((e) => `${label}: ${e}`));
      continue;
    }
    const memberEval = evaluateConditionClauses(
      plan.memberClauses,
      { recomputed, stepResults: replay.stepResults, finalEngine: replay.engine, initialEngine },
      { allowMembers: false, forbidVerdictKeys: true },
    );
    if (!memberEval.ok) {
      errors.push(...memberEval.errors.map((e) => `${label}: ${e}`));
      continue;
    }
    const values: Record<string, ConditionScalar> = {};
    plan.memberClauses.forEach((clause, k) => {
      const observed = memberEval.clauseResults[k]?.observed;
      if (clause.id !== undefined && observed !== undefined) values[clause.id] = observed;
    });
    results.push({
      memberId: member.memberId,
      ...(member.group !== undefined ? { group: member.group } : {}),
      values,
      ...(membersJudged ? { holds: memberEval.holds } : {}),
    });
  }
  return results;
}

/**
 * Independently replays and verifies a candidate submission against the Margolus core engine.
 */
export function verifySubmission(
  raw: unknown,
  options?: VerifySubmissionOptions,
): SubmissionVerificationResult {
  const errors: string[] = [];
  if (!isPlainObject(raw)) {
    return { valid: false, errors: ['Submission must be a JSON object.'] };
  }

  if (raw.schemaVersion !== SUBMISSION_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion: expected 1, got ${String(raw.schemaVersion)}.`);
  }
  if (raw.kind !== SUBMISSION_KIND) {
    errors.push(`Invalid kind: expected "${SUBMISSION_KIND}", got ${String(raw.kind)}.`);
  }
  if (typeof raw.id !== 'string' || !ID_REGEX.test(raw.id)) {
    errors.push('Field "id" must match /^[a-z0-9][a-z0-9-]{2,80}$/.');
  }
  if (typeof raw.title !== 'string' || raw.title.trim().length < 3 || raw.title.trim().length > 120) {
    errors.push('Field "title" must be a string of 3..120 characters.');
  }
  if (
    typeof raw.author !== 'string' ||
    raw.author.trim().length < 1 ||
    raw.author.trim().length > 64
  ) {
    errors.push('Field "author" must be a string of 1..64 characters.');
  }
  if (raw.authorType !== 'human' && raw.authorType !== 'agent') {
    errors.push('Field "authorType" must be "human" or "agent".');
  }
  const requireHypothesis = options?.requireHypothesis ?? true;
  if (
    typeof raw.hypothesis !== 'string' ||
    raw.hypothesis.trim().length < 1 ||
    raw.hypothesis.trim().length > 2000
  ) {
    errors.push('Field "hypothesis" must be a string of 1..2000 characters.');
  } else if (requireHypothesis && isPlaceholderHypothesis(raw.hypothesis)) {
    errors.push(
      `Field "hypothesis" must be a non-placeholder statement (>= ${MIN_HYPOTHESIS_LENGTH} characters). Its shape is checked, not its truth.`,
    );
  }
  let validatedCheckableHypothesis: CheckableHypothesis | undefined;
  let resolvedEnsemblePlan: ResolvedEnsemblePlan | undefined;
  let conditionErrorCode: ConditionErrorCode | undefined;
  if (raw.checkableHypothesis !== undefined) {
    const hypCheck = validateCheckableHypothesis(raw.checkableHypothesis, {
      benchmarkTasks: options?.benchmarkTasks,
      resolveTask: options?.evaluateEnsemble !== false,
    });
    if (!hypCheck.ok) {
      conditionErrorCode = hypCheck.code;
      errors.push(...hypCheck.errors);
    } else {
      validatedCheckableHypothesis = hypCheck.hypothesis;
      resolvedEnsemblePlan = hypCheck.ensemblePlan;
    }
  }
  if (raw.references !== undefined) {
    validateReferences(raw.references, errors);
  }
  if (raw.corrections !== undefined || raw.isObsoletedBy !== undefined) {
    if (!options?.allowCorrections) {
      errors.push(
        'Fields "corrections" and "isObsoletedBy" are added by maintainers to a published record (ADR-001 D4); a new submission cannot carry them.',
      );
    } else {
      validateCorrections(raw, errors);
    }
  }
  validateObsoletionLinks(raw, errors);
  if (raw.runPassport !== undefined) {
    validateRunPassport(raw.runPassport, errors);
  }
  let validatedBench: SubmissionBenchmarkRun | undefined;
  if (raw.benchmarkRun !== undefined) {
    validatedBench = validateBenchmarkRun(raw.benchmarkRun, errors);
  }
  let validatedFormalProof: SubmissionFormalProof | undefined;
  if (raw.formalProof !== undefined) {
    validatedFormalProof = validateFormalProof(raw.formalProof, errors);
  }
  if (typeof raw.submittedAt !== 'string' || Number.isNaN(Date.parse(raw.submittedAt))) {
    errors.push('Field "submittedAt" must be a valid ISO timestamp.');
  }
  if (typeof raw.labVersion !== 'string' || parseLabVersion(raw.labVersion) === null) {
    errors.push('Field "labVersion" must be a version MAJOR.MINOR.PATCH (for example "2.4.0").');
  } else if (compareLabVersions(parseLabVersion(raw.labVersion)!, parseLabVersion(LAB_VERSION)!) > 0) {
    // A record cannot have been made by a lab newer than the verifier that checks it.
    errors.push(`Field "labVersion" ${raw.labVersion} is newer than this verifier (${LAB_VERSION}).`);
  }

  const revSteps = raw.reversibilityCheckSteps;
  if (typeof revSteps !== 'number' || !Number.isInteger(revSteps) || revSteps < 1 || revSteps > 2000) {
    errors.push('Field "reversibilityCheckSteps" must be an integer between 1 and 2000.');
  }

  if (!isPlainObject(raw.reproduction)) {
    errors.push('Field "reproduction" must be a JSON object.');
  }
  if (!isPlainObject(raw.claimed)) {
    errors.push('Field "claimed" must be a JSON object.');
  }
  let validatedSound: SubmissionClaimedSound | undefined;
  if (isPlainObject(raw.claimed) && raw.claimed.sound !== undefined) {
    validatedSound = validateClaimedSound(raw.claimed.sound, errors);
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      ...(conditionErrorCode ? { errorCode: conditionErrorCode } : {}),
    };
  }

  // ADR-002 D4: the relay never runs an ensemble; CI runs it under its own class.
  const computeClass = resolveComputeClass(raw, options);
  if (computeClass === 'relay' && validatedCheckableHypothesis?.form === 'ensemble') {
    return {
      valid: false,
      errors: [
        'An ensemble-form checkableHypothesis is verified in CI only, never on the anonymous relay; submit it through a GitHub Issue (ADR-002 D4).',
      ],
      errorCode: 'E_ENSEMBLE_NOT_ALLOWED_ON_RELAY',
      computeClass,
    };
  }
  // ADR-005 D1, D4: the relay never renders a sound, whatever its excitation; CI does.
  if (computeClass === 'relay' && validatedSound) {
    return {
      valid: false,
      errors: ['A record with claimed.sound is verified in CI only, never on the anonymous relay; submit it through a GitHub Issue (ADR-005 D1).'],
      errorCode: 'E_SOUND_NOT_ALLOWED_ON_RELAY',
      computeClass,
    };
  }

  const budgetLimit = options?.maxCellSteps ?? COMPUTE_CLASS_CELL_STEPS[computeClass];
  let estimatedWork: number | null = null;
  if (Number.isFinite(budgetLimit)) {
    estimatedWork = estimateSubmissionCellSteps(raw, {
      benchmarkTasks: options?.benchmarkTasks,
      includeEnsemble: options?.evaluateEnsemble !== false,
      includeSound: options?.evaluateSound !== false,
    });
    if (estimatedWork === null) {
      errors.push(
        `Verification work cannot be estimated from the record's size fields, so it is refused before any work (compute class "${computeClass}").`,
      );
      return { valid: false, errors, errorCode: 'E_COMPUTE_LIMIT', computeClass };
    }
    if (estimatedWork > budgetLimit) {
      errors.push(
        `Estimated verification work (${estimatedWork} cell-steps) exceeds compute budget (${budgetLimit} cell-steps, class "${computeClass}").`,
      );
      return {
        valid: false,
        errors,
        errorCode: 'E_COMPUTE_LIMIT',
        computeClass,
        estimatedCellSteps: estimatedWork,
      };
    }
    // ADR-005 D4: the sound class pays for the gas, never for more lattice than any record gets.
    const soundGas = options?.evaluateSound !== false && hasGasSound(raw) ? SOUND_GAS_CELL_STEPS : 0;
    if (computeClass === 'sound' && options?.maxCellSteps === undefined && estimatedWork - soundGas > MAX_CI_CELL_STEPS) {
      errors.push(
        `Estimated verification work without the sound (${estimatedWork - soundGas} cell-steps) exceeds the submission budget (${MAX_CI_CELL_STEPS} cell-steps): the sound class pays for the gas only.`,
      );
      return {
        valid: false,
        errors,
        errorCode: 'E_COMPUTE_LIMIT',
        computeClass,
        estimatedCellSteps: estimatedWork,
      };
    }
  }
  if (options?.estimateOnly) {
    return {
      valid: true,
      errors: [],
      computeClass,
      ...(estimatedWork !== null ? { estimatedCellSteps: estimatedWork } : {}),
    };
  }

  const reproRaw = raw.reproduction as Record<string, unknown>;
  const claimedRaw = raw.claimed as Record<string, unknown>;
  const { engine } = reconstructEngineFromReproduction(reproRaw, errors, 'reproduction');

  if (errors.length > 0 || !engine) {
    return { valid: false, errors };
  }

  const stateHash = computeStateHash(
    engine.width,
    engine.height,
    engine.nextPhase,
    engine.rule,
    engine.cells,
  );
  const analysis = analyzeRule(Array.from(engine.rule));
  const obs = measureFieldObservables(engine);
  const rev = runReversibilitySelfTest(engine, revSteps as number, 'en');

  const recomputed: SubmissionClaimedMetrics = {
    stepCount: engine.stepCount,
    nextPhase: engine.nextPhase,
    liveCells: obs.liveCells,
    stateHash,
    ruleOrder: analysis.order,
    isReversible: analysis.isReversible,
    isParticleConserving: analysis.isParticleConserving,
    blockEntropyBits: obs.blockEntropyBits,
    activePerimeterEdges: obs.activePerimeterEdges,
    reversibilityPassed: rev.passed,
  };

  if (claimedRaw.stateHash !== recomputed.stateHash) {
    errors.push(
      `stateHash mismatch: claimed "${String(claimedRaw.stateHash)}", recomputed "${recomputed.stateHash}".`,
    );
  } else if (typeof raw.id === 'string') {
    // ADR-002 D6 implementation note: the id ends with the 8 characters recordIdSuffix gives.
    const block = raw.checkableHypothesis as CheckableHypothesis | undefined;
    const expectedSuffix = recordIdSuffix(recomputed.stateHash, block);
    const isLegacyRecord =
      LEGACY_RECORD_IDS.get(raw.id) === recordIdDigest(recomputed.stateHash, block);
    if (!raw.id.endsWith(`-${expectedSuffix}`) && !isLegacyRecord) {
      errors.push(
        `Field "id" must end with "-${expectedSuffix}": the first 8 characters of ${block === undefined ? 'stateHash' : 'the digest of stateHash and the checkable hypothesis block'} (ADR-002 D6).`,
      );
    }
  }
  if (claimedRaw.stepCount !== recomputed.stepCount) {
    errors.push(
      `stepCount mismatch: claimed ${String(claimedRaw.stepCount)}, recomputed ${recomputed.stepCount}.`,
    );
  }
  if (claimedRaw.nextPhase !== recomputed.nextPhase) {
    errors.push(
      `nextPhase mismatch: claimed ${String(claimedRaw.nextPhase)}, recomputed ${recomputed.nextPhase}.`,
    );
  }
  if (claimedRaw.liveCells !== recomputed.liveCells) {
    errors.push(
      `liveCells mismatch: claimed ${String(claimedRaw.liveCells)}, recomputed ${recomputed.liveCells}.`,
    );
  }
  if (claimedRaw.ruleOrder !== recomputed.ruleOrder) {
    errors.push(
      `ruleOrder mismatch: claimed ${String(claimedRaw.ruleOrder)}, recomputed ${String(recomputed.ruleOrder)}.`,
    );
  }
  if (claimedRaw.isReversible !== recomputed.isReversible) {
    errors.push(
      `isReversible mismatch: claimed ${String(claimedRaw.isReversible)}, recomputed ${String(recomputed.isReversible)}.`,
    );
  }
  if (claimedRaw.isParticleConserving !== recomputed.isParticleConserving) {
    errors.push(
      `isParticleConserving mismatch: claimed ${String(claimedRaw.isParticleConserving)}, recomputed ${String(recomputed.isParticleConserving)}.`,
    );
  }
  if (claimedRaw.activePerimeterEdges !== recomputed.activePerimeterEdges) {
    errors.push(
      `activePerimeterEdges mismatch: claimed ${String(claimedRaw.activePerimeterEdges)}, recomputed ${recomputed.activePerimeterEdges}.`,
    );
  }
  if (claimedRaw.reversibilityPassed !== recomputed.reversibilityPassed) {
    errors.push(
      `reversibilityPassed mismatch: claimed ${String(claimedRaw.reversibilityPassed)}, recomputed ${String(recomputed.reversibilityPassed)}.`,
    );
  }
  if (
    typeof claimedRaw.blockEntropyBits !== 'number' ||
    !Number.isFinite(claimedRaw.blockEntropyBits) ||
    Math.abs(claimedRaw.blockEntropyBits - recomputed.blockEntropyBits) > 1e-4
  ) {
    errors.push(
      `blockEntropyBits mismatch: claimed ${String(claimedRaw.blockEntropyBits)}, recomputed ${recomputed.blockEntropyBits}.`,
    );
  }

  const computedPhysicsNotes: ComputedPhysicsNotes = {};
  if (claimedRaw.physics !== undefined || options?.requirePhysics) {
    if (!isPlainObject(claimedRaw.physics)) {
      errors.push('Field "claimed.physics" must be a JSON object.');
    } else {
      recomputed.physics = verifyClaimedPhysics(
        engine,
        claimedRaw.physics as Record<string, unknown>,
        errors,
        computedPhysicsNotes,
      );
    }
  }

  if (validatedSound && options?.evaluateSound !== false) {
    const render = soundRenderer(validatedSound.soundVersion)!;
    try {
      const again = render(validatedSound, CLAIMED_SOUND_LIMITS);
      recomputed.sound = { ...validatedSound, pcmSha256: again.pcmSha256 };
      if (again.pcmSha256 !== validatedSound.pcmSha256) {
        errors.push(
          `claimed.sound.pcmSha256 mismatch: claimed "${validatedSound.pcmSha256}", rendered again "${again.pcmSha256}" (soundVersion ${validatedSound.soundVersion}).`,
        );
      }
    } catch (e) {
      errors.push(`claimed.sound could not be rendered again: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  let benchInitialEngine: MargolusEngine | undefined;
  let benchStepResults: readonly CommandReplayStepResult[] | undefined;
  let computedBenchmarkOutcome: BenchmarkOutcome | undefined;
  let submittedBenchmarkOutcome: BenchmarkOutcome | undefined;
  let benchmarkOutcomeSource: 'verifier' | 'self-reported' | undefined = validatedBench
    ? 'self-reported'
    : undefined;
  let benchmarkClauseResults: ClauseEvaluationResult[] | undefined;

  if (validatedBench) {
    submittedBenchmarkOutcome = validatedBench.outcome;
    const initErrs: string[] = [];
    const initRec = reconstructEngineFromReproduction(
      validatedBench.initialState as unknown as Record<string, unknown>,
      initErrs,
      'benchmarkRun.initialState',
    );
    if (initErrs.length > 0 || !initRec.engine || !initRec.params) {
      errors.push(...initErrs);
    } else {
      benchInitialEngine = cloneReplayEngine(initRec.engine);
      const replay = replayCommandLog(initRec.engine, initRec.params, validatedBench.commandLog);
      benchStepResults = replay.stepResults;
      if (!replay.ok) {
        errors.push(...replay.errors);
      } else {
        const replayedHash = computeStateHash(
          replay.engine.width,
          replay.engine.height,
          replay.engine.nextPhase,
          replay.engine.rule,
          replay.engine.cells,
        );
        if (replayedHash !== stateHash) {
          errors.push(
            `benchmarkRun replay stateHash mismatch: replayed "${replayedHash}", submission "${stateHash}".`,
          );
        }
        if (replay.engine.stepCount !== recomputed.stepCount) {
          errors.push(
            `benchmarkRun replay stepCount mismatch: replayed ${replay.engine.stepCount}, submission ${recomputed.stepCount}.`,
          );
        }
        if (replay.engine.nextPhase !== recomputed.nextPhase) {
          errors.push(
            `benchmarkRun replay nextPhase mismatch: replayed ${replay.engine.nextPhase}, submission ${recomputed.nextPhase}.`,
          );
        }
        if (replay.engine.getLiveCount() !== recomputed.liveCells) {
          errors.push(
            `benchmarkRun replay liveCells mismatch: replayed ${replay.engine.getLiveCount()}, submission ${recomputed.liveCells}.`,
          );
        }

        const taskById = options?.benchmarkTasks?.find((task) => task.taskId === validatedBench.taskId);
        const matchedTask =
          taskById &&
          (validatedBench.taskVersion === undefined ||
            validatedBench.taskVersion === null ||
            taskById.taskVersion === undefined ||
            taskById.taskVersion === validatedBench.taskVersion)
            ? taskById
            : undefined;

        if (taskById && !matchedTask) {
          errors.push(
            `benchmarkRun.taskVersion "${String(validatedBench.taskVersion)}" does not match benchmark task "${taskById.taskId}" (${String(taskById.taskVersion)}).`,
          );
        }

        if (matchedTask?.initialState && errors.length === 0) {
          const taskInitErrs: string[] = [];
          const taskInitRec = reconstructEngineFromReproduction(
            matchedTask.initialState,
            taskInitErrs,
            `benchmarkTask("${matchedTask.taskId}").initialState`,
          );
          if (taskInitErrs.length > 0 || !taskInitRec.engine) {
            errors.push(...taskInitErrs);
          } else {
            const submittedInitHash = computeStateHash(
              benchInitialEngine.width,
              benchInitialEngine.height,
              benchInitialEngine.nextPhase,
              benchInitialEngine.rule,
              benchInitialEngine.cells,
            );
            const expectedInitHash = computeStateHash(
              taskInitRec.engine.width,
              taskInitRec.engine.height,
              taskInitRec.engine.nextPhase,
              taskInitRec.engine.rule,
              taskInitRec.engine.cells,
            );
            if (
              submittedInitHash !== expectedInitHash ||
              benchInitialEngine.stepCount !== taskInitRec.engine.stepCount
            ) {
              errors.push(
                `benchmarkRun.initialState does not match task "${matchedTask.taskId}" initialState.`,
              );
            }
          }
        }

        if (matchedTask?.clauses && matchedTask.clauses.length > 0 && errors.length === 0) {
          const taskEval = evaluateConditionClauses(
            matchedTask.clauses,
            {
              recomputed,
              stepResults: benchStepResults,
              finalEngine: engine,
              initialEngine: benchInitialEngine,
            },
            { allowMembers: false, forbidVerdictKeys: false },
          );
          if (!taskEval.ok) {
            conditionErrorCode ??= taskEval.code;
            errors.push(...taskEval.errors);
          } else {
            benchmarkClauseResults = taskEval.clauseResults;
            if (submittedBenchmarkOutcome === 'error' || submittedBenchmarkOutcome === 'timeout') {
              computedBenchmarkOutcome = undefined;
              benchmarkOutcomeSource = 'self-reported';
            } else {
              computedBenchmarkOutcome = taskEval.holds ? 'pass' : 'fail';
              benchmarkOutcomeSource = 'verifier';
            }
          }
        }
      }
    }
  }

  let hypothesisVerdict: 'holds' | 'fails' | 'not-assessed' | undefined;
  let hypothesisClauseResults: ClauseEvaluationResult[] | undefined;
  let memberResults: EnsembleMemberResult[] | undefined;
  let ensemble: EnsembleSummary | undefined;

  if (errors.length === 0) {
    if (!validatedCheckableHypothesis) {
      hypothesisVerdict = 'not-assessed';
    } else if (validatedCheckableHypothesis.form === 'ensemble' && resolvedEnsemblePlan) {
      // ADR-002 D1: the judge of the ensemble form runs every member, then evaluates the plan once over them.
      if (options?.evaluateEnsemble !== false) {
        memberResults = runEnsemblePlan(resolvedEnsemblePlan, recomputed, errors);
        if (errors.length === 0 && memberResults.length > 0) {
          const hypEval = evaluateConditionClauses(
            resolvedEnsemblePlan.clauses,
            {
              recomputed,
              stepResults: benchStepResults,
              finalEngine: engine,
              initialEngine: benchInitialEngine,
              members: memberResults,
            },
            { allowMembers: true, forbidVerdictKeys: true },
          );
          if (!hypEval.ok) {
            conditionErrorCode ??= hypEval.code;
            errors.push(...hypEval.errors);
          } else {
            hypothesisVerdict = hypEval.holds ? 'holds' : 'fails';
            hypothesisClauseResults = hypEval.clauseResults;
            // A member no clause of which judges carries no verdict (see `runEnsemblePlan`), and the
            // plan then has no share to publish.
            const membersJudged = memberResults.some((m) => m.holds !== undefined);
            ensemble = {
              membersTotal: memberResults.length,
              ...(membersJudged
                ? { membersHold: memberResults.filter((m) => m.holds === true).length }
                : {}),
              preregistered: resolvedEnsemblePlan.source.kind === 'task',
              ...(resolvedEnsemblePlan.knownInAdvance !== undefined
                ? { knownInAdvance: resolvedEnsemblePlan.knownInAdvance }
                : {}),
              planSource: resolvedEnsemblePlan.source,
              estimatedCellSteps:
                estimateEnsemblePlanCellSteps(resolvedEnsemblePlan, commandLogCellStepOptions()) ?? 0,
            };
          }
        }
      }
    } else if (validatedCheckableHypothesis.form === 'replay') {
      const hypEval = evaluateConditionClauses(
        validatedCheckableHypothesis.clauses,
        {
          recomputed,
          stepResults: benchStepResults,
          finalEngine: engine,
          initialEngine: benchInitialEngine,
        },
        { allowMembers: false, forbidVerdictKeys: true },
      );
      if (!hypEval.ok) {
        conditionErrorCode ??= hypEval.code;
        errors.push(...hypEval.errors);
      } else {
        hypothesisVerdict = hypEval.holds ? 'holds' : 'fails';
        hypothesisClauseResults = hypEval.clauseResults;
      }
    }
  }

  const formalProofStatus = validatedFormalProof
    ? evaluateFormalProofStatus(validatedFormalProof, options?.formalSpec)
    : undefined;

  return {
    valid: errors.length === 0,
    errors,
    ...(conditionErrorCode ? { errorCode: conditionErrorCode } : {}),
    computeClass,
    recomputed,
    engine,
    ...(formalProofStatus ? { formalProofStatus } : {}),
    ...(computedBenchmarkOutcome !== undefined ? { computedBenchmarkOutcome } : {}),
    ...(submittedBenchmarkOutcome !== undefined ? { submittedBenchmarkOutcome } : {}),
    ...(benchmarkOutcomeSource !== undefined ? { benchmarkOutcomeSource } : {}),
    ...(benchmarkClauseResults !== undefined ? { benchmarkClauseResults } : {}),
    ...(errors.length === 0 && hypothesisVerdict !== undefined ? { hypothesisVerdict } : {}),
    ...(hypothesisClauseResults !== undefined ? { hypothesisClauseResults } : {}),
    ...(validatedCheckableHypothesis ? { hypothesisForm: validatedCheckableHypothesis.form } : {}),
    ...(errors.length === 0 && memberResults !== undefined ? { memberResults } : {}),
    ...(ensemble !== undefined ? { ensemble } : {}),
    ...(errors.length === 0 && computedPhysicsNotes.relaxationDiffusionAmplitudeChangesSign !== undefined
      ? { relaxationDiffusionAmplitudeChangesSign: computedPhysicsNotes.relaxationDiffusionAmplitudeChangesSign }
      : {}),
    ...(errors.length === 0 ? { submission: raw as unknown as ExperimentSubmissionV1 } : {}),
  };
}

/**
 * Converts a verified submission + replayed engine into a formatVersion=1 snapshot
 * ready to load into the simulator.
 */
export function submissionToSnapshot(
  submission: ExperimentSubmissionV1,
  engine: MargolusEngine,
): MargolusSnapshot {
  const repro = submission.reproduction;
  let params: SnapshotParams;
  if (repro.mode === 'preset') {
    params = {
      seed: repro.seed,
      density: repro.density,
      preset: repro.preset,
      edited: false,
    };
  } else if (repro.mode === 'sparse') {
    params = { ...repro.params };
  } else {
    params = { ...repro.snapshot.params };
  }

  return exportSnapshot(engine, params, {
    name: submission.title,
    description: submission.hypothesis,
  });
}

/**
 * Extracts raw submission JSON text from a GitHub Issue / PR Markdown body.
 */
export function extractSubmissionJsonFromMarkdown(markdown: string): string | null {
  const taggedMatch = markdown.match(/```json\s+neon-margolus-submission\s*\r?\n([\s\S]*?)```/i);
  if (taggedMatch?.[1]) {
    return taggedMatch[1].trim();
  }

  const jsonFenceRegex = /```json\s*\r?\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonFenceRegex.exec(markdown)) !== null) {
    const candidate = m[1].trim();
    if (candidate.includes(SUBMISSION_KIND)) {
      return candidate;
    }
  }

  const anyFenceRegex = /```\s*\r?\n([\s\S]*?)```/g;
  while ((m = anyFenceRegex.exec(markdown)) !== null) {
    const candidate = m[1].trim();
    if (candidate.startsWith('{') && candidate.includes(SUBMISSION_KIND)) {
      return candidate;
    }
  }

  const headingIdx = markdown.search(/###\s*Submission JSON/i);
  const searchRegion = headingIdx >= 0 ? markdown.slice(headingIdx) : markdown;
  const start = searchRegion.indexOf('{');
  const end = searchRegion.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const slice = searchRegion.slice(start, end + 1).trim();
    if (slice.includes(SUBMISSION_KIND)) {
      return slice;
    }
  }

  return null;
}

/**
 * Projects a verified submission into the lightweight Community Lab Database index record.
 */
/**
 * ADR-001 D4: a replaced record and its replacement point at each other, so the disagreement
 * between two records of one experiment is on the record from both sides.
 */
export function checkObsoletionPairs(entries: readonly CommunityIndexEntry[]): string[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const errors: string[] = [];
  for (const entry of entries) {
    if (entry.isObsoletedBy) {
      const replacement = byId.get(entry.isObsoletedBy.id);
      if (!replacement) {
        errors.push(`${entry.id}: isObsoletedBy names "${entry.isObsoletedBy.id}", which is not in the catalogue.`);
      } else if (replacement.obsoletes !== entry.id) {
        errors.push(`${entry.id}: isObsoletedBy names "${replacement.id}", whose "obsoletes" does not point back.`);
      }
    }
    if (entry.obsoletes) {
      const replaced = byId.get(entry.obsoletes);
      if (!replaced) {
        errors.push(`${entry.id}: obsoletes "${entry.obsoletes}", which is not in the catalogue.`);
      } else if (replaced.isObsoletedBy?.id !== entry.id) {
        errors.push(`${entry.id}: obsoletes "${replaced.id}", whose "isObsoletedBy" does not point back.`);
      }
    }
  }
  return errors;
}

/** A record's claimed physics with the verifier's computed flag beside the probe's `D`. */
function indexPhysics(
  physics: SubmissionClaimedPhysics,
  amplitudeChangesSign: boolean | undefined,
): CommunityIndexPhysics {
  const probe = claimedRelaxationDiffusion(physics);
  if (!probe || amplitudeChangesSign === undefined) return physics;
  return { ...physics, [probe.key]: { ...(probe.value as SubmissionClaimedDiffusion), amplitudeChangesSign } };
}

export function toCommunityIndexEntry(
  submission: ExperimentSubmissionV1,
  relativePath: string,
  options?: {
    formalSpec?: FormalSpecReference;
    computedBenchmarkOutcome?: BenchmarkOutcome;
    hypothesisVerdict?: 'holds' | 'fails' | 'not-assessed';
    /** Ensemble form: what the verifier computed about the plan (ADR-002 D6). */
    preregistered?: boolean;
    memberResults?: readonly EnsembleMemberResult[];
    ensemble?: { membersTotal: number; membersHold?: number };
    /** The verifier's recomputed `amplitudeChangesSign`, listed beside the probe's `D`. */
    relaxationDiffusionAmplitudeChangesSign?: boolean;
  },
): CommunityIndexEntry {
  const repro = submission.reproduction;
  const width = repro.mode === 'snapshot' ? repro.snapshot.width : repro.width;
  const height = repro.mode === 'snapshot' ? repro.snapshot.height : repro.height;
  const { verificationTier, verifiedLayers } = classifySubmissionVerification(submission);
  const formalProofStatus =
    submission.formalProof && options?.formalSpec
      ? evaluateFormalProofStatus(submission.formalProof, options.formalSpec)
      : undefined;

  const benchmarkSummary: CommunityBenchmarkSummary | undefined = submission.benchmarkRun
    ? (() => {
        const submittedOutcome = submission.benchmarkRun.outcome;
        const outcome = options?.computedBenchmarkOutcome ?? submittedOutcome ?? 'fail';
        const outcomeSource: 'verifier' | 'self-reported' =
          options?.computedBenchmarkOutcome !== undefined ? 'verifier' : 'self-reported';
        return {
          taskId: submission.benchmarkRun.taskId,
          ...(submission.benchmarkRun.taskVersion !== undefined
            ? { taskVersion: submission.benchmarkRun.taskVersion }
            : {}),
          seed: submission.benchmarkRun.seed,
          outcome,
          ...(submittedOutcome !== undefined ? { submittedOutcome } : {}),
          outcomeSource,
          ...(submission.benchmarkRun.failureReason !== undefined
            ? { failureReason: submission.benchmarkRun.failureReason }
            : {}),
          commandCount: submission.benchmarkRun.commandLog.length,
          replayVerified: submission.benchmarkRun.replayVerified ?? true,
          ...(submission.benchmarkRun.usage ? { usage: submission.benchmarkRun.usage } : {}),
        };
      })()
    : undefined;

  return {
    id: submission.id,
    title: submission.title,
    author: submission.author,
    authorType: submission.authorType,
    hypothesis: submission.hypothesis,
    ...(options?.hypothesisVerdict === 'holds' || options?.hypothesisVerdict === 'fails'
      ? { hypothesisVerdict: options.hypothesisVerdict }
      : {}),
    ...(submission.checkableHypothesis ? { hypothesisForm: submission.checkableHypothesis.form } : {}),
    ...(options?.preregistered !== undefined ? { preregistered: options.preregistered } : {}),
    ...(options?.memberResults && options.memberResults.length > 0
      ? { memberResults: options.memberResults.map((m) => ({ ...m })) }
      : {}),
    ...(options?.ensemble ? { ensemble: { ...options.ensemble } } : {}),
    submittedAt: submission.submittedAt,
    labVersion: submission.labVersion,
    path: relativePath.replace(/^\.?\//, ''),
    width,
    height,
    stepCount: submission.claimed.stepCount,
    liveCells: submission.claimed.liveCells,
    blockEntropyBits: submission.claimed.blockEntropyBits,
    ruleOrder: submission.claimed.ruleOrder,
    isReversible: submission.claimed.isReversible,
    isParticleConserving: submission.claimed.isParticleConserving,
    reversibilityPassed: submission.claimed.reversibilityPassed,
    stateHash: submission.claimed.stateHash,
    reproductionMode: repro.mode,
    verificationTier,
    verifiedLayers,
    referencesCount: submission.references?.length ?? 0,
    ...(submission.references && submission.references.length > 0
      ? { references: submission.references }
      : {}),
    ...(submission.claimed.physics
      ? { physics: indexPhysics(submission.claimed.physics, options?.relaxationDiffusionAmplitudeChangesSign) }
      : {}),
    ...(submission.runPassport ? { runPassport: submission.runPassport } : {}),
    ...(submission.formalProof ? { formalProof: submission.formalProof } : {}),
    ...(formalProofStatus ? { formalProofStatus } : {}),
    ...(benchmarkSummary ? { benchmarkSummary } : {}),
    ...(submission.corrections && submission.corrections.length > 0
      ? { corrections: submission.corrections }
      : {}),
    ...(submission.isObsoletedBy ? { isObsoletedBy: submission.isObsoletedBy } : {}),
    ...(submission.obsoletes ? { obsoletes: submission.obsoletes } : {}),
  };
}
