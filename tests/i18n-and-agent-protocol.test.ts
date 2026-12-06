import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGENT_PROTOCOL_ID,
  AGENT_PROTOCOL_VERSION,
  AgentBridge,
  type AgentLabHost,
  type AgentStateSnapshot,
  parseUrlBootstrapConfig,
} from '../src/agent/AgentProtocol.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import { BASE_RULE, generateArbitraryPermutationRule, generateConservativeRule } from '../src/core/rules.ts';
import { exportConfig, exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import type { FieldSize, Locale, PresetId } from '../src/core/types.ts';
import { TRANSLATIONS } from '../src/i18n/translations.ts';

function createMockHost(): AgentLabHost {
  let engine = new MargolusEngine({ width: 64, height: 64, rule: BASE_RULE });
  let locale: Locale = 'en';
  let preset: PresetId = 'cluster';
  let seed = 'test-seed';
  let density = 0.35;
  let camera: 'flat' | '3d' = 'flat';
  let showBlockGrid = false;
  let trailsEnabled = true;
  let direction: 1 | -1 = 1;
  let speed = 24;
  let running = false;
  let baselineNumber = 0;

  applyPreset(engine, preset, seed, density);

  const state = (): AgentStateSnapshot => ({
    protocol: AGENT_PROTOCOL_ID,
    version: AGENT_PROTOCOL_VERSION,
    locale,
    width: engine.width,
    height: engine.height,
    stepCount: engine.stepCount,
    nextPhase: engine.nextPhase,
    liveCells: engine.getLiveCount(),
    density: engine.getDensity(),
    isRunning: running,
    direction,
    targetStepsPerSec: speed,
    fps: 60,
    stepsPerSec: running ? speed : 0,
    camera,
    showBlockGrid,
    trailsEnabled,
    preset,
    seed,
    isReversible: engine.ruleValidation.isReversible,
    isParticleConserving: engine.ruleValidation.isParticleConserving,
    isSelfInverse: engine.ruleValidation.isSelfInverse,
    rule: Array.from(engine.rule),
    baselineNumber,
  });

  return {
    getState: state,
    getCells: (format) => {
      if (format === 'array') return Array.from(engine.cells);
      if (format === 'binary') return Array.from(engine.cells).join('');
      const coords: Array<[number, number]> = [];
      for (let i = 0; i < engine.cells.length; i += 1) {
        if (engine.cells[i] === 1) coords.push([i % engine.width, Math.floor(i / engine.width)]);
      }
      return coords;
    },
    exportSnapshot: () => exportSnapshot(engine, { seed, density, preset, edited: false }),
    exportConfig: () => exportConfig(engine),
    importJson: (raw) => {
      const parsed = parseAndValidateImport(raw, locale);
      engine = new MargolusEngine({
        width: parsed.config.width,
        height: parsed.config.height,
        rule: parsed.config.rule,
        nextPhase: parsed.snapshot?.nextPhase ?? 0,
        stepCount: parsed.snapshot?.stepCount ?? 0,
      });
      if (parsed.snapshot) {
        engine.loadState(parsed.snapshot.cells, parsed.snapshot.nextPhase, parsed.snapshot.stepCount);
      }
      baselineNumber += 1;
    },
    loadExperiment: async () => {},
    play: () => {
      running = true;
    },
    pause: () => {
      running = false;
    },
    step: (count, dir) => {
      for (let i = 0; i < count; i += 1) {
        if (dir === 1) engine.stepForward();
        else engine.stepBackward();
      }
    },
    setDirection: (d) => {
      direction = d;
    },
    setSpeed: (s) => {
      speed = s;
    },
    reset: () => {
      applyPreset(engine, preset, seed, density);
      baselineNumber += 1;
    },
    setField: (opts) => {
      const size = (opts.size ?? engine.width) as FieldSize;
      preset = opts.preset ?? preset;
      seed = opts.seed ?? seed;
      density = opts.density ?? density;
      engine = new MargolusEngine({ width: size, height: size, rule: Array.from(engine.rule) });
      applyPreset(engine, preset, seed, density);
      baselineNumber += 1;
    },
    setCells: (cells) => {
      for (const c of cells) {
        engine.setCell(c.x, c.y, c.value);
      }
      baselineNumber += 1;
    },
    clear: () => {
      engine.clear();
      baselineNumber += 1;
    },
    setRule: (rule) => {
      engine.setRule(rule);
      baselineNumber += 1;
    },
    swapRuleOutput: (input, output) => {
      const next = Array.from(engine.rule);
      const partner = next.indexOf(output);
      if (partner !== -1) next[partner] = next[input];
      next[input] = output;
      engine.setRule(next);
      baselineNumber += 1;
    },
    generateRule: (mode, ruleSeed = 'test') => {
      const r =
        mode === 'conservative'
          ? generateConservativeRule(ruleSeed)
          : generateArbitraryPermutationRule(ruleSeed);
      engine.setRule(r);
      baselineNumber += 1;
      return r;
    },
    inspectBlock: (x, y, phase) => engine.inspectBlockAtCell(x, y, phase ?? engine.nextPhase),
    testReversibility: (steps) => runReversibilitySelfTest(engine, steps, locale),
    setView: (opts) => {
      if (opts.camera) camera = opts.camera;
      if (opts.showBlockGrid !== undefined) showBlockGrid = opts.showBlockGrid;
      if (opts.trailsEnabled !== undefined) trailsEnabled = opts.trailsEnabled;
    },
    setLanguage: (loc) => {
      locale = loc;
    },
  };
}

describe('i18n dictionaries, credits, and Agent Control Protocol', () => {
  it('en, ru, and zh dictionaries have exact 100% key parity and include required credits', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    const ruKeys = Object.keys(TRANSLATIONS.ru).sort();
    const zhKeys = Object.keys(TRANSLATIONS.zh).sort();

    expect(ruKeys).toEqual(enKeys);
    expect(zhKeys).toEqual(enKeys);

    for (const loc of ['en', 'ru', 'zh'] as const) {
      const dict = TRANSLATIONS[loc];
      expect(dict['about.creditsIdea']).toContain('Mike Shevchenko');
      expect(dict['about.creditsIdea']).toContain('mikhashev');
      expect(dict['about.creditsAgent']).toContain('@meatfucker_bot');
      expect(dict['about.creditsAgent']).toContain('@fuckup_chat');
      expect(dict['about.creditsAgent']).toContain('@superalesha');
    }
  });

  it('public/agent-protocol.json is valid JSON matching protocol id and version', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'public/agent-protocol.json'), 'utf-8');
    const manifest = JSON.parse(raw) as { protocol: string; version: string; operations: unknown[] };
    expect(manifest.protocol).toBe(AGENT_PROTOCOL_ID);
    expect(manifest.version).toBe(AGENT_PROTOCOL_VERSION);
    expect(manifest.operations.length).toBeGreaterThan(15);
  });

  it('parses URL bootstrap query parameters deterministically', () => {
    const cfg = parseUrlBootstrapConfig(
      '?lang=zh&size=64&preset=colliding&steps=6&camera=3d&grid=1&trails=0&rule=rotation&speed=60',
    );
    expect(cfg.locale).toBe('zh');
    expect(cfg.size).toBe(64);
    expect(cfg.preset).toBe('colliding');
    expect(cfg.steps).toBe(6);
    expect(cfg.camera).toBe('3d');
    expect(cfg.showBlockGrid).toBe(true);
    expect(cfg.trailsEnabled).toBe(false);
    expect(cfg.speed).toBe(60);
    expect(cfg.rule?.length).toBe(16);
  });

  it('AgentBridge executes single commands, batches, reversibility self-tests, and rejects invalid ops', async () => {
    const bridge = new AgentBridge(createMockHost());

    const batchRes = await bridge.batch([
      { op: 'setLanguage', locale: 'ru' },
      { op: 'setField', size: 64, preset: 'colliding' },
      { op: 'step', count: 6 },
      { op: 'inspectBlock', x: 32, y: 31 },
      { op: 'testReversibility', steps: 200 },
      { op: 'setView', camera: '3d', showBlockGrid: true },
    ]);

    expect(batchRes.ok).toBe(true);
    expect(batchRes.state.locale).toBe('ru');
    expect(batchRes.state.width).toBe(64);
    expect(batchRes.state.stepCount).toBe(6);
    expect(batchRes.state.liveCells).toBe(2);
    expect(batchRes.state.camera).toBe('3d');
    expect(batchRes.state.showBlockGrid).toBe(true);

    const revData = batchRes.results[4].data as { passed: boolean; steps: number };
    expect(revData.passed).toBe(true);
    expect(revData.steps).toBe(200);

    const badRes = await bridge.execute({ op: 'doesNotExist' });
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toMatch(/Unknown operation/i);
  });
});
