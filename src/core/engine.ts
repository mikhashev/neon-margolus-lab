import { BASE_RULE, computeInverseRule, validateRule } from './rules.ts';
import type { BlockInspection, Phase, RuleValidationResult } from './types.ts';

export function applyPartitionFast(
  src: Uint8Array,
  dst: Uint8Array,
  width: number,
  height: number,
  phase: Phase,
  table: ArrayLike<number>,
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

  // phase === 1: interior blocks (1..width-2, 1..height-2) without modulo,
  // followed by boundary strips wrapping around the torus edges.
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

    // Right wrap boundary (x = width - 1 and x = 0)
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

  // Bottom wrap boundary (y = height - 1 and y = 0)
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

  // Corner block wrapping across both axes: (lastX, lastY) -> (0, 0)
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
 * Pure deterministic Margolus block cellular automaton engine on a 2D torus.
 * Has zero Three.js, DOM, or global state dependencies.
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
      throw new Error(`Field width must be an even integer >= 2 (got: ${width}).`);
    }
    if (!Number.isInteger(height) || height < 2 || height % 2 !== 0) {
      throw new Error(`Field height must be an even integer >= 2 (got: ${height}).`);
    }
    if (nextPhase !== 0 && nextPhase !== 1) {
      throw new Error(`Initial phase must be 0 or 1 (got: ${String(nextPhase)}).`);
    }
    if (typeof stepCount !== 'number' || !Number.isSafeInteger(stepCount)) {
      throw new Error(`Step counter must be a safe integer (got: ${String(stepCount)}).`);
    }

    const validation = validateRule(rule);
    if (!validation.validStructure) {
      throw new Error(validation.errors[0] ?? 'Invalid rule table.');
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
   * Advances one step forward: applies rule on partition offsets[nextPhase],
   * flips nextPhase ^= 1, and increments stepCount.
   */
  public stepForward(): void {
    if (!Number.isSafeInteger(this.stepCount + 1)) {
      throw new Error('Step counter exceeded Number.MAX_SAFE_INTEGER.');
    }
    applyPartitionFast(this.cells, this.scratch, this.width, this.height, this.nextPhase, this.rule);
    const tmp = this.cells;
    this.cells = this.scratch;
    this.scratch = tmp;
    this.nextPhase = (this.nextPhase ^ 1) as Phase;
    this.stepCount += 1;
    this.recomputeLiveCount();
  }

  /**
   * Steps one step backward: flips nextPhase ^= 1 first,
   * then applies the inverse table on that partition and decrements stepCount.
   */
  public stepBackward(): void {
    if (!this.inverseRule) {
      throw new Error(
        'Backward step is impossible: current rule table is not a reversible permutation of 0..15.',
      );
    }
    if (!Number.isSafeInteger(this.stepCount - 1)) {
      throw new Error('Step counter exceeded Number.MIN_SAFE_INTEGER.');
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
      throw new Error(validation.errors[0] ?? 'Invalid rule table.');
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
        `Expected ${this.width * this.height} cell values, got ${cells.length}.`,
      );
    }
    if (nextPhase !== 0 && nextPhase !== 1) {
      throw new Error(`Phase must be 0 or 1 (got: ${String(nextPhase)}).`);
    }
    if (typeof stepCount !== 'number' || !Number.isSafeInteger(stepCount)) {
      throw new Error(`Step counter must be a safe integer (got: ${String(stepCount)}).`);
    }

    // Validate all cells before mutating this.cells so failures remain atomic
    let count = 0;
    for (let i = 0; i < cells.length; i += 1) {
      const v = cells[i];
      if (v !== 0 && v !== 1) {
        throw new Error(`Invalid cell value cells[${i}]=${String(v)}; only 0 and 1 are allowed.`);
      }
      count += v;
    }

    for (let i = 0; i < cells.length; i += 1) {
      this.cells[i] = cells[i];
    }
    this.liveCount = count;
    this.nextPhase = nextPhase;
    this.stepCount = stepCount;
  }

  /**
   * Returns details for the unique 2x2 block in the active (or specified) partition containing (x, y).
   */
  public inspectBlockAtCell(x: number, y: number, phase: Phase = this.nextPhase): BlockInspection {
    this.assertCoords(x, y);
    if (phase !== 0 && phase !== 1) {
      throw new Error(`Phase must be 0 or 1 (got: ${String(phase)}).`);
    }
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
      throw new Error(`Coordinates (${x}, ${y}) are out of bounds for ${this.width}x${this.height}.`);
    }
  }
}
