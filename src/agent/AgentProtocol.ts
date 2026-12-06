import type {
  BlockInspection,
  FieldSize,
  Locale,
  MargolusConfig,
  MargolusSnapshot,
  Phase,
  PresetId,
  ReversibilityTestResult,
} from '../core/types.ts';

export const AGENT_PROTOCOL_ID = 'neon-margolus-agent-v1';
export const AGENT_PROTOCOL_VERSION = '1.0.0';

export type AgentCommand =
  | { op: 'help' }
  | { op: 'getState' }
  | { op: 'getCells'; format?: 'array' | 'binary' | 'liveCoords' }
  | { op: 'exportSnapshot' }
  | { op: 'exportConfig' }
  | { op: 'importJson'; json: string | Record<string, unknown> }
  | { op: 'loadExperiment'; path: string }
  | { op: 'play' }
  | { op: 'pause' }
  | { op: 'step'; count?: number; direction?: 1 | -1 }
  | { op: 'setDirection'; direction: 1 | -1 }
  | { op: 'setSpeed'; stepsPerSec: number }
  | { op: 'reset' }
  | { op: 'setField'; size?: FieldSize; preset?: PresetId; seed?: string; density?: number }
  | { op: 'setCells'; cells: Array<{ x: number; y: number; value: 0 | 1 }> }
  | { op: 'clear' }
  | { op: 'setRule'; rule: number[] }
  | { op: 'swapRuleOutput'; input: number; output: number }
  | { op: 'generateRule'; mode?: 'conservative' | 'experimental'; seed?: string }
  | { op: 'inspectBlock'; x: number; y: number; phase?: Phase }
  | { op: 'testReversibility'; steps?: number }
  | {
      op: 'setView';
      camera?: 'flat' | '3d';
      resetView?: boolean;
      showBlockGrid?: boolean;
      trailsEnabled?: boolean;
    }
  | { op: 'setLanguage'; locale: Locale };

export interface AgentStateSnapshot {
  protocol: string;
  version: string;
  locale: Locale;
  width: number;
  height: number;
  stepCount: number;
  nextPhase: Phase;
  liveCells: number;
  density: number;
  isRunning: boolean;
  direction: 1 | -1;
  targetStepsPerSec: number;
  fps: number;
  stepsPerSec: number;
  camera: 'flat' | '3d';
  showBlockGrid: boolean;
  trailsEnabled: boolean;
  preset: PresetId;
  seed: string;
  isReversible: boolean;
  isParticleConserving: boolean;
  isSelfInverse: boolean;
  rule: number[];
  baselineNumber: number;
}

export interface AgentResponse<T = unknown> {
  ok: boolean;
  op: string;
  data?: T;
  error?: string;
  state: AgentStateSnapshot;
}

export interface AgentBatchResponse {
  ok: boolean;
  results: AgentResponse[];
  state: AgentStateSnapshot;
}

export interface AgentLabHost {
  getState(): AgentStateSnapshot;
  getCells(format: 'array' | 'binary' | 'liveCoords'): number[] | string | Array<[number, number]>;
  exportSnapshot(): MargolusSnapshot;
  exportConfig(): MargolusConfig;
  importJson(rawJson: string): void;
  loadExperiment(path: string): Promise<void>;
  play(): void;
  pause(): void;
  step(count: number, direction: 1 | -1): void;
  setDirection(direction: 1 | -1): void;
  setSpeed(stepsPerSec: number): void;
  reset(): void;
  setField(opts: { size?: FieldSize; preset?: PresetId; seed?: string; density?: number }): void;
  setCells(cells: Array<{ x: number; y: number; value: 0 | 1 }>): void;
  clear(): void;
  setRule(rule: number[]): void;
  swapRuleOutput(input: number, output: number): void;
  generateRule(mode: 'conservative' | 'experimental', seed?: string): number[];
  inspectBlock(x: number, y: number, phase?: Phase): BlockInspection;
  testReversibility(steps: number): ReversibilityTestResult;
  setView(opts: {
    camera?: 'flat' | '3d';
    resetView?: boolean;
    showBlockGrid?: boolean;
    trailsEnabled?: boolean;
  }): void;
  setLanguage(locale: Locale): void;
}

export const AGENT_PROTOCOL_SCHEMA = {
  protocol: AGENT_PROTOCOL_ID,
  version: AGENT_PROTOCOL_VERSION,
  transports: [
    'window.NEON_AGENT.execute(command)',
    'window.NEON_AGENT.batch(commands)',
    'window.postMessage({ type: "NEON_AGENT_CMD", id, command | commands }, "*")',
    'DOM console: #agent-cmd-input + #btn-agent-exec -> #agent-cmd-output',
    'URL query parameters: ?lang=en|ru|zh&size=64|128|256|512&preset=single|colliding|cluster|random|empty&seed=...&density=0..1&rule=base|rotation|0,8,...&experiment=experiments/collision-base.json&steps=6&camera=flat|3d&grid=0|1&trails=0|1&autoplay=0|1&speed=24',
  ],
  operations: {
    help: 'Returns this schema and current state',
    getState: 'Returns full telemetry, rule flags, and view settings',
    getCells: '{ format?: "array" | "binary" | "liveCoords" }',
    exportSnapshot: 'Returns full formatVersion=1 snapshot JSON',
    exportConfig: 'Returns rule config JSON',
    importJson: '{ json: string | object }',
    loadExperiment: '{ path: string } e.g. "experiments/collision-base.json"',
    play: 'Starts continuous fixed-timestep simulation',
    pause: 'Pauses simulation',
    step: '{ count?: number (default 1, max 10000), direction?: 1 | -1 }',
    setDirection: '{ direction: 1 | -1 }',
    setSpeed: '{ stepsPerSec: number (1..240) }',
    reset: 'Resets field to active preset/seed/density',
    setField: '{ size?: 64|128|256|512, preset?: string, seed?: string, density?: number }',
    setCells: '{ cells: Array<{ x: number, y: number, value: 0 | 1 }> }',
    clear: 'Clears all cells to 0',
    setRule: '{ rule: number[16] }',
    swapRuleOutput: '{ input: 0..15, output: 0..15 }',
    generateRule: '{ mode?: "conservative" | "experimental", seed?: string }',
    inspectBlock: '{ x: number, y: number, phase?: 0 | 1 }',
    testReversibility: '{ steps?: number (default 1000, max 20000) }',
    setView: '{ camera?: "flat"|"3d", resetView?: boolean, showBlockGrid?: boolean, trailsEnabled?: boolean }',
    setLanguage: '{ locale: "en" | "ru" | "zh" }',
  },
};

export interface UrlBootstrapConfig {
  locale?: Locale;
  size?: FieldSize;
  preset?: PresetId;
  seed?: string;
  density?: number;
  rule?: number[];
  experiment?: string;
  steps?: number;
  camera?: 'flat' | '3d';
  showBlockGrid?: boolean;
  trailsEnabled?: boolean;
  autoplay?: boolean;
  speed?: number;
}

const VALID_SIZES = new Set([64, 128, 256, 512]);
const VALID_PRESETS = new Set(['single', 'colliding', 'cluster', 'random', 'empty']);

export function parseUrlBootstrapConfig(search: string): UrlBootstrapConfig {
  const params = new URLSearchParams(search);
  const cfg: UrlBootstrapConfig = {};

  const lang = params.get('lang');
  if (lang === 'en' || lang === 'ru' || lang === 'zh') {
    cfg.locale = lang;
  }

  const sizeRaw = params.get('size');
  if (sizeRaw && VALID_SIZES.has(Number(sizeRaw))) {
    cfg.size = Number(sizeRaw) as FieldSize;
  }

  const presetRaw = params.get('preset');
  if (presetRaw && VALID_PRESETS.has(presetRaw)) {
    cfg.preset = presetRaw as PresetId;
  }

  const seedRaw = params.get('seed');
  if (seedRaw !== null && seedRaw.length > 0) {
    cfg.seed = seedRaw;
  }

  const densityRaw = params.get('density');
  if (densityRaw !== null) {
    const d = Number(densityRaw);
    if (Number.isFinite(d) && d >= 0 && d <= 1) {
      cfg.density = d;
    }
  }

  const ruleRaw = params.get('rule');
  if (ruleRaw) {
    if (ruleRaw === 'base') {
      cfg.rule = [0, 8, 4, 3, 2, 5, 9, 7, 1, 6, 10, 11, 12, 13, 14, 15];
    } else if (ruleRaw === 'rotation') {
      cfg.rule = [0, 2, 8, 10, 1, 3, 9, 11, 4, 6, 12, 14, 5, 7, 13, 15];
    } else {
      const nums = ruleRaw.split(',').map((s) => Number(s.trim()));
      if (nums.length === 16 && nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
        cfg.rule = nums;
      }
    }
  }

  const expRaw = params.get('experiment');
  if (expRaw) {
    cfg.experiment = expRaw;
  }

  const stepsRaw = params.get('steps');
  if (stepsRaw !== null) {
    const s = Number(stepsRaw);
    if (Number.isInteger(s) && s >= -5000 && s <= 5000) {
      cfg.steps = s;
    }
  }

  const camRaw = params.get('camera');
  if (camRaw === 'flat' || camRaw === '3d') {
    cfg.camera = camRaw;
  }

  const gridRaw = params.get('grid');
  if (gridRaw === '1' || gridRaw === 'true') cfg.showBlockGrid = true;
  if (gridRaw === '0' || gridRaw === 'false') cfg.showBlockGrid = false;

  const trailsRaw = params.get('trails');
  if (trailsRaw === '1' || trailsRaw === 'true') cfg.trailsEnabled = true;
  if (trailsRaw === '0' || trailsRaw === 'false') cfg.trailsEnabled = false;

  const autoplayRaw = params.get('autoplay');
  if (autoplayRaw === '1' || autoplayRaw === 'true') cfg.autoplay = true;

  const speedRaw = params.get('speed');
  if (speedRaw !== null) {
    const sp = Number(speedRaw);
    if (Number.isFinite(sp) && sp >= 1 && sp <= 240) {
      cfg.speed = sp;
    }
  }

  return cfg;
}

export class AgentBridge {
  private host: AgentLabHost;

  constructor(host: AgentLabHost) {
    this.host = host;
  }

  public async execute(rawCmd: unknown): Promise<AgentResponse> {
    if (typeof rawCmd !== 'object' || rawCmd === null || Array.isArray(rawCmd)) {
      return {
        ok: false,
        op: 'unknown',
        error: 'Command must be a JSON object with an "op" field.',
        state: this.host.getState(),
      };
    }

    const cmd = rawCmd as AgentCommand;
    const op = typeof (cmd as { op?: unknown }).op === 'string' ? cmd.op : 'unknown';

    try {
      switch (cmd.op) {
        case 'help': {
          return { ok: true, op, data: AGENT_PROTOCOL_SCHEMA, state: this.host.getState() };
        }
        case 'getState': {
          const state = this.host.getState();
          return { ok: true, op, data: state, state };
        }
        case 'getCells': {
          const fmt = cmd.format ?? 'liveCoords';
          const cells = this.host.getCells(fmt);
          return { ok: true, op, data: { format: fmt, cells }, state: this.host.getState() };
        }
        case 'exportSnapshot': {
          return { ok: true, op, data: this.host.exportSnapshot(), state: this.host.getState() };
        }
        case 'exportConfig': {
          return { ok: true, op, data: this.host.exportConfig(), state: this.host.getState() };
        }
        case 'importJson': {
          const raw = typeof cmd.json === 'string' ? cmd.json : JSON.stringify(cmd.json);
          this.host.importJson(raw);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'loadExperiment': {
          if (typeof cmd.path !== 'string' || !cmd.path) {
            throw new Error('Field "path" must be a non-empty string.');
          }
          await this.host.loadExperiment(cmd.path);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'play': {
          this.host.play();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'pause': {
          this.host.pause();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'step': {
          const count = cmd.count ?? 1;
          const dir = cmd.direction ?? 1;
          if (!Number.isInteger(count) || count < 1 || count > 10000) {
            throw new Error('Field "count" must be an integer between 1 and 10000.');
          }
          if (dir !== 1 && dir !== -1) {
            throw new Error('Field "direction" must be 1 or -1.');
          }
          this.host.step(count, dir);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setDirection': {
          if (cmd.direction !== 1 && cmd.direction !== -1) {
            throw new Error('Field "direction" must be 1 or -1.');
          }
          this.host.setDirection(cmd.direction);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setSpeed': {
          if (typeof cmd.stepsPerSec !== 'number' || !Number.isFinite(cmd.stepsPerSec)) {
            throw new Error('Field "stepsPerSec" must be a finite number.');
          }
          this.host.setSpeed(cmd.stepsPerSec);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'reset': {
          this.host.reset();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setField': {
          this.host.setField({
            size: cmd.size,
            preset: cmd.preset,
            seed: cmd.seed,
            density: cmd.density,
          });
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setCells': {
          if (!Array.isArray(cmd.cells)) {
            throw new Error('Field "cells" must be an array of { x, y, value }.');
          }
          this.host.setCells(cmd.cells);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'clear': {
          this.host.clear();
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setRule': {
          this.host.setRule(cmd.rule);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'swapRuleOutput': {
          this.host.swapRuleOutput(cmd.input, cmd.output);
          return { ok: true, op, state: this.host.getState() };
        }
        case 'generateRule': {
          const mode = cmd.mode ?? 'conservative';
          const generated = this.host.generateRule(mode, cmd.seed);
          return { ok: true, op, data: { rule: generated }, state: this.host.getState() };
        }
        case 'inspectBlock': {
          const info = this.host.inspectBlock(cmd.x, cmd.y, cmd.phase);
          return { ok: true, op, data: info, state: this.host.getState() };
        }
        case 'testReversibility': {
          const steps = cmd.steps ?? 1000;
          if (!Number.isInteger(steps) || steps < 1 || steps > 20000) {
            throw new Error('Field "steps" must be an integer between 1 and 20000.');
          }
          const result = this.host.testReversibility(steps);
          return { ok: true, op, data: result, state: this.host.getState() };
        }
        case 'setView': {
          this.host.setView({
            camera: cmd.camera,
            resetView: cmd.resetView,
            showBlockGrid: cmd.showBlockGrid,
            trailsEnabled: cmd.trailsEnabled,
          });
          return { ok: true, op, state: this.host.getState() };
        }
        case 'setLanguage': {
          if (cmd.locale !== 'en' && cmd.locale !== 'ru' && cmd.locale !== 'zh') {
            throw new Error('Field "locale" must be "en", "ru", or "zh".');
          }
          this.host.setLanguage(cmd.locale);
          return { ok: true, op, state: this.host.getState() };
        }
        default: {
          return {
            ok: false,
            op,
            error: `Unknown operation "${String(op)}". Call { "op": "help" } for supported commands.`,
            state: this.host.getState(),
          };
        }
      }
    } catch (err) {
      return {
        ok: false,
        op,
        error: err instanceof Error ? err.message : String(err),
        state: this.host.getState(),
      };
    }
  }

  public async batch(
    commands: unknown[],
    options?: { stopOnError?: boolean },
  ): Promise<AgentBatchResponse> {
    if (!Array.isArray(commands)) {
      return {
        ok: false,
        results: [
          {
            ok: false,
            op: 'batch',
            error: 'Input must be an array of commands.',
            state: this.host.getState(),
          },
        ],
        state: this.host.getState(),
      };
    }

    const stopOnError = options?.stopOnError ?? true;
    const results: AgentResponse[] = [];
    let allOk = true;

    for (const cmd of commands) {
      const res = await this.execute(cmd);
      results.push(res);
      if (!res.ok) {
        allOk = false;
        if (stopOnError) break;
      }
    }

    return {
      ok: allOk,
      results,
      state: this.host.getState(),
    };
  }

  public installBrowserGlobals(): void {
    if (typeof window === 'undefined') return;

    const api = {
      protocol: AGENT_PROTOCOL_ID,
      version: AGENT_PROTOCOL_VERSION,
      help: () => AGENT_PROTOCOL_SCHEMA,
      describe: () => ({ schema: AGENT_PROTOCOL_SCHEMA, state: this.host.getState() }),
      getState: () => this.host.getState(),
      execute: (cmd: unknown) => this.execute(cmd),
      batch: (commands: unknown[], options?: { stopOnError?: boolean }) =>
        this.batch(commands, options),
    };

    const win = window as unknown as {
      NEON_AGENT?: typeof api;
      __NEON_LAB__?: { getState: () => AgentStateSnapshot; agent: typeof api };
    };
    win.NEON_AGENT = api;
    win.__NEON_LAB__ = {
      getState: () => this.host.getState(),
      agent: api,
    };

    window.addEventListener('message', async (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; id?: string | number; command?: unknown; commands?: unknown[] }
        | undefined;
      if (!data || data.type !== 'NEON_AGENT_CMD') {
        return;
      }

      const payload = Array.isArray(data.commands)
        ? await this.batch(data.commands)
        : await this.execute(data.command);

      const reply = {
        type: 'NEON_AGENT_RES',
        id: data.id ?? null,
        ...payload,
      };

      try {
        if (event.source && typeof (event.source as Window).postMessage === 'function') {
          (event.source as Window).postMessage(reply, '*');
        }
      } catch {
        // ignore cross-origin reply errors if source is unavailable
      }
    });
  }
}
