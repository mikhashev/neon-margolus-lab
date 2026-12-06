import { BASE_RULE, computeInverseRule, validateRule } from './rules.ts';
import type { BlockInspection, Phase, RuleValidationResult } from './types.ts';

function applyPartitionFast(
  src: Uint8Array,
  dst: Uint8Array,
  width: number,
  height: number,
  phase: Phase,
  table: Uint8Array,
): void {
  if (phase === 0) {
    for (let y = 0; y < height; y += 2) {
      const row0 = y * width;
      const row1 = (y + 1) * width;
      for (let x = 0; x < width; x += 2) {
        const i00 = row0 + x;
        const i01 = i00 + 1;
        const i10 = row1 + x;
        const i11 = i10 + 1;

        const out =
          table[src[i00] | (src[i01] << 1) | (src[i10] << 2) | (src[i11] << 3)];

        dst[i00] = out & 1;
        dst[i01] = (out >> 1) & 1;
        dst[i10] = (out >> 2) & 1;
        dst[i11] = (out >> 3) & 1;
      }
    }
    return;
  }

  // phase === 1: внутренние блоки (1..width-2, 1..height-2) без modulo,
  // затем граничные полосы с обёртыванием через край тора.
  const lastX = width - 1;
  const lastY = height - 1;

  for (let y = 1; y < lastY; y += 2) {
    const row0 = y * width;
    const row1 = (y + 1) * width;

    for (let x = 1; x < lastX; x += 2) {
      const i00 = row0 + x;
      const i01 = i00 + 1;
      const i10 = row1 + x;
      const i11 = i10 + 1;

      const out =
        table[src[i00] | (src[i01] << 1) | (src[i10] << 2) | (src[i11] << 3)];

      dst[i00] = out & 1;
      dst[i01] = (out >> 1) & 1;
      dst[i10] = (out >> 2) & 1;
      dst[i11] = (out >> 3) & 1;
    }

    // Правая граница (x = width - 1 и x = 0)
    {
      const i00 = row0 + lastX;
      const i01 = row0;
      const i10 = row1 + lastX;
      const i11 = row1;

      const out =
        table[src[i00] | (src[i01] << 1) | (src[i10] << 2) | (src[i11] << 3)];

      dst[i00] = out & 1;
      dst[i01] = (out >> 1) & 1;
      dst[i10] = (out >> 2) & 1;
      dst[i11] = (out >> 3) & 1;
    }
  }

  // Нижняя граница (y = height - 1 и y = 0)
  const bottomRow = lastY * width;
  const topRow = 0;

  for (let x = 1; x < lastX; x += 2) {
    const i00 = bottomRow + x;
    const i01 = i00 + 1;
    const i10 = topRow + x;
    const i11 = i10 + 1;

    const out =
      table[src[i00] | (src[i01] << 1) | (src[i10] << 2) | (src[i11] << 3)];

    dst[i00] = out & 1;
    dst[i01] = (out >> 1) & 1;
    dst[i10] = (out >> 2) & 1;
    dst[i11] = (out >> 3) & 1;
  }

  // Угловой блок на пересечении обеих границ (lastX, lastY) -> (0, 0)
  {
    const i00 = bottomRow + lastX;
    const i01 = bottomRow;
    const i10 = topRow + lastX;
    const i11 = topRow;

    const out =
      table[src[i00] | (src[i01] << 1) | (src[i10] << 2) | (src[i11] << 3)];

    dst[i00] = out & 1;
    dst[i01] = (out >> 1) & 1;
    dst[i10] = (out >> 2) & 1;
    dst[i11] = (out >> 3) & 1;
  }
}

export interface EngineOptions {
  width: number;
  height: number;
  rule?: readonly number[];
  nextPhase?: Phase;
  stepCount?: number;
}

/**
 * Чистое детерминированное ядро блочного клеточного автомата Марголуса на 2D-торе.
 * Не зависит от Three.js, DOM или глобального состояния.
 */
export class MargolusEngine {
  public readonly width: number;
  public readonly height: number;
  public cells: Uint8Array;
  private scratch: Uint8Array;
  public rule: Uint8Array;
  public inverseRule: Uint8Array | null;
  public ruleValidation: RuleValidationResult;
  public nextPhase: Phase;
  public stepCount: number;
  private liveCount = 0;

  constructor(options: EngineOptions) {
    const { width, height, rule = BASE_RULE, nextPhase = 0, stepCount = 0 } = options;

    if (!Number.isInteger(width) || width < 2 || width % 2 !== 0) {
      throw new Error(`Ширина поля должна быть чётным целым числом >= 2 (получено: ${width}).`);
    }
    if (!Number.isInteger(height) || height < 2 || height % 2 !== 0) {
      throw new Error(`Высота поля должна быть чётным целым числом >= 2 (получено: ${height}).`);
    }
    if (nextPhase !== 0 && nextPhase !== 1) {
      throw new Error(`Начальная фаза должна быть 0 или 1 (получено: ${String(nextPhase)}).`);
    }
    if (!Number.isInteger(stepCount)) {
      throw new Error(`Счётчик шага должен быть целым числом (получено: ${String(stepCount)}).`);
    }

    const validation = validateRule(rule);
    if (!validation.validStructure) {
      throw new Error(validation.errors[0] ?? 'Некорректная таблица правил.');
    }

    this.width = width;
    this.height = height;
    this.cells = new Uint8Array(width * height);
    this.scratch = new Uint8Array(width * height);
    this.rule = new Uint8Array(rule);
    this.inverseRule = computeInverseRule(rule);
    this.ruleValidation = validation;
    this.nextPhase = nextPhase;
    this.stepCount = stepCount;
  }

  /**
   * Выполняет один шаг вперёд: применяет таблицу на разбиении offsets[nextPhase],
   * затем переключает nextPhase ^= 1 и увеличивает stepCount.
   */
  public stepForward(): void {
    applyPartitionFast(this.cells, this.scratch, this.width, this.height, this.nextPhase, this.rule);
    const tmp = this.cells;
    this.cells = this.scratch;
    this.scratch = tmp;
    this.nextPhase = (this.nextPhase ^ 1) as Phase;
    this.stepCount += 1;
    this.recomputeLiveCount();
  }

  /**
   * Выполняет один шаг назад: сначала переключает nextPhase ^= 1,
   * затем применяет обратную таблицу на этом разбиении и уменьшает stepCount.
   */
  public stepBackward(): void {
    if (!this.inverseRule) {
      throw new Error('Обратный шаг невозможен: текущая таблица не является обратимой перестановкой 0..15.');
    }
    const prevPhase = (this.nextPhase ^ 1) as Phase;
    this.nextPhase = prevPhase;
    applyPartitionFast(this.cells, this.scratch, this.width, this.height, prevPhase, this.inverseRule);
    const tmp = this.cells;
    this.cells = this.scratch;
    this.scratch = tmp;
    this.stepCount -= 1;
    this.recomputeLiveCount();
  }

  public getCell(x: number, y: number): number {
    this.assertCoords(x, y);
    return this.cells[y * this.width + x];
  }

  public setCell(x: number, y: number, value: 0 | 1): boolean {
    this.assertCoords(x, y);
    const idx = y * this.width + x;
    const prev = this.cells[idx];
    if (prev === value) {
      return false;
    }
    this.cells[idx] = value;
    this.liveCount += value === 1 ? 1 : -1;
    return true;
  }

  public clear(): void {
    this.cells.fill(0);
    this.liveCount = 0;
  }

  public getLiveCount(): number {
    return this.liveCount;
  }

  public getDensity(): number {
    return this.liveCount / (this.width * this.height);
  }

  public setRule(newRule: readonly number[]): RuleValidationResult {
    const validation = validateRule(newRule);
    if (!validation.validStructure) {
      throw new Error(validation.errors[0] ?? 'Некорректная таблица правил.');
    }
    this.rule = new Uint8Array(newRule);
    this.inverseRule = computeInverseRule(newRule);
    this.ruleValidation = validation;
    return validation;
  }

  public cloneCells(): Uint8Array {
    return new Uint8Array(this.cells);
  }

  public loadState(cells: ArrayLike<number>, nextPhase: Phase, stepCount: number): void {
    if (cells.length !== this.width * this.height) {
      throw new Error(
        `Ожидалось ${this.width * this.height} элементов поля, получено ${cells.length}.`,
      );
    }
    if (nextPhase !== 0 && nextPhase !== 1) {
      throw new Error(`Фаза должна быть 0 или 1 (получено: ${String(nextPhase)}).`);
    }
    if (!Number.isInteger(stepCount)) {
      throw new Error(`Счётчик шага должен быть целым числом (получено: ${String(stepCount)}).`);
    }
    let count = 0;
    for (let i = 0; i < cells.length; i += 1) {
      const v = cells[i];
      if (v !== 0 && v !== 1) {
        throw new Error(`Недопустимое значение клетки [${i}]=${String(v)}; допускаются только 0 и 1.`);
      }
      this.cells[i] = v;
      count += v;
    }
    this.liveCount = count;
    this.nextPhase = nextPhase;
    this.stepCount = stepCount;
  }

  /**
   * Возвращает информацию о блоке 2×2 текущего (или указанного) разбиения, содержащем клетку (x, y).
   */
  public inspectBlockAtCell(x: number, y: number, phase: Phase = this.nextPhase): BlockInspection {
    this.assertCoords(x, y);
    const relX = (x - phase + this.width) % this.width;
    const relY = (y - phase + this.height) % this.height;
    const bx = ((Math.floor(relX / 2) * 2) + phase) % this.width;
    const by = ((Math.floor(relY / 2) * 2) + phase) % this.height;

    const x0 = bx;
    const x1 = (bx + 1) % this.width;
    const y0 = by;
    const y1 = (by + 1) % this.height;

    const a = this.cells[y0 * this.width + x0];
    const b = this.cells[y0 * this.width + x1];
    const c = this.cells[y1 * this.width + x0];
    const d = this.cells[y1 * this.width + x1];

    const inputCode = a | (b << 1) | (c << 2) | (d << 3);
    const outputCode = this.rule[inputCode];
    const inverseOutputCode = this.inverseRule ? this.inverseRule[inputCode] : null;

    return {
      blockX: bx,
      blockY: by,
      phase,
      wrapsX: x1 < x0,
      wrapsY: y1 < y0,
      cells: [
        { x: x0, y: y0, role: 'a' },
        { x: x1, y: y0, role: 'b' },
        { x: x0, y: y1, role: 'c' },
        { x: x1, y: y1, role: 'd' },
      ],
      inputCode,
      outputCode,
      inverseOutputCode,
    };
  }

  public recomputeLiveCount(): number {
    let sum = 0;
    const data = this.cells;
    for (let i = 0; i < data.length; i += 1) {
      sum += data[i];
    }
    this.liveCount = sum;
    return sum;
  }

  private assertCoords(x: number, y: number): void {
    if (!Number.isInteger(x) || x < 0 || x >= this.width || !Number.isInteger(y) || y < 0 || y >= this.height) {
      throw new Error(`Координаты (${x}, ${y}) вне поля ${this.width}×${this.height}.`);
    }
  }
}
