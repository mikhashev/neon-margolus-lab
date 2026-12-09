import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentProtocolError } from '../src/agent/AgentProtocol.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { measureModeDiffusion, measurePhysicsSnapshot } from '../src/core/physics.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import type { SimWorkerRequest, SimWorkerResponse } from '../src/workers/simWorker.ts';
import { SimWorkerClient } from '../src/workers/SimWorkerClient.ts';

// WORKER-HAS-NO-TIMEOUT-AND-NO-RECOVERY: a hung request never settled, one crash moved the
// whole session to the main thread, and an error thrown inside the worker lost its code.

type Behaviour = 'silent' | 'crash' | 'coded-error';

/** A stand-in Worker whose answer the test chooses. */
class StubWorker {
  public static behaviour: Behaviour = 'silent';
  public static created: StubWorker[] = [];
  public onmessage: ((ev: MessageEvent<SimWorkerResponse>) => void) | null = null;
  public onerror: ((ev: ErrorEvent) => void) | null = null;
  public terminated = false;

  constructor() {
    StubWorker.created.push(this);
  }

  postMessage(req: SimWorkerRequest): void {
    const behaviour = StubWorker.behaviour;
    queueMicrotask(() => {
      if (behaviour === 'crash') {
        this.onerror?.({ message: 'worker crashed' } as ErrorEvent);
      } else if (behaviour === 'coded-error') {
        this.onmessage?.({
          data: { id: req.id, ok: false, error: 'Rejected inside the worker.', code: 'E_INVALID_ARGS' },
        } as MessageEvent<SimWorkerResponse>);
      }
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

function field(): MargolusEngine {
  const engine = new MargolusEngine({ width: 32, height: 32, rule: [...BASE_RULE] });
  applyPreset(engine, 'random', 'worker-recovery', 0.25);
  return engine;
}

const quickTimeouts = { baseMs: 20, minCellStepsPerSecond: 1e15 };

describe('the simulation worker client', () => {
  const realWorker = (globalThis as { Worker?: unknown }).Worker;

  beforeEach(() => {
    StubWorker.created = [];
    (globalThis as { Worker?: unknown }).Worker = StubWorker;
  });

  afterEach(() => {
    (globalThis as { Worker?: unknown }).Worker = realWorker;
  });

  it('settles a request the worker never answers, stops that worker and starts a new one next time', async () => {
    StubWorker.behaviour = 'silent';
    const client = new SimWorkerClient(quickTimeouts);
    const err = await client.runDiffusion(field(), { steps: 10, trials: 1 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/gave no answer to measureDiffusion within/);
    expect(StubWorker.created).toHaveLength(1);
    expect(StubWorker.created[0].terminated).toBe(true);

    const second = client.runDiffusion(field(), { steps: 10, trials: 1 });
    expect(StubWorker.created).toHaveLength(2);
    await expect(second).rejects.toThrow(/gave no answer/);
    expect(client.isWorkerActive()).toBe(false);
  });

  it('gives a long request more time than a short one', async () => {
    StubWorker.behaviour = 'silent';
    // 32x32 cells x 2000 steps x 16 trials at 1e7 cell-steps/s is about 3.3 s on top of the base.
    const client = new SimWorkerClient({ baseMs: 20, minCellStepsPerSecond: 1e7 });
    let longSettled = false;
    const longOne = client
      .runDiffusion(field(), { steps: 2000, trials: 16 })
      .catch((e: unknown) => e)
      .finally(() => {
        longSettled = true;
      });
    // 32x32 cells x 10 steps x 1 trial is about 1 ms of allowance on top of the base.
    const shortErr = await client.runDiffusion(field(), { steps: 10, trials: 1 }).catch((e: unknown) => e);
    expect((shortErr as Error).message).toMatch(/gave no answer/);
    // The short request ran out of its time first, while the long one was still within its own;
    // stopping the worker handed the long one to a direct run instead of failing it as hung.
    const longResult = await longOne;
    expect(longSettled).toBe(true);
    expect(longResult).toEqual(measureModeDiffusion(field(), { steps: 2000, trials: 16 }));
  });

  it('restarts after one crash and keeps the session on direct runs after a second', async () => {
    StubWorker.behaviour = 'crash';
    const client = new SimWorkerClient(quickTimeouts);
    const expected = measurePhysicsSnapshot(field(), { connectivity: 4, radialBins: 16 });

    expect(await client.runPhysics(field(), 4, 16)).toEqual(expected);
    expect(StubWorker.created).toHaveLength(1);

    expect(await client.runPhysics(field(), 4, 16)).toEqual(expected);
    expect(StubWorker.created).toHaveLength(2);
    expect(client.isWorkerActive()).toBe(false);

    expect(await client.runPhysics(field(), 4, 16)).toEqual(expected);
    expect(StubWorker.created).toHaveLength(2);
  });

  it('passes on the code of an error thrown inside the worker instead of running the work again', async () => {
    StubWorker.behaviour = 'coded-error';
    const client = new SimWorkerClient(quickTimeouts);
    // The same options succeed on the main thread, so a direct rerun would hide the worker's error.
    expect(() => measureModeDiffusion(field(), { steps: 10, trials: 1 })).not.toThrow();

    const err = await client.runDiffusion(field(), { steps: 10, trials: 1 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AgentProtocolError);
    expect((err as AgentProtocolError).code).toBe('E_INVALID_ARGS');
    expect((err as AgentProtocolError).message).toBe('Rejected inside the worker.');
    expect(client.isWorkerActive()).toBe(true);
  });
});

describe('the simulation worker', () => {
  it('posts the error message, and a code only when the error carried one', async () => {
    const posted: SimWorkerResponse[] = [];
    const scope = globalThis as unknown as {
      postMessage?: (m: unknown) => void;
      onmessage?: ((ev: MessageEvent<SimWorkerRequest>) => void) | null;
    };
    const realPost = scope.postMessage;
    scope.postMessage = (m: unknown) => posted.push(m as SimWorkerResponse);
    try {
      await import('../src/workers/simWorker.ts');
      const engine = field();
      scope.onmessage?.({
        data: {
          id: 7,
          kind: 'measureDiffusion',
          width: engine.width,
          height: engine.height,
          rule: Array.from(engine.rule),
          cells: engine.cloneCells(),
          nextPhase: engine.nextPhase,
          stepCount: engine.stepCount,
          options: { trials: 99 },
        },
      } as MessageEvent<SimWorkerRequest>);
    } finally {
      scope.postMessage = realPost;
      scope.onmessage = null;
    }
    expect(posted).toEqual([
      { id: 7, ok: false, error: 'Field "trials" must be an integer between 1 and 16.' },
    ]);
  });
});
