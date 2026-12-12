import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderNotes } from '../src/core/sound/render.ts';
import {
  AGENT_PROTOCOL_ID,
  AGENT_PROTOCOL_SCHEMA,
  AGENT_PROTOCOL_VERSION,
  AgentBridge,
  AgentProtocolError,
  type AgentLabHost,
  type AgentStateSnapshot,
  normalizeRelayUrl,
  parseUrlBootstrapConfig,
} from '../src/agent/AgentProtocol.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
  measureTrajectory,
} from '../src/core/observables.ts';
import {
  measureLoschmidtEcho,
  measureDensityPerturbation,
  measureModeDiffusion,
  measurePhysicsSnapshot,
  trackConnectedComponents,
} from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import { runReversibilitySelfTest } from '../src/core/reversibilityTest.ts';
import {
  BASE_RULE,
  CRITTERS_RULE,
  HPP_GAS_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  validateRule,
} from '../src/core/rules.ts';
import { exportConfig, exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import { buildSubmissionFromEngine } from '../src/core/submission.ts';
import type { FieldSize, Locale, PresetId } from '../src/core/types.ts';
import { TRANSLATIONS } from '../src/i18n/translations.ts';

function createMockHost(relayUrl?: string): AgentLabHost {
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
    hasLatticeView: true,
    preset,
    seed,
    isReversible: engine.ruleValidation.isReversible,
    isParticleConserving: engine.ruleValidation.isParticleConserving,
    isSelfInverse: engine.ruleValidation.isSelfInverse,
    rule: Array.from(engine.rule),
    baselineNumber,
    urlWarnings: [],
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
    importJson: (raw, allowNonReversible) => {
      const parsed = parseAndValidateImport(raw, 'en', { allowNonReversible });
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
    loadExperiment: async (expPath) => {
      throw new AgentProtocolError('E_FETCH_FAILED', `Failed to fetch "${expPath}": HTTP 404`);
    },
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
    setRule: (rule, allowNonReversible) => {
      const val = validateRule(rule);
      if (!val.validStructure) {
        throw new Error(val.errors[0] ?? 'Invalid rule.');
      }
      if (!val.isReversible && !allowNonReversible) {
        throw new Error(val.errors.join(' '));
      }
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
    testReversibility: (steps) => runReversibilitySelfTest(engine, steps, 'en'),
    analyzeRule: (rule) => analyzeRule(rule ?? Array.from(engine.rule)),
    measureObservables: () => measureFieldObservables(engine),
    measureTrajectory: (steps, sampleEvery, restore) =>
      measureTrajectory(engine, steps, sampleEvery, restore),
    measurePhysics: (connectivity, radialBins) =>
      measurePhysicsSnapshot(engine, { connectivity, radialBins }),
    measureDiffusion: (opts) => measureModeDiffusion(engine, opts),
    measureDensityPerturbation: (opts) => measureDensityPerturbation(engine, opts),
    measureLoschmidtEcho: (opts) => {
      if (!engine.inverseRule) {
        throw new AgentProtocolError(
          'E_NOT_REVERSIBLE',
          'Loschmidt echo requires a reversible (bijective) rule.',
        );
      }
      if (
        (opts.x !== undefined && (opts.x < 0 || opts.x >= engine.width)) ||
        (opts.y !== undefined && (opts.y < 0 || opts.y >= engine.height))
      ) {
        throw new AgentProtocolError('E_OUT_OF_BOUNDS', 'Loschmidt flip coordinate out of bounds.');
      }
      return measureLoschmidtEcho(engine, opts);
    },
    trackComponents: (opts) => trackConnectedComponents(engine, opts),
    renderNotes: (input) => renderNotes(input),
    setView: (opts) => {
      if (opts.camera) camera = opts.camera;
      if (opts.showBlockGrid !== undefined) showBlockGrid = opts.showBlockGrid;
      if (opts.trailsEnabled !== undefined) trailsEnabled = opts.trailsEnabled;
    },
    setLanguage: (loc) => {
      locale = loc;
    },
    buildSubmission: (input) =>
      buildSubmissionFromEngine(engine, { seed, density, preset, edited: false }, {
        ...input,
        labVersion: AGENT_PROTOCOL_VERSION,
      }),
    submitExperiment: async (input, overrideRelayUrl) => {
      const target = overrideRelayUrl ?? relayUrl;
      if (!target) {
        throw new AgentProtocolError('E_RELAY_NOT_CONFIGURED', 'No relay configured.');
      }
      const bundle = buildSubmissionFromEngine(
        engine,
        { seed, density, preset, edited: false },
        { ...input, labVersion: AGENT_PROTOCOL_VERSION },
      );
      return {
        ok: true,
        relay: target,
        issueNumber: 99,
        issueUrl: 'https://github.com/mikhashev/neon-margolus-lab/issues/99',
        stateHash: bundle.submission.claimed.stateHash,
        submission: bundle.submission,
      };
    },
    listCommunityExperiments: async () => {
      const raw = fs.readFileSync(
        path.resolve(process.cwd(), 'public/experiments/community/index.json'),
        'utf-8',
      );
      return JSON.parse(raw);
    },
  };
}

describe('i18n dictionaries, license, credits, and Agent Control Protocol version parity', () => {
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

  it('src/core/ contains no Cyrillic or CJK outside localized UI formatters', () => {
    const coreDir = path.resolve(process.cwd(), 'src/core');
    const files = fs.readdirSync(coreDir).filter((f) => f.endsWith('.ts'));
    const allowedLocalized = new Set(['reversibilityTest.ts', 'serialization.ts']);

    for (const file of files) {
      if (allowedLocalized.has(file)) continue;
      const content = fs.readFileSync(path.join(coreDir, file), 'utf-8');
      expect(content).not.toMatch(/[\u0400-\u04FF\u4E00-\u9FFF]/);
    }
  });

  it('LICENSE, package.json, public/agent-protocol.json, and public/llms.txt match the current protocol version', () => {
    const license = fs.readFileSync(path.resolve(process.cwd(), 'LICENSE'), 'utf-8');
    expect(license).toContain('MIT License');
    expect(license).toContain('Mike Shevchenko');

    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8'),
    ) as { version: string; license: string };
    expect(pkg.version).toBe(AGENT_PROTOCOL_VERSION);
    expect(pkg.license).toBe('MIT');

    const raw = fs.readFileSync(path.resolve(process.cwd(), 'public/agent-protocol.json'), 'utf-8');
    const manifest = JSON.parse(raw) as {
      protocol: string;
      version: string;
      errorCodes: string[];
      operations: Array<{ op: string; scope: string; usesCurrentField: boolean; amplitude?: string }>;
      responseSchemas: { postMessageResponse: Record<string, unknown> };
    };
    expect(manifest.protocol).toBe(AGENT_PROTOCOL_ID);
    expect(manifest.version).toBe(AGENT_PROTOCOL_VERSION);
    expect(manifest.operations.length).toBe(36);
    expect(manifest.responseSchemas.postMessageResponse.payload).toBeUndefined();
    for (const code of [
      'E_INVALID_BATCH',
      'E_NON_REPLAYABLE_OP',
      'E_HYPOTHESIS_VERDICT_FORBIDDEN',
      'E_UNKNOWN_CONDITION_METRIC',
      'E_INVALID_CONDITION_SCHEMA',
      'E_ENSEMBLE_NOT_ALLOWED_ON_RELAY',
      'E_STATE_CHANGED',
      'E_ORIGIN_NOT_ALLOWED',
    ]) {
      expect(manifest.errorCodes).toContain(code);
    }

    // Every manifest operation explicitly defines scope & usesCurrentField matching AGENT_PROTOCOL_SCHEMA
    for (const opObj of manifest.operations) {
      const schemaScope = AGENT_PROTOCOL_SCHEMA.operationScopes[opObj.op];
      expect(schemaScope, `Missing schema scope for ${opObj.op}`).toBeDefined();
      expect(opObj.scope).toBe(schemaScope.scope);
      expect(opObj.usesCurrentField).toBe(schemaScope.usesCurrentField);
    }
    const diffOp = manifest.operations.find((o) => o.op === 'measureDiffusion');
    expect(diffOp?.scope).toBe('rule-ensemble-probe');
    expect(diffOp?.usesCurrentField).toBe(false);
    expect(diffOp?.amplitude).toContain('0.45');

    const llms = fs.readFileSync(path.resolve(process.cwd(), 'public/llms.txt'), 'utf-8');
    expect(llms).toContain(`Version: \`${AGENT_PROTOCOL_VERSION}\``);
    expect(llms).toContain('benchmarks/tasks.json');
    expect(llms).toContain('formal-spec.json');
    expect(llms).toContain('runPassport');
    expect(llms).toContain('benchmarkRun');
    expect(llms).toContain('formalProof');
    expect(llms).toContain('formalProof?');
    expect(llms).toContain('0.01..0.45');
    expect(llms).toContain('E_HYPOTHESIS_VERDICT_FORBIDDEN');
    expect(llms).toContain('E_UNKNOWN_CONDITION_METRIC');
    expect(llms).toContain('E_INVALID_CONDITION_SCHEMA');

    const readme = fs.readFileSync(path.resolve(process.cwd(), 'README.md'), 'utf-8');
    expect(readme).toContain(`v${AGENT_PROTOCOL_VERSION}`);
    // every place the README names the protocol's version names the current one (Mike, team chat 221:
    // two lines still said v2.5.0 at 2.8.0)
    const named = [...readme.matchAll(/Protocol[^\n]{0,40}?`v(\d+\.\d+\.\d+)`/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThanOrEqual(3);
    expect(named.filter((v) => v !== AGENT_PROTOCOL_VERSION)).toEqual([]);
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    expect(html).toContain(`>v${AGENT_PROTOCOL_VERSION}<`);
    const tasks = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/benchmarks/tasks.json'), 'utf-8'),
    ) as { version: string; tasks: unknown[] };
    expect(tasks.version).toBe(AGENT_PROTOCOL_VERSION);
    expect(tasks.tasks.length).toBeGreaterThanOrEqual(5);

    const formalSpec = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/formal-spec.json'), 'utf-8'),
    ) as { version: string; sorryCount: number; theorems: unknown[] };
    expect(formalSpec.version).toBe(AGENT_PROTOCOL_VERSION);
    expect(formalSpec.sorryCount).toBe(0);
    expect(formalSpec.theorems.length).toBeGreaterThanOrEqual(20);
    expect(llms).toContain('Model Scope');
    expect(llms).toContain('toy research model');
    expect(llms).toContain('E_RULE_NOT_REVERSIBLE');
    expect(llms).toContain('E_NOT_REVERSIBLE');
    expect(llms).toContain('perimeterPerLiveCell');
    expect(llms).toContain('baselineNumber');
    expect(llms).toContain('data.passed');
    expect(llms).toContain('describe()');
    expect(llms).toContain('stopOnError');
    expect(llms).toContain('E_ARGS_CONFLICT');
    expect(llms).toContain('meanAbsPopcountDelta');
    expect(llms).toContain('neighborPairCovariance');
    for (const opName of Object.keys(AGENT_PROTOCOL_SCHEMA.operations)) {
      expect(llms).toContain(opName);
    }

    expect(fs.existsSync(path.resolve(process.cwd(), 'CHANGELOG.md'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'docs/hero-art.jpg'))).toBe(true);
  });

  it('parses URL bootstrap parameters and records warnings for unknown, invalid, or overridden params', () => {
    const { config: cfg, warnings } = parseUrlBootstrapConfig(
      '?lang=zh&size=64&preset=colliding&steps=6&camera=3d&grid=true&trails=false&rule=rotation&speed=60&relay=https://relay.example.com/',
    );
    expect(warnings).toEqual([]);
    expect(cfg.locale).toBe('zh');
    expect(cfg.size).toBe(64);
    expect(cfg.preset).toBe('colliding');
    expect(cfg.steps).toBe(6);
    expect(cfg.camera).toBe('3d');
    expect(cfg.showBlockGrid).toBe(true);
    expect(cfg.trailsEnabled).toBe(false);
    expect(cfg.speed).toBe(60);
    expect(cfg.rule?.length).toBe(16);
    expect(cfg.relayUrl).toBe('https://relay.example.com');
    expect(normalizeRelayUrl('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(normalizeRelayUrl('http://evil.example.com/')).toBeNull();

    const bad = parseUrlBootstrapConfig(
      '?foo=1&lang=xx&size=77&preset=nope&density=abc&steps=nope&camera=vr&relay=http://evil.example.com&experiment=experiments/collision-base.json',
    );
    expect(bad.warnings.some((w) => w.includes('unknown URL param "foo"'))).toBe(true);
    expect(bad.warnings.some((w) => w.includes('invalid URL param relay='))).toBe(true);
    expect(bad.warnings.length).toBeGreaterThanOrEqual(8);
  });

  it('rejects invalid inputs, args conflicts, empty seeds, and enforces distinct error codes', async () => {
    const host = createMockHost();
    const bridge = new AgentBridge(host);
    await bridge.execute({ op: 'setLanguage', locale: 'ru' });
    const baselineState = host.getState();

    const invalidCases: Array<{ cmd: unknown; code: string }> = [
      { cmd: { op: 'setField', preset: 'nope' }, code: 'E_INVALID_PRESET' },
      { cmd: { op: 'setField', size: 64, preset: 'random', density: 'abc' }, code: 'E_INVALID_DENSITY' },
      { cmd: { op: 'setField', size: 64, preset: 'random', density: 5 }, code: 'E_INVALID_DENSITY' },
      { cmd: { op: 'setField', seed: '' }, code: 'E_INVALID_SEED' },
      { cmd: { op: 'generateRule', seed: '   ' }, code: 'E_INVALID_SEED' },
      { cmd: { op: 'setView', camera: 'vr' }, code: 'E_INVALID_CAMERA' },
      { cmd: { op: 'setView', showBlockGrid: 'yes' }, code: 'E_INVALID_TYPE' },
      { cmd: { op: 'getCells', format: 'xml' }, code: 'E_INVALID_FORMAT' },
      { cmd: { op: 'generateRule', mode: 'weird' }, code: 'E_INVALID_MODE' },
      { cmd: { op: 'inspectBlock', x: 3, y: 3, phase: 7 }, code: 'E_INVALID_PHASE' },
      { cmd: { op: 'setSpeed', stepsPerSec: 999 }, code: 'E_INVALID_SPEED' },
      { cmd: { op: 'setRule', rule: [0, 0, 0] }, code: 'E_RULE_INVALID' },
      { cmd: { op: 'setRule', rule: new Array(16).fill(0) }, code: 'E_RULE_NOT_REVERSIBLE' },
      { cmd: { op: 'step', count: 2, args: { count: 5 } }, code: 'E_ARGS_CONFLICT' },
      { cmd: { op: 'importJson', json: '{bad' }, code: 'E_JSON_SYNTAX' },
      { cmd: { op: 'importJson', json: { formatVersion: 2 } }, code: 'E_UNSUPPORTED_FORMAT_VERSION' },
      { cmd: { op: 'importJson', json: { formatVersion: 1, width: 4, height: 4, states: 3 } }, code: 'E_INVALID_SNAPSHOT' },
      { cmd: { op: 'loadExperiment', path: 'experiments/missing.json' }, code: 'E_FETCH_FAILED' },
    ];

    for (const { cmd, code } of invalidCases) {
      const res = await bridge.execute(cmd);
      expect(res.ok).toBe(false);
      expect(res.code).toBe(code);
      expect(res.error).not.toMatch(/[\u0400-\u04FF\u4E00-\u9FFF]/);
      expect(res.state.liveCells).toBe(baselineState.liveCells);
      expect(res.state.preset).toBe(baselineState.preset);
      expect(res.state.camera).toBe(baselineState.camera);
      expect(res.state.stepCount).toBe(baselineState.stepCount);
    }

    // args wrapper executes accurately when non-conflicting
    const s0 = host.getState().stepCount;
    const wrapped = await bridge.execute({ op: 'step', args: { count: 3 } });
    expect(wrapped.ok).toBe(true);
    expect(wrapped.state.stepCount - s0).toBe(3);

    // Non-reversible snapshot roundtrip works when allowNonReversible: true
    const nonRevRule = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14];
    expect((await bridge.execute({ op: 'setRule', rule: nonRevRule, allowNonReversible: true })).ok).toBe(true);
    const snap = (await bridge.execute({ op: 'exportSnapshot' })).data;

    // Restore reversible rule first
    await bridge.execute({ op: 'setRule', rule: [...BASE_RULE] });
    expect(host.getState().isReversible).toBe(true);

    // Without allowNonReversible -> E_RULE_NOT_REVERSIBLE
    const rejectedImport = await bridge.execute({ op: 'importJson', json: snap });
    expect(rejectedImport.ok).toBe(false);
    expect(rejectedImport.code).toBe('E_RULE_NOT_REVERSIBLE');

    // With allowNonReversible: true -> ok: true
    const acceptedImport = await bridge.execute({
      op: 'importJson',
      json: snap,
      allowNonReversible: true,
    });
    expect(acceptedImport.ok).toBe(true);
    expect(acceptedImport.state.isReversible).toBe(false);
    expect(acceptedImport.state.rule).toEqual(nonRevRule);
  });

  it('renders notes to the pinned PCM hash and refuses bad sound input with codes (renderNotes, ADR-005)', async () => {
    const bridge = new AgentBridge(createMockHost());
    const notes = [
      { pitch: 64, velocity: 90, start: 0.5, end: 1 },
      { pitch: 60, velocity: 100, start: 0, end: 0.5 },
      { pitch: 67, velocity: 80, start: 1, end: 1.6 },
    ];
    const res = await bridge.execute({ op: 'renderNotes', excitation: 'noise', seed: 7, notes, includePcm: true });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    const data = res.data as {
      pcmSha256: string; sampleCount: number; sampleRate: number; clippedCount: number;
      periodicShare: number | null; soundVersion: string; pcmBase64: string;
    };
    expect(data.pcmSha256).toBe('9fa2c47487e4281d59b4b7dbfeeb553629a14032610f64b81260e8094d094cfc');
    expect(data.sampleRate).toBe(46875);
    expect(data.sampleCount).toBe(309375);
    expect(data.soundVersion).toBe('1');
    expect(data.periodicShare).toBeNull();
    expect(Buffer.from(data.pcmBase64, 'base64').length).toBe(2 * data.sampleCount);
    expect(createHash('sha256').update(Buffer.from(data.pcmBase64, 'base64')).digest('hex')).toBe(data.pcmSha256);
    const plain = await bridge.execute({ op: 'renderNotes', excitation: 'noise', seed: 7, notes });
    expect((plain.data as Record<string, unknown>).pcmBase64).toBeUndefined();

    const code = async (cmd: Record<string, unknown>) => (await bridge.execute({ op: 'renderNotes', ...cmd } as never)).code;
    expect(await code({ excitation: 'noise', seed: 0, notes })).toBe('E_SOUND_SEED');
    expect(await code({ excitation: 'pink', seed: 7, notes })).toBe('E_SOUND_EXCITATION');
    expect(await code({ instrument: 'piano', excitation: 'noise', seed: 7, notes })).toBe('E_SOUND_INSTRUMENT');
    expect(await code({ excitation: 'noise', seed: 7 })).toBe('E_SOUND_NOTES');
    expect(await code({ excitation: 'noise', seed: 7, notes: [{ pitch: 60, velocity: 90, start: 0, end: 241 }] })).toBe('E_SOUND_NOTE');
    expect(await code({ excitation: 'noise', seed: 7, notes: [{ pitch: 60, velocity: 90, start: 10, end: 11 }], includePcm: true })).toBe(
      'E_SOUND_PCM_TOO_LONG',
    );
    expect(await code({ excitation: 'noise', seed: 7, notes, includePcm: 'yes' })).toBe('E_INVALID_TYPE');
    expect(AGENT_PROTOCOL_SCHEMA.operationScopes.renderNotes).toEqual({ scope: 'sound', usesCurrentField: false });
  }, 30_000);

  it('executes scientific batch operations cleanly', async () => {
    const bridge = new AgentBridge(createMockHost());
    const batchRes = await bridge.batch([
      { op: 'setField', size: 64, preset: 'colliding' },
      { op: 'step', count: 6 },
      { op: 'analyzeRule' },
      { op: 'measureObservables' },
      { op: 'measureTrajectory', steps: 10, sampleEvery: 5, restore: true },
      { op: 'testReversibility', steps: 200 },
    ]);

    expect(batchRes.ok).toBe(true);
    expect(batchRes.state?.stepCount).toBe(6);
    expect(batchRes.state?.liveCells).toBe(2);
    expect((batchRes.results[2].data as { order: number }).order).toBe(2);
    expect((batchRes.results[3].data as { liveCells: number }).liveCells).toBe(2);
    expect((batchRes.results[4].data as { restored: boolean }).restored).toBe(true);
    expect((batchRes.results[5].data as { passed: boolean }).passed).toBe(true);

    const lastOnly = await bridge.batch(
      [{ op: 'step', count: 1 }, { op: 'step', count: 1 }],
      { includeState: 'last' },
    );
    expect(lastOnly.ok).toBe(true);
    expect(lastOnly.results[0].state).toBeUndefined();
    expect(lastOnly.results[1].state).toBeUndefined();
    expect(lastOnly.state?.stepCount).toBe(8);

    const noState = await bridge.batch([{ op: 'step', count: 1 }], { includeState: 'none' });
    expect(noState.ok).toBe(true);
    expect(noState.results[0].state).toBeUndefined();
    expect(noState.state).toBeUndefined();

    const comm = await bridge.execute({ op: 'listCommunityExperiments' });
    expect(comm.ok).toBe(true);
    expect((comm.data as { count: number }).count).toBeGreaterThanOrEqual(1);

    const subRes = await bridge.execute({
      op: 'buildSubmission',
      title: 'Protocol Smoke Experiment',
      author: 'test-agent',
      hypothesis: 'Agent can package verified submission directly.',
    });
    expect(subRes.ok).toBe(true);
    const subData = subRes.data as {
      submission: { authorType: string; claimed: { stateHash: string } };
      githubIssueUrl: string;
      githubPrFileUrl: string;
    };
    expect(subData.submission.authorType).toBe('agent');
    expect(subData.submission.claimed.stateHash).toMatch(/^fnv1a64:/);
    expect(subData.githubIssueUrl).toContain('template=experiment_submission.yml');
    expect(subData.githubPrFileUrl).toContain('public%2Fexperiments%2Fcommunity%2F');

    // ADR-005 D5: buildSubmission renders a sound and attaches it with its hash; the relay path refuses it
    const soundNotes = [{ pitch: 60, velocity: 100, start: 0, end: 0.5 }];
    const withSound = await bridge.execute({
      op: 'buildSubmission',
      hypothesis: 'The same notes and seed give the same PCM hash in CI.',
      sound: { excitation: 'noise', seed: 7, notes: soundNotes },
    });
    expect(withSound.ok).toBe(true);
    const sound = (withSound.data as { submission: { claimed: { sound: Record<string, unknown> } } }).submission.claimed.sound;
    expect(sound).toMatchObject({ instrument: 'clavichord', excitation: 'noise', seed: 7, soundVersion: '1' });
    expect(sound.pcmSha256).toMatch(/^[0-9a-f]{64}$/);
    const tooMany = await bridge.execute({
      op: 'buildSubmission',
      hypothesis: 'The same notes and seed give the same PCM hash in CI.',
      sound: { excitation: 'noise', seed: 7, notes: Array(65).fill(soundNotes[0]) },
    });
    expect(tooMany.code).toBe('E_SOUND_NOTES');
    const viaRelay = await bridge.execute({
      op: 'submitExperiment',
      hypothesis: 'The same notes and seed give the same PCM hash in CI.',
      sound: { excitation: 'noise', seed: 7, notes: soundNotes },
    } as never);
    expect(viaRelay.code).toBe('E_SOUND_NOT_ALLOWED_ON_RELAY');

    // physicsOptions.modeDiffusion is the former name of modeRelaxationDiffusion: still accepted,
    // written under the new name; both at once conflict (Mike #290, option A)
    const diffusion = { modeIndex: 1, steps: 10, sampleEvery: 5, trials: 1 };
    const oldName = await bridge.execute({
      op: 'buildSubmission',
      title: 'Former Diffusion Option Name',
      hypothesis: 'The former physicsOptions name still packages the probe.',
      physicsOptions: { modeDiffusion: diffusion },
    });
    expect(oldName.ok).toBe(true);
    const oldPhysics = (oldName.data as { submission: { claimed: { physics: Record<string, unknown> } } }).submission
      .claimed.physics;
    expect(oldPhysics.modeRelaxationDiffusion).toBeDefined();
    expect(oldPhysics.modeDiffusion).toBeUndefined();
    const bothNames = await bridge.execute({
      op: 'buildSubmission',
      title: 'Both Diffusion Option Names',
      hypothesis: 'Both names of the diffusion option at once are refused.',
      physicsOptions: { modeDiffusion: diffusion, modeRelaxationDiffusion: diffusion },
    });
    expect(bothNames.ok).toBe(false);
    expect(bothNames.code).toBe('E_ARGS_CONFLICT');

    const badTitle = await bridge.execute({
      op: 'buildSubmission',
      title: 'ab',
      hypothesis: 'Valid length hypothesis used while testing title validation.',
    });
    expect(badTitle.ok).toBe(false);
    expect(badTitle.code).toBe('E_INVALID_TITLE');

    const missingHypBuild = await bridge.execute({
      op: 'buildSubmission',
      title: 'Build Without Hypothesis',
    });
    expect(missingHypBuild.ok).toBe(false);
    expect(missingHypBuild.code).toBe('E_INVALID_HYPOTHESIS');

    const badRelayUrl = await bridge.execute({
      op: 'submitExperiment',
      title: 'Relay Test Run',
      hypothesis: 'Valid hypothesis while testing invalid http:// relay scheme rejection.',
      relayUrl: 'http://insecure.example.com',
    });
    expect(badRelayUrl.ok).toBe(false);
    expect(badRelayUrl.code).toBe('E_INVALID_URL');

    const missingHypRelay = await bridge.execute({
      op: 'submitExperiment',
      title: 'Relay Missing Hypothesis',
      relayUrl: 'https://relay.example.com/',
    });
    expect(missingHypRelay.ok).toBe(false);
    expect(missingHypRelay.code).toBe('E_INVALID_HYPOTHESIS');

    const unconfiguredRelay = await bridge.execute({
      op: 'submitExperiment',
      title: 'Relay Test Run',
      hypothesis: 'Verifies relay error when endpoint URL is unconfigured.',
    });
    expect(unconfiguredRelay.ok).toBe(false);
    expect(unconfiguredRelay.code).toBe('E_RELAY_NOT_CONFIGURED');

    const okRelay = await bridge.execute({
      op: 'submitExperiment',
      title: 'Relay Test Run',
      hypothesis: 'Verifies valid hypothesis submission includes claimed.physics.',
      relayUrl: 'https://relay.example.com/',
    });
    expect(okRelay.ok).toBe(true);
    expect((okRelay.data as { issueNumber: number; relay: string }).issueNumber).toBe(99);
    expect((okRelay.data as { relay: string }).relay).toBe('https://relay.example.com');
    expect(
      (okRelay.data as { submission: { claimed: { physics?: { componentCount4: number } } } })
        .submission.claimed.physics?.componentCount4,
    ).toBeGreaterThanOrEqual(1);

    const trackRes = await bridge.execute({ op: 'trackComponents', deltaSteps: 2, connectivity: 4 });
    expect(trackRes.ok).toBe(true);
    expect((trackRes.data as { deltaSteps: number }).deltaSteps).toBe(2);

    // Phase 2 physics protocol operations & validation errors
    const physRes = await bridge.execute({ op: 'measurePhysics', connectivity: 8, radialBins: 8 });
    expect(physRes.ok).toBe(true);
    expect((physRes.data as { components: { connectivity: number } }).components.connectivity).toBe(8);

    const badConn = await bridge.execute({ op: 'measurePhysics', connectivity: 6 as 4 });
    expect(badConn.ok).toBe(false);
    expect(badConn.code).toBe('E_INVALID_TYPE');

    const diffRes = await bridge.execute({
      op: 'measureDiffusion',
      steps: 40,
      sampleEvery: 10,
      trials: 2,
      modeIndex: 1,
    });
    expect(diffRes.ok).toBe(true);
    expect((diffRes.data as { diffusionCoefficientD: number }).diffusionCoefficientD).toBeGreaterThan(0);

    const badMode = await bridge.execute({ op: 'measureDiffusion', modeIndex: 3 as 1 });
    expect(badMode.ok).toBe(false);
    expect(badMode.code).toBe('E_INVALID_MODE');

    const waveRes = await bridge.execute({ op: 'measureDensityPerturbation', modeIndices: [1, 1], steps: 20, trials: 1 });
    expect(waveRes.ok).toBe(true);
    expect((waveRes.data as { modeIndices: number[] }).modeIndices).toEqual([1, 1]);
    expect((waveRes.data as { waveVector: number[] }).waveVector[0]).toBeLessThan(1);
    const badIndices = await bridge.execute({ op: 'measureDensityPerturbation', modeIndices: [0, 0] });
    expect(badIndices.ok).toBe(false);
    expect(badIndices.code).toBe('E_INVALID_MODE');

    const echoRes = await bridge.execute({
      op: 'measureLoschmidtEcho',
      steps: 20,
      sampleEvery: 5,
      x: 4,
      y: 4,
    });
    expect(echoRes.ok).toBe(true);
    expect((echoRes.data as { initialPerturbationBits: number }).initialPerturbationBits).toBe(1);

    const badCoord = await bridge.execute({ op: 'measureLoschmidtEcho', x: 9999, y: 0 });
    expect(badCoord.ok).toBe(false);
    expect(badCoord.code).toBe('E_OUT_OF_BOUNDS');

    // Phase 3 canonical rule catalog, name resolution, and URL aliases
    const rulesRes = await bridge.execute({ op: 'listRules' });
    expect(rulesRes.ok).toBe(true);
    const rulesData = rulesRes.data as { count: number; rules: Array<{ id: string }> };
    expect(rulesData.count).toBe(5);
    expect(rulesData.rules.map((r) => r.id)).toEqual([
      'bbm',
      'rotation_cw',
      'critters',
      'hpp_gas',
      'single_rotation',
    ]);

    const setCritters = await bridge.execute({ op: 'setRule', name: 'critters' });
    expect(setCritters.ok).toBe(true);
    expect(setCritters.state.rule).toEqual([...CRITTERS_RULE]);
    expect(setCritters.state.isParticleConserving).toBe(false);

    const setHpp = await bridge.execute({ op: 'setRule', name: 'hpp_gas' });
    expect(setHpp.ok).toBe(true);
    expect(setHpp.state.rule).toEqual([...HPP_GAS_RULE]);
    expect(setHpp.state.isParticleConserving).toBe(true);

    const conflictRule = await bridge.execute({
      op: 'setRule',
      name: 'bbm',
      rule: [...BASE_RULE],
    });
    expect(conflictRule.ok).toBe(false);
    expect(conflictRule.code).toBe('E_ARGS_CONFLICT');

    const unknownRule = await bridge.execute({ op: 'setRule', name: 'unknown-rule' });
    expect(unknownRule.ok).toBe(false);
    expect(unknownRule.code).toBe('E_INVALID_RULE_NAME');

    const bootCritters = parseUrlBootstrapConfig('?rule=critters');
    expect(bootCritters.warnings).toEqual([]);
    expect(bootCritters.config.rule).toEqual([...CRITTERS_RULE]);

    const bootHpp = parseUrlBootstrapConfig('?rule=hpp_gas');
    expect(bootHpp.warnings).toEqual([]);
    expect(bootHpp.config.rule).toEqual([...HPP_GAS_RULE]);
  });

  it('accepts postMessage commands from its own origin, and another origin only after the user allows it', async () => {
    // POSTMESSAGE-ACCEPTS-COMMANDS-FROM-ANY-ORIGIN (design: Anti #276).
    const originalWindow = (globalThis as { window?: unknown }).window;
    const listeners: Array<(ev: MessageEvent) => Promise<void> | void> = [];
    (globalThis as { window: unknown }).window = {
      location: { origin: 'https://lab.example.org' },
      addEventListener: (_type: string, fn: (ev: MessageEvent) => Promise<void> | void) => {
        listeners.push(fn);
      },
    };

    try {
      let submitCalls = 0;
      const host = createMockHost();
      const realSubmit = host.submitExperiment;
      host.submitExperiment = async (...args) => {
        submitCalls += 1;
        return realSubmit(...args);
      };
      const bridge = new AgentBridge(host);
      const refused: string[] = [];
      bridge.onOriginRefused((origin) => refused.push(origin));
      bridge.installBrowserGlobals();
      expect(listeners.length).toBe(1);

      const sent: Array<{ msg: Record<string, unknown>; targetOrigin: string }> = [];
      const source = {
        postMessage: (msg: Record<string, unknown>, targetOrigin: string) => {
          sent.push({ msg, targetOrigin });
        },
      };
      const send = async (origin: string, data: Record<string, unknown>) => {
        await listeners[0]({ origin, source, data: { type: 'NEON_AGENT_CMD', ...data } } as unknown as MessageEvent);
        return sent[sent.length - 1];
      };
      const getState = { command: { op: 'getState' } };
      const submit = { command: { op: 'submitExperiment', title: 'Probe', author: 'probe-agent', hypothesis: 'A probe hypothesis that is long enough.' } };

      const own = await send('https://lab.example.org', { id: 'own', ...getState });
      expect(own.targetOrigin).toBe('https://lab.example.org');
      expect(own.msg.ok).toBe(true);
      expect(own.msg.state).toBeDefined();

      const foreign = await send('https://parent.example.org', { id: 'foreign', ...getState });
      expect(foreign.targetOrigin).toBe('https://parent.example.org');
      expect(foreign.msg).toMatchObject({ id: 'foreign', ok: false, code: 'E_ORIGIN_NOT_ALLOWED' });
      expect(foreign.msg.state).toBeUndefined();
      expect(foreign.msg.data).toBeUndefined();
      expect(refused).toEqual(['https://parent.example.org']);

      const opaque = await send('null', { id: 'opaque', ...getState });
      expect(opaque.targetOrigin).toBe('*');
      expect(opaque.msg).toMatchObject({ ok: false, code: 'E_ORIGIN_NOT_ALLOWED' });
      expect(opaque.msg.state).toBeUndefined();
      expect(refused).toEqual(['https://parent.example.org']);

      bridge.allowOrigin('null');
      expect((await send('null', { id: 'opaque-2', ...getState })).msg.code).toBe('E_ORIGIN_NOT_ALLOWED');

      bridge.allowOrigin('https://parent.example.org');
      const allowed = await send('https://parent.example.org', { id: 'allowed', ...getState });
      expect(allowed.msg.ok).toBe(true);
      expect(allowed.msg.state).toBeDefined();

      const foreignSubmit = await send('https://parent.example.org', { id: 'fs', ...submit });
      expect(foreignSubmit.msg).toMatchObject({ ok: false, code: 'E_ORIGIN_NOT_ALLOWED' });
      const foreignBatch = await send('https://parent.example.org', {
        id: 'fb',
        commands: [getState.command, submit.command],
      });
      expect(foreignBatch.msg).toMatchObject({ ok: false, code: 'E_ORIGIN_NOT_ALLOWED' });
      expect(submitCalls).toBe(0);

      const ownSubmit = await send('https://lab.example.org', { id: 'os', ...submit });
      expect(ownSubmit.msg.code).not.toBe('E_ORIGIN_NOT_ALLOWED');
      expect(ownSubmit.msg.op).toBe('submitExperiment');
      expect(submitCalls).toBe(1);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window: unknown }).window = originalWindow;
      }
    }
  });
});
