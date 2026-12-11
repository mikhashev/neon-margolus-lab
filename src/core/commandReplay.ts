import { MargolusEngine } from './engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
  measureTrajectory,
} from './observables.ts';
import {
  measureDensityPerturbation,
  measureLoschmidtEcho,
  measureModeDiffusion,
  modeIndicesProblem,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from './physics.ts';
import { applyPreset } from './presets.ts';
import { runReversibilitySelfTest } from './reversibilityTest.ts';
import {
  CANONICAL_RULES,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  resolveRuleName,
  validateRule,
} from './rules.ts';
import {
  ImportValidationError,
  exportConfig,
  exportSnapshot,
  parseAndValidateImport,
} from './serialization.ts';
import type { FieldSize, Phase, PresetId, SnapshotParams } from './types.ts';

export const MAX_COMMAND_LOG_LENGTH = 200;

export interface BenchmarkCommandLogEntry {
  command: Record<string, unknown>;
  ok: boolean;
  code?: string | null;
  response?: unknown;
}

export interface CommandReplayStepResult {
  ok: boolean;
  op: string;
  code?: string;
  data?: unknown;
  normalizedCommand?: Record<string, unknown>;
  activeRuleId?: string | null;
}

export const READ_ONLY_CONDITION_OPS = new Set<string>([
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

/**
 * Returns the canonical rule id (`bbm`, `rotation_cw`, `critters`, `hpp_gas`, `single_rotation`)
 * matching `rule`, or `null` for non-canonical rule tables.
 */
export function identifyCanonicalRuleId(rule: ArrayLike<number>): string | null {
  for (const meta of CANONICAL_RULES) {
    if (meta.table.length === rule.length && meta.table.every((v, idx) => v === rule[idx])) {
      return meta.id;
    }
  }
  return null;
}

export interface CommandReplayResult {
  ok: boolean;
  errors: string[];
  engine: MargolusEngine;
  params: SnapshotParams;
  executedCount: number;
  stepResults: CommandReplayStepResult[];
}

class ReplayProtocolError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'ReplayProtocolError';
  }
}

const VALID_SIZES = new Set([64, 128, 256, 512]);
const VALID_PRESETS = new Set<PresetId>(['single', 'colliding', 'cluster', 'random', 'empty']);
const VALID_CELL_FORMATS = new Set(['array', 'binary', 'liveCoords']);
const NON_REPLAYABLE_OPS = new Set([
  'loadExperiment',
  'listCommunityExperiments',
  'buildSubmission',
  'submitExperiment',
  // a sound runs 1.9e9 cell-steps of gas; it is checked through its own record, not a command log (ADR-005)
  'renderNotes',
]);

function normalizeCommandObject(rawCmd: unknown): Record<string, unknown> {
  if (typeof rawCmd !== 'object' || rawCmd === null || Array.isArray(rawCmd)) {
    throw new ReplayProtocolError('E_INVALID_COMMAND', 'Command must be a JSON object with an "op" field.');
  }

  const obj = rawCmd as Record<string, unknown>;
  if (obj.args === undefined) {
    return obj;
  }

  if (typeof obj.args !== 'object' || obj.args === null || Array.isArray(obj.args)) {
    throw new ReplayProtocolError('E_INVALID_ARGS', 'Optional field "args" must be a plain JSON object.');
  }

  const argsObj = obj.args as Record<string, unknown>;
  for (const key of Object.keys(argsObj)) {
    if (key === 'op' || key === 'args') {
      throw new ReplayProtocolError('E_ARGS_CONFLICT', `Reserved key "${key}" is not allowed inside "args".`);
    }
    if (obj[key] !== undefined && JSON.stringify(obj[key]) !== JSON.stringify(argsObj[key])) {
      throw new ReplayProtocolError(
        'E_ARGS_CONFLICT',
        `Conflicting values for field "${key}" in top-level command and "args" wrapper.`,
      );
    }
  }

  return { ...obj, ...argsObj };
}

function normalizeSeed(raw: unknown): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new ReplayProtocolError('E_INVALID_SEED', 'Field "seed" must be a finite number or non-empty string.');
    }
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new ReplayProtocolError('E_INVALID_SEED', 'Field "seed" must not be empty.');
    }
    return trimmed;
  }
  throw new ReplayProtocolError('E_INVALID_SEED', 'Field "seed" must be a non-empty string or finite number.');
}

function getNormalizedCmdView(rawCmd: unknown): Record<string, unknown> | null {
  try {
    return normalizeCommandObject(rawCmd);
  } catch {
    return null;
  }
}

/**
 * A size the replay accepts for a snapshot or a configuration document (`assertEvenDimension`).
 */
function evenDimensions(width: unknown, height: unknown): { width: number; height: number } | null {
  if (
    typeof width === 'number' &&
    Number.isInteger(width) &&
    width >= 2 &&
    width <= 2048 &&
    width % 2 === 0 &&
    typeof height === 'number' &&
    Number.isInteger(height) &&
    height >= 2 &&
    height <= 2048 &&
    height % 2 === 0
  ) {
    return { width, height };
  }
  return null;
}

/**
 * The lattice an `importJson` document loads, read the way the replay reads it: a submission carries
 * it under `reproduction`, any other document at the top level. `null` when the document has no size
 * the replay would accept.
 */
function getImportDimensions(document: Record<string, unknown>): { width: number; height: number } | null {
  if (document.kind === 'neon-margolus-submission') {
    const repro = document.reproduction;
    if (!isPlainRecord(repro)) return null;
    if (repro.mode === 'preset') {
      // A preset reconstruction requires a square size in VALID_FIELD_SIZES.
      const size = repro.width;
      return typeof size === 'number' && VALID_SIZES.has(size) && repro.height === size
        ? { width: size, height: size }
        : null;
    }
    if (repro.mode === 'sparse') return evenDimensions(repro.width, repro.height);
    if (repro.mode === 'snapshot') {
      return isPlainRecord(repro.snapshot)
        ? evenDimensions(repro.snapshot.width, repro.snapshot.height)
        : null;
    }
    return null;
  }

  return evenDimensions(document.width, document.height);
}

/**
 * Checks the arguments of a `setField` command and throws the replay's error for the first bad one,
 * before anything is read or changed.
 */
function checkSetFieldArguments(cmd: Record<string, unknown>): void {
  if (cmd.size !== undefined && (typeof cmd.size !== 'number' || !VALID_SIZES.has(cmd.size))) {
    throw new ReplayProtocolError(
      'E_INVALID_SIZE',
      `Unsupported size "${String(cmd.size)}". Allowed: 64, 128, 256, 512.`,
    );
  }
  if (
    cmd.preset !== undefined &&
    (typeof cmd.preset !== 'string' || !VALID_PRESETS.has(cmd.preset as PresetId))
  ) {
    throw new ReplayProtocolError(
      'E_INVALID_PRESET',
      `Unsupported preset "${String(cmd.preset)}". Allowed: single, colliding, cluster, random, empty.`,
    );
  }
  if (
    cmd.density !== undefined &&
    (typeof cmd.density !== 'number' || !Number.isFinite(cmd.density) || cmd.density < 0 || cmd.density > 1)
  ) {
    throw new ReplayProtocolError('E_INVALID_DENSITY', 'Field "density" must be a finite number between 0 and 1.');
  }
  if (cmd.seed !== undefined) normalizeSeed(cmd.seed);
}

/**
 * The document an `importJson` command carries, as the replay reads it; `null` for a payload the
 * replay refuses before it parses anything.
 */
function readImportDocument(json: unknown): Record<string, unknown> | null {
  try {
    const document: unknown = typeof json === 'string' ? JSON.parse(json) : json;
    return isPlainRecord(document) ? document : null;
  } catch {
    return null;
  }
}

/**
 * Applies a `setField` command to the estimate's lattice size. Returns `false` for any other command.
 *
 * The replay resizes only after it has checked every argument, so a `setField` is taken as the
 * lattice it names when its arguments pass and leaves the estimate untouched otherwise.
 */
function applySetFieldSize(
  cmd: Record<string, unknown>,
  dims: { width: number; height: number },
): boolean {
  if (cmd.op !== 'setField') return false;
  try {
    checkSetFieldArguments(cmd);
    const size = typeof cmd.size === 'number' ? cmd.size : dims.width;
    dims.width = size;
    dims.height = size;
  } catch {
    // The command fails at replay and the lattice stays as it is.
  }
  return true;
}

/**
 * Grows the estimate's lattice size to the one an `importJson` document names, when it names one
 * the replay accepts. An import is never taken as a shrink: a size is given up only where the replay
 * cannot fail, and a failed import leaves every later command on the lattice that was there.
 */
function growToImported(
  document: Record<string, unknown> | null,
  dims: { width: number; height: number },
): void {
  const imported = document ? getImportDimensions(document) : null;
  if (imported) {
    dims.width = Math.max(dims.width, imported.width);
    dims.height = Math.max(dims.height, imported.height);
  }
}

/**
 * Estimates worst-case cell-steps for a single normalized or raw protocol command on an engine of `width x height`.
 */
export function estimateSingleCommandCellSteps(
  width: number,
  height: number,
  rawCmd: unknown,
): number {
  const cmd = getNormalizedCmdView(rawCmd);
  if (!cmd || typeof cmd.op !== 'string') return 0;
  const area = Math.max(1, width * height);
  switch (cmd.op) {
    case 'step': {
      const count = cmd.count ?? 1;
      return typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 10000
        ? area * count
        : 0;
    }
    case 'testReversibility': {
      const steps = cmd.steps ?? 1000;
      return typeof steps === 'number' && Number.isInteger(steps) && steps >= 1 && steps <= 20000
        ? area * 2 * steps
        : 0;
    }
    case 'measureTrajectory': {
      const steps = cmd.steps ?? 50;
      return typeof steps === 'number' && Number.isInteger(steps) && steps >= 1 && steps <= 2000
        ? area * steps
        : 0;
    }
    case 'measureDiffusion': {
      const steps = cmd.steps ?? 120;
      const trials = cmd.trials ?? 4;
      return typeof steps === 'number' &&
        Number.isInteger(steps) &&
        steps >= 10 &&
        steps <= 2000 &&
        typeof trials === 'number' &&
        Number.isInteger(trials) &&
        trials >= 1 &&
        trials <= 16
        ? area * steps * trials
        : 0;
    }
    case 'measureDensityPerturbation': {
      const steps = cmd.steps ?? 200;
      const trials = cmd.trials ?? 4;
      return typeof steps === 'number' &&
        Number.isInteger(steps) &&
        steps >= 10 &&
        steps <= 2000 &&
        typeof trials === 'number' &&
        Number.isInteger(trials) &&
        trials >= 1 &&
        trials <= 16
        ? area * steps * trials
        : 0;
    }
    case 'measureLoschmidtEcho': {
      const steps = cmd.steps ?? 100;
      return typeof steps === 'number' && Number.isInteger(steps) && steps >= 1 && steps <= 2000
        ? area * 2 * steps
        : 0;
    }
    case 'trackComponents': {
      const ds = cmd.deltaSteps ?? 2;
      return typeof ds === 'number' && Number.isInteger(ds) && ds >= 1 && ds <= 64 ? area * ds : 0;
    }
    case 'measureObservables':
    case 'measurePhysics':
      return area;
    default:
      return 0;
  }
}

/** What a cost estimate of a `commandLog` needs from its caller. */
export interface CommandLogCellStepOptions {
  /**
   * Cell-steps of the verification an `importJson` of a `neon-margolus-submission` runs before the
   * record is loaded (`parseAndValidateImport`). The replayer knows a record only as a document, so
   * the caller names its cost; `0` says the verification refuses the record before any work.
   */
  estimateImportedSubmission: (document: Record<string, unknown>) => number;
}

/**
 * Cell-steps of the record an `importJson` command carries, when it carries a record, and the
 * lattice its document names (`growToImported`). A record that its verification refuses is an import
 * the replay is sure to fail, so it costs nothing and leaves the lattice as it was.
 */
function costImportedDocument(
  cmd: Record<string, unknown>,
  dims: { width: number; height: number },
  options: CommandLogCellStepOptions,
): number {
  const document = readImportDocument(cmd.json);
  if (!document) return 0;
  const isRecord = document.kind === 'neon-margolus-submission';
  const cellSteps = isRecord ? options.estimateImportedSubmission(document) : 0;
  if (!isRecord || cellSteps > 0) growToImported(document, dims);
  return cellSteps;
}

/**
 * Estimates worst-case cell-steps required to replay `commandLog` on edge workers and CI, including
 * the verification of every record a command imports. The replay goes on after a command fails, so
 * the estimate holds for a log that does not replay cleanly as well.
 */
export function estimateCommandLogCellSteps(
  initialWidth: number,
  initialHeight: number,
  commandLog: unknown,
  options: CommandLogCellStepOptions,
): number {
  if (!Array.isArray(commandLog)) return 0;
  const dims = { width: initialWidth, height: initialHeight };
  let total = 0;

  for (const entry of commandLog) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const rawCmd = (entry as { command?: unknown }).command;
    const cmd = getNormalizedCmdView(rawCmd);
    if (!cmd || typeof cmd.op !== 'string') continue;

    if (cmd.op === 'importJson') {
      total += costImportedDocument(cmd, dims, options);
    } else if (!applySetFieldSize(cmd, dims)) {
      total += estimateSingleCommandCellSteps(dims.width, dims.height, cmd);
    }
  }

  return total;
}

/**
 * Returns an upper bound on the lattice size at the end of `commandLog`: the size of a `setField`
 * whose arguments pass, and the largest lattice an `importJson` names.
 */
export function trackCommandLogDimensions(
  initialWidth: number,
  initialHeight: number,
  commandLog: unknown,
): { width: number; height: number } {
  const dims = { width: initialWidth, height: initialHeight };
  if (!Array.isArray(commandLog)) return dims;
  for (const entry of commandLog) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const cmd = getNormalizedCmdView((entry as { command?: unknown }).command);
    if (!cmd || typeof cmd.op !== 'string') continue;
    if (cmd.op === 'importJson') growToImported(readImportDocument(cmd.json), dims);
    else applySetFieldSize(cmd, dims);
  }
  return dims;
}

const NON_DETERMINISTIC_RESPONSE_KEYS = new Set(['elapsedMs', 'wallTimeMs']);
// getState and help carry extra live-host / UI metadata and full schema in the browser bridge
// that offline replay omits; compare only the keys produced by offline replay for those two ops.
const REPLAY_SUBSET_OPS = new Set(['getState', 'help']);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function formatShortVal(val: unknown): string {
  if (typeof val === 'string') {
    const clean = val.length > 60 ? `${val.slice(0, 57)}...` : val;
    return JSON.stringify(clean);
  }
  if (val === null || typeof val !== 'object') {
    return String(val);
  }
  const s = JSON.stringify(val);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

function compareRecordedValue(
  op: string,
  pathLabel: string,
  recorded: unknown,
  replayed: unknown,
  mismatches: string[],
  depth = 0,
): void {
  if (mismatches.length >= 6 || depth > 12) return;

  if (recorded === null || replayed === null) {
    if (recorded !== replayed) {
      mismatches.push(`${pathLabel}: recorded ${formatShortVal(recorded)}, replayed ${formatShortVal(replayed)}`);
    }
    return;
  }

  if (typeof recorded === 'number' && typeof replayed === 'number') {
    if (!Number.isFinite(recorded) || !Number.isFinite(replayed)) {
      if (!Object.is(recorded, replayed)) {
        mismatches.push(`${pathLabel}: recorded ${String(recorded)}, replayed ${String(replayed)}`);
      }
      return;
    }
    if (Number.isInteger(recorded) && Number.isInteger(replayed)) {
      if (recorded !== replayed) {
        mismatches.push(`${pathLabel}: recorded ${recorded}, replayed ${replayed}`);
      }
      return;
    }
    const tol = Math.max(1e-5, 1e-6 * Math.abs(replayed));
    if (Math.abs(recorded - replayed) > tol) {
      mismatches.push(`${pathLabel}: recorded ${recorded}, replayed ${replayed}`);
    }
    return;
  }

  if (typeof recorded !== typeof replayed) {
    mismatches.push(`${pathLabel}: recorded ${formatShortVal(recorded)}, replayed ${formatShortVal(replayed)}`);
    return;
  }

  if (typeof recorded !== 'object') {
    if (recorded !== replayed) {
      mismatches.push(`${pathLabel}: recorded ${formatShortVal(recorded)}, replayed ${formatShortVal(replayed)}`);
    }
    return;
  }

  const recIsArr = Array.isArray(recorded);
  const repIsArr = Array.isArray(replayed);
  if (recIsArr !== repIsArr) {
    mismatches.push(`${pathLabel}: type mismatch (array=${String(recIsArr)} vs ${String(repIsArr)})`);
    return;
  }

  if (recIsArr && repIsArr) {
    if (recorded.length !== replayed.length) {
      mismatches.push(`${pathLabel}.length: recorded ${recorded.length}, replayed ${replayed.length}`);
      return;
    }
    for (let i = 0; i < recorded.length; i += 1) {
      compareRecordedValue(op, `${pathLabel}[${i}]`, recorded[i], replayed[i], mismatches, depth + 1);
      if (mismatches.length >= 6) break;
    }
    return;
  }

  const recObj = recorded as Record<string, unknown>;
  const repObj = replayed as Record<string, unknown>;
  for (const key of Object.keys(recObj)) {
    if (NON_DETERMINISTIC_RESPONSE_KEYS.has(key)) continue;
    if (op === 'testReversibility' && depth === 0 && key === 'message') continue;

    if (!(key in repObj)) {
      if (depth === 0 && REPLAY_SUBSET_OPS.has(op)) continue;
      mismatches.push(`${pathLabel}.${key}: key missing in replayed response`);
      if (mismatches.length >= 6) break;
      continue;
    }

    compareRecordedValue(op, `${pathLabel}.${key}`, recObj[key], repObj[key], mismatches, depth + 1);
    if (mismatches.length >= 6) break;
  }
}

function compareRecordedResponse(
  idx: number,
  stepRes: CommandReplayStepResult,
  recorded: unknown,
  errors: string[],
): void {
  if (recorded === undefined) return;

  if (!isPlainRecord(recorded)) {
    if (stepRes.data !== undefined) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) recorded response must be an object matching replayed data.`,
      );
    }
    return;
  }

  const hasEnvelope = 'ok' in recorded || 'op' in recorded || 'data' in recorded;
  if (hasEnvelope) {
    if ('ok' in recorded && recorded.ok !== stepRes.ok) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) response.ok mismatch: recorded ${String(recorded.ok)}, replayed ${String(stepRes.ok)}.`,
      );
      return;
    }
    if ('op' in recorded && recorded.op !== stepRes.op) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) response.op mismatch: recorded "${String(recorded.op)}", replayed "${stepRes.op}".`,
      );
      return;
    }
    if (
      !stepRes.ok &&
      typeof recorded.code === 'string' &&
      recorded.code.length > 0 &&
      recorded.code !== stepRes.code
    ) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) response.code mismatch: recorded "${recorded.code}", replayed "${String(stepRes.code)}".`,
      );
      return;
    }
  }

  const recordedPayload = hasEnvelope ? recorded.data : recorded;
  if (recordedPayload === undefined) {
    return;
  }
  if (stepRes.data === undefined) {
    errors.push(
      `commandLog[${idx}] (${stepRes.op}) recorded unexpected response data where operation produces no data.`,
    );
    return;
  }

  const mismatches: string[] = [];
  compareRecordedValue(stepRes.op, 'response.data', recordedPayload, stepRes.data, mismatches, 0);
  if (mismatches.length > 0) {
    const shown = mismatches.slice(0, 5).join('; ');
    const extra = mismatches.length > 5 ? ' (more mismatches truncated)' : '';
    errors.push(`commandLog[${idx}] (${stepRes.op}) recorded response mismatch: ${shown}${extra}.`);
  }
}

/**
 * Returns an isolated deep clone of a `MargolusEngine` instance.
 */
export function cloneReplayEngine(source: MargolusEngine): MargolusEngine {
  const cloned = new MargolusEngine({
    width: source.width,
    height: source.height,
    rule: Array.from(source.rule),
    nextPhase: source.nextPhase,
    stepCount: source.stepCount,
  });
  cloned.loadState(source.cells, source.nextPhase, source.stepCount);
  return cloned;
}

function executeMeasurementOp(
  engine: MargolusEngine,
  op: string,
  cmd: Record<string, unknown>,
  forceRestoreTrajectory = false,
): CommandReplayStepResult | null {
  switch (op) {
    case 'testReversibility': {
      const steps = cmd.steps ?? 1000;
      if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 20000) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "steps" must be an integer between 1 and 20000.');
      }
      return { ok: true, op, data: runReversibilitySelfTest(engine, steps, 'en') };
    }
    case 'analyzeRule': {
      if (cmd.rule !== undefined) {
        const ruleVal = validateRule(cmd.rule);
        if (!ruleVal.validStructure) {
          throw new ReplayProtocolError(
            'E_RULE_INVALID',
            ruleVal.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
          );
        }
      }
      const targetRule = (cmd.rule as number[] | undefined) ?? Array.from(engine.rule);
      return { ok: true, op, data: analyzeRule(targetRule) };
    }
    case 'measureObservables': {
      return { ok: true, op, data: measureFieldObservables(engine) };
    }
    case 'measureTrajectory': {
      const steps = cmd.steps ?? 50;
      const sampleEvery = cmd.sampleEvery ?? 1;
      const restore = forceRestoreTrajectory ? true : (cmd.restore ?? true);
      if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 2000) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "steps" must be an integer between 1 and 2000.');
      }
      if (typeof sampleEvery !== 'number' || !Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
        throw new ReplayProtocolError(
          'E_INVALID_SAMPLE_EVERY',
          `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
        );
      }
      if (typeof restore !== 'boolean') {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "restore" must be a boolean.');
      }
      return { ok: true, op, data: measureTrajectory(engine, steps, sampleEvery, restore) };
    }
    case 'measurePhysics': {
      const connectivity = cmd.connectivity ?? 4;
      if (connectivity !== 4 && connectivity !== 8) {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "connectivity" must be 4 or 8.');
      }
      const radialBins = cmd.radialBins ?? 16;
      if (typeof radialBins !== 'number' || !Number.isInteger(radialBins) || radialBins < 2 || radialBins > 128) {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "radialBins" must be an integer between 2 and 128.');
      }
      return { ok: true, op, data: measurePhysicsSnapshot(engine, { connectivity, radialBins }) };
    }
    case 'measureDiffusion': {
      const baseDensity = cmd.baseDensity ?? 0.25;
      if (typeof baseDensity !== 'number' || !Number.isFinite(baseDensity) || baseDensity < 0.05 || baseDensity > 0.95) {
        throw new ReplayProtocolError(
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
          throw new ReplayProtocolError(
            'E_INVALID_DENSITY',
            'Field "amplitude" must be >= 0.01, <= 0.45, and satisfy 0 <= baseDensity +/- amplitude <= 1.',
          );
        }
      }
      const modeIndex = cmd.modeIndex ?? 1;
      if (modeIndex !== 1 && modeIndex !== 2 && modeIndex !== 4) {
        throw new ReplayProtocolError('E_INVALID_MODE', 'Field "modeIndex" must be 1, 2, or 4.');
      }
      const steps = cmd.steps ?? 120;
      if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 10 || steps > 2000) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "steps" must be an integer between 10 and 2000.');
      }
      const sampleEvery = cmd.sampleEvery ?? 2;
      if (typeof sampleEvery !== 'number' || !Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
        throw new ReplayProtocolError(
          'E_INVALID_SAMPLE_EVERY',
          `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
        );
      }
      const trials = cmd.trials ?? 4;
      if (typeof trials !== 'number' || !Number.isInteger(trials) || trials < 1 || trials > 16) {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "trials" must be an integer between 1 and 16.');
      }
      const seed = cmd.seed !== undefined ? normalizeSeed(cmd.seed) : undefined;
      return {
        ok: true,
        op,
        data: measureModeDiffusion(engine, {
          baseDensity,
          amplitude: cmd.amplitude as number | undefined,
          modeIndex,
          steps,
          sampleEvery,
          trials,
          seed,
        }),
      };
    }
    case 'measureDensityPerturbation': {
      const baseDensity = cmd.baseDensity ?? 0.25;
      if (typeof baseDensity !== 'number' || !Number.isFinite(baseDensity) || baseDensity < 0.05 || baseDensity > 0.95) {
        throw new ReplayProtocolError(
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
          throw new ReplayProtocolError(
            'E_INVALID_DENSITY',
            'Field "amplitude" must be >= 0.01, <= 0.45, and satisfy 0 <= baseDensity +/- amplitude <= 1.',
          );
        }
      }
      const modeIndices = cmd.modeIndices ?? [1, 1];
      const modeProblem = modeIndicesProblem(modeIndices, engine.width, engine.height);
      if (modeProblem) {
        throw new ReplayProtocolError('E_INVALID_MODE', modeProblem);
      }
      const steps = cmd.steps ?? 200;
      if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 10 || steps > 2000) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "steps" must be an integer between 10 and 2000.');
      }
      const sampleEvery = cmd.sampleEvery ?? 1;
      if (typeof sampleEvery !== 'number' || !Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
        throw new ReplayProtocolError(
          'E_INVALID_SAMPLE_EVERY',
          `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
        );
      }
      const trials = cmd.trials ?? 4;
      if (typeof trials !== 'number' || !Number.isInteger(trials) || trials < 1 || trials > 16) {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "trials" must be an integer between 1 and 16.');
      }
      const seed = cmd.seed !== undefined ? normalizeSeed(cmd.seed) : undefined;
      return {
        ok: true,
        op,
        data: measureDensityPerturbation(engine, {
          baseDensity,
          amplitude: cmd.amplitude as number | undefined,
          modeIndices: modeIndices as [number, number],
          steps,
          sampleEvery,
          trials,
          seed,
        }),
      };
    }
    case 'measureLoschmidtEcho': {
      if (!engine.inverseRule) {
        throw new ReplayProtocolError('E_NOT_REVERSIBLE', 'Loschmidt echo requires a reversible rule (bijection 0..15).');
      }
      const steps = cmd.steps ?? 100;
      if (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 2000) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "steps" must be an integer between 1 and 2000.');
      }
      const sampleEvery = cmd.sampleEvery ?? 1;
      if (typeof sampleEvery !== 'number' || !Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > steps) {
        throw new ReplayProtocolError(
          'E_INVALID_SAMPLE_EVERY',
          `Field "sampleEvery" must be an integer between 1 and ${steps}.`,
        );
      }
      if (cmd.x !== undefined && !Number.isInteger(cmd.x)) {
        throw new ReplayProtocolError('E_INVALID_COORDS', 'Field "x" must be an integer.');
      }
      if (cmd.y !== undefined && !Number.isInteger(cmd.y)) {
        throw new ReplayProtocolError('E_INVALID_COORDS', 'Field "y" must be an integer.');
      }
      const px = (cmd.x as number | undefined) ?? (engine.width >> 1);
      const py = (cmd.y as number | undefined) ?? (engine.height >> 1);
      if (px < 0 || px >= engine.width || py < 0 || py >= engine.height) {
        throw new ReplayProtocolError(
          'E_OUT_OF_BOUNDS',
          `Coordinates (${px}, ${py}) are out of bounds for ${engine.width}x${engine.height}.`,
        );
      }
      return {
        ok: true,
        op,
        data: measureLoschmidtEcho(engine, { steps, sampleEvery, x: px, y: py }),
      };
    }
    case 'trackComponents': {
      const deltaSteps = cmd.deltaSteps ?? 2;
      if (typeof deltaSteps !== 'number' || !Number.isInteger(deltaSteps) || deltaSteps < 1 || deltaSteps > 64) {
        throw new ReplayProtocolError('E_INVALID_STEPS', 'Field "deltaSteps" must be an integer between 1 and 64.');
      }
      const connectivity = cmd.connectivity ?? 4;
      if (connectivity !== 4 && connectivity !== 8) {
        throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "connectivity" must be 4 or 8.');
      }
      if (cmd.maxMatchDistance !== undefined) {
        if (
          typeof cmd.maxMatchDistance !== 'number' ||
          !Number.isFinite(cmd.maxMatchDistance) ||
          cmd.maxMatchDistance < 1
        ) {
          throw new ReplayProtocolError(
            'E_INVALID_TYPE',
            'Field "maxMatchDistance" must be a finite number >= 1.',
          );
        }
      }
      return {
        ok: true,
        op,
        data: trackConnectedComponents(engine, {
          deltaSteps,
          connectivity,
          maxMatchDistance: cmd.maxMatchDistance as number | undefined,
        }),
      };
    }
    default:
      return null;
  }
}

/**
 * Executes a single read-only condition measurement operation on an isolated clone of `engine`.
 */
export function runReadOnlyReplayOp(
  engine: MargolusEngine,
  rawCmd: unknown,
): CommandReplayStepResult {
  const clone = cloneReplayEngine(engine);
  const activeRuleId = identifyCanonicalRuleId(clone.rule);
  try {
    const cmd = normalizeCommandObject(rawCmd);
    if (typeof cmd.op !== 'string' || cmd.op.trim() === '') {
      return { ok: false, op: 'unknown', code: 'E_MISSING_OP', activeRuleId };
    }
    const op = cmd.op;
    if (!READ_ONLY_CONDITION_OPS.has(op)) {
      return {
        ok: false,
        op,
        code: 'E_UNKNOWN_CONDITION_METRIC',
        normalizedCommand: cmd,
        activeRuleId,
      };
    }
    const result = executeMeasurementOp(clone, op, cmd, true);
    if (!result) {
      return { ok: false, op, code: 'E_UNKNOWN_OP', normalizedCommand: cmd, activeRuleId };
    }
    return { ...result, normalizedCommand: cmd, activeRuleId };
  } catch (err) {
    const code =
      err instanceof ReplayProtocolError || err instanceof ImportValidationError ? err.code : 'E_INVALID_COMMAND';
    const opGuess =
      isPlainRecord(rawCmd) && typeof rawCmd.op === 'string' ? rawCmd.op : 'unknown';
    return { ok: false, op: opGuess, code, activeRuleId };
  }
}

/**
 * Replays an offline sequence of Agent Control Protocol commands starting from `initialEngine`
 * and verifies that every command's `ok` / error `code` matches the recorded log.
 * Does not mutate `initialEngine` or `initialParams`.
 */
export function replayCommandLog(
  initialEngine: MargolusEngine,
  initialParams: SnapshotParams,
  commandLog: BenchmarkCommandLogEntry[],
): CommandReplayResult {
  const errors: string[] = [];
  let engine = cloneReplayEngine(initialEngine);

  let params: SnapshotParams = { ...initialParams };
  let direction: 1 | -1 = 1;
  const stepResults: CommandReplayStepResult[] = [];

  for (let idx = 0; idx < commandLog.length; idx += 1) {
    const logEntry = commandLog[idx];
    let stepRes: CommandReplayStepResult;
    let normalizedCmd: Record<string, unknown> | undefined;

    try {
      const cmd = normalizeCommandObject(logEntry.command);
      normalizedCmd = cmd;
      if (typeof cmd.op !== 'string' || cmd.op.trim() === '') {
        throw new ReplayProtocolError('E_MISSING_OP', 'Command must contain a string "op" field.');
      }
      const op = cmd.op;
      const activeRuleId = identifyCanonicalRuleId(engine.rule);

      if (NON_REPLAYABLE_OPS.has(op)) {
        errors.push(
          op === 'renderNotes'
            ? `commandLog[${idx}] uses renderNotes, which a command log does not replay; a sound is checked through its own record (ADR-005).`
            : `commandLog[${idx}] uses non-replayable operation "${op}"; capture loaded starting state in initialState instead.`,
        );
        stepResults.push({
          ok: false,
          op,
          code: 'E_NON_REPLAYABLE_OP',
          normalizedCommand: cmd,
          activeRuleId,
        });
        continue;
      }

      const measurementRes = executeMeasurementOp(engine, op, cmd, false);
      if (measurementRes) {
        stepRes = measurementRes;
      } else {
        switch (op) {
        case 'help': {
          stepRes = { ok: true, op, data: { protocol: 'neon-margolus-agent-v1' } };
          break;
        }
        case 'getState': {
          stepRes = {
            ok: true,
            op,
            data: {
              width: engine.width,
              height: engine.height,
              stepCount: engine.stepCount,
              nextPhase: engine.nextPhase,
              liveCells: engine.getLiveCount(),
              density: engine.getDensity(),
              direction,
              preset: params.preset,
              seed: params.seed,
              isReversible: engine.ruleValidation.isReversible,
              isParticleConserving: engine.ruleValidation.isParticleConserving,
              isSelfInverse: engine.ruleValidation.isSelfInverse,
              rule: Array.from(engine.rule),
            },
          };
          break;
        }
        case 'getCells': {
          const fmt = cmd.format ?? 'liveCoords';
          if (typeof fmt !== 'string' || !VALID_CELL_FORMATS.has(fmt)) {
            throw new ReplayProtocolError(
              'E_INVALID_FORMAT',
              `Unsupported format "${String(fmt)}". Allowed: liveCoords, array, binary.`,
            );
          }
          let cells: unknown;
          if (fmt === 'array') {
            cells = Array.from(engine.cells);
          } else if (fmt === 'binary') {
            cells = Array.from(engine.cells).join('');
          } else {
            const coords: Array<[number, number]> = [];
            for (let i = 0; i < engine.cells.length; i += 1) {
              if (engine.cells[i] === 1) {
                coords.push([i % engine.width, Math.floor(i / engine.width)]);
              }
            }
            cells = coords;
          }
          stepRes = { ok: true, op, data: { format: fmt, cells } };
          break;
        }
        case 'exportSnapshot': {
          stepRes = { ok: true, op, data: exportSnapshot(engine, params) };
          break;
        }
        case 'exportConfig': {
          stepRes = { ok: true, op, data: exportConfig(engine) };
          break;
        }
        case 'importJson': {
          if (cmd.allowNonReversible !== undefined && typeof cmd.allowNonReversible !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "allowNonReversible" must be a boolean.');
          }
          if (
            typeof cmd.json !== 'string' &&
            (typeof cmd.json !== 'object' || cmd.json === null || Array.isArray(cmd.json))
          ) {
            throw new ReplayProtocolError('E_INVALID_JSON', 'Field "json" must be a JSON string or JSON object.');
          }
          const raw = typeof cmd.json === 'string' ? cmd.json : JSON.stringify(cmd.json);
          const parsed = parseAndValidateImport(raw, 'en', {
            allowNonReversible: Boolean(cmd.allowNonReversible),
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
            params = { seed: params.seed, density: params.density, preset: 'empty', edited: false };
          }
          if (!engine.ruleValidation.isReversible) direction = 1;
          stepRes = { ok: true, op };
          break;
        }
        case 'play': {
          if (direction === -1 && !engine.inverseRule) {
            throw new ReplayProtocolError(
              'E_NOT_REVERSIBLE',
              'Cannot play backward: active rule table is not a reversible bijection.',
            );
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'pause': {
          stepRes = { ok: true, op };
          break;
        }
        case 'step': {
          const count = cmd.count ?? 1;
          const dir = cmd.direction ?? 1;
          if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 10000) {
            throw new ReplayProtocolError('E_INVALID_COUNT', 'Field "count" must be an integer between 1 and 10000.');
          }
          if (dir !== 1 && dir !== -1) {
            throw new ReplayProtocolError('E_INVALID_DIRECTION', 'Field "direction" must be 1 or -1.');
          }
          if (dir === -1 && !engine.inverseRule) {
            throw new ReplayProtocolError(
              'E_NOT_REVERSIBLE',
              'Cannot step backward: active rule table is not a reversible bijection.',
            );
          }
          for (let s = 0; s < count; s += 1) {
            if (dir === 1) engine.stepForward();
            else engine.stepBackward();
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'setDirection': {
          if (cmd.direction !== 1 && cmd.direction !== -1) {
            throw new ReplayProtocolError('E_INVALID_DIRECTION', 'Field "direction" must be 1 or -1.');
          }
          if (cmd.direction === -1 && !engine.inverseRule) {
            throw new ReplayProtocolError(
              'E_NOT_REVERSIBLE',
              'Cannot set backward direction: current rule table is not a reversible permutation of 0..15.',
            );
          }
          direction = cmd.direction;
          stepRes = { ok: true, op };
          break;
        }
        case 'setSpeed': {
          if (
            typeof cmd.stepsPerSec !== 'number' ||
            !Number.isFinite(cmd.stepsPerSec) ||
            cmd.stepsPerSec < 1 ||
            cmd.stepsPerSec > 240
          ) {
            throw new ReplayProtocolError(
              'E_INVALID_SPEED',
              'Field "stepsPerSec" must be a finite number between 1 and 240.',
            );
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'reset': {
          applyPreset(engine, params.preset, params.seed, params.density);
          params = { ...params, edited: false };
          stepRes = { ok: true, op };
          break;
        }
        case 'setField': {
          checkSetFieldArguments(cmd);
          const size = (cmd.size as FieldSize | undefined) ?? (engine.width as FieldSize);
          const preset = (cmd.preset as PresetId | undefined) ?? params.preset;
          const seed = cmd.seed !== undefined ? normalizeSeed(cmd.seed) : params.seed;
          const density = (cmd.density as number | undefined) ?? params.density;
          if (size !== engine.width || size !== engine.height) {
            engine = new MargolusEngine({ width: size, height: size, rule: Array.from(engine.rule) });
          }
          applyPreset(engine, preset, seed, density);
          params = { seed, density, preset, edited: false };
          stepRes = { ok: true, op };
          break;
        }
        case 'setCells': {
          if (!Array.isArray(cmd.cells)) {
            throw new ReplayProtocolError('E_INVALID_CELLS', 'Field "cells" must be an array of { x, y, value }.');
          }
          const cellsInput = cmd.cells as unknown[];
          for (const item of cellsInput) {
            if (typeof item !== 'object' || item === null) {
              throw new ReplayProtocolError(
                'E_INVALID_CELLS',
                'Each entry in "cells" must have integer x, y and value 0 or 1.',
              );
            }
            const c = item as { x?: unknown; y?: unknown; value?: unknown };
            if (!Number.isInteger(c.x) || !Number.isInteger(c.y) || (c.value !== 0 && c.value !== 1)) {
              throw new ReplayProtocolError(
                'E_INVALID_CELLS',
                'Each entry in "cells" must have integer x, y and value 0 or 1.',
              );
            }
            const x = c.x as number;
            const y = c.y as number;
            if (x < 0 || x >= engine.width || y < 0 || y >= engine.height) {
              throw new ReplayProtocolError(
                'E_OUT_OF_BOUNDS',
                `Coordinates (${x}, ${y}) are out of bounds for ${engine.width}x${engine.height}.`,
              );
            }
          }
          let changed = false;
          for (const item of cellsInput as Array<{ x: number; y: number; value: 0 | 1 }>) {
            if (engine.setCell(item.x, item.y, item.value)) {
              changed = true;
            }
          }
          if (changed) {
            params = { ...params, edited: true };
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'clear': {
          engine.clear();
          engine.nextPhase = 0;
          engine.stepCount = 0;
          params = { ...params, preset: 'empty', edited: true };
          stepRes = { ok: true, op };
          break;
        }
        case 'setRule': {
          if (cmd.allowNonReversible !== undefined && typeof cmd.allowNonReversible !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "allowNonReversible" must be a boolean.');
          }
          if (cmd.rule !== undefined && cmd.name !== undefined) {
            throw new ReplayProtocolError('E_ARGS_CONFLICT', 'Specify either "rule" or "name" on setRule, not both.');
          }
          let ruleArray: unknown = cmd.rule;
          if (cmd.name !== undefined) {
            if (typeof cmd.name !== 'string') {
              throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "name" must be a string.');
            }
            const resolved = resolveRuleName(cmd.name);
            if (!resolved) {
              throw new ReplayProtocolError(
                'E_INVALID_RULE_NAME',
                `Unknown rule name "${cmd.name}". Allowed: bbm (base), rotation_cw (rotation), critters, hpp_gas (hpp), single_rotation.`,
              );
            }
            ruleArray = [...resolved.table];
          }
          const ruleVal = validateRule(ruleArray);
          if (!ruleVal.validStructure) {
            throw new ReplayProtocolError(
              'E_RULE_INVALID',
              ruleVal.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
            );
          }
          if (!ruleVal.isReversible && !cmd.allowNonReversible) {
            throw new ReplayProtocolError(
              'E_RULE_NOT_REVERSIBLE',
              `${ruleVal.errors.join(' ')} Pass allowNonReversible: true to load a non-bijective rule.`,
            );
          }
          engine.setRule(ruleArray as number[]);
          if (!ruleVal.isReversible) direction = 1;
          stepRes = { ok: true, op };
          break;
        }
        case 'listRules': {
          stepRes = {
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
          };
          break;
        }
        case 'swapRuleOutput': {
          if (
            typeof cmd.input !== 'number' ||
            !Number.isInteger(cmd.input) ||
            cmd.input < 0 ||
            cmd.input > 15 ||
            typeof cmd.output !== 'number' ||
            !Number.isInteger(cmd.output) ||
            cmd.output < 0 ||
            cmd.output > 15
          ) {
            throw new ReplayProtocolError(
              'E_INVALID_CODE',
              'Fields "input" and "output" must be integers between 0 and 15.',
            );
          }
          const nextRule = Array.from(engine.rule);
          const prevOutput = nextRule[cmd.input];
          if (prevOutput !== cmd.output) {
            const partnerIdx = nextRule.indexOf(cmd.output);
            if (partnerIdx !== -1) {
              nextRule[partnerIdx] = prevOutput;
            }
            nextRule[cmd.input] = cmd.output;
            engine.setRule(nextRule);
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'generateRule': {
          const mode = cmd.mode ?? 'conservative';
          if (mode !== 'conservative' && mode !== 'experimental') {
            throw new ReplayProtocolError(
              'E_INVALID_MODE',
              `Unsupported mode "${String(mode)}". Allowed: conservative, experimental.`,
            );
          }
          const seed = cmd.seed !== undefined ? normalizeSeed(cmd.seed) : 'rule-7';
          const generated =
            mode === 'conservative'
              ? generateConservativeRule(seed)
              : generateArbitraryPermutationRule(seed);
          engine.setRule(generated);
          stepRes = { ok: true, op, data: { rule: generated } };
          break;
        }
        case 'inspectBlock': {
          if (typeof cmd.x !== 'number' || !Number.isInteger(cmd.x) || typeof cmd.y !== 'number' || !Number.isInteger(cmd.y)) {
            throw new ReplayProtocolError('E_INVALID_COORDS', 'Fields "x" and "y" must be integers.');
          }
          if (cmd.phase !== undefined && cmd.phase !== 0 && cmd.phase !== 1) {
            throw new ReplayProtocolError('E_INVALID_PHASE', `Field "phase" must be 0 or 1 (got: ${String(cmd.phase)}).`);
          }
          if (cmd.x < 0 || cmd.x >= engine.width || cmd.y < 0 || cmd.y >= engine.height) {
            throw new ReplayProtocolError(
              'E_OUT_OF_BOUNDS',
              `Coordinates (${cmd.x}, ${cmd.y}) are out of bounds for ${engine.width}x${engine.height}.`,
            );
          }
          const info = engine.inspectBlockAtCell(cmd.x, cmd.y, (cmd.phase as Phase | undefined) ?? engine.nextPhase);
          stepRes = { ok: true, op, data: info };
          break;
        }
        case 'setView': {
          if (cmd.camera !== undefined && cmd.camera !== 'flat' && cmd.camera !== '3d') {
            throw new ReplayProtocolError(
              'E_INVALID_CAMERA',
              `Unsupported camera "${String(cmd.camera)}". Allowed: flat, 3d.`,
            );
          }
          if (cmd.resetView !== undefined && typeof cmd.resetView !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "resetView" must be a boolean.');
          }
          if (cmd.showBlockGrid !== undefined && typeof cmd.showBlockGrid !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "showBlockGrid" must be a boolean.');
          }
          if (cmd.trailsEnabled !== undefined && typeof cmd.trailsEnabled !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "trailsEnabled" must be a boolean.');
          }
          stepRes = { ok: true, op };
          break;
        }
        case 'setLanguage': {
          if (cmd.locale !== 'en' && cmd.locale !== 'ru' && cmd.locale !== 'zh') {
            throw new ReplayProtocolError(
              'E_INVALID_LOCALE',
              `Unsupported locale "${String(cmd.locale)}". Allowed: en, ru, zh.`,
            );
          }
          if (cmd.persist !== undefined && typeof cmd.persist !== 'boolean') {
            throw new ReplayProtocolError('E_INVALID_TYPE', 'Field "persist" must be a boolean.');
          }
          stepRes = { ok: true, op };
          break;
        }
        default:
          throw new ReplayProtocolError('E_UNKNOWN_OP', `Unknown agent operation "${op}".`);
      }
      }
      stepRes.normalizedCommand = normalizedCmd;
      stepRes.activeRuleId = identifyCanonicalRuleId(engine.rule);
    } catch (err) {
      const code =
        err instanceof ReplayProtocolError || err instanceof ImportValidationError ? err.code : 'E_INVALID_COMMAND';
      const opGuess =
        typeof logEntry?.command === 'object' &&
        logEntry.command !== null &&
        typeof (logEntry.command as { op?: unknown }).op === 'string'
          ? String((logEntry.command as { op?: unknown }).op)
          : 'unknown';
      stepRes = {
        ok: false,
        op: opGuess,
        code,
        ...(normalizedCmd ? { normalizedCommand: normalizedCmd } : {}),
        activeRuleId: identifyCanonicalRuleId(engine.rule),
      };
    }

    stepResults.push(stepRes);

    if (stepRes.ok !== logEntry.ok) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) outcome mismatch: claimed ok=${String(logEntry.ok)}, replayed ok=${String(stepRes.ok)} (${stepRes.code ?? 'OK'}).`,
      );
    } else if (!stepRes.ok && typeof logEntry.code === 'string' && logEntry.code.length > 0 && stepRes.code !== logEntry.code) {
      errors.push(
        `commandLog[${idx}] (${stepRes.op}) error code mismatch: claimed "${logEntry.code}", replayed "${String(stepRes.code)}".`,
      );
    } else if (logEntry.response !== undefined) {
      compareRecordedResponse(idx, stepRes, logEntry.response, errors);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    engine,
    params,
    executedCount: stepResults.length,
    stepResults,
  };
}
