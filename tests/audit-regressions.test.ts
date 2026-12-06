import { describe, expect, it } from 'vitest';
import { AgentBridge } from '../src/agent/AgentProtocol.ts';
import { SimulationLoop } from '../src/app/SimulationLoop.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { measureFieldObservables, measureTrajectory } from '../src/core/observables.ts';
import { ImportValidationError, exportConfig, exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import { AppController } from '../src/ui/AppController.ts';

const fresh = () => new MargolusEngine({ width: 4, height: 4 });

describe('Audit regression tests (v1.3.0 fixes for all 10 review findings)', () => {
  it('1. loadState validation is atomic and leaves cells/liveCount/phase/stepCount untouched on failure', () => {
    const e = fresh();
    const bad = new Array(16).fill(0);
    bad[0] = 1;
    bad[15] = 2;

    expect(() => e.loadState(bad, 1, 9)).toThrow(/Invalid cell value/i);
    expect(e.cells[0]).toBe(0);
    expect(e.getLiveCount()).toBe(0);
    expect(e.nextPhase).toBe(0);
    expect(e.stepCount).toBe(0);
  });

  it('2. args.op and args.args are rejected with E_ARGS_CONFLICT without mutating state', async () => {
    const e = fresh();
    e.setCell(0, 0, 1);
    const host = {
      getState: () => ({ liveCells: e.getLiveCount() }),
      clear: () => e.clear(),
    };
    const bridge = new AgentBridge(host as unknown as ConstructorParameters<typeof AgentBridge>[0]);

    const res = await bridge.execute({ op: 'getState', args: { op: 'clear' } });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('E_ARGS_CONFLICT');
    expect(e.getLiveCount()).toBe(1);

    const res2 = await bridge.execute({ op: 'getState', args: { args: {} } });
    expect(res2.ok).toBe(false);
    expect(res2.code).toBe('E_ARGS_CONFLICT');
  });

  it('3. antipodal circular center of mass returns null for undefined X axis while keeping defined Y', () => {
    const e = fresh();
    e.setCell(0, 0, 1);
    e.setCell(2, 0, 1);

    const center = measureFieldObservables(e).toroidalCenterOfMass;
    expect(center.x).toBeNull();
    expect(center.y).toBe(0);
    expect(center.concentrationR).toBeCloseTo(0.5, 6);
  });

  it('4. measureTrajectory min/maxBlockEntropyBits evaluate every step regardless of sampleEvery', () => {
    const identityRule = Array.from({ length: 16 }, (_, i) => i);
    const e = new MargolusEngine({ width: 4, height: 4, rule: identityRule });
    e.setCell(0, 0, 1);
    e.setCell(1, 0, 1);

    const full = measureTrajectory(e, 2, 1);
    const sparse = measureTrajectory(e, 2, 2);

    expect(full.maxBlockEntropyBits).toBe(1.5);
    expect(sparse.maxBlockEntropyBits).toBe(1.5);
    expect(sparse.minBlockEntropyBits).toBe(full.minBlockEntropyBits);
  });

  it('5. measureTrajectory uses unrounded density for shannonEntropyBits, matching field observables on 2048x2048', () => {
    const e = new MargolusEngine({ width: 2048, height: 2048 });
    e.setCell(0, 0, 1);

    const direct = measureFieldObservables(e);
    const sample = measureTrajectory(e, 1).samples[0];

    expect(direct.shannonEntropyBits).toBe(0.000006);
    expect(sample.shannonEntropyBits).toBe(direct.shannonEntropyBits);
  });

  it('6. malformed snapshot missing cells is rejected with E_INVALID_SNAPSHOT instead of downgrading to config', () => {
    const e = fresh();
    const obj = exportSnapshot(e, { seed: 'a', density: 0, preset: 'empty', edited: false }) as unknown as Record<string, unknown>;
    delete obj.cells;
    obj.nextPhase = 7;

    let caught: unknown;
    try {
      parseAndValidateImport(JSON.stringify(obj), 'en');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ImportValidationError);
    expect((caught as ImportValidationError).code).toBe('E_INVALID_SNAPSHOT');
  });

  it('7. unsafe stepCount (2^53) is rejected by parseAndValidateImport and engine.loadState', () => {
    const e = fresh();
    const obj = exportSnapshot(e, { seed: 'a', density: 0, preset: 'empty', edited: false });
    obj.stepCount = 2 ** 53;

    let caught: unknown;
    try {
      parseAndValidateImport(JSON.stringify(obj), 'en');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ImportValidationError);
    expect((caught as ImportValidationError).code).toBe('E_INVALID_SNAPSHOT');
    expect(() => e.loadState(obj.cells, obj.nextPhase, 2 ** 53)).toThrow(/safe integer/i);
  });

  it('8. offsets with extra coordinates are rejected with E_INVALID_SNAPSHOT', () => {
    const obj = exportConfig(fresh()) as unknown as Record<string, unknown>;
    obj.offsets = [
      [0, 0, 999],
      [1, 1, 999],
    ];

    let caught: unknown;
    try {
      parseAndValidateImport(JSON.stringify(obj), 'en');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ImportValidationError);
    expect((caught as ImportValidationError).code).toBe('E_INVALID_SNAPSHOT');
  });

  it('9. AppController setField preserves exact density=0 (0 cells) and density=1 (full 4096 cells)', async () => {
    const ctrl = Object.create(AppController.prototype) as Record<string, unknown>;
    const engine = new MargolusEngine({ width: 64, height: 64 });
    ctrl.engine = engine;
    ctrl.params = { preset: 'random', seed: 'audit', density: 0.35, edited: false };
    ctrl.inputDensity = { value: '35' };
    ctrl.labelDensity = { textContent: '35%' };
    ctrl.inputSeed = { value: 'audit' };
    ctrl.selectPreset = { value: 'random' };
    ctrl.selectSize = { value: '64' };
    ctrl.gridSizeBadge = { textContent: '64×64' };
    ctrl.loop = { isRunning: () => false, getDirection: () => 1 };
    ctrl.scene = {
      setGridSize: () => {},
      fieldRenderer: { clearTrails: () => {}, syncFromEngine: () => {} },
    };
    for (const name of ['setRunning', 'bumpBaseline', 'refreshStateUI', 'updatePresetDescription']) {
      ctrl[name] = () => {};
    }
    ctrl.getAgentStateSnapshot = () => ({
      liveCells: (ctrl.engine as MargolusEngine).getLiveCount(),
      density: (ctrl.params as { density: number }).density,
    });

    const createAgentHost = (AppController.prototype as unknown as {
      createAgentHost: (this: Record<string, unknown>) => ConstructorParameters<typeof AgentBridge>[0];
    }).createAgentHost;

    // Bind private createFreshField helper onto the mock controller
    ctrl.createFreshField = (AppController.prototype as unknown as {
      createFreshField: (size: 64 | 128 | 256 | 512) => void;
    }).createFreshField;

    const bridge = new AgentBridge(createAgentHost.call(ctrl));

    const zero = await bridge.execute({ op: 'setField', preset: 'random', seed: 'audit', density: 0 });
    expect(zero.ok).toBe(true);
    expect((ctrl.params as { density: number }).density).toBe(0);
    expect((ctrl.engine as MargolusEngine).getLiveCount()).toBe(0);

    const one = await bridge.execute({ op: 'setField', preset: 'random', seed: 'audit', density: 1 });
    expect(one.ok).toBe(true);
    expect((ctrl.params as { density: number }).density).toBe(1);
    expect((ctrl.engine as MargolusEngine).getLiveCount()).toBe(4096);
  });

  it('10. reverse play on non-reversible rule returns E_NOT_REVERSIBLE and SimulationLoop survives step errors', async () => {
    const originalRaf = globalThis.requestAnimationFrame;
    const scheduled: Array<FrameRequestCallback> = [];
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      scheduled.push(cb);
      return scheduled.length;
    }) as typeof requestAnimationFrame;

    try {
      const ctrl = Object.create(AppController.prototype) as Record<string, unknown>;
      const engine = new MargolusEngine({ width: 4, height: 4, rule: new Array(16).fill(0) });
      ctrl.engine = engine;
      let stepErrorCount = 0;
      const loop = new SimulationLoop({
        onStep: (d) =>
          d === 1
            ? (ctrl.engine as MargolusEngine).stepForward()
            : (ctrl.engine as MargolusEngine).stepBackward(),
        onRender: () => {},
        onStepError: () => {
          stepErrorCount += 1;
          loop.setRunning(false);
        },
      });
      ctrl.loop = loop;
      ctrl.getAgentStateSnapshot = () => ({
        isRunning: loop.isRunning(),
        direction: loop.getDirection(),
      });
      ctrl.btnDirFwd = { classList: { toggle: () => {} } };
      ctrl.btnDirBack = { classList: { toggle: () => {} } };
      ctrl.btnPlayPause = { textContent: '' };
      ctrl.runBadge = { textContent: '', className: '' };
      ctrl.syncOrbitLock = () => {};
      ctrl.showToast = () => {};
      ctrl.setDirection = (AppController.prototype as unknown as {
        setDirection: (d: 1 | -1) => void;
      }).setDirection;
      ctrl.setRunning = (AppController.prototype as unknown as {
        setRunning: (r: boolean) => void;
      }).setRunning;

      const createAgentHost = (AppController.prototype as unknown as {
        createAgentHost: (this: Record<string, unknown>) => ConstructorParameters<typeof AgentBridge>[0];
      }).createAgentHost;

      const bridge = new AgentBridge(createAgentHost.call(ctrl));
      // Guard rejects reverse direction even while paused on a non-reversible rule
      const d = await bridge.execute({ op: 'setDirection', direction: -1 });
      expect(d.ok).toBe(false);
      expect(d.code).toBe('E_NOT_REVERSIBLE');

      // Even if direction is forced internally to -1, play() rejects before mutating isRunning
      loop.setDirection(-1);
      const playBlocked = await bridge.execute({ op: 'play' });
      expect(playBlocked.ok).toBe(false);
      expect(playBlocked.code).toBe('E_NOT_REVERSIBLE');
      expect(loop.isRunning()).toBe(false);

      // Even if SimulationLoop itself encounters a step exception, tick catches it, pauses safely, and keeps scheduling rAF
      loop.setDirection(-1);
      loop.setRunning(true);
      const tickFn = (loop as unknown as { tick: (now: number) => void }).tick;
      expect(() => tickFn(1000)).not.toThrow();
      expect(stepErrorCount).toBe(1);
      expect(loop.isRunning()).toBe(false);
      expect(scheduled.length).toBeGreaterThan(0);

      // Restoring a reversible rule and playing forward still works cleanly
      engine.setRule(Array.from({ length: 16 }, (_, i) => i));
      const fwdDir = await bridge.execute({ op: 'setDirection', direction: 1 });
      const playOk = await bridge.execute({ op: 'play' });
      expect(fwdDir.ok).toBe(true);
      expect(playOk.ok).toBe(true);
      expect(() => tickFn(1200)).not.toThrow();
      expect(engine.stepCount).toBeGreaterThan(0);
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
    }
  });
});
