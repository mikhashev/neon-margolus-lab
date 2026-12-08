import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentProtocolError } from '../src/agent/AgentProtocol.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { measureTrajectory } from '../src/core/observables.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE, resolveRuleName } from '../src/core/rules.ts';
import type { SimWorkerRequest, SimWorkerResponse } from '../src/workers/simWorker.ts';
import { SimWorkerClient } from '../src/workers/SimWorkerClient.ts';

// WORKER-RESULT-OVERWRITES-NEWER-STATE: a measureTrajectory(restore: false) answered by the worker
// used to load its final state over whatever the field had become while it ran.

/** A stand-in Worker that answers measureTrajectory only when the test releases it. */
class HeldWorker {
  public static last: HeldWorker | null = null;
  public onmessage: ((ev: MessageEvent<SimWorkerResponse>) => void) | null = null;
  public onerror: ((ev: ErrorEvent) => void) | null = null;
  private held: SimWorkerRequest | null = null;

  constructor() {
    HeldWorker.last = this;
  }

  postMessage(req: SimWorkerRequest): void {
    this.held = req;
  }

  release(): void {
    const req = this.held;
    if (!req || req.kind !== 'measureTrajectory') throw new Error('No held measureTrajectory request.');
    this.held = null;
    const engine = new MargolusEngine({
      width: req.width,
      height: req.height,
      rule: req.rule,
      nextPhase: req.nextPhase,
      stepCount: req.stepCount,
    });
    engine.loadState(req.cells, req.nextPhase, req.stepCount);
    const result = measureTrajectory(engine, req.steps, req.sampleEvery, req.restore);
    const resp: SimWorkerResponse = req.restore
      ? { id: req.id, kind: 'measureTrajectory', ok: true, result }
      : {
          id: req.id,
          kind: 'measureTrajectory',
          ok: true,
          result,
          finalCells: engine.cloneCells(),
          finalPhase: engine.nextPhase,
          finalStepCount: engine.stepCount,
        };
    this.onmessage?.({ data: resp } as MessageEvent<SimWorkerResponse>);
  }

  /** The worker dies while the request is held, as on an uncaught error inside it. */
  crash(): void {
    this.held = null;
    this.onerror?.({ message: 'worker crashed' } as ErrorEvent);
  }

  terminate(): void {}
}

function field(): MargolusEngine {
  const engine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
  applyPreset(engine, 'cluster', 'worker-state-changed', 0.3);
  return engine;
}

async function startHeld(engine: MargolusEngine, restore: boolean) {
  const client = new SimWorkerClient();
  const pending = client.runTrajectory(engine, 12, 3, restore);
  const worker = HeldWorker.last;
  if (!worker) throw new Error('The client did not start a worker.');
  expect(client.isWorkerActive()).toBe(true);
  return { pending, worker };
}

async function expectStateChanged(pending: Promise<unknown>) {
  const err = await pending.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AgentProtocolError);
  expect((err as AgentProtocolError).code).toBe('E_STATE_CHANGED');
}

describe('a worker trajectory result older than the field', () => {
  const realWorker = (globalThis as { Worker?: unknown }).Worker;

  beforeEach(() => {
    HeldWorker.last = null;
    (globalThis as { Worker?: unknown }).Worker = HeldWorker;
  });

  afterEach(() => {
    (globalThis as { Worker?: unknown }).Worker = realWorker;
  });

  it('is applied when the field did not change, bit for bit as the direct run', async () => {
    const engine = field();
    const direct = field();
    const expected = measureTrajectory(direct, 12, 3, false);

    const { pending, worker } = await startHeld(engine, false);
    worker.release();
    const out = await pending;

    expect(out.stateAdvanced).toBe(true);
    expect(out.result).toEqual(expected);
    expect(engine.stepCount).toBe(direct.stepCount);
    expect(engine.nextPhase).toBe(direct.nextPhase);
    expect(Array.from(engine.cells)).toEqual(Array.from(direct.cells));
  });

  it('is refused after a cell edit, and the edit stays', async () => {
    const engine = field();
    const { pending, worker } = await startHeld(engine, false);
    const before = engine.getCell(0, 0);
    engine.setCell(0, 0, before === 1 ? 0 : 1);
    const edited = engine.cloneCells();
    worker.release();

    await expectStateChanged(pending);
    expect(Array.from(engine.cells)).toEqual(Array.from(edited));
    expect(engine.stepCount).toBe(0);
  });

  it('is refused after a step, and the step stays', async () => {
    const engine = field();
    const { pending, worker } = await startHeld(engine, false);
    engine.stepForward();
    const stepped = engine.cloneCells();
    worker.release();

    await expectStateChanged(pending);
    expect(engine.stepCount).toBe(1);
    expect(Array.from(engine.cells)).toEqual(Array.from(stepped));
  });

  it('is refused after a rule change', async () => {
    const engine = field();
    const { pending, worker } = await startHeld(engine, false);
    engine.setRule([...resolveRuleName('critters')!.table]);
    worker.release();

    await expectStateChanged(pending);
    expect(engine.stepCount).toBe(0);
  });

  it('is applied when an edit was undone before it arrived', async () => {
    const engine = field();
    const { pending, worker } = await startHeld(engine, false);
    const before = engine.getCell(0, 0) as 0 | 1;
    engine.setCell(0, 0, before === 1 ? 0 : 1);
    engine.setCell(0, 0, before);
    worker.release();

    const out = await pending;
    expect(out.stateAdvanced).toBe(true);
    expect(engine.stepCount).toBe(12);
  });

  it('is refused when the worker crashed after an edit, instead of a direct run from the edited field', async () => {
    // Anti #281: the fallback after a failed worker skipped the start-state check.
    const engine = field();
    const { pending, worker } = await startHeld(engine, false);
    engine.setCell(2, 2, engine.getCell(2, 2) === 1 ? 0 : 1);
    const edited = engine.cloneCells();
    worker.crash();

    await expectStateChanged(pending);
    expect(engine.stepCount).toBe(0);
    expect(Array.from(engine.cells)).toEqual(Array.from(edited));
  });

  it('falls back to a direct run when the worker crashed and the field did not change', async () => {
    const engine = field();
    const direct = field();
    const expected = measureTrajectory(direct, 12, 3, false);
    const { pending, worker } = await startHeld(engine, false);
    worker.crash();

    const out = await pending;
    expect(out.stateAdvanced).toBe(true);
    expect(out.result).toEqual(expected);
    expect(Array.from(engine.cells)).toEqual(Array.from(direct.cells));
  });

  it('with restore: true is returned and leaves the edited field alone', async () => {
    const engine = field();
    const { pending, worker } = await startHeld(engine, true);
    engine.setCell(1, 1, engine.getCell(1, 1) === 1 ? 0 : 1);
    const edited = engine.cloneCells();
    worker.release();

    const out = await pending;
    expect(out.stateAdvanced).toBe(false);
    expect(out.result.restored).toBe(true);
    expect(Array.from(engine.cells)).toEqual(Array.from(edited));
  });
});
