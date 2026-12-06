import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { referenceApplyPartition, referenceTraceCoverage } from '../src/core/referenceEngine.ts';
import { ROTATION_CW_RULE, generateArbitraryPermutationRule } from '../src/core/rules.ts';
import type { Phase } from '../src/core/types.ts';

describe('Покрытие разбиения и совпадение с эталонным CPU-ядром', () => {
  it('каждая клетка читается и пишется ровно один раз на фазах 0 и 1 (включая края тора)', () => {
    for (const [w, h] of [
      [2, 2],
      [4, 4],
      [6, 6],
      [32, 32],
    ]) {
      for (const phase of [0, 1] as Phase[]) {
        const { reads, writes } = referenceTraceCoverage(w, h, phase);
        for (let i = 0; i < w * h; i += 1) {
          expect(reads[i]).toBe(1);
          expect(writes[i]).toBe(1);
        }
      }
    }
  });

  it('на фазе 1 угловой блок (w-1, h-1) корректно оборачивается через оба края тора', () => {
    const engine = new MargolusEngine({ width: 6, height: 6, rule: ROTATION_CW_RULE, nextPhase: 1 });
    // В фазе 1 блок от (5,5) состоит из a=(5,5), b=(0,5), c=(5,0), d=(0,0)
    // Поворот по часовой стрелке переносит a=(5,5) -> b=(0,5)
    engine.setCell(5, 5, 1);
    const inspected = engine.inspectBlockAtCell(0, 0, 1);
    expect(inspected.wrapsX).toBe(true);
    expect(inspected.wrapsY).toBe(true);
    expect(inspected.blockX).toBe(5);
    expect(inspected.blockY).toBe(5);

    engine.stepForward();
    expect(engine.getCell(0, 5)).toBe(1);
    expect(engine.getCell(5, 5)).toBe(0);
    expect(engine.nextPhase).toBe(0);

    engine.stepBackward();
    expect(engine.getCell(5, 5)).toBe(1);
    expect(engine.getCell(0, 5)).toBe(0);
    expect(engine.nextPhase).toBe(1);
  });

  it('оптимизированное ядро побитово совпадает с простым эталонным ядром на 200 шагах', () => {
    const rules = [ROTATION_CW_RULE, generateArbitraryPermutationRule('ref-check')];

    for (const rule of rules) {
      for (const size of [2, 4, 6, 32]) {
        const fast = new MargolusEngine({ width: size, height: size, rule });
        applyPreset(fast, 'random', `ref-${size}`, 0.45);

        let refCells: Uint8Array = fast.cloneCells();
        let refScratch: Uint8Array = new Uint8Array(size * size);
        let refPhase: Phase = 0;

        for (let step = 0; step < 200; step += 1) {
          fast.stepForward();
          referenceApplyPartition(refCells, refScratch, size, size, refPhase, rule);
          const tmp = refCells;
          refCells = refScratch;
          refScratch = tmp;
          refPhase = (refPhase ^ 1) as Phase;

          expect(fast.nextPhase).toBe(refPhase);
          expect(Array.from(fast.cells)).toEqual(Array.from(refCells));
        }
      }
    }
  });
});
