import { MargolusEngine } from '../core/engine.ts';
import { measureTrajectory } from '../core/observables.ts';
import { runReversibilitySelfTest } from '../core/reversibilityTest.ts';
import type {
  Locale,
  Phase,
  ReversibilityTestResult,
  TrajectoryResult,
} from '../core/types.ts';

export type SimWorkerRequest =
  | {
      id: number;
      kind: 'testReversibility';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      steps: number;
      locale: Locale;
    }
  | {
      id: number;
      kind: 'measureTrajectory';
      width: number;
      height: number;
      rule: number[];
      cells: Uint8Array;
      nextPhase: Phase;
      stepCount: number;
      steps: number;
      sampleEvery: number;
      restore: boolean;
    };

export type SimWorkerResponse =
  | {
      id: number;
      kind: 'testReversibility';
      ok: true;
      result: ReversibilityTestResult;
    }
  | {
      id: number;
      kind: 'measureTrajectory';
      ok: true;
      result: TrajectoryResult;
      finalCells?: Uint8Array;
      finalPhase?: Phase;
      finalStepCount?: number;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<SimWorkerRequest>) => void) | null;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

function createRehydratedEngine(req: SimWorkerRequest): MargolusEngine {
  const engine = new MargolusEngine({
    width: req.width,
    height: req.height,
    rule: req.rule,
    nextPhase: req.nextPhase,
    stepCount: req.stepCount,
  });
  engine.loadState(req.cells, req.nextPhase, req.stepCount);
  return engine;
}

workerScope.onmessage = (ev: MessageEvent<SimWorkerRequest>) => {
  const req = ev.data;
  try {
    const engine = createRehydratedEngine(req);

    if (req.kind === 'testReversibility') {
      const result = runReversibilitySelfTest(engine, req.steps, req.locale);
      const reply: SimWorkerResponse = {
        id: req.id,
        kind: 'testReversibility',
        ok: true,
        result,
      };
      workerScope.postMessage(reply);
      return;
    }

    const result = measureTrajectory(engine, req.steps, req.sampleEvery, req.restore);
    if (!req.restore) {
      const finalCells = engine.cloneCells();
      const reply: SimWorkerResponse = {
        id: req.id,
        kind: 'measureTrajectory',
        ok: true,
        result,
        finalCells,
        finalPhase: engine.nextPhase,
        finalStepCount: engine.stepCount,
      };
      workerScope.postMessage(reply, [finalCells.buffer]);
      return;
    }

    const reply: SimWorkerResponse = {
      id: req.id,
      kind: 'measureTrajectory',
      ok: true,
      result,
    };
    workerScope.postMessage(reply);
  } catch (err) {
    const reply: SimWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    workerScope.postMessage(reply);
  }
};
