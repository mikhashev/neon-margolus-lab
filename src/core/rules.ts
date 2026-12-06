import { POPCOUNT_GROUPS, popcount4 } from './block.ts';
import { createPRNG, shuffleInPlace } from './prng.ts';
import type { ConservationViolation, RuleValidationResult } from './types.ts';

/**
 * Базовая таблица замен: меняет местами 1↔8, 2↔4, 6↔9; остальные коды сохраняет.
 * Сохраняет число единиц, создаёт движение одиночных частиц и локальные столкновения.
 */
export const BASE_RULE: readonly number[] = [
  0, 8, 4, 3, 2, 5, 9, 7, 1, 6, 10, 11, 12, 13, 14, 15,
];

/**
 * Поворот блока 2×2 на 90° по часовой стрелке.
 * Консервативное, обратимое, но НЕ самообратимое правило (inverse !== rule).
 */
export const ROTATION_CW_RULE: readonly number[] = [
  0, 2, 8, 10, 1, 3, 9, 11, 4, 6, 12, 14, 5, 7, 13, 15,
];

/**
 * Проверяет корректность таблицы правила, её обратимость (биекция 0..15)
 * и сохранение числа частиц (popcount(in) === popcount(out)) раздельно.
 */
export function validateRule(rule: unknown): RuleValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(rule) || rule.length !== 16) {
    errors.push('Таблица rule должна быть массивом ровно из 16 целых чисел.');
    return {
      validStructure: false,
      isReversible: false,
      isParticleConserving: false,
      isSelfInverse: false,
      duplicateOutputs: [],
      missingOutputs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      conservationViolations: [],
      errors,
    };
  }

  for (let i = 0; i < 16; i += 1) {
    const val = rule[i];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 15) {
      errors.push(`Элемент rule[${i}] должен быть целым числом от 0 до 15 (получено: ${String(val)}).`);
    }
  }

  if (errors.length > 0) {
    return {
      validStructure: false,
      isReversible: false,
      isParticleConserving: false,
      isSelfInverse: false,
      duplicateOutputs: [],
      missingOutputs: [],
      conservationViolations: [],
      errors,
    };
  }

  const counts = new Int32Array(16);
  const conservationViolations: ConservationViolation[] = [];

  for (let i = 0; i < 16; i += 1) {
    const out = rule[i] as number;
    counts[out] += 1;
    const inPop = popcount4(i);
    const outPop = popcount4(out);
    if (inPop !== outPop) {
      conservationViolations.push({ input: i, output: out, inPop, outPop });
    }
  }

  const duplicateOutputs: number[] = [];
  const missingOutputs: number[] = [];
  for (let code = 0; code < 16; code += 1) {
    if (counts[code] > 1) {
      duplicateOutputs.push(code);
    } else if (counts[code] === 0) {
      missingOutputs.push(code);
    }
  }

  const isReversible = duplicateOutputs.length === 0 && missingOutputs.length === 0;
  if (!isReversible) {
    errors.push(
      `Правило не является перестановкой 0..15: дублируются [${duplicateOutputs.join(', ')}], отсутствуют [${missingOutputs.join(', ')}].`,
    );
  }

  let isSelfInverse = false;
  if (isReversible) {
    isSelfInverse = true;
    for (let i = 0; i < 16; i += 1) {
      if (rule[rule[i] as number] !== i) {
        isSelfInverse = false;
        break;
      }
    }
  }

  return {
    validStructure: true,
    isReversible,
    isParticleConserving: conservationViolations.length === 0,
    isSelfInverse,
    duplicateOutputs,
    missingOutputs,
    conservationViolations,
    errors,
  };
}

/**
 * Вычисляет обратную таблицу inverse[rule[i]] = i.
 * Возвращает null, если таблица не является корректной биекцией 0..15.
 */
export function computeInverseRule(rule: readonly number[]): Uint8Array | null {
  const validation = validateRule(rule);
  if (!validation.validStructure || !validation.isReversible) {
    return null;
  }
  const inverse = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    inverse[rule[i]] = i;
  }
  return inverse;
}

/**
 * Генерирует seed-воспроизводимую перестановку выходов внутри групп с одинаковым popcount.
 */
export function generateConservativeRule(seed: string | number): number[] {
  const rand = createPRNG(`conservative:${String(seed)}`);
  const table = new Array<number>(16);
  for (const group of POPCOUNT_GROUPS) {
    const shuffled = shuffleInPlace([...group], rand);
    for (let idx = 0; idx < group.length; idx += 1) {
      table[group[idx]] = shuffled[idx];
    }
  }
  return table;
}

/**
 * Генерирует seed-воспроизводимую произвольную перестановку всех 16 кодов 0..15
 * (в общем случае не сохраняет число частиц).
 */
export function generateArbitraryPermutationRule(seed: string | number): number[] {
  const rand = createPRNG(`arbitrary:${String(seed)}`);
  const codes = Array.from({ length: 16 }, (_, i) => i);
  return shuffleInPlace(codes, rand);
}
