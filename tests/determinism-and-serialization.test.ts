import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import { BASE_RULE, generateConservativeRule } from '../src/core/rules.ts';
import { exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';

describe('Determinism, snapshot round-trip, and validation', () => {
  it('identical snapshot and identical command sequence yield bit-identical state', () => {
    const e1 = new MargolusEngine({ width: 32, height: 32, rule: generateConservativeRule('det-1') });
    applyPreset(e1, 'cluster', 'det-seed', 0.4);
    e1.setCell(3, 5, 1);

    const json = JSON.stringify(
      exportSnapshot(e1, { seed: 'det-seed', density: 0.4, preset: 'cluster', edited: true }),
    );
    const parsed = parseAndValidateImport(json);
    expect(parsed.kind).toBe('snapshot');

    const snap = parsed.snapshot!;
    const e2 = new MargolusEngine({
      width: snap.width,
      height: snap.height,
      rule: snap.rule,
      nextPhase: snap.nextPhase,
      stepCount: snap.stepCount,
    });
    e2.loadState(snap.cells, snap.nextPhase, snap.stepCount);

    const commands: Array<'F' | 'B'> = ['F', 'F', 'F', 'B', 'F', 'F', 'B', 'B', 'F', 'F'];
    for (const cmd of commands) {
      if (cmd === 'F') {
        e1.stepForward();
        e2.stepForward();
      } else {
        e1.stepBackward();
        e2.stepBackward();
      }
      expect(e1.nextPhase).toBe(e2.nextPhase);
      expect(e1.stepCount).toBe(e2.stepCount);
      expect(Array.from(e1.cells)).toEqual(Array.from(e2.cells));
    }
  });

  it('imports the base config format from the specification', () => {
    const specConfigJson = JSON.stringify({
      formatVersion: 1,
      width: 128,
      height: 128,
      states: 2,
      block: [2, 2],
      boundary: 'wrap',
      offsets: [
        [0, 0],
        [1, 1],
      ],
      rule: BASE_RULE,
    });

    const parsed = parseAndValidateImport(specConfigJson);
    expect(parsed.kind).toBe('config');
    expect(parsed.config.width).toBe(128);
    expect(parsed.config.rule).toEqual(BASE_RULE);
    expect(parsed.ruleValidation.isReversible).toBe(true);
    expect(parsed.ruleValidation.isParticleConserving).toBe(true);
  });

  it('rejects corrupted JSON, odd sizes, wrong cell lengths, and non-reversible rules in EN/RU/ZH', () => {
    expect(() => parseAndValidateImport('{broken json', 'en')).toThrow(/JSON syntax error/i);
    expect(() => parseAndValidateImport('{broken json', 'ru')).toThrow(/синтаксиса JSON/i);
    expect(() => parseAndValidateImport('{broken json', 'zh')).toThrow(/JSON 语法错误/);

    expect(() =>
      parseAndValidateImport(
        JSON.stringify({
          formatVersion: 2,
          width: 64,
          height: 64,
          states: 2,
          block: [2, 2],
          boundary: 'wrap',
          offsets: [
            [0, 0],
            [1, 1],
          ],
          rule: BASE_RULE,
        }),
        'en',
      ),
    ).toThrow(/formatVersion/i);

    expect(() =>
      parseAndValidateImport(
        JSON.stringify({
          formatVersion: 1,
          width: 63,
          height: 64,
          states: 2,
          block: [2, 2],
          boundary: 'wrap',
          offsets: [
            [0, 0],
            [1, 1],
          ],
          rule: BASE_RULE,
        }),
        'en',
      ),
    ).toThrow(/even integer/i);

    expect(() =>
      parseAndValidateImport(
        JSON.stringify({
          formatVersion: 1,
          width: 4,
          height: 4,
          states: 2,
          block: [2, 2],
          boundary: 'wrap',
          offsets: [
            [0, 0],
            [1, 1],
          ],
          rule: BASE_RULE,
          nextPhase: 0,
          stepCount: 0,
          cells: [0, 1, 0],
        }),
        'ru',
      ),
    ).toThrow(/Длина массива cells/i);

    expect(() =>
      parseAndValidateImport(
        JSON.stringify({
          formatVersion: 1,
          width: 4,
          height: 4,
          states: 2,
          block: [2, 2],
          boundary: 'wrap',
          offsets: [
            [0, 0],
            [1, 1],
          ],
          rule: BASE_RULE,
          nextPhase: 0,
          stepCount: 0,
          cells: new Array(16).fill(2),
        }),
        'en',
      ),
    ).toThrow(/Invalid cell value/i);

    expect(() =>
      parseAndValidateImport(
        JSON.stringify({
          formatVersion: 1,
          width: 4,
          height: 4,
          states: 2,
          block: [2, 2],
          boundary: 'wrap',
          offsets: [
            [0, 0],
            [1, 1],
          ],
          rule: [0, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        }),
        'en',
      ),
    ).toThrow(/permutation/i);
  });

  it('all bundled experiments in public/experiments load cleanly and pass reversibility self-test', () => {
    const expDir = path.resolve(process.cwd(), 'public/experiments');
    const files = fs.readdirSync(expDir).filter((f: string) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const raw = fs.readFileSync(path.join(expDir, file), 'utf-8');
      const parsed = parseAndValidateImport(raw);
      expect(parsed.kind).toBe('snapshot');
      const snap = parsed.snapshot!;
      const engine = new MargolusEngine({
        width: snap.width,
        height: snap.height,
        rule: snap.rule,
        nextPhase: snap.nextPhase,
        stepCount: snap.stepCount,
      });
      engine.loadState(snap.cells, snap.nextPhase, snap.stepCount);

      const testRes = runReversibilitySelfTest(engine, 200);
      expect(testRes.passed).toBe(true);
    }
  });
});
