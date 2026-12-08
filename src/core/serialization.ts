import type { MargolusEngine } from './engine.ts';
import { validateRule } from './rules.ts';
import { submissionToSnapshot, verifySubmission } from './submission.ts';
import type {
  Locale,
  MargolusConfig,
  MargolusSnapshot,
  Phase,
  PresetId,
  RuleValidationResult,
  SnapshotParams,
} from './types.ts';

const VALID_PRESETS = new Set<PresetId>(['single', 'colliding', 'cluster', 'random', 'empty']);

export class ImportValidationError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'ImportValidationError';
  }
}

function msg(
  locale: Locale,
  en: string,
  ru: string,
  zh: string,
): string {
  if (locale === 'ru') return ru;
  if (locale === 'zh') return zh;
  return en;
}

export function exportConfig(engine: MargolusEngine): MargolusConfig {
  return {
    formatVersion: 1,
    width: engine.width,
    height: engine.height,
    states: 2,
    block: [2, 2],
    boundary: 'wrap',
    offsets: [
      [0, 0],
      [1, 1],
    ],
    rule: Array.from(engine.rule),
  };
}

export function exportSnapshot(
  engine: MargolusEngine,
  params: SnapshotParams,
  meta?: { name?: string; description?: string },
): MargolusSnapshot {
  return {
    ...exportConfig(engine),
    kind: 'neon-margolus-snapshot',
    ...(meta?.name ? { name: meta.name } : {}),
    ...(meta?.description ? { description: meta.description } : {}),
    nextPhase: engine.nextPhase,
    stepCount: engine.stepCount,
    params: { ...params },
    cells: Array.from(engine.cells),
  };
}

export interface ParsedImport {
  kind: 'snapshot' | 'config';
  config: MargolusConfig;
  snapshot?: MargolusSnapshot;
  ruleValidation: RuleValidationResult;
}

export interface ParseImportOptions {
  allowNonReversible?: boolean;
}

function assertPlainObject(val: unknown, label: string, locale: Locale): Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `${label} must be a JSON object.`,
        `${label} должен быть JSON-объектом.`,
        `${label} 必须为 JSON 对象。`,
      ),
    );
  }
  return val as Record<string, unknown>;
}

function assertEvenDimension(val: unknown, name: string, locale: Locale): number {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 2 || val > 2048 || val % 2 !== 0) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Field "${name}" must be an even integer from 2 to 2048 (got: ${String(val)}).`,
        `Поле "${name}" должно быть чётным целым числом от 2 до 2048 (получено: ${String(val)}).`,
        `字段 "${name}" 必须是 2 到 2048 之间的偶数整数（实际: ${String(val)}）。`,
      ),
    );
  }
  return val;
}

export function parseAndValidateImport(
  rawJson: string,
  locale: Locale = 'en',
  options?: ParseImportOptions,
): ParsedImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ImportValidationError(
      'E_JSON_SYNTAX',
      msg(
        locale,
        `JSON syntax error: ${detail}`,
        `Ошибка синтаксиса JSON: ${detail}`,
        `JSON 语法错误: ${detail}`,
      ),
    );
  }

  const obj = assertPlainObject(
    parsed,
    msg(locale, 'Imported document', 'Импортируемый документ', '导入文档'),
    locale,
  );

  if (obj.kind === 'neon-margolus-submission') {
    // Loading a published record into the simulator: maintainers' corrections are part of it.
    // An ensemble is judged in CI. Importing needs only the record's own state, so its members are
    // neither resolved nor run here (ADR-002 D4).
    const verification = verifySubmission(obj, {
      allowCorrections: true,
      computeClass: 'submission',
      evaluateEnsemble: false,
    });
    if (!verification.valid || !verification.engine || !verification.submission) {
      throw new ImportValidationError(
        'E_INVALID_SUBMISSION',
        verification.errors.join(' '),
      );
    }
    const ruleValidation = verification.engine.ruleValidation;
    if (!ruleValidation.isReversible && !Boolean(options?.allowNonReversible)) {
      throw new ImportValidationError(
        'E_RULE_NOT_REVERSIBLE',
        msg(
          locale,
          `Invalid rule table: must be a permutation of integers 0..15 (duplicates: [${ruleValidation.duplicateOutputs.join(', ')}], missing: [${ruleValidation.missingOutputs.join(', ')}]).`,
          `Таблица правил не является перестановкой 0..15: дублируются [${ruleValidation.duplicateOutputs.join(', ')}], отсутствуют [${ruleValidation.missingOutputs.join(', ')}].`,
          `规则表无效：必须是 0..15 整数的双射置换（重复: [${ruleValidation.duplicateOutputs.join(', ')}]，缺失: [${ruleValidation.missingOutputs.join(', ')}]）。`,
        ),
      );
    }
    const snapshot = submissionToSnapshot(verification.submission, verification.engine);
    return {
      kind: 'snapshot',
      config: exportConfig(verification.engine),
      snapshot,
      ruleValidation,
    };
  }

  if (obj.formatVersion !== 1) {
    throw new ImportValidationError(
      'E_UNSUPPORTED_FORMAT_VERSION',
      msg(
        locale,
        `Unsupported formatVersion: expected 1, got ${String(obj.formatVersion)}.`,
        `Неподдерживаемая версия формата formatVersion: ожидается 1, получено ${String(obj.formatVersion)}.`,
        `不支持的 formatVersion：期望 1，实际为 ${String(obj.formatVersion)}。`,
      ),
    );
  }

  const width = assertEvenDimension(obj.width, 'width', locale);
  const height = assertEvenDimension(obj.height, 'height', locale);

  if (obj.states !== 2) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Field "states" must equal 2 (got: ${String(obj.states)}).`,
        `Поле "states" должно быть равно 2 (получено: ${String(obj.states)}).`,
        `字段 "states" 必须等于 2（实际: ${String(obj.states)}）。`,
      ),
    );
  }

  if (
    !Array.isArray(obj.block) ||
    obj.block.length !== 2 ||
    obj.block[0] !== 2 ||
    obj.block[1] !== 2
  ) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        'Field "block" must equal [2, 2].',
        'Поле "block" должно быть равно [2, 2].',
        '字段 "block" 必须为 [2, 2]。',
      ),
    );
  }

  if (obj.boundary !== 'wrap') {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Field "boundary" must be "wrap" (got: ${String(obj.boundary)}).`,
        `Поле "boundary" должно быть "wrap" (получено: ${String(obj.boundary)}).`,
        `字段 "boundary" 必须为 "wrap"（实际: ${String(obj.boundary)}）。`,
      ),
    );
  }

  if (
    !Array.isArray(obj.offsets) ||
    obj.offsets.length !== 2 ||
    !Array.isArray(obj.offsets[0]) ||
    obj.offsets[0].length !== 2 ||
    !Array.isArray(obj.offsets[1]) ||
    obj.offsets[1].length !== 2 ||
    obj.offsets[0][0] !== 0 ||
    obj.offsets[0][1] !== 0 ||
    obj.offsets[1][0] !== 1 ||
    obj.offsets[1][1] !== 1
  ) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        'Field "offsets" must equal [[0, 0], [1, 1]].',
        'Поле "offsets" должно быть равно [[0, 0], [1, 1]].',
        '字段 "offsets" 必须为 [[0, 0], [1, 1]]。',
      ),
    );
  }

  if (
    obj.kind !== undefined &&
    obj.kind !== 'neon-margolus-snapshot' &&
    obj.kind !== 'neon-margolus-config'
  ) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Unsupported document kind: ${String(obj.kind)}.`,
        `Неподдерживаемый тип документа kind: ${String(obj.kind)}.`,
        `不支持的文档类型 kind: ${String(obj.kind)}。`,
      ),
    );
  }

  const ruleValidation = validateRule(obj.rule);
  if (!ruleValidation.validStructure) {
    throw new ImportValidationError(
      'E_RULE_INVALID',
      msg(
        locale,
        ruleValidation.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
        'Поле "rule" должно быть массивом из 16 целых чисел от 0 до 15.',
        '字段 "rule" 必须是 16 个 0..15 整数的数组。',
      ),
    );
  }

  const allowNonReversible = Boolean(options?.allowNonReversible);
  if (!ruleValidation.isReversible && !allowNonReversible) {
    throw new ImportValidationError(
      'E_RULE_NOT_REVERSIBLE',
      msg(
        locale,
        `Invalid rule table: must be a permutation of integers 0..15 (duplicates: [${ruleValidation.duplicateOutputs.join(', ')}], missing: [${ruleValidation.missingOutputs.join(', ')}]).`,
        `Таблица правил не является перестановкой 0..15: дублируются [${ruleValidation.duplicateOutputs.join(', ')}], отсутствуют [${ruleValidation.missingOutputs.join(', ')}].`,
        `规则表无效：必须是 0..15 整数的双射置换（重复: [${ruleValidation.duplicateOutputs.join(', ')}]，缺失: [${ruleValidation.missingOutputs.join(', ')}]）。`,
      ),
    );
  }

  const config: MargolusConfig = {
    formatVersion: 1,
    width,
    height,
    states: 2,
    block: [2, 2],
    boundary: 'wrap',
    offsets: [
      [0, 0],
      [1, 1],
    ],
    rule: [...(obj.rule as number[])],
  };

  const isSnapshot =
    obj.kind === 'neon-margolus-snapshot' ||
    obj.cells !== undefined ||
    obj.nextPhase !== undefined ||
    obj.stepCount !== undefined ||
    obj.params !== undefined;

  if (!isSnapshot) {
    return {
      kind: 'config',
      config,
      ruleValidation,
    };
  }

  if (obj.cells === undefined) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        'Snapshot is missing required field "cells".',
        'В снимке отсутствует обязательное поле "cells".',
        '快照缺少必需字段 "cells"。',
      ),
    );
  }

  const expectedLen = width * height;
  let normalizedCells: number[];

  if (Array.isArray(obj.cells)) {
    if (obj.cells.length !== expectedLen) {
      throw new ImportValidationError(
        'E_INVALID_SNAPSHOT',
        msg(
          locale,
          `cells array length (${obj.cells.length}) does not match width×height (${expectedLen}).`,
          `Длина массива cells (${obj.cells.length}) не совпадает с width×height (${expectedLen}).`,
          `cells 数组长度 (${obj.cells.length}) 与 width×height (${expectedLen}) 不匹配。`,
        ),
      );
    }
    normalizedCells = new Array<number>(expectedLen);
    for (let i = 0; i < expectedLen; i += 1) {
      const v = obj.cells[i];
      if (v !== 0 && v !== 1) {
        throw new ImportValidationError(
          'E_INVALID_SNAPSHOT',
          msg(
            locale,
            `Invalid cell value cells[${i}]=${String(v)}: only 0 or 1 allowed.`,
            `Недопустимое значение клетки cells[${i}]=${String(v)}: ожидается только 0 или 1.`,
            `无效细胞值 cells[${i}]=${String(v)}：仅允许 0 或 1。`,
          ),
        );
      }
      normalizedCells[i] = v;
    }
  } else if (typeof obj.cells === 'string') {
    if (obj.cells.length !== expectedLen) {
      throw new ImportValidationError(
        'E_INVALID_SNAPSHOT',
        msg(
          locale,
          `cells string length (${obj.cells.length}) does not match width×height (${expectedLen}).`,
          `Длина строки cells (${obj.cells.length}) не совпадает с width×height (${expectedLen}).`,
          `cells 字符串长度 (${obj.cells.length}) 与 width×height (${expectedLen}) 不匹配。`,
        ),
      );
    }
    normalizedCells = new Array<number>(expectedLen);
    for (let i = 0; i < expectedLen; i += 1) {
      const ch = obj.cells[i];
      if (ch !== '0' && ch !== '1') {
        throw new ImportValidationError(
          'E_INVALID_SNAPSHOT',
          msg(
            locale,
            `Invalid character in cells[${i}]='${ch}': expected '0' or '1'.`,
            `Недопустимый символ в cells[${i}]='${ch}': ожидается '0' или '1'.`,
            `cells[${i}]='${ch}' 中存在无效字符：仅允许 '0' 或 '1'。`,
          ),
        );
      }
      normalizedCells[i] = ch === '1' ? 1 : 0;
    }
  } else {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        'Field "cells" must be an array of 0/1 or a binary string of "0"/"1".',
        'Поле "cells" должно быть массивом чисел 0/1 или строкой из символов 0/1.',
        '字段 "cells" 必须是 0/1 数组或由 "0"/"1" 组成的字符串。',
      ),
    );
  }

  if (obj.nextPhase !== 0 && obj.nextPhase !== 1) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Field "nextPhase" must be 0 or 1 (got: ${String(obj.nextPhase)}).`,
        `Поле "nextPhase" должно быть 0 или 1 (получено: ${String(obj.nextPhase)}).`,
        `字段 "nextPhase" 必须为 0 或 1（实际: ${String(obj.nextPhase)}）。`,
      ),
    );
  }

  if (typeof obj.stepCount !== 'number' || !Number.isSafeInteger(obj.stepCount)) {
    throw new ImportValidationError(
      'E_INVALID_SNAPSHOT',
      msg(
        locale,
        `Field "stepCount" must be a safe integer (got: ${String(obj.stepCount)}).`,
        `Поле "stepCount" должно быть безопасным целым числом (получено: ${String(obj.stepCount)}).`,
        `字段 "stepCount" 必须是安全整数（实际: ${String(obj.stepCount)}）。`,
      ),
    );
  }

  let params: SnapshotParams = {
    seed: 'imported',
    density: 0,
    preset: 'empty',
    edited: true,
  };

  if (obj.params !== undefined) {
    const rawParams = assertPlainObject(
      obj.params,
      msg(locale, 'Field "params"', 'Поле "params"', '字段 "params"'),
      locale,
    );
    const presetRaw = rawParams.preset;
    const preset: PresetId =
      typeof presetRaw === 'string' && VALID_PRESETS.has(presetRaw as PresetId)
        ? (presetRaw as PresetId)
        : 'empty';
    params = {
      seed: typeof rawParams.seed === 'string' ? rawParams.seed : String(rawParams.seed ?? 'imported'),
      density:
        typeof rawParams.density === 'number' && Number.isFinite(rawParams.density)
          ? rawParams.density
          : 0,
      preset,
      edited: Boolean(rawParams.edited),
    };
  }

  const snapshot: MargolusSnapshot = {
    ...config,
    kind: 'neon-margolus-snapshot',
    ...(typeof obj.name === 'string' ? { name: obj.name } : {}),
    ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
    nextPhase: obj.nextPhase as Phase,
    stepCount: obj.stepCount,
    params,
    cells: normalizedCells,
  };

  return {
    kind: 'snapshot',
    config,
    snapshot,
    ruleValidation,
  };
}
