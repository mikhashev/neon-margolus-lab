import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import {
  BASE_RULE,
  ROTATION_CW_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
} from '../src/core/rules.ts';

describe('Сохранение числа частиц и проверка базовых пресетов', () => {
  it('консервативные правила сохраняют число живых клеток на каждом шаге', () => {
    const conservativeRules = [
      BASE_RULE,
      ROTATION_CW_RULE,
      generateConservativeRule('mass-cons-1'),
    ];

    for (const rule of conservativeRules) {
      const engine = new MargolusEngine({ width: 32, height: 32, rule });
      applyPreset(engine, 'random', 'mass-seed', 0.37);
      const expectedMass = engine.getLiveCount();

      for (let i = 0; i < 150; i += 1) {
        engine.stepForward();
        expect(engine.getLiveCount()).toBe(expectedMass);
      }
      for (let i = 0; i < 150; i += 1) {
        engine.stepBackward();
        expect(engine.getLiveCount()).toBe(expectedMass);
      }
    }
  });

  it('произвольная обратимая перестановка может менять число частиц, сохраняя обратимость', () => {
    const nonConserving = [15, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0];
    const engine = new MargolusEngine({ width: 16, height: 16, rule: nonConserving });
    expect(engine.ruleValidation.isReversible).toBe(true);
    expect(engine.ruleValidation.isParticleConserving).toBe(false);

    // Пустое поле за 1 шаг полностью заполняется (код 0 -> 15)
    expect(engine.getLiveCount()).toBe(0);
    engine.stepForward();
    expect(engine.getLiveCount()).toBe(256);
    engine.stepBackward();
    expect(engine.getLiveCount()).toBe(0);

    // Случайное неконсервативное правило тоже обратимо при изменении массы
    const arb = generateArbitraryPermutationRule('arb-mass');
    const e2 = new MargolusEngine({ width: 16, height: 16, rule: arb });
    applyPreset(e2, 'cluster', 'c-seed', 0.35);
    const startLive = e2.getLiveCount();
    const startCells = e2.cloneCells();
    let changed = false;
    for (let i = 0; i < 20; i += 1) {
      e2.stepForward();
      if (e2.getLiveCount() !== startLive) {
        changed = true;
      }
    }
    expect(changed).toBe(true);
    for (let i = 0; i < 20; i += 1) {
      e2.stepBackward();
    }
    expect(Array.from(e2.cells)).toEqual(Array.from(startCells));
  });

  it('пресет "single" при базовом правиле стабильно движется по диагонали (+1, +1) за шаг', () => {
    const engine = new MargolusEngine({ width: 32, height: 32, rule: BASE_RULE });
    applyPreset(engine, 'single', 's', 0.2);
    expect(engine.getLiveCount()).toBe(1);
    expect(engine.getCell(16, 16)).toBe(1);

    for (let step = 1; step <= 10; step += 1) {
      engine.stepForward();
      expect(engine.getLiveCount()).toBe(1);
      expect(engine.getCell(16 + step, 16 + step)).toBe(1);
    }
  });

  it('пресет "colliding" сталкивается на 5-м шаге (код 9 → 6) и разлетается под 90° на СВ и ЮЗ', () => {
    const engine = new MargolusEngine({ width: 32, height: 32, rule: BASE_RULE });
    applyPreset(engine, 'colliding', 'c', 0.2);

    // Старт: (10, 10) и (21, 21)
    expect(engine.getCell(10, 10)).toBe(1);
    expect(engine.getCell(21, 21)).toBe(1);

    for (let s = 1; s <= 5; s += 1) {
      engine.stepForward();
    }
    // После 5 шагов (фаза 0..4): частицы в (15, 15) и (16, 16)? Проверим точные координаты:
    // Шаг 1 (фаза 0): (10,10)->(11,11), (21,21)->(20,20)
    // Шаг 2 (фаза 1): (11,11)->(12,12), (20,20)->(19,19)
    // Шаг 3 (фаза 0): (12,12)->(13,13), (19,19)->(18,18)
    // Шаг 4 (фаза 1): (13,13)->(14,14), (18,18)->(17,17)
    // Шаг 5 (фаза 0): блок (14,14)..(15,15) содержит (14,14)=1 и нет (15,15); блок (16,16)..(17,17) -> (15,15) и (16,16)!
    expect(engine.getCell(15, 15)).toBe(1);
    expect(engine.getCell(16, 16)).toBe(1);

    // Шаг 6 (фаза 1): (15,15) и (16,16) попадают в один блок (15,15)-(16,16) с кодом 9 -> 6!
    // Получаем (16,15)=1 (b) и (15,16)=1 (c) — разлёт на СВ и ЮЗ!
    engine.stepForward();
    expect(engine.getCell(16, 15)).toBe(1);
    expect(engine.getCell(15, 16)).toBe(1);
    expect(engine.getCell(15, 15)).toBe(0);
    expect(engine.getCell(16, 16)).toBe(0);
    expect(engine.getLiveCount()).toBe(2);
  });
});
