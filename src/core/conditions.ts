import {
  type CommandLogCellStepOptions,
  type CommandReplayStepResult,
  MAX_COMMAND_LOG_LENGTH,
  READ_ONLY_CONDITION_OPS,
  estimateCommandLogCellSteps,
  estimateSingleCommandCellSteps,
  identifyCanonicalRuleId,
  runReadOnlyReplayOp,
  trackCommandLogDimensions,
} from './commandReplay.ts';
import type { MargolusEngine } from './engine.ts';
import { resolveRuleName } from './rules.ts';
import type { SubmissionClaimedMetrics } from './submission.ts';

export const MIN_REPLAY_CONDITION_TOLERANCE = 1e-5;
export const MIN_ENTROPY_CONDITION_TOLERANCE = 1e-4;
export const RELATIVE_CONDITION_TOLERANCE_CAP = 0.01;
export const MAX_INTEGER_CONDITION_TOLERANCE = 0.5;
export const MAX_MATCH_TOLERANCE = 1;
export const MAX_CONDITION_CLAUSES = 64;
/** ADR-002 D6: an ensemble is one record, so its plan is bounded in members. */
export const MAX_ENSEMBLE_MEMBERS = 512;

export type ConditionOp = 'eq' | 'lt' | 'le' | 'gt' | 'ge';
export type ConditionAggregateFn = 'mean' | 'min' | 'max' | 'share' | 'count';
export type ConditionScalar = number | boolean | null;
export type ConditionErrorCode =
  | 'E_HYPOTHESIS_VERDICT_FORBIDDEN'
  | 'E_UNKNOWN_CONDITION_METRIC'
  | 'E_INVALID_CONDITION_SCHEMA'
  | 'E_COMPUTE_LIMIT'
  | 'E_ENSEMBLE_NOT_ALLOWED_ON_RELAY'
  | 'E_SOUND_NOT_ALLOWED_ON_RELAY';

export interface AggregatePredicate {
  op: ConditionOp;
  value?: ConditionScalar;
  tolerance?: number;
}

export interface CommandLogSelector {
  op: string;
  activeRule?: string;
  matchArgs?: Record<string, unknown>;
  matchTolerance?: number;
  index?: number;
}

export type ConditionAggregateOver =
  | ({ kind: 'commandLog' } & Omit<CommandLogSelector, 'index'> & {
        predicate?: AggregatePredicate;
      })
  | {
      kind: 'refs';
      refs: string[];
      predicate?: AggregatePredicate;
    }
  | {
      kind: 'members';
      /** Restricts the aggregate to the members of this group; absent means every member. */
      group?: string;
      metric?: string;
      predicate?: AggregatePredicate;
    };

export type ConditionSource =
  | { kind: 'claimed' }
  | ({ kind: 'commandLog' } & CommandLogSelector)
  | {
      kind: 'runOp';
      state?: 'final' | 'initial';
      command: Record<string, unknown>;
    }
  | {
      kind: 'aggregate';
      fn: ConditionAggregateFn;
      over: ConditionAggregateOver;
    };

export interface ConditionClause {
  id?: string;
  source: ConditionSource;
  path?: string;
  op?: ConditionOp;
  bindOnly?: boolean;
  value?: ConditionScalar;
  rhsRef?: string;
  scale?: number;
  tolerance?: number;
}

export interface CheckableHypothesisReplay {
  form: 'replay';
  clauses: ConditionClause[];
}

/** One command of an ensemble member's script. The verifier runs it and keeps the response. */
export interface EnsemblePlanCommand {
  command: Record<string, unknown>;
}

/** One run of an ensemble plan: an initial state and the commands the verifier replays on it. */
export interface EnsemblePlanMember {
  memberId: string;
  group?: string;
  initialState: Record<string, unknown>;
  commandLog: EnsemblePlanCommand[];
}

/**
 * The plan of an ensemble (ADR-002 D1): the members, the condition evaluated on each member, and
 * the condition evaluated once over them.
 */
/**
 * What the plan author knew before the plan was fixed (ADR-002 D1 amendment; Nosek et al. 2018,
 * "Challenge 3"). Self-reported: the verifier checks its shape, never its truth.
 */
export interface KnownInAdvance {
  provenance: 'self-reported';
  /** Whether exploratory runs on the same rules preceded the plan. */
  exploratoryRuns: boolean;
  /** What those runs showed; required when `exploratoryRuns` is `true`. */
  note?: string;
}

export const MAX_KNOWN_IN_ADVANCE_NOTE_LENGTH = 500;

export interface EnsemblePlanSpec {
  members: EnsemblePlanMember[];
  memberClauses: ConditionClause[];
  clauses: ConditionClause[];
  /** Required in the `ensemblePlan` of a task: the preregistered path states what was known. */
  knownInAdvance?: KnownInAdvance;
}

/**
 * Where the members of an ensemble plan come from. Exactly one of the two keys is present.
 * A task is named with its version: the plan a record is judged by is the plan of that version,
 * and a plan that changes makes a new record (ADR-002 D6).
 */
export type EnsemblePlanRef =
  | { members: EnsemblePlanMember[] }
  | { task: { taskId: string; taskVersion: string } };

export interface CheckableHypothesisEnsemble {
  form: 'ensemble';
  /**
   * `members` are written in the submission and carry `memberClauses` and `clauses` beside them.
   * `task` names a benchmark task whose `ensemblePlan` holds all three: a plan that sits on `main`
   * before the submission arrives is preregistered (ADR-002 D1, path (a)).
   */
  plan: EnsemblePlanRef;
  memberClauses?: ConditionClause[];
  clauses?: ConditionClause[];
}

export type CheckableHypothesis = CheckableHypothesisReplay | CheckableHypothesisEnsemble;

/** A validated ensemble plan, with its members resolved. */
export interface ResolvedEnsemblePlan {
  members: EnsemblePlanMember[];
  memberClauses: ConditionClause[];
  clauses: ConditionClause[];
  source: { kind: 'inline' } | { kind: 'task'; taskId: string; taskVersion: string };
  /** Present for a plan taken from a task. */
  knownInAdvance?: KnownInAdvance;
}

/** Validates a task plan's `knownInAdvance`; `undefined` with an error when it is missing or malformed. */
export function validateKnownInAdvance(raw: unknown, label: string, errors: string[]): KnownInAdvance | undefined {
  const shape = `${label} must be { provenance?: "self-reported", exploratoryRuns: boolean, note?: string }: a preregistered plan states what was known before it was fixed (ADR-002 D1)`;
  if (!isPlainRecord(raw)) {
    errors.push(`${shape}.`);
    return undefined;
  }
  const allowed = new Set(['provenance', 'exploratoryRuns', 'note']);
  const extra = Object.keys(raw).filter((k) => !allowed.has(k));
  if (extra.length > 0) {
    errors.push(`${shape}; unknown key(s): ${extra.join(', ')}.`);
    return undefined;
  }
  if (raw.provenance !== undefined && raw.provenance !== 'self-reported') {
    errors.push(`${label}.provenance must be "self-reported": the verifier does not check the statement.`);
    return undefined;
  }
  if (typeof raw.exploratoryRuns !== 'boolean') {
    errors.push(`${shape}.`);
    return undefined;
  }
  let note: string | undefined;
  if (raw.note !== undefined) {
    if (
      typeof raw.note !== 'string' ||
      raw.note.trim().length === 0 ||
      raw.note.length > MAX_KNOWN_IN_ADVANCE_NOTE_LENGTH
    ) {
      errors.push(`${label}.note must be a non-empty string of at most ${MAX_KNOWN_IN_ADVANCE_NOTE_LENGTH} characters.`);
      return undefined;
    }
    note = raw.note;
  }
  if (raw.exploratoryRuns && note === undefined) {
    errors.push(`${label}.note is required when exploratoryRuns is true: say what those runs showed.`);
    return undefined;
  }
  return { provenance: 'self-reported', exploratoryRuns: raw.exploratoryRuns, ...(note !== undefined ? { note } : {}) };
}

export interface ConditionEvaluationMember {
  memberId: string;
  group?: string;
  values: Record<string, ConditionScalar>;
  /**
   * Whether every compared clause of the member holds. Absent when no member clause compares
   * anything: a `bindOnly` clause holds by construction, and a member no clause of which judges has
   * no verdict to publish.
   */
  holds?: boolean;
}

/** The verifier's result for one member of an ensemble: published as `memberResults` (ADR-002 D6). */
export type EnsembleMemberResult = ConditionEvaluationMember;

export interface BenchmarkTaskConditionSpec {
  taskId: string;
  taskVersion?: string;
  initialState?: Record<string, unknown>;
  clauses?: ConditionClause[];
  /** A preregistered ensemble plan that a submission's `checkableHypothesis.plan.task` names. */
  ensemblePlan?: EnsemblePlanSpec;
}

export interface ClauseEvaluationResult {
  id?: string;
  observed: ConditionScalar | undefined;
  expected?: ConditionScalar;
  tolerance?: number;
  holds: boolean;
  error?: string;
}

export interface ConditionEvaluationResult {
  ok: boolean;
  code?: ConditionErrorCode;
  errors: string[];
  holds: boolean;
  clauseResults: ClauseEvaluationResult[];
}

export interface ConditionValidationResult {
  ok: boolean;
  code?: ConditionErrorCode;
  errors: string[];
  clauses: ConditionClause[];
}

export interface ConditionEvaluationContext {
  recomputed: SubmissionClaimedMetrics;
  stepResults?: readonly CommandReplayStepResult[];
  finalEngine: MargolusEngine;
  initialEngine?: MargolusEngine;
  members?: readonly ConditionEvaluationMember[];
}

const VALID_OPS = new Set<ConditionOp>(['eq', 'lt', 'le', 'gt', 'ge']);
const VALID_AGG_FNS = new Set<ConditionAggregateFn>(['mean', 'min', 'max', 'share', 'count']);
const ENSEMBLE_MEMBER_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const ENSEMBLE_GROUP_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const BENCHMARK_TASK_ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const FORBIDDEN_VERDICT_KEYS = new Set([
  'verdict',
  'holds',
  'outcome',
  'passed',
  'status',
  'result',
  'submittedOutcome',
]);

const ALLOWED_CLAIMED_PATHS = new Set<string>([
  'stepCount',
  'nextPhase',
  'liveCells',
  'ruleOrder',
  'isReversible',
  'isParticleConserving',
  'blockEntropyBits',
  'activePerimeterEdges',
  'reversibilityPassed',
  'physics.parsevalMeanS',
  'physics.expectedWhiteNoiseS',
  'physics.fundamentalKx1',
  'physics.fundamentalKy1',
  'physics.canonicalPx',
  'physics.canonicalPy',
  'physics.displacementJx',
  'physics.displacementJy',
  'physics.componentCount4',
  'physics.maxComponentSize4',
  'physics.radialBinCount',
  'physics.tracking.deltaSteps',
  'physics.tracking.matchedCount',
  'physics.tracking.unmatchedBefore',
  'physics.tracking.unmatchedAfter',
  'physics.tracking.unwrapStride',
  'physics.tracking.connectivity',
  'physics.tracking.totalTrackedMomentum.px',
  'physics.tracking.totalTrackedMomentum.py',
  'physics.modeRelaxationDiffusion.baseDensity',
  'physics.modeRelaxationDiffusion.amplitude',
  'physics.modeRelaxationDiffusion.modeIndex',
  'physics.modeRelaxationDiffusion.steps',
  'physics.modeRelaxationDiffusion.sampleEvery',
  'physics.modeRelaxationDiffusion.trials',
  'physics.modeRelaxationDiffusion.diffusionCoefficientD',
  'physics.modeRelaxationDiffusion.rSquared',
  'physics.modeRelaxationDiffusion.fittedDecayRate',
  'physics.loschmidtEcho.steps',
  'physics.loschmidtEcho.perturbCoord.x',
  'physics.loschmidtEcho.perturbCoord.y',
  'physics.loschmidtEcho.finalHammingDistance',
  'physics.loschmidtEcho.maxHammingDistance',
  'physics.loschmidtEcho.finalDamageFraction',
  'physics.loschmidtEcho.meanDamageFraction',
]);

const INTEGER_CLAIMED_PATHS = new Set<string>([
  'stepCount',
  'nextPhase',
  'liveCells',
  'ruleOrder',
  'activePerimeterEdges',
  'physics.canonicalPx',
  'physics.canonicalPy',
  'physics.displacementJx',
  'physics.displacementJy',
  'physics.componentCount4',
  'physics.maxComponentSize4',
  'physics.radialBinCount',
  'physics.tracking.deltaSteps',
  'physics.tracking.matchedCount',
  'physics.tracking.unmatchedBefore',
  'physics.tracking.unmatchedAfter',
  'physics.tracking.unwrapStride',
  'physics.tracking.connectivity',
  'physics.modeRelaxationDiffusion.modeIndex',
  'physics.modeRelaxationDiffusion.steps',
  'physics.modeRelaxationDiffusion.sampleEvery',
  'physics.modeRelaxationDiffusion.trials',
  'physics.loschmidtEcho.steps',
  'physics.loschmidtEcho.perturbCoord.x',
  'physics.loschmidtEcho.perturbCoord.y',
  'physics.loschmidtEcho.finalHammingDistance',
  'physics.loschmidtEcho.maxHammingDistance',
]);

const INTEGER_LEAF_FIELDS = new Set<string>([
  'firstRecurrenceStep',
  'minLiveCells',
  'maxLiveCells',
  'stepCount',
  'liveCells',
  'order',
  'steps',
  'matchedCount',
  'unmatchedBefore',
  'unmatchedAfter',
  'windingX',
  'windingY',
  'finalHammingDistance',
  'maxHammingDistance',
  'trials',
  'modeIndex',
  'mismatchedCells',
  'activePerimeterEdges',
]);

const ALLOWED_COMMAND_LOG_OPS = new Set<string>([
  'getState',
  'analyzeRule',
  'testReversibility',
  'measureObservables',
  'measureTrajectory',
  'measurePhysics',
  'measureDiffusion',
  'measureDensityPerturbation',
  'measureLoschmidtEcho',
  'trackComponents',
]);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isScalar(val: unknown): val is ConditionScalar {
  return (
    val === null ||
    typeof val === 'boolean' ||
    (typeof val === 'number' && Number.isFinite(val))
  );
}

function findForbiddenVerdictKey(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenVerdictKey(item);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainRecord(value)) return null;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_VERDICT_KEYS.has(key)) {
      return key;
    }
    const nested = findForbiddenVerdictKey(value[key]);
    if (nested) return nested;
  }
  return null;
}

/**
 * Clauses without the commands they carry: a `runOp` command is a payload the verifier runs on a
 * clone, never a submitted verdict, so its fields are not searched for verdict keys.
 */
function withoutCommandPayloads(clauses: unknown): unknown {
  if (!Array.isArray(clauses)) return clauses;
  return clauses.map((clause) =>
    isPlainRecord(clause) && isPlainRecord(clause.source) && clause.source.kind === 'runOp'
      ? { ...clause, source: { ...clause.source, command: {} } }
      : clause,
  );
}

/**
 * The hypothesis without the commands it carries: the scripts of a plan's members and the `runOp`
 * commands of its clauses. Everything else is searched for a submitted verdict.
 */
function hypothesisWithoutCommands(raw: Record<string, unknown>): Record<string, unknown> {
  const plan = isPlainRecord(raw.plan) ? raw.plan : undefined;
  const members =
    plan && Array.isArray(plan.members)
      ? plan.members.map((member) => (isPlainRecord(member) ? { ...member, commandLog: [] } : member))
      : undefined;
  return {
    ...raw,
    ...(plan && members ? { plan: { ...plan, members } } : {}),
    ...(raw.memberClauses !== undefined ? { memberClauses: withoutCommandPayloads(raw.memberClauses) } : {}),
    ...(raw.clauses !== undefined ? { clauses: withoutCommandPayloads(raw.clauses) } : {}),
  };
}

function parsePathSegments(pathStr: string): string[] | null {
  if (typeof pathStr !== 'string' || pathStr.trim().length === 0 || pathStr.length > 160) {
    return null;
  }
  const segments: string[] = [];
  for (const rawPart of pathStr.split('.')) {
    if (!rawPart) return null;
    const match = rawPart.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?$/);
    if (!match) return null;
    segments.push(match[1]);
    if (match[2] !== undefined) {
      segments.push(match[2]);
    }
  }
  return segments;
}

/**
 * Resolves a dot/index path such as `tracks[0].vx` cleanly against an object.
 */
export function resolveConditionPath(root: unknown, pathStr: string): unknown {
  const segments = parsePathSegments(pathStr);
  if (!segments) return undefined;
  let cur: unknown = root;
  for (const seg of segments) {
    if (Array.isArray(cur)) {
      const idx = Number.parseInt(seg, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length || String(idx) !== seg) {
        return undefined;
      }
      cur = cur[idx];
    } else if (isPlainRecord(cur)) {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
        return undefined;
      }
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function getMinConditionTolerance(source: ConditionSource, pathStr?: string): number {
  if (source.kind === 'claimed' && pathStr === 'blockEntropyBits') {
    return MIN_ENTROPY_CONDITION_TOLERANCE;
  }
  return MIN_REPLAY_CONDITION_TOLERANCE;
}

export function getMaxConditionTolerance(
  source: ConditionSource,
  pathStr: string | undefined,
  expectedValue: number,
): number {
  const relCap = RELATIVE_CONDITION_TOLERANCE_CAP * Math.max(Math.abs(expectedValue), 1);
  const leaf = pathStr ? pathStr.split('.').pop()!.replace(/\[\d+\]$/, '') : undefined;
  const isIntegerMetric =
    (source.kind === 'claimed' && pathStr !== undefined && INTEGER_CLAIMED_PATHS.has(pathStr)) ||
    (source.kind === 'aggregate' && source.fn === 'count') ||
    (leaf !== undefined && INTEGER_LEAF_FIELDS.has(leaf));
  return isIntegerMetric ? Math.min(MAX_INTEGER_CONDITION_TOLERANCE, relCap) : relCap;
}

function validateToleranceValue(
  tol: unknown,
  minTol: number,
  maxTol: number | undefined,
  label: string,
  errors: string[],
): void {
  if (tol === undefined) return;
  if (
    typeof tol !== 'number' ||
    !Number.isFinite(tol) ||
    tol < minTol ||
    (maxTol !== undefined && tol > maxTol)
  ) {
    const upperBound = maxTol !== undefined ? String(maxTol) : 'unbounded (checked against expected value)';
    errors.push(`${label} must be a finite number within [${minTol}, ${upperBound}].`);
  }
}

function canonicalizeRuleFilter(rawRule: string): string | null {
  if (
    rawRule === 'bbm' ||
    rawRule === 'rotation_cw' ||
    rawRule === 'critters' ||
    rawRule === 'hpp_gas' ||
    rawRule === 'single_rotation'
  ) {
    return rawRule;
  }
  return resolveRuleName(rawRule)?.id ?? null;
}

function validateAggregatePredicate(
  rawPred: unknown,
  source: ConditionSource,
  pathStr: string | undefined,
  label: string,
  errors: string[],
): boolean {
  if (!isPlainRecord(rawPred)) {
    errors.push(`${label} must be a JSON object.`);
    return false;
  }
  if (typeof rawPred.op !== 'string' || !VALID_OPS.has(rawPred.op as ConditionOp)) {
    errors.push(`${label}.op must be one of: eq, lt, le, gt, ge.`);
    return false;
  }
  if (!isScalar(rawPred.value)) {
    errors.push(`${label}.value must be a finite number, boolean, or null.`);
    return false;
  }
  if (rawPred.op !== 'eq' && typeof rawPred.value !== 'number') {
    errors.push(`${label}.value must be a finite number when op is "${rawPred.op}".`);
    return false;
  }
  if (rawPred.tolerance !== undefined) {
    if (rawPred.op === 'lt' || rawPred.op === 'gt') {
      errors.push(`${label}.tolerance is not allowed with strict comparator "${rawPred.op}"; use "le"/"ge" or omit tolerance.`);
    } else if (typeof rawPred.value !== 'number') {
      errors.push(`${label}.tolerance is allowed only for numeric comparisons.`);
    } else {
      const maxTol = getMaxConditionTolerance(source, pathStr, rawPred.value);
      validateToleranceValue(rawPred.tolerance, MIN_REPLAY_CONDITION_TOLERANCE, maxTol, `${label}.tolerance`, errors);
    }
  }
  return true;
}

function validateCommandLogSelectorFields(
  obj: Record<string, unknown>,
  label: string,
  allowIndex: boolean,
): ConditionErrorCode | null {
  if (typeof obj.op !== 'string' || !ALLOWED_COMMAND_LOG_OPS.has(obj.op)) {
    return 'E_UNKNOWN_CONDITION_METRIC';
  }
  if (obj.activeRule !== undefined) {
    if (typeof obj.activeRule !== 'string' || !canonicalizeRuleFilter(obj.activeRule)) {
      return 'E_INVALID_CONDITION_SCHEMA';
    }
  }
  if (obj.matchArgs !== undefined && !isPlainRecord(obj.matchArgs)) {
    return 'E_INVALID_CONDITION_SCHEMA';
  }
  if (obj.matchTolerance !== undefined) {
    if (
      typeof obj.matchTolerance !== 'number' ||
      !Number.isFinite(obj.matchTolerance) ||
      obj.matchTolerance < 0 ||
      obj.matchTolerance > MAX_MATCH_TOLERANCE
    ) {
      return 'E_INVALID_CONDITION_SCHEMA';
    }
  }
  if (allowIndex && obj.index !== undefined) {
    if (typeof obj.index !== 'number' || !Number.isInteger(obj.index) || obj.index < 0) {
      return 'E_INVALID_CONDITION_SCHEMA';
    }
  }
  void label;
  return null;
}

/**
 * Validates an array of declarative ADR-002 condition clauses cleanly without evaluation.
 */
export function validateConditionClauses(
  rawClauses: unknown,
  options?: {
    allowMembers?: boolean;
    forbidVerdictKeys?: boolean;
    /** Set for clauses evaluated on an ensemble member, which has no recomputed `claimed` numbers. */
    forbidClaimed?: boolean;
  },
): ConditionValidationResult {
  const errors: string[] = [];
  if (options?.forbidVerdictKeys) {
    // A command is a payload the verifier runs, and its result is its own measurement.
    const hit = findForbiddenVerdictKey(withoutCommandPayloads(rawClauses));
    if (hit) {
      return {
        ok: false,
        code: 'E_HYPOTHESIS_VERDICT_FORBIDDEN',
        errors: [`Forbidden self-reported verdict key "${hit}" in checkableHypothesis clauses.`],
        clauses: [],
      };
    }
  }

  if (!Array.isArray(rawClauses) || rawClauses.length < 1 || rawClauses.length > MAX_CONDITION_CLAUSES) {
    return {
      ok: false,
      code: 'E_INVALID_CONDITION_SCHEMA',
      errors: [`Field "clauses" must be a non-empty array of 1..${MAX_CONDITION_CLAUSES} clause objects.`],
      clauses: [],
    };
  }

  const seenIds = new Set<string>();
  let firstCode: ConditionErrorCode = 'E_INVALID_CONDITION_SCHEMA';

  for (let i = 0; i < rawClauses.length; i += 1) {
    const raw = rawClauses[i];
    const label = `clauses[${i}]`;
    if (!isPlainRecord(raw)) {
      errors.push(`${label} must be a JSON object.`);
      continue;
    }

    if (raw.id !== undefined) {
      if (typeof raw.id !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(raw.id)) {
        errors.push(`${label}.id must match /^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.`);
      } else if (seenIds.has(raw.id)) {
        errors.push(`Duplicate clause id "${raw.id}".`);
      }
    }

    if (!isPlainRecord(raw.source) || typeof raw.source.kind !== 'string') {
      errors.push(`${label}.source must be an object with a string "kind".`);
      continue;
    }

    const src = raw.source;
    const minTol = getMinConditionTolerance(src as ConditionSource, typeof raw.path === 'string' ? raw.path : undefined);

    if (src.kind === 'claimed') {
      if (options?.forbidClaimed) {
        errors.push(
          `${label}.source.kind="claimed" names the submission's own recomputed numbers, which an ensemble member has none of; use "commandLog" or "runOp".`,
        );
      } else if (typeof raw.path !== 'string' || !ALLOWED_CLAIMED_PATHS.has(raw.path)) {
        firstCode = 'E_UNKNOWN_CONDITION_METRIC';
        errors.push(`${label}.path "${String(raw.path)}" is not an allowlisted recomputed claimed metric.`);
      }
    } else if (src.kind === 'commandLog') {
      const selErr = validateCommandLogSelectorFields(src, `${label}.source`, true);
      if (selErr) {
        firstCode = selErr;
        errors.push(`${label}.source specifies an unsupported or malformed commandLog selector (${String(src.op)}).`);
      }
      if (typeof raw.path !== 'string' || !parsePathSegments(raw.path)) {
        errors.push(`${label}.path must be a valid field path on the command response.`);
      }
    } else if (src.kind === 'runOp') {
      if (src.state !== undefined && src.state !== 'final' && src.state !== 'initial') {
        errors.push(`${label}.source.state must be "final" or "initial".`);
      }
      if (!isPlainRecord(src.command) || typeof src.command.op !== 'string') {
        errors.push(`${label}.source.command must be an object with a string "op".`);
      } else if (!READ_ONLY_CONDITION_OPS.has(src.command.op)) {
        firstCode = 'E_UNKNOWN_CONDITION_METRIC';
        errors.push(`${label}.source.command.op "${src.command.op}" is not an allowlisted read-only measurement op.`);
      }
      if (typeof raw.path !== 'string' || !parsePathSegments(raw.path)) {
        errors.push(`${label}.path must be a valid field path on the measurement result.`);
      }
    } else if (src.kind === 'aggregate') {
      if (typeof src.fn !== 'string' || !VALID_AGG_FNS.has(src.fn as ConditionAggregateFn)) {
        errors.push(`${label}.source.fn must be one of: mean, min, max, share, count.`);
      }
      if (!isPlainRecord(src.over) || typeof src.over.kind !== 'string') {
        errors.push(`${label}.source.over must be an object with a string "kind".`);
      } else if (src.over.kind === 'commandLog') {
        const selErr = validateCommandLogSelectorFields(src.over, `${label}.source.over`, false);
        if (selErr) {
          firstCode = selErr;
          errors.push(`${label}.source.over specifies an unsupported commandLog selector (${String(src.over.op)}).`);
        }
        if (src.fn !== 'count' || src.over.predicate !== undefined) {
          if (typeof raw.path !== 'string' || !parsePathSegments(raw.path)) {
            errors.push(`${label}.path is required when aggregate.fn is "${String(src.fn)}"${src.over.predicate !== undefined ? ' with predicate' : ''}.`);
          }
        }
        if (src.fn === 'share') {
          if (src.over.predicate === undefined) {
            errors.push(`${label}.source.over.predicate is required for aggregate.fn="share".`);
          } else {
            validateAggregatePredicate(
              src.over.predicate,
              src as ConditionSource,
              typeof raw.path === 'string' ? raw.path : undefined,
              `${label}.source.over.predicate`,
              errors,
            );
          }
        } else if (src.over.predicate !== undefined) {
          validateAggregatePredicate(
            src.over.predicate,
            src as ConditionSource,
            typeof raw.path === 'string' ? raw.path : undefined,
            `${label}.source.over.predicate`,
            errors,
          );
        }
      } else if (src.over.kind === 'refs') {
        if (!Array.isArray(src.over.refs) || src.over.refs.length < 1) {
          errors.push(`${label}.source.over.refs must be a non-empty array of prior clause ids.`);
        } else {
          for (const refId of src.over.refs) {
            if (typeof refId !== 'string' || !seenIds.has(refId)) {
              errors.push(`${label}.source.over.refs references unknown or later clause "${String(refId)}".`);
            }
          }
        }
        if (src.over.predicate !== undefined) {
          validateAggregatePredicate(
            src.over.predicate,
            src as ConditionSource,
            undefined,
            `${label}.source.over.predicate`,
            errors,
          );
        }
      } else if (src.over.kind === 'members') {
        if (!options?.allowMembers) {
          errors.push(`${label}.source.over.kind="members" requires an ensemble evaluation context.`);
        }
        if (src.over.group !== undefined && (typeof src.over.group !== 'string' || !ENSEMBLE_GROUP_REGEX.test(src.over.group))) {
          errors.push(`${label}.source.over.group must match ${ENSEMBLE_GROUP_REGEX}.`);
        }
        if (
          src.over.metric !== undefined &&
          (typeof src.over.metric !== 'string' || !parsePathSegments(src.over.metric))
        ) {
          errors.push(`${label}.source.over.metric must be a valid metric path.`);
        }
        if (src.over.predicate !== undefined) {
          const predMetric =
            typeof src.over.metric === 'string'
              ? src.over.metric
              : typeof raw.path === 'string'
                ? raw.path
                : undefined;
          if (!predMetric || !parsePathSegments(predMetric)) {
            errors.push(`${label}.source.over.metric (or clause path) must be a valid metric path when predicate is specified.`);
          }
          validateAggregatePredicate(
            src.over.predicate,
            src as ConditionSource,
            predMetric,
            `${label}.source.over.predicate`,
            errors,
          );
        }
      } else {
        errors.push(`${label}.source.over.kind "${String(src.over.kind)}" is not supported.`);
      }
    } else {
      firstCode = 'E_UNKNOWN_CONDITION_METRIC';
      errors.push(`${label}.source.kind "${String(src.kind)}" is not supported.`);
    }

    const bindOnly = raw.bindOnly === true;
    if (raw.bindOnly !== undefined && typeof raw.bindOnly !== 'boolean') {
      errors.push(`${label}.bindOnly must be a boolean.`);
    }

    if (bindOnly) {
      if (typeof raw.id !== 'string') {
        errors.push(`${label} with bindOnly=true must define an "id".`);
      }
      if (raw.op !== undefined || raw.value !== undefined || raw.rhsRef !== undefined || raw.scale !== undefined) {
        errors.push(`${label} with bindOnly=true cannot specify op, value, rhsRef, or scale.`);
      }
      if (raw.tolerance !== undefined) {
        errors.push(`${label} with bindOnly=true cannot specify "tolerance".`);
      }
    } else {
      if (typeof raw.op !== 'string' || !VALID_OPS.has(raw.op as ConditionOp)) {
        errors.push(`${label}.op must be one of: eq, lt, le, gt, ge.`);
      }
      const hasValue = raw.value !== undefined;
      const hasRhsRef = raw.rhsRef !== undefined;
      if (hasValue === hasRhsRef) {
        errors.push(`${label} must specify exactly one of "value" or "rhsRef".`);
      } else if (hasValue) {
        if (!isScalar(raw.value)) {
          errors.push(`${label}.value must be a finite number, boolean, or null.`);
        } else if (raw.op && raw.op !== 'eq' && typeof raw.value !== 'number') {
          errors.push(`${label}.value must be a finite number for comparator "${String(raw.op)}".`);
        }
      } else if (typeof raw.rhsRef !== 'string' || !seenIds.has(raw.rhsRef)) {
        errors.push(`${label}.rhsRef "${String(raw.rhsRef)}" must reference an earlier clause id.`);
      }
      if (raw.scale !== undefined) {
        if (!hasRhsRef) {
          errors.push(`${label}.scale is allowed only with "rhsRef".`);
        } else if (typeof raw.scale !== 'number' || !Number.isFinite(raw.scale)) {
          errors.push(`${label}.scale must be a finite number.`);
        }
      }
      if (raw.tolerance !== undefined) {
        if (raw.op === 'lt' || raw.op === 'gt') {
          errors.push(`${label}.tolerance is not allowed with strict comparator "${raw.op}"; use "le"/"ge" or omit tolerance.`);
        } else if (hasValue && typeof raw.value !== 'number') {
          errors.push(`${label}.tolerance is allowed only for numeric comparisons.`);
        } else {
          const pathForTol =
            src.kind === 'aggregate' &&
            isPlainRecord(src.over) &&
            src.over.kind === 'members' &&
            typeof src.over.metric === 'string'
              ? src.over.metric
              : typeof raw.path === 'string'
                ? raw.path
                : undefined;
          const maxTol =
            typeof raw.value === 'number'
              ? getMaxConditionTolerance(src as ConditionSource, pathForTol, raw.value)
              : undefined;
          validateToleranceValue(raw.tolerance, minTol, maxTol, `${label}.tolerance`, errors);
        }
      }
    }

    if (typeof raw.id === 'string') {
      seenIds.add(raw.id);
    }
  }

  return {
    ok: errors.length === 0,
    ...(errors.length > 0 ? { code: firstCode } : {}),
    errors,
    clauses: errors.length === 0 ? (rawClauses as ConditionClause[]) : [],
  };
}

export interface CheckableHypothesisValidation {
  ok: boolean;
  code?: ConditionErrorCode;
  errors: string[];
  hypothesis?: CheckableHypothesis;
  /** Present for the `ensemble` form: the plan with its members resolved. */
  ensemblePlan?: ResolvedEnsemblePlan;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function validateEnsembleInitialState(state: unknown, label: string, errors: string[]): void {
  if (!isPlainRecord(state)) {
    errors.push(`${label}.initialState must be a reproduction object.`);
    return;
  }
  if (state.mode === 'snapshot') {
    const snap = state.snapshot;
    if (!isPlainRecord(snap) || !isPositiveNumber(snap.width) || !isPositiveNumber(snap.height)) {
      errors.push(`${label}.initialState: snapshot mode requires "snapshot.width" and "snapshot.height".`);
    }
    return;
  }
  if (state.mode !== 'preset' && state.mode !== 'sparse') {
    errors.push(`${label}.initialState.mode must be "preset", "sparse" or "snapshot".`);
    return;
  }
  if (!isPositiveNumber(state.width) || !isPositiveNumber(state.height)) {
    errors.push(`${label}.initialState requires positive "width" and "height".`);
  }
  if (state.mode === 'preset' && (typeof state.steps !== 'number' || !Number.isFinite(state.steps) || state.steps < 0)) {
    errors.push(`${label}.initialState: preset mode requires a non-negative "steps".`);
  }
}

function reproductionDimensions(state: Record<string, unknown>): { width: number; height: number; presetSteps: number } | null {
  if (state.mode === 'snapshot') {
    const snap = state.snapshot;
    if (!isPlainRecord(snap) || !isPositiveNumber(snap.width) || !isPositiveNumber(snap.height)) return null;
    return { width: snap.width, height: snap.height, presetSteps: 0 };
  }
  if (!isPositiveNumber(state.width) || !isPositiveNumber(state.height)) return null;
  const steps = state.steps;
  const presetSteps = state.mode === 'preset' && typeof steps === 'number' && Number.isFinite(steps) && steps >= 0 ? steps : 0;
  return { width: state.width, height: state.height, presetSteps };
}

function validateEnsemblePlanMembers(rawMembers: unknown, label: string, errors: string[]): EnsemblePlanMember[] {
  if (!Array.isArray(rawMembers) || rawMembers.length < 1 || rawMembers.length > MAX_ENSEMBLE_MEMBERS) {
    errors.push(`${label} must be a non-empty array of 1..${MAX_ENSEMBLE_MEMBERS} ensemble members.`);
    return [];
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < rawMembers.length; i += 1) {
    const raw = rawMembers[i];
    const memberLabel = `${label}[${i}]`;
    if (!isPlainRecord(raw)) {
      errors.push(`${memberLabel} must be a JSON object.`);
      continue;
    }
    if (typeof raw.memberId !== 'string' || !ENSEMBLE_MEMBER_ID_REGEX.test(raw.memberId)) {
      errors.push(`${memberLabel}.memberId must match ${ENSEMBLE_MEMBER_ID_REGEX}.`);
    } else if (seenIds.has(raw.memberId)) {
      errors.push(`Duplicate memberId "${raw.memberId}".`);
    } else {
      seenIds.add(raw.memberId);
    }
    if (raw.group !== undefined && (typeof raw.group !== 'string' || !ENSEMBLE_GROUP_REGEX.test(raw.group))) {
      errors.push(`${memberLabel}.group must match ${ENSEMBLE_GROUP_REGEX}.`);
    }
    validateEnsembleInitialState(raw.initialState, memberLabel, errors);
    if (!Array.isArray(raw.commandLog) || raw.commandLog.length < 1 || raw.commandLog.length > MAX_COMMAND_LOG_LENGTH) {
      errors.push(`${memberLabel}.commandLog must be a non-empty array of 1..${MAX_COMMAND_LOG_LENGTH} commands.`);
      continue;
    }
    for (let k = 0; k < raw.commandLog.length; k += 1) {
      const entry = raw.commandLog[k];
      const wellFormed =
        isPlainRecord(entry) &&
        Object.keys(entry).every((key) => key === 'command') &&
        isPlainRecord(entry.command) &&
        typeof entry.command.op === 'string';
      if (!wellFormed) {
        errors.push(`${memberLabel}.commandLog[${k}] must be an object whose only key is "command", with a string "op".`);
      }
    }
  }
  return errors.length === 0 ? (rawMembers as EnsemblePlanMember[]) : [];
}

function validateEnsemblePlanClauses(
  rawClauses: unknown,
  label: string,
  isMemberClauses: boolean,
  errors: string[],
  members?: EnsemblePlanMember[],
): ConditionClause[] {
  const check = validateConditionClauses(rawClauses, {
    allowMembers: !isMemberClauses,
    forbidVerdictKeys: true,
    ...(isMemberClauses ? { forbidClaimed: true } : {}),
  });
  if (!check.ok) {
    errors.push(...check.errors.map((e) => `${label}: ${e}`));
    return [];
  }
  if (!isMemberClauses) validatePlanClausesAboutMembers(check.clauses, members ?? [], label, errors);
  return check.clauses;
}

/**
 * A `share` or `count` of members, against a fixed value no observed value can fail. A share lies
 * in [0, 1] and a count in [0, members it counts]; `le`, `ge` and `eq` move by the tolerance the
 * clause is evaluated with, `lt` and `gt` do not. A clause over a group with no member never holds,
 * which the evaluation reports, so it is not refused here.
 */
function unfalsifiableMembersThreshold(clause: ConditionClause, membersInScope: number): string | null {
  const source = clause.source;
  if (source.kind !== 'aggregate' || source.over.kind !== 'members') return null;
  if ((source.fn !== 'share' && source.fn !== 'count') || clause.op === undefined) return null;
  if (typeof clause.value !== 'number' || membersInScope === 0) return null;
  const upper = source.fn === 'share' ? 1 : membersInScope;
  const threshold = clause.value;
  const tolerance = clause.tolerance ?? getMinConditionTolerance(source, clause.path);
  const neverFails =
    (clause.op === 'ge' && threshold - tolerance <= 0) ||
    (clause.op === 'gt' && threshold < 0) ||
    (clause.op === 'le' && threshold + tolerance >= upper) ||
    (clause.op === 'lt' && threshold > upper) ||
    (clause.op === 'eq' && threshold - tolerance <= 0 && threshold + tolerance >= upper);
  if (!neverFails) return null;
  const range = source.fn === 'share' ? 'a share lies in [0, 1]' : `a count of members lies in [0, ${membersInScope}]`;
  return `a ${source.fn} of members "${clause.op} ${threshold}" cannot fail for any observation: ${range} (ADR-002 D1)`;
}

/**
 * The clauses of an ensemble plan speak only about its members, and at least one of them judges
 * (ADR-002 D1): the verdict of an ensemble is an aggregate over the members, so a clause on one run
 * would let an ensemble hold that no member passed.
 */
function validatePlanClausesAboutMembers(
  clauses: ConditionClause[],
  members: EnsemblePlanMember[],
  label: string,
  errors: string[],
): void {
  let judging = 0;
  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i];
    if (!clause.bindOnly) judging += 1;
    const isMembersAggregate = clause.source.kind === 'aggregate' && clause.source.over.kind === 'members';
    if (!isMembersAggregate) {
      errors.push(
        `${label}[${i}]: the clauses of an ensemble aggregate its members (source { kind: "aggregate", over: { kind: "members" } }); source kind "${clause.source.kind}" names one run, which is the replay form (ADR-002 D1)`,
      );
      continue;
    }
    if (clause.bindOnly || clause.source.kind !== 'aggregate' || clause.source.over.kind !== 'members') continue;
    const group = clause.source.over.group;
    const membersInScope = members.filter((member) => group === undefined || member.group === group).length;
    const unfalsifiable = unfalsifiableMembersThreshold(clause, membersInScope);
    if (unfalsifiable) errors.push(`${label}[${i}]: ${unfalsifiable}`);
  }
  if (clauses.length > 0 && judging === 0) {
    errors.push(`${label}: at least one clause of an ensemble plan judges the members; a clause with "bindOnly" only records a value`);
  }
}

/** Validates the three parts of a plan (`members`, `memberClauses`, `clauses`), each under its own label. */
function validateEnsemblePlanSpec(
  spec: unknown,
  labels: { members: string; memberClauses: string; clauses: string },
  errors: string[],
): { members: EnsemblePlanMember[]; memberClauses: ConditionClause[]; clauses: ConditionClause[] } {
  const rec = isPlainRecord(spec) ? spec : {};
  const members = validateEnsemblePlanMembers(rec.members, labels.members, errors);
  const memberClauses = validateEnsemblePlanClauses(rec.memberClauses, labels.memberClauses, true, errors);
  const clauses = validateEnsemblePlanClauses(rec.clauses, labels.clauses, false, errors, members);
  const plan = { members, memberClauses, clauses };
  validateMemberVerdictsToShare(plan, labels, errors);
  return plan;
}

/**
 * A share or a count of the members that hold takes each member's verdict from its `memberClauses`,
 * so those have to judge: with clauses that only record values every member holds, by default.
 */
function validateMemberVerdictsToShare(
  plan: { memberClauses: ConditionClause[]; clauses: ConditionClause[] },
  labels: { members: string; memberClauses: string; clauses: string },
  errors: string[],
): void {
  const countsHoldingMembers = plan.clauses.some(
    (clause) =>
      !clause.bindOnly &&
      clause.source.kind === 'aggregate' &&
      clause.source.over.kind === 'members' &&
      (clause.source.fn === 'share' || clause.source.fn === 'count') &&
      clause.source.over.predicate === undefined,
  );
  const judged = plan.memberClauses.some((clause) => !clause.bindOnly);
  if (countsHoldingMembers && !judged) {
    errors.push(
      `${labels.memberClauses}: a plan that shares or counts the members that hold needs a clause that judges each member; "bindOnly" only records a value`,
    );
  }
}

export interface CheckableHypothesisValidationOptions {
  benchmarkTasks?: readonly BenchmarkTaskConditionSpec[];
  /**
   * `false` checks the shape of `plan.task` without looking the task up, for a caller that has no
   * task list and will not run the members.
   */
  resolveTask?: boolean;
}

function validateEnsembleHypothesis(
  raw: Record<string, unknown>,
  options?: CheckableHypothesisValidationOptions,
): CheckableHypothesisValidation {
  const errors: string[] = [];
  const planRaw = raw.plan;
  const fail = (): CheckableHypothesisValidation => ({ ok: false, code: 'E_INVALID_CONDITION_SCHEMA', errors });

  if (!isPlainRecord(planRaw)) {
    errors.push('Field "checkableHypothesis.plan" must be a JSON object.');
    return fail();
  }
  const hasMembers = planRaw.members !== undefined;
  const hasTask = planRaw.task !== undefined;
  if (hasMembers === hasTask) {
    errors.push('Field "checkableHypothesis.plan" must carry exactly one of "members" or "task".');
    return fail();
  }

  if (hasTask) {
    if (raw.memberClauses !== undefined || raw.clauses !== undefined) {
      errors.push('"memberClauses" and "clauses" must be absent when "plan.task" is used: the task fixes the whole plan.');
    }
    const taskRef = planRaw.task;
    if (
      !isPlainRecord(taskRef) ||
      typeof taskRef.taskId !== 'string' ||
      !BENCHMARK_TASK_ID_REGEX.test(taskRef.taskId) ||
      typeof taskRef.taskVersion !== 'string' ||
      taskRef.taskVersion.length === 0 ||
      taskRef.taskVersion.length > 32
    ) {
      errors.push(
        'Field "checkableHypothesis.plan.task" must be { taskId, taskVersion }: a record is judged by the plan of the task version it names, and a plan that changes makes a new record (ADR-002 D6).',
      );
      return fail();
    }
    const taskRefTyped: { taskId: string; taskVersion: string } = {
      taskId: taskRef.taskId,
      taskVersion: taskRef.taskVersion,
    };
    if (options?.resolveTask === false) {
      return { ok: true, errors: [], hypothesis: { form: 'ensemble', plan: { task: taskRefTyped } } };
    }
    const task = options?.benchmarkTasks?.find((t) => t.taskId === taskRef.taskId);
    if (!task) {
      errors.push(`Plan task "${taskRef.taskId}" is not in the benchmark task list this verifier was given.`);
      return fail();
    }
    if (task.taskVersion === undefined) {
      errors.push(`Task "${taskRef.taskId}" carries no "taskVersion"; its plan cannot be named by version.`);
      return fail();
    }
    if (task.taskVersion !== taskRef.taskVersion) {
      errors.push(`Plan task "${taskRef.taskId}" has version "${task.taskVersion}", not "${taskRef.taskVersion}".`);
      return fail();
    }
    if (task.ensemblePlan === undefined) {
      errors.push(`Task "${taskRef.taskId}" carries no "ensemblePlan".`);
      return fail();
    }
    const spec = validateEnsemblePlanSpec(
      task.ensemblePlan,
      {
        members: `ensemblePlan of task "${taskRef.taskId}".members`,
        memberClauses: `ensemblePlan of task "${taskRef.taskId}".memberClauses`,
        clauses: `ensemblePlan of task "${taskRef.taskId}".clauses`,
      },
      errors,
    );
    const knownInAdvance = validateKnownInAdvance(
      (task.ensemblePlan as { knownInAdvance?: unknown }).knownInAdvance,
      `ensemblePlan of task "${taskRef.taskId}".knownInAdvance`,
      errors,
    );
    if (errors.length > 0 || knownInAdvance === undefined) return fail();
    return {
      ok: true,
      errors: [],
      hypothesis: {
        form: 'ensemble',
        plan: { task: taskRefTyped },
      },
      ensemblePlan: {
        ...spec,
        source: { kind: 'task', taskId: taskRefTyped.taskId, taskVersion: taskRefTyped.taskVersion },
        knownInAdvance,
      },
    };
  }

  const plan = validateEnsemblePlanSpec(
    { members: planRaw.members, memberClauses: raw.memberClauses, clauses: raw.clauses },
    {
      members: 'checkableHypothesis.plan.members',
      memberClauses: 'checkableHypothesis.memberClauses',
      clauses: 'checkableHypothesis.clauses',
    },
    errors,
  );
  if (errors.length > 0) return fail();
  return {
    ok: true,
    errors: [],
    hypothesis: { form: 'ensemble', plan: { members: plan.members }, memberClauses: plan.memberClauses, clauses: plan.clauses },
    ensemblePlan: { ...plan, source: { kind: 'inline' } },
  };
}

/**
 * Validates a submission's `checkableHypothesis` block, strictly rejecting self-reported verdict keys.
 * A plan that names a benchmark task is resolved against `options.benchmarkTasks`.
 */
export function validateCheckableHypothesis(
  raw: unknown,
  options?: CheckableHypothesisValidationOptions,
): CheckableHypothesisValidation {
  const verdictKey = isPlainRecord(raw) ? findForbiddenVerdictKey(hypothesisWithoutCommands(raw)) : findForbiddenVerdictKey(raw);
  if (verdictKey) {
    return {
      ok: false,
      code: 'E_HYPOTHESIS_VERDICT_FORBIDDEN',
      errors: [
        `Field "checkableHypothesis" cannot carry self-reported verdict key "${verdictKey}" (ADR-002 D3).`,
      ],
    };
  }
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      code: 'E_INVALID_CONDITION_SCHEMA',
      errors: ['Field "checkableHypothesis" must be a JSON object.'],
    };
  }
  if (raw.form !== 'replay' && raw.form !== 'ensemble') {
    return {
      ok: false,
      code: 'E_INVALID_CONDITION_SCHEMA',
      errors: [`Unsupported checkableHypothesis.form "${String(raw.form)}". Expected "replay" or "ensemble".`],
    };
  }
  if (raw.form === 'ensemble') {
    return validateEnsembleHypothesis(raw, options);
  }
  const clauseCheck = validateConditionClauses(raw.clauses, {
    allowMembers: false,
    forbidVerdictKeys: true,
  });
  if (!clauseCheck.ok) {
    return {
      ok: false,
      code: clauseCheck.code,
      errors: clauseCheck.errors,
    };
  }
  return {
    ok: true,
    errors: [],
    hypothesis: { form: 'replay', clauses: clauseCheck.clauses },
  };
}

/**
 * Estimates the cell-steps of an ensemble plan before any member runs (ADR-002 D4): each member's
 * preset steps, its command log with the records it imports, and the `runOp` clauses evaluated on
 * it. `null` when a member's lattice size cannot be read.
 */
export function estimateEnsemblePlanCellSteps(
  plan: ResolvedEnsemblePlan,
  options: CommandLogCellStepOptions,
): number | null {
  let total = 0;
  for (const member of plan.members) {
    const dims = reproductionDimensions(member.initialState);
    if (!dims) return null;
    total += dims.width * dims.height * dims.presetSteps;
    total += estimateCommandLogCellSteps(dims.width, dims.height, member.commandLog, options);
    const finalDims = trackCommandLogDimensions(dims.width, dims.height, member.commandLog);
    // `state: "initial"` measures the member before its script ran, on the lattice it started with
    total += estimateRunOpCellSteps(plan.memberClauses, (state) => (state === 'initial' ? dims : finalDims));
  }
  return total;
}

/**
 * Cell-steps of the `runOp` clauses among `clauses`, each distinct (state, command) once: the
 * evaluation runs such a command once and reads its result again for every clause that names it.
 * `latticeOf` gives the lattice a state is measured on.
 */
function estimateRunOpCellSteps(
  clauses: readonly unknown[],
  latticeOf: (state: string) => { width: number; height: number },
): number {
  const costed = new Set<string>();
  let total = 0;
  for (const clause of clauses) {
    if (!isPlainRecord(clause) || !isPlainRecord(clause.source)) continue;
    const source = clause.source;
    if (source.kind !== 'runOp' || !isPlainRecord(source.command)) continue;
    const state = typeof source.state === 'string' ? source.state : 'final';
    const key = `${state}:${JSON.stringify(source.command)}`;
    if (costed.has(key)) continue;
    costed.add(key);
    const dims = latticeOf(state);
    total += estimateSingleCommandCellSteps(dims.width, dims.height, source.command);
  }
  return total;
}

/**
 * Estimates compute cost (in cell-steps) of any `runOp` clauses inside a `checkableHypothesis`.
 */
export function estimateCheckableHypothesisCellSteps(
  width: number,
  height: number,
  rawHypothesis: unknown,
  initialDims?: { width: number; height: number },
): number {
  if (!isPlainRecord(rawHypothesis) || !Array.isArray(rawHypothesis.clauses)) return 0;
  return estimateRunOpCellSteps(rawHypothesis.clauses, (state) =>
    state === 'initial' && initialDims ? initialDims : { width, height },
  );
}

function argsMatch(
  normalizedCmd: Record<string, unknown> | undefined,
  matchArgs: Record<string, unknown> | undefined,
  tolerance = 0,
): boolean {
  if (!matchArgs) return true;
  if (!normalizedCmd) return false;
  for (const key of Object.keys(matchArgs)) {
    const expected = matchArgs[key];
    const actual = normalizedCmd[key];
    if (typeof expected === 'number' && typeof actual === 'number') {
      if (Math.abs(actual - expected) > tolerance) return false;
    } else if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return false;
    }
  }
  return true;
}

function selectCommandLogSteps(
  stepResults: readonly CommandReplayStepResult[],
  selector: Omit<CommandLogSelector, 'index'>,
): CommandReplayStepResult[] {
  const canonicalRule = selector.activeRule ? canonicalizeRuleFilter(selector.activeRule) : null;
  return stepResults.filter((step) => {
    if (!step.ok || step.op !== selector.op) return false;
    if (canonicalRule !== null && step.activeRuleId !== canonicalRule) return false;
    if (!argsMatch(step.normalizedCommand, selector.matchArgs, selector.matchTolerance ?? 0)) return false;
    return true;
  });
}

function compareScalar(
  observed: ConditionScalar,
  op: ConditionOp,
  expected: ConditionScalar,
  tolerance: number,
): boolean {
  if (op === 'eq') {
    if (typeof observed === 'number' && typeof expected === 'number') {
      return Math.abs(observed - expected) <= tolerance;
    }
    return observed === expected;
  }
  if (typeof observed !== 'number' || typeof expected !== 'number') {
    return false;
  }
  switch (op) {
    case 'lt':
      return observed < expected;
    case 'le':
      return observed <= expected + tolerance;
    case 'gt':
      return observed > expected;
    case 'ge':
      return observed >= expected - tolerance;
  }
}

function evaluateAggregateOver(
  fn: ConditionAggregateFn,
  over: ConditionAggregateOver,
  pathStr: string | undefined,
  ctx: ConditionEvaluationContext,
  boundValues: Map<string, ConditionScalar>,
  boundResults: Map<string, ClauseEvaluationResult>,
): { ok: boolean; value?: ConditionScalar; error?: string } {
  if (over.kind === 'commandLog') {
    const matched = selectCommandLogSteps(ctx.stepResults ?? [], over);
    if (fn === 'count') {
      if (!over.predicate) return { ok: true, value: matched.length };
      let cnt = 0;
      for (const step of matched) {
        const val = pathStr ? resolveConditionPath(step.data, pathStr) : undefined;
        if (
          isScalar(val) &&
          compareScalar(
            val,
            over.predicate.op,
            over.predicate.value ?? null,
            over.predicate.tolerance ?? MIN_REPLAY_CONDITION_TOLERANCE,
          )
        ) {
          cnt += 1;
        }
      }
      return { ok: true, value: cnt };
    }
    if (matched.length === 0) {
      return { ok: false, error: `No matching commandLog step found for op "${over.op}".` };
    }
    const vals: ConditionScalar[] = [];
    for (const step of matched) {
      const val = pathStr ? resolveConditionPath(step.data, pathStr) : undefined;
      if (!isScalar(val)) {
        return { ok: false, error: `Missing scalar at path "${String(pathStr)}" in matched "${over.op}" result.` };
      }
      vals.push(val);
    }
    if (fn === 'share') {
      const pred = over.predicate!;
      const passed = vals.filter((v) =>
        compareScalar(v, pred.op, pred.value ?? null, pred.tolerance ?? MIN_REPLAY_CONDITION_TOLERANCE),
      ).length;
      return { ok: true, value: passed / vals.length };
    }
    const nums = vals.filter((v): v is number => typeof v === 'number');
    if (nums.length !== vals.length) {
      return { ok: false, error: `Non-numeric values encountered for aggregate "${fn}" at path "${String(pathStr)}".` };
    }
    if (fn === 'mean') {
      return { ok: true, value: nums.reduce((acc, n) => acc + n, 0) / nums.length };
    }
    if (fn === 'min') {
      return { ok: true, value: Math.min(...nums) };
    }
    return { ok: true, value: Math.max(...nums) };
  }

  if (over.kind === 'refs') {
    if (fn === 'count' || fn === 'share') {
      let passed = 0;
      for (const refId of over.refs) {
        const refRes = boundResults.get(refId);
        if (!refRes) return { ok: false, error: `Missing referenced clause "${refId}".` };
        if (over.predicate) {
          if (
            isScalar(refRes.observed) &&
            compareScalar(
              refRes.observed,
              over.predicate.op,
              over.predicate.value ?? null,
              over.predicate.tolerance ?? MIN_REPLAY_CONDITION_TOLERANCE,
            )
          ) {
            passed += 1;
          }
        } else if (refRes.holds) {
          passed += 1;
        }
      }
      return { ok: true, value: fn === 'count' ? passed : passed / over.refs.length };
    }
    const nums: number[] = [];
    for (const refId of over.refs) {
      const val = boundValues.get(refId);
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        return { ok: false, error: `Referenced clause "${refId}" did not yield a finite number.` };
      }
      nums.push(val);
    }
    if (fn === 'mean') {
      return { ok: true, value: nums.reduce((acc, n) => acc + n, 0) / nums.length };
    }
    if (fn === 'min') {
      return { ok: true, value: Math.min(...nums) };
    }
    return { ok: true, value: Math.max(...nums) };
  }

  // Members aggregate (ensemble form): over every member, or over the members of one group
  const scope = over.group === undefined ? '' : ` in group "${over.group}"`;
  const members = (ctx.members ?? []).filter((m) => over.group === undefined || m.group === over.group);
  if (members.length === 0) {
    return { ok: false, error: `No ensemble members available${scope} for aggregate.over.kind="members".` };
  }
  const metric = over.metric ?? pathStr;
  if (fn === 'count' || fn === 'share') {
    let passed = 0;
    for (const m of members) {
      if (over.predicate) {
        const val = metric ? m.values[metric] : undefined;
        if (
          isScalar(val) &&
          compareScalar(
            val,
            over.predicate.op,
            over.predicate.value ?? null,
            over.predicate.tolerance ?? MIN_REPLAY_CONDITION_TOLERANCE,
          )
        ) {
          passed += 1;
        }
      } else if (m.holds) {
        passed += 1;
      }
    }
    return { ok: true, value: fn === 'count' ? passed : passed / members.length };
  }
  const nums: number[] = [];
  for (const m of members) {
    const val = metric ? m.values[metric] : undefined;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { ok: false, error: `Member "${m.memberId}" missing numeric value for "${String(metric)}".` };
    }
    nums.push(val);
  }
  if (fn === 'mean') return { ok: true, value: nums.reduce((a, b) => a + b, 0) / nums.length };
  if (fn === 'min') return { ok: true, value: Math.min(...nums) };
  return { ok: true, value: Math.max(...nums) };
}

/**
 * Validates and evaluates declarative condition clauses against recomputed state/replay outputs.
 */
export function evaluateConditionClauses(
  rawClauses: unknown,
  ctx: ConditionEvaluationContext,
  options?: { allowMembers?: boolean; forbidVerdictKeys?: boolean },
): ConditionEvaluationResult {
  const validation = validateConditionClauses(rawClauses, options);
  if (!validation.ok) {
    return {
      ok: false,
      code: validation.code,
      errors: validation.errors,
      holds: false,
      clauseResults: [],
    };
  }

  const runOpCache = new Map<string, CommandReplayStepResult>();
  const boundValues = new Map<string, ConditionScalar>();
  const boundResults = new Map<string, ClauseEvaluationResult>();
  const clauseResults: ClauseEvaluationResult[] = [];
  let allHold = true;

  for (const clause of validation.clauses) {
    let observed: unknown;
    let errMsg: string | undefined;

    if (clause.source.kind === 'claimed') {
      observed = resolveConditionPath(ctx.recomputed, clause.path!);
      if (!isScalar(observed)) {
        errMsg = `Recomputed claimed metric "${clause.path!}" is missing.`;
      }
    } else if (clause.source.kind === 'commandLog') {
      const matched = selectCommandLogSteps(ctx.stepResults ?? [], clause.source);
      const targetIdx = clause.source.index ?? 0;
      const step = matched[targetIdx];
      if (!step) {
        errMsg = `Missing commandLog step[${targetIdx}] for op "${clause.source.op}".`;
      } else {
        observed = resolveConditionPath(step.data, clause.path!);
        if (!isScalar(observed)) {
          errMsg = `Missing scalar at "${clause.path!}" in commandLog "${clause.source.op}".`;
        }
      }
    } else if (clause.source.kind === 'runOp') {
      const stateKind = clause.source.state ?? 'final';
      const targetEngine = stateKind === 'initial' ? ctx.initialEngine : ctx.finalEngine;
      if (!targetEngine) {
        errMsg = `Engine state "${stateKind}" is unavailable for runOp "${String(clause.source.command.op)}".`;
      } else {
        const cacheKey = `${stateKind}:${identifyCanonicalRuleId(targetEngine.rule) ?? 'custom'}:${JSON.stringify(clause.source.command)}`;
        let stepRes = runOpCache.get(cacheKey);
        if (!stepRes) {
          stepRes = runReadOnlyReplayOp(targetEngine, clause.source.command);
          runOpCache.set(cacheKey, stepRes);
        }
        if (!stepRes.ok) {
          errMsg = `runOp "${stepRes.op}" failed with ${stepRes.code ?? 'error'}.`;
        } else {
          observed = resolveConditionPath(stepRes.data, clause.path!);
          if (!isScalar(observed)) {
            errMsg = `Missing scalar at "${clause.path!}" in runOp "${stepRes.op}".`;
          }
        }
      }
    } else if (clause.source.kind === 'aggregate') {
      const agg = evaluateAggregateOver(
        clause.source.fn,
        clause.source.over,
        clause.path,
        ctx,
        boundValues,
        boundResults,
      );
      if (!agg.ok) {
        errMsg = agg.error;
      } else {
        observed = agg.value;
      }
    }

    const obsScalar = isScalar(observed) ? observed : undefined;
    let expected: ConditionScalar | undefined;
    let holds = false;

    if (!errMsg && obsScalar !== undefined) {
      if (clause.bindOnly) {
        holds = true;
      } else if (clause.rhsRef !== undefined) {
        const refVal = boundValues.get(clause.rhsRef);
        if (typeof refVal !== 'number' || !Number.isFinite(refVal)) {
          errMsg = `rhsRef "${clause.rhsRef}" did not produce a finite numeric value.`;
        } else {
          expected = refVal * (clause.scale ?? 1);
          if (clause.tolerance !== undefined) {
            const pathForTol =
              clause.source.kind === 'aggregate' &&
              clause.source.over.kind === 'members' &&
              clause.source.over.metric !== undefined
                ? clause.source.over.metric
                : clause.path;
            const maxTol = getMaxConditionTolerance(clause.source, pathForTol, expected);
            if (clause.tolerance > maxTol) {
              return {
                ok: false,
                code: 'E_INVALID_CONDITION_SCHEMA',
                errors: [
                  `Clause "${clause.id ?? '<unnamed>'}" tolerance ${clause.tolerance} exceeds maximum ${maxTol} for computed rhsRef value ${expected}.`,
                ],
                holds: false,
                clauseResults: [],
              };
            }
          }
          const tol = clause.tolerance ?? getMinConditionTolerance(clause.source, clause.path);
          holds = compareScalar(obsScalar, clause.op!, expected, tol);
        }
      } else {
        expected = clause.value;
        const tol = clause.tolerance ?? getMinConditionTolerance(clause.source, clause.path);
        holds = compareScalar(obsScalar, clause.op!, expected ?? null, tol);
      }
    }

    if (!holds) allHold = false;

    const cRes: ClauseEvaluationResult = {
      ...(clause.id ? { id: clause.id } : {}),
      observed: obsScalar,
      ...(expected !== undefined ? { expected } : {}),
      ...(clause.tolerance !== undefined && clause.tolerance > 0 ? { tolerance: clause.tolerance } : {}),
      holds,
      ...(errMsg ? { error: errMsg } : {}),
    };
    clauseResults.push(cRes);
    if (clause.id && obsScalar !== undefined) {
      boundValues.set(clause.id, obsScalar);
    }
    if (clause.id) {
      boundResults.set(clause.id, cRes);
    }
  }

  return {
    ok: true,
    errors: [],
    holds: allHold,
    clauseResults,
  };
}
